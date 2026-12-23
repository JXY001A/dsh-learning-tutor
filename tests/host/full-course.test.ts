import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { Readable } from 'node:stream'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  addStyleFeedback,
  claimFirstLesson,
  claimNextLesson,
  confirmOutline,
  continueDraftGeneration,
  createDraft,
  draftView,
  inspectDraftQuality,
  publishDraft,
  readDraft,
  rebindDraftSession,
  readDraftStatusSnapshot,
  readLibraryWithDrafts,
  requestFirstLessonContinuation,
  requestRemainingContinuation,
  saveOutline,
  stopDraftGeneration,
  writeFirstLesson,
  writeNextLesson,
  writeDraft,
  type AuthorSessionController,
  type StoredDraft,
} from '../../src/host/author.js'
import { loadLibraryCourse } from '../../src/host/course-pack.js'
import { apply } from '../../src/host/index.js'
import { AUTHOR_CONTINUE_ROUTE, AUTHOR_GENERATE_ROUTE, AUTHOR_PUBLISH_ROUTE, AUTHOR_STOP_ROUTE, AUTHOR_STYLE_ROUTE } from '../../src/shared/constants.js'

const roots: string[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

async function makeRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-lt-full-course-'))
  roots.push(root)
  return root
}

const courseOutline = {
  title: 'Python Embedding Lab',
  goal: '从零理解 Embedding 并亲手实现查表。',
  audience: '有 Python 基础的学习者',
  learnerBackground: '了解列表与函数',
  assumptions: ['使用本地 Python 3.11'],
  prerequisites: ['Python 基础'],
  outcomes: ['解释向量查表', '实现 lookup(ids)'],
  teachingStrategy: '示例驱动 + 小步练习',
  technicalEnvironment: 'Python 3.11 + NumPy 2.x',
  finalOutcome: '实现可复用的 lookup(ids)',
  lessons: [
    { id: 'first', title: '为什么需要 Embedding？', objective: '用例子说明向量表示', keyConcepts: ['Embedding', '向量'], practice: '把四个词放到二维坐标', checkpoint: '能解释向量为什么能表示语义', dependsOn: [], estimatedMinutes: 20 },
    { id: 'second', title: '做一张查表', objective: '理解词表与矩阵行', keyConcepts: ['词表', '索引', '形状'], practice: '写出四个词的索引矩阵', checkpoint: '能说出 X[2] 是哪一行', dependsOn: ['first'], estimatedMinutes: 25 },
    { id: 'third', title: '写完整查找函数', objective: '实现并验证 lookup(ids)', keyConcepts: ['fancy indexing', 'shape'], practice: '实现 lookup([0, 2])', checkpoint: '返回形状为 (2, 4)', dependsOn: ['second'], estimatedMinutes: 30 },
  ],
}

function contentFor(topic: string): string {
  return [
    '# ' + topic,
    '',
    '学完这一课，你将能够用自己的话解释本课的核心概念，并独立完成一个可以检查结果的小练习。',
    '',
    '## 从一个具体问题开始',
    '',
    '先不要背定义。假设你手里有一张表，每一行是一组数字，每一列代表一个可以比较的特征。',
    '我们要解决的问题是：给定一个编号，怎样准确取出表中的那一行，并确认取出的形状符合预期。',
    '理解这个问题的关键在于区分“编号”“行号”和“这一行里的数字”三件事，它们分别对应不同的数据结构。',
    '如果跳过这一步直接写代码，最常见的后果是把行号和列号混在一起，导致取出的数据形状不对。',
    '',
    '## 小步示例',
    '',
    '```python',
    'rows = [[0.1, 0.2, 0.3, 0.4], [0.5, 0.6, 0.7, 0.8], [0.9, 1.0, 1.1, 1.2]]',
    'print(rows[1])',
    '```',
    '',
    '上面的代码会输出第二行。请你先预测输出，再把编号换成二，观察结果发生了什么变化。',
    '这种先预测再验证的习惯，可以帮助你更快发现自己对索引和形状的误解，也能让调试更有方向。',
    '在真实项目里，我们通常不会手写这张表，而是用矩阵一次性表示很多行，并让函数接收一组编号。',
    '',
    '## 练习：先预测再验证',
    '',
    '请写一行代码取出上表中的第一行，并说明为什么这样写。先自己尝试，再打开参考答案。',
    '',
    '<details><summary>参考答案</summary>',
    '使用 rows[0] 即可取出第一行。因为 Python 的下标从零开始，第一个元素对应的下标是零。',
    '预期输出是包含四个小数的列表；如果你的输出是单个数字，说明你多取了一层下标。',
    '</details>',
    '',
    '## 检查点',
    '',
    '不看上文，回答：为什么下标零对应第一行？预期结果是能说出“下标表示相对起点的偏移量”。',
    '如果你的回答不清楚，请回到小步示例重新预测一次输出，并记录你的预测与实际结果。',
    '',
    '## 常见错误',
    '',
    '把行号和这一行里的值混为一谈，会导致后续计算全部出错；取出一行后先检查长度和形状。',
    '另一个常见错误是一次取多个编号时忘记结果会多出一维，写函数前先写下输入与输出的形状约定。',
    '这一课的方法会在下一课继续使用：我们会把同样的索引规则应用到矩阵和批量查询上。',
  ].join('\n')
}

function handoffFor(lesson: { id: string; title: string }, examples: string[] = []) {
  return {
    lessonId: lesson.id,
    title: lesson.title,
    taught: ['能用具体例子解释本课概念', '能独立完成练习并自查'],
    terms: [{ term: '索引', meaning: '用来定位数据位置的编号' }],
    functions: [],
    variables: [{ name: 'rows', meaning: '示例中使用的小型数据表' }],
    exampleFiles: examples,
    exercises: ['预测并验证索引结果'],
    reusableForNext: ['先预测输出再验证的习惯'],
    nextPrerequisites: ['能说明索引从零开始'],
    exampleLimitations: ['示例是手工构造的小数据，只用于演示索引规则。'],
    continuityNotes: ['下一课继续使用从零开始的索引与先预测再验证的方法。'],
    notYetTaught: ['批量查询的性能与边界处理尚未讲解。'],
  }
}

