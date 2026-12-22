export const PERSONAL_BUBBLE_COLORS = ['yellow', 'green', 'blue', 'purple', 'red'] as const

export type PersonalBubbleColor = (typeof PERSONAL_BUBBLE_COLORS)[number]

export interface PersonalBubbleOffset {
  x: number
  y: number
}

export interface PersonalBubbleItem {
  id: string
  text: string
  color: PersonalBubbleColor
  /** Saved delta from the selection's last-line top-right corner to the bubble top-left; absent/null = automatic. */
  offset?: PersonalBubbleOffset | null
  getAnchor: () => DOMRect | null
}

export interface PersonalBubblesProps {
  container: HTMLElement
  items: readonly PersonalBubbleItem[]
  onMove: (id: string, offset: PersonalBubbleOffset | null) => void
  onColor: (id: string, color: PersonalBubbleColor) => void
  onEdit: (id: string) => void
  onDelete: (id: string) => void
  onAsk: (id: string) => void
}

export interface Box {
  left: number
  top: number
  right: number
  bottom: number
  width: number
  height: number
}

export const MAX_BUBBLE_GRAPHEMES = 20
export const BUBBLE_HEIGHT = 26
export const BUBBLE_AVATAR_SIZE = 20
export const BUBBLE_GAP = 6
export const BUBBLE_EDGE_MARGIN = 6
export const NARROW_CONTAINER_WIDTH = 560
export const CLUSTER_HEIGHT = 26
export const CLUSTER_GAP = 8

let cachedSegmenter: Intl.Segmenter | null | undefined

function graphemeSegmenter(): Intl.Segmenter | null {
  if (cachedSegmenter === undefined) {
    try {
      cachedSegmenter = typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
        ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
        : null
    } catch {
      cachedSegmenter = null
    }
  }
  return cachedSegmenter
}

export function splitGraphemes(text: string): string[] {
  const segmenter = graphemeSegmenter()
  if (segmenter === null) return Array.from(text)
  const parts: string[] = []
  for (const part of segmenter.segment(text)) parts.push(part.segment)
  return parts
}

