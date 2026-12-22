// M3.1.1 pager-vs-collapsed-cat regression.
// Vite visual harness + Headless Chrome CDP; 390x720 split second lesson + 350-char adjacent title.
// Usage: node scripts/m3-pager-tutor-check.mjs [after|before]
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createServer } from 'vite'

const label = process.argv[2] || 'after'
const sleep = ms => new Promise(r => setTimeout(r, ms))
const repoRoot = process.cwd()
const evidenceDir = resolve(repoRoot, 'M3.1.1-evidence')
const shotsDir = join(evidenceDir, `pager-tutor-${label}-screenshots`)
await mkdir(shotsDir, { recursive: true })

const server = await createServer({ configFile: resolve(repoRoot, 'vite.visual.config.ts') })
await server.listen()
const port = server.httpServer.address().port
const profile = await mkdtemp(join(tmpdir(), 'm311-pager-'))
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', [
  '--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars',
  '--remote-debugging-port=0', '--remote-allow-origins=*',
  '--user-data-dir=' + profile, '--window-size=390,720', 'about:blank',
], { stdio: 'ignore' })

let ws
const checks = {}
const metrics = {}
const failures = []
const errors = []
const record = (name, pass, detail = {}) => {
  checks[name] = { pass: !!pass, ...detail }
  if (!pass) failures.push(name)
}
const rectOverlap = (a, b) => !!a && !!b && a.x < b.x + b.w - 0.5 && a.x + a.w > b.x + 0.5 && a.y < b.y + b.h - 0.5 && a.y + a.h > b.y + 0.5
const round = value => typeof value === 'number' ? Math.round(value * 10) / 10 : value
const roundRect = rect => rect ? { x: round(rect.x), y: round(rect.y), w: round(rect.w), h: round(rect.h), right: round(rect.x + rect.w), bottom: round(rect.y + rect.h) } : null

