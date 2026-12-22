const BLOCK_TAGS = new Set([
  'ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'DIV', 'DL', 'DT', 'DD', 'FIGCAPTION', 'FIGURE',
  'FOOTER', 'FORM', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HEADER', 'HR', 'LI', 'MAIN', 'NAV',
  'OL', 'P', 'PRE', 'SECTION', 'TABLE', 'TBODY', 'TD', 'TFOOT', 'TH', 'THEAD', 'TR', 'UL',
])

export function normalizeSelectionSearch(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

function isMathMl(node: Node): boolean {
  return node.nodeType === Node.ELEMENT_NODE && (node as Element).classList.contains('katex-mathml')
}

function isHiddenText(node: Element): boolean {
  // KaTeX marks the visible .katex-html branch aria-hidden for accessibility; keep it.
  return node.classList.contains('lr-ln')
}

function isBlockLike(node: Element): boolean {
  return BLOCK_TAGS.has(node.tagName) || node.classList.contains('lr-codeLine')
}

function collectDisplay(node: Node, pieces: string[]): void {
  if (node.nodeType === Node.TEXT_NODE) {
    pieces.push(node.nodeValue ?? '')
    return
  }
  if (node.nodeType === Node.ELEMENT_NODE) {
    const element = node as Element
    if (isMathMl(element) || isHiddenText(element)) return
    if (element.tagName === 'BR') { pieces.push('\n'); return }
    if (isBlockLike(element)) pieces.push('\n')
    for (const child of Array.from(node.childNodes)) collectDisplay(child, pieces)
    if (isBlockLike(element)) pieces.push('\n')
    return
  }
  if (node.nodeType === Node.DOCUMENT_FRAGMENT_NODE) {
    for (const child of Array.from(node.childNodes)) collectDisplay(child, pieces)
  }
}

/**
 * Readable text of a DOM Range that keeps visible KaTeX output once and skips
 * the hidden MathML duplicate, preserving block line breaks for multi-line quotes.
 */
export function readableTextFromRange(range: Range): string {
  const fragment = range.cloneContents()
  const pieces: string[] = []
  collectDisplay(fragment, pieces)
  return pieces.join('')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim()
}

interface MappedSegment {
  text: string
  node: Text
  start: number
}

function collectMapped(node: Node, pieces: Array<{ kind: 'text'; segment: MappedSegment } | { kind: 'space' }>): void {
  if (node.nodeType === Node.TEXT_NODE) {
    const text = node.nodeValue ?? ''
    if (text !== '') pieces.push({ kind: 'text', segment: { text, node: node as Text, start: 0 } })
    return
  }
  if (node.nodeType === Node.ELEMENT_NODE) {
    const element = node as Element
    if (isMathMl(element) || isHiddenText(element)) return
    if (element.tagName === 'BR') { pieces.push({ kind: 'space' }); return }
    if (isBlockLike(element)) pieces.push({ kind: 'space' })
    for (const child of Array.from(node.childNodes)) collectMapped(child, pieces)
    if (isBlockLike(element)) pieces.push({ kind: 'space' })
    return
  }
  if (node.nodeType === Node.DOCUMENT_FRAGMENT_NODE) {
    for (const child of Array.from(node.childNodes)) collectMapped(child, pieces)
  }
}

interface Position { node: Text; offset: number }

function buildSearchIndex(container: Element): { text: string; map: Array<Position | null> } {
  const pieces: Array<{ kind: 'text'; segment: MappedSegment } | { kind: 'space' }> = []
  collectMapped(container, pieces)
  let text = ''
  const map: Array<Position | null> = []
  let pendingSpace = false
  let started = false
  const flushSpace = () => {
    if (!pendingSpace || !started) return
    text += ' '
    map.push(null)
    pendingSpace = false
  }
  for (const piece of pieces) {
    if (piece.kind === 'space') {
      if (started) pendingSpace = true
      continue
    }
    const segment = piece.segment
    for (let index = 0; index < segment.text.length; index += 1) {
      const ch = segment.text[index]!
      if (/\s/.test(ch)) {
        if (started) pendingSpace = true
        continue
      }
      flushSpace()
      started = true
      text += ch
      map.push({ node: segment.node, offset: segment.start + index })
    }
  }
  return { text, map }
}

/** Recreate a DOM Range from the readable selection text inside one selectable container. */
export function rangeFromReadableText(container: Element, text: string): Range | null {
  const target = normalizeSelectionSearch(text)
  if (target === '') return null
  const index = buildSearchIndex(container)
  const start = index.text.indexOf(target)
  if (start < 0) return null
  const endExclusive = start + target.length
  let first = start
  while (first < endExclusive && index.map[first] === null) first += 1
  let last = endExclusive - 1
  while (last >= start && index.map[last] === null) last -= 1
  const startPos = index.map[first]
  const endPos = index.map[last]
  if (first >= endExclusive || last < start || startPos === null || startPos === undefined || endPos === null || endPos === undefined) return null
  const range = document.createRange()
  range.setStart(startPos.node, startPos.offset)
  range.setEnd(endPos.node, endPos.offset + 1)
  return range
}
