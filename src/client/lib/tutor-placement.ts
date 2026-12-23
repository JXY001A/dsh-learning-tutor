import type { TutorAnchor } from '@/client/types'

export const TUTOR_ROBOT_SIZE = 56
export const TUTOR_GAP = 14
export const TUTOR_MARGIN = 12
export const TUTOR_DEFAULT_WIDTH = 420
export const TUTOR_DEFAULT_HEIGHT = 540
export const TUTOR_MAX_WIDTH = 520
export const TUTOR_MIN_WIDTH = 280
export const TUTOR_MIN_HEIGHT = 240
export const TUTOR_SHEET_BREAKPOINT = 520
export const TUTOR_MAX_HEIGHT_RATIO = 0.65
export const TUTOR_EXPANDED_MAX_WIDTH = 760
export const TUTOR_EXPANDED_MAX_HEIGHT_RATIO = 0.88

export type TutorPlacementDirection = 'right' | 'left' | 'below' | 'above' | 'sheet' | 'default' | 'expanded'

export interface TutorRect {
  left: number
  top: number
  right: number
  bottom: number
  width: number
  height: number
}

export interface TutorBubbleStyle {
  left: number
  top?: number
  width: number
  maxHeight: number
  height?: number
  transform?: string
}

export interface TutorPlacement {
  direction: TutorPlacementDirection
  bubble: TutorBubbleStyle
  robot: { left: number; top: number; size: number }
  gap: number
}

export interface TutorPlacementInput {
  anchor: TutorAnchor | null
  viewport: TutorRect
  preferredWidth?: number | null
  /** Interactive controls (for example the lesson pager) the floating robot should not cover. */
  obstacles?: readonly TutorRect[]
  /** Large reading mode: ignore the normal width/65vh caps and occupy most of the reading area. */
  expanded?: boolean
  robotSize?: number
  gap?: number
  margin?: number
}

function clamp(value: number, min: number, max: number): number {
  if (max < min) return min
  return Math.min(max, Math.max(min, value))
}

function finite(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

export function rectFromDOMRect(rect: { left: number; top: number; right: number; bottom: number; width?: number; height?: number }): TutorAnchor {
  const width = finite(rect.width, rect.right - rect.left)
  const height = finite(rect.height, rect.bottom - rect.top)
  return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width, height }
}

/** Union rectangle of every line rect of a DOM selection, including multi-line selections. */
export function selectionAnchorFromRange(range: Range | null): TutorAnchor | null {
  if (range === null || typeof range.getClientRects !== 'function') return null
  const rects = Array.from(range.getClientRects()).filter(rect => rect.width > 0.5 && rect.height > 0.5)
  if (rects.length === 0) {
    if (typeof range.getBoundingClientRect !== 'function') return null
    const rect = range.getBoundingClientRect()
    return rect.width > 0.5 && rect.height > 0.5 ? rectFromDOMRect(rect) : null
  }
  let left = Infinity
  let top = Infinity
  let right = -Infinity
  let bottom = -Infinity
  for (const rect of rects) {
    left = Math.min(left, rect.left)
    top = Math.min(top, rect.top)
    right = Math.max(right, rect.right)
    bottom = Math.max(bottom, rect.bottom)
  }
  return { left, top, right, bottom, width: right - left, height: bottom - top }
}

/** Intersect the reading container with the effective visual viewport (zoom-aware when available). */
export function effectiveViewportRect(
  container: { left: number; top: number; right: number; bottom: number; width: number; height: number } | null | undefined,
  windowWidth: number,
  windowHeight: number,
  visual?: { offsetLeft?: number; offsetTop?: number; width?: number; height?: number } | null,
): TutorRect {
  const vLeft = finite(visual?.offsetLeft, 0)
  const vTop = finite(visual?.offsetTop, 0)
  const vWidth = finite(visual?.width, windowWidth)
  const vHeight = finite(visual?.height, windowHeight)
  const vRight = vLeft + vWidth
  const vBottom = vTop + vHeight
  let left = vLeft
  let top = vTop
  let right = vRight
  let bottom = vBottom
  if (container !== null && container !== undefined) {
    if (container.width > 0 && container.height > 0) {
      left = Math.max(left, container.left)
      top = Math.max(top, container.top)
      right = Math.min(right, container.right)
      bottom = Math.min(bottom, container.bottom)
    }
  }
  if (right - left < 120 || bottom - top < 120) {
    left = vLeft; top = vTop; right = vRight; bottom = vBottom
  }
  const width = Math.max(0, right - left)
  const height = Math.max(0, bottom - top)
  return { left, top, right, bottom, width, height }
}

