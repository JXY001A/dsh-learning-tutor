// M3.2 annotation follow-up real-browser regression.
// Vite visual harness + Headless Chrome CDP real pointer selection drags.
// Usage: node scripts/m3-annotation-check.mjs <before|after>
//   before runs against the untouched baseline snapshot (scenario=m3);
//   after runs against the implementation (scenario=m3-annotation).
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createServer } from 'vite'

const label = process.argv[2] || 'after'
const repoRoot = process.env.ANNOTATION_REPO_ROOT ? resolve(process.env.ANNOTATION_REPO_ROOT) : process.cwd()
const evidenceDir = process.env.ANNOTATION_EVIDENCE_DIR ? resolve(process.env.ANNOTATION_EVIDENCE_DIR) : resolve(repoRoot, 'annotation-followup-evidence')
const shotsDir = join(evidenceDir, `${label}-screenshots`)
await mkdir(shotsDir, { recursive: true })
const scenario = label === 'before' ? 'm3' : 'm3-annotation'

const sleep = ms => new Promise(r => setTimeout(r, ms))
const NOTE_KEY = 'lr.notes.v1.' + JSON.stringify(['abababababab', 'embedding-lookup', 'derivative-tutor'])
const QUOTE = '做完后请尝试自己写出每一步的依据，再对比参考代码。'
const ANSWER = [
  '助教标注：这条不是从别的等式“解”出来的，而是一条人为设计的调整规则。',
  '',
  '只用 $dw$ 的符号判断方向：',
  '',
  '$$',
  'w = w - lr \\cdot dw',
  '$$',
  '',
  '第二段用于多行选择：先看 $dw$ 的符号，再走一小步，步长由 $lr$ 控制。',
  '',
  '```python',
  'w = w - lr * dw',
  'b = b - lr * db',
  '```',
  '',
  '> 若梯度为正，则 $w$ 应改小，方向相反。',
  '',
  '如果梯度是正的 $+6$，第 4 步就是 $0 - 0.6 = -0.6$，$w$ 改小，同样是往 loss 变小的方向走。所以公式的作用就是“反着坡度、走一小步”，反复做就越来越接近答案。',
  '',
  '再补一段用于滚动同步验证：先确认 $dw$ 的方向，再确认步长 $lr$ 不会让 $w$ 越过最低点。',
].join('\n')
const BASE_NOTE = { id: 'ann-visual-1', quote: QUOTE, answer: ANSWER, block: QUOTE, heading: '', folded: false, author: 'robot' }
const USER_QUOTE = '这一课用乘积法则把复合变化拆成可检查的步骤。'
const USER_NOTE = {
  id: 'ann-user-visual-1', quote: USER_QUOTE, answer: '',
  editedAnswer: '我的理解：先把 $x^2$ 和 $\\sin x$ 分别求导，再按乘积法则相加。\n\n第二段补充：每次只对一个变量求导时，另一个先当作常数。',
  block: USER_QUOTE, heading: '', folded: false, author: 'user',
}

const server = await createServer({ configFile: resolve(repoRoot, 'vite.visual.config.ts') })
await server.listen()
const port = server.httpServer.address().port
const profile = await mkdtemp(join(tmpdir(), 'm32-annotation-'))
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', [
  '--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars',
  '--remote-debugging-port=0', '--remote-allow-origins=*',
  '--user-data-dir=' + profile, '--window-size=1160,900', 'about:blank',
], { stdio: 'ignore' })

