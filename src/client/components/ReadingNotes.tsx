import { extractNote } from '../lib/note-summary'
import { isTypingInFormControl } from '@/client/lib/selection-guard'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import type { LibraryLesson } from '@/shared/types'
import type { TutorAnchor } from '@/client/types'
import type { TutorMessage } from '@/client/lib/tutor'
import { copyText } from '@/client/lib/clipboard'
import { selectionAnchorFromRange } from '@/client/lib/tutor-placement'
import { readableTextFromRange } from '@/client/lib/selection-text'
import {
  annotationContainsSelection,
  annotationStorageKey,
  createFollowUp,
  followUpMatches,
  type AnnotationFollowUp,
  type AnnotationIntent,
  type AnnotationAskRequest,
  type ReadingNote,
} from '@/client/lib/annotation'
import {
  annotationSyncFailureMessage,
  enqueueAnnotationSync,
  syncAnnotationPersonalNote,
} from '@/client/lib/annotation-sync'
import {
  placeAnnotationToolbar,
  placeNotePopup,
  visibleFloatingObstacles,
  visibleViewportRect,
} from '@/client/lib/annotation-placement'
import {
  notifyAnnotationLayout,
  onAnnotationHighlightClear,
  onTutorLayout,
} from '@/client/lib/layout-events'
import { LessonMarkdown } from './LessonMarkdown'
import { Icon } from './Icon'
import { TUTOR_CAT_BODY_PATH } from './TutorCatAvatar'
import { PersonalBubbles } from './PersonalBubbles'
import {
  deletePersonalAnnotation,
  lastLineAnchorFromRects,
  personalBubbleMeta,
  personalBubbleText,
  readAnnotationVisibility,
  readReadingNotes,
  writeAnnotationVisibility,
  restorePersonalAnnotation,
  subscribeAnnotationVisibility,
  updatePersonalAnnotationColor,
  updatePersonalAnnotationOffset,
  updatePersonalAnnotationText,
  writeReadingNotes,
  type AnnotationVisibility,
  type DeletedPersonalAnnotation,
  type PersonalBubbleColor,
  type PersonalBubbleOffset,
} from '@/client/lib/personal-annotation-store'

type EditNote = (note: ReadingNote, field: 'summary' | 'editedAnswer', value: string) => boolean
export const ANNOTATE_SELECTION_EVENT = 'lr:annotate-selection'
export const APPEND_READING_NOTE_EVENT = 'lr:append-reading-note'
type AnnotateRequest = {
  text: string
  heading: string
  answer?: string
  source?: 'readme' | 'code'
  lineStart?: number | null
  lineEnd?: number | null
  fileIndex?: number | null
  fileId?: string | null
  done: (result: string) => void
}
type Request = {
  quote: string
  answer: string
  summary?: string
  heading: string
  answerOnly?: boolean
  source?: 'readme' | 'code'
  lineStart?: number | null
  lineEnd?: number | null
  fileIndex?: number | null
  fileId?: string | null
  done: (label: string) => void
}
export interface AppendNoteResult {
  status: 'saved' | 'warning' | 'error'
  message: string
}
type AppendRequest = {
  annotationId: string
  courseId?: string
  lessonId?: string
  question?: string
  answer: string
  selectedText?: string
  requestId?: string
  summary?: string
  done: (result: AppendNoteResult) => void
}
const eventName = 'lr:save-reading-note'
const PICK_HIGHLIGHT = 'lr-note-pick'

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function quotePattern(quote: string): RegExp | null {
  const tokens = quote.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean)
  return tokens.length === 0 ? null : new RegExp(tokens.map(escapeRegExp).join('\\s+'))
}

function blockTextMap(el: HTMLElement) {
  const chars: Array<{ node: Text; offset: number } | null> = []
  const lines: Array<number | null> = []
  let text = ''
  const codeBlock = el.matches('.lr-codeBlock')
  const parts = codeBlock ? Array.from(el.querySelectorAll<HTMLElement>('.lr-codeText')) : [el]
  parts.forEach((part, index) => {
    const lineValue = codeBlock ? Number(part.closest<HTMLElement>('.lr-codeLine')?.dataset.line ?? index + 1) : null
    const lineNumber = Number.isFinite(lineValue) ? lineValue : index + 1
    const walker = document.createTreeWalker(part, NodeFilter.SHOW_TEXT)
    let node: Node | null
    while ((node = walker.nextNode()) !== null) {
      const value = node.textContent ?? ''
      for (let offset = 0; offset < value.length; offset += 1) {
        text += value[offset]
        chars.push({ node: node as Text, offset })
        lines.push(codeBlock ? lineNumber : null)
      }
    }
    if (codeBlock && index < parts.length - 1) {
      text += '\n'
      chars.push(null)
      lines.push(null)
    }
  })
  return { text, chars, lines }
}

// Paint the saved excerpt without inserting marks into selectable Markdown.
function excerptRanges(el: HTMLElement, _block: string, quote: string, lineStart?: number | null, lineEnd?: number | null) {
  const pattern = quotePattern(quote)
  if (pattern === null) return []
  const { text, chars, lines } = blockTextMap(el)
  const flags = pattern.flags.includes('g') ? pattern.flags : pattern.flags + 'g'
  const regex = new RegExp(pattern.source, flags)
  const found: Array<{ start: number; end: number; lineStart: number | null; lineEnd: number | null }> = []
  let match: RegExpExecArray | null
  while ((match = regex.exec(text)) !== null) {
    const start = match.index
    const end = start + match[0].length
    let firstLine: number | null = null
    let lastLine: number | null = null
    for (let index = start; index < end; index += 1) {
      const lineNumber = lines[index]
      if (lineNumber === null || lineNumber === undefined) continue
      if (firstLine === null) firstLine = lineNumber
      lastLine = lineNumber
    }
    found.push({ start, end, lineStart: firstLine, lineEnd: lastLine })
    if (match[0] === '') regex.lastIndex += 1
  }
  let candidates = found
  if (typeof lineStart === 'number') {
    const targetEnd = typeof lineEnd === 'number' ? lineEnd : lineStart
    const ranged = candidates.filter(item => item.lineStart !== null && item.lineEnd !== null && item.lineEnd >= lineStart && item.lineStart <= targetEnd)
    if (ranged.length > 0) candidates = ranged
  }
  if (candidates.length !== 1) return []
  const span = candidates[0]!
  const ranges: Range[] = []
  let current: { node: Text; start: number; end: number } | null = null
  const flush = () => {
    if (current === null) return
    const r = document.createRange()
    r.setStart(current.node, current.start)
    r.setEnd(current.node, current.end)
    ranges.push(r)
    current = null
  }
  for (let index = span.start; index < span.end; index += 1) {
    const pos = chars[index]
    if (pos === null || pos === undefined) { flush(); continue }
    if (current !== null && current.node === pos.node && pos.offset === current.end) {
      current.end = pos.offset + 1
    } else {
      flush()
      current = { node: pos.node, start: pos.offset, end: pos.offset + 1 }
    }
  }
  flush()
  return ranges
}

function highlightNotes(ranges: Range[], name: string) {
  const registry = window.CSS?.highlights
  if (!registry || typeof Highlight === 'undefined' || !ranges.length) return () => { }
  const group = registry.get(name) ?? new Highlight()
  group.priority = -1
  ranges.forEach(r => group.add(r))
  registry.set(name, group)
  return () => {
    ranges.forEach(r => group.delete(r))
    if (!group.size && registry.get(name) === group) registry.delete(name)
  }
}

function paintPickHighlight(range: Range | null): boolean {
  if (typeof window === 'undefined') return false
  const registry = window.CSS?.highlights
  if (!registry || typeof Highlight === 'undefined') return false
  try {
    if (range === null) { registry.delete(PICK_HIGHLIGHT); return true }
    const group = new Highlight()
    group.priority = 2
    group.add(range.cloneRange())
    registry.set(PICK_HIGHLIGHT, group)
    return true
  } catch {
    return false
  }
}

function blocks(article: HTMLElement) {
  return Array.from(article.querySelectorAll<HTMLElement>('.lr-mdP,.lr-codeBlock'))
    .filter(el => !el.closest('[data-note]')).map(el => {
      const codeLines = el.matches('.lr-codeBlock') ? Array.from(el.querySelectorAll<HTMLElement>('.lr-codeLine')) : []
      const firstLine = codeLines.length === 0 ? null : Number(codeLines[0]!.dataset.line ?? 1)
      const lastLine = codeLines.length === 0 ? null : Number(codeLines[codeLines.length - 1]!.dataset.line ?? codeLines.length)
      return {
        el, heading: el.dataset.headingId || '',
        text: el.matches('.lr-codeBlock') ? Array.from(el.querySelectorAll('.lr-codeText'), n => n.textContent).join('\n') : el.textContent || '',
        lineStart: firstLine === null || !Number.isFinite(firstLine) ? null : firstLine,
        lineEnd: lastLine === null || !Number.isFinite(lastLine) ? null : lastLine,
      }
    })
}
function match(article: HTMLElement, quote: string, heading: string, block?: string, lineStart?: number | null, lineEnd?: number | null) {
  const pattern = quotePattern(quote)
  const matches = blocks(article).filter(b => {
    if (block) return b.text === block || b.text.replace(/\s+/g, ' ').trim() === block.replace(/\s+/g, ' ').trim()
    return pattern !== null && pattern.test(b.text)
  })
  const local = heading ? matches.filter(b => b.heading === heading) : []
  let targets = local.length ? local : matches
  if (typeof lineStart === 'number') {
    const targetEnd = typeof lineEnd === 'number' ? lineEnd : lineStart
    const ranged = targets.filter(b => b.lineStart !== null && b.lineEnd !== null && b.lineEnd >= lineStart && b.lineStart <= targetEnd)
    if (ranged.length > 0) targets = ranged
  }
  return targets.length === 1 ? targets[0] : null
}

