import { collectHeadings } from '@/client/lib/markdown'
import type { AnnotationContext, QuoteSelection, TutorAnchor } from '@/client/types'
import type { TutorReference } from '@/client/lib/tutor'
import type { TutorRect } from '@/client/lib/tutor-placement'
import type { LibraryLesson, NoteSource } from '@/shared/types'

export const ANNOTATION_STORAGE_PREFIX = 'lr.notes.v1.'

export interface AnnotationFollowUp {
  id: string
  question: string
  answer: string
  selectedText?: string
  requestId?: string
  summary?: string
  createdAt: string
  /** True only after the companion personal note (Host) has been written. */
  noteSynced?: boolean
}

export interface AnnotationPersonalNote {
  noteId: string
  revision: number
  /** The linked Host note disappeared (for example HTTP 404); a retry creates a new one. */
  missing?: boolean
}

export interface ReadingNote {
  id: string
  quote: string
  answer: string
  summary?: string
  editedAnswer?: string
  block: string
  heading: string
  folded: boolean
  answerOnly?: boolean
  author?: 'robot' | 'user'
  followUps?: AnnotationFollowUp[]
  personalNote?: AnnotationPersonalNote
  syncError?: string
  /** Original material locator captured when the annotation was created. */
  source?: 'readme' | 'code'
  lineStart?: number | null
  lineEnd?: number | null
  fileIndex?: number | null
  fileId?: string | null
}

export type AnnotationIntent = 'explain' | 'example'

export interface AnnotationAskRequest {
  note: ReadingNote
  text: string
  anchor: TutorAnchor | null
  /** Visible annotation card rectangle; the floating tutor window avoids this surface. */
  surface?: TutorRect | null
  range: Range | null
  courseId: string
  lessonId: string
}

export interface AnnotationSourceLocation {
  source: 'readme' | 'code'
  headingId: string
  headingTitle: string
  lineStart: number | null
  lineEnd: number | null
  fileIndex: number | null
  fileId: string | null
}

