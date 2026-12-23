/**
 * Python execution worker for the learning-tutor runtime.
 *
 * This file is loaded by the trusted bridge inside a sandboxed, opaque-origin
 * iframe. It is the ONLY place where Pyodide and user Python code run. The
 * worker is treated as untrusted after user code starts: the bridge validates
 * every message it sends and kills the worker on timeout or completion.
 *
 * The worker itself is not a security boundary. The boundary is the
 * combination of:
 *   - sandbox="allow-scripts" (no allow-same-origin) on the srcdoc iframe,
 *   - a strict CSP meta in that iframe inherited by this blob worker,
 *   - this worker having no DOM, no storage, no host bridge, and no network
 *     APIs (fetch/importScripts are allowlisted to in-memory runtime assets),
 *   - a fresh one-shot worker per execution terminated by the trusted bridge.
 */
'use strict'

// Capture our own postMessage before any user code can replace it. User code
// can still call postMessage directly; the bridge sanitizes everything.
const postToBridge = self.postMessage.bind(self)

const PYODIDE_BASE = 'https://pyodide.invalid/'

/** Names the parent may pass as in-memory blobs. Only these are loadable. */
const ASSET_NAMES = new Set([
  'pyodide.js',
  'pyodide.asm.js',
  'pyodide.asm.wasm',
  'python_stdlib.zip',
  'pyodide-lock.json',
  'numpy-2.0.2-cp312-cp312-pyodide_2024_0_wasm32.whl',
])

const CONTENT_TYPES = {
  'pyodide.js': 'text/javascript; charset=utf-8',
  'pyodide.asm.js': 'text/javascript; charset=utf-8',
  'pyodide.asm.wasm': 'application/wasm',
  'python_stdlib.zip': 'application/zip',
  'pyodide-lock.json': 'application/json; charset=utf-8',
  'numpy-2.0.2-cp312-cp312-pyodide_2024_0_wasm32.whl': 'application/zip',
}

const VALUE_LIMIT = 2000
const ERROR_LIMIT = 8000

/** @type {Record<string, Blob>} */
const assets = Object.create(null)
/** @type {Record<string, string>} */
const blobUrls = Object.create(null)

let pyodide = null
let bootPromise = null
let runStarted = false

let stdoutText = ''
let stderrText = ''
let usedOutput = 0
let outputLimit = 16000
let outputTruncated = false

function assetBlobUrl(name) {
  if (blobUrls[name] === undefined) blobUrls[name] = URL.createObjectURL(assets[name])
  return blobUrls[name]
}

function assetNameFromUrl(raw) {
  const url = String(raw)
  if (!url.startsWith(PYODIDE_BASE)) return null
  const name = url.slice(PYODIDE_BASE.length)
  return ASSET_NAMES.has(name) ? name : null
}

function contentFor(name) {
  return CONTENT_TYPES[name] || 'application/octet-stream'
}

// The Pyodide loader uses fetch() for wasm/stdlib/lockfile and importScripts()
// for pyodide.asm.js. These shims map only the allowlisted fake base URL to
// blobs already transferred by the trusted parent. Nothing reaches the network.
function lockedFetch(input) {
  const url = typeof input === 'string'
    ? input
    : (input && typeof input.url === 'string' && input.url !== '')
      ? input.url
      : (input && typeof input.href === 'string') ? input.href : String(input)
  const name = assetNameFromUrl(url)
  if (name === null || assets[name] === undefined) {
    return Promise.reject(new TypeError('Network access is disabled in the Python runtime.'))
  }
  return Promise.resolve(new Response(assets[name], {
    headers: { 'content-type': contentFor(name) },
  }))
}

const nativeImportScripts = typeof globalThis.importScripts === 'function'
  ? globalThis.importScripts.bind(globalThis)
  : null

function lockedImportScripts(...urls) {
  if (nativeImportScripts === null) throw new Error('importScripts is unavailable.')
  const resolved = urls.map((raw) => {
    const name = assetNameFromUrl(raw)
    if (name === null || assets[name] === undefined) {
      throw new TypeError('importScripts is disabled in the Python runtime.')
    }
    return assetBlobUrl(name)
  })
  return nativeImportScripts(...resolved)
}

function replaceGlobal(name, value) {
  try {
    Object.defineProperty(globalThis, name, {
      value,
      configurable: false,
      writable: false,
    })
    return true
  } catch (_error) {
    try {
      globalThis[name] = value
      return true
    } catch (_ignored) {
      return false
    }
  }
}

/**
 * Remove JS-level network/storage capabilities before Pyodide starts. The
 * iframe CSP (connect-src 'none') is the browser-enforced backstop; this keeps
 * the ordinary Python/JS surface from exposing capabilities by default.
 */
function lockDownGlobals() {
  replaceGlobal('fetch', lockedFetch)
  replaceGlobal('importScripts', lockedImportScripts)
  for (const name of [
    'XMLHttpRequest',
    'WebSocket',
    'EventSource',
    'WebTransport',
    'BroadcastChannel',
    'indexedDB',
    'caches',
    'webkitRequestFileSystem',
  ]) {
    replaceGlobal(name, undefined)
  }
  try {
    if (globalThis.navigator && typeof globalThis.navigator.sendBeacon === 'function') {
      globalThis.navigator.sendBeacon = undefined
    }
  } catch (_error) {
    // Navigator may be read-only; CSP still blocks beacon requests.
  }
}

