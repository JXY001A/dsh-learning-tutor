import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  buildRuntimeSrcdoc,
  createPythonRuntime,
  PYODIDE_ASSET_NAMES,
  PYODIDE_PACKAGES,
  PYODIDE_VERSION,
  PYTHON_RUNTIME_ENGINE,
  PYTHON_RUNTIME_LIMITS,
  runtimeCsp,
  type PythonRuntimeEnvironment,
  type PythonRuntimeFrame,
} from '@/client/lib/python-runtime'

interface HarnessMessage {
  type?: string
  id?: string
  code?: string
  timeoutMs?: number
  outputLimit?: number
  assets?: Record<string, unknown>
}

type MessageHandler = (message: HarnessMessage, reply: (data: unknown) => void) => void

interface FakeFrame extends PythonRuntimeFrame {
  attributes: Record<string, string>
  messages: HarnessMessage[]
}

function makeHarness(handler: MessageHandler) {
  const listeners = new Set<(event: MessageEvent) => void>()
  const activeFrames: FakeFrame[] = []
  const allFrames: FakeFrame[] = []
  const fetchCalls: string[] = []
  let removedCount = 0
  let current: FakeFrame | null = null

  function deliver(frame: FakeFrame, data: unknown): void {
    const event = { source: frame.contentWindow, data } as MessageEvent
    for (const listener of [...listeners]) listener(event)
  }

  const parent = {
    removeChild(child: PythonRuntimeFrame) {
      if (current !== null && child === current) {
        const frame = current
        removedCount += 1
        frame.parentNode = null
        const index = activeFrames.indexOf(frame)
        if (index >= 0) activeFrames.splice(index, 1)
        current = null
      }
    },
  }

  const env: PythonRuntimeEnvironment = {
    fetch: async (input) => {
      fetchCalls.push(input)
      const name = input.split('/').pop() ?? input
      if (name === 'frame-bridge.js') return new Response('/* bridge */', { status: 200 })
      if (name === 'worker.js') return new Response('/* worker */', { status: 200 })
      return new Response(new Blob(['asset:' + name]), { status: 200 })
    },
    createFrame: () => {
      const attributes: Record<string, string> = {}
      const messages: HarnessMessage[] = []
      let srcdoc = ''
      const frame = {
        attributes,
        messages,
        style: { cssText: '' },
        contentWindow: null as PythonRuntimeFrame['contentWindow'],
        parentNode: null as PythonRuntimeFrame['parentNode'],
        setAttribute(name: string, value: string) { attributes[name] = value },
        remove() {
          frame.parentNode = null
          const index = activeFrames.indexOf(frame)
          if (index >= 0) activeFrames.splice(index, 1)
          removedCount += 1
        },
      } as FakeFrame
      const contentWindow = {
        postMessage(message: unknown) {
          const parsed = message as HarnessMessage
          messages.push(parsed)
          handler(parsed, data => deliver(frame, data))
        },
      }
      frame.contentWindow = contentWindow
      Object.defineProperty(frame, 'srcdoc', {
        get: () => srcdoc,
        set: (value: string) => {
          srcdoc = value
          queueMicrotask(() => deliver(frame, { type: 'frame-ready' }))
        },
      })
      allFrames.push(frame)
      return frame
    },
    appendFrame: (frame) => {
      const fake = frame as FakeFrame
      activeFrames.push(fake)
      fake.parentNode = parent
      current = fake
    },
    addMessageListener: (listener) => { listeners.add(listener) },
    removeMessageListener: (listener) => { listeners.delete(listener) },
    getRandomValues: (bytes) => { bytes.fill(0x5a) },
    now: () => Date.now(),
  }

  return {
    env,
    activeFrames,
    allFrames,
    fetchCalls,
    listeners,
    removedCount: () => removedCount,
  }
}

