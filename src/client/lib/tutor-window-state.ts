import {
  TUTOR_DEFAULT_HEIGHT,
  TUTOR_DEFAULT_WIDTH,
  TUTOR_EXPANDED_MAX_HEIGHT_RATIO,
  TUTOR_EXPANDED_MAX_WIDTH,
  TUTOR_GAP,
  TUTOR_MARGIN,
  TUTOR_MAX_HEIGHT_RATIO,
  TUTOR_MAX_WIDTH,
  TUTOR_MIN_HEIGHT,
  TUTOR_MIN_WIDTH,
  TUTOR_ROBOT_SIZE,
  TUTOR_SHEET_BREAKPOINT,
  placeTutorBubble,
  type TutorPlacement,
  type TutorPlacementDirection,
  type TutorRect,
} from './tutor-placement'

export const TUTOR_WINDOW_STORAGE_KEY = 'dsh.learning-tutor.tutorWindow.v1'
export const TUTOR_RESIZE_MIN_HEIGHT = TUTOR_MIN_HEIGHT
export const TUTOR_RESIZE_MAX_WIDTH = TUTOR_EXPANDED_MAX_WIDTH
const STORAGE_VERSION = 1

export interface TutorWindowFrame {
  left: number
  top: number
  width: number
  height: number
}

export interface TutorWindowRobot {
  left: number
  top: number
  size: number
}

/** One owner for both the floating launcher and its expanded window. */
export interface TutorWindowState {
  direction: TutorPlacementDirection
  maximized: boolean
  pinned: boolean
  /** True after the window frame has been chosen once (first open or restored). */
  placed: boolean
  bubble: TutorWindowFrame
  robot: TutorWindowRobot
  restoreBubble: TutorWindowFrame | null
  restoreDirection: TutorPlacementDirection | null
}

interface StoredFrame {
  x: number
  y: number
  width: number
  height: number
}

interface StoredRobot {
  x: number
  y: number
  size: number
}

interface StoredTutorWindow {
  version: 1
  direction: TutorPlacementDirection
  maximized: boolean
  pinned: boolean
  placed: boolean
  bubble: StoredFrame
  robot: StoredRobot
  restoreBubble?: StoredFrame | null
  restoreDirection?: TutorPlacementDirection | null
}

const DIRECTIONS: TutorPlacementDirection[] = ['right', 'left', 'below', 'above', 'sheet', 'default', 'expanded']

function clamp(value: number, min: number, max: number): number {
  if (max < min) return min
  return Math.min(max, Math.max(min, value))
}

function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function sameFrame(left: TutorWindowFrame, right: TutorWindowFrame): boolean {
  return left.left === right.left && left.top === right.top && left.width === right.width && left.height === right.height
}

function sameRobot(left: TutorWindowRobot, right: TutorWindowRobot): boolean {
  return left.left === right.left && left.top === right.top && left.size === right.size
}

function sameWindowState(left: TutorWindowState, right: TutorWindowState): boolean {
  return left.direction === right.direction && left.maximized === right.maximized
    && left.pinned === right.pinned && left.placed === right.placed
    && sameFrame(left.bubble, right.bubble) && sameRobot(left.robot, right.robot)
    && left.restoreDirection === right.restoreDirection
    && (left.restoreBubble === null ? right.restoreBubble === null : right.restoreBubble !== null && sameFrame(left.restoreBubble, right.restoreBubble))
}

function viewportBounds(viewport: TutorRect): { left: number; top: number; right: number; bottom: number; width: number; height: number } {
  return {
    left: viewport.left + TUTOR_MARGIN,
    top: viewport.top + TUTOR_MARGIN,
    right: Math.max(viewport.left + TUTOR_MARGIN, viewport.right - TUTOR_MARGIN),
    bottom: Math.max(viewport.top + TUTOR_MARGIN, viewport.bottom - TUTOR_MARGIN),
    width: Math.max(1, viewport.width - 2 * TUTOR_MARGIN),
    height: Math.max(1, viewport.height - 2 * TUTOR_MARGIN),
  }
}

function clampRobot(robot: TutorWindowRobot, viewport: TutorRect): TutorWindowRobot {
  const bounds = viewportBounds(viewport)
  // Old M3.1 persisted snapshots stored 52px; the M3.1.1 Mono-Cat launcher is 56px.
  const size = Math.max(TUTOR_ROBOT_SIZE, finite(robot.size, TUTOR_ROBOT_SIZE))
  return {
    left: clamp(finite(robot.left, bounds.left), bounds.left, Math.max(bounds.left, bounds.right - size)),
    top: clamp(finite(robot.top, bounds.top), bounds.top, Math.max(bounds.top, bounds.bottom - size)),
    size,
  }
}

