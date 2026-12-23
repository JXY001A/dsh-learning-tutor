import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  TUTOR_DEFAULT_WIDTH, TUTOR_GAP, TUTOR_MAX_HEIGHT_RATIO, TUTOR_MAX_WIDTH, TUTOR_MIN_WIDTH,
  avoidRobotObstacles, effectiveViewportRect, moveTutorBubble, moveTutorRobot, placeTutorBubble, selectionAnchorFromRange,
  type TutorRect,
} from '@/client/lib/tutor-placement'

const viewport: TutorRect = { left: 0, top: 0, right: 1440, bottom: 900, width: 1440, height: 900 }

function bubbleGeometry(bubble: { left: number; top?: number; width: number; maxHeight: number; transform?: string }) {
  const topEdge = bubble.top ?? 0
  const actualTop = bubble.transform === 'translateY(-100%)' ? topEdge - bubble.maxHeight : topEdge
  const actualBottom = actualTop + bubble.maxHeight
  return { left: bubble.left, right: bubble.left + bubble.width, top: actualTop, bottom: actualBottom }
}

function expectInside(rect: { left: number; top: number; right: number; bottom: number }, bounds: TutorRect) {
  expect(rect.left).toBeGreaterThanOrEqual(bounds.left - 0.5)
  expect(rect.top).toBeGreaterThanOrEqual(bounds.top - 0.5)
  expect(rect.right).toBeLessThanOrEqual(bounds.right + 0.5)
  expect(rect.bottom).toBeLessThanOrEqual(bounds.bottom + 0.5)
}

function expectNoOverlap(bubble: { left: number; top: number; right: number; bottom: number }, anchor: { left: number; top: number; right: number; bottom: number }) {
  const overlaps = bubble.left < anchor.right && bubble.right > anchor.left && bubble.top < anchor.bottom && bubble.bottom > anchor.top
  expect(overlaps).toBe(false)
}

