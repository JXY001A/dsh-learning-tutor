// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ANNOTATION_VISIBILITY_EVENT,
  ANNOTATION_VISIBILITY_STORAGE_KEY,
  DEFAULT_PERSONAL_BUBBLE_COLOR,
  PERSONAL_BUBBLE_COLORS,
  deletePersonalAnnotation,
  lastLineAnchorFromRects,
  normalizeAnnotationVisibility,
  normalizePersonalBubbleColor,
  normalizePersonalBubbleOffset,
  personalBubbleMeta,
  personalBubbleText,
  readAnnotationVisibility,
  readReadingNotes,
  restorePersonalAnnotation,
  subscribeAnnotationVisibility,
  toggleAnnotationVisibility,
  updatePersonalAnnotationColor,
  updatePersonalAnnotationOffset,
  updatePersonalAnnotationText,
  writeAnnotationVisibility,
} from '@/client/lib/personal-annotation-store'
import type { ReadingNote } from '@/client/lib/annotation'

const KEY = 'lr.notes.v1.' + JSON.stringify(['desktop', 'course-a', 'lesson-a'])
const OTHER_KEY = 'lr.notes.v1.' + JSON.stringify(['desktop', 'course-a', 'lesson-b'])

function note(overrides: Partial<ReadingNote> & Record<string, unknown> = {}): ReadingNote {
  return {
    id: 'note-a', quote: '原文选段', answer: '', editedAnswer: '我的理解', block: '原文选段', heading: '',
    folded: false, author: 'user', ...overrides,
  } as ReadingNote
}

beforeEach(() => localStorage.clear())
afterEach(() => { vi.restoreAllMocks(); localStorage.clear() })

