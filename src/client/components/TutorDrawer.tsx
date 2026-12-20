import { SaveReadingNote } from './ReadingNotes'
import * as Dialog from '@radix-ui/react-dialog'
import { useCallback, useEffect, useRef, useState, type CSSProperties, type MouseEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { Icon } from '@/client/components/Icon'
import { IconButton } from '@/client/components/IconButton'
import { LessonMarkdown } from '@/client/components/LessonMarkdown'
import { useT } from '@/client/i18n/context'
import { copyText } from '@/client/lib/clipboard'
import { compactTutorContext, quoteContextTitle, type TutorMessage, type TutorReference, type TutorThread } from '@/client/lib/tutor'
import {
  TUTOR_DEFAULT_WIDTH,
  TUTOR_EXPANDED_MAX_WIDTH,
  TUTOR_MAX_WIDTH,
  TUTOR_MIN_WIDTH,
  effectiveViewportRect,
  moveTutorBubble,
  moveTutorRobot,
  placeTutorBubble,
  rectFromDOMRect,
  type TutorPlacement,
} from '@/client/lib/tutor-placement'
import { stabilizeStreamingMarkdown } from '@/client/lib/tutor-stream'
import { useWorkspace, useWorkspaceStore } from '@/client/store/context'
import type { LibraryLesson } from '@/shared/types'
import type { TutorAnchor, TutorFeedback } from '@/client/types'

/** Original rounded mascot: soft shell, dark visor and blue eyes. */
export function TutorRobotArt({ size = 52, className = '' }: { size?: number; className?: string }) {
  return (
    <svg className={'lr-robotArt ' + className} width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" focusable="false">
      <rect x="30" y="5" width="4" height="9" rx="2" fill="var(--bot-antenna, #5aa9ff)" />
      <circle cx="32" cy="4.5" r="3" fill="var(--bot-eye, #63b3ff)" />
      <rect x="3" y="24" width="7" height="17" rx="3.5" fill="var(--bot-shell-edge, #b7d1f5)" />
      <rect x="54" y="24" width="7" height="17" rx="3.5" fill="var(--bot-shell-edge, #b7d1f5)" />
      <rect x="8" y="12" width="48" height="45" rx="17" fill="var(--bot-shell, #e7f1ff)" stroke="var(--bot-shell-edge, #b7d1f5)" strokeWidth="1.5" />
      <rect x="13.5" y="20" width="37" height="23" rx="11.5" fill="var(--bot-visor, #102033)" />
      <circle cx="25" cy="31.2" r="4.2" fill="var(--bot-eye, #63b3ff)" />
      <circle cx="39" cy="31.2" r="4.2" fill="var(--bot-eye, #63b3ff)" />
      <circle cx="26.4" cy="29.7" r="1.35" fill="var(--bot-eye-hi, #d6ecff)" />
      <circle cx="40.4" cy="29.7" r="1.35" fill="var(--bot-eye-hi, #d6ecff)" />
      <path d="M27.5 48.2h9" stroke="var(--bot-mouth, #63b3ff)" strokeWidth="2.4" strokeLinecap="round" />
      <circle cx="17" cy="47.5" r="1.4" fill="var(--bot-cheek, #f2a7b9)" opacity="0.85" />
      <circle cx="47" cy="47.5" r="1.4" fill="var(--bot-cheek, #f2a7b9)" opacity="0.85" />
    </svg>
  )
}

interface TutorDrawerProps { onStop?: () => void; lesson: LibraryLesson | null; phase: string; busy?: boolean; thread: TutorThread; onSubmit: () => void; onLocate: (reference: TutorReference) => void; feedbacks?: TutorFeedback[]; onRetry?: () => void; onReleasePending?: () => void; getAnchor?: () => TutorAnchor | null; onComposerInput?: () => void; onComposerOpen?: () => void }
const TUTOR_WIDTH_KEY = 'dsh.learning-tutor.tutorWidth.v1'
function storedWidth(): number | null {
  try { const value = Number(window.localStorage.getItem(TUTOR_WIDTH_KEY)); return Number.isFinite(value) && value >= TUTOR_MIN_WIDTH ? Math.min(TUTOR_MAX_WIDTH, value) : null } catch { return null }
}
function rememberWidth(width: number): void { try { window.localStorage.setItem(TUTOR_WIDTH_KEY, String(Math.round(width))) } catch { /* storage can be unavailable */ } }
function messageSource(message: TutorMessage, reference: TutorReference): string {
  if (message.context && message.context.trim() !== '') return compactTutorContext(message.context)
  const lines = reference.lineStart === null ? '' : ' · L' + reference.lineStart + (reference.lineEnd !== null && reference.lineEnd !== reference.lineStart ? '–' + reference.lineEnd : '')
  return (reference.fileId ?? reference.headingId) + lines
}
function TutorQuoteCard(props: { message: TutorMessage; onLocate: (reference: TutorReference) => void }) {
  const t = useT(); const [expanded, setExpanded] = useState(false); const reference = props.message.reference
  useEffect(() => { setExpanded(false) }, [reference?.lessonId, reference?.selectionText])
  if (reference === null || reference === undefined) return null
  const lines = reference.selectionText.split('\n').length
  const long = lines > 1 || reference.selectionText.length > 36
  return (
    <div className="lr-tutorReference">
      <button type="button" className="lr-tutorRefSource" title={t('ai.locate')} onClick={() => props.onLocate(reference)}>
        <span>{messageSource(props.message, reference) || t('ai.thisLesson')}</span><Icon name="locate" size={13} />
      </button>
      <pre className={'lr-tutorRefText' + (reference.source === 'code' ? ' is-code' : '') + (expanded ? ' is-expanded' : '')}>{reference.selectionText}</pre>
      {long ? <button type="button" className="lr-tutorRefExpand" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>{expanded ? t('ai.collapseQuote') : t('ai.expandQuote')}</button> : null}
    </div>
  )
}

function initialPlacement(): TutorPlacement {
  const width = typeof window === 'undefined' ? 1440 : (window.innerWidth || 1024)
  const height = typeof window === 'undefined' ? 900 : (window.innerHeight || 768)
  return placeTutorBubble({
    anchor: null,
    viewport: { left: 0, top: 0, right: width, bottom: height, width, height },
    preferredWidth: typeof window === 'undefined' ? TUTOR_DEFAULT_WIDTH : storedWidth() ?? TUTOR_DEFAULT_WIDTH,
  })
}

export function TutorDrawer(props: TutorDrawerProps) {
  const t = useT(); const store = useWorkspaceStore()
  const aiOpen = useWorkspace(state => state.aiOpen); const aiQuote = useWorkspace(state => state.aiQuote); const aiInput = useWorkspace(state => state.aiInput)
  const view = useWorkspace(state => state.view); const splitRatio = useWorkspace(state => state.splitRatio); const fileIndex = useWorkspace(state => state.fileIndex)
  const scrollerRef = useRef<HTMLDivElement>(null); const panelRef = useRef<HTMLDivElement>(null); const robotRef = useRef<HTMLDivElement>(null); const textareaRef = useRef<HTMLTextAreaElement>(null)
  const lastUserKey = useRef<string | null>(null)
  const [away, setAway] = useState(false)
  const stickToBottom = useRef(true); const savedScrollTop = useRef(0); const hasOpened = useRef(false)
  const composingRef = useRef(false)
  const [tutorWidth, setTutorWidth] = useState<number | null>(() => typeof window === 'undefined' ? null : storedWidth())
  const widthRef = useRef(tutorWidth); widthRef.current = tutorWidth
  const [maximized, setMaximized] = useState(false); const [copyState, setCopyState] = useState<{ key: string; ok: boolean } | null>(null); const copyTimer = useRef<number | undefined>(undefined)
  const [pinned, setPinned] = useState(false); const pinnedRef = useRef(pinned); pinnedRef.current = pinned
  const dragRef = useRef<{ x: number; width: number } | null>(null)
  const suppressRobotClickRef = useRef(false)
  const [dragging, setDragging] = useState<'robot' | 'bubble' | null>(null)
  const [placement, setPlacement] = useState<TutorPlacement>(() => initialPlacement())
  const placementRef = useRef(placement); placementRef.current = placement
  const preExpandPlacementRef = useRef<TutorPlacement | null>(null)
  const restorePlacementRef = useRef<TutorPlacement | null>(null)
  const lesson = props.lesson; const quoteTitle = aiQuote?.source === 'code' && aiQuote.fileId ? quoteContextTitle({ ...aiQuote, heading: aiQuote.fileId }) : quoteContextTitle(aiQuote)
  const composerReference: TutorReference | null = aiQuote === null || lesson === null ? null : {
    courseId: aiQuote.courseId, lessonId: aiQuote.lessonId, source: aiQuote.source, headingId: aiQuote.headingId,
    fileId: aiQuote.fileId ?? (aiQuote.source === 'code' && aiQuote.fileIndex !== null && aiQuote.lessonId === lesson.id ? (lesson.code[aiQuote.fileIndex]?.name ?? null) : null),
    fileIndex: aiQuote.fileIndex, lineStart: aiQuote.lineStart, lineEnd: aiQuote.lineEnd, selectionText: aiQuote.text,
  }
  const getAnchor = props.getAnchor
  const onComposerOpen = props.onComposerOpen
  const effectiveWidth = placement.bubble.width

  const measurePlacement = useCallback(() => {
    if (typeof window === 'undefined' || pinnedRef.current) return
    const workbench = robotRef.current?.closest<HTMLElement>('.lr-workbench') ?? panelRef.current?.closest<HTMLElement>('.lr-workbench') ?? null
    const rect = workbench?.getBoundingClientRect() ?? null
    const vv = window.visualViewport
    const viewport = effectiveViewportRect(rect, window.innerWidth || 1024, window.innerHeight || 768, vv ? { offsetLeft: vv.offsetLeft, offsetTop: vv.offsetTop, width: vv.width, height: vv.height } : null)
    const anchor = aiOpen ? (getAnchor?.() ?? store.getState().tutorAnchor) : null
    const preferredWidth = maximized ? TUTOR_MAX_WIDTH : (tutorWidth ?? TUTOR_DEFAULT_WIDTH)
    const obstacles = workbench === null ? [] : Array.from(workbench.querySelectorAll<HTMLElement>('.lr-lessonPager .lr-pagerItem'))
      .map(element => rectFromDOMRect(element.getBoundingClientRect()))
      .filter(rect => rect.width > 0 && rect.height > 0)
    if (maximized) {
      setPlacement(placeTutorBubble({ anchor, viewport, preferredWidth, obstacles, expanded: true }))
      return
    }
    const restore = restorePlacementRef.current
    if (restore !== null) {
      restorePlacementRef.current = null
      const b = restore.bubble
      const r = restore.robot
      const bubbleFits = b.left >= viewport.left - 1 && b.left + b.width <= viewport.right + 1
        && (b.transform === 'translateY(-100%)' ? (b.top ?? 0) <= viewport.bottom + 1 && (b.top ?? 0) - b.maxHeight >= viewport.top - 1 : (b.top ?? 0) >= viewport.top - 1
          && (b.top ?? 0) + b.maxHeight <= viewport.bottom + 1)
        && b.width <= viewport.width && b.maxHeight <= viewport.height
      const robotFits = r.left >= viewport.left - 1 && r.top >= viewport.top - 1 && r.left + r.size <= viewport.right + 1 && r.top + r.size <= viewport.bottom + 1
      if (bubbleFits && robotFits) {
        setPlacement(restore)
        return
      }
    }
    setPlacement(placeTutorBubble({ anchor, viewport, preferredWidth, obstacles }))
  }, [aiOpen, getAnchor, maximized, store, tutorWidth])

  useEffect(() => { measurePlacement() }, [measurePlacement, aiQuote, view, splitRatio, fileIndex, lesson?.key, pinned])

  useEffect(() => {
    if (typeof window === 'undefined') return undefined
    let frame = 0
    const schedule = () => {
      if (frame !== 0) return
      frame = window.requestAnimationFrame(() => { frame = 0; measurePlacement() })
    }
    window.addEventListener('resize', schedule)
    document.addEventListener('scroll', schedule, true)
    const vv = window.visualViewport
    vv?.addEventListener('resize', schedule)
    vv?.addEventListener('scroll', schedule)
    let observer: ResizeObserver | undefined
    const workbench = robotRef.current?.closest<HTMLElement>('.lr-workbench') ?? null
    if (typeof ResizeObserver !== 'undefined' && workbench !== null) {
      observer = new ResizeObserver(schedule)
      observer.observe(workbench)
    }
    measurePlacement()
    return () => {
      if (frame !== 0) window.cancelAnimationFrame(frame)
      window.removeEventListener('resize', schedule)
      document.removeEventListener('scroll', schedule, true)
      vv?.removeEventListener('resize', schedule)
      vv?.removeEventListener('scroll', schedule)
      observer?.disconnect()
    }
  }, [measurePlacement])

  useEffect(() => () => { if (copyTimer.current !== undefined) window.clearTimeout(copyTimer.current) }, [])
  useEffect(() => {
    const robot = robotRef.current; if (robot === null) return undefined
    let active: { x: number; y: number; moved: boolean; placement: TutorPlacement } | null = null
    const viewportNow = () => {
      const workbench = robot.closest<HTMLElement>('.lr-workbench') ?? null
      const rect = workbench?.getBoundingClientRect() ?? null; const vv = window.visualViewport
      return effectiveViewportRect(rect, window.innerWidth || 1024, window.innerHeight || 768, vv ? { offsetLeft: vv.offsetLeft, offsetTop: vv.offsetTop, width: vv.width, height: vv.height } : null)
    }
    const move = (event: PointerEvent | MouseEvent) => {
      const drag = active; if (drag === null) return
      const dx = event.clientX - drag.x; const dy = event.clientY - drag.y
      if (!drag.moved && Math.hypot(dx, dy) < 3) return
      event.preventDefault()
      if (!drag.moved) { drag.moved = true; setDragging('robot'); pinnedRef.current = true; setPinned(true) }
      const next = moveTutorRobot(drag.placement, drag.placement.robot.left + dx, drag.placement.robot.top + dy, viewportNow())
      placementRef.current = next; setPlacement(next)
    }
    const finish = () => {
      const drag = active; active = null; remove(); setDragging(null)
      if (drag?.moved === true) { suppressRobotClickRef.current = true; window.setTimeout(() => { suppressRobotClickRef.current = false }, 0) }
    }
    const start = (event: PointerEvent | MouseEvent) => {
      if (event.button !== 0 || active !== null) return
      event.preventDefault(); event.stopPropagation()
      active = { x: event.clientX, y: event.clientY, moved: false, placement: placementRef.current }
      try { if ('pointerId' in event) robot.setPointerCapture(event.pointerId) } catch { /* window listeners remain the fallback */ }
      window.addEventListener('pointermove', move as EventListener, true); window.addEventListener('mousemove', move as EventListener, true)
      window.addEventListener('pointerup', finish as EventListener, true); window.addEventListener('mouseup', finish as EventListener, true)
      window.addEventListener('pointercancel', finish as EventListener, true)
    }
    const remove = () => {
      window.removeEventListener('pointermove', move as EventListener, true); window.removeEventListener('mousemove', move as EventListener, true)
      window.removeEventListener('pointerup', finish as EventListener, true); window.removeEventListener('mouseup', finish as EventListener, true)
      window.removeEventListener('pointercancel', finish as EventListener, true)
    }
    robot.addEventListener('pointerdown', start as EventListener); robot.addEventListener('mousedown', start as EventListener)
    return () => { remove(); active = null; robot.removeEventListener('pointerdown', start as EventListener); robot.removeEventListener('mousedown', start as EventListener) }
  }, [lesson?.key, aiOpen])
  useEffect(() => {
    if (aiOpen) return
    setPinned(false)
    pinnedRef.current = false
  }, [aiOpen])
  useEffect(() => {
    if (!aiOpen) return undefined
    const frame = window.requestAnimationFrame(() => {
      const scroller = scrollerRef.current; if (scroller === null) return
      if (!hasOpened.current) { scroller.scrollTop = scroller.scrollHeight; savedScrollTop.current = scroller.scrollTop; stickToBottom.current = true; hasOpened.current = true }
      else scroller.scrollTop = savedScrollTop.current
    })
    return () => window.cancelAnimationFrame(frame)
  }, [aiOpen])
  useEffect(() => {
    if (!aiOpen) return undefined
    const frame = window.requestAnimationFrame(() => textareaRef.current?.focus())
    return () => window.cancelAnimationFrame(frame)
  }, [aiOpen, aiQuote])
  useEffect(() => {
    if (aiOpen) onComposerOpen?.()
  }, [aiOpen, onComposerOpen])
  useEffect(() => {
    const area = textareaRef.current; if (area === null) return
    area.style.height = 'auto'; area.style.height = Math.min(160, Math.max(36, area.scrollHeight)) + 'px'
  }, [aiInput, aiOpen, effectiveWidth])
  useEffect(() => {
    const last = props.thread.messages[props.thread.messages.length - 1]
    if (last?.role === 'user' && lastUserKey.current !== last.key) {
      lastUserKey.current = last.key
      stickToBottom.current = true
    }
    if (!aiOpen || !stickToBottom.current) return
    const scroller = scrollerRef.current
    if (scroller !== null) { scroller.scrollTop = scroller.scrollHeight; savedScrollTop.current = scroller.scrollTop }
  }, [aiOpen, props.thread.messages, props.thread.streamingText])
  if (lesson === null) return null

  const visibleReadingViewport = () => {
    const workbench = robotRef.current?.closest<HTMLElement>('.lr-workbench') ?? panelRef.current?.closest<HTMLElement>('.lr-workbench') ?? null
    const rect = workbench?.getBoundingClientRect() ?? null
    const vv = window.visualViewport
    return effectiveViewportRect(rect, window.innerWidth || 1024, window.innerHeight || 768, vv ? { offsetLeft: vv.offsetLeft, offsetTop: vv.offsetTop, width: vv.width, height: vv.height } : null)
  }
  const onBubbleDragStart = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (maximized || event.button !== 0) return
    const target = event.target as Element | null
    if (target?.closest('button,a,input,textarea,select,[role="button"]') != null) return
    const panel = panelRef.current; if (panel === null) return
    const rect = panel.getBoundingClientRect(); event.preventDefault(); event.stopPropagation()
    const start = { x: event.clientX, y: event.clientY, left: rect.left, top: rect.top, width: rect.width, height: rect.height, placement: placementRef.current }
    const move = (ev: globalThis.MouseEvent) => {
      const dx = ev.clientX - start.x; const dy = ev.clientY - start.y
      if (Math.hypot(dx, dy) < 2) return
      ev.preventDefault(); setDragging('bubble'); pinnedRef.current = true; setPinned(true)
      const next = moveTutorBubble(start.placement, start.left + dx, start.top + dy, visibleReadingViewport(), { width: start.width, height: start.height })
      placementRef.current = next; setPlacement(next)
    }
    const finish = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', finish); setDragging(null) }
    window.addEventListener('mousemove', move); window.addEventListener('mouseup', finish)
  }

  const onCopyAnswer = async (event: MouseEvent<HTMLButtonElement>, message: TutorMessage) => {
    const ok = await copyText(message.text, event.currentTarget.closest<HTMLElement>('.lr-root'))
    setCopyState({ key: message.key, ok })
    if (copyTimer.current !== undefined) window.clearTimeout(copyTimer.current)
    copyTimer.current = window.setTimeout(() => setCopyState(null), 1500)
    store.getState().showNotice(ok ? t('code.copied') : t('code.copyFailedRetry'), ok ? 'success' : 'error')
  }
  const persistWidth = () => { if (widthRef.current !== null) rememberWidth(widthRef.current) }
  const onResizePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    event.preventDefault(); event.stopPropagation(); dragRef.current = { x: event.clientX, width: placementRef.current.bubble.width }
    try { event.currentTarget.setPointerCapture(event.pointerId) } catch { /* optional */ }
  }
  const onResizePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current; if (drag === null) return
    event.preventDefault(); const next = Math.round(Math.min(TUTOR_MAX_WIDTH, Math.max(TUTOR_MIN_WIDTH, drag.width + drag.x - event.clientX)))
    widthRef.current = next; pinnedRef.current = false; setPinned(false); setMaximized(false); setTutorWidth(next)
  }
  const finishResize = (event: ReactPointerEvent<HTMLDivElement>) => { if (dragRef.current === null) return; dragRef.current = null; persistWidth(); try { event.currentTarget.releasePointerCapture(event.pointerId) } catch { /* optional */ } }
  const onResizeKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault(); const next = Math.round(Math.min(TUTOR_MAX_WIDTH, Math.max(TUTOR_MIN_WIDTH, effectiveWidth + (event.key === 'ArrowLeft' ? 24 : -24))))
    widthRef.current = next; pinnedRef.current = false; setPinned(false); setMaximized(false); setTutorWidth(next); rememberWidth(next)
  }
  const toggleMaximized = () => {
    const next = !maximized
    if (next) {
      preExpandPlacementRef.current = placementRef.current
      restorePlacementRef.current = null
      pinnedRef.current = false
      setPinned(false)
    } else {
      restorePlacementRef.current = preExpandPlacementRef.current
      preExpandPlacementRef.current = null
    }
    setMaximized(next)
  }
  const togglePinned = () => {
    const next = !pinned
    pinnedRef.current = next
    setPinned(next)
  }
  const running = props.thread.streamingText !== '' || props.phase !== 'plain' || props.busy === true
  const pending = props.feedbacks?.some(item => item.kind === 'pending') === true
  const canSend = !running && !pending && aiInput.trim() !== ''
  const canStop = running && props.onStop !== undefined
  const send = () => {
    if (!canSend || composingRef.current) return
    props.onSubmit()
    textareaRef.current?.focus({ preventScroll: true })
  }
  const empty = props.thread.messages.length === 0 && props.thread.streamingText === ''
  const bubbleStyle: CSSProperties = {
    left: placement.bubble.left,
    top: placement.bubble.top,
    width: placement.bubble.width,
    maxHeight: placement.bubble.maxHeight,
    ...(placement.bubble.height !== undefined ? { height: placement.bubble.height } : {}),
    ...(placement.bubble.transform ? { transform: placement.bubble.transform } : {}),
  }
  // The launcher is absolutely positioned inside the same .lr-workbench that owns reading.
  // Convert viewport placement coordinates to local workbench coordinates; position:fixed inside
  // the DSH pane did not paint at the same coordinates used by drag events.
  const workbenchHost = robotRef.current?.closest<HTMLElement>('.lr-workbench')
    ?? (typeof document === 'undefined' ? null : document.querySelector<HTMLElement>('.lr-workbench'))
  const workbenchRect = workbenchHost?.getBoundingClientRect()
  const robotStyle: CSSProperties = {
    left: placement.robot.left - (workbenchRect?.left ?? 0) + (workbenchHost?.scrollLeft ?? 0),
    top: placement.robot.top - (workbenchRect?.top ?? 0) + (workbenchHost?.scrollTop ?? 0),
    width: placement.robot.size,
    height: placement.robot.size,
  }
  const streamingMarkdown = props.thread.streamingText === '' ? '' : stabilizeStreamingMarkdown(props.thread.streamingText)
  return (
    <>
      <div
        ref={robotRef}
        className={'lr-tutorRobot' + (aiOpen ? ' is-open' : '') + (placement.direction === 'sheet' ? ' is-sheet' : '')}
        style={robotStyle}
        aria-label={t('ai.toggle')}
        aria-pressed={aiOpen}
        aria-expanded={aiOpen}
        title={t('ai.title')}
        data-lr-tutor-robot=""
        data-placement={placement.direction}
        data-dragging={dragging === 'robot' ? 'true' : undefined}
        role="button"
        tabIndex={0}
        onClick={() => { if (suppressRobotClickRef.current) { suppressRobotClickRef.current = false; return }; if (!aiOpen) props.onComposerOpen?.(); store.getState().setTutorOpen(!aiOpen) }}
        onKeyDown={event => { if (event.key !== "Enter" && event.key !== " ") return; event.preventDefault(); if (!aiOpen) props.onComposerOpen?.(); store.getState().setTutorOpen(!aiOpen) }}
      >
        <TutorRobotArt size={placement.robot.size} />
      </div>
      <Dialog.Root open={aiOpen} onOpenChange={open => { if (!open || aiOpen) store.getState().setTutorOpen(open) }} modal={false}>
        <Dialog.Content
          ref={panelRef}
          className={'lr-tutor lr-tutorBubble' + (placement.direction === 'sheet' ? ' is-sheet' : '') + (maximized ? ' is-maximized' : '') + (pinned ? ' is-pinned' : '')}
          style={bubbleStyle}
          data-direction={placement.direction}
          data-mode={maximized ? 'expanded' : placement.direction === 'sheet' ? 'sheet' : placement.direction === 'default' ? 'default' : 'floating'}
          data-pinned={pinned}
          data-dragging={dragging === 'bubble' ? 'true' : undefined}
          onPointerDownOutside={event => event.preventDefault()}
          onInteractOutside={event => event.preventDefault()}
          onEscapeKeyDown={event => { event.preventDefault(); if (!composingRef.current) { store.getState().setTutorOpen(false); window.setTimeout(() => robotRef.current?.focus(), 0) } }}
        >
          <div className="lr-tutorResize" role="separator" aria-orientation="vertical" aria-label={t('ai.resize')} aria-valuemin={TUTOR_MIN_WIDTH} aria-valuemax={maximized ? TUTOR_EXPANDED_MAX_WIDTH : TUTOR_MAX_WIDTH} aria-valuenow={effectiveWidth} tabIndex={0} onPointerDown={onResizePointerDown} onPointerMove={onResizePointerMove} onPointerUp={finishResize} onPointerCancel={finishResize} onKeyDown={onResizeKeyDown}><span /></div>
          <Dialog.Title className="lr-srOnly">{t('ai.title')}</Dialog.Title>
          <Dialog.Description className="lr-srOnly">{t('ai.emptyBody')}</Dialog.Description>
          <div className="lr-tutorHead" data-drag-handle="" title={t('ai.dragPanel')} onMouseDown={onBubbleDragStart}>
            <span className="lr-tutorTitle"><TutorRobotArt size={26} className="lr-face" /><span>{t('ai.title')}</span></span>
            <span className="lr-tutorHeadActions">
              <button type="button" className="lr-tutorPinBtn" aria-label={pinned ? t('ai.unpin') : t('ai.pin')} title={pinned ? t('ai.unpin') : t('ai.pin')} aria-pressed={pinned} onClick={togglePinned}><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={pinned ? 'M12 17v4M7 3h10l-1.5 7H8.5L7 3ZM8.5 10h7l1 7h-9l1-7Z' : 'M12 17v4M7 3h10l-1.5 7H8.5L7 3ZM8.5 10h7l1 7h-9l1-7Z'} /></svg></button>
              <button type="button" className="lr-tutorMaxBtn" aria-label={maximized ? t('ai.restoreSize') : t('ai.maximize')} title={maximized ? t('ai.restoreSize') : t('ai.maximize')} aria-pressed={maximized} onClick={toggleMaximized}><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={maximized ? 'M4 14h6v6M14 4v6h6M10 14l-7 7M14 10l7-7' : 'M4 14v6h6M14 4h6v6M4 20l6-6M14 10l6-6'} /></svg></button>
              <Dialog.Close asChild><IconButton icon="close" label={t('ai.close')} tooltip={false} className="lr-tutorClose" /></Dialog.Close>
            </span>
          </div>
          <div className="lr-tutorBody" ref={scrollerRef} aria-live="polite" onScroll={() => { const scroller = scrollerRef.current; if (scroller === null) return; savedScrollTop.current = scroller.scrollTop; stickToBottom.current = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop < 48; setAway(!stickToBottom.current) }}>
            {empty ? <div className="lr-tutorEmpty"><div className="lr-tutorEmptyMark"><TutorRobotArt size={42} /></div><div className="lr-tutorEmptyTitle">{t('ai.emptyTitle')}</div><p className="lr-tutorEmptyText">{t('ai.emptyBody')}</p></div> : null}
            {props.thread.messages.map((message, messageIndex) => {
              if (message.role === 'user') return (
                <div key={message.key} className="lr-tutorMsg lr-tutorMsg-user">
                  {message.reference ? <TutorQuoteCard message={message} onLocate={props.onLocate} /> : !message.context ? null : <div className="lr-tutorLegacySource">{compactTutorContext(message.context ?? '')}</div>}
                  <div className="lr-tutorQuestion">{message.question || message.text}</div>
                </div>
              )
              const copied = copyState?.key === message.key && copyState.ok
              const copyError = copyState?.key === message.key && !copyState.ok
              return (
                <div key={message.key} className="lr-tutorMsg lr-tutorMsg-assistant"><TutorRobotArt size={28} className="lr-face" />
                  <div className="lr-tutorText lr-tutorMarkdown"><LessonMarkdown markdown={message.text} idPrefix={'tutor-' + messageIndex} variant="tutor" /></div>
                  <div className="lr-tutorActions">
                    <SaveReadingNote lesson={lesson} message={message} />
                    {message.reference === undefined || message.reference === null ? null : <button type="button" className="lr-tutorAction" onClick={() => props.onLocate(message.reference!)} title={t('ai.locateSourceIn')}><Icon name="locate" size={14} />{t('ai.locate')}</button>}
                    <button type="button" className="lr-tutorAction lr-tutorActionMuted" onClick={event => void onCopyAnswer(event, message)} title={t('ai.copyAnswer')}><Icon name={copied ? 'check' : 'copy'} size={14} />{copied ? t('code.copied') : copyError ? t('code.copyFailedRetry') : t('code.copy')}</button>
                  </div>
                </div>
              )
            })}
            {props.thread.streamingText === '' ? null : (
              <div className="lr-tutorMsg lr-tutorMsg-assistant lr-tutorMsg-streaming" data-streaming="true">
                <TutorRobotArt size={28} className="lr-face" />
                <div className="lr-tutorText lr-tutorMarkdown lr-tutorStreaming">
                  <LessonMarkdown markdown={streamingMarkdown} idPrefix="tutor-stream" variant="tutor" />
                  <span className="lr-typingCaret" aria-hidden="true" />
                </div>
              </div>
            )}
          </div>
          <div className="lr-tutorDock">
            {(props.feedbacks ?? []).map(item => (
              <div key={item.phase} className={'lr-tutorFeedback' + (item.kind === 'error' ? ' is-error' : '')} role={item.kind === 'error' ? 'alert' : 'status'}>
                <span className="lr-tutorFeedbackText">{item.message}</span>
                {item.kind === 'error' && props.onRetry !== undefined ? (
                  <button type="button" className="lr-tutorFeedbackBtn" onClick={props.onRetry}>{item.phase === 'stop' ? t('ai.retryStop') : t('ai.retrySame')}</button>
                ) : null}
                {item.kind === 'pending' && item.recoverable === true && props.onReleasePending !== undefined ? (
                  <button type="button" className="lr-tutorFeedbackBtn" onClick={props.onReleasePending}>{t('ai.releasePending')}</button>
                ) : null}
              </div>
            ))}
            {away && <button type="button" className="lr-returnLatest" aria-label={t('ai.title') + ' ↓'} onClick={() => {
              const node = scrollerRef.current
              if (node) { stickToBottom.current = true; node.scrollTop = node.scrollHeight; setAway(false) }
            }}>↓</button>}
            {aiQuote === null ? null : (
              <div className="lr-citation">
                <div className="lr-citationHead"><button type="button" className="lr-citationTitle" onClick={() => { if (composerReference !== null) props.onLocate(composerReference) }} title={t('ai.locate')}>{quoteTitle}</button><button type="button" className="lr-citationClose" aria-label={t('ai.removeQuote')} title={t('ai.removeQuote')} onClick={() => store.getState().setAiQuote(null)}><Icon name="close" size={14} /></button></div>
                <div className="lr-citationText" tabIndex={0} title={aiQuote.text}>{aiQuote.text}</div>
              </div>
            )}
            <div className="lr-tutorComposer">
              <textarea ref={textareaRef} className="lr-tutorTextarea" value={aiInput} rows={1} style={{ maxHeight: 160 }} placeholder={t('ai.placeholder')} aria-label={t('ai.inputLabel')} onChange={event => { props.onComposerInput?.(); store.getState().setAiInput(event.target.value) }} onCompositionStart={() => { composingRef.current = true }} onCompositionEnd={() => { composingRef.current = false }} onKeyDown={event => { if (composingRef.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return; if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); send() } }} />
              <div className="lr-tutorComposerFoot">
                <span className="lr-tutorHint" title={t('ai.enterHint')}><Icon name="book" size={15} />{running ? t('ai.sending') : t('ai.thisLesson')}</span>
                <button type="button" className="lr-sendBtn" onClick={canStop ? props.onStop : send} disabled={!canStop && !canSend}
                  aria-label={canStop ? t('draft.stop') : t('ai.send')} title={canStop ? t('draft.stop') : t('ai.send')}>
                  <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    {canStop ? <rect x="5" y="5" width="10" height="10" rx="1" fill="currentColor" /> : <path d="M10 16V4M4.5 9.5 10 4l5.5 5.5" />}
                  </svg>
                </button>
              </div>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Root>
    </>
  )
}