let ws
let nextId = 1
const pending = new Map()
const errors = []
const checks = {}
const metrics = {}
const failures = []
const record = (name, pass, detail = {}) => {
  checks[name] = { pass: !!pass, ...detail }
  if (!pass) failures.push(name)
}
const round = v => typeof v === 'number' ? Math.round(v * 10) / 10 : v
const roundRect = r => r ? { x: round(r.x), y: round(r.y), w: round(r.w), h: round(r.h), right: round(r.x + r.w), bottom: round(r.y + r.h) } : null
const overlaps = (a, b) => !!a && !!b && a.x < b.right - 0.5 && a.right > b.x + 0.5 && a.y < b.bottom - 0.5 && a.bottom > b.y + 0.5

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
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails).slice(0, 900))
    return result.result?.value
  }
  const waitFor = async (expression, timeout = 4000) => {
    const started = Date.now()
    let last
    while (Date.now() - started < timeout) {
      last = await evaluate(expression)
      if (last) return last
      await sleep(40)
    }
    return null
  }
  const mouse = (type, x, y, extra = {}) => send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mousePressed' || type === 'mouseReleased' ? 1 : 0, ...extra })
  const clickAt = async (x, y, wait = 90) => {
    await mouse('mouseMoved', x, y); await sleep(20)
    await mouse('mousePressed', x, y, { buttons: 1 }); await sleep(25)
    await mouse('mouseReleased', x, y, { buttons: 0 })
    if (wait) await sleep(wait)
  }
  const rectOf = selector => evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)}); if(!e) return null; const r=e.getBoundingClientRect(); return {x:r.x,y:r.y,w:r.width,h:r.height,right:r.right,bottom:r.bottom,cx:r.x+r.width/2,cy:r.y+r.height/2}})()`)
  const screenshot = async name => {
    const result = await send('Page.captureScreenshot', { format: 'png', fromSurface: true })
    await writeFile(join(shotsDir, name + '.png'), Buffer.from(result.data, 'base64'))
  }
  const setup = async ({ theme = 'light', w = 1160, h = 900, seed = true, openLesson = true, reload = true, seedNotes = null } = {}) => {
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false })
    const url = `http://127.0.0.1:${port}/tests/visual/index.html?w=${w}&h=${h}&theme=${theme}&scenario=${scenario}`
    await send('Page.navigate', { url })
    await sleep(750)
    if (reload) {
      await evaluate('localStorage.clear()')
      if (seed) await evaluate(`localStorage.setItem(${JSON.stringify(NOTE_KEY)}, ${JSON.stringify(JSON.stringify(seedNotes ?? [BASE_NOTE]))})`)
      await send('Page.reload')
      await sleep(900)
    }
    if (openLesson) {
      await evaluate("document.querySelector('.lr-courseMainBtn')?.click()")
      await sleep(700)
      await waitFor("!!document.querySelector('.lr-notePin') || !!document.querySelector('[data-personal-bubble]')", 5000)
      await sleep(180)
    }
  }
  const openPopup = async () => {
    await waitFor("!!document.querySelector('.lr-notePin')", 4000)
    await evaluate("document.querySelector('.lr-notePin')?.scrollIntoView({block:'center'})")
    await sleep(220)
    const pin = await waitFor(`(()=>{const p=document.querySelector('.lr-notePin'); if(!p) return null; const r=p.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}})()`, 3000)
    if (!pin) throw new Error('annotation pin missing')
    await clickAt(pin.x, pin.y, 420)
    let opened = await waitFor("!!document.querySelector('.lr-notePopup')", 1500)
    if (!opened) {
      await evaluate("document.querySelector('.lr-notePin')?.click()")
      await sleep(320)
      opened = await waitFor("!!document.querySelector('.lr-notePopup')", 2000)
    }
    if (!opened) throw new Error('annotation popup did not open')
  }
  const findPoint = (scopeSelector, needle, which = 'start', occurrence = 0) => evaluate(`(()=>{
    const scope = document.querySelector(${JSON.stringify(scopeSelector)}); if(!scope) return {error:'scope missing'}
    const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT)
    let target = null, index = -1, seen = 0
    while (walker.nextNode()) {
      const node = walker.currentNode
      if (node.parentElement?.closest('.katex-mathml, .lr-ln')) continue
      const value = node.nodeValue || ''
      let at = value.indexOf(${JSON.stringify(needle)})
      while (at >= 0) {
        if (seen === ${occurrence}) { target = node; index = at; break }
        seen += 1; at = value.indexOf(${JSON.stringify(needle)}, at + 1)
      }
      if (target) break
    }
    if (!target) return {error:'text not found: ' + ${JSON.stringify(needle)}}
    const range = document.createRange(); range.setStart(target, index); range.setEnd(target, index + ${JSON.stringify(needle)}.length)
    const rects = Array.from(range.getClientRects()).filter(r => r.width > 0.5 && r.height > 0.5)
    if (!rects.length) return {error:'no rects'}
    const r = ${JSON.stringify(which)} === 'end' ? rects[rects.length - 1] : rects[0]
    return { x: ${JSON.stringify(which)} === 'end' ? r.right - 1.5 : r.left + 1.5, y: r.top + r.height / 2, rect: {x:r.left,y:r.top,w:r.width,h:r.height}, text: range.toString() }
  })()`)
  const scrollInsidePopup = async (scopeSelector, needle) => {
    if (!scopeSelector.includes('.lr-notePopup')) return
    await evaluate(`(()=>{
      const scope = document.querySelector(${JSON.stringify(scopeSelector)}); const popup = document.querySelector('.lr-notePopup')
      if (!scope || !popup) return
      const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT)
      while (walker.nextNode()) {
        const node = walker.currentNode
        if (node.parentElement?.closest('.katex-mathml, .lr-ln')) continue
        const index = (node.nodeValue || '').indexOf(${JSON.stringify(needle)})
        if (index < 0) continue
        const range = document.createRange(); range.setStart(node, index); range.setEnd(node, index + ${JSON.stringify(needle)}.length)
        const rect = range.getBoundingClientRect(); const popupRect = popup.getBoundingClientRect()
        if (rect.top >= popupRect.top + 24 && rect.bottom <= popupRect.bottom - 24) return
        popup.scrollTop = Math.max(0, popup.scrollTop + (rect.top - popupRect.top - 80))
        popup.dispatchEvent(new Event('scroll'))
        return
      }
    })()`)
    await sleep(220)
  }
  const setPopupScroll = async mode => {
    await evaluate(`(()=>{const p=document.querySelector('.lr-notePopup'); if(!p) return; p.scrollTop = ${mode === 'bottom' ? 'p.scrollHeight' : '0'}; p.dispatchEvent(new Event('scroll'))})()`)
    await sleep(240)
  }
  const scrollSelectorIntoPopup = async selector => {
    await evaluate(`(()=>{const p=document.querySelector('.lr-notePopup'); const el=document.querySelector(${JSON.stringify(selector)}); if(!p||!el) return; const pr=p.getBoundingClientRect(), er=el.getBoundingClientRect(); if(er.top>=pr.top+8 && er.bottom<=pr.bottom-8) return; p.scrollTop += er.top - pr.top - 48; p.dispatchEvent(new Event('scroll'))})()`)
    await sleep(240)
  }
  const dragSelect = async (scopeStart, needleStart, scopeEnd = scopeStart, needleEnd = needleStart, options = {}) => {
    await scrollInsidePopup(scopeStart, needleStart)
    const start = await findPoint(scopeStart, needleStart, 'start', options.occurrence ?? 0)
    if (start.error) throw new Error(start.error)
    const end = await findPoint(scopeEnd, needleEnd, 'end', options.endOccurrence ?? options.occurrence ?? 0)
    if (end.error) throw new Error(end.error)
    await mouse('mouseMoved', start.x, start.y); await sleep(25)
    await mouse('mousePressed', start.x, start.y, { buttons: 1 }); await sleep(35)
    for (let i = 1; i <= 10; i++) {
      const t = i / 10
      await mouse('mouseMoved', start.x + (end.x - start.x) * t, start.y + (end.y - start.y) * t, { buttons: 1, button: 'left' })
      await sleep(12)
    }
    await mouse('mouseReleased', end.x, end.y, { buttons: 0 })
    await sleep(260)
    return { start, end, selected: await evaluate("window.getSelection()?.toString() ?? ''") }
  }
  const clearSelection = async () => {
    await evaluate("window.getSelection()?.removeAllRanges(); document.dispatchEvent(new Event('selectionchange'))")
    await sleep(120)
  }
  const selectionInfo = () => evaluate(`(()=>{
    const rect = el => { if (!el) return null; const r = el.getBoundingClientRect(); return {x:r.x,y:r.y,w:r.width,h:r.height,right:r.right,bottom:r.bottom,cx:r.x+r.width/2,cy:r.y+r.height/2} }
    const bar = document.querySelector('.lr-noteSelectionBar')
    const lessonBar = document.querySelector('.lr-selectionBar')
    const popup = document.querySelector('.lr-notePopup')
    const sel = window.getSelection()
    let selRect = null, selText = ''
    if (sel && sel.rangeCount && !sel.isCollapsed) {
      selText = sel.toString()
      const range = sel.getRangeAt(0)
      const rects = Array.from(range.getClientRects()).filter(r => r.width > 0.5 && r.height > 0.5)
      if (rects.length) {
        const left = Math.min(...rects.map(r => r.left)), top = Math.min(...rects.map(r => r.top))
        const right = Math.max(...rects.map(r => r.right)), bottom = Math.max(...rects.map(r => r.bottom))
        selRect = { x: left, y: top, w: right - left, h: bottom - top, right, bottom }
      }
    }
    const barRect = rect(bar)
    let elementAtBar = null
    if (barRect) {
      const hit = document.elementFromPoint(barRect.cx, barRect.cy)
      elementAtBar = hit ? { cls: hit.className?.baseVal ?? hit.className ?? '', inBar: !!hit.closest('.lr-noteSelectionBar'), inPopup: !!hit.closest('.lr-notePopup') } : null
    }
    let popoverOpen = null
    if (bar) { try { popoverOpen = bar.matches(':popover-open') } catch {} }
    const highlight = typeof CSS !== 'undefined' && CSS.highlights && CSS.highlights.has('lr-note-pick')
    let highlightText = ''
    if (highlight) { try { highlightText = Array.from(CSS.highlights.get('lr-note-pick')).map(r => r.toString()).join('') } catch {} }
    return {
      bar: barRect, barButtons: bar ? Array.from(bar.querySelectorAll('button')).map(b => (b.textContent || '').trim()) : [],
      barSide: bar?.dataset.side ?? null, popoverOpen, elementAtBar,
      lessonBar: rect(lessonBar), lessonBarButtons: lessonBar ? Array.from(lessonBar.querySelectorAll('button')).map(b => (b.textContent || '').trim()) : [],
      askPresent: !!document.querySelector('[data-lr-ask]'), popup: rect(popup), selection: selRect, selectionText: selText,
      highlight, highlightText, viewport: { w: window.innerWidth, h: window.innerHeight }, activeClass: document.activeElement?.className ?? '', activeTag: document.activeElement?.tagName ?? ''
    }
  })()`)
  const clickBarButton = async name => {
    const box = await evaluate(`(()=>{const b=Array.from(document.querySelectorAll('.lr-noteSelectionBar button')).find(x=>(x.textContent||'').trim()===${JSON.stringify(name)}); if(!b) return null; const r=b.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}})()`)
    if (!box) throw new Error('toolbar button missing: ' + name)
    await clickAt(box.x, box.y, 260)
  }
  const clickSelector = async (selector, wait = 260) => {
    const box = await rectOf(selector)
    if (!box) throw new Error('selector missing: ' + selector)
    await clickAt(box.cx, box.cy, wait)
  }
  const cardInfo = () => evaluate(`(()=>{
    const rect = el => { if (!el) return null; const r = el.getBoundingClientRect(); return {x:r.x,y:r.y,w:r.width,h:r.height,right:r.right,bottom:r.bottom,cx:r.x+r.width/2,cy:r.y+r.height/2} }
    const popup = document.querySelector('.lr-notePopup')
    const cont = document.querySelector('.lr-noteContinue')
    const badge = document.querySelector('.lr-noteContinueBadge .lr-noteBadgeRobot path')
    const cs = popup ? getComputedStyle(popup) : null
    return {
      popup: rect(popup), background: cs?.backgroundColor ?? null, color: cs?.color ?? null,
      pinRobot: !!document.querySelector('.lr-notePin .lr-noteBadgeRobot'),
      continueButton: rect(cont), continueText: cont?.textContent?.trim() ?? null,
      continueFullRow: !!(popup && cont && cont.getBoundingClientRect().width >= popup.getBoundingClientRect().width - 44),
      continueBadgePath: badge?.getAttribute('d')?.slice(0, 24) ?? null,
      followToggle: document.querySelector('.lr-noteFollowToggle')?.textContent?.trim() ?? null,
      followAnswerVisible: !!document.querySelector('.lr-noteFollowAnswer'),
      syncError: document.querySelector('.lr-noteSyncError')?.textContent?.trim() ?? null,
    }
  })()`)
  const harness = () => evaluate(`window.__annotationHarness ? {
    insertedCount: window.__annotationHarness.inserted.length,
    lastPrompt: window.__annotationHarness.inserted.at(-1)?.prompt ?? '',
    notesCalls: window.__annotationHarness.notes.calls,
    notesItems: window.__annotationHarness.notes.items,
    failCreate: window.__annotationHarness.notes.failCreate,
    failUpdate: window.__annotationHarness.notes.failUpdate,
  } : null`)
  const setNotesFailure = (field, value) => evaluate(`(()=>{ if (window.__annotationHarness) window.__annotationHarness.notes[${JSON.stringify(field)}] = ${JSON.stringify(value)} })()`)
  const storedAnnotation = () => evaluate(`(()=>{ try { return JSON.parse(localStorage.getItem(${JSON.stringify(NOTE_KEY)}) || '[]') } catch { return null } })()`)
  const tutorInfo = () => evaluate(`(()=>{
    const rect = el => { if (!el) return null; const r = el.getBoundingClientRect(); return {x:r.x,y:r.y,w:r.width,h:r.height,right:r.right,bottom:r.bottom,cx:r.x+r.width/2,cy:r.y+r.height/2} }
    const panel = document.querySelector('.lr-tutor')
    const textarea = document.querySelector('.lr-tutorTextarea')
    return {
      panel: rect(panel), popup: rect(document.querySelector('.lr-notePopup')),
      popupOpen: !!document.querySelector('.lr-notePopup'),
      citation: document.querySelector('.lr-citation')?.textContent?.trim() ?? null,
      textareaValue: textarea?.value ?? null, textareaFocused: document.activeElement === textarea,
      pinned: panel?.getAttribute('data-pinned') ?? null,
      assistantCount: document.querySelectorAll('.lr-tutorMsg-assistant').length,
      streaming: !!document.querySelector('.lr-tutorMsg-streaming'),
      appendButtons: Array.from(document.querySelectorAll('.lr-appendNoteBtn')).map(b => ({ text: b.textContent?.trim(), disabled: b.disabled })),
      appendStatus: Array.from(document.querySelectorAll('.lr-appendNoteStatus')).map(s => ({ text: s.textContent?.trim(), cls: s.className })),
      storage: (() => { try { return JSON.parse(localStorage.getItem('dsh.learning-tutor.tutorWindow.v1') || 'null') } catch { return null } })(),
    }
  })()`)
  const waitAssistantDone = async (expectedCount) => {
    await waitFor(`document.querySelectorAll('.lr-tutorMsg-assistant').length >= ${expectedCount} && !document.querySelector('.lr-tutorMsg-streaming')`, 6000)
    await sleep(120)
  }
  const sendQuestion = async (question, waitInserted) => {
    const ta = await rectOf('.lr-tutorTextarea')
    if (!ta) throw new Error('textarea missing')
    await clickAt(ta.cx, ta.cy, 120)
    await evaluate(`(()=>{const t=document.querySelector('.lr-tutorTextarea'); const setter=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set; setter.call(t, ${JSON.stringify(question)}); t.dispatchEvent(new Event('input',{bubbles:true}))})()`)
    await sleep(120)
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 })
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 })
    await waitFor(`window.__annotationHarness && window.__annotationHarness.inserted.length >= ${waitInserted}`, 4000)
    await sleep(200)
  }

  if (label === 'before') {
    // Baseline: selecting inside the existing annotation card shows the lesson toolbar behind it.
    await setup({ theme: 'light' })
    await openPopup()
    const card = await cardInfo()
    await dragSelect('.lr-notePopup .lr-noteAnswer', '再走一小步')
    const info = await selectionInfo()
    await screenshot('before-01-selection-overlap-light')
    metrics.beforeLight = { card, selection: info }
    const lessonBarPeek = info.lessonBar !== null && info.popup !== null && (
      info.lessonBar.x < info.popup.x - 1 || info.lessonBar.right > info.popup.right + 1
    )
    record('baseline-reproduces-lesson-toolbar-under-card', info.lessonBar !== null && !info.bar, { lessonBar: roundRect(info.lessonBar), annotationBar: info.bar })
    record('baseline-lesson-toolbar-peeks-beside-card', lessonBarPeek, { lessonBar: roundRect(info.lessonBar), popup: roundRect(info.popup), lessonBarButtons: info.lessonBarButtons })
    record('baseline-missing-followup-entry', card.continueButton === null && card.followToggle === null, card)

    await clearSelection()
    await setup({ theme: 'dark' })
    await openPopup()
    await dragSelect('.lr-notePopup .lr-noteAnswer', '再走一小步')
    const dark = await selectionInfo()
    await screenshot('before-02-selection-overlap-dark')
    metrics.beforeDark = dark
    record('baseline-dark-reproduces-overlap', dark.lessonBar !== null && !dark.bar, { lessonBar: roundRect(dark.lessonBar), selection: dark.selectionText })

    await setup({ theme: 'light', w: 390, h: 720 })
    await openPopup()
    await dragSelect('.lr-notePopup .lr-noteAnswer', '再走一小步')
    const narrow = await selectionInfo()
    await screenshot('before-03-selection-overlap-narrow')
    metrics.beforeNarrow = narrow
    record('baseline-narrow-reproduces-overlap', narrow.lessonBar !== null && !narrow.bar, { lessonBar: roundRect(narrow.lessonBar), popup: roundRect(narrow.popup), viewport: narrow.viewport })
  } else {
    // ── 1. Light theme: card, selection toolbar, formula, code, multi-line, scroll ──
    await setup({ theme: 'light' })
    await openPopup()
    const card = await cardInfo()
    metrics.card = card
    const wheelBefore = await evaluate("(()=>{const p=document.querySelector('.lr-notePopup'); return {scrollTop:p.scrollTop, scrollHeight:p.scrollHeight, clientHeight:p.clientHeight}})()")
    const wheelBox = await rectOf('.lr-notePopup')
    // Simulate a host/ancestor wheel handler that tries to block canvas scrolling.
    await evaluate("window.__wheelBlocked = 0; window.__wheelBlocker = e => { if (e.target instanceof Element && e.target.closest('.lr-notePopup')) { window.__wheelBlocked += 1; e.preventDefault() } }; document.addEventListener('wheel', window.__wheelBlocker)")
    const wheelX = wheelBox.cx, wheelY = wheelBox.y + Math.min(180, wheelBox.h / 2)
    await mouse('mouseMoved', wheelX, wheelY)
    await sleep(60)
    await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: wheelX, y: wheelY, deltaX: 0, deltaY: 180 })
    await sleep(350)
    const wheelAfter = await evaluate("(()=>{const p=document.querySelector('.lr-notePopup'); return {scrollTop:p.scrollTop, scrollHeight:p.scrollHeight, clientHeight:p.clientHeight}})()")
    await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: wheelX, y: wheelY, deltaX: 0, deltaY: 4000 })
    await sleep(350)
    const wheelBottom = await evaluate(`(()=>{
      const p = document.querySelector('.lr-notePopup'); const footer = p?.querySelector('.lr-noteBottom')
      const pr = p?.getBoundingClientRect(); const fr = footer?.getBoundingClientRect()
      return { scrollTop: p?.scrollTop ?? 0, max: p ? p.scrollHeight - p.clientHeight : 0, footerVisible: !!(pr && fr && fr.top >= pr.top - 0.5 && fr.bottom <= pr.bottom + 0.5 && fr.bottom <= innerHeight + 0.5), blocked: window.__wheelBlocked ?? 0 }
    })()`)
    await screenshot('after-14-wheel-scroll-bottom')
    await evaluate("document.removeEventListener('wheel', window.__wheelBlocker); (()=>{const p=document.querySelector('.lr-notePopup'); if(p){p.scrollTop=0; p.dispatchEvent(new Event('scroll'))}})()")
    await sleep(200)
    metrics.wheelScroll = { before: wheelBefore, after: wheelAfter, bottom: wheelBottom }
    record('annotation-card-real-wheel-scroll', wheelAfter.scrollTop > wheelBefore.scrollTop && wheelBefore.scrollHeight > wheelBefore.clientHeight && wheelBottom.scrollTop >= wheelBottom.max - 0.5 && wheelBottom.footerVisible && wheelBottom.blocked === 0, metrics.wheelScroll)
    record('card-keeps-warm-style-cat-and-continue-row',
      card.background === 'rgb(255, 250, 237)' && card.pinRobot && card.continueText?.includes('继续追问') && card.continueFullRow && card.continueBadgePath !== null,
      card)

    const t0 = performance.now()
    const firstDrag = await dragSelect('.lr-notePopup .lr-noteAnswer', '再走一小步')
    const barVisible = await waitFor("!!document.querySelector('.lr-noteSelectionBar')", 1600)
    metrics.toolbarAppearMs = round(performance.now() - t0)
    const firstInfo = await selectionInfo()
    await screenshot('after-01-compact-toolbar-light')
    metrics.selectionLight = { drag: firstDrag, info: firstInfo }
    const viewport = await evaluate('({w: innerWidth, h: innerHeight})')
    const insideViewport = r => r && r.x >= 0 && r.y >= 0 && r.right <= viewport.w + 0.5 && r.bottom <= viewport.h + 0.5
    record('selection-inside-annotation-shows-single-compact-toolbar',
      !!barVisible && JSON.stringify(firstInfo.barButtons) === JSON.stringify(['追问', '解释', '举例', '复制'])
      && firstInfo.popoverOpen === true && firstInfo.elementAtBar?.inBar === true
      && firstInfo.lessonBar === null && !firstInfo.askPresent,
      { buttons: firstInfo.barButtons, popoverOpen: firstInfo.popoverOpen, elementAtBar: firstInfo.elementAtBar, lessonBar: roundRect(firstInfo.lessonBar), askPresent: firstInfo.askPresent })
    record('selection-toolbar-above-below-and-visible',
      overless(firstInfo) && insideViewport(firstInfo.bar), { bar: roundRect(firstInfo.bar), selection: roundRect(firstInfo.selection), side: firstInfo.barSide, toolbarAppearMs: metrics.toolbarAppearMs })
    function overless(info) {
      return !!info.bar && !!info.selection && !overlaps(info.bar, info.selection) && (info.bar.bottom <= info.selection.y + 1 || info.bar.y >= info.selection.bottom - 1)
        && info.elementAtBar?.inPopup !== true
    }
    record('toolbar-is-top-layer-above-card', firstInfo.popoverOpen === true && firstInfo.elementAtBar?.inBar === true, { elementAtBar: firstInfo.elementAtBar })

    // Formula selection (visible KaTeX glyphs only).
    await clearSelection()
    await dragSelect('.lr-notePopup .lr-noteAnswer .katex-html', 'w')
    const formulaBar = await waitFor("!!document.querySelector('.lr-noteSelectionBar')", 1600)
    const formulaInfo = await selectionInfo()
    await screenshot('after-02-formula-selection-light')
    metrics.formulaSelection = formulaInfo
    record('formula-selection-uses-compact-toolbar',
      !!formulaBar && formulaInfo.barButtons.length === 4 && formulaInfo.lessonBar === null && !formulaInfo.askPresent && formulaInfo.selectionText.includes('w'),
      { selectionText: formulaInfo.selectionText, buttons: formulaInfo.barButtons, lessonBar: roundRect(formulaInfo.lessonBar) })

    // Code selection.
    await clearSelection()
    const codeDrag = await dragSelect('.lr-notePopup .lr-codeBlock', 'w = w - lr * dw', '.lr-notePopup .lr-codeBlock', 'b = b - lr * db')
    const codeBar = await waitFor("!!document.querySelector('.lr-noteSelectionBar')", 1600)
    const codeInfo = await selectionInfo()
    metrics.codeSelection = { drag: codeDrag, info: codeInfo }
    record('code-selection-uses-compact-toolbar',
      !!codeBar && codeInfo.barButtons.length === 4 && codeInfo.lessonBar === null && !codeInfo.askPresent,
      { selectionText: codeInfo.selectionText, buttons: codeInfo.barButtons, lessonBar: roundRect(codeInfo.lessonBar) })

    // Multi-line selection across paragraphs.
    await clearSelection()
    await dragSelect('.lr-notePopup .lr-noteAnswer', '第二段用于多行选择', '.lr-notePopup .lr-noteAnswer', '步长由', { endOccurrence: 0 })
    const multiBar = await waitFor("!!document.querySelector('.lr-noteSelectionBar')", 1600)
    const multiInfo = await selectionInfo()
    await screenshot('after-03-multiline-selection-light')
    metrics.multilineSelection = multiInfo
    record('multiline-selection-toolbar-avoids-selection',
      !!multiBar && multiInfo.selection && multiInfo.selection.h > 24 && multiInfo.bar && !overlaps(multiInfo.bar, multiInfo.selection)
      && (multiInfo.bar.bottom <= multiInfo.selection.y + 1 || multiInfo.bar.y >= multiInfo.selection.bottom - 1)
      && insideViewport(multiInfo.bar) && multiInfo.lessonBar === null,
      { selection: roundRect(multiInfo.selection), bar: roundRect(multiInfo.bar), side: multiInfo.barSide, selectionText: multiInfo.selectionText.slice(0, 80) })

    // Scroll sync: toolbar follows the selection and hides when it scrolls out of the popup.
    await clearSelection()
    await dragSelect('.lr-notePopup .lr-noteAnswer', '若梯度为正')
    await waitFor("!!document.querySelector('.lr-noteSelectionBar')", 1600)
    const beforeScroll = await selectionInfo()
    const scrollable = await evaluate("(()=>{const p=document.querySelector('.lr-notePopup'); return {scrollHeight:p.scrollHeight, clientHeight:p.clientHeight, scrollTop:p.scrollTop}})()")
    await evaluate("(()=>{const p=document.querySelector('.lr-notePopup'); p.scrollTop = Math.min(p.scrollHeight - p.clientHeight, p.scrollTop + 70); p.dispatchEvent(new Event('scroll'))})()")
    await sleep(260)
    const afterScroll = await selectionInfo()
    await screenshot('after-04-scrolled-selection-sync-light')
    let followOk = false
    if (afterScroll.bar && beforeScroll.bar) {
      const delta = beforeScroll.selection.y - afterScroll.selection.y
      const moved = Math.abs((beforeScroll.bar.y - afterScroll.bar.y) - delta) <= 8
      followOk = moved && !overlaps(afterScroll.bar, afterScroll.selection) && insideViewport(afterScroll.bar)
    } else if (!afterScroll.bar) {
      followOk = true
    }
    // Scrolling the selected text fully out of the card hides the toolbar.
    await setPopupScroll('top')
    await clearSelection()
    await dragSelect('.lr-notePopup .lr-noteAnswer', '助教标注：这条不是从别的等式')
    await waitFor("!!document.querySelector('.lr-noteSelectionBar')", 1600)
    const topSelected = await selectionInfo()
    await setPopupScroll('bottom')
    await sleep(260)
    const scrolledOut = await selectionInfo()
    metrics.scrollSync = { before: { bar: roundRect(beforeScroll.bar), sel: roundRect(beforeScroll.selection) }, after: { bar: roundRect(afterScroll.bar), sel: roundRect(afterScroll.selection) }, scrollable, topSelected: roundRect(topSelected.selection), scrolledOutBar: scrolledOut.bar }
    record('selection-toolbar-scroll-sync',
      scrollable.scrollHeight > scrollable.clientHeight && beforeScroll.bar !== null && followOk && scrolledOut.bar === null,
      { followOk, beforeBar: roundRect(beforeScroll.bar), afterBar: roundRect(afterScroll.bar), topSelected: roundRect(topSelected.selection), scrolledOut: scrolledOut.bar, scrollable })

    // ── 2. Dark theme and narrow viewport screenshots ──
    await setup({ theme: 'dark' })
    await openPopup()
    await dragSelect('.lr-notePopup .lr-noteAnswer', '再走一小步')
    await waitFor("!!document.querySelector('.lr-noteSelectionBar')", 1600)
    const darkInfo = await selectionInfo()
    const darkCard = await cardInfo()
    await screenshot('after-05-compact-toolbar-dark')
    metrics.dark = { info: darkInfo, card: darkCard }
    record('dark-theme-card-and-toolbar',
      darkInfo.bar !== null && darkInfo.barButtons.length === 4 && darkInfo.lessonBar === null && darkCard.background === 'rgb(42, 38, 30)' && insideViewport(darkInfo.bar) && !overlaps(darkInfo.bar, darkInfo.selection),
      { popupBg: darkCard.background, bar: roundRect(darkInfo.bar), selection: roundRect(darkInfo.selection), buttons: darkInfo.barButtons })

    await setup({ theme: 'light', w: 390, h: 720 })
    await openPopup()
    await dragSelect('.lr-notePopup .lr-noteAnswer', '再走一小步')
    await waitFor("!!document.querySelector('.lr-noteSelectionBar')", 1600)
    const narrowInfo = await selectionInfo()
    const narrowCard = await cardInfo()
    await screenshot('after-06-compact-toolbar-narrow')
    metrics.narrow = { info: narrowInfo, card: narrowCard }
    const narrowViewport = { w: 390, h: 720 }
    record('narrow-viewport-card-and-toolbar-bounded',
      narrowInfo.bar !== null && insideViewport(narrowInfo.bar) && narrowCard.popup !== null
      && narrowCard.popup.x >= 0 && narrowCard.popup.right <= narrowViewport.w + 0.5 && narrowCard.popup.y >= 0 && narrowCard.popup.bottom <= narrowViewport.h + 0.5
      && narrowInfo.lessonBar === null && !overlaps(narrowInfo.bar, narrowInfo.selection),
      { popup: roundRect(narrowCard.popup), bar: roundRect(narrowInfo.bar), selection: roundRect(narrowInfo.selection), viewport: narrowViewport, card: narrowCard })

    // Personal user annotation: floating bubble beside source, no inline card/pin/popup; robot pin preserved.
    const bubbleInfo = () => evaluate(`(()=>{
      const rect = el => { if (!el) return null; const r = el.getBoundingClientRect(); return {x:r.x,y:r.y,w:r.width,h:r.height,right:r.right,bottom:r.bottom} }
      const bubble = document.querySelector('[data-personal-bubble="ann-user-visual-1"]')
      if (!bubble) return { present: false, inline: !!document.querySelector('.lr-inlineNote'), robotPin: !!document.querySelector('.lr-notePin[data-author=robot]') }
      const pill = bubble.querySelector('.lr-pbPill')
      const style = pill ? getComputedStyle(pill) : null
      return {
        present: true, text: (pill?.textContent || '').trim(), rect: rect(bubble), pillRect: rect(pill),
        inline: !!document.querySelector('.lr-inlineNote'), pinUser: !!document.querySelector('.lr-notePin[data-author=user]'),
        robotPin: !!document.querySelector('.lr-notePin[data-author=robot]'), popup: !!document.querySelector('.lr-notePopup'),
        avatarOnly: bubble.hasAttribute('data-pb-avatar-only'),
        background: style?.backgroundColor || '', color: style?.color || '',
        highlight: typeof CSS !== 'undefined' && CSS.highlights ? CSS.highlights.has('lr-saved-excerpt-user') : false,
        article: rect(document.querySelector('.lr-article')), viewport: { w: innerWidth, h: innerHeight },
      }
    })()`)
    const bubbleActions = () => evaluate(`(()=>{const b=document.querySelector('[data-personal-bubble="ann-user-visual-1"] .lr-pbPill'); if(!b) return null; const r=b.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}})()`)
    await setup({ theme: 'light', seedNotes: [BASE_NOTE, USER_NOTE] })
    const bubbleLight = await bubbleInfo()
    await screenshot('after-15-personal-bubble-light')
    record('user-annotation-renders-as-bubble-beside-source-without-inline-card',
      bubbleLight.present && bubbleLight.inline === false && bubbleLight.pinUser === false && bubbleLight.robotPin === true
      && bubbleLight.popup === false && bubbleLight.text.includes('我的理解：先把') && bubbleLight.rect && bubbleLight.rect.w > 0 && bubbleLight.rect.h > 0
      && bubbleLight.highlight === true,
      { present: bubbleLight.present, text: bubbleLight.text, inline: bubbleLight.inline, pinUser: bubbleLight.pinUser, robotPin: bubbleLight.robotPin, highlight: bubbleLight.highlight, rect: roundRect(bubbleLight.rect) })
    const bubblePoint = await bubbleActions()
    if (bubblePoint) await clickAt(bubblePoint.x, bubblePoint.y, 280)
    const bubbleActionsOpen = await waitFor("!!document.querySelector('[data-personal-bubble=\"ann-user-visual-1\"] [data-pb-actions]')", 1600)
    await screenshot('after-16-personal-bubble-actions')
    record('user-annotation-bubble-opens-single-actions', bubbleActionsOpen === true, { opened: bubbleActionsOpen })
    const editBubble = await evaluate("(()=>{const b=document.querySelector('[data-personal-bubble=\"ann-user-visual-1\"] [data-pb-action=\"edit\"]'); if(!b) return null; const r=b.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}})()")
    if (editBubble) await clickAt(editBubble.x, editBubble.y, 240)
    const bubbleEditing = await waitFor("!!document.querySelector('[data-personal-editor] textarea')", 1600)
    await screenshot('after-17-personal-bubble-editing')
    const cancelBubble = await evaluate("(()=>{const b=Array.from(document.querySelectorAll('[data-personal-editor] button')).find(x=>(x.textContent||'').trim()==='取消'); if(!b) return null; const r=b.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}})()")
    if (cancelBubble) await clickAt(cancelBubble.x, cancelBubble.y, 200)
    record('user-annotation-bubble-edit-opens-and-cancels', bubbleEditing === true && !(await evaluate("!!document.querySelector('[data-personal-editor]')")), { bubbleEditing })

    await setup({ theme: 'dark', seedNotes: [USER_NOTE] })
    const bubbleDark = await bubbleInfo()
    await screenshot('after-18-personal-bubble-dark')
    record('user-annotation-bubble-dark-theme',
      bubbleDark.present && bubbleDark.inline === false && bubbleDark.background !== '' && bubbleDark.text.includes('我的理解：先把'),
      { background: bubbleDark.background, color: bubbleDark.color, text: bubbleDark.text })

    await setup({ theme: 'light', w: 390, h: 720, seedNotes: [USER_NOTE] })
    const bubbleNarrow = await bubbleInfo()
    await screenshot('after-19-personal-bubble-narrow')
    record('user-annotation-bubble-narrow-bounded',
      bubbleNarrow.present && bubbleNarrow.rect && bubbleNarrow.rect.x >= 0 && bubbleNarrow.rect.right <= bubbleNarrow.viewport.w + 1
      && bubbleNarrow.inline === false,
      { rect: roundRect(bubbleNarrow.rect), article: roundRect(bubbleNarrow.article), viewport: bubbleNarrow.viewport, avatarOnly: bubbleNarrow.avatarOnly })

    // ── 3. Draft preservation + staged highlight while composer focused ──
    await setup({ theme: 'light' })
    await clickSelector('.lr-tutorRobot', 450)
    await waitFor("!!document.querySelector('.lr-tutorTextarea')", 3000)
    await evaluate(`(()=>{const t=document.querySelector('.lr-tutorTextarea'); const setter=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set; setter.call(t, '原有草稿'); t.dispatchEvent(new Event('input',{bubbles:true}))})()`)
    await sleep(120)
    await openPopup()
    await dragSelect('.lr-notePopup .lr-noteAnswer', '再走一小步')
    await waitFor("!!document.querySelector('.lr-noteSelectionBar')", 1600)
    await clickBarButton('追问')
    await sleep(420)
    const staged = await tutorInfo()
    const stagedSelection = await selectionInfo()
    await screenshot('after-07-annotation-followup-staged-highlight')
    metrics.staged = { tutor: staged, selection: stagedSelection }
    record('followup-stages-quote-only-keeps-draft-popup-highlight',
      staged.citation?.includes('再走一小步') === true && staged.textareaValue === '原有草稿' && staged.textareaFocused === true
      && staged.popupOpen === true && staged.selection === undefined && stagedSelection.highlight === true
      && stagedSelection.highlightText.includes('再走一小步')
      && (await harness()).insertedCount === 0,
      { citation: staged.citation, draft: staged.textareaValue, focused: staged.textareaFocused, popupOpen: staged.popupOpen, highlight: stagedSelection.highlight, highlightText: stagedSelection.highlightText })
    record('card-and-tutor-do-not-overlap-when-coexisting',
      staged.panel && staged.popup && !overlaps(staged.panel, staged.popup) && staged.popupOpen,
      { panel: roundRect(staged.panel), popup: roundRect(staged.popup) })

    // ── 4. Card/floating avoidance + remembered tutor window state ──
    await clearSelection()
    await setup({ theme: 'light' })
    await clickSelector('.lr-tutorRobot', 450)
    await waitFor("!!document.querySelector('.lr-tutor')", 3000)
    await clickSelector('.lr-tutorPinBtn', 160)
    const head = await rectOf('.lr-tutorHead')
    await mouse('mouseMoved', head.cx, head.cy); await sleep(20)
    await mouse('mousePressed', head.cx, head.cy, { buttons: 1 }); await sleep(25)
    for (let i = 1; i <= 12; i++) { await mouse('mouseMoved', head.cx - 60 * i / 12, head.cy + 40 * i / 12, { buttons: 1 }); await sleep(12) }
    await mouse('mouseReleased', head.cx - 60, head.cy + 40, { buttons: 0 }); await sleep(280)
    const memoryBefore = await evaluate("localStorage.getItem('dsh.learning-tutor.tutorWindow.v1')")
    await openPopup()
    await sleep(320)
    const coexist = await tutorInfo()
    const memoryAfter = await evaluate("localStorage.getItem('dsh.learning-tutor.tutorWindow.v1')")
    await screenshot('after-08-card-tutor-avoidance')
    metrics.avoidance = { before: JSON.parse(memoryBefore || 'null'), after: JSON.parse(memoryAfter || 'null'), coexist: { panel: roundRect(coexist.panel), popup: roundRect(coexist.popup), pinned: coexist.pinned } }
    record('annotation-card-avoids-pinned-tutor-window-without-moving-it',
      !!coexist.panel && !!coexist.popup && !overlaps(coexist.panel, coexist.popup) && memoryBefore === memoryAfter && coexist.pinned === 'true',
      { panel: roundRect(coexist.panel), popup: roundRect(coexist.popup), pinned: coexist.pinned, memoryUnchanged: memoryBefore === memoryAfter })

    // ── 5. Explain intent via real session ──
    await dragSelect('.lr-notePopup .lr-noteAnswer', '再走一小步')
    await waitFor("!!document.querySelector('.lr-noteSelectionBar')", 1600)
    await clickBarButton('解释')
    await waitFor("window.__annotationHarness && window.__annotationHarness.inserted.length >= 1", 4000)
    await sleep(260)
    const explainH = await harness()
    const explainPrompt = explainH.lastPrompt
    metrics.explain = { promptLength: explainPrompt.length, hasAnnotation: explainPrompt.includes('【助教标注全文'), hasSelection: explainPrompt.includes('【用户划选原文（原样保留）】'), hasIntent: explainPrompt.includes('直接说明这段内容的意思'), hasReference: decodeURIComponent(explainPrompt).includes('"annotationId":"ann-visual-1"'), hasOriginal: explainPrompt.includes('乘积法则') || explainPrompt.includes('做完后请尝试') }
    record('explain-sends-existing-intent-with-annotation-context',
      metrics.explain.hasAnnotation && metrics.explain.hasSelection && metrics.explain.hasIntent && metrics.explain.hasReference
      && explainPrompt.includes(ANSWER) && explainPrompt.includes('再走一小步'),
      metrics.explain)
    await waitAssistantDone(1)
    await clearSelection()

    // ── 6. Whole-annotation follow-up, append, continuous turns, 404, reload ──
    // Use a fresh seeded annotation so the follow-up thread starts empty.
    await setup({ theme: 'light' })
    await openPopup()
    await scrollSelectorIntoPopup('.lr-noteContinue')
    await clickSelector('.lr-noteContinue', 500)
    await waitFor("!!document.querySelector('.lr-tutorTextarea')", 3000)
    await sleep(300)
    const wholeStage = await tutorInfo()
    record('whole-annotation-continue-stages-full-context',
      wholeStage.citation?.includes('做完后请尝试自己写出每一步的依据') === true && wholeStage.popupOpen === true,
      { citation: wholeStage.citation, popupOpen: wholeStage.popupOpen, textareaFocused: wholeStage.textareaFocused })
    await sendQuestion('这条标注为什么成立？', 1)
    const wholeH = await harness()
    const wholeDecoded = decodeURIComponent(wholeH.lastPrompt)
    metrics.wholePrompt = { hasQuestion: wholeH.lastPrompt.includes('【本次问题】\n这条标注为什么成立？'), hasAnnotation: wholeH.lastPrompt.includes(ANSWER), hasReference: wholeDecoded.includes('"annotationId":"ann-visual-1"'), noSelected: !wholeH.lastPrompt.includes('【用户划选原文（原样保留）】') }
    record('whole-annotation-prompt-includes-question-full-annotation-and-reference',
      metrics.wholePrompt.hasQuestion && metrics.wholePrompt.hasAnnotation && metrics.wholePrompt.hasReference && metrics.wholePrompt.noSelected,
      metrics.wholePrompt)
    await waitAssistantDone(1)
    const beforeAppend = await tutorInfo()
    record('answer-offers-explicit-append-to-original-annotation',
      beforeAppend.appendButtons.length >= 1 && beforeAppend.appendButtons[0].text?.includes('追加到标注') && beforeAppend.appendButtons[0].disabled === false,
      beforeAppend.appendButtons)
    await clickSelector('.lr-appendNoteBtn', 500)
    await waitFor("!!document.querySelector('.lr-appendNoteStatus.is-saved')", 3000)
    await waitFor("!!document.querySelector('.lr-noteFollowToggle')", 2000)
    await setPopupScroll('bottom')
    const stored1 = await storedAnnotation()
    const h1 = await harness()
    const card1 = await cardInfo()
    await screenshot('after-09-followup-appended')
    metrics.append1 = { followUps: stored1?.[0]?.followUps, personalNote: stored1?.[0]?.personalNote, notesCalls: h1.notesCalls.length, card: card1 }
    record('explicit-append-persists-followup-and-syncs-personal-note',
      stored1?.[0]?.followUps?.length === 1 && stored1[0].followUps[0].question === '这条标注为什么成立？'
      && stored1[0].followUps[0].noteSynced === true && !!stored1[0].personalNote?.noteId
      && h1.notesCalls.some(c => c.action === 'create' && String(c.body).includes('## 补充问答') && String(c.body).includes('每一步都会让 loss 变小'))
      && card1.followToggle?.includes('补充问答 · 1') === true && card1.followAnswerVisible === true,
      { followUps: stored1?.[0]?.followUps?.length, personalNote: stored1?.[0]?.personalNote, notesCalls: h1.notesCalls.length, followToggle: card1.followToggle, followAnswerVisible: card1.followAnswerVisible })

    // Re-click append same answer: dedupe, no duplicate turn / API call.
    const callsBeforeDedupe = h1.notesCalls.length
    await clickSelector('.lr-appendNoteBtn', 420)
    await sleep(320)
    const hDedupe = await harness()
    const storedDedupe = await storedAnnotation()
    record('repeat-append-is-deduplicated',
      storedDedupe?.[0]?.followUps?.length === 1 && hDedupe.notesCalls.length === callsBeforeDedupe,
      { followUps: storedDedupe?.[0]?.followUps?.length, callsBefore: callsBeforeDedupe, callsAfter: hDedupe.notesCalls.length, status: (await tutorInfo()).appendStatus })

    // Continuous multi-turn: select inside the follow-up answer and ask again.
    await clearSelection()
    await dragSelect('.lr-notePopup .lr-noteFollowAnswer', '每一步都会让 loss 变小')
    const turnBar = await waitFor("!!document.querySelector('.lr-noteSelectionBar')", 1600)
    const turnInfo = await selectionInfo()
    record('selection-inside-followup-answer-uses-compact-toolbar',
      !!turnBar && turnInfo.barButtons.length === 4 && turnInfo.lessonBar === null && turnInfo.selectionText.includes('每一步都会让 loss 变小'),
      { buttons: turnInfo.barButtons, selectionText: turnInfo.selectionText })
    await clickBarButton('追问')
    await sleep(350)
    await sendQuestion('为什么每一步都会让 loss 变小？', 2)
    await waitAssistantDone(2)
    await evaluate(`(()=>{const all=Array.from(document.querySelectorAll('.lr-appendNoteBtn')); const target=all[all.length-1]; target?.click()})()`)
    await waitFor("document.querySelectorAll('.lr-appendNoteStatus.is-saved').length >= 2", 3000)
    await sleep(260)
    const stored2 = await storedAnnotation()
    const h2 = await harness()
    await screenshot('after-10-multi-turn-followups')
    metrics.append2 = { followUps: stored2?.[0]?.followUps?.length, personalNote: stored2?.[0]?.personalNote, updateCalls: h2.notesCalls.filter(c => c.action === 'update').length }
    record('continuous-multi-turn-followup-persists-second-turn',
      stored2?.[0]?.followUps?.length === 2 && stored2[0].followUps[1].selectedText?.includes('每一步都会让 loss 变小')
      && stored2[0].followUps.every(f => f.noteSynced === true)
      && h2.notesCalls.filter(c => c.action === 'update').length >= 1,
      { followUps: stored2?.[0]?.followUps?.length, selectedText: stored2?.[0]?.followUps?.[1]?.selectedText, updateCalls: h2.notesCalls.filter(c => c.action === 'update').length, personalNote: stored2?.[0]?.personalNote })

    const actions = await evaluate(`(()=>({
      edit: Array.from(document.querySelectorAll('.lr-notePopup .lr-editNote')).length,
      remove: Array.from(document.querySelectorAll('.lr-notePopup .lr-noteBottom button')).some(b => (b.textContent || '').includes('删除')),
      tutorCopy: Array.from(document.querySelectorAll('.lr-tutorAction')).some(b => (b.textContent || '').includes('复制')),
      tutorLocate: Array.from(document.querySelectorAll('.lr-tutorAction')).some(b => (b.textContent || '').includes('定位')),
    }))()`)
    record('original-annotation-edit-delete-and-tutor-actions-present',
      actions.edit >= 1 && actions.remove && actions.tutorCopy && actions.tutorLocate, actions)

    // 404 (deleted linked personal note): content retained + explicit error, no fake success.
    await clearSelection()
    await scrollSelectorIntoPopup('.lr-noteContinue')
    await clickSelector('.lr-noteContinue', 450)
    await sleep(320)
    await sendQuestion('再补一个第三轮追问', 3)
    await waitAssistantDone(3)
    await setNotesFailure('failUpdate', true)
    await evaluate(`(()=>{const all=Array.from(document.querySelectorAll('.lr-appendNoteBtn')); const target=all[all.length-1]; target?.click()})()`)
    await waitFor("Array.from(document.querySelectorAll('.lr-appendNoteStatus')).some(s => /404/.test(s.textContent || ''))", 3000)
    await sleep(320)
    await setPopupScroll('bottom')
    const stored404 = await storedAnnotation()
    const h404 = await harness()
    const card404 = await cardInfo()
    const tutor404 = await tutorInfo()
    await screenshot('after-11-sync-404-retained')
    metrics.failure404 = { followUps: stored404?.[0]?.followUps?.length, syncError: stored404?.[0]?.syncError, personalNote: stored404?.[0]?.personalNote, status: tutor404.appendStatus, cardSyncError: card404.syncError, notesItems: h404.notesItems?.length }
    record('sync-404-retains-content-and-shows-explicit-failure',
      stored404?.[0]?.followUps?.length === 3
      && String(stored404?.[0]?.syncError ?? '').includes('HTTP 404')
      && stored404[0].followUps[2].noteSynced !== true
      && tutor404.appendStatus.length === 3
      && tutor404.appendStatus.at(-1).cls.includes('is-warning') && /404/.test(tutor404.appendStatus.at(-1).text) && !tutor404.appendStatus.at(-1).cls.includes('is-saved')
      && String(card404.syncError ?? '').includes('HTTP 404'),
      metrics.failure404)
    await setNotesFailure('failUpdate', false)
    await setPopupScroll('bottom')
    await clickSelector('.lr-noteSyncError button', 500)
    await waitFor("!document.querySelector('.lr-noteSyncError')", 3000)
    await sleep(260)
    const storedRetry = await storedAnnotation()
    const hRetry = await harness()
    metrics.retry = { followUps: storedRetry?.[0]?.followUps?.length, syncError: storedRetry?.[0]?.syncError, personalNote: storedRetry?.[0]?.personalNote, creates: hRetry.notesCalls.filter(c => c.action === 'create').length }
    record('retry-sync-recovers-without-losing-turns',
      storedRetry?.[0]?.followUps?.length === 3 && !storedRetry[0].syncError && storedRetry[0].followUps.every(f => f.noteSynced === true)
      && !!storedRetry[0].personalNote?.noteId && hRetry.notesCalls.filter(c => c.action === 'create').length >= 2,
      metrics.retry)

    // Reload persistence: follow-ups and personal note association survive a full reload.
    const memoryBeforeReload = await evaluate("localStorage.getItem('dsh.learning-tutor.tutorWindow.v1')")
    await send('Page.reload'); await sleep(1000)
    await evaluate("document.querySelector('.lr-courseMainBtn')?.click()")
    await sleep(750)
    await waitFor("!!document.querySelector('.lr-notePin')", 5000)
    await openPopup()
    const persistedCard = await cardInfo()
    const persistedNote = await storedAnnotation()
    if (persistedCard.followToggle && !persistedCard.followAnswerVisible) {
      await scrollSelectorIntoPopup('.lr-noteFollowToggle')
      const toggle = await rectOf('.lr-noteFollowToggle')
      if (toggle) await clickAt(toggle.cx, toggle.cy, 300)
    }
    await setPopupScroll('bottom')
    const persistedCardOpen = await cardInfo()
    await screenshot('after-12-reload-persisted')
    record('followups-persist-across-reload-with-old-record-compatibility',
      persistedCard.followToggle?.includes('补充问答 · 3') === true && persistedCardOpen.followAnswerVisible === true
      && persistedNote?.[0]?.followUps?.length === 3 && !!persistedNote[0].personalNote?.noteId,
      { toggle: persistedCard.followToggle, visibleAfterExpand: persistedCardOpen.followAnswerVisible, count: persistedNote?.[0]?.followUps?.length, personalNote: persistedNote?.[0]?.personalNote })

    // Legacy record without new fields still opens and can be appended to.
    await evaluate(`(()=>{const legacy={id:'legacy-1',quote:${JSON.stringify(QUOTE)},answer:${JSON.stringify(ANSWER)},block:'',heading:'',folded:false}; localStorage.setItem(${JSON.stringify(NOTE_KEY)}, JSON.stringify([legacy]))})()`)
    await send('Page.reload'); await sleep(1000)
    await evaluate("document.querySelector('.lr-courseMainBtn')?.click()")
    await sleep(750)
    await waitFor("!!document.querySelector('.lr-notePin')", 5000)
    await openPopup()
    const legacyCard = await cardInfo()
    await screenshot('after-13-legacy-record')
    record('legacy-record-without-followups-still-renders',
      legacyCard.continueText?.includes('继续追问') === true && legacyCard.followToggle === null && legacyCard.pinRobot === true,
      legacyCard)
    metrics.memoryStable = await evaluate("localStorage.getItem('dsh.learning-tutor.tutorWindow.v1')") === memoryBeforeReload
  }

  const result = {
    label,
    scenario,
    timestamp: new Date().toISOString(),
    repoRoot,
    environment: { viewport: '1160x900 (+390x720 narrow)', harness: 'Vite visual harness + Headless Chrome CDP real pointer drags (synthetic chat facade, no model calls)' },
    metrics,
    checks,
    errors,
    failures,
  }
  await writeFile(join(evidenceDir, `${label}.json`), JSON.stringify(result, null, 2) + '\n')
  console.log(JSON.stringify({ label, checks: Object.keys(checks).length, failures, errors }, null, 2))
} catch (error) {
  errors.push(String(error?.stack ?? error).slice(0, 1200))
  const result = { label, scenario, timestamp: new Date().toISOString(), repoRoot, metrics, checks, errors, failures }
  await writeFile(join(evidenceDir, `${label}.json`), JSON.stringify(result, null, 2) + '\n')
  console.error(error)
  process.exitCode = 1
} finally {
  try { ws?.close() } catch { /* best effort */ }
  try { chrome.kill() } catch { /* best effort */ }
  try { await server.close() } catch { /* best effort */ }
  await rm(profile, { recursive: true, force: true }).catch(() => undefined)
}
