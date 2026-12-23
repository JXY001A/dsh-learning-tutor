import { describe, expect, it } from 'vitest'
import { placeAnnotationToolbar, placeNotePopup } from '@/client/lib/annotation-placement'

const viewport = { left: 0, top: 0, right: 1160, bottom: 900 }

function overlaps(a: { left: number; top: number; right: number; bottom: number }, b: { left: number; top: number; right: number; bottom: number }) {
  return a.left < b.right - 0.5 && a.right > b.left + 0.5 && a.top < b.bottom - 0.5 && a.bottom > b.top + 0.5
}

describe('annotation card placement', () => {
  const bounds = { left: 200, top: 60, right: 960, bottom: 840 }
  const target = { left: 420, top: 300, right: 620, bottom: 330, width: 200, height: 30 }

  it('matches the existing above/below placement for a target with room', () => {
    const above = placeNotePopup({ target, width: 350, desiredHeight: 240, bounds, viewport })
    expect(above.placement).toBe('above')
    expect(above.left).toBe(345)
    expect(above.top + 240).toBeLessThanOrEqual(target.top)
    expect(above.maxHeight).toBeGreaterThanOrEqual(85)
    const below = placeNotePopup({ target: { left: 420, top: 80, right: 620, bottom: 110, width: 200, height: 30 }, width: 350, desiredHeight: 120, bounds, viewport })
    expect(below.placement).toBe('below')
    expect(below.top).toBeGreaterThanOrEqual(110)
  })

  it('slides the card away from the floating tutor window instead of covering it', () => {
    const tutor = { left: 300, top: 40, right: 720, bottom: 280, width: 420, height: 240 }
    const placed = placeNotePopup({ target, width: 350, desiredHeight: 240, bounds, viewport, obstacles: [tutor] })
    const card = { left: placed.left, top: placed.top, right: placed.left + placed.width, bottom: placed.top + 240 }
    expect(overlaps(card, tutor)).toBe(false)
    expect(overlaps(card, target)).toBe(false)
    expect(card.left).toBeGreaterThanOrEqual(bounds.left)
    expect(card.right).toBeLessThanOrEqual(bounds.right)
    expect(card.top).toBeGreaterThanOrEqual(bounds.top)
    expect(card.bottom).toBeLessThanOrEqual(bounds.bottom)
  })

  it('keeps the card inside narrow reading bounds', () => {
    const narrowViewport = { left: 0, top: 0, right: 390, bottom: 720 }
    const narrowBounds = { left: 8, top: 60, right: 382, bottom: 714 }
    const placed = placeNotePopup({
      target: { left: 24, top: 260, right: 320, bottom: 290, width: 296, height: 30 },
      width: 350, desiredHeight: 260, bounds: narrowBounds, viewport: narrowViewport,
      obstacles: [{ left: 12, top: 400, right: 378, bottom: 714, width: 366, height: 314 }],
    })
    expect(placed.left).toBeGreaterThanOrEqual(narrowBounds.left)
    expect(placed.left + placed.width).toBeLessThanOrEqual(narrowBounds.right)
    expect(placed.top).toBeGreaterThanOrEqual(narrowBounds.top)
    expect(placed.top + Math.min(260, placed.maxHeight)).toBeLessThanOrEqual(narrowBounds.bottom)
  })
})

describe('compact annotation selection toolbar placement', () => {
  const anchor = { left: 400, top: 300, right: 520, bottom: 324 }

  it('prefers above the selection and avoids covering the selection', () => {
    const placed = placeAnnotationToolbar({ anchor, width: 216, height: 34, viewport })
    expect(placed.side).toBe('above')
    expect(placed.left).toBe(352)
    expect(placed.top + placed.height).toBeLessThanOrEqual(anchor.top)
    expect(overlaps({ left: placed.left, top: placed.top, right: placed.left + placed.width, bottom: placed.top + placed.height }, anchor)).toBe(false)
  })

  it('moves below when there is no room above and clamps to narrow viewports', () => {
    const topAnchor = { left: 10, top: 30, right: 120, bottom: 54 }
    const below = placeAnnotationToolbar({ anchor: topAnchor, width: 216, height: 34, viewport })
    expect(below.side).toBe('below')
    expect(below.top).toBeGreaterThanOrEqual(topAnchor.bottom)
    expect(below.left).toBeGreaterThanOrEqual(8)

    const narrowViewport = { left: 0, top: 0, right: 320, bottom: 600 }
    const narrow = placeAnnotationToolbar({
      anchor: { left: 280, top: 200, right: 318, bottom: 224 }, width: 216, height: 34, viewport: narrowViewport,
    })
    expect(narrow.left).toBeGreaterThanOrEqual(8)
    expect(narrow.left + narrow.width).toBeLessThanOrEqual(312)
    const short = placeAnnotationToolbar({
      anchor: { left: 40, top: 10, right: 140, bottom: 30 }, width: 216, height: 34, viewport: { left: 0, top: 0, right: 320, bottom: 70 },
    })
    expect(short.left).toBeGreaterThanOrEqual(8)
    expect(short.top).toBeGreaterThanOrEqual(8)
    expect(short.top + short.height).toBeLessThanOrEqual(62)
  })

  it('avoids a floating tutor surface when another side or offset is free', () => {
    const obstacle = { left: 300, top: 200, right: 700, bottom: 280, width: 400, height: 80 }
    const placed = placeAnnotationToolbar({ anchor, width: 216, height: 34, viewport, obstacles: [obstacle] })
    const bar = { left: placed.left, top: placed.top, right: placed.left + placed.width, bottom: placed.top + placed.height }
    expect(overlaps(bar, obstacle)).toBe(false)
    expect(overlaps(bar, anchor)).toBe(false)
  })
})
