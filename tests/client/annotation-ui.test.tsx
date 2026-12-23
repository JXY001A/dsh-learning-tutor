// @vitest-environment jsdom
import { resolve } from 'node:path'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppendReadingNote, ReadingNotes, type AppendNoteResult } from '@/client/components/ReadingNotes'
import { LessonMarkdown } from '@/client/components/LessonMarkdown'
import { I18nProvider } from '@/client/i18n/context'
import { ZH } from '@/client/i18n/dictionaries'
import { annotationStorageKey, parseReadingNotes, type AnnotationAskRequest, type ReadingNote } from '@/client/lib/annotation'
import { NOTES_MUTATE_ROUTE } from '@/shared/constants'
import type { Translate } from '@/client/types'
import type { TutorMessage } from '@/client/lib/tutor'
import type { NoteCreateInput, PersonalNote } from '@/shared/types'
import { readLibrary } from '../../src/host/library.js'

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
const t: Translate = (key, params) => (ZH[key as keyof typeof ZH] ?? key).replace(/\{(\w+)\}/g, (_, name: string) => String(params?.[name] ?? ''))
const profile = 'prompt'
const quote = '词表把每个词映射成一个整数 ID；矩阵 E 的每一行就是这个词的向量，行号从 0 开始。'
const answer = '这是助教回答。\n\n第二段说明：先看 dw 的符号，再走一小步。\n\n```python\nw = w - lr * dw\n```'

beforeAll(() => {
  class ResizeObserverStub { observe() {} unobserve() {} disconnect() {} }
  vi.stubGlobal('ResizeObserver', ResizeObserverStub)
  Element.prototype.scrollIntoView = vi.fn()
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }) as unknown as typeof window.matchMedia
})
beforeEach(() => localStorage.clear())
afterEach(() => { cleanup(); vi.unstubAllGlobals(); localStorage.clear() })

function storedNote(overrides: Partial<ReadingNote> = {}): ReadingNote {
  return {
    id: 'ann-1', quote, answer, block: quote, heading: '', folded: false, author: 'robot', ...overrides,
  }
}

function seed(key: string, notes: ReadingNote[]) {
  localStorage.setItem(key, JSON.stringify(notes))
}

function messageFor(reference: TutorMessage['reference'], overrides: Partial<TutorMessage> = {}): TutorMessage {
  return {
    key: 'a-1', role: 'assistant', text: '补充回答：先看 dw 的符号决定方向。', summary: '要点：先看符号。', question: '为什么先看 dw 的符号？',
    reference, requestId: 'tutor-req-1', ...overrides,
  }
}

function mockNotesApi(options: { update404?: boolean; createFails?: boolean } = {}) {
  let notes: PersonalNote[] = []
  let counter = 0
  let update404 = options.update404 === true
  let createFails = options.createFails === true
  const calls: Array<Record<string, unknown>> = []
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (!url.endsWith(NOTES_MUTATE_ROUTE) || init.method !== 'POST') throw new Error('unexpected fetch ' + url)
    const body = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>
    calls.push(body)
    if (body.action === 'create') {
      if (createFails) return { ok: false, status: 404, json: async () => ({ code: 'visual-route-missing', message: 'notes route missing' }) }
      counter += 1
      const note: PersonalNote = {
        schemaVersion: 1, id: 'note-' + String(counter).padStart(16, '0'), title: String(body.title), body: String(body.body ?? ''),
        createdAt: '2026-12-22T12:00:00.000Z', updatedAt: '2026-12-22T12:00:00.000Z', revision: 0,
        ...(typeof body.courseId === 'string' ? { courseId: body.courseId } : {}),
        ...(typeof body.lessonId === 'string' ? { lessonId: body.lessonId } : {}),
        ...(typeof body.source === 'object' && body.source !== null ? { source: body.source as PersonalNote['source'] } : {}),
      }
      notes = [note, ...notes]
      return { ok: true, status: 200, json: async () => ({ note }) }
    }
    if (body.action === 'update') {
      const existing = notes.find(note => note.id === body.id)
      if (existing === undefined || update404) return { ok: false, status: 404, json: async () => ({ code: 'note-not-found', message: 'note does not exist' }) }
      if (existing.revision !== body.expectedRevision) return { ok: false, status: 409, json: async () => ({ code: 'revision-conflict' }) }
      const updated: PersonalNote = {
        ...existing, title: typeof body.title === 'string' ? body.title : existing.title,
        body: typeof body.body === 'string' ? body.body : existing.body, revision: existing.revision + 1,
        updatedAt: '2026-12-22T12:05:00.000Z',
      }
      notes = [updated, ...notes.filter(note => note.id !== existing.id)]
      return { ok: true, status: 200, json: async () => ({ note: updated }) }
    }
    throw new Error('unexpected note action ' + String(body.action))
  }))
  return { calls, current: () => notes, setUpdate404: (value: boolean) => { update404 = value }, setCreateFails: (value: boolean) => { createFails = value } }
}

