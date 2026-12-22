// @vitest-environment jsdom
import { resolve } from 'node:path'
import { useState } from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { LessonReader } from '@/client/components/LessonReader'
import { NotesCenter } from '@/client/components/NotesCenter'
import { I18nProvider } from '@/client/i18n/context'
import { ZH } from '@/client/i18n/dictionaries'
import {
  DIAGNOSTICS_ROUTE,
  LIBRARY_ROUTE,
  NOTES_MUTATE_ROUTE,
  NOTES_ROUTE,
} from '@/shared/constants'
import type { PersonalNote, NotesSnapshot } from '@/shared/types'
import type { Translate } from '@/client/types'
import { readLibrary } from '../../src/host/library.js'

const fixture = resolve(process.cwd(), 'tests/fixtures/library')
const t: Translate = (key, params) => (ZH[key as keyof typeof ZH] ?? key).replace(/\{(\w+)\}/g, (_, name: string) => String(params?.[name] ?? `{${name}}`))

function ok(value: unknown) {
  return { ok: true, status: 200, json: async () => value }
}

function baseNote(overrides: Partial<PersonalNote> = {}): PersonalNote {
  return {
    schemaVersion: 1,
    id: 'note-0000000000000001',
    title: 'Embedding 查表',
    body: '矩阵 E 的第 i 行',
    createdAt: '2026-12-22T09:00:00.000Z',
    updatedAt: '2026-12-22T09:00:00.000Z',
    revision: 0,
    ...overrides,
  }
}

interface ApiCall {
  url: string
  method: string
  body: Record<string, unknown>
}

function mockNotesApi(initial: PersonalNote[]) {
  let notes = [...initial]
  let counter = 0
  const calls: ApiCall[] = []
  const fetchMock = vi.fn(async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (url.endsWith(NOTES_ROUTE) && (init.method ?? 'GET') === 'GET') {
      const snapshot: NotesSnapshot = { notes: [...notes], fetchedAt: '2026-12-22T12:00:00.000Z', warnings: [] }
      return ok(snapshot)
    }
    if (url.endsWith(NOTES_MUTATE_ROUTE) && init.method === 'POST') {
      const body = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>
      calls.push({ url, method: 'POST', body })
      if (body.action === 'create') {
        counter += 1
        const created = baseNote({
          id: 'note-' + String(counter).padStart(16, '0'),
          title: String(body.title),
          body: typeof body.body === 'string' ? body.body : '',
          updatedAt: '2026-12-22T12:00:00.000Z',
          ...(typeof body.courseId === 'string' ? { courseId: body.courseId } : {}),
          ...(typeof body.lessonId === 'string' ? { lessonId: body.lessonId } : {}),
          ...(typeof body.courseTitle === 'string' ? { courseTitle: body.courseTitle } : {}),
          ...(typeof body.lessonTitle === 'string' ? { lessonTitle: body.lessonTitle } : {}),
          ...(typeof body.source === 'object' && body.source !== null ? { source: body.source as PersonalNote['source'] } : {}),
        })
        notes = [created, ...notes]
        return ok({ note: created })
      }
      if (body.action === 'update') {
        const existing = notes.find(note => note.id === body.id)
        if (existing === undefined) return { ok: false, status: 404, json: async () => ({ code: 'note-not-found' }) }
        if (existing.revision !== body.expectedRevision) {
          return { ok: false, status: 409, json: async () => ({ code: 'revision-conflict', message: 'conflict' }) }
        }
        const updated: PersonalNote = {
          ...existing,
          title: typeof body.title === 'string' ? body.title : existing.title,
          body: typeof body.body === 'string' ? body.body : existing.body,
          revision: existing.revision + 1,
          updatedAt: '2026-12-22T12:05:00.000Z',
        }
        notes = [updated, ...notes.filter(note => note.id !== existing.id)]
        return ok({ note: updated })
      }
      if (body.action === 'delete') {
        const existing = notes.find(note => note.id === body.id)
        if (existing === undefined) return { ok: false, status: 404, json: async () => ({ code: 'note-not-found' }) }
        if (existing.revision !== body.expectedRevision) {
          return { ok: false, status: 409, json: async () => ({ code: 'revision-conflict' }) }
        }
        notes = notes.filter(note => note.id !== existing.id)
        return ok({ deleted: { id: existing.id } })
      }
    }
    throw new Error('unexpected fetch: ' + url + ' ' + String(init.method ?? 'GET'))
  })
  vi.stubGlobal('fetch', fetchMock)
  return { calls, current: () => notes }
}