interface Spy extends AuthorSessionController { calls: Array<{ requestId: string; sessionId: string; text: string }> }
function controllerSpy(): Spy {
  const calls: Array<{ requestId: string; sessionId: string; text: string }> = []
  return {
    calls,
    async prompt(request) {
      calls.push({ requestId: request.requestId, sessionId: request.sessionId, text: request.content[0]?.text ?? '' })
      return { accepted: true }
    },
  }
}

async function draftAtFirstReview(root: string) {
  const draft = await createDraft(root, { goal: '学习 Embedding', profileName: 'test-profile', sessionId: 'session-1' })
  const saved = await saveOutline(root, { draftId: draft.draftId, expectedRevision: 0, outline: courseOutline })
  await confirmOutline(root, saved.draftId, saved.revision)
  const controller = controllerSpy()
  const continuation = await requestFirstLessonContinuation(root, saved.draftId, saved.revision, controller)
  if (!continuation.started) throw new Error('first continuation did not start')
  const requestId = controller.calls[0]!.requestId
  const claimed = await claimFirstLesson(root, { draftId: saved.draftId, expectedRevision: saved.revision, requestId })
  await writeFirstLesson(root, {
    draftId: saved.draftId,
    expectedRevision: saved.revision,
    attemptId: claimed.attemptId,
    lessonId: 'first',
    content: contentFor('为什么需要 Embedding？'),
    examples: [{ path: 'examples/points.py', content: 'points = {"猫": [0.9, 0.8]}\n' }],
    handoff: handoffFor(courseOutline.lessons[0]!, ['examples/points.py']),
  })
  return { draftId: saved.draftId, revision: saved.revision, controller }
}

async function completeRemaining(root: string, draftId: string, revision: number, controller: Spy): Promise<StoredDraft> {
  const started = await requestRemainingContinuation(root, draftId, revision, controller)
  if (!started.started) throw new Error('remaining continuation did not start: ' + (started.error ?? ''))
  const requestId = controller.calls[controller.calls.length - 1]!.requestId
  for (const lesson of courseOutline.lessons.slice(1)) {
    const claimed = await claimNextLesson(root, { draftId, expectedRevision: revision, requestId })
    expect(claimed.lesson.id).toBe(lesson.id)
    await writeNextLesson(root, {
      draftId,
      expectedRevision: revision,
      attemptId: claimed.attemptId,
      lessonId: lesson.id,
      content: contentFor(lesson.title),
      handoff: handoffFor(lesson),
    })
  }
  return (await readDraft(root, draftId)).draft
}