function readNotes(key: string): ReadingNote[] {
  return readReadingNotes(key)
}

/** Accurate DOMRect of the quote's last text/code line, used by PersonalBubbles anchors. */
function personalAnchorFor(article: HTMLElement | null, note: ReadingNote): DOMRect | null {
  if (article === null || !article.isConnected || note.answerOnly === true) return null
  const target = match(article, note.quote, note.heading, note.block, note.lineStart, note.lineEnd)
  if (target === null) return null
  const rects = excerptRanges(target.el, target.text, note.quote, note.lineStart, note.lineEnd).flatMap(range => {
    const getRects = (range as Range & { getClientRects?: () => ArrayLike<DOMRect> }).getClientRects
    return typeof getRects === 'function' ? Array.from(getRects.call(range)) : []
  })
  return lastLineAnchorFromRects(rects)
}

export function SaveReadingNote({ message, lesson }: { message: TutorMessage; lesson: LibraryLesson }) {
  const [label, setLabel] = useState('')
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState('')
  const box = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const r = message.reference
  const anchor = r && r.source === 'readme' && r.courseId === lesson.courseId && r.lessonId === lesson.id && r.selectionText.trim() ? r : null
  useEffect(() => { if (label) { const id = setTimeout(() => setLabel(''), 2800); return () => clearTimeout(id) } }, [label])
  useEffect(() => {
    if (!open) return
    const close = (e: Event) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('pointerdown', close)
    box.current?.scrollIntoView?.({ block: 'nearest' })
    return () => document.removeEventListener('pointerdown', close)
  }, [open])
  const save = (summary?: string) => {
    const target = box.current?.closest('.lr-root')?.querySelector('[data-reading-notes]')
    if (!target) { setLabel('请先打开讲义'); return }
    const handled = target.dispatchEvent(new CustomEvent<Request>(eventName, {
      cancelable: true, detail: {
        quote: anchor?.selectionText ?? '', answer: message.text, summary, heading: anchor?.headingId ?? '', answerOnly: anchor === null, done: (result) => {
          setLabel(result)
          if (result.startsWith('已')) setOpen(false)
        },
        ...(anchor === null ? {} : {
          source: anchor.source, lineStart: anchor.lineStart, lineEnd: anchor.lineEnd,
          fileIndex: anchor.fileIndex, fileId: anchor.fileId,
        }),
      },
    }))
    if (handled) setLabel('标注尚未就绪')
  }
  return <div ref={box} className={'lr-noteChoice' + (open ? ' is-open' : '')} onKeyDown={e => {
    if (e.key === 'Escape' && !e.nativeEvent.isComposing) { e.stopPropagation(); setOpen(false); trigger.current?.focus() }
  }}>
    <button ref={trigger} type="button" className="lr-tutorAction lr-saveNote" aria-expanded={open} onClick={() => {
      if (!open) { setLabel(''); setDraft(message.summary || extractNote(message.text)) }
      setOpen(!open)
    }}><Icon name="book" size={14} /><span aria-live="polite">{label || '保存为标注'}</span><Icon name="expand" size={14} /></button>
    {open && <div className="lr-noteOptions">
      <label>提炼要点<small>{message.summary ? '助教提炼' : anchor ? '原文摘句' : '回答摘句'} · 可编辑</small>
      <textarea aria-label="标注要点" value={draft} rows={3} placeholder="没有合适的摘句，可手动填写要点" maxLength={200}
        onChange={e => setDraft(e.target.value)} /></label>
      <div><button type="button" onClick={() => save()}>保存全文</button>
        <button type="button" disabled={!draft.trim()} onClick={() => save(draft.trim())}>保存要点</button></div>
    </div>}
  </div>
}

/** Explicitly append a tutor answer to the original annotation it followed up on. */
export function AppendReadingNote({ message, lesson }: { message: TutorMessage; lesson: LibraryLesson }) {
  const reference = message.reference ?? null
  const annotationId = reference?.annotationId
  const sameLesson = reference !== null && reference.courseId === lesson.courseId && reference.lessonId === lesson.id
  const [pending, setPending] = useState(false)
  const [result, setResult] = useState<AppendNoteResult | null>(null)
  const boxRef = useRef<HTMLDivElement>(null)
  const aliveRef = useRef(true)
  useEffect(() => {
    aliveRef.current = true
    return () => { aliveRef.current = false }
  }, [])
  useEffect(() => { setResult(null) }, [message.key])
  if (annotationId === undefined) return null
  const append = () => {
    if (pending || !sameLesson) {
      if (!sameLesson) setResult({ status: 'error', message: '请回到原课时后再追加到标注。' })
      return
    }
    const target = boxRef.current?.closest('.lr-root')?.querySelector<HTMLElement>('[data-reading-notes]')
    if (!target) { setResult({ status: 'error', message: '标注尚未就绪，回答仍保留在对话中，可稍后重试。' }); return }
    setPending(true)
    setResult(null)
    let settled = false
    const finish = (outcome: AppendNoteResult) => {
      if (settled) return
      settled = true
      if (!aliveRef.current) return
      setPending(false)
      setResult(outcome)
    }
    let unhandled = true
    try {
      unhandled = target.dispatchEvent(new CustomEvent<AppendRequest>(APPEND_READING_NOTE_EVENT, {
        cancelable: true,
        detail: {
          annotationId,
          courseId: reference.courseId,
          lessonId: reference.lessonId,
          question: message.question ?? '',
          answer: message.text,
          ...(reference.selectedText === undefined ? {} : { selectedText: reference.selectedText }),
          ...(message.requestId === undefined || message.requestId === null ? {} : { requestId: message.requestId }),
          ...(message.summary === undefined ? {} : { summary: message.summary }),
          done: finish,
        },
      }))
    } catch {
      unhandled = true
    }
    if (unhandled) finish({ status: 'error', message: '标注尚未就绪，回答仍保留在对话中，可稍后重试。' })
  }
  const savedMessage = result?.status === 'saved' ? result.message : null
  const label = pending ? '正在追加…' : savedMessage ?? '追加到标注'
  return <div ref={boxRef} className="lr-appendNote">
    <button
      type="button"
      className={'lr-tutorAction lr-appendNoteBtn' + (savedMessage !== null ? ' is-saved' : '')}
      disabled={pending || !sameLesson}
      title={sameLesson ? '把这次回答追加到它来自的原标注' : '请回到原课时后再追加到原标注'}
      onClick={append}
    >
      <Icon name={savedMessage !== null ? 'check' : 'noteAdd'} size={14} />
      <span aria-live="polite">{label}</span>
    </button>
    {result !== null && result.status !== 'saved' ? (
      <span className={'lr-appendNoteStatus' + (result.status === 'warning' ? ' is-warning' : ' is-error')}
        role="alert">{result.message}</span>
    ) : null}
  </div>
}

interface NoteSelectionState {
  text: string
  noteId: string
  range: Range
  anchor: TutorAnchor
}

function isPopoverOpen(element: HTMLElement): boolean {
  try { return element.matches(':popover-open') } catch { return false }
}
function showPopover(element: HTMLElement | null): void {
  if (element === null || typeof element.showPopover !== 'function') return
  try { if (!isPopoverOpen(element)) element.showPopover() } catch { /* visual only */ }
}
function hidePopover(element: HTMLElement | null): void {
  if (element === null || typeof element.hidePopover !== 'function') return
  try { if (isPopoverOpen(element)) element.hidePopover() } catch { /* visual only */ }
}

function anchorForRange(range: Range, fallback: HTMLElement | null): TutorAnchor | null {
  const measured = selectionAnchorFromRange(range)
  if (measured !== null) return measured
  if (fallback === null) return null
  const rect = fallback.getBoundingClientRect()
  return rect.width > 0 && rect.height > 0
    ? { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height }
    : { left: 0, top: 0, right: 0, bottom: 24, width: 0, height: 24 }
}

function popupSurface(popup: HTMLElement | null): { left: number; top: number; right: number; bottom: number; width: number; height: number } | null {
  if (popup === null) return null
  const rect = popup.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return null
  return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height }
}