beforeAll(() => {
  class ResizeObserverStub { observe() {} unobserve() {} disconnect() {} }
  vi.stubGlobal('ResizeObserver', ResizeObserverStub)
  Element.prototype.scrollIntoView = vi.fn()
  window.matchMedia = vi.fn().mockReturnValue({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }) as unknown as typeof window.matchMedia
})

beforeEach(() => {
  localStorage.clear()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  localStorage.clear()
})

function NotesHarness() {
  const [open, setOpen] = useState(false)
  return (
    <I18nProvider t={t}>
      <div className="lr-root">
        <button type="button" onClick={() => setOpen(true)}>打开笔记测试</button>
        {open ? <NotesCenter context={null} onClose={() => setOpen(false)} /> : null}
      </div>
    </I18nProvider>
  )
}

describe('personal notes center', () => {
  it('lists, searches, creates, edits and deletes notes through the Host API', async () => {
    const api = mockNotesApi([
      baseNote({
        id: 'note-00000000000000a1',
        title: 'Embedding 查表',
        body: '矩阵 E 的第 i 行就是词 i 的向量',
        courseId: 'embedding-lookup',
        courseTitle: '用 NumPy 理解 Embedding 查表',
        lessonId: 'lookup',
        lessonTitle: '查表步骤',
      }),
      baseNote({ id: 'note-00000000000000b2', title: 'Python 语法', body: '列表推导式', updatedAt: '2026-12-22T08:00:00.000Z' }),
    ])
    render(<I18nProvider t={t}><div className="lr-root"><NotesCenter context={null} onClose={() => undefined} /></div></I18nProvider>)

    const search = await screen.findByLabelText(t('notes.searchLabel'))
    expect(screen.getByRole('button', { name: new RegExp('Embedding 查表') })).toBeTruthy()
    expect(screen.getByText(t('notes.count', { count: 2 }))).toBeTruthy()

    fireEvent.change(search, { target: { value: '列表' } })
    expect(screen.queryByRole('button', { name: /Embedding 查表/ })).toBeNull()
    expect(screen.getByRole('button', { name: /Python 语法/ })).toBeTruthy()
    fireEvent.change(search, { target: { value: 'zzz' } })
    expect(screen.getByText(t('notes.noResults'))).toBeTruthy()
    fireEvent.change(search, { target: { value: '' } })

    fireEvent.click(screen.getByRole('button', { name: t('notes.new') }))
    fireEvent.change(screen.getByLabelText(t('notes.titleLabel')), { target: { value: '新笔记' } })
    fireEvent.change(screen.getByLabelText(t('notes.bodyLabel')), { target: { value: '第一条内容' } })
    fireEvent.click(screen.getByRole('button', { name: t('notes.save') }))
    await waitFor(() => expect(api.calls.filter(call => call.body.action === 'create')).toHaveLength(1))
    expect(api.calls.find(call => call.body.action === 'create')?.body).toMatchObject({ action: 'create', title: '新笔记', body: '第一条内容' })
    expect(await screen.findByRole('button', { name: /新笔记/ })).toBeTruthy()
    expect(screen.getByText(t('notes.saved'))).toBeTruthy()

    fireEvent.change(screen.getByLabelText(t('notes.titleLabel')), { target: { value: '新笔记（已编辑）' } })
    fireEvent.click(screen.getByRole('button', { name: t('notes.save') }))
    await waitFor(() => expect(api.calls.filter(call => call.body.action === 'update')).toHaveLength(1))
    expect(api.calls.find(call => call.body.action === 'update')?.body).toMatchObject({
      action: 'update',
      id: 'note-0000000000000001',
      expectedRevision: 0,
      title: '新笔记（已编辑）',
    })

    fireEvent.click(screen.getByRole('button', { name: t('notes.delete') }))
    expect(screen.getByText(t('notes.deleteConfirm'))).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: t('notes.deleteConfirmAction') }))
    await waitFor(() => expect(api.calls.filter(call => call.body.action === 'delete')).toHaveLength(1))
    expect(api.calls.find(call => call.body.action === 'delete')?.body).toMatchObject({
      action: 'delete',
      id: 'note-0000000000000001',
      expectedRevision: 1,
    })
    await waitFor(() => expect(screen.queryByRole('button', { name: /新笔记/ })).toBeNull())
    expect(api.current().map(note => note.id)).not.toContain('note-0000000000000001')
  })

  it('associates a new note with the current lesson when requested and shows captured source', async () => {
    const api = mockNotesApi([
      baseNote({
        id: 'note-00000000000000c3',
        title: '摘录笔记',
        body: '建立词表和形状为 (4, 3) 的向量矩阵 E',
        source: {
          kind: 'selection',
          sourceType: 'readme',
          quote: '建立词表和形状为 (4, 3) 的向量矩阵 E',
          heading: '步骤 1 · 建立词表',
          lineStart: 4,
          lineEnd: 4,
          fileIndex: null,
        },
      }),
    ])
    const context = {
      courseId: 'embedding-lookup',
      courseTitle: '用 NumPy 理解 Embedding 查表',
      lessonId: 'vocabulary',
      lessonTitle: '建立词表与向量矩阵',
    }
    render(<I18nProvider t={t}><div className="lr-root"><NotesCenter context={context} onClose={() => undefined} /></div></I18nProvider>)

    expect(await screen.findByText(t('notes.sourceLabel'))).toBeTruthy()
    expect(document.querySelector('.lr-notesSource blockquote')?.textContent).toBe('建立词表和形状为 (4, 3) 的向量矩阵 E')
    expect(screen.getByText(/步骤 1 · 建立词表/)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: t('notes.new') }))
    const checkbox = screen.getByRole('checkbox') as HTMLInputElement
    expect(checkbox.checked).toBe(true)
    fireEvent.change(screen.getByLabelText(t('notes.titleLabel')), { target: { value: '课堂笔记' } })
    fireEvent.change(screen.getByLabelText(t('notes.bodyLabel')), { target: { value: '自己的理解' } })
    fireEvent.click(screen.getByRole('button', { name: t('notes.save') }))
    await waitFor(() => expect(api.calls.filter(call => call.body.action === 'create')).toHaveLength(1))
    expect(api.calls[0]?.body).toMatchObject({
      action: 'create',
      title: '课堂笔记',
      body: '自己的理解',
      courseId: 'embedding-lookup',
      courseTitle: '用 NumPy 理解 Embedding 查表',
      lessonId: 'vocabulary',
      lessonTitle: '建立词表与向量矩阵',
    })

    fireEvent.click(screen.getByRole('button', { name: t('notes.new') }))
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.change(screen.getByLabelText(t('notes.titleLabel')), { target: { value: '独立笔记' } })
    fireEvent.click(screen.getByRole('button', { name: t('notes.save') }))
    await waitFor(() => expect(api.calls.filter(call => call.body.action === 'create')).toHaveLength(2))
    const standalone = api.calls.filter(call => call.body.action === 'create')[1]?.body
    expect(standalone).toMatchObject({ action: 'create', title: '独立笔记' })
    expect(standalone?.courseId).toBeUndefined()
  })

  it('manages modal focus on open and restores focus to the opener on close', async () => {
    mockNotesApi([baseNote({ id: 'note-00000000000000a1', title: '笔记 A', body: 'A 正文' })])
    render(<NotesHarness />)
    const trigger = screen.getByRole('button', { name: '打开笔记测试' }) as HTMLButtonElement
    trigger.focus()
    fireEvent.click(trigger)
    const dialog = await screen.findByRole('dialog', { name: t('notes.title') })
    const search = await screen.findByLabelText(t('notes.searchLabel')) as HTMLInputElement
    await waitFor(() => expect(document.activeElement).toBe(search))
    expect(dialog.contains(document.activeElement)).toBe(true)

    fireEvent.keyDown(search, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: t('notes.title') })).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(trigger))
  })

  it('routes Escape through the discard guard and preserves unsaved edits', async () => {
    mockNotesApi([baseNote({ id: 'note-00000000000000a1', title: '笔记 A', body: 'A 正文' })])
    render(<NotesHarness />)
    const trigger = screen.getByRole('button', { name: '打开笔记测试' }) as HTMLButtonElement
    trigger.focus()
    fireEvent.click(trigger)
    await screen.findByRole('dialog', { name: t('notes.title') })
    const titleInput = await screen.findByLabelText(t('notes.titleLabel')) as HTMLInputElement
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText(t('notes.searchLabel'))))

    fireEvent.change(titleInput, { target: { value: '笔记 A（未保存）' } })
    fireEvent.keyDown(titleInput, { key: 'Escape' })
    const discard = await screen.findByRole('dialog', { name: t('notes.discardTitle') })
    expect(discard).toBeTruthy()
    expect(document.querySelector('[data-notes-center]')).toBeTruthy()
    expect(titleInput.value).toBe('笔记 A（未保存）')

    fireEvent.keyDown(discard, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: t('notes.discardTitle') })).toBeNull())
    expect(screen.getByRole('dialog', { name: t('notes.title') })).toBeTruthy()
    expect((screen.getByLabelText(t('notes.titleLabel')) as HTMLInputElement).value).toBe('笔记 A（未保存）')

    fireEvent.keyDown(screen.getByLabelText(t('notes.titleLabel')), { key: 'Escape' })
    await screen.findByRole('dialog', { name: t('notes.discardTitle') })
    fireEvent.click(screen.getByRole('button', { name: t('notes.discardConfirm') }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: t('notes.title') })).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(trigger))
  })

  it('confirms before discarding dirty edits when switching, creating, or closing', async () => {
    mockNotesApi([
      baseNote({ id: 'note-00000000000000a1', title: '笔记 A', body: 'A 正文' }),
      baseNote({ id: 'note-00000000000000b2', title: '笔记 B', body: 'B 正文', updatedAt: '2026-12-22T08:00:00.000Z' }),
    ])
    const onClose = vi.fn()
    render(<I18nProvider t={t}><div className="lr-root"><NotesCenter context={null} onClose={onClose} /></div></I18nProvider>)

    const titleInput = await screen.findByLabelText(t('notes.titleLabel')) as HTMLInputElement
    expect(titleInput.value).toBe('笔记 A')
    fireEvent.change(titleInput, { target: { value: '笔记 A（修改）' } })

    fireEvent.click(screen.getByRole('button', { name: /笔记 B/ }))
    await screen.findByRole('dialog', { name: t('notes.discardTitle') })
    expect(titleInput.value).toBe('笔记 A（修改）')
    fireEvent.click(screen.getByRole('button', { name: t('notes.discardStay') }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: t('notes.discardTitle') })).toBeNull())
    expect(titleInput.value).toBe('笔记 A（修改）')

    fireEvent.click(screen.getByRole('button', { name: /笔记 B/ }))
    await screen.findByRole('dialog', { name: t('notes.discardTitle') })
    fireEvent.click(screen.getByRole('button', { name: t('notes.discardConfirm') }))
    await waitFor(() => expect((screen.getByLabelText(t('notes.titleLabel')) as HTMLInputElement).value).toBe('笔记 B'))

    fireEvent.change(screen.getByLabelText(t('notes.titleLabel')), { target: { value: '笔记 B（修改）' } })
    fireEvent.click(screen.getByRole('button', { name: t('notes.new') }))
    await screen.findByRole('dialog', { name: t('notes.discardTitle') })
    fireEvent.click(screen.getByRole('button', { name: t('notes.discardConfirm') }))
    await waitFor(() => expect((screen.getByLabelText(t('notes.titleLabel')) as HTMLInputElement).value).toBe(''))
    expect(screen.getByRole('heading', { name: t('notes.newTitle'), level: 2 })).toBeTruthy()

    fireEvent.change(screen.getByLabelText(t('notes.titleLabel')), { target: { value: '未保存的新笔记' } })
    fireEvent.click(screen.getByRole('button', { name: t('notes.close') }))
    await screen.findByRole('dialog', { name: t('notes.discardTitle') })
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: t('notes.discardConfirm') }))
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
  })

  it('closes without confirmation when there are no unsaved edits', async () => {
    mockNotesApi([baseNote({ id: 'note-00000000000000a1', title: '笔记 A', body: 'A 正文' })])
    const onClose = vi.fn()
    render(<I18nProvider t={t}><div className="lr-root"><NotesCenter context={null} onClose={onClose} /></div></I18nProvider>)
    await screen.findByLabelText(t('notes.titleLabel'))
    fireEvent.click(screen.getByRole('button', { name: t('notes.close') }))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('dialog', { name: t('notes.discardTitle') })).toBeNull()
  })

  it('reports revision conflicts instead of overwriting another window', async () => {
    const api = mockNotesApi([baseNote({ id: 'note-00000000000000d4', title: '旧标题', revision: 2 })])
    const fetchMock = vi.mocked(globalThis.fetch)
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).endsWith(NOTES_ROUTE)) return ok({ notes: api.current(), fetchedAt: '', warnings: [] })
      if (String(input).endsWith(NOTES_MUTATE_ROUTE)) {
        JSON.parse(String(init?.body ?? '{}'))
        return { ok: false, status: 409, json: async () => ({ code: 'revision-conflict', message: 'conflict' }) }
      }
      return fetchMock(input, init)
    }))
    render(<I18nProvider t={t}><div className="lr-root"><NotesCenter context={null} onClose={() => undefined} /></div></I18nProvider>)
    const title = await screen.findByLabelText(t('notes.titleLabel'))
    fireEvent.change(title, { target: { value: '新标题' } })
    fireEvent.click(screen.getByRole('button', { name: t('notes.save') }))
    expect(await screen.findByText(t('notes.conflict'))).toBeTruthy()
  })
})

