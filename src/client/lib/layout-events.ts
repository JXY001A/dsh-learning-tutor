/**
 * Lightweight layout notifications between floating surfaces (tutor window,
 * robot launcher and reading-annotation cards). Listeners are only attached
 * while a surface is actually open/dragged, so idle scrolling stays quiet.
 */
const TUTOR_LAYOUT_EVENT = 'lr:tutor-layout'
const ANNOTATION_LAYOUT_EVENT = 'lr:annotation-layout'
const ANNOTATION_HIGHLIGHT_CLEAR_EVENT = 'lr:annotation-highlight-clear'

function listen(name: string, listener: () => void): () => void {
  if (typeof window === 'undefined') return () => undefined
  window.addEventListener(name, listener)
  return () => window.removeEventListener(name, listener)
}

function emit(name: string): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new Event(name))
}

/** A floating tutor surface moved, resized, opened or closed. */
export function notifyTutorLayout(): void {
  emit(TUTOR_LAYOUT_EVENT)
}

export function onTutorLayout(listener: () => void): () => void {
  return listen(TUTOR_LAYOUT_EVENT, listener)
}

/** An annotation card opened, closed or repositioned. */
export function notifyAnnotationLayout(): void {
  emit(ANNOTATION_LAYOUT_EVENT)
}

export function onAnnotationLayout(listener: () => void): () => void {
  return listen(ANNOTATION_LAYOUT_EVENT, listener)
}

/** The staged annotation quote was removed or sent; clear any retained pick highlight. */
export function notifyAnnotationHighlightClear(): void {
  emit(ANNOTATION_HIGHLIGHT_CLEAR_EVENT)
}

export function onAnnotationHighlightClear(listener: () => void): () => void {
  return listen(ANNOTATION_HIGHLIGHT_CLEAR_EVENT, listener)
}
