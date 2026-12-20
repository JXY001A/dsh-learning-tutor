import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { addStyleFeedback, claimFirstLesson, claimNextLesson, confirmOutline, createDraft, publishDraft, readDraft, readDraftSnapshot, readLibraryWithDrafts, remainingContinuationPrompt, requestFirstLessonContinuation, requestFirstLessonRegeneration, requestRemainingContinuation, saveOutline, writeDraft, writeFirstLesson, type AuthorSessionController } from '../../src/host/author.js'
import { readLibrary } from '../../src/host/library.js'
const roots: string[] = []
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }) })
const content = ['# 为什么需要 Embedding？','','学完这一课，你将能够说明 Embedding 为什么能表示语义。','','## 先看一个例子','','计算机不能直接把“猫”和“狗”两个字符串相乘。我们可以把词变成数字向量，再用向量方向近似语义接近。','','```python','points = {"猫": [0.9, 0.8], "狗": [0.85, 0.75]}','print(points["猫"])','```','','## 练习','','把四个词放到二维坐标里，并解释哪两个词应该更近，为什么。','','<details><summary>参考答案</summary>','猫和狗可以更近，因为它们经常出现在相似语境中。','</details>','','## 检查点','','不看上文回答：为什么不能直接用字符串做语义计算？','','## 常见错误','','把向量长度当成唯一的相似度标准是常见错误；比较方向通常看余弦相似度，真正有用的向量来自大规模数据训练。','','## 继续练习','','在真实学习中，理解一个抽象概念通常需要多个角度：先看具体数字，再看代码，最后用自己的语言复述并检查边界条件，这样的练习能帮助我们把短期记忆转成可以迁移的理解。'.repeat(4)].join('\n')
const handoff = { lessonId: 'first', title: '为什么需要 Embedding？', taught: ['Embedding 把词变成向量'], terms: [{ term: 'Embedding', meaning: '用数字向量表示符号' }], functions: [], variables: [{ name: 'points', meaning: '词到坐标的映射' }], exampleFiles: ['examples/points.py'], exercises: ['把四个词放到二维坐标'], reusableForNext: ['向量方向近似语义接近'], nextPrerequisites: ['能解释 Embedding 的作用'] }
const outline = (total: number) => ({ title: 'Embedding 入门', goal: '理解 Embedding', audience: '前端工程师', learnerBackground: '熟悉 JavaScript', assumptions: [], prerequisites: ['Python 基础'], outcomes: ['解释 Embedding'], teachingStrategy: '示例驱动', technicalEnvironment: 'Python 3 + NumPy', finalOutcome: '实现 lookup', lessons: [{ id: 'first', title: '为什么需要 Embedding？', objective: '用例子说明向量表示', keyConcepts: ['Embedding'], practice: '把四个词放到二维坐标', checkpoint: '能解释向量为什么能表示语义', dependsOn: [], estimatedMinutes: 20 }, { id: 'second', title: '做一张查表', objective: '理解词表与矩阵行', keyConcepts: ['词表'], practice: '写出索引矩阵', checkpoint: '能说出 X[2] 是哪一行', dependsOn: ['first'], estimatedMinutes: 25 }, { id: 'third', title: '写完整查找函数', objective: '实现 lookup(ids)', keyConcepts: ['索引'], practice: '实现 lookup', checkpoint: '返回形状正确', dependsOn: ['second'], estimatedMinutes: 30 }].slice(0, total) })
async function course(total: number) { const root = await mkdtemp(join(tmpdir(), 'dsh-host-single-')); roots.push(root); const draft = await createDraft(root, { goal: '理解 Embedding', profileName: 'audit', sessionId: 'audit-session' }); const saved = await saveOutline(root, { draftId: draft.draftId, expectedRevision: draft.revision, outline: outline(total) }); await confirmOutline(root, draft.draftId, saved.revision); const prompts: string[] = []; const controller: AuthorSessionController = { async prompt(request) { prompts.push(request.requestId); return { accepted: true } } }; await requestFirstLessonContinuation(root, draft.draftId, saved.revision, controller); const claimed = await claimFirstLesson(root, { draftId: draft.draftId, expectedRevision: saved.revision, requestId: prompts[0]! }); const written = await writeFirstLesson(root, { draftId: draft.draftId, expectedRevision: saved.revision, attemptId: claimed.attemptId, lessonId: 'first', content, handoff, examples: [{ path: 'examples/points.py', content: 'points = {"猫": [0.9, 0.8]}\n' }] }); return { root, draftId: draft.draftId, revision: saved.revision, written, controller, prompts } }
describe('single-lesson course completion and legacy recovery', () => {
  it('moves a completed one-lesson course to course_review, preserves preview, then publishes only after explicit owner save and keeps lesson/code readable', async () => { const f = await course(1); expect(f.written.status).toBe('course_review'); const before = await readLibraryWithDrafts(f.root); expect(before.courses).toEqual([]); expect(before.drafts?.[0]).toMatchObject({ status: 'course_review', canPublish: true, canGenerateRemaining: false, canContinue: false, previewLessonKey: 'preview-' + f.draftId + '/first' }); expect(before.draftCourses?.[0]?.lessons[0]).toMatchObject({ id: 'first', title: '为什么需要 Embedding？' }); expect(before.draftCourses?.[0]?.lessons[0]?.readme).toContain('## 检查点'); expect(before.draftCourses?.[0]?.lessons[0]?.code[0]).toMatchObject({ name: 'examples/points.py' }); await expect(publishDraft(f.root, f.draftId, f.revision + 1)).rejects.toMatchObject({ code: 'revision-conflict' }); expect((await readDraft(f.root, f.draftId)).draft.status).toBe('course_review'); await addStyleFeedback(f.root, f.draftId, f.revision, '多用 JavaScript 类比'); const published = await publishDraft(f.root, f.draftId, f.revision); expect(published.status).toBe('published'); const library = await readLibrary(f.root); expect(library.courses).toHaveLength(1); expect(library.courses[0]?.lessons).toHaveLength(1); expect(library.courses[0]).toMatchObject({ learnerBackground: '熟悉 JavaScript', teachingPreferences: ['多用 JavaScript 类比'] }); expect(library.courses[0]?.lessons[0]?.readme).toContain('## 检查点'); expect(library.courses[0]?.lessons[0]?.code[0]?.content).toContain('points = ') })
  it('recovers a legacy persisted first_lesson_review single-lesson draft and publishes it without regenerating', async () => { const f = await course(1); const legacy = (await readDraft(f.root, f.draftId)).draft; legacy.status = 'first_lesson_review'; await writeDraft(f.root, legacy); const migrated = await readDraft(f.root, f.draftId); expect(migrated.draft.status).toBe('course_review'); const view = (await readDraftSnapshot(f.root)).drafts?.[0]; expect(view).toMatchObject({ status: 'course_review', canPublish: true, canGenerateRemaining: false }); expect(view?.previewLessonKey).not.toBeNull(); const saved = await publishDraft(f.root, f.draftId, f.revision); expect(saved.status).toBe('published'); expect((await readLibrary(f.root)).courses[0]?.lessons[0]?.id).toBe('first') })
})
describe('append-only style feedback precedence', () => {
  it('keeps A, B, A when user later changes back, ignores only consecutive duplicates, and feeds complete newest-wins context to remaining lessons', async () => { const f = await course(3); await addStyleFeedback(f.root, f.draftId, f.revision, '增加注释'); await addStyleFeedback(f.root, f.draftId, f.revision, '增加注释'); expect((await readDraft(f.root, f.draftId)).draft.styleNotes).toEqual(['增加注释']); await addStyleFeedback(f.root, f.draftId, f.revision, '减少注释'); await addStyleFeedback(f.root, f.draftId, f.revision, '增加注释'); await addStyleFeedback(f.root, f.draftId, f.revision, '增加注释'); const stored = (await readDraft(f.root, f.draftId)).draft; expect(stored.revision).toBe(f.revision); expect(stored.styleNotes).toEqual(['增加注释','减少注释','增加注释']); const prompt = remainingContinuationPrompt(stored, 'audit-request'); const lines = prompt.split('\n'); expect(lines.indexOf('- 增加注释')).toBeLessThan(lines.indexOf('- 减少注释')); expect(lines.lastIndexOf('- 增加注释')).toBeGreaterThan(lines.indexOf('- 减少注释')); expect(prompt).toContain('以列表中更靠后的最新要求为准'); expect(prompt).toContain('不冲突的要求全部继续有效'); expect(prompt).toContain('已生成课程不追溯修改'); const controller: AuthorSessionController = { async prompt(request) { expect(request.content[0]?.text).toContain('- 减少注释'); expect(request.content[0]?.text).toContain('以列表中更靠后的最新要求为准'); return { accepted: true } } }; const started = await requestRemainingContinuation(f.root, f.draftId, f.revision, controller); const requestId = started.draft.continuation?.requestId; expect(requestId).toBeTruthy(); const claimed = await claimNextLesson(f.root, { draftId: f.draftId, expectedRevision: f.revision, requestId: requestId! }); expect(claimed.draft.styleNotes).toEqual(['增加注释','减少注释','增加注释']) })
})

