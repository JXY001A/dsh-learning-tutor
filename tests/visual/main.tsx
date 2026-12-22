import { createRoot } from 'react-dom/client'
import { useSyncExternalStore } from 'react'
import tutorReadme from '../fixtures/tutor-context/lesson-2/README.md?raw'
import tutorCode from '../fixtures/tutor-context/lesson-2/examples/cosine_similarity.py?raw'
import derivativeReadme from '../fixtures/tutor-context/lesson-3/README.md?raw'
import derivativeCode from '../fixtures/tutor-context/lesson-3/examples/derivative.py?raw'
import { LessonReader } from '@/client/components/LessonReader'
import { ZH } from '@/client/i18n/dictionaries'
import type { Translate } from '@/client/types'
import { TUTOR_MARKER } from '@/shared/constants'
import type {
  CourseDraftPhase,
  CourseDraftSnapshot,
  CourseDraftStatusSnapshot,
  CourseDraftStatusView,
  CourseDraftView,
  CourseOutline,
  LibraryCourse,
  LibrarySnapshot,
} from '@/shared/types'
import '@/client/styles/index.css'

const params = new URLSearchParams(window.location.search)
const width = Number(params.get('w') ?? '1440')
const height = Number(params.get('h') ?? '900')
const theme = params.get('theme') === 'dark' ? 'dark' : 'light'
const scenario = params.get('scenario') ?? 'home'

if (theme === 'dark') document.body.setAttribute('data-ds-dark-theme', '')
else document.body.removeAttribute('data-ds-dark-theme')

const host = document.getElementById('plugin-host')
if (host === null) throw new Error('missing #plugin-host')
host.style.width = `${width}px`
host.style.height = `${height}px`

const t: Translate = (key, values) => {
  const template = ZH[key as keyof typeof ZH] ?? key
  return template.replace(/\{(\w+)\}/g, (_, name: string) => String(values?.[name] ?? `{${name}}`))
}

const now = '2026-12-18T01:00:00.000Z'
const earlier = '2026-12-17T22:30:00.000Z'

function visualOutline(title: string, goal: string): CourseOutline {
  return {
    title, goal, audience: '前端工程师', learnerBackground: 'Python 基础有限，数学基础一般',
    assumptions: ['隔离视觉 harness 的合成数据'], prerequisites: ['熟悉 JavaScript/TypeScript'],
    outcomes: ['能说明查表与余弦相似度的含义'], teachingStrategy: '示例驱动，先预测再运行',
    technicalEnvironment: 'Python 3.10+ 与 NumPy', totalEstimatedMinutes: 45,
    lessons: [{
      id: 'only-lesson', title: '唯一示例课', objective: '用一个小例子核对学习库首页',
      keyConcepts: ['查表'], practice: '运行一个查表小例子', checkpoint: '能解释返回的一行数',
      dependsOn: [], estimatedMinutes: 45,
    }],
  }
}

interface DraftOptions {
  status: CourseDraftView['status']
  confirmedRevision?: number | null
  generatedLessons?: CourseDraftView['generatedLessons']
  lessonState?: CourseDraftView['lessonStates'][number]['state']
  previewLessonKey?: string | null
  canContinue?: boolean
  canGenerateRemaining?: boolean
  canPublish?: boolean
  continuation?: CourseDraftView['continuation']
  updatedAt?: string
}

function makeDraft(id: string, title: string, goal: string, options: DraftOptions): CourseDraftView {
  const confirmedRevision = options.confirmedRevision ?? null
  const phase: CourseDraftPhase | null = confirmedRevision === null ? null : 'first_lesson'
  return {
    draftId: 'draft-' + id, sessionId: 'visual-session-' + id, title, goal, status: options.status,
    revision: 1, confirmedRevision, createdAt: now, updatedAt: options.updatedAt ?? now,
    outline: visualOutline(title, goal), firstLesson: null,
    generatedLessons: options.generatedLessons ?? [],
    lessonStates: [{ lessonId: 'only-lesson', title: '唯一示例课', state: options.lessonState ?? (options.status === 'generating_first_lesson' ? 'generating' : 'pending') }],
    styleNotes: [], totalLessons: 1,
    previewLessonKey: options.previewLessonKey ?? null,
    canContinue: options.canContinue ?? false,
    canGenerateRemaining: options.canGenerateRemaining ?? false,
    canPublish: options.canPublish ?? false,
    phase, publishedCourseId: null, publishedAt: null,
    stopInfo: null,
    continuation: options.continuation ?? null,
    lastError: null, sources: [],
    timings: { outlineGenerateMs: 12000, firstLessonGenerateMs: null, firstReadableMs: null, fullCourseGenerateMs: null },
    metrics: { firstLessonAttempts: 0, retryCount: 0, remainingAttempts: 0, modelCalls: null, tokens: null, tokenNote: '隔离视觉 harness 合成数据', lessonMetrics: [] },
  }
}

