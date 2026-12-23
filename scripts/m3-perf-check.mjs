// M3.1.1 performance & long-conversation interaction benchmark.
// Vite visual harness + Headless Chrome CDP; long synthetic transcript (20 messages).
// Usage: node scripts/m3-perf-check.mjs <before|after>
import { spawn, spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createServer } from 'vite'

const label = process.argv[2] || 'after'
const sleep = ms => new Promise(r => setTimeout(r, ms))
const repoRoot = process.cwd()
const evidenceDir = resolve(repoRoot, 'M3.1.1-evidence')
const recordsDir = join(evidenceDir, `perf-${label}-frames`)
await mkdir(evidenceDir, { recursive: true })
await rm(recordsDir, { recursive: true, force: true })
await mkdir(recordsDir, { recursive: true })

const server = await createServer({ configFile: resolve(repoRoot, 'vite.visual.config.ts') })
await server.listen()
const port = server.httpServer.address().port
const profile = await mkdtemp(join(tmpdir(), 'm311-perf-'))
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', [
  '--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars',
  '--remote-debugging-port=0', '--remote-allow-origins=*',
  '--user-data-dir=' + profile, '--window-size=1160,900', 'about:blank',
], { stdio: 'ignore' })

let ws
const metrics = {}
const checks = {}
try {
  let debugPort
  for (let i = 0; i < 150 && !debugPort; i++) {
    if (existsSync(join(profile, 'DevToolsActivePort'))) debugPort = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0].trim()
    else await sleep(100)
  }
  const targets = await (await fetch('http://127.0.0.1:' + debugPort + '/json/list')).json()
  const page = targets.find(x => x.type === 'page')
  ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((ok, no) => { ws.addEventListener('open', ok, { once: true }); ws.addEventListener('error', no, { once: true }) })
  let nextId = 1
  const pending = new Map()
  const errors = []
  const traceEvents = []
  const screencast = { active: false, frames: [] }
  let traceDone = null
  ws.addEventListener('message', event => {
    const message = JSON.parse(event.data)
    if (message.id !== undefined && pending.has(message.id)) {
      const p = pending.get(message.id); pending.delete(message.id)
      if (message.error) p.no(new Error(JSON.stringify(message.error))); else p.ok(message.result)
    }
    if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails?.exception?.description ?? message.params.exceptionDetails?.text)
    if (message.method === 'Tracing.dataCollected') traceEvents.push(...(message.params.value ?? []))
    if (message.method === 'Tracing.tracingComplete' && traceDone) { const done = traceDone; traceDone = null; done() }
    if (message.method === 'Page.screencastFrame') {
      if (screencast.active) screencast.frames.push(Buffer.from(message.params.data, 'base64'))
      send('Page.screencastFrameAck', { sessionId: message.params.sessionId }).catch(() => {})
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
  const clickAt = async (x, y, wait = 100) => { await mouse('mouseMoved', x, y); await sleep(20); await mouse('mousePressed', x, y, { buttons: 1 }); await sleep(25); await mouse('mouseReleased', x, y, { buttons: 0 }); if (wait) await sleep(wait) }
  const dragSlow = async (x1, y1, x2, y2, steps = 30, stepDelay = 18) => {
    await mouse('mouseMoved', x1, y1); await sleep(20); await mouse('mousePressed', x1, y1, { buttons: 1 }); await sleep(35)
    for (let i = 1; i <= steps; i++) {
      const t = i / steps
      await mouse('mouseMoved', x1 + (x2 - x1) * t, y1 + (y2 - y1) * t, { buttons: 1 })
      await sleep(stepDelay)
    }
    await mouse('mouseReleased', x2, y2, { buttons: 0 }); await sleep(120)
  }
  const urlFor = (theme = 'light', w = 1160, h = 900) => `http://127.0.0.1:${port}/tests/visual/index.html?w=${w}&h=${h}&theme=${theme}&scenario=m3-bench`
  const openLesson = async (theme = 'light', w = 1160, h = 900, clear = true) => {
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false })
    await send('Page.navigate', { url: urlFor(theme, w, h) })
    await sleep(900)
    if (clear) { await evaluate('localStorage.clear()'); await send('Page.reload'); await sleep(900) }
    await evaluate("document.querySelector('.lr-courseMainBtn')?.click()")
    await sleep(700)
  }
  const panel = () => evaluate(`(()=>{const d=document.querySelector('.lr-tutor'); if(!d) return null; const r=d.getBoundingClientRect(); const body=d.querySelector('.lr-tutorBody'); return {
    x:r.x,y:r.y,w:r.width,h:r.height,left:d.style.left,top:d.style.top,width:d.style.width,height:d.style.height,
    mode:d.getAttribute('data-mode'), pinned:d.getAttribute('data-pinned'), morphing:d.getAttribute('data-morphing'),
    messages:d.querySelectorAll('.lr-tutorMsg').length, nodes:d.querySelectorAll('*').length, bodyScrollHeight:body?body.scrollHeight:0,
  }})()`)
  const robotCenter = () => evaluate("(()=>{const b=document.querySelector('.lr-tutorRobot').getBoundingClientRect();return {x:b.x+b.width/2,y:b.y+b.height/2,w:b.width,h:b.height}})()")
  const rectOf = sel => evaluate(`(()=>{const b=document.querySelector(${JSON.stringify(sel)})?.getBoundingClientRect(); return b?{x:b.x,y:b.y,w:b.width,h:b.height,cx:b.x+b.width/2,cy:b.y+b.height/2}:null})()`)
  const screenshot = async (name) => {
    const result = await send('Page.captureScreenshot', { format: 'png', fromSurface: true })
    await writeFile(join(evidenceDir, name + '.png'), Buffer.from(result.data, 'base64'))
  }
  const armPerf = async spec => {
    await evaluate(`(() => {
      const spec = ${JSON.stringify(spec)}
      window.__perfResult = null
      window.__perfPromise = new Promise(resolve => {
        const state = { start: null, first: null, frames: [], last: null }
        const firstVisible = () => {
          const d = document.querySelector('.lr-tutor')
          if (spec.kind === 'open') return !!d && d.getBoundingClientRect().width > 1
          if (spec.kind === 'close') return !d || d.getAttribute('data-morphing') === 'closing'
          if (spec.kind === 'drag') { if (!d || !spec.initial) return false; const r = d.getBoundingClientRect(); return Math.abs(r.x - spec.initial.x) > 1 || Math.abs(r.y - spec.initial.y) > 1 }
          if (spec.kind === 'resize') { if (!d || !spec.initial) return false; const r = d.getBoundingClientRect(); return Math.abs(r.width - spec.initial.w) > 1 || Math.abs(r.height - spec.initial.h) > 1 }
          return true
        }
        const begin = () => { if (state.start === null) { state.start = performance.now(); state.last = state.start } }
        const onClick = () => begin()
        const onPointerDown = () => begin()
        if (spec.kind === 'open' || spec.kind === 'close') document.addEventListener('click', onClick, true)
        else window.addEventListener('pointerdown', onPointerDown, true)
        let stopped = false
        const finish = () => {
          if (stopped) return
          stopped = true
          document.removeEventListener('click', onClick, true)
          window.removeEventListener('pointerdown', onPointerDown, true)
          const frames = state.frames
          const sorted = [...frames].sort((a, b) => a - b)
          const p95 = sorted.length === 0 ? 0 : sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)]
          const long = frames.filter(dt => dt > 50)
          window.__perfResult = {
            kind: spec.kind,
            firstFrameMs: state.first === null ? null : Math.round(state.first * 10) / 10,
            frameCount: frames.length,
            frameIntervalP95Ms: Math.round(p95 * 10) / 10,
            maxFrameMs: frames.length ? Math.round(Math.max(...frames) * 10) / 10 : 0,
            longFramesOver50ms: long.length,
            longFrameMs: long.map(v => Math.round(v * 10) / 10),
            wallMs: state.start === null ? 0 : Math.round((performance.now() - state.start) * 10) / 10,
          }
          resolve(window.__perfResult)
        }
        const loop = t => {
          if (state.start !== null) {
            if (state.last !== null) state.frames.push(t - state.last)
            if (state.first === null && firstVisible()) state.first = t - state.start
            state.last = t
            if (t - state.start >= spec.durationMs) { finish(); return }
          }
          requestAnimationFrame(loop)
        }
        requestAnimationFrame(loop)
      })
      return true
    })()`)
  }
  const readPerf = () => evaluate('window.__perfPromise')
  const traceSummary = events => {
    const wanted = {
      Layout: 'layout', UpdateLayoutTree: 'updateLayoutTree', RecalculateStyles: 'recalculateStyles', Paint: 'paint', PrePaint: 'prePaint',
      Layerize: 'layerize', CompositeLayers: 'compositeLayers', RasterTask: 'rasterTask', FireAnimationFrame: 'animationFrame',
      EventDispatch: 'eventDispatch', FunctionCall: 'functionCall', RunTask: 'runTask', Commit: 'commit',
    }
    const out = {}
    const fnTotals = new Map()
    for (const event of events) {
      if (event.ph !== 'X' || typeof event.dur !== 'number') continue
      if (event.name === 'FunctionCall') {
        const fn = event.args?.data?.functionName ?? event.args?.data?.url ?? 'unknown'
        const row = fnTotals.get(fn) ?? { totalMs: 0, maxMs: 0, count: 0 }
        row.totalMs += event.dur / 1000
        row.maxMs = Math.max(row.maxMs, event.dur / 1000)
        row.count += 1
        fnTotals.set(fn, row)
      }
      const key = wanted[event.name]
      if (!key) continue
      const row = out[key] ??= { count: 0, totalMs: 0, maxMs: 0 }
      row.count += 1
      row.totalMs += event.dur / 1000
      row.maxMs = Math.max(row.maxMs, event.dur / 1000)
    }
    for (const row of Object.values(out)) { row.totalMs = Math.round(row.totalMs * 10) / 10; row.maxMs = Math.round(row.maxMs * 10) / 10 }
    out.topFunctions = [...fnTotals.entries()].sort((a, b) => b[1].totalMs - a[1].totalMs).slice(0, 12).map(([name, row]) => ({ name, count: row.count, totalMs: Math.round(row.totalMs * 10) / 10, maxMs: Math.round(row.maxMs * 10) / 10 }))
    return out
  }

  await send('Page.enable')
  await send('Runtime.enable')
  await send('Emulation.setDeviceMetricsOverride', { width: 1160, height: 900, deviceScaleFactor: 1, mobile: false })
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] })

  // 1. Performance metrics: long conversation open / close / drag / resize.
  await openLesson('light')
  const robot = await robotCenter()
  await armPerf({ kind: 'open', durationMs: 750 })
  await clickAt(robot.x, robot.y, 0)
  metrics.open = await readPerf()
  await sleep(300)
  const opened = await panel()
  metrics.dialog = opened ? { messages: opened.messages, nodes: opened.nodes, bodyScrollHeight: opened.bodyScrollHeight, frame: { w: Math.round(opened.w), h: Math.round(opened.h) } } : null
  checks.longOpen = opened !== null && opened.messages >= 20 && opened.nodes > 1000
  await screenshot(`perf-${label}-long-open`)

  const closeBtn = await rectOf('.lr-tutorClose')
  if (closeBtn) {
    await armPerf({ kind: 'close', durationMs: 500 })
    await clickAt(closeBtn.cx, closeBtn.cy, 0)
    metrics.close = await readPerf()
    await sleep(250)
  }
  checks.closedAfterClose = (await panel()) === null

  const robot2 = await robotCenter()
  await clickAt(robot2.x, robot2.y, 450)
  const p0 = await panel()
  const headerPt = await evaluate("(()=>{const h=document.querySelector('.lr-tutorHead').getBoundingClientRect();return {x:h.x+120,y:h.y+28}})()")
  await mouse('mouseMoved', headerPt.x, headerPt.y)
  await armPerf({ kind: 'drag', durationMs: 750, initial: p0 ? { x: p0.x, y: p0.y } : null })
  await dragSlow(headerPt.x, headerPt.y, headerPt.x - 170, headerPt.y - 100, 30, 18)
  metrics.drag = await readPerf()
  const pAfterDrag = await panel()
  checks.dragMoved = p0 !== null && pAfterDrag !== null && Math.abs(pAfterDrag.x - p0.x) > 60 && Math.abs(pAfterDrag.y - p0.y) > 30
  checks.dragPinned = pAfterDrag?.pinned === 'true'

  const rightHandle = await rectOf('.lr-tutorResize')
  await mouse('mouseMoved', rightHandle.cx, rightHandle.cy)
  await armPerf({ kind: 'resize', durationMs: 750, initial: pAfterDrag ? { w: pAfterDrag.w, h: pAfterDrag.h } : null })
  await dragSlow(rightHandle.cx, rightHandle.cy, rightHandle.cx + 90, rightHandle.cy, 28, 18)
  metrics.resize = await readPerf()
  const pAfterResize = await panel()
  checks.resizeGrew = pAfterResize !== null && pAfterDrag !== null && pAfterResize.w - pAfterDrag.w > 70
  checks.resizePinned = pAfterResize?.pinned === 'true'
  await screenshot(`perf-${label}-after-drag-resize`)

  // Additional functional resize/max/reverse checks on the long conversation.
  const right2 = await rectOf('.lr-tutorResize')
  const pResizeBase = await panel()
  await dragSlow(right2.cx, right2.cy, right2.cx - 40, right2.cy, 16, 16)
  const pShrink = await panel()
  checks.resizeShrank = pShrink !== null && pResizeBase !== null && pShrink.w < pResizeBase.w - 20
  const bottom = await rectOf('.lr-tutorResizeHeight')
  const pBottomBase = await panel()
  await dragSlow(bottom.cx, bottom.cy, bottom.cx, bottom.cy + 40, 16, 16)
  const pTaller = await panel()
  checks.resizeHeightGrew = pTaller !== null && pBottomBase !== null && pTaller.h > pBottomBase.h + 20
  const corner = await rectOf('.lr-tutorResizeCorner')
  const pCornerBase = await panel()
  await dragSlow(corner.x + Math.min(corner.w / 2, 8), corner.y + Math.min(corner.h / 2, 8), corner.x + 38, corner.y + 28, 16, 16)
  const pCorner = await panel()
  checks.resizeCornerGrew = pCorner !== null && pCornerBase !== null && pCorner.w > pCornerBase.w + 10 && pCorner.h > pCornerBase.h + 5
  const beforeMax = await panel()
  await evaluate("document.querySelector('.lr-tutorMaxBtn')?.click()")
  await sleep(180)
  const maxed = await panel()
  await evaluate("document.querySelector('.lr-tutorMaxBtn')?.click()")
  await sleep(180)
  const restored = await panel()
  checks.maxRestore = maxed !== null && beforeMax !== null && restored !== null
    && maxed.mode === 'expanded' && maxed.w > beforeMax.w + 100 && restored.mode !== 'expanded'
    && Math.abs(restored.x - beforeMax.x) < 1 && Math.abs(restored.y - beforeMax.y) < 1
    && Math.abs(restored.w - beforeMax.w) < 1 && Math.abs(restored.h - beforeMax.h) < 1
  const closeBtn2 = await rectOf('.lr-tutorClose')
  await clickAt(closeBtn2.cx, closeBtn2.cy, 0)
  await sleep(70)
  const midClose = await panel()
  await evaluate("document.querySelector('.lr-tutorClose')?.click()")
  await sleep(380)
  const afterReverse = await panel()
  checks.fastReverse = midClose?.morphing === 'closing' && afterReverse !== null && afterReverse.morphing === null
  await evaluate("document.querySelector('.lr-tutorClose')?.click()")
  await sleep(420)
  checks.closedAfterReverse = (await panel()) === null

  // 2. Trace run for layout/style/paint counts on open + drag + resize.
  await openLesson('light')
  traceEvents.length = 0
  const traceDonePromise = new Promise(res => { traceDone = res })
  await send('Tracing.start', { categories: 'devtools.timeline,disabled-by-default-devtools.timeline,disabled-by-default-devtools.timeline.frame', transferMode: 'ReportEvents' })
  const robot3 = await robotCenter()
  await clickAt(robot3.x, robot3.y, 360)
  const head3 = await rectOf('.lr-tutorHead')
  await dragSlow(head3.x + 100, head3.y + 28, head3.x - 60, head3.y - 60, 10, 16)
  const right3 = await rectOf('.lr-tutorResize')
  await dragSlow(right3.cx, right3.cy, right3.cx + 60, right3.cy, 10, 16)
  await send('Tracing.end')
  await Promise.race([traceDonePromise, sleep(3000)])
  metrics.trace = traceSummary(traceEvents)
  checks.traceCaptured = traceEvents.length > 0

  // 3. Narrow viewport on long conversation.
  await openLesson('light', 390, 800)
  const narrowRobot = await robotCenter()
  await clickAt(narrowRobot.x, narrowRobot.y, 420)
  const narrowPanel = await panel()
  checks.narrowOpened = narrowPanel !== null && narrowPanel.x >= 0 && narrowPanel.y >= 0 && narrowPanel.x + narrowPanel.w <= 390.5 && narrowPanel.y + narrowPanel.h <= 800.5
  const narrowHandles = await evaluate("(()=>{const ids=['.lr-tutorResize','.lr-tutorResizeHeight','.lr-tutorResizeCorner']; return ids.map(s=>{const b=document.querySelector(s)?.getBoundingClientRect(); return b?{s,x:b.x,y:b.y,w:b.width,h:b.height}:null})})()")
  checks.narrowHandlesPresent = narrowHandles.every(Boolean)
  await screenshot(`perf-${label}-narrow`)
  await evaluate("document.querySelector('.lr-tutorClose')?.click()")
  await sleep(400)

  // 4. Dark theme on long conversation.
  await openLesson('dark')
  const darkCollapsedFilter = await evaluate("getComputedStyle(document.querySelector('.lr-tutorRobot .lr-cat')).filter")
  const darkRobot = await robotCenter()
  await clickAt(darkRobot.x, darkRobot.y, 420)
  const darkPanel = await panel()
  const darkHeaderFilter = await evaluate("getComputedStyle(document.querySelector('.lr-tutorHeadCatBtn')).filter")
  checks.darkOpened = darkPanel !== null && darkCollapsedFilter.includes('invert(1)') && darkHeaderFilter.includes('invert(1)')
  await screenshot(`perf-${label}-dark`)
  await evaluate("document.querySelector('.lr-tutorClose')?.click()")
  await sleep(400)

  // 5. Short screencast recording: open -> drag -> resize -> close (long conversation, light).
  await openLesson('light')
  screencast.frames = []
  screencast.active = true
  await send('Page.startScreencast', { format: 'jpeg', quality: 72, maxWidth: 1160, maxHeight: 900, everyNthFrame: 1 })
  const recRobot = await robotCenter()
  await clickAt(recRobot.x, recRobot.y, 520)
  const recHead = await rectOf('.lr-tutorHead')
  await dragSlow(recHead.x + 100, recHead.y + 28, recHead.x - 80, recHead.y - 60, 16, 18)
  const recHandle = await rectOf('.lr-tutorResize')
  await dragSlow(recHandle.cx, recHandle.cy, recHandle.cx + 80, recHandle.cy, 16, 18)
  const recClose = await rectOf('.lr-tutorClose')
  await clickAt(recClose.cx, recClose.cy, 450)
  await send('Page.stopScreencast')
  screencast.active = false
  const gifPath = join(evidenceDir, `perf-${label}-recording.gif`)
  if (screencast.frames.length > 1) {
    for (let i = 0; i < screencast.frames.length; i++) await writeFile(join(recordsDir, String(i + 1).padStart(3, '0') + '.jpg'), screencast.frames[i])
    const ff = spawnSync('ffmpeg', ['-y', '-framerate', '12', '-i', join(recordsDir, '%03d.jpg'), '-vf', 'scale=580:-1:flags=lanczos,split[s0][s1];[s0]palettegen=max_colors=128[p];[s1][p]paletteuse=dither=bayer:bayer_scale=3', gifPath], { encoding: 'utf8' })
    await writeFile(join(evidenceDir, `perf-${label}-recording.log`), `${ff.stdout ?? ''}${ff.stderr ?? ''}`)
  }
  checks.recordingFrames = screencast.frames.length
  checks.recordingGif = existsSync(gifPath) ? gifPath : null

  checks.errors = errors
  const failures = Object.entries(checks).filter(([, v]) => typeof v === 'boolean' && v === false).map(([key]) => key)
  checks.failures = failures
  const result = { label, timestamp: new Date().toISOString(), environment: { viewport: '1160x900', scenario: 'm3-bench', messagesSeeded: 20, harness: 'Vite visual harness + Headless Chrome CDP (synthetic chat facade, no model calls)' }, metrics, checks }
  await writeFile(join(evidenceDir, `perf-${label}.json`), JSON.stringify(result, null, 2) + '\n')
  console.log(JSON.stringify(result, null, 2))
  if (failures.length > 0 || errors.length > 0) process.exitCode = 1
} finally {
  try { ws?.close() } catch { /* ignore */ }
  chrome.kill('SIGKILL')
  await server.close()
  await rm(profile, { recursive: true, force: true }).catch(() => {})
  await rm(recordsDir, { recursive: true, force: true }).catch(() => {})
}