function successHandler(payload: Record<string, unknown> = {}): MessageHandler {
  return (message, reply) => {
    if (message.type === 'boot') {
      queueMicrotask(() => reply({ type: 'worker-ready' }))
      return
    }
    if (message.type === 'assets') {
      queueMicrotask(() => reply({ type: 'assets-ready' }))
      return
    }
    if (message.type !== 'run') return
    queueMicrotask(() => {
      reply({ type: 'run-started', id: message.id })
      reply({
        type: 'result',
        id: message.id,
        payload: { ok: true, stdout: 'hello\n', stderr: '', value: '3', truncated: false, ...payload },
      })
    })
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('browser Python runtime service', () => {
  it('exposes pinned engine metadata, asset allowlist, limits and strict CSP helpers', () => {
    expect(PYODIDE_VERSION).toBe('0.27.7')
    expect(PYODIDE_PACKAGES).toEqual(['numpy'])
    expect(PYODIDE_ASSET_NAMES).toContain('numpy-2.0.2-cp312-cp312-pyodide_2024_0_wasm32.whl')
    expect(PYTHON_RUNTIME_LIMITS).toMatchObject({
      maxCodeChars: 50000,
      defaultTimeoutMs: 5000,
      minTimeoutMs: 100,
      maxTimeoutMs: 10000,
      defaultOutputLimit: 16000,
      minOutputLimit: 100,
      maxOutputLimit: 64000,
      startupTimeoutMs: 15000,
    })
    expect(PYTHON_RUNTIME_ENGINE).toEqual({ name: 'pyodide', version: '0.27.7', packages: ['numpy'] })

    const csp = runtimeCsp('abc123')
    expect(csp).toContain("default-src 'none'")
    expect(csp).toContain("script-src 'nonce-abc123' 'wasm-unsafe-eval' blob:")
    expect(csp).toContain('worker-src blob:')
    expect(csp).toContain("connect-src 'none'")
    expect(csp).not.toContain("'unsafe-eval'")
    expect(csp).toContain("object-src 'none'")
    expect(csp).toContain("form-action 'none'")

    const srcdoc = buildRuntimeSrcdoc('var a = "</script><x>"', 'worker </script> source', 'nonce-1')
    expect(srcdoc).toContain('Content-Security-Policy')
    expect(srcdoc).toContain('nonce="nonce-1"')
    expect(srcdoc).not.toContain('</script><x>')
    expect(srcdoc).toContain('window.__PYODIDE_WORKER_SOURCE__')
  })

  it('rejects invalid or oversized code before fetching assets or creating an iframe', async () => {
    const harness = makeHarness(successHandler())
    const runtime = createPythonRuntime(harness.env)
    const invalid = await runtime.run(123)
    expect(invalid.status).toBe('rejected')
    expect(invalid.error?.type).toBe('InvalidCode')
    const tooLarge = await runtime.run('x'.repeat(50001))
    expect(tooLarge.status).toBe('rejected')
    expect(tooLarge.error?.type).toBe('CodeTooLarge')
    expect(harness.fetchCalls).toEqual([])
    expect(harness.allFrames).toEqual([])
  })

  it('runs code only after handshake, inside sandboxed srcdoc, and removes the frame afterwards', async () => {
    vi.stubGlobal('location', { protocol: 'http:', origin: 'http://127.0.0.1:7777', href: 'http://127.0.0.1:7777/' })
    const harness = makeHarness(successHandler())
    const runtime = createPythonRuntime(harness.env)
    const secret = 'USER_SECRET_CODE = "print(1) </script>"'
    const result = await runtime.run(secret)

    expect(result).toMatchObject({
      status: 'ok',
      stdout: 'hello\n',
      stderr: '',
      value: '3',
      error: null,
      truncated: false,
      timeoutMs: 5000,
      outputLimit: 16000,
      engine: { name: 'pyodide', version: '0.27.7', packages: ['numpy'] },
    })
    expect(result.durationMs).toBeGreaterThanOrEqual(0)

    const frame = harness.allFrames[0]
    expect(frame).toBeDefined()
    expect(frame?.attributes.sandbox).toBe('allow-scripts')
    expect(frame?.attributes.referrerpolicy).toBe('no-referrer')
    expect(frame?.attributes['aria-hidden']).toBe('true')
    expect(frame?.style.cssText).toContain('left:-9999px')
    expect(frame?.srcdoc).toContain('default-src')
    expect(frame?.srcdoc).toContain('nonce-')
    expect(frame?.srcdoc).toContain('worker-src blob:')
    expect(frame?.srcdoc).not.toContain('allow-same-origin')
    expect(frame?.srcdoc).not.toContain('USER_SECRET_CODE')
    expect(frame?.messages.map(message => message.type)).toEqual(['boot', 'assets', 'run', 'terminate'])
    const runMessage = frame?.messages.find(message => message.type === 'run')
    expect(runMessage?.code).toBe(secret)
    const assetsMessage = frame?.messages.find(message => message.type === 'assets')
    expect(Object.keys(assetsMessage?.assets ?? {}).sort()).toEqual([...PYODIDE_ASSET_NAMES].sort())
    expect(harness.fetchCalls.every(url => url.startsWith('http://127.0.0.1:7777/dsh-learning-tutor/runtime/'))).toBe(true)
    expect(harness.fetchCalls).toHaveLength(2 + PYODIDE_ASSET_NAMES.length)
    expect(harness.activeFrames).toEqual([])
    expect(harness.listeners.size).toBe(0)
    expect(harness.removedCount()).toBe(1)
  })

  it('clamps timeout/output options and caches loaded asset sources between runs', async () => {
    const runMessages: HarnessMessage[] = []
    const harness = makeHarness((message, reply) => {
      if (message.type === 'run') runMessages.push(message)
      successHandler()(message, reply)
    })
    const runtime = createPythonRuntime(harness.env)
    const high = await runtime.run('print(1)', { timeoutMs: 999999, outputLimit: 999999 })
    expect(high.timeoutMs).toBe(10000)
    expect(high.outputLimit).toBe(64000)
    const low = await runtime.run('print(1)', { timeoutMs: 1, outputLimit: 1 })
    expect(low.timeoutMs).toBe(100)
    expect(low.outputLimit).toBe(100)
    expect(runMessages.map(message => [message.timeoutMs, message.outputLimit])).toEqual([[10000, 64000], [100, 100]])
    expect(harness.fetchCalls).toHaveLength(2 + PYODIDE_ASSET_NAMES.length)
    expect(harness.allFrames).toHaveLength(2)
  })

  it('returns structured Python, timeout and infrastructure results', async () => {
    const cases: Array<{ payload: Record<string, unknown>; status: string; type: string; stdout?: string }> = [
      {
        payload: { ok: false, stdout: 'before\n', stderr: '', error: { type: 'ZeroDivisionError', message: 'division by zero' } },
        status: 'error',
        type: 'ZeroDivisionError',
        stdout: 'before\n',
      },
      {
        payload: { ok: false, timedOut: true, error: { type: 'TimeoutError', message: 'Execution exceeded 5000 ms.' } },
        status: 'timeout',
        type: 'TimeoutError',
      },
      {
        payload: { ok: false, error: { type: 'RuntimeInitError', message: 'boot failed' } },
        status: 'unavailable',
        type: 'RuntimeInitError',
      },
      {
        payload: { ok: false, error: { type: 'SyntaxError', message: 'invalid syntax' } },
        status: 'error',
        type: 'SyntaxError',
      },
    ]
    for (const item of cases) {
      const harness = makeHarness(successHandler(item.payload))
      const runtime = createPythonRuntime(harness.env)
      const result = await runtime.run('print(1)')
      expect(result.status, item.type).toBe(item.status)
      expect(result.error?.type, item.type).toBe(item.type)
      if (item.stdout !== undefined) expect(result.stdout).toBe(item.stdout)
      expect(harness.activeFrames).toEqual([])
    }
  })

  it('returns unavailable when asset loading fails and rejects malformed worker payloads', async () => {
    const failingEnv: PythonRuntimeEnvironment = {
      fetch: async () => new Response('missing', { status: 404 }),
      createFrame: () => { throw new Error('should not create frame') },
      appendFrame: () => undefined,
      addMessageListener: () => undefined,
      removeMessageListener: () => undefined,
      getRandomValues: (bytes) => bytes.fill(1),
      now: () => Date.now(),
    }
    const failed = await createPythonRuntime(failingEnv).run('print(1)')
    expect(failed.status).toBe('unavailable')
    expect(failed.error?.type).toBe('RuntimeAssetsUnavailable')

    const malformed = makeHarness((message, reply) => {
      if (message.type === 'boot') queueMicrotask(() => reply({ type: 'worker-ready' }))
      else if (message.type === 'assets') queueMicrotask(() => reply({ type: 'assets-ready' }))
      else if (message.type === 'run') queueMicrotask(() => reply({ type: 'result', id: message.id, payload: 'bad' }))
    })
    const invalid = await createPythonRuntime(malformed.env).run('print(1)')
    expect(invalid.status).toBe('error')
    expect(invalid.error?.type).toBe('RuntimeError')
  })

  it('cancels active work, supports per-run AbortSignal, serializes runs and disposes', async () => {
    let mode: 'hold' | 'success' = 'hold'
    let held = ''
    let runs = 0
    const harness = makeHarness((message, reply) => {
      if (message.type === 'boot') {
        queueMicrotask(() => reply({ type: 'worker-ready' }))
        return
      }
      if (message.type === 'assets') {
        queueMicrotask(() => reply({ type: 'assets-ready' }))
        return
      }
      if (message.type !== 'run') return
      runs += 1
      if (mode === 'hold') {
        held = String(message.id)
        queueMicrotask(() => reply({ type: 'run-started', id: message.id }))
        return
      }
      queueMicrotask(() => reply({
        type: 'result',
        id: message.id,
        payload: { ok: true, stdout: 'run-' + String(message.code) + '\n', stderr: '', value: '', truncated: false },
      }))
    })
    const runtime = createPythonRuntime(harness.env)
    const pending = runtime.run('print(1)')
    await vi.waitFor(() => expect(held).not.toBe(''))
    runtime.cancel()
    const cancelled = await pending
    expect(cancelled.status).toBe('cancelled')
    expect(cancelled.error?.type).toBe('Cancelled')
    expect(harness.activeFrames).toEqual([])

    mode = 'success'
    const afterCancel = await runtime.run('print(2)')
    expect(afterCancel.status).toBe('ok')
    expect(afterCancel.stdout).toBe('run-print(2)\n')

    const controller = new AbortController()
    controller.abort()
    const preAborted = await runtime.run('print(3)', { signal: controller.signal })
    expect(preAborted.status).toBe('cancelled')
    expect(runs).toBe(2)

    const [first, second] = await Promise.all([
      runtime.run('print(4)'),
      runtime.run('print(5)'),
    ])
    expect(first.stdout).toBe('run-print(4)\n')
    expect(second.stdout).toBe('run-print(5)\n')
    expect(runs).toBe(4)

    const disposable = createPythonRuntime(harness.env)
    disposable.dispose()
    const disposed = await disposable.run('print(1)')
    expect(disposed.status).toBe('unavailable')
    expect(disposed.error?.type).toBe('RuntimeDisposed')
  })

  it('returns unavailable without a browser document and supports frame/worker errors', async () => {
    const documentless = createPythonRuntime({
      fetch: async () => new Response('x'),
      createFrame: () => { throw new Error('no document') },
      appendFrame: () => undefined,
      addMessageListener: () => undefined,
      removeMessageListener: () => undefined,
      getRandomValues: (bytes) => bytes.fill(1),
      now: () => Date.now(),
    })
    const noDoc = await documentless.run('print(1)')
    expect(noDoc.status).toBe('unavailable')
    expect(noDoc.error?.type).toBe('RuntimeUnavailable')

    const frameError = makeHarness((message, reply) => {
      if (message.type === 'boot') queueMicrotask(() => reply({ type: 'frame-error', message: 'worker failed' }))
    })
    const errorResult = await createPythonRuntime(frameError.env).run('print(1)')
    expect(errorResult.status).toBe('unavailable')
    expect(errorResult.error).toEqual({ type: 'RuntimeFrameError', message: 'worker failed' })
    expect(frameError.activeFrames).toEqual([])
  })
})