const draftOutline = makeDraft('preview-outline', '理解 Embedding 的实践入门', '用一个小例子理解查表、余弦相似度与 Top-K', {
  status: 'outline_draft', updatedAt: earlier,
})
const draftReview = makeDraft('review-first', 'Embedding 向量与查表', '第一课已生成，等待预览教学方式', {
  status: 'first_lesson_review', confirmedRevision: 1, generatedLessons: [{ lessonId: 'only-lesson', title: '唯一示例课' }],
  lessonState: 'validated', previewLessonKey: 'preview-draft-review-first/only-lesson', updatedAt: now,
})
const draftPaused = makeDraft('paused-remaining', 'Top-K 向量检索实战', '已生成第一课，暂停后可继续', {
  status: 'paused', confirmedRevision: 1, generatedLessons: [{ lessonId: 'only-lesson', title: '唯一示例课' }],
  lessonState: 'validated', canContinue: true, updatedAt: earlier,
})
const draftGenerating = makeDraft('active-first', 'Embedding 检索实践课', '从向量查表到相似度检索的生成中课程', {
  status: 'generating_first_lesson', confirmedRevision: 1, canContinue: true, continuation: { state: 'requested' },
})

const outlineSeed = draftOutline.outline!
const longOutlineGoal = '理解 Embedding 向量的表示方式，掌握向量查表与余弦相似度计算，并使用 NumPy 独立实现一个简单的 Top-K 相似度检索器。' + '还要能够用自己的话解释每一个矩阵维度的含义，在遇到不熟悉的向量结果时先从小样本和手算过程核对，再逐步扩展到更复杂的词表与查询场景，最终形成可以复现和验证的完整学习记录。'.repeat(2)
const longFinalOutcome = '一个可运行的 Python 向量检索示例，支持词向量查询、相似度计算和 Top-K 排序。' + '它应当带有清晰的输入输出示例、边界情况说明和可以独立运行的小练习，而不是只给出零散的函数定义。'.repeat(2)
const outlineDetailed: CourseDraftView = {
  ...draftOutline,
  totalLessons: 3,
  generatedLessons: [],
  lessonStates: [
    { lessonId: 'embedding-lookup', title: 'Embedding 向量与查表', state: 'pending' },
    { lessonId: 'cosine-similarity', title: '余弦相似度：比较方向，而不是长度', state: 'pending' },
    { lessonId: 'top-k-retriever', title: '构建 Top-K 向量相似度检索器', state: 'pending' },
  ],
  title: '从零理解 Embedding：用 NumPy 搭建相似度检索器',
  goal: longOutlineGoal,
  outline: {
    ...outlineSeed,
    title: '从零理解 Embedding：用 NumPy 搭建相似度检索器',
    goal: longOutlineGoal,
    finalOutcome: longFinalOutcome,
    outcomes: ['解释词、Token、整数 ID 与向量矩阵之间的关系', '手算余弦相似度并用 NumPy 验证', '独立实现一个 Top-K 相似度检索器'],
    technicalEnvironment: 'Python 3.10+ 与 NumPy',
    totalEstimatedMinutes: 165,
    lessons: [
      { id: 'embedding-lookup', title: 'Embedding 向量与查表', objective: '理解词、Token、整数 ID 和向量矩阵之间的关系。', keyConcepts: ['Token 与词表', '向量与维度', 'Embedding 矩阵', 'NumPy 数组索引'], practice: '实现 lookup_vector() 函数，根据输入词查询对应的向量。', checkpoint: '能解释向量矩阵的每一行和每一列。', dependsOn: [], estimatedMinutes: 50 },
      { id: 'cosine-similarity', title: '余弦相似度：比较方向，而不是长度', objective: '通过二维几何直观理解点积、向量模长与余弦相似度公式。', keyConcepts: ['点积', '向量模长', '余弦相似度'], practice: '使用 NumPy 实现 cosine_similarity() 并验证不同语义词对的得分。', checkpoint: '不查公式也能解释为什么要除以两个向量的长度。', dependsOn: ['embedding-lookup'], estimatedMinutes: 55 },
      { id: 'top-k-retriever', title: '构建 Top-K 向量相似度检索器', objective: '综合前两节课，实现一个可运行的检索程序。', keyConcepts: ['向量归一化', '批量矩阵相似度', 'Top-K 排序'], practice: '封装完整的 VectorRetriever 类，支持命令行交互检索。', checkpoint: '输入一个词能够返回最相似的 Top-K 词与分数。', dependsOn: ['embedding-lookup', 'cosine-similarity'], estimatedMinutes: 60 },
    ],
  },
}
const previewDraft: CourseDraftView = {
  ...outlineDetailed, status: 'first_lesson_review', confirmedRevision: 1,
  generatedLessons: [{ lessonId: 'embedding-lookup', title: 'Embedding 向量与查表' }],
  lessonStates: [
    { lessonId: 'embedding-lookup', title: 'Embedding 向量与查表', state: 'validated' },
    { lessonId: 'cosine-similarity', title: '余弦相似度：比较方向，而不是长度', state: 'pending' },
    { lessonId: 'top-k-retriever', title: '构建 Top-K 向量相似度检索器', state: 'pending' },
  ],
  previewLessonKey: 'preview-draft-preview-outline/embedding-lookup', canGenerateRemaining: true, canContinue: false, canPublish: false,
}
const singleOutline = { ...previewDraft.outline!, title: '单课验证：用 NumPy 理解向量查表', totalEstimatedMinutes: 50, lessons: previewDraft.outline!.lessons.slice(0, 1) }
const singleDraft: CourseDraftView = {
  ...previewDraft, title: singleOutline.title, goal: singleOutline.goal, outline: singleOutline, status: 'course_review',
  totalLessons: 1, generatedLessons: [{ lessonId: 'embedding-lookup', title: 'Embedding 向量与查表' }],
  lessonStates: [{ lessonId: 'embedding-lookup', title: 'Embedding 向量与查表', state: 'validated' }],
  canPublish: true, canGenerateRemaining: false, canContinue: false,
}
let visualPreviewCourses: LibraryCourse[] = []
const visualDrafts: CourseDraftView[] =
  scenario === 'outline' ? [outlineDetailed]
    : scenario === 'preview' ? [previewDraft]
      : scenario === 'preview-single' ? [singleDraft]
    : scenario === 'drafts' ? [draftOutline, draftReview, draftPaused]
      : scenario === 'generating' ? [draftGenerating]
        : []

