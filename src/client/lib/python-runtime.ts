/**
 * Browser-contained Python runtime service (M3).
 *
 * The reader never runs code automatically. This service is the single
 * browser-contained entry point for explicit "Run" actions from the practice
 * editor: it boots a pinned Pyodide build on demand inside a sandboxed,
 * opaque-origin iframe (`sandbox="allow-scripts"` only), with a strict CSP
 * inherited by a fresh one-shot Web Worker. Host Python, shell, Node process
 * APIs and the DSH session bridge are never used. The Worker is not treated as
 * the security boundary by itself; see docs/PYTHON_RUNTIME.md for the full
 * threat model.
 */
import { RUNTIME_ROUTE } from '@/shared/constants'
import { routeUrl } from '@/client/lib/host-route'

export const PYODIDE_VERSION = '0.27.7'
export const PYODIDE_PACKAGES = Object.freeze(['numpy'])
export const PYODIDE_ASSET_NAMES = Object.freeze([
  'pyodide.js',
  'pyodide.asm.js',
  'pyodide.asm.wasm',
  'python_stdlib.zip',
  'pyodide-lock.json',
  'numpy-2.0.2-cp312-cp312-pyodide_2024_0_wasm32.whl',
])

export const PYTHON_RUNTIME_LIMITS = Object.freeze({
  maxCodeChars: 50000,
  defaultTimeoutMs: 5000,
  minTimeoutMs: 100,
  maxTimeoutMs: 10000,
  defaultOutputLimit: 16000,
  minOutputLimit: 100,
  maxOutputLimit: 64000,
  startupTimeoutMs: 15000,
  valueLimit: 2000,
  errorLimit: 8000,
})

export const PYTHON_RUNTIME_ENGINE = Object.freeze({
  name: 'pyodide',
  version: PYODIDE_VERSION,
  packages: PYODIDE_PACKAGES,
})

export type PythonRunStatus = 'ok' | 'error' | 'timeout' | 'rejected' | 'unavailable' | 'cancelled'

export interface PythonRunError {
  type: string
  message: string
}

export interface PythonRunResult {
  status: PythonRunStatus
  stdout: string
  stderr: string
  value: string
  error: PythonRunError | null
  truncated: boolean
  durationMs: number
  timeoutMs: number
  outputLimit: number
  engine: typeof PYTHON_RUNTIME_ENGINE
}

export interface PythonRunOptions {
  timeoutMs?: number
  outputLimit?: number
  /** Optional extension used by the editor to cancel one queued/active run. */
  signal?: AbortSignal
  [key: string]: unknown
}

export interface PythonRuntime {
  run: (code: unknown, options?: PythonRunOptions) => Promise<PythonRunResult>
  cancel: () => void
  dispose: () => void
  readonly limits: typeof PYTHON_RUNTIME_LIMITS
  readonly engine: typeof PYTHON_RUNTIME_ENGINE
}

/** Minimal iframe surface used by the runtime; keeps bridge tests DOM-free. */
export interface PythonRuntimeFrame {
  setAttribute: (name: string, value: string) => void
  style: { cssText: string }
  srcdoc: string
  contentWindow: { postMessage: (message: unknown, targetOrigin: string) => void } | null
  parentNode: { removeChild: (child: PythonRuntimeFrame) => void } | null
  remove?: () => void
}

/** Injectable browser environment used by unit tests; defaults to window/document. */
export interface PythonRuntimeEnvironment {
  fetch: (input: string, init?: RequestInit) => Promise<Response>
  createFrame: () => PythonRuntimeFrame
  appendFrame: (frame: PythonRuntimeFrame) => void
  addMessageListener: (listener: (event: MessageEvent) => void) => void
  removeMessageListener: (listener: (event: MessageEvent) => void) => void
  getRandomValues: (bytes: Uint8Array) => void
  now: () => number
}

