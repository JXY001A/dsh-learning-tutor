// M3.1.1 cat open/close/reverse + top-left grip + frame metrics regression.
// Vite visual harness + Headless Chrome CDP; real pointer events and screencast GIFs.
// Usage: node scripts/m3-cat-motion-check.mjs [after|before]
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
await mkdir(evidenceDir, { recursive: true })
const server = await createServer({ configFile: resolve(repoRoot, 'vite.visual.config.ts') })
await server.listen()
const port = server.httpServer.address().port
const profile = await mkdtemp(join(tmpdir(), 'm311-motion-'))
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', [
  '--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars',
  '--remote-debugging-port=0', '--remote-allow-origins=*',
  '--user-data-dir=' + profile, '--window-size=1160,900', 'about:blank',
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
const round = v => typeof v === 'number' ? Math.round(v * 10) / 10 : v
const roundRect = r => r ? { x: round(r.x), y: round(r.y), w: round(r.w), h: round(r.h), right: round(r.x + r.w), bottom: round(r.y + r.h) } : null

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
  const screencast = { active: false, frames: [] }
  ws.addEventListener('message', async event => {
    let raw = event.data
    if (typeof raw !== 'string') raw = Buffer.isBuffer(raw) ? raw.toString('utf8') : typeof raw.text === 'function' ? await raw.text() : String(raw)
    const message = JSON.parse(raw)
    if (message.id !== undefined && pending.has(message.id)) {
      const p = pending.get(message.id); pending.delete(message.id)
      if (message.error) p.no(new Error(JSON.stringify(message.error))); else p.ok(message.result)
    }
    if (message.method === 'Runtime.exceptionThrown') errors.push(String(message.params.exceptionDetails?.exception?.description ?? message.params.exceptionDetails?.text ?? '').slice(0, 600))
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
  const clickAt = async (x, y, wait = 80) => {
    await mouse('mouseMoved', x, y); await sleep(6)
    await mouse('mousePressed', x, y, { buttons: 1 }); await sleep(8)
    await mouse('mouseReleased', x, y, { buttons: 0 })
    if (wait) await sleep(wait)
  }
  const dragSlow = async (x1, y1, x2, y2, steps = 16, stepDelay = 12) => {
    await mouse('mouseMoved', x1, y1); await sleep(16)
    await mouse('mousePressed', x1, y1, { buttons: 1 }); await sleep(25)
    for (let i = 1; i <= steps; i++) {
      const t = i / steps
      await mouse('mouseMoved', x1 + (x2 - x1) * t, y1 + (y2 - y1) * t, { buttons: 1 })
      await sleep(stepDelay)
    }
    await mouse('mouseReleased', x2, y2, { buttons: 0 }); await sleep(160)
  }
  const rectOf = selector => evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)}); if(!e) return null; const r=e.getBoundingClientRect(); const s=getComputedStyle(e); return {x:r.x,y:r.y,w:r.width,h:r.height,right:r.right,bottom:r.bottom,cx:r.x+r.width/2,cy:r.y+r.height/2,display:s.display,visibility:s.visibility,opacity:s.opacity}})()`)
  const setup = async ({ scenario = 'm3-bench', theme = 'light', w = 1160, h = 900, reduced = false, clear = true } = {}) => {
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false })
    await send('Emulation.setEmulatedMedia', { features: reduced ? [{ name: 'prefers-reduced-motion', value: 'reduce' }] : [{ name: 'prefers-reduced-motion', value: 'no-preference' }] })
    await send('Page.navigate', { url: `http://127.0.0.1:${port}/tests/visual/index.html?w=${w}&h=${h}&theme=${theme}&scenario=${scenario}` })
    await sleep(750)
    if (clear) await evaluate('localStorage.clear()')
    await send('Page.reload'); await sleep(750)
    await evaluate("document.querySelector('.lr-courseMainBtn')?.click()"); await sleep(550)
  }
  const armMeasure = async (kind, duration = 650) => evaluate(`(spec => {
    window.__m = { kind: spec.kind, start: null, click2: null, frames: [], done: false, duration: spec.duration }
    let fired = 0
    const onClick = () => {
      fired += 1
      if (window.__m.start === null) {
        window.__m.start = performance.now()
        let last = window.__m.start
        const tick = () => {
          const t = performance.now()
          const panel = document.querySelector('.lr-tutor')
          const shell = document.querySelector('.lr-tutorShell')
          const body = document.querySelector('.lr-tutorBody')
          const cat = document.querySelector('.lr-tutorHeadCatBtn')
          const robot = document.querySelector('.lr-tutorRobot')
          const sr = shell ? shell.getBoundingClientRect() : null
          const pr = panel ? panel.getBoundingClientRect() : null
          const br = body ? body.getBoundingClientRect() : null
          const rr = robot ? robot.getBoundingClientRect() : null
          const msgs = Array.from(document.querySelectorAll('.lr-tutorMsg'))
          let visibleMsgs = 0
          if (br) for (const msg of msgs) { const r = msg.getBoundingClientRect(); if (r.width > 0 && r.height > 0 && r.bottom > br.top && r.top < br.bottom) visibleMsgs += 1 }
          window.__m.frames.push({
            t: Math.round(t - window.__m.start),
            dt: Math.round((t - last) * 10) / 10,
            panel: !!panel,
            shellW: sr ? Math.round(sr.width * 10) / 10 : null,
            shellH: sr ? Math.round(sr.height * 10) / 10 : null,
            shellOpacity: shell ? Number(getComputedStyle(shell).opacity) : null,
            shellTransform: shell ? getComputedStyle(shell).transform : null,
            catFilter: cat ? getComputedStyle(cat).filter : null,
            msgs: msgs.length,
            visibleMsgs,
            emptyVisible: !!document.querySelector('.lr-tutorEmpty'),
            morph: panel ? panel.getAttribute('data-morphing') : null,
            robotVisible: robot ? getComputedStyle(robot).visibility !== 'hidden' && getComputedStyle(robot).opacity !== '0' : false,
            hits: document.querySelectorAll('.lr-tutorReverseHit').length,
            panelRect: pr ? { x: Math.round(pr.x), y: Math.round(pr.y), w: Math.round(pr.width), h: Math.round(pr.height) } : null,
          })
          last = t
          if (t - window.__m.start < window.__m.duration) requestAnimationFrame(tick)
          else window.__m.done = true
        }
        requestAnimationFrame(tick)
      } else if (fired === 2) {
        window.__m.click2 = performance.now() - window.__m.start
      }
    }
    window.__mCleanup = () => document.removeEventListener('click', onClick, true)
    document.addEventListener('click', onClick, true)
  })(${JSON.stringify({ kind, duration })})`)
  const readMeasure = async () => {
    const m = await evaluate('window.__m')
    await evaluate('window.__mCleanup?.()')
    if (!m || m.start === null) return null
    const frames = m.frames
    const dts = frames.map(f => f.dt)
    const sorted = [...dts].sort((a, b) => a - b)
    const p95 = sorted.length ? sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)] : 0
    const first = (pred, after = 0) => { const f = frames.find(x => x.t >= after && pred(x)); return f ? f.t : null }
    let firstMotion
    if (m.kind === 'open') firstMotion = first(f => f.panel && (f.shellW > 57 || f.shellOpacity > 0.01))
    else if (m.kind === 'close') firstMotion = first(f => !f.panel || f.shellW < 419 || f.shellOpacity < 0.99 || f.morph === 'closing')
    else firstMotion = first(f => m.click2 !== null && f.t >= m.click2 && f.panel && f.shellW > 57 && f.shellOpacity > 0.01)
    const firstContent = first(f => f.visibleMsgs > 0 || (f.emptyVisible && f.shellOpacity > 0.05))
    const allMessages = first(f => f.msgs >= 20)
    const closingTarget = first(f => f.panel && f.shellW <= 57 && f.shellOpacity < 0.02)
    const unmounted = first(f => !f.panel)
    return {
      kind: m.kind,
      durationMs: m.duration,
      frameCount: frames.length,
      firstMotionMs: firstMotion,
      firstContentMs: firstContent,
      allMessagesMs: allMessages,
      closingTargetMs: closingTarget,
      unmountedMs: unmounted,
      reverseClickAtMs: round(m.click2),
      p95Ms: round(p95),
      maxMs: round(Math.max(0, ...dts)),
      longFramesOver50ms: dts.filter(v => v > 50).length,
      longFrameMs: dts.filter(v => v > 50).map(round),
      firstIntervalMs: round(dts[0]),
      frames,
    }
  }
  const runOpenClose = async ({ scenario, theme, w = 1160, h = 900 }) => {
    await setup({ scenario, theme, w, h })
    const robot = await rectOf('.lr-tutorRobot')
    await armMeasure('open', 620)
    await clickAt(robot.cx, robot.cy, 0)
    await sleep(680)
    const open = await readMeasure()
    const panel = await rectOf('.lr-tutor')
    const closeBtn = await rectOf('.lr-tutorClose')
    const target = closeBtn ?? panel
    await armMeasure('close', 700)
    await clickAt(target.cx, target.cy, 0)
    await sleep(760)
    const close = await readMeasure()
    return { open, close, panel: roundRect(panel), robot: roundRect(robot) }
  }
  const runReverse = async ({ scenario, theme, delay = 65 }) => {
    await setup({ scenario, theme })
    const robot = await rectOf('.lr-tutorRobot')
    await clickAt(robot.cx, robot.cy, 520)
    const panel = await rectOf('.lr-tutor')
    const cat = await rectOf('.lr-tutorHeadCatBtn')
    await armMeasure('reverse', 700)
    await clickAt(cat.cx, cat.cy, delay)
    await clickAt(cat.cx, cat.cy, 0)
    await sleep(650)
    const m = await readMeasure()
    const stillOpen = await evaluate("(()=>{const d=document.querySelector('.lr-tutor'); return !!d && d.getAttribute('data-morphing')===null})()")
    return { metrics: m, stillOpen, panel: roundRect(panel), cat: { x: round(cat.cx), y: round(cat.cy) } }
  }

  // Warmup the headless browser/page so cold-start Vite/font/first-paint work does not skew the measured first open.
  {
    await setup({ scenario: 'm3-bench', theme: 'light' })
    const warmRobot = await rectOf('.lr-tutorRobot')
    await clickAt(warmRobot.cx, warmRobot.cy, 520)
    const warmClose = await rectOf('.lr-tutorClose')
    await clickAt(warmClose.cx, warmClose.cy, 520)
  }

  // 1. Long conversation light/dark open/close metrics (+ recordings).
  metrics.lightLong = await runOpenClose({ scenario: 'm3-bench', theme: 'light' })
  record('light-long-open-first-motion', metrics.lightLong.open?.firstMotionMs !== null && metrics.lightLong.open.firstMotionMs <= 60, { firstMotionMs: metrics.lightLong.open?.firstMotionMs, firstContentMs: metrics.lightLong.open?.firstContentMs })
  record('light-long-open-content-visible', metrics.lightLong.open?.firstContentMs !== null && metrics.lightLong.open.firstContentMs <= 120, { firstContentMs: metrics.lightLong.open?.firstContentMs, allMessagesMs: metrics.lightLong.open?.allMessagesMs })
  record('light-long-open-no-long-frames', metrics.lightLong.open?.longFramesOver50ms === 0 && metrics.lightLong.open.maxMs <= 50, { p95: metrics.lightLong.open?.p95Ms, max: metrics.lightLong.open?.maxMs, long: metrics.lightLong.open?.longFramesOver50ms })
  record('light-long-close-no-long-frames', metrics.lightLong.close?.longFramesOver50ms === 0 && metrics.lightLong.close.maxMs <= 50 && metrics.lightLong.close.unmountedMs !== null, { p95: metrics.lightLong.close?.p95Ms, max: metrics.lightLong.close?.maxMs, long: metrics.lightLong.close?.longFramesOver50ms, closingTargetMs: metrics.lightLong.close?.closingTargetMs, unmountedMs: metrics.lightLong.close?.unmountedMs })
  metrics.darkLong = await runOpenClose({ scenario: 'm3-bench', theme: 'dark' })
  record('dark-long-open-close-clean', metrics.darkLong.open?.firstMotionMs !== null && metrics.darkLong.open?.firstContentMs !== null && metrics.darkLong.open.longFramesOver50ms === 0 && metrics.darkLong.close?.longFramesOver50ms === 0 && metrics.darkLong.close.unmountedMs !== null,
    { open: { motion: metrics.darkLong.open?.firstMotionMs, content: metrics.darkLong.open?.firstContentMs, max: metrics.darkLong.open?.maxMs, long: metrics.darkLong.open?.longFramesOver50ms }, close: { max: metrics.darkLong.close?.maxMs, long: metrics.darkLong.close?.longFramesOver50ms } })

  // 2. Empty conversation light/dark.
  metrics.lightEmpty = await runOpenClose({ scenario: 'm3', theme: 'light' })
  metrics.darkEmpty = await runOpenClose({ scenario: 'm3', theme: 'dark' })
  record('empty-light-open-close', metrics.lightEmpty.open?.firstMotionMs !== null && metrics.lightEmpty.open?.firstContentMs !== null && metrics.lightEmpty.open.longFramesOver50ms === 0 && metrics.lightEmpty.close?.longFramesOver50ms === 0 && metrics.lightEmpty.close.unmountedMs !== null,
    { open: { motion: metrics.lightEmpty.open?.firstMotionMs, content: metrics.lightEmpty.open?.firstContentMs, max: metrics.lightEmpty.open?.maxMs, long: metrics.lightEmpty.open?.longFramesOver50ms }, close: { max: metrics.lightEmpty.close?.maxMs, long: metrics.lightEmpty.close?.longFramesOver50ms } })
  record('empty-dark-open-close', metrics.darkEmpty.open?.firstMotionMs !== null && metrics.darkEmpty.open?.firstContentMs !== null && metrics.darkEmpty.open.longFramesOver50ms === 0 && metrics.darkEmpty.close?.longFramesOver50ms === 0 && metrics.darkEmpty.close.unmountedMs !== null,
    { open: { motion: metrics.darkEmpty.open?.firstMotionMs, content: metrics.darkEmpty.open?.firstContentMs, max: metrics.darkEmpty.open?.maxMs, long: metrics.darkEmpty.open?.longFramesOver50ms }, close: { max: metrics.darkEmpty.close?.maxMs, long: metrics.darkEmpty.close?.longFramesOver50ms } })

  // 3. Continuous same-point reverse (two cycles) with actual intermediate opening frames.
  metrics.reverseLong = await runReverse({ scenario: 'm3-bench', theme: 'light', delay: 65 })
  record('long-same-point-reverse-clean', metrics.reverseLong.stillOpen && metrics.reverseLong.metrics?.reverseClickAtMs !== null && metrics.reverseLong.metrics.longFramesOver50ms === 0 && metrics.reverseLong.metrics.maxMs <= 50,
    { stillOpen: metrics.reverseLong.stillOpen, p95: metrics.reverseLong.metrics?.p95Ms, max: metrics.reverseLong.metrics?.maxMs, long: metrics.reverseLong.metrics?.longFramesOver50ms, firstMotion: metrics.reverseLong.metrics?.firstMotionMs })
  // second open-close-reverse via moving cat after reopen? verify reopen again from closed:
  {
    await setup({ scenario: 'm3' })
    const robot = await rectOf('.lr-tutorRobot')
    for (let cycle = 0; cycle < 2; cycle++) {
      await clickAt(robot.cx, robot.cy, 520)
      const m0 = await evaluate("(()=>{const d=document.querySelector('.lr-tutor'); const s=document.querySelector('.lr-tutorShell'); return {open:!!d && d.getAttribute('data-morphing')===null, shellOpacity:Number(getComputedStyle(s).opacity), msgs:document.querySelectorAll('.lr-tutorMsg').length}})()")
      const cat = await rectOf('.lr-tutorHeadCatBtn')
      await clickAt(cat.cx, cat.cy, 60)
      await clickAt(cat.cx, cat.cy, 0)
      await sleep(420)
      const m1 = await evaluate("(()=>{const d=document.querySelector('.lr-tutor'); return {open:!!d && d.getAttribute('data-morphing')===null, hits:document.querySelectorAll('.lr-tutorReverseHit').length}})()")
      record(`continuous-reverse-cycle-${cycle + 1}`, m0.open && m0.shellOpacity >= 0.99 && m1.open && m1.hits === 0, { opened: m0, reversed: m1 })
      await clickAt((await rectOf('.lr-tutorClose')).cx, (await rectOf('.lr-tutorClose')).cy, 520)
    }
  }

  // 4. Top-left grip: visible double-diagonal, bottom-right anchored, bidirectional resize, persistence, max hides, no cat/robot interference.
  {
    await setup({ scenario: 'm3-bench', theme: 'light' })
    const robot = await rectOf('.lr-tutorRobot')
    await clickAt(robot.cx, robot.cy, 560)
    const before = await rectOf('.lr-tutor')
    const handle = await rectOf('.lr-tutorResizeNW')
    const hit = await evaluate(`(()=>{const p=document.querySelector('.lr-tutor').getBoundingClientRect(); const x=p.x+11, y=p.y+11; const e=document.elementFromPoint(x,y); const c=e?.closest('button,[role=separator],#leftGrip'); return {tag:e?.tagName, cls:e?.className?.baseVal??e?.className??'', separator:!!e?.closest('.lr-tutorResizeNW'), cursor:e?getComputedStyle(e).cursor:null, control:c?c.getAttribute('aria-label'):null, svgPaths:e?.closest('.lr-tutorResizeNW')?.querySelectorAll('path').length??0, pathD:e?.closest('.lr-tutorResizeNW')?.querySelector('path')?.getAttribute('d')??''}})()`)
    record('grip-visible-double-diagonal', handle !== null && Math.round(handle.w) === 17 && Math.round(handle.h) === 17 && hit.separator === true && hit.cursor === 'nwse-resize' && hit.svgPaths === 1 && (hit.pathD.match(/M/g) ?? []).length === 2,
      { handle: roundRect(handle), hit })
    if (handle === null) {
      for (const key of ['grip-resize-bottom-right-anchored', 'grip-persisted-on-reopen', 'grip-does-not-cover-cat-center', 'cat-center-click-still-closes', 'robot-drag-still-works', 'maximize-hides-handles']) {
        record(key, false, { reason: 'left-top grip missing' })
      }
    } else {
    await dragSlow(before.x + 11, before.y + 11, before.x + 11 - 64, before.y + 11 - 48, 14, 14)
    await sleep(200)
    const grown = await rectOf('.lr-tutor')
    const grew = !!grown && Math.abs(grown.right - before.right) < 2 && Math.abs(grown.bottom - before.bottom) < 2
      && Math.abs(grown.x - (before.x - 64)) < 2 && Math.abs(grown.y - (before.y - 48)) < 2
      && Math.abs(grown.w - (before.w + 64)) < 2 && Math.abs(grown.h - (before.h + 48)) < 2
    await dragSlow(grown.x + 11, grown.y + 11, grown.x + 11 + 32, grown.y + 11 + 24, 12, 14)
    await sleep(200)
    const shrunk = await rectOf('.lr-tutor')
    const shrunkOk = !!shrunk && Math.abs(shrunk.right - before.right) < 2 && Math.abs(shrunk.bottom - before.bottom) < 2
      && Math.abs(shrunk.x - (before.x - 32)) < 2 && Math.abs(shrunk.y - (before.y - 24)) < 2
      && Math.abs(shrunk.w - (before.w + 32)) < 2 && Math.abs(shrunk.h - (before.h + 24)) < 2
    record('grip-resize-bottom-right-anchored', grew && shrunkOk, { before: roundRect(before), grown: roundRect(grown), shrunk: roundRect(shrunk), handleHit: hit.control })
    // Close/reopen persists geometry (and rendering morph returns).
    await clickAt((await rectOf('.lr-tutorClose')).cx, (await rectOf('.lr-tutorClose')).cy, 560)
    await clickAt(robot.cx, robot.cy, 560)
    const reopened = await rectOf('.lr-tutor')
    record('grip-persisted-on-reopen', !!reopened && Math.abs(reopened.x - shrunk.x) < 2 && Math.abs(reopened.y - shrunk.y) < 2 && Math.abs(reopened.w - shrunk.w) < 2 && Math.abs(reopened.h - shrunk.h) < 2,
      { reopened: roundRect(reopened), expected: roundRect(shrunk) })
    // Cat center is outside the 17x17 grip and still collapses the panel; robot is not blocked.
    const catHit = await evaluate(`(()=>{const p=document.querySelector('.lr-tutor').getBoundingClientRect(); const x=p.x+29, y=p.y+28; const e=document.elementFromPoint(x,y); return {inCat:!!e?.closest('.lr-tutorHeadCatBtn'), inGrip:!!e?.closest('.lr-tutorResizeNW'), tag:e?.tagName, cls:e?.className?.baseVal??e?.className??''}})()`)
    record('grip-does-not-cover-cat-center', catHit.inCat === true && catHit.inGrip === false, catHit)
    await clickAt(reopened.x + 29, reopened.y + 28, 520)
    const closedAfterCat = await evaluate("!document.querySelector('.lr-tutor')")
    record('cat-center-click-still-closes', closedAfterCat, { closedAfterCat })
    // Robot drag still works and is not blocked by the grip/handles.
    const r0 = await rectOf('.lr-tutorRobot')
    await dragSlow(r0.cx, r0.cy, r0.cx - 70, r0.cy - 45, 14, 14)
    await sleep(200)
    const r1 = await rectOf('.lr-tutorRobot')
    record('robot-drag-still-works', !!r1 && Math.abs(r1.x - r0.x) > 20 && Math.abs(r1.y - r0.y) > 10, { before: roundRect(r0), after: roundRect(r1) })
    await clickAt(r1.cx, r1.cy, 560)
    // Maximize hides all resize handles; restore shows them again.
    await evaluate("document.querySelector('.lr-tutorMaxBtn')?.click()")
    await sleep(320)
    const maxHandles = await evaluate("['.lr-tutorResize','.lr-tutorResizeHeight','.lr-tutorResizeCorner','.lr-tutorResizeNW'].map(s=>{const e=document.querySelector(s); return e?getComputedStyle(e).display:null})")
    await evaluate("document.querySelector('.lr-tutorMaxBtn')?.click()")
    await sleep(320)
    const restoredHandle = await rectOf('.lr-tutorResizeNW')
    record('maximize-hides-handles', maxHandles.every(v => v === 'none' || v === null) && restoredHandle !== null && restoredHandle.display !== 'none',
      { maxHandles, restoredHandle: roundRect(restoredHandle) })
    }
  }

  // 5. Reduced motion: instant open/close, no reverse hit/proxy/animation dependency.
  {
    await setup({ scenario: 'm3', theme: 'light', reduced: true })
    const robot = await rectOf('.lr-tutorRobot')
    await clickAt(robot.cx, robot.cy, 120)
    const opened = await evaluate("(()=>{const d=document.querySelector('.lr-tutor'); const s=document.querySelector('.lr-tutorShell'); return {open:!!d, morph:d?.getAttribute('data-morphing')??null, opacity:s?getComputedStyle(s).opacity:null, hits:document.querySelectorAll('.lr-tutorReverseHit').length}})()")
    const cat = await rectOf('.lr-tutorHeadCatBtn')
    await clickAt(cat.cx, cat.cy, 120)
    const closed = await evaluate("(()=>{const d=document.querySelector('.lr-tutor'); return {dialog:!!d, hits:document.querySelectorAll('.lr-tutorReverseHit').length, robotVisible:getComputedStyle(document.querySelector('.lr-tutorRobot')).visibility!=='hidden'}})()")
    record('reduced-motion-instant-clean', opened.open && opened.morph === null && Number(opened.opacity) >= 0.99 && opened.hits === 0 && closed.dialog === false && closed.hits === 0 && closed.robotVisible === true,
      { opened, closed })
  }

  // 6. Cropped short recordings (assistant region only): light long and dark long open/close/reverse.
  const cropDir = join(evidenceDir, `motion-${label}-crops`)
  await mkdir(cropDir, { recursive: true })
  for (const theme of ['light', 'dark']) {
    await setup({ scenario: 'm3-bench', theme })
    const robot = await rectOf('.lr-tutorRobot')
    await clickAt(robot.cx, robot.cy, 620)
    const panel = await rectOf('.lr-tutor')
    const crop = { x: Math.max(0, Math.floor(Math.min(panel.x, robot.x) - 26)), y: Math.max(0, Math.floor(Math.min(panel.y, robot.y) - 26)), w: 0, h: 0 }
    crop.w = Math.min(1160 - crop.x, Math.ceil(Math.max(panel.right, robot.right) + 26) - crop.x)
    crop.h = Math.min(900 - crop.y, Math.ceil(Math.max(panel.bottom, robot.bottom) + 26) - crop.y)
    crop.w = Math.floor(crop.w / 2) * 2; crop.h = Math.floor(crop.h / 2) * 2
    await clickAt((await rectOf('.lr-tutorClose')).cx, (await rectOf('.lr-tutorClose')).cy, 560)
    // Start clean recording: open -> close -> reopen -> close anim mid reverse -> close.
    await evaluate('localStorage.clear()')
    await send('Page.reload'); await sleep(700)
    await evaluate("document.querySelector('.lr-courseMainBtn')?.click()"); await sleep(500)
    const r2 = await rectOf('.lr-tutorRobot')
    screencast.frames = []
    screencast.active = true
    await send('Page.startScreencast', { format: 'jpeg', quality: 86, maxWidth: 1160, maxHeight: 900, everyNthFrame: 1 })
    await clickAt(r2.cx, r2.cy, 520)
    const c2 = await rectOf('.lr-tutorHeadCatBtn')
    await clickAt(c2.cx, c2.cy, 520)
    await clickAt(r2.cx, r2.cy, 520)
    await clickAt(c2.cx, c2.cy, 70)
    await clickAt(c2.cx, c2.cy, 420)
    await clickAt(c2.cx, c2.cy, 520)
    await send('Page.stopScreencast')
    screencast.active = false
    const rawDir = join(cropDir, `${theme}-raw`)
    await rm(rawDir, { recursive: true, force: true }); await mkdir(rawDir, { recursive: true })
    for (let i = 0; i < screencast.frames.length; i++) await writeFile(join(rawDir, String(i + 1).padStart(3, '0') + '.jpg'), screencast.frames[i])
    let gif = null
    const ffmpegOk = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0
    if (screencast.frames.length > 1 && ffmpegOk) {
      gif = join(evidenceDir, `motion-${label}-${theme}-long.gif`)
      const ff = spawnSync('ffmpeg', ['-y', '-framerate', '12', '-i', join(rawDir, '%03d.jpg'), '-vf', `crop=${crop.w}:${crop.h}:${crop.x}:${crop.y},split[s0][s1];[s0]palettegen=max_colors=128[p];[s1][p]paletteuse=dither=bayer:bayer_scale=3`, gif], { encoding: 'utf8' })
      if (ff.status !== 0) gif = null
    }
    metrics[`recording-${theme}`] = { crop, frames: screencast.frames.length, gif }
    record(`recording-${theme}`, screencast.frames.length > 4 && gif !== null && existsSync(gif), { crop, frames: screencast.frames.length, gif })
  }

  metrics.errors = errors
  record('runtime-errors-none', errors.length === 0, { errors })
  const result = {
    label,
    generatedAt: new Date().toISOString(),
    environment: 'isolated Vite visual harness + Headless Chrome CDP real pointer events; synthetic m3/m3-bench data; no model calls; not real DSH Desktop',
    checks,
    metrics,
    failures,
    errors,
  }
  await writeFile(join(evidenceDir, `motion-${label}.json`), JSON.stringify(result, null, 2))
  console.log(JSON.stringify({ label, total: Object.keys(checks).length, failures, errors: errors.length }, null, 2))
  if (failures.length > 0) process.exitCode = 1
} finally {
  try { ws?.close() } catch { /* closed */ }
  try { chrome.kill() } catch { /* exited */ }
  try { server.close() } catch { /* closed */ }
  await sleep(250)
  await rm(profile, { recursive: true, force: true }).catch(() => {})
}
