import { TUTOR_MARKER } from '@/shared/constants'
import type { ChatNode } from '@/client/types'

export interface TutorMessage {
  key: string
  role: 'user' | 'assistant'
  context?: string
  question?: string
  text: string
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

/** Split a marked tutor prompt into its attribution, quote and question. */
export function splitTutorPrompt(raw: string): { context: string; quote: string; question: string } {
  const plain = String(raw || '')
    .replace(/\r\n?/g, '\n')
    .replace(/^\s*>\s?/gm, '')
    .replace(/^[ \t]+$/gm, '')
  const body = plain.replace(/^【学习教程助教】\s*\n?/, '').trim()
  if (body.startsWith('【')) {
    const end = body.indexOf('】')
    if (end !== -1) {
      const context = body.slice(1, end).trim()
      const rest = body.slice(end + 1).replace(/^\n/, '')
      const splitAt = rest.lastIndexOf('\n\n')
      if (splitAt !== -1) {
        return { context, quote: rest.slice(0, splitAt).trim(), question: rest.slice(splitAt + 2).trim() }
      }
      return { context, quote: rest.trim(), question: '' }
    }
  }
  return { context: '', quote: '', question: body }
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
  if (Array.isArray(nodes)) {
    for (const node of nodes) {
      if (node.kind === 'user' || node.kind === 'steering') {
        const text = nodeText(node)
        open = text.includes(TUTOR_MARKER)
        if (open) {
          const prompt = splitTutorPrompt(text)
          messages.push({
            key: `u${node.seq ?? ''}`,
            role: 'user',
            context: prompt.context,
            question: prompt.question || prompt.quote || text,
            text: prompt.question || prompt.quote || text,
          })
        }
      } else if (open && node.kind === 'assistant') {
        const text = nodeText(node)
        if (text.trim() !== '') messages.push({ key: `a${node.seq ?? ''}`, role: 'assistant', text })
      }
    }
  }
  let streamingText = ''
  if (open && partial && typeof partial === 'object') {
    streamingText = blockText((partial as { blocks?: unknown }).blocks, 'blocks')
  }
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
