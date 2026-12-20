// M2.1 visual/geometry check: real component tree in an isolated Vite harness,
// driven by system Chrome over CDP. No new npm dependencies are required.
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const outputDir = resolve(root, 'visual-output')
const chromePath = process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

const CASES = [
  { width: 1440, height: 900, theme: 'light' },
  { width: 1440, height: 900, theme: 'dark' },
  { width: 820, height: 900, theme: 'light' },
  { width: 640, height: 900, theme: 'light' },
  { width: 480, height: 900, theme: 'light' },
  { width: 480, height: 900, theme: 'dark' },
  { width: 360, height: 720, theme: 'light' },
]

const sleep = ms => new Promise(resolveSleep => setTimeout(resolveSleep, ms))

async function waitFor(check, timeoutMs = 10_000, label = 'condition') {
  const deadline = Date.now() + timeoutMs
  let last
  while (Date.now() < deadline) {
    try {
      const value = await check()
      if (value) return value
    } catch (error) {
      last = error
    }
    await sleep(100)
  }
  throw new Error(`Timed out waiting for ${label}${last ? ': ' + last.message : ''}`)
}

function hexToRgb(hex) {
  const value = hex.replace('#', '')
  const full = value.length === 3 ? value.split('').map(part => part + part).join('') : value
  return `rgb(${parseInt(full.slice(0, 2), 16)}, ${parseInt(full.slice(2, 4), 16)}, ${parseInt(full.slice(4, 6), 16)})`
}

const EXPECTED = {
  light: {
    page: hexToRgb('#FFFFFF'),
    input: hexToRgb('#FFFFFF'),
    ink: hexToRgb('#17181A'),
    ctaBg: hexToRgb('#17181A'),
    ctaText: hexToRgb('#FFFFFF'),
  },
  dark: {
    page: hexToRgb('#141517'),
    input: hexToRgb('#202125'),
    ink: hexToRgb('#ECEDEF'),
    ctaBg: hexToRgb('#F0F1F3'),
    ctaText: hexToRgb('#17181A'),
  },
}

const METRICS_SCRIPT = `(() => {
  const q = s => document.querySelector(s)
  const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : null }
  const rect = el => {
    if (!el) return null
    const r = el.getBoundingClientRect()
    return { x: +r.x.toFixed(2), y: +r.y.toFixed(2), width: +r.width.toFixed(2), height: +r.height.toFixed(2), right: +r.right.toFixed(2), bottom: +r.bottom.toFixed(2) }
  }
  const style = (el, props) => {
    if (!el) return null
    const cs = getComputedStyle(el)
    const out = {}
    for (const p of props) out[p] = cs.getPropertyValue(p)
    return out
  }
  const root = q('.lr-root')
  const topbar = q('.lr-topbar.is-catalog')
  const home = q('.lr-overview.lr-libraryHome')
  const title = q('.lr-heroTitle')
  const composer = q('.lr-composer')
  const goalInput = q('.lr-goalInput')
  const generateBtn = q('.lr-generateBtn')
  const overviewScroll = q('.lr-overviewScroll')
  const rootRect = root ? root.getBoundingClientRect() : null
  const overflowing = []
  if (root && rootRect) {
    for (const el of root.querySelectorAll('*')) {
      if (!(el instanceof HTMLElement)) continue
      const r = el.getBoundingClientRect()
      if (r.width === 0 || r.height === 0) continue
      if (r.right > rootRect.right + 2 || r.left < rootRect.left - 2) {
        const cls = typeof el.className === 'string' && el.className ? '.' + el.className.split(/\\s+/).slice(0, 2).join('.') : ''
        overflowing.push(el.tagName.toLowerCase() + cls + ':' + Math.round(r.left - rootRect.left) + '-' + Math.round(r.right - rootRect.left))
        if (overflowing.length >= 8) break
      }
    }
  }
  return {
    viewport: { width: innerWidth, height: innerHeight },
    root: { rect: rect(root), bg: root ? getComputedStyle(root).backgroundColor : null, clientWidth: root ? root.clientWidth : null, scrollWidth: root ? root.scrollWidth : null },
    topbar: { rect: rect(topbar), style: style(topbar, ['height', 'padding-left', 'padding-right']) },
    home: { rect: rect(home), style: style(home, ['padding-top', 'padding-right', 'padding-bottom', 'padding-left', 'max-width']) },
    title: { rect: rect(title), style: style(title, ['font-size', 'font-weight', 'line-height', 'letter-spacing', 'color']) },
    composer: { rect: rect(composer), style: style(composer, ['border-radius', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left', 'background-color', 'min-height']) },
    goalInput: { rect: rect(goalInput), style: style(goalInput, ['font-size', 'line-height', 'color']) },
    generateBtn: { rect: rect(generateBtn), style: style(generateBtn, ['height', 'font-size', 'font-weight', 'border-radius', 'padding-left', 'padding-right', 'column-gap', 'background-color', 'color']) },
    overviewScroll: { clientWidth: overviewScroll ? overviewScroll.clientWidth : null, scrollWidth: overviewScroll ? overviewScroll.scrollWidth : null },
    overflowing,
  }
})()`