try {
  let debugPort
  for (let i = 0; i < 150 && !debugPort; i++) {
    if (existsSync(join(profile, 'DevToolsActivePort'))) debugPort = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0].trim()
    else await sleep(100)
  }
  if (!debugPort) throw new Error('Chrome DevTools port not found')
  const targets = await (await fetch('http://127.0.0.1:' + debugPort + '/json/list')).json()
  const page = targets.find(x => x.type === 'page')
  ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((ok, no) => { ws.addEventListener('open', ok, { once: true }); ws.addEventListener('error', no, { once: true }) })
  let nextId = 1
  const pending = new Map()
  ws.addEventListener('message', event => {
    const message = JSON.parse(event.data)
    if (message.id !== undefined && pending.has(message.id)) {
      const p = pending.get(message.id); pending.delete(message.id)
      if (message.error) p.no(new Error(JSON.stringify(message.error))); else p.ok(message.result)
    }
    if (message.method === 'Runtime.exceptionThrown') {
      errors.push(String(message.params.exceptionDetails?.exception?.description ?? message.params.exceptionDetails?.text ?? '').slice(0, 600))
    }
  })
  const send = (method, params = {}) => new Promise((ok, no) => {
    const id = nextId++; pending.set(id, { ok, no }); ws.send(JSON.stringify({ id, method, params }))
  })
  const evaluate = async expression => {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails).slice(0, 800))
    return result.result?.value
  }
  const mouse = (type, x, y, extra = {}) => send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mousePressed' || type === 'mouseReleased' ? 1 : 0, ...extra })
  const clickAt = async (x, y, wait = 120) => {
    await mouse('mouseMoved', x, y); await sleep(18)
    await mouse('mousePressed', x, y, { buttons: 1 }); await sleep(22)
    await mouse('mouseReleased', x, y, { buttons: 0 })
    if (wait) await sleep(wait)
  }
  const dragSlow = async (x1, y1, x2, y2, steps = 20, stepDelay = 14) => {
    await mouse('mouseMoved', x1, y1); await sleep(18)
    await mouse('mousePressed', x1, y1, { buttons: 1 }); await sleep(30)
    for (let i = 1; i <= steps; i++) {
      const t = i / steps
      await mouse('mouseMoved', x1 + (x2 - x1) * t, y1 + (y2 - y1) * t, { buttons: 1 })
      await sleep(stepDelay)
    }
    await mouse('mouseReleased', x2, y2, { buttons: 0 }); await sleep(180)
  }
  const screenshot = async name => {
    const result = await send('Page.captureScreenshot', { format: 'png', fromSurface: true })
    await writeFile(join(shotsDir, name + '.png'), Buffer.from(result.data, 'base64'))
  }
  const rectOf = selector => evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)}); if(!e) return null; const r=e.getBoundingClientRect(); return {x:r.x,y:r.y,w:r.width,h:r.height,right:r.right,bottom:r.bottom,cx:r.x+r.width/2,cy:r.y+r.height/2}})()`)
  const clickSelector = async selector => {
    const r = await rectOf(selector)
    if (!r) return false
    await clickAt(r.cx, r.cy)
    return true
  }
  const state = () => evaluate(`(()=>{
    const rect = el => { if (!el) return null; const r = el.getBoundingClientRect(); return {x:r.x,y:r.y,w:r.width,h:r.height,right:r.right,bottom:r.bottom} }
    const robotEl = document.querySelector('.lr-tutorRobot')
    const scroller = document.querySelector('.lr-splitReader') || document.querySelector('.lr-readerMain')
    const workbench = document.querySelector('.lr-workbench')
    const next = document.querySelector('.lr-pagerItem.is-next')
    const prev = document.querySelector('.lr-pagerItem.is-prev')
    let storage = null
    try { storage = JSON.parse(localStorage.getItem('dsh.learning-tutor.tutorWindow.v1') || 'null') } catch {}
    return {
      title: (document.querySelector('.lr-courseSelect')?.textContent || '').trim(),
      view: document.querySelector('.lr-modeTab[aria-selected="true"]')?.getAttribute('aria-label') || '',
      workbench: rect(workbench),
      reader: scroller ? { ...rect(scroller), scrollTop: scroller.scrollTop, scrollHeight: scroller.scrollHeight, clientHeight: scroller.clientHeight } : null,
      robot: rect(robotEl),
      robotVisible: robotEl ? getComputedStyle(robotEl).visibility !== 'hidden' && getComputedStyle(robotEl).opacity !== '0' : false,
      robotData: robotEl ? { left: robotEl.style.left, top: robotEl.style.top, w: robotEl.style.width, h: robotEl.style.height, dragging: robotEl.dataset.dragging || null } : null,
      prev: rect(prev) ? { ...rect(prev), text: (prev.textContent || '').trim() } : null,
      next: rect(next) ? { ...rect(next), text: (next.textContent || '').trim() } : null,
      dialog: rect(document.querySelector('.lr-tutor')),
      dialogVisible: !!document.querySelector('.lr-tutor') && getComputedStyle(document.querySelector('.lr-tutor')).visibility !== 'hidden',
      storage,
      bodyDark: document.body.hasAttribute('data-ds-dark-theme'),
    }
  })()`)
  const elementAt = (x, y) => evaluate(`(()=>{const e=document.elementFromPoint(${x},${y}); if(!e) return null; return {tag:e.tagName, cls:e.className?.baseVal ?? e.className ?? '', inNext:!!e.closest('.lr-pagerItem.is-next'), inPrev:!!e.closest('.lr-pagerItem.is-prev'), inRobot:!!e.closest('.lr-tutorRobot'), text:(e.textContent||'').trim().slice(0,80)}})()`)
  const openCourse = async () => {
    await evaluate("document.querySelector('.lr-courseMainBtn')?.click()")
    await sleep(550)
  }
  const prepare = async ({ theme = 'light', w = 390, h = 720, view = 'split', scroll = 'bottom', clear = true } = {}) => {
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false })
    await send('Page.navigate', { url: `http://127.0.0.1:${port}/tests/visual/index.html?w=${w}&h=${h}&theme=${theme}&scenario=pager-tutor` })
    await sleep(800)
    if (clear) await evaluate('localStorage.clear()')
    await send('Page.reload')
    await sleep(800)
    await openCourse()
    const hasNext = await evaluate("(()=>{const b=document.querySelector('.lr-pagerItem.is-next'); if(!b) return false; b.click(); return true})()")
    if (!hasNext) return { error: 'no pager next button' }
    await sleep(600)
    if (view === 'split') {
      const tab = await rectOf('.lr-modeTab[aria-label="分屏对照"]')
      if (tab) await clickAt(tab.cx, tab.cy)
      await sleep(450)
    } else if (view === 'readme') {
      const splitSelected = await evaluate("document.querySelector('.lr-modeTab[aria-selected=\"true\"]')?.getAttribute('aria-label') === '分屏对照'")
      if (splitSelected) {
        const tab = await rectOf('.lr-modeTab[aria-label="讲义"]')
        if (tab) await clickAt(tab.cx, tab.cy)
        await sleep(450)
      }
    }
    if (scroll === 'bottom') {
      await evaluate("(()=>{const s=document.querySelector('.lr-splitReader')||document.querySelector('.lr-readerMain'); if(!s) return false; s.scrollTop=s.scrollHeight; return true})()")
      await sleep(420)
    } else {
      await evaluate("(()=>{const s=document.querySelector('.lr-splitReader')||document.querySelector('.lr-readerMain'); if(!s) return false; s.scrollTop=0; return true})()")
      await sleep(300)
    }
    return state()
  }

  // 1. Original reproduction point (347,198) in light + dark split, plus both button avoidance.
  for (const theme of ['light', 'dark']) {
    const s0 = await prepare({ theme, view: 'split', scroll: 'bottom' })
    metrics[`split-${theme}`] = { before: { robot: roundRect(s0.robot), prev: roundRect(s0.prev), next: roundRect(s0.next), reader: s0.reader ? { scrollTop: round(s0.reader.scrollTop) } : null } }
    await screenshot(`01-${theme}-split-before-click`)
    const hit = await elementAt(347, 198)
    const pointInNext = !!s0.next && 347 >= s0.next.x && 347 <= s0.next.right && 198 >= s0.next.y && 198 <= s0.next.bottom
    record(`split-${theme}-repro-point-in-next`, pointInNext, { hit })
    record(`split-${theme}-avoids-prev`, !rectOverlap(s0.robot, s0.prev), { robot: roundRect(s0.robot), prev: roundRect(s0.prev) })
    record(`split-${theme}-avoids-next`, !rectOverlap(s0.robot, s0.next), { robot: roundRect(s0.robot), next: roundRect(s0.next) })
    record(`split-${theme}-dark-flag`, theme === 'light' ? s0.bodyDark === false : s0.bodyDark === true)
    await clickAt(347, 198, 650)
    const s1 = await state()
    await screenshot(`02-${theme}-split-after-repro-click`)
    record(`split-${theme}-repro-click-switches`, s1.title.startsWith('第 3 课') && s1.dialog === null, { title: s1.title, dialog: !!s1.dialog, hit })
    record(`split-${theme}-repro-click-top`, s1.reader !== null && Math.abs(s1.reader.scrollTop) < 1, { scrollTop: s1.reader?.scrollTop, view: s1.view })
  }

  // 2. Real mouse edge clicks on both pager buttons (actual button hit rects, not only text center).
  const nextEdgePoints = [
    ['left-mid', r => [r.x + 6, r.y + r.h / 2]],
    ['right-mid', r => [r.right - 6, r.y + r.h / 2]],
    ['top-mid', r => [r.x + r.w / 2, r.y + 6]],
    ['bottom-mid', r => [r.x + r.w / 2, r.bottom - 6]],
    ['top-left', r => [r.x + 9, r.y + 9]],
    ['bottom-right', r => [r.right - 9, r.bottom - 9]],
  ]
  for (const [pointName, pointOf] of nextEdgePoints) {
    const s0 = await prepare({ theme: 'light', view: 'split', scroll: 'bottom' })
    const point = s0.next ? pointOf(s0.next) : [0, 0]
    const hit = await elementAt(point[0], point[1])
    await clickAt(point[0], point[1], 550)
    const s1 = await state()
    record(`next-edge-${pointName}`, s1.title.startsWith('第 3 课') && s1.dialog === null && Math.abs(s1.reader?.scrollTop ?? 99) < 1,
      { point: point.map(round), hit, title: s1.title, dialog: !!s1.dialog, scrollTop: round(s1.reader?.scrollTop ?? -1), robot: roundRect(s0.robot), next: roundRect(s0.next) })
  }
  const prevEdgePoints = [
    ['left-mid', r => [r.x + 6, r.y + r.h / 2]],
    ['bottom-right', r => [r.right - 9, r.bottom - 9]],
  ]
  for (const [pointName, pointOf] of prevEdgePoints) {
    const s0 = await prepare({ theme: 'light', view: 'split', scroll: 'bottom' })
    const point = s0.prev ? pointOf(s0.prev) : [0, 0]
    const hit = await elementAt(point[0], point[1])
    await clickAt(point[0], point[1], 550)
    const s1 = await state()
    record(`prev-edge-${pointName}`, s1.title.startsWith('第 1 课') && s1.dialog === null && Math.abs(s1.reader?.scrollTop ?? 99) < 1,
      { point: point.map(round), hit, title: s1.title, dialog: !!s1.dialog, scrollTop: round(s1.reader?.scrollTop ?? -1), robot: roundRect(s0.robot), prev: roundRect(s0.prev) })
  }

  // 3. Launcher remains clickable; expanded window does not move when the lesson scrolls.
  {
    const s0 = await prepare({ theme: 'light', view: 'split', scroll: 'bottom' })
    await screenshot('03-collapsed-avoids-pager')
    const robotCenter = s0.robot ? { x: s0.robot.x + s0.robot.w / 2, y: s0.robot.y + s0.robot.h / 2 } : { x: 0, y: 0 }
    await clickAt(robotCenter.x, robotCenter.y, 550)
    const opened = await state()
    const bubbleBefore = roundRect(opened.dialog)
    const storedBefore = opened.storage?.robot ? { x: opened.storage.robot.x, y: opened.storage.robot.y } : null
    record('cat-click-opens', opened.dialogVisible && bubbleBefore !== null, { robot: roundRect(s0.robot), bubble: bubbleBefore })
    await evaluate("(()=>{const s=document.querySelector('.lr-splitReader')||document.querySelector('.lr-readerMain'); if(s) s.scrollTop=0})()")
    await sleep(320)
    const scrolledTop = await state()
    await evaluate("(()=>{const s=document.querySelector('.lr-splitReader')||document.querySelector('.lr-readerMain'); if(s) s.scrollTop=s.scrollHeight})()")
    await sleep(320)
    const scrolledBottom = await state()
    record('expanded-window-scroll-invariant',
      JSON.stringify(roundRect(scrolledTop.dialog)) === JSON.stringify(bubbleBefore) && JSON.stringify(roundRect(scrolledBottom.dialog)) === JSON.stringify(bubbleBefore),
      { before: bubbleBefore, atTop: roundRect(scrolledTop.dialog), atBottom: roundRect(scrolledBottom.dialog) })
    const storedAfter = scrolledBottom.storage?.robot ? { x: scrolledBottom.storage.robot.x, y: scrolledBottom.storage.robot.y } : null
    record('expanded-scroll-keeps-canonical-robot', JSON.stringify(storedAfter) === JSON.stringify(storedBefore), { storedBefore, storedAfter })
    await screenshot('04-expanded-stable-on-scroll')
    await clickSelector('.lr-tutorClose')
    await sleep(600)
    const closed = await state()
    record('close-returns-toolbar-and-avoids', closed.dialog === null && closed.robotVisible && !rectOverlap(closed.robot, closed.prev) && !rectOverlap(closed.robot, closed.next),
      { robot: roundRect(closed.robot), prev: roundRect(closed.prev), next: roundRect(closed.next) })
  }

  // 4. User drag memory is preserved; avoidance is display-only and scrolls away cleanly.
  {
    let s0 = await prepare({ theme: 'light', view: 'split', scroll: 'top' })
    const r0 = s0.robot
    await dragSlow(r0.x + r0.w / 2, r0.y + r0.h / 2, 300, 180)
    await sleep(250)
    const dropped = await state()
    const workbench = dropped.workbench
    const expectedLeft = 300 - 56 / 2
    const expectedTop = 180 - 56 / 2
    const storedDrop = dropped.storage?.robot
    metrics.dragMemory = {
      before: roundRect(r0), dropped: roundRect(dropped.robot),
      storedDrop: storedDrop ? { x: storedDrop.x, y: storedDrop.y } : null,
      expected: { left: expectedLeft, top: expectedTop, storedX: round(expectedLeft - workbench.x), storedY: round(expectedTop - workbench.y) },
    }
    record('drag-saves-user-position',
      dropped.robot !== null && Math.abs(dropped.robot.x - expectedLeft) < 4 && Math.abs(dropped.robot.y - expectedTop) < 4
      && storedDrop !== null && Math.abs(storedDrop.x - (expectedLeft - workbench.x)) < 4 && Math.abs(storedDrop.y - (expectedTop - workbench.y)) < 4,
      metrics.dragMemory)
    const memoryRect = roundRect(dropped.robot)
    const memoryStored = JSON.stringify(storedDrop)
    await evaluate("(()=>{const s=document.querySelector('.lr-splitReader'); if(s) s.scrollTop=s.scrollHeight})()")
    await sleep(420)
    const avoided = await state()
    metrics.dragMemory.avoided = roundRect(avoided.robot)
    record('dragged-cat-avoids-pager',
      avoided.robot !== null && !rectOverlap(avoided.robot, avoided.prev) && !rectOverlap(avoided.robot, avoided.next),
      { robot: roundRect(avoided.robot), prev: roundRect(avoided.prev), next: roundRect(avoided.next) })
    record('auto-avoid-keeps-drag-memory', JSON.stringify(avoided.storage?.robot) === memoryStored,
      { memoryStored, storedAfterAvoid: avoided.storage?.robot })
    await screenshot('05-user-draged-cat-avoids-pager')
    await evaluate("(()=>{const s=document.querySelector('.lr-splitReader'); if(s) s.scrollTop=0})()")
    await sleep(350)
    const returned = await state()
    metrics.dragMemory.returned = roundRect(returned.robot)
    record('scroll-away-restores-remembered-position',
      returned.robot !== null && Math.abs(returned.robot.x - dropped.robot.x) < 1.5 && Math.abs(returned.robot.y - dropped.robot.y) < 1.5,
      { memory: memoryRect, returned: roundRect(returned.robot), storage: returned.storage?.robot })
    // Drag starting from the currently avoided position must not jump to the canonical spot.
    await evaluate("(()=>{const s=document.querySelector('.lr-splitReader'); if(s) s.scrollTop=s.scrollHeight})()")
    await sleep(420)
    const avoided2 = await state()
    if (avoided2.robot) {
      await dragSlow(avoided2.robot.x + avoided2.robot.w / 2, avoided2.robot.y + avoided2.robot.h / 2, 150, 360)
      await sleep(250)
    }
    const dropped2 = await state()
    const storedDrop2 = dropped2.storage?.robot
    record('drag-from-avoided-display-updates-memory',
      dropped2.robot !== null && Math.abs(dropped2.robot.x - (150 - 28)) < 4 && Math.abs(dropped2.robot.y - (360 - 28)) < 4
      && storedDrop2 !== null && Math.abs(storedDrop2.x - (150 - 28 - workbench.x)) < 4 && Math.abs(storedDrop2.y - (360 - 28 - workbench.y)) < 4,
      { started: roundRect(avoided2.robot), dropped: roundRect(dropped2.robot), stored: storedDrop2 ? { x: storedDrop2.x, y: storedDrop2.y } : null })
    // Reload keeps the user's last dragged position (does not persist auto-avoid offset).
    const savedAfterSecondDrag = JSON.stringify(dropped2.storage?.robot)
    await prepare({ theme: 'light', view: 'split', scroll: 'top', clear: false })
    const reloaded = await state()
    record('reload-restores-user-position',
      JSON.stringify(reloaded.storage?.robot) === savedAfterSecondDrag
      && reloaded.robot !== null && Math.abs(reloaded.robot.x - (150 - 28)) < 4 && Math.abs(reloaded.robot.y - (360 - 28)) < 4,
      { expectedSaved: JSON.parse(savedAfterSecondDrag || 'null'), storage: reloaded.storage?.robot, robot: roundRect(reloaded.robot) })
  }

  // 5. Collapsed scroll through the pager should stay smooth (rAF avoidance only, no React state loop).
  {
    await prepare({ theme: 'light', view: 'split', scroll: 'top' })
    const scroll = await evaluate(`new Promise(resolve => {
      const scroller = document.querySelector('.lr-splitReader');
      if (!scroller) { resolve(null); return }
      scroller.scrollTop = 0
      const total = Math.max(1, scroller.scrollHeight - scroller.clientHeight)
      const frames = []
      let last = performance.now(); let i = 0
      const step = now => {
        frames.push(now - last); last = now; i += 1
        scroller.scrollTop = total * (i / 54)
        if (i < 54) requestAnimationFrame(step)
        else window.setTimeout(() => {
          const sorted = [...frames].sort((a, b) => a - b)
          const p95 = sorted[Math.floor(sorted.length * 0.95) - 1] ?? 0
          const r = document.querySelector('.lr-tutorRobot')?.getBoundingClientRect()
          resolve({ frames: frames.length, p95Ms: Math.round(p95 * 10) / 10, maxMs: Math.round(Math.max(...frames) * 10) / 10, longFrames: frames.filter(x => x > 50).length, finalRobot: r ? { x: r.x, y: r.y, w: r.width, h: r.height } : null })
        }, 180)
      }
      requestAnimationFrame(step)
    })`)
    metrics.collapsedScroll = scroll
    const end = await state()
    record('scroll-avoidance-smooth', !!scroll && scroll.longFrames === 0 && scroll.p95Ms <= 34 && end.robot !== null && !rectOverlap(end.robot, end.next) && !rectOverlap(end.robot, end.prev),
      { scroll, finalRobot: roundRect(end.robot) })
    await screenshot('06-scroll-bottom-avoids')
  }

  // 6. Readme mode at 390x720 also keeps the pager clickable.
  {
    const s0 = await prepare({ theme: 'light', view: 'readme', scroll: 'bottom' })
    await screenshot('07-readme-bottom')
    const point = s0.next ? [s0.next.x + s0.next.w / 2, s0.next.y + 7] : [0, 0]
    const hit = await elementAt(point[0], point[1])
    record('readme-avoids-pager', !rectOverlap(s0.robot, s0.prev) && !rectOverlap(s0.robot, s0.next) && !!hit?.inNext,
      { robot: roundRect(s0.robot), prev: roundRect(s0.prev), next: roundRect(s0.next), point: point.map(round), hit })
    if (hit?.inNext) {
      await clickAt(point[0], point[1], 550)
      const s1 = await state()
      record('readme-visible-click-switches', s1.title.startsWith('第 3 课') && s1.dialog === null && Math.abs(s1.reader?.scrollTop ?? 99) < 1, { title: s1.title, scrollTop: s1.reader?.scrollTop, dialog: !!s1.dialog })
    } else {
      record('readme-visible-click-switches', false, { reason: 'next button edge not hit', next: roundRect(s0.next), hit })
    }
  }

  // 7. Bubble drag/resize regression on a desktop viewport.
  {
    const s0 = await prepare({ theme: 'light', w: 1024, h: 800, view: 'readme', scroll: 'bottom' })
    if (s0.robot) await clickAt(s0.robot.x + s0.robot.w / 2, s0.robot.y + s0.robot.h / 2, 550)
    const opened = await state()
    const before = roundRect(opened.dialog)
    const head = await rectOf('.lr-tutorHead')
    if (head) await dragSlow(head.x + 110, head.y + 24, head.x + 50, head.y - 10)
    await sleep(200)
    const moved = await state()
    const movedRect = roundRect(moved.dialog)
    record('bubble-drag-regression', before !== null && movedRect !== null && (Math.abs(movedRect.x - before.x) > 20 || Math.abs(movedRect.y - before.y) > 10),
      { before, after: movedRect })
    const resize = await rectOf('.lr-tutorResize')
    if (resize) await dragSlow(resize.cx, resize.cy, resize.cx + 44, resize.cy)
    await sleep(220)
    const resized = await state()
    const resizedRect = roundRect(resized.dialog)
    record('bubble-resize-regression', before !== null && resizedRect !== null && resizedRect.w > (movedRect?.w ?? 0) + 10 && resizedRect.w <= 760.5,
      { before: movedRect, after: resizedRect })
    await screenshot('08-bubble-drag-resize')
    await clickSelector('.lr-tutorClose')
    await sleep(450)
  }

  metrics.errors = errors
  record('runtime-errors-none', errors.length === 0, { errors })
  const result = {
    label,
    generatedAt: new Date().toISOString(),
    environment: 'isolated Vite visual harness + Headless Chrome CDP; synthetic pager-tutor chat facade, no model calls; not real DSH Desktop',
    checks,
    metrics,
    failures,
    errors,
  }
  await writeFile(join(evidenceDir, `pager-tutor-${label}.json`), JSON.stringify(result, null, 2))
  console.log(JSON.stringify({ label, total: Object.keys(checks).length, failures, errors: errors.length }, null, 2))
  if (failures.length > 0) process.exitCode = 1
} finally {
  try { ws?.close() } catch { /* closed */ }
  try { chrome.kill() } catch { /* exited */ }
  try { server.close() } catch { /* closed */ }
  await sleep(250)
  await rm(profile, { recursive: true, force: true }).catch(() => {})
}
