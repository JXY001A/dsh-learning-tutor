// @vitest-environment jsdom
import type { ReactNode } from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CodePanel } from '@/client/components/CodePanel'
import { PracticeEditor } from '@/client/components/PracticeEditor'
import { I18nProvider } from '@/client/i18n/context'
import { ZH } from '@/client/i18n/dictionaries'
import { createPythonRuntimeExecution, type PracticeExecution } from '@/client/lib/practice-execution'
import {
  PYTHON_RUNTIME_ENGINE,
  PYTHON_RUNTIME_LIMITS,
  type PythonRunOptions,
  type PythonRunResult,
  type PythonRuntime,
} from '@/client/lib/python-runtime'
import { createWorkspaceStore } from '@/client/store/workspace'
import { WorkspaceProvider } from '@/client/store/context'
import type { Translate } from '@/client/types'
import type { LibraryLesson } from '@/shared/types'

const t: Translate = (key, params) => {
  const template = ZH[key as keyof typeof ZH] ?? key
  return template.replace(/\{(\w+)\}/g, (_, name: string) => String(params?.[name] ?? `{${name}}`))
}

function Wrap(props: { children: ReactNode; store?: ReturnType<typeof createWorkspaceStore> }) {
  const content = <I18nProvider t={t}>{props.children}</I18nProvider>
  return props.store === undefined ? content : <WorkspaceProvider store={props.store}>{content}</WorkspaceProvider>
}

function okResult(overrides: Partial<PythonRunResult> = {}): PythonRunResult {
  return {
    status: 'ok',
    stdout: '',
    stderr: '',
    value: '',
    error: null,
    truncated: false,
    durationMs: 12,
    timeoutMs: 5000,
    outputLimit: 16000,
    engine: PYTHON_RUNTIME_ENGINE,
    ...overrides,
  }
}

