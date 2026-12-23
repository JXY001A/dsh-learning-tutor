/**
 * Storage and small pure helpers for personal annotation bubbles.
 *
 * Personal annotations keep using the existing per-lesson reading-annotation
 * record (`lr.notes.v1.*`, `author: 'user'`); new optional `color` and
 * `offset` fields are additive so old records without them load with the
 * default green bubble and automatic positioning. Visibility is a separate,
 * reversible preference key and never rewrites annotation/note data.
 */
import { parseReadingNotes, type ReadingNote } from '@/client/lib/annotation'

export type PersonalBubbleColor = 'yellow' | 'green' | 'blue' | 'purple' | 'red'
export const PERSONAL_BUBBLE_COLORS: readonly PersonalBubbleColor[] = ['yellow', 'green', 'blue', 'purple', 'red']
export const DEFAULT_PERSONAL_BUBBLE_COLOR: PersonalBubbleColor = 'green'

export interface PersonalBubbleOffset {
  x: number
  y: number
}

export interface AnnotationVisibility {
  personal: boolean
  robot: boolean
}

export const ANNOTATION_VISIBILITY_STORAGE_KEY = 'dsh.learning-tutor.annotationVisibility.v1'
export const ANNOTATION_VISIBILITY_EVENT = 'dsh-learning-tutor:annotation-visibility-change'

export interface DeletedPersonalAnnotation {
  id: string
  index: number
  storageKey: string
  note: ReadingNote
}

export interface AnchorRectLike {
  left: number
  top: number
  right: number
  bottom: number
  width: number
  height: number
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function defaultStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null
  } catch {
    return null
  }
}

export function isPersonalAnnotation(note: ReadingNote): boolean {
  return note.author === 'user'
}

export function normalizePersonalBubbleColor(value: unknown): PersonalBubbleColor {
  return typeof value === 'string' && (PERSONAL_BUBBLE_COLORS as readonly string[]).includes(value)
    ? value as PersonalBubbleColor
    : DEFAULT_PERSONAL_BUBBLE_COLOR
}

export function normalizePersonalBubbleOffset(value: unknown): PersonalBubbleOffset | null {
  if (!isRecord(value)) return null
  const { x, y } = value
  if (typeof x !== 'number' || !Number.isFinite(x) || typeof y !== 'number' || !Number.isFinite(y)) return null
  return { x, y }
}

export interface PersonalBubbleMeta {
  color: PersonalBubbleColor
  offset: PersonalBubbleOffset | null
}

/** Read optional bubble presentation from a record; old records default to green/automatic. */
export function personalBubbleMeta(note: ReadingNote | Record<string, unknown>): PersonalBubbleMeta {
  const record = note as Record<string, unknown>
  return {
    color: normalizePersonalBubbleColor(record.color),
    offset: normalizePersonalBubbleOffset(record.offset),
  }
}

/** Text shown on a personal annotation bubble / edited by the personal editor. */
export function personalBubbleText(note: ReadingNote): string {
  if (typeof note.editedAnswer === 'string') return note.editedAnswer
  if (typeof note.answer === 'string' && note.answer !== '') return note.answer
  if (typeof note.summary === 'string') return note.summary
  return ''
}

export function readReadingNotes(storageKey: string, storage: Storage | null = defaultStorage()): ReadingNote[] {
  if (storage === null) throw new Error('annotation storage is unavailable')
  return parseReadingNotes(JSON.parse(storage.getItem(storageKey) ?? '[]'))
}

export function writeReadingNotes(storageKey: string, notes: ReadingNote[], storage: Storage | null = defaultStorage()): void {
  if (storage === null) throw new Error('annotation storage is unavailable')
  storage.setItem(storageKey, JSON.stringify(notes))
}

