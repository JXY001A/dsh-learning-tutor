import { useInlineSelection } from '@/client/lib/inline-selection'
import { createPortal } from 'react-dom'
import { ANNOTATE_SELECTION_EVENT, ReadingNotes } from './ReadingNotes'
import { annotationAskContext, type AnnotationAskRequest, type AnnotationIntent } from '@/client/lib/annotation'
import { notifyAnnotationHighlightClear } from '@/client/lib/layout-events'
import { NotesCenter, type NotesContext } from '@/client/components/NotesCenter'
import { loadDiagnosticsCached, retryProfileIdentity } from '@/client/lib/diagnostics-cache'
import { selectionAnchorFromRange } from '@/client/lib/tutor-placement'
import { normalizeSelectionSearch, rangeFromReadableText, readableTextFromRange } from '@/client/lib/selection-text'
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'
import { Icon } from '@/client/components/Icon'
import { Catalog } from '@/client/components/Catalog'
import { CodePanel } from '@/client/components/CodePanel'
import { LessonMarkdown } from '@/client/components/LessonMarkdown'
import { LessonPager } from '@/client/components/LessonPager'
import { SelectionToolbar } from '@/client/components/SelectionToolbar'
import { Toc } from '@/client/components/Toc'
import { Topbar } from '@/client/components/Topbar'
import { OutlineWorkspace } from '@/client/components/OutlineWorkspace'
import { FirstLessonPreview } from '@/client/components/FirstLessonPreview'
import { TutorDrawer } from '@/client/components/TutorDrawer'
import { ErrorState, LoadingState } from '@/client/components/WorkspaceStates'
import { useT } from '@/client/i18n/context'
import { copyText } from '@/client/lib/clipboard'
import { cx } from '@/client/lib/cx'
import { loadLibrary, toLoadError } from '@/client/lib/lessons'
import { createNote } from '@/client/lib/notes'
import { recordReading } from '@/client/lib/reading-record'
import { collectHeadings, tocFromHeadings } from '@/client/lib/markdown'
import {
  HEADING_JUMP_OFFSET,
  HEADING_PROBE_OFFSET,
  clampScrollDestination,
  hasReachedDestination,
  isAtScrollBottom,
  isScrollIntentKey,
  resolveHeadingAtScroll,
  type HeadingPosition,
} from '@/client/lib/chapter-navigation'
import { collectTutorThread, type TutorReference, type TutorThread } from '@/client/lib/tutor'
import { useSharedTutorDraft } from '@/client/lib/tutor-draft'
import { isTypingInFormControl } from '@/client/lib/selection-guard'
import { buildTutorPrompt } from '@/client/lib/tutor-context'
import {
  EMPTY_TUTOR_SEND_STATE,
  acknowledgeTutorSendConfirmation,
  confirmTutorSend,
  createTutorRequestId,
  disposeTutorSendsForOwner,
  failTutorSend,
  getTutorSendState,
  releaseTutorSend,
  reserveTutorSend,
  subscribeTutorSend,
  tutorReceiptMatches,
  tutorSendKey,
  tutorSendRecoverable,
  type TutorSendState,
  type TutorSubmissionSnapshot,
} from '@/client/lib/tutor-send'
import { useWorkspace, useWorkspaceStore } from '@/client/store/context'
import type {
  AnnotationContext,
  ChatSnapshot,
  InputActions,
  InputSnapshot,
  QuoteSelection,
  QuoteSummary,
  ReadingView,
  SnapshotHook,
  TutorFeedback,
  TutorFailurePhase,
  TutorAnchor,
  TutorStopResult,
  ViewMode,
} from '@/client/types'
import type { LessonCodeFile, LibraryLesson, NoteSource } from '@/shared/types'

const ARTICLE_ID_PREFIX = 'lr-h'
interface ManualAnnotationDraft {
  text: string
  heading: string
  lineStart: number | null
  lineEnd: number | null
  fileIndex: number | null
  source: 'readme' | 'code'
}
const EMPTY_INPUT_SNAPSHOT: InputSnapshot = { phase: 'plain', draft: '', attachmentIds: [] }
const EMPTY_CHAT_SNAPSHOT: ChatSnapshot = { legacy: { nodes: [], partial: null } }

const useEmptyInput: SnapshotHook<InputSnapshot> = selector => selector(EMPTY_INPUT_SNAPSHOT)
const useEmptyChat: SnapshotHook<ChatSnapshot> = selector => selector(EMPTY_CHAT_SNAPSHOT)

type SendInfo = Pick<
  QuoteSelection,
  'text' | 'heading' | 'headingId' | 'lineStart' | 'lineEnd' | 'fileIndex' | 'source'
> & Partial<Pick<QuoteSelection, 'courseId' | 'lessonId' | 'fileId' | 'annotation'>>

function selectionInsideNoteSurface(node: Node | null): boolean {
  const element = node === null ? null : node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement
  return element?.closest('.lr-notePopup, .lr-noteSelectionBar, .lr-inlineNote') != null
}

const QUOTE_HIGHLIGHT = 'lr-tutor-quote'
const LOCATE_HIGHLIGHT = 'lr-tutor-locate'
function highlightRegistry(): { set: (name: string, value: unknown) => void; delete: (name: string) => void } | null {
  const api = (globalThis as unknown as { CSS?: { highlights?: { set: (name: string, value: unknown) => void; delete: (name: string) => void } } }).CSS
  return api?.highlights ?? null
}
/** Recreate a DOM Range from an immutable quote snapshot after a view or file switch. */
function rangeFromQuoteText(root: HTMLElement, text: string, source: 'readme' | 'code'): Range | null {
  if (text === '') return null
  for (const container of root.querySelectorAll<HTMLElement>('[data-lr-selectable]')) {
    if ((container.dataset.lrSource === 'code' ? 'code' : 'readme') !== source) continue
    const range = rangeFromReadableText(container, text)
    if (range !== null) return range
  }
  return null
}
function locatedBlock(range: Range | null): HTMLElement | null {
  if (range === null) return null
  const start = range.startContainer
  const element = start.nodeType === Node.ELEMENT_NODE ? (start as Element) : start.parentElement
  return (element?.closest<HTMLElement>('.lr-codeLine, p, li, h1, h2, h3, h4, h5, h6, pre, blockquote, tr, summary') ?? null)
}

/** Flash the source block after an anchor jump, matching the preview's 1.8s blue pulse. */
function flashLocatedTarget(target: HTMLElement | null): void {
  if (target === null) return
  const query = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-reduced-motion: reduce)') : null
  const reduced = query?.matches === true
  try {
    if (typeof target.animate === 'function') {
      target.animate([{ backgroundColor: '#82adff85' }, { backgroundColor: 'transparent' }], { duration: 1800, easing: 'ease-out' })
      return
    }
  } catch { /* fall through to the static fallback */ }
  target.classList.add('lr-locateFlash')
  if (reduced) { window.setTimeout(() => target.classList.remove('lr-locateFlash'), 1800); return }
  window.setTimeout(() => target.classList.remove('lr-locateFlash'), 1800)
}

const TUTOR_RECEIPT_TIMEOUT_MS = 4000
const TUTOR_PENDING_RECOVERY_MS = 12000
function runtimeDuration(name: string, fallback: number): number {
  const value = (globalThis as Record<string, unknown>)[name]
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : fallback
}
const tutorReceiptTimeoutMs = () => runtimeDuration('__DSH_TUTOR_RECEIPT_TIMEOUT_MS__', TUTOR_RECEIPT_TIMEOUT_MS)
const tutorPendingRecoveryMs = () => runtimeDuration('__DSH_TUTOR_PENDING_RECOVERY_MS__', TUTOR_PENDING_RECOVERY_MS)

interface TutorSendRequest {
  courseId: string
  lessonKey: string
  requestId: string
  prompt: string
  summary: QuoteSummary
  submission: TutorSubmissionSnapshot | null
  clearSelection: boolean
}

interface TutorErrorStatus {
  phase: TutorFailurePhase
  message: string
  request?: TutorSendRequest
  snapshot?: { input: string; quote: QuoteSelection | null }
}

function errorReason(error: unknown): string {
  if (error instanceof Error) return error.message.trim()
  return String(error ?? '').trim()
}

let ownerSequence = 0

interface PendingHeadingJump {
  headingId: string
  destination: number
  token: number
  scroller: HTMLDivElement
  cleanup: () => void
}

interface LessonWorkspaceProps {
  useChat?: SnapshotHook<ChatSnapshot>
  useInput?: SnapshotHook<InputSnapshot>
  inputActions?: InputActions
  requestTutorActions?: () => Promise<InputActions>
  standalone?: boolean
  onCourseChange?: (courseId: string | null, title?: string) => void
  onTutorOpenChange?: (open: boolean) => void
  tutorIssue?: string | null
  profileKey?: string | null
  tutorStop?: () => TutorStopResult | Promise<TutorStopResult> | void
}

