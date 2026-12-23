// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { OutlineWorkspace } from '@/client/components/OutlineWorkspace'
import { I18nProvider } from '@/client/i18n/context'
import { ZH } from '@/client/i18n/dictionaries'
import { courseProgressOf } from '@/client/lib/drafts'
import { createWorkspaceStore } from '@/client/store/workspace'
import { WorkspaceProvider } from '@/client/store/context'
import type { Translate } from '@/client/types'
import type { CourseDraftView, CourseOutline, LibrarySnapshot } from '@/shared/types'
import { AUTHOR_CONFIRM_ROUTE, AUTHOR_CONTINUE_ROUTE, AUTHOR_GENERATE_ROUTE, AUTHOR_PUBLISH_ROUTE } from '@/shared/constants'

const t: Translate = (key, params) => (ZH[key as keyof typeof ZH] ?? key).replace(/\{(\w+)\}/g, (_, name: string) => String(params?.[name] ?? ''))
const outline: CourseOutline = { title: '从零理解向量检索', goal: '用 Python 从零实现向量检索。', audience: '前端工程师', learnerBackground: '熟悉 TypeScript', assumptions: ['数学从直观开始'], prerequisites: ['基础 Python'], outcomes: ['解释余弦相似度'], teachingStrategy: '理论与实践结合', technicalEnvironment: 'Python 3 + NumPy', finalOutcome: '可运行的检索器', totalEstimatedMinutes: 165, lessons: [ { id: 'v1', title: '向量与查表', objective: '理解向量。', keyConcepts: ['向量'], practice: '实现 lookup', checkpoint: '能解释维度', dependsOn: [], estimatedMinutes: 50 }, { id: 'v2', title: '余弦相似度', objective: '理解方向。', keyConcepts: ['余弦'], practice: '实现 cosine', checkpoint: '能验证得分', dependsOn: ['v1'], estimatedMinutes: 55 }, { id: 'v3', title: 'Top-K', objective: '组合为检索器。', keyConcepts: ['排序'], practice: '实现检索器', checkpoint: '能返回结果', dependsOn: ['v1','v2'], estimatedMinutes: 60 } ] }
type Scenario = { name: string; draft: CourseDraftView; step: number; subtitle: string; footer: string[]; action?: { label: string; route: string; key: string }; preview?: boolean }
const snapshot: LibrarySnapshot = { source: 'test', fetchedAt: '2026-12-18T00:00:00.000Z', version: 'empty', courses: [], warnings: [], drafts: [], draftCourses: [] }
function draftFor(status: CourseDraftView['status'], done: number, canContinue: boolean, canGenerateRemaining: boolean, canPublish: boolean, confirmedRevision: number | null = 1): CourseDraftView {
  const generated = outline.lessons.slice(0, done).map(item => ({ lessonId: item.id, title: item.title }))
  return { draftId: 'draft-flow', sessionId: 'session-flow', title: outline.title, goal: outline.goal, status, revision: 1, confirmedRevision, createdAt: '2026-12-18T00:00:00.000Z', updatedAt: '2026-12-18T00:00:00.000Z', outline, firstLesson: done > 0 ? generated[0]! : null, generatedLessons: generated, lessonStates: outline.lessons.map((item, index) => ({ lessonId: item.id, title: item.title, state: index < done ? 'validated' : 'pending' })), styleNotes: [], totalLessons: outline.lessons.length, previewLessonKey: done > 0 && status !== 'published' ? 'preview-draft-flow/' + outline.lessons[0]!.id : null, canContinue, canGenerateRemaining, canPublish, phase: done === 0 ? 'first_lesson' : done < outline.lessons.length ? 'remaining_lessons' : null, publishedCourseId: status === 'published' ? 'published-flow' : null, publishedAt: status === 'published' ? '2026-12-18T00:00:00.000Z' : null, stopInfo: null, continuation: null, lastError: null, sources: [], timings: { outlineGenerateMs: null, firstLessonGenerateMs: null, firstReadableMs: null, fullCourseGenerateMs: null }, metrics: { firstLessonAttempts: 0, retryCount: 0, remainingAttempts: 0, modelCalls: null, tokens: null, tokenNote: '', lessonMetrics: [] } }
}
const confirmLabel = t('outline.confirm')
const continueFirstLabel = t('outline.continueFirst')
const continueRemainingLabel = t('outline.continueRemaining')
const generateRemainingLabel = t('outline.generateRemaining')
const publishLabel = t('draft.publish')
const backLabel = t('outline.back')
const previewLabel = t('outline.previewFirst')
const scenarios: Scenario[] = [
  { name: '未确认大纲', subtitle: 'outline.subtitle', draft: draftFor('outline_draft', 0, false, false, false, null), step: 1, footer: [confirmLabel, backLabel], action: { label: confirmLabel, route: AUTHOR_CONFIRM_ROUTE, key: 'confirm' } },
  { name: '第一课生成中', subtitle: 'outline.subtitle.firstGenerating', draft: draftFor('generating_first_lesson', 0, true, false, false), step: 2, footer: [backLabel] },
  { name: '第一课待预览', subtitle: 'outline.subtitle.firstReady', draft: draftFor('first_lesson_review', 1, false, true, false), step: 2, footer: [previewLabel, generateRemainingLabel, backLabel], preview: true, action: { label: generateRemainingLabel, route: AUTHOR_GENERATE_ROUTE, key: 'generate' } },
  { name: '首课生成失败', subtitle: 'outline.subtitle.recoverFirst', draft: draftFor('needs_retry', 0, true, false, false), step: 2, footer: [continueFirstLabel, backLabel], action: { label: continueFirstLabel, route: AUTHOR_CONTINUE_ROUTE, key: 'continue-first' } },
  { name: '已生成部分课程后暂停', subtitle: 'outline.subtitle.recoverRemaining', draft: draftFor('paused', 1, true, false, false), step: 3, footer: [previewLabel, continueRemainingLabel, backLabel], preview: true, action: { label: continueRemainingLabel, route: AUTHOR_CONTINUE_ROUTE, key: 'continue-remaining' } },
  { name: '剩余课程正在生成', subtitle: 'outline.subtitle.remainingGenerating', draft: draftFor('generating_remaining', 1, true, false, false), step: 3, footer: [previewLabel, backLabel] },
  { name: '全部生成等待保存', subtitle: 'outline.subtitle.readyToSave', draft: draftFor('course_review', 3, false, false, true), step: 4, footer: [previewLabel, publishLabel, backLabel], preview: true, action: { label: publishLabel, route: AUTHOR_PUBLISH_ROUTE, key: 'publish' } },
  { name: '已发布课程', subtitle: 'outline.subtitle.published', draft: draftFor('published', 3, false, false, false), step: 4, footer: [] },
]
afterEach(() => { cleanup(); vi.unstubAllGlobals(); localStorage.clear() })
describe('M2.2 course flow actions match real business phase', () => {
  it('maps every requested status through the shared pure helper', () => {
    expect(scenarios.map(item => [item.name, courseProgressOf(item.draft).step])).toEqual(scenarios.map(item => [item.name, item.step]))
    expect(courseProgressOf(draftFor('outline_confirmed', 0, true, false, false)).step).toBe(2)
    expect(courseProgressOf(draftFor('outline_confirmed', 0, true, false, false)).recovery).toBe('first_lesson')
    expect(courseProgressOf(draftFor('generating_first_lesson', 0, true, false, false)).recovery).toBeNull()
    expect(courseProgressOf(draftFor('generating_remaining', 1, true, false, false)).recovery).toBeNull()
    expect(courseProgressOf(draftFor('paused', 3, true, false, false)).recovery).toBeNull()
  })

  it.each(scenarios)('$name', async scenario => {
    const calls: Array<{ url: string; method: string; body: Record<string, unknown> | undefined }> = []
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input); const body = init?.body === undefined ? undefined : JSON.parse(String(init.body)) as Record<string, unknown>
      calls.push({ url, method: init?.method ?? 'GET', body })
      return { ok: true, status: 200, json: async () => ({ draft: scenario.draft, library: snapshot, started: true }) }
    }))
    const store = createWorkspaceStore()
    const onOpenPreview = vi.fn()
    render(<I18nProvider t={t}><WorkspaceProvider store={store}><OutlineWorkspace draft={scenario.draft} snapshot={snapshot} onBack={() => undefined} onOpenPreview={onOpenPreview} /></WorkspaceProvider></I18nProvider>)
    expect(screen.getByRole('heading', { level: 1, name: t('outline.title') })).toBeTruthy()
    expect(screen.getAllByText(t(scenario.subtitle as Parameters<typeof t>[0], { done: scenario.draft.generatedLessons.length, total: scenario.draft.totalLessons })).length).toBeGreaterThan(0)
    expect(screen.getByRole('listitem', { current: 'step' }).textContent).toContain(t(['outline.step.confirm', 'outline.step.preview', 'outline.step.generate', 'outline.step.done'][scenario.step - 1]!))
    expect(screen.getByText(t('outline.lessonProgress', { done: scenario.draft.generatedLessons.length, total: scenario.draft.totalLessons }))).toBeTruthy()
    expect(scenario.draft.generatedLessons.length).toBeLessThanOrEqual(scenario.draft.totalLessons)
    expect(document.querySelector('details.lr-outlineMore')?.hasAttribute('open')).toBe(false)
    expect(screen.getByText(outline.goal)).toBeTruthy()
    expect(screen.getByText(outline.finalOutcome!)).toBeTruthy()
    const footer = document.querySelector('.lr-outlineFoot') as HTMLElement
    const buttons = within(footer).queryAllByRole('button').map(button => button.textContent?.trim())
    expect(buttons).toEqual(scenario.footer)
    if (scenario.preview) {
      fireEvent.click(within(footer).getByRole('button', { name: previewLabel }))
      expect(onOpenPreview).toHaveBeenCalledWith(scenario.draft.draftId)
      expect(calls).toHaveLength(0)
    }
    if (scenario.action !== undefined) {
      fireEvent.click(within(footer).getByRole('button', { name: scenario.action.label }))
      await vi.waitFor(() => expect(calls).toHaveLength(1))
      expect(calls[0]).toMatchObject({ method: 'POST', body: { draftId: scenario.draft.draftId, revision: scenario.draft.revision } })
      expect(calls[0]!.url.endsWith(scenario.action.route)).toBe(true)
      const forbiddenRoutes = [AUTHOR_CONFIRM_ROUTE, AUTHOR_CONTINUE_ROUTE, AUTHOR_GENERATE_ROUTE, AUTHOR_PUBLISH_ROUTE].filter(route => route !== scenario.action!.route)
      expect(calls.some(call => forbiddenRoutes.some(route => call.url.endsWith(route)))).toBe(false)
    } else {
      expect(calls).toHaveLength(0)
    }
    for (const forbidden of [confirmLabel, continueFirstLabel, continueRemainingLabel, generateRemainingLabel, publishLabel]) {
      if (!scenario.footer.includes(forbidden)) expect(within(footer).queryByRole('button', { name: forbidden })).toBeNull()
    }
  })
})
