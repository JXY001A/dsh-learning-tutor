// M2.1.2 chapter-navigation acceptance. Real Markdown fixture, real React/CSS in the
// isolated Vite harness, Chrome headless CDP. No DSH data or model calls.
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const acceptanceDir = resolve(root, 'm2.1.2-acceptance')
const evidenceDir = resolve(acceptanceDir, 'evidence')
const screenshotDir = resolve(acceptanceDir, 'after')
const chromePath = process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const sleep = ms => new Promise(resolveSleep => setTimeout(resolveSleep, ms))

async function waitFor(fn, ms = 12000, label = 'condition') {
  const end = Date.now() + ms
  let last
  while (Date.now() < end) {
    try { const value = await fn(); if (value) return value } catch (error) { last = error }
    await sleep(50)
  }
  throw new Error('Timed out waiting for ' + label + (last ? ': ' + last.message : ''))
}

function expectedColor(theme, key) {
  const palette = theme === 'dark'
    ? { defaultInk: 'rgb(166, 169, 176)', hover: 'rgb(32, 33, 37)', hoverInk: 'rgb(236, 237, 239)', selected: 'rgb(41, 44, 49)', selectedInk: 'rgb(240, 241, 243)' }
    : { defaultInk: 'rgb(96, 101, 109)', hover: 'rgb(245, 245, 245)', hoverInk: 'rgb(41, 43, 47)', selected: 'rgb(239, 239, 241)', selectedInk: 'rgb(23, 24, 26)' }
  return palette[key]
}