function updatePersonalNote(
  storageKey: string,
  id: string,
  patch: (record: Record<string, unknown>) => Record<string, unknown>,
  storage: Storage | null = defaultStorage(),
): ReadingNote[] | null {
  const notes = readReadingNotes(storageKey, storage)
  const index = notes.findIndex(note => note.id === id && isPersonalAnnotation(note))
  if (index < 0) return null
  const next = notes.slice()
  next[index] = patch({ ...(notes[index] as unknown as Record<string, unknown>) }) as unknown as ReadingNote
  writeReadingNotes(storageKey, next, storage)
  return next
}

/** Persist a personal annotation's bubble color; missing/old color defaults to green. */
export function updatePersonalAnnotationColor(
  storageKey: string,
  id: string,
  color: PersonalBubbleColor,
  storage: Storage | null = defaultStorage(),
): ReadingNote[] | null {
  return updatePersonalNote(storageKey, id, record => ({
    ...record,
    color: normalizePersonalBubbleColor(color),
  }), storage)
}

/** Persist the bubble offset; null removes the override so the bubble returns to automatic anchoring. */
export function updatePersonalAnnotationOffset(
  storageKey: string,
  id: string,
  offset: PersonalBubbleOffset | null,
  storage: Storage | null = defaultStorage(),
): ReadingNote[] | null {
  return updatePersonalNote(storageKey, id, record => {
    const next = { ...record }
    const normalized = normalizePersonalBubbleOffset(offset)
    if (normalized === null) delete next.offset
    else next.offset = normalized
    return next
  }, storage)
}

/** Persist edited personal annotation text (`editedAnswer` keeps the old original answer untouched). */
export function updatePersonalAnnotationText(
  storageKey: string,
  id: string,
  text: string,
  storage: Storage | null = defaultStorage(),
): ReadingNote[] | null {
  if (typeof text !== 'string') return null
  return updatePersonalNote(storageKey, id, record => ({
    ...record,
    editedAnswer: text,
  }), storage)
}

/** Delete exactly one personal annotation and return a complete snapshot for single-item undo. */
export function deletePersonalAnnotation(
  storageKey: string,
  id: string,
  storage: Storage | null = defaultStorage(),
): { notes: ReadingNote[]; removed: DeletedPersonalAnnotation } | null {
  const notes = readReadingNotes(storageKey, storage)
  const index = notes.findIndex(note => note.id === id && isPersonalAnnotation(note))
  if (index < 0) return null
  const note = notes[index]!
  const next = [...notes.slice(0, index), ...notes.slice(index + 1)]
  writeReadingNotes(storageKey, next, storage)
  return { notes: next, removed: { id, index, storageKey, note } }
}

/** Undo a single delete by restoring the exact snapshot (including edited text/color/offset) at its old index. */
export function restorePersonalAnnotation(
  removed: DeletedPersonalAnnotation,
  storage: Storage | null = defaultStorage(),
): ReadingNote[] | null {
  const notes = readReadingNotes(removed.storageKey, storage)
  if (notes.some(note => note.id === removed.id)) return null
  const index = Math.max(0, Math.min(notes.length, removed.index))
  const next = [...notes.slice(0, index), removed.note, ...notes.slice(index)]
  writeReadingNotes(removed.storageKey, next, storage)
  return next
}

export function normalizeAnnotationVisibility(value: unknown): AnnotationVisibility {
  const record = isRecord(value) ? value : {}
  return {
    personal: typeof record.personal === 'boolean' ? record.personal : true,
    robot: typeof record.robot === 'boolean' ? record.robot : true,
  }
}

export function readAnnotationVisibility(storage: Storage | null = defaultStorage()): AnnotationVisibility {
  if (storage === null) return { personal: true, robot: true }
  try {
    return normalizeAnnotationVisibility(JSON.parse(storage.getItem(ANNOTATION_VISIBILITY_STORAGE_KEY) ?? 'null'))
  } catch {
    return { personal: true, robot: true }
  }
}

