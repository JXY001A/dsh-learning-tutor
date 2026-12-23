import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  AuthorError,
  claimFirstLesson,
  confirmOutline,
  createDraft,
  readDraft,
  readDraftStatusSnapshot,
  readLibraryWithDrafts,
  rebindFirstLessonSession,
  requestFirstLessonContinuation,
  saveOutline,
  writeDraft,
  writeFirstLesson,
  type AuthorSessionController,
} from '../../src/host/author.js'

let roots: string[] = []

afterEach(async () => {
  for (const root of roots) await rm(root, { recursive: true, force: true })
  roots = []
})

async function makeRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-lt-author-'))
  roots.push(root)
  return root
}

function outline(extra: Record<string, unknown> = {}) {
  return {
    title: '用 Python 和 NumPy 理解 Embedding',
    goal: '从零理解 Embedding，并亲手实现一个词向量查表函数。',
    audience: '熟悉 JavaScript / TypeScript、有一点 Python 基础、数学基础较薄弱的前端工程师。',
    learnerBackground: '前端工程师，熟悉 JavaScript 和 TypeScript，有少量 Python 经验。',
    assumptions: ['数学推导控制在直觉和向量运算层面', '示例全部在本地 Python 3.11 + NumPy 2.x 环境运行'],
    prerequisites: ['能读写简单的 Python 变量、列表和函数', '知道什么是数组下标'],
    outcomes: ['用直观例子解释 Embedding 为什么能表示语义', '说明词表、索引和向量矩阵之间的关系', '亲手实现并验证一个简单的词向量查表函数'],
    teachingStrategy: '示例驱动 + 代码实践；先观察输出，再解释矩阵形状和索引规则。',
    technicalEnvironment: 'Python 3.11+，NumPy 2.x；不依赖 GPU，不执行课程生成的代码。',
    finalOutcome: '独立实现 vocabulary → lookup(ids) → 向量行的最小查表模块。',
    lessons: [
      {
        id: 'what-is-an-embedding',
        title: '为什么需要 Embedding？',
        objective: '用一个可观察的小例子说明 Embedding 的作用。',
        keyConcepts: ['离散符号', '连续向量', '语义相近'],
        practice: '把 4 个词分到二维坐标中，并解释相邻关系。',
        checkpoint: '能用一句话解释“为什么不用词本身做计算”。',
        dependsOn: [],
        estimatedMinutes: 20,
      },
      {
        id: 'vocabulary-to-rows',
        title: '从词表到矩阵的每一行',
        objective: '理解词表索引和矩阵形状之间的关系。',
        keyConcepts: ['vocabulary', 'index', 'shape'],
        practice: '给 4 个词建立索引，并写出对应矩阵的形状。',
        checkpoint: '能说出 X[2] 取到的是什么。',
        dependsOn: ['what-is-an-embedding'],
        estimatedMinutes: 25,
      },
      {
        id: 'write-lookup',
        title: '写一个最小查表函数',
        objective: '实现 lookup(ids) 并验证返回的向量行。',
        keyConcepts: ['lookup', 'fancy indexing', 'shape'],
        practice: '实现 lookup(ids)，检查 [0, 2] 返回的形状。',
        checkpoint: 'lookup([0, 2]).shape 的结果符合预期。',
        dependsOn: ['vocabulary-to-rows'],
        estimatedMinutes: 35,
      },
    ],
    ...extra,
  }
}

