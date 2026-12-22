import * as Tooltip from '@radix-ui/react-tooltip'
import { Component, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ErrorInfo, type ReactNode } from 'react'
import { LessonWorkspace } from '@/client/components/LessonWorkspace'
import type { MainPageProps, SessionBindingSnapshot, SessionBindingSource, SessionReference, SessionsSnapshot, TutorSessionControl } from '@/client/dsh'
import { I18nProvider } from '@/client/i18n/context'
import { getProfileIdentityState, loadDiagnosticsCached, resetDiagnosticsCache, subscribeProfileIdentity, type ProfileIdentityState } from '@/client/lib/diagnostics-cache'
import { createWorkspaceStore, type WorkspaceStore } from '@/client/store/workspace'
import { WorkspaceProvider } from '@/client/store/context'
import { LEARNING_TUTOR_PRESET_ID } from '@/shared/constants'
import { resetTutorSendRegistryForTests } from '@/client/lib/tutor-send'
import type { ChatSnapshot, ChatStore, InputActions, InputSnapshot, InputStore, SnapshotHook, TutorStopResult } from '@/client/types'

export interface LessonReaderProps {
  t: NonNullable<MainPageProps['t']>
  useChat?: SnapshotHook<ChatSnapshot>
  useInput?: SnapshotHook<InputSnapshot>
  inputActions?: InputActions
  /** Lazy creation path used only when the first real question is sent. */
  requestTutorActions?: () => Promise<InputActions>
  standalone?: boolean
  onCourseChange?: (courseId: string | null, title?: string) => void
  onTutorOpenChange?: (open: boolean) => void
  tutorIssue?: string | null
  /** Hashed profile key; shared tutor send state is isolated per profile + course. */
  profileKey?: string | null
  /** Only the live dedicated tutor session exposes this, and only while it is generating. */
  tutorStop?: () => TutorStopResult | Promise<TutorStopResult> | void
}

/** Keep a render failure inside one lesson pane instead of blanking the pane with no recovery. */
class LessonReaderErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null }

  static getDerivedStateFromError(error: unknown): { error: Error } {
    return { error: error instanceof Error ? error : new Error(String(error)) }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('dsh-learning-tutor: lesson workspace crashed', error, info.componentStack)
  }

  render(): ReactNode {
    if (this.state.error === null) return this.props.children
    const detail = `${this.state.error.message}\n${this.state.error.stack ?? ''}`.trim()
    return (
      <div role="alert" style={{ margin: 24, padding: 20, border: '1px solid #e0c9b3', borderRadius: 12, background: '#fffaf2', color: '#3b2f25', maxHeight: '80vh', overflow: 'auto' }}>
        <div style={{ fontWeight: 700, marginBottom: 8 }}>学习工作台显示异常</div>
        <div style={{ fontSize: 13, marginBottom: 10 }}>这次渲染出错了，内容没有丢。可点击重试；若仍然失败，请把下面的错误信息发给开发者。</div>
        <pre style={{ whiteSpace: 'pre-wrap', fontSize: 12, margin: '0 0 12px' }}>{detail}</pre>
        <button type="button" onClick={() => this.setState({ error: null })}>重试</button>
      </div>
    )
  }
}

/** Mounts one independent reader store and the shared tooltip/locale context. */
export function LessonReader(props: LessonReaderProps) {
  const storeRef = useRef<WorkspaceStore | null>(null)
  if (storeRef.current === null) storeRef.current = createWorkspaceStore()
  return (
    <I18nProvider t={props.t}>
      <WorkspaceProvider store={storeRef.current}>
        <Tooltip.Provider delayDuration={450} skipDelayDuration={200}>
          <LessonReaderErrorBoundary>
            <LessonWorkspace
              useChat={props.useChat}
              useInput={props.useInput}
              inputActions={props.inputActions}
              requestTutorActions={props.requestTutorActions}
              standalone={props.standalone}
              onCourseChange={props.onCourseChange}
              onTutorOpenChange={props.onTutorOpenChange}
              tutorIssue={props.tutorIssue}
              profileKey={props.profileKey}
              tutorStop={props.tutorStop}
            />
          </LessonReaderErrorBoundary>
        </Tooltip.Provider>
      </WorkspaceProvider>
    </I18nProvider>
  )
}