function clampFrame(frame: TutorWindowFrame, viewport: TutorRect): TutorWindowFrame {
  const bounds = viewportBounds(viewport)
  const width = clamp(finite(frame.width, TUTOR_DEFAULT_WIDTH), Math.min(TUTOR_MIN_WIDTH, bounds.width), bounds.width)
  const height = clamp(finite(frame.height, TUTOR_DEFAULT_HEIGHT), Math.min(TUTOR_RESIZE_MIN_HEIGHT, bounds.height), bounds.height)
  return {
    left: clamp(finite(frame.left, bounds.left), bounds.left, Math.max(bounds.left, bounds.right - width)),
    top: clamp(finite(frame.top, bounds.top), bounds.top, Math.max(bounds.top, bounds.bottom - height)),
    width,
    height,
  }
}

/** Convert a placement (which may use bottom-anchored transforms) into an explicit fixed frame. */
export function frameFromPlacement(placement: TutorPlacement, viewport: TutorRect, preferredHeight = TUTOR_DEFAULT_HEIGHT): TutorWindowFrame {
  const bubble = placement.bubble
  const availableHeight = Math.max(120, bubble.maxHeight)
  const requestedHeight = bubble.height ?? preferredHeight
  const height = Math.min(availableHeight, Math.max(Math.min(TUTOR_RESIZE_MIN_HEIGHT, availableHeight), requestedHeight))
  const topEdge = bubble.top ?? (bubble.transform === 'translateY(-100%)' ? viewport.bottom - TUTOR_MARGIN : viewport.top + TUTOR_MARGIN)
  const top = bubble.transform === 'translateY(-100%)' ? topEdge - height : topEdge
  return clampFrame({ left: bubble.left, top, width: bubble.width, height }, viewport)
}

function postElement(left: number, top: number, size: number): TutorWindowRobot {
  return { left, top, size }
}

/** Dock a new window inward from the floating launcher without changing the launcher itself. */
export function placeBubbleNearRobot(
  robot: TutorWindowRobot,
  viewport: TutorRect,
  preferredWidth = TUTOR_DEFAULT_WIDTH,
  preferredHeight = TUTOR_DEFAULT_HEIGHT,
): TutorPlacement {
  const bounds = viewportBounds(viewport)
  const width = clamp(preferredWidth, Math.min(TUTOR_MIN_WIDTH, bounds.width), Math.min(TUTOR_RESIZE_MAX_WIDTH, bounds.width))
  const height = clamp(preferredHeight, Math.min(TUTOR_RESIZE_MIN_HEIGHT, bounds.height), Math.min(TUTOR_DEFAULT_HEIGHT, bounds.height))
  const robotClamped = clampRobot(robot, viewport)
  const onRightHalf = robotClamped.left + robotClamped.size / 2 >= viewport.left + viewport.width / 2
  const onBottomHalf = robotClamped.top + robotClamped.size / 2 >= viewport.top + viewport.height / 2
  const left = clamp(
    onRightHalf ? robotClamped.left + robotClamped.size - width : robotClamped.left,
    bounds.left,
    Math.max(bounds.left, bounds.right - width),
  )
  let top = onBottomHalf ? robotClamped.top - TUTOR_GAP - height : robotClamped.top + robotClamped.size + TUTOR_GAP
  if (top < bounds.top) top = robotClamped.top + robotClamped.size + TUTOR_GAP
  if (top + height > bounds.bottom) top = robotClamped.top - TUTOR_GAP - height
  top = clamp(top, bounds.top, Math.max(bounds.top, bounds.bottom - height))
  return {
    direction: 'default',
    bubble: { left, top, width, maxHeight: height, height },
    robot: postElement(robotClamped.left, robotClamped.top, robotClamped.size),
    gap: TUTOR_GAP,
  }
}

