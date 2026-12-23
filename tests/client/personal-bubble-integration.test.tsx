// @vitest-environment jsdom
import { resolve } from 'node:path'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { LessonMarkdown } from '@/client/components/LessonMarkdown'
import { ReadingNotes, ANNOTATE_SELECTION_EVENT } from '@/client/components/ReadingNotes'
import { Topbar } from '@/client/components/Topbar'
import { I18nProvider } from '@/client/i18n/context'
import { ZH } from '@/client/i18n/dictionaries'
import { WorkspaceProvider } from '@/client/store/context'
import { createWorkspaceStore } from '@/client/store/workspace'
import {
  ANNOTATION_VISIBILITY_STORAGE_KEY,
  readAnnotationVisibility,
  readReadingNotes,
  writeAnnotationVisibility,
} from '@/client/lib/personal-annotation-store'
import { annotationStorageKey, type ReadingNote } from '@/client/lib/annotation'
import { readLibrary } from '../../src/host/library.js'
import type { Translate } from '@/client/types'

const latest = vi.hoisted(() => ({ props: null as null | {
  container: HTMLElement
  items: Array<{ id: string; text: string; color: string; offset?: { x: number; y: number }; getAnchor: () => DOMRect | null }>
  onMove: (id: string, offset: { x: number; y: number } | null) => void
  onColor: (id: string, color: 'yellow' | 'green' | 'blue' | 'purple' | 'red') => void
  onEdit: (id: string) => void
  onDelete: (id: string) => void
  onAsk: (id: string) => void
} }))

vi.mock('@/client/components/PersonalBubbles', () => ({
  PersonalBubbles: (props: NonNullable<typeof latest.props>) => {
    latest.props = props
    return (
      <div data-personal-bubbles={props.items.length}>
        {props.items.map(item => (
          <div key={item.id} data-personal-bubble={item.id}>
            <span data-personal-text="">{item.text}</span>
            <button type="button" data-personal-drag="" onClick={() => props.onMove(item.id, { x: 18, y: 24 })}>drag</button>
            <button type="button" data-personal-ask="" onClick={() => props.onAsk(item.id)}>ask</button>
          </div>
        ))}
      </div>
    )
  },
}))

const t: Translate = (key, params) => (ZH[key as keyof typeof ZH] ?? key).replace(/\{(\w+)\}/g, (_, name: string) => String(params?.[name] ?? ''))
const fixture = resolve(process.cwd(), 'tests/fixtures/library')
const PROFILE = 'desktop'
const QUOTE = '这是用于个人标注锚点的原文句子。'
const PARAGRAPH = `第一段包含${QUOTE}`
const PARAGRAPH2 = '第二段独立原文。'
const CODE_QUOTE = 'print(item)'
const CODE_BLOCK = 'for item in items:\n    print(item)'
const MARKDOWN = `${PARAGRAPH}\n\n${PARAGRAPH2}\n\n\`\`\`python\nfor item in items:\n    print(item)\n\`\`\`\n`
let originalRects: PropertyDescriptor | undefined

beforeAll(() => {
  class ResizeObserverStub { observe() {} unobserve() {} disconnect() {} }
  vi.stubGlobal('ResizeObserver', ResizeObserverStub)
  Element.prototype.scrollIntoView = vi.fn()
  originalRects = Object.getOwnPropertyDescriptor(Range.prototype, 'getClientRects')
  Object.defineProperty(Range.prototype, 'getClientRects', {
    configurable: true,
    value: () => [
      { left: 10, top: 20, right: 160, bottom: 38, width: 150, height: 18 },
      { left: 10, top: 42, right: 80, bottom: 60, width: 70, height: 18 },
      { left: 80, top: 42, right: 140, bottom: 60, width: 60, height: 18 },
    ],
  })
})