function statusOf(draft: CourseDraftView): CourseDraftStatusView {
  return {
    draftId: draft.draftId,
    sessionId: draft.sessionId,
    outlineSaved: draft.outline !== null,
    status: draft.status,
    revision: draft.revision,
    confirmedRevision: draft.confirmedRevision,
    updatedAt: draft.updatedAt,
    canContinue: draft.canContinue,
    previewLessonKey: draft.previewLessonKey,
    generatedLessonCount: draft.generatedLessons.length,
    totalLessons: draft.totalLessons,
    canGenerateRemaining: draft.canGenerateRemaining,
    canPublish: draft.canPublish,
    phase: draft.phase,
    publishedCourseId: draft.publishedCourseId,
    continuationState: draft.continuation?.state ?? null,
    lastError: draft.lastError,
  }
}

const COURSE_TEMPLATES = [
  { title: '用 NumPy 理解 Embedding 查表', goal: '实现向量查表并解释输出形状', language: 'python' },
  { title: '从零理解 Transformer', goal: '通过 Python 和 NumPy 逐步实现注意力机制', language: 'python' },
  { title: 'AI Agent 工程实践', goal: '从工具调用到完整的智能体工作流', language: 'typescript' },
  { title: 'React 运行机制与源码解析', goal: '深入理解 Fiber、Scheduler 与 Hooks', language: 'typescript' },
  { title: '大语言模型数学基础', goal: '从向量运算到概率分布与梯度下降', language: 'math' },
]

