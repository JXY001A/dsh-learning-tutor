// @vitest-environment jsdom
import { resolve } from 'node:path'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { LessonMarkdown } from '@/client/components/LessonMarkdown'
import { ReadingNotes, SaveReadingNote } from '@/client/components/ReadingNotes'
import { I18nProvider } from '@/client/i18n/context'
import { ZH } from '@/client/i18n/dictionaries'
import { readLibrary } from '../../src/host/library.js'
import type { Translate } from '@/client/types'
import type { TutorMessage } from '@/client/lib/tutor'
const t: Translate = (key, params) => (ZH[key as keyof typeof ZH] ?? key).replace(/\{(\w+)\}/g, (_, name: string) => String(params?.[name] ?? ''))
const fixture = resolve(process.cwd(), 'tests/fixtures/library')
beforeAll(() => { class ResizeObserverStub { observe() {} unobserve() {} disconnect() {} }; vi.stubGlobal('ResizeObserver', ResizeObserverStub); Element.prototype.scrollIntoView = vi.fn() })
beforeEach(() => localStorage.clear())
afterEach(() => { cleanup(); vi.unstubAllGlobals(); localStorage.clear() })
async function setup(message: TutorMessage) {
  const library = await readLibrary(fixture); const lesson = library.courses[0]!.lessons[0]!
  render(<I18nProvider t={t}><div className="lr-root"><article className="lr-article"><LessonMarkdown markdown={lesson.readme} idPrefix="note-test" /><ReadingNotes lesson={lesson} profile="prompt" /></article><SaveReadingNote lesson={lesson} message={message} /></div></I18nProvider>)
  return lesson
}
describe('tutor answer annotations after floating tutor popup', () => {
  it('allows saving a plain assistant answer that has no textbook citation and persists it as an answer-only note', async () => {
    const lesson = await setup({ key: 'a-plain', role: 'assistant', text: 'mean 是平均值：把所有数字相加，再除以数量。', summary: 'mean 是平均值。' })
    const saveButton = screen.getByRole('button', { name: /保存为标注/ })
    fireEvent.click(saveButton)
    expect(screen.getByRole('button', { name: '保存要点' })).toBeTruthy(); expect(screen.getByRole('button', { name: '保存全文' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '保存要点' }))
    await waitFor(() => expect(saveButton.textContent ?? '').toContain('已保存'))
    const key = 'lr.notes.v1.' + JSON.stringify(['prompt', lesson.courseId, lesson.id]); const saved = JSON.parse(localStorage.getItem(key) ?? '[]') as Array<Record<string, unknown>>
    expect(saved).toHaveLength(1); expect(saved[0]).toMatchObject({ answerOnly: true, quote: '', block: '', heading: '', answer: 'mean 是平均值：把所有数字相加，再除以数量。', summary: 'mean 是平均值。' })
    expect(screen.getByRole('button', { name: '查看标注 · mean 是平均值。' })).toBeTruthy()
  })
  it('keeps the existing textbook-anchored annotation path for answers that do have a readme selection', async () => {
    const library = await readLibrary(fixture); const lesson = library.courses[0]!.lessons[0]!; const quote = '出发，建立词表和形状为 (4, 3) 的向量矩阵 E。'
    const message: TutorMessage = { key: 'a-quote', role: 'assistant', text: '这句话在说明矩阵 E 的形状。', summary: '矩阵 E 的形状。', reference: { courseId: lesson.courseId, lessonId: lesson.id, source: 'readme', headingId: '', fileId: null, fileIndex: null, lineStart: 1, lineEnd: 1, selectionText: quote } }
    render(<I18nProvider t={t}><div className="lr-root"><article className="lr-article"><LessonMarkdown markdown={lesson.readme} idPrefix="note-test" /><ReadingNotes lesson={lesson} profile="prompt" /></article><SaveReadingNote lesson={lesson} message={message} /></div></I18nProvider>)
    const saveButton = screen.getByRole('button', { name: /保存为标注/ }); fireEvent.click(saveButton); fireEvent.click(screen.getByRole('button', { name: '保存全文' }))
    await waitFor(() => expect(saveButton.textContent ?? '').toContain('已保存'))
    const saved = JSON.parse(localStorage.getItem('lr.notes.v1.' + JSON.stringify(['prompt', lesson.courseId, lesson.id])) ?? '[]') as Array<Record<string, unknown>>
    expect(saved[0]).toMatchObject({ quote: message.reference!.selectionText, heading: message.reference!.headingId, answer: message.text }); expect(saved[0]?.answerOnly).toBeUndefined(); expect(quote.length).toBeGreaterThan(0)
  })
})