describe('M1.2 remaining-lesson generation', () => {
  it('generates remaining lessons in order, keeps invalid submissions out of files, and saves the complete pack atomically', async () => {
    const root = await makeRoot()
    const { draftId, revision, controller } = await draftAtFirstReview(root)
    let current = (await readDraft(root, draftId)).draft
    let view = draftView(current)
    expect(current.status).toBe('first_lesson_review')
    expect(view.generatedLessons.map(item => item.lessonId)).toEqual(['first'])
    expect(view.canGenerateRemaining).toBe(true)
    expect(view.canPublish).toBe(false)
    expect(view.phase).toBe('remaining_lessons')

    // Publishing is impossible before every lesson exists.
    await expect(publishDraft(root, draftId, revision)).rejects.toMatchObject({ code: 'invalid-state' })

    const started = await requestRemainingContinuation(root, draftId, revision, controller)
    expect(started.started).toBe(true)
    expect(started.draft.status).toBe('generating_remaining')
    expect(started.draft.continuation).toMatchObject({ kind: 'remaining_lessons', state: 'requested' })
    const requestId = controller.calls[1]!.requestId
    expect(controller.calls[1]!.text).toContain('course_claim_next_lesson')
    expect(controller.calls[1]!.text).toContain('revision: ' + revision)
    // Clicking generate again while the request is active does not enqueue another prompt.
    const repeated = await requestRemainingContinuation(root, draftId, revision, controller)
    expect(repeated.started).toBe(false)
    expect(controller.calls).toHaveLength(2)

    const claimed = await claimNextLesson(root, { draftId, expectedRevision: revision, requestId })
    expect(claimed.lesson.id).toBe('second')
    expect(claimed.attemptId).toMatch(/^attempt-/)
    expect(claimed.handoffs.map(item => item.lessonId)).toEqual(['first'])
    const claimedAgain = await claimNextLesson(root, { draftId, expectedRevision: revision, requestId })
    expect(claimedAgain.attemptId).toBe(claimed.attemptId)
    await expect(claimNextLesson(root, { draftId, expectedRevision: revision, requestId: 'other-task' }))
      .rejects.toMatchObject({ code: 'request-stale' })

    // An invalid submission for the wrong lesson writes nothing and stays retryable with the same attempt.
    await expect(writeNextLesson(root, {
      draftId, expectedRevision: revision, attemptId: claimed.attemptId, lessonId: 'third', content: '# 太短', handoff: handoffFor(courseOutline.lessons[2]!),
    })).rejects.toMatchObject({ code: 'lesson-invalid' })
    let missing: unknown
    try {
      await stat(join(root, '.drafts', draftId, 'lessons', 'second', 'README.md'))
    } catch (error) {
      missing = error
    }
    expect((missing as NodeJS.ErrnoException).code).toBe('ENOENT')

    current = await writeNextLesson(root, {
      draftId, expectedRevision: revision, attemptId: claimed.attemptId, lessonId: 'second', content: contentFor('做一张查表'),
      examples: [{ path: 'examples/table.py', content: 'rows = [[0.1, 0.2]]\n' }], handoff: handoffFor(courseOutline.lessons[1]!, ['examples/table.py']),
    })
    expect(current.status).toBe('generating_remaining')
    expect(current.lessons.map(item => item.lessonId)).toEqual(['first', 'second'])
    expect(current.metrics.remainingAttempts).toBe(2)
    expect(current.metrics.retryCount).toBe(1)
    expect(current.metrics.firstLessonAttempts).toBe(1)
    view = draftView(current)
    expect(view.generatedLessons.map(item => item.lessonId)).toEqual(['first', 'second'])
    expect(view.canPublish).toBe(false)
    expect(view.previewLessonKey).toBe('preview-' + draftId + '/first')
    expect(await readFile(join(root, '.drafts', draftId, 'lessons', 'second', 'examples', 'table.py'), 'utf8')).toContain('rows')

    const third = await claimNextLesson(root, { draftId, expectedRevision: revision, requestId })
    expect(third.lesson.id).toBe('third')
    expect(third.attemptId).toBe(claimed.attemptId)
    expect(third.handoffs.map(item => item.lessonId)).toEqual(['second'])
    expect(third.handoffs[0]?.continuityNotes?.length).toBeGreaterThan(0)

    current = await writeNextLesson(root, {
      draftId, expectedRevision: revision, attemptId: third.attemptId, lessonId: 'third', content: contentFor('写完整查找函数'),
      handoff: handoffFor(courseOutline.lessons[2]!),
    })
    expect(current.status).toBe('course_review')
    expect(current.generation).toBeNull()
    expect(current.continuation).toBeNull()
    expect(current.timings.fullCourseGenerateMs).not.toBeNull()
    expect(current.lessons).toHaveLength(3)
    await expect(claimNextLesson(root, { draftId, expectedRevision: revision, requestId })).rejects.toMatchObject({ code: 'course-complete' })

    // The full draft is previewable but still absent from courses/.
    const beforePublish = await readLibraryWithDrafts(root)
    expect(beforePublish.courses).toEqual([])
    expect(beforePublish.drafts?.[0]).toMatchObject({ status: 'course_review', canPublish: true, publishedCourseId: null })
    expect(beforePublish.drafts?.[0]?.generatedLessons).toHaveLength(3)
    expect(beforePublish.draftCourses?.[0]?.lessons.map(lesson => lesson.id)).toEqual(['first', 'second', 'third'])
    expect(beforePublish.draftCourses?.[0]?.lessons[1]?.code[0]?.name).toBe('examples/table.py')

    const published = await publishDraft(root, draftId, revision)
    expect(published.status).toBe('published')
    expect(published.publication).toMatchObject({ courseId: 'python-embedding-lab', revision, lessonCount: 3 })
    const manifestText = await readFile(join(root, 'courses', 'python-embedding-lab', 'course.json'), 'utf8')
    const manifest = JSON.parse(manifestText) as { id: string; provenance: { origin: string; promptVersion: string; source: string }; lessons: Array<{ id: string; examples: string[]; dependsOn: string[] }> }
    expect(manifest.id).toBe('python-embedding-lab')
    expect(manifest.provenance).toMatchObject({ origin: 'generated', source: 'course-author:' + draftId })
    expect(manifest.provenance.promptVersion).toBe('course-author-m1.3-v4')
    expect(manifest.lessons.map(lesson => lesson.id)).toEqual(['first', 'second', 'third'])
    expect(manifest.lessons[1]?.examples).toEqual(['examples/table.py'])
    expect(manifest.lessons[2]?.dependsOn).toEqual(['second'])
    expect(await readFile(join(root, 'courses', 'python-embedding-lab', 'lessons', 'third', 'README.md'), 'utf8')).toContain('写完整查找函数')
    expect(await readFile(join(root, 'courses', 'python-embedding-lab', 'lessons', 'first', 'examples', 'points.py'), 'utf8')).toContain('points')
    // Handoff stays a draft artifact; no temporary publish directory leaks into the library.
    await expect(stat(join(root, 'courses', 'python-embedding-lab', 'lessons', 'first', 'handoff.json'))).rejects.toThrow()
    const loaded = await loadLibraryCourse(join(root, 'courses', 'python-embedding-lab'), 'python-embedding-lab', { strict: true })
    expect(loaded.course?.lessons).toHaveLength(3)
    expect(loaded.issues).toEqual([])

    const snapshot = await readLibraryWithDrafts(root)
    expect(snapshot.courses.map(course => course.id)).toEqual(['python-embedding-lab'])
    expect(snapshot.courses[0]?.lessons.map(lesson => lesson.title)).toEqual(courseOutline.lessons.map(lesson => lesson.title))
    expect(snapshot.drafts?.[0]).toMatchObject({ status: 'published', canPublish: false, canContinue: false, publishedCourseId: 'python-embedding-lab' })
    expect(snapshot.drafts?.[0]?.previewLessonKey).toBeNull()
    expect(snapshot.draftCourses).toEqual([])

    // Saving the same published revision again is idempotent and never duplicates or overwrites the course.
    const again = await publishDraft(root, draftId, revision)
    expect(again.publication?.courseId).toBe('python-embedding-lab')
    expect(snapshot.courses).toHaveLength(1)
  })

  it('keeps the draft in course_review and writes no formal course when a saved lesson is tampered with or changed', async () => {
    const root = await makeRoot()
    const { draftId, revision, controller } = await draftAtFirstReview(root)
    const complete = await completeRemaining(root, draftId, revision, controller)
    expect(complete.status).toBe('course_review')
    await writeFile(join(root, '.drafts', draftId, 'lessons', 'third', 'README.md'), '# 被改坏的课\n\n内容不足。', 'utf8')
    await expect(publishDraft(root, draftId, revision)).rejects.toMatchObject({ code: 'publish-validation-failed', status: 422 })
    const after = (await readDraft(root, draftId)).draft
    expect(after.status).toBe('course_review')
    expect(after.publication).toBeNull()
    expect((await readLibraryWithDrafts(root)).courses).toEqual([])
    await expect(stat(join(root, 'courses', 'python-embedding-lab'))).rejects.toThrow()
    // A stale revision or unconfirmed revision cannot publish either.
    await expect(publishDraft(root, draftId, revision + 1)).rejects.toMatchObject({ code: 'revision-conflict' })
  })

  it('allocates a new course id instead of overwriting an existing course with the same slug', async () => {
    const root = await makeRoot()
    const { draftId, revision, controller } = await draftAtFirstReview(root)
    await completeRemaining(root, draftId, revision, controller)
    const { mkdir } = await import('node:fs/promises')
    await mkdir(join(root, 'courses', 'python-embedding-lab'), { recursive: true })
    await writeFile(join(root, 'courses', 'python-embedding-lab', 'course.json'), '{"schemaVersion":1,"id":"python-embedding-lab","title":"Existing","lessons":[]}', 'utf8')
    const published = await publishDraft(root, draftId, revision)
    expect(published.publication?.courseId).toBe('python-embedding-lab-2')
    expect(await readFile(join(root, 'courses', 'python-embedding-lab', 'course.json'), 'utf8')).toContain('Existing')
    expect(JSON.parse(await readFile(join(root, 'courses', 'python-embedding-lab-2', 'course.json'), 'utf8'))).toMatchObject({ title: 'Python Embedding Lab' })
  })

  it('resumes only unfinished lessons after a failure or rebind, and invalidates generated lessons when the outline changes', async () => {
    const root = await makeRoot()
    const { draftId, revision, controller } = await draftAtFirstReview(root)
    const started = await requestRemainingContinuation(root, draftId, revision, controller)
    expect(started.started).toBe(true)
    const requestId = controller.calls[1]!.requestId
    const claimed = await claimNextLesson(root, { draftId, expectedRevision: revision, requestId })
    await writeNextLesson(root, {
      draftId, expectedRevision: revision, attemptId: claimed.attemptId, lessonId: 'second', content: contentFor('做一张查表'), handoff: handoffFor(courseOutline.lessons[1]!),
    })
    // Simulate the agent finishing the second lesson then the session stalling before the third.
    const stalled = (await readDraft(root, draftId)).draft
    stalled.continuation!.requestedAt = new Date(Date.now() - 20_000).toISOString()
    await writeDraft(root, stalled)
    const retryController = controllerSpy()
    const retry = await continueDraftGeneration(root, draftId, revision, retryController)
    expect(retry.started).toBe(true)
    const retryRequestId = retryController.calls[0]!.requestId
    expect(retryRequestId).not.toBe(requestId)
    expect(retryController.calls[0]!.text).toContain('2/3')
    // The old attempt and old request are stale after takeover; completed lessons remain.
    await expect(claimNextLesson(root, { draftId, expectedRevision: revision, requestId })).rejects.toMatchObject({ code: 'request-stale' })
    await expect(writeNextLesson(root, {
      draftId, expectedRevision: revision, attemptId: claimed.attemptId, lessonId: 'third', content: contentFor('写完整查找函数'), handoff: handoffFor(courseOutline.lessons[2]!),
    })).rejects.toMatchObject({ code: 'attempt-stale' })
    const claimedNext = await claimNextLesson(root, { draftId, expectedRevision: revision, requestId: retryRequestId })
    expect(claimedNext.lesson.id).toBe('third')

    // A rebind during remaining generation creates a fresh session and continues with the same saved progress.
    const rebindController: AuthorSessionController & { created: number; prompts: number } = {
      created: 0,
      prompts: 0,
      async create(request) { this.created += 1; expect(request.agentPreset).toBe('course-author'); return { sessionId: 'session-2' } },
      async prompt() { this.prompts += 1; return { accepted: true } },
    }
    const { rebindDraftSession } = await import('../../src/host/author.js')
    const rebound = await rebindDraftSession(root, draftId, revision, rebindController)
    expect(rebound.started).toBe(true)
    expect(rebound.previousSessionId).toBe('session-1')
    expect(rebound.sessionId).toBe('session-2')
    expect(rebound.draft.status).toBe('generating_remaining')
    expect(rebound.draft.lessons).toHaveLength(2)
    expect(rebound.draft.revision).toBe(revision)
    expect(rebound.draft.confirmedRevision).toBe(revision)

    // Editing the outline invalidates all generated lessons and the confirmation.
    const revised = await saveOutline(root, { draftId, expectedRevision: revision, outline: { ...courseOutline, teachingStrategy: '更偏项目驱动' } })
    expect(revised.revision).toBe(revision + 1)
    expect(revised.confirmedRevision).toBeNull()
    expect(revised.status).toBe('needs_revision')
    expect(revised.lessons).toEqual([])
    expect(revised.firstLesson).toBeNull()
    await expect(publishDraft(root, draftId, revised.revision)).rejects.toMatchObject({ code: 'confirmation-required' })
    const snapshot = await readDraftStatusSnapshot(root)
    expect(snapshot.drafts[0]?.generatedLessonCount).toBe(0)
  })
})

