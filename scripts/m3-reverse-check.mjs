// M3.1.1 close-animation same-point reverse click regression.
// Vite visual harness + Headless Chrome CDP real pointer events.
// Usage: node scripts/m3-reverse-check.mjs [after|before]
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
const shotsDir = join(evidenceDir, `reverse-${label}-screenshots`)
await mkdir(shotsDir, { recursive: true })

const server = await createServer({ configFile: resolve(repoRoot, 'vite.visual.config.ts') })
await server.listen()
const port = server.httpServer.address().port
const profile = await mkdtemp(join(tmpdir(), 'm311-reverse-'))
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
  ws.addEventListener('message', event => {
    const message = JSON.parse(event.data)
    if (message.id !== undefined && pending.has(message.id)) {
      const p = pending.get(message.id); pending.delete(message.id)
      if (message.error) p.no(new Error(JSON.stringify(message.error))); else p.ok(message.result)
    }
    if (message.method === 'Runtime.exceptionThrown') errors.push(String(message.params.exceptionDetails?.exception?.description ?? message.params.exceptionDetails?.text ?? '').slice(0, 600))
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
  const clickAt = async (x, y, wait = 80, fast = false) => {
    await mouse('mouseMoved', x, y)
    if (!fast) await sleep(6)
    await mouse('mousePressed', x, y, { buttons: 1 })
    if (!fast) await sleep(8)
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
  const screenshot = async name => {
    const result = await send('Page.captureScreenshot', { format: 'png', fromSurface: true })
    await writeFile(join(shotsDir, name + '.png'), Buffer.from(result.data, 'base64'))
  }
  const rectOf = selector => evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)}); if(!e) return null; const r=e.getBoundingClientRect(); return {x:r.x,y:r.y,w:r.width,h:r.height,right:r.right,bottom:r.bottom,cx:r.x+r.width/2,cy:r.y+r.height/2}})()`)
  const info = () => evaluate(`(()=>{
    const rect = el => { if (!el) return null; const r = el.getBoundingClientRect(); return {x:r.x,y:r.y,w:r.width,h:r.height,right:r.right,bottom:r.bottom,cx:r.x+r.width/2,cy:r.y+r.height/2} }
    const panel = document.querySelector('.lr-tutor')
    const cat = document.querySelector('.lr-tutorHeadCatBtn')
    const robot = document.querySelector('.lr-tutorRobot')
    const hits = Array.from(document.querySelectorAll('.lr-tutorReverseHit')).map(el => { const r = el.getBoundingClientRect(); return {x:r.x,y:r.y,w:r.width,h:r.height} })
    let storage = null
    try { storage = JSON.parse(localStorage.getItem('dsh.learning-tutor.tutorWindow.v1') || 'null') } catch {}
    return {
      title: (document.querySelector('.lr-courseSelect')?.textContent || '').trim(),
      dialog: rect(panel),
      morph: panel?.getAttribute('data-morphing') ?? null,
      panelPE: panel ? getComputedStyle(panel).pointerEvents : null,
      shellPE: document.querySelector('.lr-tutorShell') ? getComputedStyle(document.querySelector('.lr-tutorShell')).pointerEvents : null,
      cat: rect(cat),
      robot: rect(robot),
      robotVisible: robot ? getComputedStyle(robot).visibility !== 'hidden' : false,
      messages: document.querySelectorAll('.lr-tutorMsg').length,
      hits,
      storage,
    }
  })()`)
  const elementAt = (x, y) => evaluate(`(()=>{const e=document.elementFromPoint(${x},${y}); if(!e) return null; return {tag:e.tagName, cls:e.className?.baseVal ?? e.className ?? '', text:(e.textContent||'').trim().slice(0,60), inPanel:!!e.closest('.lr-tutor'), inCat:!!e.closest('.lr-tutorHeadCatBtn'), inRobot:!!e.closest('.lr-tutorRobot'), inHit:!!e.closest('.lr-tutorReverseHit'), inArticle:!!e.closest('.lr-article'), inPager:!!e.closest('.lr-pagerItem')}})()`)
  const setup = async ({ scenario = 'm3', theme = 'light', w = 1160, h = 900, lesson2 = false, view = 'readme', scroll = 'top', clear = true } = {}) => {
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false })
    await send('Page.navigate', { url: `http://127.0.0.1:${port}/tests/visual/index.html?w=${w}&h=${h}&theme=${theme}&scenario=${scenario}` })
    await sleep(750)
    if (clear) await evaluate('localStorage.clear()')
    await send('Page.reload'); await sleep(750)
    await evaluate("document.querySelector('.lr-courseMainBtn')?.click()"); await sleep(550)
    if (lesson2) {
      await evaluate("document.querySelector('.lr-pagerItem.is-next')?.click()"); await sleep(550)
      if (view === 'split') {
        const tab = await rectOf('.lr-modeTab[aria-label="分屏对照"]')
        if (tab) { await clickAt(tab.cx, tab.cy); await sleep(400) }
      }
      if (scroll === 'bottom') {
        await evaluate("(()=>{const s=document.querySelector('.lr-splitReader')||document.querySelector('.lr-readerMain'); if(s) s.scrollTop=s.scrollHeight})()")
        await sleep(380)
      }
    }
  }
  const openRobot = async () => {
    const r = await rectOf('.lr-tutorRobot')
    if (r) await clickAt(r.cx, r.cy, 430)
    return r
  }
  const armFrames = () => evaluate(`(()=>{window.__revFrames=[]; window.__revLast=performance.now(); window.__revActive=true; const loop=now=>{if(!window.__revActive)return;window.__revFrames.push(now-window.__revLast);window.__revLast=now;requestAnimationFrame(loop)};requestAnimationFrame(loop)})()`)
  const stopFrames = () => evaluate(`(()=>{window.__revActive=false; const f=window.__revFrames.slice(1); const s=[...f].sort((a,b)=>a-b); const p95=s[Math.floor(s.length*0.95)-1]??0; return {frames:f.length,p95Ms:Math.round(p95*10)/10,maxMs:f.length?Math.round(Math.max(...f)*10)/10:0,longFrames:f.filter(x=>x>50).length}})()`)

  // A. Long 20-message conversation: real same-point double click reverses closing and stays smooth.
  {
    await setup({ scenario: 'm3-bench', w: 1160, h: 900 })
    await openRobot()
    const before = await info()
    const cat = before.cat
    await armFrames()
    await clickAt(cat.cx, cat.cy, 0)
    await sleep(55)
    const duringHit = await elementAt(cat.cx, cat.cy)
    const during = await info()
    await screenshot('01-long-during-closing-same-point-hit')
    await clickAt(cat.cx, cat.cy, 0, true)
    await sleep(380)
    const frames = await stopFrames()
    const after = await info()
    metrics.longReverse = { before: { messages: before.messages, dialog: roundRect(before.dialog) }, during: { morph: during.morph, panelPE: during.panelPE, shellPE: during.shellPE, hits: during.hits.length, hitAtSamePoint: duringHit?.cls ?? null }, after: { dialog: roundRect(after.dialog), morph: after.morph, messages: after.messages, hits: after.hits.length, panelPE: after.panelPE }, frames }
    record('long-same-point-hit-proxy', during.morph === 'closing' && during.hits.length >= 1 && duringHit?.inHit === true, { during: metrics.longReverse.during, hit: duringHit })
    record('long-same-point-double-click-reverses', before.dialog !== null && before.messages === 20 && after.dialog !== null && after.morph === null && after.messages === 20, metrics.longReverse)
    record('long-reverse-frames-smooth', frames.frames > 10 && frames.longFrames === 0 && frames.p95Ms <= 34 && frames.maxMs <= 80, frames)
    record('long-reverse-hits-removed', after.hits.length === 0 && after.panelPE === 'auto', { hits: after.hits.length, panelPE: after.panelPE })
  }

  // B. Same-coordinate double click at original header cat at several animation delays.
  for (const delay of [35, 70, 120]) {
    await setup({ scenario: 'm3' })
    await openRobot()
    const before = await info()
    const cat = before.cat
    await clickAt(cat.cx, cat.cy, 0)
    await sleep(delay)
    const during = await info()
    const hit = await elementAt(cat.cx, cat.cy)
    await clickAt(cat.cx, cat.cy, 0, true)
    await sleep(380)
    const after = await info()
    record(`header-same-point-${delay}ms`, before.dialog !== null && during.morph === 'closing' && hit?.inHit === true && after.dialog !== null && after.morph === null && after.hits.length === 0,
      { delay, hit: hit?.cls ?? null, duringMorph: during.morph, after: { dialog: !!after.dialog, morph: after.morph, hits: after.hits.length } })
  }

  // C. Original launcher position during closing reverses; moving header cat click also reverses.
  {
    await setup({ scenario: 'm3' })
    const robot = await openRobot()
    const before = await info()
    await clickAt(before.cat.cx, before.cat.cy, 0)
    await sleep(65)
    const atRobot = await elementAt(robot.cx, robot.cy)
    await clickAt(robot.cx, robot.cy, 0)
    await sleep(380)
    const after = await info()
    record('launcher-original-point-reverses', atRobot?.inHit === true && after.dialog !== null && after.morph === null && after.hits.length === 0,
      { robot: roundRect(robot), hit: atRobot?.cls ?? null, after: { dialog: !!after.dialog, morph: after.morph, hits: after.hits.length } })
  }
  {
    await setup({ scenario: 'm3' })
    await openRobot()
    const before = await info()
    await evaluate("window.__ev=[]; for (const t of ['pointerdown','mousedown','pointerup','mouseup','click']) document.addEventListener(t, e => { if (window.__ev.length < 24) window.__ev.push({t, target: e.target.tagName + '.' + (e.target.className?.baseVal ?? e.target.className ?? ''), inCat: !!e.target.closest?.('.lr-tutorHeadCatBtn'), hit: !!e.target.closest?.('.lr-tutorReverseHit'), morph: document.querySelector('.lr-tutor')?.getAttribute('data-morphing') ?? null, ms: Math.round(performance.now())}) }, true)")
    await clickAt(before.cat.cx, before.cat.cy, 0)
    await sleep(90)
    const moving = await evaluate(`(()=>{
      const el=document.querySelector('.lr-tutorHeadCatBtn'); if(!el) return null;
      const r=el.getBoundingClientRect(); const x=r.x+r.width/2, y=r.y+r.height/2;
      const hit=document.elementFromPoint(x,y);
      return {cat:{x:r.x,y:r.y,w:r.width,h:r.height}, x, y, hit: hit ? {tag:hit.tagName, cls:hit.className?.baseVal ?? hit.className ?? '', inCat:!!hit.closest('.lr-tutorHeadCatBtn')} : null, morph:document.querySelector('.lr-tutor')?.getAttribute('data-morphing'), ms: Math.round(performance.now())}
    })()`)
    if (moving) await clickAt(moving.x, moving.y, 0, true)
    await sleep(380)
    const after = await info()
    const events = await evaluate('window.__ev')
    record('moving-cat-click-reverses', before.dialog !== null && moving?.morph === 'closing' && moving?.hit?.inCat === true && after.dialog !== null && after.morph === null && after.hits.length === 0,
      { movingCat: moving ? roundRect(moving.cat) : null, hit: moving?.hit ?? null, queryMs: moving?.ms ?? null, events, after: { dialog: !!after.dialog, morph: after.morph, hits: after.hits.length } })
  }

  // D. During closing, transparent panel must not swallow unrelated article or pager clicks.
  {
    await setup({ scenario: 'm3' })
    await openRobot()
    const before = await info()
    await evaluate("window.__articleClicks=0; document.addEventListener('click', event => { if (event.target.closest?.('.lr-article')) window.__articleClicks += 1 }, true)")
    await clickAt(before.cat.cx, before.cat.cy, 0)
    await sleep(65)
    const pick = await evaluate(`(()=>{
      const panel = document.querySelector('.lr-tutor'); const pr = panel.getBoundingClientRect();
      const hits = Array.from(document.querySelectorAll('.lr-tutorReverseHit')).map(el => el.getBoundingClientRect());
      for (let gy = 0.25; gy < 0.86; gy += 0.12) for (let gx = 0.25; gx < 0.85; gx += 0.15) {
        const x = pr.x + pr.width * gx, y = pr.y + pr.height * gy;
        if (hits.some(r => x >= r.x && x <= r.right && y >= r.y && y <= r.bottom)) continue;
        const el = document.elementFromPoint(x, y);
        if (el && el.closest('.lr-article') && !el.closest('.lr-tutor')) return {x,y,cls:el.className};
      }
      return null;
    })()`)
    let articleHit = null
    if (pick) {
      articleHit = await elementAt(pick.x, pick.y)
      await clickAt(pick.x, pick.y, 300)
    }
    const after = await info()
    const clicks = await evaluate('window.__articleClicks')
    metrics.articlePassThrough = { pick, articleHit, clicks, after: { dialog: !!after.dialog, hits: after.hits.length, morph: after.morph } }
    record('closing-does-not-intercept-article', !!pick && articleHit !== null && articleHit.inPanel === false && clicks >= 1 && after.dialog === null && after.hits.length === 0, metrics.articlePassThrough)
    // Close button original point is not a cat control: it must pass through, not reverse.
    await setup({ scenario: 'm3' })
    await openRobot()
    const close = await rectOf('.lr-tutorClose')
    const cat = (await info()).cat
    await clickAt(cat.cx, cat.cy, 0)
    await sleep(65)
    const closeHit = close ? await elementAt(close.cx, close.cy) : null
    if (close) await clickAt(close.cx, close.cy, 320)
    const afterClosePoint = await info()
    record('closing-close-point-not-intercept', closeHit !== null && closeHit.inPanel === false && closeHit.inHit === false && afterClosePoint.dialog === null,
      { close: roundRect(close), hit: closeHit, afterDialog: !!afterClosePoint.dialog })
  }
  {
    await setup({ scenario: 'pager-tutor', w: 390, h: 720, lesson2: true, view: 'readme', scroll: 'bottom' })
    const robot = await rectOf('.lr-tutorRobot')
    if (robot) await clickAt(robot.cx, robot.cy, 430)
    const opened = await info()
    const next = await rectOf('.lr-pagerItem.is-next')
    if (opened.cat && opened.dialog) await clickAt(opened.cat.cx, opened.cat.cy, 0)
    await sleep(65)
    const pickPoint = await evaluate(`(()=>{
      const next=document.querySelector('.lr-pagerItem.is-next')?.getBoundingClientRect(); const panel=document.querySelector('.lr-tutor')?.getBoundingClientRect(); if(!next||!panel) return null;
      const hits=Array.from(document.querySelectorAll('.lr-tutorReverseHit')).map(el=>el.getBoundingClientRect());
      for (const gy of [0.2,0.35,0.5,0.65,0.8]) for (const gx of [0.5,0.25,0.75]) {
        const x=next.x+next.width*gx, y=next.y+next.height*gy;
        if (x<panel.x||x>panel.right||y<panel.y||y>panel.bottom) continue;
        if (hits.some(r=>x>=r.x&&x<=r.right&&y>=r.y&&y<=r.bottom)) continue;
        const el=document.elementFromPoint(x,y); if(el?.closest('.lr-pagerItem.is-next')) return {x,y};
      }
      return null;
    })()`)
    let navHit = null
    if (pickPoint) {
      navHit = await elementAt(pickPoint.x, pickPoint.y)
      await clickAt(pickPoint.x, pickPoint.y, 380)
    }
    const afterNav = await info()
    metrics.navPassThrough = { panel: roundRect(opened.dialog), next: roundRect(next), pickPoint, navHit, after: { title: afterNav.title, dialog: !!afterNav.dialog, hits: afterNav.hits.length, morph: afterNav.morph } }
    record('closing-does-not-intercept-pager', !!pickPoint && navHit?.inPager === true && navHit.inPanel === false && afterNav.title.startsWith('第 3 课') && afterNav.dialog === null && afterNav.hits.length === 0, metrics.navPassThrough)
  }

  // E. Normal close leaves no reverse hits; old header cat position is not an invisible overlay.
  {
    await setup({ scenario: 'm3' })
    await openRobot()
    const before = await info()
    const cat = before.cat
    await clickAt(before.cat.cx, before.cat.cy, 360)
    const closed = await info()
    await evaluate("window.__articleClicks=0; document.addEventListener('click', event => { if (event.target.closest?.('.lr-article')) window.__articleClicks += 1 }, true)")
    const hit = await elementAt(cat.cx, cat.cy)
    await clickAt(cat.cx, cat.cy, 160)
    const afterOldPoint = await info()
    const clicks = await evaluate('window.__articleClicks')
    record('normal-close-removes-hits', closed.dialog === null && closed.hits.length === 0 && closed.panelPE === null, { afterClose: { dialog: !!closed.dialog, hits: closed.hits.length, panelPE: closed.panelPE } })
    record('old-cat-point-not-overlay-after-close', closed.dialog === null && hit?.inHit === false && hit?.inPanel === false && afterOldPoint.dialog === null && clicks >= 1,
      { oldCatPoint: { x: round(cat.cx), y: round(cat.cy) }, hit, clicks, dialogAfter: !!afterOldPoint.dialog, hits: afterOldPoint.hits.length })
  }

  // F. Reduced motion: instant close, no proxy, no closing state; reopen still works.
  {
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
    await setup({ scenario: 'm3' })
    await openRobot()
    const before = await info()
    await clickAt(before.cat.cx, before.cat.cy, 60)
    const reduced = await info()
    await clickAt(reduced.robot ? reduced.robot.x + 28 : 0, reduced.robot ? reduced.robot.y + 28 : 0, 100)
    const reopened = await info()
    await send('Emulation.setEmulatedMedia', { features: [] })
    record('reduced-motion-instant-no-proxy', before.dialog !== null && reduced.dialog === null && reduced.hits.length === 0 && reopened.dialog !== null && reopened.hits.length === 0,
      { before: !!before.dialog, afterClick: { dialog: !!reduced.dialog, hits: reduced.hits.length, morph: reduced.morph }, reopened: !!reopened.dialog })
  }

  // G. Drag/resize regression while open.
  {
    await setup({ scenario: 'm3' })
    await openRobot()
    const before = await info()
    const head = await rectOf('.lr-tutorHead')
    if (head) await dragSlow(head.x + 120, head.y + 24, head.x + 50, head.y - 10)
    await sleep(180)
    const moved = await info()
    const resize = await rectOf('.lr-tutorResize')
    if (resize) await dragSlow(resize.cx, resize.cy, resize.cx + 44, resize.cy)
    await sleep(200)
    const resized = await info()
    record('drag-regression', before.dialog !== null && moved.dialog !== null && (Math.abs(moved.dialog.x - before.dialog.x) > 20 || Math.abs(moved.dialog.y - before.dialog.y) > 10),
      { before: roundRect(before.dialog), after: roundRect(moved.dialog) })
    record('resize-regression', moved.dialog !== null && resized.dialog !== null && resized.dialog.w > moved.dialog.w + 10 && resized.hits.length === 0,
      { before: roundRect(moved.dialog), after: roundRect(resized.dialog), hits: resized.hits.length })
    await screenshot('02-drag-resize-regression')
  }

  metrics.errors = errors
  record('runtime-errors-none', errors.length === 0, { errors })
  const result = {
    label,
    generatedAt: new Date().toISOString(),
    environment: 'isolated Vite visual harness + Headless Chrome CDP real pointer events; synthetic m3-bench/m3/pager-tutor data, no model calls; not real DSH Desktop',
    checks,
    metrics,
    failures,
    errors,
  }
  await writeFile(join(evidenceDir, `reverse-${label}.json`), JSON.stringify(result, null, 2))
  console.log(JSON.stringify({ label, total: Object.keys(checks).length, failures, errors: errors.length }, null, 2))
  if (failures.length > 0) process.exitCode = 1
} finally {
  try { ws?.close() } catch { /* closed */ }
  try { chrome.kill() } catch { /* exited */ }
  try { server.close() } catch { /* closed */ }
  await sleep(250)
  await rm(profile, { recursive: true, force: true }).catch(() => {})
}
