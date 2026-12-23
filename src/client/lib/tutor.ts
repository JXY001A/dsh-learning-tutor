import { splitNote, streamingBody } from './note-summary'
import { TUTOR_MARKER } from '@/shared/constants'
import type { ChatNode } from '@/client/types'

export interface TutorReference {
  courseId: string
  lessonId: string
  source: 'readme' | 'code'
  headingId: string
  fileId: string | null
  fileIndex: number | null
  lineStart: number | null
  lineEnd: number | null
  selectionText: string
  /** Annotation that this follow-up question originated from (stable annotation id). */
  annotationId?: string
  /** Segment selected inside the annotation when it differs from selectionText. */
  selectedText?: string
}

/** Private, lossless locator persisted in the user-authored tutor message itself. */
export const TUTOR_REFERENCE_PREFIX = '【引用定位元数据】'

/** Private request id persisted in every new tutor prompt for exact receipt matching. */
export const TUTOR_REQUEST_PREFIX = '【助教请求标识】'

/** Private exact question length persisted at the prompt tail to disambiguate marker collisions. */
export const TUTOR_QUESTION_LENGTH_PREFIX = '【本次问题长度】'

export interface TutorMessage {
  key: string
  role: 'user' | 'assistant'
  context?: string
  summary?: string
  question?: string
  text: string
  reference?: TutorReference | null
  /** Exact request id of the user turn (assistant turns inherit it for safe append dedupe). */
  requestId?: string | null
}

export interface TutorThread {
  open: boolean
  messages: TutorMessage[]
  streamingText: string
}

function blockText(value: unknown, kind: 'text' | 'blocks'): string {
  if (!Array.isArray(value)) return ''
  return value
    .map(block => {
      if (!block || typeof block !== 'object') return ''
      if (kind === 'text') {
        const candidate = block as { type?: unknown; text?: unknown }
        return candidate.type === 'text' && typeof candidate.text === 'string' ? candidate.text : ''
      }
      const candidate = block as { kind?: unknown; text?: unknown }
      return candidate.kind === 'text' && typeof candidate.text === 'string' ? candidate.text : ''
    })
    .filter(Boolean)
    .join('\n')
}

/** Extract the plain text content of a DSH chat node. */
export function nodeText(node: unknown): string {
  if (node === null || node === undefined || typeof node !== 'object') return ''
  const candidate = node as ChatNode
  if (candidate.kind === 'user' || candidate.kind === 'steering') return blockText(candidate.content, 'text')
  if (candidate.kind === 'assistant') return blockText(candidate.blocks, 'blocks')
  return ''
}

/** Only legacy quoted prefixes are blockquotes; student questions are preserved verbatim. */
function stripLegacyQuotePrefixes(text: string): string {
  return text.replace(/^\s*>\s?/gm, '').replace(/^[ \t]+$/gm, '').trim()
}

/**
 * DSH's native composer serializes our inserted quote as one outer Markdown blockquote:
 * every line (including blank lines) gets a single `> ` prefix. Strip exactly that one
 * complete layer when present; raw prompts, unmarked questions and student `>` lines stay intact.
 */
export function unwrapTutorWireText(raw: string): string {
  const normalized = String(raw ?? '').replace(/\r\n?/g, '\n')
  const lines = normalized.split('\n')
  if (lines.length === 0 || !lines.every(line => line.startsWith('>'))) return normalized
  const stripped = lines.map(line => line.startsWith('> ') ? line.slice(2) : line.slice(1))
  if (stripped[0]?.trim() !== TUTOR_MARKER) return normalized
  return stripped.join('\n')
}

interface ParsedTutorMetadata {
  cleaned: string
  requestId: string | null
  reference: TutorReference | null
  questionLength: number | null
}

function parseReferenceValue(value: string): TutorReference | null {
  try {
    const parsed = JSON.parse(decodeURIComponent(value)) as unknown
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    return parsed as TutorReference
  } catch {
    return null
  }
}