interface RegisteredRoute {
  path: string
  resource?: (request: Request, peer?: unknown) => Promise<Response> | Response
  handler?: (req: IncomingMessage, res: ServerResponse, peer?: unknown) => void | Promise<void>
}

function installHost(extra: Record<string, unknown>): RegisteredRoute[] {
  const registered: RegisteredRoute[] = []
  apply({
    effect: (callback: () => void | (() => void)) => {
      const dispose = callback()
      return () => { if (typeof dispose === 'function') dispose() }
    },
    webServer: {
      register: (route: RegisteredRoute) => {
        registered.push(route)
        return () => {
          const index = registered.indexOf(route)
          if (index >= 0) registered.splice(index, 1)
        }
      },
    },
    ...extra,
  } as Parameters<typeof apply>[0])
  return registered
}

async function postRoute(routes: RegisteredRoute[], path: string, body: unknown, peer: unknown) {
  const found = routes.find(candidate => candidate.path === path)
  if (found?.handler === undefined) throw new Error('route handler missing: ' + path)
  const request = Readable.from([Buffer.from(JSON.stringify(body))])
  Object.assign(request, { method: 'POST' })
  let text = ''
  let status = 0
  const response = {
    set statusCode(value: number) { status = value },
    get statusCode() { return status },
    setHeader() { return undefined },
    end(chunk?: string) { if (typeof chunk === 'string') text += chunk },
  }
  await found.handler(request as unknown as IncomingMessage, response as unknown as ServerResponse, peer)
  return { status, json: text === '' ? null : JSON.parse(text) as Record<string, unknown> }
}

