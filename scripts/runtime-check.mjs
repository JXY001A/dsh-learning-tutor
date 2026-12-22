/**
 * End-to-end runtime check for the browser-contained Python runtime.
 *
 * It serves the real Host routes (index.js) and client.js over a local HTTP
 * origin, loads the client module in headless Chrome/Chromium, and drives the
 * Python runtime service through success, error, timeout, output-limit,
 * rejection, cancellation, network/storage/DOM isolation, and CSP boundary
 * probes.
 *
 * The check is self-contained and uses no npm dependencies. If no Chrome or
 * Chromium binary is found it skips with exit code 0 unless
 * DSH_RUNTIME_CHECK_REQUIRE_CHROME=1 is set.
 *
 * Run with: node scripts/runtime-check.mjs
 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer as createHttpServer } from 'node:http'
import { createServer as createTcpServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')

const chromeCandidates = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].filter(candidate => typeof candidate === 'string' && candidate !== '')
const chromePath = chromeCandidates.find(candidate => existsSync(candidate))
if (chromePath === undefined) {
  if (process.env.DSH_RUNTIME_CHECK_REQUIRE_CHROME === '1') {
    console.error('runtime check failed: Chrome/Chromium not found; set CHROME_PATH')
    process.exit(1)
  }
  console.log('runtime check skipped: Chrome/Chromium not found (set CHROME_PATH to run)')
  process.exit(0)
}

// ── Local origin carrying the real Host routes and a test harness ─────────

process.env.DSH_LEARNING_TUTOR_LESSONS_DIR = join(root, 'tests/fixtures/sample-course')
const host = await import(pathToFileURL(join(root, 'index.js')).href)
const routes = new Map()
host.apply({
  effect(callback) { return callback() },
  webServer: {
    register(route) { routes.set(route.path, route); return () => { routes.delete(route.path) } },
  },
})

let probeHttpHits = 0
let probeTcpConnections = 0
const tcpProbe = createTcpServer(socket => {
  probeTcpConnections += 1
  socket.destroy()
})
await new Promise(resolveReady => tcpProbe.listen(0, '127.0.0.1', resolveReady))
const probePort = tcpProbe.address().port

const harnessHtml = `<!doctype html>
<html><head><meta charset="utf-8"><title>runtime check</title></head>
<body>
<script>
window.__ModuleLoader__ = { load(definition) { window.__tutorFactory = definition.factory } }
</script>
<script src="/client.js"></script>
<script src="/harness.js"></script>
</body></html>`

const harnessJs = String.raw`
(() => {
  function stubReact() {
    return {
      createElement() { return null },
      useState(initial) { return [initial, () => {}] },
      useEffect() {},
      useRef(initial) { return { current: initial } },
      useSyncExternalStore() { return null },
      Fragment: 'Fragment',
    }
  }
  const react = stubReact()
  const factory = window.__tutorFactory
  if (typeof factory !== 'function') throw new Error('client.js did not register a factory')
  const plugin = factory((id) => {
    if (id === 'react') return react
    throw new Error('unexpected module request: ' + id)
  })
  const internals = plugin.__lessonTutorInternals
  if (!internals || typeof internals.createPythonRuntime !== 'function') {
    throw new Error('client.js did not expose createPythonRuntime')
  }
  window.__harness = {
    internals,
    runtime: internals.createPythonRuntime(),
    sharedRuntime: internals.pythonRuntime,
    limits: internals.PYTHON_RUNTIME_LIMITS,
  }
  window.__runBoundaryProbe = function runBoundaryProbe(origin) {
    return new Promise((resolveProbe) => {
      const nonceBytes = crypto.getRandomValues(new Uint8Array(16))
      const nonce = Array.from(nonceBytes, b => b.toString(16).padStart(2, '0')).join('')
      const csp = "default-src 'none'; script-src 'nonce-" + nonce + "' 'wasm-unsafe-eval' blob:; worker-src blob:; connect-src 'none'; img-src 'none'; style-src 'none'; font-src 'none'; media-src 'none'; object-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'"
      const workerSource = "(async () => {\n"
        + "let fetchError = null; let importError = null;\n"
        + "try { await fetch('" + origin + "/probe-http', { mode: 'no-cors' }); } catch (error) { fetchError = String(error && error.message || error); }\n"
        + "try { importScripts('" + origin + "/probe-script.js'); } catch (error) { importError = String(error && error.message || error); }\n"
        + "self.postMessage({ type: 'probe', fetchError, importError });\n"
        + "})();"
      const workerJson = JSON.stringify(workerSource).replace(/</g, '\\u003c')
      const bridge = "window.__WORKER_SOURCE__ = " + workerJson + ";\n"
        + "const blob = new Blob([window.__WORKER_SOURCE__], { type: 'text/javascript' });\n"
        + "const url = URL.createObjectURL(blob);\n"
        + "const worker = new Worker(url);\n"
        + "worker.onmessage = (event) => { parent.postMessage({ type: 'probe-result', payload: event.data }, '*'); };\n"
        + "worker.onerror = (event) => { parent.postMessage({ type: 'probe-error', message: String(event && event.message || event) }, '*'); };\n"
        + "parent.postMessage({ type: 'probe-ready' }, '*');"
      const iframe = document.createElement('iframe')
      iframe.setAttribute('sandbox', 'allow-scripts')
      iframe.setAttribute('referrerpolicy', 'no-referrer')
      iframe.style.cssText = 'position:fixed;left:-9999px;top:0;width:1px;height:1px;border:0'
      const timer = setTimeout(() => { cleanup(); resolveProbe({ status: 'timeout' }) }, 6000)
      function cleanup() {
        clearTimeout(timer)
        window.removeEventListener('message', onMessage)
        try { iframe.remove() } catch (_error) {}
      }
      function onMessage(event) {
        if (event.source !== iframe.contentWindow) return
        const message = event.data
        if (!message || typeof message !== 'object') return
        if (message.type === 'probe-result' || message.type === 'probe-error') {
          cleanup()
          resolveProbe({ status: message.type === 'probe-result' ? 'ok' : 'error', payload: message.payload, message: message.message })
        }
      }
      window.addEventListener('message', onMessage)
      document.body.appendChild(iframe)
      iframe.srcdoc = '<!doctype html><html><head><meta charset="utf-8">'
        + '<meta http-equiv="Content-Security-Policy" content="' + csp + '">'
        + '</head><body><script nonce="' + nonce + '">' + bridge + '<\/script></body></html>'
    })
  }
})()
`

const server = createHttpServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://127.0.0.1')
    if (url.pathname === '/probe-http' || url.pathname === '/probe-script.js') {
      probeHttpHits += 1
      res.writeHead(200, { 'content-type': 'text/javascript' })
      res.end('globalThis.__probeHit = true')
      return
    }
    if (url.pathname === '/harness.html') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
      res.end(harnessHtml)
      return
    }
    if (url.pathname === '/harness.js') {
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' })
      res.end(harnessJs)
      return
    }
    if (url.pathname === '/client.js') {
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' })
      res.end(readFileSync(join(root, 'client.js')))
      return
    }
    const route = routes.get(url.pathname)
    if (route === undefined) {
      res.writeHead(404)
      res.end('not found')
      return
    }
    const headers = {}
    for (const [name, value] of Object.entries(req.headers)) {
      if (typeof value === 'string') headers[name] = value
    }
    const request = new Request('http://127.0.0.1' + req.url, { method: req.method, headers })
    const response = await route.resource(request)
    const outgoing = {}
    for (const [name, value] of response.headers.entries()) outgoing[name] = value
    const body = req.method === 'HEAD' || response.status === 304 ? null : Buffer.from(await response.arrayBuffer())
    res.writeHead(response.status, outgoing)
    res.end(body)
  } catch (error) {
    res.writeHead(500)
    res.end(String(error && error.stack || error))
  }
})
await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen))
const origin = 'http://127.0.0.1:' + server.address().port

// ── Headless Chrome over CDP ───────────────────────────────────────────────

const profile = mkdtempSync(join(tmpdir(), 'dsh-runtime-check-'))
const chrome = spawn(chromePath, [
  '--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars',
  '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0',
  '--remote-allow-origins=*', '--user-data-dir=' + profile, '--window-size=1200,800', 'about:blank',
], { stdio: ['ignore', 'ignore', 'pipe'] })
let chromeStderr = ''
const browserWsUrl = await new Promise((resolveWs, rejectWs) => {
  const timer = setTimeout(() => rejectWs(new Error('Chrome start timeout\n' + chromeStderr)), 15000)
  chrome.stderr.on('data', (chunk) => {
    chromeStderr += String(chunk)
    const match = /DevTools listening on (ws:\/\/[^\s]+)/.exec(chromeStderr)
    if (match) { clearTimeout(timer); resolveWs(match[1]) }
  })
  chrome.once('exit', (code) => { clearTimeout(timer); rejectWs(new Error('Chrome exited early: ' + code + '\n' + chromeStderr)) })
})
const debugPort = new URL(browserWsUrl).port
const versionInfo = await (await fetch('http://127.0.0.1:' + debugPort + '/json/version')).json()
const ws = new WebSocket(versionInfo.webSocketDebuggerUrl)
await new Promise((resolveOpen, rejectOpen) => { ws.onopen = resolveOpen; ws.onerror = rejectOpen })
let nextId = 1
const pending = new Map()
const pageMessages = []
ws.onmessage = (event) => {
  const message = JSON.parse(event.data)
  if (message.id && pending.has(message.id)) {
    const { resolve: resolveCall, reject: rejectCall } = pending.get(message.id)
    pending.delete(message.id)
    if (message.error) rejectCall(new Error(JSON.stringify(message.error)))
    else resolveCall(message.result)
    return
  }
  if (message.method === 'Runtime.consoleAPICalled' || message.method === 'Log.entryAdded') {
    pageMessages.push(message)
  }
}
function cdp(method, params = {}, sessionId) {
  return new Promise((resolveCall, rejectCall) => {
    const id = nextId++
    pending.set(id, { resolve: resolveCall, reject: rejectCall })
    ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
  })
}
const { targetId } = await cdp('Target.createTarget', { url: 'about:blank' })
const { sessionId } = await cdp('Target.attachToTarget', { targetId, flatten: true })
await cdp('Runtime.enable', {}, sessionId)
await cdp('Log.enable', {}, sessionId)
await cdp('Page.enable', {}, sessionId)
await cdp('Page.navigate', { url: origin + '/harness.html' }, sessionId)
async function evaluate(expression) {
  const result = await cdp('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
  }, sessionId)
  if (result.exceptionDetails) {
    const text = result.exceptionDetails.exception && result.exceptionDetails.exception.description
      || result.exceptionDetails.text
    throw new Error('page evaluation failed: ' + text)
  }
  return result.result.value
}
for (let attempt = 0; attempt < 100; attempt += 1) {
  try {
    if (await evaluate('Boolean(window.__harness)')) break
  } catch (_error) {
    // page may still be loading
  }
  await new Promise(resolveDelay => setTimeout(resolveDelay, 100))
}
const results = []
async function test(name, fn) {
  const started = Date.now()
  await fn()
  results.push(name)
  console.log('ok ' + name + ' (' + (Date.now() - started) + 'ms)')
}
async function runCase(code, options) {
  const payload = JSON.stringify({ code, options: options || {} })
  return evaluate(`window.__harness.runtime.run(${payload}.code, ${payload}.options)`)
}

try {
  assert.equal(await evaluate('Boolean(window.__harness)'), true, 'harness did not load')
  assert.equal(await evaluate('typeof window.__harness.sharedRuntime.run === "function"'), true)

  await test('sandbox attributes and CSP of the execution iframe', async () => {
    const observed = await evaluate(`(async () => {
      const runPromise = window.__harness.runtime.run('import time\\ntime.sleep(0.4)\\nprint("sandbox-ok")', { timeoutMs: 3000 })
      let snapshot = null
      for (let i = 0; i < 100 && snapshot === null; i += 1) {
        const frame = document.querySelector('iframe')
        if (frame !== null) {
          snapshot = {
            sandbox: frame.getAttribute('sandbox'),
            referrerpolicy: frame.getAttribute('referrerpolicy'),
            csp: ((frame.srcdoc || '').match(/http-equiv="Content-Security-Policy" content="([^"]+)"/) || [])[1] || '',
          }
          break
        }
        await new Promise(resolveDelay => setTimeout(resolveDelay, 20))
      }
      const result = await runPromise
      return { snapshot, result, remainingIframes: document.querySelectorAll('iframe').length }
    })()`)
    assert.ok(observed.snapshot !== null, 'execution iframe was not observable')
    assert.equal(observed.snapshot.sandbox, 'allow-scripts')
    assert.equal(observed.snapshot.referrerpolicy, 'no-referrer')
    assert.match(observed.snapshot.csp, /default-src 'none'/)
    assert.match(observed.snapshot.csp, /connect-src 'none'/)
    assert.match(observed.snapshot.csp, /worker-src blob:/)
    assert.match(observed.snapshot.csp, /script-src 'nonce-[0-9a-f]+' 'wasm-unsafe-eval' blob:/)
    assert.ok(!observed.snapshot.csp.includes("'unsafe-eval'"), 'CSP must not allow generic eval')
    assert.equal(observed.result.status, 'ok', JSON.stringify(observed.result))
    assert.equal(observed.result.stdout, 'sandbox-ok\n')
    assert.equal(observed.remainingIframes, 0, 'iframe must be removed after execution')
  })

  await test('hello world and last expression value', async () => {
    const result = await runCase('print("hello, runtime")\nnumbers = [1, 2, 3]\nprint(sum(numbers))\n1 + 2')
    assert.equal(result.status, 'ok')
    assert.equal(result.stdout, 'hello, runtime\n6\n')
    assert.equal(result.stderr, '')
    assert.equal(result.value, '3')
    assert.equal(result.error, null)
    assert.equal(result.truncated, false)
    assert.equal(result.engine.name, 'pyodide')
    assert.equal(result.engine.version, '0.27.7')
    assert.deepEqual(result.engine.packages, ['numpy'])
    assert.equal(result.timeoutMs, 5000)
    assert.equal(result.outputLimit, 16000)
    assert.ok(result.durationMs > 0)
  })

  await test('standard library modules work offline', async () => {
    const result = await runCase('import math, json, collections\nprint(math.sqrt(16))\nprint(json.dumps({"ok": True}))\nprint(collections.Counter("aab").most_common(1))')
    assert.equal(result.status, 'ok')
    assert.equal(result.stdout, '4.0\n{"ok": true}\n[(\'a\', 2)]\n')
  })

  await test('bundled NumPy 2.0.2 imports offline and calculates arrays', async () => {
    const result = await runCase([
      'import numpy as np',
      'print(np.__version__)',
      'a = np.array([1.0, 2.0, 3.0])',
      'print((a * 2 + 1).tolist())',
      'print(float(a.mean()))',
      'print(float(np.linalg.norm(np.array([3.0, 4.0]))))',
      'int((a * 2 + 1).sum())',
    ].join('\n'), { timeoutMs: 8000 })
    assert.equal(result.status, 'ok', JSON.stringify(result))
    assert.equal(result.stdout, '2.0.2\n[3.0, 5.0, 7.0]\n2.0\n5.0\n')
    assert.equal(result.value, '15')
    assert.deepEqual(result.engine.packages, ['numpy'])
  })

  await test('non-bundled packages and pip downloads are not available', async () => {
    const hitsBefore = probeHttpHits
    const result = await runCase([
      'try:',
      '    import pandas',
      '    print("PANDAS_ALLOWED")',
      'except Exception as error:',
      '    print("pandas-blocked", type(error).__name__)',
      'try:',
      '    import micropip',
      '    print("MICROPIP_ALLOWED")',
      'except Exception as error:',
      '    print("micropip-blocked", type(error).__name__)',
    ].join('\n'), { timeoutMs: 6000 })
    assert.equal(result.status, 'ok', JSON.stringify(result))
    assert.ok(!result.stdout.includes('PANDAS_ALLOWED'), JSON.stringify(result))
    assert.ok(!result.stdout.includes('MICROPIP_ALLOWED'), JSON.stringify(result))
    assert.ok(result.stdout.includes('pandas-blocked'), JSON.stringify(result))
    assert.ok(result.stdout.includes('micropip-blocked'), JSON.stringify(result))
    assert.equal(probeHttpHits, hitsBefore, 'package import attempted a network download')
  })

  await test('Python exception reports structured error and keeps stdout', async () => {
    const result = await runCase('print("before")\n1 / 0')
    assert.equal(result.status, 'error')
    assert.equal(result.stdout, 'before\n')
    assert.ok(result.error !== null)
    assert.equal(result.error.type, 'ZeroDivisionError')
    assert.match(result.error.message, /division by zero/)
  })

  await test('syntax error reports SyntaxError', async () => {
    const result = await runCase('def broken(:\n  pass')
    assert.equal(result.status, 'error')
    assert.equal(result.error.type, 'SyntaxError')
  })

  await test('timeout terminates the worker and the service recovers', async () => {
    const started = Date.now()
    const result = await runCase('while True:\n    pass', { timeoutMs: 600, outputLimit: 1000 })
    const elapsed = Date.now() - started
    assert.equal(result.status, 'timeout')
    assert.equal(result.error.type, 'TimeoutError')
    assert.equal(result.timeoutMs, 600)
    assert.ok(elapsed < 5000, 'timeout should terminate promptly, took ' + elapsed + 'ms')
    const recovered = await runCase('print("recovered")', { timeoutMs: 3000 })
    assert.equal(recovered.status, 'ok')
    assert.equal(recovered.stdout, 'recovered\n')
  })

  await test('output is truncated at the requested limit', async () => {
    const result = await runCase('for i in range(20000):\n    print("x" * 40)', { timeoutMs: 5000, outputLimit: 500 })
    assert.equal(result.status, 'ok')
    assert.equal(result.truncated, true)
    assert.ok(result.stdout.length > 0)
    assert.ok(result.stdout.length <= 500, 'stdout length ' + result.stdout.length)
    assert.equal(result.outputLimit, 500)
  })

  await test('oversized and non-string code are rejected before any frame is created', async () => {
    const before = await evaluate('document.querySelectorAll("iframe").length')
    const tooLarge = await runCase('x'.repeat(50001))
    assert.equal(tooLarge.status, 'rejected')
    assert.equal(tooLarge.error.type, 'CodeTooLarge')
    const invalid = await runCase(123)
    assert.equal(invalid.status, 'rejected')
    assert.equal(invalid.error.type, 'InvalidCode')
    const after = await evaluate('document.querySelectorAll("iframe").length')
    assert.equal(before, 0)
    assert.equal(after, 0)
  })

  await test('limits clamp oversized options', async () => {
    const result = await runCase('print(1)', { timeoutMs: 999999, outputLimit: 999999 })
    assert.equal(result.status, 'ok')
    assert.equal(result.timeoutMs, 10000)
    assert.equal(result.outputLimit, 64000)
  })

  await test('user code has no network, storage, DOM, or eval escape', async () => {
    const probeHttpBefore = probeHttpHits
    const tcpBefore = probeTcpConnections
    const code = [
      'import js',
      'print("fetch-blocked", end=": ")',
      'try:',
      '    await js.fetch("' + origin + '/probe-http")',
      '    print("ALLOWED")',
      'except Exception as error:',
      '    print("blocked")',
      'print("import-scripts-blocked", end=": ")',
      'try:',
      '    js.importScripts("' + origin + '/probe-script.js")',
      '    print("ALLOWED")',
      'except Exception as error:',
      '    print("blocked")',
      'print("storage-blocked", end=": ")',
      'try:',
      '    js.localStorage.setItem("probe", "1")',
      '    print("ALLOWED")',
      'except Exception as error:',
      '    print("blocked")',
      'print("idb-blocked", end=": ")',
      'try:',
      '    js.indexedDB.open("probe")',
      '    print("ALLOWED")',
      'except Exception as error:',
      '    print("blocked")',
      'print("dom-blocked", end=": ")',
      'try:',
      '    js.document.createElement("div")',
      '    print("ALLOWED")',
      'except Exception as error:',
      '    print("blocked")',
      'print("eval-blocked", end=": ")',
      'try:',
      '    js.eval("1 + 1")',
      '    print("ALLOWED")',
      'except Exception as error:',
      '    print("blocked")',
      'print("websocket-blocked", end=": ")',
      'try:',
      '    js.WebSocket("ws://127.0.0.1:' + probePort + '/")',
      '    print("ALLOWED")',
      'except Exception as error:',
      '    print("blocked")',
      'import socket',
      'print("socket-blocked", end=": ")',
      'try:',
      '    s = socket.socket()',
      '    s.settimeout(0.5)',
      '    s.connect(("127.0.0.1", ' + probePort + '))',
      '    print("ALLOWED")',
      'except Exception as error:',
      '    print("blocked")',
      'try:',
      '    open("/etc/passwd").read()',
      '    print("host-file: ALLOWED")',
      'except Exception as error:',
      '    print("host-file: blocked")',
    ].join('\n')
    const result = await runCase(code, { timeoutMs: 5000, outputLimit: 4000 })
    assert.equal(result.status, 'ok')
    assert.ok(!result.stdout.includes('ALLOWED'), 'a capability was allowed:\n' + result.stdout)
    for (const label of ['fetch-blocked: blocked', 'import-scripts-blocked: blocked', 'storage-blocked: blocked', 'idb-blocked: blocked', 'dom-blocked: blocked', 'eval-blocked: blocked', 'websocket-blocked: blocked', 'socket-blocked: blocked', 'host-file: blocked']) {
      assert.ok(result.stdout.includes(label), 'missing probe result: ' + label + '\n' + result.stdout)
    }
    assert.equal(probeHttpHits, probeHttpBefore, 'sandboxed code reached the local HTTP server')
    assert.equal(probeTcpConnections, tcpBefore, 'sandboxed code opened a TCP connection')
  })

  await test('CSP boundary blocks network from a plain sandboxed worker even without JS shims', async () => {
    const hitsBefore = probeHttpHits
    const outcome = await evaluate(`window.__runBoundaryProbe(${JSON.stringify(origin)})`)
    assert.equal(outcome.status, 'ok', JSON.stringify(outcome))
    assert.ok(outcome.payload.fetchError, 'CSP did not block fetch in sandboxed worker')
    assert.ok(outcome.payload.importError, 'CSP did not block importScripts in sandboxed worker')
    assert.equal(probeHttpHits, hitsBefore, 'CSP boundary probe reached the local HTTP server')
  })

  await test('explicit cancel resolves the active run and later runs still work', async () => {
    const result = await evaluate(`(async () => {
      const p = window.__harness.runtime.run('import time\\nprint("started")\\ntime.sleep(4)\\nprint("finished")', { timeoutMs: 6000 })
      setTimeout(() => window.__harness.runtime.cancel(), 250)
      return await p
    })()`)
    assert.equal(result.status, 'cancelled')
    assert.equal(result.error.type, 'Cancelled')
    const next = await runCase('print("after-cancel")', { timeoutMs: 3000 })
    assert.equal(next.status, 'ok')
    assert.equal(next.stdout, 'after-cancel\n')
  })

  await test('concurrent calls are serialized and both complete', async () => {
    const pair = await evaluate(`(async () => {
      const first = window.__harness.runtime.run('import time\\ntime.sleep(0.2)\\nprint("one")', { timeoutMs: 3000 })
      const second = window.__harness.runtime.run('print("two")', { timeoutMs: 3000 })
      return await Promise.all([first, second])
    })()`)
    assert.equal(pair[0].status, 'ok')
    assert.equal(pair[0].stdout, 'one\n')
    assert.equal(pair[1].status, 'ok')
    assert.equal(pair[1].stdout, 'two\n')
  })

  await test('dispose makes later calls unavailable', async () => {
    const result = await evaluate(`(async () => {
      const runtime = window.__harness.internals.createPythonRuntime()
      runtime.dispose()
      return await runtime.run('print(1)')
    })()`)
    assert.equal(result.status, 'unavailable')
    assert.equal(result.error.type, 'RuntimeDisposed')
  })

  console.log('runtime check ok: ' + results.length + ' browser cases passed in ' + versionInfo.Browser)
} catch (error) {
  console.error('PAGE MESSAGES:', JSON.stringify(pageMessages.map(m => m.method === 'Runtime.consoleAPICalled' ? m.params.args.map(a => a.value ?? a.description).join(' ') : (m.params.entry && m.params.entry.text)), null, 2).slice(0, 8000))
  throw error
} finally {
  try { ws.close() } catch (_error) { /* ignore */ }
  try { chrome.kill('SIGTERM') } catch (_error) { /* ignore */ }
  try { if (typeof server.closeAllConnections === 'function') server.closeAllConnections() } catch (_error) { /* ignore */ }
  try { server.close() } catch (_error) { /* ignore */ }
  try { tcpProbe.close() } catch (_error) { /* ignore */ }
  try { rmSync(profile, { recursive: true, force: true }) } catch (_error) { /* ignore */ }
}