function expandCourses(base: LibraryCourse[]): LibraryCourse[] {
  const seed = base[0]
  if (seed === undefined) return []
  return COURSE_TEMPLATES.map((template, index) => {
    if (index === 0) {
      return { ...seed, title: template.title, goal: template.goal, summary: template.goal, technicalContext: { ...(seed.technicalContext ?? {}), language: template.language } }
    }
    const courseId = 'visual-course-' + (index + 1)
    const lessons = seed.lessons.map((lesson, lessonIndex) => ({
      ...lesson,
      id: courseId + '-lesson-' + (lessonIndex + 1),
      key: courseId + '/' + courseId + '-lesson-' + (lessonIndex + 1),
      courseId,
      title: ['认识核心概念', '动手实践', '综合练习'][lessonIndex] ?? lesson.title,
      summary: seed.goal,
    }))
    return {
      ...seed,
      id: courseId,
      title: template.title,
      goal: template.goal,
      summary: template.goal,
      technicalContext: { ...(seed.technicalContext ?? {}), language: template.language },
      lessons,
    }
  })
}

function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json; charset=utf-8' } })
}

function pagerReadme(title: string, chapter: string, index: number): string {
  const paragraphs = Array.from({ length: 4 }, (_, i) => `这是${title}的第 ${i + 1} 段说明：沿着课程目录顺序继续阅读，正文末尾可以用随文导航前往相邻课时。学习时先观察例子，再把步骤复述成自己的话。`).join('\n\n')
  return [
    `# ${title}`,
    '',
    `## ${title} · 概念`,
    '',
    paragraphs,
    '',
    `## ${title} · 例子`,
    '',
    `第 ${chapter} 章的例子 ${index}：把问题拆成小步骤，写出中间变化量，再检查每一步的依据。`,
    '',
    `## ${title} · 小结`,
    '',
    `用一句话总结第 ${index} 课：先理解变化率，再按顺序完成练习。`,
  ].join('\n')
}

