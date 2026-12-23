/** Values shared by client components and lightweight DSH service facades. */

export type Translate = (key: string, params?: Record<string, string | number>) => string

export type ReadingView = 'readme' | 'code' | 'split'
export type ViewMode = 'catalog' | ReadingView
export type LibraryTab = 'all' | 'drafts' | 'generating'

export type SelectionSource = 'readme' | 'code'

/** A selection in the article or code pane, with the geometry of its toolbar. */
export interface TextSelection {
  text: string
  heading: string
  headingId: string
  lineStart: number | null
  lineEnd: number | null
  fileIndex: number | null
  source: SelectionSource
  left: number
  top: number
}

/** Annotation context attached to a follow-up question asked from an annotation card. */
export interface AnnotationContext {
  id: string
  author?: 'robot' | 'user'
  /** Original passage the annotation is anchored to (may be empty for answer-only annotations). */
  quote: string
  /** Full annotation content sent as read-only context (never silently truncated). */
  fullText: string
  heading: string
  headingId: string
  source: SelectionSource
  lineStart: number | null
  lineEnd: number | null
  fileIndex: number | null
  fileId: string | null
  /** Segment selected inside the annotation; omitted when asking about the whole annotation. */
  selectedText?: string
  summary?: string
}

/** Captured source context reused by the tutor composer and citation card. */
export type QuoteSelection = Omit<TextSelection, 'left' | 'top'> & {
  courseId: string
  lessonId: string
  fileId?: string | null
  lessonTitle: string
  lessonNumber: string
  annotation?: AnnotationContext | null
}

export type NoticeTone = 'info' | 'success' | 'error'

export interface Notice {
  message: string
  tone: NoticeTone
}

export interface TutorStopResult {
  ok: boolean
  error?: { message?: string }
}

export type TutorFailurePhase = 'identity' | 'create' | 'insert' | 'submit' | 'stop'

export interface TutorFeedback {
  kind: 'error' | 'pending'
  phase: TutorFailurePhase | 'pending'
  message: string
  recoverable?: boolean
}

/** Viewport-space rectangle of the current text selection (or the visible reading area). */
export interface TutorAnchor {
  left: number
  top: number
  right: number
  bottom: number
  width: number
  height: number
}

export type LoadErrorKind =
  | 'auth'
  | 'route'
  | 'profile'
  | 'filesystem'
  | 'server'
  | 'network'
  | 'parse'
  | 'unknown'

/** A classified library-load failure; message is the technical detail. */
export interface LibraryLoadError {
  kind: LoadErrorKind
  message: string
  status?: number
  code?: string
}

export type LoadState =
  | { status: 'loading' }
  | { status: 'ready'; data: import('@/shared/types').LibrarySnapshot; refreshing: boolean }
  | { status: 'error'; error: LibraryLoadError }

export interface ChatNode {
  kind?: string
  seq?: number
  content?: unknown
  blocks?: unknown
}

export interface ChatSnapshot {
  legacy?: {
    nodes?: ChatNode[] | null
    partial?: { blocks?: unknown } | null
  } | null
}

export interface InputSnapshot {
  phase?: string
  draft?: string
  attachmentIds?: string[] | null
}

export interface QuoteSummary {
  label: string
  title: string
  body: string
  detail?: string
}

export interface InputActions {
  insertQuote: (text: string, summary: QuoteSummary) => boolean
  submit: () => void
}

export type ChatStore = {
  subscribe: (listener: () => void) => () => void
  getSnapshot: () => ChatSnapshot
}

export type InputStore = {
  subscribe: (listener: () => void) => () => void
  getSnapshot: () => InputSnapshot
}

export type SnapshotHook<T> = <Selected>(selector: (snapshot: T) => Selected) => Selected
