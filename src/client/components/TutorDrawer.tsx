import { AppendReadingNote, SaveReadingNote } from './ReadingNotes'
import { TutorCatAvatar, type TutorCatState } from './TutorCatAvatar'
import { referenceFromQuote } from '@/client/lib/annotation'
import { notifyTutorLayout, onAnnotationLayout } from '@/client/lib/layout-events'
import * as Dialog from '@radix-ui/react-dialog'
import { memo, startTransition, useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { Icon } from '@/client/components/Icon'
import { IconButton } from '@/client/components/IconButton'
import { LessonMarkdown } from '@/client/components/LessonMarkdown'
import { useT } from '@/client/i18n/context'
import { copyText } from '@/client/lib/clipboard'
import { compactTutorContext, quoteContextTitle, type TutorMessage, type TutorReference, type TutorThread } from '@/client/lib/tutor'
import {
  TUTOR_MIN_WIDTH,
  avoidRobotObstacles,
  effectiveViewportRect,
  type TutorRect,
} from '@/client/lib/tutor-placement'
import {
  clampTutorWindowState,
  createTutorWindowState,
  loadTutorWindowState,
  maximizeTutorWindow,
  moveWindowBubble,
  moveWindowRobot,
  openTutorWindow,
  resizeTutorWindow,
  resizeTutorWindowFromTopLeft,
  restoreTutorWindowSize,
  saveTutorWindowState,
  TUTOR_RESIZE_MIN_HEIGHT,
  TUTOR_RESIZE_MAX_WIDTH,
  type TutorWindowRobot,
  type TutorWindowState,
} from '@/client/lib/tutor-window-state'
import { stabilizeStreamingMarkdown } from '@/client/lib/tutor-stream'
import { useTutorCatGaze } from '@/client/lib/tutor-gaze'
import { useWorkspace, useWorkspaceStore } from '@/client/store/context'
import type { LibraryLesson } from '@/shared/types'
import type { TutorAnchor, TutorFeedback } from '@/client/types'

/** Backward-compatible export; M3.1.1 uses the unified Mono-Cat-Gaze avatar everywhere. */
export function TutorRobotArt({ size = 56, className = '' }: { size?: number; className?: string }) {
  return <TutorCatAvatar size={size} className={'lr-robotArt ' + className} />
}

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)')?.matches === true
}

interface MorphRect { left: number; top: number; width: number; height: number }