async function setup(options: { notes?: ReadingNote[]; message?: TutorMessage | null; handlers?: { onFollowUp?: (request: AnnotationAskRequest) => boolean | void; onIntent?: (request: AnnotationAskRequest & { intent: 'explain' | 'example' }) => boolean | void } } = {}) {
  const library = await readLibrary(fixture)
  const lesson = library.courses[0]!.lessons[0]!
  const key = annotationStorageKey(profile, lesson.courseId, lesson.id)
  seed(key, options.notes ?? [storedNote()])
  const onFollowUp = options.handlers?.onFollowUp ?? vi.fn(() => true)
  const onIntent = options.handlers?.onIntent ?? vi.fn(() => true)
  render(
    <I18nProvider t={t}>
      <div className="lr-root">
        <article className="lr-article">
          <LessonMarkdown markdown={lesson.readme} idPrefix="note-test" />
          <ReadingNotes lesson={lesson} profile={profile} courseTitle={library.courses[0]!.title} onFollowUp={onFollowUp} onIntent={onIntent} />
        </article>
        {options.message === null ? null : <AppendReadingNote lesson={lesson} message={options.message ?? messageFor({ courseId: lesson.courseId, lessonId: lesson.id, source: 'readme', headingId: '', fileId: null, fileIndex: null, lineStart: null, lineEnd: null, selectionText: quote, annotationId: 'ann-1', selectedText: '先看 dw 的符号' })} />}
      </div>
    </I18nProvider>,
  )
  return { lesson, key, onFollowUp, onIntent }
}

function selectTextIn(root: Element, needle: string): Range {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.parentElement?.closest('.katex-mathml')) continue
    const index = node.textContent?.indexOf(needle) ?? -1
    if (index < 0) continue
    const range = document.createRange()
    range.setStart(node, index); range.setEnd(node, index + needle.length)
    const selection = window.getSelection()
    if (selection === null) throw new Error('selection unavailable')
    selection.removeAllRanges(); selection.addRange(range)
    return range
  }
  throw new Error('text not found: ' + needle)
}

async function openPin() {
  const pin = await waitFor(() => {
    const found = document.querySelector<HTMLButtonElement>('.lr-notePin')
    if (found === null) throw new Error('pin missing')
    return found
  })
  fireEvent.click(pin)
  return document.querySelector<HTMLElement>('.lr-notePopup') as HTMLElement
}

