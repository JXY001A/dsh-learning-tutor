import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Icon } from '@/client/components/Icon'
import { useT } from '@/client/i18n/context'
import { loadDiagnosticsCached } from '@/client/lib/diagnostics-cache'
import { isActivelyGeneratingDraft } from '@/client/lib/drafts'
import {
  clearGoalStart,
  goalStartFingerprint,
  newGoalStartRequestId,
  readGoalStart,
  saveGoalStart,
  type GoalStartIntent,
  type GoalStartPrefs,
} from '@/client/lib/goal-start'
import {
  ApiRequestError,
  loadDraftSnapshot,
  loadDraftStatuses,
  startCourseFromGoal,
} from '@/client/lib/lessons'
import { useWorkspace, useWorkspaceStore } from '@/client/store/context'

type Background = 'auto' | 'beginner' | 'basic' | 'experienced' | 'professional'
type TeachingStyle = 'balanced' | 'theory' | 'practice'
type CourseSize = 'auto' | 'short' | 'medium' | 'long'
type Language = 'auto' | 'python' | 'javascript' | 'typescript'

const BACKGROUNDS: Background[] = ['auto', 'beginner', 'basic', 'experienced', 'professional']
const STYLES: TeachingStyle[] = ['balanced', 'theory', 'practice']
const SIZES: CourseSize[] = ['auto', 'short', 'medium', 'long']
const LANGUAGES: Language[] = ['auto', 'python', 'javascript', 'typescript']

const EXAMPLES = [
  { key: 'library.example.llm', text: '从零理解大语言模型' },
  { key: 'library.example.tsToPy', text: '从 TypeScript 入门 Python' },
  { key: 'library.example.agent', text: '动手实现 AI Agent' },
  { key: 'library.example.react', text: '深入理解 React 原理' },
] as const

/** Timing knobs (exported so deterministic tests can shrink waits). */
export const GOAL_START_TIMINGS = {
  timeoutMs: 120_000,
  pollMs: 1_500,
  initialPollMs: 600,
  recheckWindowMs: 30_000,
  maxTransientFailures: 4,
  maxBackoffMs: 12_000,
}

const TERMINAL_START_CODES = new Set([
  'goal-required', 'goal-too-long', 'background-too-long', 'constraints-too-long',
  'invalid-client-request-id', 'invalid-request', 'invalid-request-body', 'owner-required',
  'request-conflict',
  'session-create-unavailable', 'session-create-failed', 'course-prompt-failed', 'course-start-failed',
])

type PendingPhase = 'waiting' | 'draft_created' | 'timed_out' | 'needs_recheck'
type PrefPanelKey = 'background' | 'style' | 'size' | 'language' | 'all'

interface PendingState {
  profileKey: string
  clientRequestId: string
  sessionId: string
  phase: PendingPhase
  startedAt: string
  deadlineAt: number
  message?: string
  goal: string
  /** User explicitly stopped waiting; the request identity remains for recheck. */
  editing?: boolean
}

interface ExampleDecision { text: string; start: number; end: number }

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function isAuthError(error: unknown): boolean {
  return error instanceof ApiRequestError && (error.status === 401 || error.status === 403)
}

function isTransientStartError(error: unknown): boolean {
  if (error instanceof ApiRequestError) {
    if (error.status === 408 || error.status === 425 || error.status === 429) return true
    if (error.status >= 500 && !(error.code !== undefined && TERMINAL_START_CODES.has(error.code))) return true
    return false
  }
  if (error instanceof Error) {
    if (error.name === 'AbortError') return true
    if (error.message === 'Unexpected course start response') return false
    return true
  }
  return true
}

function isTerminalPollError(error: unknown): boolean {
  if (error instanceof ApiRequestError) {
    if (error.status === 401 || error.status === 403) return true
    if (error.status === 408 || error.status === 425 || error.status === 429) return false
    if (error.status >= 400 && error.status < 500) return true
    if (error.code !== undefined && TERMINAL_START_CODES.has(error.code)) return true
    return error.status >= 500 ? false : true
  }
  const message = messageOf(error)
  return message.startsWith('Unexpected')
}

function OptionGroup<T extends string>(props: {
  label: string
  value: T
  options: T[]
  labelFor: (option: T) => string
  onChange: (value: T) => void
}) {
  return (
    <div className="lr-prefGroup" role="group" aria-label={props.label}>
      <span className="lr-prefGroupLabel">{props.label}</span>
      <div className="lr-prefOptions">
        {props.options.map(option => (
          <button
            key={option}
            type="button"
            className="lr-prefOption"
            aria-pressed={props.value === option}
            onClick={() => props.onChange(option)}
          >
            {props.labelFor(option)}
          </button>
        ))}
      </div>
    </div>
  )
}