describe('M1.2 author routes', () => {
  it('lets only the owner request remaining lessons, retry, and save the complete draft after explicit confirmation', async () => {
    const root = await makeRoot()
    const previous = process.env.DSH_LEARNING_TUTOR_LIBRARY_DIR
    process.env.DSH_LEARNING_TUTOR_LIBRARY_DIR = root
    try {
      const { draftId, revision } = await draftAtFirstReview(root)
      const controller = controllerSpy()
      const routes = installHost({ sessionController: controller })
      const owner = { principal: { kind: 'owner' } }
      const other = { principal: { kind: 'other' } }

      const denied = await postRoute(routes, AUTHOR_GENERATE_ROUTE, { draftId, revision }, other)
      expect(denied.status).toBe(403)
      expect(controller.calls).toHaveLength(0)

      const generated = await postRoute(routes, AUTHOR_GENERATE_ROUTE, { draftId, revision }, owner)
      expect(generated.status).toBe(200)
      expect(generated.json).toMatchObject({ started: true, draft: { status: 'generating_remaining', confirmedRevision: revision } })
      expect(controller.calls).toHaveLength(1)
      const requestId = controller.calls[0]!.requestId
      expect(controller.calls[0]!.text).toContain('course_claim_next_lesson')
      expect(controller.calls[0]!.text).toContain('requestId: ' + requestId)
      const repeated = await postRoute(routes, AUTHOR_GENERATE_ROUTE, { draftId, revision }, owner)
      expect(repeated.json).toMatchObject({ started: false })
      expect(controller.calls).toHaveLength(1)

      const claimed = await claimNextLesson(root, { draftId, expectedRevision: revision, requestId })
      expect(claimed.lesson.id).toBe('second')

      // Make the stalled run retryable through the generic owner continue route.
      const stalled = (await readDraft(root, draftId)).draft
      stalled.continuation!.requestedAt = new Date(Date.now() - 20_000).toISOString()
      await writeDraft(root, stalled)
      const retried = await postRoute(routes, AUTHOR_CONTINUE_ROUTE, { draftId, revision }, owner)
      expect(retried.status).toBe(200)
      expect(retried.json).toMatchObject({ started: true, draft: { status: 'generating_remaining' } })
      expect(controller.calls).toHaveLength(2)
      const nextRequestId = controller.calls[1]!.requestId
      expect(nextRequestId).not.toBe(requestId)
      await expect(claimNextLesson(root, { draftId, expectedRevision: revision, requestId })).rejects.toMatchObject({ code: 'request-stale' })

      for (const lesson of courseOutline.lessons.slice(1)) {
        const next = await claimNextLesson(root, { draftId, expectedRevision: revision, requestId: nextRequestId })
        expect(next.lesson.id).toBe(lesson.id)
        await writeNextLesson(root, {
          draftId, expectedRevision: revision, attemptId: next.attemptId, lessonId: lesson.id, content: contentFor(lesson.title), handoff: handoffFor(lesson),
        })
      }

      // Final save is owner-only and requires explicit confirmation.
      const publishDenied = await postRoute(routes, AUTHOR_PUBLISH_ROUTE, { draftId, revision, confirm: true }, other)
      expect(publishDenied.status).toBe(403)
      const noConfirm = await postRoute(routes, AUTHOR_PUBLISH_ROUTE, { draftId, revision }, owner)
      expect(noConfirm.status).toBe(400)
      expect(noConfirm.json).toMatchObject({ error: 'confirmation-required' })
      const stale = await postRoute(routes, AUTHOR_PUBLISH_ROUTE, { draftId, revision: revision + 1, confirm: true }, owner)
      expect(stale.status).toBe(409)
      expect((await readLibraryWithDrafts(root)).courses).toEqual([])

      const saved = await postRoute(routes, AUTHOR_PUBLISH_ROUTE, { draftId, revision, confirm: true }, owner)
      expect(saved.status).toBe(200)
      expect(saved.json).toMatchObject({ draft: { status: 'published', publishedCourseId: 'python-embedding-lab' } })
      const library = (saved.json as { library: { courses: Array<{ id: string; lessons: unknown[] }>; drafts: unknown[]; draftCourses: unknown[] } }).library
      expect(library.courses.map(course => course.id)).toEqual(['python-embedding-lab'])
      expect(library.courses[0]?.lessons).toHaveLength(3)
      expect(library.draftCourses).toEqual([])
      expect(library.drafts).toHaveLength(1)

      const savedAgain = await postRoute(routes, AUTHOR_PUBLISH_ROUTE, { draftId, revision, confirm: true }, owner)
      expect(savedAgain.status).toBe(200)
      expect((await readLibraryWithDrafts(root)).courses).toHaveLength(1)
    } finally {
      if (previous === undefined) delete process.env.DSH_LEARNING_TUTOR_LIBRARY_DIR
      else process.env.DSH_LEARNING_TUTOR_LIBRARY_DIR = previous
    }
  })
})