interface VisualAnnotationHarness {
  inserted: Array<{ prompt: string; summary: unknown }>
  notes: {
    seq: number
    failCreate: boolean
    failUpdate: boolean
    calls: Array<Record<string, unknown>>
    items: Array<Record<string, unknown>>
  }
}
const annotationHarness: VisualAnnotationHarness = { inserted: [], notes: { seq: 0, failCreate: false, failUpdate: false, calls: [], items: [] } }
if (scenario === 'm3-annotation') (window as unknown as { __annotationHarness?: VisualAnnotationHarness }).__annotationHarness = annotationHarness
const nativeFetch = window.fetch.bind(window)
window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  const url = new URL(raw, window.location.href)
  const path = url.pathname
  if (scenario === 'm3-annotation' && path === '/dsh-learning-tutor/notes' && (init?.method ?? 'GET') === 'POST') {
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
    annotationHarness.notes.calls.push(body)
    const now = new Date().toISOString()
    if (body.action === 'create') {
      if (annotationHarness.notes.failCreate) return json({ error: 'visual-notes-missing', code: 'visual-notes-missing', message: 'notes route missing' }, 404)
      annotationHarness.notes.seq += 1
      const note: Record<string, unknown> = {
        schemaVersion: 1, id: 'note-' + String(annotationHarness.notes.seq).padStart(16, '0'),
        title: String(body.title ?? ''), body: String(body.body ?? ''), createdAt: now, updatedAt: now, revision: 0,
        ...(typeof body.courseId === 'string' ? { courseId: body.courseId } : {}),
        ...(typeof body.lessonId === 'string' ? { lessonId: body.lessonId } : {}),
        ...(typeof body.courseTitle === 'string' ? { courseTitle: body.courseTitle } : {}),
        ...(typeof body.lessonTitle === 'string' ? { lessonTitle: body.lessonTitle } : {}),
        ...(typeof body.source === 'object' && body.source !== null ? { source: body.source } : {}),
      }
      annotationHarness.notes.items.unshift(note)
      return json({ note })
    }
    if (body.action === 'update') {
      if (annotationHarness.notes.failUpdate) return json({ code: 'note-not-found', message: 'note does not exist' }, 404)
      const index = annotationHarness.notes.items.findIndex(note => note.id === body.id)
      if (index < 0) return json({ code: 'note-not-found', message: 'note does not exist' }, 404)
      const existing = annotationHarness.notes.items[index]!
      if (existing.revision !== body.expectedRevision) return json({ code: 'revision-conflict', message: 'conflict' }, 409)
      const updated = { ...existing, title: typeof body.title === 'string' ? body.title : existing.title, body: typeof body.body === 'string' ? body.body : existing.body, revision: Number(existing.revision) + 1, updatedAt: now }
      annotationHarness.notes.items = [updated, ...annotationHarness.notes.items.filter(note => note.id !== existing.id)]
      return json({ note: updated })
    }
    return json({ error: 'invalid-action' }, 400)
  }
  if (path === '/dsh-learning-tutor/library.json' && scenario === 'longtext') {
    const response = await nativeFetch(url.href, init)
    const data = await response.json() as LibrarySnapshot
    const seed = data.courses[0]
    if (seed !== undefined) {
      const title = '超长课程标题：' + '从零理解向量检索与排序的完整实践路径'.repeat(4)
      const goal = '这是一段用于验收长摘要布局的学习目标：' + '把复杂主题拆成可手算的小步骤，再通过代码验证每个假设，最后组合成完整示例。'.repeat(6)
      const lessons = Array.from({ length: 120 }, (_, index) => {
        const lesson = seed.lessons[index % seed.lessons.length]!
        const number = String(index + 1).padStart(3, '0')
        return { ...lesson, id: 'long-lesson-' + number, key: 'long-course/long-lesson-' + number, courseId: 'long-course', number, title: '第 ' + number + ' 课｜长标题与大量课时的换行和截断验收' }
      })
      data.courses = [{ ...seed, id: 'long-course', title, goal, summary: goal, lessons }]
    }
    return json({ ...data, drafts: [], draftCourses: [] })
  }
  if (path === '/dsh-learning-tutor/library.json' && scenario === 'navigation') {
    url.searchParams.set('scenario', 'navigation')
    return nativeFetch(url.href, init)
  }
  if (path === '/dsh-learning-tutor/library.json') {
    const response = await nativeFetch(url.href, init)
    const data = await response.json() as LibrarySnapshot
    if (scenario === 'empty') return json({ ...data, courses: [], drafts: [], draftCourses: [] })
    if (scenario === 'tutor') { const base = expandCourses(data.courses)[0]!; const lesson = { ...base.lessons[1]!, id: 'cosine-tutor', key: 'embedding-lookup/cosine-tutor', number: '02', title: '相似度与余弦', readme: tutorReadme, code: [{ name: 'examples/cosine_similarity.py', content: tutorCode }], deliverables: ['解释余弦公式'] }; return json({ ...data, courses: [{ ...base, id: 'embedding-lookup', title: '从零理解 Embedding', goal: '用 Python 和 NumPy 从零理解 Embedding 并实现查表与相似度检索。', summary: '局部课文助教验收', learnerBackground: '前端工程师，熟悉 JS/TS，Python 与数学基础有限。', technicalContext: { conventions: ['教学策略：先直觉与具体数字，再引入公式', '技术环境：Python 3 + NumPy；适合用 JavaScript 类比'] }, teachingPreferences: ['多用 JavaScript 类比', '减少抽象推导'], lessons: [lesson] }], drafts: [], draftCourses: [] }) }
    if (scenario === 'm3' || scenario === 'm3-dual' || scenario === 'm3-bench' || scenario === 'm3-input-bench' || scenario === 'm3-annotation') { const base = expandCourses(data.courses)[0]!; const lesson = { ...base.lessons[1]!, id: 'derivative-tutor', key: 'embedding-lookup/derivative-tutor', number: '03', title: '导数与求导法则', readme: scenario === 'm3-input-bench' ? tutorReadme : derivativeReadme, code: [{ name: 'examples/derivative.py', content: derivativeCode }], deliverables: ['解释乘积法则并求导'] }; return json({ ...data, courses: [{ ...base, id: 'embedding-lookup', title: '从零理解 Embedding', goal: '用 Python 和 NumPy 从零理解 Embedding 并实现查表与相似度检索。', summary: 'M3.0 助教气泡与回答排版验收', learnerBackground: '前端工程师，熟悉 JS/TS，Python 与数学基础有限。', technicalContext: { conventions: ['教学策略：先直觉与具体数字，再引入公式', '技术环境：Python 3 + NumPy；适合用 JavaScript 类比'] }, teachingPreferences: ['多用 JavaScript 类比', '减少抽象推导'], lessons: [lesson] }], drafts: [], draftCourses: [] }) }
    if (scenario === 'pager' || scenario === 'pager-single' || scenario === 'pager-tutor') {
      const base = expandCourses(data.courses)[0]!
      const longAdjacentTitle = ('第 3 课｜' + '乘积法则与链式法则的综合应用与条件判断'.repeat(30)).slice(0, 350)
      const pagerTutorReadme = (title: string, chapter: string, index: number) => [
        ...Array.from({ length: 6 }, (_, i) => `## ${title} · 段落 ${i + 1}\n\n这是第 ${chapter} 章第 ${index} 课的第 ${i + 1} 段说明：沿着课程目录顺序继续阅读，正文末尾可以用随文导航前往相邻课时。学习时先观察例子，再把步骤复述成自己的话。`),
        `## ${title} · 小结\n\n用一句话总结第 ${index} 课：先理解变化率，再按顺序完成练习。`,
      ].join('\n\n')
      const makeLesson = (courseId: string, index: number, title: string, chapter: string) => ({
        ...base.lessons[0]!,
        id: 'lesson-' + String(index).padStart(2, '0'),
        key: courseId + '/lesson-' + String(index).padStart(2, '0'),
        courseId,
        number: String(index).padStart(2, '0'),
        title,
        summary: title,
        readme: scenario === 'pager-tutor' ? pagerTutorReadme(title, chapter, index) : pagerReadme(title, chapter, index),
        code: scenario === 'pager-tutor' ? [{ name: 'examples/derivative.py', content: derivativeCode }] : [],
        dependsOn: [],
        deliverables: [],
      })
      const courseId = scenario === 'pager-single' ? 'pager-single' : scenario === 'pager-tutor' ? 'pager-tutor-course' : 'pager-course'
      const titles = scenario === 'pager-tutor' ? [
        ['第 1 课｜函数与变化率', '1'],
        ['第 2 课｜导数定义', '1'],
        [longAdjacentTitle, '2'],
        ['第 4 课｜链式法则', '2'],
        ['第 5 课｜综合应用', '3'],
      ] : [
        ['第 1 课｜函数与变化率', '1'],
        ['第 2 课｜导数定义', '1'],
        ['第 3 课｜乘积法则', '2'],
        ['第 4 课｜链式法则', '2'],
        ['第 5 课｜综合应用', '3'],
      ]
      const lessons = scenario !== 'pager-single'
        ? titles.map(([title, chapter], i) => makeLesson(courseId, i + 1, title!, chapter!))
        : [makeLesson(courseId, 1, '唯一的单课', '1')]
      return json({ ...data, courses: [{ ...base, id: courseId, title: scenario === 'pager' ? '求导系列课' : '单课课程', goal: '按真实课程目录顺序学习求导', summary: '随文上一课/下一课导航验收', lessons }], drafts: [], draftCourses: [] })
    }
    if (scenario === 'preview' || scenario === 'preview-single') {
      const seedLesson = data.courses[0]?.lessons[0]
      if (seedLesson !== undefined) {
        const previewId = 'preview-draft-preview-outline'
        const longReadme = seedLesson.readme + '\n\n' + Array.from({ length: 18 }, (_, index) => '## 滚动验证小节 ' + String(index + 1) + '\n\n' + '这一段用于验证真实 Markdown 阅读容器在分屏、视图切换和偏好面板开关之间保留阅读位置。'.repeat(4)).join('\n\n')
        const makeCode = (label: string) => Array.from({ length: 180 }, (_, index) => 'value_' + label + '_' + String(index) + ' = ' + String(index) + '  # ' + label + ' 长代码滚动验证').join('\n')
        const activeDraft = scenario === 'preview-single' ? singleDraft : previewDraft
        visualPreviewCourses = [{
          id: previewId, title: activeDraft.title, goal: activeDraft.goal, summary: 'AI 生成草稿 · 已生成 ' + activeDraft.generatedLessons.length + '/' + activeDraft.totalLessons + ' 课', locale: '', technicalContext: null, provenance: null,
          lessons: [{ ...seedLesson, id: 'embedding-lookup', key: previewId + '/embedding-lookup', courseId: previewId, number: '01', title: seedLesson.title, readme: longReadme, code: [{ name: 'examples/vector_table.py', content: makeCode('primary') }, { name: 'examples/second_pass.py', content: makeCode('second') }], summary: '这一课只解决一个问题：给一个词，怎样从 Embedding 表里取出它对应的那一行数？', dependsOn: [], deliverables: ['实现 lookup_vector()'] }],
        }]
      }
    }
    return json({ ...data, courses: expandCourses(data.courses), drafts: visualDrafts, draftCourses: scenario === 'preview' || scenario === 'preview-single' ? visualPreviewCourses : [] })
  }
  if (path === '/dsh-learning-tutor/author/status' && visualDrafts.length > 0) {
    return json({ version: 'visual-' + scenario, drafts: visualDrafts.map(statusOf) } satisfies CourseDraftStatusSnapshot)
  }
  if (path === '/dsh-learning-tutor/author/drafts' && visualDrafts.length > 0) {
    return json({ version: 'visual-' + scenario, drafts: visualDrafts, draftCourses: scenario === 'preview' || scenario === 'preview-single' ? visualPreviewCourses : [] } satisfies CourseDraftSnapshot)
  }
  if ((path === '/dsh-learning-tutor/import/preview' || path === '/dsh-learning-tutor/import') && (scenario === 'preview' || scenario === 'stale')) {
    url.searchParams.set('scenario', scenario)
    return nativeFetch(url.href, init)
  }
  return nativeFetch(input, init)
}

