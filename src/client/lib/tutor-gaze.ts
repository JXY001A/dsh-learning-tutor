import { useEffect, useRef, type RefObject } from 'react'

/** Prototype gaze parameters: head center (32, 34), tanh falloff, max (±5.8, ±4.4). */
export const CAT_GAZE_CENTER_X = 32
export const CAT_GAZE_CENTER_Y = 34
export const CAT_GAZE_DEAD_ZONE = 2
export const CAT_GAZE_FALLOFF = 56
export const CAT_GAZE_MAX_X = 5.8
export const CAT_GAZE_MAX_Y = 4.4

export interface CatGazePoint {
  x: number
  y: number
}

export interface CatGazeTarget {
  head: RefObject<SVGGElement | null>
  eyes: RefObject<SVGGElement | null>
}

/** Map a point in the cat SVG coordinate space to the prototype eye translation. */
export function catGazeOffset(svgX: number, svgY: number): CatGazePoint {
  const dx = svgX - CAT_GAZE_CENTER_X
  const dy = svgY - CAT_GAZE_CENTER_Y
  const distance = Math.hypot(dx, dy)
  if (!Number.isFinite(distance) || distance < CAT_GAZE_DEAD_ZONE) return { x: 0, y: 0 }
  const scale = Math.tanh((distance - CAT_GAZE_DEAD_ZONE) / CAT_GAZE_FALLOFF) / distance
  return { x: dx * scale * CAT_GAZE_MAX_X, y: dy * scale * CAT_GAZE_MAX_Y }
}

export function gazeTransform(offset: CatGazePoint): string {
  if (offset.x === 0 && offset.y === 0) return ''
  return `translate(${offset.x.toFixed(2)}px,${offset.y.toFixed(2)}px)`
}

/** Resolve a viewport pointer position against the cat's rendered SVG head. */
export function catGazeOffsetForClientPoint(head: SVGGElement | null, clientX: number, clientY: number): CatGazePoint | null {
  if (head === null) return null
  const matrix = typeof head.getScreenCTM === 'function' ? head.getScreenCTM() : null
  if (!matrix || typeof DOMPoint !== 'function') return null
  try {
    const point = new DOMPoint(clientX, clientY).matrixTransform(matrix.inverse())
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return null
    return catGazeOffset(point.x, point.y)
  } catch {
    return null
  }
}

function applyGaze(target: CatGazeTarget, clientX: number, clientY: number): void {
  const head = target.head.current
  const eyes = target.eyes.current
  if (head === null || eyes === null) return
  const offset = catGazeOffsetForClientPoint(head, clientX, clientY)
  if (offset === null) return
  const next = gazeTransform(offset)
  if (eyes.style.transform !== next) eyes.style.transform = next
}

/**
 * Single global pointer listener shared by the collapsed launcher cat and the
 * expanded header cat. Updates only SVG transforms via refs, coalesces moves in
 * requestAnimationFrame, centers on blur/leave/visibility/reduced-motion and
 * pauses while the window is being dragged or resized.
 */
export function useTutorCatGaze(targets: CatGazeTarget[], paused: boolean, revision?: unknown): void {
  const targetsRef = useRef(targets)
  targetsRef.current = targets
  const pausedRef = useRef(paused)
  pausedRef.current = paused
  const lastPointRef = useRef<CatGazePoint | null>(null)
  const frameRef = useRef<number | null>(null)
  const reducedRef = useRef(false)
  const queueRef = useRef<() => void>(() => {})
  const resetRef = useRef<() => void>(() => {})

  useEffect(() => {
    if (typeof window === 'undefined') return undefined
    const cancel = () => {
      if (frameRef.current === null) return
      if (typeof window.cancelAnimationFrame === 'function') window.cancelAnimationFrame(frameRef.current)
      else window.clearTimeout(frameRef.current)
      frameRef.current = null
    }
    const resetEyes = () => {
      for (const target of targetsRef.current) {
        const eyes = target.eyes.current
        if (eyes !== null && eyes.style.transform !== '') eyes.style.transform = ''
      }
    }
    const update = () => {
      frameRef.current = null
      const point = lastPointRef.current
      if (point === null || pausedRef.current || reducedRef.current) { resetEyes(); return }
      const active = targetsRef.current.filter(target => target.head.current !== null && target.eyes.current !== null)
      if (active.length === 0) return
      for (const target of active) applyGaze(target, point.x, point.y)
    }
    const queue = () => {
      if (pausedRef.current || reducedRef.current || lastPointRef.current === null) { cancel(); resetEyes(); return }
      if (frameRef.current !== null) return
      const raf = typeof window.requestAnimationFrame === 'function' ? window.requestAnimationFrame : (callback: FrameRequestCallback) => window.setTimeout(() => callback(Date.now()), 16)
      frameRef.current = raf(update)
    }
    const resetAndCancel = () => {
      lastPointRef.current = null
      cancel()
      resetEyes()
    }
    resetRef.current = () => { cancel(); resetEyes() }
    queueRef.current = queue

    const media = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-reduced-motion: reduce)') : null
    const syncReducedMotion = () => {
      reducedRef.current = media?.matches === true
      if (reducedRef.current) { cancel(); resetEyes() }
    }
    syncReducedMotion()

    const onPointerMove = (event: PointerEvent) => {
      if (event.pointerType && event.pointerType !== 'mouse') { resetAndCancel(); return }
      lastPointRef.current = { x: event.clientX, y: event.clientY }
      queue()
    }
    const onPointerOut = (event: PointerEvent) => { if (event.relatedTarget === null) resetAndCancel() }
    const onBlur = () => resetAndCancel()
    const onVisibility = () => { if (document.visibilityState === 'hidden') resetAndCancel() }
    const onResize = () => queue()
    window.addEventListener('pointermove', onPointerMove, { capture: true, passive: true })
    window.addEventListener('pointerout', onPointerOut, { capture: true, passive: true })
    window.addEventListener('blur', onBlur)
    window.addEventListener('resize', onResize)
    document.addEventListener('visibilitychange', onVisibility)
    media?.addEventListener?.('change', syncReducedMotion)
    return () => {
      cancel()
      lastPointRef.current = null
      window.removeEventListener('pointermove', onPointerMove, true)
      window.removeEventListener('pointerout', onPointerOut, true)
      window.removeEventListener('blur', onBlur)
      window.removeEventListener('resize', onResize)
      document.removeEventListener('visibilitychange', onVisibility)
      media?.removeEventListener?.('change', syncReducedMotion)
    }
  }, [])

  useEffect(() => {
    if (paused) resetRef.current()
    else queueRef.current()
  }, [paused])

  useEffect(() => {
    queueRef.current()
  }, [revision])
}
