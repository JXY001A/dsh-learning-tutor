// @vitest-environment jsdom
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { LessonReader } from '@/client/components/LessonReader'
import { ZH } from '@/client/i18n/dictionaries'
import type { Translate } from '@/client/types'
import {
  AUTHOR_CONFIRM_ROUTE,
  AUTHOR_CONTINUE_ROUTE,
  AUTHOR_DRAFTS_ROUTE,
  AUTHOR_GENERATE_ROUTE,
  AUTHOR_PUBLISH_ROUTE,
  AUTHOR_REBIND_ROUTE,
  AUTHOR_STATUS_ROUTE,
  AUTHOR_STYLE_ROUTE,
  IMPORT_PREVIEW_ROUTE,
  IMPORT_ROUTE,
  LIBRARY_ROUTE,
} from '@/shared/constants'
import {
  addStyleFeedback,
  claimFirstLesson,
  claimNextLesson,
  confirmOutline,
  continueDraftGeneration,
  createDraft,
  publishDraft,
  readDraft,
  readDraftSnapshot,
  readDraftStatusSnapshot,
  readLibraryWithDrafts,
  rebindFirstLessonSession,
  requestFirstLessonContinuation,
  requestRemainingContinuation,
  saveOutline,
  writeFirstLesson,
  writeNextLesson,
  type AuthorSessionController,
} from '../../src/host/author.js'

const t: Translate = (key, params) => (ZH[key as keyof typeof ZH] ?? key).replace(/\{(\w+)\}/g, (_, name: string) => String(params?.[name] ?? `{${name}}`))
const roots: string[] = []

beforeAll(() => {
  class ResizeObserverStub { observe() {} unobserve() {} disconnect() {} }
  vi.stubGlobal('ResizeObserver', ResizeObserverStub)
  Element.prototype.scrollIntoView = vi.fn()
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }) as unknown as typeof window.matchMedia
})

