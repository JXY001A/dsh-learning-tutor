import { describe, expect, it } from 'vitest'
import {
  clampScrollDestination,
  hasReachedDestination,
  isAtScrollBottom,
  isScrollIntentKey,
  resolveHeadingAtScroll,
} from '@/client/lib/chapter-navigation'

describe('chapter navigation helpers', () => {
  const entries = [
    { id: 'one', top: -500 },
    { id: 'two', top: 60 },
    { id: 'three', top: 160 },
    { id: 'four', top: 250 },
  ]

  it('selects the last heading that crossed the reading probe', () => {
    expect(resolveHeadingAtScroll(entries, 72, false)).toBe('two')
    expect(resolveHeadingAtScroll(entries, 170, false)).toBe('three')
  })

  it('selects the first chapter before anything crosses the probe and never returns empty mid-article', () => {
    expect(resolveHeadingAtScroll([{ id: 'one', top: 250 }, { id: 'two', top: 500 }], 72, false)).toBe('one')
    expect(resolveHeadingAtScroll([], 72, false)).toBe('')
  })

  it('keeps the last chapter selected at the real bottom even if it cannot reach the probe', () => {
    expect(resolveHeadingAtScroll(entries, 150, true)).toBe('four')
  })

  it('clamps programmatic destinations to a reachable scroll range', () => {
    expect(clampScrollDestination(-40, 500)).toBe(0)
    expect(clampScrollDestination(240, 500)).toBe(240)
    expect(clampScrollDestination(700, 500)).toBe(500)
    expect(clampScrollDestination(Number.NaN, 500)).toBe(0)
  })

  it('detects arrival and real bottom with small tolerances', () => {
    expect(hasReachedDestination(500, 500.6)).toBe(true)
    expect(hasReachedDestination(499, 500)).toBe(true)
    expect(hasReachedDestination(498, 500)).toBe(false)
    expect(isAtScrollBottom(500, 1100, 600)).toBe(true)
    expect(isAtScrollBottom(499, 1100, 600)).toBe(true)
    expect(isAtScrollBottom(500, 600, 600)).toBe(false)
    expect(isAtScrollBottom(497, 1100, 600)).toBe(false)
  })

  it('only recognizes keys that can scroll as interruption intent', () => {
    for (const key of ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' ']) expect(isScrollIntentKey(key)).toBe(true)
    for (const key of ['Enter', 'Tab', 'a', 'Escape']) expect(isScrollIntentKey(key)).toBe(false)
  })
})
