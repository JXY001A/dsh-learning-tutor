/**
 * Copy text under both normal web origins and the desktop dsh-app:// carrier.
 * The synchronous selection fallback has to run inside the click gesture.
 */
export async function copyText(text: string, holder?: HTMLElement | null): Promise<boolean> {
  let copiedWithSelection = false
  try {
    const area = document.createElement('textarea')
    area.value = text
    area.readOnly = true
    area.setAttribute('aria-hidden', 'true')
    area.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0'
    ;(holder ?? document.body).appendChild(area)
    area.focus()
    area.select()
    copiedWithSelection = document.execCommand('copy')
    area.remove()
  } catch {
    copiedWithSelection = false
  }
  if (copiedWithSelection) return true
  try {
    if (typeof navigator === 'undefined' || navigator.clipboard === undefined) return false
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}