afterEach(async () => {
  cleanup()
  vi.unstubAllGlobals()
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

const content = [
  '# 为什么需要 Embedding？',
  '',
  '学完这一课，你将能够说明 Embedding 为什么能表示语义。',
  '',
  '## 先看一个例子',
  '',
  '计算机不能直接把“猫”和“狗”两个字符串相乘。我们可以把词变成数字向量，再用向量方向近似语义接近。',
  '下面是一个最小的二维坐标例子：',
  '',
  '```python',
  'points = {"猫": [0.9, 0.8], "狗": [0.85, 0.75]}',
  'print(points["猫"])',
  '```',
  '',
  '## 练习',
  '',
  '把四个词放到二维坐标里，并解释哪两个词应该更近，为什么。先自己尝试，再打开答案。',
  '',
  '<details><summary>参考答案</summary>',
  '猫和狗可以更近，因为它们经常出现在相似语境中。这里的坐标是玩具例子，不是真实训练结果。',
  '</details>',
  '',
  '## 检查点',
  '',
  '不看上文，回答：为什么不能直接用字符串做语义计算？预期输出是“因为字符串没有可比较的连续表示”。',
  '',
  '## 常见错误',
  '',
  '把向量长度当成唯一的相似度标准是常见错误；比较方向时通常看余弦相似度。不要把玩具坐标当成训练好的真实 Embedding，真正有用的向量通常来自大规模数据上的训练。下一课我们会把词放进词表和矩阵，看看每一行住着什么。',
].join('\n')

const handoff = {
  lessonId: 'first', title: '为什么需要 Embedding？',
  taught: ['Embedding 把词变成向量'],
  terms: [{ term: 'Embedding', meaning: '用数字向量表示符号' }],
  functions: [], variables: [{ name: 'points', meaning: '词到坐标的映射' }],
  exampleFiles: ['examples/points.py'], exercises: ['把四个词放到二维坐标'], reusableForNext: ['向量方向近似语义接近'], nextPrerequisites: ['能解释 Embedding 的作用'],
}

function outline(goal = '从零理解 Embedding 并实现一个查表函数') {
  return {
    title: 'Embedding 入门', goal, audience: '有 Python 基础的前端工程师', learnerBackground: '熟悉 JavaScript，有一点 Python 基础',
    assumptions: ['数学推导控制在直觉层面'], prerequisites: ['Python 基本语法'], outcomes: ['解释 Embedding 的用途', '实现查表函数'],
    teachingStrategy: '示例驱动 + 代码实践', technicalEnvironment: 'Python 3.11 + NumPy 2.x', finalOutcome: '实现 lookup(ids)',
    lessons: [{ id: 'first', title: '为什么需要 Embedding？', objective: '用例子说明向量表示', keyConcepts: ['Embedding', '向量'], practice: '把四个词放到二维坐标', checkpoint: '能解释向量为什么能表示语义', dependsOn: [], estimatedMinutes: 20 }],
  }
}

function ok(value: unknown) {
  return { ok: true, status: 200, json: async () => value }
}

async function selectTab(label: string) {
  fireEvent.click(await screen.findByRole('tab', { name: new RegExp(label) }))
}

async function openDraftDetails() {
  const buttons = await screen.findAllByRole('button', { name: t('draft.details') })
  fireEvent.click(buttons[0]!)
}

describe('course draft UI', () => {
  it('shows the draft, confirms through the owner UI, continues in the bound session, then opens the first lesson in the existing Reader', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-lt-author-ui-'))
    roots.push(root)
    const draft = await createDraft(root, { goal: '理解 Embedding', profileName: 'test', sessionId: 'bound-session' })
    await saveOutline(root, { draftId: draft.draftId, expectedRevision: 0, outline: outline() })
    let snapshot = await readLibraryWithDrafts(root)
    let promptCalls = 0
    let promptRequestId = ''
    const controller: AuthorSessionController = { async prompt(request) { promptCalls += 1; promptRequestId = request.requestId; return { accepted: true } } }

    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      const method = init?.method ?? 'GET'
      if (url.endsWith(LIBRARY_ROUTE) && method === 'GET') return ok(snapshot)
      if (url.endsWith(AUTHOR_STATUS_ROUTE) && method === 'GET') return ok(await readDraftStatusSnapshot(root))
      if (url.endsWith(AUTHOR_DRAFTS_ROUTE) && method === 'GET') return ok(await readDraftSnapshot(root))
      if (method === 'POST' && url.endsWith(AUTHOR_REBIND_ROUTE)) throw new Error('unexpected rebind in this test')
      if (method === 'POST' && (url.endsWith(AUTHOR_CONFIRM_ROUTE) || url.endsWith(AUTHOR_CONTINUE_ROUTE))) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { draftId: string; revision: number }
        if (url.endsWith(AUTHOR_CONFIRM_ROUTE)) await confirmOutline(root, body.draftId, body.revision)
        const continuation = await requestFirstLessonContinuation(root, body.draftId, body.revision, controller, { retry: url.endsWith(AUTHOR_CONTINUE_ROUTE) })
        snapshot = await readLibraryWithDrafts(root)
        return ok({ draft: snapshot.drafts?.[0], library: snapshot, started: continuation.started, ...(continuation.error === undefined ? {} : { continuationError: continuation.error }) })
      }
      if (url.endsWith(IMPORT_PREVIEW_ROUTE)) return ok({ available: false })
      if (url.endsWith(IMPORT_ROUTE)) throw new Error('unexpected import')
      throw new Error('unexpected fetch: ' + url)
    }))

    render(<LessonReader t={t} />)
    await selectTab(t('library.tab.drafts'))
    const confirmButton = await screen.findByRole('button', { name: t('draft.confirm') })
    expect(screen.getByText(t('draft.status.outline_draft'))).toBeTruthy()
    fireEvent.click(confirmButton)
    await waitFor(() => expect(promptCalls).toBe(1))
    expect(await screen.findByText(t('draft.status.generating_first_lesson'))).toBeTruthy()
    expect(screen.getByRole('button', { name: t('draft.stop') })).toBeTruthy()
    await openDraftDetails()
    expect(screen.queryByRole('button', { name: t('draft.retry') })).toBeNull()
    expect(screen.queryByRole('button', { name: t('outline.continueFirst') })).toBeNull()
    expect(screen.queryByRole('button', { name: t('outline.continueRemaining') })).toBeNull()

    const draftNow = (await readDraft(root, draft.draftId)).draft
    const claimed = await claimFirstLesson(root, { draftId: draft.draftId, expectedRevision: draftNow.revision, requestId: promptRequestId })
    await writeFirstLesson(root, {
      draftId: draft.draftId, expectedRevision: draftNow.revision, attemptId: claimed.attemptId,
      lessonId: 'first', content, handoff,
      examples: [{ path: 'examples/points.py', content: 'points = {"猫": [0.9, 0.8]}\n' }],
    })
    expect((await readDraft(root, draft.draftId)).draft.status).toBe('course_review')
    snapshot = await readLibraryWithDrafts(root)
    expect(snapshot.drafts?.[0]).toMatchObject({ status: 'course_review', canPublish: true })
    fireEvent.click(screen.getByRole('button', { name: t('library.more') }))
    fireEvent.click(screen.getByRole('menuitem', { name: t('action.refresh') }))
    await screen.findByRole('button', { name: t('draft.publish') }, { timeout: 4500 })
    await openDraftDetails()
    const previewButton = await screen.findByRole('button', { name: t('preview.openPreview') }, { timeout: 4500 })
    expect(screen.getByText(t('draft.fullQualityPassed', { count: 1 }))).toBeTruthy()
    fireEvent.click(previewButton)
    expect(await screen.findByRole('heading', { name: '为什么需要 Embedding？', level: 1 })).toBeTruthy()
    const codeTab = screen.getByRole('tab', { name: t('view.code') })
    fireEvent.mouseDown(codeTab, { button: 0, ctrlKey: false })
    expect(await screen.findByText(/points\s*=/)).toBeTruthy()
  })

  it('offers an explicit new-session recovery when the original session failed, without changing the draft revision', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-lt-author-ui-rebind-'))
    roots.push(root)
    const draft = await createDraft(root, { goal: '理解 Embedding', profileName: 'test', sessionId: 'missing-session' })
    await saveOutline(root, { draftId: draft.draftId, expectedRevision: 0, outline: outline() })
    await confirmOutline(root, draft.draftId, 1)
    await requestFirstLessonContinuation(root, draft.draftId, 1, { prompt: async () => { throw new Error('session not found') } })
    let snapshot = await readLibraryWithDrafts(root)
    let creates = 0
    let prompts = 0
    const controller: AuthorSessionController = {
      async prompt() { prompts += 1; return { accepted: true } },
      async create() { creates += 1; return { sessionId: 'replacement-session', agentPreset: 'course-author' } },
    }

    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      const method = init?.method ?? 'GET'
      if (url.endsWith(LIBRARY_ROUTE) && method === 'GET') return ok(snapshot)
      if (url.endsWith(AUTHOR_STATUS_ROUTE) && method === 'GET') return ok(await readDraftStatusSnapshot(root))
      if (url.endsWith(AUTHOR_DRAFTS_ROUTE) && method === 'GET') return ok(await readDraftSnapshot(root))
      if (method === 'POST' && url.endsWith(AUTHOR_REBIND_ROUTE)) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { draftId: string; revision: number }
        expect(body).toMatchObject({ confirm: true })
        const result = await rebindFirstLessonSession(root, body.draftId, body.revision, controller)
        snapshot = await readLibraryWithDrafts(root)
        return ok({ draft: snapshot.drafts?.[0], library: snapshot, started: result.started, ...(result.error === undefined ? {} : { continuationError: result.error }) })
      }
      if (url.endsWith(IMPORT_PREVIEW_ROUTE)) return ok({ available: false })
      throw new Error('unexpected fetch: ' + url)
    }))

    render(<LessonReader t={t} />)
    await selectTab(t('library.tab.drafts'))
    expect(await screen.findByText(t('draft.status.needs_retry'))).toBeTruthy()
    await openDraftDetails()
    const rebindButton = screen.getByRole('button', { name: t('draft.rebindSession') })
    expect(screen.getByText(t('draft.rebindHint'))).toBeTruthy()
    fireEvent.click(rebindButton)
    await waitFor(() => expect(creates).toBe(1))
    expect(prompts).toBe(1)
    expect(await screen.findByText(t('draft.status.generating_first_lesson'))).toBeTruthy()
    const after = await readDraft(root, draft.draftId)
    expect(after.draft.sessionId).toBe('replacement-session')
    expect(after.draft.revision).toBe(1)
    expect(after.draft.confirmedRevision).toBe(1)
  })

  it('polls the lightweight status endpoint and refreshes only draft data when generation completes', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-lt-author-ui-poll-'))
    roots.push(root)
    const draft = await createDraft(root, { goal: '理解 Embedding', profileName: 'test', sessionId: 'poll-session' })
    await saveOutline(root, { draftId: draft.draftId, expectedRevision: 0, outline: outline() })
    await confirmOutline(root, draft.draftId, 1)
    let generatedRequestId = ''
    const controller: AuthorSessionController = {
      async prompt(request) { generatedRequestId = request.requestId; return { accepted: true } },
    }
    await requestFirstLessonContinuation(root, draft.draftId, 1, controller)
    let libraryCalls = 0
    let statusCalls = 0
    let draftsCalls = 0
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      const method = init?.method ?? 'GET'
      if (url.endsWith(LIBRARY_ROUTE) && method === 'GET') {
        libraryCalls += 1
        return ok(await readLibraryWithDrafts(root))
      }
      if (url.endsWith(AUTHOR_STATUS_ROUTE) && method === 'GET') {
        statusCalls += 1
        return ok(await readDraftStatusSnapshot(root))
      }
      if (url.endsWith(AUTHOR_DRAFTS_ROUTE) && method === 'GET') {
        draftsCalls += 1
        return ok(await readDraftSnapshot(root))
      }
      if (url.endsWith(IMPORT_PREVIEW_ROUTE)) return ok({ available: false })
      throw new Error('unexpected fetch: ' + url)
    }))

    render(<LessonReader t={t} />)
    await selectTab(t('library.tab.generating'))
    await screen.findByText(t('draft.status.generating_first_lesson'))
    await waitFor(() => expect(statusCalls).toBeGreaterThanOrEqual(1), { timeout: 3500 })
    expect(libraryCalls).toBe(1)
    expect(draftsCalls).toBe(0)

    const claimed = await claimFirstLesson(root, { draftId: draft.draftId, expectedRevision: 1, requestId: generatedRequestId })
    await writeFirstLesson(root, {
      draftId: draft.draftId, expectedRevision: 1, attemptId: claimed.attemptId, lessonId: 'first', content, handoff,
      examples: [{ path: 'examples/points.py', content: 'points = {"猫": [0.9, 0.8]}\n' }],
    })
    const previewButton = await screen.findByRole('button', { name: t('draft.publish') }, { timeout: 4500 })
    expect(previewButton).toBeTruthy()
    expect(statusCalls).toBeGreaterThanOrEqual(2)
    expect(draftsCalls).toBe(1)
    expect(libraryCalls).toBe(1)
  })

  it('generates remaining lessons from the first-lesson preview and saves the full draft to the library only after the owner clicks', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-lt-author-full-ui-'))
    roots.push(root)
    const firstLesson = outline().lessons[0]!
    const fullOutline = {
      ...outline(),
      lessons: [
        firstLesson,
        { id: 'second', title: '做一张查表', objective: '理解词表与矩阵行', keyConcepts: ['词表', '索引'], practice: '写出索引矩阵', checkpoint: '能说出 X[2] 是哪一行', dependsOn: ['first'], estimatedMinutes: 25 },
        { id: 'third', title: '写完整查找函数', objective: '实现 lookup(ids)', keyConcepts: ['fancy indexing', 'shape'], practice: '实现 lookup', checkpoint: '返回形状正确', dependsOn: ['second'], estimatedMinutes: 30 },
      ],
    }
    const draft = await createDraft(root, { goal: '理解 Embedding', profileName: 'test', sessionId: 'bound-session' })
    const saved = await saveOutline(root, { draftId: draft.draftId, expectedRevision: 0, outline: fullOutline })
    await confirmOutline(root, draft.draftId, saved.revision)
    const promptCalls: string[] = []
    const controller: AuthorSessionController = { async prompt(request) { promptCalls.push(request.requestId); return { accepted: true } } }
    await requestFirstLessonContinuation(root, draft.draftId, saved.revision, controller)
    const firstClaim = await claimFirstLesson(root, { draftId: draft.draftId, expectedRevision: saved.revision, requestId: promptCalls[0]! })
    await writeFirstLesson(root, {
      draftId: draft.draftId, expectedRevision: saved.revision, attemptId: firstClaim.attemptId, lessonId: 'first', content, handoff,
      examples: [{ path: 'examples/points.py', content: 'points = {"猫": [0.9, 0.8]}\n' }],
    })
    let snapshot = await readLibraryWithDrafts(root)
    let publishBody: Record<string, unknown> | null = null

    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      const method = init?.method ?? 'GET'
      if (url.endsWith(LIBRARY_ROUTE) && method === 'GET') return ok(snapshot)
      if (url.endsWith(AUTHOR_STATUS_ROUTE) && method === 'GET') return ok(await readDraftStatusSnapshot(root))
      if (url.endsWith(AUTHOR_DRAFTS_ROUTE) && method === 'GET') return ok(await readDraftSnapshot(root))
      if (method === 'POST' && url.endsWith(AUTHOR_STYLE_ROUTE)) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { draftId: string; revision: number; feedback: string }
        await addStyleFeedback(root, body.draftId, body.revision, body.feedback)
        snapshot = await readLibraryWithDrafts(root)
        return ok({ draft: snapshot.drafts?.[0], library: snapshot, started: false })
      }
      if (method === 'POST' && url.endsWith(AUTHOR_GENERATE_ROUTE)) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { draftId: string; revision: number }
        const continuation = await requestRemainingContinuation(root, body.draftId, body.revision, controller)
        snapshot = await readLibraryWithDrafts(root)
        return ok({ draft: snapshot.drafts?.[0], library: snapshot, started: continuation.started, ...(continuation.error === undefined ? {} : { continuationError: continuation.error }) })
      }
      if (method === 'POST' && url.endsWith(AUTHOR_CONTINUE_ROUTE)) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { draftId: string; revision: number }
        const continuation = await continueDraftGeneration(root, body.draftId, body.revision, controller)
        snapshot = await readLibraryWithDrafts(root)
        return ok({ draft: snapshot.drafts?.[0], library: snapshot, started: continuation.started, ...(continuation.error === undefined ? {} : { continuationError: continuation.error }) })
      }
      if (method === 'POST' && url.endsWith(AUTHOR_PUBLISH_ROUTE)) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { draftId: string; revision: number; confirm?: boolean }
        publishBody = body
        expect(body.confirm).toBe(true)
        await publishDraft(root, body.draftId, body.revision)
        snapshot = await readLibraryWithDrafts(root)
        return ok({ draft: snapshot.drafts?.[0], library: snapshot, started: false })
      }
      if (url.endsWith(IMPORT_PREVIEW_ROUTE)) return ok({ available: false })
      throw new Error('unexpected fetch: ' + url)
    }))

    render(<LessonReader t={t} />)
    await selectTab(t('library.tab.drafts'))
    const readFirst = await screen.findByRole('button', { name: t('draft.readFirstLesson') })
    expect(readFirst).toBeTruthy()
    // Nothing is in the formal library yet.
    expect(snapshot.courses).toEqual([])

    // Lightweight natural-language teaching style feedback is stored as a course-level contract.
    await openDraftDetails()
    fireEvent.click(screen.getByRole('button', { name: t('draft.adjustStyle') }))
    const styleInput = screen.getByRole('textbox', { name: t('draft.adjustStyle') })
    fireEvent.change(styleInput, { target: { value: '数学推导太难了，请增加直观解释和具体步骤。' } })
    fireEvent.click(screen.getByRole('button', { name: t('draft.styleSubmit') }))
    await waitFor(() => expect(snapshot.drafts?.[0]?.styleNotes).toEqual(['数学推导太难了，请增加直观解释和具体步骤。']))
    expect((await screen.findAllByText('数学推导太难了，请增加直观解释和具体步骤。')).length).toBeGreaterThan(0)
    expect(snapshot.drafts?.[0]?.revision).toBe(saved.revision)
    expect(snapshot.drafts?.[0]?.styleNotes).toHaveLength(1)

    const generate = screen.getByRole('button', { name: t('draft.generateRemaining') })
    fireEvent.click(generate)
    await screen.findByText(t('draft.status.generating_remaining'), {}, { timeout: 5000 })
    expect(screen.getByRole('button', { name: t('draft.stop') })).toBeTruthy()
    expect(screen.getAllByText(t('draft.lessonState.validated')).length).toBeGreaterThanOrEqual(1)
    expect(promptCalls).toHaveLength(2)
    const remainingRequestId = promptCalls[1]!
    expect(remainingRequestId).toContain('course-remaining-')

    const remaining = [
      { id: 'second', title: '做一张查表', exampleFiles: [] as string[] },
      { id: 'third', title: '写完整查找函数', exampleFiles: [] as string[] },
    ]
    for (const lesson of remaining) {
      const claimed = await claimNextLesson(root, { draftId: draft.draftId, expectedRevision: saved.revision, requestId: remainingRequestId })
      expect(claimed.lesson.id).toBe(lesson.id)
      await writeNextLesson(root, {
        draftId: draft.draftId, expectedRevision: saved.revision, attemptId: claimed.attemptId, lessonId: lesson.id, content,
        handoff: { ...handoff, lessonId: lesson.id, title: lesson.title, exampleFiles: lesson.exampleFiles },
      })
    }
    expect((await readLibraryWithDrafts(root)).courses).toEqual([])

    const publish = await screen.findByRole('button', { name: t('draft.publish') }, { timeout: 4500 })
    if (screen.queryByText(t('draft.fullQualityPassed', { count: 3 })) === null) await openDraftDetails()
    expect(screen.getByText(t('draft.fullQualityPassed', { count: 3 }))).toBeTruthy()
    expect(screen.getByRole('button', { name: t('preview.openPreview') })).toBeTruthy()
    expect(screen.queryByRole('button', { name: t('draft.generateRemaining') })).toBeNull()
    expect(promptCalls).toHaveLength(2)

    fireEvent.click(publish)
    expect(await screen.findByRole('button', { name: t('library.openCourse', { title: 'Embedding 入门' }) })).toBeTruthy()
    expect(await screen.findByText(t('draft.publishDone'))).toBeTruthy()
    expect(publishBody).toMatchObject({ draftId: draft.draftId, revision: saved.revision, confirm: true })
    expect(snapshot.courses.map(course => course.id)).toEqual(['embedding'])
    expect(snapshot.courses[0]?.lessons).toHaveLength(3)
    expect((await readDraft(root, draft.draftId)).draft.status).toBe('published')
  })

})
