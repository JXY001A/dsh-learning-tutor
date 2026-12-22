/** True when a selectionchange comes from typing in a form control rather than a reading selection. */
export function isTypingInFormControl(): boolean {
  if (typeof document === 'undefined' || typeof window === 'undefined') return false
  const active = document.activeElement
  if (!(active instanceof Element) || !active.matches('textarea, input, [contenteditable="true"]')) return false
  if (active.matches('textarea, input')) {
    const selection = window.getSelection()
    if (selection !== null && selection.rangeCount > 0 && !selection.isCollapsed) {
      const ancestor = selection.getRangeAt(0).commonAncestorContainer
      const element = ancestor instanceof Element ? ancestor : ancestor.parentElement
      if (element !== null && element !== undefined && !active.contains(element) && element.closest('.lr-article, .lr-notePopup, .lr-pbOverlay') !== null) return false
    }
  }
  return true
}
