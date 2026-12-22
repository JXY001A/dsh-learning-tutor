import { useEffect, useId, useMemo, useRef, useState, type ChangeEvent, type KeyboardEvent, type UIEvent } from 'react'
import { useT } from '@/client/i18n/context'
import { createPythonRuntimeExecution, type PracticeExecution } from '@/client/lib/practice-execution'
import type { PythonRuntime } from '@/client/lib/python-runtime'
import type { Translate } from '@/client/types'

interface PracticeRunState {
  phase: 'idle' | 'running' | 'finished' | 'stopped' | 'error'
  stdout: string
  stderr: string
  status: string
  value: string
  truncated: boolean
  durationMs: number | null
}

function idleRunState(): PracticeRunState {
  return { phase: 'idle', stdout: '', stderr: '', status: '', value: '', truncated: false, durationMs: null }
}

function resultStatusText(t: Translate, status: string): string {
  const key = 'practice.result.' + status
  const label = t(key)
  return label === key ? status : label
}

export interface PracticeEditorProps {
  filename: string
  /** Read-only lesson reference. Never mutated by edits. */
  source: string
  initialCode?: string
  execution?: PracticeExecution
  runtime?: PythonRuntime
  onChange?: (code: string) => void
}

/**
 * In-memory practice copy for a lesson reference file. Edits only touch this
 * copy; Run sends the current code to the browser Python sandbox on an
 * explicit click or Cmd/Ctrl+Enter. Editing or unmounting cancels active work.
 */