function robotNearAnchor(anchor: TutorRect, bubble: TutorPlacement['bubble'], direction: TutorPlacementDirection, viewport: TutorRect, size: number, gap: number, margin: number): { left: number; top: number } {
  const candidates: Array<{ side: TutorPlacementDirection; left: number; top: number }> = []
  const clampTop = (top: number) => clamp(top, viewport.top + margin, viewport.bottom - margin - size)
  const clampLeft = (left: number) => clamp(left, viewport.left + margin, viewport.right - margin - size)
  candidates.push({ side: 'right', left: anchor.right + gap, top: clampTop(anchor.top) })
  candidates.push({ side: 'left', left: anchor.left - gap - size, top: clampTop(anchor.top) })
  candidates.push({ side: 'below', left: clampLeft(anchor.left), top: anchor.bottom + gap })
  candidates.push({ side: 'above', left: clampLeft(anchor.left), top: anchor.top - gap - size })
  const bubbleRect = {
    left: bubble.left,
    right: bubble.left + bubble.width,
    top: bubble.top ?? viewport.top,
    bottom: (bubble.top ?? viewport.top) + bubble.maxHeight,
  }
  const fits = (candidate: { side: TutorPlacementDirection; left: number; top: number }) => {
    if (candidate.left < viewport.left + margin - 0.5 || candidate.top < viewport.top + margin - 0.5) return false
    if (candidate.left + size > viewport.right - margin + 0.5 || candidate.top + size > viewport.bottom - margin + 0.5) return false
    if (candidate.side === direction) return false
    const overlapsBubble = candidate.left < bubbleRect.right && candidate.left + size > bubbleRect.left
      && candidate.top < bubbleRect.bottom && candidate.top + size > bubbleRect.top
    return !overlapsBubble
  }
  const viable = candidates.filter(fits)
  if (viable.length > 0) {
    // Prefer the side closest to the selection vertically/horizontally, keeping the robot visible.
    const preference = ['below', 'above', 'right', 'left']
    viable.sort((a, b) => preference.indexOf(a.side) - preference.indexOf(b.side))
    return { left: viable[0]!.left, top: viable[0]!.top }
  }
  // Fallback: keep the robot inside the viewport nearest the selection corner.
  return {
    left: clamp(anchor.right + gap, viewport.left + margin, viewport.right - margin - size),
    top: clamp(anchor.top - size - gap, viewport.top + margin, viewport.bottom - margin - size),
  }
}

/**
 * Choose a bubble placement from the four sides of the selection using only the
 * measured selection rectangle and the effective viewport. Streaming content never
 * changes this placement because content height is capped separately.
 */