function createDefaultEnvironment(): PythonRuntimeEnvironment | null {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function'
    || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return null
  return {
    fetch: (input, init) => globalThis.fetch(input, init),
    createFrame: () => document.createElement('iframe') as unknown as PythonRuntimeFrame,
    appendFrame: (frame) => {
      const host = document.body || document.documentElement
      if (!host) throw new Error('The page has no mount point for the Python runtime.')
      host.appendChild(frame as unknown as Node)
    },
    addMessageListener: (listener) => { window.addEventListener('message', listener) },
    removeMessageListener: (listener) => { window.removeEventListener('message', listener) },
    getRandomValues: (bytes) => {
      const cryptoApi = globalThis.crypto
      if (!cryptoApi || typeof cryptoApi.getRandomValues !== 'function') {
        throw new Error('A secure random source is unavailable.')
      }
      cryptoApi.getRandomValues(bytes)
    },
    now: () => Date.now(),
  }
}

function clampInteger(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  const rounded = Math.floor(value)
  if (rounded < min) return min
  if (rounded > max) return max
  return rounded
}

function secureRandomHex(environment: PythonRuntimeEnvironment, byteCount: number): string {
  const bytes = new Uint8Array(byteCount)
  environment.getRandomValues(bytes)
  let out = ''
  for (let index = 0; index < bytes.length; index += 1) {
    out += bytes[index]!.toString(16).padStart(2, '0')
  }
  return out
}

/** Strict CSP inherited by the sandboxed iframe and its blob worker. */
export function runtimeCsp(nonce: string): string {
  return [
    "default-src 'none'",
    "script-src 'nonce-" + nonce + "' 'wasm-unsafe-eval' blob:",
    'worker-src blob:',
    "connect-src 'none'",
    "img-src 'none'",
    "style-src 'none'",
    "font-src 'none'",
    "media-src 'none'",
    "object-src 'none'",
    "frame-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
  ].join('; ')
}

/** Build the trusted srcdoc for one execution; user code never enters it. */
export function buildRuntimeSrcdoc(bridgeSource: string, workerSource: string, nonce: string): string {
  const workerJson = JSON.stringify(String(workerSource))
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
  const bridgeSafe = String(bridgeSource).replace(/<\/script/gi, '<\\/script')
  const csp = runtimeCsp(nonce)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
  return '<!doctype html><html><head><meta charset="utf-8">'
    + '<meta http-equiv="Content-Security-Policy" content="' + csp + '">'
    + '</head><body>'
    + '<script nonce="' + nonce + '">window.__PYODIDE_WORKER_SOURCE__ = ' + workerJson + ';</script>'
    + '<script nonce="' + nonce + '">' + bridgeSafe + '</script>'
    + '</body></html>'
}

function runtimeAssetUrl(name: string): string {
  return routeUrl(RUNTIME_ROUTE + '/' + name)
}

/**
 * Create a browser-contained Python runtime service.
 *
 * Interface (also documented in docs/PYTHON_RUNTIME.md):
 *   runtime.run(code, { timeoutMs?, outputLimit?, signal? }) -> Promise<Result>
 *   runtime.cancel()
 *   runtime.dispose()
 *   runtime.limits / runtime.engine
 *
 * `run` always resolves with a structured Result whose `status` is one of
 * 'ok' | 'error' | 'timeout' | 'rejected' | 'unavailable' | 'cancelled'.
 * Runs are serialized per service instance; a fresh sandboxed iframe and
 * worker are created for each run and torn down afterwards.
 */