async function main() {
  if (!existsSync(chromePath)) throw new Error('Chrome not found: ' + chromePath)
  await mkdir(evidenceDir, { recursive: true })
  await mkdir(screenshotDir, { recursive: true })
  const server = await createServer({ configFile: resolve(root, 'vite.visual.config.ts'), logLevel: 'error' })
  await server.listen()
  const addr = server.httpServer?.address()
  const port = typeof addr === 'object' && addr ? addr.port : null
  if (!port) throw new Error('no Vite port')
  const origin = 'http://127.0.0.1:' + port
  const profile = await mkdtemp(join(tmpdir(), 'dsh-m212-nav-'))
  const chrome = spawn(chromePath, ['--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', '--remote-allow-origins=*', '--user-data-dir=' + profile, '--window-size=1600,1100', 'about:blank'], { stdio: 'ignore' })
  let ws
  try {
    const portText = await waitFor(async () => existsSync(join(profile, 'DevToolsActivePort')) ? readFile(join(profile, 'DevToolsActivePort'), 'utf8') : null, 15000, 'DevToolsActivePort')
    const debugPort = portText.split('\n')[0].trim()
    const page = await waitFor(async () => (await (await fetch('http://127.0.0.1:' + debugPort + '/json/list')).json()).find(t => t.type === 'page'), 10000, 'page')
    ws = new WebSocket(page.webSocketDebuggerUrl)
    await new Promise((ok, no) => { ws.addEventListener('open', ok, { once: true }); ws.addEventListener('error', no, { once: true }) })
    let nextId = 1
    const pending = new Map()
    const errors = []
    ws.addEventListener('message', async event => {
      let raw = event.data
      if (typeof raw !== 'string') raw = Buffer.isBuffer(raw) ? raw.toString('utf8') : typeof raw.text === 'function' ? await raw.text() : String(raw)
      const message = JSON.parse(raw)
      if (message.id !== undefined && pending.has(message.id)) {
        const p = pending.get(message.id); pending.delete(message.id)
        if (message.error) p.no(new Error(JSON.stringify(message.error))); else p.ok(message.result); return
      }
      if (message.method === 'Runtime.exceptionThrown') errors.push(String(message.params.exceptionDetails?.exception?.description ?? message.params.exceptionDetails?.text ?? '').slice(0, 600))
    })
    const send = (method, params = {}) => new Promise((ok, no) => {
      const id = nextId++; const timer = setTimeout(() => { pending.delete(id); no(new Error('CDP timeout ' + method)) }, 15000)
      pending.set(id, { ok: v => { clearTimeout(timer); ok(v) }, no: e => { clearTimeout(timer); no(e) } })
      ws.send(JSON.stringify({ id, method, params }))
    })
    const evaluate = async expression => {
      const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
      if (result.exceptionDetails) throw new Error('eval failed: ' + JSON.stringify(result.exceptionDetails).slice(0, 600))
      return result.result?.value
    }
    const mouseMove = (x, y) => send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
    const mouseClick = async (x, y) => {
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 })
    }
    const pressKey = async (key, code, vk, modifiers = 0) => {
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers })
    }
    const shot = async name => {
      const r = await evaluate("(()=>{const r=document.querySelector('.lr-root').getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}})()")
      const s = await send('Page.captureScreenshot', { format: 'png', clip: { ...r, scale: 1 } })
      await writeFile(join(screenshotDir, name), Buffer.from(s.data, 'base64'))
    }
    await send('Page.enable'); await send('Runtime.enable')

    const assertions = []
    const assert = (name, pass, detail) => {
      assertions.push({ name, pass: !!pass, ...(detail === undefined ? {} : { detail }) })
      if (!pass) console.error('ASSERT FAILED: ' + name + ' ' + JSON.stringify(detail))
    }
    const snap = () => evaluate("(()=>{const s=document.querySelector('.lr-readerMain');const a=document.querySelector('.lr-tocLink[aria-current=\"location\"]');const target=a?document.getElementById(a.dataset.headingId):null;const sr=s.getBoundingClientRect();return {scrollTop:s.scrollTop,maxScroll:s.scrollHeight-s.clientHeight,scrollHeight:s.scrollHeight,clientHeight:s.clientHeight,activeId:a?.dataset.headingId||null,activeLabel:a?.textContent.trim()||null,lastTop:target?target.getBoundingClientRect().top-sr.top:null}})()")
    const activeId = async () => (await snap()).activeId
    const destinationOf = id => evaluate("(()=>{const s=document.querySelector('.lr-readerMain');const t=document.getElementById(" + JSON.stringify(id) + ");const raw=t.getBoundingClientRect().top-s.getBoundingClientRect().top+s.scrollTop-16;return Math.max(0,Math.min(raw,s.scrollHeight-s.clientHeight))})()")
    const waitArrived = async (id, after = 160) => {
      const dest = await destinationOf(id)
      await waitFor(async () => { const s = await snap(); return s.activeId === id && Math.abs(s.scrollTop - dest) <= 1 }, 8000, 'arrival ' + id)
      await sleep(after)
      return snap()
    }
    const resetTrace = () => evaluate("(()=>{window.__navTrace.length=0;const a=document.querySelector('.lr-tocLink[aria-current=\"location\"]');window.__navLast=a?.dataset.headingId||'';return window.__navLast})()")
    const getTrace = () => evaluate('window.__navTrace.map(item => ({ ...item }))')
    const installTrace = () => evaluate("(()=>{window.__navTrace=[];window.__navLast='';const rec=()=>{const a=document.querySelector('.lr-tocLink[aria-current=\"location\"]');const id=a?.dataset.headingId||'';if(id!==window.__navLast){window.__navLast=id;window.__navTrace.push({t:Math.round(performance.now()),id,label:a?.textContent.trim()||null})}};window.__navObs?.disconnect();window.__navObs=new MutationObserver(rec);window.__navObs.observe(document.querySelector('.lr-tocList'),{subtree:true,attributes:true,attributeFilter:['aria-current']});rec();return true})()")
    const clickToc = id => evaluate("(()=>{const b=[...document.querySelectorAll('.lr-tocLink')].find(b=>b.dataset.headingId===" + JSON.stringify(id) + ");if(!b)throw new Error('toc-not-found');b.click();return b.dataset.headingId})()")
    const setManualScroll = id => evaluate("(()=>{const s=document.querySelector('.lr-readerMain');const t=document.getElementById(" + JSON.stringify(id) + ");const top=t.getBoundingClientRect().top-s.getBoundingClientRect().top+s.scrollTop-16;s.scrollTo({top:Math.max(0,Math.min(top,s.scrollHeight-s.clientHeight)),behavior:'instant'});return s.scrollTop})()")
    const expectedActiveFromGeometry = () => evaluate("(()=>{const s=document.querySelector('.lr-readerMain');const ids=new Set([...document.querySelectorAll('.lr-tocLink')].map(b=>b.dataset.headingId));const es=[...s.querySelectorAll('[data-lr-heading]')].filter(h=>ids.has(h.id)).map(h=>({id:h.id,top:h.getBoundingClientRect().top}));const sr=s.getBoundingClientRect();const max=s.scrollHeight-s.clientHeight;const bottom=max>2&&Math.abs(max-s.scrollTop)<=2;if(bottom)return es[es.length-1].id;const p=sr.top+72;let cur='';for(const e of es){if(e.top<=p)cur=e.id;else break}return cur||es[0].id})()")
    const waitScrollIdle = async (stableNeeded = 4) => {
      let previous = await evaluate("document.querySelector('.lr-readerMain').scrollTop"); let stable = 0; const end = Date.now() + 6000
      while (Date.now() < end) {
        await sleep(70); const now = await evaluate("document.querySelector('.lr-readerMain').scrollTop")
        if (Math.abs(now - previous) < 0.5) stable += 1; else stable = 0
        previous = now
        if (stable >= stableNeeded) return { scrollTop: now, elapsed: Date.now() - (end - 6000) }
      }
      throw new Error('scroll did not become idle')
    }

    const open = async theme => {
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] })
      await send('Page.navigate', { url: origin + '/tests/visual/index.html?w=1440&h=900&theme=' + theme + '&scenario=navigation' })
      await waitFor(async () => await evaluate("document.readyState==='complete' && !!document.querySelector('.lr-courseMainBtn')"), 15000, 'navigation home ' + theme)
      await evaluate("document.querySelector('.lr-courseMainBtn').click()")
      await waitFor(async () => await evaluate("document.querySelectorAll('.lr-tocLink').length===13"), 12000, '13 chapters ' + theme)
      await evaluate('document.fonts.ready.then(() => true)')
      await sleep(450)
      await installTrace()
    }
    const tocItems = () => evaluate("[...document.querySelectorAll('.lr-tocLink')].map(b=>({id:b.dataset.headingId,label:b.textContent.trim()}))")
    const styleOf = selector => evaluate("(()=>{const el=document.querySelector(" + JSON.stringify(selector) + ");if(!el)return null;const cs=getComputedStyle(el);return {backgroundColor:cs.backgroundColor,color:cs.color,fontWeight:cs.fontWeight,borderRadius:cs.borderRadius,borderLeftWidth:cs.borderLeftWidth,borderTopWidth:cs.borderTopWidth,borderRightWidth:cs.borderRightWidth,borderBottomWidth:cs.borderBottomWidth,boxShadow:cs.boxShadow,paddingLeft:cs.paddingLeft,paddingRight:cs.paddingRight,paddingTop:cs.paddingTop,paddingBottom:cs.paddingBottom,transitionProperty:cs.transitionProperty,transitionDuration:cs.transitionDuration,outlineStyle:cs.outlineStyle,outlineWidth:cs.outlineWidth,outlineColor:cs.outlineColor,beforeContent:getComputedStyle(el,'::before').content,afterContent:getComputedStyle(el,'::after').content}})()")
    const rectOf = selector => evaluate("(()=>{const el=document.querySelector(" + JSON.stringify(selector) + ");const r=el.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,cx:r.x+r.width/2,cy:r.y+r.height/2}})()")
    const tocRects = () => evaluate("[...document.querySelectorAll('.lr-tocLink')].map(b=>{const r=b.getBoundingClientRect();return {id:b.dataset.headingId,x:r.x,y:r.y,width:r.width,height:r.height,padding:getComputedStyle(b).padding}})")
    const traceIds = trace => trace.map(item => item.id)
    const results = {}

    for (const theme of ['light', 'dark']) {
      await open(theme)
      const items = await tocItems()
      const first = items[0]; const last = items[items.length - 1]
      if (!first || !last) throw new Error('missing TOC')
      const result = { theme, items: items.map(i => i.label) }
      // 1. Initial active state + baseline geometry.
      await waitFor(async () => (await activeId()) === first.id, 4000, 'initial active first')
      result.initial = await snap()
      const rectsBefore = await tocRects()
      if (theme === 'light') await shot('toc-light.png')

      // 2. Computed states. Move the pointer far away first so default is not hovered.
      await mouseMove(4, 4); await sleep(120)
      const defaultStyle = await styleOf('.lr-tocLink:not([aria-current])')
      const selectedStyle = await styleOf('.lr-tocLink[aria-current="location"]')
      const hoverTarget = await rectOf('.lr-tocLink:not([aria-current])')
      await mouseMove(hoverTarget.cx, hoverTarget.cy); await sleep(170)
      const hoverStyle = await styleOf('.lr-tocLink:not([aria-current])')
      const selectedRect = await rectOf('.lr-tocLink[aria-current="location"]')
      await mouseMove(selectedRect.cx, selectedRect.cy); await sleep(170)
      const selectedHoverStyle = await styleOf('.lr-tocLink[aria-current="location"]')
      await mouseMove(4, 4); await sleep(100)
      result.styles = { defaultStyle, selectedStyle, hoverStyle, selectedHoverStyle }
      assert(theme + ': toc default palette', defaultStyle.backgroundColor === 'rgba(0, 0, 0, 0)' && defaultStyle.color === expectedColor(theme, 'defaultInk') && defaultStyle.fontWeight === '400', defaultStyle)
      assert(theme + ': toc selected soft fill only', selectedStyle.backgroundColor === expectedColor(theme, 'selected') && selectedStyle.color === expectedColor(theme, 'selectedInk') && selectedStyle.fontWeight === '500' && selectedStyle.borderRadius === '6px' && selectedStyle.borderLeftWidth === '0px' && selectedStyle.borderTopWidth === '0px' && selectedStyle.borderRightWidth === '0px' && selectedStyle.borderBottomWidth === '0px' && selectedStyle.boxShadow === 'none' && selectedStyle.beforeContent === 'none' && selectedStyle.afterContent === 'none', selectedStyle)
      assert(theme + ': toc hover palette', hoverStyle.backgroundColor === expectedColor(theme, 'hover') && hoverStyle.color === expectedColor(theme, 'hoverInk'), hoverStyle)
      assert(theme + ': selected beats hover', selectedHoverStyle.backgroundColor === expectedColor(theme, 'selected') && selectedHoverStyle.color === expectedColor(theme, 'selectedInk'), selectedHoverStyle)
      assert(theme + ': toc transition and equal padding', defaultStyle.transitionProperty.includes('background-color') && defaultStyle.transitionProperty.includes('color') && defaultStyle.transitionDuration.includes('0.12s') && defaultStyle.paddingLeft === selectedStyle.paddingLeft && defaultStyle.paddingRight === selectedStyle.paddingRight && defaultStyle.paddingTop === selectedStyle.paddingTop && defaultStyle.paddingBottom === selectedStyle.paddingBottom, { defaultStyle, selectedStyle })

      // 3. First chapter -> last chapter, which sits too low to reach the top probe.
      await resetTrace(); await clickToc(last.id); const toLast = await waitArrived(last.id); const toLastTrace = await getTrace()
      result.firstToLast = { trace: toLastTrace, after: toLast }
      assert(theme + ': first->last active sequence only target', traceIds(toLastTrace).length === 1 && toLastTrace[0].id === last.id, toLastTrace)
      assert(theme + ': bottom chapter remains selected without reaching top', toLast.scrollTop >= toLast.maxScroll - 1 && (toLast.lastTop ?? -1) > 72 && toLast.activeId === last.id, toLast)

      // 4. Last -> earlier chapter.
      const earlier = items[2]; await resetTrace(); await clickToc(earlier.id); const toEarlier = await waitArrived(earlier.id); const earlierTrace = await getTrace()
      result.lastToEarlier = { trace: earlierTrace, after: toEarlier }
      assert(theme + ': last->earlier sequence only target', traceIds(earlierTrace).length === 1 && earlierTrace[0].id === earlier.id, earlierTrace)

      // 5. Rapid different clicks: each click is visible immediately, only clicked IDs appear.
      const rapid = [items[4], items[8], items[1], items[10]]
      await resetTrace()
      for (const item of rapid) { await clickToc(item.id); await sleep(70) }
      const rapidAfter = await waitArrived(rapid[rapid.length - 1].id, 250); const rapidTrace = await getTrace()
      result.rapid = { clicked: rapid.map(i => i.id), trace: rapidTrace, after: rapidAfter }
      assert(theme + ': rapid clicks follow last click with no unrelated chapters', JSON.stringify(traceIds(rapidTrace)) === JSON.stringify(rapid.map(i => i.id)) && rapidAfter.activeId === rapid[rapid.length - 1].id, { clicked: rapid.map(i => i.id), trace: rapidTrace, after: rapidAfter })

      // 6. Repeating the current chapter must not flash or re-activate another one.
      await resetTrace(); const current = rapid[rapid.length - 1]
      await clickToc(current.id); await sleep(110); await clickToc(current.id); await sleep(500)
      const repeatedTrace = await getTrace(); const repeatedAfter = await snap()
      result.repeated = { trace: repeatedTrace, after: repeatedAfter }
      assert(theme + ': repeated same selection is quiet', repeatedTrace.length === 0 && repeatedAfter.activeId === current.id, { trace: repeatedTrace, after: repeatedAfter })

      // 7. Manual scroll (no pending jump) follows actual reading position.
      const manual = items[6]; await resetTrace(); await setManualScroll(manual.id)
      await waitFor(async () => (await activeId()) === manual.id, 3000, 'manual scroll follow')
      await sleep(180); const manualTrace = await getTrace(); const manualAfter = await snap()
      result.manualScroll = { target: manual.id, trace: manualTrace, after: manualAfter }
      assert(theme + ': manual scroll follows actual chapter', manualAfter.activeId === manual.id && traceIds(manualTrace).includes(manual.id), { trace: manualTrace, after: manualAfter })

      // 8. User wheeling during a smooth jump immediately returns to real-position tracking.
      const startInterrupt = items[1]; await resetTrace(); await clickToc(startInterrupt.id); await waitArrived(startInterrupt.id)
      const startTop = (await snap()).scrollTop
      await resetTrace(); await clickToc(last.id)
      await waitFor(async () => { const s = await snap(); return s.scrollTop > startTop + 100 && s.scrollTop < s.maxScroll - 180 }, 2500, 'jump underway')
      await mouseMove(720, 440)
      await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 720, y: 440, deltaX: 0, deltaY: -900 })
      await sleep(160); const idle = await waitScrollIdle(); const wheelAfter = await snap(); const expected = await expectedActiveFromGeometry(); const wheelTrace = await getTrace()
      result.wheelInterrupt = { idle, trace: wheelTrace, after: wheelAfter, expectedFromGeometry: expected }
      assert(theme + ': wheel interrupt releases click lock and follows real position', wheelAfter.activeId === expected && wheelAfter.activeId !== last.id && wheelAfter.scrollTop < wheelAfter.maxScroll - 2, { wheelAfter, expected, trace: wheelTrace })
      await mouseMove(4, 4); await sleep(80)

      // 9. After interruption, ordinary manual follow still works.
      const manualAfterWheel = items[8]; await resetTrace(); await setManualScroll(manualAfterWheel.id)
      await waitFor(async () => (await activeId()) === manualAfterWheel.id, 3000, 'manual follow after interrupt'); await sleep(180)
      const followAfterWheel = { trace: await getTrace(), after: await snap() }
      result.manualAfterWheel = followAfterWheel
      assert(theme + ': manual tracking restored after wheel', followAfterWheel.after.activeId === manualAfterWheel.id, followAfterWheel)

      // 9c. Touch intent during a jump. Chrome's synthetic touch may not move content,
      // but the trusted touchstart/touchmove event must stop the programmatic motion.
      // Reopen the page: synthetic keyboard scrolling can leave its own native momentum.
      await open(theme)
      const touchStartTop = (await snap()).scrollTop; await resetTrace(); await clickToc(last.id)
      await waitFor(async () => { const s = await snap(); return s.scrollTop > touchStartTop + 100 && s.scrollTop < s.maxScroll - 180 }, 2500, 'touch jump underway')
      await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 })
      await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 720, y: 440, radiusX: 1, radiusY: 1, force: 1, id: 1 }] })
      await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      await send('Emulation.setTouchEmulationEnabled', { enabled: false })
      await sleep(160); await waitScrollIdle(); const touchAfter = await snap(); const touchExpected = await expectedActiveFromGeometry(); const touchTrace = await getTrace()
      result.touchInterrupt = { trace: touchTrace, after: touchAfter, expectedFromGeometry: touchExpected }
      assert(theme + ': touch intent releases click lock and follows real position', touchAfter.activeId === touchExpected && touchAfter.activeId !== last.id && touchAfter.scrollTop < touchAfter.maxScroll - 2, { touchAfter, touchExpected, trace: touchTrace })

      // 9d. Keyboard scroll intent during a jump (captured on window, no rAF polling for input).
      const keyStart = items[1]; await resetTrace(); await clickToc(keyStart.id); await waitArrived(keyStart.id)
      const keyStartTop = (await snap()).scrollTop; await resetTrace(); await clickToc(last.id)
      await waitFor(async () => { const s = await snap(); return s.scrollTop > keyStartTop + 100 && s.scrollTop < s.maxScroll - 180 }, 2500, 'keyboard jump underway')
      await pressKey('PageDown', 'PageDown', 34); await sleep(160); await waitScrollIdle(); const keyAfter = await snap(); const keyExpected = await expectedActiveFromGeometry(); const keyTrace = await getTrace()
      result.keyboardInterrupt = { trace: keyTrace, after: keyAfter, expectedFromGeometry: keyExpected }
      assert(theme + ': keyboard intent releases click lock and stops intermediate flashing', keyAfter.activeId === keyExpected && keyAfter.activeId !== last.id && keyAfter.scrollTop < keyAfter.maxScroll - 2, { keyAfter, keyExpected, trace: keyTrace })
      await sleep(700)

      // 10. prefers-reduced-motion: instant jump, still one target activation.
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
      assert(theme + ': reduced-motion media is active', await evaluate("matchMedia('(prefers-reduced-motion: reduce)').matches"))
      const reducedTarget = items[4]; await resetTrace()
      const reducedImmediate = await evaluate("new Promise(resolve=>{const b=document.querySelector('.lr-tocLink[data-heading-id=" + JSON.stringify(reducedTarget.id) + "]');b.click();requestAnimationFrame(()=>{const s=document.querySelector('.lr-readerMain');const a=document.querySelector('.lr-tocLink[aria-current=\"location\"]');resolve({scrollTop:s.scrollTop,maxScroll:s.scrollHeight-s.clientHeight,activeId:a?.dataset.headingId||null})})})")
      await sleep(120); const reducedTrace = await getTrace(); const reducedDest = await destinationOf(reducedTarget.id)
      result.reducedMotion = { immediate: reducedImmediate, destination: reducedDest, trace: reducedTrace }
      assert(theme + ': reduced motion jumps instantly to destination', reducedImmediate.activeId === reducedTarget.id && Math.abs(reducedImmediate.scrollTop - reducedDest) <= 1 && traceIds(reducedTrace).length === 1 && reducedTrace[0].id === reducedTarget.id, { reducedImmediate, reducedDest, trace: reducedTrace })
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] })

      // 11. Mouse click pushes no visible focus box; keyboard Tab restores focus-visible outline.
      const mouseTarget = items[3]; const rMouse = await rectOf('.lr-tocLink[data-heading-id="' + mouseTarget.id + '"]')
      await mouseClick(rMouse.cx, rMouse.cy); await waitArrived(mouseTarget.id, 150)
      const mouseFocus = await evaluate("(()=>{const a=document.activeElement;const cs=a?getComputedStyle(a):null;return {isToc:!!a?.classList?.contains('lr-tocLink'),focusVisible:!!a?.matches?.(':focus-visible'),outlineStyle:cs?.outlineStyle||null,outlineWidth:cs?.outlineWidth||null}})()")
      await pressKey('Tab', 'Tab', 9); await sleep(180)
      const keyboardFocus = await evaluate("(()=>{const a=document.activeElement;const cs=a?getComputedStyle(a):null;return {isToc:!!a?.classList?.contains('lr-tocLink'),focusVisible:!!a?.matches?.(':focus-visible'),outlineStyle:cs?.outlineStyle||null,outlineWidth:cs?.outlineWidth||null,label:a?.textContent?.trim()||null}})()")
      result.focus = { mouseFocus, keyboardFocus }
      assert(theme + ': mouse click has no extra focus box', mouseFocus.isToc && !mouseFocus.focusVisible && (mouseFocus.outlineStyle === 'none' || mouseFocus.outlineWidth === '0px'), mouseFocus)
      assert(theme + ': keyboard focus-visible outline is preserved', keyboardFocus.isToc && keyboardFocus.focusVisible && keyboardFocus.outlineStyle === 'solid' && keyboardFocus.outlineWidth === '2px', keyboardFocus)
      await mouseMove(4, 4); await sleep(100)

      // 12. Layout geometry stays identical across all active changes.
      const rectsAfter = await tocRects(); let maxDelta = 0
      for (let i = 0; i < rectsBefore.length; i++) {
        const a = rectsBefore[i]; const b = rectsAfter[i]
        for (const k of ['x', 'y', 'width', 'height']) maxDelta = Math.max(maxDelta, Math.abs(a[k] - b[k]))
        if (a.padding !== b.padding) maxDelta = Infinity
      }
      result.layout = { before: rectsBefore, after: rectsAfter, maxDelta }
      assert(theme + ': selected states cause no TOC layout shift', maxDelta === 0, { maxDelta })

      // 13. Lesson selector (Radix Select portal): default/checked/hover tokens and geometry.
      await clickToc(items[theme === 'light' ? 0 : 4].id); await waitArrived(items[theme === 'light' ? 0 : 4].id)
      if (theme === 'dark') {
        // The preceding keyboard-focus assertion intentionally left a Tab focus ring;
        // blur it so the design screenshot shows only the selected state, like the before shot.
        await evaluate("document.activeElement instanceof HTMLElement && document.activeElement.blur()")
        await mouseMove(4, 4); await sleep(100); await shot('toc-dark.png')
      }
      await evaluate("document.querySelector('.lr-courseSelect').click()")
      await waitFor(async () => await evaluate("document.querySelectorAll('[role=option]').length===3"), 3000, 'lesson options')
      await mouseMove(4, 4); await sleep(120)
      const optionInfo = await evaluate("Array.from(document.querySelectorAll('[role=option]'), o => { const r=o.getBoundingClientRect(); const cs=getComputedStyle(o); return {text:o.textContent.trim(),checked:o.dataset.state==='checked',highlighted:'highlighted' in o.dataset,x:r.x,y:r.y,width:r.width,height:r.height,cx:r.x+r.width/2,cy:r.y+r.height/2,backgroundColor:cs.backgroundColor,color:cs.color,fontWeight:cs.fontWeight,borderRadius:cs.borderRadius,borderLeftWidth:cs.borderLeftWidth,boxShadow:cs.boxShadow,paddingLeft:cs.paddingLeft,paddingRight:cs.paddingRight}; })")
      const checked = optionInfo.find(o => o.checked); const unselected = optionInfo.find(o => !o.checked)
      await mouseMove(unselected.cx, unselected.cy); await sleep(180)
      const optionHover = await evaluate("Array.from(document.querySelectorAll('[role=option]'), o => { const cs=getComputedStyle(o); return {text:o.textContent.trim(),checked:o.dataset.state==='checked',highlighted:'highlighted' in o.dataset,backgroundColor:cs.backgroundColor,color:cs.color,fontWeight:cs.fontWeight}; })")
      const hovered = optionHover.find(o => !o.checked && o.highlighted)
      await mouseMove(checked.cx, checked.cy); await sleep(170)
      const checkedHover = await evaluate("(()=>{const o=document.querySelector('[role=option][data-state=\"checked\"]');const cs=getComputedStyle(o);return {backgroundColor:cs.backgroundColor,color:cs.color,fontWeight:cs.fontWeight}})()")
      result.lessonPicker = { options: optionInfo, hovered, checkedHover }
      assert(theme + ': lesson picker default/selected soft style', !!checked && !!unselected && unselected.backgroundColor === 'rgba(0, 0, 0, 0)' && unselected.color === expectedColor(theme, 'defaultInk') && unselected.fontWeight === '400' && checked.backgroundColor === expectedColor(theme, 'selected') && checked.color === expectedColor(theme, 'selectedInk') && checked.fontWeight === '500' && checked.borderRadius === '6px' && checked.borderLeftWidth === '0px' && checked.boxShadow === 'none', { checked, unselected })
      assert(theme + ': lesson picker hover token + stable padding', !!hovered && hovered.backgroundColor === expectedColor(theme, 'hover') && hovered.color === expectedColor(theme, 'hoverInk') && checked.paddingLeft === unselected.paddingLeft && checked.paddingRight === unselected.paddingRight, { hovered, checked, unselected })
      assert(theme + ': checked option wins over hover', checkedHover.backgroundColor === expectedColor(theme, 'selected') && checkedHover.color === expectedColor(theme, 'selectedInk'), checkedHover)
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 })
      await waitFor(async () => await evaluate("document.querySelectorAll('[role=option]').length===0"), 3000, 'lesson options closed')

      // 14. Course catalogue expanded lesson rows share the soft hover treatment.
      await evaluate("document.querySelector('button[aria-label=\"返回课程目录\"]').click()")
      await waitFor(async () => await evaluate("!!document.querySelector('.lr-courseMainBtn')"), 5000, 'catalog return')
      await evaluate("document.querySelector('.lr-courseExpand').click()")
      await waitFor(async () => await evaluate("document.querySelectorAll('.lr-lessonList .lr-courseRow').length===3"), 3000, 'expanded lesson rows')
      await mouseMove(4, 4); await sleep(80)
      const rowRect = await rectOf('.lr-lessonList .lr-courseRow'); await mouseMove(rowRect.cx, rowRect.cy); await sleep(170)
      const courseRowHover = await evaluate("(()=>{const b=document.querySelector('.lr-lessonList .lr-courseRow');const cs=getComputedStyle(b);const title=getComputedStyle(b.querySelector('.lr-courseListTitle'));return {backgroundColor:cs.backgroundColor,color:cs.color,titleColor:title.color,borderRadius:cs.borderRadius,rowCount:document.querySelectorAll('.lr-lessonList .lr-courseRow').length}})()")
      result.courseDirectoryHover = courseRowHover
      assert(theme + ': course catalogue lesson hover uses nav tokens', courseRowHover.backgroundColor === expectedColor(theme, 'hover') && courseRowHover.color === expectedColor(theme, 'hoverInk') && courseRowHover.titleColor === expectedColor(theme, 'hoverInk') && courseRowHover.borderRadius === '6px', courseRowHover)
      await mouseMove(4, 4)
      results[theme] = result
    }

    const report = { generatedAt: new Date().toISOString(), mode: 'isolated Vite harness, real React/CSS, real navigation Markdown fixture, headless Chrome 159', fixture: 'tests/fixtures/navigation-library', assertions, summary: { passed: assertions.filter(a => a.pass).length, failed: assertions.filter(a => !a.pass).length }, errors, results }
    await writeFile(join(evidenceDir, 'navigation-check.json'), JSON.stringify(report, null, 2))
    console.log('navigation assertions:', report.summary.passed + '/' + assertions.length, 'runtime errors:', errors.length)
    if (report.summary.failed > 0 || errors.length > 0) {
      for (const a of assertions.filter(a => !a.pass)) console.error('  FAIL ' + a.name)
      process.exitCode = 1
    }
  } finally {
    try { if (ws) ws.close() } catch { /* best effort */ }
    try { chrome.kill('SIGKILL') } catch { /* best effort */ }
    await server.close()
    await rm(profile, { recursive: true, force: true }).catch(() => {})
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