function expandedFrame(viewport: TutorRect): TutorWindowFrame {
  const bounds = viewportBounds(viewport)
  const sheet = viewport.width < TUTOR_SHEET_BREAKPOINT
  const width = sheet
    ? Math.max(200, bounds.width)
    : Math.max(280, Math.min(TUTOR_EXPANDED_MAX_WIDTH, bounds.width))
  const height = Math.max(120, Math.min(bounds.height, viewport.height * TUTOR_EXPANDED_MAX_HEIGHT_RATIO))
  const left = sheet
    ? bounds.left
    : viewport.left + Math.max(TUTOR_MARGIN, Math.round((viewport.width - width) / 2))
  const top = sheet
    ? bounds.bottom - height
    : viewport.top + Math.max(TUTOR_MARGIN, Math.round((viewport.height - height) / 2))
  return clampFrame({ left, top, width, height }, viewport)
}

/** Initial closed state: launcher docked bottom-right, window not placed yet. */
export function createTutorWindowState(viewport: TutorRect): TutorWindowState {
  const placement = placeTutorBubble({ anchor: null, viewport, preferredWidth: TUTOR_DEFAULT_WIDTH })
  return {
    direction: placement.direction,
    maximized: false,
    pinned: false,
    placed: false,
    bubble: frameFromPlacement(placement, viewport, TUTOR_DEFAULT_HEIGHT),
    robot: clampRobot(placement.robot, viewport),
    restoreBubble: null,
    restoreDirection: null,
  }
}

/** First open places around the selection or inward from the launcher; later opens keep the saved frame. */
export function openTutorWindow(state: TutorWindowState, viewport: TutorRect, anchor: TutorRect | null, obstacles: readonly TutorRect[] = []): TutorWindowState {
  if (state.placed) return clampTutorWindowState(state, viewport)
  const narrow = viewport.width < TUTOR_SHEET_BREAKPOINT
  const validAnchor = !narrow && anchor !== null && anchor.width > 0 && anchor.height > 0
    && anchor.right > viewport.left && anchor.left < viewport.right
    && anchor.bottom > viewport.top && anchor.top < viewport.bottom
  let placement: TutorPlacement
  if (narrow) {
    placement = placeTutorBubble({ anchor: null, viewport, preferredWidth: state.bubble.width, obstacles })
  } else if (validAnchor) {
    placement = placeTutorBubble({ anchor, viewport, preferredWidth: clamp(state.bubble.width, TUTOR_MIN_WIDTH, TUTOR_MAX_WIDTH), obstacles })
  } else {
    placement = placeBubbleNearRobot(state.robot, viewport, state.bubble.width, state.bubble.height)
  }
  const next: TutorWindowState = {
    ...state,
    direction: placement.direction,
    maximized: false,
    placed: true,
    bubble: frameFromPlacement(placement, viewport, state.bubble.height),
    robot: validAnchor ? clampRobot(placement.robot, viewport) : clampRobot(state.robot, viewport),
    restoreBubble: null,
    restoreDirection: null,
  }
  return sameWindowState(state, next) ? state : next
}

/** Keep the dragged window inside the visible reading viewport without touching the launcher. */
export function moveWindowBubble(state: TutorWindowState, left: number, top: number, viewport: TutorRect): TutorWindowState {
  const bubble = clampFrame({ ...state.bubble, left, top }, viewport)
  if (sameFrame(state.bubble, bubble)) return state
  return { ...state, bubble, placed: true }
}

export function moveWindowRobot(state: TutorWindowState, left: number, top: number, viewport: TutorRect): TutorWindowState {
  const robot = clampRobot({ ...state.robot, left, top }, viewport)
  if (sameRobot(state.robot, robot)) return state
  return { ...state, robot }
}

/** Resize the floating window from its right/bottom/corner edges without changing pin state. */
export function resizeTutorWindow(state: TutorWindowState, size: { width?: number; height?: number }, viewport: TutorRect): TutorWindowState {
  const bounds = viewportBounds(viewport)
  const base = state.bubble
  const maxWidth = Math.max(TUTOR_MIN_WIDTH, Math.min(TUTOR_RESIZE_MAX_WIDTH, bounds.right - base.left))
  const maxHeight = Math.max(TUTOR_RESIZE_MIN_HEIGHT, bounds.bottom - base.top)
  const width = clamp(size.width ?? base.width, Math.min(TUTOR_MIN_WIDTH, maxWidth), maxWidth)
  const height = clamp(size.height ?? base.height, Math.min(TUTOR_RESIZE_MIN_HEIGHT, maxHeight), maxHeight)
  const nextFrame = clampFrame({ left: base.left, top: base.top, width, height }, viewport)
  const direction: TutorPlacementDirection = state.direction === 'expanded' ? (state.restoreDirection ?? 'default') : state.direction
  if (!state.maximized && state.direction === direction && sameFrame(state.bubble, nextFrame)) return state
  return {
    ...state,
    direction,
    maximized: false,
    bubble: nextFrame,
    restoreBubble: null,
    restoreDirection: null,
  }
}

