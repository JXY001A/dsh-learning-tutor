/**
 * Make a partially streamed Markdown answer renderable without waiting for the
 * final chunk: close a trailing fenced code block and balanced display-math
 * block, and hide an unfinished trailing GFM table (header/separator/partial
 * row) so raw pipe rows and half-written separator lines never flash.
 */
function fenceMask(lines: string[]): boolean[] {
  const mask: boolean[] = []
  let open: { char: string; len: number } | null = null
  for (const line of lines) {
    const match = /^\s{0,3}(`{3,}|~{3,})(.*)$/.exec(line)
    if (match === null) {
      mask.push(open !== null)
      continue
    }
    const marker = match[1] ?? ''
    const rest = match[2] ?? ''
    mask.push(true)
    if (open === null) {
      open = { char: marker[0] ?? '`', len: marker.length }
    } else if (marker[0] === open.char && marker.length >= open.len && rest.trim() === '') {
      open = null
    }
  }
  return mask
}

function tableCells(line: string): string[] {
  let trimmed = line.trim()
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1)
  if (trimmed.endsWith('|')) trimmed = trimmed.slice(0, -1)
  return trimmed.split('|').map(cell => cell.trim())
}

function isCompleteTableSeparator(header: string, separator: string): boolean {
  const trimmed = separator.trim()
  if (!trimmed.startsWith('|') || !trimmed.endsWith('|')) return false
  const sepCells = tableCells(trimmed)
  const headerCells = tableCells(header)
  if (sepCells.length === 0 || sepCells.length !== headerCells.length) return false
  return sepCells.every(cell => /^:?-{3,}:?$/.test(cell))
}

function trimIncompleteTrailingTable(text: string): string {
  const lines = text.split('\n')
  const mask = fenceMask(lines)
  let end = lines.length
  while (end > 0 && lines[end - 1]!.trim() === '') end -= 1
  if (end === 0) return text
  let start = end
  while (start > 0 && !mask[start - 1] && lines[start - 1]!.trimStart().startsWith('|')) start -= 1
  if (start === end) return text
  // Support a table whose header row omits the leading pipe.
  if (start > 0 && !mask[start - 1]) {
    const previous = lines[start - 1]!.trim()
    if (previous !== '' && previous.includes('|') && !previous.startsWith('```') && !previous.startsWith('~~~')) start -= 1
  }
  const block = lines.slice(start, end)
  let keep = 0
  if (block.length >= 2 && isCompleteTableSeparator(block[0]!, block[1]!)) {
    keep = 2
    for (let index = 2; index < block.length; index += 1) {
      const row = block[index]!.trim()
      if (!row.startsWith('|')) break
      if (index === block.length - 1 && !row.endsWith('|')) break
      keep += 1
    }
  }
  if (keep === block.length) return text
  return [...lines.slice(0, start), ...block.slice(0, keep), ...lines.slice(end)].join('\n')
}

export function stabilizeStreamingMarkdown(input: string): string {
  const text = String(input ?? '').replace(/\r\n?/g, '\n')
  if (text === '') return ''
  const lines = text.split('\n')
  let openFence: { char: string; len: number } | null = null
  for (const line of lines) {
    const match = /^\s{0,3}(`{3,}|~{3,})(.*)$/.exec(line)
    if (match === null) continue
    const marker = match[1] ?? ''
    const rest = match[2] ?? ''
    if (openFence === null) {
      openFence = { char: marker[0] ?? '`', len: marker.length }
    } else if (marker[0] === openFence.char && marker.length >= openFence.len && rest.trim() === '') {
      openFence = null
    }
  }
  let out = text
  if (openFence !== null) {
    const fence = openFence.char.repeat(openFence.len)
    out = out.endsWith('\n') ? out + fence : out + '\n' + fence
  }
  // Count display-math delimiters outside fenced code blocks.
  let displayMathCount = 0
  let inFence = false
  let fenceChar = ''
  let fenceLen = 0
  for (const line of out.split('\n')) {
    const fenceMatch = /^\s{0,3}(`{3,}|~{3,})(.*)$/.exec(line)
    if (fenceMatch !== null) {
      const marker = fenceMatch[1] ?? ''
      const rest = fenceMatch[2] ?? ''
      if (!inFence) {
        inFence = true
        fenceChar = marker[0] ?? '`'
        fenceLen = marker.length
      } else if (marker[0] === fenceChar && marker.length >= fenceLen && rest.trim() === '') {
        inFence = false
      }
      continue
    }
    if (inFence) continue
    let cursor = 0
    while (cursor < line.length - 1) {
      const at = line.indexOf('$$', cursor)
      if (at < 0) break
      displayMathCount += 1
      cursor = at + 2
    }
  }
  if (displayMathCount % 2 === 1) {
    const openAt = out.lastIndexOf('$$')
    const body = openAt >= 0 ? out.slice(openAt + 2) : ''
    const opens = (body.match(/\{/g) ?? []).length
    const closes = (body.match(/\}/g) ?? []).length
    const completeEnough = opens === closes && !body.trimEnd().endsWith('\\')
    if (completeEnough) out = out.endsWith('\n') ? out + '$$' : out + '\n$$'
  }
  // Hide a trailing unpaired inline `$...` fragment instead of flashing raw TeX.
  let lastUnpairedDollar = -1
  let inlineDollars = 0
  {
    const source = out.split('\n')
    let fence: { char: string; len: number } | null = null
    let offset = 0
    for (const line of source) {
      const match = /^\s{0,3}(`{3,}|~{3,})(.*)$/.exec(line)
      if (match !== null) {
        const marker = match[1] ?? ''
        const rest = match[2] ?? ''
        if (fence === null) fence = { char: marker[0] ?? '`', len: marker.length }
        else if (marker[0] === fence.char && marker.length >= fence.len && rest.trim() === '') fence = null
        offset += line.length + 1
        continue
      }
      if (fence !== null) { offset += line.length + 1; continue }
      let index = 0
      let inInlineCode = false
      while (index < line.length) {
        const char = line[index]
        if (char === '\\') { index += 2; continue }
        if (char === '`') { inInlineCode = !inInlineCode; index += 1; continue }
        if (!inInlineCode && char === '$' && line[index + 1] === '$') { index += 2; continue }
        if (!inInlineCode && char === '$') {
          inlineDollars += 1
          lastUnpairedDollar = offset + index
        }
        index += 1
      }
      offset += line.length + 1
    }
  }
  if (inlineDollars % 2 === 1 && lastUnpairedDollar >= 0) out = out.slice(0, lastUnpairedDollar).trimEnd()
  return trimIncompleteTrailingTable(out)
}