const validContent = [
  '# 为什么需要 Embedding？',
  '',
  '学完这一课，你将能够用一句话说明 Embedding 的作用，并知道它为什么适合用来表示词义。',
  '',
  '## 先观察一个具体问题',
  '',
  '假设我们有两个词：“猫”和“狗”。计算机不能直接比较字符串的语义。',
  'Embedding 做的事情，是为每个词找到一组数字，也就是一个向量。',
  '如果两个词的向量方向接近，我们就可以用向量运算来近似“语义接近”。',
  '',
  '## 从一个二维坐标开始',
  '',
  '先别急着看矩阵公式。假设我们把几个词放到二维平面上：',
  '',
  '```python',
  'points = {"猫": [0.9, 0.8], "狗": [0.85, 0.75], "汽车": [-0.7, 0.2]}',
  'print(points["猫"])',
  '```',
  '',
  '运行后你会看到 `[0.9, 0.8]`。这两个数字就是“猫”这个符号在向量空间中的坐标。',
  '这里每一个数字都可以理解为一条可比较的特征，尽管我们暂时不解释每条特征的具体含义。',
  'Embedding 不是把词义直接写进字典，而是让这些数字在训练中逐渐带上可用的结构。',
  '',
  '## 练习：自己放四个词',
  '',
  '请在纸上把“猫、狗、苹果、卡车”四个词放到二维坐标中，并回答：哪两个词应该更近？为什么？',
  '',
  '<details>',
  '<summary>参考答案（先自己尝试再打开）</summary>',
  '',
  '可以把猫放在 (0.9, 0.8)，狗放在 (0.85, 0.75)，苹果放在 (0.2, -0.6)，卡车放在 (-0.8, -0.5)。',
  '猫和狗更近，因为它们经常出现在相似的语境中；这个坐标只是一个可解释的玩具例子。',
  '',
  '</details>',
  '',
  '## 检查点',
  '',
  '不看上文，试着回答：为什么不能直接把“猫”和“狗”两个字符串相乘来做语义计算？',
  '预期结果：你应该能说出“字符串没有可直接比较的连续表示，而 Embedding 把语义变成了可计算的向量”。',
  '如果答不出来，回到“先观察一个具体问题”再读一遍，并用自己的话写下来。',
  '',
  '## 常见错误',
  '',
  '错误一：以为向量里的每个数字已经有固定含义。实际上维度通常是在训练中形成的，初学者先关注距离和方向即可。',
  '错误二：以为两个向量越短越相似。比较方向时通常要看余弦相似度，而不是单看长度。',
  '',
  '这一课我们只建立了直觉：词可以表示为向量。下一课会把这个直觉变成真正的词表和矩阵，看看每个词的向量住在矩阵的哪一行。',
].join('\n')

const validHandoff = {
  lessonId: 'what-is-an-embedding',
  title: '为什么需要 Embedding？',
  taught: ['词可以被表示为向量', '向量方向可以用来近似语义相近'],
  terms: [{ term: 'Embedding', meaning: '用一组数字表示一个符号或概念的连续向量。' }],
  functions: [],
  variables: [{ name: 'points', meaning: '示例中保存词与二维坐标的字典。' }],
  exampleFiles: [],
  exercises: ['把四个词放到二维坐标中并解释相邻关系'],
  reusableForNext: ['语义相近可以用向量距离或方向来近似'],
  nextPrerequisites: ['能说出 Embedding 的基本作用'],
  exampleLimitations: ['示例坐标是手工玩具数据，不能证明真实语义相似度。'],
  continuityNotes: ['下一课要明确：若比较语义，应更换演示矩阵或在练习中解释这一点。'],
  notYetTaught: ['词表和矩阵的索引关系本课只做直觉介绍。'],
}

function controllerSpy(): AuthorSessionController & { calls: unknown[] } {
  const calls: unknown[] = []
  return {
    calls,
    async prompt(request) {
      calls.push(request)
      return { accepted: true }
    },
  }
}

async function draftWithOutline(root: string) {
  const draft = await createDraft(root, { goal: '理解 Embedding 并实现词向量查表', profileName: 'test-profile', sessionId: 'session-1' })
  return saveOutline(root, { draftId: draft.draftId, expectedRevision: draft.revision, outline: outline() })
}

async function attemptFor(root: string, draftId: string, revision: number, controller = controllerSpy()) {
  const continuation = await requestFirstLessonContinuation(root, draftId, revision, controller)
  if (!continuation.started) throw new Error('continuation did not start: ' + (continuation.error ?? 'unknown'))
  const request = controller.calls[0] as { requestId: string }
  const claimed = await claimFirstLesson(root, { draftId, expectedRevision: revision, requestId: request.requestId })
  return { attemptId: claimed.attemptId, requestId: request.requestId, controller }
}

