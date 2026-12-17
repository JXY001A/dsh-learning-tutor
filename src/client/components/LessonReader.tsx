import * as Tooltip from '@radix-ui/react-tooltip'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { LessonWorkspace } from '@/client/components/LessonWorkspace'
import type { MainPageProps, SessionBindingSnapshot, SessionBindingSource, SessionsSnapshot } from '@/client/dsh'
import { I18nProvider } from '@/client/i18n/context'
import { createWorkspaceStore, type WorkspaceStore } from '@/client/store/workspace'
import { WorkspaceProvider } from '@/client/store/context'
import { LEARNING_TUTOR_PRESET_ID } from '@/shared/constants'
import type { ChatSnapshot, ChatStore, InputActions, InputSnapshot, InputStore, SnapshotHook } from '@/client/types'

export interface LessonReaderProps {
  t: NonNullable<MainPageProps['t']>
  useChat?: SnapshotHook<ChatSnapshot>
  useInput?: SnapshotHook<InputSnapshot>
  inputActions?: InputActions
  standalone?: boolean
  onCourseChange?: (courseId: string | null) => void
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

const TUTOR_SESSIONS_KEY = 'dsh.learning-tutor.tutorSessions.v1'
/** Sessions just created by this mount may not appear in the catalog snapshot yet; never mistake that for deletion. */
const recentlyCreatedTutorSessions = new Map<string, string>()

function readTutorSessions(): Record<string, string> {
  try {
    const raw = globalThis.localStorage?.getItem(TUTOR_SESSIONS_KEY)
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out: Record<string, string> = {}
    for (const [courseId, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === 'string' && /^[A-Za-z0-9._-]+$/.test(courseId) && /^[A-Za-z0-9._:-]+$/.test(value)) out[courseId] = value
    }
    return out
  } catch {
    return {}
  }
}

function writeTutorSessions(map: Record<string, string>): void {
  try {
    globalThis.localStorage?.setItem(TUTOR_SESSIONS_KEY, JSON.stringify(map))
  } catch {
    // Storage may be unavailable or full; the live binding still works for this mount.
  }
}

interface TutorBinding {
  courseId: string
  sessionId: string
  source: SessionBindingSource
}

/**
 * One independent DSH learning-assistant session per course. The session is created lazily only
 * after a lesson is opened; the mapping is persisted so revisits reuse the same teaching context.
 * The binding is released on unmount/course switch, never the session itself.
 */
function useTutorBinding(api: MainPageProps['api'], courseId: string | null, list: SessionsSnapshot | null | undefined): { source: SessionBindingSource | null; issue: string | null } {
  const [binding, setBinding] = useState<TutorBinding | null>(null)
  const [issue, setIssue] = useState<string | null>(null)
  const known = list?.byId
  const mappedSessionId = courseId === null ? undefined : readTutorSessions()[courseId]
  const mappedPresent = mappedSessionId === undefined ? false : known === null || known === undefined ? false : Object.prototype.hasOwnProperty.call(known, mappedSessionId)
  const mappedMissing = mappedSessionId !== undefined && known !== null && known !== undefined && !mappedPresent && recentlyCreatedTutorSessions.get(courseId ?? '') !== mappedSessionId

  useEffect(() => {
    if (courseId === null) {
      setBinding(null)
      setIssue(null)
      return undefined
    }
    let cancelled = false
    let reference: { release: () => void } | null = null
    const attach = (sessionId: string) => {
      try {
        reference = api.sessions.retain(sessionId, { source: 'lessonTutor', facets: { conversation: true } })
        const source = api.uiSession.bindingSource(reference)
        if (cancelled) {
          reference.release()
          return
        }
        setBinding({ courseId, sessionId, source })
        setIssue(null)
      } catch (error) {
        if (!cancelled) setIssue(error instanceof Error ? error.message : String(error))
      }
    }
    const map = readTutorSessions()
    const existing = map[courseId]
    if (existing !== undefined && !mappedMissing) {
      // If the session list has not arrived yet, wait for it to avoid mistaking loading for deletion.
      if (known === null || known === undefined) {
        if (known === undefined) attach(existing)
        return () => { cancelled = true; try { reference?.release() } catch { /* released */ } }
      }
      attach(existing)
      return () => {
        cancelled = true
        try { reference?.release() } catch { /* released */ }
      }
    }
    if (mappedMissing) delete map[courseId]
    if (typeof api.sessions.create !== 'function') {
      setIssue('DSH session creation is unavailable in this client.')
      return undefined
    }
    setBinding(null)
    // Call as a method: DSH ClientSessions.create relies on its instance state.
    void api.sessions.create({ agentPreset: LEARNING_TUTOR_PRESET_ID }).then(sessionId => {
      // Persist even if the user has navigated away so a created blank session is reused later, never orphaned.
      const latest = readTutorSessions()
      latest[courseId] = sessionId
      writeTutorSessions(latest)
      recentlyCreatedTutorSessions.set(courseId, sessionId)
      if (!cancelled) attach(sessionId)
    }, error => {
      if (!cancelled) setIssue(error instanceof Error ? error.message : String(error))
    })
    return () => {
      cancelled = true
      try { reference?.release() } catch { /* released */ }
    }
  }, [courseId, mappedMissing, known, api.sessions, api.uiSession])

  return { source: binding !== null && binding.courseId === courseId ? binding.source : null, issue }
}

const EMPTY_BINDING: SessionBindingSnapshot = Object.freeze({})
const EMPTY_SOURCE: SessionBindingSource = Object.freeze({
  subscribe: () => () => undefined,
  getSnapshot: () => EMPTY_BINDING,
})

const EMPTY_CHAT_SNAPSHOT: ChatSnapshot = { legacy: { nodes: [], partial: null } }
const EMPTY_INPUT_SNAPSHOT: InputSnapshot = { phase: 'plain', draft: '', attachmentIds: [] }
const EMPTY_CHAT_STORE: ChatStore = { subscribe: () => () => undefined, getSnapshot: () => EMPTY_CHAT_SNAPSHOT }
const EMPTY_INPUT_STORE: InputStore = { subscribe: () => () => undefined, getSnapshot: () => EMPTY_INPUT_SNAPSHOT }

function TutorBoundReader(props: { t: MainPageProps['t']; source: SessionBindingSource | null; onCourseChange: (courseId: string | null) => void; tutorIssue: string | null }) {
  const source = props.source ?? EMPTY_SOURCE
  const snapshot = useSyncExternalStore(
    callback => source.subscribe(callback),
    () => source.getSnapshot(),
    () => source.getSnapshot(),
  )
  const hooks = snapshot?.hooks ?? null
  const inputActions = snapshot?.props?.inputActions ?? undefined
  // Always provide hook-shaped snapshots so hook order stays stable while a tutor session is created/attached.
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
      <LessonReader t={props.t} useChat={useChat} useInput={useInput} {...(inputActions === undefined ? {} : { inputActions })} standalone onCourseChange={props.onCourseChange} tutorIssue={props.tutorIssue} />
    </>
  )
}

/**
 * Full-width learning workspace. The user's selected DSH main session is never used as tutor history:
 * each opened course is bound to its own dedicated learning-assistant session.
 */
export function LearningMainPage(props: MainPageProps) {
  const t = props.t
  const useSessions = props.useSessions ?? useEmptySessions
  const list = useSessions(snapshot => snapshot)
  const [activeCourseId, setActiveCourseId] = useState<string | null>(null)
  const tutor = useTutorBinding(props.api, activeCourseId, list)
  useEffect(() => {
    if (tutor.issue !== null) console.warn('dsh-learning-tutor: dedicated tutor session unavailable', tutor.issue)
  }, [tutor.issue])
  return <TutorBoundReader t={t} source={tutor.source} onCourseChange={setActiveCourseId} tutorIssue={tutor.issue} />
}

const EMPTY_SESSIONS: SessionsSnapshot = { byId: {} }
const useEmptySessions: SnapshotHook<SessionsSnapshot> = selector => selector(EMPTY_SESSIONS)