describe('M1.2 generation controls, quality and observability', () => {
  it('enforces the Host auto-fix budget (initial + at most two retries) per lesson and lets an explicit owner retry reset it', async () => {
    const root = await makeRoot()
    const { draftId, revision, controller } = await draftAtFirstReview(root)
    await requestRemainingContinuation(root, draftId, revision, controller)
    const requestId = controller.calls[1]!.requestId
    const claimed = await claimNextLesson(root, { draftId, expectedRevision: revision, requestId })
    expect(draftView(claimed.draft).lessonStates.map(item => item.state)).toEqual(['validated', 'generating', 'pending'])
    const bad = { draftId, expectedRevision: revision, attemptId: claimed.attemptId, lessonId: 'second', content: '# 太短', handoff: handoffFor(courseOutline.lessons[1]!) }
    await expect(writeNextLesson(root, bad)).rejects.toMatchObject({ code: 'lesson-invalid' })
    await expect(writeNextLesson(root, bad)).rejects.toMatchObject({ code: 'lesson-invalid' })
    await expect(writeNextLesson(root, bad)).rejects.toMatchObject({ code: 'retry-limit-reached', status: 409 })
    const current = (await readDraft(root, draftId)).draft
    expect(current.lessonFailures.second).toBe(3)
    expect(current.status).toBe('needs_retry')
    expect(draftView(current).lessonStates.map(item => item.state)).toEqual(['validated', 'failed', 'pending'])
    await expect(writeNextLesson(root, bad)).rejects.toMatchObject({ code: 'retry-limit-reached' })
    const stalled = (await readDraft(root, draftId)).draft
    stalled.continuation!.requestedAt = new Date(Date.now() - 20_000).toISOString()
    await writeDraft(root, stalled)
    const retryController = controllerSpy()
    const retried = await continueDraftGeneration(root, draftId, revision, retryController)
    expect(retried.started).toBe(true)
    const retryRequestId = retryController.calls[0]!.requestId
    expect(retried.draft.lessonFailures).toEqual({})
    const reclaimed = await claimNextLesson(root, { draftId, expectedRevision: revision, requestId: retryRequestId })
    expect(reclaimed.lesson.id).toBe('second')
    expect(reclaimed.attemptId).not.toBe(claimed.attemptId)
    await expect(writeNextLesson(root, bad)).rejects.toMatchObject({ code: 'attempt-stale' })
    const saved = await writeNextLesson(root, {
      draftId, expectedRevision: revision, attemptId: reclaimed.attemptId, lessonId: 'second', content: contentFor('做一张查表'), handoff: handoffFor(courseOutline.lessons[1]!),
    })
    expect(saved.status).toBe('generating_remaining')
    expect(saved.metrics.retryCount).toBe(4)
    expect(saved.metrics.remainingAttempts).toBe(5)
    expect(saved.metrics.lessonMetrics.find(item => item.lessonId === 'second')).toMatchObject({ automaticRetries: 0, status: 'validated' })
  })

  it('records style feedback as a course-level contract without changing revision and injects it into remaining-lesson context', async () => {
    const root = await makeRoot()
    const { draftId, revision, controller } = await draftAtFirstReview(root)
    const updated = await addStyleFeedback(root, draftId, revision, '  数学推导太难了，\n增加直观解释。  ')
    expect(updated.styleNotes).toEqual(['数学推导太难了， 增加直观解释。'])
    expect(updated.revision).toBe(revision)
    expect(updated.confirmedRevision).toBe(revision)
    expect(updated.status).toBe('first_lesson_review')
    expect((await addStyleFeedback(root, draftId, revision, '数学推导太难了， 增加直观解释。')).styleNotes).toHaveLength(1)
    expect(draftView(updated).styleNotes).toEqual(['数学推导太难了， 增加直观解释。'])
    await expect(addStyleFeedback(root, draftId, revision, '   ')).rejects.toMatchObject({ code: 'style-invalid' })
    await expect(addStyleFeedback(root, draftId, revision + 1, '增加例子')).rejects.toMatchObject({ code: 'revision-conflict' })
    const started = await requestRemainingContinuation(root, draftId, revision, controller)
    expect(started.started).toBe(true)
    const prompt = controller.calls[1]!.text
    expect(prompt).toContain('课程级教学风格约定')
    expect(prompt).toContain('数学推导太难了， 增加直观解释。')
    const requestId = controller.calls[1]!.requestId
    const claimed = await claimNextLesson(root, { draftId, expectedRevision: revision, requestId })
    expect(claimed.draft.styleNotes).toEqual(['数学推导太难了， 增加直观解释。'])
  })

  it('stops an active run, rejects late claims and writes, keeps validated lessons, and resumes from the next lesson', async () => {
    const root = await makeRoot()
    const { draftId, revision, controller } = await draftAtFirstReview(root)
    await requestRemainingContinuation(root, draftId, revision, controller)
    const requestId = controller.calls[1]!.requestId
    const claimed = await claimNextLesson(root, { draftId, expectedRevision: revision, requestId })
    await writeNextLesson(root, {
      draftId, expectedRevision: revision, attemptId: claimed.attemptId, lessonId: 'second', content: contentFor('做一张查表'),
      examples: [{ path: 'examples/table.py', content: 'rows = [[0.1, 0.2]]\n' }], handoff: handoffFor(courseOutline.lessons[1]!, ['examples/table.py']),
    })
    const stopped = await stopDraftGeneration(root, draftId, revision)
    expect(stopped.status).toBe('paused')
    expect(stopped.continuation).toBeNull()
    expect(stopped.generation).toBeNull()
    expect(stopped.lessons.map(item => item.lessonId)).toEqual(['first', 'second'])
    const pausedView = draftView(stopped)
    expect(pausedView).toMatchObject({ status: 'paused', canContinue: true, canPublish: false })
    expect(pausedView.lessonStates.map(item => item.state)).toEqual(['validated', 'validated', 'pending'])
    await expect(claimNextLesson(root, { draftId, expectedRevision: revision, requestId })).rejects.toMatchObject({ code: 'request-stale' })
    await expect(writeNextLesson(root, {
      draftId, expectedRevision: revision, attemptId: claimed.attemptId, lessonId: 'third', content: contentFor('写完整查找函数'), handoff: handoffFor(courseOutline.lessons[2]!),
    })).rejects.toMatchObject({ code: 'attempt-stale' })
    await expect(stopDraftGeneration(root, draftId, revision)).rejects.toMatchObject({ code: 'invalid-state' })
    const resumedController = controllerSpy()
    const resumed = await continueDraftGeneration(root, draftId, revision, resumedController)
    expect(resumed.started).toBe(true)
    expect(resumed.draft.status).toBe('generating_remaining')
    expect(resumed.draft.lessons).toHaveLength(2)
    const nextRequestId = resumedController.calls[0]!.requestId
    expect(nextRequestId).not.toBe(requestId)
    const next = await claimNextLesson(root, { draftId, expectedRevision: revision, requestId: nextRequestId })
    expect(next.lesson.id).toBe('third')
    expect(draftView(next.draft).lessonStates.map(item => item.state)).toEqual(['validated', 'validated', 'generating'])
    const done = await writeNextLesson(root, {
      draftId, expectedRevision: revision, attemptId: next.attemptId, lessonId: 'third', content: contentFor('写完整查找函数'), handoff: handoffFor(courseOutline.lessons[2]!),
    })
    expect(done.status).toBe('course_review')
  })

  it('reports deterministic G0–G4 quality and per-lesson observable metrics, without fabricating token data', async () => {
    const root = await makeRoot()
    const { draftId, revision, controller } = await draftAtFirstReview(root)
    const partial = await inspectDraftQuality(root, draftId)
    expect(partial).toMatchObject({ complete: false, passed: false, runtimeExecuted: false, independentModelReviewed: false })
    expect(partial.counts).toMatchObject({ totalLessons: 3, generatedLessons: 1, referenceFiles: 1 })
    expect(partial.dimensions.find(item => item.id === 'G4')?.passed).toBe(false)
    expect(partial.dimensions.find(item => item.id === 'G3')?.passed).toBe(true)
    expect(partial.blockingIssues.join(' ')).toContain('only 1/3')
    await completeRemaining(root, draftId, revision, controller)
    const report = await inspectDraftQuality(root, draftId)
    expect(report.complete).toBe(true)
    expect(report.passed).toBe(true)
    expect(report.dimensions.map(item => [item.id, item.passed])).toEqual([['G0', true], ['G1', true], ['G2', true], ['G3', true], ['G4', true]])
    expect(report.counts).toMatchObject({ totalLessons: 3, generatedLessons: 3, referenceFiles: 1 })
    expect(report.counts.markdownBytes).toBeGreaterThan(1500)
    expect(report.counts.handoffBytes).toBeGreaterThan(500)
    expect(report.credits.tokens).toBeNull()
    expect(report.credits.modelCalls).toBeNull()
    expect(report.lessons.map(item => item.state)).toEqual(['validated', 'validated', 'validated'])
    const draft = (await readDraft(root, draftId)).draft
    expect(draft.metrics.lessonMetrics.map(item => item.lessonId)).toEqual(['first', 'second', 'third'])
    for (const metric of draft.metrics.lessonMetrics) {
      expect(metric).toMatchObject({ status: 'validated', contextStrategy: 'outline+style+relevant-handoffs', model: null, inputTokens: null, outputTokens: null, cacheReadTokens: null, cacheWriteTokens: null, modelCalls: null, toolCalls: null, webFetches: null })
      expect(metric.markdownBytes).toBeGreaterThan(500)
      expect(metric.handoffBytes).toBeGreaterThan(100)
      expect(metric.durationMs).not.toBeNull()
      expect(metric.completedAt).toMatch(/^\d{4}-/)
    }
    expect(draftView(draft).lessonStates.map(item => item.state)).toEqual(['validated', 'validated', 'validated'])
    const readme = join(root, '.drafts', draftId, 'lessons', 'second', 'README.md')
    await writeFile(readme, contentFor('做一张查表') + '\n\n本课示例已测试通过。', 'utf8')
    const flagged = await inspectDraftQuality(root, draftId)
    expect(flagged.passed).toBe(false)
    expect(flagged.dimensions.find(item => item.id === 'G2')?.issues.join(' ')).toContain('claims execution/testing evidence')
  })
})