describe('annotation card follow-up entry and compact selection toolbar', () => {
  it('keeps the warm card and shows one compact toolbar for selections inside', async () => {
    const marks = new Map<string, Set<Range>>()
    vi.stubGlobal('CSS', Object.assign(Object.create(null), { highlights: marks }))
    vi.stubGlobal('Highlight', class extends Set<Range> { priority = 0 })
    const { onFollowUp, onIntent } = await setup({ message: null })
    const popup = await openPin()
    expect(popup.className).toContain('lr-notePopup')
    expect(within(popup).queryByRole('button', { name: /继续追问/, hidden: true })).toBeNull()

    const body = popup.querySelector('.lr-noteAnswer') as HTMLElement
    selectTextIn(body, '先看 dw 的符号')
    document.dispatchEvent(new Event('selectionchange'))
    const toolbar = await waitFor(() => {
      const found = document.querySelector<HTMLElement>('.lr-noteSelectionBar')
      if (found === null) throw new Error('annotation toolbar missing')
      return found
    })
    expect(within(toolbar).getAllByRole('button', { hidden: true }).map(button => button.textContent?.trim())).toEqual(['追问', '解释', '举例', '复制'])
    expect(screen.queryByRole('button', { name: t('ask.label') })).toBeNull()
    expect(toolbar.getAttribute('popover')).toBe('manual')
    expect(toolbar.style.left).toMatch(/px$/)
    expect(toolbar.style.top).toMatch(/px$/)

    fireEvent.click(within(toolbar).getByRole('button', { name: '解释', hidden: true }))
    expect((onIntent as ReturnType<typeof vi.fn>)).toHaveBeenCalledTimes(1)
    expect((onIntent as ReturnType<typeof vi.fn>).mock.calls[0]![0]).toMatchObject({ intent: 'explain', text: '先看 dw 的符号', note: { id: 'ann-1' } })

    selectTextIn(body, '先看 dw 的符号')
    document.dispatchEvent(new Event('selectionchange'))
    const second = await waitFor(() => {
      const found = document.querySelector<HTMLElement>('.lr-noteSelectionBar')
      if (found === null) throw new Error('annotation toolbar missing again')
      return found
    })
    fireEvent.click(within(second).getByRole('button', { name: '追问', hidden: true }))
    expect((onFollowUp as ReturnType<typeof vi.fn>)).toHaveBeenCalledTimes(1)
    expect((onFollowUp as ReturnType<typeof vi.fn>).mock.calls[0]![0]).toMatchObject({ text: '先看 dw 的符号', note: { id: 'ann-1' } })
    expect([...(marks.get('lr-note-pick') ?? [])][0]?.toString()).toBe('先看 dw 的符号')
    window.dispatchEvent(new Event('lr:annotation-highlight-clear'))
    expect(marks.has('lr-note-pick')).toBe(false)

    selectTextIn(body, '先看 dw 的符号')
    document.dispatchEvent(new Event('selectionchange'))
    const third = await waitFor(() => {
      const found = document.querySelector<HTMLElement>('.lr-noteSelectionBar')
      if (found === null) throw new Error('annotation toolbar missing for example')
      return found
    })
    fireEvent.click(within(third).getByRole('button', { name: '举例', hidden: true }))
    expect((onIntent as ReturnType<typeof vi.fn>).mock.calls[1]![0]).toMatchObject({ intent: 'example', text: '先看 dw 的符号' })
  })

  it('copies the selected annotation text from the compact toolbar', async () => {
    document.execCommand = vi.fn(() => true)
    await setup({ message: null })
    const popup = await openPin()
    selectTextIn(popup.querySelector('.lr-noteAnswer') as HTMLElement, '先看 dw 的符号')
    document.dispatchEvent(new Event('selectionchange'))
    const toolbar = await waitFor(() => {
      const found = document.querySelector<HTMLElement>('.lr-noteSelectionBar')
      if (found === null) throw new Error('toolbar missing')
      return found
    })
    fireEvent.click(within(toolbar).getByRole('button', { name: '复制', hidden: true }))
    await waitFor(() => expect(within(document.querySelector('.lr-noteSelectionBar') as HTMLElement).getByRole('button', { name: /已复制/, hidden: true })).toBeTruthy())
  })

  it('scrolls long annotation content with the wheel even when an ancestor tries to block it', async () => {
    await setup({ message: null })
    const popup = await openPin()
    const pane = popup.querySelector<HTMLElement>('.lr-noteScroll') as HTMLElement
    Object.defineProperty(pane, 'scrollHeight', { configurable: true, value: 700 })
    Object.defineProperty(pane, 'clientHeight', { configurable: true, value: 300 })
    pane.scrollTop = 0
    const ancestor = vi.fn((event: Event) => { event.preventDefault() })
    document.addEventListener('wheel', ancestor)
    const first = new WheelEvent('wheel', { deltaY: 120, bubbles: true, cancelable: true })
    popup.dispatchEvent(first)
    expect(pane.scrollTop).toBe(120)
    expect(first.defaultPrevented).toBe(true)
    expect(ancestor).not.toHaveBeenCalled()
    const lines = new WheelEvent('wheel', { deltaY: 3, deltaMode: 1, bubbles: true, cancelable: true })
    popup.dispatchEvent(lines)
    expect(pane.scrollTop).toBe(168)
    const huge = new WheelEvent('wheel', { deltaY: 5000, bubbles: true, cancelable: true })
    popup.dispatchEvent(huge)
    expect(pane.scrollTop).toBe(400)
    const up = new WheelEvent('wheel', { deltaY: -80, bubbles: true, cancelable: true })
    popup.dispatchEvent(up)
    expect(pane.scrollTop).toBe(320)
    document.removeEventListener('wheel', ancestor)
  })

  it('renders old annotation records without follow-ups and keeps edit/delete working', async () => {
    const { key } = await setup({ message: null, notes: [storedNote()] })
    const popup = await openPin()
    expect(popup.querySelector('.lr-noteFollowups')).toBeNull()
    fireEvent.click(within(popup).getByRole('button', { name: '编辑标注', hidden: true }))
    await waitFor(() => expect(popup.querySelector('textarea')).toBeTruthy())
    expect(popup.querySelector('.lr-noteEditBadge')?.textContent).toBe('编辑中')
    const textarea = popup.querySelector('textarea') as HTMLTextAreaElement
    fireEvent.change(textarea, { target: { value: '我补写的理解' } })
    fireEvent.click(within(popup).getByRole('button', { name: '保存', hidden: true }))
    await waitFor(() => expect(parseReadingNotes(JSON.parse(localStorage.getItem(key) ?? '[]'))[0]).toMatchObject({ editedAnswer: '我补写的理解' }))
  })
})

