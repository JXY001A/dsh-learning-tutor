// M2.1.1 visual scenarios: isolated Vite harness + system Chrome (headless CDP).
// Uses 5 synthetic formal courses and 3 drafts in different states.
// Not the real DSH Desktop app; real host verification is a separate script.
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const outputDir = resolve(root, 'visual-output/scenarios')
const chromePath = process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const sleep = ms => new Promise(resolveSleep => setTimeout(resolveSleep, ms))

async function waitFor(fn, ms = 15_000, label = 'condition') {
  const end = Date.now() + ms
  let last
  while (Date.now() < end) {
    try { const value = await fn(); if (value) return value } catch (error) { last = error }
    await sleep(100)
  }
  throw new Error('Timed out waiting for ' + label + (last ? ': ' + last.message : ''))
}

async function main() {
  if (!existsSync(chromePath)) throw new Error('Chrome not found: ' + chromePath)
  await mkdir(outputDir, { recursive: true })
  const server = await createServer({ configFile: resolve(root, 'vite.visual.config.ts') })
  await server.listen()
  const addr = server.httpServer?.address()
  const port = typeof addr === 'object' && addr ? addr.port : null
  if (!port) throw new Error('no Vite port')
  const origin = 'http://127.0.0.1:' + port

  const profile = await mkdtemp(join(tmpdir(), 'dsh-m2-scenarios-'))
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
        if (message.error) p.no(new Error(JSON.stringify(message.error)))
        else p.ok(message.result)
        return
      }
      if (message.method === 'Runtime.exceptionThrown') errors.push(String(message.params.exceptionDetails?.exception?.description ?? message.params.exceptionDetails?.text ?? '').slice(0, 500))
    })
    const send = (method, params = {}) => new Promise((ok, no) => {
      const id = nextId++; const timer = setTimeout(() => { pending.delete(id); no(new Error('CDP timeout: ' + method)) }, 15000)
      pending.set(id, { ok: v => { clearTimeout(timer); ok(v) }, no: e => { clearTimeout(timer); no(e) } })
      ws.send(JSON.stringify({ id, method, params }))
    })
    const evaluate = async expression => {
      const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
      if (result.exceptionDetails) throw new Error('eval failed: ' + JSON.stringify(result.exceptionDetails).slice(0, 500))
      return result.result?.value
    }
    await send('Page.enable'); await send('Runtime.enable')
    const report = {
      generatedAt: new Date().toISOString(),
      mode: 'isolated Vite harness + system Chrome headless; synthetic 5-course data; not real DSH Desktop',
      cases: [],
      assertions: [],
      errors,
    }
    const assert = (id, pass, detail) => {
      report.assertions.push({ id, pass: !!pass, detail })
      if (!pass) errors.push('assertion failed: ' + id)
    }
    const navigate = async (scenario, width = 1440, height = 900, theme = 'light') => {
      await send('Page.navigate', { url: `${origin}/tests/visual/index.html?w=${width}&h=${height}&theme=${theme}&scenario=${scenario}` })
      await waitFor(async () => await evaluate("document.readyState==='complete' && !!document.querySelector('.lr-root') && !!document.querySelector('.lr-goalInput')"), 15000, `harness ${scenario}`)
      await evaluate('document.fonts ? document.fonts.ready.then(() => true) : true')
      await sleep(300)
    }
    const shot = async (name, detail) => {
      const r = await evaluate("(()=>{const r=document.querySelector('.lr-root').getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}})()")
      const s = await send('Page.captureScreenshot', { format: 'png', clip: { ...r, scale: 1 } })
      await writeFile(join(outputDir, name), Buffer.from(s.data, 'base64'))
      report.cases.push({ name, ...detail })
      console.log('captured', name)
    }
    const clickAria = prefix => evaluate("(()=>{const b=[...document.querySelectorAll('button')].find(b=>(b.getAttribute('aria-label')||'').startsWith(" + JSON.stringify(prefix) + "));if(!b)return null;b.click();return b.getAttribute('aria-label')})()")
    const clickTab = text => evaluate("(()=>{const b=[...document.querySelectorAll('button[role=tab]')].find(b=>b.textContent.includes(" + JSON.stringify(text) + "));if(!b)return null;b.click();return b.textContent.trim()})()")
    const setGoal = value => evaluate("(()=>{const ta=document.querySelector('.lr-goalInput');const setter=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set;setter.call(ta," + JSON.stringify(value) + ");ta.dispatchEvent(new Event('input',{bubbles:true}));ta.focus();return ta.value})()")
    const counts = () => evaluate("({courses:document.querySelectorAll('.lr-courseMainBtn').length,drafts:document.querySelectorAll('.lr-draftCard').length,draftSections:document.querySelectorAll('.lr-draftSection').length,tabs:[...document.querySelectorAll('[role=tab]')].map(b=>b.innerText.replace(/\\n/g,' ').trim())})")

    // 1/2. Desktop home with 5 formal courses, light and dark.
    await navigate('home', 1440, 900, 'light')
    await waitFor(async () => (await counts()).courses === 5, 5000, '5 courses light')
    const lightCounts = await counts()
    assert('home-5-courses-no-drafts', lightCounts.courses === 5 && lightCounts.drafts === 0 && lightCounts.draftSections === 0, lightCounts)
    assert('home-tab-counts', lightCounts.tabs.length === 3 && lightCounts.tabs[0].includes('5') && lightCounts.tabs[1].includes('0') && lightCounts.tabs[2].includes('0'), lightCounts.tabs)
    await shot('01-home-desktop-5-courses.png', { scenario: 'home', viewport: '1440x900', theme: 'light', counts: lightCounts })
    await navigate('home', 1440, 900, 'dark')
    await waitFor(async () => (await counts()).courses === 5, 5000, '5 courses dark')
    await shot('02-home-desktop-dark.png', { scenario: 'home', viewport: '1440x900', theme: 'dark', counts: await counts() })

    // 3. Empty library.
    await navigate('empty', 1440, 900, 'light')
    await waitFor(async () => await evaluate("!!document.querySelector('.lr-libraryEmpty')"), 5000, 'empty state')
    await shot('03-empty-library.png', { scenario: 'empty', viewport: '1440x900', theme: 'light' })

    // 4/5. Goal input and preferences popover (no layout shift).
    await navigate('home', 1440, 900, 'light')
    await setGoal('从零理解 Embedding：用 Python 与 NumPy 实现一个相似度查询示例')
    await sleep(200)
    await shot('04-goal-input.png', { scenario: 'goal-input', viewport: '1440x900', theme: 'light' })
    const beforeMetrics = await evaluate("(()=>{const s=document.querySelector('.lr-overviewScroll');const c=document.querySelector('.lr-composer').getBoundingClientRect();return {scrollHeight:s.scrollHeight,composerTop:c.top,composerHeight:c.height}})()")
    await evaluate("document.querySelector('.lr-prefBtn').click()")
    await waitFor(async () => await evaluate("!!document.querySelector('.lr-prefMenu')"), 3000, 'preferences menu')
    await sleep(200)
    const afterMetrics = await evaluate("(()=>{const s=document.querySelector('.lr-overviewScroll');const c=document.querySelector('.lr-composer').getBoundingClientRect();return {scrollHeight:s.scrollHeight,composerTop:c.top,composerHeight:c.height}})()")
    assert('preferences-popover-no-layout-shift',
      beforeMetrics.scrollHeight === afterMetrics.scrollHeight
      && Math.abs(beforeMetrics.composerTop - afterMetrics.composerTop) < 1
      && Math.abs(beforeMetrics.composerHeight - afterMetrics.composerHeight) < 1,
      { beforeMetrics, afterMetrics })
    await shot('05-preferences-menu.png', { scenario: 'learning-preferences', viewport: '1440x900', theme: 'light', layout: { before: beforeMetrics, after: afterMetrics } })

    // 6. Course expanded lessons (single course), compact collapsed by default.
    await navigate('home', 1440, 900, 'light')
    const collapsedLessons = await evaluate("document.querySelectorAll('.lr-lessonList').length")
    await evaluate("document.querySelector('.lr-courseExpand').click()")
    await waitFor(async () => await evaluate("!!document.querySelector('.lr-lessonList')"), 3000, 'expanded lessons')
    await sleep(200)
    await shot('06-course-expanded.png', { scenario: 'course-expanded', viewport: '1440x900', theme: 'light', collapsedLessons })
    assert('lessons-collapsed-by-default', collapsedLessons === 0, { collapsedLessons })

    // 7. Continue learning after a real reading record was produced by the reader flow.
    await send('Page.navigate', { url: origin + '/tests/visual/index.html?w=1440&h=900&theme=light&scenario=home' })
    await waitFor(async () => await evaluate("document.readyState==='complete' && document.querySelectorAll('.lr-courseMainBtn').length===5"), 15000, 'home for continue')
    await evaluate("document.querySelector('.lr-courseMainBtn').click()")
    await waitFor(async () => await evaluate("document.body.innerText.includes('本课目标')"), 8000, 'reader for continue')
    await sleep(400)
    await clickAria('返回课程目录')
    await waitFor(async () => await evaluate("!!document.querySelector('.lr-continueCard')"), 8000, 'continue card')
    await sleep(200)
    const continueMeta = await evaluate("document.querySelector('.lr-continueMeta')?.textContent||''")
    const numberMatches = (continueMeta.match(/第\s*0?1\s*课/g) ?? []).length
    assert('continue-lesson-number-not-duplicated', numberMatches === 1 && !continueMeta.includes('第 01 课'), { continueMeta, numberMatches })
    await shot('07-continue-learning.png', { scenario: 'continue-learning', viewport: '1440x900', theme: 'light', continueMeta })

    // 8. Drafts list with 3 different states; mutual exclusion with all courses.
    await navigate('drafts', 1440, 900, 'light')
    await waitFor(async () => (await counts()).courses === 5, 5000, 'drafts scenario all tab')
    const draftsAll = await counts()
    assert('drafts-scenario-all-tab-courses-only', draftsAll.courses === 5 && draftsAll.drafts === 0 && draftsAll.draftSections === 0, draftsAll)
    await clickTab('草稿')
    await waitFor(async () => (await counts()).drafts === 3, 4000, '3 draft rows')
    const draftsTab = await counts()
    assert('drafts-tab-only-drafts', draftsTab.courses === 0 && draftsTab.drafts === 3 && draftsTab.draftSections === 1, draftsTab)
    assert('drafts-tab-count', draftsTab.tabs.some(tab => tab.startsWith('草稿') && tab.includes('3')), draftsTab.tabs)
    await evaluate("(()=>{const s=document.querySelector('.lr-overviewScroll');const h=document.querySelector('.lr-librarySection');s.scrollTop=Math.max(0,h.offsetTop-16);return s.scrollTop})()")
    await sleep(200)
    await shot('08-drafts-3-statuses.png', { scenario: 'drafts', viewport: '1440x900', theme: 'light', tab: 'drafts', counts: draftsTab })
    await clickTab('生成中')
    await sleep(150)
    const draftsGenTab = await counts()
    assert('drafts-scenario-generating-empty', draftsGenTab.courses === 0 && draftsGenTab.drafts === 0 && draftsGenTab.draftSections === 0, draftsGenTab)

    // 9. Generating tab: active drafts only.
    await navigate('generating', 1440, 900, 'light')
    await waitFor(async () => (await counts()).courses === 5, 5000, 'generating scenario all tab')
    const genAll = await counts()
    assert('generating-scenario-all-tab-courses-only', genAll.courses === 5 && genAll.drafts === 0 && genAll.draftSections === 0, genAll)
    await clickTab('生成中')
    await waitFor(async () => (await counts()).drafts === 1, 4000, 'generating draft row')
    const genTab = await counts()
    assert('generating-tab-only-active', genTab.courses === 0 && genTab.drafts === 1 && genTab.draftSections === 1, genTab)
    assert('generating-tab-count', genTab.tabs.some(tab => tab.startsWith('生成中') && tab.includes('1')), genTab.tabs)
    await evaluate("(()=>{const s=document.querySelector('.lr-overviewScroll');const h=document.querySelector('.lr-librarySection');s.scrollTop=Math.max(0,h.offsetTop-16);return s.scrollTop})()")
    await sleep(200)
    await shot('09-generating-tab.png', { scenario: 'generating', viewport: '1440x900', theme: 'light', tab: 'generating', counts: genTab })
    await clickTab('草稿')
    await sleep(150)
    const genDraftsTab = await counts()
    assert('generating-scenario-drafts-empty', genDraftsTab.courses === 0 && genDraftsTab.drafts === 0 && genDraftsTab.draftSections === 0, genDraftsTab)

    // 10/11. Compact widths with 5 courses.
    await navigate('home', 480, 900, 'light')
    await waitFor(async () => (await counts()).courses === 5, 5000, '480 home')
    const mobile480Overflow = await evaluate("(()=>{const r=document.querySelector('.lr-root');const s=document.querySelector('.lr-overviewScroll');return {root:r.scrollWidth-r.clientWidth,overview:s.scrollWidth-s.clientWidth}})()")
    assert('home-480-no-overflow', mobile480Overflow.root <= 1 && mobile480Overflow.overview <= 1, mobile480Overflow)
    await shot('10-home-480.png', { scenario: 'home', viewport: '480x900', theme: 'light', counts: await counts() })
    const prefs480Before = await evaluate("document.querySelector('.lr-overviewScroll').scrollHeight")
    await evaluate("document.querySelector('.lr-prefBtnCompact').click()")
    await waitFor(async () => await evaluate("!!document.querySelector('.lr-prefPopover')"), 3000, '480 preferences popover')
    await sleep(200)
    const prefs480 = await evaluate("(()=>{const p=document.querySelector('.lr-prefPopover').getBoundingClientRect();const r=document.querySelector('.lr-root').getBoundingClientRect();const s=document.querySelector('.lr-overviewScroll');return {scrollHeight:s.scrollHeight,left:p.left-r.left,right:r.right-p.right,width:p.width}})()")
    assert('preferences-480-contained-no-layout-shift', prefs480.scrollHeight === prefs480Before && prefs480.left >= -1 && prefs480.right >= -1, { before: prefs480Before, after: prefs480 })
    await shot('13-preferences-480.png', { scenario: 'home', viewport: '480x900', theme: 'light', preferences: true })
    await navigate('home', 360, 720, 'light')
    await waitFor(async () => (await counts()).courses === 5, 5000, '360 home')
    const mobile360Overflow = await evaluate("(()=>{const r=document.querySelector('.lr-root');const s=document.querySelector('.lr-overviewScroll');return {root:r.scrollWidth-r.clientWidth,overview:s.scrollWidth-s.clientWidth}})()")
    assert('home-360-no-overflow', mobile360Overflow.root <= 1 && mobile360Overflow.overview <= 1, mobile360Overflow)
    await shot('11-home-360.png', { scenario: 'home', viewport: '360x720', theme: 'light', counts: await counts() })

    // 12. Import preview modal copy.
    await navigate('preview', 1440, 900, 'light')
    await clickAria('导入课程')
    await waitFor(async () => await evaluate("!!document.querySelector('.lr-importDialog') && !!document.querySelector('.lr-importPreviewTitle')"), 8000, 'import preview')
    await sleep(200)
    await shot('12-import-preview.png', { scenario: 'import-preview', viewport: '1440x900', theme: 'light' })

    await writeFile(resolve(root, 'visual-output/scenarios-report.json'), JSON.stringify(report, null, 2))
    console.log('scenario screenshots:', report.cases.length, 'assertions:', report.assertions.length, 'errors:', errors.length)
    if (errors.length > 0) process.exitCode = 1
  } finally {
    try { if (ws) ws.close() } catch { /* best effort */ }
    try { chrome.kill('SIGKILL') } catch { /* best effort */ }
    await server.close()
    await rm(profile, { recursive: true, force: true }).catch(() => {})
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