function OptionMenu<T extends string>(props: {
  label: string
  value: T
  options: T[]
  labelFor: (option: T) => string
  onSelect: (value: T) => void
  onClose: (restoreFocus: boolean) => void
}) {
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([])
  useEffect(() => {
    const selected = Math.max(0, props.options.indexOf(props.value))
    const frame = window.requestAnimationFrame(() => optionRefs.current[selected]?.focus())
    return () => window.cancelAnimationFrame(frame)
  }, [props.options, props.value])
  const move = (index: number) => {
    const count = props.options.length
    optionRefs.current[(index + count) % count]?.focus()
  }
  return (
    <div className="lr-prefMenu" role="menu" aria-label={props.label} onKeyDown={event => {
      const current = optionRefs.current.indexOf(event.target as HTMLButtonElement)
      if (event.key === 'ArrowDown') { event.preventDefault(); move(current + 1) }
      else if (event.key === 'ArrowUp') { event.preventDefault(); move(current - 1) }
      else if (event.key === 'Home') { event.preventDefault(); move(0) }
      else if (event.key === 'End') { event.preventDefault(); move(props.options.length - 1) }
      else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); props.onClose(true) }
      else if (event.key === 'Tab') { props.onClose(false) }
    }}>
      {props.options.map((option, index) => {
        const selected = props.value === option
        return (
          <button
            key={option}
            ref={node => { optionRefs.current[index] = node }}
            type="button"
            role="menuitemradio"
            aria-checked={selected}
            tabIndex={selected ? 0 : -1}
            className="lr-prefMenuItem"
            onClick={() => { props.onSelect(option); props.onClose(true) }}
          >
            <span>{props.labelFor(option)}</span>
            {selected ? <Icon name="check" size={14} /> : null}
          </button>
        )
      })}
    </div>
  )
}