describe('user-authored annotations render through PersonalBubbles', () => {
  it('renders user notes as personal bubbles instead of inline cards, pins or popups', async () => {
    const content = '我的理解：先把两个变量分别求导，再按乘积法则相加。\n\n第二段补充：只对其中一个变量求导时，另一个当作常数。'
    await setup({ message: null, notes: [storedNote({ id: 'user-1', author: 'user', answer: '', editedAnswer: content })] })
    await waitFor(() => expect(document.querySelector('[data-personal-bubble="user-1"]')).not.toBeNull())
    expect(document.querySelector('.lr-inlineNote')).toBeNull()
    expect(document.querySelector('.lr-inlineNotes')).toBeNull()
    expect(document.querySelector('.lr-notePin')).toBeNull()
    expect(document.querySelector('.lr-notePopup')).toBeNull()
  })

  it('keeps robot annotations in the popup while a user note on the same passage renders as a personal bubble', async () => {
    const userContent = '我的补充理解：这里要看每一项的导数。'
    const robotNote = storedNote({ answer: '助教解释：乘积法则需要两项相加。' })
    const userNote = storedNote({ id: 'user-1', author: 'user', answer: '', editedAnswer: userContent })
    await setup({ message: null, notes: [robotNote, userNote] })
    await waitFor(() => expect(document.querySelector('[data-personal-bubble="user-1"]')).not.toBeNull())
    expect(document.querySelector('.lr-inlineNote')).toBeNull()
    const pin = document.querySelector<HTMLButtonElement>('.lr-notePin[data-author=robot]')
    expect(pin).not.toBeNull()
    expect(document.querySelector('.lr-notePin[data-author=user]')).toBeNull()
    fireEvent.click(pin!)
    const popup = document.querySelector<HTMLElement>('.lr-notePopup') as HTMLElement
    expect(popup.getAttribute('aria-label')).toBe('助教标注')
    expect(within(popup).queryByRole('button', { name: /继续追问/, hidden: true })).toBeNull()
    expect(popup.textContent).toContain('助教解释：乘积法则需要两项相加。')
    expect(popup.textContent).not.toContain(userContent)
  })

  it('keeps legacy user annotation metadata intact while rendering through PersonalBubbles', async () => {
    const { key } = await setup({ message: null, notes: [storedNote({ id: 'user-1', author: 'user', answer: '', editedAnswer: '最初的理解', color: 'blue', offset: { x: 4, y: 6 } } as Partial<ReadingNote>)] })
    await waitFor(() => expect(document.querySelector('[data-personal-bubble="user-1"]')).not.toBeNull())
    expect(document.querySelector('.lr-inlineNote')).toBeNull()
    const raw = JSON.parse(localStorage.getItem(key) ?? '[]')[0] as Record<string, unknown>
    expect(raw).toMatchObject({ id: 'user-1', author: 'user', editedAnswer: '最初的理解', color: 'blue', offset: { x: 4, y: 6 } })
  })
})