describe('course author draft service', () => {
  it('keeps the outline/confirmation gate and produces a read-only first-lesson preview', async () => {
    const root = await makeRoot()
    const draft = await draftWithOutline(root)
    expect(draft.revision).toBe(1)
    expect(draft.status).toBe('outline_draft')
    expect(draft.outline?.lessons).toHaveLength(3)
    expect(draft.outline?.totalEstimatedMinutes).toBe(80)

    await expect(claimFirstLesson(root, { draftId: draft.draftId, expectedRevision: draft.revision, requestId: 'should-not-run' }))
      .rejects.toMatchObject({ code: 'confirmation-required' })

    const confirmed = await confirmOutline(root, draft.draftId, draft.revision)
    expect(confirmed.confirmedRevision).toBe(1)
    const controller = controllerSpy()
    const continuation = await requestFirstLessonContinuation(root, draft.draftId, draft.revision, controller)
    expect(continuation.started).toBe(true)
    expect(controller.calls).toHaveLength(1)
    const prompt = controller.calls[0] as { sessionId: string; requestId: string; content: Array<{ text: string }> }
    expect(prompt.sessionId).toBe('session-1')
    expect(prompt.content[0]?.text).toContain(draft.draftId)
    expect(prompt.content[0]?.text).toContain('revision: 1')
    expect(prompt.content[0]?.text).toContain(prompt.requestId)

    const claimed = await claimFirstLesson(root, { draftId: draft.draftId, expectedRevision: 1, requestId: prompt.requestId })
    expect(claimed.attemptId).toMatch(/^attempt-/)
    const again = await claimFirstLesson(root, { draftId: draft.draftId, expectedRevision: 1, requestId: prompt.requestId })
    expect(again.attemptId).toBe(claimed.attemptId)
    await expect(claimFirstLesson(root, { draftId: draft.draftId, expectedRevision: 1, requestId: 'other-task' }))
      .rejects.toMatchObject({ code: 'request-stale' })

    const saved = await writeFirstLesson(root, {
      draftId: draft.draftId,
      expectedRevision: 1,
      attemptId: claimed.attemptId,
      lessonId: 'what-is-an-embedding',
      content: validContent,
      examples: [{ path: 'examples/points.py', content: 'points = {"猫": [0.9, 0.8]}\n' }],
      handoff: validHandoff,
      sources: [{ url: 'https://numpy.org/doc/stable/', title: 'NumPy documentation', version: '2.x', checkedAt: '2026-12-17' }],
    })
    expect(saved.status).toBe('first_lesson_review')
    expect(saved.metrics.firstLessonAttempts).toBe(1)
    expect(saved.metrics.retryCount).toBe(0)
    expect(saved.metrics.modelCalls).toBeNull()
    expect(saved.metrics.tokens).toBeNull()
    expect(saved.timings.firstLessonGenerateMs).not.toBeNull()
    expect(saved.timings.firstReadableMs).not.toBeNull()
    expect(saved.firstLesson?.examples).toEqual(['examples/points.py'])
    expect(await readFile(join(root, '.drafts', draft.draftId, 'lessons', 'what-is-an-embedding', 'README.md'), 'utf8')).toBe(validContent)
    expect(await readFile(join(root, '.drafts', draft.draftId, 'lessons', 'what-is-an-embedding', 'examples', 'points.py'), 'utf8')).toContain('points')
    const handoffText = await readFile(join(root, '.drafts', draft.draftId, 'lessons', 'what-is-an-embedding', 'handoff.json'), 'utf8')
    expect(handoffText).toContain('Embedding')
    expect(JSON.parse(handoffText) as object).toMatchObject({
      exampleLimitations: validHandoff.exampleLimitations,
      continuityNotes: validHandoff.continuityNotes,
      notYetTaught: validHandoff.notYetTaught,
    })

    const snapshot = await readLibraryWithDrafts(root)
    expect(snapshot.courses).toEqual([])
    expect(snapshot.drafts).toHaveLength(1)
    expect(snapshot.drafts?.[0]).toMatchObject({ draftId: draft.draftId, status: 'first_lesson_review' })
    expect(snapshot.drafts?.[0]?.previewLessonKey).toBe('preview-' + draft.draftId + '/what-is-an-embedding')
    expect(snapshot.draftCourses).toHaveLength(1)
    expect(snapshot.draftCourses?.[0]?.lessons[0]?.readme).toContain('为什么需要 Embedding')
    expect(snapshot.draftCourses?.[0]?.lessons[0]?.code[0]?.name).toBe('examples/points.py')
  })

  it('invalid first lesson writes no files, enters needs_retry, and a valid retry with the same attempt succeeds', async () => {
    const root = await makeRoot()
    const draft = await draftWithOutline(root)
    await confirmOutline(root, draft.draftId, 1)
    const { attemptId } = await attemptFor(root, draft.draftId, 1)
    await expect(writeFirstLesson(root, {
      draftId: draft.draftId,
      expectedRevision: 1,
      attemptId,
      lessonId: 'what-is-an-embedding',
      content: '# 太短',
      handoff: validHandoff,
    })).rejects.toMatchObject({ code: 'first-lesson-invalid' })
    let invalid: unknown
    try {
      await stat(join(root, '.drafts', draft.draftId, 'lessons', 'what-is-an-embedding', 'README.md'))
    } catch (error) {
      invalid = error
    }
    expect((invalid as NodeJS.ErrnoException).code).toBe('ENOENT')
    const snapshot = await readLibraryWithDrafts(root)
    expect(snapshot.drafts?.[0]?.status).toBe('needs_retry')
    expect(snapshot.drafts?.[0]?.metrics.firstLessonAttempts).toBe(1)

    const saved = await writeFirstLesson(root, {
      draftId: draft.draftId,
      expectedRevision: 1,
      attemptId,
      lessonId: 'what-is-an-embedding',
      content: validContent,
      handoff: validHandoff,
    })
    expect(saved.status).toBe('first_lesson_review')
    expect(saved.metrics.firstLessonAttempts).toBe(2)
    expect(saved.metrics.retryCount).toBe(1)
  })

  it('changing a confirmed outline increases revision, invalidates confirmation and rejects late old-attempt writes', async () => {
    const root = await makeRoot()
    const draft = await draftWithOutline(root)
    await confirmOutline(root, draft.draftId, 1)
    const { attemptId } = await attemptFor(root, draft.draftId, 1)
    await writeFirstLesson(root, {
      draftId: draft.draftId,
      expectedRevision: 1,
      attemptId,
      lessonId: 'what-is-an-embedding',
      content: validContent,
      handoff: validHandoff,
    })
    const before = await readLibraryWithDrafts(root)
    expect(before.drafts?.[0]?.previewLessonKey).not.toBeNull()

    const revised = await saveOutline(root, {
      draftId: draft.draftId,
      expectedRevision: 1,
      outline: outline({ teachingStrategy: '项目驱动，先做出查表函数再回看原理。' }),
    })
    expect(revised.revision).toBe(2)
    expect(revised.confirmedRevision).toBeNull()
    expect(revised.status).toBe('needs_revision')
    const after = await readLibraryWithDrafts(root)
    expect(after.drafts?.[0]?.previewLessonKey).toBeNull()
    expect(after.draftCourses).toEqual([])
    await expect(confirmOutline(root, draft.draftId, 1)).rejects.toMatchObject({ code: 'revision-conflict' })
    await expect(writeFirstLesson(root, {
      draftId: draft.draftId,
      expectedRevision: 1,
      attemptId,
      lessonId: 'what-is-an-embedding',
      content: validContent,
      handoff: validHandoff,
    })).rejects.toMatchObject({ code: 'revision-conflict' })
    const reconfirmed = await confirmOutline(root, draft.draftId, 2)
    expect(reconfirmed.confirmedRevision).toBe(2)
  })

  it('records continuation failure without losing confirmation and can request a new attempt', async () => {
    const root = await makeRoot()
    const draft = await draftWithOutline(root)
    await confirmOutline(root, draft.draftId, 1)
    const failing: AuthorSessionController = { prompt: async () => { throw new Error('session is busy with another task') } }
    const failed = await requestFirstLessonContinuation(root, draft.draftId, 1, failing)
    expect(failed.started).toBe(false)
    expect(failed.draft.status).toBe('needs_retry')
    expect(failed.draft.confirmedRevision).toBe(1)
    expect(failed.draft.lastError).toContain('session is busy')
    const snapshot = await readLibraryWithDrafts(root)
    expect(snapshot.drafts?.[0]?.canContinue).toBe(true)
    expect(snapshot.drafts?.[0]?.continuation?.state).toBe('failed')

    const retry = await requestFirstLessonContinuation(root, draft.draftId, 1, controllerSpy(), { retry: true })
    expect(retry.started).toBe(true)
    expect(retry.draft.status).toBe('generating_first_lesson')
  })

  it('requires an explicit flag for more than ten lessons and a non-empty confirmed outline', async () => {
    const root = await makeRoot()
    const draft = await createDraft(root, { goal: '测试课程', profileName: 'test-profile' })
    await expect(confirmOutline(root, draft.draftId, 0)).rejects.toMatchObject({ code: 'outline-missing' })
    const many = outline({ lessons: Array.from({ length: 11 }, (_, index) => ({
      id: 'lesson-' + (index + 1), title: '课 ' + (index + 1), objective: '目标', keyConcepts: ['概念'], practice: '练习', checkpoint: '检查点', dependsOn: [], estimatedMinutes: 10,
    })) })
    await expect(saveOutline(root, { draftId: draft.draftId, expectedRevision: 0, outline: many }))
      .rejects.toMatchObject({ code: 'outline-invalid' })
    const saved = await saveOutline(root, { draftId: draft.draftId, expectedRevision: 0, outline: many, lessonCountConfirmed: true })
    expect(saved.outline?.lessons).toHaveLength(11)
    expect(saved.revision).toBe(1)
    await expect(saveOutline(root, { draftId: draft.draftId, expectedRevision: 0, outline: outline() }))
      .rejects.toBeInstanceOf(AuthorError)
  })

  it('rejects a stale request and old attempt after a new continuation takes over', async () => {
    const root = await makeRoot()
    const draft = await draftWithOutline(root)
    await confirmOutline(root, draft.draftId, 1)
    const firstController = controllerSpy()
    const first = await requestFirstLessonContinuation(root, draft.draftId, 1, firstController)
    expect(first.started).toBe(true)
    const firstRequest = (firstController.calls[0] as { requestId: string }).requestId
    const firstClaim = await claimFirstLesson(root, { draftId: draft.draftId, expectedRevision: 1, requestId: firstRequest })

    const repeatedClick = await requestFirstLessonContinuation(root, draft.draftId, 1, controllerSpy(), { retry: true })
    expect(repeatedClick.started).toBe(false)
    expect(firstController.calls).toHaveLength(1)
    expect(repeatedClick.draft.generation?.attemptId).toBe(firstClaim.attemptId)

    const stored = (await readDraft(root, draft.draftId)).draft
    if (stored.continuation === null) throw new Error('continuation missing')
    stored.continuation.requestedAt = new Date(Date.now() - 60_000).toISOString()
    await writeDraft(root, stored)

    const secondController = controllerSpy()
    const second = await requestFirstLessonContinuation(root, draft.draftId, 1, secondController, { retry: true })
    expect(second.started).toBe(true)
    const secondRequest = (secondController.calls[0] as { requestId: string }).requestId
    expect(secondRequest).not.toBe(firstRequest)
    expect(second.draft.generation).toBeNull()

    await expect(claimFirstLesson(root, { draftId: draft.draftId, expectedRevision: 1, requestId: firstRequest }))
      .rejects.toMatchObject({ code: 'request-stale' })
    await expect(writeFirstLesson(root, {
      draftId: draft.draftId, expectedRevision: 1, attemptId: firstClaim.attemptId,
      lessonId: 'what-is-an-embedding', content: validContent, handoff: validHandoff,
    })).rejects.toMatchObject({ code: 'attempt-stale' })
    const newClaim = await claimFirstLesson(root, { draftId: draft.draftId, expectedRevision: 1, requestId: secondRequest })
    expect(newClaim.attemptId).not.toBe(firstClaim.attemptId)
  })

  it('rebinds to a fresh Course Author session and invalidates the old request and attempt', async () => {
    const root = await makeRoot()
    const draft = await draftWithOutline(root)
    await confirmOutline(root, draft.draftId, 1)
    const oldController = controllerSpy()
    const old = await requestFirstLessonContinuation(root, draft.draftId, 1, oldController)
    expect(old.started).toBe(true)
    const oldRequest = (oldController.calls[0] as { requestId: string }).requestId
    const oldClaim = await claimFirstLesson(root, { draftId: draft.draftId, expectedRevision: 1, requestId: oldRequest })

    let creates = 0
    const newCalls: unknown[] = []
    const nextController: AuthorSessionController = {
      async prompt(request) { newCalls.push(request); return { accepted: true } },
      async create(request) {
        creates += 1
        expect(request.agentPreset).toBe('course-author')
        return { sessionId: 'session-rebound', agentPreset: 'course-author' }
      },
    }
    const rebound = await rebindFirstLessonSession(root, draft.draftId, 1, nextController)
    expect(rebound.started).toBe(true)
    expect(rebound.previousSessionId).toBe('session-1')
    expect(rebound.sessionId).toBe('session-rebound')
    expect(creates).toBe(1)
    expect(newCalls).toHaveLength(1)
    const newRequest = (newCalls[0] as { requestId: string }).requestId
    expect(newRequest).not.toBe(oldRequest)
    const after = (await readDraft(root, draft.draftId)).draft
    expect(after.sessionId).toBe('session-rebound')
    expect(after.revision).toBe(1)
    expect(after.confirmedRevision).toBe(1)
    expect(after.continuation?.requestId).toBe(newRequest)

    await expect(claimFirstLesson(root, { draftId: draft.draftId, expectedRevision: 1, requestId: oldRequest }))
      .rejects.toMatchObject({ code: 'request-stale' })
    await expect(writeFirstLesson(root, {
      draftId: draft.draftId, expectedRevision: 1, attemptId: oldClaim.attemptId,
      lessonId: 'what-is-an-embedding', content: validContent, handoff: validHandoff,
    })).rejects.toMatchObject({ code: 'attempt-stale' })
    const newClaim = await claimFirstLesson(root, { draftId: draft.draftId, expectedRevision: 1, requestId: newRequest })
    await writeFirstLesson(root, {
      draftId: draft.draftId, expectedRevision: 1, attemptId: newClaim.attemptId,
      lessonId: 'what-is-an-embedding', content: validContent, handoff: validHandoff,
    })
    const again = await rebindFirstLessonSession(root, draft.draftId, 1, nextController)
    expect(again.started).toBe(false)
    expect(creates).toBe(1)
  })

  it('keeps the confirmed draft intact when session creation is unavailable', async () => {
    const root = await makeRoot()
    const draft = await draftWithOutline(root)
    await confirmOutline(root, draft.draftId, 1)
    await requestFirstLessonContinuation(root, draft.draftId, 1, controllerSpy())
    await expect(rebindFirstLessonSession(root, draft.draftId, 1, { prompt: async () => ({ accepted: true }) }))
      .rejects.toMatchObject({ code: 'session-create-unavailable' })
    const after = (await readDraft(root, draft.draftId)).draft
    expect(after.sessionId).toBe('session-1')
    expect(after.confirmedRevision).toBe(1)
    expect(after.status).toBe('generating_first_lesson')
  })

  it('describes live draft state with a version but without outline text', async () => {
    const root = await makeRoot()
    const empty = await readDraftStatusSnapshot(root)
    expect(empty.drafts).toEqual([])
    const draft = await draftWithOutline(root)
    const pending = await readDraftStatusSnapshot(root)
    expect(pending.version).not.toBe(empty.version)
    expect(pending.drafts[0]).toMatchObject({ draftId: draft.draftId, status: 'outline_draft', revision: 1 })
    expect(pending.drafts[0]).not.toHaveProperty('outline')
    await confirmOutline(root, draft.draftId, 1)
    const confirmed = await readDraftStatusSnapshot(root)
    expect(confirmed.version).not.toBe(pending.version)
    expect(confirmed.drafts[0]?.status).toBe('outline_confirmed')
  })

})