function fakeRuntime(run: PythonRuntime['run']): PythonRuntime {
  return {
    run,
    cancel: vi.fn(),
    dispose: vi.fn(),
    limits: PYTHON_RUNTIME_LIMITS,
    engine: PYTHON_RUNTIME_ENGINE,
  }
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('PracticeEditor', () => {
  it('edits a separate copy with line numbers and reset without changing the lesson source', () => {
    const source = 'print("example")\n'
    const onChange = vi.fn()
    render(<Wrap><PracticeEditor filename="example.py" source={source} onChange={onChange} /></Wrap>)
    const editor = screen.getByRole('textbox', { name: t('practice.editorLabel', { filename: 'example.py' }) }) as HTMLTextAreaElement
    expect(editor.value).toBe(source)
    expect(Array.from(document.querySelectorAll('.lr-practiceGutter span')).map(node => node.textContent)).toEqual(['1', '2'])
    expect((screen.getByRole('button', { name: t('practice.run') }) as HTMLButtonElement).disabled).toBe(false)
    expect((screen.getByRole('button', { name: t('practice.stop') }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByRole('status').textContent).toContain(t('practice.status.ready'))

    fireEvent.change(editor, { target: { value: 'print("draft")' } })
    expect(onChange).toHaveBeenLastCalledWith('print("draft")')
    expect(editor.value).toBe('print("draft")')
    expect(source).toBe('print("example")\n')

    editor.setSelectionRange(0, 0)
    fireEvent.keyDown(editor, { key: 'Tab' })
    expect(editor.value).toBe('    print("draft")')

    fireEvent.click(screen.getByRole('button', { name: t('practice.reset') }))
    expect(editor.value).toBe(source)
    expect(onChange).toHaveBeenLastCalledWith(source)
  })

  it('runs edited Python only through the injected execution and displays streams, value and status', async () => {
    const calls: Array<{ code: string; language: string; signal: AbortSignal }> = []
    const execution: PracticeExecution = {
      async run(code, options) {
        calls.push({ code, language: options.language, signal: options.signal })
        return {
          stdout: 'practice output\n',
          stderr: 'practice warning',
          status: 'ok',
          value: '42',
          error: null,
          truncated: false,
          durationMs: 17,
        }
      },
    }
    render(<Wrap><PracticeEditor filename="example.py" source={'print("reference")'} execution={execution} /></Wrap>)
    const editor = screen.getByRole('textbox', { name: t('practice.editorLabel', { filename: 'example.py' }) })
    fireEvent.change(editor, { target: { value: 'print("edited")' } })
    fireEvent.click(screen.getByRole('button', { name: t('practice.run') }))

    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0]?.code).toBe('print("edited")')
    expect(calls[0]?.language).toBe('python')
    expect(calls[0]?.signal).toBeInstanceOf(AbortSignal)
    expect(await screen.findByText(/practice output/)).toBeTruthy()
    expect(screen.getByText('practice warning')).toBeTruthy()
    expect(screen.getByText('42')).toBeTruthy()
    expect(screen.getByRole('status').textContent).toContain(t('practice.result.ok'))
    expect(screen.getByRole('status').textContent).toContain(t('practice.duration', { ms: 17 }))
  })

  it('shows Python errors and invalid execution results as run failures', async () => {
    const execution: PracticeExecution = {
      async run(code) {
        if (code.includes('invalid')) return { stdout: '', stderr: '', status: {} as unknown as string }
        return {
          stdout: '',
          stderr: '',
          status: 'error',
          error: { type: 'ZeroDivisionError', message: 'division by zero' },
        }
      },
    }
    render(<Wrap><PracticeEditor filename="example.py" source="1 / 0" execution={execution} /></Wrap>)
    fireEvent.click(screen.getByRole('button', { name: t('practice.run') }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain(t('practice.result.error')))
    expect(screen.getByText('ZeroDivisionError: division by zero')).toBeTruthy()

    const editor = screen.getByRole('textbox', { name: t('practice.editorLabel', { filename: 'example.py' }) })
    fireEvent.change(editor, { target: { value: 'invalid' } })
    fireEvent.click(screen.getByRole('button', { name: t('practice.run') }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain(t('practice.status.error')))
    expect(screen.getByText(t('practice.error.result'))).toBeTruthy()
  })

  it('aborts active work on edits, ignores late results, and allows a clean second run', async () => {
    const runs: Array<{ code: string; signal: AbortSignal; resolve: (value: Awaited<ReturnType<PracticeExecution['run']>>) => void }> = []
    const execution: PracticeExecution = {
      run(code, options) {
        return new Promise(resolve => runs.push({ code, signal: options.signal, resolve }))
      },
    }
    render(<Wrap><PracticeEditor filename="example.py" source="print(1)" execution={execution} /></Wrap>)
    const editor = screen.getByRole('textbox', { name: t('practice.editorLabel', { filename: 'example.py' }) })
    fireEvent.click(screen.getByRole('button', { name: t('practice.run') }))
    await waitFor(() => expect(runs).toHaveLength(1))
    expect((screen.getByRole('button', { name: t('practice.run') }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: t('practice.stop') }) as HTMLButtonElement).disabled).toBe(false)

    fireEvent.change(editor, { target: { value: 'print(2)' } })
    expect(runs[0]?.signal.aborted).toBe(true)
    expect((screen.getByRole('button', { name: t('practice.run') }) as HTMLButtonElement).disabled).toBe(false)
    expect((screen.getByRole('button', { name: t('practice.stop') }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByRole('status').textContent).toContain(t('practice.status.ready'))

    fireEvent.click(screen.getByRole('button', { name: t('practice.run') }))
    await waitFor(() => expect(runs).toHaveLength(2))
    expect(runs[1]?.code).toBe('print(2)')

    runs[0]?.resolve({ stdout: 'stale output', stderr: '', status: 'ok' })
    await Promise.resolve()
    expect(screen.queryByText('stale output')).toBeNull()
    expect(screen.getByRole('status').textContent).toContain(t('practice.status.running'))

    runs[1]?.resolve({ stdout: 'current output', stderr: '', status: 'ok' })
    await waitFor(() => expect(screen.getByText('current output')).toBeTruthy())
    expect(screen.queryByText('stale output')).toBeNull()
  })

  it('Stop aborts the active run, ignores late results and restores empty outputs', async () => {
    const captured: {
      signal: AbortSignal | null
      finish: ((value: { stdout: string; stderr: string; status: string }) => void) | null
    } = { signal: null, finish: null }
    const execution: PracticeExecution = {
      run(_code, options) {
        captured.signal = options.signal
        return new Promise(resolve => { captured.finish = resolve })
      },
    }
    render(<Wrap><PracticeEditor filename="example.py" source="print(1)" execution={execution} /></Wrap>)
    fireEvent.click(screen.getByRole('button', { name: t('practice.run') }))
    await waitFor(() => expect(captured.signal).not.toBeNull())
    fireEvent.click(screen.getByRole('button', { name: t('practice.stop') }))
    expect(captured.signal?.aborted).toBe(true)
    expect(screen.getByRole('status').textContent).toContain(t('practice.status.stopped'))

    captured.finish?.({ stdout: 'late output', stderr: '', status: 'ok' })
    await Promise.resolve()
    expect(screen.queryByText('late output')).toBeNull()
    expect(screen.getAllByText(t('practice.output.empty')).length).toBe(2)
  })

  it('aborts active work on unmount and supports Cmd/Ctrl+Enter', async () => {
    const captured: { signal: AbortSignal | null } = { signal: null }
    const execution: PracticeExecution = {
      run(_code, options) {
        captured.signal = options.signal
        return new Promise(() => undefined)
      },
    }
    const view = render(<Wrap><PracticeEditor filename="example.py" source="print(1)" execution={execution} /></Wrap>)
    const editor = screen.getByRole('textbox', { name: t('practice.editorLabel', { filename: 'example.py' }) })
    fireEvent.keyDown(editor, { key: 'Enter', ctrlKey: true })
    await waitFor(() => expect(captured.signal).not.toBeNull())
    expect(captured.signal?.aborted).toBe(false)
    view.unmount()
    expect(captured.signal?.aborted).toBe(true)
  })

  it('adapts the browser runtime and forwards the editor AbortSignal', async () => {
    const captured: { code?: unknown; options?: PythonRunOptions } = {}
    const runtime = fakeRuntime(vi.fn(async (code: unknown, options?: PythonRunOptions) => {
      captured.code = code
      captured.options = options
      return okResult({ stdout: 'from runtime\n' })
    }))
    const execution = createPythonRuntimeExecution(runtime)
    const controller = new AbortController()
    const outcome = await execution.run('print(1)', { language: 'python', signal: controller.signal })
    expect(captured?.code).toBe('print(1)')
    expect(captured?.options?.signal).toBe(controller.signal)
    expect(outcome).toMatchObject({ stdout: 'from runtime\n', status: 'ok' })

    const aborted = new AbortController()
    aborted.abort()
    await expect(execution.run('print(1)', { language: 'python', signal: aborted.signal })).rejects.toMatchObject({ name: 'AbortError' })
    expect(runtime.run).toHaveBeenCalledTimes(1)
  })
})

describe('CodePanel practice flow', () => {
  const lesson: LibraryLesson = {
    id: 'hello',
    key: 'sample/hello',
    courseId: 'sample',
    number: '01',
    title: 'Hello',
    summary: 'Example lesson',
    readme: '# Hello',
    code: [{ name: 'example.py', content: 'print("reference")\n' }],
    dependsOn: [],
    deliverables: [],
  }

  it('opens the editor on the real CodePanel flow, runs the draft in the injected sandbox service and preserves the reference source', async () => {
    const store = createWorkspaceStore()
    const run = vi.fn(async (_code: unknown, _options?: PythonRunOptions) => okResult({ stdout: 'ran in sandbox\n', value: '7' }))
    const runtime = fakeRuntime(run)
    const { container } = render(
      <Wrap store={store}>
        <CodePanel
          lesson={lesson}
          variant="full"
          codeScrollRef={{ current: null }}
          onCaptureSelection={() => undefined}
          onCloseSplit={() => undefined}
          runtime={runtime}
        />
      </Wrap>,
    )
    expect(container.querySelector('.lr-codeBlock')?.textContent).toContain('reference')
    const open = screen.getByRole('button', { name: t('practice.open') })
    expect(open.getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(open)

    const editor = screen.getByRole('textbox', { name: t('practice.editorLabel', { filename: 'example.py' }) }) as HTMLTextAreaElement
    expect(editor.value).toBe('print("reference")\n')
    expect(container.querySelector('.lr-fileMeta')?.textContent).toContain(t('practice.lines', { count: 2 }))
    fireEvent.change(editor, { target: { value: 'print("edited")\n2 + 5' } })
    fireEvent.click(screen.getByRole('button', { name: t('practice.run') }))
    await waitFor(() => expect(run).toHaveBeenCalledTimes(1))
    expect(run.mock.calls[0]?.[0]).toBe('print("edited")\n2 + 5')
    expect(await screen.findByText(/ran in sandbox/)).toBeTruthy()
    expect(screen.getByText('7')).toBeTruthy()

    const toggle = screen.getByRole('button', { name: t('practice.reference') })
    expect(toggle.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(toggle)
    expect(container.querySelector('.lr-codeBlock')?.textContent).toContain('reference')
    expect(container.querySelector('.lr-codeBlock')?.textContent).not.toContain('edited')
    expect(lesson.code[0]?.content).toBe('print("reference")\n')

    fireEvent.click(screen.getByRole('button', { name: t('practice.open') }))
    expect((screen.getByRole('textbox', { name: t('practice.editorLabel', { filename: 'example.py' }) }) as HTMLTextAreaElement).value).toBe('print("edited")\n2 + 5')
  })

  it('aborts an active run when switching back to the read-only reference', async () => {
    const captured: { signal: AbortSignal | null } = { signal: null }
    const runtime = fakeRuntime(vi.fn((_code: unknown, options?: PythonRunOptions) => {
      captured.signal = options?.signal ?? null
      return new Promise<PythonRunResult>(() => undefined)
    }))
    const store = createWorkspaceStore()
    render(
      <Wrap store={store}>
        <CodePanel
          lesson={lesson}
          variant="full"
          codeScrollRef={{ current: null }}
          onCaptureSelection={() => undefined}
          onCloseSplit={() => undefined}
          runtime={runtime}
        />
      </Wrap>,
    )
    fireEvent.click(screen.getByRole('button', { name: t('practice.open') }))
    fireEvent.click(screen.getByRole('button', { name: t('practice.run') }))
    await waitFor(() => expect(captured.signal).not.toBeNull())
    expect(captured.signal?.aborted).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: t('practice.reference') }))
    expect(captured.signal?.aborted).toBe(true)
  })
})
