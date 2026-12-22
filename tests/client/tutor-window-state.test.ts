import { describe, expect, it } from 'vitest'
import {
  TUTOR_DEFAULT_HEIGHT,
  TUTOR_DEFAULT_WIDTH,
  TUTOR_MAX_HEIGHT_RATIO,
  type TutorRect,
} from '@/client/lib/tutor-placement'
import {
  TUTOR_WINDOW_STORAGE_KEY,
  clampTutorWindowState,
  createTutorWindowState,
  loadTutorWindowState,
  maximizeTutorWindow,
  moveWindowBubble,
  moveWindowRobot,
  openTutorWindow,
  resizeTutorWindow,
  resizeTutorWindowFromTopLeft,
  restoreTutorWindowSize,
  saveTutorWindowState,
} from '@/client/lib/tutor-window-state'

const viewport: TutorRect = { left: 0, top: 0, right: 1440, bottom: 900, width: 1440, height: 900 }

function memoryStorage() {
  const data = new Map<string, string>()
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value) },
    removeItem: (key: string) => { data.delete(key) },
  }
}

function inside(frame: { left: number; top: number; width: number; height: number }, bounds: TutorRect) {
  expect(frame.left).toBeGreaterThanOrEqual(bounds.left)
  expect(frame.top).toBeGreaterThanOrEqual(bounds.top)
  expect(frame.left + frame.width).toBeLessThanOrEqual(bounds.right)
  expect(frame.top + frame.height).toBeLessThanOrEqual(bounds.bottom)
}