export function LessonWorkspace(props: LessonWorkspaceProps) {
  const t = useT()
  const store = useWorkspaceStore()
  const useChat = props.useChat ?? useEmptyChat
  const useInput = props.useInput ?? useEmptyInput
  const chatSnapshot = useChat(snapshot => snapshot)
  const inputSnapshot = useInput(snapshot => snapshot)
  const phase = inputSnapshot.phase ?? 'plain'
  const inputDraft = inputSnapshot.draft ?? ''
  const inputAttachments = inputSnapshot.attachmentIds ?? []

  const load = useWorkspace(state => state.load)
  const reloadTick = useWorkspace(state => state.reloadTick)
  const lessonId = useWorkspace(state => state.lessonId)
  const outlineDraftId = useWorkspace(state => state.outlineDraftId)
  const firstPreviewDraftId = useWorkspace(state => state.firstPreviewDraftId)
  const view = useWorkspace(state => state.view)
  const notesOpen = useWorkspace(state => state.notesOpen)
  // aiInput is intentionally not selected here: it changes on every keystroke and the
  // composer (TutorDrawer) owns that high-frequency render. Reading it here re-rendered
  // the whole lesson/transcript tree per character (including the long markdown tree).
  const aiQuote = useWorkspace(state => state.aiQuote)
  const ask = useWorkspace(state => state.ask)
  const notice = useWorkspace(state => state.notice)
  const splitRatio = useWorkspace(state => state.splitRatio)

  const rootRef = useRef<HTMLDivElement>(null)
  const readerScrollRef = useRef<HTMLDivElement>(null)
  const codeScrollRef = useRef<HTMLDivElement>(null)
  const splitRef = useRef<HTMLDivElement>(null)
  const splitDragRef = useRef<{ x: number; ratio: number; width: number } | null>(null)
  const headingJumpSequence = useRef(0)
  const pendingHeadingJump = useRef<PendingHeadingJump | null>(null)
  const scrollPositions = useRef<Record<string, number>>({})
  const submitLock = useRef(false)
  const noteCaptureRef = useRef(false)
  const askRangeRef = useRef<Range | null>(null)
  const selectionCaptureFrameRef = useRef(0)
  const pendingQuoteRangeRef = useRef<Range | null>(null)
  const locateHighlightTimerRef = useRef<number | undefined>(undefined)
  const locateGlowRef = useRef<HTMLDivElement | null>(null)
  const locateScrollCleanupRef = useRef<(() => void) | null>(null)
  const chatSnapshotRef = useRef(chatSnapshot); chatSnapshotRef.current = chatSnapshot
  const fileIndex = useWorkspace(state => state.fileIndex)
  const [tutorSending, setTutorSending] = useState(false)
  const [identityWaiting, setIdentityWaiting] = useState(false)
  const [tutorErrors, setTutorErrors] = useState<Record<string, TutorErrorStatus>>({})
  const [manualAnnotation, setManualAnnotation] = useState<ManualAnnotationDraft | null>(null)
  const [manualAnnotationText, setManualAnnotationText] = useState('')
  const [manualAnnotationError, setManualAnnotationError] = useState('')
  const queuedIdentityRequestRef = useRef<TutorSendRequest | null>(null)
  const startTutorSendRef = useRef<((request: TutorSendRequest) => boolean) | null>(null)
  const activeCourseRef = useRef<string | null>(null)
  const activeLessonRef = useRef<LibraryLesson | null>(null)
  const ownerIdRef = useRef<string | null>(null)
  if (ownerIdRef.current === null) {
    ownerSequence += 1
    ownerIdRef.current = 'tutor-owner-' + ownerSequence
  }
  const ownerId = ownerIdRef.current
  const handledConfirmationRef = useRef<string | null>(null)

  const courses = load.status === 'ready'
    ? [...load.data.courses, ...(load.data.draftCourses ?? [])]
    : []
  const lessons = courses.flatMap(course => course.lessons)
  const lesson = lessonId === null ? null : (lessons.find(item => item.key === lessonId) ?? null)
  activeCourseRef.current = lesson?.courseId ?? null
  activeLessonRef.current = lesson
  const courseLessons = lesson === null ? [] : (courses.find(course => course.id === lesson.courseId)?.lessons ?? [])
  const outlineDraft = load.status === 'ready' && outlineDraftId !== null ? (load.data.drafts ?? []).find(item => item.draftId === outlineDraftId) : undefined
  const firstPreviewDraft = load.status === 'ready' && firstPreviewDraftId !== null ? (load.data.drafts ?? []).find(item => item.draftId === firstPreviewDraftId) : undefined
  const firstPreviewLesson = firstPreviewDraft?.previewLessonKey ? (load.status === 'ready' ? (load.data.draftCourses ?? []).flatMap(course => course.lessons).find(item => item.key === firstPreviewDraft.previewLessonKey) ?? null : null) : null
  const actualView: ViewMode = lesson === null ? 'catalog' : lesson.code.length === 0 && (view === 'code' || view === 'split') ? 'readme' : view
  const isCatalog = actualView === 'catalog'
  const activeCourseIdForTutor = lesson?.courseId ?? null
  const activeTutorError = activeCourseIdForTutor === null ? undefined : tutorErrors[activeCourseIdForTutor]
  const activeLessonKey = lesson?.key ?? null
  const activeCourseId = lesson?.courseId ?? null
  const activeCourseTitle = lesson === null ? '' : (courses.find(course => course.id === lesson.courseId)?.title ?? '')
  const identityRequired = props.profileKey !== undefined
  const sharedProfileKey = props.profileKey !== undefined && props.profileKey !== null && props.profileKey !== '' ? props.profileKey : null
  const sharedSendKey = activeCourseId === null
    ? null
    : identityRequired
      ? (sharedProfileKey === null ? null : tutorSendKey(sharedProfileKey, activeCourseId, ownerId))
      : tutorSendKey(null, activeCourseId, ownerId)
  const subscribeSharedSend = useCallback(
    (listener: () => void) => sharedSendKey === null ? () => undefined : subscribeTutorSend(sharedSendKey, listener),
    [sharedSendKey],
  )
  const getSharedSendSnapshot = useCallback(
    () => sharedSendKey === null ? EMPTY_TUTOR_SEND_STATE : getTutorSendState(sharedSendKey),
    [sharedSendKey],
  )
  const sharedSendState: TutorSendState = useSyncExternalStore(subscribeSharedSend, getSharedSendSnapshot, getSharedSendSnapshot)
  const sharedTutorDraft = useSharedTutorDraft(props.profileKey, lesson?.courseId ?? null, lesson?.key ?? null, store)
  const sharedActive = sharedSendState.active
  const sharedConfirmed = sharedSendState.confirmed
  const pendingRecoverable = sharedActive !== null && tutorSendRecoverable(sharedActive)
  const sharedSending = sharedActive !== null && sharedActive.phase === 'sending'
  const onCourseChange = props.onCourseChange
  const onTutorOpenChange = props.onTutorOpenChange

  useEffect(() => {
    onCourseChange?.(activeCourseId, activeCourseTitle)
  }, [activeCourseId, activeCourseTitle, onCourseChange])

  useEffect(() => {
    const publish = () => onTutorOpenChange?.(store.getState().aiOpen && activeCourseId !== null)
    publish()
    return store.subscribe((state, previous) => {
      if (state.aiOpen !== previous.aiOpen) publish()
    })
  }, [store, onTutorOpenChange, activeCourseId])

  const formalCourse = lesson === null || load.status !== 'ready'
    ? undefined
    : load.data.courses.find(course => course.id === lesson.courseId)
  useInlineSelection(rootRef, aiQuote, actualView)
  const [noteProfile, setNoteProfile] = useState('')
  useEffect(() => {
    if (!lesson) return
    let active = true
    loadDiagnosticsCached().then(d => { if (active) setNoteProfile(d.profileKey) }, () => {})
    return () => { active = false }
  }, [lesson])
  const formalLessonKey = formalCourse === undefined || lesson === null ? '' : lesson.key
  const formalCourseId = formalCourse?.id ?? ''
  const formalCourseTitle = formalCourse?.title ?? ''
  const formalLessonId = lesson?.id ?? ''
  const formalLessonTitle = lesson?.title ?? ''
  const formalLessonNumber = lesson?.number ?? ''
  useEffect(() => {
    if (formalLessonKey === '' || formalCourseId === '') return
    void recordReading({
      courseId: formalCourseId,
      courseTitle: formalCourseTitle,
      lessonId: formalLessonId,
      lessonKey: formalLessonKey,
      lessonTitle: formalLessonTitle,
      lessonNumber: formalLessonNumber,
    })
  }, [formalLessonKey, formalCourseId, formalCourseTitle, formalLessonId, formalLessonTitle, formalLessonNumber])

  const tutorIssue = props.tutorIssue ?? null
  useEffect(() => {
    if (tutorIssue !== null && !(identityRequired && sharedProfileKey === null)) store.getState().showNotice(tutorIssue, 'error')
  }, [tutorIssue, store, identityRequired, sharedProfileKey])

  const toc = useMemo(
    () => (lesson === null ? [] : tocFromHeadings(collectHeadings(lesson.readme, ARTICLE_ID_PREFIX))),
    [lesson],
  )
  const thread = useMemo<TutorThread>(
    () => collectTutorThread(chatSnapshot.legacy?.nodes, chatSnapshot.legacy?.partial),
    [chatSnapshot],
  )

  useEffect(() => {
    const controller = new AbortController()
    store.getState().beginLoad()
    loadLibrary(controller.signal).then(
      data => store.getState().loadSuccess(data),
      (error: unknown) => {
        if (error instanceof Error && error.name === 'AbortError') return
        store.getState().loadFailure(toLoadError(error))
      },
    )
    return () => controller.abort()
  }, [reloadTick, store])

  useEffect(() => {
    if (notice === null) return undefined
    const timer = window.setTimeout(() => store.getState().dismissNotice(notice), 2800)
    return () => window.clearTimeout(timer)
  }, [notice, store])

  const setErrorFor = useCallback((courseId: string, error: TutorErrorStatus | null) => {
    setTutorErrors(prev => {
      if (error === null) {
        if (prev[courseId] === undefined) return prev
        const next = { ...prev }
        delete next[courseId]
        return next
      }
      return { ...prev, [courseId]: error }
    })
  }, [])

  const releasePending = useCallback(() => {
    if (sharedSendKey === null) return
    const entry = getTutorSendState(sharedSendKey).active
    if (entry === null) return
    releaseTutorSend(sharedSendKey, entry.requestId)
  }, [sharedSendKey])

  useEffect(() => {
    setTutorErrors(prev => {
      const kept = Object.entries(prev).filter(([, error]) => error.phase === 'stop')
      if (kept.length === Object.keys(prev).length) return prev
      return Object.fromEntries(kept) as Record<string, TutorErrorStatus>
    })
  }, [activeLessonKey])

  useEffect(() => {
    if (activeCourseIdForTutor === null) return
    const error = tutorErrors[activeCourseIdForTutor]
    if (error === undefined || error.snapshot === undefined) return
    // Only the rare "draft changed after an error" case needs to observe aiInput. Keep it
    // imperative so typing does not subscribe this component to the high-frequency state.
    const snapshot = error.snapshot
    const clearIfDraftChanged = () => {
      const latest = store.getState()
      if (snapshot.input !== latest.aiInput || snapshot.quote !== latest.aiQuote) {
        setErrorFor(activeCourseIdForTutor, null)
      }
    }
    clearIfDraftChanged()
    return store.subscribe((state, previous) => {
      if (state.aiInput === previous.aiInput && state.aiQuote === previous.aiQuote) return
      clearIfDraftChanged()
    })
  }, [store, activeCourseIdForTutor, tutorErrors, setErrorFor])

  useEffect(() => {
    if (props.tutorStop !== undefined) return
    setTutorErrors(prev => {
      const kept = Object.entries(prev).filter(([, error]) => error.phase !== 'stop')
      if (kept.length === Object.keys(prev).length) return prev
      return Object.fromEntries(kept) as Record<string, TutorErrorStatus>
    })
  }, [props.tutorStop])

  useEffect(() => {
    if (sharedSendKey === null || sharedActive === null) return
    if (tutorReceiptMatches(chatSnapshot, sharedActive)) confirmTutorSend(sharedSendKey, sharedActive.requestId)
  }, [sharedSendKey, sharedActive, chatSnapshot])

  useEffect(() => {
    if (sharedSendKey === null || sharedConfirmed === null) return
    if (sharedConfirmed.key !== sharedSendKey || sharedConfirmed.ownerId !== ownerId) return
    if (handledConfirmationRef.current === sharedConfirmed.requestId) return
    handledConfirmationRef.current = sharedConfirmed.requestId
    const latest = store.getState()
    const activeLesson = activeLessonRef.current
    const sameLesson = activeLesson !== null && activeLesson.key === sharedConfirmed.lessonKey && latest.lessonId === sharedConfirmed.lessonKey
    if (sameLesson && sharedConfirmed.submission !== null && latest.aiInput === sharedConfirmed.submission.input && latest.aiQuote === sharedConfirmed.submission.quote) {
      latest.setAiInput('')
      latest.setAiQuote(null)
    }
    if (sameLesson) {
      if (sharedConfirmed.clearSelection) latest.setAsk(null)
      latest.showNotice(t('ask.sent'), 'success')
    }
    acknowledgeTutorSendConfirmation(sharedSendKey, sharedConfirmed.requestId)
  }, [sharedSendKey, sharedConfirmed, ownerId, store, t])

  useEffect(() => () => { disposeTutorSendsForOwner(ownerId) }, [ownerId])

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      const positions = scrollPositions.current
      if (view === 'readme' && readerScrollRef.current !== null) {
        readerScrollRef.current.scrollTop = positions.readme ?? 0
      } else if (view === 'code' && codeScrollRef.current !== null) {
        codeScrollRef.current.scrollTop = positions.code ?? 0
      } else if (view === 'split') {
        if (readerScrollRef.current !== null) readerScrollRef.current.scrollTop = positions.splitLeft ?? 0
        if (codeScrollRef.current !== null) codeScrollRef.current.scrollTop = positions.splitRight ?? 0
      }
    })
    return () => window.cancelAnimationFrame(frame)
  }, [view, lessonId])

  // Narrow plugin panes use an overlay TOC; start each lesson with it collapsed so the body and pager stay reachable.
  useEffect(() => {
    const root = rootRef.current
    const width = root === null ? 0 : root.getBoundingClientRect().width
    if (width > 0 && width <= 760 && !store.getState().tocCollapsed) store.getState().setTocCollapsed(true)
  }, [lessonId, actualView, store])

  const saveScroll = (which: ViewMode) => {
    const positions = scrollPositions.current
    if (which === 'readme' && readerScrollRef.current !== null) positions.readme = readerScrollRef.current.scrollTop
    if (which === 'code' && codeScrollRef.current !== null) positions.code = codeScrollRef.current.scrollTop
    if (which === 'split') {
      if (readerScrollRef.current !== null) positions.splitLeft = readerScrollRef.current.scrollTop
      if (codeScrollRef.current !== null) positions.splitRight = codeScrollRef.current.scrollTop
    }
  }

  const changeView = (next: ReadingView) => {
    const current = store.getState().view
    if (current === next || current === 'catalog') return
    stopPendingHeadingJump()
    saveScroll(current)
    const positions = scrollPositions.current
    if (current === 'readme' && next === 'split' && readerScrollRef.current !== null) {
      positions.splitLeft = readerScrollRef.current.scrollTop
    }
    if (current === 'code' && next === 'split' && codeScrollRef.current !== null) {
      positions.splitRight = codeScrollRef.current.scrollTop
    }
    if (current === 'split' && next === 'readme' && positions.splitLeft !== undefined) {
      positions.readme = positions.splitLeft
    }
    if (current === 'split' && next === 'split') return
    store.getState().changeView(next)
  }

  const openLesson = (id: string) => {
    stopPendingHeadingJump()
    scrollPositions.current = {}
    if (readerScrollRef.current !== null) readerScrollRef.current.scrollTop = 0
    if (codeScrollRef.current !== null) codeScrollRef.current.scrollTop = 0
    store.getState().openLesson(id)
  }

  const showCatalog = () => {
    stopPendingHeadingJump()
    saveScroll(store.getState().view)
    store.getState().showCatalog()
  }

  const stopPendingHeadingJump = () => {
    const pending = pendingHeadingJump.current
    if (pending === null) return
    pendingHeadingJump.current = null
    pending.cleanup()
  }

  const updateHeadingFromScroll = useCallback(() => {
    const scroller = readerScrollRef.current
    if (scroller === null || toc.length === 0) return
    const tocIds = new Set(toc.map(item => item.id))
    const entries: HeadingPosition[] = []
    for (const heading of scroller.querySelectorAll<HTMLElement>('[data-lr-heading]')) {
      if (!tocIds.has(heading.id)) continue
      entries.push({ id: heading.id, top: heading.getBoundingClientRect().top })
    }
    if (entries.length === 0) return
    const probeTop = scroller.getBoundingClientRect().top + HEADING_PROBE_OFFSET
    const atBottom = isAtScrollBottom(scroller.scrollTop, scroller.scrollHeight, scroller.clientHeight)
    store.getState().setActiveHeading(resolveHeadingAtScroll(entries, probeTop, atBottom))
  }, [store, toc])

  const finishHeadingJump = (token: number) => {
    const pending = pendingHeadingJump.current
    if (pending === null || pending.token !== token) return
    pendingHeadingJump.current = null
    pending.cleanup()
    // Trust the requested chapter at the destination. This also covers a bottom
    // chapter that cannot physically reach the normal top reading probe.
    store.getState().setActiveHeading(pending.headingId)
  }

  const interruptHeadingJump = () => {
    const pending = pendingHeadingJump.current
    if (pending === null) return
    const scroller = pending.scroller
    stopPendingHeadingJump()
    // A newer pointer/wheel/key gesture takes ownership from the programmatic scroll:
    // stop the in-flight smooth motion at its current position, then follow the user.
    scroller.scrollTo({ top: scroller.scrollTop, behavior: 'auto' })
    updateHeadingFromScroll()
  }

  const jumpToHeading = (id: string) => {
    const scroller = readerScrollRef.current
    if (scroller === null || !id) return
    const target = document.getElementById(id)
    if (target === null || !scroller.contains(target)) return

    // Repeated activation of the same pending target keeps the one running scroll.
    const currentJump = pendingHeadingJump.current
    if (currentJump !== null && currentJump.scroller === scroller && currentJump.headingId === id) {
      store.getState().setActiveHeading(id)
      return
    }

    // A newer click always replaces the old target, its rAF poll, and its listeners.
    stopPendingHeadingJump()
    const token = headingJumpSequence.current + 1
    headingJumpSequence.current = token
    const reduceMotion = typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const rawTop = target.getBoundingClientRect().top - scroller.getBoundingClientRect().top
      + scroller.scrollTop - HEADING_JUMP_OFFSET
    const destination = clampScrollDestination(rawTop, scroller.scrollHeight - scroller.clientHeight)

    // The clicked chapter becomes active immediately; scroll events are ignored until it arrives.
    store.getState().setActiveHeading(id)

    let frame = 0
    const onWheelOrTouch = () => { interruptHeadingJump() }
    const onPointerDown = (event: PointerEvent) => {
      // The scrollbar itself (not a click inside article content) hands control back to the reader.
      if (event.target === scroller) interruptHeadingJump()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isScrollIntentKey(event.key)) return
      const targetNode = event.target
      if (targetNode instanceof HTMLElement
        && (targetNode.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(targetNode.tagName))) return
      interruptHeadingJump()
    }
    const onScrollEnd = () => {
      const pending = pendingHeadingJump.current
      if (pending === null || pending.token !== token) return
      if (hasReachedDestination(scroller.scrollTop, pending.destination)) finishHeadingJump(token)
      else interruptHeadingJump()
    }
    const cleanup = () => {
      if (frame !== 0) window.cancelAnimationFrame(frame)
      scroller.removeEventListener('wheel', onWheelOrTouch)
      scroller.removeEventListener('touchstart', onWheelOrTouch)
      scroller.removeEventListener('touchmove', onWheelOrTouch)
      scroller.removeEventListener('pointerdown', onPointerDown)
      scroller.removeEventListener('scrollend', onScrollEnd)
      window.removeEventListener('keydown', onKeyDown, true)
    }

    pendingHeadingJump.current = { headingId: id, destination, token, scroller, cleanup }
    scroller.addEventListener('wheel', onWheelOrTouch, { passive: true })
    scroller.addEventListener('touchstart', onWheelOrTouch, { passive: true })
    scroller.addEventListener('touchmove', onWheelOrTouch, { passive: true })
    scroller.addEventListener('pointerdown', onPointerDown, { passive: true })
    scroller.addEventListener('scrollend', onScrollEnd, { passive: true })
    window.addEventListener('keydown', onKeyDown, true)

    // Position-based coordination, not a fixed timer: finish when the real scrollTop
    // reaches the clamped destination. If the browser stops short (user drag/scrollbar),
    // scrollend releases the lock back to real reading-position tracking.
    const checkArrival = () => {
      const pending = pendingHeadingJump.current
      if (pending === null || pending.token !== token) return
      if (hasReachedDestination(scroller.scrollTop, pending.destination)) {
        finishHeadingJump(token)
        return
      }
      frame = window.requestAnimationFrame(checkArrival)
    }
    frame = window.requestAnimationFrame(checkArrival)
    scroller.scrollTo({ top: destination, behavior: reduceMotion ? 'auto' : 'smooth' })
  }

  const jumpToHeadingRef = useRef(jumpToHeading)
  jumpToHeadingRef.current = jumpToHeading
  const stableJumpToHeading = useCallback((id: string) => jumpToHeadingRef.current(id), [])

  // A click or scroll can outlive view/lesson switches; release its listener + rAF scope.
  useEffect(() => () => {
    const pending = pendingHeadingJump.current
    if (pending !== null) {
      pendingHeadingJump.current = null
      pending.cleanup()
    }
  }, [lessonId, actualView])

  // Initialize the active chapter without requiring a prior scroll event.
  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      if (pendingHeadingJump.current === null) updateHeadingFromScroll()
    })
    return () => window.cancelAnimationFrame(frame)
  }, [lessonId, actualView, updateHeadingFromScroll])

  useEffect(() => {
    const registry = highlightRegistry()
    if (registry === null) return undefined
    try { registry.delete(QUOTE_HIGHLIGHT) } catch { /* no stale highlight */ }
    if (aiQuote === null || lesson === null || rootRef.current === null) return undefined
    if (aiQuote.lessonId !== lesson.id || aiQuote.courseId !== lesson.courseId) return undefined
    const pending = pendingQuoteRangeRef.current
    let range: Range | null = null
    try {
      if (pending !== null && !pending.collapsed && rootRef.current.contains(pending.startContainer) && rootRef.current.contains(pending.endContainer)) {
        if (normalizeSelectionSearch(readableTextFromRange(pending)) === normalizeSelectionSearch(aiQuote.text)) range = pending.cloneRange()
      }
    } catch { range = null }
    if (range === null) range = rangeFromQuoteText(rootRef.current, aiQuote.text, aiQuote.source)
    if (range !== null) {
      try { registry.set(QUOTE_HIGHLIGHT, new (globalThis as unknown as { Highlight: new (...ranges: Range[]) => unknown }).Highlight(range)) } catch { /* highlight is visual only */ }
    }
    return () => { try { registry.delete(QUOTE_HIGHLIGHT) } catch { /* removed */ } }
  }, [aiQuote, lesson, actualView, fileIndex])

  useEffect(() => {
    pendingQuoteRangeRef.current = null
  }, [lessonId, actualView, fileIndex])

  const lastQuoteRef = useRef<QuoteSelection | null>(null)
  useEffect(() => {
    if (lastQuoteRef.current?.annotation !== undefined && lastQuoteRef.current.annotation !== null && aiQuote === null) {
      notifyAnnotationHighlightClear()
    }
    lastQuoteRef.current = aiQuote
  }, [aiQuote])

  const onReaderScroll = () => {
    if (store.getState().ask !== null) store.getState().setAsk(null)
    const scroller = readerScrollRef.current
    const pending = pendingHeadingJump.current
    if (scroller !== null && pending !== null && pending.scroller === scroller) {
      if (hasReachedDestination(scroller.scrollTop, pending.destination)) finishHeadingJump(pending.token)
      return
    }
    updateHeadingFromScroll()
  }

  const captureSelection = () => {
    if (typeof window === 'undefined' || typeof window.getSelection !== 'function') return
    const root = rootRef.current
    if (root === null) return
    const selection = window.getSelection()
    if (selection === null || selection.rangeCount === 0 || selection.isCollapsed) {
      store.getState().setAsk(null)
      return
    }
    const range = selection.getRangeAt(0)
    if (selectionInsideNoteSurface(range.startContainer) || selectionInsideNoteSurface(range.endContainer) || selectionInsideNoteSurface(range.commonAncestorContainer)) {
      // Selecting inside an annotation card belongs to its own compact toolbar only.
      store.getState().setAsk(null)
      return
    }
    const anchor = range.commonAncestorContainer
    const startEl = anchor.nodeType === Node.ELEMENT_NODE
      ? (anchor as Element)
      : anchor.parentElement
    if (startEl === null) return
    const container = startEl.closest<HTMLElement>('[data-lr-selectable]')
    if (container === null || !root.contains(container)) {
      store.getState().setAsk(null)
      return
    }
    const source = container.dataset.lrSource === 'code' ? 'code' : 'readme'
    const text = readableTextFromRange(range)
    if (text === '') {
      askRangeRef.current = null
      store.getState().setAsk(null)
      return
    }
    askRangeRef.current = range.cloneRange()
    const startElement = range.startContainer.nodeType === Node.ELEMENT_NODE
      ? (range.startContainer as Element)
      : range.startContainer.parentElement
    let block = startElement?.closest<HTMLElement>('[data-heading]') ?? null
    if (block !== null && !root.contains(block)) block = null
    const heading = block?.dataset.heading ?? ''
    const headingId = block?.dataset.headingId ?? ''
    const lineOf = (node: Node | null): number | null => {
      const element = node === null
        ? null
        : node.nodeType === Node.ELEMENT_NODE
          ? (node as Element)
          : node.parentElement
      const line = element?.closest<HTMLElement>('[data-line]') ?? null
      return line === null ? null : Number(line.dataset.line)
    }
    const lineStart = lineOf(range.startContainer)
    const lineEnd = lineOf(range.endContainer)
    const rect = typeof range.getBoundingClientRect === 'function'
      ? range.getBoundingClientRect()
      : { left: 0, top: 0, width: 0, height: 0 }
    const rootRect = root.getBoundingClientRect()
    const width = rootRect.width || 360
    const halfToolbar = Math.min(168, Math.max(0, (width - 16) / 2))
    const center = Math.max(halfToolbar, Math.min(rect.left - rootRect.left + rect.width / 2, width - halfToolbar))
    const top = Math.max(8, rect.top - rootRect.top - 42)
    store.getState().setAsk({
      text,
      heading,
      headingId,
      lineStart,
      lineEnd,
      left: center,
      top,
      fileIndex: store.getState().fileIndex,
      source,
    })
  }

  // Read the selection on the next frame: mouseup can arrive before the browser collapses the old range.
  // A synchronous capture there would re-show the toolbar for one frame and then selectionchange would close it.
  const scheduleCaptureSelection = () => {
    window.cancelAnimationFrame(selectionCaptureFrameRef.current)
    selectionCaptureFrameRef.current = window.requestAnimationFrame(() => {
      selectionCaptureFrameRef.current = 0
      captureSelection()
    })
  }
  useEffect(() => () => window.cancelAnimationFrame(selectionCaptureFrameRef.current), [])

  const hideAskForPointer = (event: MouseEvent<HTMLDivElement>) => {
    const target = event.target
    if (target instanceof Element && target.closest('[data-lr-ask]') !== null) return
    if (store.getState().ask !== null) store.getState().setAsk(null)
  }

  useEffect(() => {
    const clearAskWithSelection = () => {
      const current = store.getState().ask
      if (current === null) return
      if (isTypingInFormControl()) return
      const selection = window.getSelection()
      if (selection === null || selection.rangeCount === 0 || selection.isCollapsed) { store.getState().setAsk(null); return }
      const range = selection.getRangeAt(0)
      if (selectionInsideNoteSurface(range.startContainer) || selectionInsideNoteSurface(range.endContainer) || selectionInsideNoteSurface(range.commonAncestorContainer)) {
        store.getState().setAsk(null)
        return
      }
      let readable = ''
      try { readable = readableTextFromRange(range) } catch { readable = '' }
      if (readable !== current.text) store.getState().setAsk(null)
    }
    document.addEventListener('selectionchange', clearAskWithSelection)
    return () => document.removeEventListener('selectionchange', clearAskWithSelection)
  }, [])

  const stopTutor = () => {
    const courseId = activeCourseRef.current
    if (courseId === null) return
    const stop = props.tutorStop
    if (stop === undefined) return
    setErrorFor(courseId, null)
    const fail = (reason: string) => {
      const message = reason.trim() !== '' ? t('ai.stopFailed', { message: reason.trim() }) : t('ai.stopFailedUnknown')
      setErrorFor(courseId, { phase: 'stop', message })
    }
    try {
      const value = stop() as TutorStopResult | Promise<TutorStopResult> | undefined
      if (value !== undefined && value !== null && typeof (value as Promise<TutorStopResult>).then === 'function') {
        void Promise.resolve(value).then(outcome => {
          if (outcome !== undefined && outcome !== null && outcome.ok === false) fail(outcome.error?.message ?? '')
        }).catch(error => fail(errorReason(error)))
      } else if (value !== undefined && value !== null && typeof value === 'object' && (value as TutorStopResult).ok === false) {
        fail((value as TutorStopResult).error?.message ?? '')
      }
    } catch (error) {
      fail(errorReason(error))
    }
  }

  const startTutorSend = (request: TutorSendRequest): boolean => {
    if (submitLock.current) return false
    if (identityRequired && sharedSendKey === null) {
      if (!store.getState().aiOpen) store.getState().openTutor()
      if (tutorIssue !== null) {
        setErrorFor(request.courseId, {
          phase: 'identity',
          message: t('ai.identityFailed', { message: tutorIssue }),
          request,
          ...(request.submission === null ? {} : { snapshot: { input: request.submission.input, quote: request.submission.quote } }),
        })
        return true
      }
      queuedIdentityRequestRef.current = request
      submitLock.current = true
      setIdentityWaiting(true)
      return true
    }
    if (sharedSendKey === null || getTutorSendState(sharedSendKey).active !== null) {
      if (!store.getState().aiOpen) store.getState().openTutor()
      return false
    }
    if (activeCourseRef.current !== request.courseId) return false
    const reserved = reserveTutorSend({
      key: sharedSendKey,
      profileKey: sharedProfileKey,
      courseId: request.courseId,
      requestId: request.requestId,
      ownerId,
      lessonKey: request.lessonKey,
      prompt: request.prompt,
      submission: request.submission,
      clearSelection: request.clearSelection,
      ephemeral: !identityRequired,
    }, { receiptTimeoutMs: tutorReceiptTimeoutMs(), pendingRecoveryMs: tutorPendingRecoveryMs() })
    if (reserved === null) {
      if (!store.getState().aiOpen) store.getState().openTutor()
      return false
    }
    const sendKey = reserved.key
    submitLock.current = true
    setTutorSending(true)
    setErrorFor(request.courseId, null)

    const fail = (phase: TutorErrorStatus['phase'], message: string): void => {
      submitLock.current = false
      setTutorSending(false)
      failTutorSend(sendKey, request.requestId)
      setErrorFor(request.courseId, {
        phase,
        message,
        request,
        ...(request.submission === null ? {} : { snapshot: { input: request.submission.input, quote: request.submission.quote } }),
      })
    }
    const stillReserved = (): boolean => {
      const active = getTutorSendState(sendKey).active
      return active !== null && active.requestId === request.requestId
    }
    const dispatch = async (actions: InputActions): Promise<void> => {
      if (activeCourseRef.current !== request.courseId || !stillReserved()) {
        submitLock.current = false
        setTutorSending(false)
        failTutorSend(sendKey, request.requestId)
        return
      }
      let inserted = false
      let insertError = ''
      try { inserted = actions.insertQuote(request.prompt, request.summary) } catch (error) { insertError = errorReason(error) }
      if (!inserted) {
        fail('insert', insertError !== '' ? t('ask.insertFailed', { message: insertError }) : t('ask.failed'))
        return
      }
      if (activeCourseRef.current !== request.courseId || !stillReserved()) {
        submitLock.current = false
        setTutorSending(false)
        failTutorSend(sendKey, request.requestId)
        return
      }
      try { actions.submit() } catch (error) {
        fail('submit', t('ask.submitFailed', { message: errorReason(error) || t('ai.unknownError') }))
        return
      }
      // submit() returning is only an acceptance call; the shared registry confirms only when
      // a native user message carries this exact request id and submitted prompt.
      submitLock.current = false
      setTutorSending(false)
    }
    if (props.inputActions !== undefined) {
      void dispatch(props.inputActions)
      return true
    }
    const requestActions = props.requestTutorActions
    if (requestActions === undefined) {
      fail('create', t('ask.failedReason', { message: t('ai.tutorUnavailable') }))
      return true
    }
    // First real question: keep the user's draft/quote untouched until the dedicated session is created and accepts it.
    void requestActions().then(actions => dispatch(actions)).catch(error => {
      fail('create', t('ask.failedReason', { message: errorReason(error) || t('ai.unknownError') }))
    })
    return true
  }
  startTutorSendRef.current = startTutorSend

  useEffect(() => {
    const queued = queuedIdentityRequestRef.current
    if (queued === null || !identityRequired) return
    if (sharedSendKey === null) {
      if (tutorIssue !== null) {
        queuedIdentityRequestRef.current = null
        submitLock.current = false
        setIdentityWaiting(false)
        setErrorFor(queued.courseId, {
          phase: 'identity',
          message: t('ai.identityFailed', { message: tutorIssue }),
          request: queued,
          ...(queued.submission === null ? {} : { snapshot: { input: queued.submission.input, quote: queued.submission.quote } }),
        })
      }
      return
    }
    queuedIdentityRequestRef.current = null
    submitLock.current = false
    setIdentityWaiting(false)
    startTutorSendRef.current?.(queued)
  }, [identityRequired, sharedSendKey, tutorIssue, t, setErrorFor])

  const retryTutor = () => {
    const courseId = activeCourseRef.current
    if (courseId === null) return
    const error = tutorErrors[courseId]
    if (error === undefined) return
    if (error.phase === 'stop') { stopTutor(); return }
    const request = error.request
    if (request === undefined || submitLock.current) return
    if (error.phase === 'identity') {
      setErrorFor(courseId, null)
      if (identityRequired && sharedSendKey === null) {
        queuedIdentityRequestRef.current = request
        submitLock.current = true
        setIdentityWaiting(true)
        retryProfileIdentity()
      } else {
        startTutorSend(request)
      }
      return
    }
    if (sharedSendKey === null || getTutorSendState(sharedSendKey).active !== null) {
      if (!store.getState().aiOpen) store.getState().openTutor()
      return
    }
    startTutorSend(request)
  }

  const sendAsk = (text: string, heading: string, instruction: string, info: SendInfo | null, clearAiInput = false): boolean => {
    const lessonNow = lesson
    if (lessonNow === null || submitLock.current) return false
    if (sharedSendKey !== null && getTutorSendState(sharedSendKey).active !== null) {
      if (!store.getState().aiOpen) store.getState().openTutor()
      return false
    }
    // A staged quote belongs to the lesson where it was selected, not necessarily the lesson currently displayed.
    const sourceLesson = info?.courseId !== undefined && info?.lessonId !== undefined
      ? lessons.find(item => item.courseId === info.courseId && item.id === info.lessonId)
      : lessonNow
    if (sourceLesson === undefined || (info?.courseId !== undefined && info.courseId !== lessonNow.courseId)) {
      store.getState().showNotice(t('ai.quoteMissing'), 'error')
      return false
    }
    if (phase !== 'plain') {
      store.getState().showNotice(t('ask.busy'), 'error')
      return false
    }
    if (inputDraft.trim() !== '' || inputAttachments.length > 0) {
      store.getState().showNotice(t('ask.draftBusy'), 'error')
      return false
    }
    const state = store.getState()
    const courseNow = courses.find(candidate => candidate.id === lessonNow.courseId)
    const activeHeadingTitle = toc.find(item => item.id === state.activeHeading)?.text ?? ''
    const fileIndexForReference = info?.fileIndex ?? null
    const annotation: AnnotationContext | null = info?.annotation ?? null
    const requestId = createTutorRequestId()
    const reference: TutorReference | null = info === null ? null : (() => {
      const locator: TutorReference = {
        courseId: sourceLesson.courseId, lessonId: sourceLesson.id, source: info.source, headingId: info.headingId,
        fileId: info.source === 'code' ? (info.fileId ?? (fileIndexForReference !== null ? (sourceLesson.code[fileIndexForReference]?.name ?? null) : null)) : null,
        fileIndex: fileIndexForReference, lineStart: info.lineStart, lineEnd: info.lineEnd,
        selectionText: annotation ? (annotation.quote.trim() !== '' ? annotation.quote : text) : text,
      }
      if (annotation === null) return locator
      locator.annotationId = annotation.id
      const selected = annotation.selectedText?.trim() ?? ''
      if (selected !== '' && selected !== locator.selectionText) locator.selectedText = selected
      return locator
    })()
    const promptSelection = annotation !== null ? (annotation.selectedText?.trim() ?? '') : (info === null ? '' : text)
    const promptHeading = annotation?.heading ?? (info === null ? '' : heading)
    let built
    try {
      built = buildTutorPrompt({
        course: { id: sourceLesson.courseId, title: courseNow?.title ?? sourceLesson.courseId, ...(courseNow?.goal ? { goal: courseNow.goal } : {}), ...(courseNow?.learnerBackground ? { background: courseNow.learnerBackground } : {}), ...(courseNow?.technicalContext?.conventions?.length ? { technicalExperience: courseNow.technicalContext.conventions.join('；') } : {}), ...(courseNow?.teachingPreferences?.length ? { teachingPreferences: courseNow.teachingPreferences } : {}) },
        lesson: { id: sourceLesson.id, title: sourceLesson.title, number: sourceLesson.number, readme: sourceLesson.readme, code: sourceLesson.code },
        question: info === null ? text : instruction,
        source: annotation?.source ?? info?.source ?? 'none',
        selectionText: promptSelection,
        heading: promptHeading,
        lineStart: annotation?.lineStart ?? info?.lineStart ?? null,
        lineEnd: annotation?.lineEnd ?? info?.lineEnd ?? null,
        fileIndex: annotation?.fileIndex ?? info?.fileIndex ?? null,
        activeView: actualView === 'catalog' ? 'readme' : actualView,
        activeHeading: promptHeading !== '' ? promptHeading : activeHeadingTitle,
        fileIndexActive: state.fileIndex,
        requestId,
        ...(reference === null ? {} : { reference }),
        ...(annotation === null ? {} : { annotation: { id: annotation.id, ...(annotation.author === undefined ? {} : { author: annotation.author }), fullText: annotation.fullText, quote: annotation.quote } }),
      })
    } catch (error) {
      store.getState().showNotice(error instanceof Error ? error.message : String(error), 'error')
      return false
    }
    const prompt = built.prompt
    const summary: QuoteSummary = {
      label: t('ask.summaryLabel'),
      title: sourceLesson.title,
      body: text,
      ...(promptHeading === '' ? {} : { detail: promptHeading }),
    }
    if (!state.aiOpen) state.openTutor()
    return startTutorSend({
      courseId: lessonNow.courseId,
      lessonKey: lessonNow.key,
      requestId,
      prompt,
      summary,
      submission: clearAiInput ? { input: state.aiInput, quote: state.aiQuote, lessonKey: lessonNow.key } : null,
      clearSelection: true,
    })
  }

  const askTutor = () => {
    const selected = store.getState().ask
    if (selected === null || lesson === null) return
    const info: SendInfo = {
      text: selected.text, heading: selected.heading, headingId: selected.headingId,
      lineStart: selected.lineStart, lineEnd: selected.lineEnd, fileIndex: selected.fileIndex, source: selected.source,
    }
    // Ask only stages the quote. Keep an independent Range before removing the browser selection.
    pendingQuoteRangeRef.current = askRangeRef.current?.cloneRange() ?? null
    const range = pendingQuoteRangeRef.current ?? (() => {
      const selection = window.getSelection()
      return selection !== null && selection.rangeCount > 0 && !selection.isCollapsed ? selection.getRangeAt(0).cloneRange() : null
    })()
    store.getState().setTutorAnchor(selectionAnchorFromRange(range))
    store.getState().setAiQuote({ ...info, courseId: lesson.courseId, lessonId: lesson.id, fileId: info.source === 'code' && info.fileIndex !== null ? (lesson.code[info.fileIndex]?.name ?? null) : null, lessonTitle: lesson.title, lessonNumber: lesson.number })
    store.getState().openTutor()
    store.getState().setAsk(null)
    // Keep the native selection until the composer takes focus.
  }

  const askIntent = (intent: 'explain' | 'example' | 'deeper' | 'codeExplain' | 'codeLines' | 'codeWhy') => {
    const selected = store.getState().ask
    if (selected === null) return
    const info: SendInfo = { text: selected.text, heading: selected.heading, headingId: selected.headingId, lineStart: selected.lineStart, lineEnd: selected.lineEnd, fileIndex: selected.fileIndex, source: selected.source }
    const range = askRangeRef.current ?? (() => {
      const selection = window.getSelection()
      return selection !== null && selection.rangeCount > 0 && !selection.isCollapsed ? selection.getRangeAt(0).cloneRange() : null
    })()
    pendingQuoteRangeRef.current = range?.cloneRange() ?? null
    store.getState().setTutorAnchor(selectionAnchorFromRange(range))
    sendAsk(selected.text, selected.heading, t('ask.intentPrompt.' + intent), info)
  }

  const captureNote = () => {
    const selected = store.getState().ask
    if (selected === null || lesson === null || noteCaptureRef.current) return
    noteCaptureRef.current = true
    const file = selected.source === 'code' && selected.fileIndex !== null ? lesson.code[selected.fileIndex] : undefined
    const source: NoteSource = {
      kind: 'selection',
      sourceType: selected.source,
      quote: selected.text,
      ...(selected.heading !== '' ? { heading: selected.heading } : {}),
      ...(selected.headingId !== '' ? { headingId: selected.headingId } : {}),
      ...(selected.lineStart !== null ? { lineStart: selected.lineStart } : {}),
      ...(selected.lineEnd !== null ? { lineEnd: selected.lineEnd } : {}),
      ...(selected.fileIndex !== null ? { fileIndex: selected.fileIndex } : {}),
      ...(file !== undefined ? { fileName: file.name } : {}),
    }
    const rawTitle = selected.heading.trim() !== ''
      ? selected.heading.trim()
      : (lesson.title.trim() !== '' ? lesson.title.trim() : t('notes.captureDefaultTitle'))
    const titleChars = Array.from(rawTitle)
    const title = titleChars.length > 80 ? titleChars.slice(0, 80).join('') + '…' : rawTitle
    const course = courses.find(item => item.id === lesson.courseId)
    const input = {
      title,
      body: selected.text,
      courseId: lesson.courseId,
      ...(course !== undefined && course.title.trim() !== '' ? { courseTitle: course.title } : {}),
      lessonId: lesson.id,
      lessonTitle: lesson.title,
      source,
    }
    void createNote(input).then(() => {
      store.getState().setAsk(null)
      store.getState().showNotice(t('notes.captured'), 'success')
    }, (error: unknown) => {
      store.getState().showNotice(t('notes.captureFailed', { message: error instanceof Error ? error.message : String(error) }), 'error')
    }).finally(() => {
      noteCaptureRef.current = false
    })
  }

  const closeManualAnnotation = () => {
    setManualAnnotation(null)
    setManualAnnotationText('')
    setManualAnnotationError('')
  }

  const annotateSelection = () => {
    const selected = store.getState().ask
    if (selected === null || lesson === null || selected.source !== 'readme') return
    setManualAnnotation({
      text: selected.text,
      heading: selected.headingId,
      lineStart: selected.lineStart,
      lineEnd: selected.lineEnd,
      fileIndex: selected.fileIndex,
      source: selected.source,
    })
    setManualAnnotationText('')
    setManualAnnotationError('')
    store.getState().setAsk(null)
  }

  const confirmManualAnnotation = () => {
    const draft = manualAnnotation
    if (draft === null) return
    const content = manualAnnotationText.trim()
    if (content === '') { setManualAnnotationError('请填写标注内容'); return }
    const marker = rootRef.current?.querySelector<HTMLElement>('[data-reading-notes]')
    let result = ''
    const detail = {
      text: draft.text,
      heading: draft.heading,
      answer: content,
      lineStart: draft.lineStart,
      lineEnd: draft.lineEnd,
      fileIndex: draft.fileIndex,
      source: draft.source,
      fileId: null,
      done: (message: string) => { result = message },
    }
    const handled = marker?.dispatchEvent(new CustomEvent<typeof detail>(ANNOTATE_SELECTION_EVENT, { cancelable: true, detail })) ?? false
    if (!handled || !result.startsWith('已')) { setManualAnnotationError(result || '请先打开讲义后再标注'); return }
    closeManualAnnotation()
    store.getState().showNotice('已添加我的标注', 'success')
    window.getSelection()?.removeAllRanges()
  }

  const stageAnnotationFollowUp = (request: AnnotationAskRequest): boolean => {
    const lessonNow = lesson
    if (lessonNow === null || request.courseId !== lessonNow.courseId || request.lessonId !== lessonNow.id) {
      store.getState().showNotice('这条标注不属于当前课时，未添加引用。', 'error')
      return false
    }
    const selectedText = request.text.trim()
    const context = annotationAskContext(lessonNow, request.note, selectedText === '' ? undefined : selectedText)
    const quote: QuoteSelection = {
      text: selectedText !== '' ? selectedText : (context.quote.trim() !== '' ? context.quote : context.fullText),
      heading: context.heading,
      headingId: context.headingId,
      lineStart: context.lineStart,
      lineEnd: context.lineEnd,
      fileIndex: context.fileIndex,
      source: context.source,
      courseId: lessonNow.courseId,
      lessonId: lessonNow.id,
      fileId: context.fileId,
      lessonTitle: lessonNow.title,
      lessonNumber: lessonNow.number,
      annotation: context,
    }
    const range = request.range?.cloneRange() ?? null
    pendingQuoteRangeRef.current = range
    store.getState().setTutorAnchor(request.surface ?? request.anchor ?? selectionAnchorFromRange(range))
    store.getState().setAiQuote(quote)
    store.getState().openTutor()
    store.getState().setAsk(null)
    return true
  }

  const sendAnnotationIntent = (request: AnnotationAskRequest & { intent: AnnotationIntent }): boolean => {
    const lessonNow = lesson
    if (lessonNow === null || request.courseId !== lessonNow.courseId || request.lessonId !== lessonNow.id) {
      store.getState().showNotice('这条标注不属于当前课时，未发送。', 'error')
      return false
    }
    const selectedText = request.text.trim()
    if (selectedText === '') return false
    const context = annotationAskContext(lessonNow, request.note, selectedText)
    const info: SendInfo = {
      text: selectedText,
      heading: context.heading,
      headingId: context.headingId,
      lineStart: context.lineStart,
      lineEnd: context.lineEnd,
      fileIndex: context.fileIndex,
      source: context.source,
      courseId: lessonNow.courseId,
      lessonId: lessonNow.id,
      fileId: context.fileId,
      annotation: context,
    }
    const range = request.range?.cloneRange() ?? null
    pendingQuoteRangeRef.current = range
    store.getState().setTutorAnchor(request.surface ?? request.anchor ?? selectionAnchorFromRange(range))
    store.getState().setAsk(null)
    return sendAsk(selectedText, context.heading, t('ask.intentPrompt.' + (request.intent === 'example' ? 'example' : 'explain')), info)
  }

  const askWholeFile = (file: LessonCodeFile, index: number) => {
    const info: SendInfo = {
      text: file.content,
      heading: file.name,
      headingId: '',
      lineStart: 1,
      lineEnd: file.content.split('\n').length,
      fileIndex: index,
      source: 'code',
    }
    store.getState().setTutorAnchor(null)
    sendAsk(file.content, file.name, t('ask.codeInstruction'), info)
  }

  const askMarkdownCode = (code: string, heading: string, headingId: string) => {
    const info: SendInfo = {
      text: code,
      heading,
      headingId,
      lineStart: 1,
      lineEnd: code.split('\n').length,
      fileIndex: null,
      source: 'readme',
    }
    store.getState().setTutorAnchor(null)
    sendAsk(code, heading, t('ask.codeInstruction'), info)
  }
  const askMarkdownCodeRef = useRef(askMarkdownCode)
  askMarkdownCodeRef.current = askMarkdownCode
  const stableAskMarkdownCode = useCallback((code: string, heading: string, headingId: string) => askMarkdownCodeRef.current(code, heading, headingId), [])

  const submitTutorQuestion = () => {
    const state = store.getState()
    const question = state.aiInput.trim()
    if (question === '') return
    if (state.aiQuote !== null) {
      sendAsk(state.aiQuote.text, state.aiQuote.heading, question, state.aiQuote, true)
    } else {
      sendAsk(question, '', '', null, true)
    }
  }

  const paintGlowRange = useCallback((layer: HTMLDivElement | null, range: Range | null, locate = false): boolean => {
    if (layer === null) return false
    layer.replaceChildren()
    if (range === null) return false
    const root = rootRef.current
    if (root === null) return false
    const rootRect = root.getBoundingClientRect()
    const rects = typeof range.getClientRects === 'function'
      ? Array.from(range.getClientRects()).filter(rect => rect.width > 0.5 && rect.height > 0.5)
      : []
    if (rects.length === 0) return false
    for (const rect of rects) {
      const box = document.createElement('div')
      box.className = locate ? 'lr-glowBox is-locate' : 'lr-glowBox'
      box.style.left = Math.round(rect.left - rootRect.left) + 'px'
      box.style.top = Math.round(rect.top - rootRect.top) + 'px'
      box.style.width = Math.round(rect.width) + 'px'
      box.style.height = Math.round(rect.height) + 'px'
      layer.appendChild(box)
    }
    return true
  }, [])

  const clearLocateHighlight = () => {
    locateScrollCleanupRef.current?.()
    locateScrollCleanupRef.current = null
    if (locateHighlightTimerRef.current !== undefined) { window.clearTimeout(locateHighlightTimerRef.current); locateHighlightTimerRef.current = undefined }
    locateGlowRef.current?.replaceChildren()
    try { highlightRegistry()?.delete(LOCATE_HIGHLIGHT) } catch { /* no locate highlight */ }
  }
  const paintLocateRange = (range: Range | null): boolean => {
    if (range === null) return false
    const painted = paintGlowRange(locateGlowRef.current, range, true)
    if (painted) {
      if (locateHighlightTimerRef.current !== undefined) window.clearTimeout(locateHighlightTimerRef.current)
      locateHighlightTimerRef.current = window.setTimeout(() => {
        locateGlowRef.current?.replaceChildren()
        locateHighlightTimerRef.current = undefined
      }, 1800)
      return true
    }
    // Fallback when layout rects are unavailable (e.g. jsdom): precise CSS Highlight.
    const registry = highlightRegistry()
    if (registry === null) return false
    try { registry.set(LOCATE_HIGHLIGHT, new (globalThis as unknown as { Highlight: new (...ranges: Range[]) => unknown }).Highlight(range)) } catch { return false }
    if (locateHighlightTimerRef.current !== undefined) window.clearTimeout(locateHighlightTimerRef.current)
    locateHighlightTimerRef.current = window.setTimeout(() => {
      try { registry.delete(LOCATE_HIGHLIGHT) } catch { /* removed */ }
      locateHighlightTimerRef.current = undefined
    }, 1800)
    return true
  }

  // Start the fade only after the native smooth scroll settles (or after a bounded fallback).
  const paintLocateAfterScroll = (scroller: HTMLElement | null, range: Range | null, fallback: HTMLElement | null) => {
    if (scroller === null) { if (!paintLocateRange(range)) flashLocatedTarget(fallback); return }
    let done = false
    let frame = 0
    let stable = 0
    let moved = false
    let lastTop = scroller.scrollTop
    const startedAt = Date.now()
    const cleanup = () => {
      scroller.removeEventListener('scrollend', onScrollEnd)
      if (frame !== 0) window.cancelAnimationFrame(frame)
    }
    const finish = () => {
      if (done) return
      done = true
      cleanup()
      locateScrollCleanupRef.current = null
      if (!paintLocateRange(range)) flashLocatedTarget(fallback)
    }
    const onScrollEnd = () => finish()
    const cancel = () => { if (done) return; done = true; cleanup() }
    locateScrollCleanupRef.current = cancel
    // Prefer the browser's scrollend; the frame-stability check is only a no-scrollend fallback.
    scroller.addEventListener('scrollend', onScrollEnd, { once: true })
    const tick = () => {
      if (done) return
      const top = scroller.scrollTop
      if (Math.abs(top - lastTop) < 1) stable += 1; else { moved = true; stable = 0 }
      lastTop = top
      const elapsed = Date.now() - startedAt
      if ((!moved && elapsed > 500) || (moved && (stable >= 20 || elapsed > 4000))) { finish(); return }
      frame = window.requestAnimationFrame(tick)
    }
    frame = window.requestAnimationFrame(tick)
  }

  useEffect(() => () => {
    locateScrollCleanupRef.current?.()
    locateScrollCleanupRef.current = null
    if (locateHighlightTimerRef.current !== undefined) window.clearTimeout(locateHighlightTimerRef.current)
    locateGlowRef.current?.replaceChildren()
    try { highlightRegistry()?.delete(LOCATE_HIGHLIGHT) } catch { /* removed */ }
  }, [])

  const locateReference = (reference: TutorReference) => {
    clearLocateHighlight()
    if (lesson === null || reference.courseId !== lesson.courseId) {
      store.getState().showNotice(t('ai.locateMissing'), 'error'); return
    }
    const targetLesson = lessons.find(item => item.courseId === reference.courseId && item.id === reference.lessonId)
    if (targetLesson === undefined) { store.getState().showNotice(t('ai.locateMissing'), 'error'); return }
    if (reference.source === 'code') {
      const index = targetLesson.code.findIndex(file => file.name === reference.fileId)
      if (index < 0 || reference.lineStart === null) { store.getState().showNotice(t('ai.locateMissing'), 'error'); return }
      if (lesson.id !== targetLesson.id) store.getState().openLesson(targetLesson.key, true)
      store.getState().setFileIndex(index)
      store.getState().changeView('code')
      window.setTimeout(() => {
        const line = codeScrollRef.current?.querySelector<HTMLElement>('[data-line="' + String(reference.lineStart) + '"]')
        if (line === null || line === undefined) { store.getState().showNotice(t('ai.locateMissing'), 'error'); return }
        const reduced = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)')?.matches === true
        line.scrollIntoView({ block: 'center', behavior: reduced ? 'auto' : 'smooth' })
        const range = rangeFromQuoteText(rootRef.current ?? document.body, reference.selectionText, 'code')
        paintLocateAfterScroll(codeScrollRef.current, range, line)
      }, 220)
      return
    }
    if (lesson.id !== targetLesson.id) store.getState().openLesson(targetLesson.key, true)
    const state = store.getState()
    if (state.view === 'code' || state.view === 'catalog') store.getState().changeView('readme')
    const headingExists = reference.headingId !== '' && collectHeadings(targetLesson.readme, ARTICLE_ID_PREFIX).some(item => item.id === reference.headingId)
    if (!headingExists) { store.getState().showNotice(t('ai.locateMissing'), 'error'); return }
    window.setTimeout(() => {
      const heading = document.getElementById(reference.headingId)
      if (!heading) { store.getState().showNotice(t('ai.locateMissing'), 'error'); return }
      const root = rootRef.current
      const range = root === null ? null : rangeFromQuoteText(root, reference.selectionText, reference.source)
      const block = locatedBlock(range)
      if (block !== null) {
        const reduced = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)')?.matches === true
        store.getState().setActiveHeading(reference.headingId)
        block.scrollIntoView({ block: 'center', behavior: reduced ? 'auto' : 'smooth' })
        paintLocateAfterScroll(readerScrollRef.current, range, block)
      } else {
        jumpToHeading(reference.headingId)
        flashLocatedTarget(heading)
      }
    }, 220)
  }

  const onCopySelection = async (): Promise<boolean> => {
    const selected = store.getState().ask
    if (selected === null) return false
    const ok = await copyText(selected.text, rootRef.current)
    store.getState().showNotice(ok ? t('code.copied') : t('code.copyFailedRetry'), ok ? 'success' : 'error')
    if (ok) window.setTimeout(() => { if (store.getState().ask === selected) store.getState().setAsk(null) }, 1500)
    return ok
  }

  const onSplitPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault()
    const container = splitRef.current
    if (container === null) return
    splitDragRef.current = {
      x: event.clientX,
      ratio: splitRatio,
      width: container.getBoundingClientRect().width,
    }
    try {
      event.currentTarget.setPointerCapture(event.pointerId)
    } catch {
      // Pointer capture is a progressive enhancement.
    }
  }

  const onSplitPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = splitDragRef.current
    if (drag === null) return
    store.getState().setSplitRatio(drag.ratio + (event.clientX - drag.x) / drag.width)
  }

  const onSplitPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    splitDragRef.current = null
    try {
      event.currentTarget.releasePointerCapture(event.pointerId)
    } catch {
      // The pointer may already have been released.
    }
  }

  const onSplitKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowLeft') {
      event.preventDefault()
      store.getState().setSplitRatio(store.getState().splitRatio - 0.03)
    } else if (event.key === 'ArrowRight') {
      event.preventDefault()
      store.getState().setSplitRatio(store.getState().splitRatio + 0.03)
    }
  }

  const splitDivider = (
    <div
      className="lr-splitDivider"
      role="separator"
      aria-orientation="vertical"
      aria-label={t('split.label')}
      aria-valuemin={28}
      aria-valuemax={72}
      aria-valuenow={Math.round(splitRatio * 100)}
      tabIndex={0}
      onPointerDown={onSplitPointerDown}
      onPointerMove={onSplitPointerMove}
      onPointerUp={onSplitPointerUp}
      onPointerCancel={() => { splitDragRef.current = null }}
      onKeyDown={onSplitKeyDown}
    >
      <span className="lr-splitGrip" />
    </div>
  )

  const resolveTutorAnchor = useCallback((): TutorAnchor | null => {
    const state = store.getState()
    if (state.aiQuote?.annotation != null && state.tutorAnchor !== null) return state.tutorAnchor
    const pending = selectionAnchorFromRange(pendingQuoteRangeRef.current)
    if (pending !== null) return pending
    const root = rootRef.current
    if (root !== null && state.aiQuote !== null) {
      const range = rangeFromQuoteText(root, state.aiQuote.text, state.aiQuote.source)
      const quoteAnchor = selectionAnchorFromRange(range)
      if (quoteAnchor !== null) return quoteAnchor
    }
    return state.tutorAnchor
  }, [store])

  const tutorFeedbacks: TutorFeedback[] = []
  if (sharedActive !== null && sharedActive.phase === 'pending') {
    tutorFeedbacks.push({
      kind: 'pending',
      phase: 'pending',
      message: pendingRecoverable ? t('ask.unconfirmedStale') : t('ask.unconfirmed'),
      recoverable: pendingRecoverable,
    })
  }
  if (activeTutorError !== undefined) {
    tutorFeedbacks.push({ kind: 'error', phase: activeTutorError.phase, message: activeTutorError.message })
  }
  const drawerStop = props.tutorStop === undefined ? undefined : stopTutor
  const drawerBusy = tutorSending || sharedSending || identityWaiting

  let body: ReactNode
  if (load.status === 'loading') {
    body = <LoadingState />
  } else if (load.status === 'error') {
    body = <ErrorState error={load.error} onRetry={() => store.getState().refresh()} />
  } else if (firstPreviewDraftId !== null) {
    body = firstPreviewDraft === undefined ? (
      <div className="lr-outlineMissing"><p>{t('preview.noDraft')}</p><button type="button" className="lr-secondaryBtn" onClick={() => store.getState().closeFirstPreview()}>{t('outline.back')}</button></div>
    ) : (
      <FirstLessonPreview draft={firstPreviewDraft} lesson={firstPreviewLesson} snapshot={load.data} onBackOutline={() => store.getState().openOutline(firstPreviewDraft.draftId)} onBackLibrary={() => store.getState().closeFirstPreview()} />
    )
  } else if (outlineDraftId !== null) {
    body = outlineDraft === undefined ? (
      <div className="lr-outlineMissing"><p>{t('outline.noDraft')}</p><button type="button" className="lr-secondaryBtn" onClick={() => store.getState().closeOutline()}>{t('outline.back')}</button></div>
    ) : (
      <OutlineWorkspace draft={outlineDraft} snapshot={load.data} onBack={() => store.getState().closeOutline()} onOpenPreview={draftId => store.getState().openFirstPreview(draftId)} />
    )
  } else if (isCatalog) {
    body = <Catalog snapshot={load.data} onOpenLesson={openLesson} onOpenOutline={draftId => store.getState().openOutline(draftId)} onOpenPreview={draftId => store.getState().openFirstPreview(draftId)} />
  } else if (lesson !== null && actualView === 'code') {
    body = (
      <div className="lr-workbench">
        <CodePanel
          lesson={lesson}
          variant="full"
          codeScrollRef={codeScrollRef}
          onAskFile={index => {
            const file = lesson.code[index]
            if (file !== undefined) askWholeFile(file, index)
          }}
          onCaptureSelection={scheduleCaptureSelection}
          onCloseSplit={() => changeView('readme')}
        />
      </div>
    )
  } else if (lesson !== null && actualView === 'split') {
    body = (
      <div className="lr-workbench lr-splitWorkbench">
        <Toc headings={toc} onJump={stableJumpToHeading} />
        <div
          className="lr-split"
          ref={splitRef}
          style={{ gridTemplateColumns: `minmax(0, ${splitRatio}fr) 6px minmax(0, ${1 - splitRatio}fr)` }}
        >
          <section className="lr-splitPane lr-splitReader" ref={readerScrollRef} onScroll={onReaderScroll}>
            <article
              className="lr-article"
              data-lr-selectable=""
              data-lr-source="readme"
              onMouseUp={scheduleCaptureSelection}
              onKeyUp={scheduleCaptureSelection}
            >
            <LessonMarkdown
              key={lesson.key}
              markdown={lesson.readme}
              idPrefix={ARTICLE_ID_PREFIX}
              onAskCode={stableAskMarkdownCode}
              onJumpHeading={stableJumpToHeading}
              anchorLabel={t('heading.anchor')}
            />
            {noteProfile && <ReadingNotes key={JSON.stringify([noteProfile,lesson.key])} profile={noteProfile} lesson={lesson} courseTitle={activeCourseTitle} onFollowUp={stageAnnotationFollowUp} onIntent={sendAnnotationIntent} />}
            <LessonPager courseLessons={courseLessons} currentKey={lesson.key} onOpenLesson={openLesson} />
            </article>
          </section>
          {splitDivider}
          <section className="lr-splitPane lr-splitCode">
            <CodePanel
              lesson={lesson}
              variant="split"
              codeScrollRef={codeScrollRef}
              onAskFile={index => {
                const file = lesson.code[index]
                if (file !== undefined) askWholeFile(file, index)
              }}
              onCaptureSelection={scheduleCaptureSelection}
              onCloseSplit={() => changeView('readme')}
            />
          </section>
        </div>
      </div>
    )
  } else if (lesson !== null) {
    body = (
      <div className="lr-workbench">
        <Toc headings={toc} onJump={stableJumpToHeading} />
        <main className="lr-readerMain" ref={readerScrollRef} onScroll={onReaderScroll}>
          <article
            className="lr-article"
            data-lr-selectable=""
            data-lr-source="readme"
            onMouseUp={scheduleCaptureSelection}
            onKeyUp={scheduleCaptureSelection}
          >
            <LessonMarkdown
              key={lesson.key}
              markdown={lesson.readme}
              idPrefix={ARTICLE_ID_PREFIX}
              onAskCode={stableAskMarkdownCode}
              onJumpHeading={stableJumpToHeading}
              anchorLabel={t('heading.anchor')}
            />
            {noteProfile && <ReadingNotes key={JSON.stringify([noteProfile,lesson.key])} profile={noteProfile} lesson={lesson} courseTitle={activeCourseTitle} onFollowUp={stageAnnotationFollowUp} onIntent={sendAnnotationIntent} />}
            <LessonPager courseLessons={courseLessons} currentKey={lesson.key} onOpenLesson={openLesson} />
          </article>
        </main>
      </div>
    )
  } else {
    body = <Catalog snapshot={load.data} onOpenLesson={openLesson} onOpenOutline={draftId => store.getState().openOutline(draftId)} onOpenPreview={draftId => store.getState().openFirstPreview(draftId)} />
  }

  const sourcePath = load.status === 'ready' && typeof load.data.source === 'string' ? load.data.source : ''
  const busy = load.status === 'loading' || (load.status === 'ready' && load.refreshing)
  const actualLesson = lesson
  const tutorOverlay = lesson === null ? null : (
    <div className="lr-tutorOverlayHost" data-lr-tutor-host="">
      <TutorDrawer lesson={lesson} phase={phase} thread={thread} busy={drawerBusy} onSubmit={submitTutorQuestion} onLocate={locateReference} onStop={drawerStop} feedbacks={tutorFeedbacks} onRetry={retryTutor} onReleasePending={releasePending} getAnchor={resolveTutorAnchor} onComposerInput={sharedTutorDraft.markLocalDraftEdit} onComposerCommit={sharedTutorDraft.flushDraft} onComposerOpen={sharedTutorDraft.markComposerOpen} />
    </div>
  )

  return (
    <div
      ref={rootRef}
      className={cx('lr-root', props.standalone === true && 'lr-root--main')}
      onMouseDown={hideAskForPointer}
    >
      {outlineDraftId === null && firstPreviewDraftId === null ? <Topbar
        lessons={courseLessons}
        lesson={actualLesson}
        view={actualView}
        sourcePath={sourcePath}
        busy={busy}
        onRefresh={() => store.getState().refresh()}
        onBackToCatalog={showCatalog}
        onOpenLesson={openLesson}
        onChangeView={changeView}
        onOpenNotes={() => store.getState().openNotes()}
      /> : null}
      {body}
      {tutorOverlay}
      {notesOpen ? (
        <NotesCenter
          context={lesson === null ? null : {
            courseId: lesson.courseId,
            courseTitle: activeCourseTitle,
            lessonId: lesson.id,
            lessonTitle: lesson.title,
          } satisfies NotesContext}
          onClose={() => store.getState().closeNotes()}
        />
      ) : null}
      <div ref={locateGlowRef} className="lr-glowLayer" aria-hidden="true" />
      <SelectionToolbar ask={ask} onAsk={askTutor} onIntent={askIntent} onCopy={onCopySelection} onSaveNote={captureNote} {...(ask?.source === 'readme' ? { onAnnotate: annotateSelection } : {})} />
      {notice === null ? null : (
        <div className={cx('lr-notice', notice.tone === 'error' && 'is-error')} role="status">
          {notice.message}
        </div>
      )}
      {manualAnnotation !== null && typeof document !== 'undefined' ? createPortal(
        <div className="lr-manualNoteBackdrop" onMouseDown={event => { if (event.target === event.currentTarget) closeManualAnnotation() }}>
          <div className="lr-manualNoteDialog" role="dialog" aria-modal="true" aria-label="添加标注" onMouseDown={event => event.stopPropagation()}>
            <div className="lr-popupTop">
              <strong>添加标注</strong>
              <button type="button" aria-label="关闭标注输入" onClick={closeManualAnnotation}><Icon name="close" size={17} /></button>
            </div>
            <div className="lr-noteTop"><span>{manualAnnotation.text}</span></div>
            <label className="lr-manualNoteField">
              <span>标注内容</span>
              <textarea
                aria-label="标注内容"
                autoFocus
                rows={4}
                placeholder="写下你的理解或备注"
                value={manualAnnotationText}
                onChange={event => { setManualAnnotationText(event.target.value); setManualAnnotationError('') }}
                onKeyDown={event => {
                  if (event.nativeEvent.isComposing) return
                  if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeManualAnnotation() }
                  else if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') { event.preventDefault(); confirmManualAnnotation() }
                }}
              />
            </label>
            {manualAnnotationError === '' ? null : <p className="lr-manualNoteError" role="alert">{manualAnnotationError}</p>}
            <div className="lr-manualNoteActions">
              <button type="button" onClick={closeManualAnnotation}>取消</button>
              <button type="button" className="lr-manualNoteConfirm" disabled={manualAnnotationText.trim() === ''} onClick={confirmManualAnnotation}>确定</button>
            </div>
          </div>
        </div>, rootRef.current ?? document.body) : null}
    </div>
  )
}