async function setup(notes: ReadingNote[], options: {
  onFollowUp?: ReturnType<typeof vi.fn>
  onIntent?: ReturnType<typeof vi.fn>
  markdown?: string
} = {}) {
  latest.props = null
  const library = await readLibrary(fixture)
  const lesson = library.courses[0]!.lessons[0]!
  const key = annotationStorageKey(PROFILE, lesson.courseId, lesson.id)
  localStorage.setItem(key, JSON.stringify(notes))
  const onFollowUp = options.onFollowUp ?? vi.fn((_request: unknown) => true)
  const onIntent = options.onIntent ?? vi.fn((_request: unknown) => true)
  render(
    <I18nProvider t={t}>
      <div className="lr-root">
        <article className="lr-article">
          <LessonMarkdown markdown={options.markdown ?? MARKDOWN} idPrefix="pb-test" />
          <ReadingNotes lesson={lesson} profile={PROFILE} courseTitle={library.courses[0]!.title} onFollowUp={onFollowUp} onIntent={onIntent} />
        </article>
      </div>
    </I18nProvider>,
  )
  await waitFor(() => expect(latest.props).not.toBeNull())
  return { lesson, key, onFollowUp, onIntent }
}

function userNote(overrides: Partial<ReadingNote> & Record<string, unknown> = {}): ReadingNote {
  return {
    id: 'user-1', quote: QUOTE, answer: '', editedAnswer: '我的个人标注', block: PARAGRAPH, heading: '',
    folded: false, author: 'user', ...overrides,
  } as ReadingNote
}

function robotNote(overrides: Partial<ReadingNote> & Record<string, unknown> = {}): ReadingNote {
  return {
    id: 'robot-1', quote: QUOTE, answer: '助教解释', summary: '助教解释', block: PARAGRAPH, heading: '',
    folded: false, ...overrides,
  } as ReadingNote
}

beforeEach(() => { localStorage.clear(); latest.props = null })
afterEach(() => { cleanup(); localStorage.clear(); vi.restoreAllMocks() })
afterAll(() => {
  if (originalRects === undefined) delete (Range.prototype as unknown as Record<string, unknown>).getClientRects
  else Object.defineProperty(Range.prototype, 'getClientRects', originalRects)
})