function checkCase(metrics, testCase) {
  const failures = []
  const tol = 2
  const near = (label, actual, expected, tolerance = tol) => {
    if (typeof actual !== 'number' || !Number.isFinite(actual)) {
      failures.push(`${label}: missing (expected ${expected})`)
      return
    }
    if (Math.abs(actual - expected) > tolerance) failures.push(`${label}: expected ${expected} ±${tolerance}, got ${actual}`)
  }
  const equal = (label, actual, expected) => {
    if (actual !== expected) failures.push(`${label}: expected ${expected}, got ${actual}`)
  }
  const px = value => (typeof value === 'string' ? parseFloat(value) : value)
  const { width, theme } = testCase
  const expectedColors = EXPECTED[theme]
  const small = width <= 599

  // Global checks for every width/theme.
  equal('root background', metrics.root.bg, expectedColors.page)
  const rootOverflow = (metrics.root.scrollWidth ?? 0) - (metrics.root.clientWidth ?? 0)
  if (rootOverflow > 1) failures.push(`root horizontal overflow: ${rootOverflow}px`)
  const scrollOverflow = (metrics.overviewScroll.scrollWidth ?? 0) - (metrics.overviewScroll.clientWidth ?? 0)
  if (scrollOverflow > 1) failures.push(`overview horizontal overflow: ${scrollOverflow}px`)
  if (metrics.overflowing.length > 0) failures.push(`elements outside root: ${metrics.overflowing.join(', ')}`)

  if (width === 1440) {
    near('topbar height', metrics.topbar.rect?.height, 56)
    near('topbar padding-left', px(metrics.topbar.style?.['padding-left']), 24)
    near('topbar padding-right', px(metrics.topbar.style?.['padding-right']), 24)
    near('home width', metrics.home.rect?.width, 960, 1)
    near('home padding-top', px(metrics.home.style?.['padding-top']), 32)
    near('home padding-left', px(metrics.home.style?.['padding-left']), 24)
    near('home padding-right', px(metrics.home.style?.['padding-right']), 24)
    near('title font-size', px(metrics.title.style?.['font-size']), 34, 0.5)
    equal('title font-weight', metrics.title.style?.['font-weight'], '600')
    near('title line-height', px(metrics.title.style?.['line-height']), 34 * 1.24, 0.8)
    near('title letter-spacing', px(metrics.title.style?.['letter-spacing']), 34 * -0.025, 0.3)
    equal('title color', metrics.title.style?.color, expectedColors.ink)
    if (metrics.composer.rect.height < 155.5) failures.push(`composer height below min 156: ${metrics.composer.rect.height}`)
    near('composer border-radius', px(metrics.composer.style?.['border-radius']), 15)
    near('composer padding-top', px(metrics.composer.style?.['padding-top']), 20)
    near('composer padding-right', px(metrics.composer.style?.['padding-right']), 22)
    near('composer padding-bottom', px(metrics.composer.style?.['padding-bottom']), 14)
    near('composer padding-left', px(metrics.composer.style?.['padding-left']), 22)
    equal('composer background', metrics.composer.style?.['background-color'], expectedColors.input)
    near('goal input font-size', px(metrics.goalInput.style?.['font-size']), 15.5, 0.5)
    near('goal input line-height', px(metrics.goalInput.style?.['line-height']), 25, 0.6)
    equal('goal input color', metrics.goalInput.style?.color, expectedColors.ink)
    near('generate button height', metrics.generateBtn.rect?.height, 38)
    near('generate font-size', px(metrics.generateBtn.style?.['font-size']), 14, 0.5)
    equal('generate font-weight', metrics.generateBtn.style?.['font-weight'], '500')
    near('generate border-radius', px(metrics.generateBtn.style?.['border-radius']), 9)
    near('generate padding-left', px(metrics.generateBtn.style?.['padding-left']), 18)
    near('generate padding-right', px(metrics.generateBtn.style?.['padding-right']), 18)
    near('generate column-gap', px(metrics.generateBtn.style?.['column-gap']), 8)
    equal('generate background', metrics.generateBtn.style?.['background-color'], expectedColors.ctaBg)
    equal('generate color', metrics.generateBtn.style?.color, expectedColors.ctaText)
  } else if (width === 480) {
    near('topbar height', metrics.topbar.rect?.height, 52)
    near('topbar padding-left', px(metrics.topbar.style?.['padding-left']), 20)
    near('topbar padding-right', px(metrics.topbar.style?.['padding-right']), 20)
    near('home padding-top', px(metrics.home.style?.['padding-top']), 24)
    near('home padding-left', px(metrics.home.style?.['padding-left']), 20)
    near('home padding-right', px(metrics.home.style?.['padding-right']), 20)
    near('title font-size', px(metrics.title.style?.['font-size']), 25, 0.5)
    equal('title font-weight', metrics.title.style?.['font-weight'], '600')
    near('title line-height', px(metrics.title.style?.['line-height']), 25 * 1.28, 0.8)
    near('title letter-spacing', px(metrics.title.style?.['letter-spacing']), 25 * -0.02, 0.3)
    if (metrics.composer.rect.height < 131.5) failures.push(`composer height below min 132: ${metrics.composer.rect.height}`)
    near('composer border-radius', px(metrics.composer.style?.['border-radius']), 13)
    near('composer padding-top', px(metrics.composer.style?.['padding-top']), 14)
    near('composer padding-right', px(metrics.composer.style?.['padding-right']), 16)
    near('composer padding-bottom', px(metrics.composer.style?.['padding-bottom']), 12)
    near('composer padding-left', px(metrics.composer.style?.['padding-left']), 16)
    near('goal input font-size', px(metrics.goalInput.style?.['font-size']), 15, 0.5)
    near('goal input line-height', px(metrics.goalInput.style?.['line-height']), 23, 0.6)
    near('generate button height', metrics.generateBtn.rect?.height, 34)
    near('generate font-size', px(metrics.generateBtn.style?.['font-size']), 13.5, 0.5)
    near('generate border-radius', px(metrics.generateBtn.style?.['border-radius']), 8)
    near('generate padding-left', px(metrics.generateBtn.style?.['padding-left']), 14)
    near('generate padding-right', px(metrics.generateBtn.style?.['padding-right']), 14)
    near('generate column-gap', px(metrics.generateBtn.style?.['column-gap']), 6)
  } else if (width === 360) {
    near('topbar height', metrics.topbar.rect?.height, 52)
    near('topbar padding-left', px(metrics.topbar.style?.['padding-left']), 16)
    near('home padding-left', px(metrics.home.style?.['padding-left']), 16)
    near('home padding-right', px(metrics.home.style?.['padding-right']), 16)
    near('title font-size', px(metrics.title.style?.['font-size']), 23, 0.5)
  } else {
    near('topbar height', metrics.topbar.rect?.height, small ? 52 : 56)
    near('home padding-left', px(metrics.home.style?.['padding-left']), 24)
  }
  return failures
}

