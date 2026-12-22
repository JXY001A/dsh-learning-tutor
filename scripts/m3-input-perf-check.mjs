// Tutor composer typing benchmark: Vite visual harness + Headless Chrome CDP.
// Measures main-thread cost of typing in the real LessonWorkspace/TutorDrawer tree.
// Usage: node scripts/m3-input-perf-check.mjs <before|after>
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createServer } from 'vite'

const label = process.argv[2] || 'after'
const sleep = ms => new Promise(r => setTimeout(r, ms))
const repoRoot = process.cwd()
const evidenceDir = resolve(repoRoot, 'input-lag-evidence')
await mkdir(evidenceDir, { recursive: true })

const server = await createServer({ configFile: resolve(repoRoot, 'vite.visual.config.ts') })
await server.listen()
const port = server.httpServer.address().port
const profile = await mkdtemp(join(tmpdir(), 'm3-input-perf-'))
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', [
  '--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars',
  '--remote-debugging-port=0', '--remote-allow-origins=*',
  '--user-data-dir=' + profile, '--window-size=1160,900', 'about:blank',
], { stdio: 'ignore' })

let ws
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
  })
  const send = (method, params = {}) => new Promise((ok, no) => {
    const id = nextId++; pending.set(id, { ok, no }); ws.send(JSON.stringify({ id, method, params }))
  })
  const evaluate = async expression => {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails).slice(0, 800))
    return result.result?.value
  }
  const mouse = (type, x, y) => send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mousePressed' || type === 'mouseReleased' ? 1 : 0 })
  const clickAt = async (x, y, wait = 100) => {
    await mouse('mouseMoved', x, y); await sleep(20)
    await mouse('mousePressed', x, y); await sleep(25); await mouse('mouseReleased', x, y)
    if (wait) await sleep(wait)
  }
  const center = sel => evaluate(`(()=>{const b=document.querySelector(${JSON.stringify(sel)})?.getBoundingClientRect(); return b?{x:b.x+b.width/2,y:b.y+b.height/2,w:b.width,h:b.height}:null})()`)
  const summary = events => {
    const wanted = { Layout: 'layout', UpdateLayoutTree: 'updateLayoutTree', Paint: 'paint', PrePaint: 'prePaint', EventDispatch: 'eventDispatch', FunctionCall: 'functionCall', RunTask: 'runTask' }
    const out = {}
    for (const event of events) {
      if (event.ph !== 'X' || typeof event.dur !== 'number') continue
      const key = wanted[event.name]
      if (!key) continue
      const row = out[key] ??= { count: 0, totalMs: 0, maxMs: 0 }
      row.count += 1; row.totalMs += event.dur / 1000; row.maxMs = Math.max(row.maxMs, event.dur / 1000)
    }
    for (const row of Object.values(out)) { row.totalMs = Math.round(row.totalMs * 10) / 10; row.maxMs = Math.round(row.maxMs * 10) / 10 }
    return out
  }

  await send('Page.enable')
  await send('Runtime.enable')
  await send('Emulation.setDeviceMetricsOverride', { width: 1160, height: 900, deviceScaleFactor: 1, mobile: false })
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] })

  const url = `http://127.0.0.1:${port}/tests/visual/index.html?w=1160&h=900&theme=light&scenario=m3-input-bench`
  await send('Page.navigate', { url })
  await sleep(900)
  await evaluate('localStorage.clear()')
  await send('Page.reload')
  await sleep(1000)
  await evaluate("document.querySelector('.lr-courseMainBtn')?.click()")
  await sleep(900)
  const robot = await center('.lr-tutorRobot')
  if (robot === null) throw new Error('tutor robot not found')
  await clickAt(robot.x, robot.y, 0)
  for (let i = 0; i < 80; i++) {
    if (await evaluate("!!document.querySelector('.lr-tutorTextarea')")) break
    await sleep(100)
  }
  await sleep(500)
  const counts = await evaluate(`(()=>{const a=document.querySelector('.lr-article'); const d=document.querySelector('.lr-tutor'); return {articleNodes:a?a.querySelectorAll('*').length:0,tutorNodes:d?d.querySelectorAll('*').length:0,messages:d?d.querySelectorAll('.lr-tutorMsg').length:0,textarea:!!document.querySelector('.lr-tutorTextarea')}})()`)
  console.log(JSON.stringify({ counts }))

  await evaluate("document.querySelector('.lr-tutorTextarea').focus()")
  await evaluate(`(() => {
    window.__inputLayout = { rectCalls: 0, scrollHeightReads: 0, mutations: 0 }
    window.__origRect = Element.prototype.getBoundingClientRect
    Element.prototype.getBoundingClientRect = function () { window.__inputLayout.rectCalls += 1; return window.__origRect.call(this) }
    window.__origScrollHeight = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollHeight')
    Object.defineProperty(Element.prototype, 'scrollHeight', {
      configurable: true,
      get() { window.__inputLayout.scrollHeightReads += 1; return window.__origScrollHeight?.get?.call(this) ?? 0 },
    })
    const area = document.querySelector('.lr-tutorTextarea')
    window.__inputMutations = new MutationObserver(records => { window.__inputLayout.mutations += records.length })
    if (area) window.__inputMutations.observe(area, { attributes: true, childList: true, characterData: true, subtree: true })
    return true
  })()`)
  await evaluate(`(() => {
    window.__inputLag = { frames: [], longtasks: [] }
    window.__inputLagStop = false
    let last = performance.now()
    const loop = t => { if (window.__inputLagStop) return; window.__inputLag.frames.push(t - last); last = t; requestAnimationFrame(loop) }
    requestAnimationFrame(loop)
    window.__longTaskObserver = new PerformanceObserver(list => {
      for (const entry of list.getEntries()) window.__inputLag.longtasks.push({ startTime: entry.startTime, duration: entry.duration })
    })
    window.__longTaskObserver.observe({ type: 'longtask', buffered: false })
    return true
  })()`)

  const text = '为什么要除以向量的长度才能比较方向呢'
  const dispatchTimes = []
  traceEvents.length = 0
  const traceDonePromise = new Promise(res => { traceDone = res })
  await send('Tracing.start', { categories: 'devtools.timeline,disabled-by-default-devtools.timeline', transferMode: 'ReportEvents' })
  const started = await evaluate('performance.now()')
  for (const ch of [...text]) {
    const t0 = performance.now()
    await send('Input.insertText', { text: ch })
    dispatchTimes.push(performance.now() - t0)
    await sleep(60)
  }
  const ended = await evaluate('performance.now()')
  await send('Tracing.end')
  await Promise.race([traceDonePromise, sleep(3000)])
  const raw = await evaluate(`(() => {
    window.__inputLagStop = true
    window.__longTaskObserver.disconnect()
    window.__inputMutations.disconnect()
    Element.prototype.getBoundingClientRect = window.__origRect
    if (window.__origScrollHeight) Object.defineProperty(Element.prototype, 'scrollHeight', window.__origScrollHeight)
    return { frames: window.__inputLag.frames, longtasks: window.__inputLag.longtasks, layout: window.__inputLayout, value: document.querySelector('.lr-tutorTextarea').value }
  })()`)
  await sleep(200)

  const frames = raw.frames.slice(1).sort((a, b) => a - b)
  const p95 = frames.length === 0 ? 0 : frames[Math.min(frames.length - 1, Math.ceil(frames.length * 0.95) - 1)]
  const round = n => Math.round(n * 10) / 10
  const metrics = {
    charsTyped: [...text].length,
    textareaValueMatches: raw.value === text,
    dispatchMs: { avg: round(dispatchTimes.reduce((a, b) => a + b, 0) / dispatchTimes.length), max: round(Math.max(...dispatchTimes)) },
    frameCount: frames.length,
    frameIntervalAvgMs: round(frames.reduce((a, b) => a + b, 0) / Math.max(1, frames.length)),
    frameIntervalP95Ms: round(p95),
    frameIntervalMaxMs: round(frames.length ? Math.max(...frames) : 0),
    longFramesOver50ms: frames.filter(dt => dt > 50).length,
    longFrameMs: frames.filter(dt => dt > 50).map(round),
    longtaskCount: raw.longtasks.length,
    longtaskTotalMs: round(raw.longtasks.reduce((a, b) => a + b.duration, 0)),
    longtaskMaxMs: round(raw.longtasks.reduce((a, b) => Math.max(a, b.duration), 0)),
    elapsedMs: round(ended - started),
    layout: raw.layout,
    trace: summary(traceEvents),
  }
  const result = { label, timestamp: new Date().toISOString(), environment: { viewport: '1160x900', scenario: 'm3-bench', harness: 'Vite visual harness + Headless Chrome CDP (synthetic chat, no model calls)' }, counts, metrics, errors }
  await writeFile(join(evidenceDir, `input-${label}.json`), JSON.stringify(result, null, 2) + '\n')
  console.log(JSON.stringify(result, null, 2))
  if (errors.length > 0) process.exitCode = 1
} finally {
  try { ws?.close() } catch { /* ignore */ }
  chrome.kill('SIGKILL')
  await server.close()
  await rm(profile, { recursive: true, force: true }).catch(() => {})
}