/** Compact, independent toolbar for text/formula/code selected inside an annotation card. */
function NoteSelectionToolbar(props: {
  popupRef: { current: HTMLDivElement | null }
  notes: ReadingNote[]
  lesson: LibraryLesson
  onFollowUp?: (request: AnnotationAskRequest) => boolean | void
  onIntent?: (request: AnnotationAskRequest & { intent: AnnotationIntent }) => boolean | void
}) {
  const { popupRef, notes, lesson, onFollowUp, onIntent } = props
  const [selection, setSelection] = useState<NoteSelectionState | null>(null)
  const selectionRef = useRef<NoteSelectionState | null>(null)
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle')
  const barRef = useRef<HTMLDivElement>(null)
  const frameRef = useRef(0)
  const positionFrameRef = useRef(0)
  const copyTimerRef = useRef<number | undefined>(undefined)
  const pinnedRef = useRef<Range | null>(null)
  const propsRef = useRef(props)
  propsRef.current = props

  useEffect(() => {
    if (typeof window === 'undefined') return undefined
    const popup = popupRef.current
    if (popup === null) return undefined
    const update = () => {
      const live = window.getSelection()
      if (live === null || live.isCollapsed || live.rangeCount === 0) { setSelection(null); return }
      const range = live.getRangeAt(0)
      if (!popup.contains(range.startContainer) || !popup.contains(range.endContainer)) { setSelection(null); return }
      const startElement = range.startContainer.nodeType === Node.ELEMENT_NODE ? range.startContainer as Element : range.startContainer.parentElement
      const endElement = range.endContainer.nodeType === Node.ELEMENT_NODE ? range.endContainer as Element : range.endContainer.parentElement
      const noteElement = startElement?.closest<HTMLElement>('[data-note-id]') ?? null
      if (noteElement === null || !popup.contains(noteElement) || endElement?.closest('[data-note-id]') !== noteElement) { setSelection(null); return }
      const text = readableTextFromRange(range).trim()
      const anchor = anchorForRange(range, popup)
      const noteId = noteElement.dataset.noteId ?? ''
      if (text === '' || anchor === null || !propsRef.current.notes.some(note => note.id === noteId)) { setSelection(null); return }
      if (pinnedRef.current !== null) { pinnedRef.current = null; paintPickHighlight(null) }
      const next: NoteSelectionState = { text, noteId, range: range.cloneRange(), anchor }
      setSelection(previous => previous !== null && previous.text === next.text && previous.noteId === next.noteId
        && Math.abs(previous.anchor.left - next.anchor.left) < 0.5 && Math.abs(previous.anchor.top - next.anchor.top) < 0.5
        && Math.abs(previous.anchor.right - next.anchor.right) < 0.5 && Math.abs(previous.anchor.bottom - next.anchor.bottom) < 0.5
        ? previous : next)
    }
    const schedule = () => {
      if (frameRef.current) return
      frameRef.current = window.requestAnimationFrame(() => { frameRef.current = 0; update() })
    }
    const onSelectionChange = () => {
      if (isTypingInFormControl()) return
      schedule()
    }
    popup.addEventListener('mouseup', schedule)
    popup.addEventListener('pointerup', schedule)
    popup.addEventListener('keyup', schedule)
    document.addEventListener('selectionchange', onSelectionChange)
    return () => {
      if (frameRef.current) window.cancelAnimationFrame(frameRef.current)
      frameRef.current = 0
      popup.removeEventListener('mouseup', schedule)
      popup.removeEventListener('pointerup', schedule)
      popup.removeEventListener('keyup', schedule)
      document.removeEventListener('selectionchange', onSelectionChange)
    }
  }, [popupRef])

  useEffect(() => {
    if (copyState === 'idle') return undefined
    if (copyTimerRef.current !== undefined) window.clearTimeout(copyTimerRef.current)
    copyTimerRef.current = window.setTimeout(() => {
      setCopyState('idle')
      if (copyState === 'copied') setSelection(null)
    }, copyState === 'copied' ? 900 : 1600)
    return () => { if (copyTimerRef.current !== undefined) window.clearTimeout(copyTimerRef.current) }
  }, [copyState])

  useEffect(() => {
    if (selection === null) return undefined
    if (copyState !== 'idle') setCopyState('idle')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selection?.text, selection?.noteId])

  useLayoutEffect(() => {
    selectionRef.current = selection
    const bar = barRef.current
    if (selection === null || bar === null) return undefined
    showPopover(bar)
    const position = () => {
      const current = selectionRef.current
      const barNode = barRef.current
      if (current === null || barNode === null) return
      const anchor = anchorForRange(current.range, propsRef.current.popupRef.current)
      if (anchor === null) { setSelection(null); return }
      const popup = propsRef.current.popupRef.current
      if (popup !== null) {
        const rect = popup.getBoundingClientRect()
        if (rect.width > 0 && rect.height > 0) {
          const visible = anchor.bottom > rect.top + 1 && anchor.top < rect.bottom - 1 && anchor.right > rect.left + 1 && anchor.left < rect.right - 1
          if (!visible) { setSelection(null); return }
        }
      }
      const placement = placeAnnotationToolbar({
        anchor,
        width: barNode.offsetWidth || 216,
        height: barNode.offsetHeight || 34,
        viewport: visibleViewportRect(),
        obstacles: visibleFloatingObstacles(),
      })
      barNode.style.left = `${placement.left}px`
      barNode.style.top = `${placement.top}px`
      barNode.dataset.side = placement.side
    }
    const schedulePosition = () => {
      if (positionFrameRef.current) return
      positionFrameRef.current = window.requestAnimationFrame(() => { positionFrameRef.current = 0; position() })
    }
    position()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedulePosition)
    observer?.observe(bar)
    document.addEventListener('scroll', schedulePosition, true)
    window.addEventListener('resize', schedulePosition)
    window.visualViewport?.addEventListener('resize', schedulePosition)
    window.visualViewport?.addEventListener('scroll', schedulePosition)
    const offTutor = onTutorLayout(schedulePosition)
    return () => {
      hidePopover(bar)
      if (positionFrameRef.current) window.cancelAnimationFrame(positionFrameRef.current)
      positionFrameRef.current = 0
      observer?.disconnect()
      document.removeEventListener('scroll', schedulePosition, true)
      window.removeEventListener('resize', schedulePosition)
      window.visualViewport?.removeEventListener('resize', schedulePosition)
      window.visualViewport?.removeEventListener('scroll', schedulePosition)
      offTutor()
    }
  }, [selection])

  useEffect(() => {
    const clearPinned = () => { pinnedRef.current = null; paintPickHighlight(null) }
    const offClear = onAnnotationHighlightClear(clearPinned)
    return () => {
      offClear()
      if (copyTimerRef.current !== undefined) window.clearTimeout(copyTimerRef.current)
      if (positionFrameRef.current) window.cancelAnimationFrame(positionFrameRef.current)
      clearPinned()
    }
  }, [])

  if (selection === null) return null
  const note = notes.find(item => item.id === selection.noteId) ?? null
  if (note === null) return null

  const buildRequest = (): AnnotationAskRequest | null => {
    const current = selectionRef.current
    if (current === null) return null
    const liveAnchor = selectionAnchorFromRange(current.range) ?? anchorForRange(current.range, popupRef.current) ?? current.anchor
    return {
      note,
      text: current.text,
      anchor: liveAnchor,
      surface: popupSurface(propsRef.current.popupRef.current),
      range: current.range.cloneRange(),
      courseId: lesson.courseId,
      lessonId: lesson.id,
    }
  }
  const pinSelection = () => {
    const current = selectionRef.current
    if (current === null) return
    if (paintPickHighlight(current.range)) pinnedRef.current = current.range.cloneRange()
  }
  const finishAction = () => {
    setSelection(null)
    window.getSelection()?.removeAllRanges()
  }
  const followUp = () => {
    const request = buildRequest()
    if (request === null) return
    pinSelection()
    const ok = onFollowUp?.(request)
    if (ok === false) { pinnedRef.current = null; paintPickHighlight(null) }
    finishAction()
  }
  const intent = (kind: AnnotationIntent) => {
    const request = buildRequest()
    if (request === null) return
    pinSelection()
    const ok = onIntent?.({ ...request, intent: kind })
    if (ok === false) { pinnedRef.current = null; paintPickHighlight(null) }
    finishAction()
  }
  const copy = async () => {
    const current = selectionRef.current
    if (current === null) return
    const ok = await copyText(current.text, popupRef.current)
    setCopyState(ok ? 'copied' : 'failed')
  }

  return createPortal(
    <div
      ref={barRef}
      className="lr-noteSelectionBar"
      data-lr-note-selection=""
      role="toolbar"
      aria-label="标注选区工具栏"
      popover="manual"
      onMouseDown={event => event.preventDefault()}
    >
      <button type="button" className="lr-noteSelFollow" onClick={followUp}><Icon name="spark" size={13} /><span>追问</span></button>
      <button type="button" onClick={() => intent('explain')}>解释</button>
      <button type="button" onClick={() => intent('example')}>举例</button>
      <span className="lr-noteSelDivider" aria-hidden="true" />
      <button
        type="button"
        className={'lr-noteSelCopy' + (copyState === 'copied' ? ' is-copied' : copyState === 'failed' ? ' is-failed' : '')}
        onClick={() => { void copy() }}
      >
        <Icon name={copyState === 'copied' ? 'check' : 'copy'} size={13} />
        <span aria-live="polite">{copyState === 'copied' ? '已复制' : copyState === 'failed' ? '复制失败' : '复制'}</span>
      </button>
    </div>,
    document.body,
  )
}

export interface ReadingNotesProps {
  lesson: LibraryLesson
  profile: string
  courseTitle?: string
  onFollowUp?: (request: AnnotationAskRequest) => boolean | void
  onIntent?: (request: AnnotationAskRequest & { intent: AnnotationIntent }) => boolean | void
}