export function annotationStorageKey(profile: string, courseId: string, lessonId: string): string {
  return ANNOTATION_STORAGE_PREFIX + JSON.stringify([profile, courseId, lessonId])
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function stringOrUndefined(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

function stringOrNull(value: unknown): string | null | undefined {
  if (typeof value === 'string') return value
  if (value === null) return null
  return undefined
}

function numberOrNull(value: unknown): number | null | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (value === null) return null
  return undefined
}

function normalizeFollowUps(value: unknown): AnnotationFollowUp[] | undefined {
  if (!Array.isArray(value)) return undefined
  const followUps: AnnotationFollowUp[] = []
  for (const item of value) {
    if (!isRecord(item)) continue
    if (typeof item.id !== 'string' || typeof item.question !== 'string' || typeof item.answer !== 'string') continue
    const followUp: AnnotationFollowUp = {
      id: item.id,
      question: item.question,
      answer: item.answer,
      createdAt: typeof item.createdAt === 'string' ? item.createdAt : new Date(0).toISOString(),
    }
    const selectedText = stringOrUndefined(item.selectedText)
    const requestId = stringOrUndefined(item.requestId)
    const summary = stringOrUndefined(item.summary)
    if (selectedText !== undefined && selectedText !== '') followUp.selectedText = selectedText
    if (requestId !== undefined && requestId !== '') followUp.requestId = requestId
    if (summary !== undefined && summary !== '') followUp.summary = summary
    if (item.noteSynced === true) followUp.noteSynced = true
    followUps.push(followUp)
  }
  return followUps
}

function normalizePersonalNote(value: unknown): AnnotationPersonalNote | undefined {
  if (!isRecord(value)) return undefined
  if (typeof value.noteId !== 'string' || value.noteId === '') return undefined
  if (typeof value.revision !== 'number' || !Number.isFinite(value.revision) || value.revision < 0) return undefined
  return {
    noteId: value.noteId,
    revision: Math.floor(value.revision),
    ...(value.missing === true ? { missing: true } : {}),
  }
}

/**
 * Validate stored annotations. Old records without follow-up fields load
 * unchanged; malformed optional follow-up data is ignored instead of dropping
 * the user's original annotation.
 */
export function parseReadingNotes(raw: unknown): ReadingNote[] {
  if (!Array.isArray(raw)) throw new Error('notes must be an array')
  if (!raw.every(item => isRecord(item) && ['id', 'quote', 'answer', 'block', 'heading'].every(key => typeof item[key] === 'string'))) {
    throw new Error('invalid reading note')
  }
  return raw.map(item => {
    const record = item as Record<string, unknown>
    const note: ReadingNote = {
      ...(record as unknown as ReadingNote),
      id: record.id as string,
      quote: record.quote as string,
      answer: record.answer as string,
      block: record.block as string,
      heading: record.heading as string,
      folded: record.folded === true,
    }
    const followUps = normalizeFollowUps(record.followUps)
    if (followUps === undefined) delete note.followUps
    else note.followUps = followUps
    const personalNote = normalizePersonalNote(record.personalNote)
    if (personalNote === undefined) delete note.personalNote
    else note.personalNote = personalNote
    if (typeof record.syncError !== 'string' || record.syncError === '') delete note.syncError
    if (record.author !== 'robot' && record.author !== 'user') delete note.author
    if (record.answerOnly !== true) delete note.answerOnly
    if (record.source !== 'readme' && record.source !== 'code') delete note.source
    const editedAnswer = stringOrUndefined(record.editedAnswer)
    if (editedAnswer === undefined) delete note.editedAnswer
    const summary = stringOrUndefined(record.summary)
    if (summary === undefined) delete note.summary
    const lineStart = numberOrNull(record.lineStart)
    if (lineStart === undefined) delete note.lineStart
    const lineEnd = numberOrNull(record.lineEnd)
    if (lineEnd === undefined) delete note.lineEnd
    const fileIndex = numberOrNull(record.fileIndex)
    if (fileIndex === undefined) delete note.fileIndex
    const fileId = stringOrNull(record.fileId)
    if (fileId === undefined) delete note.fileId
    return note
  })
}

/** Full annotation content used as read-only context for follow-up questions. */
export function annotationFullText(note: ReadingNote): string {
  const body = (note.editedAnswer ?? note.answer ?? '').trim()
  if (body !== '') return body
  const summary = (note.summary ?? '').trim()
  if (summary !== '') return summary
  return note.quote.trim()
}

function normalizeSelectionMatch(text: string): string {
  return text
    .replace(/\\(?:cdot|times)/g, '')
    .replace(/\\frac\{([^{}]*)\}\{([^{}]*)\}/g, '$1$2')
    .replace(/\\(?:left|right|quad|qquad|,|;|!|text|mathrm|mathbf|operatorname)/g, '')
    .replace(/\\([a-zA-Z]+)/g, '$1')
    .replace(/[${}\\^_]/g, '')
    .replace(/[−–—]/g, '-')
    .replace(/[·⋅∙×]/g, '')
    .replace(/[′’]/g, "'")
    .replace(/\s+/g, '')
    .toLowerCase()
}

/** Tolerant content check for append binding: rendered KaTeX text may differ from its Markdown source. */
export function annotationContainsSelection(note: ReadingNote, selectedText: string): boolean {
  const needle = normalizeSelectionMatch(selectedText)
  if (needle === '') return true
  const sources = [
    annotationFullText(note),
    note.summary ?? '',
    note.quote,
    ...(note.followUps ?? []).flatMap(item => [item.question, item.answer, item.selectedText ?? '']),
  ]
  return sources.some(source => normalizeSelectionMatch(source).includes(needle))
}

export function annotationAuthorLabel(note: ReadingNote): string {
  return note.author === 'user' ? '我的标注' : '助教标注'
}

function lineRangeOf(content: string, quote: string): { start: number; end: number } | null {
  const needle = quote.trim()
  if (needle === '') return null
  const lines = content.replace(/\r\n?/g, '\n').split('\n')
  const needleLines = needle.split('\n').map(line => line.trim()).filter(Boolean)
  if (needleLines.length === 0) return null
  const first = needleLines[0]!
  const startIndex = lines.findIndex(line => line.includes(first))
  if (startIndex >= 0) {
    let endIndex = startIndex
    for (const extra of needleLines.slice(1)) {
      const at = lines.findIndex((line, index) => index > endIndex && line.includes(extra))
      if (at < 0) break
      endIndex = at
    }
    return { start: startIndex + 1, end: endIndex + 1 }
  }
  const normalized = content.replace(/\r\n?/g, '\n')
  const at = normalized.indexOf(needle)
  if (at < 0) return null
  const start = normalized.slice(0, at).split('\n').length
  const end = start + needle.split('\n').length - 1
  return { start, end }
}

function headingTitleForId(lesson: LibraryLesson, headingId: string): string {
  if (headingId === '') return ''
  return collectHeadings(lesson.readme, 'lr-h').find(item => item.id === headingId)?.text ?? ''
}

function headingBeforeOffset(markdown: string, offset: number): { id: string; title: string } {
  const before = markdown.slice(0, Math.max(0, offset))
  const headings = collectHeadings(markdown, 'lr-h')
  const matches = Array.from(before.matchAll(/^#{1,6}\s+(.+?)\s*#*\s*$/gm))
  const last = matches[matches.length - 1]
  if (last === undefined) return { id: '', title: '' }
  const title = (last[1] ?? '').trim()
  const heading = headings.find(item => item.text === title)
  return { id: heading?.id ?? '', title }
}

/** Resolve the original lesson text or reference code that an annotation belongs to. */
export function locateAnnotationSource(lesson: LibraryLesson, note: ReadingNote): AnnotationSourceLocation {
  const quote = note.quote.trim()
  const explicitSource = note.source
  const explicitFileIndex = typeof note.fileIndex === 'number' && note.fileIndex >= 0 && note.fileIndex < lesson.code.length ? note.fileIndex : null

  const codeLocation = (index: number): AnnotationSourceLocation | null => {
    const file = lesson.code[index]
    if (file === undefined) return null
    const range = lineRangeOf(file.content, quote)
    const start = numberOrNull(note.lineStart)
    const end = numberOrNull(note.lineEnd)
    return {
      source: 'code',
      headingId: '',
      headingTitle: file.name,
      lineStart: range?.start ?? (typeof start === 'number' ? start : null),
      lineEnd: range?.end ?? (typeof end === 'number' ? end : null),
      fileIndex: index,
      fileId: file.name,
    }
  }

  if (explicitSource === 'code') {
    const byId = typeof note.fileId === 'string' && note.fileId !== '' ? lesson.code.findIndex(file => file.name === note.fileId) : -1
    const located = codeLocation(byId >= 0 ? byId : explicitFileIndex ?? (quote !== '' ? lesson.code.findIndex(file => file.content.includes(quote.split('\n')[0]?.trim() ?? '')) : -1))
    if (located !== null) return located
  }

  const readme = lesson.readme.replace(/\r\n?/g, '\n')
  const readmeAt = quote !== '' ? readme.indexOf(quote) : -1
  if (explicitSource !== 'code' && (readmeAt >= 0 || explicitSource === 'readme' || quote === '' || !lesson.code.some(file => file.content.includes(quote.split('\n')[0]?.trim() ?? '')))) {
    let headingId = note.heading || ''
    let headingTitle = headingTitleForId(lesson, headingId)
    if (headingId === '' && readmeAt >= 0) {
      const heading = headingBeforeOffset(readme, readmeAt)
      headingId = heading.id
      headingTitle = heading.title
    }
    let lineStart = numberOrNull(note.lineStart)
    let lineEnd = numberOrNull(note.lineEnd)
    if (readmeAt >= 0) {
      const range = lineRangeOf(readme, quote)
      if (range !== null) {
        lineStart = range.start
        lineEnd = range.end
      } else {
        lineStart = readme.slice(0, readmeAt).split('\n').length
        lineEnd = lineStart + quote.split('\n').length - 1
      }
    }
    return {
      source: 'readme',
      headingId,
      headingTitle,
      lineStart: typeof lineStart === 'number' ? lineStart : null,
      lineEnd: typeof lineEnd === 'number' ? lineEnd : null,
      fileIndex: null,
      fileId: null,
    }
  }

  for (let index = 0; index < lesson.code.length; index += 1) {
    const file = lesson.code[index]
    if (file !== undefined && quote !== '' && file.content.includes(quote.split('\n')[0]?.trim() ?? '')) {
      const located = codeLocation(index)
      if (located !== null) return located
    }
  }

  return {
    source: 'readme',
    headingId: note.heading || '',
    headingTitle: headingTitleForId(lesson, note.heading || ''),
    lineStart: numberOrNull(note.lineStart) ?? null,
    lineEnd: numberOrNull(note.lineEnd) ?? null,
    fileIndex: null,
    fileId: null,
  }
}

export function annotationAskContext(lesson: LibraryLesson, note: ReadingNote, selectedText?: string): AnnotationContext {
  const location = locateAnnotationSource(lesson, note)
  const fullText = annotationFullText(note)
  return {
    id: note.id,
    ...(note.author === undefined ? {} : { author: note.author }),
    quote: note.quote,
    fullText,
    heading: location.headingTitle,
    headingId: location.headingId,
    source: location.source,
    lineStart: location.lineStart,
    lineEnd: location.lineEnd,
    fileIndex: location.fileIndex,
    fileId: location.fileId,
    ...(selectedText !== undefined && selectedText.trim() !== '' ? { selectedText: selectedText.trim() } : {}),
    ...(note.summary === undefined || note.summary.trim() === '' ? {} : { summary: note.summary.trim() }),
  }
}

/** Build the lossless locator persisted in the tutor prompt for an annotation follow-up. */
export function referenceFromQuote(quote: QuoteSelection): TutorReference {
  const annotation = quote.annotation
  const selectionText = annotation ? (annotation.quote.trim() !== '' ? annotation.quote : quote.text) : quote.text
  const base: TutorReference = {
    courseId: quote.courseId,
    lessonId: quote.lessonId,
    source: quote.source,
    headingId: quote.headingId,
    fileId: quote.source === 'code' ? (quote.fileId ?? null) : null,
    fileIndex: quote.fileIndex,
    lineStart: quote.lineStart,
    lineEnd: quote.lineEnd,
    selectionText,
  }
  if (annotation === undefined || annotation === null) return base
  const selected = annotation.selectedText?.trim() ?? ''
  const result: TutorReference = { ...base, annotationId: annotation.id }
  if (selected !== '' && selected !== selectionText) result.selectedText = selected
  return result
}

export interface FollowUpInput {
  question: string
  answer: string
  selectedText?: string
  requestId?: string
  summary?: string
}

export function followUpMatches(existing: AnnotationFollowUp, input: FollowUpInput): boolean {
  const requestId = input.requestId?.trim() ?? ''
  if (requestId !== '' && existing.requestId === requestId) return true
  return existing.question.trim() === input.question.trim()
    && existing.answer.trim() === input.answer.trim()
    && (existing.selectedText ?? '').trim() === (input.selectedText ?? '').trim()
}

function safeIdPart(value: string): string {
  return value.replace(/[^A-Za-z0-9._:-]/g, '_').slice(0, 96)
}

export function createFollowUp(input: FollowUpInput): AnnotationFollowUp {
  const requestId = input.requestId?.trim() ?? ''
  const followUp: AnnotationFollowUp = {
    id: requestId !== '' ? 'fu-' + safeIdPart(requestId) : 'fu-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
    question: input.question,
    answer: input.answer,
    createdAt: new Date().toISOString(),
    noteSynced: false,
  }
  const selectedText = input.selectedText?.trim() ?? ''
  if (selectedText !== '') followUp.selectedText = selectedText
  if (requestId !== '') followUp.requestId = requestId
  const summary = input.summary?.trim() ?? ''
  if (summary !== '') followUp.summary = summary
  return followUp
}

function collapseTitle(text: string, max = 64): string {
  const chars = Array.from(text.replace(/\s+/g, ' ').trim())
  return chars.length > max ? chars.slice(0, max).join('') + '…' : chars.join('')
}

/** Content mirrored into the existing personal-notes Host API for an annotation thread. */
export function annotationPersonalNoteContent(lesson: LibraryLesson, note: ReadingNote): {
  title: string
  body: string
  source?: NoteSource
  courseId: string
  lessonId: string
  lessonTitle: string
} {
  const fullText = annotationFullText(note)
  const title = collapseTitle(note.summary?.trim() || note.quote.trim() || fullText || lesson.title || '课堂标注') || '课堂标注'
  const parts: string[] = []
  if (note.quote.trim() !== '') parts.push('> 原文摘录：\n> ' + note.quote.trim().replace(/\n/g, '\n> '))
  if (fullText !== '' && fullText !== note.quote.trim()) parts.push(fullText)
  const followUps = note.followUps ?? []
  if (followUps.length > 0) {
    parts.push('## 补充问答')
    followUps.forEach((followUp, index) => {
      const lines: string[] = [`### 追问 ${index + 1}`]
      if (followUp.selectedText !== undefined && followUp.selectedText.trim() !== '') {
        lines.push('> 选段：' + followUp.selectedText.trim().replace(/\n/g, '\n> '))
      }
      if (followUp.question.trim() !== '') lines.push('**问：** ' + followUp.question.trim())
      lines.push(followUp.answer.trim())
      parts.push(lines.join('\n\n'))
    })
  }
  const location = locateAnnotationSource(lesson, note)
  const quote = note.quote.trim()
  const source: NoteSource | undefined = quote === '' ? undefined : {
    kind: 'selection',
    sourceType: location.source,
    quote,
    ...(location.headingTitle === '' ? {} : { heading: location.headingTitle }),
    ...(location.headingId === '' ? {} : { headingId: location.headingId }),
    ...(location.lineStart === null ? {} : { lineStart: location.lineStart }),
    ...(location.lineEnd === null ? {} : { lineEnd: location.lineEnd }),
    ...(location.fileIndex === null ? {} : { fileIndex: location.fileIndex }),
    ...(location.fileId === null ? {} : { fileName: location.fileId }),
  }
  return {
    title,
    body: parts.join('\n\n'),
    ...(source === undefined ? {} : { source }),
    courseId: lesson.courseId,
    lessonId: lesson.id,
    lessonTitle: lesson.title,
  }
}