/** Resize from the top-left grip while keeping the current right/bottom edges anchored. */
export function resizeTutorWindowFromTopLeft(state: TutorWindowState, left: number, top: number, viewport: TutorRect): TutorWindowState {
  const bounds = viewportBounds(viewport)
  const base = state.bubble
  const right = base.left + base.width
  const bottom = base.top + base.height
  const maxWidth = Math.max(TUTOR_MIN_WIDTH, Math.min(TUTOR_RESIZE_MAX_WIDTH, right - bounds.left))
  const maxHeight = Math.max(TUTOR_RESIZE_MIN_HEIGHT, bottom - bounds.top)
  const width = clamp(right - left, Math.min(TUTOR_MIN_WIDTH, maxWidth), maxWidth)
  const height = clamp(bottom - top, Math.min(TUTOR_RESIZE_MIN_HEIGHT, maxHeight), maxHeight)
  const nextFrame = clampFrame({ left: right - width, top: bottom - height, width, height }, viewport)
  const direction: TutorPlacementDirection = state.direction === 'expanded' ? (state.restoreDirection ?? 'default') : state.direction
  if (!state.maximized && state.direction === direction && sameFrame(state.bubble, nextFrame)) return state
  return {
    ...state,
    direction,
    maximized: false,
    bubble: nextFrame,
    restoreBubble: null,
    restoreDirection: null,
  }
}

export function maximizeTutorWindow(state: TutorWindowState, viewport: TutorRect): TutorWindowState {
  if (state.maximized) return clampTutorWindowState(state, viewport)
  return {
    ...state,
    maximized: true,
    placed: true,
    direction: 'expanded',
    bubble: expandedFrame(viewport),
    restoreBubble: state.bubble,
    restoreDirection: state.direction,
  }
}

export function restoreTutorWindowSize(state: TutorWindowState, viewport: TutorRect): TutorWindowState {
  if (!state.maximized) return state
  const frame = state.restoreBubble ?? createTutorWindowState(viewport).bubble
  return {
    ...state,
    maximized: false,
    direction: state.restoreDirection ?? 'default',
    bubble: clampFrame(frame, viewport),
    restoreBubble: null,
    restoreDirection: null,
  }
}

/** Fit the unified state back into the visible reading viewport after host resize. */
export function clampTutorWindowState(state: TutorWindowState, viewport: TutorRect): TutorWindowState {
  const robot = clampRobot(state.robot, viewport)
  if (state.maximized) {
    const bubble = expandedFrame(viewport)
    const restoreBubble = state.restoreBubble === null ? null : clampFrame(state.restoreBubble, viewport)
    const next: TutorWindowState = { ...state, robot, bubble, restoreBubble }
    return sameWindowState(state, next) ? state : next
  }
  const bounds = viewportBounds(viewport)
  let direction = state.direction
  let bubble = state.bubble
  const restoreBubble = state.restoreBubble === null ? null : clampFrame(state.restoreBubble, viewport)
  if (state.placed && viewport.width < TUTOR_SHEET_BREAKPOINT) {
    if (direction !== 'sheet') {
      const width = Math.max(200, bounds.width)
      const maxHeight = Math.min(bounds.height, Math.max(120, viewport.height * TUTOR_MAX_HEIGHT_RATIO))
      const height = clamp(state.bubble.height, Math.min(TUTOR_RESIZE_MIN_HEIGHT, maxHeight), maxHeight)
      direction = 'sheet'
      bubble = clampFrame({ left: bounds.left, top: bounds.bottom - height, width, height }, viewport)
    } else {
      bubble = clampFrame({ ...bubble, left: bounds.left, width: Math.max(200, bounds.width) }, viewport)
    }
  } else if (direction === 'sheet') {
    const width = Math.min(TUTOR_DEFAULT_WIDTH, bounds.width)
    const height = Math.min(state.bubble.height, bounds.height)
    direction = 'default'
    bubble = clampFrame({ left: bounds.right - width, top: bounds.bottom - height, width, height }, viewport)
  } else {
    bubble = clampFrame(bubble, viewport)
  }
  const next: TutorWindowState = { ...state, robot, direction, bubble, restoreBubble }
  return sameWindowState(state, next) ? state : next
}