export function LessonTitle(props: { t: MainPageProps['t'] }) {
  return <span className="lr-tabTitle">{props.t('tab.title')}</span>
}

/* ───────────────────────── Dedicated tutor session registry ───────────────────────── */

const TUTOR_STORE_KEY = 'dsh.learning-tutor.tutorSessions.v2'
const VALID_ID = /^[A-Za-z0-9._:-]+$/

interface TutorMapEntry { sessionId: string; title?: string }

function readStore(): Record<string, TutorMapEntry> {
  try {
    const raw = globalThis.localStorage?.getItem(TUTOR_STORE_KEY)
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const sessions = (parsed as { sessions?: unknown }).sessions
    if (sessions === null || typeof sessions !== 'object' || Array.isArray(sessions)) return {}
    const out: Record<string, TutorMapEntry> = {}
    for (const [key, value] of Object.entries(sessions as Record<string, unknown>)) {
      if (!/^[a-f0-9]{12}::[A-Za-z0-9._-]+$/.test(key)) continue
      if (value === null || typeof value !== 'object') continue
      const sessionId = (value as { sessionId?: unknown }).sessionId
      if (typeof sessionId === 'string' && VALID_ID.test(sessionId)) out[key] = { sessionId }
    }
    return out
  } catch {
    return {}
  }
}

function writeStore(store: Record<string, TutorMapEntry>): void {
  try {
    globalThis.localStorage?.setItem(TUTOR_STORE_KEY, JSON.stringify({ version: 2, sessions: store }))
  } catch {
    // Storage may be unavailable; the live binding still works for this mount.
  }
}

export function tutorMappingKey(profileKey: string, courseId: string): string {
  return profileKey + '::' + courseId
}

/** Test hook: clear cached diagnostics and cross-mount in-flight creation state. */
export function resetTutorSessionRegistryForTests(): void {
  resetDiagnosticsCache()
  resetTutorSendRegistryForTests()
  for (const p of inFlightCreations.values()) void p.catch(() => undefined)
  inFlightCreations.clear()
  recentlyCreatedSessions.clear()
}

const inFlightCreations = new Map<string, Promise<string>>()
const recentlyCreatedSessions = new Set<string>()

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Create at most one session per profile+course across all mounted entries/questions. */
export async function ensureTutorSession(api: MainPageProps['api'], key: string, courseTitle: string): Promise<string> {
  const existing = inFlightCreations.get(key)
  if (existing !== undefined) return existing
  if (typeof api.sessions.create !== 'function') throw new Error('DSH session creation is unavailable in this client.')
  const task = (async () => {
    // Must be called as a method: DSH ClientSessions.create relies on its instance state.
    const sessionId = await api.sessions.create!({ agentPreset: LEARNING_TUTOR_PRESET_ID })
    if (typeof sessionId !== 'string' || !VALID_ID.test(sessionId)) throw new Error('DSH returned an invalid tutor session id.')
    recentlyCreatedSessions.add(sessionId)
    const store = readStore()
    store[key] = { sessionId }
    writeStore(store)
    if (typeof api.sessions.rename === 'function') {
      try { await api.sessions.rename(sessionId, `学习助教 · ${courseTitle}`) } catch { /* naming is best-effort; the mapping is already usable */ }
    }
    return sessionId
  })()
  inFlightCreations.set(key, task)
  try {
    return await task
  } finally {
    if (inFlightCreations.get(key) === task) inFlightCreations.delete(key)
  }
}

interface TutorBinding {
  courseId: string
  sessionId: string
  reference: SessionReference
  source: SessionBindingSource
}

class TutorAttachError extends Error {
  readonly code: 'course-switched' | 'binding-timeout' | 'binding-failed'
  constructor(code: TutorAttachError['code'], message: string) { super(message); this.name = 'TutorAttachError'; this.code = code }
}