export function PracticeEditor(props: PracticeEditorProps) {
  const t = useT()
  const hintId = useId()
  const source = typeof props.source === 'string' ? props.source : ''
  const injectedExecution = props.execution
  const defaultExecution = useMemo(() => createPythonRuntimeExecution(props.runtime), [props.runtime])
  const execution = injectedExecution ?? defaultExecution
  const canRun = execution !== null && execution !== undefined && typeof execution.run === 'function'
  const [code, setCode] = useState(typeof props.initialCode === 'string' ? props.initialCode : source)
  const [runState, setRunState] = useState<PracticeRunState>(idleRunState)
  const [scrollTop, setScrollTop] = useState(0)
  const activeRun = useRef<{ controller: AbortController; sequence: number } | null>(null)
  const runSequence = useRef(0)
  const lines = code.split('\n')

  const cancelActiveRun = (): boolean => {
    const current = activeRun.current
    if (current === null) return false
    activeRun.current = null
    current.controller.abort()
    return true
  }

  useEffect(() => () => {
    const current = activeRun.current
    if (current === null) return
    activeRun.current = null
    current.controller.abort()
  }, [])

  const updateCode = (nextCode: string) => {
    cancelActiveRun()
    setCode(nextCode)
    if (typeof props.onChange === 'function') props.onChange(nextCode)
    setRunState(idleRunState())
  }

  const runCode = async () => {
    if (!canRun || activeRun.current !== null) return
    const controller = new AbortController()
    const sequence = ++runSequence.current
    activeRun.current = { controller, sequence }
    setRunState({
      phase: 'running',
      stdout: '',
      stderr: '',
      status: t('practice.status.running'),
      value: '',
      truncated: false,
      durationMs: null,
    })
    try {
      const result = await execution.run(code, { language: 'python', signal: controller.signal })
      if (activeRun.current === null || activeRun.current.sequence !== sequence) return
      if (result === null || typeof result !== 'object'
        || typeof result.stdout !== 'string' || typeof result.stderr !== 'string'
        || !((typeof result.status === 'string' && result.status.trim() !== '')
          || (typeof result.status === 'number' && Number.isFinite(result.status)))) {
        throw new Error(t('practice.error.result'))
      }
      activeRun.current = null
      const rawStatus = String(result.status)
      const error = result.error !== undefined && result.error !== null && typeof result.error === 'object'
        ? result.error
        : null
      let stderr = result.stderr
      if (error !== null) {
        const type = typeof error.type === 'string' && error.type !== '' ? error.type : 'Error'
        const message = typeof error.message === 'string' && error.message !== '' ? error.message : 'Execution failed.'
        if (!stderr.includes(message)) {
          const errorLine = type + ': ' + message
          stderr = stderr === '' ? errorLine : stderr.replace(/\n$/, '') + '\n' + errorLine
        }
      }
      setRunState({
        phase: rawStatus === 'ok' && error === null ? 'finished' : 'error',
        stdout: result.stdout,
        stderr,
        status: resultStatusText(t, rawStatus),
        value: typeof result.value === 'string' ? result.value : '',
        truncated: result.truncated === true,
        durationMs: typeof result.durationMs === 'number' && Number.isFinite(result.durationMs)
          ? Math.max(0, Math.round(result.durationMs))
          : null,
      })
    } catch (error) {
      if (activeRun.current === null || activeRun.current.sequence !== sequence) return
      activeRun.current = null
      if (controller.signal.aborted) {
        setRunState({
          phase: 'stopped',
          stdout: '',
          stderr: '',
          status: t('practice.status.stopped'),
          value: '',
          truncated: false,
          durationMs: null,
        })
      } else {
        setRunState({
          phase: 'error',
          stdout: '',
          stderr: error instanceof Error ? error.message : String(error),
          status: t('practice.status.error'),
          value: '',
          truncated: false,
          durationMs: null,
        })
      }
    }
  }

  const stopCode = () => {
    if (!cancelActiveRun()) return
    setRunState({
      phase: 'stopped',
      stdout: '',
      stderr: '',
      status: t('practice.status.stopped'),
      value: '',
      truncated: false,
      durationMs: null,
    })
  }

  const resetCode = () => {
    cancelActiveRun()
    updateCode(source)
  }

  const onChange = (event: ChangeEvent<HTMLTextAreaElement>) => {
    updateCode(event.target.value)
  }

  const onScroll = (event: UIEvent<HTMLTextAreaElement>) => {
    setScrollTop(event.currentTarget.scrollTop)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault()
      void runCode()
      return
    }
    if (event.key !== 'Tab') return
    event.preventDefault()
    const area = event.currentTarget
    area.setRangeText('    ', area.selectionStart, area.selectionEnd, 'end')
    updateCode(area.value)
  }

  const statusText = runState.phase === 'idle'
    ? (canRun ? t('practice.status.ready') : t('practice.status.unavailable'))
    : runState.status

  return (
    <section className="lr-practiceEditor" aria-label={t('practice.title')}>
      <div className="lr-practiceHead">
        <div className="lr-practiceHeading">
          <strong>{t('practice.title')}</strong>
          <span className="lr-practiceNotice">{t('practice.notice')}</span>
        </div>
        <div className="lr-practiceControls">
          <button
            type="button"
            className="lr-practiceBtn lr-practiceRun"
            onClick={() => { void runCode() }}
            disabled={!canRun || runState.phase === 'running'}
          >
            {t('practice.run')}
          </button>
          <button
            type="button"
            className="lr-practiceBtn"
            onClick={stopCode}
            disabled={runState.phase !== 'running'}
          >
            {t('practice.stop')}
          </button>
          <button type="button" className="lr-practiceBtn" onClick={resetCode}>
            {t('practice.reset')}
          </button>
        </div>
      </div>
      <p className="lr-practiceHint" id={hintId}>{t('practice.editHint')}</p>
      <div className="lr-practiceCode">
        <div
          className="lr-practiceGutter"
          aria-hidden="true"
          style={{ transform: `translateY(-${scrollTop}px)` }}
        >
          {lines.map((_, index) => <span key={index}>{String(index + 1)}</span>)}
        </div>
        <textarea
          className="lr-practiceTextarea"
          value={code}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          wrap="off"
          aria-label={t('practice.editorLabel', { filename: props.filename })}
          aria-describedby={hintId}
          onChange={onChange}
          onScroll={onScroll}
          onKeyDown={onKeyDown}
        />
      </div>
      <div
        className="lr-practiceStatus"
        role={runState.phase === 'error' ? 'alert' : 'status'}
        aria-live="polite"
      >
        <span>{t('practice.status')}</span>
        <span>{statusText}</span>
        {runState.durationMs === null ? null : (
          <span className="lr-practiceMeta">{t('practice.duration', { ms: runState.durationMs })}</span>
        )}
        {runState.truncated ? <span className="lr-practiceMeta">{t('practice.truncated')}</span> : null}
      </div>
      <div className="lr-practiceOutput">
        <section className="lr-practiceOutputPanel" aria-label={t('practice.stdout')}>
          <h4>{t('practice.stdout')}</h4>
          <pre>{runState.stdout || t('practice.output.empty')}</pre>
        </section>
        <section className="lr-practiceOutputPanel" aria-label={t('practice.stderr')}>
          <h4>{t('practice.stderr')}</h4>
          <pre>{runState.stderr || t('practice.output.empty')}</pre>
        </section>
      </div>
      {runState.value === '' ? null : (
        <div className="lr-practiceValue">
          <h4>{t('practice.value')}</h4>
          <pre>{runState.value}</pre>
        </div>
      )}
    </section>
  )
}
