import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'
import { Catalog } from '@/client/components/Catalog'
import { CodePanel } from '@/client/components/CodePanel'
import { LessonMarkdown } from '@/client/components/LessonMarkdown'
import { SelectionToolbar } from '@/client/components/SelectionToolbar'
import { Toc } from '@/client/components/Toc'
import { Topbar } from '@/client/components/Topbar'
import { TutorDrawer } from '@/client/components/TutorDrawer'
import { ErrorState, LoadingState } from '@/client/components/WorkspaceStates'
import { useT } from '@/client/i18n/context'
import { copyText } from '@/client/lib/clipboard'
import { cx } from '@/client/lib/cx'
import { loadLibrary, toLoadError } from '@/client/lib/lessons'
import { collectHeadings, tocFromHeadings } from '@/client/lib/markdown'
import { collectTutorThread, type TutorThread } from '@/client/lib/tutor'
import { buildTutorPrompt } from '@/client/lib/tutor-context'
import { useWorkspace, useWorkspaceStore } from '@/client/store/context'
import type {
  ChatSnapshot,
  InputActions,
  InputSnapshot,
  QuoteSelection,
  ReadingView,
  SnapshotHook,
  ViewMode,
} from '@/client/types'
import type { LessonCodeFile } from '@/shared/types'

const ARTICLE_ID_PREFIX = 'lr-h'
const EMPTY_INPUT_SNAPSHOT: InputSnapshot = { phase: 'plain', draft: '', attachmentIds: [] }
const EMPTY_CHAT_SNAPSHOT: ChatSnapshot = { legacy: { nodes: [], partial: null } }

const useEmptyInput: SnapshotHook<InputSnapshot> = selector => selector(EMPTY_INPUT_SNAPSHOT)
const useEmptyChat: SnapshotHook<ChatSnapshot> = selector => selector(EMPTY_CHAT_SNAPSHOT)

type SendInfo = Pick<
  QuoteSelection,
  'text' | 'heading' | 'headingId' | 'lineStart' | 'lineEnd' | 'fileIndex' | 'source'
>

interface LessonWorkspaceProps {
  useChat?: SnapshotHook<ChatSnapshot>
  useInput?: SnapshotHook<InputSnapshot>
  inputActions?: InputActions
  requestTutorActions?: () => Promise<InputActions>
  standalone?: boolean
  onCourseChange?: (courseId: string | null, title?: string) => void
  onTutorOpenChange?: (open: boolean) => void
  tutorIssue?: string | null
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
  const view = useWorkspace(state => state.view)
  const aiOpen = useWorkspace(state => state.aiOpen)
  const ask = useWorkspace(state => state.ask)
  const notice = useWorkspace(state => state.notice)
  const splitRatio = useWorkspace(state => state.splitRatio)

  const rootRef = useRef<HTMLDivElement>(null)
  const readerScrollRef = useRef<HTMLDivElement>(null)
  const codeScrollRef = useRef<HTMLDivElement>(null)
  const splitRef = useRef<HTMLDivElement>(null)
  const splitDragRef = useRef<{ x: number; ratio: number; width: number } | null>(null)
  const scrollPositions = useRef<Record<string, number>>({})
  const submitLock = useRef(false)
  const [tutorSending, setTutorSending] = useState(false)

  const courses = load.status === 'ready'
    ? [...load.data.courses, ...(load.data.draftCourses ?? [])]
    : []
  const lessons = courses.flatMap(course => course.lessons)
  const lesson = lessonId === null ? null : (lessons.find(item => item.key === lessonId) ?? null)
  const courseLessons = lesson === null ? [] : (courses.find(course => course.id === lesson.courseId)?.lessons ?? [])
  const actualView: ViewMode = lesson === null ? 'catalog' : lesson.code.length === 0 && (view === 'code' || view === 'split') ? 'readme' : view
  const isCatalog = actualView === 'catalog'
  const activeCourseId = lesson?.courseId ?? null
  const activeCourseTitle = lesson === null ? '' : (courses.find(course => course.id === lesson.courseId)?.title ?? '')
  const onCourseChange = props.onCourseChange
  const onTutorOpenChange = props.onTutorOpenChange

  useEffect(() => {
    onCourseChange?.(activeCourseId, activeCourseTitle)
  }, [activeCourseId, activeCourseTitle, onCourseChange])

  useEffect(() => {
    onTutorOpenChange?.(aiOpen && activeCourseId !== null)
  }, [aiOpen, activeCourseId, onTutorOpenChange])

  const tutorIssue = props.tutorIssue ?? null
  useEffect(() => {
    if (tutorIssue !== null) store.getState().showNotice(tutorIssue, 'error')
  }, [tutorIssue, store])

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