describe('contextual note capture from the reader', () => {
  it('captures the selected passage with course/lesson/source metadata and opens the notes center', async () => {
    const snapshot = await readLibrary(fixture)
    const lesson = snapshot.courses[0]?.lessons[0]
    if (lesson === undefined) throw new Error('fixture lesson missing')
    const captured: PersonalNote[] = []
    const createBodies: Record<string, unknown>[] = []
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init: RequestInit = {}) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url.endsWith(DIAGNOSTICS_ROUTE)) {
        return ok({ pluginVersion: '0.2.0', hostBuildId: 'x', protocolVersion: 'y', profileKey: 'profile-key', tutorPreset: 'learning-tutor', runtime: 'host' })
      }
      if (url.endsWith(LIBRARY_ROUTE)) return ok(snapshot)
      if (url.endsWith(NOTES_ROUTE)) return ok({ notes: captured, fetchedAt: '2026-12-22T12:00:00.000Z', warnings: [] })
      if (url.endsWith(NOTES_MUTATE_ROUTE) && init.method === 'POST') {
        const body = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>
        createBodies.push(body)
        const note = baseNote({
          id: 'note-00000000000000e5',
          title: String(body.title),
          body: String(body.body),
          courseId: String(body.courseId),
          lessonId: String(body.lessonId),
          courseTitle: String(body.courseTitle),
          lessonTitle: String(body.lessonTitle),
          ...(typeof body.source === 'object' && body.source !== null ? { source: body.source as PersonalNote['source'] } : {}),
        })
        captured.push(note)
        return ok({ note })
      }
      throw new Error('unexpected fetch: ' + url)
    }))

    render(<LessonReader t={t} />)
    const expand = await screen.findAllByRole('button', { name: new RegExp('^' + t('library.showLessons')) })
    for (const button of expand) fireEvent.click(button)
    fireEvent.click(await screen.findByRole('button', { name: t('catalog.open', { number: lesson.number, title: lesson.title }) }))
    await screen.findByRole('heading', { name: lesson.title, level: 1 })

    const paragraph = screen.getByText((_, element) => element?.tagName === 'P' && (element.textContent ?? '').includes('建立词表和形状为 (4, 3) 的向量矩阵 E'))
    const range = document.createRange()
    range.selectNodeContents(paragraph)
    const selection = window.getSelection()
    if (selection === null) throw new Error('selection unavailable')
    selection.removeAllRanges()
    selection.addRange(range)
    fireEvent.mouseUp(paragraph)
    fireEvent.click(await screen.findByRole('button', { name: t('notes.capture') }))

    await waitFor(() => expect(createBodies).toHaveLength(1))
    const body = createBodies[0]!
    expect(body).toMatchObject({
      action: 'create',
      title: lesson.title,
      courseId: lesson.courseId,
      courseTitle: snapshot.courses[0]?.title,
      lessonId: lesson.id,
      lessonTitle: lesson.title,
      source: {
        kind: 'selection',
        sourceType: 'readme',
        quote: '这一课从 ids = [2, 0, 2] 出发，建立词表和形状为 (4, 3) 的向量矩阵 E。',
      },
    })
    expect(await screen.findByText(t('notes.captured'))).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: t('notes.entry') }))
    expect(await screen.findByRole('dialog', { name: t('notes.title') })).toBeTruthy()
    expect(await screen.findByRole('heading', { name: lesson.title, level: 2 })).toBeTruthy()
  })
})