function parseMetadataLine(line: string): { kind: 'request'; value: string } | { kind: 'reference'; value: string } | { kind: 'question-length'; value: number } | null {
  const trimmed = line.trim()
  if (trimmed.startsWith(TUTOR_QUESTION_LENGTH_PREFIX)) {
    const raw = trimmed.slice(TUTOR_QUESTION_LENGTH_PREFIX.length).trim()
    if (/^\d+$/.test(raw)) {
      const value = Number(raw)
      if (Number.isSafeInteger(value)) return { kind: 'question-length', value }
    }
    return null
  }
  if (trimmed.startsWith(TUTOR_REQUEST_PREFIX)) {
    const value = trimmed.slice(TUTOR_REQUEST_PREFIX.length).trim()
    return value !== '' && !/\s/.test(value) ? { kind: 'request', value } : null
  }
  if (trimmed.startsWith(TUTOR_REFERENCE_PREFIX)) {
    const value = trimmed.slice(TUTOR_REFERENCE_PREFIX.length).trim()
    return value !== '' ? { kind: 'reference', value } : null
  }
  return null
}

/**
 * Parse only a real metadata boundary:
 * - trailing request / question-length / reference metadata block,
 * - or a legacy trailing reference line,
 * - plus the old synthetic reference line immediately before 【本次问题】.
 * Marker-like text inside the student's question is never removed or extracted.
 */
function parseTutorPromptMetadata(canonical: string): ParsedTutorMetadata {
  const lines = canonical.split('\n')
  let end = lines.length - 1
  while (end >= 0 && lines[end].trim() === '') end -= 1
  let requestId: string | null = null
  let reference: TutorReference | null = null
  let questionLength: number | null = null
  const metaIndices = new Set<number>()
  if (end >= 0) {
    const requestLine = parseMetadataLine(lines[end] ?? '')
    if (requestLine?.kind === 'request') {
      requestId = requestLine.value
      metaIndices.add(end)
      end -= 1
    }
  }
  if (end >= 0) {
    const lengthLine = parseMetadataLine(lines[end] ?? '')
    if (lengthLine?.kind === 'question-length') {
      questionLength = lengthLine.value
      metaIndices.add(end)
      end -= 1
    }
  }
  if (reference === null && end >= 0) {
    const referenceLine = parseMetadataLine(lines[end] ?? '')
    if (referenceLine?.kind === 'reference') {
      const parsed = parseReferenceValue(referenceLine.value)
      if (parsed !== null) {
        reference = parsed
        metaIndices.add(end)
        end -= 1
      }
    }
  }
  let working = metaIndices.size === 0 ? [...lines] : lines.filter((_, index) => !metaIndices.has(index))
  if (reference === null) {
    for (let index = 1; index < working.length; index += 1) {
      if ((working[index] ?? '').trim() !== '【本次问题】') continue
      const before = parseMetadataLine(working[index - 1] ?? '')
      if (before?.kind === 'reference') {
        const parsed = parseReferenceValue(before.value)
        if (parsed !== null) {
          reference = parsed
          working = [...working.slice(0, index - 1), ...working.slice(index)]
        }
      }
      break
    }
  }
  return { cleaned: working.join('\n'), requestId, reference, questionLength }
}

export function extractTutorRequestId(raw: string): string | null {
  const canonical = unwrapTutorWireText(raw)
  return parseTutorPromptMetadata(canonical).requestId
}

/** Split a marked tutor prompt into its attribution, quote and question. */
export function splitTutorPrompt(raw: string): { context: string; quote: string; question: string; reference: TutorReference | null } {
  const canonical = unwrapTutorWireText(raw)
  const { cleaned: normalized, reference, questionLength } = parseTutorPromptMetadata(canonical)
  const body = normalized.replace(/^【学习教程助教】[ \t]*\n?/, '').trim()
  if (body.startsWith('【')) {
    const end = body.indexOf('】')
    if (end !== -1) {
      const context = body.slice(1, end).trim()
      const rest = body.slice(end + 1).replace(/^\n/, '')
      // New prompts record the exact trimmed question length: take the tail verbatim so marker-like
      // lines inside selection, auxiliary context or the student question never split the structure.
      if (questionLength !== null && questionLength <= rest.length) {
        const question = rest.slice(rest.length - questionLength)
        const prefix = rest.slice(0, rest.length - questionLength)
        const quote = reference !== null
          ? reference.selectionText
          : prefix.includes('【补充的局部上下文') ? '' : stripLegacyQuotePrefixes(prefix)
        return { context, quote, question, reference }
      }
      // Modern budgeted prompts delimit the student's question explicitly; keep its > lines and blank lines.
      const marker = /(^|\n)【本次问题】(?:\n|$)/.exec(rest)
      if (marker !== null) {
        const question = rest.slice(marker.index + marker[0].length).trim()
        const prefix = rest.slice(0, marker.index)
        const quote = reference !== null
          ? reference.selectionText
          : rest.includes('【补充的局部上下文') ? '' : stripLegacyQuotePrefixes(prefix)
        return { context, quote, question, reference }
      }
      // Legacy prompts have no explicit question marker: quote \n\n question.
      const splitAt = rest.lastIndexOf('\n\n')
      if (splitAt !== -1) {
        return { context, quote: stripLegacyQuotePrefixes(rest.slice(0, splitAt)), question: rest.slice(splitAt + 2).trim(), reference }
      }
      return { context, quote: stripLegacyQuotePrefixes(rest), question: '', reference }
    }
  }
  return { context: '', quote: '', question: body, reference }
}