function actionsFrom(snapshot: SessionBindingSnapshot | undefined): InputActions | null {
  const actions = snapshot?.props?.inputActions
  if (snapshot?.hooks?.chat === undefined || snapshot?.hooks?.input === undefined || actions === undefined || actions === null) return null
  // InputActions are only safe to drive once the retained session has opened and the composer is ready to accept a quote.
  try {
    const input = snapshot.hooks.input.getSnapshot()
    if (input?.phase !== undefined && input.phase !== 'plain') return null
  } catch { return null }
  return actions
}

function waitForActions(source: SessionBindingSource, timeoutMs = 6000): Promise<InputActions> {
  const immediate = actionsFrom(source.getSnapshot())
  if (immediate !== null) return Promise.resolve(immediate)
  return new Promise((resolve, reject) => {
    let settled = false
    let unsubscribe: () => void = () => undefined
    const finish = (fn: () => void) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try { unsubscribe() } catch { /* best effort */ }
      fn()
    }
    const check = () => {
      const actions = actionsFrom(source.getSnapshot())
      if (actions !== null) finish(() => resolve(actions))
    }
    unsubscribe = source.subscribe(check)
    const timer = setTimeout(() => finish(() => reject(new TutorAttachError('binding-timeout', '助教会话绑定超时，请重试。'))), timeoutMs)
    check()
  })
}

interface TutorRegistration {
  binding: TutorBinding | null
  creating: boolean
  issue: string | null
  profileKey: string | null
  restoreExisting: () => void
  requestActions: () => Promise<InputActions>
}

/**
 * Dedicated tutor binding, shared by full-width and right-sidebar entries. It only *attaches* an
 * existing mapped session on course open; a new DSH session is created exclusively by requestActions
 * on the first real send.
 */
