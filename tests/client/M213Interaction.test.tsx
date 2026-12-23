// @vitest-environment jsdom
import { resolve } from 'node:path'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { LessonReader, resetTutorSessionRegistryForTests } from '@/client/components/LessonReader'
import { GOAL_START_TIMINGS } from '@/client/components/GoalComposer'
import { ZH } from '@/client/i18n/dictionaries'
import type { Translate } from '@/client/types'
import { readLibrary } from '../../src/host/library.js'
import { DIAGNOSTICS_ROUTE, AUTHOR_START_ROUTE, AUTHOR_STATUS_ROUTE, IMPORT_PREVIEW_ROUTE, LIBRARY_ROUTE } from '@/shared/constants'

const fixture = resolve(process.cwd(), 'tests/fixtures/library')
const t: Translate = (key, params) => (ZH[key as keyof typeof ZH] ?? key).replace(/\{(\w+)\}/g, (_, name: string) => String(params?.[name] ?? `{${name}}`))
const defaultTimings = { ...GOAL_START_TIMINGS }

beforeAll(() => {
  class ResizeObserverStub { observe() {} unobserve() {} disconnect() {} }
  vi.stubGlobal('ResizeObserver', ResizeObserverStub)
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }) as unknown as typeof window.matchMedia
})
beforeEach(() => { resetTutorSessionRegistryForTests(); localStorage.clear() })
afterEach(() => { cleanup(); vi.unstubAllGlobals(); resetTutorSessionRegistryForTests(); Object.assign(GOAL_START_TIMINGS, defaultTimings); localStorage.clear() })
function ok(value: unknown) { return { ok: true, status: 200, json: async () => value } }
function diag(profileKey: string | null = 'profile-one') { return { pluginVersion: '0.2.0', hostBuildId: 'x', protocolVersion: 'y', ...(profileKey === null ? {} : { profileKey }), tutorPreset: 'learning-tutor', runtime: 'host' } }
function libraryFetch(snapshot: Awaited<ReturnType<typeof readLibrary>>, options: { diag?: () => unknown | Promise<unknown>; start?: (body: Record<string, unknown>) => unknown; status?: () => unknown } = {}) {
  return vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    if (url.endsWith(DIAGNOSTICS_ROUTE)) return options.diag === undefined ? ok(diag()) : await options.diag()
    if (url.endsWith(IMPORT_PREVIEW_ROUTE)) return ok({ available: false })
    if (url.endsWith(AUTHOR_START_ROUTE) && init?.method === 'POST') return options.start === undefined ? ok({ started: true, sessionId: 'session-test', requestId: 'request-test' }) : options.start(JSON.parse(String(init.body ?? '{}')))
    if (url.endsWith(AUTHOR_STATUS_ROUTE)) return options.status === undefined ? ok({ version: 'empty', drafts: [] }) : options.status()
    if (url.endsWith(LIBRARY_ROUTE)) return ok(snapshot)
    throw new Error('unexpected fetch ' + url)
  })
}