export function createPythonRuntime(environment?: PythonRuntimeEnvironment): PythonRuntime {
  const env = environment ?? createDefaultEnvironment()
  const limits = PYTHON_RUNTIME_LIMITS
  const engine = PYTHON_RUNTIME_ENGINE
  const now = (): number => (env === null ? Date.now() : env.now())
  let sourcesPromise: Promise<{ bridge: string; worker: string; assets: Record<string, Blob> }> | null = null
  let assetAbort: AbortController | null = null
  let active: { cancel: () => void } | null = null
  let disposed = false
  let queue: Promise<unknown> = Promise.resolve()

  async function fetchRuntimeText(name: string, signal: AbortSignal): Promise<string> {
    if (env === null) throw new Error('The Python runtime requires a browser document.')
    const response = await env.fetch(runtimeAssetUrl(name), {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'default',
      headers: { accept: 'text/javascript, text/plain, */*' },
      signal,
    })
    if (!response.ok) throw new Error('Runtime asset ' + name + ' failed with HTTP ' + response.status)
    return response.text()
  }

  async function fetchRuntimeBlob(name: string, signal: AbortSignal): Promise<Blob> {
    if (env === null) throw new Error('The Python runtime requires a browser document.')
    const response = await env.fetch(runtimeAssetUrl(name), {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'default',
      headers: { accept: 'application/octet-stream, */*' },
      signal,
    })
    if (!response.ok) throw new Error('Runtime asset ' + name + ' failed with HTTP ' + response.status)
    return response.blob()
  }

  function loadSources(): Promise<{ bridge: string; worker: string; assets: Record<string, Blob> }> {
    if (sourcesPromise !== null) return sourcesPromise
    const controller = new AbortController()
    assetAbort = controller
    const timer = setTimeout(() => {
      try { controller.abort() } catch { /* ignore */ }
    }, limits.startupTimeoutMs)
    const request = (async () => {
      try {
        const signal = controller.signal
        const [bridge, worker, ...blobs] = await Promise.all([
          fetchRuntimeText('frame-bridge.js', signal),
          fetchRuntimeText('worker.js', signal),
          ...PYODIDE_ASSET_NAMES.map(name => fetchRuntimeBlob(name, signal)),
        ])
        const assets: Record<string, Blob> = {}
        PYODIDE_ASSET_NAMES.forEach((name, index) => { assets[name] = blobs[index]! })
        return { bridge, worker, assets }
      } finally {
        clearTimeout(timer)
        if (assetAbort === controller) assetAbort = null
      }
    })()
    sourcesPromise = request
    request.catch(() => {
      if (sourcesPromise === request) sourcesPromise = null
    })
    return request
  }

  function makeResult(
    status: PythonRunStatus,
    startedAt: number,
    timeoutMs: number,
    outputLimit: number,
    fields?: {
      stdout?: string
      stderr?: string
      value?: string
      error?: { type?: string; message?: string } | null
      truncated?: boolean
    },
  ): PythonRunResult {
    const source = fields !== null && typeof fields === 'object' ? fields : {}
    const rawStdout = typeof source.stdout === 'string' ? source.stdout : ''
    const rawStderr = typeof source.stderr === 'string' ? source.stderr : ''
    const stdout = rawStdout.slice(0, outputLimit)
    const stderr = rawStderr.slice(0, Math.max(0, outputLimit - stdout.length))
    const rawError = source.error !== null && typeof source.error === 'object' ? source.error : null
    return {
      status,
      stdout,
      stderr,
      value: typeof source.value === 'string' ? source.value.slice(0, limits.valueLimit) : '',
      error: rawError === null ? null : {
        type: String(rawError.type || 'Error').slice(0, 120),
        message: String(rawError.message || 'Execution failed.').slice(0, limits.errorLimit),
      },
      truncated: source.truncated === true || stdout.length < rawStdout.length || stderr.length < rawStderr.length,
      durationMs: Math.max(0, Math.round(now() - startedAt)),
      timeoutMs,
      outputLimit,
      engine,
    }
  }

  function normalizeOptions(options: PythonRunOptions | undefined): {
    timeoutMs: number
    outputLimit: number
    signal: AbortSignal | undefined
  } {
    const raw = options !== null && typeof options === 'object' ? options : {}
    const candidate = raw.signal
    const signal = candidate !== undefined && candidate !== null
      && typeof candidate === 'object'
      && typeof candidate.aborted === 'boolean'
      && typeof candidate.addEventListener === 'function'
      ? candidate
      : undefined
    return {
      timeoutMs: clampInteger(raw.timeoutMs, limits.defaultTimeoutMs, limits.minTimeoutMs, limits.maxTimeoutMs),
      outputLimit: clampInteger(raw.outputLimit, limits.defaultOutputLimit, limits.minOutputLimit, limits.maxOutputLimit),
      signal,
    }
  }

  function execute(code: string, timeoutMs: number, outputLimit: number, signal: AbortSignal | undefined): Promise<PythonRunResult> {
    const startedAt = now()
    return new Promise((resolve) => {
      if (env === null) {
        resolve(makeResult('unavailable', startedAt, timeoutMs, outputLimit, {
          error: { type: 'RuntimeUnavailable', message: 'The Python runtime requires a browser document.' },
        }))
        return
      }
      let settled = false
      let iframe: PythonRuntimeFrame | null = null
      let phase: 'connecting' | 'booting' | 'assets' | 'run-sent' | 'running' = 'connecting'
      let safetyTimer: ReturnType<typeof setTimeout> | null = null
      let runId = ''
      let record: { cancel: () => void } | null = null
      let abortListener: (() => void) | null = null
      let sources: { bridge: string; worker: string; assets: Record<string, Blob> } | null = null

      try {
        runId = 'run-' + secureRandomHex(env, 8)
      } catch (error) {
        finish('unavailable', {
          error: {
            type: 'RuntimeUnavailable',
            message: error instanceof Error ? error.message : String(error),
          },
        })
        return
      }

      function cleanup(): void {
        if (safetyTimer !== null) { clearTimeout(safetyTimer); safetyTimer = null }
        if (abortListener !== null && signal !== undefined) {
          try { signal.removeEventListener('abort', abortListener) } catch { /* ignore */ }
          abortListener = null
        }
        if (env !== null) {
          try { env.removeMessageListener(onMessage) } catch { /* ignore */ }
        }
        if (iframe !== null) {
          try {
            if (iframe.contentWindow) iframe.contentWindow.postMessage({ type: 'terminate' }, '*')
          } catch { /* frame may already be gone */ }
          try {
            if (iframe.parentNode) iframe.parentNode.removeChild(iframe)
            else if (typeof iframe.remove === 'function') iframe.remove()
          } catch { /* ignore */ }
          iframe = null
        }
        if (active === record) active = null
      }

      function finish(status: PythonRunStatus, fields?: Parameters<typeof makeResult>[4]): void {
        if (settled) return
        settled = true
        cleanup()
        resolve(makeResult(status, startedAt, timeoutMs, outputLimit, fields))
      }

      function postToFrame(message: unknown): void {
        try {
          if (iframe === null || !iframe.contentWindow) throw new Error('frame unavailable')
          iframe.contentWindow.postMessage(message, '*')
        } catch {
          finish('unavailable', { error: { type: 'RuntimeUnavailable', message: 'Could not reach the Python runtime frame.' } })
        }
      }

      function handlePayload(payload: unknown): void {
        if (payload === null || typeof payload !== 'object') {
          finish('error', { error: { type: 'RuntimeError', message: 'The Python runtime returned an invalid result.' } })
          return
        }
        const data = payload as Record<string, unknown>
        const stdout = typeof data.stdout === 'string' ? data.stdout : ''
        const stderr = typeof data.stderr === 'string' ? data.stderr : ''
        const value = typeof data.value === 'string' ? data.value : ''
        const truncated = data.truncated === true
        if (data.ok === true) {
          finish('ok', { stdout, stderr, value, truncated })
          return
        }
        const rawError = data.error !== null && typeof data.error === 'object'
          ? data.error as { type?: unknown; message?: unknown }
          : {}
        const type = typeof rawError.type === 'string' && rawError.type !== '' ? rawError.type : 'Error'
        const message = typeof rawError.message === 'string' && rawError.message !== '' ? rawError.message : 'Execution failed.'
        if (data.timedOut === true || type === 'TimeoutError') {
          finish('timeout', {
            stdout,
            stderr,
            value,
            truncated,
            error: { type: 'TimeoutError', message: 'Execution exceeded ' + timeoutMs + ' ms and was terminated.' },
          })
          return
        }
        const infrastructure = type === 'RuntimeInitError' || type === 'RuntimeStartupTimeout'
        finish(infrastructure ? 'unavailable' : 'error', {
          stdout,
          stderr,
          value,
          truncated,
          error: { type, message },
        })
      }

      function onMessage(event: MessageEvent): void {
        if (settled || iframe === null || event.source !== iframe.contentWindow) return
        const message = event.data
        if (message === null || typeof message !== 'object') return
        const data = message as Record<string, unknown>
        if (data.type === 'frame-ready') {
          if (phase !== 'connecting') return
          phase = 'booting'
          postToFrame({ type: 'boot' })
          return
        }
        if (data.type === 'worker-ready') {
          if (phase !== 'booting') return
          phase = 'assets'
          postToFrame({ type: 'assets', assets: sources?.assets })
          return
        }
        if (data.type === 'assets-ready') {
          if (phase !== 'assets') return
          phase = 'run-sent'
          postToFrame({
            type: 'run',
            id: runId,
            code,
            timeoutMs,
            outputLimit,
            startupTimeoutMs: limits.startupTimeoutMs,
          })
          return
        }
        if (data.type === 'run-started') {
          if (data.id === runId) phase = 'running'
          return
        }
        if (data.type === 'result') {
          if (data.id !== runId) return
          handlePayload(data.payload)
          return
        }
        if (data.type === 'frame-error') {
          finish('unavailable', {
            error: {
              type: 'RuntimeFrameError',
              message: typeof data.message === 'string' && data.message !== ''
                ? data.message
                : 'The Python runtime frame failed.',
            },
          })
        }
      }

      function cancelActive(): void {
        finish('cancelled', { error: { type: 'Cancelled', message: 'Execution was cancelled.' } })
      }

      record = { cancel: cancelActive }
      active = record

      if (signal !== undefined) {
        abortListener = cancelActive
        if (signal.aborted) {
          finish('cancelled', { error: { type: 'Cancelled', message: 'Execution was cancelled.' } })
          return
        }
        try { signal.addEventListener('abort', abortListener, { once: true }) } catch { /* ignore */ }
      }

      const overallBudget = limits.startupTimeoutMs + timeoutMs + 3000
      safetyTimer = setTimeout(() => {
        if (settled) return
        if (phase === 'running') {
          finish('timeout', { error: { type: 'TimeoutError', message: 'Execution exceeded ' + timeoutMs + ' ms and was terminated.' } })
        } else {
          finish('unavailable', {
            error: {
              type: 'RuntimeStartupTimeout',
              message: 'Python runtime startup exceeded its ' + limits.startupTimeoutMs + ' ms budget.',
            },
          })
        }
      }, overallBudget)

      if (disposed) {
        finish('unavailable', { error: { type: 'RuntimeDisposed', message: 'This Python runtime has been disposed.' } })
        return
      }

      loadSources().then((loaded) => {
        if (settled) return
        if (disposed) {
          finish('unavailable', { error: { type: 'RuntimeDisposed', message: 'This Python runtime has been disposed.' } })
          return
        }
        if (signal?.aborted) {
          finish('cancelled', { error: { type: 'Cancelled', message: 'Execution was cancelled.' } })
          return
        }
        sources = loaded
        let nonce = ''
        try {
          nonce = secureRandomHex(env, 16)
        } catch (error) {
          finish('unavailable', {
            error: {
              type: 'RuntimeUnavailable',
              message: error instanceof Error ? error.message : String(error),
            },
          })
          return
        }
        try {
          const frame = env.createFrame()
          iframe = frame
          frame.setAttribute('sandbox', 'allow-scripts')
          frame.setAttribute('referrerpolicy', 'no-referrer')
          frame.setAttribute('aria-hidden', 'true')
          frame.setAttribute('tabindex', '-1')
          frame.setAttribute('title', 'Python runtime')
          frame.style.cssText = 'position:fixed;left:-9999px;top:0;width:1px;height:1px;border:0;pointer-events:none;opacity:0'
          env.addMessageListener(onMessage)
          phase = 'connecting'
          env.appendFrame(frame)
          frame.srcdoc = buildRuntimeSrcdoc(loaded.bridge, loaded.worker, nonce)
        } catch (error) {
          finish('unavailable', {
            error: {
              type: 'RuntimeUnavailable',
              message: error instanceof Error ? error.message : String(error),
            },
          })
        }
      }, (error) => {
        if (settled) return
        if (disposed) {
          finish('cancelled', { error: { type: 'Cancelled', message: 'Execution was cancelled.' } })
          return
        }
        if (signal?.aborted) {
          finish('cancelled', { error: { type: 'Cancelled', message: 'Execution was cancelled.' } })
          return
        }
        finish('unavailable', {
          error: {
            type: 'RuntimeAssetsUnavailable',
            message: error instanceof Error ? error.message : String(error),
          },
        })
      })
    })
  }

  function run(code: unknown, options?: PythonRunOptions): Promise<PythonRunResult> {
    const normalized = normalizeOptions(options)
    const startedAt = now()
    if (disposed) {
      return Promise.resolve(makeResult('unavailable', startedAt, normalized.timeoutMs, normalized.outputLimit, {
        error: { type: 'RuntimeDisposed', message: 'This Python runtime has been disposed.' },
      }))
    }
    if (typeof code !== 'string') {
      return Promise.resolve(makeResult('rejected', startedAt, normalized.timeoutMs, normalized.outputLimit, {
        error: { type: 'InvalidCode', message: 'Python code must be a string.' },
      }))
    }
    if (code.length > limits.maxCodeChars) {
      return Promise.resolve(makeResult('rejected', startedAt, normalized.timeoutMs, normalized.outputLimit, {
        error: { type: 'CodeTooLarge', message: 'Python code exceeds the ' + limits.maxCodeChars + ' character limit.' },
      }))
    }
    if (env === null) {
      return Promise.resolve(makeResult('unavailable', startedAt, normalized.timeoutMs, normalized.outputLimit, {
        error: { type: 'RuntimeUnavailable', message: 'The Python runtime requires a browser document.' },
      }))
    }
    if (normalized.signal?.aborted) {
      return Promise.resolve(makeResult('cancelled', startedAt, normalized.timeoutMs, normalized.outputLimit, {
        error: { type: 'Cancelled', message: 'Execution was cancelled.' },
      }))
    }
    const task = queue.then(() => {
      if (disposed) {
        return makeResult('unavailable', now(), normalized.timeoutMs, normalized.outputLimit, {
          error: { type: 'RuntimeDisposed', message: 'This Python runtime has been disposed.' },
        })
      }
      if (normalized.signal?.aborted) {
        return makeResult('cancelled', now(), normalized.timeoutMs, normalized.outputLimit, {
          error: { type: 'Cancelled', message: 'Execution was cancelled.' },
        })
      }
      return execute(code, normalized.timeoutMs, normalized.outputLimit, normalized.signal)
    })
    queue = task.then(() => undefined, () => undefined)
    return task
  }

  function cancel(): void {
    if (active !== null) active.cancel()
  }

  function dispose(): void {
    if (disposed) return
    disposed = true
    if (active !== null) active.cancel()
    if (assetAbort !== null) {
      try { assetAbort.abort() } catch { /* ignore */ }
      assetAbort = null
    }
    sourcesPromise = null
  }

  return {
    run,
    cancel,
    dispose,
    limits,
    engine,
  }
}

/** Lazily used shared service: nothing is fetched or created until run() is called. */
export const pythonRuntime = createPythonRuntime()
