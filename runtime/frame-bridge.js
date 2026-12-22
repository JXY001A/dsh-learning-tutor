/**
 * Trusted bridge inside the sandboxed Python-runtime iframe.
 *
 * The iframe is created with sandbox="allow-scripts" only, so this document has
 * an opaque origin, no storage, no host cookies, and no DSH bridge. This script
 * never evaluates or interpolates user code. It only:
 *   - spawns a one-shot Web Worker from the trusted worker source,
 *   - relays runtime assets and a single run request,
 *   - enforces the execution/watchdog timers from this main thread (which the
 *     worker cannot block), terminating the worker on timeout or completion,
 *   - validates and size-limits every message coming back from the untrusted
 *     worker before forwarding it to the parent DSH page.
 *
 * Note: the Worker is used for termination/thread isolation, not as the
 * security boundary; the boundary is the sandboxed iframe + CSP + no
 * privileged capabilities + one-shot worker lifecycle.
 */
(function frameBridge() {
  'use strict'

  var parentWindow = parent
  var ASSET_NAMES = {
    'pyodide.js': true,
    'pyodide.asm.js': true,
    'pyodide.asm.wasm': true,
    'python_stdlib.zip': true,
    'pyodide-lock.json': true,
    'numpy-2.0.2-cp312-cp312-pyodide_2024_0_wasm32.whl': true,
  }
  var MAX_ASSET_BYTES = 20 * 1024 * 1024
  var MAX_CODE_CHARS = 200000
  var MAX_OUTPUT_CAP = 200000
  var DEFAULT_STARTUP_TIMEOUT_MS = 15000

  var worker = null
  var workerUrl = null
  var active = null

  function postToParent(message) {
    try {
      parentWindow.postMessage(message, '*')
    } catch (_error) {
      // The parent may already have removed the iframe.
    }
  }

  function revokeWorkerUrl() {
    if (workerUrl !== null) {
      try { URL.revokeObjectURL(workerUrl) } catch (_error) { /* ignore */ }
      workerUrl = null
    }
  }

  function terminateWorker() {
    if (worker !== null) {
      try {
        worker.onmessage = null
        worker.onerror = null
        worker.onmessageerror = null
        worker.terminate()
      } catch (_error) {
        // ignore
      }
      worker = null
    }
    revokeWorkerUrl()
  }

  function clearActiveTimer() {
    if (active !== null && active.timer !== null) {
      clearTimeout(active.timer)
      active.timer = null
    }
  }

  function boundedString(value, limit) {
    return typeof value === 'string' ? value.slice(0, Math.max(0, limit)) : ''
  }

  function sanitizePayload(raw, limit) {
    if (raw === null || typeof raw !== 'object') {
      return {
        ok: false,
        stdout: '',
        stderr: '',
        value: '',
        truncated: false,
        error: { type: 'RuntimeError', message: 'The runtime worker returned an invalid result.' },
      }
    }
    var outputCap = Math.min(Math.max(Number(limit) || 0, 100), MAX_OUTPUT_CAP)
    var textCap = outputCap + 256
    var out = {
      ok: raw.ok === true,
      stdout: boundedString(raw.stdout, textCap),
      stderr: boundedString(raw.stderr, textCap),
      value: boundedString(raw.value, 4096),
      truncated: raw.truncated === true,
    }
    if (raw.timedOut === true) {
      out.ok = false
      out.timedOut = true
    }
    if (out.ok !== true) {
      var source = raw.error !== null && typeof raw.error === 'object' ? raw.error : {}
      out.error = {
        type: boundedString(source.type, 120) || 'Error',
        message: boundedString(source.message, Math.min(textCap, 8192)) || 'Execution failed.',
      }
    }
    return out
  }

  function complete(payload) {
    if (active === null) return
    var record = active
    active = null
    clearTimeout(record.timer)
    terminateWorker()
    var sanitized = sanitizePayload(payload, record.outputLimit)
    postToParent({ type: 'result', id: record.id, payload: sanitized })
  }

  function timeoutPayload(timeoutMs, startup) {
    return {
      ok: false,
      timedOut: !startup,
      stdout: '',
      stderr: '',
      value: '',
      truncated: false,
      error: startup
        ? { type: 'RuntimeStartupTimeout', message: 'Python runtime startup exceeded ' + timeoutMs + ' ms.' }
        : { type: 'TimeoutError', message: 'Execution exceeded ' + timeoutMs + ' ms.' },
    }
  }

  function armStartupTimer() {
    if (active === null) return
    active.timer = setTimeout(function () {
      if (active === null) return
      complete(timeoutPayload(active.startupTimeoutMs, true))
    }, active.startupTimeoutMs)
  }

  function armExecutionTimer() {
    if (active === null) return
    clearActiveTimer()
    active.phase = 'running'
    postToParent({ type: 'run-started', id: active.id })
    active.timer = setTimeout(function () {
      if (active === null) return
      complete(timeoutPayload(active.timeoutMs, false))
    }, active.timeoutMs)
  }

  function onWorkerMessage(event) {
    var data = event.data
    if (data === null || typeof data !== 'object') return
    if (data.type === 'ready') {
      postToParent({ type: 'worker-ready' })
      return
    }
    if (data.type === 'assets-ready') {
      postToParent({ type: 'assets-ready' })
      return
    }
    if (data.type === 'booted') {
      if (active !== null && active.phase === 'booting') armExecutionTimer()
      return
    }
    if (data.type === 'result') {
      if (active === null || typeof data.id !== 'string' || data.id !== active.id) return
      complete(data.payload)
    }
  }

  function startWorker() {
    if (worker !== null) return
    var source = window.__PYODIDE_WORKER_SOURCE__
    try { delete window.__PYODIDE_WORKER_SOURCE__ } catch (_error) { window.__PYODIDE_WORKER_SOURCE__ = undefined }
    if (typeof source !== 'string' || source.length === 0) {
      postToParent({ type: 'frame-error', message: 'Worker source is unavailable.' })
      return
    }
    var blob = new Blob([source], { type: 'text/javascript' })
    workerUrl = URL.createObjectURL(blob)
    try {
      worker = new Worker(workerUrl)
    } catch (error) {
      revokeWorkerUrl()
      worker = null
      postToParent({ type: 'frame-error', message: 'Could not start the Python worker: ' + String(error && error.message || error) })
      return
    }
    worker.onmessage = onWorkerMessage
    worker.onerror = function (event) {
      if (active !== null) {
        complete({
          ok: false,
          stdout: '',
          stderr: '',
          value: '',
          truncated: false,
          error: { type: 'WorkerError', message: String(event && event.message || 'Worker error') },
        })
      } else {
        postToParent({ type: 'frame-error', message: String(event && event.message || 'Worker error') })
      }
    }
    worker.onmessageerror = function () {
      if (active !== null) {
        complete({
          ok: false,
          stdout: '',
          stderr: '',
          value: '',
          truncated: false,
          error: { type: 'WorkerError', message: 'Worker message could not be deserialised.' },
        })
      }
    }
  }

  function validAssets(raw) {
    if (raw === null || typeof raw !== 'object') return null
    var keys = Object.keys(raw)
    var out = {}
    for (var i = 0; i < keys.length; i += 1) {
      var name = keys[i]
      if (ASSET_NAMES[name] !== true) return null
      var blob = raw[name]
      if (Object.prototype.toString.call(blob) !== '[object Blob]') return null
      if (blob.size <= 0 || blob.size > MAX_ASSET_BYTES) return null
      out[name] = blob
    }
    return out
  }

  window.addEventListener('message', function (event) {
    if (event.source !== parentWindow) return
    var message = event.data
    if (message === null || typeof message !== 'object') return
    if (message.type === 'boot') {
      startWorker()
      return
    }
    if (message.type === 'assets') {
      if (worker === null || active !== null) return
      var assets = validAssets(message.assets)
      if (assets === null) {
        postToParent({ type: 'frame-error', message: 'Runtime assets were rejected.' })
        return
      }
      worker.postMessage({ type: 'assets', assets: assets })
      return
    }
    if (message.type === 'run') {
      if (worker === null || active !== null) return
      if (typeof message.id !== 'string' || message.id.length === 0 || message.id.length > 64) return
      if (typeof message.code !== 'string' || message.code.length > MAX_CODE_CHARS) return
      var timeoutMs = Number(message.timeoutMs)
      if (!isFinite(timeoutMs) || timeoutMs < 50 || timeoutMs > 60000) return
      var outputLimit = Math.trunc(Number(message.outputLimit))
      if (!isFinite(outputLimit) || outputLimit < 100 || outputLimit > MAX_OUTPUT_CAP) return
      var startupTimeoutMs = Math.trunc(Number(message.startupTimeoutMs))
      if (!isFinite(startupTimeoutMs) || startupTimeoutMs < 1000 || startupTimeoutMs > 60000) {
        startupTimeoutMs = DEFAULT_STARTUP_TIMEOUT_MS
      }
      active = {
        id: message.id,
        timeoutMs: Math.trunc(timeoutMs),
        outputLimit: outputLimit,
        startupTimeoutMs: startupTimeoutMs,
        phase: 'booting',
        timer: null,
      }
      armStartupTimer()
      worker.postMessage({
        type: 'run',
        id: active.id,
        code: message.code,
        timeoutMs: active.timeoutMs,
        outputLimit: active.outputLimit,
      })
      return
    }
    if (message.type === 'terminate') {
      if (active !== null) {
        var record = active
        active = null
        clearTimeout(record.timer)
      }
      terminateWorker()
    }
  })

  window.addEventListener('pagehide', function () {
    if (active !== null) {
      var record = active
      active = null
      clearTimeout(record.timer)
    }
    terminateWorker()
  })

  postToParent({ type: 'frame-ready' })
})()