  useEffect(() => {
    if (phase === 'plain') submitLock.current = false
  }, [phase])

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
    scrollPositions.current = {}
    store.getState().openLesson(id)
  }

  const showCatalog = () => {
    saveScroll(store.getState().view)
    store.getState().showCatalog()
  }

  const jumpToHeading = (id: string) => {
    const scroller = readerScrollRef.current
    if (scroller === null || !id) return
    const target = document.getElementById(id)
    if (target === null || !scroller.contains(target)) return
    const reduce = typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const top = target.getBoundingClientRect().top - scroller.getBoundingClientRect().top
      + scroller.scrollTop - 16
    scroller.scrollTo({ top: Math.max(0, top), behavior: reduce ? 'auto' : 'smooth' })
    store.getState().setActiveHeading(id)
  }

  const updateHeadingFromScroll = () => {
    const scroller = readerScrollRef.current
    if (scroller === null) return
    const headings = scroller.querySelectorAll<HTMLElement>('[data-lr-heading]')
    if (headings.length === 0) return
    let current = ''
    const probe = scroller.getBoundingClientRect().top + 72
    for (const heading of headings) {
      if (heading.getBoundingClientRect().top <= probe) current = heading.id
      else break
    }
    store.getState().setActiveHeading(current)
  }

  const onReaderScroll = () => {
    if (store.getState().ask !== null) store.getState().setAsk(null)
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
    const text = selection.toString().replace(/\r\n?/g, '\n').trim()
    if (text === '') {
      store.getState().setAsk(null)
      return
    }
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
    const center = Math.max(62, Math.min(rect.left - rootRect.left + rect.width / 2, width - 62))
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

  const hideAskForPointer = (event: MouseEvent<HTMLDivElement>) => {
    const target = event.target
    if (target instanceof Element && target.closest('[data-lr-ask]') !== null) return
    if (store.getState().ask !== null) store.getState().setAsk(null)
  }

  const sendAsk = (text: string, heading: string, instruction: string, info: SendInfo | null): boolean => {
    const lessonNow = lesson
    if (lessonNow === null || submitLock.current) return false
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
    let built
    try {
      built = buildTutorPrompt({
        course: { id: lessonNow.courseId, title: courseNow?.title ?? lessonNow.courseId, ...(courseNow?.goal ? { goal: courseNow.goal } : {}) },
        lesson: { id: lessonNow.id, title: lessonNow.title, number: lessonNow.number, readme: lessonNow.readme, code: lessonNow.code },
        question: info === null ? text : instruction,
        source: info?.source ?? 'none',
        selectionText: info === null ? '' : text,
        heading: info === null ? '' : heading,
        lineStart: info?.lineStart ?? null,
        lineEnd: info?.lineEnd ?? null,
        fileIndex: info?.fileIndex ?? null,
        activeView: actualView === 'catalog' ? 'readme' : actualView,
        activeHeading: heading !== '' ? heading : activeHeadingTitle,
        fileIndexActive: state.fileIndex,
      })
    } catch (error) {
      store.getState().showNotice(error instanceof Error ? error.message : String(error), 'error')
      return false
    }
    const prompt = built.prompt
    const summary = {
      label: t('ask.summaryLabel'),
      title: lessonNow.title,
      body: info === null ? text : text,
      ...(heading === '' ? {} : { detail: heading }),
    }
    if (!state.aiOpen) state.openTutor()
    submitLock.current = true
    const dispatch = (actions: InputActions): boolean => {
      let inserted = false
      try { inserted = actions.insertQuote(prompt, summary) } catch { inserted = false }
      if (!inserted) {
        submitLock.current = false
        store.getState().showNotice(t('ask.failed'), 'error')
        return false
      }
      try { actions.submit() } catch {
        submitLock.current = false
        store.getState().showNotice(t('ask.failed'), 'error')
        return false
      }
      if (info !== null) {
        store.getState().setAiQuote({ ...info, lessonTitle: lessonNow.title, lessonNumber: lessonNow.number })
      }
      store.getState().setAiInput('')
      store.getState().setAsk(null)
      store.getState().showNotice(t('ask.sent'), 'success')
      return true
    }
    if (props.inputActions !== undefined) return dispatch(props.inputActions)
    const request = props.requestTutorActions
    if (request === undefined) {
      submitLock.current = false
      store.getState().showNotice(t('ask.failed'), 'error')
      return false
    }
    // First real question: keep the user's draft/quote untouched until the dedicated session is created and accepts it.
    setTutorSending(true)
    void request().then(actions => dispatch(actions)).catch(error => {
      submitLock.current = false
      const message = error instanceof Error ? error.message : String(error)
      store.getState().showNotice(t('ask.failedReason', { message }), 'error')
    }).finally(() => setTutorSending(false))
    return true
  }

  const askTutor = () => {
    const selected = store.getState().ask
    if (selected === null) return
    const info: SendInfo = {
      text: selected.text,
      heading: selected.heading,
      headingId: selected.headingId,
      lineStart: selected.lineStart,
      lineEnd: selected.lineEnd,
      fileIndex: selected.fileIndex,
      source: selected.source,
    }
    sendAsk(selected.text, selected.heading, t('ask.instruction'), info)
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
    sendAsk(code, heading, t('ask.codeInstruction'), info)
  }

  const submitTutorQuestion = () => {
    const state = store.getState()
    const question = state.aiInput.trim()
    if (question === '') return
    if (state.aiQuote !== null) {
      sendAsk(state.aiQuote.text, state.aiQuote.heading, question, state.aiQuote)
    } else {
      sendAsk(question, '', '', null)
    }
  }

  const locateQuote = () => {
    const quote = store.getState().aiQuote
    if (quote === null) return
    if (quote.source === 'code') {
      if (quote.fileIndex !== null && quote.fileIndex !== undefined) store.getState().setFileIndex(quote.fileIndex)
      changeView('code')
      window.setTimeout(() => {
        const scroller = codeScrollRef.current
        if (scroller === null) return
        const line = scroller.querySelector<HTMLElement>(`[data-line="${quote.lineStart ?? 1}"]`)
        line?.scrollIntoView({ block: 'center', behavior: 'smooth' })
      }, 140)
    } else {
      if (store.getState().view === 'catalog') return
      if (store.getState().view !== 'readme' && store.getState().view !== 'split') changeView('readme')
      window.setTimeout(() => jumpToHeading(quote.headingId), 140)
    }
  }

  const onCopySelection = () => {
    const selected = store.getState().ask
    if (selected === null) return
    void copyText(selected.text, rootRef.current).then(ok => {
      store.getState().showNotice(ok ? t('code.copied') : t('code.failed'), ok ? 'success' : 'error')
      store.getState().setAsk(null)
    })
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

  const onSplitKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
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

  let body: ReactNode
  if (load.status === 'loading') {
    body = <LoadingState />
  } else if (load.status === 'error') {
    body = <ErrorState error={load.error} onRetry={() => store.getState().refresh()} />
  } else if (isCatalog) {
    body = <Catalog snapshot={load.data} onOpenLesson={openLesson} />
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
          onCaptureSelection={captureSelection}
          onCloseSplit={() => changeView('readme')}
        />
        <TutorDrawer lesson={lesson} phase={phase} thread={thread} busy={tutorSending} onSubmit={submitTutorQuestion} onLocate={locateQuote} />
      </div>
    )
  } else if (lesson !== null && actualView === 'split') {
    body = (
      <div className="lr-workbench lr-splitWorkbench">
        <Toc headings={toc} onJump={jumpToHeading} />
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
              onMouseUp={captureSelection}
              onKeyUp={captureSelection}
            >
              <LessonMarkdown
                markdown={lesson.readme}
                idPrefix={ARTICLE_ID_PREFIX}
                onAskCode={askMarkdownCode}
                onJumpHeading={jumpToHeading}
                anchorLabel={t('heading.anchor')}
              />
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
              onCaptureSelection={captureSelection}
              onCloseSplit={() => changeView('readme')}
            />
          </section>
        </div>
        <TutorDrawer lesson={lesson} phase={phase} thread={thread} busy={tutorSending} onSubmit={submitTutorQuestion} onLocate={locateQuote} />
      </div>
    )
  } else if (lesson !== null) {
    body = (
      <div className="lr-workbench">
        <Toc headings={toc} onJump={jumpToHeading} />
        <main className="lr-readerMain" ref={readerScrollRef} onScroll={onReaderScroll}>
          <article
            className="lr-article"
            data-lr-selectable=""
            data-lr-source="readme"
            onMouseUp={captureSelection}
            onKeyUp={captureSelection}
          >
            <LessonMarkdown
              markdown={lesson.readme}
              idPrefix={ARTICLE_ID_PREFIX}
              onAskCode={askMarkdownCode}
              onJumpHeading={jumpToHeading}
              anchorLabel={t('heading.anchor')}
            />
          </article>
        </main>
        <TutorDrawer lesson={lesson} phase={phase} thread={thread} busy={tutorSending} onSubmit={submitTutorQuestion} onLocate={locateQuote} />
      </div>
    )
  } else {
    body = <Catalog snapshot={load.data} onOpenLesson={openLesson} />
  }

  const sourcePath = load.status === 'ready' && typeof load.data.source === 'string' ? load.data.source : ''
  const busy = load.status === 'loading' || (load.status === 'ready' && load.refreshing)
  const actualLesson = lesson

  return (
    <div
      ref={rootRef}
      className={cx('lr-root', props.standalone === true && 'lr-root--main')}
      onMouseDown={hideAskForPointer}
    >
      <Topbar
        lessons={courseLessons}
        lesson={actualLesson}
        view={actualView}
        sourcePath={sourcePath}
        busy={busy}
        onRefresh={() => store.getState().refresh()}
        onBackToCatalog={showCatalog}
        onOpenLesson={openLesson}
        onChangeView={changeView}
      />
      {body}
      <SelectionToolbar ask={ask} onAsk={askTutor} onCopy={onCopySelection} />
      {notice === null ? null : (
        <div className={cx('lr-notice', notice.tone === 'error' && 'is-error')} role="status">
          {notice.message}
        </div>
      )}
    </div>
  )
}
