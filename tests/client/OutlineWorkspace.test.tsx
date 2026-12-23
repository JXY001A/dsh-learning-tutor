// @vitest-environment jsdom
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { LessonReader, resetTutorSessionRegistryForTests } from '@/client/components/LessonReader'
import { ZH } from '@/client/i18n/dictionaries'
import type { Translate } from '@/client/types'
import { AUTHOR_CONFIRM_ROUTE, AUTHOR_GENERATE_ROUTE, AUTHOR_START_ROUTE, AUTHOR_STATUS_ROUTE, AUTHOR_DRAFTS_ROUTE, DIAGNOSTICS_ROUTE, IMPORT_PREVIEW_ROUTE, LIBRARY_ROUTE } from '@/shared/constants'
import { createDraft, readDraftSnapshot, readDraftStatusSnapshot, readLibraryWithDrafts as readAuthorLibrary, saveOutline } from '../../src/host/author.js'

const t: Translate = (key, params) => (ZH[key as keyof typeof ZH] ?? key).replace(/\{(\w+)\}/g, (_, name: string) => String(params?.[name] ?? ''))
const roots: string[] = []
beforeAll(() => { class ResizeObserverStub { observe() {} unobserve() {} disconnect() {} }; vi.stubGlobal('ResizeObserver', ResizeObserverStub); window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }) as unknown as typeof window.matchMedia })
beforeEach(() => { resetTutorSessionRegistryForTests(); localStorage.clear() })
afterEach(async () => { cleanup(); vi.unstubAllGlobals(); resetTutorSessionRegistryForTests(); for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }) })
const ok = (value: unknown) => ({ ok: true, status: 200, json: async () => value })
const diag = { pluginVersion: '0.2.0', hostBuildId: 'x', protocolVersion: 'y', profileKey: 'outline-test-profile', tutorPreset: 'learning-tutor', runtime: 'host' }
const outline = { title: '从零理解向量检索：真实大纲验收', goal: '用 Python 从零实现向量检索并理解每一步。', audience: '前端工程师', learnerBackground: '熟悉 TypeScript', assumptions: ['数学从直观开始'], prerequisites: ['基础 Python'], outcomes: ['解释余弦相似度', '实现 Top-K 检索'], teachingStrategy: '理论与实践结合', technicalEnvironment: 'Python 3 + NumPy', finalOutcome: '可运行的向量检索器', lessons: [
  { id: 'v1', title: '向量与查表', objective: '理解词、ID 和向量矩阵。', keyConcepts: ['向量', 'Embedding'], practice: '实现 lookup_vector()', checkpoint: '能解释维度', dependsOn: [], estimatedMinutes: 45 },
  { id: 'v2', title: '余弦相似度', objective: '理解方向与长度。', keyConcepts: ['点积', '余弦'], practice: '实现 cosine_similarity()', checkpoint: '能验证高频词', dependsOn: ['v1'], estimatedMinutes: 55 },
  { id: 'v3', title: 'Top-K 检索器', objective: '组合为完整检索流程。', keyConcepts: ['Top-K', '排序'], practice: '实现 VectorRetriever', checkpoint: '能检索相似词', dependsOn: ['v1', 'v2'], estimatedMinutes: 65 },
], totalEstimatedMinutes: 165 }

describe('M2.2 outline confirmation workspace', () => {
  it('opens a real saved draft without starting an author session, shows real outline data/progress, expands chapters, confirms through the existing route, and never generates remaining lessons', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-lt-outline-ui-')); roots.push(root)
    const draft = await createDraft(root, { goal: outline.goal, profileName: 'test', sessionId: 'existing-author-session' })
    await saveOutline(root, { draftId: draft.draftId, expectedRevision: 0, outline })
    let library = await readAuthorLibrary(root)
    let draftView = (await readDraftSnapshot(root)).drafts[0]!
    let confirmed = false
    const calls: Array<{ url: string; body?: Record<string, unknown> }> = []
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input); const body = init?.body === undefined ? undefined : JSON.parse(String(init.body)) as Record<string, unknown>
      if (url.endsWith(DIAGNOSTICS_ROUTE)) return ok(diag)
      if (url.endsWith(IMPORT_PREVIEW_ROUTE)) return ok({ available: false })
      if (url.endsWith(LIBRARY_ROUTE)) return ok(library)
      if (url.endsWith(AUTHOR_STATUS_ROUTE)) return ok(await readDraftStatusSnapshot(root))
      if (url.endsWith(AUTHOR_DRAFTS_ROUTE)) return ok(await readDraftSnapshot(root))
      if (url.endsWith(AUTHOR_CONFIRM_ROUTE) && init?.method === 'POST') {
        calls.push({ url, body })
        confirmed = true
        draftView = { ...draftView, status: 'outline_confirmed', confirmedRevision: draftView.revision, canContinue: false }
        library = { ...library, drafts: [draftView] }
        return ok({ draft: draftView, library, started: true })
      }
      if (init?.method === 'POST' && (url.endsWith(AUTHOR_START_ROUTE) || url.endsWith(AUTHOR_GENERATE_ROUTE))) calls.push({ url, body })
      throw new Error('unexpected fetch ' + url)
    }))
    render(<LessonReader t={t} />)
    const draftsTab = await screen.findByRole('tab', { name: new RegExp(t('library.tab.drafts')) })
    fireEvent.click(draftsTab)
    const open = await screen.findByRole('button', { name: t('outline.open') })
    fireEvent.click(open)
    expect(await screen.findByRole('heading', { name: outline.title, level: 2 })).toBeTruthy()
    expect(screen.getByText(outline.goal)).toBeTruthy()
    expect(screen.getByText(outline.finalOutcome!)).toBeTruthy()
    expect(screen.getByRole('heading', { name: '从零理解向量检索：真实大纲验收' })).toBeTruthy()
    expect(screen.getByText('向量与查表')).toBeTruthy()
    expect(screen.getByText('预计 45 分钟')).toBeTruthy()
    expect(screen.getByRole('listitem', { current: 'step' }).textContent).toContain(t('outline.step.confirm'))
    expect(screen.getByText('实现 lookup_vector()')).toBeTruthy()
    expect(screen.getByText('向量')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: t('outline.collapseAll') }))
    expect(screen.queryByText('实现 lookup_vector()')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /向量与查表/ }))
    expect(screen.getByText('实现 lookup_vector()')).toBeTruthy()
    expect(screen.getByRole('button', { name: t('outline.confirm') })).toBeTruthy()
    expect(calls.filter(call => call.url.endsWith(AUTHOR_START_ROUTE))).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: t('outline.confirm') }))
    await waitFor(() => expect(calls.some(call => call.url.endsWith(AUTHOR_CONFIRM_ROUTE))).toBe(true))
    const confirm = calls.find(call => call.url.endsWith(AUTHOR_CONFIRM_ROUTE))!
    expect(confirm.body).toMatchObject({ draftId: draft.draftId, revision: draftView.revision })
    expect(calls.filter(call => call.url.endsWith(AUTHOR_GENERATE_ROUTE))).toHaveLength(0)
    expect((await screen.findAllByText(t('preview.subtitle.firstGenerating'))).length).toBeGreaterThan(0)
    fireEvent.click(screen.getAllByRole('button', { name: t('outline.back') })[0]!)
    expect(screen.getByRole('tab', { name: new RegExp(t('library.tab.generating')) }).getAttribute('aria-selected')).toBe('true')
    expect(screen.getByRole('button', { name: t('outline.open') })).toBeTruthy()
    expect(confirmed).toBe(true)
    expect(library.drafts?.[0]?.confirmedRevision).toBe(draftView.revision)
  })
})