function isDirection(value: unknown): value is TutorPlacementDirection {
  return typeof value === 'string' && (DIRECTIONS as string[]).includes(value)
}

function frameFromStored(value: unknown, viewport: TutorRect): TutorWindowFrame | null {
  if (value === null || typeof value !== 'object') return null
  const record = value as Partial<StoredFrame>
  if (typeof record.x !== 'number' || !Number.isFinite(record.x)
    || typeof record.y !== 'number' || !Number.isFinite(record.y)
    || typeof record.width !== 'number' || !Number.isFinite(record.width)
    || typeof record.height !== 'number' || !Number.isFinite(record.height)) return null
  return clampFrame({
    left: viewport.left + record.x,
    top: viewport.top + record.y,
    width: record.width,
    height: record.height,
  }, viewport)
}

function robotFromStored(value: unknown, viewport: TutorRect): TutorWindowRobot | null {
  if (value === null || typeof value !== 'object') return null
  const record = value as Partial<StoredRobot>
  if (typeof record.x !== 'number' || !Number.isFinite(record.x)
    || typeof record.y !== 'number' || !Number.isFinite(record.y)) return null
  return clampRobot({
    left: viewport.left + record.x,
    top: viewport.top + record.y,
    size: finite(record.size, TUTOR_ROBOT_SIZE),
  }, viewport)
}

function storedFrame(frame: TutorWindowFrame, viewport: TutorRect): StoredFrame {
  return { x: Math.round(frame.left - viewport.left), y: Math.round(frame.top - viewport.top), width: Math.round(frame.width), height: Math.round(frame.height) }
}

/** Read the unified window state from localStorage and clamp it into the current reading viewport. */
export function loadTutorWindowState(viewport: TutorRect, storage: Pick<Storage, 'getItem'> | null = globalThis.localStorage ?? null): TutorWindowState | null {
  if (storage === null) return null
  try {
    const raw = storage.getItem(TUTOR_WINDOW_STORAGE_KEY)
    if (raw === null || raw === '') return null
    const parsed = JSON.parse(raw) as Partial<StoredTutorWindow> | null
    if (parsed === null || typeof parsed !== 'object' || parsed.version !== STORAGE_VERSION) return null
    const bubble = frameFromStored(parsed.bubble, viewport)
    const robot = robotFromStored(parsed.robot, viewport)
    if (bubble === null || robot === null) return null
    const state: TutorWindowState = {
      direction: isDirection(parsed.direction) ? parsed.direction : 'default',
      maximized: parsed.maximized === true,
      pinned: parsed.pinned === true,
      placed: parsed.placed !== false,
      bubble,
      robot,
      restoreBubble: frameFromStored(parsed.restoreBubble, viewport),
      restoreDirection: isDirection(parsed.restoreDirection) ? parsed.restoreDirection : null,
    }
    return clampTutorWindowState(state, viewport)
  } catch {
    return null
  }
}

/** Persist the unified window state (launcher, window frame, size, pin/max flags) relative to the reading viewport. */
export function saveTutorWindowState(state: TutorWindowState, viewport: TutorRect, storage: Pick<Storage, 'setItem'> | null = globalThis.localStorage ?? null): void {
  if (storage === null) return
  try {
    const payload: StoredTutorWindow = {
      version: STORAGE_VERSION,
      direction: state.direction,
      maximized: state.maximized,
      pinned: state.pinned,
      placed: state.placed,
      bubble: storedFrame(state.bubble, viewport),
      robot: { x: Math.round(state.robot.left - viewport.left), y: Math.round(state.robot.top - viewport.top), size: Math.round(state.robot.size) },
      restoreBubble: state.restoreBubble === null ? null : storedFrame(state.restoreBubble, viewport),
      restoreDirection: state.restoreDirection,
    }
    storage.setItem(TUTOR_WINDOW_STORAGE_KEY, JSON.stringify(payload))
  } catch {
    // Storage may be unavailable; the live window state still works for this mount.
  }
}

export function clearTutorWindowState(storage: Pick<Storage, 'removeItem'> | null = globalThis.localStorage ?? null): void {
  try { storage?.removeItem(TUTOR_WINDOW_STORAGE_KEY) } catch { /* best effort */ }
}
