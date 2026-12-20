// @vitest-environment jsdom
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { LessonReader, resetTutorSessionRegistryForTests } from '@/client/components/LessonReader'
import { libraryDraftBuckets } from '@/client/components/Catalog'
import { READING_RECORD_STORAGE_KEY } from '@/client/lib/reading-record'
import { ZH } from '@/client/i18n/dictionaries'
import type { Translate } from '@/client/types'
import {
  AUTHOR_DRAFTS_ROUTE,
  AUTHOR_START_ROUTE,
  AUTHOR_STATUS_ROUTE,
  DIAGNOSTICS_ROUTE,
  IMPORT_PREVIEW_ROUTE,
  IMPORT_ROUTE,
  LIBRARY_ROUTE,
} from '@/shared/constants'
import { readLibrary } from '../../src/host/library.js'
import { previewLegacyImport } from '../../src/host/import-legacy.js'
import {
  confirmOutline,
  createDraft,
  readDraftSnapshot,
  readDraftStatusSnapshot,
  readLibraryWithDrafts,
  saveOutline,
} from '../../src/host/author.js'

const fixture = resolve(process.cwd(), 'tests/fixtures/library')
const legacyFixture = resolve(process.cwd(), 'tests/fixtures/sample-course')
const PROFILE = 'bbbbbbbbbbbb'
const t: Translate = (key, params) => (ZH[key as keyof typeof ZH] ?? key).replace(/\{(\w+)\}/g, (_, name: string) => String(params?.[name] ?? `{${name}}`))
const roots: string[] = []

beforeAll(() => {
  class ResizeObserverStub { observe() {} unobserve() {} disconnect() {} }
  vi.stubGlobal('ResizeObserver', ResizeObserverStub)
  Element.prototype.scrollIntoView = vi.fn()
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }) as unknown as typeof window.matchMedia
})
beforeEach(() => {
  resetTutorSessionRegistryForTests()
  localStorage.clear()
})
afterEach(async () => {
  cleanup()
  vi.unstubAllGlobals()
  resetTutorSessionRegistryForTests()
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

function ok(value: unknown) {
  return { ok: true, status: 200, json: async () => value }
}

function diagnostics() {
  return {
    pluginVersion: '0.2.0',
    hostBuildId: 'x',
    protocolVersion: 'y',
    profileKey: PROFILE,
    tutorPreset: 'learning-tutor',
    runtime: 'host',
  }
}

function minimalOutline(title: string, goal: string) {
  return {
    title,
    goal,
    audience: '测试者',
    learnerBackground: '基础',
    assumptions: [],
    prerequisites: [],
    outcomes: ['完成测试'],
    teachingStrategy: '示例驱动',
    technicalEnvironment: 'Python 3',
    lessons: [{
      id: 'only-lesson', title: '唯一一课', objective: '验证学习库首页',
      keyConcepts: ['首页'], practice: '填写目标', checkpoint: '看到草稿',
      dependsOn: [], estimatedMinutes: 10,
    }],
  }
}

function libraryFetch(snapshot: unknown, extra?: (url: string, init?: RequestInit) => unknown) {
  return vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (extra !== undefined) {
      const handled = extra(url, init)
      if (handled !== undefined) return handled
    }
    if (url.endsWith(DIAGNOSTICS_ROUTE)) return ok(diagnostics())
    if (url.endsWith(IMPORT_PREVIEW_ROUTE)) return ok({ available: false })
    if (url.endsWith(LIBRARY_ROUTE)) return ok(snapshot)
    throw new Error('unexpected fetch: ' + url)
  })
}