describe('ReadingNotes personal annotation bubble integration', () => {
  it('renders old/new personal records through PersonalBubbles with green default, accurate text/code anchors and no inline card, while keeping robot pins', async () => {
    const oldNote = userNote({ id: 'old-1', editedAnswer: '旧记录内容' })
    const codeNote = userNote({ id: 'code-1', quote: CODE_QUOTE, block: CODE_BLOCK, editedAnswer: '代码标注', color: 'purple', offset: { x: 12, y: -6 } })
    const { key } = await setup([oldNote, codeNote, robotNote()])

    expect(document.querySelector('.lr-inlineNote')).toBeNull()
    expect(document.querySelector('.lr-inlineNotes')).toBeNull()
    expect(document.querySelector('.lr-notePin[data-author=robot]')).not.toBeNull()
    expect(screen.getByRole('button', { name: /查看标注/ })).toBeTruthy()
    expect(latest.props).not.toBeNull()
    expect(latest.props!.container).toBe(document.querySelector('.lr-article'))
    const oldItem = latest.props!.items.find(item => item.id === 'old-1')!
    const codeItem = latest.props!.items.find(item => item.id === 'code-1')!
    expect(oldItem).toMatchObject({ id: 'old-1', text: '旧记录内容', color: 'green' })
    expect(oldItem.offset).toBeUndefined()
    expect(codeItem).toMatchObject({ id: 'code-1', text: '代码标注', color: 'purple', offset: { x: 12, y: -6 } })
    // Both text and fenced-code quotes produce finite last-line anchors (last-line union right/top corner).
    for (const item of [oldItem, codeItem]) {
      const anchor = item.getAnchor()
      expect(anchor).not.toBeNull()
      expect(anchor).toMatchObject({ top: 42, right: 140, bottom: 60, width: 130, height: 18 })
    }
    expect(document.querySelector('[data-personal-bubble="old-1"]')).toBeTruthy()
    // Reading did not mutate old records or inject presentation fields.
    const stored = JSON.parse(localStorage.getItem(key) ?? '[]') as Array<Record<string, unknown>>
    expect(stored[0].color).toBeUndefined()
    expect(stored[0].offset).toBeUndefined()
  })

  it('auto-saves color, drag offset, edit text, and single delete with undo while preserving other records', async () => {
    const { key } = await setup([
      userNote({ id: 'u1', editedAnswer: '初始内容' }),
      userNote({ id: 'u2', editedAnswer: '另一条标注', quote: PARAGRAPH2, block: PARAGRAPH2, color: 'yellow', offset: { x: 5, y: 7 } }),
    ])
    const otherBefore = JSON.stringify((JSON.parse(localStorage.getItem(key) ?? '[]') as Array<Record<string, unknown>>)[1])

    act(() => latest.props!.onColor('u1', 'blue'))
    await waitFor(() => expect(latest.props!.items.find(item => item.id === 'u1')?.color).toBe('blue'))
    expect(readReadingNotes(key).find(note => note.id === 'u1')).toMatchObject({ color: 'blue' })

    act(() => latest.props!.onMove('u1', { x: 18, y: 24 }))
    await waitFor(() => expect(latest.props!.items.find(item => item.id === 'u1')?.offset).toEqual({ x: 18, y: 24 }))
    expect(readReadingNotes(key).find(note => note.id === 'u1')).toMatchObject({ offset: { x: 18, y: 24 } })
    act(() => latest.props!.onMove('u1', null))
    await waitFor(() => expect(latest.props!.items.find(item => item.id === 'u1')?.offset).toBeUndefined())
    expect((readReadingNotes(key).find(note => note.id === 'u1') as unknown as Record<string, unknown>).offset).toBeUndefined()

    act(() => latest.props!.onEdit('u1'))
    const textarea = await waitFor(() => {
      const found = document.querySelector<HTMLTextAreaElement>('[data-personal-editor] textarea')
      if (found === null) throw new Error('personal editor missing')
      return found
    })
    expect(textarea.value).toBe('初始内容')
    expect(document.querySelector('[data-personal-editor="u1"]')?.textContent).toContain(QUOTE)
    fireEvent.change(textarea, { target: { value: '修改后的个人标注' } })
    fireEvent.click(screen.getByRole('button', { name: '保存修改' }))
    await waitFor(() => expect(readReadingNotes(key).find(note => note.id === 'u1')?.editedAnswer).toBe('修改后的个人标注'))
    await waitFor(() => expect(latest.props!.items.find(item => item.id === 'u1')?.text).toBe('修改后的个人标注'))
    expect(document.querySelector('[data-personal-editor]')).toBeNull()

    act(() => latest.props!.onDelete('u1'))
    const confirm = await waitFor(() => {
      const found = document.querySelector<HTMLElement>('[data-personal-delete-confirm="u1"]')
      if (found === null) throw new Error('delete confirm missing')
      return found
    })
    expect(confirm.textContent).toContain('仅删除这一条个人标注')
    expect(confirm.textContent).not.toMatch(/批量|全部删除/)
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(readReadingNotes(key).some(note => note.id === 'u1')).toBe(true)

    act(() => latest.props!.onDelete('u1'))
    fireEvent.click(screen.getByRole('button', { name: '确认删除' }))
    await waitFor(() => expect(readReadingNotes(key).some(note => note.id === 'u1')).toBe(false))
    expect(latest.props!.items.some(item => item.id === 'u1')).toBe(false)
    expect(JSON.stringify((JSON.parse(localStorage.getItem(key) ?? '[]') as Array<Record<string, unknown>>)[0])).toBe(otherBefore)
    const undo = await waitFor(() => {
      const found = document.querySelector<HTMLElement>('[data-personal-undo="u1"]')
      if (found === null) throw new Error('undo toast missing')
      return found
    })
    expect(undo.textContent).toContain('已删除个人标注')
    fireEvent.click(undo.querySelector('[data-personal-undo-button]') as HTMLElement)
    await waitFor(() => expect(readReadingNotes(key).map(note => note.id)).toEqual(['u1', 'u2']))
    expect(latest.props!.items.map(item => item.id)).toEqual(['u1', 'u2'])
    expect(readReadingNotes(key)[0]).toMatchObject({
      id: 'u1', editedAnswer: '修改后的个人标注', color: 'blue',
    })
    expect(document.querySelector('[data-personal-undo]')).toBeNull()
  })

  it('stages personal annotation text and source into the existing cat tutor hook without sending', async () => {
    const onFollowUp = vi.fn((_request: unknown) => true)
    const { lesson, onIntent } = await setup([userNote()], { onFollowUp })
    act(() => latest.props!.onAsk('user-1'))
    expect(onFollowUp).toHaveBeenCalledTimes(1)
    expect(onIntent).not.toHaveBeenCalled()
    expect(onFollowUp.mock.calls[0]![0]).toMatchObject({
      note: expect.objectContaining({ id: 'user-1', author: 'user', editedAnswer: '我的个人标注', quote: QUOTE }),
      text: '',
      courseId: lesson.courseId,
      lessonId: lesson.id,
      range: null,
      anchor: expect.objectContaining({ top: 42, right: 140 }),
    })
  })

  it('shows a recoverable notice when existing annotations are hidden by the stored preference', async () => {
    writeAnnotationVisibility({ personal: true, robot: false })
    const { key } = await setup([userNote(), robotNote()])
    const notesBefore = localStorage.getItem(key)
    await waitFor(() => expect(document.querySelector('.lr-notePin')).toBeNull())
    const notice = document.querySelector<HTMLElement>('[data-note-hidden-notice]')
    expect(notice).not.toBeNull()
    expect(notice?.textContent).toContain('已隐藏 1 条助教标注')
    fireEvent.click(notice!.querySelector<HTMLButtonElement>('[data-note-show-hidden]')!)
    await waitFor(() => expect(document.querySelector('.lr-notePin')).not.toBeNull())
    expect(readAnnotationVisibility()).toEqual({ personal: true, robot: true })
    expect(document.querySelector('[data-note-hidden-notice]')).toBeNull()
    expect(localStorage.getItem(key)).toBe(notesBefore)
  })

  it('honors global visibility changes without rewriting personal or robot records, and keeps creation/editing intact', async () => {
    const { key } = await setup([userNote(), robotNote()])
    const notesBefore = localStorage.getItem(key)
    await waitFor(() => expect(document.querySelector('[data-personal-bubble="user-1"]')).not.toBeNull())
    expect(document.querySelector('.lr-notePin')).not.toBeNull()

    act(() => { writeAnnotationVisibility({ personal: false, robot: true }) })
    await waitFor(() => expect(document.querySelector('[data-personal-bubble="user-1"]')).toBeNull())
    expect(document.querySelector('.lr-notePin')).not.toBeNull()
    expect(localStorage.getItem(key)).toBe(notesBefore)

    act(() => { writeAnnotationVisibility({ personal: true, robot: false }) })
    await waitFor(() => expect(document.querySelector('[data-personal-bubble="user-1"]')).not.toBeNull())
    expect(document.querySelector('.lr-notePin')).toBeNull()
    expect(localStorage.getItem(key)).toBe(notesBefore)

    act(() => { writeAnnotationVisibility({ personal: false, robot: false }) })
    await waitFor(() => expect(document.querySelector('[data-personal-bubble="user-1"]')).toBeNull())
    expect(document.querySelector('.lr-notePin')).toBeNull()
    expect(localStorage.getItem(key)).toBe(notesBefore)

    act(() => { writeAnnotationVisibility({ personal: true, robot: true }) })
    await waitFor(() => expect(document.querySelector('[data-personal-bubble="user-1"]')).not.toBeNull())
    expect(document.querySelector('.lr-notePin')).not.toBeNull()
    expect(localStorage.getItem(key)).toBe(notesBefore)

    // Newly created manual annotation becomes a personal bubble, not an inline card.
    const marker = document.querySelector('[data-reading-notes]') as HTMLElement
    let result = ''
    const handled = marker.dispatchEvent(new CustomEvent(ANNOTATE_SELECTION_EVENT, { cancelable: true, detail: { text: PARAGRAPH2, heading: '', done: (message: string) => { result = message } } }))
    expect(handled).toBe(true)
    expect(result).toContain('已标注')
    await waitFor(() => expect(document.querySelectorAll('[data-personal-bubble]').length).toBe(2))
    expect(document.querySelector('.lr-inlineNote')).toBeNull()
    expect((JSON.parse(localStorage.getItem(key) ?? '[]') as Array<Record<string, unknown>>).some(note => note.author === 'user' && note.quote === PARAGRAPH2)).toBe(true)
  })
})