function basePlacement(input: TutorPlacementInput): TutorPlacement {
  const viewport = input.viewport
  const robotSize = input.robotSize ?? TUTOR_ROBOT_SIZE
  const gap = input.gap ?? TUTOR_GAP
  const margin = input.margin ?? TUTOR_MARGIN
  if (input.expanded === true) {
    const sheet = viewport.width < TUTOR_SHEET_BREAKPOINT
    const width = sheet
      ? Math.max(200, viewport.width - 2 * margin)
      : Math.max(280, Math.min(TUTOR_EXPANDED_MAX_WIDTH, viewport.width - 2 * margin))
    const height = Math.max(120, Math.min(viewport.height - 2 * margin, viewport.height * TUTOR_EXPANDED_MAX_HEIGHT_RATIO))
    if (sheet) {
      const top = viewport.bottom - margin
      const robotTop = clamp(top - height - gap - robotSize, viewport.top + margin, viewport.bottom - margin - robotSize)
      return {
        direction: 'sheet',
        bubble: { left: viewport.left + margin, top, width, maxHeight: height, height, transform: 'translateY(-100%)' },
        robot: { left: viewport.right - margin - robotSize, top: robotTop, size: robotSize },
        gap,
      }
    }
    const left = viewport.left + Math.max(margin, Math.round((viewport.width - width) / 2))
    const top = viewport.top + Math.max(margin, Math.round((viewport.height - height) / 2))
    return {
      direction: 'expanded',
      bubble: { left, top, width, maxHeight: height, height },
      robot: {
        left: clamp(viewport.right - margin - robotSize, viewport.left + margin, viewport.right - margin - robotSize),
        top: clamp(viewport.bottom - margin - robotSize, viewport.top + margin, viewport.bottom - margin - robotSize),
        size: robotSize,
      },
      gap,
    }
  }
  const preferredWidth = clamp(finite(input.preferredWidth ?? undefined, TUTOR_DEFAULT_WIDTH), TUTOR_MIN_WIDTH, TUTOR_MAX_WIDTH)
  const maxHeightCap = Math.max(120, Math.min(viewport.height * TUTOR_MAX_HEIGHT_RATIO, viewport.height - 2 * margin))
  const defaultRobot = {
    left: Math.max(viewport.left + margin, viewport.right - margin - 20 - robotSize + margin),
    top: Math.max(viewport.top + margin, viewport.bottom - margin - 20 - robotSize + margin),
    size: robotSize,
  }
  defaultRobot.left = clamp(viewport.right - 20 - robotSize, viewport.left + margin, viewport.right - margin - robotSize)
  defaultRobot.top = clamp(viewport.bottom - 20 - robotSize, viewport.top + margin, viewport.bottom - margin - robotSize)
  if (viewport.width <= 0 || viewport.height <= 0) {
    return { direction: 'default', bubble: { left: 0, top: 0, width: preferredWidth, maxHeight: maxHeightCap, transform: 'translateY(-100%)' }, robot: defaultRobot, gap }
  }
  const anchor = input.anchor
  const validAnchor = anchor !== null
    && anchor.width > 0 && anchor.height > 0
    && anchor.right > viewport.left && anchor.left < viewport.right
    && anchor.bottom > viewport.top && anchor.top < viewport.bottom
  if (!validAnchor) {
    if (viewport.width < TUTOR_SHEET_BREAKPOINT) {
      const width = Math.max(200, viewport.width - 2 * margin)
      const maxHeight = Math.min(maxHeightCap, viewport.height - 2 * margin)
      const top = viewport.bottom - margin
      const robotTop = clamp(top - maxHeight - gap - robotSize, viewport.top + margin, viewport.bottom - margin - robotSize)
      return {
        direction: 'sheet',
        bubble: { left: viewport.left + margin, top, width, maxHeight, transform: 'translateY(-100%)' },
        robot: { left: viewport.right - margin - robotSize, top: robotTop, size: robotSize },
        gap,
      }
    }
    const width = Math.min(preferredWidth, TUTOR_MAX_WIDTH, viewport.width - 2 * margin)
    const maxHeight = Math.max(120, Math.min(maxHeightCap, viewport.height - 2 * margin - robotSize - gap))
    const left = clamp(viewport.right - margin - width, viewport.left + margin, viewport.right - margin - width)
    const top = viewport.bottom - margin - robotSize - gap - 8
    return {
      direction: 'default',
      bubble: { left, top, width, maxHeight, transform: 'translateY(-100%)' },
      robot: defaultRobot,
      gap,
    }
  }
  if (viewport.width < TUTOR_SHEET_BREAKPOINT) {
    const width = Math.max(200, viewport.width - 2 * margin)
    const maxHeight = Math.min(maxHeightCap, viewport.height - 2 * margin)
    const top = viewport.bottom - margin
    const robotTop = clamp(top - maxHeight - gap - robotSize, viewport.top + margin, viewport.bottom - margin - robotSize)
    return {
      direction: 'sheet',
      bubble: { left: viewport.left + margin, top, width, maxHeight, transform: 'translateY(-100%)' },
      robot: { left: viewport.right - margin - robotSize, top: robotTop, size: robotSize },
      gap,
    }
  }
  const a = {
    left: Math.max(anchor.left, viewport.left),
    top: Math.max(anchor.top, viewport.top),
    right: Math.min(anchor.right, viewport.right),
    bottom: Math.min(anchor.bottom, viewport.bottom),
  }
  a.left = Math.min(a.left, a.right); a.top = Math.min(a.top, a.bottom)
  const rightSpace = viewport.right - margin - (a.right + gap)
  const leftSpace = (a.left - gap) - (viewport.left + margin)
  const belowSpace = viewport.bottom - margin - (a.bottom + gap)
  const aboveSpace = (a.top - gap) - (viewport.top + margin)
  const minUsableWidth = Math.min(TUTOR_MIN_WIDTH, Math.max(200, viewport.width - 2 * margin))
  const candidates: Array<{ direction: TutorPlacementDirection; score: number; bubble: TutorBubbleStyle; height: number }> = []
  const horizontal = (direction: 'right' | 'left', space: number) => {
    if (space <= 0) return
    const width = Math.min(preferredWidth, TUTOR_MAX_WIDTH, space)
    if (width < minUsableWidth) return
    const maxHeight = Math.min(maxHeightCap, viewport.height - 2 * margin)
    candidates.push({
      direction,
      score: width * maxHeight + Math.max(0, space - width) * 10,
      height: maxHeight,
      bubble: {
        left: direction === 'right' ? a.right + gap : a.left - gap - width,
        top: clamp(a.top, viewport.top + margin, viewport.bottom - margin - maxHeight),
        width,
        maxHeight,
      },
    })
  }
  horizontal('right', rightSpace)
  horizontal('left', leftSpace)
  const vertical = (direction: 'below' | 'above', space: number) => {
    if (space <= 0) return
    const width = Math.min(preferredWidth, TUTOR_MAX_WIDTH, viewport.width - 2 * margin)
    if (width < minUsableWidth || space < 120) return
    const maxHeight = Math.min(maxHeightCap, space)
    const left = clamp(a.left, viewport.left + margin, viewport.right - margin - width)
    candidates.push({
      direction,
      score: width * maxHeight + Math.max(0, space - maxHeight) * 10,
      height: maxHeight,
      bubble: direction === 'below'
        ? { left, top: a.bottom + gap, width, maxHeight }
        : { left, top: a.top - gap, width, maxHeight, transform: 'translateY(-100%)' },
    })
  }
  vertical('below', belowSpace)
  vertical('above', aboveSpace)
  if (candidates.length > 0) {
    const obstacles = (input.obstacles ?? []).filter(rect => rect.width > 0 && rect.height > 0)
    const bubbleBox = (bubble: TutorBubbleStyle) => {
      const top = bubble.transform === 'translateY(-100%)' ? (bubble.top ?? 0) - bubble.maxHeight : (bubble.top ?? 0)
      return { left: bubble.left, top, right: bubble.left + bubble.width, bottom: top + bubble.maxHeight }
    }
    const clear = candidates.filter(candidate => !obstacles.some(obstacle => overlaps(bubbleBox(candidate.bubble), obstacle)))
    const pool = clear.length > 0 ? clear : candidates
    const tie = ['right', 'below', 'left', 'above']
    pool.sort((x, y) => (y.score - x.score) || (tie.indexOf(x.direction) - tie.indexOf(y.direction)))
    const best = pool[0]!
    return {
      direction: best.direction,
      bubble: best.bubble,
      robot: { ...robotNearAnchor(anchor, best.bubble, best.direction, viewport, robotSize, gap, margin), size: robotSize },
      gap,
    }
  }
  // No side has a usable gap: fall back to the stable reading-area corner.
  const width = Math.min(preferredWidth, TUTOR_MAX_WIDTH, viewport.width - 2 * margin)
  const maxHeight = Math.max(120, Math.min(maxHeightCap, viewport.height - 2 * margin - robotSize - gap))
  const left = clamp(viewport.right - margin - width, viewport.left + margin, viewport.right - margin - width)
  const top = viewport.bottom - margin - robotSize - gap
  return {
    direction: 'default',
    bubble: { left, top, width, maxHeight, transform: 'translateY(-100%)' },
    robot: defaultRobot,
    gap,
  }
}

