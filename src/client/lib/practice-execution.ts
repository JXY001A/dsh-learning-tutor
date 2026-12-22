import { pythonRuntime, type PythonRuntime } from '@/client/lib/python-runtime'

export interface PracticeRunOutcome {
  stdout: string
  stderr: string
  status: string | number
  value?: string
  error?: { type: string; message: string } | null
  truncated?: boolean
  durationMs?: number
}

export interface PracticeExecution {
  run: (code: string, options: { language: string; signal: AbortSignal }) => Promise<PracticeRunOutcome>
}

function abortError(): Error {
  const error = new Error('Execution was cancelled.')
  error.name = 'AbortError'
  return error
}

/**
 * Adapt the browser-only Python sandbox service to the practice editor's
 * execution interface. Nothing here evaluates code; `runtime.run` sends the
 * source to the sandboxed iframe/worker and returns a structured result.
 */
export function createPythonRuntimeExecution(runtime: PythonRuntime = pythonRuntime): PracticeExecution {
  return {
    async run(code, options) {
      if (options.signal.aborted) throw abortError()
      const result = await runtime.run(code, { signal: options.signal })
      if (options.signal.aborted) throw abortError()
      return {
        stdout: result.stdout,
        stderr: result.stderr,
        status: result.status,
        value: result.value,
        error: result.error,
        truncated: result.truncated,
        durationMs: result.durationMs,
      }
    },
  }
}