export function normalizeBubbleText(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

export function truncateGraphemes(text: string, max = MAX_BUBBLE_GRAPHEMES): { text: string; truncated: boolean } {
  const normalized = normalizeBubbleText(text)
  if (max <= 0) return { text: '', truncated: normalized.length > 0 }
  const parts = splitGraphemes(normalized)
  if (parts.length <= max) return { text: normalized, truncated: false }
  return { text: parts.slice(0, max).join('') + '…', truncated: true }
}

export function isPersonalBubbleColor(value: string): value is PersonalBubbleColor {
  return (PERSONAL_BUBBLE_COLORS as readonly string[]).includes(value)
}

function graphemeWidth(grapheme: string): number {
  if (grapheme === '…') return 11
  const codePoint = grapheme.codePointAt(0) ?? 0
  return codePoint > 0x2e80 ? 12 : 7
}

export function estimateBubbleSize(text: string, avatarOnly = false): { width: number; height: number } {
  if (avatarOnly) return { width: 26, height: BUBBLE_HEIGHT }
  const { text: shown } = truncateGraphemes(text)
  let textWidth = 0
  for (const grapheme of splitGraphemes(shown)) textWidth += graphemeWidth(grapheme)
  // pill padding (3 left + 3 right) + avatar + gap + text + 4px breathing room
  const width = Math.ceil(3 + BUBBLE_AVATAR_SIZE + 5 + textWidth + 9)
  return { width: Math.max(44, width), height: BUBBLE_HEIGHT }
}

export function clampNumber(value: number, min: number, max: number): number {
  if (max < min) return min
  return Math.min(max, Math.max(min, value))
}

export function makeBox(left: number, top: number, width: number, height: number): Box {
  const w = Math.max(0, width)
  const h = Math.max(0, height)
  return { left, top, right: left + w, bottom: top + h, width: w, height: h }
}

export function boxFromDomRect(rect: DOMRect | null | undefined): Box | null {
  if (!rect) return null
  const left = Number.isFinite(rect.left) ? rect.left : 0
  const top = Number.isFinite(rect.top) ? rect.top : 0
  const rawWidth = Number.isFinite(rect.width) ? rect.width : rect.right - rect.left
  const rawHeight = Number.isFinite(rect.height) ? rect.height : rect.bottom - rect.top
  const width = Number.isFinite(rawWidth) ? rawWidth : 0
  const height = Number.isFinite(rawHeight) ? rawHeight : 0
  if (!Number.isFinite(left) || !Number.isFinite(top)) return null
  return makeBox(left, top, width, height)
}

export function boxFromElement(element: Element | null | undefined): Box {
  if (!element) return makeBox(0, 0, 0, 0)
  const rect = element.getBoundingClientRect()
  const width = Number.isFinite(rect.width) ? rect.width : Math.max(0, rect.right - rect.left)
  const height = Number.isFinite(rect.height) ? rect.height : Math.max(0, rect.bottom - rect.top)
  const left = Number.isFinite(rect.left) ? rect.left : 0
  const top = Number.isFinite(rect.top) ? rect.top : 0
  return makeBox(left, top, width > 0 ? width : 0, height > 0 ? height : 0)
}

export function intersectBoxes(a: Box, b: Box): Box | null {
  const left = Math.max(a.left, b.left)
  const top = Math.max(a.top, b.top)
  const right = Math.min(a.right, b.right)
  const bottom = Math.min(a.bottom, b.bottom)
  if (right <= left || bottom <= top) return null
  return makeBox(left, top, right - left, bottom - top)
}

export function visibleViewportBox(): Box {
  if (typeof window === 'undefined') return makeBox(0, 0, 1024, 768)
  const visual = window.visualViewport
  const left = visual?.offsetLeft ?? 0
  const top = visual?.offsetTop ?? 0
  const width = visual?.width ?? (window.innerWidth || 1024)
  const height = visual?.height ?? (window.innerHeight || 768)
  return makeBox(left, top, width, height)
}

/** Visible part of the container: intersection of container border box and visual viewport. */
export function visibleBounds(containerRect: Box, viewport: Box = visibleViewportBox()): Box {
  if (containerRect.width <= 0.5 || containerRect.height <= 0.5) return viewport
  return intersectBoxes(containerRect, viewport) ?? viewport
}

function insetBox(bounds: Box, margin: number): Box {
  const left = bounds.left + margin
  const top = bounds.top + margin
  const right = Math.max(left, bounds.right - margin)
  const bottom = Math.max(top, bounds.bottom - margin)
  return makeBox(left, top, right - left, bottom - top)
}

function overlaps(a: Box, b: Box): boolean {
  return a.left < b.right - 0.01 && a.right > b.left + 0.01 && a.top < b.bottom - 0.01 && a.bottom > b.top + 0.01
}

function inflate(box: Box, amount: number): Box {
  return makeBox(box.left - amount, box.top - amount, box.width + amount * 2, box.height + amount * 2)
}

function inside(box: Box, bounds: Box): boolean {
  return box.left >= bounds.left - 0.01
    && box.right <= bounds.right + 0.01
    && box.top >= bounds.top - 0.01
    && box.bottom <= bounds.bottom + 0.01
}

function clampBox(box: Box, bounds: Box): { left: number; top: number; clamped: boolean } {
  const maxLeft = Math.max(bounds.left, bounds.right - box.width)
  const maxTop = Math.max(bounds.top, bounds.bottom - box.height)
  const left = clampNumber(box.left, bounds.left, maxLeft)
  const top = clampNumber(box.top, bounds.top, maxTop)
  return { left, top, clamped: Math.abs(left - box.left) > 0.01 || Math.abs(top - box.top) > 0.01 }
}

function anchorVisible(anchor: Box, bounds: Box): boolean {
  return anchor.right > bounds.left && anchor.left < bounds.right && anchor.bottom > bounds.top && anchor.top < bounds.bottom
}

const STAGGER_SEQUENCE = [0, 1, -1, 2, -2, 3, -3] as const

interface AutoPlacementInput {
  anchor: Box
  width: number
  height: number
  bounds: Box
  obstacles: readonly Box[]
  gap: number
  staggerLimit: number
}

function placeAuto(input: AutoPlacementInput): { left: number; top: number } | null {
  const { anchor, width, height, bounds, obstacles, gap, staggerLimit } = input
  const bases: Array<{ left: number; top: number; axis: 'x' | 'y' }> = [
    { left: anchor.right + gap, top: anchor.top, axis: 'y' },
    { left: anchor.left - gap - width, top: anchor.top, axis: 'y' },
    { left: anchor.right + gap, top: anchor.bottom - height, axis: 'y' },
    { left: anchor.left - gap - width, top: anchor.bottom - height, axis: 'y' },
    { left: anchor.right - width, top: anchor.bottom + gap, axis: 'x' },
    { left: anchor.right - width, top: anchor.top - gap - height, axis: 'x' },
    { left: anchor.left, top: anchor.bottom + gap, axis: 'x' },
    { left: anchor.left, top: anchor.top - gap - height, axis: 'x' },
  ]
  const inflated = obstacles.map(obstacle => inflate(obstacle, gap * 0.5))
  const stepX = width + gap
  const stepY = height + gap
  for (const base of bases) {
    for (const slot of STAGGER_SEQUENCE) {
      if (Math.abs(slot) > staggerLimit) continue
      const left = base.axis === 'x' ? base.left + slot * stepX : base.left
      const top = base.axis === 'y' ? base.top + slot * stepY : base.top
      const candidate = makeBox(left, top, width, height)
      if (!inside(candidate, bounds)) continue
      if (overlaps(candidate, anchor)) continue
      if (inflated.some(obstacle => overlaps(candidate, obstacle))) continue
      return { left, top }
    }
  }
  return null
}

function bestEffortPosition(anchor: Box, width: number, height: number, bounds: Box, gap: number): { left: number; top: number } {
  const natural = makeBox(anchor.right + gap, anchor.top, width, height)
  const placed = clampBox(natural, bounds)
  return { left: placed.left, top: placed.top }
}

export function clusterSize(count: number): { width: number; height: number } {
  const visibleAvatars = Math.max(1, Math.min(3, count))
  const stackWidth = BUBBLE_AVATAR_SIZE + (visibleAvatars - 1) * 8
  const countWidth = 10 + String(count).length * 7
  return { width: Math.ceil(3 + stackWidth + 4 + countWidth + 7), height: CLUSTER_HEIGHT }
}

export interface PersonalBubbleLayoutItem {
  id: string
  anchor: Box | null
  size: { width: number; height: number }
  offset?: PersonalBubbleOffset | null
}

export interface PersonalBubbleLayoutInput {
  items: readonly PersonalBubbleLayoutItem[]
  bounds: Box
  expandedClusters?: readonly string[] | ReadonlySet<string>
  gap?: number
  margin?: number
  staggerLimit?: number
}

export interface PlacedBubble {
  id: string
  left: number
  top: number
  width: number
  height: number
  anchor: Box
  /** Saved offset as provided by the caller (null = automatic placement). */
  offset: PersonalBubbleOffset | null
  /** Offset from the anchor's last-line top-right to the displayed top-left (includes temporary clamping). */
  effectiveOffset: PersonalBubbleOffset
  auto: boolean
  /** True when the displayed position was temporarily constrained to the visible bounds; the saved offset is untouched. */
  clamped: boolean
  clusterId?: string
}

export interface BubbleCluster {
  id: string
  left: number
  top: number
  width: number
  height: number
  anchor: Box
  itemIds: string[]
}

export interface PersonalBubbleLayout {
  bubbles: PlacedBubble[]
  clusters: BubbleCluster[]
  hiddenIds: string[]
}

function isFiniteOffset(offset: PersonalBubbleOffset | null | undefined): offset is PersonalBubbleOffset {
  return offset !== null && offset !== undefined && Number.isFinite(offset.x) && Number.isFinite(offset.y)
}

function hasExpanded(expanded: PersonalBubbleLayoutInput['expandedClusters'], id: string): boolean {
  if (!expanded) return false
  if (Array.isArray(expanded)) return expanded.includes(id)
  return (expanded as ReadonlySet<string>).has(id)
}

/**
 * Place personal annotation bubbles for the current anchor/bounds snapshot.
 * - Saved offsets are honoured and only clamped for display when temporarily outside visible bounds.
 * - Automatic bubbles prefer the empty space right/left of the anchor line, then stagger to avoid
 *   overlapping other bubbles; bubbles that still cannot be placed are aggregated into a cluster.
 */
export function computePersonalBubbleLayout(input: PersonalBubbleLayoutInput): PersonalBubbleLayout {
  const gap = input.gap ?? BUBBLE_GAP
  const margin = input.margin ?? BUBBLE_EDGE_MARGIN
  const staggerLimit = input.staggerLimit ?? 3
  const bounds = insetBox(input.bounds, margin)
  const obstacles: Box[] = []
  const bubbles: PlacedBubble[] = []
  const clusters: BubbleCluster[] = []
  const hiddenIds: string[] = []
  const failed: Array<{ item: PersonalBubbleLayoutItem; anchor: Box; order: number; key: string }> = []
  const orderOf = new Map<string, number>()
  input.items.forEach((item, index) => orderOf.set(item.id, index))

  for (const item of input.items) {
    if (item.anchor === null) {
      hiddenIds.push(item.id)
      continue
    }
    if (!isFiniteOffset(item.offset)) continue
    const anchor = item.anchor
    const natural = makeBox(anchor.right + item.offset.x, anchor.top + item.offset.y, item.size.width, item.size.height)
    const visible = anchorVisible(anchor, input.bounds)
    const placed = visible ? clampBox(natural, bounds) : { left: natural.left, top: natural.top, clamped: false }
    const rect = makeBox(placed.left, placed.top, item.size.width, item.size.height)
    bubbles.push({
      id: item.id,
      left: placed.left,
      top: placed.top,
      width: item.size.width,
      height: item.size.height,
      anchor,
      offset: { x: item.offset.x, y: item.offset.y },
      effectiveOffset: { x: placed.left - anchor.right, y: placed.top - anchor.top },
      auto: false,
      clamped: visible && placed.clamped,
    })
    obstacles.push(rect)
  }

  input.items.forEach((item, index) => {
    if (item.anchor === null || isFiniteOffset(item.offset)) return
    const anchor = item.anchor
    const auto = placeAuto({ anchor, width: item.size.width, height: item.size.height, bounds, obstacles, gap, staggerLimit })
    if (auto !== null) {
      bubbles.push({
        id: item.id,
        left: auto.left,
        top: auto.top,
        width: item.size.width,
        height: item.size.height,
        anchor,
        offset: null,
        effectiveOffset: { x: auto.left - anchor.right, y: auto.top - anchor.top },
        auto: true,
        clamped: false,
      })
      obstacles.push(makeBox(auto.left, auto.top, item.size.width, item.size.height))
      return
    }
    const key = `${Math.round(anchor.right / 4) * 4}:${Math.round(anchor.top / 4) * 4}:${Math.round(anchor.bottom / 4) * 4}`
    failed.push({ item, anchor, order: index, key })
  })

  if (failed.length > 0) {
    const groups = new Map<string, typeof failed>()
    for (const entry of failed) {
      const list = groups.get(entry.key)
      if (list) list.push(entry)
      else groups.set(entry.key, [entry])
    }
    for (const [key, entries] of groups) {
      if (entries.length < 2) {
        const entry = entries[0]!
        const position = bestEffortPosition(entry.anchor, entry.item.size.width, entry.item.size.height, bounds, gap)
        bubbles.push({
          id: entry.item.id,
          left: position.left,
          top: position.top,
          width: entry.item.size.width,
          height: entry.item.size.height,
          anchor: entry.anchor,
          offset: null,
          effectiveOffset: { x: position.left - entry.anchor.right, y: position.top - entry.anchor.top },
          auto: true,
          clamped: false,
        })
        obstacles.push(makeBox(position.left, position.top, entry.item.size.width, entry.item.size.height))
        continue
      }
      const clusterId = 'cluster-' + key.replace(/:/g, '-') + '-' + entries[0]!.item.id
      const size = clusterSize(entries.length)
      const anchor = entries[0]!.anchor
      const placed = placeAuto({ anchor, width: size.width, height: size.height, bounds, obstacles, gap, staggerLimit: Math.min(staggerLimit, 2) })
        ?? bestEffortPosition(anchor, size.width, size.height, bounds, gap)
      const clusterBox = makeBox(placed.left, placed.top, size.width, size.height)
      const cluster: BubbleCluster = {
        id: clusterId,
        left: placed.left,
        top: placed.top,
        width: size.width,
        height: size.height,
        anchor,
        itemIds: entries.map(entry => entry.item.id),
      }
      clusters.push(cluster)
      obstacles.push(clusterBox)
      if (!hasExpanded(input.expandedClusters, clusterId)) continue
      const gapBetween = 4
      const totalHeight = entries.reduce((sum, entry) => sum + entry.item.size.height, 0) + gapBetween * (entries.length - 1)
      const maxWidth = Math.max(...entries.map(entry => entry.item.size.width))
      let stackTop = clusterBox.bottom + gap
      if (stackTop + totalHeight > bounds.bottom) stackTop = clusterBox.top - gap - totalHeight
      stackTop = clampNumber(stackTop, bounds.top, Math.max(bounds.top, bounds.bottom - totalHeight))
      const stackLeft = clampNumber(clusterBox.left, bounds.left, Math.max(bounds.left, bounds.right - maxWidth))
      let cursorY = stackTop
      for (const entry of entries) {
        const item = entry.item
        const left = clampNumber(stackLeft, bounds.left, Math.max(bounds.left, bounds.right - item.size.width))
        const top = cursorY
        cursorY += item.size.height + gapBetween
        bubbles.push({
          id: item.id,
          left,
          top,
          width: item.size.width,
          height: item.size.height,
          anchor: entry.anchor,
          offset: null,
          effectiveOffset: { x: left - entry.anchor.right, y: top - entry.anchor.top },
          auto: true,
          clamped: false,
          clusterId,
        })
        obstacles.push(makeBox(left, top, item.size.width, item.size.height))
      }
    }
  }

  bubbles.sort((a, b) => (orderOf.get(a.id) ?? 0) - (orderOf.get(b.id) ?? 0))
  return { bubbles, clusters, hiddenIds }
}