describe('personal bubble storage metadata', () => {
  it('defaults old records to green/automatic and validates the contract palette and offsets', () => {
    expect(DEFAULT_PERSONAL_BUBBLE_COLOR).toBe('green')
    expect(PERSONAL_BUBBLE_COLORS).toEqual(['yellow', 'green', 'blue', 'purple', 'red'])
    for (const color of PERSONAL_BUBBLE_COLORS) expect(normalizePersonalBubbleColor(color)).toBe(color)
    expect(normalizePersonalBubbleColor('pink')).toBe('green')
    expect(normalizePersonalBubbleColor(undefined)).toBe('green')
    expect(normalizePersonalBubbleOffset({ x: 12.5, y: -8 })).toEqual({ x: 12.5, y: -8 })
    expect(normalizePersonalBubbleOffset({ x: 1, y: Number.NaN })).toBeNull()
    expect(normalizePersonalBubbleOffset('12,8')).toBeNull()
    expect(personalBubbleMeta(note())).toEqual({ color: 'green', offset: null })
    expect(personalBubbleMeta(note({ color: 'purple', offset: { x: 20, y: 30 } }))).toEqual({ color: 'purple', offset: { x: 20, y: 30 } })
    expect(personalBubbleMeta(note({ color: 'bogus', offset: { x: Infinity, y: 2 } }))).toEqual({ color: 'green', offset: null })
  })

  it('derives display text from editedAnswer, answer, summary or empty string', () => {
    expect(personalBubbleText(note({ editedAnswer: '改后内容', answer: '原回答' }))).toBe('改后内容')
    expect(personalBubbleText(note({ editedAnswer: undefined, answer: '原回答' }))).toBe('原回答')
    expect(personalBubbleText(note({ editedAnswer: undefined, answer: '', summary: '摘要' }))).toBe('摘要')
    expect(personalBubbleText(note({ editedAnswer: undefined, answer: '', summary: undefined }))).toBe('')
  })

  it('auto-saves color/offset/text while preserving legacy fields and unknown extra fields', () => {
    const legacy = note({ id: 'legacy', followUps: [{ id: 'fu1', question: 'q', answer: 'a', createdAt: '2026-01-01T00:00:00Z' }] })
    const robot: ReadingNote = { ...note({ id: 'robot' }), author: undefined }
    localStorage.setItem(KEY, JSON.stringify([{ ...legacy, customLegacyField: 'keep' }, robot]))
    expect(updatePersonalAnnotationColor(KEY, 'legacy', 'blue')).toHaveLength(2)
    const afterColor = JSON.parse(localStorage.getItem(KEY) ?? '[]') as Array<Record<string, unknown>>
    expect(afterColor[0]).toMatchObject({ id: 'legacy', color: 'blue', customLegacyField: 'keep', followUps: [{ id: 'fu1' }] })
    expect(afterColor[1].color).toBeUndefined()
    expect(updatePersonalAnnotationColor(KEY, 'robot', 'red')).toBeNull()
    expect(updatePersonalAnnotationOffset(KEY, 'legacy', { x: 18, y: 24 })).not.toBeNull()
    expect(updatePersonalAnnotationText(KEY, 'legacy', '新的理解')).not.toBeNull()
    expect(personalBubbleMeta(readReadingNotes(KEY)[0]!)).toEqual({ color: 'blue', offset: { x: 18, y: 24 } })
    expect(readReadingNotes(KEY)[0]).toMatchObject({ editedAnswer: '新的理解', customLegacyField: 'keep' })
    expect(updatePersonalAnnotationOffset(KEY, 'legacy', null)).not.toBeNull()
    const afterClear = JSON.parse(localStorage.getItem(KEY) ?? '[]') as Array<Record<string, unknown>>
    expect(afterClear[0].offset).toBeUndefined()
    expect(afterClear[0]).toMatchObject({ color: 'blue', editedAnswer: '新的理解', customLegacyField: 'keep' })
  })

  it('loads old records without color/offset and writes the default only when explicitly changed', () => {
    localStorage.setItem(KEY, JSON.stringify([note()]))
    const before = localStorage.getItem(KEY)
    expect(personalBubbleMeta(readReadingNotes(KEY)[0]!)).toEqual({ color: 'green', offset: null })
    expect(localStorage.getItem(KEY)).toBe(before)
    expect(updatePersonalAnnotationColor(KEY, 'note-a', 'green')).not.toBeNull()
    expect(JSON.parse(localStorage.getItem(KEY) ?? '[]')[0]).toMatchObject({ color: 'green' })
  })

  it('deletes one personal annotation with an exact undo snapshot, affecting no other record', () => {
    localStorage.setItem(KEY, JSON.stringify([
      note({ id: 'keep-1' }),
      note({ id: 'target', editedAnswer: '修改后的内容', color: 'purple', offset: { x: 9, y: 14 } }),
      note({ id: 'keep-2' }),
    ]))
    localStorage.setItem(OTHER_KEY, JSON.stringify([note({ id: 'other' })]))
    const otherBefore = localStorage.getItem(OTHER_KEY)
    const result = deletePersonalAnnotation(KEY, 'target')
    expect(result).not.toBeNull()
    expect(result!.removed).toMatchObject({ id: 'target', index: 1, storageKey: KEY })
    expect(readReadingNotes(KEY).map(item => item.id)).toEqual(['keep-1', 'keep-2'])
    expect(readReadingNotes(KEY).some(item => item.id === 'target')).toBe(false)
    expect(localStorage.getItem(OTHER_KEY)).toBe(otherBefore)
    expect(deletePersonalAnnotation(KEY, 'missing')).toBeNull()

    const restored = restorePersonalAnnotation(result!.removed)
    expect(restored?.map(item => item.id)).toEqual(['keep-1', 'target', 'keep-2'])
    const restoredRecord = readReadingNotes(KEY)[1]!
    expect(restoredRecord).toMatchObject({ id: 'target', editedAnswer: '修改后的内容', color: 'purple', offset: { x: 9, y: 14 } })
    // Undo is idempotent: restoring an already-present id does not duplicate it.
    expect(restorePersonalAnnotation(result!.removed)).toBeNull()
    expect(readReadingNotes(KEY)).toHaveLength(3)
  })

  it('does not allow deleting a non-personal annotation with the personal delete', () => {
    localStorage.setItem(KEY, JSON.stringify([{ ...note({ id: 'robot-note' }), author: undefined }]))
    expect(deletePersonalAnnotation(KEY, 'robot-note')).toBeNull()
    expect(readReadingNotes(KEY)).toHaveLength(1)
  })
})

