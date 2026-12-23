import type { TutorRect } from '@/client/lib/tutor-placement'

interface Box {
  left: number
  top: number
  right: number
  bottom: number
  width?: number
  height?: number
}

function clamp(value: number, min: number, max: number): number {
  if (max < min) return min
  return Math.min(max, Math.max(min, value))
}

function overlapArea(a: Box, b: Box): number {
  const width = Math.min(a.right, b.right) - Math.max(a.left, b.left)
  const height = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
  return width > 0.5 && height > 0.5 ? width * height : 0
}

function totalOverlap(rect: Box, obstacles: readonly Box[]): number {
  let area = 0
  for (const obstacle of obstacles) area += overlapArea(rect, obstacle)
  return area
}

export interface NotePopupInput {
  target: Box
  width: number
  desiredHeight: number
  /** Reading bounds already inset from the viewport/scroll container. */
  bounds: Box
  viewport: Box
  obstacles?: readonly Box[]
  gapAbove?: number
  gapBelow?: number
}

export interface NotePopupPlacement {
  left: number
  top: number
  width: number
  maxHeight: number
  placement: 'above' | 'below' | 'aside'
}

const POPUP_GAP_ABOVE = 14
const POPUP_GAP_BELOW = 9

function popupSideBounds(bounds: Box, viewport: Box): Box {
  return {
    left: Math.max(bounds.left, viewport.left),
    top: Math.max(bounds.top, viewport.top),
    right: Math.min(bounds.right, viewport.right),
    bottom: Math.min(bounds.bottom, viewport.bottom),
  }
}

/**
 * Place the annotation card above/below its anchor exactly like the existing
 * card, but slide it away from the floating tutor window/launcher when the
 * preferred spot would cover them. Bounds are always respected (narrow panes).
 */