describe('M2.1.3 composer interaction fixes', () => {
  it('guards existing goal text when choosing an example, supports insert/replace/cancel and restores caret/focus', async () => {
    const snapshot = await readLibrary(fixture)
    vi.stubGlobal('fetch', libraryFetch(snapshot))
    render(<LessonReader t={t} />)
    const input = await screen.findByRole('textbox', { name: t('library.goalLabel') }) as HTMLTextAreaElement
    fireEvent.change(input, { target: { value: '前端目标' } })
    input.focus(); input.setSelectionRange(2, 2)
    const example = t('library.example.react')
    fireEvent.click(screen.getByRole('button', { name: example }))
    expect(input.value).toBe('前端目标')
    expect(screen.getByText(t('library.example.conflict', { example }))).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: t('library.example.insert') }))
    expect(input.value).toBe('前端' + example + '目标')
    await waitFor(() => expect(document.activeElement).toBe(input))
    expect(input.selectionStart).toBe(2 + example.length)
    fireEvent.click(screen.getByRole('button', { name: example }))
    fireEvent.click(screen.getByRole('button', { name: t('library.example.replace') }))
    expect(input.value).toBe(example)
    fireEvent.change(input, { target: { value: '保留此内容' } })
    fireEvent.click(screen.getByRole('button', { name: example }))
    fireEvent.click(screen.getByRole('button', { name: t('library.example.cancel') }))
    expect(input.value).toBe('保留此内容')
    await waitFor(() => expect(document.activeElement).toBe(input))
  })

  it('opens one independent preference panel at a time, switches direct, puts language under More settings, and Esc restores focus', async () => {
    vi.stubGlobal('fetch', libraryFetch(await readLibrary(fixture)))
    render(<LessonReader t={t} />)
    const background = await screen.findByRole('button', { name: /学习基础：AI 判断/ })
    const style = screen.getByRole('button', { name: t('library.pref.style.balanced') })
    fireEvent.click(background)
    expect(background.getAttribute('aria-expanded')).toBe('true')
    expect(style.getAttribute('aria-expanded')).toBe('false')
    expect(screen.getByRole('menu', { name: t('library.pref.backgroundLabel') })).toBeTruthy()
    expect(screen.queryByRole('menu', { name: t('library.pref.styleLabel') })).toBeNull()
    fireEvent.click(style)
    expect(background.getAttribute('aria-expanded')).toBe('false')
    expect(style.getAttribute('aria-expanded')).toBe('true')
    expect(screen.queryByRole('menu', { name: t('library.pref.backgroundLabel') })).toBeNull()
    expect(screen.getByRole('menu', { name: t('library.pref.styleLabel') })).toBeTruthy()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    await waitFor(() => expect(document.activeElement).toBe(style))
    fireEvent.click(screen.getByRole('button', { name: t('library.pref.more') }))
    expect(screen.getByRole('group', { name: t('library.pref.languageLabel') })).toBeTruthy()
    expect(screen.queryByRole('group', { name: t('library.pref.backgroundLabel') })).toBeNull()
  })

  it('timeout reserves a stop-waiting-and-edit action; editing unlocks input while retaining the original recheck', async () => {
    Object.assign(GOAL_START_TIMINGS, { timeoutMs: 60000, pollMs: 30, initialPollMs: 10, recheckWindowMs: 300, maxTransientFailures: 2, maxBackoffMs: 100 })
    const snapshot = await readLibrary(fixture)
    let statusCalls = 0; let startCalls = 0
    const now = Date.now()
    const record = { clientRequestId: 'req-timeout-edit', profileKey: 'profile-one', fingerprint: '[]', goal: '旧目标', sessionId: 'old-session', phase: 'waiting', startedAt: new Date(now - 60100).toISOString(), updatedAt: new Date(now).toISOString() }
    localStorage.setItem('dsh.learning-tutor.goalStart.v1', JSON.stringify({ version: 1, profiles: { 'profile-one': record } }))
    vi.stubGlobal('fetch', libraryFetch(snapshot, { status: () => { statusCalls += 1; return ok({ version: 'empty', drafts: [] }) }, start: () => { startCalls += 1; return ok({}) } }))
    render(<LessonReader t={t} />)
    expect(await screen.findByText(t('library.startTimeout'))).toBeTruthy()
    const input = screen.getByRole('textbox', { name: t('library.goalLabel') }) as HTMLTextAreaElement
    expect(input.disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: t('library.stopWaiting') }))
    expect(input.disabled).toBe(false)
    expect(screen.getByRole('button', { name: t('library.recheck') })).toBeTruthy()
    fireEvent.change(input, { target: { value: '新的编辑目标' } })
    await new Promise(r => setTimeout(r, 80))
    expect(input.value).toBe('新的编辑目标')
    expect(statusCalls).toBe(0)
    expect(startCalls).toBe(0)
  })

  it('does not send or restore an unknown-profile intent while diagnostics are unavailable and rejects unknown storage buckets', async () => {
    const snapshot = await readLibrary(fixture)
    const start = vi.fn()
    const fetchMock = libraryFetch(snapshot, { diag: () => { throw new Error('diagnostics offline') }, start })
    localStorage.setItem('dsh.learning-tutor.goalStart.v1', JSON.stringify({ version: 1, profiles: { unknown: { clientRequestId: 'req-unknown', profileKey: 'unknown', goal: '绝不能重放', phase: 'submitting', sessionId: null, startedAt: new Date().toISOString() } } }))
    vi.stubGlobal('fetch', fetchMock)
    render(<LessonReader t={t} />)
    expect((await screen.findAllByText(t('library.profileUnavailable'))).length).toBeGreaterThan(0)
    const input = screen.getByRole('textbox', { name: t('library.goalLabel') }) as HTMLTextAreaElement
    expect(input.value).toBe('')
    fireEvent.change(input, { target: { value: '新的内存草稿' } })
    fireEvent.click(screen.getByRole('button', { name: t('library.generate') }))
    await new Promise(r => setTimeout(r, 100))
    const startCalls = fetchMock.mock.calls.filter(([url, init]) => String(url).endsWith(AUTHOR_START_ROUTE) && init?.method === 'POST').length
    expect(startCalls).toBe(0)
    expect(start).not.toHaveBeenCalled()
    expect(input.value).toBe('新的内存草稿')
    expect(JSON.parse(localStorage.getItem('dsh.learning-tutor.goalStart.v1') ?? '{}').profiles.unknown).toBeTruthy()
  })

  it('keeps keyboard Tab semantics: arrows roam, Home/End jump, selection drives the visible list', async () => {
    vi.stubGlobal('fetch', libraryFetch(await readLibrary(fixture)))
    render(<LessonReader t={t} />)
    const all = await screen.findByRole('tab', { name: new RegExp(t('library.tab.all')) })
    const drafts = screen.getByRole('tab', { name: new RegExp(t('library.tab.drafts')) })
    const generating = screen.getByRole('tab', { name: new RegExp(t('library.tab.generating')) })
    expect(all.getAttribute('tabindex')).toBe('0')
    expect(drafts.getAttribute('tabindex')).toBe('-1')
    all.focus(); fireEvent.keyDown(all, { key: 'ArrowRight' })
    await waitFor(() => expect(drafts.getAttribute('aria-selected')).toBe('true'))
    await waitFor(() => expect(document.activeElement).toBe(drafts))
    fireEvent.keyDown(drafts, { key: 'End' })
    await waitFor(() => expect(generating.getAttribute('aria-selected')).toBe('true'))
    await waitFor(() => expect(document.activeElement).toBe(generating))
    fireEvent.keyDown(generating, { key: 'Home' })
    await waitFor(() => expect(all.getAttribute('aria-selected')).toBe('true'))
    await waitFor(() => expect(document.activeElement).toBe(all))
    expect(drafts.getAttribute('tabindex')).toBe('-1')
  })
})