/** Library hero goal composer: the owner entry into the existing course-author flow. */
export function GoalComposer() {
  const t = useT()
  const store = useWorkspaceStore()
  const goalDraft = useWorkspace(state => state.goalDraft)
  const [background, setBackground] = useState<Background>('auto')
  const [style, setStyle] = useState<TeachingStyle>('balanced')
  const [size, setSize] = useState<CourseSize>('auto')
  const [language, setLanguage] = useState<Language>('auto')
  const [openPref, setOpenPref] = useState<PrefPanelKey | null>(null)
  const openPrefRef = useRef<PrefPanelKey | null>(null)
  openPrefRef.current = openPref
  const prefTriggers = useRef<Partial<Record<PrefPanelKey, HTMLButtonElement | null>>>({})
  const [pendingExample, setPendingExample] = useState<ExampleDecision | null>(null)
  const goalInputRef = useRef<HTMLTextAreaElement>(null)
  const pendingCaretRef = useRef<{ start: number; end: number } | null>(null)
  const [pending, setPending] = useState<PendingState | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [reconciling, setReconciling] = useState(false)
  const [recheckToken, setRecheckToken] = useState(0)
  const pendingRef = useRef<PendingState | null>(null)
  pendingRef.current = pending
  const profileKeyRef = useRef<string | null>(null)
  const submitLock = useRef(false)
  const composingRef = useRef(false)
  const composerRef = useRef<HTMLDivElement>(null)
  const pendingDecisionRef = useRef<HTMLDivElement>(null)

  const constraints = (): string | undefined => {
    const parts: string[] = []
    if (background !== 'auto') {
      parts.push(t('library.pref.background', { value: t(`library.pref.background.${background}`) }))
    }
    parts.push(t('library.pref.style', { value: t(`library.pref.style.${style}`) }))
    if (size !== 'auto') {
      parts.push(t('library.pref.size', { value: t(`library.pref.size.${size}`) }))
    }
    if (language !== 'auto') {
      parts.push(t('library.pref.languageLine', { value: t(`library.pref.language.${language}`) }))
    }
    return parts.length === 0 ? undefined : parts.join('；')
  }

  const resolveProfileKey = async (): Promise<string | null> => {
    if (profileKeyRef.current !== null) return profileKeyRef.current
    try {
      const key = (await loadDiagnosticsCached()).profileKey
      if (typeof key === 'string' && key !== '') {
        profileKeyRef.current = key
        return key
      }
    } catch {
      // Identity unavailable: never share a guessed bucket between profiles.
    }
    return null
  }

  const resizeGoalInput = useCallback(() => {
    const input = goalInputRef.current
    if (input === null) return
    const style = window.getComputedStyle(input)
    const lineHeight = Number.parseFloat(style.lineHeight)
    const maxHeight = Number.isFinite(lineHeight) && lineHeight > 0 ? lineHeight * 8 : 200
    if (input.scrollHeight <= 0) return
    input.style.height = 'auto'
    input.style.height = Math.min(input.scrollHeight, maxHeight) + 'px'
    input.style.overflowY = input.scrollHeight > maxHeight ? 'auto' : 'hidden'
  }, [])

  useEffect(() => {
    const caret = pendingCaretRef.current
    const input = goalInputRef.current
    if (caret !== null && input !== null) {
      pendingCaretRef.current = null
      input.focus()
      input.setSelectionRange(caret.start, caret.end)
    }
    const frame = window.requestAnimationFrame(resizeGoalInput)
    return () => window.cancelAnimationFrame(frame)
  }, [goalDraft, resizeGoalInput])

  useEffect(() => {
    const input = goalInputRef.current
    if (input === null || typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(() => { window.requestAnimationFrame(resizeGoalInput) })
    observer.observe(input)
    return () => observer.disconnect()
  }, [resizeGoalInput])

  const persistPhase = (pendingState: PendingState, phase: PendingPhase, extra: Partial<GoalStartIntent> = {}) => {
    const stored = readGoalStart(pendingState.profileKey)
    if (stored !== null && stored.clientRequestId === pendingState.clientRequestId) {
      saveGoalStart({ ...stored, phase, ...extra })
    }
  }

  const applyStartFailure = (caught: unknown, intent: GoalStartIntent) => {
    const message = messageOf(caught)
    if (isAuthError(caught)) {
      clearGoalStart(intent.profileKey, intent.clientRequestId)
      const text = t('library.startAuthFailed', { message })
      setError(text)
      store.getState().showNotice(text, 'error')
      return
    }
    if (isTransientStartError(caught)) {
      const text = t('library.startFailed', { message })
      saveGoalStart({ ...intent, phase: 'retryable_error', error: text })
      setError(text)
      store.getState().showNotice(text, 'error')
      return
    }
    clearGoalStart(intent.profileKey, intent.clientRequestId)
    const text = t('library.startFailed', { message })
    setError(text)
    store.getState().showNotice(text, 'error')
  }

  // Restore an in-flight or waiting start after remount / page reload.
  useEffect(() => {
    let cancelled = false
    void (async () => {
      let key: string | null = null
      try {
        const diagnostics = await loadDiagnosticsCached()
        if (typeof diagnostics.profileKey === 'string' && diagnostics.profileKey !== '') key = diagnostics.profileKey
      } catch {
        // No identity: never read, write, migrate or replay a shared 'unknown' bucket.
      }
      if (cancelled) return
      if (key === null) {
        setError(t('library.profileUnavailable'))
        return
      }
      profileKeyRef.current = key
      const stored = readGoalStart(key)
      if (stored === null) return
      if (store.getState().goalDraft.trim() === '') store.getState().setGoalDraft(stored.goal)
      if (stored.prefs !== undefined) {
        if (BACKGROUNDS.includes(stored.prefs.background as Background)) setBackground(stored.prefs.background as Background)
        if (STYLES.includes(stored.prefs.style as TeachingStyle)) setStyle(stored.prefs.style as TeachingStyle)
        if (SIZES.includes(stored.prefs.size as CourseSize)) setSize(stored.prefs.size as CourseSize)
        if (LANGUAGES.includes(stored.prefs.language as Language)) setLanguage(stored.prefs.language as Language)
      }
      if (stored.phase === 'retryable_error') {
        if (stored.error !== undefined && stored.error !== '') setError(stored.error)
        return
      }
      if (stored.sessionId !== null && stored.sessionId !== '') {
        const startedMs = Date.parse(stored.startedAt)
        const deadlineAt = (Number.isFinite(startedMs) ? startedMs : Date.now()) + GOAL_START_TIMINGS.timeoutMs
        if (stored.phase === 'waiting' || stored.phase === 'draft_created') {
          if (Date.now() >= deadlineAt) {
            const message = t('library.startTimeout')
            saveGoalStart({ ...stored, phase: 'timed_out', error: message })
            setPending({ profileKey: key, clientRequestId: stored.clientRequestId, sessionId: stored.sessionId, phase: 'timed_out', startedAt: stored.startedAt, deadlineAt, message, goal: stored.goal, editing: stored.editing === true })
          } else {
            setPending({
              profileKey: key,
              clientRequestId: stored.clientRequestId,
              sessionId: stored.sessionId,
              phase: stored.phase,
              startedAt: stored.startedAt,
              deadlineAt,
              goal: stored.goal,
            })
          }
        } else {
          const phase: PendingPhase = stored.phase === 'timed_out' || stored.phase === 'needs_recheck' ? stored.phase : 'waiting'
          setPending({
            profileKey: key,
            clientRequestId: stored.clientRequestId,
            sessionId: stored.sessionId,
            phase,
            startedAt: stored.startedAt,
            deadlineAt,
            goal: stored.goal,
            editing: stored.editing === true,
            ...(phase === 'waiting' ? {} : { message: stored.editing === true ? t('library.startEditingNote') : (stored.error ?? t('library.startTimeout')) }),
          })
        }
        return
      }
      if (stored.phase === 'submitting') {
        // The page was reloaded while the POST was in flight. Re-POST the same
        // clientRequestId: the Host ledger returns any already-created session
        // without creating a second session or delivering a second model task.
        setReconciling(true)
        try {
          const result = await startCourseFromGoal({
            clientRequestId: stored.clientRequestId,
            goal: stored.goal,
            ...(stored.learnerBackground === undefined ? {} : { learnerBackground: stored.learnerBackground }),
            ...(stored.constraints === undefined ? {} : { constraints: stored.constraints }),
          })
          if (cancelled) return
          const updated: GoalStartIntent = { ...stored, sessionId: result.sessionId, promptRequestId: result.requestId, phase: 'waiting', editing: false, error: undefined }
          saveGoalStart(updated)
          const startedMs = Date.parse(updated.startedAt)
          const deadlineAt = (Number.isFinite(startedMs) ? startedMs : Date.now()) + GOAL_START_TIMINGS.timeoutMs
          setPending({ profileKey: key, clientRequestId: updated.clientRequestId, sessionId: result.sessionId, phase: 'waiting', startedAt: updated.startedAt, deadlineAt, goal: updated.goal })
        } catch (caught) {
          if (cancelled) return
          applyStartFailure(caught, stored)
        } finally {
          if (!cancelled) setReconciling(false)
        }
      }
    })()
    return () => { cancelled = true }
    // Restores once per mounted library home; store and t are stable in practice.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store])

  // Observe the started session until the outline is saved, a terminal error
  // occurs, or the wait times out. Recheck resumes observation only (never a
  // second model task).
  useEffect(() => {
    const current = pending
    if (current === null) return undefined
    if (current.phase !== 'waiting' && current.phase !== 'draft_created') return undefined
    let cancelled = false
    let timer: number | undefined
    const controller = new AbortController()
    let transientFailures = 0

    const withDeadline = async <T,>(promise: Promise<T>, current: PendingState): Promise<T> => {
      let timeoutId: number | undefined
      try {
        return await Promise.race([
          promise,
          new Promise<never>((_resolve, reject) => {
            timeoutId = window.setTimeout(() => reject(new DOMException('goal start deadline reached', 'TimeoutError')), Math.max(1, current.deadlineAt - Date.now()))
          }),
        ])
      } finally {
        if (timeoutId !== undefined) window.clearTimeout(timeoutId)
      }
    }

    const stopWaiting = (phase: 'timed_out' | 'needs_recheck', message: string) => {
      if (cancelled) return
      const latest = pendingRef.current
      if (latest === null || latest.clientRequestId !== current.clientRequestId) return
      const next: PendingState = { ...latest, phase, message }
      pendingRef.current = next
      setPending(next)
      persistPhase(latest, phase, { error: message })
      if (phase === 'timed_out') store.getState().showNotice(message, 'error')
    }

    const schedule = (delay: number) => {
      if (cancelled) return
      timer = window.setTimeout(() => { void poll() }, delay)
    }

    const poll = async () => {
      if (cancelled) return
      const p = pendingRef.current
      if (p === null || p.clientRequestId !== current.clientRequestId) return
      if (Date.now() >= p.deadlineAt) {
        stopWaiting('timed_out', t('library.startTimeout'))
        return
      }
      try {
        const status = await withDeadline(loadDraftStatuses(controller.signal), p)
        if (cancelled) return
        const found = status.drafts.find(draft => draft.sessionId === p.sessionId)
        if (found !== undefined) {
          if (found.outlineSaved) {
            const snapshot = await withDeadline(loadDraftSnapshot(controller.signal), p)
            if (cancelled) return
            const saved = snapshot.drafts.find(draft => draft.sessionId === p.sessionId && draft.outline !== null)
            if (saved !== undefined) {
              const state = store.getState()
              if (state.load.status === 'ready') {
                state.loadSuccess({ ...state.load.data, drafts: snapshot.drafts, draftCourses: snapshot.draftCourses })
              } else {
                state.refresh()
              }
              const inputChanged = store.getState().goalDraft.trim() !== p.goal
              if (!inputChanged) {
                store.getState().setLibraryTab(isActivelyGeneratingDraft(saved) ? 'generating' : 'drafts')
                store.getState().showNotice(t('library.startDone'), 'success')
                store.getState().openOutline(saved.draftId)
              } else {
                // A late result must not steal the user's new draft or switch their page.
                store.getState().showNotice(t('library.startDoneOther'), 'success')
              }
              clearGoalStart(p.profileKey, p.clientRequestId)
              setError(null)
              pendingRef.current = null
              setPending(null)
              return
            }
          } else if (p.phase !== 'draft_created') {
            const next: PendingState = { ...p, phase: 'draft_created' }
            pendingRef.current = next
            setPending(next)
            persistPhase(p, 'draft_created')
          }
        }
      } catch (caught) {
        if (cancelled) return
        if (Date.now() >= p.deadlineAt) {
          stopWaiting('timed_out', t('library.startTimeout'))
          return
        }
        if (isAuthError(caught)) {
          stopWaiting('needs_recheck', t('library.startAuthFailed', { message: messageOf(caught) }))
          return
        }
        if (isTerminalPollError(caught)) {
          stopWaiting('needs_recheck', t('library.startPollFailed', { message: messageOf(caught) }))
          return
        }
        transientFailures += 1
        if (transientFailures >= GOAL_START_TIMINGS.maxTransientFailures) {
          stopWaiting('needs_recheck', t('library.startPollFailed', { message: messageOf(caught) }))
          return
        }
        schedule(Math.min(GOAL_START_TIMINGS.pollMs * 2 ** (transientFailures - 1), GOAL_START_TIMINGS.maxBackoffMs))
        return
      }
      transientFailures = 0
      schedule(GOAL_START_TIMINGS.pollMs)
    }

    schedule(GOAL_START_TIMINGS.initialPollMs)
    return () => {
      cancelled = true
      if (timer !== undefined) window.clearTimeout(timer)
      controller.abort()
    }
    // Phase/message mutations during one observation session must not restart it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending?.profileKey, pending?.clientRequestId, pending?.sessionId, pending?.deadlineAt, recheckToken, store, t])

  const closePrefs = useCallback((restoreFocus: boolean) => {
    const active = openPrefRef.current
    setOpenPref(null)
    if (restoreFocus && active !== null) {
      window.requestAnimationFrame(() => prefTriggers.current[active]?.focus())
    }
  }, [])

  useEffect(() => {
    if (openPref === null) return undefined
    const onPointerDown = (event: PointerEvent) => {
      if (composerRef.current !== null && event.target instanceof Node && !composerRef.current.contains(event.target)) {
        closePrefs(false)
      }
    }
    const onKeyDown = (event: KeyboardEvent | globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') closePrefs(true)
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [openPref, closePrefs])

  const submit = async () => {
    const goal = store.getState().goalDraft.trim()
    const blockingPending = pendingRef.current !== null && pendingRef.current.editing !== true
    if (goal === '' || submitting || reconciling || blockingPending || submitLock.current) return
    submitLock.current = true
    setError(null)
    setSubmitting(true)
    const prefs: GoalStartPrefs = { background, style, size, language }
    const fingerprint = goalStartFingerprint(goal, prefs)
    const learnerBackground = background === 'auto' ? '' : t(`library.pref.background.${background}`)
    const constraintsText = constraints() ?? ''
    const profileKey = await resolveProfileKey()
    if (profileKey === null) {
      const text = t('library.profileUnavailable')
      setError(text)
      store.getState().showNotice(text, 'error')
      setSubmitting(false)
      submitLock.current = false
      return
    }
    if (pendingRef.current?.editing === true) {
      pendingRef.current = null
      setPending(null)
    }
    const existing = readGoalStart(profileKey)
    let intent: GoalStartIntent
    if (existing !== null && existing.fingerprint === fingerprint && existing.sessionId === null
      && (existing.phase === 'retryable_error' || existing.phase === 'submitting')) {
      intent = {
        ...existing,
        goal,
        ...(learnerBackground === '' ? {} : { learnerBackground }),
        ...(constraintsText === '' ? {} : { constraints: constraintsText }),
        prefs,
        phase: 'submitting',
        error: undefined,
      }
    } else {
      intent = {
        clientRequestId: newGoalStartRequestId(),
        profileKey,
        fingerprint,
        goal,
        ...(learnerBackground === '' ? {} : { learnerBackground }),
        ...(constraintsText === '' ? {} : { constraints: constraintsText }),
        prefs,
        sessionId: null,
        phase: 'submitting',
        startedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }
    }
    saveGoalStart(intent)
    try {
      const result = await startCourseFromGoal({
        clientRequestId: intent.clientRequestId,
        goal,
        ...(learnerBackground === '' ? {} : { learnerBackground }),
        ...(constraintsText === '' ? {} : { constraints: constraintsText }),
      })
      const updated: GoalStartIntent = {
        ...intent,
        sessionId: result.sessionId,
        promptRequestId: result.requestId,
        phase: 'waiting',
        editing: false,
        error: undefined,
      }
      saveGoalStart(updated)
      const startedMs = Date.parse(updated.startedAt)
      const deadlineAt = (Number.isFinite(startedMs) ? startedMs : Date.now()) + GOAL_START_TIMINGS.timeoutMs
      const nextPending: PendingState = {
        profileKey,
        clientRequestId: updated.clientRequestId,
        sessionId: result.sessionId,
        phase: 'waiting',
        startedAt: updated.startedAt,
        deadlineAt,
        goal: updated.goal,
      }
      pendingRef.current = nextPending
      setPending(nextPending)
    } catch (caught) {
      applyStartFailure(caught, intent)
    } finally {
      setSubmitting(false)
      submitLock.current = false
    }
  }

  const recheck = () => {
    const current = pendingRef.current
    if (current === null) return
    const next: PendingState = { ...current, phase: 'waiting', editing: false, message: undefined, deadlineAt: Date.now() + GOAL_START_TIMINGS.recheckWindowMs }
    pendingRef.current = next
    setPending(next)
    setError(null)
    persistPhase(current, 'waiting', { error: undefined, editing: false })
    setRecheckToken(token => token + 1)
  }

  const stopWaitingForEditing = () => {
    const current = pendingRef.current
    if (current === null) return
    const message = t('library.startEditingNote')
    const next: PendingState = { ...current, editing: true, message }
    pendingRef.current = next
    setPending(next)
    setError(null)
    persistPhase(current, current.phase === 'needs_recheck' ? 'needs_recheck' : 'timed_out', { editing: true, error: message })
    window.requestAnimationFrame(() => goalInputRef.current?.focus())
  }

  const onGoalChange = (value: string) => {
    store.getState().setGoalDraft(value)
    if (pendingExample !== null) setPendingExample(null)
  }

  const chooseExample = (key: typeof EXAMPLES[number]['key']) => {
    const text = t(key)
    const current = store.getState().goalDraft
    const input = goalInputRef.current
    if (current.trim() === '') {
      pendingCaretRef.current = { start: text.length, end: text.length }
      store.getState().setGoalDraft(text)
      setPendingExample(null)
      return
    }
    setPendingExample({ text, start: input?.selectionStart ?? current.length, end: input?.selectionEnd ?? current.length })
  }

  const applyExample = (mode: 'insert' | 'replace') => {
    const pendingDecision = pendingExample
    if (pendingDecision === null) return
    const current = store.getState().goalDraft
    const next = mode === 'replace' ? pendingDecision.text : current.slice(0, pendingDecision.start) + pendingDecision.text + current.slice(pendingDecision.end)
    const caret = mode === 'replace' ? pendingDecision.text.length : pendingDecision.start + pendingDecision.text.length
    pendingCaretRef.current = { start: caret, end: caret }
    store.getState().setGoalDraft(next)
    setPendingExample(null)
  }

  const cancelExample = () => {
    const pendingDecision = pendingExample
    setPendingExample(null)
    pendingDecisionRef.current?.focus()
    const input = goalInputRef.current
    if (pendingDecision !== null && input !== null) {
      window.requestAnimationFrame(() => {
        input.focus()
        input.setSelectionRange(pendingDecision.start, pendingDecision.end)
      })
    }
  }

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (composingRef.current || event.nativeEvent.isComposing) return
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault()
      void submit()
    }
  }

  const resetPrefs = () => {
    setBackground('auto')
    setStyle('balanced')
    setSize('auto')
    setLanguage('auto')
  }

  const busy = submitting || reconciling || (pending !== null && pending.editing !== true)
  const attention = pending !== null && (pending.phase === 'timed_out' || pending.phase === 'needs_recheck')
  const statusText = attention
    ? null
    : pending?.phase === 'draft_created'
      ? t('library.startDraftCreated')
      : busy
        ? t('library.creatingHint')
        : null

  return (
    <section className="lr-goal" aria-labelledby="lr-goal-title">
      <div className="lr-eyebrow">
        <Icon name="spark" size={14} />
        <span>{t('library.eyebrow')}</span>
      </div>
      <h1 id="lr-goal-title" className="lr-heroTitle">{t('library.title')}</h1>
      <p className="lr-heroSubtitle">{t('library.subtitle')}</p>

      <div
        className="lr-composer"
        ref={composerRef}
        onClick={event => {
          if (busy) return
          const target = event.target as Element
          if (target.closest('button, a, input, textarea, select, [role="dialog"], [role="group"]')) return
          goalInputRef.current?.focus()
        }}
      >
        <textarea
          ref={goalInputRef}
          className="lr-goalInput"
          aria-label={t('library.goalLabel')}
          placeholder={t('library.goalPlaceholder')}
          rows={3}
          value={goalDraft}
          disabled={busy}
          onChange={event => onGoalChange(event.target.value)}
          onKeyDown={onKeyDown}
          onCompositionStart={() => { composingRef.current = true }}
          onCompositionEnd={() => { composingRef.current = false }}
        />
        <div className="lr-composerBar">
          <div className="lr-prefButtons">
            <div className="lr-prefAnchor">
              <button type="button" className="lr-prefBtn" aria-haspopup="menu" aria-expanded={openPref === 'background'} aria-controls={openPref === 'background' ? 'lr-pref-menu-background' : undefined} ref={node => { prefTriggers.current.background = node }} onClick={() => setOpenPref(current => current === 'background' ? null : 'background')}>
                <span>{t('library.pref.background', { value: t(`library.pref.background.${background}`) })}</span>
                <Icon name="expand" size={14} />
              </button>
              {openPref === 'background' ? (
                <div id="lr-pref-menu-background" className="lr-prefMenuWrap">
                  <OptionMenu label={t('library.pref.backgroundLabel')} value={background} options={BACKGROUNDS} labelFor={option => t(`library.pref.background.${option}`)} onSelect={setBackground} onClose={restore => closePrefs(restore)} />
                </div>
              ) : null}
            </div>
            <div className="lr-prefAnchor">
              <button type="button" className="lr-prefBtn" aria-haspopup="menu" aria-expanded={openPref === 'style'} aria-controls={openPref === 'style' ? 'lr-pref-menu-style' : undefined} ref={node => { prefTriggers.current.style = node }} onClick={() => setOpenPref(current => current === 'style' ? null : 'style')}>
                <span>{t(`library.pref.style.${style}`)}</span>
                <Icon name="expand" size={14} />
              </button>
              {openPref === 'style' ? (
                <div id="lr-pref-menu-style" className="lr-prefMenuWrap">
                  <OptionMenu label={t('library.pref.styleLabel')} value={style} options={STYLES} labelFor={option => t(`library.pref.style.${option}`)} onSelect={setStyle} onClose={restore => closePrefs(restore)} />
                </div>
              ) : null}
            </div>
            <div className="lr-prefAnchor">
              <button type="button" className="lr-prefBtn" aria-haspopup="menu" aria-expanded={openPref === 'size'} aria-controls={openPref === 'size' ? 'lr-pref-menu-size' : undefined} ref={node => { prefTriggers.current.size = node }} onClick={() => setOpenPref(current => current === 'size' ? null : 'size')}>
                <span>{t('library.pref.size', { value: t(`library.pref.size.${size}`) })}</span>
                <Icon name="expand" size={14} />
              </button>
              {openPref === 'size' ? (
                <div id="lr-pref-menu-size" className="lr-prefMenuWrap">
                  <OptionMenu label={t('library.pref.sizeLabel')} value={size} options={SIZES} labelFor={option => t(`library.pref.size.${option}`)} onSelect={setSize} onClose={restore => closePrefs(restore)} />
                </div>
              ) : null}
            </div>
            <button type="button" className="lr-prefBtn lr-prefBtnMore" aria-haspopup="dialog" aria-expanded={openPref === 'language'} aria-controls={openPref === 'language' ? 'lr-pref-panel' : undefined} ref={node => { prefTriggers.current.language = node }} onClick={() => setOpenPref(current => current === 'language' ? null : 'language')}>
              <span>{t('library.pref.more')}</span>
              <Icon name="expand" size={14} />
            </button>
            <button type="button" className="lr-prefBtn lr-prefBtnCompact" aria-haspopup="dialog" aria-expanded={openPref === 'all'} aria-controls={openPref === 'all' ? 'lr-pref-panel' : undefined} ref={node => { prefTriggers.current.all = node }} onClick={() => setOpenPref(current => current === 'all' ? null : 'all')}>
              <span>{t('library.prefs')}</span>
              <Icon name="expand" size={14} />
            </button>
          </div>
          <div className="lr-composerActions">
            <span className="lr-enterHint" aria-hidden="true">{t('library.enterHint')}</span>
            <button
              type="button"
              className="lr-generateBtn"
              disabled={goalDraft.trim() === '' || busy}
              aria-busy={busy}
              onClick={() => { void submit() }}
            >
              <span>{busy ? t('library.generating') : t('library.generate')}</span>
              <Icon name={busy ? 'refresh' : 'send'} size={15} />
            </button>
          </div>
        </div>
        {openPref === 'language' || openPref === 'all' ? (
          <div id="lr-pref-panel" className={'lr-prefPanel lr-prefPopover' + (openPref === 'language' ? ' lr-prefPanelMore' : ' lr-prefPanelAll')} role="dialog" aria-label={openPref === 'language' ? t('library.pref.more') : t('library.pref.heading')}>
            <div className="lr-prefPanelHead">
              <div>
                <div className="lr-prefPanelTitle">{openPref === 'language' ? t('library.pref.more') : t('library.pref.heading')}</div>
                <p className="lr-prefPanelText">{t('library.pref.description')}</p>
              </div>
              <button type="button" className="lr-textBtn" onClick={() => closePrefs(true)}>{t('library.pref.done')}</button>
            </div>
            {openPref === 'all' ? (
              <OptionGroup label={t('library.pref.backgroundLabel')} value={background} options={BACKGROUNDS} labelFor={option => t(`library.pref.background.${option}`)} onChange={setBackground} />
            ) : null}
            {openPref === 'all' ? (
              <OptionGroup label={t('library.pref.styleLabel')} value={style} options={STYLES} labelFor={option => t(`library.pref.style.${option}`)} onChange={setStyle} />
            ) : null}
            {openPref === 'all' ? (
              <OptionGroup label={t('library.pref.sizeLabel')} value={size} options={SIZES} labelFor={option => t(`library.pref.size.${option}`)} onChange={setSize} />
            ) : null}
            {openPref === 'language' || openPref === 'all' ? (
              <OptionGroup label={t('library.pref.languageLabel')} value={language} options={LANGUAGES} labelFor={option => t(`library.pref.language.${option}`)} onChange={setLanguage} />
            ) : null}
            <div className="lr-prefPanelFoot">
              <button type="button" className="lr-textBtn lr-mutedBtn" onClick={resetPrefs}>{t('library.pref.reset')}</button>
            </div>
          </div>
        ) : null}
      </div>

      {attention ? (
        <div className="lr-goalAttention" role="status">
          <p className="lr-goalAttentionText">{pending.message ?? t('library.startTimeout')}</p>
          <div className="lr-goalAttentionActions">
            {pending.editing === true ? null : (
              <button type="button" className="lr-secondaryBtn lr-goalStopWaiting" onClick={stopWaitingForEditing}>
                {t('library.stopWaiting')}
              </button>
            )}
            <button type="button" className="lr-secondaryBtn lr-goalRecheck" onClick={recheck}>
              {t('library.recheck')}
            </button>
          </div>
        </div>
      ) : statusText !== null ? (
        <p className="lr-goalStatus" role="status">{statusText}</p>
      ) : null}
      {error === null ? null : (
        <p className="lr-goalError" role="alert">{error}</p>
      )}

      <div className="lr-examples" aria-label={t('library.examplesLabel')}>
        <span className="lr-examplesLabel">{t('library.examplesLabel')}</span>
        {EXAMPLES.map(example => (
          <button
            key={example.key}
            type="button"
            className="lr-chip"
            disabled={busy}
            onClick={() => chooseExample(example.key)}
          >
            {t(example.key)}
          </button>
        ))}
      </div>
      {pendingExample === null ? null : (
        <div className="lr-exampleDecision" role="group" aria-label={t('library.example.decisionLabel')} ref={pendingDecisionRef}>
          <p className="lr-exampleDecisionText">{t('library.example.conflict', { example: pendingExample.text })}</p>
          <div className="lr-exampleDecisionActions">
            <button type="button" className="lr-secondaryBtn" onClick={() => applyExample('insert')}>{t('library.example.insert')}</button>
            <button type="button" className="lr-secondaryBtn" onClick={() => applyExample('replace')}>{t('library.example.replace')}</button>
            <button type="button" className="lr-textBtn" onClick={cancelExample}>{t('library.example.cancel')}</button>
          </div>
        </div>
      )}
    </section>
  )
}
