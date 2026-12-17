import * as Tooltip from '@radix-ui/react-tooltip'
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { LessonWorkspace } from '@/client/components/LessonWorkspace'
import type { MainPageProps, SessionBindingSnapshot, SessionBindingSource, SessionsSnapshot } from '@/client/dsh'
import { I18nProvider } from '@/client/i18n/context'
import { loadDiagnostics } from '@/client/lib/lessons'
import { createWorkspaceStore, type WorkspaceStore } from '@/client/store/workspace'
import { WorkspaceProvider } from '@/client/store/context'
import { LEARNING_TUTOR_PRESET_ID } from '@/shared/constants'
import type { ChatSnapshot, ChatStore, InputActions, InputSnapshot, InputStore, SnapshotHook } from '@/client/types'

export interface LessonReaderProps {
  t: NonNullable<MainPageProps['t']>
  useChat?: SnapshotHook<ChatSnapshot>
  useInput?: SnapshotHook<InputSnapshot>
  inputActions?: InputActions
  /** Lazy creation path used only when the first real question is sent. */
  requestTutorActions?: () => Promise<InputActions>
  standalone?: boolean
  onCourseChange?: (courseId: string | null, title?: string) => void
  tutorIssue?: string | null
}

/** Mounts one independent reader store and the shared tooltip/locale context. */
export function LessonReader(props: LessonReaderProps) {
  const storeRef = useRef<WorkspaceStore | null>(null)
  if (storeRef.current === null) storeRef.current = createWorkspaceStore()
  return (
    <I18nProvider t={props.t}>
      <WorkspaceProvider store={storeRef.current}>
        <Tooltip.Provider delayDuration={450} skipDelayDuration={200}>
          <LessonWorkspace
            useChat={props.useChat}
            useInput={props.useInput}
            inputActions={props.inputActions}
            requestTutorActions={props.requestTutorActions}
            standalone={props.standalone}
            onCourseChange={props.onCourseChange}
            tutorIssue={props.tutorIssue}
          />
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

let diagnosticsPromise: Promise<Awaited<ReturnType<typeof loadDiagnostics>>> | null = null
function diagnostics(): Promise<Awaited<ReturnType<typeof loadDiagnostics>>> {
  if (diagnosticsPromise === null) {
    diagnosticsPromise = loadDiagnostics().catch(error => { diagnosticsPromise = null; throw error })
  }
  return diagnosticsPromise
}

/** Test hook: clear cached diagnostics and cross-mount in-flight creation state. */
export function resetTutorSessionRegistryForTests(): void {
  diagnosticsPromise = null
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
  reference: { release: () => void }
  source: SessionBindingSource
}

class TutorAttachError extends Error {
  readonly code: 'course-switched' | 'binding-timeout' | 'binding-failed'
  constructor(code: TutorAttachError['code'], message: string) { super(message); this.name = 'TutorAttachError'; this.code = code }
}

function actionsFrom(snapshot: SessionBindingSnapshot | undefined): InputActions | null {
  const actions = snapshot?.props?.inputActions
  return snapshot?.hooks?.chat !== undefined && snapshot?.hooks?.input !== undefined && actions !== undefined && actions !== null ? actions : null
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
  requestActions: () => Promise<InputActions>
}

/**
 * Dedicated tutor binding, shared by full-width and right-sidebar entries. It only *attaches* an
 * existing mapped session on course open; a new DSH session is created exclusively by requestActions
 * on the first real send.
 */
function useTutorSession(api: MainPageProps['api'], courseId: string | null, courseTitle: string, list: SessionsSnapshot | null | undefined): TutorRegistration {
  const [profileKey, setProfileKey] = useState<string | null>(null)
  const [binding, setBinding] = useState<TutorBinding | null>(null)
  const [creating, setCreating] = useState(false)
  const [issue, setIssue] = useState<string | null>(null)
  const bindingRef = useRef<TutorBinding | null>(null)
  const activeCourseRef = useRef(courseId)
  activeCourseRef.current = courseId
  const known = list?.byId

  const releaseCurrent = useCallback(() => {
    const current = bindingRef.current
    bindingRef.current = null
    setBinding(null)
    try { current?.reference.release() } catch { /* released */ }
  }, [])

  useEffect(() => {
    let cancelled = false
    diagnostics().then(value => { if (!cancelled) setProfileKey(value.profileKey) }, error => {
      if (!cancelled) setIssue('无法读取 Host 诊断：' + messageOf(error))
    })
    return () => { cancelled = true }
  }, [api.sessions])

  useEffect(() => {
    releaseCurrent()
    setIssue(null)
    return releaseCurrent
  }, [courseId, profileKey, releaseCurrent])

  const attach = useCallback(async (sessionId: string, courseIdAt: string): Promise<TutorBinding> => {
    const current = bindingRef.current
    if (current !== null && current.courseId === courseIdAt && current.sessionId === sessionId) return current
    let reference: { release: () => void }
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
      await waitForActions(source)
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
    setIssue(null)
    return next
  }, [api.sessions, api.uiSession])

  // Restore an existing tutor conversation when its course is reopened. Never create here.
  useEffect(() => {
    if (courseId === null || profileKey === null) return undefined
    const key = tutorMappingKey(profileKey, courseId)
    const entry = readStore()[key]
    if (entry === undefined) return undefined
    if (known !== undefined && !Object.prototype.hasOwnProperty.call(known, entry.sessionId) && !recentlyCreatedSessions.has(entry.sessionId)) {
      const store = readStore(); delete store[key]; writeStore(store)
      return undefined
    }
    let cancelled = false
    void attach(entry.sessionId, courseId).catch(error => {
      if (cancelled || (error instanceof TutorAttachError && error.code === 'course-switched')) return
      // A mapping whose session cannot be bound is stale; forget it so the next real send creates a fresh one.
      const store = readStore()
      if (store[key]?.sessionId === entry.sessionId) { delete store[key]; writeStore(store) }
      recentlyCreatedSessions.delete(entry.sessionId)
      setIssue('无法恢复该课程的学习助教会话：' + messageOf(error))
    })
    return () => { cancelled = true }
  }, [courseId, profileKey, known, attach])

  const requestActions = useCallback(async (): Promise<InputActions> => {
    const targetCourse = courseId
    if (targetCourse === null) throw new Error('请先打开一门课程的讲义或代码，再向助教提问。')
    let diag
    try { diag = await diagnostics() } catch (error) { throw new Error('无法读取 Host 诊断：' + messageOf(error)) }
    const profile = diag.profileKey
    setProfileKey(profile)
    const key = tutorMappingKey(profile, targetCourse)
    const knownNow = known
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

function TutorBoundReader(props: { t: MainPageProps['t']; source: SessionBindingSource | null; onCourseChange: (courseId: string | null, title?: string) => void; tutorIssue: string | null; requestTutorActions: () => Promise<InputActions> }) {
  const source = props.source ?? EMPTY_SOURCE
  const snapshot = useSyncExternalStore(
    callback => source.subscribe(callback),
    () => source.getSnapshot(),
    () => source.getSnapshot(),
  )
  const hooks = snapshot?.hooks ?? null
  const inputActions = snapshot?.props?.inputActions ?? undefined
  const chat = hooks?.chat ?? EMPTY_CHAT_STORE
  const input = hooks?.input ?? EMPTY_INPUT_STORE
  const useChat: SnapshotHook<ChatSnapshot> = selector => {
    const value = useSyncExternalStore(
      callback => chat.subscribe(callback),
      () => chat.getSnapshot(),
      () => chat.getSnapshot(),
    )
    return selector((value ?? EMPTY_CHAT_SNAPSHOT) as ChatSnapshot)
  }
  const useInput: SnapshotHook<InputSnapshot> = selector => {
    const value = useSyncExternalStore(
      callback => input.subscribe(callback),
      () => input.getSnapshot(),
      () => input.getSnapshot(),
    )
    return selector((value ?? EMPTY_INPUT_SNAPSHOT) as InputSnapshot)
  }
  return (
    <>
      {props.tutorIssue === null ? null : <div role="alert" style={{ position: 'fixed', top: 8, right: 8, zIndex: 9999 }} className="lr-draftActionError">{props.tutorIssue}</div>}
      <LessonReader
        t={props.t}
        useChat={useChat}
        useInput={useInput}
        {...(inputActions === undefined ? {} : { inputActions })}
        requestTutorActions={props.requestTutorActions}
        standalone
        onCourseChange={props.onCourseChange}
        tutorIssue={props.tutorIssue}
      />
    </>
  )
}

function TutorWorkspace(props: MainPageProps & { courseList?: SessionsSnapshot | null }) {
  const t = props.t
  const [activeCourseId, setActiveCourseId] = useState<string | null>(null)
  const [activeTitle, setActiveTitle] = useState('')
  const handleCourse = useCallback((courseId: string | null, title?: string) => {
    setActiveCourseId(courseId)
    if (courseId !== null) setActiveTitle(title && title !== '' ? title : courseId)
  }, [])
  const tutor = useTutorSession(props.api, activeCourseId, activeTitle, props.courseList)
  useEffect(() => {
    if (tutor.issue !== null) console.warn('dsh-learning-tutor: dedicated tutor session unavailable', tutor.issue)
  }, [tutor.issue])
  return <TutorBoundReader t={t} source={tutor.binding?.source ?? null} onCourseChange={handleCourse} tutorIssue={tutor.issue} requestTutorActions={tutor.requestActions} />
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