export function ReadingNotes({ lesson, profile, courseTitle, onFollowUp, onIntent }: ReadingNotesProps) {
  const anchor = useRef<HTMLDivElement>(null)
  const [items, setItems] = useState<{ note: ReadingNote; host: HTMLElement; missing: boolean; inline: boolean }[]>([])
  const [warning, warn] = useState('')
  const [version, refresh] = useState(0)
  const hostsRef = useRef<Map<HTMLElement, HTMLElement>>(new Map())
  const [articleEl, setArticleEl] = useState<HTMLElement | null>(null)
  const [visibility, setVisibility] = useState<AnnotationVisibility>(() => readAnnotationVisibility())
  const [hiddenCounts, setHiddenCounts] = useState({ robot: 0, personal: 0 })
  const [hiddenNoticeClosed, setHiddenNoticeClosed] = useState(false)
  const [personalEditor, setPersonalEditor] = useState<{ id: string; draft: string; original: string; quote: string } | null>(null)
  const [personalEditError, setPersonalEditError] = useState('')
  const [pendingDelete, setPendingDelete] = useState<string | null>(null)
  const [deletedUndo, setDeletedUndo] = useState<DeletedPersonalAnnotation | null>(null)
  const undoTimerRef = useRef<number | undefined>(undefined)
  const lessonRef = useRef(lesson); lessonRef.current = lesson
  const courseTitleRef = useRef(courseTitle); courseTitleRef.current = courseTitle
  const key = annotationStorageKey(profile, lesson.courseId, lesson.id)
  useEffect(() => {
    setVisibility(readAnnotationVisibility())
    return subscribeAnnotationVisibility(setVisibility)
  }, [])
  useEffect(() => {
    setHiddenNoticeClosed(false)
  }, [visibility.personal, visibility.robot])
  useEffect(() => () => {
    if (undoTimerRef.current !== undefined) window.clearTimeout(undoTimerRef.current)
  }, [])
  useEffect(() => {
    if (personalEditor === null && pendingDelete === null) return undefined
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return
      event.preventDefault(); event.stopPropagation()
      if (personalEditor !== null) { setPersonalEditor(null); setPersonalEditError('') }
      else setPendingDelete(null)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [personalEditor, pendingDelete])
  const edit: EditNote = (note, field, value) => {
    try {
      const notes = readNotes(key)
      const old = notes.find(item => item.id === note.id)
      if (!old || old[field] !== note[field] || !value.trim()) return false
      const next = { ...old, [field]: value }
      writeReadingNotes(key, notes.map(item => item === old ? next : item))
      setItems(current => current.map(item => item.note.id === note.id ? { ...item, note: next } : item))
      warn('')
      return true
    } catch { return false }
  }
  const update = useCallback((change: (notes: ReadingNote[]) => ReadingNote[]) => {
    try {
      const next = change(readNotes(key))
      writeReadingNotes(key, next)
      warn(''); refresh(v => v + 1); return true
    } catch { warn('本地标注未能保存，请检查存储权限或剩余空间。'); return false }
  }, [key])

  const syncNote = useCallback(async (noteId: string): Promise<AppendNoteResult> => {
    let current: ReadingNote | undefined
    try { current = readNotes(key).find(note => note.id === noteId) } catch {
      return { status: 'error', message: '本地标注无法读取，未能同步个人笔记。内容未改动。' }
    }
    if (current === undefined) return { status: 'error', message: '找不到对应的原标注（可能已删除），未能同步个人笔记。' }
    const outcome = await enqueueAnnotationSync(key + '::' + noteId, () => syncAnnotationPersonalNote(lessonRef.current, current, courseTitleRef.current))
    if (outcome.status === 'synced' && outcome.personalNote !== undefined) {
      const personal = outcome.personalNote
      const ok = update(list => list.map(note => {
        if (note.id !== noteId) return note
        const next: ReadingNote = { ...note, personalNote: personal, followUps: note.followUps?.map(item => ({ ...item, noteSynced: true })) }
        delete next.syncError
        return next
      }))
      return ok
        ? { status: 'saved', message: '已同步到个人笔记 ✓' }
        : { status: 'warning', message: '已写入个人笔记，但本地标注状态未能更新；补充问答仍保留在标注中。' }
    }
    const failure = annotationSyncFailureMessage(outcome.error)
    const ok = update(list => list.map(note => {
      if (note.id !== noteId) return note
      const next: ReadingNote = { ...note, syncError: failure }
      if (outcome.missing === true && note.personalNote !== undefined) next.personalNote = { ...note.personalNote, missing: true }
      return next
    }))
    return ok ? { status: 'warning', message: failure } : { status: 'warning', message: '同步个人笔记失败，且本地标注状态未能更新；补充问答内容仍保留。' }
  }, [key, update])

  const openPersonalEditor = (id: string) => {
    try {
      const found = readReadingNotes(key).find(note => note.id === id && note.author === 'user')
      if (found === undefined) { warn('未找到这条个人标注。'); return }
      const text = personalBubbleText(found)
      setPersonalEditError('')
      setPendingDelete(null)
      setPersonalEditor({ id, draft: text, original: text, quote: found.quote })
    } catch { warn('本地标注无法读取，未能打开编辑。') }
  }
  const closePersonalEditor = () => { setPersonalEditor(null); setPersonalEditError('') }
  const savePersonalEditor = () => {
    if (personalEditor === null) return
    if (!personalEditor.draft.trim()) { setPersonalEditError('内容不能为空'); return }
    if (personalEditor.draft === personalEditor.original) { closePersonalEditor(); return }
    try {
      const next = updatePersonalAnnotationText(key, personalEditor.id, personalEditor.draft)
      if (next === null) { setPersonalEditError('未找到这条个人标注，内容未保存。'); return }
      closePersonalEditor(); warn(''); refresh(v => v + 1)
    } catch { setPersonalEditError('保存失败，内容已保留。请检查本地存储或重新打开标注。') }
  }
  const requestDeletePersonal = (id: string) => {
    let exists = false
    try { exists = readReadingNotes(key).some(note => note.id === id && note.author === 'user') } catch { exists = false }
    if (!exists) { warn('未找到这条个人标注，可能已删除。'); refresh(v => v + 1); return }
    setPersonalEditor(null); setPersonalEditError('')
    setPendingDelete(id)
  }
  const confirmDeletePersonal = () => {
    const id = pendingDelete
    if (id === null) return
    try {
      const result = deletePersonalAnnotation(key, id)
      setPendingDelete(null)
      if (result === null) { warn('未找到要删除的个人标注，可能已被删除。'); refresh(v => v + 1); return }
      if (undoTimerRef.current !== undefined) window.clearTimeout(undoTimerRef.current)
      setDeletedUndo(result.removed)
      undoTimerRef.current = window.setTimeout(() => {
        undoTimerRef.current = undefined
        setDeletedUndo(null)
      }, 12000)
      warn(''); refresh(v => v + 1)
    } catch {
      setPendingDelete(null)
      warn('删除失败，个人标注仍然保留。请检查本地存储。')
    }
  }
  const undoDeletePersonal = () => {
    const removed = deletedUndo
    if (removed === null) return
    try {
      const next = restorePersonalAnnotation(removed)
      if (next === null) { warn('撤销失败：该标注已存在或本地存储不可用。'); return }
      if (undoTimerRef.current !== undefined) { window.clearTimeout(undoTimerRef.current); undoTimerRef.current = undefined }
      setDeletedUndo(null); warn(''); refresh(v => v + 1)
    } catch { warn('撤销失败，个人标注未恢复。请检查本地存储。') }
  }
  const savePersonalColor = (id: string, color: PersonalBubbleColor) => {
    try {
      const next = updatePersonalAnnotationColor(key, id, color)
      if (next === null) { warn('未找到这条个人标注，颜色未保存。'); return }
      warn(''); refresh(v => v + 1)
    } catch { warn('颜色保存失败，请检查本地存储。') }
  }
  const savePersonalOffset = (id: string, offset: PersonalBubbleOffset | null) => {
    try {
      const next = updatePersonalAnnotationOffset(key, id, offset)
      if (next === null) { warn('未找到这条个人标注，位置未保存。'); return }
      warn(''); refresh(v => v + 1)
    } catch { warn('位置保存失败，请检查本地存储。') }
  }
  const askPersonal = (id: string) => {
    let found: ReadingNote | undefined
    try { found = readReadingNotes(key).find(note => note.id === id && note.author === 'user') } catch {
      warn('本地标注无法读取，未能带入猫助教。'); return
    }
    if (found === undefined) { warn('未找到这条个人标注，未能带入猫助教。'); return }
    if (onFollowUp === undefined) { warn('猫助教尚未就绪，未添加引用。'); return }
    const measured = personalAnchorFor(articleEl, found)
    const askAnchor = measured === null ? null : {
      left: measured.left, top: measured.top, right: measured.right, bottom: measured.bottom,
      width: measured.width, height: measured.height,
    }
    const handled = onFollowUp({ note: found, text: '', anchor: askAnchor, range: null, courseId: lesson.courseId, lessonId: lesson.id })
    if (handled === false) warn('未能把个人标注带入猫助教，请稍后重试。')
  }

  useLayoutEffect(() => {
    const marker = anchor.current
    const article = marker?.closest<HTMLElement>('.lr-article') ?? null
    setArticleEl(current => current === article ? current : article)
    if (!marker || article === null || !profile) { setHiddenCounts({ robot: 0, personal: 0 }); return undefined }
    let notes: ReadingNote[]
    try { notes = readNotes(key) } catch {
      warn('本地标注无法读取，已保留原始数据。')
      setHiddenCounts({ robot: 0, personal: 0 })
      return undefined
    }
    const hosts = hostsRef.current
    const used = new Set<HTMLElement>()
    const hostFor = (parent: HTMLElement) => {
      const existing = hosts.get(parent)
      const anchorOk = existing !== undefined && existing.isConnected && existing.parentElement === parent.parentElement && existing.previousElementSibling === parent
      if (anchorOk) {
        used.add(parent)
        return existing
      }
      if (existing !== undefined) existing.remove()
      const host = document.createElement('div')
      host.dataset.note = ''
      parent.after(host)
      hosts.set(parent, host)
      used.add(parent)
      return host
    }
    const robotRanges: Range[] = []; const personalRanges: Range[] = []
    const robotTotal = notes.filter(note => note.author !== 'user').length
    const personalTotal = notes.length - robotTotal
    const nextHidden = {
      robot: visibility.robot ? 0 : robotTotal,
      personal: visibility.personal ? 0 : personalTotal,
    }
    setHiddenCounts(current => current.robot === nextHidden.robot && current.personal === nextHidden.personal ? current : nextHidden)
    const visibleNotes = notes.filter(note => note.author === 'user' ? visibility.personal : visibility.robot)
    setItems(visibleNotes.map(note => {
      const target = note.answerOnly === true ? null : match(article, note.quote, note.heading, note.block, note.lineStart, note.lineEnd)
      const inline = note.author === 'user'
      if (target) (inline ? personalRanges : robotRanges).push(...excerptRanges(target.el, target.text, note.quote, note.lineStart, note.lineEnd))
      const missing = note.answerOnly === true ? false : !target
      if (inline) return { host: marker, note, missing, inline: true }
      const parent = note.answerOnly === true ? marker : target?.el ?? marker
      const host = hostFor(parent)
      return { host, note, missing, inline: false }
    }))
    for (const [parent, host] of Array.from(hosts.entries())) {
      if (!used.has(parent)) { host.remove(); hosts.delete(parent) }
    }
    const releaseRobot = highlightNotes(robotRanges, 'lr-saved-excerpt')
    const releasePersonal = highlightNotes(personalRanges, 'lr-saved-excerpt-user')
    function save(event: Event) {
      event.preventDefault()
      const { quote, answer, summary, heading, answerOnly, source, lineStart, lineEnd, fileIndex, fileId, done } = (event as CustomEvent<Request>).detail
      const target = answerOnly === true ? null : match(article!, quote, heading, undefined, lineStart, lineEnd)
      if (answerOnly !== true && !target) { done('请重新选取一段可唯一定位的原文'); return }
      const existing = notes.find(n => n.answer === answer && (answerOnly === true ? n.answerOnly === true : n.answerOnly !== true && target !== null && n.quote === quote && n.block === target.text && (n.heading === target.heading || !n.heading)))
      const note: ReadingNote = existing ?? {
        id: Date.now().toString(36) + Math.random().toString(36).slice(2), quote, answer, summary, block: answerOnly === true ? '' : target!.text,
        heading: answerOnly === true ? '' : target!.heading, folded: false,
        ...(answerOnly === true ? { answerOnly: true } : {}),
        ...(source === undefined ? {} : { source }),
        ...(lineStart === undefined ? {} : { lineStart }),
        ...(lineEnd === undefined ? {} : { lineEnd }),
        ...(fileIndex === undefined ? {} : { fileIndex }),
        ...(fileId === undefined ? {} : { fileId }),
      }
      if (update(list => existing ? list.map(n => n.id === note.id ? { ...n, summary: n.summary ?? summary, folded: summary === undefined } : n) : [...list, note])) {
        done(existing ? '已更新 ✓' : '已保存 ✓')
      } else done('保存失败')
    }
    function annotate(event: Event) {
      const { text, heading, answer, source, lineStart, lineEnd, fileIndex, fileId, done } = (event as CustomEvent<AnnotateRequest>).detail
      const quote = text.trim()
      const content = typeof answer === 'string' ? answer.trim() : ''
      const target = match(article!, quote, heading, undefined, lineStart, lineEnd)
      if (!quote || !target) { done('请重新选取一段可唯一标注的原文'); return }
      let result = '已标注 ✓'
      const ok = update(list => {
        const existing = list.find(n => n.author === 'user' && n.quote === quote && n.block === target.text && n.heading === target.heading)
        if (existing !== undefined) {
          if (content === '') { result = '已标注 ✓'; return list }
          result = '已更新 ✓'
          return list.map(n => n.id === existing.id ? { ...n, answer: content, editedAnswer: content } : n)
        }
        return [...list, {
          id: Date.now().toString(36) + Math.random().toString(36).slice(2), quote, answer: content, block: target.text, heading: target.heading, folded: false, author: 'user' as const,
          ...(source === undefined ? {} : { source }),
          ...(lineStart === undefined ? {} : { lineStart }),
          ...(lineEnd === undefined ? {} : { lineEnd }),
          ...(fileIndex === undefined ? {} : { fileIndex }),
          ...(fileId === undefined ? {} : { fileId }),
        }]
      })
      done(ok ? result : '保存失败')
    }
    function appendFollowUp(event: Event) {
      event.preventDefault()
      const detail = (event as CustomEvent<AppendRequest>).detail
      const finish = detail.done
      void (async () => {
        if (detail.courseId !== undefined && detail.courseId !== lesson.courseId) {
          finish({ status: 'error', message: '这条回答来自其他课程，未追加。回答仍保留在对话中。' }); return
        }
        if (detail.lessonId !== undefined && detail.lessonId !== lesson.id) {
          finish({ status: 'error', message: '这条回答来自其他课时，未追加以免错绑。回答仍保留在对话中。' }); return
        }
        if (!detail.answer.trim()) {
          finish({ status: 'error', message: '回答内容为空，未追加。' }); return
        }
        let notesNow: ReadingNote[]
        try { notesNow = readNotes(key) } catch {
          finish({ status: 'error', message: '本地标注无法读取，未追加。回答仍保留在对话中。' }); return
        }
        const targets = notesNow.filter(n => n.id === detail.annotationId)
        if (targets.length !== 1) {
          finish({ status: 'error', message: '找不到唯一的对应原标注（可能已删除），未追加。回答仍保留在对话中。' }); return
        }
        const target = targets[0]!
        const selected = detail.selectedText?.trim() ?? ''
        if (selected !== '' && !annotationContainsSelection(target, selected)) {
          finish({ status: 'error', message: '原标注内容已变化，选段无法对应，未追加以免错绑。回答仍保留在对话中。' }); return
        }
        const input = {
          question: detail.question ?? '',
          answer: detail.answer,
          ...(selected === '' ? {} : { selectedText: selected }),
          ...(detail.requestId === undefined || detail.requestId === '' ? {} : { requestId: detail.requestId }),
          ...(detail.summary === undefined || detail.summary === '' ? {} : { summary: detail.summary }),
        }
        const existing = target.followUps?.find(item => followUpMatches(item, input))
        if (existing !== undefined) {
          if (existing.noteSynced === true && target.syncError === undefined) {
            finish({ status: 'saved', message: '已在标注中 ✓' }); return
          }
          const synced = await syncNote(target.id)
          finish(synced.status === 'saved' ? { status: 'saved', message: '已在标注中 ✓' } : { status: 'warning', message: synced.message })
          return
        }
        const followUp: AnnotationFollowUp = createFollowUp(input)
        const savedLocal = update(list => list.map(note => {
          if (note.id !== target.id) return note
          const next: ReadingNote = { ...note, followUps: [...(note.followUps ?? []), followUp] }
          delete next.syncError
          return next
        }))
        if (!savedLocal) {
          finish({ status: 'error', message: '本地标注未能保存，回答仍保留在对话中，可稍后重试。' }); return
        }
        const synced = await syncNote(target.id)
        finish(synced.status === 'saved' ? { status: 'saved', message: '已追加到标注 ✓' } : { status: 'warning', message: synced.message })
      })()
    }
    marker.addEventListener(eventName, save)
    marker.addEventListener(ANNOTATE_SELECTION_EVENT, annotate)
    marker.addEventListener(APPEND_READING_NOTE_EVENT, appendFollowUp)
    return () => {
      releaseRobot(); releasePersonal()
      marker.removeEventListener(eventName, save)
      marker.removeEventListener(ANNOTATE_SELECTION_EVENT, annotate)
      marker.removeEventListener(APPEND_READING_NOTE_EVENT, appendFollowUp)
    }
  }, [key, version, lesson.readme, lesson.courseId, lesson.id, profile, update, syncNote, lesson, visibility.personal, visibility.robot])
  useEffect(() => () => {
    for (const host of hostsRef.current.values()) host.remove()
    hostsRef.current.clear()
  }, [])
  const bubbleGroups = new Map<HTMLElement, { notes: ReadingNote[]; missing: boolean }>()
  items.forEach(item => {
    if (item.inline) return
    const current = bubbleGroups.get(item.host)
    if (current === undefined) bubbleGroups.set(item.host, { notes: [item.note], missing: item.missing })
    else { current.notes.push(item.note); current.missing = current.missing || item.missing }
  })
  const personalItems = items.filter(item => item.inline).map(({ note }) => {
    const meta = personalBubbleMeta(note)
    return {
      id: note.id,
      text: personalBubbleText(note),
      color: meta.color,
      ...(meta.offset === null ? {} : { offset: meta.offset }),
      getAnchor: () => personalAnchorFor(articleEl, note),
    }
  })
  const removeFollowUp = (noteId: string, followUpId: string) => {
    if (!update(list => list.map(note => note.id === noteId
      ? { ...note, followUps: (note.followUps ?? []).filter(item => item.id !== followUpId) }
      : note))) warn('补充问答未能删除，请检查本地存储。')
  }
  const editFollowUp = (noteId: string, followUpId: string, patch: { question: string; answer: string }) => {
    const answer = patch.answer.trim()
    if (answer === '') { warn('补充回答内容不能为空。'); return false }
    const question = patch.question.trim()
    return update(list => list.map(note => note.id === noteId
      ? {
          ...note,
          followUps: (note.followUps ?? []).map(item => item.id === followUpId
            ? { ...item, question, answer }
            : item),
        }
      : note))
  }
  const rootEl = anchor.current?.closest<HTMLElement>('.lr-root') ?? (typeof document === 'undefined' ? null : document.body)
  const hiddenTotal = hiddenCounts.robot + hiddenCounts.personal
  const hiddenLabel = hiddenCounts.robot > 0 && hiddenCounts.personal > 0
    ? `已隐藏 ${hiddenTotal} 条标注`
    : hiddenCounts.robot > 0
      ? `已隐藏 ${hiddenCounts.robot} 条助教标注`
      : `已隐藏 ${hiddenCounts.personal} 条个人标注`
  let pendingDeleteNote: ReadingNote | undefined
  if (pendingDelete !== null) {
    pendingDeleteNote = items.find(item => item.inline && item.note.id === pendingDelete)?.note
    if (pendingDeleteNote === undefined) {
      try { pendingDeleteNote = readNotes(key).find(note => note.id === pendingDelete && note.author === 'user') } catch { pendingDeleteNote = undefined }
    }
  }
  const modalBackdropStyle: CSSProperties = {
    position: 'fixed', inset: 0, zIndex: 1200, display: 'flex', alignItems: 'center', justifyContent: 'center',
    padding: 16, background: 'rgba(15, 23, 42, 0.28)',
  }
  const modalDialogStyle: CSSProperties = {
    position: 'relative', inset: 'auto', margin: 0, width: 'min(440px, calc(100vw - 32px))',
    maxHeight: 'min(70vh, 620px)', zIndex: 1,
  }
  return <><div data-reading-notes="" ref={anchor} role="status">{warning}</div>
    {rootEl !== null && hiddenTotal > 0 && !hiddenNoticeClosed ? createPortal(
      <div className="lr-noteHiddenNotice" role="status" data-note-hidden-notice="">
        <span>{hiddenLabel}</span>
        <button type="button" data-note-show-hidden="" onClick={() => writeAnnotationVisibility({ personal: true, robot: true })}>显示标注</button>
        <button type="button" className="lr-noteHiddenClose" aria-label="关闭提示" onClick={() => setHiddenNoticeClosed(true)}><Icon name="close" size={14} /></button>
      </div>, rootEl) : null}
    {Array.from(bubbleGroups, ([host, group]) => {
      const notes = group.notes
      const groupsByText = group.missing ? [notes] : Array.from(new Set(notes.map(n => n.quote)), q => notes.filter(n => n.quote === q))
      return groupsByText.map(groupNotes => createPortal(<NoteBubble host={host} notes={groupNotes} missing={group.missing} unanchored={notes.every(n => n.answerOnly === true)}
        lesson={lesson} onFollowUp={onFollowUp} onIntent={onIntent} onRetrySync={syncNote}
        edit={edit} remove={id => update(list => list.filter(n => n.id !== id))} onRemoveFollowUp={removeFollowUp} onEditFollowUp={editFollowUp} />, host, groupNotes[0].id))
    })}
    {visibility.personal && articleEl !== null && personalItems.length > 0 ? (
      <PersonalBubbles
        container={articleEl}
        items={personalItems}
        onMove={savePersonalOffset}
        onColor={savePersonalColor}
        onEdit={openPersonalEditor}
        onDelete={requestDeletePersonal}
        onAsk={askPersonal}
      />
    ) : null}
    {rootEl !== null && personalEditor !== null ? createPortal(
      <div data-personal-editor-backdrop="" style={modalBackdropStyle} onMouseDown={event => { if (event.target === event.currentTarget) closePersonalEditor() }}>
        <div className="lr-notePopup" data-personal-editor={personalEditor.id} role="dialog" aria-modal="true" aria-label="编辑个人标注" style={modalDialogStyle} onMouseDown={event => event.stopPropagation()}>
          <div className="lr-popupTop"><strong>编辑个人标注</strong><button type="button" aria-label="关闭编辑" onClick={closePersonalEditor}><Icon name="close" size={17} /></button></div>
          {personalEditor.quote.trim() === '' ? null : <div className="lr-noteTop"><span>{personalEditor.quote}</span></div>}
          <div className="lr-noteEdit">
            <label>标注正文<textarea aria-label="编辑个人标注" autoFocus rows={Math.max(3, Math.min(8, Math.ceil(personalEditor.draft.length / 28) + 1))}
              value={personalEditor.draft}
              onChange={event => { setPersonalEditor(current => current === null ? null : { ...current, draft: event.target.value }); setPersonalEditError('') }}
              onKeyDown={event => {
                if (event.nativeEvent.isComposing) return
                if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') { event.preventDefault(); savePersonalEditor() }
                else if (event.key === 'Escape') { event.preventDefault(); closePersonalEditor() }
              }} /></label>
            <div className="lr-noteBottom">
              <span>{personalEditor.draft.trim() === '' ? '内容不能为空' : ''}</span>
              <button type="button" onClick={closePersonalEditor}>取消</button>
              <button type="button" className="lr-editCommit" disabled={!personalEditor.draft.trim() || personalEditor.draft === personalEditor.original} onClick={savePersonalEditor}>保存修改</button>
            </div>
            {personalEditError === '' ? null : <p role="alert">{personalEditError}</p>}
          </div>
        </div>
      </div>, rootEl) : null}
    {rootEl !== null && pendingDelete !== null && pendingDeleteNote !== undefined ? createPortal(
      <div data-personal-delete-backdrop="" style={modalBackdropStyle} onMouseDown={event => { if (event.target === event.currentTarget) setPendingDelete(null) }}>
        <div className="lr-notePopup" data-personal-delete-confirm={pendingDelete} role="alertdialog" aria-modal="true" aria-label="确认删除个人标注" style={modalDialogStyle} onMouseDown={event => event.stopPropagation()}>
          <div className="lr-popupTop"><strong>删除这条个人标注？</strong><button type="button" aria-label="关闭删除确认" onClick={() => setPendingDelete(null)}><Icon name="close" size={17} /></button></div>
          <p className="lr-noteHint" style={{ padding: '8px 0' }}>仅删除这一条个人标注，不影响助教标注、其他个人标注或个人笔记。</p>
          {pendingDeleteNote.quote.trim() === '' && personalBubbleText(pendingDeleteNote).trim() === '' ? null : (
            <div className="lr-noteTop"><span>{pendingDeleteNote.quote || personalBubbleText(pendingDeleteNote)}</span></div>
          )}
          <div className="lr-noteBottom" style={{ marginTop: 12 }}>
            <span />
            <button type="button" onClick={() => setPendingDelete(null)}>取消</button>
            <button type="button" className="lr-deleteNote" data-personal-delete-confirm-button="" onClick={confirmDeletePersonal}>确认删除</button>
          </div>
        </div>
      </div>, rootEl) : null}
    {rootEl !== null && deletedUndo !== null ? createPortal(
      <div role="status" data-personal-undo={deletedUndo.id} style={{
        position: 'fixed', left: '50%', bottom: 24, transform: 'translateX(-50%)', zIndex: 1200,
        display: 'flex', alignItems: 'center', gap: 10, padding: '8px 12px', borderRadius: 8,
        border: '1px solid var(--note-edge, #f2dfb6)', background: 'var(--note-sheet, #fffaed)',
        color: 'var(--note-ink, #453922)', boxShadow: '0 6px 20px rgba(16, 24, 40, 0.12)', fontSize: 13,
      }}>
        <span>已删除个人标注</span>
        <button type="button" data-personal-undo-button="" onClick={undoDeletePersonal} style={{
          appearance: 'none', border: 0, background: 'transparent', color: 'var(--note-accent, #925508)',
          font: '600 13px/1.4 var(--lr-font-body)', cursor: 'pointer', padding: '2px 4px', textDecoration: 'underline',
        }}>撤销</button>
      </div>, rootEl) : null}
  </>
}

function PencilGlyph() { return <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d="M12 20h9" /><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" /></svg> }
function TrashGlyph() { return <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d="M3 6h18" /><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" /><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" /><path d="M10 11v6M14 11v6" /></svg> }

function RobotBadge() { return <svg className="lr-noteBadgeRobot" viewBox="0 0 64 64" fill="none" aria-hidden="true" focusable="false"><path d={TUTOR_CAT_BODY_PATH} fill="currentColor" /><rect x="21" y="29" width="5.4" height="10" rx="2.7" fill="var(--note-chip,#faedcd)" /><rect x="37.6" y="29" width="5.4" height="10" rx="2.7" fill="var(--note-chip,#faedcd)" /></svg> }
function UserBadge() { return <svg className="lr-noteBadgeUser" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="10" cy="6.2" r="3.1" /><path d="M3.8 17c.65-3.6 2.85-5.4 6.2-5.4s5.55 1.8 6.2 5.4" /></svg> }

function NoteBubble({ host, notes, missing, unanchored = false, remove, edit, lesson, onFollowUp, onIntent, onRetrySync, onRemoveFollowUp, onEditFollowUp }: {
  edit: EditNote
  host: HTMLElement
  notes: ReadingNote[]
  missing: boolean
  unanchored?: boolean
  remove: (id: string) => boolean
  lesson: LibraryLesson
  onFollowUp?: (request: AnnotationAskRequest) => boolean | void
  onIntent?: (request: AnnotationAskRequest & { intent: AnnotationIntent }) => boolean | void
  onRetrySync: (noteId: string) => Promise<AppendNoteResult>
  onRemoveFollowUp: (noteId: string, followUpId: string) => void
  onEditFollowUp: (noteId: string, followUpId: string, patch: { question: string; answer: string }) => boolean
}) {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const pointer = useRef<HTMLSpanElement>(null)
  const line = useRef(0)
  const [discard, askDiscard] = useState(false)
  const close = useCallback(() => {
    if (panel.current?.querySelector('[data-unsaved="yes"]')) {
      askDiscard(true)
      return
    }
    askDiscard(false); setOpen(false)
  }, [])
  const { id: identity, block: blockText, quote } = notes[0]
  const notesRef = useRef(notes)
  notesRef.current = notes
  const userOnly = notes.every(note => note.author === 'user')
  const robotOnly = notes.every(note => note.author !== 'user')
  const author = userOnly ? 'user' : robotOnly ? 'robot' : 'mixed'
  useLayoutEffect(() => {
    const btn = trigger.current, block = host.previousElementSibling
    if (!btn || !block) return
    const container = host.closest('.lr-article')
    const scroller = host.closest('.lr-readerMain,.lr-splitReader,.demoMain article') ?? container
    const quoteRanges = missing ? [] : notesRef.current.flatMap(note => excerptRanges(block as HTMLElement, blockText, quote, note.lineStart, note.lineEnd))
    function rects() {
      return quoteRanges.flatMap(r => Array.from(r.getClientRects?.() ?? [])).filter(r => r.width > 0 && r.height > 0)
    }
    function hit(e: MouseEvent) {
      if ((e.target as Element)?.closest?.('a,button,input,textarea,select')) return -1
      return rects().findIndex(r => e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top - 1 && e.clientY <= r.bottom + 2)
    }
    let start: { x: number; y: number } | null = null
    function down(e: PointerEvent) {
      start = e.button === 0 && hit(e) >= 0 ? { x: e.clientX, y: e.clientY } : null
    }
    function click(e: MouseEvent) {
      const from = start
      start = null
      if (!from || e.button !== 0 || e.detail > 1 || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey || e.defaultPrevented) return
      if (Math.hypot(e.clientX - from.x, e.clientY - from.y) > 4 || window.getSelection()?.isCollapsed === false) return
      const index = hit(e)
      if (index < 0) return
      line.current = index
      if (open) close(); else setOpen(true)
    }
    function hover(e: PointerEvent) {
      const el = block as HTMLElement
      if (!e.buttons && hit(e) >= 0) el.dataset.lrOverNote = identity
      else if (el.dataset.lrOverNote === identity) delete el.dataset.lrOverNote
    }
    function leave() {
      const el = block as HTMLElement
      if (el.dataset.lrOverNote === identity) delete el.dataset.lrOverNote
      start = null
    }
    const source = block as HTMLElement
    source.addEventListener('pointerdown', down)
    source.addEventListener('pointermove', hover)
    source.addEventListener('pointerleave', leave)
    source.addEventListener('click', click)
    let lastPopupRect = ''
    let lastPopupStyle = ''
    function position() {
      if (!btn || !block) return
      const origin = host.getBoundingClientRect()
      const list = rects()
      const first = list[0]
      const bound = scroller?.getBoundingClientRect()
      const viewport = visibleViewportRect()
      const inset = 8
      const bounds = {
        left: Math.max(viewport.left, bound?.left ?? viewport.left) + inset,
        right: Math.min(viewport.right, bound?.right ?? viewport.right) - inset,
        top: Math.max(viewport.top, bound?.top ?? viewport.top) + 6,
        bottom: Math.min(viewport.bottom, bound?.bottom ?? viewport.bottom) - 6,
      }
      const fallback = missing || unanchored ? origin : block.getBoundingClientRect()
      const end = first ? Math.max(...list.filter(r => Math.abs(r.top - first.top) < 5).map(r => r.right)) : fallback.right
      btn.style.left = Math.min(bounds.right - 14, end - 3) - origin.left + 'px'
      btn.style.top = (first ? first.top - 12 : fallback.top) - origin.top + 'px'
      const popup = panel.current
      const arrow = pointer.current
      if (!popup || !arrow) return
      const target = list[line.current] ?? first ?? btn.getBoundingClientRect()
      if (target.height > 0 && (target.bottom < bounds.top - 6 || target.top > bounds.bottom + 6)) {
        if (!popup.querySelector('[data-unsaved="yes"]')) setOpen(false)
        return
      }
      const width = Math.min(350, Math.max(120, bounds.right - bounds.left))
      popup.style.width = width + 'px'
      popup.style.maxHeight = Math.max(85, Math.min(viewport.height * 0.58, bounds.bottom - bounds.top)) + 'px'
      const scrollPane = popup.querySelector<HTMLElement>('.lr-noteScroll')
      const desiredHeight = scrollPane === null
        ? Math.max(popup.scrollHeight, popup.offsetHeight, 120)
        : Math.max(popup.offsetHeight - scrollPane.clientHeight + scrollPane.scrollHeight, popup.offsetHeight, 120)
      const placement = placeNotePopup({
        target, width, desiredHeight, bounds, viewport,
        // The launcher moves itself out of the card's way; only an open tutor window needs card avoidance.
        obstacles: visibleFloatingObstacles(false),
      })
      const styleKey = [placement.left, placement.top, placement.width, placement.maxHeight].join(',')
      if (styleKey !== lastPopupStyle) {
        lastPopupStyle = styleKey
        popup.style.width = placement.width + 'px'
        popup.style.maxHeight = placement.maxHeight + 'px'
        popup.style.left = placement.left + 'px'
        popup.style.top = placement.top + 'px'
      }
      const shown = popup.getBoundingClientRect()
      // A popup below the annotation points up from its top edge; a popup above it points down from its bottom edge.
      const side = shown.top >= target.bottom - 2 ? 'top' : 'bottom'
      const arrowX = Math.max(shown.left + 19, Math.min(shown.right - 19, (target.left + target.right) / 2))
      arrow.dataset.side = side; arrow.dataset.author = author
      arrow.style.left = arrowX - 6 + 'px'
      arrow.style.top = (side === 'bottom' ? shown.bottom : shown.top) - 6 + 'px'
      if (open) {
        const rectKey = [Math.round(shown.left), Math.round(shown.top), Math.round(shown.width), Math.round(shown.height)].join(',')
        if (rectKey !== lastPopupRect) { lastPopupRect = rectKey; notifyAnnotationLayout() }
      }
    }
    const popup = panel.current
    if (open && popup?.showPopover) popup.showPopover()
    if (open && pointer.current?.showPopover) pointer.current.showPopover()
    position()
    if (open) popup?.focus({ preventScroll: true })
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(position)
    observer?.observe(block)
    if (container) observer?.observe(container)
    if (popup) observer?.observe(popup)
    function inFloatingSurface(target: EventTarget | null): boolean {
      return target instanceof Element && target.closest('.lr-noteSelectionBar, .lr-tutor, .lr-tutorRobot') !== null
    }
    function outside(e: Event) {
      if (btn?.contains(e.target as Node) || popup?.contains(e.target as Node)) return
      if (inFloatingSurface(e.target)) return
      if (e instanceof MouseEvent && source.contains(e.target as Node) && hit(e) >= 0) return
      close()
    }
    function key(e: KeyboardEvent) {
      if (e.key === 'Escape' && !e.isComposing) {
        if (e.target instanceof Element && e.target.closest('.lr-tutor')) return
        e.preventDefault(); e.stopPropagation(); close()
      }
    }
    let layoutFrame = 0
    const schedulePosition = () => {
      if (layoutFrame) return
      layoutFrame = window.requestAnimationFrame(() => { layoutFrame = 0; position() })
    }
    // Reposition only when the reading surface moves, never for the card's own scrolling.
    function onDocumentScroll(event: Event) {
      const target = event.target
      if (target instanceof Node && popup?.contains(target)) return
      schedulePosition()
    }
    // Take ownership of wheel scrolling inside the card so host/ancestor wheel handlers
    // cannot block long annotation content (and nested vertical scrollers still win).
    function onPopupWheel(event: WheelEvent) {
      const node = panel.current?.querySelector<HTMLElement>('.lr-noteScroll')
      if (!node || event.ctrlKey || event.deltaY === 0) return
      if (event.target instanceof Element && event.target.closest('textarea, input')) return
      let delta = event.deltaY
      if (event.deltaMode === 1) delta *= 16
      else if (event.deltaMode === 2) delta *= Math.max(1, node.clientHeight * 0.9)
      if (node.scrollHeight <= node.clientHeight + 1) return
      event.preventDefault()
      event.stopPropagation()
      const max = node.scrollHeight - node.clientHeight
      node.scrollTop = Math.max(0, Math.min(max, node.scrollTop + delta))
    }
    window.addEventListener('resize', schedulePosition)
    let offTutor = () => { }
    if (open) {
      offTutor = onTutorLayout(schedulePosition)
      document.addEventListener('pointerdown', outside, true)
      document.addEventListener('focusin', outside, true)
      window.addEventListener('keydown', key, true)
      document.addEventListener('scroll', onDocumentScroll, true)
      popup?.addEventListener('wheel', onPopupWheel, { passive: false })
      notifyAnnotationLayout()
    }
    return () => {
      source.removeEventListener('pointerdown', down)
      source.removeEventListener('pointermove', hover)
      source.removeEventListener('pointerleave', leave)
      source.removeEventListener('click', click)
      leave()
      observer?.disconnect()
      if (layoutFrame) window.cancelAnimationFrame(layoutFrame)
      window.removeEventListener('resize', schedulePosition)
      offTutor()
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('focusin', outside, true)
      window.removeEventListener('keydown', key, true)
      document.removeEventListener('scroll', onDocumentScroll, true)
      popup?.removeEventListener('wheel', onPopupWheel)
      if (open) notifyAnnotationLayout()
    }
  }, [open, host, missing, unanchored, identity, blockText, quote, close, author])
  return <>
    <button ref={trigger} type="button" className="lr-notePin" data-author={author} aria-expanded={open} aria-haspopup="dialog"
      title={'查看标注 · ' + notes.length} aria-label={'查看标注 · ' + (quote || notes[0]?.summary || notes[0]?.answer.slice(0, 32) || '').slice(0, 32)} onClick={() => { line.current = 0; if (open) close(); else setOpen(true) }}>
      {robotOnly ? <RobotBadge /> : userOnly ? <UserBadge /> : <><RobotBadge /><UserBadge /></>}
    </button>
    {open && <span ref={pointer} className="lr-noteArrow" popover="manual" aria-hidden="true" data-side="top" data-author={author} />}
    {open && <div ref={panel} className="lr-notePopup" data-author={author} onInput={() => askDiscard(false)} role="dialog" tabIndex={-1} popover="manual" aria-label={userOnly ? '我的标注' : '助教标注'}>
      {discard && <div className="lr-noteDiscard">放弃未保存的修改？
        <button type="button" onClick={() => { askDiscard(false); panel.current?.querySelector('textarea')?.focus() }}>继续编辑</button>
        <button type="button" className="lr-deleteNote" onClick={() => { askDiscard(false); setOpen(false) }}>放弃</button>
      </div>}
      {notes.map(note => <NoteView missing={missing} cancel={() => askDiscard(false)} key={note.id} note={note}
        title={missing ? '原文有变 · 保留的标注' : userOnly ? '我的标注' : '助教标注'} noteCount={notes.length} onClose={close}
        edit={(n, f, v) => { askDiscard(false); return edit(n, f, v) }} remove={() => remove(note.id)}
        onRemoveFollowUp={onRemoveFollowUp} onEditFollowUp={onEditFollowUp} onRetrySync={onRetrySync} />)}
      <NoteSelectionToolbar popupRef={panel} notes={notes} lesson={lesson} onFollowUp={onFollowUp} onIntent={onIntent} />
    </div>}
  </>
}

function NoteView({ note, title, noteCount, onClose, remove, edit, cancel, missing, onRetrySync, onRemoveFollowUp, onEditFollowUp }: {
  title: string
  noteCount: number
  onClose: () => void
  missing: boolean
  cancel: () => void
  note: ReadingNote
  remove: () => boolean
  edit: EditNote
  onRetrySync: (noteId: string) => Promise<AppendNoteResult>
  onRemoveFollowUp: (noteId: string, followUpId: string) => void
  onEditFollowUp: (noteId: string, followUpId: string, patch: { question: string; answer: string }) => boolean
}) {
  const [full, setFull] = useState(note.folded === true)
  useEffect(() => { setFull(note.folded === true) }, [note.folded])
  const [confirm, setConfirm] = useState(false)
  const [draft, setDraft] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const followUps = note.followUps ?? []
  const [followOpen, setFollowOpen] = useState(false)
  const [editingFollow, setEditingFollow] = useState<{ id: string; question: string; answer: string; error: string } | null>(null)
  const brief = !!note.summary && !full
  const value = brief ? note.summary! : (note.editedAnswer ?? note.answer)
  const changed = draft !== null && draft !== value
  useEffect(() => {
    if (!saved) return
    const timer = setTimeout(() => setSaved(false), 1800)
    return () => clearTimeout(timer)
  }, [saved])
  function save() {
    if (!changed || !draft?.trim()) return
    if (!edit(note, brief ? 'summary' : 'editedAnswer', draft)) {
      setError('保存失败，内容已保留。请检查本地存储或重新打开标注。')
      return
    }
    setDraft(null); setSaved(true); setError('')
  }
  const retrySync = () => {
    if (syncing) return
    setSyncing(true)
    void onRetrySync(note.id).finally(() => setSyncing(false))
  }
  const saveFollowEdit = () => {
    const edit = editingFollow
    if (edit === null) return
    if (edit.answer.trim() === '') { setEditingFollow({ ...edit, error: '补充回答内容不能为空' }); return }
    if (!onEditFollowUp(note.id, edit.id, { question: edit.question, answer: edit.answer })) {
      setEditingFollow({ ...edit, error: '保存失败，请检查本地存储。' })
      return
    }
    setEditingFollow(null)
  }
  const followLabel = (followUp: AnnotationFollowUp) => {
    return (followUp.selectedText ?? '').trim() || followUp.question.trim() || '补充回答'
  }
  return <section className="lr-readingNote" data-note-id={note.id}>
    <div className="lr-popupTop">
      <strong className="lr-noteHeading">
        <span className="lr-noteSpark" aria-hidden="true">✦</span>
        <span>{title}{noteCount > 1 ? ' · ' + noteCount : ''}</span>
        {draft !== null && <span className="lr-noteEditBadge">编辑中</span>}
      </strong>
      <span className="lr-noteHeaderActions">
        <button type="button" className={'lr-noteIconBtn' + (draft !== null ? ' is-active' : '')} aria-label={draft !== null ? '取消编辑' : '编辑标注'} aria-pressed={draft !== null} title={draft !== null ? '取消编辑' : '编辑标注'} onClick={() => {
          if (draft !== null) { cancel(); setDraft(null); setError('') }
          else { setSaved(false); setDraft(value) }
        }}><PencilGlyph /></button>
        <button type="button" className="lr-noteIconBtn lr-noteDeleteIcon" aria-label="删除标注" title="删除标注" onClick={() => { setSaved(false); setConfirm(true) }}><TrashGlyph /></button>
        <button type="button" className="lr-noteIconBtn" aria-label="关闭标注" title="关闭标注" onClick={onClose}><Icon name="close" size={15} /></button>
      </span>
    </div>
    {missing && <div className="lr-noteTop"><span>{note.quote}</span></div>}
    <div className="lr-noteScroll">
      {draft !== null ? <div className="lr-noteEdit">
        <textarea rows={Math.max(3, Math.min(8, Math.ceil(draft.length / 24) + 1))}
          autoFocus value={draft} data-unsaved={changed ? 'yes' : 'no'} aria-label={brief ? '编辑要点' : '编辑全文'}
          onChange={e => setDraft(e.target.value)}
          onKeyDown={e => {
            e.stopPropagation()
            if (e.nativeEvent.isComposing) return
            if (e.key === 'Escape') { e.preventDefault(); cancel(); setDraft(null); setError('') }
            else if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); save() }
          }} />
        <div className="lr-noteEditFooter">
          <span className="lr-noteEditHint">Esc 取消 · ⌘↵ 保存</span>
          <span className="lr-noteEditActions">
            <button type="button" className="lr-noteEditCancel" onClick={() => { cancel(); setDraft(null); setError('') }}>取消</button>
            <button type="button" className="lr-noteEditSave" disabled={!changed || !draft.trim()} onClick={save}>保存</button>
          </span>
        </div>
        {draft.trim() === '' ? <p className="lr-noteEditError" role="alert">内容不能为空</p> : null}
      </div> : <>
        <div className={'lr-noteAnswer lr-tutorMarkdown' + (value ? '' : ' lr-noteAnswerEmpty')}>
          {value ? (brief ? <p className="lr-noteBrief">{value}</p> : <LessonMarkdown variant="tutor" markdown={value} idPrefix={'note-' + note.id} />) : <p className="lr-noteHint">还没有写备注，点击“编辑”写下自己的理解。</p>}
        </div>
        {note.summary && (
          <div className="lr-noteFold">
            <button type="button" className="lr-noteFoldToggle" aria-expanded={full} aria-label={full ? '收起全文' : '展开全文'} title={full ? '收起全文' : '展开全文'} onClick={() => setFull(!full)}>
              <span>{full ? '收起全文' : '展开全文'}</span>
              <Icon name="expand" size={14} className={full ? 'is-open' : undefined} />
            </button>
          </div>
        )}
      </>}
      {followUps.length > 0 && (
        <section className="lr-noteFollowups" aria-label="补充回答">
          <button type="button" className="lr-noteFollowToggle" aria-expanded={followOpen} title={followOpen ? '收起补充回答' : '展开补充回答'} onClick={() => setFollowOpen(v => !v)}>
            <span>补充回答 · {followUps.length}</span>
            <Icon name="expand" size={14} className={followOpen ? 'is-open' : undefined} />
          </button>
          {followOpen && (
            <div className="lr-noteFollowList">
              {followUps.map((followUp, index) => (
                <article key={followUp.id} className="lr-noteFollowup" data-followup-id={followUp.id}>
                  {editingFollow?.id === followUp.id ? (
                    <div className="lr-noteFollowEdit" onKeyDown={event => {
                      event.stopPropagation()
                      if (event.nativeEvent.isComposing) return
                      if (event.key === 'Escape') { event.preventDefault(); setEditingFollow(null) }
                      else if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') { event.preventDefault(); saveFollowEdit() }
                    }}>
                      <div className="lr-noteFollowType"><span>追问 · {followLabel(followUp)}</span><span className="lr-noteEditBadge">编辑中</span></div>
                      <label>追问内容<input type="text" aria-label="追问内容" value={editingFollow.question} onChange={e => setEditingFollow({ ...editingFollow, question: e.target.value, error: '' })} /></label>
                      <label>补充回答<textarea aria-label="补充回答" rows={Math.max(3, Math.min(8, Math.ceil(editingFollow.answer.length / 26) + 1))} value={editingFollow.answer} onChange={e => setEditingFollow({ ...editingFollow, answer: e.target.value, error: '' })} /></label>
                      {editingFollow.error === '' ? null : <p role="alert" className="lr-noteFollowEditError">{editingFollow.error}</p>}
                      <div className="lr-noteEditFooter">
                        <span className="lr-noteEditHint">Esc 取消 · ⌘↵ 保存</span>
                        <span className="lr-noteEditActions">
                          <button type="button" className="lr-noteEditCancel" onClick={() => setEditingFollow(null)}>取消</button>
                          <button type="button" className="lr-noteEditSave" disabled={editingFollow.answer.trim() === ''} onClick={saveFollowEdit}>保存</button>
                        </span>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="lr-noteFollowMeta">
                        <span className="lr-noteFollowType">追问 · {followLabel(followUp)}</span>
                        <span className="lr-noteFollowActions">
                          <button type="button" className="lr-noteIconBtn" aria-label={`编辑第 ${index + 1} 条补充回答`} title="编辑" onClick={() => setEditingFollow({ id: followUp.id, question: followUp.question, answer: followUp.answer, error: '' })}><PencilGlyph /></button>
                          <button type="button" className="lr-noteIconBtn lr-noteDeleteIcon" aria-label={`删除第 ${index + 1} 条补充回答`} title="删除" onClick={() => { setEditingFollow(current => current?.id === followUp.id ? null : current); onRemoveFollowUp(note.id, followUp.id) }}><TrashGlyph /></button>
                        </span>
                      </div>
                      {followUp.selectedText?.trim() && followUp.question.trim() !== '' ? (
                        <div className="lr-noteFollowQuestion"><p>{followUp.question}</p></div>
                      ) : null}
                      <div className="lr-noteFollowAnswer lr-tutorMarkdown">
                        <LessonMarkdown variant="tutor" markdown={followUp.answer} idPrefix={'note-follow-' + note.id + '-' + followUp.id} />
                      </div>
                    </>
                  )}
                </article>
              ))}
            </div>
          )}
        </section>
      )}
      {note.syncError === undefined || note.syncError === '' ? null : (
        <div className="lr-noteSyncError" role="alert">
          <span>{note.syncError}</span>
          <button type="button" disabled={syncing} onClick={retrySync}>{syncing ? '同步中…' : '重试同步'}</button>
        </div>
      )}
    </div>
    {draft === null && (confirm || saved) ? <div className="lr-noteFooter">
      {confirm ? <><span>删除整条标注？</span>
        <button type="button" onClick={() => { setConfirm(false); setError('') }}>取消</button>
        <button type="button" className="lr-deleteNote" onClick={() => { if (!remove()) setError('删除失败，标注仍然保留。') }}>确认删除</button></> : <span className="lr-noteStatus" role="status">{saved ? '已保存 ✓' : ''}</span>}
    </div> : null}
    {error && <p role="alert">{error}</p>}
  </section>
}
