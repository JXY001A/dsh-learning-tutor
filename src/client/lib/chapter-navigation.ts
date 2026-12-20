/** Pure helpers for chapter jump/scroll coordination (no React or DOM observers). */

/** Space left above a chapter heading after an explicit jump. */
export const HEADING_JUMP_OFFSET = 16
/** Reading line used to decide which chapter is active while scrolling normally. */
export const HEADING_PROBE_OFFSET = 72
/** Remaining distance to the bottom within which the final chapter is considered active. */
export const HEADING_BOTTOM_TOLERANCE = 2
/** Remaining distance to a requested destination within which a jump is considered settled. */
export const HEADING_ARRIVAL_TOLERANCE = 1

const SCROLL_INTENT_KEYS = new Set([
  'ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End', ' ', 'Spacebar',
])

/** Only keyboard keys that can scroll should interrupt an in-flight programmatic jump. */
export function isScrollIntentKey(key: string): boolean {
  return SCROLL_INTENT_KEYS.has(key)
}

/** Clamp a requested content scrollTop to the range the scroller can actually reach. */
export function clampScrollDestination(rawTop: number, maxScroll: number): number {
  if (!Number.isFinite(rawTop) || !Number.isFinite(maxScroll)) return 0
  return Math.min(Math.max(0, rawTop), Math.max(0, maxScroll))
}

/** True when scrollTop is within one CSS pixel of the requested destination. */
export function hasReachedDestination(scrollTop: number, destination: number): boolean {
  return Math.abs(scrollTop - destination) <= HEADING_ARRIVAL_TOLERANCE
}

/** True when the scroll container is at its real bottom and actually has somewhere to scroll. */
export function isAtScrollBottom(scrollTop: number, scrollHeight: number, clientHeight: number): boolean {
  const maxScroll = Math.max(0, scrollHeight - clientHeight)
  return maxScroll > HEADING_BOTTOM_TOLERANCE
    && Math.abs(maxScroll - scrollTop) <= HEADING_BOTTOM_TOLERANCE
}

export interface HeadingPosition {
  id: string
  top: number
}

/**
 * Resolve the active chapter from measured heading positions.
 * At the top before any chapter crosses the probe, the first chapter is active.
 * At the real bottom, the last chapter stays active even when it cannot reach the top.
 */
export function resolveHeadingAtScroll(entries: readonly HeadingPosition[], probeTop: number, atBottom: boolean): string {
  if (entries.length === 0) return ''
  if (atBottom) return entries[entries.length - 1]!.id
  let current = ''
  for (const entry of entries) {
    if (entry.top <= probeTop) current = entry.id
    else break
  }
  return current === '' ? entries[0]!.id : current
}