function useTutorSession(api: MainPageProps['api'], courseId: string | null, courseTitle: string, list: SessionsSnapshot | null | undefined): TutorRegistration {
  const [identity, setIdentity] = useState<ProfileIdentityState>(() => getProfileIdentityState())
  const [binding, setBinding] = useState<TutorBinding | null>(null)
  const [creating, setCreating] = useState(false)
  const [sessionIssue, setSessionIssue] = useState<string | null>(null)
  const profileKey = identity.profileKey
  const issue = sessionIssue ?? identity.error
  const bindingRef = useRef<TutorBinding | null>(null)
  const attachInFlightRef = useRef<{ key: string; promise: Promise<TutorBinding> } | null>(null)
  const activeCourseRef = useRef(courseId)
  activeCourseRef.current = courseId
  const known = list?.byId
  // Keep the latest list in a ref. Retaining a reference itself publishes a new sessions list snapshot
  // (retainedBy changes); making that snapshot an effect dependency creates a retain -> rerender -> retain loop.
  const knownRef = useRef(known)
  knownRef.current = known

  const releaseCurrent = useCallback(() => {
    const current = bindingRef.current
    bindingRef.current = null
    setBinding(null)
    try { current?.reference.release() } catch { /* released */ }
  }, [])

  useEffect(() => {
    return subscribeProfileIdentity(() => setIdentity(getProfileIdentityState()))
  }, [])

  useEffect(() => {
    void loadDiagnosticsCached().catch(() => undefined)
  }, [api.sessions])

  useEffect(() => {
    releaseCurrent()
    setSessionIssue(null)
    return releaseCurrent
  }, [courseId, profileKey, releaseCurrent])

  const attach = useCallback((sessionId: string, courseIdAt: string): Promise<TutorBinding> => {
    const current = bindingRef.current
    if (current !== null && current.courseId === courseIdAt && current.sessionId === sessionId) return Promise.resolve(current)
    const key = courseIdAt + '::' + sessionId
    const inFlight = attachInFlightRef.current
    if (inFlight !== null && inFlight.key === key) return inFlight.promise
    const task = (async (): Promise<TutorBinding> => {
      let reference: SessionReference
      try {
        reference = api.sessions.retain(sessionId, { source: 'lessonTutor', facets: { conversation: true } })
      } catch (error) {
        throw new TutorAttachError('binding-failed', messageOf(error))
      }
      let source: SessionBindingSource
      try {
        source = api.uiSession.bindingSource(reference)
      } catch (error) {
        try { reference.release() } catch { /* ignore */ }
        throw new TutorAttachError('binding-failed', messageOf(error))
      }
      const switched = () => activeCourseRef.current !== courseIdAt
      if (switched()) { try { reference.release() } catch { /* ignore */ } throw new TutorAttachError('course-switched', '课程已切换') }
      try {
        // `retain` starts opening the session asynchronously. Wait for its real ready promise before touching input actions,
        // otherwise a newly created tutor session can briefly appear bound while its composer is still cold.
        if (reference.ready !== undefined) {
          let timer: ReturnType<typeof setTimeout> | undefined
          try {
            await Promise.race([
              reference.ready,
              new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new TutorAttachError('binding-timeout', '助教会话打开超时，请重试。')), 6000) }),
            ])
          } finally { if (timer !== undefined) clearTimeout(timer) }
        }
        await waitForActions(source, 8000)
      } catch (error) {
        try { reference.release() } catch { /* ignore */ }
        throw error
      }
      if (switched()) { try { reference.release() } catch { /* ignore */ } throw new TutorAttachError('course-switched', '课程已切换') }
      const previous = bindingRef.current
      if (previous !== null) { try { previous.reference.release() } catch { /* ignore */ } }
      const next: TutorBinding = { courseId: courseIdAt, sessionId, reference, source }
      bindingRef.current = next
      setBinding(next)
      setSessionIssue(null)
      return next
    })()
    attachInFlightRef.current = { key, promise: task }
    void task.finally(() => {
      if (attachInFlightRef.current?.promise === task) attachInFlightRef.current = null
    }).catch(() => undefined)
    return task
  }, [api.sessions, api.uiSession])

  // Restore an existing tutor conversation only when the caller asks to open the drawer. Never create here.
  const restoreExisting = useCallback(() => {
    if (courseId === null || profileKey === null) return
    const key = tutorMappingKey(profileKey, courseId)
    const entry = readStore()[key]
    if (entry === undefined) return
    const knownNow = knownRef.current
    if (knownNow !== undefined && !Object.prototype.hasOwnProperty.call(knownNow, entry.sessionId) && !recentlyCreatedSessions.has(entry.sessionId)) {
      const store = readStore(); delete store[key]; writeStore(store)
      return
    }
    void attach(entry.sessionId, courseId).catch(error => {
      if (activeCourseRef.current !== courseId || (error instanceof TutorAttachError && error.code === 'course-switched')) return
      // A mapping whose session cannot be bound is stale; forget it so the next real send creates a fresh one.
      const store = readStore()
      if (store[key]?.sessionId === entry.sessionId) { delete store[key]; writeStore(store) }
      recentlyCreatedSessions.delete(entry.sessionId)
      setSessionIssue('无法恢复该课程的学习助教会话：' + messageOf(error))
    })
    // Deliberately no session-list dependency here: retain() changes retainedBy and republishes the list.
  }, [courseId, profileKey, attach])

  const requestActions = useCallback(async (): Promise<InputActions> => {
    const targetCourse = courseId
    if (targetCourse === null) throw new Error('请先打开一门课程的讲义或代码，再向助教提问。')
    let diag
    try { diag = await loadDiagnosticsCached() } catch (error) { throw new Error('无法读取 Host 诊断：' + messageOf(error)) }
    const profile = diag.profileKey
    const key = tutorMappingKey(profile, targetCourse)
    const knownNow = knownRef.current
    let entry: TutorMapEntry | undefined = readStore()[key]
    if (entry !== undefined && knownNow !== undefined && !Object.prototype.hasOwnProperty.call(knownNow, entry.sessionId) && !recentlyCreatedSessions.has(entry.sessionId)) {
      const store = readStore(); delete store[key]; writeStore(store); entry = undefined
    }
    let sessionId = entry?.sessionId
    if (sessionId === undefined) {
      setCreating(true)
      try {
        sessionId = await ensureTutorSession(api, key, courseTitle)
      } catch (error) {
        throw new Error('创建学习助教会话失败：' + messageOf(error))
      } finally {
        setCreating(false)
      }
    }
    if (activeCourseRef.current !== targetCourse) throw new Error('课程已切换，问题尚未发送；请回到原课程或重新发送。')
    let attached: TutorBinding
    try {
      attached = await attach(sessionId, targetCourse)
    } catch (error) {
      if (error instanceof TutorAttachError && error.code === 'course-switched') throw new Error('课程已切换，问题尚未发送；请重新发送。')
      if (entry !== undefined) {
        // Mapped session no longer attachable: forget and create exactly one replacement for this real send.
        const store = readStore(); if (store[key]?.sessionId === sessionId) { delete store[key]; writeStore(store) }
        recentlyCreatedSessions.delete(sessionId)
        setCreating(true)
        try {
          const replacement = await ensureTutorSession(api, key, courseTitle)
          if (activeCourseRef.current !== targetCourse) throw new Error('课程已切换，问题尚未发送；请重新发送。')
          attached = await attach(replacement, targetCourse)
        } catch (retryError) {
          throw new Error('无法恢复学习助教会话：' + messageOf(retryError))
        } finally { setCreating(false) }
      } else {
        throw error
      }
    }
    const actions = actionsFrom(attached.source.getSnapshot())
    if (actions === null) throw new Error('助教会话尚未就绪，请稍后重试。')
    return actions
  }, [api, courseId, courseTitle, known, attach])

  return {
    binding: binding !== null && binding.courseId === courseId ? binding : null,
    creating,
    issue,
    profileKey,
    restoreExisting,
    requestActions,
  }
}