describe('global annotation visibility preference', () => {
  it('defaults to both visible, toggles personal/robot/all reversibly, and survives invalid storage', () => {
    expect(readAnnotationVisibility()).toEqual({ personal: true, robot: true })
    localStorage.setItem(ANNOTATION_VISIBILITY_STORAGE_KEY, '{broken')
    expect(readAnnotationVisibility()).toEqual({ personal: true, robot: true })
    expect(normalizeAnnotationVisibility({ personal: false })).toEqual({ personal: false, robot: true })
    expect(writeAnnotationVisibility({ personal: false, robot: true })).toEqual({ personal: false, robot: true })
    expect(JSON.parse(localStorage.getItem(ANNOTATION_VISIBILITY_STORAGE_KEY) ?? 'null')).toEqual({ personal: false, robot: true })
    expect(toggleAnnotationVisibility('personal')).toEqual({ personal: true, robot: true })
    expect(toggleAnnotationVisibility('robot')).toEqual({ personal: true, robot: false })
    expect(toggleAnnotationVisibility('all')).toEqual({ personal: true, robot: true })
    expect(toggleAnnotationVisibility('all')).toEqual({ personal: false, robot: false })
    expect(toggleAnnotationVisibility('all')).toEqual({ personal: true, robot: true })
  })

  it('persists visibility without touching annotation or personal-note data', () => {
    localStorage.setItem(KEY, JSON.stringify([note({ color: 'blue', offset: { x: 5, y: 6 } })]))
    localStorage.setItem('host-notes-cache-key', '{"notes":[{"id":"p1"}]}')
    const notesBefore = localStorage.getItem(KEY)
    const hostBefore = localStorage.getItem('host-notes-cache-key')
    toggleAnnotationVisibility('personal')
    toggleAnnotationVisibility('robot')
    toggleAnnotationVisibility('all')
    toggleAnnotationVisibility('all')
    expect(localStorage.getItem(KEY)).toBe(notesBefore)
    expect(localStorage.getItem('host-notes-cache-key')).toBe(hostBefore)
  })

  it('notifies subscribers on local writes and cleans up listeners', () => {
    const seen: Array<{ personal: boolean; robot: boolean }> = []
    const off = subscribeAnnotationVisibility(value => seen.push(value))
    writeAnnotationVisibility({ personal: false, robot: true })
    window.dispatchEvent(new CustomEvent(ANNOTATION_VISIBILITY_EVENT, { detail: { personal: true, robot: false } }))
    off()
    writeAnnotationVisibility({ personal: false, robot: false })
    expect(seen).toEqual([{ personal: false, robot: true }, { personal: true, robot: false }])
  })
})

describe('last-line anchor calculation', () => {
  it('uses the union of the last text line and its right/top corner', () => {
    const rect = lastLineAnchorFromRects([
      { left: 10, top: 20, right: 180, bottom: 40, width: 170, height: 20 },
      { left: 10, top: 44, right: 90, bottom: 64, width: 80, height: 20 },
      { left: 90, top: 44, right: 150, bottom: 64, width: 60, height: 20 },
    ])
    expect(rect).not.toBeNull()
    expect(rect).toMatchObject({ left: 10, top: 44, right: 150, bottom: 64, width: 140, height: 20 })
  })

  it('handles multi-line code spans with slightly different line tops and ignores invalid rects', () => {
    const rect = lastLineAnchorFromRects([
      { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 },
      { left: 24, top: 100, right: 180, bottom: 118, width: 156, height: 18 },
      { left: 24, top: 122, right: 70, bottom: 140, width: 46, height: 18 },
      { left: 70, top: 122.5, right: 140, bottom: 140, width: 70, height: 18 },
    ])
    expect(rect).toMatchObject({ top: 122, right: 140, bottom: 140 })
  })

  it('returns null when there is no positive finite rect', () => {
    expect(lastLineAnchorFromRects([])).toBeNull()
    expect(lastLineAnchorFromRects(null)).toBeNull()
    expect(lastLineAnchorFromRects([{ left: 1, top: 1, right: 2, bottom: 2, width: Number.NaN, height: 1 }])).toBeNull()
  })
})