export function placeNotePopup(input: NotePopupInput): NotePopupPlacement {
  const bounds = popupSideBounds(input.bounds, input.viewport)
  const viewport = input.viewport
  const gapAbove = input.gapAbove ?? POPUP_GAP_ABOVE
  const gapBelow = input.gapBelow ?? POPUP_GAP_BELOW
  const width = clamp(input.width, 120, Math.max(120, Math.min(bounds.right - bounds.left, viewport.right - viewport.left)))
  const leftMin = bounds.left
  const leftMax = Math.max(leftMin, bounds.right - width)
  const centerLeft = clamp((input.target.left + input.target.right - width) / 2, leftMin, leftMax)
  const target = input.target
  const desiredHeight = Math.max(1, input.desiredHeight)
  const aboveSpace = target.top - gapAbove - bounds.top
  const belowSpace = bounds.bottom - (target.bottom + gapBelow)

  const build = (side: 'above' | 'below', left: number, topOverride?: number): NotePopupPlacement => {
    const space = side === 'above' ? aboveSpace : belowSpace
    const maxHeight = Math.max(85, Math.min((viewport.bottom - viewport.top) * 0.58, space))
    const height = Math.min(desiredHeight, maxHeight)
    const preferredTop = side === 'above' ? target.top - height - gapAbove : target.bottom + gapBelow
    const top = topOverride ?? clamp(preferredTop, bounds.top, Math.max(bounds.top, bounds.bottom - height))
    return { left, top, width, maxHeight, placement: side }
  }

  const preferredSide: 'above' | 'below' = aboveSpace >= Math.min(170, desiredHeight + 2) || aboveSpace >= belowSpace ? 'above' : 'below'
  const preferred = build(preferredSide, centerLeft)
  const obstacles = (input.obstacles ?? []).filter(item => item.right > item.left && item.bottom > item.top)
  const rectOf = (placement: NotePopupPlacement): Box => {
    const height = Math.min(desiredHeight, placement.maxHeight)
    return { left: placement.left, top: placement.top, right: placement.left + width, bottom: placement.top + height }
  }
  if (obstacles.length === 0 || totalOverlap(rectOf(preferred), obstacles) === 0) return preferred

  const candidates: NotePopupPlacement[] = []
  const xCandidates = new Set<number>([centerLeft, clamp(target.left, leftMin, leftMax), clamp(target.right - width, leftMin, leftMax), leftMin, leftMax])
  for (const obstacle of obstacles) {
    xCandidates.add(clamp(obstacle.left - 13 - width, leftMin, leftMax))
    xCandidates.add(clamp(obstacle.right + 13, leftMin, leftMax))
  }
  for (const side of ['above', 'below'] as const) {
    for (const left of xCandidates) {
      candidates.push(build(side, left))
      const sideHeight = Math.min(desiredHeight, build(side, left).maxHeight)
      for (const obstacle of obstacles) {
        const topAboveObstacle = clamp(obstacle.top - 13 - sideHeight, bounds.top, Math.max(bounds.top, bounds.bottom - sideHeight))
        const topBelowObstacle = clamp(obstacle.bottom + 13, bounds.top, Math.max(bounds.top, bounds.bottom - sideHeight))
        candidates.push(build(side, left, topAboveObstacle))
        candidates.push(build(side, left, topBelowObstacle))
      }
    }
  }
  const preferredRect = rectOf(preferred)
  const preferredCx = (preferredRect.left + preferredRect.right) / 2
  const preferredCy = (preferredRect.top + preferredRect.bottom) / 2
  const preferredHeight = Math.min(desiredHeight, preferred.maxHeight)
  const minUsefulHeight = Math.min(desiredHeight, 200)
  const pick = (minimumHeight: number): NotePopupPlacement | null => {
    let best: NotePopupPlacement | null = null
    let bestScore = Infinity
    for (const candidate of candidates) {
      const rect = rectOf(candidate)
      if (rect.left < bounds.left - 0.5 || rect.right > bounds.right + 0.5 || rect.top < bounds.top - 0.5 || rect.bottom > bounds.bottom + 0.5) continue
      const height = rect.bottom - rect.top
      if (height < minimumHeight - 0.5) continue
      const obstacleOverlap = totalOverlap(rect, obstacles)
      const targetOverlap = totalOverlap(rect, [target])
      const cx = (rect.left + rect.right) / 2
      const cy = (rect.top + rect.bottom) / 2
      const score = obstacleOverlap * 10000 + targetOverlap * 5000 + Math.max(0, preferredHeight - height) * 120 + Math.hypot(cx - preferredCx, cy - preferredCy)
      if (score < bestScore) {
        bestScore = score
        const placement = rect.bottom <= target.top + 1 ? 'above' : rect.top >= target.bottom - 1 ? 'below' : 'aside'
        best = { ...candidate, placement }
      }
    }
    return best
  }
  // Never pick a tiny clipped card while a reasonably tall slot exists.
  const best = pick(Math.min(minUsefulHeight, preferredHeight)) ?? pick(1)
  if (best !== null && totalOverlap(rectOf(best), [target]) === 0 && totalOverlap(rectOf(best), obstacles) === 0) return best
  if (best !== null && totalOverlap(rectOf(preferred), obstacles) > 0 && totalOverlap(rectOf(best), obstacles) <= totalOverlap(rectOf(preferred), obstacles)) return best
  if (best !== null) return best
  // Keep the popup inside the reading area even when no obstacle-free slot exists.
  const fallback = preferredSide === 'above' ? build('above', centerLeft) : build('below', centerLeft)
  return fallback
}

export interface AnnotationToolbarInput {
  anchor: Box
  width: number
  height: number
  viewport: Box
  obstacles?: readonly Box[]
  gap?: number
  margin?: number
}

export interface AnnotationToolbarPlacement {
  left: number
  top: number
  side: 'above' | 'below'
  width: number
  height: number
}

/**
 * Compact selection toolbar inside an annotation card: prefer above the
 * selection, fall back below, never cover the selection and always stay inside
 * the visible viewport (narrow panes included). Floating surfaces are avoided
 * when another side/x-offset is free.
 */
