/** Minimal facades for the DSH client services this plugin consumes. */
import type { ComponentType, ReactNode } from 'react'
import type { InputActions, InputSnapshot, ChatSnapshot, ChatStore, InputStore, SnapshotHook, Translate, TutorStopResult } from '@/client/types'

/** Minimal live view of the dedicated tutor SessionFace; never the main chat session. */
export interface TutorSessionControl {
  getSnapshot: () => { running?: boolean } | null | undefined
  subscribe: (listener: () => void) => () => void
  cancel?: () => Promise<TutorStopResult>
}

export interface SessionReference {
  release: () => void
  /** Real DSH ClientSessionReference resolves when the retained session is open and ready. */
  ready?: Promise<unknown>
  /** The real retained DSH SessionReference exposes its SessionFace here (running + cancel). */
  binding?: { session?: TutorSessionControl }
}

export interface SessionBindingSnapshot {
  hooks?: {
    chat?: ChatStore
    input?: InputStore
  } | null
  props?: {
    inputActions?: InputActions
  } | null
}

export interface SessionBindingSource {
  subscribe: (listener: () => void) => () => void
  getSnapshot: () => SessionBindingSnapshot
}

export interface SessionsSnapshot {
  byId?: Record<string, {
    id?: string
    retainedBy?: { mainView?: number } | null
  }> | null
}

export interface SessionsService {
  retain: (sessionId: string, spec: { source: string; facets: { conversation: true } }) => SessionReference
  /** Host client service creates an independent ordinary DSH session for a preset. */
  create?: (options: { agentPreset?: string }) => Promise<string>
  /** Rename a session; available on DSH ClientSessions and bound to its instance. */
  rename?: (sessionId: string, title: string) => Promise<unknown>
}

export interface UiSessionService {
  bindingSource: (reference: unknown) => SessionBindingSource
}

export interface MainPageSlotProps {
  useSessions?: SnapshotHook<SessionsSnapshot>
  useChat?: SnapshotHook<ChatSnapshot>
  useInput?: SnapshotHook<InputSnapshot>
  inputActions?: InputActions
}

export interface MainPageProps {
  t: Translate
  api: {
    sessions: SessionsService
    uiSession: UiSessionService
  }
  useSessions?: SnapshotHook<SessionsSnapshot>
}

export interface SidebarRightTabController {
  mounted: {
    getSnapshot: () => string | undefined
    subscribe: (listener: () => void) => () => void
  }
  openTabs: {
    getSnapshot: () => { sessionId: string; tabId: string; kind: string }[]
  }
  active: () => { id: string; kind: string } | null | undefined
  openTab: (kind: string, options?: { replaceTab?: string }) => unknown
  closeIn: (sessionId: string, tabId: string) => void
}

export interface LocaleService {
  register: (namespace: string, dictionaries: { zh: Record<string, string>; en: Record<string, string> }) => () => void
  bind: (namespace: string) => Translate
}

export interface SlotsService {
  inject: (name: string, callback: () => void | (() => void)) => () => void
  register: (options: Record<string, unknown>, component: ComponentType<any>) => () => void
}

export interface SidebarRightTabsService {
  register: (definition: Record<string, unknown>) => () => void
}

export interface ClientContext {
  effect: (callback: () => void | (() => void), label?: string) => () => void
  inject: (dependencies: string[], callback: (ctx: ClientContext) => void) => void
  locale: LocaleService
  slots: SlotsService
  sessions?: SessionsService
  uiSession?: UiSessionService
  sidebarRight?: SidebarRightTabController
  sidebarRightTabs?: SidebarRightTabsService
}

export type SlotComponent = (props: any) => ReactNode
