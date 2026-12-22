import { mkdtemp, readdir, readFile, rm, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { NOTES_MUTATE_ROUTE, NOTES_ROUTE } from '../../src/shared/constants.js'
import {
  NOTES_DIR_NAME,
  createNote,
  deleteNote,
  listNotes,
  notesDirectory,
  updateNote,
} from '../../src/host/notes.js'
import { apply } from '../../src/host/index.js'
import type { PersonalNote } from '../../src/shared/types.js'

const roots: string[] = []
const previousLibrary = process.env.DSH_LEARNING_TUTOR_LIBRARY_DIR

async function tempRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-lt-notes-'))
  roots.push(root)
  return root
}

function at(iso: string): Date {
  return new Date(iso)
}

beforeEach(() => {
  delete process.env.DSH_LEARNING_TUTOR_LIBRARY_DIR
})

afterEach(async () => {
  if (previousLibrary === undefined) delete process.env.DSH_LEARNING_TUTOR_LIBRARY_DIR
  else process.env.DSH_LEARNING_TUTOR_LIBRARY_DIR = previousLibrary
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

describe('personal notes store', () => {
  it('creates, lists, updates and deletes standalone notes in a profile-local notes directory', async () => {
    const root = await tempRoot()
    expect(await listNotes(root)).toEqual({ notes: [], fetchedAt: expect.any(String), warnings: [] })
    await expect(readdir(notesDirectory(root))).rejects.toMatchObject({ code: 'ENOENT' })

    const created = await createNote(root, { title: '  学习计划  ', body: '每天读一课\n复习昨天的笔记' }, at('2026-12-22T10:00:00.000Z'))
    expect(created.id).toMatch(/^note-[a-z0-9]{16}$/)
    expect(created).toMatchObject({
      schemaVersion: 1,
      title: '学习计划',
      body: '每天读一课\n复习昨天的笔记',
      revision: 0,
      createdAt: '2026-12-22T10:00:00.000Z',
      updatedAt: '2026-12-22T10:00:00.000Z',
    })
    expect(created.courseId).toBeUndefined()
    expect(created.source).toBeUndefined()

    const file = join(root, NOTES_DIR_NAME, created.id + '.json')
    expect(JSON.parse(await readFile(file, 'utf8'))).toEqual(created)
    expect(await readdir(root)).toEqual([NOTES_DIR_NAME])

    const updated = await updateNote(root, {
      id: created.id,
      expectedRevision: 0,
      title: '更新后的标题',
      body: '新的正文',
    }, at('2026-12-22T10:05:00.000Z'))
    expect(updated).toMatchObject({
      id: created.id,
      title: '更新后的标题',
      body: '新的正文',
      createdAt: created.createdAt,
      updatedAt: '2026-12-22T10:05:00.000Z',
      revision: 1,
    })

    const listed = await listNotes(root)
    expect(listed.notes).toEqual([updated])
    expect(listed.warnings).toEqual([])

    await expect(deleteNote(root, { id: created.id, expectedRevision: 0 })).rejects.toMatchObject({ name: 'NotesError', code: 'revision-conflict', status: 409 })
    await deleteNote(root, { id: created.id, expectedRevision: 1 })
    expect((await listNotes(root)).notes).toEqual([])
    await expect(readFile(file, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('keeps optional course/lesson/source association and searches title, body, labels and excerpts', async () => {
    const root = await tempRoot()
    const first = await createNote(root, {
      title: 'Embedding 查表',
      body: '矩阵 E 的第 i 行就是词 i 的向量',
      courseId: 'embedding-lookup',
      courseTitle: '用 NumPy 理解 Embedding 查表',
      lessonId: 'lookup',
      lessonTitle: '查表步骤',
      source: {
        kind: 'selection',
        sourceType: 'readme',
        quote: '建立词表和形状为 (4, 3) 的向量矩阵 E',
        heading: '查表',
        headingId: 'lr-h-2',
        lineStart: 4,
        lineEnd: 6,
        fileIndex: null,
      },
    }, at('2026-12-22T10:00:00.000Z'))
    const second = await createNote(root, { title: 'Python 语法', body: '列表推导式' }, at('2026-12-22T11:00:00.000Z'))
    expect(first.source).toEqual({
      kind: 'selection',
      sourceType: 'readme',
      quote: '建立词表和形状为 (4, 3) 的向量矩阵 E',
      heading: '查表',
      headingId: 'lr-h-2',
      lineStart: 4,
      lineEnd: 6,
      fileIndex: null,
    })

    const all = await listNotes(root)
    expect(all.notes.map(note => note.id)).toEqual([second.id, first.id])
    expect((await listNotes(root, '矩阵')).notes.map(note => note.id)).toEqual([first.id])
    expect((await listNotes(root, '查表')).notes.map(note => note.id)).toEqual([first.id])
    expect((await listNotes(root, '列表 推导')).notes.map(note => note.id)).toEqual([second.id])
    expect((await listNotes(root, '不存在')).notes).toEqual([])

    const cleared = await updateNote(root, { id: first.id, expectedRevision: 0, source: null, courseId: null })
    expect(cleared.source).toBeUndefined()
    expect(cleared.courseId).toBeUndefined()
    expect(cleared.lessonId).toBe('lookup')
  })

  it('serializes concurrent updates so only one writer wins and the other gets revision-conflict', async () => {
    const root = await tempRoot()
    const note = await createNote(root, { title: '并发', body: 'v0' })
    const results = await Promise.allSettled([
      updateNote(root, { id: note.id, expectedRevision: 0, body: 'writer-a' }),
      updateNote(root, { id: note.id, expectedRevision: 0, body: 'writer-b' }),
    ])
    const fulfilled = results.filter((result): result is PromiseFulfilledResult<PersonalNote> => result.status === 'fulfilled')
    const rejected = results.filter((result): result is PromiseRejectedResult => result.status === 'rejected')
    expect(fulfilled).toHaveLength(1)
    expect(rejected).toHaveLength(1)
    expect(rejected[0]?.reason).toMatchObject({ name: 'NotesError', code: 'revision-conflict', status: 409 })
    const winner = fulfilled[0]!.value
    expect(winner.revision).toBe(1)
    expect(['writer-a', 'writer-b']).toContain(winner.body)
    const stored = await listNotes(root)
    expect(stored.notes).toHaveLength(1)
    expect(stored.notes[0]).toMatchObject({ id: note.id, revision: 1, body: winner.body })
  })

  it('validates input and preserves revision boundaries', async () => {
    const root = await tempRoot()
    await expect(createNote(root, { title: '   ' })).rejects.toMatchObject({ name: 'NotesError', code: 'invalid-note' })
    await expect(createNote(root, { title: 'x', source: { kind: 'selection', sourceType: 'readme', quote: '' } })).rejects.toThrow(/source.quote/)
    await expect(updateNote(root, { id: 'note-0123456789abcdef', expectedRevision: 0, title: 'x' })).rejects.toMatchObject({ code: 'note-not-found', status: 404 })
    const note = await createNote(root, { title: 'A' })
    await expect(updateNote(root, { id: note.id, expectedRevision: 9, body: 'x' })).rejects.toMatchObject({ name: 'NotesError', status: 409 })
    await expect(deleteNote(root, { id: '../escape', expectedRevision: 0 })).rejects.toMatchObject({ code: 'invalid-note-id' })
  })

  it('does not touch course files and isolates a corrupt note file with a warning', async () => {
    const root = await tempRoot()
    const courseFile = join(root, 'courses', 'embedding-lookup', 'course.json')
    await mkdir(join(root, 'courses', 'embedding-lookup'), { recursive: true })
    await writeFile(courseFile, '{"schemaVersion":1,"id":"embedding-lookup","title":"Original","lessons":[]}\n')
    const before = await readFile(courseFile, 'utf8')

    const note = await createNote(root, { title: '我的笔记', body: '不会改课程文件' })
    await writeFile(join(root, NOTES_DIR_NAME, 'note-ffffffffffffffff.json'), '{broken json')
    const listed = await listNotes(root)
    expect(listed.notes.map(item => item.id)).toEqual([note.id])
    expect(listed.warnings).toHaveLength(1)
    expect(listed.warnings[0]).toContain('note-ffffffffffffffff.json')
    expect(await readFile(courseFile, 'utf8')).toBe(before)
  })
})

interface TestRoute {
  path: string
  resource?: (request: Request, peer?: unknown) => Promise<Response> | Response
  handler?: (req: unknown, res: unknown, peer?: unknown) => Promise<void>
}

function install(): TestRoute[] {
  const routes: TestRoute[] = []
  apply({
    effect: (callback: () => void | (() => void)) => {
      const dispose = callback()
      return () => { if (typeof dispose === 'function') dispose() }
    },
    webServer: {
      register: (route: TestRoute) => {
        routes.push(route)
        return () => undefined
      },
    },
  } as Parameters<typeof apply>[0])
  return routes
}

async function callPost(route: TestRoute, body: unknown, peer: unknown, method = 'POST'): Promise<{ status: number; json: any }> {
  if (route.handler === undefined) throw new Error('handler missing')
  const chunks = [Buffer.from(JSON.stringify(body))]
  const req = Object.assign((async function* () { for (const chunk of chunks) yield chunk })(), { method })
  let text = ''
  let status = 0
  const headers: Record<string, string> = {}
  const res = {
    set statusCode(value: number) { status = value },
    get statusCode() { return status },
    setHeader(key: string, value: string) { headers[key.toLowerCase()] = value },
    end(chunk?: string) { if (typeof chunk === 'string') text += chunk },
  }
  await route.handler(req, res, peer)
  return { status, json: text === '' ? null : JSON.parse(text) }
}

describe('personal notes Host routes', () => {
  it('serves authenticated list/search and owner-only mutations through the profile library root', async () => {
    const root = await tempRoot()
    process.env.DSH_LEARNING_TUTOR_LIBRARY_DIR = root
    const routes = install()
    const listRoute = routes.find(item => item.path === NOTES_ROUTE)
    const mutateRoute = routes.find(item => item.path === NOTES_MUTATE_ROUTE)
    expect(listRoute?.resource).toBeTypeOf('function')
    expect(listRoute?.handler).toBeUndefined()
    expect(mutateRoute?.handler).toBeTypeOf('function')
    expect(mutateRoute?.resource).toBeUndefined()

    const empty = await listRoute!.resource!(new Request('http://127.0.0.1' + NOTES_ROUTE))
    expect(empty.status).toBe(200)
    expect(empty.headers.get('cache-control')).toBe('no-store')
    expect(await empty.json()).toMatchObject({ notes: [], warnings: [] })

    const unauthorized = await callPost(mutateRoute!, { action: 'create', title: 'x' }, { principal: { kind: 'other' } })
    expect(unauthorized.status).toBe(403)

    const created = await callPost(mutateRoute!, { action: 'create', title: '课程摘录', body: '关键内容', courseId: 'c1', lessonId: 'l1' }, { principal: { kind: 'owner' } })
    expect(created.status).toBe(200)
    const note = created.json.note as PersonalNote
    expect(note).toMatchObject({ title: '课程摘录', body: '关键内容', courseId: 'c1', lessonId: 'l1', revision: 0 })

    const searched = await listRoute!.resource!(new Request('http://127.0.0.1' + NOTES_ROUTE + '?q=' + encodeURIComponent('关键')))
    expect((await searched.json() as { notes: PersonalNote[] }).notes.map(item => item.id)).toEqual([note.id])

    const updated = await callPost(mutateRoute!, { action: 'update', id: note.id, expectedRevision: 0, title: '更新', body: '新内容' }, { principal: { kind: 'owner' } })
    expect(updated.status).toBe(200)
    expect(updated.json.note).toMatchObject({ id: note.id, title: '更新', body: '新内容', revision: 1 })
    const conflict = await callPost(mutateRoute!, { action: 'update', id: note.id, expectedRevision: 0, title: '冲突' }, { principal: { kind: 'owner' } })
    expect(conflict.status).toBe(409)
    expect(conflict.json).toMatchObject({ code: 'revision-conflict' })

    const deleted = await callPost(mutateRoute!, { action: 'delete', id: note.id, expectedRevision: 1 }, { principal: { kind: 'owner' } })
    expect(deleted.status).toBe(200)
    expect(deleted.json).toEqual({ deleted: { id: note.id } })

    const missing = await callPost(mutateRoute!, { action: 'delete', id: note.id, expectedRevision: 1 }, { principal: { kind: 'owner' } })
    expect(missing.status).toBe(404)
    const invalidAction = await callPost(mutateRoute!, { action: 'archive' }, { principal: { kind: 'owner' } })
    expect(invalidAction.status).toBe(400)
    const methodNotAllowed = await callPost(mutateRoute!, {}, { principal: { kind: 'owner' } }, 'GET')
    expect(methodNotAllowed.status).toBe(405)
  })
})
