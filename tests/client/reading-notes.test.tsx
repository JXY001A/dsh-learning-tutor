// @vitest-environment jsdom
import { resolve } from 'node:path'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { LessonMarkdown } from '@/client/components/LessonMarkdown'
import { ANNOTATE_SELECTION_EVENT, ReadingNotes, SaveReadingNote } from '@/client/components/ReadingNotes'
import { I18nProvider } from '@/client/i18n/context'
import { ZH } from '@/client/i18n/dictionaries'
import { TUTOR_CAT_BODY_PATH } from '@/client/components/TutorCatAvatar'
import { readLibrary } from '../../src/host/library.js'
import type { Translate } from '@/client/types'
import type { TutorMessage } from '@/client/lib/tutor'
const t: Translate = (key, params) => (ZH[key as keyof typeof ZH] ?? key).replace(/\{(\w+)\}/g, (_, name: string) => String(params?.[name] ?? ''))
vi.mock('@/client/components/PersonalBubbles', () => ({
  PersonalBubbles: (props: { items: Array<{ id: string; text: string }>; onAsk: (id: string) => void }) => (
    <div data-personal-bubbles={props.items.length}>
      {props.items.map(item => (
        <div key={item.id} data-personal-bubble={item.id}>
          <span>{item.text}</span>
          <button type="button" data-personal-ask="" onClick={() => props.onAsk(item.id)}>问猫</button>
        </div>
      ))}
    </div>
  ),
}))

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
    const pin = screen.getByRole('button', { name: '查看标注 · mean 是平均值。' })
    expect(pin).toBeTruthy(); fireEvent.click(pin)
    const arrow = document.querySelector<HTMLElement>('.lr-noteArrow'); expect(arrow?.getAttribute('aria-hidden')).toBe('true'); expect(arrow?.dataset.side).toMatch(/^(top|bottom)$/); expect(arrow?.style.left).toMatch(/px$/)
  })
  it('renders a manually added user annotation as a personal bubble instead of an inline card', async () => {
    const lesson = await setup({ key: 'robot-msg', role: 'assistant', text: '占位回答' })
    const quote = '出发，建立词表和形状为 (4, 3) 的向量矩阵 E。'; let result = ''
    const marker = document.querySelector('[data-reading-notes]') as HTMLElement
    const handled = marker.dispatchEvent(new CustomEvent(ANNOTATE_SELECTION_EVENT, { cancelable: true, detail: { text: quote, heading: '', done: (message: string) => { result = message } } }))
    expect(handled).toBe(true); expect(result).toContain('已标注')
    const bubble = await waitFor(() => {
      const node = document.querySelector<HTMLElement>('[data-personal-bubble]')
      if (node === null) throw new Error('personal bubble missing')
      return node
    })
    expect(bubble.getAttribute('data-personal-bubble')).toBeTruthy()
    expect(document.querySelector('.lr-inlineNote')).toBeNull()
    expect(document.querySelector('.lr-inlineNotes')).toBeNull()
    expect(document.querySelector('.lr-notePin')).toBeNull()
    expect(document.querySelector('.lr-notePopup')).toBeNull()
    const key = 'lr.notes.v1.' + JSON.stringify(['prompt', lesson.courseId, lesson.id]); const saved = JSON.parse(localStorage.getItem(key) ?? '[]') as Array<Record<string, unknown>>
    expect(saved).toHaveLength(1); expect(saved[0]).toMatchObject({ author: 'user', quote, answer: '', heading: '', folded: false })
  })
  it('keeps robot-authored annotations on the robot badge style', async () => {
    await setup({key:'plain-robot',role:'assistant',text:'mean 是平均值。'}); fireEvent.click(screen.getByRole('button',{name:/保存为标注/})); fireEvent.click(screen.getByRole('button',{name:'保存全文'}))
    await waitFor(()=>expect(document.querySelector('.lr-notePin[data-author=robot] .lr-noteBadgeRobot')).toBeTruthy())
    expect(document.querySelector('.lr-notePin .lr-noteBadgeUser')).toBeNull()
    const robotBadge=document.querySelector('.lr-notePin[data-author=robot] .lr-noteBadgeRobot')
    expect(robotBadge?.getAttribute('viewBox')).toBe('0 0 64 64')
    expect(robotBadge?.querySelector('path')?.getAttribute('d')).toBe(TUTOR_CAT_BODY_PATH)
  })
  it('anchors an answer to a multi-line code-block quote after selection whitespace normalization', async () => {
    const library = await readLibrary(fixture); const lesson = library.courses[0]!.lessons.find(item => item.id === 'lookup')!
    const normalizedQuote = 'def lookup(E, ids):\nreturn E[ids]'
    const rawBlock = 'def lookup(E, ids):\n    return E[ids]'
    const message: TutorMessage = {
      key: 'a-code', role: 'assistant', text: '这段代码按 ID 取向量。', summary: '按 ID 取向量。',
      reference: { courseId: lesson.courseId, lessonId: lesson.id, source: 'readme', headingId: '', fileId: null, fileIndex: null, lineStart: null, lineEnd: null, selectionText: normalizedQuote },
    }
    render(<I18nProvider t={t}><div className="lr-root"><article className="lr-article"><LessonMarkdown markdown={lesson.readme} idPrefix="note-test" /><ReadingNotes lesson={lesson} profile="prompt" /></article><SaveReadingNote lesson={lesson} message={message} /></div></I18nProvider>)
    const saveButton = screen.getByRole('button', { name: /保存为标注/ }); fireEvent.click(saveButton); fireEvent.click(screen.getByRole('button', { name: '保存全文' }))
    await waitFor(() => expect(saveButton.textContent ?? '').toContain('已保存'))
    const saved = JSON.parse(localStorage.getItem('lr.notes.v1.' + JSON.stringify(['prompt', lesson.courseId, lesson.id])) ?? '[]') as Array<Record<string, unknown>>
    expect(saved).toHaveLength(1)
    expect(saved[0]).toMatchObject({ quote: normalizedQuote, block: rawBlock, answer: message.text })
    expect(saved[0]?.answerOnly).toBeUndefined()
    expect(document.querySelector('.lr-notePin')).toBeTruthy()
  })

  it('disambiguates a short repeated code token by its selected code line', async () => {
    const library = await readLibrary(fixture); const lesson = library.courses[0]!.lessons.find(item => item.id === 'lookup')!
    const message: TutorMessage = {
      key: 'a-code-token', role: 'assistant', text: '这里把 E 按 ids 取出对应行。', summary: '取出 E 的行。',
      reference: { courseId: lesson.courseId, lessonId: lesson.id, source: 'readme', headingId: '', fileId: null, fileIndex: null, lineStart: 2, lineEnd: 2, selectionText: 'E' },
    }
    render(<I18nProvider t={t}><div className="lr-root"><article className="lr-article"><LessonMarkdown markdown={lesson.readme} idPrefix="note-test" /><ReadingNotes lesson={lesson} profile="prompt" /></article><SaveReadingNote lesson={lesson} message={message} /></div></I18nProvider>)
    const saveButton = screen.getByRole('button', { name: /保存为标注/ }); fireEvent.click(saveButton); fireEvent.click(screen.getByRole('button', { name: '保存全文' }))
    await waitFor(() => expect(saveButton.textContent ?? '').toContain('已保存'))
    const saved = JSON.parse(localStorage.getItem('lr.notes.v1.' + JSON.stringify(['prompt', lesson.courseId, lesson.id])) ?? '[]') as Array<Record<string, unknown>>
    expect(saved).toHaveLength(1)
    expect(saved[0]).toMatchObject({ quote: 'E', block: 'def lookup(E, ids):\n    return E[ids]', lineStart: 2, lineEnd: 2, answer: message.text })
    expect(saved[0]?.answerOnly).toBeUndefined()
    expect(document.querySelector('.lr-notePin')).toBeTruthy()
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