/* ─────────────────────────────── Shared workspace entry ─────────────────────────────── */

const EMPTY_BINDING: SessionBindingSnapshot = Object.freeze({})
const EMPTY_SOURCE: SessionBindingSource = Object.freeze({ subscribe: () => () => undefined, getSnapshot: () => EMPTY_BINDING })
const EMPTY_CHAT_SNAPSHOT: ChatSnapshot = { legacy: { nodes: [], partial: null } }
const EMPTY_INPUT_SNAPSHOT: InputSnapshot = { phase: 'plain', draft: '', attachmentIds: [] }
const EMPTY_CHAT_STORE: ChatStore = { subscribe: () => () => undefined, getSnapshot: () => EMPTY_CHAT_SNAPSHOT }
const EMPTY_INPUT_STORE: InputStore = { subscribe: () => () => undefined, getSnapshot: () => EMPTY_INPUT_SNAPSHOT }

type ObservableLike<T> = { subscribe: (listener: () => void) => () => void; getSnapshot: () => T | null | undefined }

function makeSelectorHook<T>(source: ObservableLike<T>, fallback: T): SnapshotHook<T> {
  // Mirrors DSH's bindSnapshotSelector: capture subscribe/getSnapshot once per observable so React never
  // resubscribes merely because its parent re-rendered. Re-subscribing DSH conversation targets on every
  // render can trigger their activation path and trap the renderer in an update loop.
  const subscribe = (listener: () => void) => source.subscribe(listener)
  const getSnapshot = () => source.getSnapshot() ?? fallback
  return function useSelector<S>(selector: (value: T) => S): S {
    return selector(useSyncExternalStore(subscribe, getSnapshot, getSnapshot))
  }
}

function TutorBoundReader(props: { t: MainPageProps['t']; source: SessionBindingSource | null; onCourseChange: (courseId: string | null, title?: string) => void; onTutorOpenChange: (open: boolean) => void; tutorIssue: string | null; profileKey: string | null; requestTutorActions: () => Promise<InputActions>; tutorStop?: () => TutorStopResult | Promise<TutorStopResult> | void }) {
  const source = props.source ?? EMPTY_SOURCE
  const subscribeSource = useCallback((callback: () => void) => source.subscribe(callback), [source])
  const getSourceSnapshot = useCallback(() => source.getSnapshot(), [source])
  const snapshot = useSyncExternalStore(subscribeSource, getSourceSnapshot, getSourceSnapshot)
  const hooks = snapshot?.hooks ?? null
  const inputActions = snapshot?.props?.inputActions ?? undefined
  const chat = hooks?.chat ?? EMPTY_CHAT_STORE
  const input = hooks?.input ?? EMPTY_INPUT_STORE
  const useChat = useMemo<SnapshotHook<ChatSnapshot>>(() => makeSelectorHook<ChatSnapshot>(chat, EMPTY_CHAT_SNAPSHOT), [chat])
  const useInput = useMemo<SnapshotHook<InputSnapshot>>(() => makeSelectorHook<InputSnapshot>(input, EMPTY_INPUT_SNAPSHOT), [input])
  return (
    <>
      {props.tutorIssue === null || props.profileKey === null ? null : <div role="alert" style={{ position: 'fixed', top: 8, right: 8, zIndex: 9999 }} className="lr-draftActionError">{props.tutorIssue}</div>}
      <LessonReader
        t={props.t}
        useChat={useChat}
        useInput={useInput}
        {...(inputActions === undefined ? {} : { inputActions })}
        requestTutorActions={props.requestTutorActions}
        standalone
        onCourseChange={props.onCourseChange}
        onTutorOpenChange={props.onTutorOpenChange}
        tutorIssue={props.tutorIssue}
        profileKey={props.profileKey}
        tutorStop={props.tutorStop}
      />
    </>
  )
}

