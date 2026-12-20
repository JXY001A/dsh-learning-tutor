// @vitest-environment jsdom
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { GOAL_START_TIMINGS } from '@/client/components/GoalComposer'
import { LessonReader, resetTutorSessionRegistryForTests } from '@/client/components/LessonReader'
import {
  goalStartFingerprint,
  readGoalStart,
  saveGoalStart,
  type GoalStartIntent,
} from '@/client/lib/goal-start'
import { ZH } from '@/client/i18n/dictionaries'
import type { Translate } from '@/client/types'
import {
  AUTHOR_DRAFTS_ROUTE,
  AUTHOR_START_ROUTE,
  AUTHOR_STATUS_ROUTE,
  DIAGNOSTICS_ROUTE,
  IMPORT_PREVIEW_ROUTE,
  LIBRARY_ROUTE,
} from '@/shared/constants'
import { readLibrary } from '../../src/host/library.js'
import {
  createDraft,
  readDraftSnapshot,
  readDraftStatusSnapshot,
  readLibraryWithDrafts,
  saveOutline,
} from '../../src/host/author.js'

const fixture = resolve(process.cwd(), 'tests/fixtures/library')
const PROFILE = 'cccccccccccc'
const t: Translate = (key, params) => (ZH[key as keyof typeof ZH] ?? key).replace(/\{(\w+)\}/g, (_, name: string) => String(params?.[name] ?? `{${name}}`))
const roots: string[] = []
const defaultTimings = { ...GOAL_START_TIMINGS }

beforeAll(() => {
  class ResizeObserverStub { observe() {} unobserve() {} disconnect() {} }
  vi.stubGlobal('ResizeObserver', ResizeObserverStub)
  Element.prototype.scrollIntoView = vi.fn()
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }) as unknown as typeof window.matchMedia
})
beforeEach(() => {
  resetTutorSessionRegistryForTests()
  localStorage.clear()
  Object.assign(GOAL_START_TIMINGS, {
    timeoutMs: 4000,
    pollMs: 80,
    initialPollMs: 20,
    recheckWindowMs: 1500,
    maxTransientFailures: 3,
    maxBackoffMs: 200,
  })
})
afterEach(async () => {
  cleanup()
  vi.unstubAllGlobals()
  resetTutorSessionRegistryForTests()
  Object.assign(GOAL_START_TIMINGS, defaultTimings)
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
      id: 'only-lesson', title: '唯一一课', objective: '验证创建可靠性',
      keyConcepts: ['创建'], practice: '提交目标', checkpoint: '看到草稿',
      dependsOn: [], estimatedMinutes: 10,
    }],
  }
}

function fetchMock(handlers: {
  start?: (body: Record<string, unknown>) => unknown | Promise<unknown>
  status?: () => unknown | Promise<unknown>
  drafts?: () => unknown | Promise<unknown>
  library?: () => unknown | Promise<unknown>
}): ReturnType<typeof vi.fn> {
  return vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (url.endsWith(DIAGNOSTICS_ROUTE)) return ok(diagnostics())
    if (url.endsWith(IMPORT_PREVIEW_ROUTE)) return ok({ available: false })
    if (init?.method === 'POST' && url.endsWith(AUTHOR_START_ROUTE)) {
      const body = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>
      const result = handlers.start === undefined ? ok({ started: true, sessionId: 'default-session', requestId: 'course-start-default' }) : await handlers.start(body)
      return result
    }
    if (url.endsWith(AUTHOR_STATUS_ROUTE)) {
      return handlers.status === undefined ? ok({ version: 'empty', drafts: [] }) : await handlers.status()
    }
    if (url.endsWith(AUTHOR_DRAFTS_ROUTE)) {
      return handlers.drafts === undefined ? ok({ version: 'empty', drafts: [], draftCourses: [] }) : await handlers.drafts()
    }
    if (url.endsWith(LIBRARY_ROUTE)) {
      return handlers.library === undefined ? ok(await readLibrary(fixture)) : await handlers.library()
    }
    throw new Error('unexpected fetch: ' + url)
  })
}

async function submitGoal(goal = '从零理解 Embedding') {
  const textarea = await screen.findByRole('textbox', { name: t('library.goalLabel') })
  fireEvent.change(textarea, { target: { value: goal } })
  fireEvent.click(screen.getByRole('button', { name: t('library.generate') }))
}

