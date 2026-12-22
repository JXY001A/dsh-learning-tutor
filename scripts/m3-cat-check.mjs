// M3.1.1 real-browser interaction check (Vite visual harness + headless Chrome CDP).
// Uses the synthetic DSH chat facade from tests/visual/main.tsx; no real model call.
import { spawn, spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createServer } from 'vite'

const sleep = ms => new Promise(r => setTimeout(r, ms))
const evidenceDir = resolve(process.cwd(), 'M3.1.1-evidence')
const screenshotsDir = join(evidenceDir, 'screenshots')
const framesDir = join(evidenceDir, 'gif-frames')
await mkdir(screenshotsDir, { recursive: true })
await mkdir(framesDir, { recursive: true })

const server = await createServer({ configFile: resolve(process.cwd(), 'vite.visual.config.ts') })
await server.listen()
const port = server.httpServer.address().port
const profile = await mkdtemp(join(tmpdir(), 'm311-cat-check-'))
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', [
  '--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars',
  '--remote-debugging-port=0', '--remote-allow-origins=*',
  '--user-data-dir=' + profile, '--window-size=1160,900', 'about:blank',
], { stdio: 'ignore' })

let ws
const checks = {}
let frameIndex = 0
try {
  let debugPort
  for (let i = 0; i < 150 && !debugPort; i++) {
    if (existsSync(join(profile, 'DevToolsActivePort'))) debugPort = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0].trim()
    else await sleep(100)
  }
  if (!debugPort) throw new Error('Chrome DevTools port missing')
  const targets = await (await fetch('http://127.0.0.1:' + debugPort + '/json/list')).json()
  const page = targets.find(x => x.type === 'page')
  ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((ok, no) => { ws.addEventListener('open', ok, { once: true }); ws.addEventListener('error', no, { once: true }) })
  let nextId = 1
  const pending = new Map()
  const errors = []
  ws.addEventListener('message', event => {
    const message = JSON.parse(event.data)
    if (message.id !== undefined && pending.has(message.id)) {
      const p = pending.get(message.id); pending.delete(message.id)
      if (message.error) p.no(new Error(JSON.stringify(message.error))); else p.ok(message.result)
    }
    if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails?.exception?.description ?? message.params.exceptionDetails?.text)
  })
  const send = (method, params = {}) => new Promise((ok, no) => {
    const id = nextId++; pending.set(id, { ok, no }); ws.send(JSON.stringify({ id, method, params }))
  })
  const evaluate = async expression => {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails).slice(0, 600))
    return result.result?.value
  }
  const mouse = (type, x, y, extra = {}) => send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mousePressed' || type === 'mouseReleased' ? 1 : 0, ...extra })
  const move = async (x, y, wait = 0) => { await mouse('mouseMoved', x, y); if (wait) await sleep(wait) }
  const clickAt = async (x, y, wait = 120) => { await mouse('mouseMoved', x, y); await sleep(30); await mouse('mousePressed', x, y, { buttons: 1 }); await sleep(35); await mouse('mouseReleased', x, y, { buttons: 0 }); if (wait) await sleep(wait) }
  const drag = async (x1, y1, x2, y2) => {
    await mouse('mouseMoved', x1, y1); await mouse('mousePressed', x1, y1, { buttons: 1 }); await sleep(45)
    await mouse('mouseMoved', (x1 + x2) / 2, (y1 + y2) / 2, { buttons: 1 }); await sleep(35)
    await mouse('mouseMoved', x2, y2, { buttons: 1 }); await sleep(45)
    await mouse('mouseReleased', x2, y2, { buttons: 0 }); await sleep(180)
  }
  const screenshot = async (name, path = join(screenshotsDir, name + '.png')) => {
    const result = await send('Page.captureScreenshot', { format: 'png', fromSurface: true })
    await writeFile(path, Buffer.from(result.data, 'base64'))
  }
  const captureFrame = async () => {
    const result = await send('Page.captureScreenshot', { format: 'png', fromSurface: true })
    frameIndex += 1
    await writeFile(join(framesDir, String(frameIndex).padStart(3, '0') + '.png'), Buffer.from(result.data, 'base64'))
  }
  const openLesson = async (theme = 'light', clear = true) => {
    await send('Page.navigate', { url: `http://127.0.0.1:${port}/tests/visual/index.html?w=1160&h=900&theme=${theme}&scenario=m3` })
    await sleep(1100)
    if (clear) {
      await evaluate('localStorage.clear()')
      await send('Page.reload')
      await sleep(1100)
    }
    await evaluate("document.querySelector('.lr-courseMainBtn').click()")
    await sleep(950)
    await evaluate("document.querySelector('.lr-readerMain')?.scrollTo?.(0,0)")
  }
  const clickRobot = async (wait = 120) => {
    const r = await evaluate("(()=>{const b=document.querySelector('.lr-tutorRobot').getBoundingClientRect();return {x:b.x+b.width/2,y:b.y+b.height/2}})()")
    await clickAt(r.x, r.y, wait)
  }
  const catInfo = () => evaluate(`(()=>{
    const visible = el => {
      if (!el) return false
      const r = el.getBoundingClientRect()
      if (r.width <= 0 || r.height <= 0) return false
      const holder = el.closest('.lr-tutorRobot,.lr-tutorBubble')
      if (holder) {
        const cs = getComputedStyle(holder)
        if (cs.visibility === 'hidden' || cs.display === 'none' || parseFloat(cs.opacity) === 0) return false
      }
      return true
    }
    return [...document.querySelectorAll('.lr-cat')].filter(visible).map(el => {
      const r = el.getBoundingClientRect()
      const root = el.shadowRoot ?? el
      const body = root.querySelector('.lr-catBody')
      const eyes = root.querySelector('[data-cat-eyes]')
      const blink = root.querySelector('.lr-catBlink')
      const happy = root.querySelector('.lr-catHappy')
      const holder = el.closest('.lr-tutorRobot,.lr-tutorBubble')
      return {
        cls: el.getAttribute('class'), state: el.getAttribute('data-cat-state'),
        w: r.width, h: r.height, x: r.x, y: r.y,
        holder: holder?.className, holderVisibility: holder ? getComputedStyle(holder).visibility : null,
        filter: getComputedStyle(el.closest('.lr-tutorHeadCatBtn') ?? el).filter, transition: getComputedStyle(el).transitionDuration,
        bodyFill: body ? getComputedStyle(body).fill : null,
        bodyPath: body?.getAttribute('d') ?? null,
        blinkOpacity: blink ? getComputedStyle(blink).opacity : null,
        happyOpacity: happy ? getComputedStyle(happy).opacity : null,
        eyeTransform: eyes?.style.transform ?? '', eyeComputed: eyes ? getComputedStyle(eyes).transform : null,
      }
    })
  })()`)
  const robotRect = () => evaluate("(()=>{const b=document.querySelector('.lr-tutorRobot').getBoundingClientRect();return {x:b.x,y:b.y,w:b.width,h:b.height,cx:b.x+b.width/2,cy:b.y+b.height/2}})()")
  const panelFrame = () => evaluate(`(()=>{const d=document.querySelector('.lr-tutor'); if(!d) return null; const b=d.getBoundingClientRect(); return {
    x:b.x,y:b.y,w:b.width,h:b.height,left:d.style.left,top:d.style.top,width:d.style.width,height:d.style.height,
    morphing:d.getAttribute('data-morphing'), state:d.getAttribute('data-cat-state'), pinned:d.getAttribute('data-pinned'),
    mode:d.getAttribute('data-mode'), cls:d.className,
    surfaceOpacity: (()=>{const s=d.querySelector('.lr-tutorSurface'); return s?getComputedStyle(s).opacity:null})(),
    bg:getComputedStyle(d).backgroundImage, radius:getComputedStyle(d).borderRadius,
    overflow:getComputedStyle(d).overflow,
    shell: (()=>{const s=d.querySelector('.lr-tutorShell'); if(!s) return null; const r=s.getBoundingClientRect(); const cs=getComputedStyle(s); return {x:r.x,y:r.y,w:r.width,h:r.height,bg:cs.backgroundImage,radius:cs.borderRadius,overflow:cs.overflow,transform:cs.transform}})(),
  }})()`)
  const readerRect = () => evaluate("(()=>{const r=document.querySelector('.lr-readerMain')?.getBoundingClientRect(); return r?{x:r.x,y:r.y,w:r.width,h:r.height}:null})()")
  const eyeOffset = raw => {
    const m = /translate\(([-\d.]+)px,\s*([-\d.]+)px\)/.exec(raw || '')
    return m ? { x: Number(m[1]), y: Number(m[2]) } : { x: 0, y: 0 }
  }
  const gazeAt = async (x, y) => {
    await move(x, y, 160)
    const cats = await catInfo()
    const cat = cats.find(item => item.holder?.includes('lr-tutorRobot')) ?? cats[0]
    return { raw: cat?.eyeTransform ?? '', ...eyeOffset(cat?.eyeTransform) }
  }

  await send('Page.enable')
  await send('Runtime.enable')
  await send('Emulation.setDeviceMetricsOverride', { width: 1160, height: 900, deviceScaleFactor: 1, mobile: false })
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] })

  // 1. Light collapsed cat.
  await openLesson('light')
  const lightCat = (await catInfo())[0]
  const blinkObserved = await evaluate(`new Promise(resolve => {
    const started = performance.now()
    const tick = () => {
      const host = document.querySelector('.lr-tutorRobot .lr-cat')
      const target = host?.shadowRoot?.querySelector('.lr-catBlink')
      if (target && target.getAnimations().length > 0) return resolve(true)
      if (performance.now() - started > 4200) return resolve(false)
      requestAnimationFrame(tick)
    }
    tick()
  })`)
  checks.lightCollapsed = {
    visibleCats: (await catInfo()).length,
    size: lightCat ? { w: round(lightCat.w), h: round(lightCat.h) } : null,
    filter: lightCat?.filter,
    bodyFill: lightCat?.bodyFill,
    bodyPath: lightCat?.bodyPath,
    shadowCat: await evaluate("!!document.querySelector('.lr-tutorRobot .lr-cat')?.shadowRoot"),
    blinkObserved,
    blinkAnimation: await evaluate("(()=>{const b=document.querySelector('.lr-cat')?.shadowRoot?.querySelector('.lr-catBlink'); return b?getComputedStyle(b).animationName:null})()"),
    continuousShadowAnimations: await evaluate("document.querySelector('.lr-tutorRobot .lr-cat')?.shadowRoot?.getAnimations({subtree:true}).length ?? -1"),
    eyeTransition: await evaluate("(()=>{const e=document.querySelector('.lr-cat')?.shadowRoot?.querySelector('[data-cat-eyes]'); return e?getComputedStyle(e).transitionDuration:null})()"),
    robotBg: await evaluate("getComputedStyle(document.querySelector('.lr-tutorRobot')).backgroundColor"),
    robotBorder: await evaluate("getComputedStyle(document.querySelector('.lr-tutorRobot')).borderTopWidth"),
    robotShadow: await evaluate("getComputedStyle(document.querySelector('.lr-tutorRobot')).boxShadow"),
  }
  checks.lightCollapsed.ok = lightCat !== undefined
    && Math.round(lightCat.w) === 56 && Math.round(lightCat.h) === 56
    && !lightCat.filter.includes('invert') && lightCat.bodyPath?.startsWith('M5 35')
    && checks.lightCollapsed.shadowCat === true && checks.lightCollapsed.blinkObserved === true
    && checks.lightCollapsed.blinkAnimation === 'none'
    && checks.lightCollapsed.eyeTransition === '0.105s'
    && checks.lightCollapsed.robotBg === 'rgba(0, 0, 0, 0)'
    && checks.lightCollapsed.robotBorder === '0px'
    && checks.lightCollapsed.robotShadow === 'none'
  await screenshot('01-light-collapsed-cat')

  // 2. Light gaze at four reader corners after moving the cat to the reader centre.
  const rr = await readerRect()
  let r0 = await robotRect()
  await drag(r0.cx, r0.cy, rr.x + rr.w / 2, rr.y + rr.h / 2)
  const movedRobot = await robotRect()
  checks.dragCatMovesWithoutOpening = Math.abs(movedRobot.cx - r0.cx) > 60 && (await panelFrame()) === null
  const corners = {
    topLeft: { x: rr.x + rr.w * 0.08, y: rr.y + rr.h * 0.10 },
    topRight: { x: rr.x + rr.w * 0.92, y: rr.y + rr.h * 0.10 },
    bottomLeft: { x: rr.x + rr.w * 0.08, y: rr.y + rr.h * 0.90 },
    bottomRight: { x: rr.x + rr.w * 0.92, y: rr.y + rr.h * 0.90 },
  }
  const gazeLight = {}
  for (const [name, point] of Object.entries(corners)) {
    gazeLight[name] = await gazeAt(point.x, point.y)
    await captureFrame()
  }
  const headPoint = await evaluate("(()=>{const e=document.querySelector('.lr-tutorRobot .lr-cat')?.shadowRoot?.querySelector('[data-cat-head]');const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()")
  const nearCenter = await gazeAt(headPoint.x, headPoint.y)
  await evaluate("window.dispatchEvent(new PointerEvent('pointerout', { relatedTarget: null }))")
  await sleep(160)
  const leftWindowCat = await catInfo()
  await evaluate("window.dispatchEvent(new Event('blur'))")
  await sleep(120)
  const blurCat = await catInfo()
  checks.gazeCollapsed = {
    movedRobot: { cx: round(movedRobot.cx), cy: round(movedRobot.cy) },
    corners: gazeLight,
    nearCenter,
    afterPointerOut: leftWindowCat.find(c => c.holder?.includes('lr-tutorRobot'))?.eyeTransform ?? null,
    afterBlur: blurCat.find(c => c.holder?.includes('lr-tutorRobot'))?.eyeTransform ?? null,
  }
  checks.gazeCollapsed.ok = gazeLight.topLeft.x < 0 && gazeLight.topLeft.y < 0
    && gazeLight.topRight.x > 0 && gazeLight.topRight.y < 0
    && gazeLight.bottomLeft.x < 0 && gazeLight.bottomLeft.y > 0
    && gazeLight.bottomRight.x > 0 && gazeLight.bottomRight.y > 0
    && Object.values(gazeLight).every(g => Math.abs(g.x) <= 5.81 && Math.abs(g.y) <= 4.41)
    && Math.abs(nearCenter.x) < 0.2 && Math.abs(nearCenter.y) < 0.2
    && checks.gazeCollapsed.afterPointerOut === ''
    && checks.gazeCollapsed.afterBlur === ''
  await screenshot('02-light-gaze-center')

  // 3. Hover / pressed state, then open morph.
  r0 = await robotRect()
  await move(r0.cx, r0.cy, 320)
  const hoverTransform = await evaluate("getComputedStyle(document.querySelector('.lr-tutorRobot .lr-cat')).transform")
  await mouse('mousePressed', r0.cx, r0.cy, { buttons: 1 })
  await sleep(280)
  const pressTransform = await evaluate("getComputedStyle(document.querySelector('.lr-tutorRobot .lr-cat')).transform")
  await screenshot('03-hover-pressed-cat')
  await mouse('mouseReleased', r0.cx, r0.cy, { buttons: 0 })
  await sleep(35)
  const morphOpenEarly = await panelFrame()
  await captureFrame()
  await sleep(70)
  const morphOpenMid = await panelFrame()
  await captureFrame()
  await sleep(220)
  const openFinal = await panelFrame()
  const openCats = await catInfo()
  checks.openMorph = {
    hoverTransform, pressTransform,
    early: morphOpenEarly && { w: round(morphOpenEarly.w), h: round(morphOpenEarly.h), shellW: round(morphOpenEarly.shell?.w ?? 0), shellH: round(morphOpenEarly.shell?.h ?? 0), morphing: morphOpenEarly.morphing },
    mid: morphOpenMid && { w: round(morphOpenMid.w), h: round(morphOpenMid.h), shellW: round(morphOpenMid.shell?.w ?? 0), shellH: round(morphOpenMid.shell?.h ?? 0), morphing: morphOpenMid.morphing },
    final: openFinal && { x: round(openFinal.x), y: round(openFinal.y), w: round(openFinal.w), h: round(openFinal.h), morphing: openFinal.morphing, bg: openFinal.shell?.bg ?? null, radius: openFinal.shell?.radius ?? null, overflow: openFinal.shell?.overflow ?? null, panelOverflow: openFinal.overflow },
    visibleCats: openCats.length,
    robotVisible: await evaluate("getComputedStyle(document.querySelector('.lr-tutorRobot')).visibility"),
    headerCatSize: openCats[0] ? { w: round(openCats[0].w), h: round(openCats[0].h) } : null,
    robotHiddenWhileOpen: await evaluate("getComputedStyle(document.querySelector('.lr-tutorRobot')).visibility"),
    openCats: openCats.map(cat => ({ holder: cat.holder, w: round(cat.w), h: round(cat.h), filter: cat.filter, bodyFill: cat.bodyFill })),
    title: await evaluate(`(()=>{const n=document.querySelector('.lr-tutorName');const s=document.querySelector('.lr-tutorSubtitle');const r=n?.getBoundingClientRect();return {name:n?.textContent, role:s?.textContent, color:n?getComputedStyle(n).color:null, rect:r?{x:r.x,y:r.y,w:r.width,h:r.height}:null, html:document.querySelector('.lr-tutorTitle')?.innerHTML}})()`),
  }
  checks.openMorph.hoverOk = /matrix\(0\.9945\d*, -0\.1045\d*, 0\.1045\d*, 0\.9945\d*, 0, -2\)/.test(hoverTransform)
  const pressMatch = /matrix\(([-\d.]+), ([-\d.]+), ([-\d.]+), ([-\d.]+), ([-\d.]+), ([-\d.]+)\)/.exec(pressTransform)
  checks.openMorph.pressOk = pressMatch !== null
    && Math.abs(Number(pressMatch[1]) - 0.94) < 0.01 && Math.abs(Number(pressMatch[4]) - 0.94) < 0.01
    && Math.abs(Number(pressMatch[2])) < 0.02 && Math.abs(Number(pressMatch[5])) < 0.5 && Math.abs(Number(pressMatch[6])) < 0.5
  const titleRect = checks.openMorph.title.rect
  checks.openMorph.titleOk = checks.openMorph.title.name === '团子' && checks.openMorph.title.role === '学习助教'
    && titleRect !== null && titleRect.x >= openFinal.x + 54
  checks.openMorph.ok = checks.openMorph.hoverOk && checks.openMorph.pressOk && checks.openMorph.titleOk
    && morphOpenEarly?.morphing === 'opening'
    && morphOpenMid?.morphing === 'opening'
    && morphOpenEarly.shell.w < morphOpenMid.shell.w && morphOpenMid.shell.w <= openFinal.w
    && openFinal?.morphing === null && Math.round(openFinal.w) === 420 && Math.round(openFinal.h) === 540
    && openFinal.shell?.bg.includes('linear-gradient') && openFinal.shell?.radius === '24px' && openFinal.shell?.overflow === 'hidden'
    && openFinal.overflow === 'visible'
    && openCats.length === 1 && openCats[0].holder?.includes('lr-tutorBubble')
    && Math.round(openCats[0].w) === 33 && Math.round(openCats[0].h) === 33
    && openCats[0].filter === 'none' && openCats[0].bodyFill === 'rgb(228, 227, 225)'
    && checks.openMorph.robotHiddenWhileOpen === 'hidden'
  checks.openMorph.conditions = {
    hover: checks.openMorph.hoverOk, press: checks.openMorph.pressOk, title: checks.openMorph.titleOk,
    earlyM: morphOpenEarly?.morphing === 'opening', midM: morphOpenMid?.morphing === 'opening',
    grow: morphOpenEarly.shell.w < morphOpenMid.shell.w, midLE: morphOpenMid.shell.w <= openFinal.w,
    finalNull: openFinal?.morphing === null, finalW: Math.round(openFinal.w) === 420, finalH: Math.round(openFinal.h) === 540,
    shellBg: openFinal.shell?.bg.includes('linear-gradient'), shellRadius: openFinal.shell?.radius === '24px', shellOverflow: openFinal.shell?.overflow === 'hidden',
    panelOverflow: openFinal.overflow === 'visible',
    cats: openCats.length === 1, holder: openCats[0].holder?.includes('lr-tutorBubble'),
    catW: Math.round(openCats[0].w) === 33, catH: Math.round(openCats[0].h) === 33,
    filter: openCats[0].filter === 'none' && openCats[0].bodyFill === 'rgb(228, 227, 225)', hidden: checks.openMorph.robotHiddenWhileOpen === 'hidden',
  }
  await screenshot('04-open-empty-light')

  // 4. Expanded gaze + dragging pauses gaze.
  const header = await evaluate("(()=>{const h=document.querySelector('.lr-tutorHead').getBoundingClientRect();return {x:h.x+60,y:h.y+28}})()")
  await drag(header.x, header.y, 430, 190)
  const expandedGaze = {}
  for (const [name, point] of Object.entries(corners)) {
    await move(point.x, point.y, 150)
    const cat = (await catInfo())[0]
    expandedGaze[name] = { raw: cat?.eyeTransform ?? '', ...eyeOffset(cat?.eyeTransform) }
  }
  const panelAfterDrag = await panelFrame()
  const headerCenter = await evaluate("(()=>{const e=document.querySelector('.lr-tutorHeadCatBtn .lr-cat')?.shadowRoot?.querySelector('[data-cat-head]');const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()")
  await move(headerCenter.x + 120, headerCenter.y + 40, 150)
  // Begin resizing: eyes should center and stay stable until finished.
  const rightHandle = await evaluate("(()=>{const d=document.querySelector('.lr-tutorResize').getBoundingClientRect();return {x:d.x+d.width/2,y:d.y+d.height/2}})()")
  await mouse('mouseMoved', rightHandle.x, rightHandle.y)
  await mouse('mousePressed', rightHandle.x, rightHandle.y, { buttons: 1 })
  await sleep(50)
  await mouse('mouseMoved', rightHandle.x + 50, rightHandle.y, { buttons: 1 })
  await sleep(120)
  const duringResizeEyes = (await catInfo())[0]?.eyeTransform ?? null
  await mouse('mouseReleased', rightHandle.x + 50, rightHandle.y, { buttons: 0 })
  await sleep(120)
  checks.gazeExpanded = {
    corners: expandedGaze,
    duringResizeEyes,
    panelMoved: Math.abs(panelAfterDrag.x - openFinal.x) > 30,
  }
  checks.gazeExpanded.ok = expandedGaze.topLeft.x < 0 && expandedGaze.topLeft.y < 0
    && expandedGaze.topRight.x > 0 && expandedGaze.topRight.y < 0
    && expandedGaze.bottomLeft.x < 0 && expandedGaze.bottomLeft.y > 0
    && expandedGaze.bottomRight.x > 0 && expandedGaze.bottomRight.y > 0
    && Object.values(expandedGaze).every(g => Math.abs(g.x) <= 5.81 && Math.abs(g.y) <= 4.41)
    && duringResizeEyes === ''
  await screenshot('05-expanded-gaze-resized')

  // Maximize / restore preserves the exact resized frame and pinned state.
  const beforeMax = await panelFrame()
  await evaluate("document.querySelector('.lr-tutorMaxBtn')?.click()")
  await sleep(120)
  const maxFrame = await panelFrame()
  await evaluate("document.querySelector('.lr-tutorMaxBtn')?.click()")
  await sleep(120)
  const restoredMax = await panelFrame()
  checks.maxRestore = {
    before: { x: round(beforeMax.x), y: round(beforeMax.y), w: round(beforeMax.w), h: round(beforeMax.h), pinned: beforeMax.pinned },
    maximized: { x: round(maxFrame.x), y: round(maxFrame.y), w: round(maxFrame.w), h: round(maxFrame.h), mode: maxFrame.mode, pinned: maxFrame.pinned },
    restored: { x: round(restoredMax.x), y: round(restoredMax.y), w: round(restoredMax.w), h: round(restoredMax.h), mode: restoredMax.mode, pinned: restoredMax.pinned },
  }
  checks.maxRestore.ok = maxFrame.mode === 'expanded' && maxFrame.w > beforeMax.w + 100 && maxFrame.h > beforeMax.h
    && maxFrame.pinned === beforeMax.pinned
    && round(restoredMax.x) === round(beforeMax.x) && round(restoredMax.y) === round(beforeMax.y)
    && round(restoredMax.w) === round(beforeMax.w) && round(restoredMax.h) === round(beforeMax.h)
    && restoredMax.pinned === beforeMax.pinned && restoredMax.mode !== 'expanded'

  // 5. Close morph + reverse interruption.
  const closeBtn = await evaluate("(()=>{const b=document.querySelector('.lr-tutorClose').getBoundingClientRect();return {x:b.x+b.width/2,y:b.y+b.height/2}})()")
  const beforeClose = await panelFrame()
  await captureFrame()
  await clickAt(closeBtn.x, closeBtn.y, 60)
  const closeEarly = await panelFrame()
  await sleep(5)
  const closeMid = await panelFrame()
  // Click close again mid-close to reverse into open.
  await evaluate("document.querySelector('.lr-tutorClose')?.click()")
  await sleep(50)
  const reverseMid = await panelFrame()
  await sleep(320)
  const afterReverse = await panelFrame()
  await captureFrame()
  // Close again and let it finish.
  const closeBtn2 = await evaluate("(()=>{const b=document.querySelector('.lr-tutorClose')?.getBoundingClientRect();return b?{x:b.x+b.width/2,y:b.y+b.height/2}:null})()")
  await clickAt(closeBtn2.x, closeBtn2.y, 30)
  const closingState = await panelFrame()
  await sleep(300)
  const afterClose = await panelFrame()
  const afterCloseCats = await catInfo()
  checks.closeMorph = {
    before: { w: round(beforeClose.w), h: round(beforeClose.h) },
    early: closeEarly && { w: round(closeEarly.w), h: round(closeEarly.h), shellW: round(closeEarly.shell?.w ?? 0), shellH: round(closeEarly.shell?.h ?? 0), morphing: closeEarly.morphing },
    mid: closeMid && { w: round(closeMid.w), h: round(closeMid.h), shellW: round(closeMid.shell?.w ?? 0), shellH: round(closeMid.shell?.h ?? 0), morphing: closeMid.morphing },
    reverseMid: reverseMid && { morphing: reverseMid.morphing },
    afterReverse: afterReverse && { w: round(afterReverse.w), h: round(afterReverse.h), morphing: afterReverse.morphing },
    closingState: closingState && { morphing: closingState.morphing },
    afterClose,
    visibleCatsAfterClose: afterCloseCats.length,
  }
  checks.closeMorph.ok = closeEarly?.morphing === 'closing' && closeEarly.shell.w < beforeClose.shell.w
    && closeMid?.morphing === 'closing' && closeMid.shell.w <= closeEarly.shell.w
    && closeMid?.morphing === 'closing'
    && reverseMid?.morphing === 'opening'
    && afterReverse !== null && afterReverse.morphing === null && Math.round(afterReverse.w) === round(beforeClose.w) && Math.round(afterReverse.h) === round(beforeClose.h)
    && closingState?.morphing === 'closing'
    && afterClose === null && afterCloseCats.length === 1 && afterCloseCats[0].holder?.includes('lr-tutorRobot')
  await screenshot('06-collapsed-after-close')

  // Page reload restores the persisted unified window state.
  const savedForReload = { x: round(beforeClose.x), y: round(beforeClose.y), w: round(beforeClose.w), h: round(beforeClose.h), pinned: beforeClose.pinned }
  await send('Page.reload')
  await sleep(1100)
  await evaluate("document.querySelector('.lr-courseMainBtn').click()")
  await sleep(950)
  await clickRobot(380)
  const reloadedPanel = await panelFrame()
  checks.pageReloadPersists = {
    saved: savedForReload,
    reloaded: { x: round(reloadedPanel.x), y: round(reloadedPanel.y), w: round(reloadedPanel.w), h: round(reloadedPanel.h), pinned: reloadedPanel.pinned },
    storageKey: await evaluate("Object.keys(localStorage).some(key => key === 'dsh.learning-tutor.tutorWindow.v1')"),
    noPrototypeKey: await evaluate("!Object.keys(localStorage).some(key => key === 'tutor31-position')"),
  }
  checks.pageReloadPersists.ok = reloadedPanel !== null
    && round(reloadedPanel.x) === savedForReload.x && round(reloadedPanel.y) === savedForReload.y
    && round(reloadedPanel.w) === savedForReload.w && round(reloadedPanel.h) === savedForReload.h
    && reloadedPanel.pinned === savedForReload.pinned
    && checks.pageReloadPersists.storageKey && checks.pageReloadPersists.noPrototypeKey
  await evaluate("document.querySelector('.lr-tutorClose')?.click()")
  await sleep(320)

  // 6. Dark theme collapsed cat + dark expanded visual.
  await openLesson('dark')
  const darkCat = (await catInfo())[0]
  checks.darkCollapsed = {
    visibleCats: (await catInfo()).length,
    filter: darkCat?.filter, bodyFill: darkCat?.bodyFill,
    robotBg: await evaluate("getComputedStyle(document.querySelector('.lr-tutorRobot')).backgroundColor"),
    robotBorder: await evaluate("getComputedStyle(document.querySelector('.lr-tutorRobot')).borderTopWidth"),
    robotShadow: await evaluate("getComputedStyle(document.querySelector('.lr-tutorRobot')).boxShadow"),
  }
  checks.darkCollapsed.ok = darkCat !== undefined && !darkCat.filter.includes('invert') && darkCat.bodyFill === 'rgb(228, 227, 225)' && (await catInfo()).length === 1
    && checks.darkCollapsed.robotBg === 'rgba(0, 0, 0, 0)' && checks.darkCollapsed.robotBorder === '0px' && checks.darkCollapsed.robotShadow === 'none'
  await screenshot('07-dark-collapsed-cat')
  await clickRobot(380)
  await screenshot('08-dark-open-empty')
  await evaluate("document.querySelector('.lr-tutorClose').click()")
  await sleep(330)

  // 7. Selection question, citation tag and input screenshot.
  await openLesson('light')
  await evaluate(`(()=>{
    const p = [...document.querySelectorAll('.lr-article .lr-mdP')].find(el => el.textContent.includes('乘积法则把复合变化')) ?? document.querySelector('.lr-article .lr-mdP')
    const range = document.createRange(); range.selectNodeContents(p)
    const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(range)
    document.dispatchEvent(new Event('selectionchange'))
    p.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: range.getBoundingClientRect().left + 20, clientY: range.getBoundingClientRect().top + 10 }))
    return p.textContent.slice(0, 40)
  })()`)
  await sleep(220)
  const askBtn = await evaluate("(()=>{const b=document.querySelector('.lr-selAskBtn'); if(!b) return null; const r=b.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}})()")
  checks.selectionToolbarVisible = askBtn !== null
  if (askBtn) await clickAt(askBtn.x, askBtn.y, 380)
  const citation = await evaluate("document.querySelector('.lr-citationText')?.textContent ?? ''")
  const citationTitle = await evaluate("document.querySelector('.lr-citationTitle')?.textContent ?? ''")
  const focusedInput = await evaluate("document.activeElement?.classList.contains('lr-tutorTextarea') === true")
  const highlightPersisted = await evaluate("!!(window.CSS?.highlights?.get('lr-tutor-quote')?.size)")
  checks.selectionQuote = { citation, citationTitle, focusedInput, highlightPersisted, panel: await panelFrame() }
  checks.selectionQuote.ok = citation.trim().length > 0 && citationTitle.trim().length > 0 && focusedInput && highlightPersisted
  const stableFrame = { w: Math.round(checks.selectionQuote.panel.w), h: Math.round(checks.selectionQuote.panel.h) }
  await screenshot('09-selection-quote-input')

  // Keep lesson interactive and stable while open.
  const beforeOutside = await panelFrame()
  const outside = await evaluate("(()=>{const r=document.querySelector('.lr-article').getBoundingClientRect();return {x:r.x+Math.min(60,r.width/2),y:r.y+Math.min(90,r.height/2)}})()")
  await clickAt(outside.x, outside.y, 120)
  const afterOutside = await panelFrame()
  await evaluate("(()=>{const s=document.querySelector('.lr-readerMain'); s.scrollTop = 240; s.dispatchEvent(new Event('scroll',{bubbles:true}))})()")
  await sleep(160)
  const afterScroll = await panelFrame()
  checks.readerInteractiveAndStable = afterOutside !== null
    && afterOutside.left === beforeOutside.left && afterOutside.top === beforeOutside.top
    && afterScroll.left === beforeOutside.left && afterScroll.top === beforeOutside.top
    && await evaluate("document.querySelector('.lr-readerMain').getAttribute('aria-hidden') === null")

  // 8. Thinking / streaming / complete answer / unread / draft.
  const inputBox = await evaluate("(()=>{const t=document.querySelector('.lr-tutorTextarea'); const r=t.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}})()")
  await clickAt(inputBox.x, inputBox.y, 80)
  await send('Input.insertText', { text: '请用步骤解释乘积法则' })
  await sleep(100)
  const sendBtn = await evaluate("(()=>{const b=document.querySelector('.lr-sendBtn'); const r=b.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2,label:b.getAttribute('aria-label'),disabled:b.disabled}})()")
  checks.inputBeforeSend = { ...sendBtn, value: await evaluate("document.querySelector('.lr-tutorTextarea').value") }
  await captureFrame()
  await clickAt(sendBtn.x, sendBtn.y, 80)
  const thinkingState = await evaluate(`(()=>({
    panel: document.querySelector('.lr-tutor')?.getAttribute('data-cat-state'),
    dockBusy: document.querySelector('.lr-tutorDock')?.classList.contains('is-busy'),
    dots: !!document.querySelector('.lr-tutorThinkingDots'),
    sendLabel: document.querySelector('.lr-sendBtn')?.getAttribute('aria-label'),
    thinkAnim: getComputedStyle(document.querySelector('.lr-tutorHeadCatBtn .lr-cat')?.shadowRoot?.querySelector('.lr-catAnim')).animationName,
    userMessage: document.querySelector('.lr-tutorQuestion')?.textContent ?? '',
  }))()`)
  await captureFrame()
  await sleep(360)
  const streamingState = await evaluate(`(()=>({
    streaming: !!document.querySelector('.lr-tutorMsg-streaming'),
    streamingText: document.querySelector('.lr-tutorStreaming')?.textContent?.slice(0, 80) ?? '',
    frame: (()=>{const d=document.querySelector('.lr-tutor'); const b=d.getBoundingClientRect(); return {w:b.width,h:b.height}})(),
    rawPipes: !!document.querySelector('.lr-tutorStreaming')?.textContent?.match(/\\|\\s*---/),
  }))()`)
  await screenshot('10-streaming-thinking')
  await captureFrame()
  let completeState = null
  for (let i = 0; i < 120; i++) {
    await sleep(80)
    completeState = await evaluate(`(()=>{
      const panel = document.querySelector('.lr-tutor')
      const dock = document.querySelector('.lr-tutorDock')
      if (panel && !dock?.classList.contains('is-busy') && document.querySelectorAll('.lr-tutorMsg-assistant:not(.lr-tutorMsg-streaming)').length >= 1) {
        return {
          state: panel.getAttribute('data-cat-state'),
          assistantCount: document.querySelectorAll('.lr-tutorMsg-assistant:not(.lr-tutorMsg-streaming)').length,
          katex: !!document.querySelector('.lr-tutorMarkdown .katex'),
          code: !!document.querySelector('.lr-tutorMarkdown .lr-codeBlock'),
          table: !!document.querySelector('.lr-tutorMarkdown .lr-mdTable'),
          happyOpacity: getComputedStyle(document.querySelector('.lr-tutorHeadCatBtn .lr-cat')?.shadowRoot?.querySelector('.lr-catHappy')).opacity,
          blinkOpacity: getComputedStyle(document.querySelector('.lr-tutorHeadCatBtn .lr-cat')?.shadowRoot?.querySelector('.lr-catBlink')).opacity,
          saveNote: !!document.querySelector('.lr-saveNote'),
          copy: [...document.querySelectorAll('.lr-tutorAction')].some(b => /复制|Copy/.test(b.textContent || '')),
        }
      }
      return null
    })()`)
    if (completeState) break
  }
  checks.thinking = thinkingState
  checks.thinking.ok = thinkingState.panel === 'thinking' && thinkingState.dockBusy === true && thinkingState.dots === true
    && thinkingState.thinkAnim === 'lr-cat-ponder'
    && thinkingState.userMessage.includes('乘积法则')
  checks.streaming = { ...streamingState }
  checks.streaming.ok = streamingState.streaming === true && streamingState.streamingText.length > 0
    && Math.round(streamingState.frame.w) === stableFrame.w && Math.round(streamingState.frame.h) === stableFrame.h && streamingState.rawPipes === false
  let happyState = completeState && (completeState.state === 'happy' || completeState.happyOpacity === '1') ? completeState : null
  if (!happyState) {
    for (let i = 0; i < 25 && !happyState; i++) {
      await sleep(20)
      const snapshot = await evaluate(`(()=>{
        const panel = document.querySelector('.lr-tutor')
        if (!panel) return null
        return {
          state: panel.getAttribute('data-cat-state'),
          happyOpacity: getComputedStyle(document.querySelector('.lr-tutorHeadCatBtn .lr-cat')?.shadowRoot?.querySelector('.lr-catHappy')).opacity,
          blinkOpacity: getComputedStyle(document.querySelector('.lr-tutorHeadCatBtn .lr-cat')?.shadowRoot?.querySelector('.lr-catBlink')).opacity,
        }
      })()`)
      if (snapshot && (snapshot.state === 'happy' || snapshot.happyOpacity === '1')) happyState = snapshot
    }
  }
  checks.complete = { ...completeState, happyObserved: happyState }
  checks.complete.ok = completeState !== null && completeState.katex && completeState.code && completeState.table
    && completeState.saveNote && completeState.copy && happyState !== null
  await evaluate("(()=>{const b=document.querySelector('.lr-tutorBody'); if(b) b.scrollTop = 0})()")
  await sleep(80)
  await screenshot('11-complete-answer')
  const latestButton = await evaluate("(()=>{const b=document.querySelector('.lr-returnLatest'); if(!b) return null; const r=b.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}})()")
  if (latestButton) await clickAt(latestButton.x, latestButton.y, 140)
  checks.returnLatest = {
    buttonShown: latestButton !== null,
    scrolledToBottom: await evaluate("(()=>{const b=document.querySelector('.lr-tutorBody'); return Math.abs(b.scrollHeight - b.clientHeight - b.scrollTop) < 20})()"),
    buttonHiddenAfter: await evaluate("!document.querySelector('.lr-returnLatest')"),
  }
  checks.returnLatest.ok = checks.returnLatest.buttonShown && checks.returnLatest.scrolledToBottom && checks.returnLatest.buttonHiddenAfter
  await captureFrame()

  // Unread while collapsed: send again, collapse during thinking, wait for completion.
  await sleep(700)
  await clickAt(inputBox.x, inputBox.y, 60)
  await send('Input.insertText', { text: '再给一个例子' })
  await sleep(80)
  const sendBtn2 = await evaluate("(()=>{const b=document.querySelector('.lr-sendBtn'); const r=b.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}})()")
  await clickAt(sendBtn2.x, sendBtn2.y, 90)
  const closeBtn3 = await evaluate("(()=>{const b=document.querySelector('.lr-tutorClose').getBoundingClientRect(); return {x:b.x+b.width/2,y:b.y+b.height/2}})()")
  await clickAt(closeBtn3.x, closeBtn3.y, 320)
  let unreadReady = null
  for (let i = 0; i < 140; i++) {
    await sleep(80)
    unreadReady = await evaluate(`(()=>{
      const robot = document.querySelector('.lr-tutorRobot')
      if (!robot || document.querySelector('.lr-tutor')) return null
      if (robot.getAttribute('data-cat-state') === 'unread') {
        return {
          state: robot.getAttribute('data-cat-state'),
          dialogOpen: !!document.querySelector('.lr-tutor'),
          happyOpacity: getComputedStyle(robot.querySelector('.lr-cat')?.shadowRoot?.querySelector('.lr-catHappy')).opacity,
          blinkOpacity: getComputedStyle(robot.querySelector('.lr-cat')?.shadowRoot?.querySelector('.lr-catBlink')).opacity,
        }
      }
      return null
    })()`)
    if (unreadReady) break
  }
  checks.unread = unreadReady
  checks.unread.ok = unreadReady !== null && unreadReady.dialogOpen === false && unreadReady.state === 'unread'
    && unreadReady.happyOpacity === '1' && unreadReady.blinkOpacity === '0'
  await screenshot('12-unread-collapsed')
  await clickRobot(380)
  const reopened = await evaluate(`(()=>{
    const panel = document.querySelector('.lr-tutor')
    return {
      open: !!panel,
      state: panel?.getAttribute('data-cat-state'),
      messages: document.querySelectorAll('.lr-tutorMsg-assistant:not(.lr-tutorMsg-streaming)').length,
      userMessages: document.querySelectorAll('.lr-tutorMsg-user').length,
      input: document.querySelector('.lr-tutorTextarea')?.value ?? '',
      frame: (()=>{const d=document.querySelector('.lr-tutor'); const b=d.getBoundingClientRect(); return {w:b.width,h:b.height}})(),
    }
  })()`)
  await sleep(750)
  // Draft survives close/reopen too.
  await clickAt(inputBox.x, inputBox.y, 60)
  await send('Input.insertText', { text: '保留草稿' })
  await sleep(120)
  const draftBefore = await evaluate("document.querySelector('.lr-tutorTextarea').value")
  const closeBtn4 = await evaluate("(()=>{const b=document.querySelector('.lr-tutorClose').getBoundingClientRect(); return {x:b.x+b.width/2,y:b.y+b.height/2}})()")
  await clickAt(closeBtn4.x, closeBtn4.y, 320)
  await clickRobot(380)
  const draftAfter = await evaluate("document.querySelector('.lr-tutorTextarea')?.value ?? ''")
  checks.reopen = { ...reopened, draftBefore, draftAfter }
  checks.reopen.ok = reopened.open && reopened.messages >= 2 && reopened.userMessages >= 2
    && reopened.state !== 'unread' && draftBefore === '保留草稿' && draftAfter === '保留草稿'
    && Math.round(reopened.frame.w) === stableFrame.w && Math.round(reopened.frame.h) === stableFrame.h
  await screenshot('13-reopened-draft')
  await evaluate("document.querySelector('.lr-tutorHeadCatBtn')?.click()")
  await sleep(320)
  const afterHeaderCatClose = await panelFrame()
  const headerCatCloseCats = await catInfo()
  checks.headerCatCollapse = { panel: afterHeaderCatClose, visibleCats: headerCatCloseCats.length, holder: headerCatCloseCats[0]?.holder ?? null }
  checks.headerCatCollapse.ok = afterHeaderCatClose === null && headerCatCloseCats.length === 1 && headerCatCloseCats[0].holder?.includes('lr-tutorRobot')

  // 9. Dedicated short motion sequence for the delivered GIF (gaze -> hover -> open -> gaze -> close).
  await rm(framesDir, { recursive: true, force: true })
  await mkdir(framesDir, { recursive: true })
  frameIndex = 0
  await openLesson('light')
  const gifReader = await readerRect()
  let gifRobot = await robotRect()
  await drag(gifRobot.cx, gifRobot.cy, gifReader.x + gifReader.w / 2, gifReader.y + gifReader.h / 2)
  for (const [px, py] of [[0.08, 0.10], [0.92, 0.10], [0.92, 0.90], [0.08, 0.90], [0.5, 0.5]]) {
    await move(gifReader.x + gifReader.w * px, gifReader.y + gifReader.h * py, 130)
    await captureFrame()
  }
  gifRobot = await robotRect()
  await move(gifRobot.cx, gifRobot.cy, 320)
  await captureFrame()
  await mouse('mousePressed', gifRobot.cx, gifRobot.cy, { buttons: 1 })
  await sleep(150)
  await captureFrame()
  await mouse('mouseReleased', gifRobot.cx, gifRobot.cy, { buttons: 0 })
  for (let i = 0; i < 7; i += 1) { await sleep(28); await captureFrame() }
  for (const [px, py] of [[0.15, 0.25], [0.85, 0.25], [0.85, 0.75], [0.15, 0.75]]) {
    await move(gifReader.x + gifReader.w * px, gifReader.y + gifReader.h * py, 120)
    await captureFrame()
  }
  await evaluate("document.querySelector('.lr-tutorClose')?.click()")
  for (let i = 0; i < 7; i += 1) { await sleep(28); await captureFrame() }
  await sleep(120)
  await captureFrame()

  // 10. Reduced-motion path: gaze centered, no blink/ponder animation, instant open/close.
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
  await openLesson('light')
  const reducedReader = await readerRect()
  await move(reducedReader.x + reducedReader.w * 0.08, reducedReader.y + reducedReader.h * 0.10, 180)
  const reducedCat = (await catInfo())[0]
  const reducedBlink = await evaluate("(()=>{const b=document.querySelector('.lr-cat')?.shadowRoot?.querySelector('.lr-catBlink'); return b?getComputedStyle(b).animationName:null})()")
  const reducedEyeTransition = await evaluate("(()=>{const e=document.querySelector('.lr-cat')?.shadowRoot?.querySelector('[data-cat-eyes]'); return e?getComputedStyle(e).transitionDuration:null})()")
  await clickRobot(140)
  const reducedPanel = await panelFrame()
  const reducedCats = await catInfo()
  await evaluate("document.querySelector('.lr-tutorClose')?.click()")
  await sleep(120)
  const reducedClosed = await panelFrame()
  checks.reducedMotion = {
    eyes: reducedCat?.eyeTransform ?? null,
    blinkAnimation: reducedBlink,
    eyeTransition: reducedEyeTransition,
    openPanel: reducedPanel === null ? null : { w: round(reducedPanel.w), h: round(reducedPanel.h), morphing: reducedPanel.morphing, surfaceOpacity: reducedPanel.surfaceOpacity },
    visibleCatsOpen: reducedCats.length,
    closedLike: reducedClosed === null,
  }
  checks.reducedMotion.ok = checks.reducedMotion.eyes === '' && reducedBlink === 'none' && Number.parseFloat(reducedEyeTransition) < 0.001
    && reducedPanel !== null && reducedPanel.morphing === null && Math.round(reducedPanel.w) === 420 && Math.round(reducedPanel.h) === 540
    && reducedCats.length === 1 && reducedClosed === null
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] })

  checks.errors = errors
  const failures = Object.entries(checks).filter(([key, value]) => key !== 'errors' && value && typeof value === 'object' && 'ok' in value && value.ok !== true).map(([key]) => key)
  checks.summary = { total: Object.values(checks).filter(v => v && typeof v === 'object' && 'ok' in v).length, failures, frameCount: frameIndex }
  await writeFile(join(evidenceDir, 'check-results.json'), JSON.stringify(checks, null, 2) + '\n')
  if (frameIndex > 0) {
    const gif = spawnSync('ffmpeg', [
      '-y', '-framerate', '8', '-i', join(framesDir, '%03d.png'),
      '-vf', 'scale=580:-1:flags=lanczos,split[s0][s1];[s0]palettegen=max_colors=128[p];[s1][p]paletteuse=dither=bayer:bayer_scale=3',
      join(evidenceDir, 'tutor-gaze-motion.gif'),
    ], { encoding: 'utf8' })
    await writeFile(join(evidenceDir, 'gif-build.log'), `${gif.stdout ?? ''}${gif.stderr ?? ''}`)
  }
  console.log(JSON.stringify(checks, null, 2))
  if (failures.length > 0 || errors.length > 0) process.exitCode = 1
} finally {
  try { ws?.close() } catch { /* ignore close errors */ }
  chrome.kill('SIGKILL')
  await server.close()
  await rm(profile, { recursive: true, force: true }).catch(() => {})
}

function round(value) {
  return Math.round(value * 100) / 100
}