describe('explicit append to the original annotation and personal-note sync failures', () => {
  it('appends once, persists the Q&A thread, syncs the existing personal-notes API and dedupes repeats', async () => {
    const api = mockNotesApi()
    const { key, lesson } = await setup({ message: messageFor({ courseId: 'embedding-lookup', lessonId: 'vocabulary', source: 'readme', headingId: '', fileId: null, fileIndex: null, lineStart: null, lineEnd: null, selectionText: quote, annotationId: 'ann-1', selectedText: '先看 dw 的符号' }) })
    const button = screen.getByRole('button', { name: '追加到标注' })
    fireEvent.click(button)
    expect(await screen.findByText('已追加到标注 ✓')).toBeTruthy()
    expect(button.textContent).toContain('已追加到标注 ✓')
    expect(document.querySelector('.lr-appendNoteStatus')).toBeNull()
    await waitFor(() => expect(api.calls.filter(call => call.action === 'create')).toHaveLength(1))
    const saved = parseReadingNotes(JSON.parse(localStorage.getItem(key) ?? '[]'))
    expect(saved[0]?.followUps).toHaveLength(1)
    expect(saved[0]?.followUps?.[0]).toMatchObject({ question: '为什么先看 dw 的符号？', answer: '补充回答：先看 dw 的符号决定方向。', selectedText: '先看 dw 的符号', requestId: 'tutor-req-1', noteSynced: true })
    expect(saved[0]?.personalNote).toMatchObject({ noteId: 'note-0000000000000001', revision: 0 })
    expect(saved[0]?.syncError).toBeUndefined()
    const createBody = api.calls[0] as unknown as NoteCreateInput
    expect(createBody).toMatchObject({ courseId: lesson.courseId, lessonId: lesson.id, title: quote })
    expect(createBody.body).toContain('## 补充问答')
    expect(createBody.body).toContain('补充回答：先看 dw 的符号决定方向。')

    fireEvent.click(button)
    expect(await screen.findByText('已在标注中 ✓')).toBeTruthy()
    expect(button.textContent).toContain('已在标注中 ✓')
    expect(parseReadingNotes(JSON.parse(localStorage.getItem(key) ?? '[]'))[0]?.followUps).toHaveLength(1)
    expect(api.calls).toHaveLength(1)

    const popup = await openPin()
    const scroll = popup.querySelector<HTMLElement>('.lr-noteScroll') as HTMLElement
    const followToggle = within(popup).getByRole('button', { name: /补充回答 · 1/, hidden: true })
    expect(followToggle.getAttribute('aria-expanded')).toBe('false')
    expect(within(scroll).queryByText('补充回答：先看 dw 的符号决定方向。')).toBeNull()
    fireEvent.click(followToggle)
    expect(within(scroll).getByText('补充回答：先看 dw 的符号决定方向。')).toBeTruthy()
    expect(within(popup).queryByRole('button', { name: /继续追问/, hidden: true })).toBeNull()
  })

  it('keeps follow-up blocks expanded under the body and deletes only the selected follow-up', async () => {
    const seeded = storedNote({ followUps: [
      { id: 'fu-1', question: '第一个问题', answer: '第一条补充回答', createdAt: '2026-12-22T00:00:00.000Z' },
      { id: 'fu-2', question: '第二个问题', answer: '第二条补充回答', createdAt: '2026-12-22T00:01:00.000Z' },
    ] })
    const { key } = await setup({ message: null, notes: [seeded] })
    const popup = await openPin()
    const scroll = popup.querySelector<HTMLElement>('.lr-noteScroll') as HTMLElement
    expect(scroll.contains(popup.querySelector('.lr-noteFollowups'))).toBe(true)
    fireEvent.click(within(popup).getByRole('button', { name: /补充回答 · 2/, hidden: true }))
    expect(within(popup).queryByText('补充问答 1', { exact: true })).toBeNull()
    expect(within(popup).getByText('第一条补充回答')).toBeTruthy()
    expect(within(popup).getByText('第二条补充回答')).toBeTruthy()
    fireEvent.click(within(popup).getByRole('button', { name: '编辑第 1 条补充回答', hidden: true }))
    fireEvent.change(within(popup).getByRole('textbox', { name: '追问内容', hidden: true }), { target: { value: '修改后的追问' } })
    fireEvent.change(within(popup).getByRole('textbox', { name: '补充回答', hidden: true }), { target: { value: '修改后的补充回答' } })
    fireEvent.click(within(popup).getByRole('button', { name: '保存', hidden: true }))
    await waitFor(() => expect(parseReadingNotes(JSON.parse(localStorage.getItem(key) ?? '[]'))[0]?.followUps?.[0]).toMatchObject({ question: '修改后的追问', answer: '修改后的补充回答' }))
    expect(within(popup).getByText('修改后的补充回答')).toBeTruthy()
    fireEvent.click(within(popup).getByRole('button', { name: '删除第 1 条补充回答', hidden: true }))
    await waitFor(() => expect(parseReadingNotes(JSON.parse(localStorage.getItem(key) ?? '[]'))[0]?.followUps).toHaveLength(1))
    const remaining = parseReadingNotes(JSON.parse(localStorage.getItem(key) ?? '[]'))[0]
    expect(remaining?.id).toBe('ann-1')
    expect(remaining?.followUps?.[0]?.id).toBe('fu-2')
    expect(within(popup).queryByText('修改后的补充回答')).toBeNull()
    expect(within(popup).getByText('第二条补充回答')).toBeTruthy()
  })

  it('uses a plain text fold toggle without border or background inside the scroll content area', async () => {
    const seeded = storedNote({ summary: '这是简要回答。', answer: '这是完整回答。' })
    await setup({ message: null, notes: [seeded] })
    const popup = await openPin()
    const scroll = popup.querySelector<HTMLElement>('.lr-noteScroll') as HTMLElement
    const toggle = within(popup).getByRole('button', { name: '展开全文', hidden: true })
    expect(scroll.contains(toggle)).toBe(true)
    expect(toggle.textContent?.trim()).toBe('展开全文')
    fireEvent.click(toggle)
    const collapse = within(popup).getByRole('button', { name: '收起全文', hidden: true })
    expect(collapse.textContent?.trim()).toBe('收起全文')
    expect(within(popup).getByText('这是完整回答。')).toBeTruthy()
  })

  it('does not truncate a long follow-up label in the annotation card', async () => {
    const longLabel = '这是一段非常长的追问选段标题，用来确认补充回答区域不会把它截断成省略号'
    const seeded = storedNote({ followUps: [
      { id: 'fu-long', question: '为什么？', answer: '因为这样更容易定位。', selectedText: longLabel, createdAt: '2026-12-22T00:00:00.000Z' },
    ] })
    await setup({ message: null, notes: [seeded] })
    const popup = await openPin()
    fireEvent.click(within(popup).getByRole('button', { name: /补充回答 · 1/, hidden: true }))
    const meta = within(popup).getByText('追问 · ' + longLabel)
    expect(meta.textContent).toBe('追问 · ' + longLabel)
    expect(meta.textContent).not.toContain('…')
  })

  it('keeps content and shows an explicit 404 failure instead of fake success, then retries safely', async () => {
    const api = mockNotesApi({ update404: true })
    const seeded = storedNote({
      followUps: [{ id: 'fu-old-1', question: '旧问题', answer: '旧回答', createdAt: '2026-12-22T00:00:00.000Z', noteSynced: true }],
      personalNote: { noteId: 'note-aaaaaaaaaaaaaaaa', revision: 2 },
    })
    const { key } = await setup({ notes: [seeded] })
    fireEvent.click(screen.getByRole('button', { name: '追加到标注' }))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('HTTP 404')
    expect(alert.textContent).not.toContain('已追加到标注')
    expect(screen.queryByText('已追加到标注 ✓')).toBeNull()
    const saved = parseReadingNotes(JSON.parse(localStorage.getItem(key) ?? '[]'))
    expect(saved[0]?.followUps).toHaveLength(2)
    expect(saved[0]?.followUps?.[1]).toMatchObject({ question: '为什么先看 dw 的符号？' })
    expect(saved[0]?.followUps?.[1]?.noteSynced).not.toBe(true)
    expect(saved[0]?.syncError).toContain('HTTP 404')
    expect(saved[0]?.syncError).toContain('保留')
    expect(saved[0]?.personalNote).toMatchObject({ noteId: 'note-aaaaaaaaaaaaaaaa', missing: true })
    expect(api.calls.filter(call => call.action === 'update')).toHaveLength(1)

    const popup = await openPin()
    expect(within(popup).getByRole('alert', { hidden: true }).textContent).toContain('HTTP 404')
    api.setUpdate404(false)
    fireEvent.click(within(popup).getByRole('button', { name: '重试同步', hidden: true }))
    await waitFor(() => expect(parseReadingNotes(JSON.parse(localStorage.getItem(key) ?? '[]'))[0]?.syncError).toBeUndefined())
    const retried = parseReadingNotes(JSON.parse(localStorage.getItem(key) ?? '[]'))
    expect(retried[0]?.followUps?.every(item => item.noteSynced === true)).toBe(true)
    expect(retried[0]?.personalNote).toMatchObject({ noteId: 'note-0000000000000001', revision: 0 })
    expect(api.calls.filter(call => call.action === 'create')).toHaveLength(1)
  })

  it('keeps the follow-up locally and shows an explicit 404 when creating the companion note fails', async () => {
    const api = mockNotesApi({ createFails: true })
    const { key } = await setup({ message: messageFor({ courseId: 'embedding-lookup', lessonId: 'vocabulary', source: 'readme', headingId: '', fileId: null, fileIndex: null, lineStart: null, lineEnd: null, selectionText: quote, annotationId: 'ann-1', selectedText: '先看 dw 的符号' }, { key: 'a-create404', requestId: 'tutor-req-create404' }) })
    fireEvent.click(screen.getByRole('button', { name: '追加到标注' }))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('HTTP 404')
    expect(alert.textContent).toContain('保留')
    expect(screen.queryByText('已追加到标注 ✓')).toBeNull()
    const saved = parseReadingNotes(JSON.parse(localStorage.getItem(key) ?? '[]'))
    expect(saved[0]?.followUps).toHaveLength(1)
    expect(saved[0]?.followUps?.[0]).toMatchObject({ question: '为什么先看 dw 的符号？', answer: '补充回答：先看 dw 的符号决定方向。' })
    expect(saved[0]?.syncError).toContain('HTTP 404')
    expect(saved[0]?.personalNote).toBeUndefined()
    expect(api.calls.filter(call => call.action === 'create')).toHaveLength(1)
  })

  it('refuses wrong-lesson or wrong-annotation binds and keeps the answer outside the store', async () => {
    const api = mockNotesApi()
    const { key } = await setup({ message: messageFor({ courseId: 'other-course', lessonId: 'vocabulary', source: 'readme', headingId: '', fileId: null, fileIndex: null, lineStart: null, lineEnd: null, selectionText: quote, annotationId: 'ann-1' }, { key: 'a-wrong', requestId: 'tutor-req-wrong' }) })
    const button = screen.getByRole('button', { name: '追加到标注' }) as HTMLButtonElement
    expect(button.disabled).toBe(true)
    fireEvent.click(button)
    expect(parseReadingNotes(JSON.parse(localStorage.getItem(key) ?? '[]'))[0]?.followUps).toBeUndefined()
    expect(api.calls).toHaveLength(0)
    cleanup()

    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('should not call notes api') }))
    const library = await readLibrary(fixture)
    const targetLesson = library.courses[0]!.lessons[0]!
    seed(key, [storedNote()])
    render(<I18nProvider t={t}><div className="lr-root"><article className="lr-article"><LessonMarkdown markdown={targetLesson.readme} idPrefix="note-test" /><ReadingNotes lesson={targetLesson} profile={profile} /></article><AppendReadingNote lesson={targetLesson} message={messageFor({ courseId: targetLesson.courseId, lessonId: targetLesson.id, source: 'readme', headingId: '', fileId: null, fileIndex: null, lineStart: null, lineEnd: null, selectionText: quote, annotationId: 'ann-missing' }, { key: 'a-missing', requestId: 'tutor-req-missing' })} /></div></I18nProvider>)
    fireEvent.click(screen.getByRole('button', { name: '追加到标注' }))
    const failure = await screen.findByRole('alert')
    expect(failure.textContent).toContain('找不到唯一')
    expect(parseReadingNotes(JSON.parse(localStorage.getItem(key) ?? '[]'))[0]?.followUps).toBeUndefined()
  })

  it('rejects an append when the selected segment no longer exists in the annotation (wrong-binding guard)', async () => {
    mockNotesApi()
    const { key } = await setup({ message: messageFor({ courseId: 'embedding-lookup', lessonId: 'vocabulary', source: 'readme', headingId: '', fileId: null, fileIndex: null, lineStart: null, lineEnd: null, selectionText: quote, annotationId: 'ann-1', selectedText: '不存在的选段' }) })
    fireEvent.click(screen.getByRole('button', { name: '追加到标注' }))
    const failure = await screen.findByRole('alert')
    expect(failure.textContent).toContain('内容已变化')
    expect(parseReadingNotes(JSON.parse(localStorage.getItem(key) ?? '[]'))[0]?.followUps).toBeUndefined()
  })
})

// Keep type import used for AppendNoteResult in TS-only helper records.
export type _AppendResult = AppendNoteResult