export function writeAnnotationVisibility(
  next: AnnotationVisibility,
  storage: Storage | null = defaultStorage(),
): AnnotationVisibility {
  const normalized = normalizeAnnotationVisibility(next)
  try {
    if (storage !== null) storage.setItem(ANNOTATION_VISIBILITY_STORAGE_KEY, JSON.stringify(normalized))
  } catch {
    // The in-memory value remains usable when persistence is unavailable.
  }
  if (typeof window !== 'undefined') {
    try {
      window.dispatchEvent(new CustomEvent<AnnotationVisibility>(ANNOTATION_VISIBILITY_EVENT, { detail: normalized }))
    } catch {
      // Non-browser test environments may not implement CustomEvent dispatch.
    }
  }
  return normalized
}

/** Reversible top-bar show/hide controls: personal and teacher marks separately, or both together. */
export function toggleAnnotationVisibility(
  kind: 'personal' | 'robot' | 'all',
  storage: Storage | null = defaultStorage(),
): AnnotationVisibility {
  const current = readAnnotationVisibility(storage)
  let next: AnnotationVisibility
  if (kind === 'personal') next = { ...current, personal: !current.personal }
  else if (kind === 'robot') next = { ...current, robot: !current.robot }
  else next = current.personal && current.robot
    ? { personal: false, robot: false }
    : { personal: true, robot: true }
  return writeAnnotationVisibility(next, storage)
}

export function subscribeAnnotationVisibility(
  listener: (visibility: AnnotationVisibility) => void,
  storage: Storage | null = defaultStorage(),
): () => void {
  if (typeof window === 'undefined') return () => {}
  const onLocal = (event: Event) => {
    if (event instanceof CustomEvent && isRecord(event.detail)) listener(normalizeAnnotationVisibility(event.detail))
    else listener(readAnnotationVisibility(storage))
  }
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === ANNOTATION_VISIBILITY_STORAGE_KEY) listener(readAnnotationVisibility(storage))
  }
  window.addEventListener(ANNOTATION_VISIBILITY_EVENT, onLocal)
  window.addEventListener('storage', onStorage)
  return () => {
    window.removeEventListener(ANNOTATION_VISIBILITY_EVENT, onLocal)
    window.removeEventListener('storage', onStorage)
  }
}

function makeDomRect(left: number, top: number, width: number, height: number): DOMRect {
  if (typeof DOMRect !== 'undefined') {
    try { return new DOMRect(left, top, width, height) } catch { /* fall through for minimal DOM stubs */ }
  }
  return {
    x: left, y: top, width, height,
    top, left, right: left + width, bottom: top + height,
    toJSON() { return { x: left, y: top, width, height, top, left, right: left + width, bottom: top + height } },
  } as DOMRect
}

/**
 * Anchor for a personal bubble: the union rectangle of the selection's last
 * line. The bubble component treats its right/top corner as the source point
 * for the saved CSS-pixel offset.
 */
export function lastLineAnchorFromRects(rects: ArrayLike<AnchorRectLike> | null | undefined): DOMRect | null {
  if (rects === null || rects === undefined) return null
  const valid: AnchorRectLike[] = []
  for (let index = 0; index < rects.length; index += 1) {
    const raw = rects[index]
    if (raw === undefined || raw === null) continue
    const left = raw.left
    const top = raw.top
    const right = raw.right
    const bottom = raw.bottom
    const width = raw.width
    const height = raw.height
    if (![left, top, right, bottom, width, height].every(value => typeof value === 'number' && Number.isFinite(value))) continue
    if (width <= 0 || height <= 0 || right <= left || bottom <= top) continue
    valid.push({ left, top, right, bottom, width, height })
  }
  if (valid.length === 0) return null
  const lastTop = Math.max(...valid.map(rect => rect.top))
  const lastLine = valid.filter(rect => Math.abs(rect.top - lastTop) <= 4)
  const left = Math.min(...lastLine.map(rect => rect.left))
  const right = Math.max(...lastLine.map(rect => rect.right))
  const top = Math.min(...lastLine.map(rect => rect.top))
  const bottom = Math.max(...lastLine.map(rect => rect.bottom))
  return makeDomRect(left, top, right - left, bottom - top)
}