describe('library course creation reliability (M2.1.1)', () => {
  it('reuses the same clientRequestId when a network response is lost and the user retries', async () => {
    const bodies: Array<Record<string, unknown>> = []
    let statusCalls = 0
    vi.stubGlobal('fetch', fetchMock({
      start: body => {
        bodies.push(body)
        if (bodies.length === 1) throw new TypeError('network down')
        return ok({ started: true, sessionId: 'retry-session', requestId: 'course-start-' + String(body.clientRequestId) })
      },
      status: () => { statusCalls += 1; return ok({ version: 'empty', drafts: [] }) },
    }))
    render(<LessonReader t={t} />)
    await submitGoal()
    expect((await screen.findAllByText(new RegExp(t('library.startFailed', { message: '' }).trim()))).length).toBeGreaterThan(0)
    const generate = screen.getByRole('button', { name: t('library.generate') })
    expect(generate).toBeTruthy()
    fireEvent.click(generate)
    await waitFor(() => expect(bodies).toHaveLength(2))
    expect(typeof bodies[0]!.clientRequestId).toBe('string')
    expect(String(bodies[0]!.clientRequestId).length).toBeGreaterThanOrEqual(8)
    expect(bodies[1]!.clientRequestId).toBe(bodies[0]!.clientRequestId)
    expect(await screen.findByText(t('library.creatingHint'))).toBeTruthy()
    await waitFor(() => expect(statusCalls).toBeGreaterThanOrEqual(1))
  })

  it('waits for the outline to be saved instead of accepting an empty freshly created draft', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-lt-m2-empty-draft-'))
    roots.push(root)
    const draft = await createDraft(root, { goal: '从零理解 Embedding', profileName: 'test', sessionId: 'goal-session' })
    vi.stubGlobal('fetch', fetchMock({
      start: () => ok({ started: true, sessionId: 'goal-session', requestId: 'course-start-empty-draft', clientRequestId: 'req-empty-draft' }),
      status: async () => ok(await readDraftStatusSnapshot(root)),
      drafts: async () => ok(await readDraftSnapshot(root)),
      library: async () => ok(await readLibraryWithDrafts(root)),
    }))
    render(<LessonReader t={t} />)
    await submitGoal()
    expect(await screen.findByText(t('library.startDraftCreated'))).toBeTruthy()
    expect(screen.queryByText(t('library.startDone'))).toBeNull()
    expect(screen.queryByText('空草稿不应算完成')).toBeNull()

    await saveOutline(root, { draftId: draft.draftId, expectedRevision: 0, outline: minimalOutline('空草稿不应算完成', '从零理解 Embedding') })
    expect(await screen.findByText('空草稿不应算完成', {}, { timeout: 3000 })).toBeTruthy()
    expect(await screen.findByText(t('library.startDone'))).toBeTruthy()
  })

  it('recovers observation after returning from the reader and after a full page remount without re-posting', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-lt-m2-resume-'))
    roots.push(root)
    const base = await readLibrary(fixture)
    const draft = await createDraft(root, { goal: '恢复观察目标', profileName: 'test', sessionId: 'resume-session' })
    await saveOutline(root, { draftId: draft.draftId, expectedRevision: 0, outline: minimalOutline('恢复观察课程', '恢复观察目标') })
    let draftVisible = false
    let startCalls = 0
    vi.stubGlobal('fetch', fetchMock({
      start: () => { startCalls += 1; return ok({ started: true, sessionId: 'resume-session', requestId: 'course-start-resume', clientRequestId: 'req-resume-0001' }) },
      status: async () => draftVisible ? ok(await readDraftStatusSnapshot(root)) : ok({ version: 'empty', drafts: [] }),
      drafts: async () => ok(await readDraftSnapshot(root)),
      library: () => ok(base),
    }))
    const view = render(<LessonReader t={t} />)
    await submitGoal('恢复观察目标')
    expect(await screen.findByText(t('library.creatingHint'))).toBeTruthy()
    expect(startCalls).toBe(1)

    // Leave the library for the reader (GoalComposer unmounts), then return.
    const openCourse = screen.getByRole('button', { name: t('library.openCourse', { title: base.courses[0]!.title }) })
    fireEvent.click(openCourse)
    await screen.findByRole('heading', { name: base.courses[0]!.lessons[0]!.title, level: 1 })
    draftVisible = true
    fireEvent.click(screen.getByRole('button', { name: t('action.back') }))
    expect(await screen.findByText('恢复观察课程', {}, { timeout: 3000 })).toBeTruthy()
    expect(await screen.findByText(t('library.startDone'))).toBeTruthy()
    expect(startCalls).toBe(1)

    view.unmount()
    // Full reload: an already-finished pending intent is gone; a still-waiting one would resume.
    draftVisible = false
    const pendingDraft = await createDraft(root, { goal: '刷新恢复目标', profileName: 'test', sessionId: 'reload-session' })
    await saveOutline(root, { draftId: pendingDraft.draftId, expectedRevision: 0, outline: minimalOutline('刷新恢复课程', '刷新恢复目标') })
    let reloadDraftVisible = false
    let reloadStartCalls = 0
    saveGoalStart({
      clientRequestId: 'req-reload-0001',
      profileKey: PROFILE,
      fingerprint: goalStartFingerprint('刷新恢复目标', { background: 'auto', style: 'balanced', size: 'auto', language: 'auto' }),
      goal: '刷新恢复目标',
      prefs: { background: 'auto', style: 'balanced', size: 'auto', language: 'auto' },
      sessionId: 'reload-session',
      promptRequestId: 'course-start-req-reload-0001',
      phase: 'waiting',
      startedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    } satisfies GoalStartIntent)
    vi.stubGlobal('fetch', fetchMock({
      start: () => { reloadStartCalls += 1; return ok({ started: true, sessionId: 'unexpected', requestId: 'x' }) },
      status: async () => reloadDraftVisible ? ok(await readDraftStatusSnapshot(root)) : ok({ version: 'empty', drafts: [] }),
      drafts: async () => ok(await readDraftSnapshot(root)),
      library: () => ok(base),
    }))
    render(<LessonReader t={t} />)
    expect(await screen.findByText(t('library.creatingHint'))).toBeTruthy()
    reloadDraftVisible = true
    expect(await screen.findByText('刷新恢复课程', {}, { timeout: 3000 })).toBeTruthy()
    expect(await screen.findByText(t('library.startDone'))).toBeTruthy()
    expect(reloadStartCalls).toBe(0)
    expect(readGoalStart(PROFILE)).toBeNull()
  })

  it('reconciles a reloaded in-flight submission with the same clientRequestId and does not create a second session', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-lt-m2-reconcile-'))
    roots.push(root)
    const base = await readLibrary(fixture)
    const draft = await createDraft(root, { goal: '重连目标', profileName: 'test', sessionId: 'reconciled-session' })
    await saveOutline(root, { draftId: draft.draftId, expectedRevision: 0, outline: minimalOutline('重连恢复课程', '重连目标') })
    saveGoalStart({
      clientRequestId: 'req-inflight-0001',
      profileKey: PROFILE,
      fingerprint: goalStartFingerprint('重连目标', { background: 'auto', style: 'balanced', size: 'auto', language: 'auto' }),
      goal: '重连目标',
      prefs: { background: 'auto', style: 'balanced', size: 'auto', language: 'auto' },
      sessionId: null,
      phase: 'submitting',
      startedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    })
    const startBodies: Array<Record<string, unknown>> = []
    vi.stubGlobal('fetch', fetchMock({
      start: body => {
        startBodies.push(body)
        return ok({ started: true, sessionId: 'reconciled-session', requestId: 'course-start-' + String(body.clientRequestId), duplicate: true })
      },
      status: async () => ok(await readDraftStatusSnapshot(root)),
      drafts: async () => ok(await readDraftSnapshot(root)),
      library: () => ok(base),
    }))
    render(<LessonReader t={t} />)
    expect(await screen.findByText('重连恢复课程', {}, { timeout: 3000 })).toBeTruthy()
    expect(startBodies).toHaveLength(1)
    expect(startBodies[0]!.clientRequestId).toBe('req-inflight-0001')
    expect(await screen.findByText(t('library.startDone'))).toBeTruthy()
  })

  it('times out with a recheck entry, stops auto polling, and resumes observation without a new model task', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-lt-m2-timeout-'))
    roots.push(root)
    const base = await readLibrary(fixture)
    const draft = await createDraft(root, { goal: '超时目标', profileName: 'test', sessionId: 'old-session' })
    await saveOutline(root, { draftId: draft.draftId, expectedRevision: 0, outline: minimalOutline('延迟完成课程', '超时目标') })
    saveGoalStart({
      clientRequestId: 'req-timeout-0001',
      profileKey: PROFILE,
      fingerprint: goalStartFingerprint('超时目标', { background: 'auto', style: 'balanced', size: 'auto', language: 'auto' }),
      goal: '超时目标',
      prefs: { background: 'auto', style: 'balanced', size: 'auto', language: 'auto' },
      sessionId: 'old-session',
      promptRequestId: 'course-start-req-timeout-0001',
      phase: 'waiting',
      startedAt: new Date(Date.now() - 200_000).toISOString(),
      updatedAt: new Date().toISOString(),
    })
    let statusCalls = 0
    let startCalls = 0
    vi.stubGlobal('fetch', fetchMock({
      start: () => { startCalls += 1; return ok({ started: true, sessionId: 'unexpected', requestId: 'x' }) },
      status: async () => { statusCalls += 1; return ok(await readDraftStatusSnapshot(root)) },
      drafts: async () => ok(await readDraftSnapshot(root)),
      library: () => ok(base),
    }))
    render(<LessonReader t={t} />)
    expect(await screen.findByText(t('library.startTimeout'))).toBeTruthy()
    expect(screen.getByRole('button', { name: t('library.recheck') })).toBeTruthy()
    await new Promise(resolveTimer => setTimeout(resolveTimer, 150))
    expect(statusCalls).toBe(0)
    expect(startCalls).toBe(0)

    fireEvent.click(screen.getByRole('button', { name: t('library.recheck') }))
    expect(await screen.findByText('延迟完成课程', {}, { timeout: 3000 })).toBeTruthy()
    expect(await screen.findByText(t('library.startDone'))).toBeTruthy()
    expect(statusCalls).toBeGreaterThanOrEqual(1)
    expect(startCalls).toBe(0)
  })

  it('stops waiting on an auth failure and after a bounded number of transient poll failures', async () => {
    const authFetch = fetchMock({
      start: () => ok({ started: true, sessionId: 'auth-session', requestId: 'course-start-auth' }),
      status: () => ({ ok: false, status: 401, json: async () => ({ code: 'auth', message: 'unauthorized' }) }),
    })
    vi.stubGlobal('fetch', authFetch)
    const view = render(<LessonReader t={t} />)
    await submitGoal('认证失败目标')
    expect((await screen.findAllByText(new RegExp(t('library.startAuthFailed', { message: '' }).trim()))).length).toBeGreaterThan(0)
    expect(screen.getByRole('button', { name: t('library.recheck') })).toBeTruthy()
    const authStatusCalls = authFetch.mock.calls.filter(([input]) => String(input).endsWith(AUTHOR_STATUS_ROUTE)).length
    await new Promise(resolveTimer => setTimeout(resolveTimer, 200))
    expect(authFetch.mock.calls.filter(([input]) => String(input).endsWith(AUTHOR_STATUS_ROUTE)).length).toBe(authStatusCalls)
    view.unmount()
    localStorage.clear()

    let transientCalls = 0
    const transientFetch = fetchMock({
      start: () => ok({ started: true, sessionId: 'transient-session', requestId: 'course-start-transient' }),
      status: () => { transientCalls += 1; throw new TypeError('network down') },
    })
    vi.stubGlobal('fetch', transientFetch)
    render(<LessonReader t={t} />)
    await submitGoal('临时网络错误目标')
    expect((await screen.findAllByText(/读取任务状态失败/)).length).toBeGreaterThan(0)
    expect(screen.getByRole('button', { name: t('library.recheck') })).toBeTruthy()
    expect(transientCalls).toBe(GOAL_START_TIMINGS.maxTransientFailures)
    await new Promise(resolveTimer => setTimeout(resolveTimer, 250))
    expect(transientCalls).toBe(GOAL_START_TIMINGS.maxTransientFailures)
  })

  it('stops immediately when prompt delivery fails with a terminal error and keeps the goal text', async () => {
    let statusCalls = 0
    vi.stubGlobal('fetch', fetchMock({
      start: () => ({ ok: false, status: 503, json: async () => ({ code: 'course-prompt-failed', error: 'course-prompt-failed', message: 'composer not ready' }) }),
      status: () => { statusCalls += 1; return ok({ version: 'empty', drafts: [] }) },
    }))
    render(<LessonReader t={t} />)
    await submitGoal('投递失败时保留输入')
    expect((await screen.findAllByText(new RegExp(t('library.startFailed', { message: '' }).trim()))).length).toBeGreaterThan(0)
    expect((screen.getByRole('textbox', { name: t('library.goalLabel') }) as HTMLTextAreaElement).value).toBe('投递失败时保留输入')
    expect(screen.getByRole('button', { name: t('library.generate') })).toBeTruthy()
    await new Promise(resolveTimer => setTimeout(resolveTimer, 150))
    expect(statusCalls).toBe(0)
    expect(readGoalStart(PROFILE)).toBeNull()
  })
  it('treats 429 status polling as transient with backoff and still finds the saved outline', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-lt-m2-429-'))
    roots.push(root)
    const base = await readLibrary(fixture)
    const draft = await createDraft(root, { goal: '限流后恢复目标', profileName: 'test', sessionId: 'rate-limit-session' })
    await saveOutline(root, { draftId: draft.draftId, expectedRevision: 0, outline: minimalOutline('限流后恢复课程', '限流后恢复目标') })
    let statusCalls = 0
    vi.stubGlobal('fetch', fetchMock({
      start: () => ok({ started: true, sessionId: 'rate-limit-session', requestId: 'course-start-rate-limit' }),
      status: () => { statusCalls += 1; if (statusCalls <= 2) return { ok: false, status: 429, json: async () => ({ code: 'rate-limited', message: 'slow down' }) }; return ok(readDraftStatusSnapshot(root)) },
      drafts: async () => ok(await readDraftSnapshot(root)),
      library: () => ok(base),
    }))
    render(<LessonReader t={t} />)
    await submitGoal('限流后恢复目标')
    expect(await screen.findByText('限流后恢复课程', {}, { timeout: 4000 })).toBeTruthy()
    expect(statusCalls).toBeGreaterThanOrEqual(3)
    expect(await screen.findByText(t('library.startDone'))).toBeTruthy()
  })

  it('times out a permanently hanging status request at the deadline and offers stop-waiting-to-edit', async () => {
    Object.assign(GOAL_START_TIMINGS, { timeoutMs: 260, pollMs: 50, initialPollMs: 15, recheckWindowMs: 500, maxTransientFailures: 3, maxBackoffMs: 80 })
    saveGoalStart({
      clientRequestId: 'req-hanging-status', profileKey: PROFILE, fingerprint: goalStartFingerprint('挂起目标', { background: 'auto', style: 'balanced', size: 'auto', language: 'auto' }), goal: '挂起目标',
      prefs: { background: 'auto', style: 'balanced', size: 'auto', language: 'auto' }, sessionId: 'hanging-session', promptRequestId: 'course-start-req-hanging', phase: 'waiting', startedAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    } satisfies GoalStartIntent)
    let statusCalls = 0
    vi.stubGlobal('fetch', fetchMock({ status: () => { statusCalls += 1; return new Promise(() => {}) }, start: () => { throw new Error('must not repost') } }))
    render(<LessonReader t={t} />)
    expect((await screen.findAllByText(t('library.startTimeout'), {}, { timeout: 2000 })).length).toBeGreaterThan(0)
    expect(screen.getByRole('button', { name: t('library.stopWaiting') })).toBeTruthy()
    expect(statusCalls).toBeGreaterThanOrEqual(1)
    expect((screen.getByRole('textbox', { name: t('library.goalLabel') }) as HTMLTextAreaElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: t('library.stopWaiting') }))
    expect((screen.getByRole('textbox', { name: t('library.goalLabel') }) as HTMLTextAreaElement).disabled).toBe(false)
  })

  it('keeps an ambiguous delivery session and never re-posts after reload', async () => {
    let startCalls = 0
    vi.stubGlobal('fetch', fetchMock({ start: () => { startCalls += 1; return ok({ started: true, sessionId: 'ambiguous-session', requestId: 'course-start-ambiguous', duplicate: false, deliveryUnknown: true }) } }))
    const view = render(<LessonReader t={t} />)
    await submitGoal('投递结果未知后重载目标')
    expect(await screen.findByText(t('library.creatingHint'))).toBeTruthy()
    expect(startCalls).toBe(1)
    expect(readGoalStart(PROFILE)?.sessionId).toBe('ambiguous-session')
    view.unmount()
    render(<LessonReader t={t} />)
    await new Promise(resolveTimer => setTimeout(resolveTimer, 160))
    expect(startCalls).toBe(1)
    expect((screen.getByRole('textbox', { name: t('library.goalLabel') }) as HTMLTextAreaElement).disabled).toBe(true)
  })


})