/** Keep just the lesson heading and line range shown in a tutor context chip. */
export function compactTutorContext(context: string): string {
  const parts = String(context || '').split(' · ')
  if (parts.length < 2) return String(context || '')
  const out = [parts[1]]
  const last = parts[parts.length - 1]
  if (last && /^L\d+/.test(last) && parts.length > 2) out.push(last)
  return out.filter(Boolean).join(' · ')
}

/** Collect the tutor thread owned by this plugin from the current session's nodes. */
export function collectTutorThread(nodes: ChatNode[] | null | undefined, partial: unknown): TutorThread {
  const messages: TutorMessage[] = []
  let open = false
  let currentReference: TutorReference | null = null
  let currentQuestion = ''
  let currentRequestId: string | null = null
  if (Array.isArray(nodes)) {
    for (const node of nodes) {
      if (node.kind === 'user' || node.kind === 'steering') {
        const text = nodeText(node)
        open = text.includes(TUTOR_MARKER)
        if (open) {
          const prompt = splitTutorPrompt(text)
          const requestId = extractTutorRequestId(text)
          const question = prompt.question || prompt.quote || text
          messages.push({
            key: `u${node.seq ?? ''}`,
            role: 'user',
            context: prompt.context,
            question,
            text: question,
            reference: prompt.reference,
            requestId,
          })
          currentReference = prompt.reference
          currentQuestion = prompt.question || prompt.quote
          currentRequestId = requestId
        }
      } else if (open && node.kind === 'assistant') {
        const text = nodeText(node)
        if (text.trim() !== '') {
          messages.push({
            key: `a${node.seq ?? ''}`,
            role: 'assistant',
            ...splitNote(text),
            reference: currentReference,
            question: currentQuestion,
            requestId: currentRequestId,
          })
        }
      }
    }
  }
  let streamingText = ''
  if (open && partial && typeof partial === 'object') {
    streamingText = blockText((partial as { blocks?: unknown }).blocks, 'blocks')
  }
  streamingText = streamingBody(streamingText)
  return { open, messages, streamingText }
}

/** Produce a short "第 1 课 · 标题 · L3–5" style context label. */
export function quoteContextTitle(quote: {
  lessonTitle?: string
  lessonNumber?: string
  heading?: string
  lineStart?: number | null
  lineEnd?: number | null
} | null): string {
  if (quote === null) return ''
  const numberText = quote.lessonNumber ? String(Number(quote.lessonNumber) || quote.lessonNumber) : ''
  const lessonLabel = numberText !== '' ? `第 ${numberText} 课` : (quote.lessonTitle ?? '')
  const shortHeading = (quote.heading ?? '').includes(' · ')
    ? (quote.heading ?? '').slice(0, (quote.heading ?? '').indexOf(' · '))
    : (quote.heading ?? '')
  const lineLabel = quote.lineStart
    ? `L${quote.lineStart}${quote.lineEnd && quote.lineEnd !== quote.lineStart ? `–${quote.lineEnd}` : ''}`
    : ''
  let title = [lessonLabel, shortHeading].filter(Boolean).join(' · ')
  if (lineLabel !== '') title = title === '' ? lineLabel : `${title} · ${lineLabel}`
  if (title === '') title = [quote.lessonTitle, quote.heading].filter(Boolean).join(' · ')
  return title
}