function overlaps(a: { left: number; top: number; right: number; bottom: number }, b: { left: number; top: number; right: number; bottom: number }): boolean {
  return a.left < b.right - 0.5 && a.right > b.left + 0.5 && a.top < b.bottom - 0.5 && a.bottom > b.top + 0.5
}

/** Move a floating launcher to the nearest in-viewport spot that does not cover any interactive obstacle. */
export function avoidRobotObstacles(
  robot: { left: number; top: number; size: number },
  viewport: TutorRect,
  obstacles: readonly TutorRect[],
  gap = TUTOR_GAP,
  margin = TUTOR_MARGIN,
): { left: number; top: number; size: number } {
  const active = obstacles.filter(rect => rect.width > 0 && rect.height > 0)
  if (active.length === 0) return robot
  const size = robot.size
  const hitRects = active.filter(obstacle => overlaps(
    { left: robot.left, top: robot.top, right: robot.left + size, bottom: robot.top + size },
    obstacle,
  ))
  if (hitRects.length === 0) return robot
  const overlapsAny = (left: number, top: number) => active.some(obstacle => overlaps(
    { left, top, right: left + size, bottom: top + size },
    obstacle,
  ))
  const minTop = Math.min(...active.map(item => item.top))
  const maxBottom = Math.max(...active.map(item => item.bottom))
  const minLeft = Math.min(...active.map(item => item.left))
  const maxRight = Math.max(...active.map(item => item.right))
  const candidates = [
    { left: robot.left, top: minTop - gap - size },
    { left: robot.left, top: maxBottom + gap },
    { left: minLeft - gap - size, top: robot.top },
    { left: maxRight + gap, top: robot.top },
    ...hitRects.flatMap(hit => [
      { left: robot.left, top: hit.top - gap - size },
      { left: robot.left, top: hit.bottom + gap },
      { left: hit.left - gap - size, top: robot.top },
      { left: hit.right + gap, top: robot.top },
    ]),
  ]
  const boundsLeft = viewport.left + margin
  const boundsTop = viewport.top + margin
  const boundsRight = Math.max(boundsLeft, viewport.right - margin)
  const boundsBottom = Math.max(boundsTop, viewport.bottom - margin)
  let best: { left: number; top: number } | null = null
  let bestDistance = Infinity
  for (const candidate of candidates) {
    const left = clamp(candidate.left, boundsLeft, Math.max(boundsLeft, boundsRight - size))
    const top = clamp(candidate.top, boundsTop, Math.max(boundsTop, boundsBottom - size))
    if (overlapsAny(left, top)) continue
    const distance = Math.hypot(left - robot.left, top - robot.top)
    if (distance < bestDistance) {
      best = { left, top }
      bestDistance = distance
    }
  }
  return best === null ? robot : { left: best.left, top: best.top, size }
}