function TutorWorkspace(props: MainPageProps & { courseList?: SessionsSnapshot | null }) {
  const t = props.t
  const [activeCourseId, setActiveCourseId] = useState<string | null>(null)
  const [activeTitle, setActiveTitle] = useState('')
  const tutorOpenRef = useRef(false)
  const handleCourse = useCallback((courseId: string | null, title?: string) => {
    setActiveCourseId(courseId)
    if (courseId !== null) setActiveTitle(title && title !== '' ? title : courseId)
  }, [])
  const tutor = useTutorSession(props.api, activeCourseId, activeTitle, props.courseList)
  const restoreExisting = tutor.restoreExisting
  const restoreExistingRef = useRef(restoreExisting)
  restoreExistingRef.current = restoreExisting
  const handleTutorOpen = useCallback((open: boolean) => {
    const next = open && activeCourseId !== null
    tutorOpenRef.current = next
    if (next) restoreExistingRef.current()
  }, [activeCourseId])
  useEffect(() => {
    tutorOpenRef.current = false
  }, [activeCourseId])
  useEffect(() => {
    if (tutorOpenRef.current) restoreExistingRef.current()
  }, [restoreExisting])
  useEffect(() => {
    if (tutor.issue !== null) console.warn('dsh-learning-tutor: dedicated tutor session unavailable', tutor.issue)
  }, [tutor.issue])
  const tutorSession: TutorSessionControl | undefined = tutor.binding?.reference.binding?.session
  const subscribeTutorSession = useCallback((listener: () => void) => tutorSession?.subscribe(listener) ?? (() => undefined), [tutorSession])
  const getTutorRunning = useCallback(() => tutorSession?.getSnapshot()?.running === true, [tutorSession])
  const tutorRunning = useSyncExternalStore(subscribeTutorSession, getTutorRunning, getTutorRunning)
  const tutorStop = useMemo<(() => Promise<TutorStopResult>) | undefined>(() => {
    if (!tutorRunning || tutorSession?.cancel === undefined) return undefined
    return () => tutorSession.cancel!()
  }, [tutorRunning, tutorSession])
  return <TutorBoundReader t={t} source={tutor.binding?.source ?? null} onCourseChange={handleCourse} onTutorOpenChange={handleTutorOpen} tutorIssue={tutor.issue} profileKey={tutor.profileKey} requestTutorActions={tutor.requestActions} tutorStop={tutorStop} />
}

const EMPTY_SESSIONS: SessionsSnapshot = { byId: {} }
const useEmptySessions: SnapshotHook<SessionsSnapshot> = selector => selector(EMPTY_SESSIONS)

/** Full-width main entry: independent tutor per course, created only on first real send. */
export function LearningMainPage(props: MainPageProps) {
  const useSessions = props.useSessions ?? useEmptySessions
  const list = useSessions(snapshot => snapshot)
  return <TutorWorkspace {...props} courseList={list} />
}

/** Right-sidebar slot entry: reuses the exact same tutor registry/context/send path as the full page. */
export function LearningTutorTab(props: MainPageProps & { useSessions?: SnapshotHook<SessionsSnapshot> }) {
  const useSessions = props.useSessions ?? useEmptySessions
  const list = useSessions(snapshot => snapshot)
  return <TutorWorkspace {...props} courseList={list} />
}