describe('Topbar global annotation visibility controls', () => {
  it('toggles personal, teacher and all reversibly, persists preference and never touches notes', async () => {
    const library = await readLibrary(fixture)
    const lesson = library.courses[0]!.lessons[0]!
    const key = annotationStorageKey(PROFILE, lesson.courseId, lesson.id)
    localStorage.setItem(key, JSON.stringify([userNote()]))
    const notesBefore = localStorage.getItem(key)
    const store = createWorkspaceStore()
    render(
      <I18nProvider t={t}>
        <WorkspaceProvider store={store}>
          <Topbar lessons={library.courses.flatMap(course => course.lessons)} lesson={lesson} view="readme" sourcePath="" busy={false}
            onRefresh={vi.fn()} onBackToCatalog={vi.fn()} onOpenLesson={vi.fn()} onChangeView={vi.fn()} onOpenNotes={vi.fn()} />
        </WorkspaceProvider>
      </I18nProvider>,
    )
    const personal = document.querySelector<HTMLButtonElement>('[data-toggle-personal-visibility]')!
    const robot = document.querySelector<HTMLButtonElement>('[data-toggle-robot-visibility]')!
    const all = document.querySelector<HTMLButtonElement>('[data-toggle-all-visibility]')!
    expect([personal.getAttribute('aria-pressed'), robot.getAttribute('aria-pressed'), all.getAttribute('aria-pressed')]).toEqual(['true', 'true', 'true'])
    expect(all.textContent).toBe('隐藏全部')
    fireEvent.click(personal)
    expect(readAnnotationVisibility()).toEqual({ personal: false, robot: true })
    expect(personal.getAttribute('aria-pressed')).toBe('false')
    expect(JSON.parse(localStorage.getItem(ANNOTATION_VISIBILITY_STORAGE_KEY) ?? 'null')).toEqual({ personal: false, robot: true })
    fireEvent.click(personal)
    expect(readAnnotationVisibility()).toEqual({ personal: true, robot: true })
    fireEvent.click(robot)
    expect(readAnnotationVisibility()).toEqual({ personal: true, robot: false })
    expect(all.textContent).toBe('显示全部')
    fireEvent.click(all)
    expect(readAnnotationVisibility()).toEqual({ personal: true, robot: true })
    fireEvent.click(all)
    expect(readAnnotationVisibility()).toEqual({ personal: false, robot: false })
    expect(all.getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(all)
    expect(readAnnotationVisibility()).toEqual({ personal: true, robot: true })
    expect(localStorage.getItem(key)).toBe(notesBefore)
  })
})