function resetOutput(limit) {
  stdoutText = ''
  stderrText = ''
  usedOutput = 0
  outputLimit = limit
  outputTruncated = false
}

function appendOutput(stream, text) {
  if (usedOutput >= outputLimit) {
    outputTruncated = true
    return
  }
  const remaining = outputLimit - usedOutput
  let part = String(text)
  if (part.length > remaining) {
    part = part.slice(0, remaining)
    outputTruncated = true
  }
  if (part.length === 0) return
  usedOutput += part.length
  if (stream === 'stderr') stderrText += part
  else stdoutText += part
}

function errorOf(error) {
  let type = 'Error'
  let message = ''
  try {
    if (error !== null && typeof error === 'object') {
      if (typeof error.type === 'string' && error.type !== '') type = error.type
      else if (typeof error.name === 'string' && error.name !== '') type = error.name
      message = typeof error.message === 'string' ? error.message : String(error)
    } else {
      message = String(error)
    }
  } catch (_ignored) {
    message = 'Execution failed.'
  }
  return {
    type: String(type).slice(0, 120),
    message: String(message || 'Execution failed.').slice(0, ERROR_LIMIT),
  }
}

function valueOf(result) {
  if (result === undefined || result === null) return ''
  let text = ''
  try {
    text = typeof result === 'string' ? result : String(result)
  } catch (_error) {
    text = ''
  }
  try {
    if (typeof result === 'object' && typeof result.destroy === 'function') result.destroy()
  } catch (_error) {
    // Ignore proxy cleanup failures.
  }
  return String(text).slice(0, VALUE_LIMIT)
}

async function boot() {
  if (pyodide !== null) return pyodide
  if (bootPromise !== null) return bootPromise
  bootPromise = (async () => {
    const loaderUrl = assetBlobUrl('pyodide.js')
    if (nativeImportScripts === null) throw new Error('importScripts is unavailable.')
    // Load the classic Pyodide loader from a blob URL under the iframe CSP.
    nativeImportScripts(loaderUrl)
    if (typeof globalThis.loadPyodide !== 'function') {
      throw new Error('Pyodide loader did not initialise.')
    }
    const instance = await globalThis.loadPyodide({
      indexURL: PYODIDE_BASE,
      stdout: (line) => { appendOutput('stdout', String(line) + '\n') },
      stderr: (line) => { appendOutput('stderr', String(line) + '\n') },
      stdin: () => '',
      // Version-matched NumPy is bundled locally and fetched only through the
      // in-memory allowlisted asset shim; no package index/pip/CDN is used.
      packages: ['numpy'],
      fullStdLib: false,
    })
    pyodide = instance
    return instance
  })()
  try {
    return await bootPromise
  } finally {
    bootPromise = null
  }
}

async function handleRun(message) {
  const id = String(message.id)
  const code = typeof message.code === 'string' ? message.code : ''
  resetOutput(Number.isFinite(message.outputLimit) ? Math.trunc(message.outputLimit) : 16000)
  const startedAt = typeof performance === 'object' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now()
  try {
    await boot()
  } catch (error) {
    postToBridge({
      type: 'result',
      id,
      payload: {
        ok: false,
        stdout: '',
        stderr: '',
        value: '',
        truncated: false,
        error: {
          type: 'RuntimeInitError',
          message: errorOf(error).message,
        },
        durationMs: Math.max(0, Math.round((typeof performance === 'object' ? performance.now() : Date.now()) - startedAt)),
      },
    })
    return
  }
  // The bridge arms the execution timeout only after this message, so cold
  // engine startup does not eat into the user's execution budget.
  postToBridge({ type: 'booted' })
  try {
    const result = await pyodide.runPythonAsync(code)
    postToBridge({
      type: 'result',
      id,
      payload: {
        ok: true,
        stdout: stdoutText,
        stderr: stderrText,
        value: valueOf(result),
        truncated: outputTruncated,
        durationMs: Math.max(0, Math.round((typeof performance === 'object' ? performance.now() : Date.now()) - startedAt)),
      },
    })
  } catch (error) {
    postToBridge({
      type: 'result',
      id,
      payload: {
        ok: false,
        stdout: stdoutText,
        stderr: stderrText,
        value: '',
        truncated: outputTruncated,
        error: errorOf(error),
        durationMs: Math.max(0, Math.round((typeof performance === 'object' ? performance.now() : Date.now()) - startedAt)),
      },
    })
  }
}

self.onmessage = (event) => {
  const message = event.data
  if (message === null || typeof message !== 'object') return
  if (message.type === 'assets') {
    const incoming = message.assets
    if (incoming !== null && typeof incoming === 'object') {
      for (const name of Object.keys(incoming)) {
        if (!ASSET_NAMES.has(name)) continue
        const blob = incoming[name]
        if (Object.prototype.toString.call(blob) !== '[object Blob]') continue
        if (blob.size <= 0 || blob.size > 20 * 1024 * 1024) continue
        assets[name] = blob
      }
    }
    postToBridge({ type: 'assets-ready' })
    return
  }
  if (message.type === 'run' && !runStarted) {
    runStarted = true
    handleRun(message).catch((error) => {
      postToBridge({
        type: 'result',
        id: String(message.id),
        payload: {
          ok: false,
          stdout: stdoutText,
          stderr: stderrText,
          value: '',
          truncated: outputTruncated,
          error: { type: 'RuntimeError', message: errorOf(error).message },
        },
      })
    })
  }
}

lockDownGlobals()
postToBridge({ type: 'ready' })