describe('unified tutor window state', () => {
  it('docks the robot bottom-right and creates a 420x540 window frame by default', () => {
    const state = createTutorWindowState(viewport)
    expect(state.placed).toBe(false)
    expect(state.bubble.width).toBe(TUTOR_DEFAULT_WIDTH)
    expect(state.bubble.height).toBe(TUTOR_DEFAULT_HEIGHT)
    expect(state.bubble.height).toBeLessThanOrEqual(viewport.height * TUTOR_MAX_HEIGHT_RATIO)
    expect(state.robot.left).toBeGreaterThan(viewport.right - 100)
    expect(state.robot.top).toBeGreaterThan(viewport.bottom - 100)
    inside(state.bubble, viewport)
  })

  it('places the first open around the selection and keeps that frame on later opens', () => {
    const base = createTutorWindowState(viewport)
    const anchor = { left: 150, top: 300, right: 350, bottom: 350, width: 200, height: 50 }
    const first = openTutorWindow(base, viewport, anchor)
    expect(first.placed).toBe(true)
    const overlaps = first.bubble.left < anchor.right && first.bubble.left + first.bubble.width > anchor.left
      && first.bubble.top < anchor.bottom && first.bubble.top + first.bubble.height > anchor.top
    expect(overlaps).toBe(false)
    inside(first.bubble, viewport)

    const laterAnchor = { left: 1100, top: 700, right: 1300, bottom: 740, width: 200, height: 40 }
    const second = openTutorWindow(first, viewport, laterAnchor)
    expect(second.bubble).toEqual(first.bubble)
    expect(second.robot).toEqual(first.robot)
  })

  it('docks the window inward from the dragged launcher when no selection anchor exists', () => {
    let state = createTutorWindowState(viewport)
    state = moveWindowRobot(state, 40, 40, viewport)
    const opened = openTutorWindow(state, viewport, null)
    expect(opened.robot).toEqual(state.robot)
    expect(opened.bubble.left).toBeGreaterThanOrEqual(state.robot.left)
    expect(opened.bubble.top).toBeGreaterThanOrEqual(state.robot.top + state.robot.size)
    inside(opened.bubble, viewport)
  })

  it('resizes width and height in both directions with bounds and keeps pinned state', () => {
    let state = createTutorWindowState(viewport)
    state = openTutorWindow(state, viewport, null)
    state = moveWindowBubble(state, 300, 180, viewport)
    state = { ...state, pinned: true }
    const base = state.bubble
    const wider = resizeTutorWindow(state, { width: base.width + 100 }, viewport)
    expect(wider.bubble.width).toBe(base.width + 100)
    expect(wider.bubble.left).toBe(base.left)
    expect(wider.pinned).toBe(true)
    const narrower = resizeTutorWindow(wider, { width: base.width - 100 }, viewport)
    expect(narrower.bubble.width).toBe(base.width - 100)
    expect(narrower.pinned).toBe(true)
    const taller = resizeTutorWindow(narrower, { height: base.height + 80 }, viewport)
    expect(taller.bubble.height).toBeGreaterThanOrEqual(base.height) // bottom boundary may cap it
    expect(taller.pinned).toBe(true)
    inside(taller.bubble, viewport)
    const clamped = resizeTutorWindow(taller, { width: 99999, height: 99999 }, viewport)
    expect(clamped.bubble.width).toBeLessThanOrEqual(760)
    inside(clamped.bubble, viewport)
  })

  it('moves window and launcher inside the visible viewport and clamps after host resize', () => {
    let state = createTutorWindowState(viewport)
    state = openTutorWindow(state, viewport, null)
    state = moveWindowBubble(state, 5000, 5000, viewport)
    inside(state.bubble, viewport)
    state = { ...state, pinned: true }
    const small: TutorRect = { left: 280, top: 50, right: 840, bottom: 650, width: 560, height: 600 }
    const clamped = clampTutorWindowState(state, small)
    inside(clamped.bubble, small)
    inside({ left: clamped.robot.left, top: clamped.robot.top, width: clamped.robot.size, height: clamped.robot.size }, small)
    expect(clamped.pinned).toBe(true)
  })

  it('maximizes and restores the exact prior frame without touching pinned state', () => {
    let state = createTutorWindowState(viewport)
    state = openTutorWindow(state, viewport, null)
    state = { ...state, pinned: true }
    const before = state.bubble
    const max = maximizeTutorWindow(state, viewport)
    expect(max.maximized).toBe(true)
    expect(max.bubble.width).toBeGreaterThan(before.width + 100)
    expect(max.bubble.height).toBeGreaterThan(before.height)
    expect(max.pinned).toBe(true)
    inside(max.bubble, viewport)
    const restored = restoreTutorWindowSize(max, viewport)
    expect(restored.maximized).toBe(false)
    expect(restored.bubble).toEqual(before)
    expect(restored.pinned).toBe(true)
  })

  it('persists launcher, window frame, size and flags relative to the reading viewport and restores clamped', () => {
    const storage = memoryStorage()
    const offsetViewport: TutorRect = { left: 280, top: 52, right: 1440, bottom: 900, width: 1160, height: 848 }
    let state = createTutorWindowState(offsetViewport)
    state = openTutorWindow(state, offsetViewport, null)
    state = moveWindowBubble(state, 500, 240, offsetViewport)
    state = moveWindowRobot(state, 360, 420, offsetViewport)
    state = resizeTutorWindow(state, { width: 520, height: 420 }, offsetViewport)
    state = { ...state, pinned: true }
    saveTutorWindowState(state, offsetViewport, storage)
    expect(storage.getItem(TUTOR_WINDOW_STORAGE_KEY)).toContain('"version":1')

    const restored = loadTutorWindowState(offsetViewport, storage)
    expect(restored).not.toBeNull()
    expect(restored!.bubble).toEqual(state.bubble)
    expect(restored!.robot).toEqual(state.robot)
    expect(restored!.pinned).toBe(true)
    expect(restored!.placed).toBe(true)

    const tiny: TutorRect = { left: 0, top: 0, right: 480, bottom: 500, width: 480, height: 500 }
    const clamped = loadTutorWindowState(tiny, storage)
    expect(clamped).not.toBeNull()
    inside(clamped!.bubble, tiny)
    expect(clamped!.bubble.width).toBeLessThanOrEqual(480)
    expect(clamped!.bubble.height).toBeLessThanOrEqual(500)
  })

  it('ignores missing, corrupt or foreign-version storage', () => {
    const storage = memoryStorage()
    expect(loadTutorWindowState(viewport, storage)).toBeNull()
    storage.setItem(TUTOR_WINDOW_STORAGE_KEY, '{bad json')
    expect(loadTutorWindowState(viewport, storage)).toBeNull()
    storage.setItem(TUTOR_WINDOW_STORAGE_KEY, JSON.stringify({ version: 9 }))
    expect(loadTutorWindowState(viewport, storage)).toBeNull()
  })

  it('upgrades the legacy 52px M3.1 launcher snapshot to the 56px M3.1.1 cat size', () => {
    const storage = memoryStorage()
    storage.setItem(TUTOR_WINDOW_STORAGE_KEY, JSON.stringify({
      version: 1,
      direction: 'default',
      maximized: false,
      pinned: false,
      placed: true,
      bubble: { x: 20, y: 30, width: 420, height: 540 },
      robot: { x: 60, y: 80, size: 52 },
    }))
    const restored = loadTutorWindowState(viewport, storage)
    expect(restored).not.toBeNull()
    expect(restored!.robot.size).toBe(56)
  })

  it('resizes from the top-left grip with bottom-right anchored, bounds clamped and position persisted', () => {
    const base = createTutorWindowState(viewport)
    const state = { ...base, placed: true, bubble: { left: 300, top: 200, width: 420, height: 540 } }
    const right = state.bubble.left + state.bubble.width
    const bottom = state.bubble.top + state.bubble.height
    const grown = resizeTutorWindowFromTopLeft(state, state.bubble.left - 64, state.bubble.top - 48, viewport)
    expect(grown.bubble).toEqual({ left: 236, top: 152, width: 484, height: 588 })
    expect(grown.bubble.left + grown.bubble.width).toBe(right)
    expect(grown.bubble.top + grown.bubble.height).toBe(bottom)
    const shrunk = resizeTutorWindowFromTopLeft(grown, grown.bubble.left + 32, grown.bubble.top + 24, viewport)
    expect(shrunk.bubble).toEqual({ left: 268, top: 176, width: 452, height: 564 })
    expect(shrunk.bubble.left + shrunk.bubble.width).toBe(right)
    expect(shrunk.bubble.top + shrunk.bubble.height).toBe(bottom)
    const maxed = resizeTutorWindowFromTopLeft(state, -500, -500, viewport)
    expect(maxed.bubble.left).toBe(12)
    expect(maxed.bubble.top).toBe(12)
    expect(maxed.bubble.left + maxed.bubble.width).toBe(right)
    expect(maxed.bubble.top + maxed.bubble.height).toBe(bottom)
    expect(maxed.bubble.width).toBeLessThanOrEqual(760)
    const minned = resizeTutorWindowFromTopLeft(state, 1000, 1000, viewport)
    expect(minned.bubble.width).toBe(280)
    expect(minned.bubble.height).toBe(240)
    expect(minned.bubble.left + minned.bubble.width).toBe(right)
    expect(minned.bubble.top + minned.bubble.height).toBe(bottom)
    inside(shrunk.bubble, viewport)

    const storage = memoryStorage()
    saveTutorWindowState(shrunk, viewport, storage)
    const restored = loadTutorWindowState(viewport, storage)
    expect(restored?.bubble).toEqual(shrunk.bubble)
  })
})