describe('library home (M2.1)', () => {
  it('fills the goal from an example without submitting, ignores IME Enter, and starts once with preferences', async () => {
    const base = await readLibrary(fixture)
    let startBody: Record<string, unknown> | null = null
    const fetchMock = libraryFetch(base, (url, init) => {
      if (init?.method === 'POST' && url.endsWith(AUTHOR_START_ROUTE)) {
        startBody = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>
        return ok({ started: true, sessionId: 'goal-session', requestId: 'course-start-1', existingDraftIds: [] })
      }
      return undefined
    })
    vi.stubGlobal('fetch', fetchMock)
    render(<LessonReader t={t} />)
    const textarea = await screen.findByRole('textbox', { name: t('library.goalLabel') }) as HTMLTextAreaElement
    expect(screen.queryByRole('heading', { name: t('library.continueTitle') })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: t('library.example.llm') }))
    expect(textarea.value).toBe(t('library.example.llm'))
    expect(startBody).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /学习基础：AI 判断/ }))
    fireEvent.click(screen.getByRole('menuitemradio', { name: t('library.pref.background.beginner') }))
    fireEvent.click(screen.getByRole('button', { name: t('library.pref.style.balanced') }))
    fireEvent.click(screen.getByRole('menuitemradio', { name: t('library.pref.style.practice') }))

    // Composition Enter must not submit.
    fireEvent.compositionStart(textarea)
    fireEvent.keyDown(textarea, { key: 'Enter', metaKey: true })
    await new Promise(resolveTimer => setTimeout(resolveTimer, 10))
    expect(startBody).toBeNull()
    fireEvent.compositionEnd(textarea)

    const generate = screen.getByRole('button', { name: t('library.generate') })
    fireEvent.click(generate)
    fireEvent.click(generate)
    await waitFor(() => expect(startBody).not.toBeNull())
    const recorded = startBody as Record<string, unknown> | null
    expect(recorded).toMatchObject({ goal: '从零理解大语言模型', learnerBackground: '零基础' })
    expect(String(recorded?.constraints)).toContain('教学方式：实践优先')
    const startCalls = fetchMock.mock.calls.filter(([input, init]) =>
      String(input).endsWith(AUTHOR_START_ROUTE) && init?.method === 'POST')
    expect(startCalls).toHaveLength(1)
    expect(screen.getByText(t('library.creatingHint'))).toBeTruthy()
  })

  it('polls the lightweight status after start and shows the new draft when the outline is saved', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-lt-m2-home-'))
    roots.push(root)
    const base = await readLibrary(fixture)
    const draft = await createDraft(root, { goal: '从零理解 Embedding', profileName: 'test', sessionId: 'goal-session' })
    await saveOutline(root, { draftId: draft.draftId, expectedRevision: 0, outline: minimalOutline('Embedding 首页草稿', '从零理解 Embedding') })
    let created = false
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url.endsWith(DIAGNOSTICS_ROUTE)) return ok(diagnostics())
      if (url.endsWith(IMPORT_PREVIEW_ROUTE)) return ok({ available: false })
      if (url.endsWith(AUTHOR_START_ROUTE) && init?.method === 'POST') {
        created = true
        return ok({ started: true, sessionId: 'goal-session', requestId: 'course-start-1', existingDraftIds: [] })
      }
      if (url.endsWith(AUTHOR_STATUS_ROUTE) && created) return ok(await readDraftStatusSnapshot(root))
      if (url.endsWith(AUTHOR_DRAFTS_ROUTE) && created) return ok(await readDraftSnapshot(root))
      if (url.endsWith(LIBRARY_ROUTE)) return ok(await readLibraryWithDrafts(root))
      throw new Error('unexpected fetch: ' + url)
    }))
    render(<LessonReader t={t} />)
    const textarea = await screen.findByRole('textbox', { name: t('library.goalLabel') })
    fireEvent.change(textarea, { target: { value: '从零理解 Embedding' } })
    fireEvent.click(screen.getByRole('button', { name: t('library.generate') }))
    expect(await screen.findByText('Embedding 首页草稿', {}, { timeout: 4000 })).toBeTruthy()
    expect(await screen.findByText(t('library.startDone'))).toBeTruthy()
    expect(base.courses.length).toBeGreaterThan(0)
  })

  it('waits for the draft from its own fresh session and ignores a concurrently created draft', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-lt-m2-correlation-'))
    roots.push(root)
    const decoyTitle = '主会话 B 的并发课程'
    const targetTitle = '目标会话 A 的课程'
    let started = false
    let statusCalls = 0
    let decoySaved = false
    let targetSaved = false
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url.endsWith(DIAGNOSTICS_ROUTE)) return ok(diagnostics())
      if (url.endsWith(IMPORT_PREVIEW_ROUTE)) return ok({ available: false })
      if (url.endsWith(AUTHOR_START_ROUTE) && init?.method === 'POST') {
        started = true
        return ok({ started: true, sessionId: 'goal-session-A', requestId: 'course-start-A', existingDraftIds: [] })
      }
      if (url.endsWith(AUTHOR_STATUS_ROUTE) && started) {
        statusCalls += 1
        // Poll 1: another DSH main session creates course B first. It is a new draft ID,
        // but it does not belong to the fresh goal-start session A.
        if (statusCalls === 1 && !decoySaved) {
          const decoy = await createDraft(root, { goal: '主会话 B 的目标', profileName: 'test', sessionId: 'main-session-B' })
          await saveOutline(root, { draftId: decoy.draftId, expectedRevision: 0, outline: minimalOutline(decoyTitle, '主会话 B 的目标') })
          decoySaved = true
        }
        // Poll 2: only now does the Agent from goal-start session A finish its draft.
        if (statusCalls >= 2 && !targetSaved) {
          const target = await createDraft(root, { goal: '目标会话 A 的目标', profileName: 'test', sessionId: 'goal-session-A' })
          await saveOutline(root, { draftId: target.draftId, expectedRevision: 0, outline: minimalOutline(targetTitle, '目标会话 A 的目标') })
          targetSaved = true
        }
        return ok(await readDraftStatusSnapshot(root))
      }
      if (url.endsWith(AUTHOR_DRAFTS_ROUTE) && started) return ok(await readDraftSnapshot(root))
      if (url.endsWith(LIBRARY_ROUTE)) return ok(await readLibraryWithDrafts(root))
      throw new Error('unexpected fetch: ' + url)
    }))
    render(<LessonReader t={t} />)
    const textarea = await screen.findByRole('textbox', { name: t('library.goalLabel') })
    fireEvent.change(textarea, { target: { value: '只在目标会话 A 生成的课程' } })
    fireEvent.click(screen.getByRole('button', { name: t('library.generate') }))

    await waitFor(() => expect(statusCalls).toBeGreaterThanOrEqual(1), { timeout: 2500 })
    await new Promise(resolveTimer => setTimeout(resolveTimer, 100))
    // The decoy B exists in the library, but must not finish or replace the pending start A.
    expect(decoySaved).toBe(true)
    expect(screen.queryByText(t('library.startDone'))).toBeNull()
    expect(screen.queryByText(decoyTitle)).toBeNull()
    expect(screen.getByRole('button', { name: t('library.generating') })).toBeTruthy()

    expect(await screen.findByText(targetTitle, {}, { timeout: 5000 })).toBeTruthy()
    expect(await screen.findByText(t('library.startDone'))).toBeTruthy()
    // The completed outline opens for confirmation; going back preserves both drafts and the library list.
    fireEvent.click(screen.getAllByRole('button', { name: t('outline.back') })[0]!)
    expect(screen.getByText(decoyTitle)).toBeTruthy()
    expect(screen.getByText(targetTitle)).toBeTruthy()
  })

  it('keeps the goal text and reports the error when course start fails', async () => {
    const base = await readLibrary(fixture)
    vi.stubGlobal('fetch', libraryFetch(base, (url, init) => {
      if (init?.method === 'POST' && url.endsWith(AUTHOR_START_ROUTE)) {
        return { ok: false, status: 503, json: async () => ({ error: 'session-create-unavailable', code: 'session-create-unavailable', message: 'no session service' }) }
      }
      return undefined
    }))
    render(<LessonReader t={t} />)
    const textarea = await screen.findByRole('textbox', { name: t('library.goalLabel') })
    fireEvent.change(textarea, { target: { value: '想理解向量检索' } })
    fireEvent.click(screen.getByRole('button', { name: t('library.generate') }))
    expect((await screen.findAllByText(new RegExp(t('library.startFailed', { message: '' }).trim()))).length).toBeGreaterThan(0)
    expect((screen.getByRole('textbox', { name: t('library.goalLabel') }) as HTMLTextAreaElement).value).toBe('想理解向量检索')
    expect(screen.getByRole('button', { name: t('library.generate') })).toBeTruthy()
  })

  it('keeps formal courses, inactive drafts and active generation mutually exclusive across tabs', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-lt-m2-tabs-'))
    roots.push(root)
    const fixtureSnapshot = await readLibrary(fixture)
    const outlineDraft = await createDraft(root, { goal: '待确认草稿', profileName: 'test', sessionId: 's-new' })
    await saveOutline(root, { draftId: outlineDraft.draftId, expectedRevision: 0, outline: minimalOutline('待确认大纲草稿', '待确认草稿') })
    const generating = await createDraft(root, { goal: '生成中草稿', profileName: 'test', sessionId: 's-gen' })
    const savedGen = await saveOutline(root, { draftId: generating.draftId, expectedRevision: 0, outline: minimalOutline('生成中课程', '生成中草稿') })
    await confirmOutline(root, generating.draftId, savedGen.revision)
    const draftSnapshot = await readLibraryWithDrafts(root)
    const snapshot = { ...fixtureSnapshot, drafts: draftSnapshot.drafts, draftCourses: draftSnapshot.draftCourses }
    vi.stubGlobal('fetch', libraryFetch(snapshot))
    render(<LessonReader t={t} />)

    const allTab = await screen.findByRole('tab', { name: new RegExp(t('library.tab.all')) })
    const draftTab = screen.getByRole('tab', { name: new RegExp(t('library.tab.drafts')) })
    const generatingTab = screen.getByRole('tab', { name: new RegExp(t('library.tab.generating')) })
    expect(allTab.getAttribute('aria-selected')).toBe('true')
    expect(allTab.textContent).toContain(String(fixtureSnapshot.courses.length))
    expect(draftTab.textContent).toContain('1')
    expect(generatingTab.textContent).toContain('1')
    // All courses tab: formal courses only, no draft section at all.
    expect(screen.getByRole('button', { name: t('library.openCourse', { title: '用 NumPy 理解 Embedding 查表' }) })).toBeTruthy()
    expect(screen.queryByText('待确认大纲草稿')).toBeNull()
    expect(screen.queryByText('生成中课程')).toBeNull()
    expect(document.querySelectorAll('.lr-draftSection')).toHaveLength(0)

    fireEvent.click(draftTab)
    expect(screen.getByText('待确认大纲草稿')).toBeTruthy()
    expect(screen.queryByText('生成中课程')).toBeNull()
    expect(screen.queryByRole('button', { name: t('library.openCourse', { title: '用 NumPy 理解 Embedding 查表' }) })).toBeNull()
    expect(document.querySelectorAll('.lr-draftSection')).toHaveLength(1)

    fireEvent.click(generatingTab)
    expect(screen.getByText('生成中课程')).toBeTruthy()
    expect(screen.queryByText('待确认大纲草稿')).toBeNull()
    expect(screen.queryByRole('button', { name: t('library.openCourse', { title: '用 NumPy 理解 Embedding 查表' }) })).toBeNull()
    expect(document.querySelectorAll('.lr-draftSection')).toHaveLength(1)

    fireEvent.click(allTab)
    expect(screen.getByRole('button', { name: t('library.openCourse', { title: '用 NumPy 理解 Embedding 查表' }) })).toBeTruthy()
    expect(screen.queryByText('待确认大纲草稿')).toBeNull()
    expect(screen.queryByText('生成中课程')).toBeNull()
    expect(document.querySelectorAll('.lr-draftSection')).toHaveLength(0)
  })

  it('dedupes drafts, excludes published drafts from draft counts and buckets active generation separately', () => {
    const base = {
      title: '', goal: '', revision: 1, confirmedRevision: null, createdAt: '', updatedAt: '',
      outline: null, firstLesson: null, generatedLessons: [], lessonStates: [], styleNotes: [],
      totalLessons: 0, previewLessonKey: null, canContinue: false, canGenerateRemaining: false,
      canPublish: false, phase: null, publishedCourseId: null, publishedAt: null, stopInfo: null,
      continuation: null, lastError: null, sources: [],
      timings: { outlineGenerateMs: null, firstLessonGenerateMs: null, firstReadableMs: null, fullCourseGenerateMs: null },
      metrics: { firstLessonAttempts: 0, retryCount: 0, remainingAttempts: 0, modelCalls: null, tokens: null, tokenNote: '', lessonMetrics: [] },
    }
    const draft = (draftId: string, status: string) => ({ ...base, draftId, status }) as unknown as import('@/shared/types').CourseDraftView
    const buckets = libraryDraftBuckets([
      draft('d1', 'outline_draft'),
      draft('d1', 'outline_draft'),
      draft('d2', 'generating_remaining'),
      draft('d3', 'published'),
      draft('d4', 'first_lesson_review'),
    ])
    expect(buckets.all.map(item => item.draftId)).toEqual(['d1', 'd2', 'd4'])
    expect(buckets.inactive.map(item => item.draftId)).toEqual(['d1', 'd4'])
    expect(buckets.active.map(item => item.draftId)).toEqual(['d2'])
  })

  it('shows a continue card only after a lesson was opened, preserves goal text on return, and resumes that lesson', async () => {
    const base = await readLibrary(fixture)
    vi.stubGlobal('fetch', libraryFetch(base))
    render(<LessonReader t={t} />)
    const textarea = await screen.findByRole('textbox', { name: t('library.goalLabel') }) as HTMLTextAreaElement
    fireEvent.change(textarea, { target: { value: '我的学习目标草稿' } })
    expect(screen.queryByText(t('library.continueTitle'))).toBeNull()

    const lesson = base.courses[0]!.lessons[1]!
    fireEvent.click(screen.getByRole('button', { name: new RegExp('^' + t('library.showLessons')) }))
    fireEvent.click(screen.getByRole('button', { name: t('catalog.open', { number: lesson.number, title: lesson.title }) }))
    await screen.findByRole('heading', { name: lesson.title, level: 1 })
    await waitFor(() => {
      const raw = localStorage.getItem(READING_RECORD_STORAGE_KEY)
      expect(raw).toContain(lesson.key)
    })
    fireEvent.click(screen.getByRole('button', { name: t('action.back') }))
    expect(await screen.findByRole('heading', { name: t('library.continueTitle') })).toBeTruthy()
    const resume = await screen.findByRole('button', { name: t('library.continueOpen', { title: base.courses[0]!.title }) })
    expect(resume.textContent).toContain(lesson.title)
    // The lesson title already starts with "第 2 课"; the continue meta must not repeat the number.
    expect(resume.textContent).not.toContain('第 02 课')
    expect(resume.textContent?.match(/第\s*0?2\s*课/g)).toHaveLength(1)
    expect((screen.getByRole('textbox', { name: t('library.goalLabel') }) as HTMLTextAreaElement).value).toBe('我的学习目标草稿')
    // Clicking the course body resumes the last-read lesson rather than the first.
    fireEvent.click(screen.getByRole('button', { name: t('library.openCourse', { title: base.courses[0]!.title }) }))
    await screen.findByRole('heading', { name: lesson.title, level: 1 })
    fireEvent.click(screen.getByRole('button', { name: t('action.back') }))
    const resumedCard = await screen.findByRole('button', { name: t('library.continueOpen', { title: base.courses[0]!.title }) })
    fireEvent.click(resumedCard)
    await screen.findByRole('heading', { name: lesson.title, level: 1 })
  })

  it('opens the legacy import as a modal and requires a fresh preview after a 409 stale response', async () => {
    const base = await readLibrary(fixture)
    const preview = await previewLegacyImport(legacyFixture, fixture)
    if (!preview.available) throw new Error('preview fixture missing')
    let previewCalls = 0
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url.endsWith(DIAGNOSTICS_ROUTE)) return ok(diagnostics())
      if (url.endsWith(IMPORT_PREVIEW_ROUTE)) { previewCalls += 1; return ok(preview) }
      if (url.endsWith(IMPORT_ROUTE) && init?.method === 'POST') {
        return { ok: false, status: 409, json: async () => ({ error: 'preview-stale', code: 'preview-stale', message: 'legacy source changed' }) }
      }
      if (url.endsWith(LIBRARY_ROUTE)) return ok(base)
      throw new Error('unexpected fetch: ' + url)
    })
    vi.stubGlobal('fetch', fetchMock)
    render(<LessonReader t={t} />)
    fireEvent.click(await screen.findByRole('button', { name: t('import.action') }))
    expect(await screen.findByRole('dialog')).toBeTruthy()
    expect(screen.getByText(t('import.title'))).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: t('import.confirm') }))
    expect(await screen.findByText(t('import.stale'))).toBeTruthy()
    expect(screen.queryByRole('button', { name: t('import.confirm') })).toBeNull()
    const before = previewCalls
    fireEvent.click(screen.getByRole('button', { name: t('import.rePreview') }))
    await waitFor(() => expect(previewCalls).toBe(before + 1))
    expect(await screen.findByRole('button', { name: t('import.confirm') })).toBeTruthy()
  })

  it('keeps observing active generation from the all-courses tab without rendering draft cards there', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-lt-m2-decoupled-'))
    roots.push(root)
    const fixtureSnapshot = await readLibrary(fixture)
    const generating = await createDraft(root, { goal: '后台生成目标', profileName: 'test', sessionId: 's-background' })
    const saved = await saveOutline(root, { draftId: generating.draftId, expectedRevision: 0, outline: minimalOutline('后台生成课程', '后台生成目标') })
    await confirmOutline(root, generating.draftId, saved.revision)
    const draftSnapshot = await readLibraryWithDrafts(root)
    const snapshot = { ...fixtureSnapshot, drafts: draftSnapshot.drafts, draftCourses: draftSnapshot.draftCourses }
    let statusCalls = 0
    vi.stubGlobal('fetch', libraryFetch(snapshot, (url, init) => {
      if (url.endsWith(AUTHOR_STATUS_ROUTE) && (init?.method ?? 'GET') === 'GET') {
        statusCalls += 1
        return ok({ version: 'v1', drafts: (draftSnapshot.drafts ?? []).map(draft => ({ draftId: draft.draftId, sessionId: draft.sessionId, outlineSaved: draft.outline !== null, status: draft.status, revision: draft.revision, confirmedRevision: draft.confirmedRevision, updatedAt: draft.updatedAt, canContinue: draft.canContinue, previewLessonKey: draft.previewLessonKey, generatedLessonCount: draft.generatedLessons.length, totalLessons: draft.totalLessons, canGenerateRemaining: draft.canGenerateRemaining, canPublish: draft.canPublish, phase: draft.phase, publishedCourseId: draft.publishedCourseId, continuationState: draft.continuation?.state ?? null, lastError: draft.lastError })) })
      }
      return undefined
    }))
    render(<LessonReader t={t} />)
    expect(await screen.findByRole('button', { name: t('library.openCourse', { title: '用 NumPy 理解 Embedding 查表' }) })).toBeTruthy()
    expect(document.querySelectorAll('.lr-draftCard')).toHaveLength(0)
    expect(screen.getByRole('tab', { name: new RegExp(t('library.tab.generating')) }).textContent).toContain('1')
    await waitFor(() => expect(statusCalls).toBeGreaterThanOrEqual(1), { timeout: 3000 })
    expect(document.querySelectorAll('.lr-draftCard')).toHaveLength(0)
  })

  it('makes no draft status polling while idle', async () => {
    const fixtureSnapshot = await readLibrary(fixture)
    let statusCalls = 0
    vi.stubGlobal('fetch', libraryFetch(fixtureSnapshot, (url) => {
      if (url.endsWith(AUTHOR_STATUS_ROUTE)) { statusCalls += 1; return ok({ version: 'idle', drafts: [] }) }
      return undefined
    }))
    render(<LessonReader t={t} />)
    expect(await screen.findByRole('button', { name: t('library.openCourse', { title: '用 NumPy 理解 Embedding 查表' }) })).toBeTruthy()
    await new Promise(resolveTimer => setTimeout(resolveTimer, 1700))
    expect(statusCalls).toBe(0)
  })
})