function checkThemeParity(byKey) {
  const failures = []
  for (const width of [1440, 480]) {
    const light = byKey.get(`${width}-light`)
    const dark = byKey.get(`${width}-dark`)
    if (!light || !dark) continue
    for (const key of ['root', 'topbar', 'home', 'title', 'composer', 'goalInput', 'generateBtn']) {
      const a = light[key]?.rect
      const b = dark[key]?.rect
      if (!a || !b) { failures.push(`${width}px ${key}: missing rect`); continue }
      for (const field of ['x', 'y', 'width', 'height']) {
        if (Math.abs(a[field] - b[field]) > 1.5) failures.push(`${width}px ${key}.${field}: light ${a[field]} vs dark ${b[field]}`)
      }
    }
  }
  return failures
}

async function main() {
  if (!existsSync(chromePath)) throw new Error(`Chrome not found at ${chromePath}; set CHROME_PATH.`)
  await mkdir(outputDir, { recursive: true })
  const server = await createServer({ configFile: resolve(root, 'vite.visual.config.ts') })
  await server.listen()
  const address = server.httpServer?.address()
  const port = typeof address === 'object' && address ? address.port : null
  if (!port) throw new Error('Vite visual server did not expose a port')
  const origin = `http://127.0.0.1:${port}`

  const profile = await mkdtemp(join(tmpdir(), 'dsh-m2-visual-'))
  const chrome = spawn(chromePath, [
    '--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check',
    '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--window-size=1600,1100', 'about:blank',
  ], { stdio: 'ignore' })

  let ws
  try {
    const portText = await waitFor(async () => {
      const file = join(profile, 'DevToolsActivePort')
      return existsSync(file) ? readFile(file, 'utf8') : null
    }, 15_000, 'Chrome DevToolsActivePort')
    const debugPort = portText.split('\n')[0].trim()
    const page = await waitFor(async () => {
      const targets = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json()
      return targets.find(target => target.type === 'page')
    }, 10_000, 'Chrome page target')
    ws = new WebSocket(page.webSocketDebuggerUrl)
    await new Promise((resolveOpen, rejectOpen) => {
      ws.addEventListener('open', resolveOpen, { once: true })
      ws.addEventListener('error', rejectOpen, { once: true })
    })
    let nextId = 1
    const pending = new Map()
    ws.addEventListener('message', event => {
      const message = JSON.parse(event.data)
      if (message.id !== undefined && pending.has(message.id)) {
        const { resolve: resolveMessage, reject: rejectMessage } = pending.get(message.id)
        pending.delete(message.id)
        if (message.error !== undefined) rejectMessage(new Error(JSON.stringify(message.error)))
        else resolveMessage(message.result)
      }
    })
    const send = (method, params = {}) => new Promise((resolveSend, rejectSend) => {
      const id = nextId++
      pending.set(id, { resolve: resolveSend, reject: rejectSend })
      ws.send(JSON.stringify({ id, method, params }))
    })
    const evaluate = async (expression) => {
      const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
      if (result.exceptionDetails !== undefined) throw new Error('evaluation failed: ' + JSON.stringify(result.exceptionDetails).slice(0, 500))
      return result.result?.value
    }
    await send('Page.enable')
    await send('Runtime.enable')

    const byKey = new Map()
    const report = { generatedAt: new Date().toISOString(), chrome: chromePath, cases: [], failures: [] }
    for (const testCase of CASES) {
      const { width, height, theme } = testCase
      await send('Page.navigate', { url: `${origin}/tests/visual/index.html?w=${width}&h=${height}&theme=${theme}` })
      await waitFor(async () => {
        const ready = await evaluate(`document.readyState === 'complete' && !!document.querySelector('.lr-root') && !!document.querySelector('.lr-goalInput') && document.querySelectorAll('.lr-courseMainBtn').length > 0`)
        return ready
      }, 12_000, `${width}px ${theme} harness`)
      await evaluate('document.fonts ? document.fonts.ready.then(() => true) : true')
      const metrics = await evaluate(METRICS_SCRIPT)
      byKey.set(`${width}-${theme}`, metrics)
      const failures = checkCase(metrics, testCase)
      for (const failure of failures) report.failures.push(`[${width}px ${theme}] ${failure}`)
      const rootRect = metrics.root.rect
      const shot = await send('Page.captureScreenshot', {
        format: 'png',
        clip: { x: rootRect.x, y: rootRect.y, width: rootRect.width, height: rootRect.height, scale: 1 },
      })
      const screenshot = join(outputDir, `home-${width}-${theme}.png`)
      await writeFile(screenshot, Buffer.from(shot.data, 'base64'))
      report.cases.push({ ...testCase, screenshot, failures, metrics })
      const status = failures.length === 0 ? 'ok' : `FAIL (${failures.length})`
      console.log(`${width}x${height} ${theme}: ${status}`)
      for (const failure of failures) console.log('  - ' + failure)
    }
    const parityFailures = checkThemeParity(byKey)
    for (const failure of parityFailures) report.failures.push(`[theme parity] ${failure}`)
    if (parityFailures.length > 0) {
      console.log('theme parity: FAIL')
      for (const failure of parityFailures) console.log('  - ' + failure)
    } else {
      console.log('theme parity: ok')
    }
    await writeFile(join(outputDir, 'report.json'), JSON.stringify(report, null, 2))
    console.log(`report: ${join(outputDir, 'report.json')}`)
    if (report.failures.length > 0) process.exitCode = 1
  } finally {
    try { ws?.close() } catch { /* ignore */ }
    chrome.kill('SIGKILL')
    await server.close()
    await rm(profile, { recursive: true, force: true }).catch(() => undefined)
  }
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