// Synthetic DSH-native chat facade for UI screenshots only: it does not call any model.
let tutorChat: { legacy: { nodes: Array<Record<string, unknown>>; partial: { blocks: Array<{ kind: string; text: string }> } | null } } = { legacy: { nodes: [], partial: null } }
const tutorInputSnap = { phase: 'plain', draft: '', attachmentIds: [] }
const tutorListeners = new Set<() => void>()
const tutorEmit = () => { for (const listener of tutorListeners) listener() }
const useTutorChat = <T,>(selector: (value: typeof tutorChat) => T): T => selector(useSyncExternalStore(listener => { tutorListeners.add(listener); return () => tutorListeners.delete(listener) }, () => tutorChat))
const useTutorInput = <T,>(selector: (value: typeof tutorInputSnap) => T): T => selector(tutorInputSnap)
let pendingTutor: { prompt: string } | null = null
let tutorSeq = 1
const DERIVATIVE_ANSWER = [
  '> **重点**：对 $f(x)=x^2\\sin x$ 求导，核心是乘积法则 $(uv)\'=u\'v+uv\'$。',
  '',
  '1. 识别两部分：$u=x^2$，$v=\\sin x$。',
  '2. 分别求导：$u\'=2x$，$v\'=\\cos x$。',
  '3. 代入公式并整理，得到导数：',
  '',
  '$$',
  'f\'(x)=2x\\sin x+x^2\\cos x',
  '$$',
  '',
  '| 部分 | 导数 | 依据 |',
  '| --- | --- | --- |',
  '| $x^2$ | $2x$ | 幂法则 |',
  '| $\\sin x$ | $\\cos x$ | 三角函数导数 |',
  '',
  '```python',
  'import sympy as sp',
  'x = sp.Symbol("x")',
  'print(sp.diff(x**2 * sp.sin(x), x))',
  '```',
  '',
  '> **易错点**：不要漏掉第二项 $x^2\\cos x$；两项都要保留。',
].join('\n')
const ANNOTATION_FOLLOWUP_ANSWER = [
  '补充说明：先判断 $dw$ 的符号，再决定往哪边调整，步长由 $lr$ 控制。',
  '',
  '> **重点**：符号决定方向，步长决定每次走多远。',
  '',
  '$$',
  'w = w - lr \\cdot dw',
  '$$',
  '',
  '```python',
  'w = w - lr * dw',
  'b = b - lr * db',
  '```',
  '',
  '每一步都会让 loss 变小。',
  '',
  '【LR_NOTE_V1】先看 dw 符号再走一小步。',
].join('\n')
const streamSyntheticAnswer = (prompt: string, answer: string) => {
  const nodes = [...tutorChat.legacy.nodes, { kind: 'user', seq: tutorSeq++, content: [{ type: 'text', text: prompt }] }]
  tutorChat = { legacy: { nodes, partial: { blocks: [{ kind: 'text', text: '' }] } } }
  tutorEmit()
  let cursor = 0
  const timer = window.setInterval(() => {
    cursor = Math.min(answer.length, cursor + 46)
    const partial = answer.slice(0, cursor)
    if (cursor < answer.length) {
      tutorChat = { legacy: { nodes, partial: { blocks: [{ kind: 'text', text: partial }] } } }
      tutorEmit()
      return
    }
    window.clearInterval(timer)
    window.setTimeout(() => {
      tutorChat = { legacy: { nodes: [...nodes, { kind: 'assistant', seq: tutorSeq++, blocks: [{ kind: 'text', text: answer }] }], partial: null } }
      tutorEmit()
    }, 220)
  }, 70)
}
const streamDerivativeAnswer = (prompt: string) => streamSyntheticAnswer(prompt, DERIVATIVE_ANSWER)
const tutorActions = { insertQuote: (prompt: string, summary?: unknown) => { pendingTutor = { prompt }; if (scenario === 'm3-annotation') annotationHarness.inserted.push({ prompt, summary }); return true }, submit: () => { if (pendingTutor === null) return; const q = pendingTutor; pendingTutor = null; if (scenario === 'm3-annotation') { streamSyntheticAnswer(q.prompt, ANNOTATION_FOLLOWUP_ANSWER); return } if (scenario === 'm3' || scenario === 'm3-dual' || scenario === 'm3-bench' || scenario === 'm3-input-bench') { streamDerivativeAnswer(q.prompt); return } tutorChat = { legacy: { nodes: [...tutorChat.legacy.nodes, { kind: 'user', seq: tutorSeq++, content: [{ type: 'text', text: q.prompt }] }], partial: null } }; tutorEmit(); window.setTimeout(() => { const isCode = q.prompt.includes('当前代码文件：examples/cosine_similarity.py'); const answer = isCode ? '### 这几行在计算什么\n\n- 第 4 行 `np.dot(a, b)`：两个向量的点积，对应位相乘再相加。\n- 第 5–6 行 `np.linalg.norm`：分别求两个向量的长度。\n- 第 7 行：点积除以两个长度的乘积，得到余弦相似度。\n\n### JavaScript 的等价逻辑\n\n```js\nfunction cosine(a, b) {\n  const dot = a.reduce((s, x, i) => s + x * b[i], 0)\n  const len = v => Math.sqrt(v.reduce((s, x) => s + x * x, 0))\n  return dot / (len(a) * len(b))\n}\n```\n\n**补充知识**：这里只是等价逻辑，未实际运行。' : '### 为什么要除以长度？\n\n点积会随着向量变长而变大，不能直接比较方向。除以两个长度后，只留下夹角的余弦：\n\n$\n\\cos(\\theta)=\\frac{a\\cdot b}{\\|a\\|\\|b\\|}\n$\n\n举例：`a=(1,0)`、`b=(0,1)` 点积为 0，互相垂直；`b=(1,0)` 时结果是 1，方向相同。\n\n**教材要点**：归一化后分数在 -1 到 1 之间。**补充**：长为 0 的向量没有方向，不能作除数。'; tutorChat = { legacy: { nodes: [...tutorChat.legacy.nodes, { kind: 'assistant', seq: tutorSeq++, blocks: [{ kind: 'text', text: answer }] }], partial: null } }; tutorEmit() }, 180) } }
if (scenario === 'm3-bench' || scenario === 'm3-input-bench') {
  const nodes: Array<Record<string, unknown>> = []
  for (let i = 0; i < 10; i++) {
    nodes.push({ kind: 'user', seq: tutorSeq++, content: [{ type: 'text', text: `${TUTOR_MARKER}\n【第 1 课】\n请解释第 ${i + 1} 个问题：为什么要用乘积法则？` }] })
    nodes.push({ kind: 'assistant', seq: tutorSeq++, blocks: [{ kind: 'text', text: DERIVATIVE_ANSWER }] })
  }
  tutorChat = { legacy: { nodes, partial: null } }
}
createRoot(host).render(scenario === 'm3-dual' ? (
  <div style={{ display: 'flex', width: '100%', height: '100%' }}>
    <div style={{ flex: '1 1 60%', minWidth: 0, height: '100%' }}><LessonReader t={t} useChat={useTutorChat} useInput={useTutorInput} inputActions={tutorActions} /></div>
    <div style={{ flex: '1 1 40%', minWidth: 0, height: '100%', borderLeft: '1px solid #d7deea' }}><LessonReader t={t} useChat={useTutorChat} useInput={useTutorInput} inputActions={tutorActions} /></div>
  </div>
) : scenario === 'tutor' || scenario === 'm3' || scenario === 'm3-bench' || scenario === 'm3-input-bench' || scenario === 'm3-annotation' || scenario === 'pager' || scenario === 'pager-single' || scenario === 'pager-tutor' ? <LessonReader t={t} useChat={useTutorChat} useInput={useTutorInput} inputActions={tutorActions} /> : <LessonReader t={t} />)