describe('tutor bubble placement', () => {
  it('defaults to the bottom-right of the reading area with 400px width and <=65vh height', () => {
    const placement = placeTutorBubble({ anchor: null, viewport })
    expect(placement.direction).toBe('default')
    expect(placement.bubble.width).toBe(TUTOR_DEFAULT_WIDTH)
    expect(placement.bubble.maxHeight).toBeLessThanOrEqual(viewport.height * TUTOR_MAX_HEIGHT_RATIO)
    expectInside(bubbleGeometry(placement.bubble), viewport)
    expect(placement.robot.left).toBeGreaterThan(viewport.right - 100)
    expect(placement.robot.top).toBeGreaterThan(viewport.bottom - 100)
    expect(placement.robot.size).toBe(56)
  })

  it('chooses a side with room at all four corners and keeps the gap and viewport bounds', () => {
    const anchors = [
      { left: 24, top: 24, right: 124, bottom: 48, width: 100, height: 24 },
      { left: 1316, top: 24, right: 1416, bottom: 48, width: 100, height: 24 },
      { left: 24, top: 860, right: 124, bottom: 884, width: 100, height: 24 },
      { left: 1316, top: 860, right: 1416, bottom: 884, width: 100, height: 24 },
    ]
    for (const anchor of anchors) {
      const placement = placeTutorBubble({ anchor, viewport })
      expect(placement.direction === 'default').toBe(false)
      const bubble = bubbleGeometry(placement.bubble)
      expectInside(bubble, viewport)
      expectInside({ left: placement.robot.left, top: placement.robot.top, right: placement.robot.left + placement.robot.size, bottom: placement.robot.top + placement.robot.size }, viewport)
      expectNoOverlap(bubble, anchor)
      const gap = placement.bubble.left >= anchor.right ? placement.bubble.left - anchor.right
        : placement.bubble.left + placement.bubble.width <= anchor.left ? anchor.left - (placement.bubble.left + placement.bubble.width)
          : placement.bubble.top !== undefined && placement.bubble.transform !== 'translateY(-100%)' ? placement.bubble.top - anchor.bottom
            : anchor.top - placement.bubble.top!
      expect(gap).toBeGreaterThanOrEqual(TUTOR_GAP - 0.5)
      expect(gap).toBeLessThanOrEqual(120)
      expect(placement.bubble.width).toBeLessThanOrEqual(TUTOR_MAX_WIDTH)
      expect(placement.bubble.maxHeight).toBeLessThanOrEqual(viewport.height * TUTOR_MAX_HEIGHT_RATIO + 0.5)
    }
  })

  it('shrinks internal height when the chosen vertical space is limited and clamps width', () => {
    const anchor = { left: 620, top: 520, right: 760, bottom: 548, width: 140, height: 28 }
    const placement = placeTutorBubble({ anchor, viewport, preferredWidth: 999 })
    expect(placement.bubble.width).toBeLessThanOrEqual(TUTOR_MAX_WIDTH)
    expect(placement.bubble.width).toBeGreaterThanOrEqual(TUTOR_MIN_WIDTH)
    expect(placement.bubble.maxHeight).toBeLessThanOrEqual(viewport.height * TUTOR_MAX_HEIGHT_RATIO + 0.5)
    expectInside(bubbleGeometry(placement.bubble), viewport)
    expectNoOverlap(bubbleGeometry(placement.bubble), anchor)
  })

  it('uses a bottom sheet in a very narrow viewport', () => {
    const narrow: TutorRect = { left: 0, top: 0, right: 390, bottom: 800, width: 390, height: 800 }
    const anchor = { left: 30, top: 200, right: 160, bottom: 228, width: 130, height: 28 }
    const placement = placeTutorBubble({ anchor, viewport: narrow })
    expect(placement.direction).toBe('sheet')
    expect(placement.bubble.left).toBe(12)
    expect(placement.bubble.width).toBe(366)
    expect(placement.bubble.transform).toBe('translateY(-100%)')
    expect(placement.bubble.maxHeight).toBeLessThanOrEqual(800 * TUTOR_MAX_HEIGHT_RATIO + 0.5)
    expectInside(bubbleGeometry(placement.bubble), narrow)
    expectInside({ left: placement.robot.left, top: placement.robot.top, right: placement.robot.left + placement.robot.size, bottom: placement.robot.top + placement.robot.size }, narrow)
  })

  it('unions multi-line selection rects and intersects the visual viewport', () => {
    const fakeRange = {
      getClientRects: () => [
        { left: 100, top: 100, right: 240, bottom: 122, width: 140, height: 22 },
        { left: 60, top: 128, right: 220, bottom: 150, width: 160, height: 22 },
      ],
      getBoundingClientRect: () => ({ left: 60, top: 100, right: 240, bottom: 150, width: 180, height: 50 }),
    } as unknown as Range
    expect(selectionAnchorFromRange(fakeRange)).toEqual({ left: 60, top: 100, right: 240, bottom: 150, width: 180, height: 50 })
    const bounds = effectiveViewportRect({ left: 0, top: 52, right: 1200, bottom: 900, width: 1200, height: 848 }, 1440, 900, { offsetLeft: 100, offsetTop: 0, width: 800, height: 600 })
    expect(bounds).toEqual({ left: 100, top: 52, right: 900, bottom: 600, width: 800, height: 548 })
  })

  it('keeps the floating robot and default bubble clear of pager buttons', () => {
    const small: TutorRect = { left: 0, top: 0, right: 1024, bottom: 700, width: 1024, height: 700 }
    const obstacle = { left: 900, top: 600, right: 1000, bottom: 690, width: 100, height: 90 }
    const placement = placeTutorBubble({ anchor: null, viewport: small, obstacles: [obstacle] })
    const robot = { left: placement.robot.left, top: placement.robot.top, right: placement.robot.left + placement.robot.size, bottom: placement.robot.top + placement.robot.size }
    const overlaps = robot.left < obstacle.right && robot.right > obstacle.left && robot.top < obstacle.bottom && robot.bottom > obstacle.top
    expect(overlaps).toBe(false)
    expectInside(robot, small)
    expectInside(bubbleGeometry(placement.bubble), small)
    expect(placement.bubble.transform).toBe('translateY(-100%)')
  })

  it('avoids both stacked narrow pager buttons without mutating the remembered robot position', () => {
    const narrow: TutorRect = { left: 0, top: 84, right: 390, bottom: 720, width: 390, height: 636 }
    const prev = { left: 58, top: 99, right: 372, bottom: 167, width: 314, height: 68 }
    const next = { left: 58, top: 177, right: 372, bottom: 266, width: 314, height: 89 }
    const remembered = { left: 322, top: 170, size: 56 }
    const placement = placeTutorBubble({ anchor: null, viewport: narrow, obstacles: [prev, next] })
    const placed = { left: placement.robot.left, top: placement.robot.top, right: placement.robot.left + placement.robot.size, bottom: placement.robot.top + placement.robot.size }
    const overlaps = (a: { left: number; top: number; right: number; bottom: number }, b: { left: number; top: number; right: number; bottom: number }) =>
      a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
    expect(overlaps(placed, prev)).toBe(false)
    expect(overlaps(placed, next)).toBe(false)
    expectInside(placed, narrow)

    const moved = avoidRobotObstacles(remembered, narrow, [prev, next])
    expect(moved.left).toBe(322)
    expect(moved.top).toBeGreaterThanOrEqual(next.bottom + TUTOR_GAP)
    expect(remembered).toEqual({ left: 322, top: 170, size: 56 })
    expect(avoidRobotObstacles(remembered, narrow, [])).toBe(remembered)
  })

  it('expands to a large reading mode on desktop and stretches the sheet height on narrow screens', () => {
    const normal = placeTutorBubble({ anchor: null, viewport })
    const expanded = placeTutorBubble({ anchor: null, viewport, expanded: true })
    expect(expanded.direction).toBe('expanded')
    expect(expanded.bubble.width).toBeGreaterThan(normal.bubble.width)
    expect(expanded.bubble.height).toBeGreaterThan(normal.bubble.maxHeight)
    expect(expanded.bubble.height).toBeLessThanOrEqual(viewport.height * 0.88 + 0.5)
    const geometry = { left: expanded.bubble.left, top: expanded.bubble.top!, right: expanded.bubble.left + expanded.bubble.width, bottom: expanded.bubble.top! + (expanded.bubble.height ?? expanded.bubble.maxHeight) }
    expectInside(geometry, viewport)

    const narrow: TutorRect = { left: 0, top: 0, right: 390, bottom: 800, width: 390, height: 800 }
    const normalSheet = placeTutorBubble({ anchor: null, viewport: narrow })
    const expandedSheet = placeTutorBubble({ anchor: null, viewport: narrow, expanded: true })
    expect(expandedSheet.direction).toBe('sheet')
    expect(expandedSheet.bubble.width).toBe(366)
    expect(expandedSheet.bubble.height).toBeGreaterThan(normalSheet.bubble.maxHeight)
    expect(expandedSheet.bubble.height).toBeLessThanOrEqual(800 * 0.88 + 0.5)
    expectInside(bubbleGeometry(expandedSheet.bubble), narrow)
    expectInside({ left: expandedSheet.robot.left, top: expandedSheet.robot.top, right: expandedSheet.robot.left + expandedSheet.robot.size, bottom: expandedSheet.robot.top + expandedSheet.robot.size }, narrow)
  })
  it('drags the robot icon freely and clamps it inside the visible reading viewport', () => {
    const base = placeTutorBubble({ anchor: null, viewport })
    const moved = moveTutorRobot(base, 320, 210, viewport)
    expect(moved.robot).toEqual({ ...base.robot, left: 320, top: 210 })
    expect(moved.bubble).toEqual(base.bubble)
    expect(moveTutorRobot(base, -100, -100, viewport).robot).toMatchObject({ left: 12, top: 12 })
    const max = moveTutorRobot(base, 5000, 5000, viewport)
    expect(max.robot.left + max.robot.size).toBe(1428); expect(max.robot.top + max.robot.size).toBe(888)
  })

  it('keeps the floating robot positioning rule outside malformed CSS comments', () => {
    const css = readFileSync(new URL('../../src/client/styles/tutor.css', import.meta.url), 'utf8')
    const outsideComments = css.replace(/\/\*[\s\S]*?\*\//g, '')
    expect(outsideComments).not.toContain('*/')
    expect(outsideComments).not.toMatch(/M3\.0\.1/)
    expect(outsideComments).toMatch(/(?:^|\})\s*\.lr-tutorRobot\s*\{[^}]*position\s*:\s*absolute/)
  })

  it('restores cat motion without document-level SVG animations', () => {
    const css = readFileSync(new URL('../../src/client/styles/tutor.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    const avatar = readFileSync(new URL('../../src/client/components/TutorCatAvatar.tsx', import.meta.url), 'utf8')
    expect(css).toMatch(/\.lr-tutorOverlayHost\s*\{[^}]*contain\s*:[^;}]*paint/)
    expect(css).not.toMatch(/\.lr-catBlink\s*\{[^}]*animation\s*:/)
    expect(css).not.toMatch(/\.lr-cat\.is-thinking\s+\.lr-catHead\s*\{[^}]*animation\s*:/)
    expect(avatar).toContain('attachShadow')
    expect(avatar).toContain('lr-cat-ponder')
    expect(avatar).toContain('target.animate')
  })

  it('drags the open tutor bubble by its top-left, removes bottom anchoring and keeps its rendered size inside the viewport', () => {
    const base = placeTutorBubble({ anchor: null, viewport })
    const size = { width: 400, height: 500 }
    const moved = moveTutorBubble(base, 240, 180, viewport, size)
    expect(moved.bubble).toMatchObject({ left: 240, top: 180, width: 400 }); expect(moved.bubble.transform).toBeUndefined(); expect(moved.bubble.height).toBeUndefined()
    expect(moved.robot).toEqual(base.robot)
    const clamped = moveTutorBubble(base, 5000, 5000, viewport, size)
    expect(clamped.bubble.left).toBe(1028); expect(clamped.bubble.top).toBe(388); expect(clamped.bubble.maxHeight).toBeLessThanOrEqual(500)
    expect((clamped.bubble.top ?? 0) + (clamped.bubble.height ?? size.height)).toBeLessThanOrEqual(viewport.bottom - 12)
  })

})