describe('M1.2 style and stop routes', () => {
  it('keeps style feedback and stopping owner-only and resumes after an explicit stop', async () => {
    const root = await makeRoot()
    const previous = process.env.DSH_LEARNING_TUTOR_LIBRARY_DIR
    process.env.DSH_LEARNING_TUTOR_LIBRARY_DIR = root
    try {
      const { draftId, revision } = await draftAtFirstReview(root)
      const controller = controllerSpy()
      const routes = installHost({ sessionController: controller })
      const owner = { principal: { kind: 'owner' } }
      const other = { principal: { kind: 'other' } }

      const styleDenied = await postRoute(routes, AUTHOR_STYLE_ROUTE, { draftId, revision, feedback: '增加直观解释' }, other)
      expect(styleDenied.status).toBe(403)
      const styleBad = await postRoute(routes, AUTHOR_STYLE_ROUTE, { draftId, revision, feedback: '   ' }, owner)
      expect(styleBad.status).toBe(400)
      expect(styleBad.json).toMatchObject({ code: 'style-invalid' })
      const styled = await postRoute(routes, AUTHOR_STYLE_ROUTE, { draftId, revision, feedback: '增加直观解释，减少抽象推导' }, owner)
      expect(styled.status).toBe(200)
      expect(styled.json).toMatchObject({ draft: { status: 'first_lesson_review', revision, styleNotes: ['增加直观解释，减少抽象推导'] } })
      expect(controller.calls).toHaveLength(0)

      const generated = await postRoute(routes, AUTHOR_GENERATE_ROUTE, { draftId, revision }, owner)
      expect(generated.status).toBe(200)
      expect(controller.calls).toHaveLength(1)
      const requestId = controller.calls[0]!.requestId
      const claimed = await claimNextLesson(root, { draftId, expectedRevision: revision, requestId })

      const stopDenied = await postRoute(routes, AUTHOR_STOP_ROUTE, { draftId, revision }, other)
      expect(stopDenied.status).toBe(403)
      const stopped = await postRoute(routes, AUTHOR_STOP_ROUTE, { draftId, revision }, owner)
      expect(stopped.status).toBe(200)
      expect(stopped.json).toMatchObject({ draft: { status: 'paused', canContinue: true, styleNotes: ['增加直观解释，减少抽象推导'] } })
      const stopAgain = await postRoute(routes, AUTHOR_STOP_ROUTE, { draftId, revision }, owner)
      expect(stopAgain.status).toBe(409)
      await expect(writeNextLesson(root, { draftId, expectedRevision: revision, attemptId: claimed.attemptId, lessonId: 'second', content: contentFor('做一张查表'), handoff: handoffFor(courseOutline.lessons[1]!) })).rejects.toMatchObject({ code: 'attempt-stale' })

      const resumed = await postRoute(routes, AUTHOR_CONTINUE_ROUTE, { draftId, revision }, owner)
      expect(resumed.status).toBe(200)
      expect(resumed.json).toMatchObject({ started: true, draft: { status: 'generating_remaining' } })
      expect(controller.calls).toHaveLength(2)
      expect(controller.calls[1]!.text).toContain('增加直观解释，减少抽象推导')
      const next = await claimNextLesson(root, { draftId, expectedRevision: revision, requestId: controller.calls[1]!.requestId })
      expect(next.lesson.id).toBe('second')
      expect(next.draft.styleNotes).toEqual(['增加直观解释，减少抽象推导'])
    } finally {
      if (previous === undefined) delete process.env.DSH_LEARNING_TUTOR_LIBRARY_DIR
      else process.env.DSH_LEARNING_TUTOR_LIBRARY_DIR = previous
    }
  })
})