export function placeAnnotationToolbar(input: AnnotationToolbarInput): AnnotationToolbarPlacement {
  const gap = input.gap ?? 7
  const margin = input.margin ?? 8
  const viewport = input.viewport
  const availableWidth = Math.max(80, viewport.right - viewport.left - 2 * margin)
  const width = Math.min(input.width, availableWidth)
  const height = Math.max(1, input.height)
  const leftMin = viewport.left + margin
  const leftMax = Math.max(leftMin, viewport.right - margin - width)
  const aboveTop = input.anchor.top - gap - height
  const belowTop = input.anchor.bottom + gap
  const fitsAbove = aboveTop >= viewport.top + margin
  const fitsBelow = belowTop + height <= viewport.bottom - margin
  const preferAbove = fitsAbove
    || (!fitsBelow && input.anchor.top - viewport.top >= viewport.bottom - input.anchor.bottom)
  const clampTop = (top: number) => clamp(top, viewport.top + margin, Math.max(viewport.top + margin, viewport.bottom - margin - height))
  const centerLeft = clamp((input.anchor.left + input.anchor.right - width) / 2, leftMin, leftMax)
  const preferred: AnnotationToolbarPlacement = {
    left: centerLeft,
    top: clampTop(preferAbove ? aboveTop : belowTop),
    side: preferAbove ? 'above' : 'below',
    width,
    height,
  }
  const obstacles = (input.obstacles ?? []).filter(item => item.right > item.left && item.bottom > item.top)
  const rectOf = (placement: AnnotationToolbarPlacement): Box => ({
    left: placement.left,
    top: placement.top,
    right: placement.left + width,
    bottom: placement.top + height,
  })
  if (obstacles.length === 0 || totalOverlap(rectOf(preferred), obstacles) === 0) return preferred

  const xCandidates = new Set<number>([
    centerLeft,
    clamp(input.anchor.left, leftMin, leftMax),
    clamp(input.anchor.right - width, leftMin, leftMax),
    leftMin,
    leftMax,
  ])
  for (const obstacle of obstacles) {
    xCandidates.add(clamp(obstacle.left - gap - width, leftMin, leftMax))
    xCandidates.add(clamp(obstacle.right + gap, leftMin, leftMax))
  }
  const candidates: AnnotationToolbarPlacement[] = [preferred]
  for (const side of ['above', 'below'] as const) {
    const top = clampTop(side === 'above' ? aboveTop : belowTop)
    for (const left of xCandidates) candidates.push({ left, top, side, width, height })
  }
  const preferredRect = rectOf(preferred)
  let best: AnnotationToolbarPlacement | null = null
  let bestScore = Infinity
  for (const candidate of candidates) {
    const rect = rectOf(candidate)
    if (rect.left < leftMin - 0.5 || rect.right > leftMax + width + 0.5 || rect.top < viewport.top + margin - 0.5 || rect.bottom > viewport.bottom - margin + 0.5) continue
    const overlap = totalOverlap(rect, obstacles)
    const score = overlap * 1000 + Math.hypot(rect.top - preferredRect.top, rect.left - preferredRect.left)
    if (score < bestScore) {
      bestScore = score
      best = candidate
    }
  }
  return best ?? preferred
}

/** Visible floating tutor surfaces as viewport rects (used for card/toolbar avoidance). */
export function visibleFloatingObstacles(includeRobot = true): TutorRect[] {
  if (typeof document === 'undefined' || typeof window === 'undefined') return []
  const rects: TutorRect[] = []
  const selectors = includeRobot ? ['.lr-tutor.lr-tutorBubble', '.lr-tutorRobot'] : ['.lr-tutor.lr-tutorBubble']
  for (const selector of selectors) {
    for (const element of Array.from(document.querySelectorAll<HTMLElement>(selector))) {
      const style = window.getComputedStyle(element)
      if (style.visibility === 'hidden' || style.display === 'none' || style.opacity === '0') continue
      const rect = element.getBoundingClientRect()
      if (rect.width > 0.5 && rect.height > 0.5) {
        rects.push({ left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height })
      }
    }
  }
  return rects
}

/** Visible viewport rectangle (zoom-aware when visualViewport is available). */
export function visibleViewportRect(): TutorRect {
  const width = typeof window === 'undefined' ? 1024 : (window.innerWidth || 1024)
  const height = typeof window === 'undefined' ? 768 : (window.innerHeight || 768)
  const visual = typeof window === 'undefined' ? null : window.visualViewport
  const left = visual?.offsetLeft ?? 0
  const top = visual?.offsetTop ?? 0
  const vWidth = visual?.width ?? width
  const vHeight = visual?.height ?? height
  return { left, top, right: left + vWidth, bottom: top + vHeight, width: vWidth, height: vHeight }
}