describe('regenerate only the first lesson with latest preferences', () => {
  it('saves new prefs, keeps old lesson/code/handoff during generation and validation failure, replaces only after success, and allows another regeneration', async () => {
    const f = await course(3); const before = (await readDraftSnapshot(f.root)).draftCourses?.[0]?.lessons[0]
    const outlineBefore = JSON.stringify((await readDraft(f.root, f.draftId)).draft.outline)
    await addStyleFeedback(f.root, f.draftId, f.revision, '增加代码注释')
    const prompts: string[] = []; const controller: AuthorSessionController = { async prompt(request) { prompts.push(request.content[0]?.text ?? ''); return { accepted: true } } }
    const started = await requestFirstLessonRegeneration(f.root, f.draftId, f.revision, controller)
    expect(started.started).toBe(true); expect(prompts[0]).toContain('重新生成第一课'); expect(prompts[0]).toContain('- 增加代码注释'); expect(prompts[0]).toContain('冲突时，以列表中更靠后的最新要求为准')
    const current = (await readDraftSnapshot(f.root)).drafts?.[0]
    expect(current).toMatchObject({ status: 'first_lesson_review', regeneratingFirstLesson: true, canRegenerateFirstLesson: false, canGenerateRemaining: false, canPublish: false, canContinue: false })
    expect((await readDraftSnapshot(f.root)).draftCourses?.[0]?.lessons[0]?.readme).toBe(before?.readme)
    await expect(publishDraft(f.root, f.draftId, f.revision)).rejects.toMatchObject({ code: 'generation-busy' })
    await expect(addStyleFeedback(f.root, f.draftId, f.revision, '生成中插队')).rejects.toMatchObject({ code: 'generation-busy' })
    const requestId = (await readDraft(f.root, f.draftId)).draft.continuation?.requestId
    expect(requestId).toBeTruthy()
    const claim = await claimFirstLesson(f.root, { draftId: f.draftId, expectedRevision: f.revision, requestId: requestId! })
    expect(claim.draft.status).toBe('generating_first_lesson')
    expect((await readLibraryWithDrafts(f.root)).draftCourses?.[0]?.lessons[0]?.code[0]?.content).toBe(before?.code[0]?.content)
    await expect(writeFirstLesson(f.root, { draftId: f.draftId, expectedRevision: f.revision, attemptId: claim.attemptId, lessonId: 'first', content: '# 太短', examples: [], handoff })).rejects.toMatchObject({ code: 'first-lesson-invalid' })
    const failed = (await readDraft(f.root, f.draftId)).draft
    expect(failed.status).toBe('first_lesson_review'); expect(failed.lessons).toHaveLength(1); expect(failed.lessons[0]?.lessonId).toBe('first')
    expect((await readLibraryWithDrafts(f.root)).draftCourses?.[0]?.lessons[0]?.readme).toBe(before?.readme)
    expect(await readFile(join(f.root, '.drafts', f.draftId, 'lessons', 'first', 'handoff.json'), 'utf8')).toContain('Embedding 把词变成向量')
    const newContent = content.replace('## 检查点', '## 新的检查点\n\n本版按最新偏好增加了代码注释。')
    const newHandoff = { ...handoff, taught: ['按最新风格重讲 Embedding'] }
    const written = await writeFirstLesson(f.root, { draftId: f.draftId, expectedRevision: f.revision, attemptId: claim.attemptId, lessonId: 'first', content: newContent, handoff: newHandoff, examples: [{ path: 'examples/points.py', content: '# 新版本：逐步注释\npoints = {"猫": [0.9, 0.8]}\n' }] })
    expect(written.status).toBe('first_lesson_review'); expect(written.revision).toBe(f.revision); expect(written.confirmedRevision).toBe(f.revision); expect(JSON.stringify(written.outline)).toBe(outlineBefore); expect(written.lessons).toHaveLength(1); expect(written.styleNotes).toEqual(['增加代码注释'])
    const preview = (await readLibraryWithDrafts(f.root)).draftCourses?.[0]?.lessons[0]
    expect(preview?.readme).toContain('本版按最新偏好增加了代码注释'); expect(preview?.code[0]?.content).toContain('# 新版本：逐步注释')
    expect(JSON.parse(await readFile(join(f.root, '.drafts', f.draftId, 'lessons', 'first', 'handoff.json'), 'utf8')).taught).toEqual(['按最新风格重讲 Embedding'])
    expect((await readLibraryWithDrafts(f.root)).drafts?.[0]).toMatchObject({ regeneratingFirstLesson: false, canRegenerateFirstLesson: true, canGenerateRemaining: true })
    await addStyleFeedback(f.root, f.draftId, f.revision, '增加直观示例')
    const again = await requestFirstLessonRegeneration(f.root, f.draftId, f.revision, controller)
    expect(again.started).toBe(true); expect(prompts[1]).toContain('- 增加直观示例'); expect(again.draft.outline).toEqual(written.outline); expect(again.draft.revision).toBe(f.revision)
  })

  it('allows regeneration for an unpublished single-lesson course, restores it after prompt failure, and refuses it after publication', async () => {
    const f = await course(1); expect(f.written.status).toBe('course_review')
    const failing: AuthorSessionController = { async prompt() { throw new Error('native prompt failed') } }
    const failed = await requestFirstLessonRegeneration(f.root, f.draftId, f.revision, failing)
    expect(failed.started).toBe(false); expect(failed.error).toContain('native prompt failed')
    const afterFail = (await readDraftSnapshot(f.root)).drafts?.[0]
    expect(afterFail).toMatchObject({ status: 'course_review', regeneratingFirstLesson: false, canPublish: true, canRegenerateFirstLesson: true })
    expect((await readLibraryWithDrafts(f.root)).draftCourses?.[0]?.lessons[0]?.readme).toBe(content)
    const controller: AuthorSessionController = { async prompt() { return { accepted: true } } }
    const started = await requestFirstLessonRegeneration(f.root, f.draftId, f.revision, controller)
    expect(started.started).toBe(true); expect(started.draft.status).toBe('course_review')
    expect((await readDraftSnapshot(f.root)).drafts?.[0]).toMatchObject({ regeneratingFirstLesson: true, canPublish: false, canRegenerateFirstLesson: false })
    const requestId = started.draft.continuation?.requestId
    const claim = await claimFirstLesson(f.root, { draftId: f.draftId, expectedRevision: f.revision, requestId: requestId! })
    await expect(publishDraft(f.root, f.draftId, f.revision)).rejects.toMatchObject({ code: 'generation-busy' })
    const written = await writeFirstLesson(f.root, { draftId: f.draftId, expectedRevision: f.revision, attemptId: claim.attemptId, lessonId: 'first', content: content.replace('## 检查点', '## 单课新检查点\n\n已重新生成。'), handoff, examples: [{ path: 'examples/points.py', content: 'points = {"猫": [0.9, 0.8]}\n' }] })
    expect(written.status).toBe('course_review'); expect((await readLibraryWithDrafts(f.root)).drafts?.[0]).toMatchObject({ regeneratingFirstLesson: false, canPublish: true, canRegenerateFirstLesson: true })
    const published = await publishDraft(f.root, f.draftId, f.revision); expect(published.status).toBe('published')
    await expect(requestFirstLessonRegeneration(f.root, f.draftId, f.revision, controller)).rejects.toMatchObject({ code: 'published-course' })
  })
})