/** Keep the robot (and a default-anchored bubble) clear of visible interactive obstacles such as pager buttons. */
function avoidObstacles(placement: TutorPlacement, input: TutorPlacementInput): TutorPlacement {
  const obstacles = (input.obstacles ?? []).filter(rect => rect.width > 0 && rect.height > 0)
  if (obstacles.length === 0) return placement
  const gap = input.gap ?? TUTOR_GAP
  const margin = input.margin ?? TUTOR_MARGIN
  const viewport = input.viewport
  const robot = avoidRobotObstacles(placement.robot, viewport, obstacles, gap, margin)
  if (robot.left === placement.robot.left && robot.top === placement.robot.top) return placement
  let bubble = placement.bubble
  if (placement.direction === 'default' && bubble.top !== undefined && bubble.transform === 'translateY(-100%)') {
    const newTop = robot.top - gap
    bubble = {
      ...bubble,
      top: newTop,
      maxHeight: Math.max(120, Math.min(bubble.maxHeight, newTop - viewport.top - margin)),
    }
  }
  return { ...placement, robot: { ...robot, size: robot.size }, bubble }
}

/** Move the floating robot icon with the pointer, clamped to the visible reading viewport. */
export function moveTutorRobot(placement: TutorPlacement, left: number, top: number, viewport: TutorRect, margin = TUTOR_MARGIN): TutorPlacement {
  const size = placement.robot.size
  return { ...placement, robot: { ...placement.robot, left: clamp(left, viewport.left + margin, viewport.right - margin - size), top: clamp(top, viewport.top + margin, viewport.bottom - margin - size) } }
}

/** Move an open tutor bubble by its header; top-left coordinates remain inside the visible reading viewport. */
export function moveTutorBubble(placement: TutorPlacement, left: number, top: number, viewport: TutorRect, size?: { width: number; height: number }, margin = TUTOR_MARGIN): TutorPlacement {
  const width = size?.width ?? placement.bubble.width
  const height = size?.height ?? placement.bubble.height ?? placement.bubble.maxHeight
  const { transform: _drop, ...bubble } = placement.bubble
  const clampedLeft = clamp(left, viewport.left + margin, viewport.right - margin - width)
  const clampedTop = clamp(top, viewport.top + margin, viewport.bottom - margin - height)
  return {
    ...placement,
    bubble: {
      ...bubble,
      left: clampedLeft,
      top: clampedTop,
      width,
      maxHeight: Math.max(120, Math.min(placement.bubble.maxHeight, viewport.bottom - margin - clampedTop)),
      ...(placement.bubble.height === undefined ? {} : { height: placement.bubble.height }),
    },
  }
}

export function placeTutorBubble(input: TutorPlacementInput): TutorPlacement {
  return avoidObstacles(basePlacement(input), input)
}