describe('M1.3 safe cancellation', () => {
  it('cancels only an actively claimed plugin-owned session whose latest durable user turn carries this requestId', async () => {
    const root = await makeRoot()
    const external = await draftAtFirstReview(root)
    await requestRemainingContinuation(root, external.draftId, external.revision, external.controller)
    let externalCancelCalls = 0
    const sharedCancel = { async cancel() { externalCancelCalls += 1; return { accepted: true } }, async events() { return { records: [] } } }
    const externalStopped = await stopDraftGeneration(root, external.draftId, external.revision, sharedCancel as unknown as AuthorSessionController)
    expect(externalCancelCalls).toBe(0)
    expect(externalStopped.status).toBe('paused')
    expect(externalStopped.lastStop).toMatchObject({ cancelRequested: false })
    expect(externalStopped.lastStop?.cancelError).toContain('not exclusively owned')
    expect(draftView(externalStopped).stopInfo?.cancelRequested).toBe(false)

    const owned = await draftAtFirstReview(root)
    await requestRemainingContinuation(root, owned.draftId, owned.revision, owned.controller)
    let creates = 0
    let prompts = 0
    let cancels = 0
    let attributionReads = 0
    let latestRpc = ''
    const exclusive: AuthorSessionController = {
      async create() { creates += 1; return { sessionId: 'session-plugin-worker', agentPreset: 'course-author' } },
      async prompt(request) { prompts += 1; latestRpc = request.requestId; return { accepted: true } },
      async cancel(request) { cancels += 1; expect(request.sessionId).toBe('session-plugin-worker'); return { accepted: true } },
      async events(request) { attributionReads += 1; expect(request.address.sessionId).toBe('session-plugin-worker'); return { records: [{ type: 'user/message', data: { source: { rpcId: latestRpc } } }, { type: 'assistant/message', data: {} }] } },
    }
    const rebound = await rebindDraftSession(root, owned.draftId, owned.revision, exclusive)
    expect(rebound.started).toBe(true)
    expect(creates).toBe(1)
    expect(prompts).toBe(1)
    expect((await readDraft(root, owned.draftId)).draft.pluginOwnedSession).toBe(true)
    await claimNextLesson(root, { draftId: owned.draftId, expectedRevision: owned.revision, requestId: latestRpc })
    const stopped = await stopDraftGeneration(root, owned.draftId, owned.revision, exclusive)
    expect(attributionReads).toBe(1)
    expect(cancels).toBe(1)
    expect(stopped.status).toBe('paused')
    expect(stopped.lastStop).toMatchObject({ cancelRequested: true, cancelError: null })
    expect(draftView(stopped).stopInfo?.cancelRequested).toBe(true)
    expect(stopped.generation).toBeNull()
    expect(stopped.continuation).toBeNull()

    // The plugin-created visible session may be reused by the user for another task. A newer user turn must block cancel.
    let secondRpc = ''
    let secondCancels = 0
    const takenOver: AuthorSessionController = {
      async create() { return { sessionId: 'session-plugin-worker-taken', agentPreset: 'course-author' } },
      async prompt(request) { secondRpc = request.requestId; return { accepted: true } },
      async cancel() { secondCancels += 1; return { accepted: true } },
      async events() { return { records: [{ type: 'user/message', data: { source: { rpcId: secondRpc } } }, { type: 'user/message', data: { source: { rpcId: 'user-other-task' } } }, { type: 'assistant/message', data: {} }] } },
    }
    const second = await draftAtFirstReview(root)
    await requestRemainingContinuation(root, second.draftId, second.revision, second.controller)
    await rebindDraftSession(root, second.draftId, second.revision, takenOver)
    await claimNextLesson(root, { draftId: second.draftId, expectedRevision: second.revision, requestId: secondRpc })
    const takenStopped = await stopDraftGeneration(root, second.draftId, second.revision, takenOver)
    expect(secondCancels).toBe(0)
    expect(takenStopped.lastStop).toMatchObject({ cancelRequested: false })
    expect(takenStopped.lastStop?.cancelError).toContain('another task')
    expect(draftView(takenStopped).stopInfo?.cancelRequested).toBe(false)
    expect(takenStopped.status).toBe('paused')

    // Missing attribution API or rejected cancel also falls back to pause-only wording.
    let thirdRpc = ''
    const failing: AuthorSessionController = {
      async create() { return { sessionId: 'session-plugin-worker-2', agentPreset: 'course-author' } },
      async prompt(request) { thirdRpc = request.requestId; return { accepted: true } },
      async cancel() { throw new Error('cancel unavailable') },
      async events() { return { records: [{ type: 'user/message', data: { source: { rpcId: thirdRpc } } }] } },
    }
    const third = await draftAtFirstReview(root)
    await requestRemainingContinuation(root, third.draftId, third.revision, third.controller)
    await rebindDraftSession(root, third.draftId, third.revision, failing)
    await claimNextLesson(root, { draftId: third.draftId, expectedRevision: third.revision, requestId: thirdRpc })
    const failedStop = await stopDraftGeneration(root, third.draftId, third.revision, failing)
    expect(failedStop.lastStop).toMatchObject({ cancelRequested: false })
    expect(failedStop.lastStop?.cancelError).toContain('cancel unavailable')
    expect(draftView(failedStop).stopInfo).toMatchObject({ cancelRequested: false })
  })
})