function domRectToMorph(rect: DOMRect | null | undefined): MorphRect | null {
  if (!rect || rect.width <= 0 || rect.height <= 0) return null
  return { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
}

const IDENTITY_MATRIX = 'matrix(1, 0, 0, 1, 0, 0)'
const LONG_TRANSCRIPT_THRESHOLD = 8
const INITIAL_TRANSCRIPT_TAIL = 2
const TRANSCRIPT_BATCH = 2

function readCssTransform(element: Element | null): string {
  if (element === null || typeof window === 'undefined') return IDENTITY_MATRIX
  const value = window.getComputedStyle(element).transform
  return value && value !== 'none' ? value : IDENTITY_MATRIX
}

function readCssOpacity(element: Element | null): number {
  if (element === null || typeof window === 'undefined') return 1
  const value = Number.parseFloat(window.getComputedStyle(element).opacity)
  return Number.isFinite(value) ? value : 1
}

function readCssInvert(element: Element | null): number {
  if (element === null || typeof window === 'undefined') return 1
  const value = window.getComputedStyle(element).filter
  if (!value || value === 'none') return 0
  const match = /invert\(([-\d.]+)\)/.exec(value)
  return match ? Number(match[1]) : 0
}

/** GPU-only shell morph: final panel geometry stays untouched; the clipped shell scales/translates from the launcher. */
function shellRobotMatrix(panel: HTMLElement, robot: MorphRect): string {
  const rect = panel.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return IDENTITY_MATRIX
  const sx = robot.width / rect.width
  const sy = robot.height / rect.height
  return `matrix(${sx}, 0, 0, ${sy}, ${robot.left - rect.left}, ${robot.top - rect.top})`
}

/** Header cat (33px SVG in 48px hit area) starts centered/filled over the 56px launcher cat. */
function catRobotMatrix(panel: HTMLElement, robot: MorphRect): string {
  const button = panel.querySelector<HTMLElement>('.lr-tutorHeadCatBtn')
  if (button === null) return IDENTITY_MATRIX
  const rect = button.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return IDENTITY_MATRIX
  const scale = robot.width / 33
  const tx = robot.left + robot.width / 2 - (rect.left + rect.width / 2)
  const ty = robot.top + robot.height / 2 - (rect.top + rect.height / 2)
  return `matrix(${scale}, 0, 0, ${scale}, ${tx}, ${ty})`
}

interface TutorDrawerProps { onStop?: () => void; lesson: LibraryLesson | null; phase: string; busy?: boolean; thread: TutorThread; onSubmit: () => void; onLocate: (reference: TutorReference) => void; feedbacks?: TutorFeedback[]; onRetry?: () => void; onReleasePending?: () => void; getAnchor?: () => TutorAnchor | null; onComposerInput?: () => void; onComposerOpen?: () => void }
function fallbackViewport(): TutorRect {
  const width = typeof window === 'undefined' ? 1440 : (window.innerWidth || 1024)
  const height = typeof window === 'undefined' ? 900 : (window.innerHeight || 768)
  return { left: 0, top: 0, right: width, bottom: height, width, height }
}

function messageSource(message: TutorMessage, reference: TutorReference): string {
  if (message.context && message.context.trim() !== '') return compactTutorContext(message.context)
  const lines = reference.lineStart === null ? '' : ' · L' + reference.lineStart + (reference.lineEnd !== null && reference.lineEnd !== reference.lineStart ? '–' + reference.lineEnd : '')
  return (reference.fileId ?? reference.headingId) + lines
}
const TutorQuoteCard = memo(function TutorQuoteCard(props: { message: TutorMessage; onLocate: (reference: TutorReference) => void }) {
  const t = useT(); const [expanded, setExpanded] = useState(false); const reference = props.message.reference
  useEffect(() => { setExpanded(false) }, [reference?.lessonId, reference?.selectionText])
  if (reference === null || reference === undefined) return null
  const lines = reference.selectionText.split('\n').length
  const long = lines > 1 || reference.selectionText.length > 36
  const displayText = reference.selectedText && reference.selectedText !== reference.selectionText ? reference.selectedText : reference.selectionText
  return (
    <div className="lr-tutorReference">
      <button type="button" className="lr-tutorRefSource" title={t('ai.locate')} onClick={() => props.onLocate(reference)}>
        <span>{messageSource(props.message, reference) || t('ai.thisLesson')}</span><Icon name="locate" size={13} />
      </button>
      <pre className={'lr-tutorRefText' + (reference.source === 'code' ? ' is-code' : '') + (expanded ? ' is-expanded' : '')}>{displayText}</pre>
      {long ? <button type="button" className="lr-tutorRefExpand" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>{expanded ? t('ai.collapseQuote') : t('ai.expandQuote')}</button> : null}
    </div>
  )
})

const TutorMessageItem = memo(function TutorMessageItem(props: {
  message: TutorMessage
  lesson: LibraryLesson
  idPrefix: string
  copied: boolean
  copyError: boolean
  onLocate: (reference: TutorReference) => void
  onCopy: (event: MouseEvent<HTMLButtonElement>, message: TutorMessage) => void
}) {
  const t = useT()
  const message = props.message
  if (message.role === 'user') {
    return (
      <div className="lr-tutorMsg lr-tutorMsg-user">
        {message.reference ? <TutorQuoteCard message={message} onLocate={props.onLocate} /> : !message.context ? null : <div className="lr-tutorLegacySource">{compactTutorContext(message.context ?? '')}</div>}
        <div className="lr-tutorQuestion">{message.question || message.text}</div>
      </div>
    )
  }
  return (
    <div className="lr-tutorMsg lr-tutorMsg-assistant">
      <div className="lr-tutorText lr-tutorMarkdown"><LessonMarkdown markdown={message.text} idPrefix={props.idPrefix} variant="tutor" /></div>
      <div className="lr-tutorActions">
        {message.reference?.annotationId !== undefined ? <AppendReadingNote lesson={props.lesson} message={message} /> : <SaveReadingNote lesson={props.lesson} message={message} />}
        {message.reference === undefined || message.reference === null ? null : <button type="button" className="lr-tutorAction" onClick={() => props.onLocate(message.reference!)} title={t('ai.locateSourceIn')}><Icon name="locate" size={14} />{t('ai.locate')}</button>}
        <button type="button" className="lr-tutorAction lr-tutorActionMuted" onClick={event => props.onCopy(event, message)} title={t('ai.copyAnswer')}><Icon name={props.copied ? 'check' : 'copy'} size={14} />{props.copied ? t('code.copied') : props.copyError ? t('code.copyFailedRetry') : t('code.copy')}</button>
      </div>
    </div>
  )
})

const TutorMessageList = memo(function TutorMessageList(props: {
  messages: TutorMessage[]
  startIndex: number
  lesson: LibraryLesson
  copiedKey: string | null
  copyErrorKey: string | null
  onLocate: (reference: TutorReference) => void
  onCopy: (event: MouseEvent<HTMLButtonElement>, message: TutorMessage) => void
}) {
  return (
    <>
      {props.messages.slice(props.startIndex).map((message, offset) => {
        const index = props.startIndex + offset
        return (
        <TutorMessageItem
          key={message.key}
          message={message}
          lesson={props.lesson}
          idPrefix={'tutor-' + index}
          copied={props.copiedKey === message.key}
          copyError={props.copyErrorKey === message.key}
          onLocate={props.onLocate}
          onCopy={props.onCopy}
        />
        )
      })}
    </>
  )
})

const TutorStreamingAnswer = memo(function TutorStreamingAnswer({ streamingMarkdown }: { streamingMarkdown: string }) {
  return (
    <div className="lr-tutorMsg lr-tutorMsg-assistant lr-tutorMsg-streaming" data-streaming="true">
      <div className="lr-tutorText lr-tutorMarkdown lr-tutorStreaming">
        <LessonMarkdown markdown={streamingMarkdown} idPrefix="tutor-stream" variant="tutor" />
        <span className="lr-typingCaret" aria-hidden="true" />
      </div>
    </div>
  )
})

export function TutorDrawer(props: TutorDrawerProps) {
  const t = useT(); const store = useWorkspaceStore()
  const aiOpen = useWorkspace(state => state.aiOpen); const aiQuote = useWorkspace(state => state.aiQuote); const aiInput = useWorkspace(state => state.aiInput)
  const scrollerRef = useRef<HTMLDivElement>(null); const panelRef = useRef<HTMLDivElement>(null); const robotRef = useRef<HTMLDivElement>(null); const textareaRef = useRef<HTMLTextAreaElement>(null)
  const lastUserKey = useRef<string | null>(null)
  const [away, setAway] = useState(false)
  const [transcriptReady, setTranscriptReady] = useState(false)
  const [visibleFrom, setVisibleFrom] = useState<number | null>(null)
  const [handoff, setHandoff] = useState(false)
  const handoffRef = useRef(false)
  const longTranscriptActiveRef = useRef(false)
  const stickToBottom = useRef(true); const savedScrollTop = useRef(0); const hasOpened = useRef(false)
  const renderedScrollHeightRef = useRef(0)
  const composingRef = useRef(false)
  const [copyState, setCopyState] = useState<{ key: string; ok: boolean } | null>(null); const copyTimer = useRef<number | undefined>(undefined)
  const suppressRobotClickRef = useRef(false)
  const [dragging, setDragging] = useState<'robot' | 'bubble' | null>(null)
  const [windowState, setWindowState] = useState<TutorWindowState>(() => createTutorWindowState(fallbackViewport()))
  const windowStateRef = useRef(windowState)
  const displayRobotRef = useRef<TutorWindowRobot>(windowState.robot)
  const aiOpenRef = useRef(aiOpen); aiOpenRef.current = aiOpen
  const initializedRef = useRef(false)
  const prevOpenRef = useRef(aiOpen)
  const resizeRef = useRef<{ x: number; y: number; width: number; height: number; mode: 'width' | 'height' | 'both' | 'northwest'; base: TutorWindowState; viewport: TutorRect; changed: boolean } | null>(null)
  const resizeCleanupRef = useRef<(() => void) | null>(null)
  const [resizing, setResizing] = useState(false)
  const [unread, setUnread] = useState(false)
  const [smile, setSmile] = useState(false)
  const morphingRef = useRef<'opening' | 'closing' | null>(null)
  const panelAnimRef = useRef<Animation | null>(null)
  const openingPendingRef = useRef(false)
  const prevOpenForMorphRef = useRef(aiOpen)
  const prevRunningRef = useRef(false)
  const suppressHappyRef = useRef(false)
  const smileTimerRef = useRef<number | undefined>(undefined)
  const surfaceRef = useRef<HTMLDivElement>(null)
  const shellRef = useRef<HTMLDivElement>(null)
  const reverseHitsRef = useRef<HTMLElement[]>([])
  const reverseCloseRef = useRef<() => void>(() => {})
  const suppressReverseClickRef = useRef(0)
  const tryStartOpeningMorphRef = useRef<() => boolean>(() => false)
  const robotHeadRef = useRef<SVGGElement>(null); const robotEyesRef = useRef<SVGGElement>(null)
  const headerHeadRef = useRef<SVGGElement>(null); const headerEyesRef = useRef<SVGGElement>(null)
  const lesson = props.lesson; const quoteTitle = aiQuote?.source === 'code' && aiQuote.fileId ? quoteContextTitle({ ...aiQuote, heading: aiQuote.fileId }) : quoteContextTitle(aiQuote)
  const composerReference: TutorReference | null = aiQuote === null || lesson === null ? null : (() => {
    const base = referenceFromQuote(aiQuote)
    if (base.fileId === null && base.source === 'code' && base.fileIndex !== null && aiQuote.lessonId === lesson.id) {
      return { ...base, fileId: lesson.code[base.fileIndex]?.name ?? null }
    }
    return base
  })()
  const getAnchor = props.getAnchor
  const onComposerOpen = props.onComposerOpen
  const liveWindowState = windowStateRef.current
  const effectiveWidth = liveWindowState.bubble.width
  const pinned = liveWindowState.pinned
  const maximized = liveWindowState.maximized
  const running = props.thread.streamingText !== '' || props.phase !== 'plain' || props.busy === true
  const hasError = props.feedbacks?.some(item => item.kind === 'error') === true
  const catState: TutorCatState = running ? 'thinking' : hasError ? 'error' : unread ? 'unread' : smile ? 'happy' : 'idle'
  const catDataState = running ? 'thinking' : hasError ? 'error' : unread ? 'unread' : smile ? 'happy' : 'idle'

  const applyBubbleDom = useCallback((state: TutorWindowState) => {
    const panel = panelRef.current
    if (panel === null) return
    const bubble = state.bubble
    panel.style.left = `${bubble.left}px`
    panel.style.top = `${bubble.top}px`
    panel.style.width = `${bubble.width}px`
    panel.style.height = `${bubble.height}px`
    panel.style.maxHeight = `${bubble.height}px`
    panel.dataset.direction = state.direction
    panel.dataset.mode = state.maximized ? 'expanded' : state.direction === 'sheet' ? 'sheet' : state.direction === 'default' ? 'default' : 'floating'
    panel.dataset.pinned = String(state.pinned)
    panel.classList.toggle('is-maximized', state.maximized)
    panel.classList.toggle('is-sheet', state.direction === 'sheet')
    notifyTutorLayout()
  }, [])

  const applyRobotPosition = useCallback((robotState: TutorWindowRobot, host?: { rect: DOMRect | null; scrollLeft: number; scrollTop: number }) => {
    const robot = robotRef.current
    if (robot === null) return
    const workbench = host === undefined
      ? robot.closest<HTMLElement>('.lr-workbench') ?? (typeof document === 'undefined' ? null : document.querySelector<HTMLElement>('.lr-workbench'))
      : null
    const rect = host === undefined ? workbench?.getBoundingClientRect() ?? null : host.rect
    const scrollLeft = host === undefined ? workbench?.scrollLeft ?? 0 : host.scrollLeft
    const scrollTop = host === undefined ? workbench?.scrollTop ?? 0 : host.scrollTop
    robot.style.left = `${robotState.left - (rect?.left ?? 0) + scrollLeft}px`
    robot.style.top = `${robotState.top - (rect?.top ?? 0) + scrollTop}px`
    robot.style.width = `${robotState.size}px`
    robot.style.height = `${robotState.size}px`
    notifyTutorLayout()
  }, [])

  /**
   * Collapsed launcher avoids the real pager button hit rects without overwriting the
   * user's remembered drag position. Scroll updates only touch this DOM layer (rAF),
   * so the expanded window never moves and scrolling never triggers React renders.
   */
  const refreshRobotAvoidance = useCallback((host?: { rect: DOMRect | null; scrollLeft: number; scrollTop: number }) => {
    if (aiOpenRef.current) return
    const robot = robotRef.current
    if (robot !== null && robot.dataset.dragging === 'true') return
    const workbench = robot?.closest<HTMLElement>('.lr-workbench')
      ?? (typeof document === 'undefined' ? null : document.querySelector<HTMLElement>('.lr-workbench'))
    const rect = host === undefined ? workbench?.getBoundingClientRect() ?? null : host.rect
    const scrollLeft = host === undefined ? workbench?.scrollLeft ?? 0 : host.scrollLeft
    const scrollTop = host === undefined ? workbench?.scrollTop ?? 0 : host.scrollTop
    const viewportWidth = typeof window === 'undefined' ? 1024 : (window.innerWidth || 1024)
    const viewportHeight = typeof window === 'undefined' ? 768 : (window.innerHeight || 768)
    const visual = typeof window === 'undefined' ? null : window.visualViewport
    const viewport = effectiveViewportRect(
      rect,
      viewportWidth,
      viewportHeight,
      visual ? { offsetLeft: visual.offsetLeft, offsetTop: visual.offsetTop, width: visual.width, height: visual.height } : null,
    )
    const obstacles: TutorRect[] = []
    const pushObstacle = (box: DOMRect) => {
      const left = Math.max(box.left, viewport.left)
      const top = Math.max(box.top, viewport.top)
      const right = Math.min(box.right, viewport.right)
      const bottom = Math.min(box.bottom, viewport.bottom)
      if (right - left > 0.5 && bottom - top > 0.5) {
        obstacles.push({ left, top, right, bottom, width: right - left, height: bottom - top })
      }
    }
    if (workbench !== null) {
      for (const button of workbench.querySelectorAll<HTMLElement>('[data-lr-lesson-pager] .lr-pagerItem')) {
        pushObstacle(button.getBoundingClientRect())
      }
      for (const popup of workbench.querySelectorAll<HTMLElement>('.lr-notePopup')) {
        pushObstacle(popup.getBoundingClientRect())
      }
    }
    const canonical = windowStateRef.current.robot
    const display = avoidRobotObstacles(canonical, viewport, obstacles)
    displayRobotRef.current = display
    applyRobotPosition(display, { rect, scrollLeft, scrollTop })
  }, [applyRobotPosition])

  const setMorphDom = useCallback((mode: 'opening' | 'closing' | null) => {
    const panel = panelRef.current
    if (panel === null) return
    panel.classList.toggle('is-morphing', mode !== null)
    panel.classList.toggle('is-opening', mode === 'opening')
    panel.classList.toggle('is-closing', mode === 'closing')
    if (mode === null) delete panel.dataset.morphing
    else panel.dataset.morphing = mode
  }, [])

  const clearReverseHits = useCallback(() => {
    for (const hit of reverseHitsRef.current) hit.remove()
    reverseHitsRef.current = []
  }, [])

  const clearPanelAnimations = useCallback(() => {
    const panel = panelRef.current
    const catButton = panel?.querySelector<HTMLElement>('.lr-tutorHeadCatBtn') ?? null
    const catSvg = catButton?.querySelector<SVGElement>('.lr-cat') ?? null
    for (const element of [shellRef.current, surfaceRef.current, catButton, catSvg]) {
      if (element === null || typeof element.getAnimations !== 'function') continue
      for (const animation of element.getAnimations()) {
        try { animation.cancel() } catch { /* animation may already be finished */ }
      }
    }
    clearReverseHits()
  }, [clearReverseHits])

  const cancelMorph = useCallback(() => {
    clearPanelAnimations()
    panelAnimRef.current = null
    morphingRef.current = null
    setMorphDom(null)
  }, [clearPanelAnimations, setMorphDom])

  const finishClose = useCallback(() => {
    panelAnimRef.current = null
    morphingRef.current = null
    openingPendingRef.current = false
    clearReverseHits()
    if (longTranscriptActiveRef.current) {
      handoffRef.current = true
      setHandoff(true)
      return
    }
    setMorphDom(null)
    store.getState().setTutorOpen(false)
    window.setTimeout(() => robotRef.current?.focus({ preventScroll: true }), 0)
  }, [clearReverseHits, setMorphDom, store])

  const startMorph = useCallback((mode: 'opening' | 'closing', fromCurrent = false) => {
    const panel = panelRef.current
    const shell = shellRef.current
    if (panel === null || shell === null || typeof shell.animate !== 'function') return false
    const catButton = panel.querySelector<HTMLElement>('.lr-tutorHeadCatBtn')
    const currentShell = readCssTransform(shell)
    const currentCat = readCssTransform(catButton)
    const currentOpacity = readCssOpacity(shell)
    const currentInvert = readCssInvert(catButton)
    const darkTheme = typeof document !== 'undefined' && document.body.hasAttribute('data-ds-dark-theme')
    const closedInvert = darkTheme ? 1 : 0
    const robot = domRectToMorph(robotRef.current?.getBoundingClientRect())
      ?? { left: windowStateRef.current.robot.left, top: windowStateRef.current.robot.top, width: windowStateRef.current.robot.size, height: windowStateRef.current.robot.size }
    clearPanelAnimations()
    if (mode === 'closing') openingPendingRef.current = false
    const targetShell = shellRobotMatrix(panel, robot)
    const targetCat = catRobotMatrix(panel, robot)
    morphingRef.current = mode
    setMorphDom(mode)
    const duration = mode === 'closing' ? 220 : 250
    const easing = 'cubic-bezier(.2,.8,.2,1)'
    const fromShell = mode === 'closing' ? currentShell : fromCurrent ? currentShell : targetShell
    const toShell = mode === 'closing' ? targetShell : IDENTITY_MATRIX
    const fromCat = mode === 'closing' ? currentCat : fromCurrent ? currentCat : targetCat
    const toCat = mode === 'closing' ? targetCat : IDENTITY_MATRIX
    const fromShellOpacity = mode === 'closing' ? currentOpacity : fromCurrent ? currentOpacity : 0
    const toShellOpacity = mode === 'closing' ? 0 : 1
    const fromInvert = mode === 'closing' ? currentInvert : fromCurrent ? currentInvert : closedInvert
    const toInvert = mode === 'closing' ? closedInvert : 1
    const fill = mode === 'closing' ? 'forwards' : 'none'
    const animation = shell.animate(
      [
        { transform: fromShell, opacity: fromShellOpacity },
        { transform: toShell, opacity: toShellOpacity },
      ],
      { duration, easing, fill },
    )
    panelAnimRef.current = animation
    if (mode === 'closing' && typeof document !== 'undefined') {
      const addReverseHit = (box: { left: number; top: number; width: number; height: number } | null) => {
        if (box === null || box.width <= 0 || box.height <= 0) return
        const hit = document.createElement('button')
        hit.type = 'button'; hit.tabIndex = -1; hit.setAttribute('aria-hidden', 'true'); hit.className = 'lr-tutorReverseHit'
        hit.style.left = `${box.left}px`; hit.style.top = `${box.top}px`; hit.style.width = `${box.width}px`; hit.style.height = `${box.height}px`
        hit.addEventListener('click', event => {
          event.preventDefault(); event.stopPropagation()
          reverseCloseRef.current()
        })
        document.body.appendChild(hit)
        reverseHitsRef.current.push(hit)
      }
      addReverseHit(catButton?.getBoundingClientRect() ?? null)
      addReverseHit({ left: robot.left, top: robot.top, width: robot.width, height: robot.height })
    }
    if (catButton !== null && typeof catButton.animate === 'function') {
      catButton.animate(
        [{ transform: fromCat }, { transform: toCat }],
        { duration, easing, fill },
      )
      if (fromInvert !== toInvert) {
        const themedSwitch = !fromCurrent
          && ((mode === 'closing' && fromInvert === 1 && toInvert === 0) || (mode === 'opening' && fromInvert === 0 && toInvert === 1))
        const filterKeyframes = themedSwitch
          ? [
              { filter: `invert(${mode === 'closing' ? 1 : 0})`, offset: 0 },
              { filter: `invert(${mode === 'closing' ? 1 : 0})`, offset: 0.14 },
              { filter: `invert(${mode === 'closing' ? 0 : 1})`, offset: 0.32 },
              { filter: `invert(${mode === 'closing' ? 0 : 1})`, offset: 1 },
            ]
          : [{ filter: `invert(${fromInvert})` }, { filter: `invert(${toInvert})` }]
        catButton.animate(filterKeyframes, { duration, easing, fill })
      }
    }
    animation.finished.then(() => {
      if (panelAnimRef.current !== animation) return
      panelAnimRef.current = null
      morphingRef.current = null
      if (mode === 'closing') finishClose()
      else setMorphDom(null)
    }).catch(() => { /* interrupted by a reverse transition or unmount */ })
    return true
  }, [clearPanelAnimations, finishClose, setMorphDom])

  const requestClose = useCallback(() => {
    if (!store.getState().aiOpen) return
    const panel = panelRef.current
    if (morphingRef.current === 'closing') {
      if (panel === null) { finishClose(); return }
      startMorph('opening', true)
      return
    }
    if (prefersReducedMotion() || panel === null || shellRef.current === null || typeof shellRef.current.animate !== 'function') {
      cancelMorph()
      finishClose()
      return
    }
    if (!startMorph('closing')) { cancelMorph(); finishClose() }
  }, [cancelMorph, finishClose, startMorph, store])
  reverseCloseRef.current = requestClose

  // Consume the opening pending flag only once the dialog DOM is mounted and the morph actually starts.
  const tryStartOpeningMorph = useCallback(() => {
    if (!openingPendingRef.current || !aiOpenRef.current) return false
    if (!windowStateRef.current.placed || morphingRef.current !== null) return false
    if (prefersReducedMotion()) {
      openingPendingRef.current = false
      return false
    }
    if (panelRef.current === null || shellRef.current === null || typeof shellRef.current.animate !== 'function') return false
    if (!startMorph('opening')) return false
    openingPendingRef.current = false
    return true
  }, [startMorph])
  tryStartOpeningMorphRef.current = tryStartOpeningMorph
  const setPanelRef = useCallback((node: HTMLDivElement | null) => {
    panelRef.current = node
    if (node === null) return
    const run = () => { tryStartOpeningMorphRef.current() }
    if (typeof queueMicrotask === 'function') queueMicrotask(run)
    else window.setTimeout(run, 0)
  }, [])

  const triggerSmile = useCallback(() => {
    setSmile(true)
    if (smileTimerRef.current !== undefined) window.clearTimeout(smileTimerRef.current)
    smileTimerRef.current = window.setTimeout(() => {
      smileTimerRef.current = undefined
      setSmile(false)
    }, 650)
  }, [])

  const getViewport = useCallback((): TutorRect => {
    const workbench = robotRef.current?.closest<HTMLElement>('.lr-workbench')
      ?? panelRef.current?.closest<HTMLElement>('.lr-workbench')
      ?? (typeof document === 'undefined' ? null : document.querySelector<HTMLElement>('.lr-workbench'))
    const rect = workbench?.getBoundingClientRect() ?? null
    const vv = window.visualViewport
    return effectiveViewportRect(rect, window.innerWidth || 1024, window.innerHeight || 768, vv ? { offsetLeft: vv.offsetLeft, offsetTop: vv.offsetTop, width: vv.width, height: vv.height } : null)
  }, [])

  const commitWindowState = useCallback((next: TutorWindowState, viewport?: TutorRect) => {
    if (next === windowStateRef.current) return
    windowStateRef.current = next
    setWindowState(next)
    saveTutorWindowState(next, viewport ?? getViewport())
  }, [getViewport])

  const updateWindowState = useCallback((updater: (state: TutorWindowState, viewport: TutorRect) => TutorWindowState) => {
    const viewport = getViewport()
    const next = updater(windowStateRef.current, viewport)
    commitWindowState(next, viewport)
  }, [commitWindowState, getViewport])

  // Restore the unified window state once the reading viewport is measurable.
  useLayoutEffect(() => {
    if (lesson === null) return
    const viewport = getViewport()
    if (!initializedRef.current) {
      initializedRef.current = true
      const restored = loadTutorWindowState(viewport)
      if (restored !== null) {
        windowStateRef.current = restored
        setWindowState(restored)
      } else {
        const clamped = clampTutorWindowState(windowStateRef.current, viewport)
        if (clamped !== windowStateRef.current) {
          windowStateRef.current = clamped
          setWindowState(clamped)
        }
      }
      return
    }
    updateWindowState((state, vp) => clampTutorWindowState(state, vp))
    // Only host/container resize or a new lesson container can affect bounds.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lesson?.key])

  // Respond only to host/workbench size changes; tutorial scrolling never reposition the window.
  useEffect(() => {
    if (typeof window === 'undefined') return undefined
    let frame = 0
    const schedule = () => {
      if (frame !== 0) return
      frame = window.requestAnimationFrame(() => {
        frame = 0
        updateWindowState((state, viewport) => clampTutorWindowState(state, viewport))
      })
    }
    window.addEventListener('resize', schedule)
    const vv = window.visualViewport
    vv?.addEventListener('resize', schedule)
    let observer: ResizeObserver | undefined
    const workbench = robotRef.current?.closest<HTMLElement>('.lr-workbench') ?? (typeof document === 'undefined' ? null : document.querySelector<HTMLElement>('.lr-workbench'))
    if (typeof ResizeObserver !== 'undefined' && workbench !== null) {
      observer = new ResizeObserver(schedule)
      observer.observe(workbench)
    }
    return () => {
      if (frame !== 0) window.cancelAnimationFrame(frame)
      window.removeEventListener('resize', schedule)
      vv?.removeEventListener('resize', schedule)
      observer?.disconnect()
    }
  }, [lesson?.key, updateWindowState])

  // Avoid the pager's real button hit rects while collapsed. Every state-driven change refreshes here;
  // scroll/layout changes are coalesced in the effect below and never trigger React renders.
  useLayoutEffect(() => {
    refreshRobotAvoidance()
  }, [aiOpen, lesson?.key, windowState.robot.left, windowState.robot.top, windowState.robot.size, refreshRobotAvoidance])
  useEffect(() => {
    let frame = 0
    const schedule = () => {
      if (frame !== 0) return
      frame = window.requestAnimationFrame(() => {
        frame = 0
        refreshRobotAvoidance()
      })
    }
    const onScroll = (event: Event) => {
      if (aiOpenRef.current) return
      const workbench = robotRef.current?.closest<HTMLElement>('.lr-workbench')
        ?? (typeof document === 'undefined' ? null : document.querySelector<HTMLElement>('.lr-workbench'))
      if (workbench === null || !(event.target instanceof Node) || !workbench.contains(event.target)) return
      schedule()
    }
    document.addEventListener('scroll', onScroll, true)
    const offAnnotationLayout = onAnnotationLayout(schedule)
    const workbench = robotRef.current?.closest<HTMLElement>('.lr-workbench')
      ?? (typeof document === 'undefined' ? null : document.querySelector<HTMLElement>('.lr-workbench'))
    let observer: MutationObserver | undefined
    if (typeof MutationObserver !== 'undefined' && workbench !== null) {
      observer = new MutationObserver(schedule)
      observer.observe(workbench, { childList: true, subtree: true })
    }
    window.addEventListener('resize', schedule)
    const vv = window.visualViewport
    vv?.addEventListener('resize', schedule)
    return () => {
      if (frame !== 0) window.cancelAnimationFrame(frame)
      document.removeEventListener('scroll', onScroll, true)
      offAnnotationLayout()
      window.removeEventListener('resize', schedule)
      vv?.removeEventListener('resize', schedule)
      observer?.disconnect()
    }
  }, [lesson?.key, refreshRobotAvoidance])

  // First open places around the selection or inward from the launcher; later opens keep the saved frame.
  useLayoutEffect(() => {
    const wasOpen = prevOpenRef.current
    prevOpenRef.current = aiOpen
    if (!aiOpen) {
      notifyTutorLayout()
      return
    }
    if (wasOpen) return
    const anchor = getAnchor?.() ?? store.getState().tutorAnchor ?? null
    const obstacles: TutorRect[] = []
    if (typeof document !== 'undefined') {
      for (const popup of Array.from(document.querySelectorAll<HTMLElement>('.lr-notePopup'))) {
        const rect = popup.getBoundingClientRect()
        if (rect.width > 0.5 && rect.height > 0.5) {
          obstacles.push({ left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height })
        }
      }
    }
    updateWindowState((state, viewport) => openTutorWindow(state, viewport, anchor, obstacles))
  }, [aiOpen, getAnchor, store, updateWindowState])

  // Expand from the launcher frame to the real TutorWindowState frame; close reverses to the launcher.
  useLayoutEffect(() => {
    const wasOpen = prevOpenForMorphRef.current
    prevOpenForMorphRef.current = aiOpen
    if (!aiOpen) {
      openingPendingRef.current = false
      if (morphingRef.current !== null) cancelMorph()
      return
    }
    if (!wasOpen) openingPendingRef.current = true
    tryStartOpeningMorph()
  }, [aiOpen, windowState.placed, cancelMorph, tryStartOpeningMorph])

  // Happy/unread states follow the real model request lifecycle only.
  useEffect(() => {
    const wasRunning = prevRunningRef.current
    prevRunningRef.current = running
    if (wasRunning && !running && !hasError) {
      if (suppressHappyRef.current) return
      if (aiOpen) triggerSmile()
      else setUnread(true)
    }
  }, [running, aiOpen, hasError, triggerSmile])
  useEffect(() => {
    if (!aiOpen) return
    setUnread(false)
    triggerSmile()
  }, [aiOpen, triggerSmile])
  useEffect(() => () => {
    if (smileTimerRef.current !== undefined) window.clearTimeout(smileTimerRef.current)
  }, [])
  useTutorCatGaze(
    [{ head: robotHeadRef, eyes: robotEyesRef }, { head: headerHeadRef, eyes: headerEyesRef }],
    dragging !== null || resizing,
    `${windowState.robot.left},${windowState.robot.top},${windowState.robot.size},${windowState.bubble.left},${windowState.bubble.top},${windowState.bubble.width},${windowState.bubble.height},${maximized ? 1 : 0}`,
  )

  const togglePinned = () => {
    updateWindowState(state => ({ ...state, pinned: !state.pinned }))
  }
  const toggleMaximized = () => {
    updateWindowState((state, viewport) => state.maximized ? restoreTutorWindowSize(state, viewport) : maximizeTutorWindow(state, viewport))
  }

  useEffect(() => () => {
    if (copyTimer.current !== undefined) window.clearTimeout(copyTimer.current)
    resizeCleanupRef.current?.()
    resizeCleanupRef.current = null
    clearPanelAnimations()
  }, [clearPanelAnimations])
  // Robot dragging keeps the shared window state in sync (pinned on first real move).
  useEffect(() => {
    const robot = robotRef.current; if (robot === null) return undefined
    let active: {
      x: number; y: number; moved: boolean
      base: TutorWindowState
      viewport: TutorRect
      host: { rect: DOMRect | null; scrollLeft: number; scrollTop: number }
      left: number; top: number
    } | null = null
    const move = (event: PointerEvent | MouseEvent) => {
      const drag = active; if (drag === null) return
      const dx = event.clientX - drag.x; const dy = event.clientY - drag.y
      if (!drag.moved && Math.hypot(dx, dy) < 3) return
      event.preventDefault()
      if (!drag.moved) { drag.moved = true; setDragging('robot'); robot.dataset.dragging = 'true' }
      const moved = moveWindowRobot(drag.base, drag.left + dx, drag.top + dy, drag.viewport)
      const draft = moved.pinned ? moved : { ...moved, pinned: true }
      windowStateRef.current = draft
      displayRobotRef.current = draft.robot
      applyRobotPosition(draft.robot, drag.host)
    }
    const remove = () => {
      window.removeEventListener('pointermove', move as EventListener, true); window.removeEventListener('mousemove', move as EventListener, true)
      window.removeEventListener('pointerup', finish as EventListener, true); window.removeEventListener('mouseup', finish as EventListener, true)
      window.removeEventListener('pointercancel', finish as EventListener, true)
    }
    const finish = () => {
      const drag = active; active = null; remove(); delete robot.dataset.dragging; setDragging(null)
      if (drag?.moved === true) {
        const final = windowStateRef.current
        setWindowState(final)
        saveTutorWindowState(final, getViewport())
        refreshRobotAvoidance()
        suppressRobotClickRef.current = true; window.setTimeout(() => { suppressRobotClickRef.current = false }, 0)
      }
    }
    const start = (event: PointerEvent | MouseEvent) => {
      if (event.button !== 0 || active !== null) return
      event.preventDefault(); event.stopPropagation()
      const canonical = windowStateRef.current
      const display = displayRobotRef.current
      const base: TutorWindowState = display.left === canonical.robot.left && display.top === canonical.robot.top
        ? canonical
        : { ...canonical, robot: { ...canonical.robot, left: display.left, top: display.top } }
      const workbench = robot.closest<HTMLElement>('.lr-workbench') ?? (typeof document === 'undefined' ? null : document.querySelector<HTMLElement>('.lr-workbench'))
      const host = { rect: workbench?.getBoundingClientRect() ?? null, scrollLeft: workbench?.scrollLeft ?? 0, scrollTop: workbench?.scrollTop ?? 0 }
      active = { x: event.clientX, y: event.clientY, moved: false, base, viewport: getViewport(), host, left: base.robot.left, top: base.robot.top }
      try { if ('pointerId' in event) robot.setPointerCapture(event.pointerId) } catch { /* window listeners remain the fallback */ }
      window.addEventListener('pointermove', move as EventListener, true); window.addEventListener('mousemove', move as EventListener, true)
      window.addEventListener('pointerup', finish as EventListener, true); window.addEventListener('mouseup', finish as EventListener, true)
      window.addEventListener('pointercancel', finish as EventListener, true)
    }
    robot.addEventListener('pointerdown', start as EventListener); robot.addEventListener('mousedown', start as EventListener)
    return () => { remove(); active = null; robot.removeEventListener('pointerdown', start as EventListener); robot.removeEventListener('mousedown', start as EventListener) }
    // Re-attach only when the lesson (and therefore the workbench DOM) changes.
  }, [lesson?.key, applyRobotPosition, getViewport, refreshRobotAvoidance])

  useEffect(() => {
    if (!aiOpen) {
      setTranscriptReady(false)
      setVisibleFrom(null)
      setHandoff(false)
      handoffRef.current = false
      renderedScrollHeightRef.current = 0
      return undefined
    }
    const count = props.thread.messages.length
    if (count <= LONG_TRANSCRIPT_THRESHOLD || transcriptReady) return undefined
    let cancelled = false
    const frame = window.requestAnimationFrame(() => {
      if (cancelled) return
      startTransition(() => {
        setVisibleFrom(Math.max(0, count - INITIAL_TRANSCRIPT_TAIL))
        setTranscriptReady(true)
      })
    })
    return () => { cancelled = true; window.cancelAnimationFrame(frame) }
  }, [aiOpen, transcriptReady, props.thread.messages.length])
  useEffect(() => {
    if (!aiOpen || handoff || !transcriptReady || visibleFrom === null) return undefined
    const count = props.thread.messages.length
    if (count <= LONG_TRANSCRIPT_THRESHOLD) return undefined
    if (visibleFrom > count) {
      setVisibleFrom(Math.max(0, count - INITIAL_TRANSCRIPT_TAIL))
      return undefined
    }
    if (visibleFrom <= 0) return undefined
    let cancelled = false
    const timer = window.setTimeout(() => {
      if (cancelled) return
      startTransition(() => {
        setVisibleFrom(current => current === null ? current : Math.max(0, current - TRANSCRIPT_BATCH))
      })
    }, 16)
    return () => { cancelled = true; window.clearTimeout(timer) }
  }, [aiOpen, handoff, transcriptReady, visibleFrom, props.thread.messages.length])
  useEffect(() => {
    if (!handoff || !aiOpen) return undefined
    const count = props.thread.messages.length
    const current = visibleFrom
    if (current === null || current >= count) {
      const timer = window.setTimeout(() => {
        if (!handoffRef.current) return
        handoffRef.current = false
        setHandoff(false)
        setTranscriptReady(false)
        setVisibleFrom(null)
        store.getState().setTutorOpen(false)
        window.setTimeout(() => robotRef.current?.focus({ preventScroll: true }), 0)
      }, 16)
      return () => window.clearTimeout(timer)
    }
    const batch = Math.min(32, Math.max(4, Math.ceil(count / 10)))
    const timer = window.setTimeout(() => {
      if (!handoffRef.current) return
      startTransition(() => {
        setVisibleFrom(value => value === null ? count : Math.min(count, value + batch))
      })
    }, 16)
    return () => window.clearTimeout(timer)
  }, [handoff, aiOpen, visibleFrom, props.thread.messages.length, store])
  useEffect(() => {
    if (!aiOpen || handoff) return undefined
    if (props.thread.messages.length > LONG_TRANSCRIPT_THRESHOLD && !transcriptReady) return undefined
    const frame = window.requestAnimationFrame(() => {
      const scroller = scrollerRef.current; if (scroller === null) return
      if (!hasOpened.current) { scroller.scrollTop = scroller.scrollHeight; savedScrollTop.current = scroller.scrollTop; stickToBottom.current = true; hasOpened.current = true }
      else scroller.scrollTop = savedScrollTop.current
      renderedScrollHeightRef.current = scroller.scrollHeight
    })
    return () => window.cancelAnimationFrame(frame)
  }, [aiOpen, handoff, transcriptReady, props.thread.messages.length])
  const longTranscript = props.thread.messages.length > LONG_TRANSCRIPT_THRESHOLD
  const showTranscript = !longTranscript || transcriptReady
  const transcriptStart = !longTranscript ? 0 : Math.min(visibleFrom ?? 0, props.thread.messages.length)
  longTranscriptActiveRef.current = longTranscript && transcriptReady && !handoff
  useLayoutEffect(() => {
    if (!aiOpen || handoff || !showTranscript) return
    const scroller = scrollerRef.current; if (scroller === null) return
    const nextHeight = scroller.scrollHeight
    const previousHeight = renderedScrollHeightRef.current
    if (previousHeight > 0 && nextHeight !== previousHeight) {
      scroller.scrollTop = stickToBottom.current
        ? nextHeight - scroller.clientHeight
        : scroller.scrollTop + (nextHeight - previousHeight)
      savedScrollTop.current = scroller.scrollTop
    }
    renderedScrollHeightRef.current = nextHeight
  }, [aiOpen, handoff, showTranscript, transcriptStart, props.thread.messages.length])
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
    area.style.height = 'auto'; area.style.height = Math.min(100, Math.max(43, area.scrollHeight)) + 'px'
  }, [aiInput, aiOpen, effectiveWidth])
  useEffect(() => {
    const last = props.thread.messages[props.thread.messages.length - 1]
    if (last?.role === 'user' && lastUserKey.current !== last.key) {
      lastUserKey.current = last.key
      stickToBottom.current = true
    }
    if (!aiOpen || !stickToBottom.current) return
    const scroller = scrollerRef.current
    if (scroller !== null) { scroller.scrollTop = scroller.scrollHeight; savedScrollTop.current = scroller.scrollTop; renderedScrollHeightRef.current = scroller.scrollHeight }
  }, [aiOpen, props.thread.messages, props.thread.streamingText])
  const onLocateRef = useRef(props.onLocate); onLocateRef.current = props.onLocate
  const handleLocate = useCallback((reference: TutorReference) => { onLocateRef.current(reference) }, [])
  const handleCopy = useCallback(async (event: MouseEvent<HTMLButtonElement>, message: TutorMessage) => {
    const ok = await copyText(message.text, event.currentTarget.closest<HTMLElement>('.lr-root'))
    setCopyState({ key: message.key, ok })
    if (copyTimer.current !== undefined) window.clearTimeout(copyTimer.current)
    copyTimer.current = window.setTimeout(() => setCopyState(null), 1500)
    store.getState().showNotice(ok ? t('code.copied') : t('code.copyFailedRetry'), ok ? 'success' : 'error')
  }, [store, t])
  if (lesson === null) return null

  const onBubbleDragStart = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    if (morphingRef.current === 'closing') return
    const target = event.target as Element | null
    if (target?.closest('button,a,input,textarea,select,[role="button"]') != null) return
    const panel = panelRef.current; if (panel === null) return
    if (morphingRef.current === 'opening') cancelMorph()
    event.preventDefault(); event.stopPropagation()
    const viewport = getViewport()
    const base = windowStateRef.current.maximized ? restoreTutorWindowSize(windowStateRef.current, viewport) : windowStateRef.current
    const start = { x: event.clientX, y: event.clientY, left: base.bubble.left, top: base.bubble.top, viewport, base }
    let moved = false
    const move = (ev: globalThis.MouseEvent) => {
      const dx = ev.clientX - start.x; const dy = ev.clientY - start.y
      if (Math.hypot(dx, dy) < 2) return
      ev.preventDefault()
      if (!moved) { moved = true; setDragging('bubble'); panel.dataset.dragging = 'true' }
      const movedState = moveWindowBubble(start.base, start.left + dx, start.top + dy, start.viewport)
      const draft = movedState.pinned ? movedState : { ...movedState, pinned: true }
      windowStateRef.current = draft
      applyBubbleDom(draft)
    }
    const finish = () => {
      window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', finish)
      delete panel.dataset.dragging; setDragging(null)
      if (moved) {
        const final = windowStateRef.current
        setWindowState(final)
        saveTutorWindowState(final, getViewport())
      }
    }
    window.addEventListener('mousemove', move); window.addEventListener('mouseup', finish)
  }

  const applyResize = (clientX: number, clientY: number) => {
    const drag = resizeRef.current; if (drag === null) return
    let next: TutorWindowState
    if (drag.mode === 'northwest') {
      next = resizeTutorWindowFromTopLeft(
        drag.base,
        drag.base.bubble.left + (clientX - drag.x),
        drag.base.bubble.top + (clientY - drag.y),
        drag.viewport,
      )
    } else {
      const width = drag.mode === 'height' ? undefined : drag.width + (clientX - drag.x)
      const height = drag.mode === 'width' ? undefined : drag.height + (clientY - drag.y)
      next = resizeTutorWindow(drag.base, {
        ...(width === undefined ? {} : { width }),
        ...(height === undefined ? {} : { height }),
      }, drag.viewport)
    }
    if (next === windowStateRef.current) return
    drag.changed = true
    windowStateRef.current = next
    applyBubbleDom(next)
  }
  const onResizeStart = (mode: 'width' | 'height' | 'both' | 'northwest') => (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    if (morphingRef.current === 'closing') return
    event.preventDefault(); event.stopPropagation()
    if (morphingRef.current === 'opening') cancelMorph()
    const panel = panelRef.current
    setResizing(true)
    if (panel !== null) panel.dataset.resizing = 'true'
    const frame = windowStateRef.current.bubble
    resizeRef.current = { x: event.clientX, y: event.clientY, width: frame.width, height: frame.height, mode, base: windowStateRef.current, viewport: getViewport(), changed: false }
    const handle = event.currentTarget
    try { handle.setPointerCapture(event.pointerId) } catch { /* window listeners remain the fallback */ }
    const move = (ev: PointerEvent) => { ev.preventDefault(); applyResize(ev.clientX, ev.clientY) }
    const commit = (drag: NonNullable<typeof resizeRef.current>) => {
      if (drag.changed) {
        const final = windowStateRef.current
        setWindowState(final)
        saveTutorWindowState(final, getViewport())
      }
    }
    const finish = (ev: PointerEvent) => {
      const drag = resizeRef.current
      remove()
      if (drag === null) return
      resizeRef.current = null
      setResizing(false)
      if (panel !== null) delete panel.dataset.resizing
      commit(drag)
      try { handle.releasePointerCapture(ev.pointerId) } catch { /* optional */ }
    }
    const blur = () => {
      const drag = resizeRef.current
      if (drag === null) return
      resizeRef.current = null
      setResizing(false)
      if (panel !== null) delete panel.dataset.resizing
      commit(drag)
      remove()
    }
    const remove = () => {
      window.removeEventListener('pointermove', move, true)
      window.removeEventListener('pointerup', finish, true)
      window.removeEventListener('pointercancel', finish, true)
      window.removeEventListener('blur', blur)
      resizeCleanupRef.current = null
    }
    resizeCleanupRef.current = () => {
      remove()
      if (panel !== null) delete panel.dataset.resizing
      resizeRef.current = null
    }
    window.addEventListener('pointermove', move, true)
    window.addEventListener('pointerup', finish, true)
    window.addEventListener('pointercancel', finish, true)
    window.addEventListener('blur', blur)
  }
  const onResizeKeyDown = (axis: 'width' | 'height', event: ReactKeyboardEvent<HTMLDivElement>) => {
    const valid = axis === 'width' ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown']
    if (!valid.includes(event.key)) return
    event.preventDefault()
    const delta = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 24 : -24
    updateWindowState((state, viewport) => resizeTutorWindow(state, axis === 'width'
      ? { width: state.bubble.width + delta }
      : { height: state.bubble.height + delta }, viewport))
  }
  const onResizeNWKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return
    event.preventDefault()
    const dx = event.key === 'ArrowLeft' ? -24 : event.key === 'ArrowRight' ? 24 : 0
    const dy = event.key === 'ArrowUp' ? -24 : event.key === 'ArrowDown' ? 24 : 0
    updateWindowState((state, viewport) => resizeTutorWindowFromTopLeft(
      state,
      state.bubble.left + dx,
      state.bubble.top + dy,
      viewport,
    ))
  }
  const pending = props.feedbacks?.some(item => item.kind === 'pending') === true
  const canSend = !running && !pending && aiInput.trim() !== ''
  const canStop = running && props.onStop !== undefined
  const send = () => {
    if (!canSend || composingRef.current) return
    suppressHappyRef.current = false
    props.onSubmit()
    textareaRef.current?.focus({ preventScroll: true })
  }
  const stop = () => {
    suppressHappyRef.current = true
    props.onStop?.()
  }
  const toggleCollapse = () => {
    if (handoffRef.current) {
      handoffRef.current = false
      setHandoff(false)
      setTranscriptReady(false)
      setVisibleFrom(null)
      if (morphingRef.current !== null) cancelMorph()
      if (!startMorph('opening', true)) store.getState().setTutorOpen(false)
      return
    }
    if (morphingRef.current === 'closing') requestClose()
    else if (aiOpen) requestClose()
  }
  const robotShownOpen = aiOpen
  const activateRobot = () => {
    if (suppressRobotClickRef.current) { suppressRobotClickRef.current = false; return }
    if (handoffRef.current) {
      handoffRef.current = false
      setHandoff(false)
      setTranscriptReady(false)
      setVisibleFrom(null)
      store.getState().setTutorOpen(false)
      window.setTimeout(() => {
        if (!store.getState().aiOpen) {
          props.onComposerOpen?.()
          store.getState().setTutorOpen(true)
        }
      }, 0)
      return
    }
    if (!aiOpen) props.onComposerOpen?.()
    store.getState().setTutorOpen(!aiOpen)
  }
  const empty = props.thread.messages.length === 0 && props.thread.streamingText === ''
  const bubbleStyle: CSSProperties = {
    left: liveWindowState.bubble.left,
    top: liveWindowState.bubble.top,
    width: liveWindowState.bubble.width,
    height: liveWindowState.bubble.height,
    maxHeight: liveWindowState.bubble.height,
  }
  // The launcher is absolutely positioned inside the same .lr-workbench that owns reading.
  // Convert viewport placement coordinates to local workbench coordinates; position:fixed inside
  // the DSH pane did not paint at the same coordinates used by drag events.
  const workbenchHost = robotRef.current?.closest<HTMLElement>('.lr-workbench')
    ?? (typeof document === 'undefined' ? null : document.querySelector<HTMLElement>('.lr-workbench'))
  const workbenchRect = workbenchHost?.getBoundingClientRect()
  const displayRobot = displayRobotRef.current
  const robotStyle: CSSProperties = {
    left: displayRobot.left - (workbenchRect?.left ?? 0) + (workbenchHost?.scrollLeft ?? 0),
    top: displayRobot.top - (workbenchRect?.top ?? 0) + (workbenchHost?.scrollTop ?? 0),
    width: displayRobot.size,
    height: displayRobot.size,
  }
  const streamingMarkdown = props.thread.streamingText === '' ? '' : stabilizeStreamingMarkdown(props.thread.streamingText)
  return (
    <>
      <div
        ref={robotRef}
        className={'lr-tutorRobot' + (robotShownOpen ? ' is-open' : '') + (liveWindowState.direction === 'sheet' ? ' is-sheet' : '') + ' is-' + catState}
        style={robotStyle}
        aria-label={t('ai.toggle')}
        aria-pressed={robotShownOpen}
        aria-expanded={robotShownOpen}
        title={t('ai.title')}
        data-lr-tutor-robot=""
        data-placement={liveWindowState.direction}
        data-cat-state={catDataState}
        data-dragging={dragging === 'robot' ? 'true' : undefined}
        role="button"
        tabIndex={0}
        onClick={activateRobot}
        onKeyDown={event => { if (event.key !== "Enter" && event.key !== " ") return; event.preventDefault(); activateRobot() }}
      >
        <TutorCatAvatar size={displayRobot.size} state={catState} headRef={robotHeadRef} eyesRef={robotEyesRef} />
      </div>
      <Dialog.Root open={aiOpen} onOpenChange={open => { if (!open) { if (aiOpen) requestClose() } else if (!aiOpen) store.getState().setTutorOpen(true) }} modal={false}>
        <Dialog.Content
          ref={setPanelRef}
          className={'lr-tutor lr-tutorBubble' + (liveWindowState.direction === 'sheet' ? ' is-sheet' : '') + (maximized ? ' is-maximized' : '') + (pinned ? ' is-pinned' : '')}
          style={bubbleStyle}
          data-direction={liveWindowState.direction}
          data-mode={maximized ? 'expanded' : liveWindowState.direction === 'sheet' ? 'sheet' : liveWindowState.direction === 'default' ? 'default' : 'floating'}
          data-pinned={pinned}
          data-dragging={dragging === 'bubble' ? 'true' : undefined}
          data-resizing={resizing ? 'true' : undefined}
          data-cat-state={catDataState}
          onPointerDownOutside={event => event.preventDefault()}
          onInteractOutside={event => event.preventDefault()}
          onEscapeKeyDown={event => { event.preventDefault(); if (!composingRef.current && morphingRef.current !== 'closing') requestClose() }}
        >
          <button type="button" className="lr-tutorHeadCatBtn" aria-label={t('ai.collapse')} title={t('ai.collapse')} aria-expanded={aiOpen} onClick={() => {
            if (Date.now() - suppressReverseClickRef.current < 400) return
            toggleCollapse()
          }} onPointerDown={event => {
            if (morphingRef.current !== 'closing' || event.button !== 0) return
            event.preventDefault(); event.stopPropagation()
            suppressReverseClickRef.current = Date.now()
            reverseCloseRef.current()
          }}>
            <TutorCatAvatar size={33} state={catState} headRef={headerHeadRef} eyesRef={headerEyesRef} />
          </button>
          <div ref={shellRef} className="lr-tutorShell">
          <div ref={surfaceRef} className="lr-tutorSurface">
            <Dialog.Title className="lr-srOnly">{t('ai.title')}</Dialog.Title>
            <Dialog.Description className="lr-srOnly">{t('ai.emptyBody')}</Dialog.Description>
            <div className="lr-tutorHead" data-drag-handle="" title={t('ai.dragPanel')} onMouseDown={onBubbleDragStart}>
              <span className="lr-tutorTitle"><span className="lr-tutorName">{t('ai.catName')}</span><small className="lr-tutorSubtitle">{t('ai.catRole')}</small></span>
              <span className="lr-tutorHeadActions">
                <button type="button" className="lr-tutorPinBtn" aria-label={pinned ? t('ai.unpin') : t('ai.pin')} title={pinned ? t('ai.unpin') : t('ai.pin')} aria-pressed={pinned} onClick={togglePinned}><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={pinned ? 'M12 17v4M7 3h10l-1.5 7H8.5L7 3ZM8.5 10h7l1 7h-9l1-7Z' : 'M12 17v4M7 3h10l-1.5 7H8.5L7 3ZM8.5 10h7l1 7h-9l1-7Z'} /></svg></button>
                <button type="button" className="lr-tutorMaxBtn" aria-label={maximized ? t('ai.restoreSize') : t('ai.maximize')} title={maximized ? t('ai.restoreSize') : t('ai.maximize')} aria-pressed={maximized} onClick={toggleMaximized}><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={maximized ? 'M10 4V10H4M14 20V14H20M10 10L4 4M14 14L20 20' : 'M4 10V4H10M14 20H20V14M4 4L10 10M20 20L14 14'} /></svg></button>
                <Dialog.Close asChild><IconButton icon="close" label={t('ai.close')} tooltip={false} className="lr-tutorClose" /></Dialog.Close>
              </span>
            </div>
            <div className="lr-tutorBody" ref={scrollerRef} aria-live="polite" onScroll={() => { const scroller = scrollerRef.current; if (scroller === null) return; savedScrollTop.current = scroller.scrollTop; renderedScrollHeightRef.current = scroller.scrollHeight; stickToBottom.current = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop < 36; setAway(!stickToBottom.current) }}>
              {empty ? <div className="lr-tutorEmpty"><div className="lr-tutorEmptyTitle">{t('ai.emptyTitle')}</div><p className="lr-tutorEmptyText">{t('ai.emptyBody')}</p></div> : null}
              {showTranscript ? (
                <TutorMessageList
                  messages={props.thread.messages}
                  startIndex={transcriptStart}
                  lesson={lesson}
                  copiedKey={copyState?.ok === true ? copyState.key : null}
                  copyErrorKey={copyState !== null && !copyState.ok ? copyState.key : null}
                  onLocate={handleLocate}
                  onCopy={handleCopy}
                />
              ) : null}
              {props.thread.streamingText === '' ? null : <TutorStreamingAnswer streamingMarkdown={streamingMarkdown} />}
            </div>
            <div className={'lr-tutorDock' + (running ? ' is-busy' : '') + (hasError ? ' is-error' : '')}>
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
                  <div className="lr-citationHead"><button type="button" className="lr-citationTitle" onClick={() => { if (composerReference !== null) handleLocate(composerReference) }} title={t('ai.locate')}>{quoteTitle}</button><button type="button" className="lr-citationClose" aria-label={t('ai.removeQuote')} title={t('ai.removeQuote')} onClick={() => store.getState().setAiQuote(null)}><Icon name="close" size={14} /></button></div>
                  <div className={'lr-citationText' + (aiQuote.source === 'code' ? ' is-code' : '')} tabIndex={0} title={aiQuote.text}>{aiQuote.text}</div>
                </div>
              )}
              <div className="lr-tutorComposer">
                <textarea ref={textareaRef} className="lr-tutorTextarea" value={aiInput} rows={1} style={{ maxHeight: 100 }} placeholder={t('ai.placeholder')} aria-label={t('ai.inputLabel')} onChange={event => { props.onComposerInput?.(); store.getState().setAiInput(event.target.value) }} onCompositionStart={() => { composingRef.current = true }} onCompositionEnd={() => { composingRef.current = false }} onKeyDown={event => { if (composingRef.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return; if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); send() } }} />
                <div className="lr-tutorComposerFoot">
                  <span className="lr-tutorHint" title={t('ai.enterHint')}>
                    <Icon name="book" size={14} />
                    {running ? <><span className="lr-tutorThinkingDots" aria-hidden="true"><i /><i /><i /></span>{t('ai.sending')}</> : t('ai.thisLesson')}
                  </span>
                  <button type="button" className="lr-sendBtn" onClick={canStop ? stop : send} disabled={!canStop && !canSend}
                    aria-label={canStop ? t('draft.stop') : t('ai.send')} title={canStop ? t('draft.stop') : t('ai.send')}>
                    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      {canStop ? <rect x="6" y="6" width="12" height="12" rx="1" fill="currentColor" stroke="none" /> : <path d="M12 20V4M5 11l7-7 7 7" />}
                    </svg>
                  </button>
                </div>
              </div>
            </div>
          </div>
          </div>
          <div className="lr-tutorResizeNW" role="separator" aria-orientation="vertical" aria-label={t('ai.resizeTopLeft')} aria-valuenow={Math.round(effectiveWidth)} tabIndex={0} onPointerDown={onResizeStart('northwest')} onKeyDown={event => onResizeNWKeyDown(event)}>
            <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 17L17 3M10 17L17 10" /></svg>
          </div>
          <div className="lr-tutorResize" role="separator" aria-orientation="vertical" aria-label={t('ai.resize')} aria-valuemin={TUTOR_MIN_WIDTH} aria-valuemax={TUTOR_RESIZE_MAX_WIDTH} aria-valuenow={effectiveWidth} tabIndex={0} onPointerDown={onResizeStart('width')} onKeyDown={event => onResizeKeyDown('width', event)}><span /></div>
          <div className="lr-tutorResizeHeight" role="separator" aria-orientation="horizontal" aria-label={t('ai.resizeHeight')} aria-valuemin={TUTOR_RESIZE_MIN_HEIGHT} aria-valuemax={Math.max(liveWindowState.bubble.height, TUTOR_RESIZE_MIN_HEIGHT)} aria-valuenow={liveWindowState.bubble.height} tabIndex={0} onPointerDown={onResizeStart('height')} onKeyDown={event => onResizeKeyDown('height', event)}><span /></div>
          <div className="lr-tutorResizeCorner" role="separator" aria-orientation="vertical" aria-label={t('ai.resizeCorner')} aria-valuenow={Math.round(effectiveWidth)} tabIndex={0} onPointerDown={onResizeStart('both')} onKeyDown={event => onResizeKeyDown('width', event)} />
        </Dialog.Content>
      </Dialog.Root>
    </>
  )
}
