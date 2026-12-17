import * as Tooltip from '@radix-ui/react-tooltip'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { BookIcon, Icon } from '@/client/components/Icon'
import { LessonWorkspace } from '@/client/components/LessonWorkspace'
import type {
  MainPageProps,
  SessionBindingSource,
  SessionsSnapshot,
} from '@/client/dsh'
import { I18nProvider } from '@/client/i18n/context'
import { createWorkspaceStore, type WorkspaceStore } from '@/client/store/workspace'
import { WorkspaceProvider } from '@/client/store/context'
import type {
  ChatSnapshot,
  ChatStore,
  InputActions,
  InputSnapshot,
  InputStore,
  SnapshotHook,
  Translate,
} from '@/client/types'

export interface LessonReaderProps {
  t: Translate
  useChat?: SnapshotHook<ChatSnapshot>
  useInput?: SnapshotHook<InputSnapshot>
  inputActions?: InputActions
  standalone?: boolean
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
          />
        </Tooltip.Provider>
      </WorkspaceProvider>
    </I18nProvider>
  )
}

export function LessonTitle(props: { t: Translate }) {
  return <span className="lr-tabTitle">{props.t('tab.title')}</span>
}

/** The left-sidebar full-width entry: binds the workspace to the active DSH session. */
export function LearningMainPage(props: MainPageProps) {
  const t = props.t
  const useSessions = props.useSessions ?? useEmptySessions
  const list = useSessions(snapshot => snapshot)
  const [binding, setBinding] = useState<{ sessionId: string; source: SessionBindingSource } | null>(null)
  const [problem, setProblem] = useState<string | null>(null)

  let sessionId = readCurrentSessionId()
  if (sessionId === null) {
    const row = Object.values(list?.byId ?? {}).find(candidate => candidate?.retainedBy?.mainView)
    if (row && typeof row.id === 'string') sessionId = row.id
  }

  useEffect(() => {
    if (sessionId === null) {
      setBinding(null)
      return undefined
    }
    let reference: { release: () => void } | null = null
    try {
      reference = props.api.sessions.retain(sessionId, { source: 'mainView', facets: { conversation: true } })
      const source = props.api.uiSession.bindingSource(reference)
      setBinding({ sessionId, source })
      setProblem(null)
    } catch (error) {
      setBinding(null)
      setProblem(error instanceof Error ? error.message : String(error))
    }
    return () => {
      try {
        reference?.release()
      } catch {
        // Released with the view.
      }
    }
  }, [sessionId, props.api.sessions, props.api.uiSession])

  if (sessionId === null) {
    return <LearningMainNotice title={t('main.loading')} text={t('main.noSessionBody')} />
  }
  if (problem !== null) {
    return <LearningMainNotice error title={t('main.errorTitle')} text={t('main.errorHint')} detail={problem} />
  }
  if (binding === null || binding.sessionId !== sessionId) {
    return <LearningMainNotice title={t('main.loading')} />
  }
  return <ConnectedLessonReader source={binding.source} t={t} />
}

const EMPTY_SESSIONS: SessionsSnapshot = { byId: {} }
const useEmptySessions: SnapshotHook<SessionsSnapshot> = selector => selector(EMPTY_SESSIONS)

function ConnectedLessonReader(props: { source: SessionBindingSource; t: Translate }) {
  const source = props.source
  const snapshot = useSyncExternalStore(
    callback => source.subscribe(callback),
    () => source.getSnapshot(),
    () => source.getSnapshot(),
  )
  const hooks = snapshot?.hooks ?? null
  const actions = snapshot?.props?.inputActions ?? null
  const ready = hooks?.chat !== undefined && hooks?.input !== undefined && actions !== null
  if (!ready) return <LearningMainNotice title={props.t('main.loading')} />
  return (
    <LessonReaderBridge
      t={props.t}
      chat={hooks.chat as ChatStore}
      input={hooks.input as InputStore}
      inputActions={actions}
    />
  )
}

function LessonReaderBridge(props: {
  t: Translate
  chat: ChatStore
  input: InputStore
  inputActions: InputActions
}) {
  const useChat: SnapshotHook<ChatSnapshot> = selector => {
    const snapshot = useSyncExternalStore(
      callback => props.chat.subscribe(callback),
      () => props.chat.getSnapshot(),
      () => props.chat.getSnapshot(),
    )
    return selector(snapshot)
  }
  const useInput: SnapshotHook<InputSnapshot> = selector => {
    const snapshot = useSyncExternalStore(
      callback => props.input.subscribe(callback),
      () => props.input.getSnapshot(),
      () => props.input.getSnapshot(),
    )
    return selector(snapshot)
  }
  return (
    <LessonReader
      t={props.t}
      useChat={useChat}
      useInput={useInput}
      inputActions={props.inputActions}
      standalone
    />
  )
}

function LearningMainNotice(props: { title: string; text?: string; detail?: string; error?: boolean }) {
  return (
    <div className="lr-root lr-root--main lr-mainFallback">
      <div className="lr-mainNotice" role={props.error ? 'alert' : 'status'}>
        <span className="lr-mainNoticeMark">
          {props.error ? <Icon name="close" size={24} /> : <BookIcon size={26} />}
        </span>
        <div className="lr-mainNoticeTitle">{props.title}</div>
        {props.text ? <div className="lr-mainNoticeText">{props.text}</div> : null}
        {props.detail ? <div className="lr-mainNoticeDetail">{props.detail}</div> : null}
      </div>
    </div>
  )
}

function readCurrentSessionId(): string | null {
  try {
    const raw = window.localStorage.getItem('dsh.sessions.current')
    if (raw === null || raw === '') return null
    const parsed: unknown = JSON.parse(raw)
    if (parsed && typeof parsed === 'object' && 'sessionId' in parsed) {
      const value = (parsed as { sessionId?: unknown }).sessionId
      return typeof value === 'string' && value !== '' ? value : null
    }
    return null
  } catch {
    return null
  }
}
