// @vitest-environment jsdom
import { resolve } from 'node:path'
import { useSyncExternalStore } from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { LearningMainPage, LearningTutorTab, ensureTutorSession, resetTutorSessionRegistryForTests, tutorMappingKey } from '@/client/components/LessonReader'
import { ZH } from '@/client/i18n/dictionaries'
import type { Translate } from '@/client/types'
import { DIAGNOSTICS_ROUTE, LIBRARY_ROUTE, TUTOR_MARKER } from '@/shared/constants'
import { readLibrary } from '../../src/host/library.js'

const fixture = resolve(process.cwd(), 'tests/fixtures/library')
const t: Translate = (key, params) => (ZH[key as keyof typeof ZH] ?? key).replace(/\{(\w+)\}/g, (_, name: string) => String(params?.[name] ?? '{' + name + '}'))
const PROFILE = 'aaaaaaaaaaaa'
const STORE_KEY = 'dsh.learning-tutor.tutorSessions.v2'

beforeAll(() => {
  class ResizeObserverStub { observe() {} unobserve() {} disconnect() {} }
  vi.stubGlobal('ResizeObserver', ResizeObserverStub)
  Element.prototype.scrollIntoView = vi.fn()
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }) as unknown as typeof window.matchMedia
})
beforeEach(() => { resetTutorSessionRegistryForTests(); localStorage.clear() })
afterEach(() => { cleanup(); vi.unstubAllGlobals(); resetTutorSessionRegistryForTests() })

interface Harness {
  snapshot: any
  createCalls: unknown[]
  renameCalls: unknown[]
  retainCalls: Array<{ id: string; spec: unknown; released: boolean }>
  inserted: Array<{ text: string; summary: unknown }>
  submits: number
  chatSubscribeCalls: number
  useSessions: (selector: (snapshot: any) => any) => any
  api: any
  sessionsSnapshot: { byId: Record<string, unknown> }
}

async function harness(options: { deferCreate?: boolean; failCreate?: boolean } = {}): Promise<Harness & { resolveCreate?: (id: string) => void }> {
  const base = await readLibrary(fixture)
  const first = base.courses[0]!
  const snapshot = { ...base, drafts: [], draftCourses: [], courses: [first, { ...first, id: 'other-course', title: '另一门课程', goal: '理解另一个主题', lessons: first.lessons.map((lesson, index) => index === 0 ? { ...lesson, id: 'other-first', key: 'other-course/other-first', courseId: 'other-course', title: '另一门课的第一节', readme: first.lessons[0]!.readme.replace(/^# .*$/m, '# 另一门课的第一节') } : { ...lesson, key: 'other-course/' + lesson.id, courseId: 'other-course' }) }] }
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (url.endsWith(DIAGNOSTICS_ROUTE)) return { ok: true, status: 200, json: async () => ({ pluginVersion: '0.2.0', hostBuildId: 'x', protocolVersion: 'y', profileKey: PROFILE, tutorPreset: 'learning-tutor', runtime: 'host' }) }
    if (url.endsWith(LIBRARY_ROUTE)) return { ok: true, status: 200, json: async () => snapshot }
    throw new Error('unexpected fetch ' + url)
  }))
  const chatSnapshot = { legacy: { nodes: [{ kind: 'user', seq: 1, content: [{ type: 'text', text: TUTOR_MARKER + '\n【课程A】\n引用\n\n问题' }] }, { kind: 'assistant', seq: 2, blocks: [{ kind: 'text', text: '来自独立学习助教的回答' }] }], partial: null } }
  const inputListeners = new Set<() => void>()
  let inputSnapshot: { phase: string; draft: string; attachmentIds: string[] } = { phase: 'plain', draft: '', attachmentIds: [] }
  const emitInput = () => { for (const listener of inputListeners) listener() }
  const bindingSnapshot = {
    hooks: {
      chat: { subscribe: () => { state.chatSubscribeCalls += 1; return () => {} }, getSnapshot: () => chatSnapshot },
      input: { subscribe: (listener: () => void) => { inputListeners.add(listener); return () => { inputListeners.delete(listener) } }, getSnapshot: () => inputSnapshot },
    },
    props: { inputActions: { insertQuote: (text: string, summary: unknown) => { state.inserted.push({ text, summary }); return true }, submit: () => { state.submits += 1; inputSnapshot = { ...inputSnapshot, phase: 'sending' }; emitInput(); setTimeout(() => { inputSnapshot = { ...inputSnapshot, phase: 'plain' }; emitInput() }, 0) } } },
  }
  let counter = 0
  const listListeners = new Set<() => void>()
  const emitList = () => { for (const listener of listListeners) listener() }
  const state: Harness & { resolveCreate?: (id: string) => void } = {
    snapshot, createCalls: [], renameCalls: [], retainCalls: [], inserted: [], submits: 0, chatSubscribeCalls: 0,
    sessionsSnapshot: { byId: {} },
    useSessions: selector => selector(useSyncExternalStore(listener => { listListeners.add(listener); return () => { listListeners.delete(listener) } }, () => state.sessionsSnapshot)),
    api: {
      sessions: {
        create: (opts: unknown) => {
          state.createCalls.push(opts)
          if (options.failCreate === true) return Promise.reject(new Error('create denied'))
          if (options.deferCreate === true) return new Promise<string>(resolve => { state.resolveCreate = resolve })
          counter += 1
          const id = 'session-tutor-' + counter
          state.sessionsSnapshot = { ...state.sessionsSnapshot, byId: { ...state.sessionsSnapshot.byId, [id]: { id, retainedBy: null } } }
          emitList()
          return Promise.resolve(id)
        },
        rename: async (id: string, title: string) => { state.renameCalls.push({ id, title }) },
        retain: (id: string, spec: unknown) => {
          const rec = { id, spec, released: false }; state.retainCalls.push(rec)
          state.sessionsSnapshot = { ...state.sessionsSnapshot, byId: { ...state.sessionsSnapshot.byId, [id]: { ...(state.sessionsSnapshot.byId[id] ?? { id }), retainedBy: { lessonTutor: 1 } } } }
          emitList()
          return { release: () => { rec.released = true } }
        },
      },
      uiSession: {
        bindingSource: () => ({
          subscribe: () => () => {},
          getSnapshot: () => bindingSnapshot,
        }),
      },
    },
  }
  return state
}

function renderMain(h: Harness) {
  return render(<LearningMainPage t={t} api={h.api} useSessions={h.useSessions} />)
}

async function openRow(title: string) {
  fireEvent.click(await screen.findByRole('button', { name: t('catalog.open', { number: '01', title }) }))
  await screen.findByRole('heading', { name: title, level: 1, hidden: true })
}

async function ask(question: string) {
  const toggle = screen.getByRole('button', { name: t('ai.toggle'), hidden: true })
  if (toggle.getAttribute('aria-pressed') !== 'true' || document.querySelector('[data-state="open"].lr-tutor') === null) {
    fireEvent.click(toggle)
    await waitFor(() => expect(document.querySelector('.lr-tutor')).not.toBeNull())
  }
  const textarea = await screen.findByRole('textbox', { name: t('ai.inputLabel'), hidden: true })
  fireEvent.change(textarea, { target: { value: question } })
  fireEvent.click(screen.getByRole('button', { name: t('ai.send'), hidden: true }))
}

describe('dedicated per-course tutor sessions (M1.3 final)', () => {
  it('creates nothing on browse/open/drawer and creates one named session only on first real send, then reuses it for follow-ups', async () => {
    const h = await harness()
    renderMain(h)
    await openRow(h.snapshot.courses[0]!.lessons[0]!.title)
    await new Promise(r => setTimeout(r, 30))
    expect(h.createCalls).toHaveLength(0)
    expect(h.retainCalls).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: t('ai.toggle'), hidden: true }))
    await screen.findByRole('textbox', { name: t('ai.inputLabel'), hidden: true })
    expect(h.createCalls).toHaveLength(0)

    const firstQuestion = '这里的四个数字分别代表什么？'
    await ask(firstQuestion)
    await waitFor(() => expect(h.submits).toBe(1))
    expect(h.createCalls).toEqual([{ agentPreset: 'learning-tutor' }])
    expect(h.renameCalls).toEqual([{ id: 'session-tutor-1', title: '学习助教 · ' + h.snapshot.courses[0]!.title }])
    expect(h.retainCalls).toHaveLength(1)
    const firstPrompt = h.inserted[0]!.text
    expect(firstPrompt).toContain(TUTOR_MARKER)
    expect(firstPrompt).toContain('课程：' + h.snapshot.courses[0]!.title)
    expect(firstPrompt).toContain('课程目标：' + h.snapshot.courses[0]!.goal)
    expect(firstPrompt).toContain(firstQuestion)
    expect(firstPrompt).not.toContain(h.snapshot.courses[0]!.lessons[1]!.readme.slice(0, 80))
    expect((screen.getByRole('textbox', { name: t('ai.inputLabel'), hidden: true }) as HTMLTextAreaElement).value).toBe('')

    await waitFor(() => expect(h.submits).toBe(1))
    await ask('那这些数字是人工设置的，还是模型训练出来的？')
    await waitFor(() => expect(h.submits).toBe(2), { timeout: 3000 })
    expect(h.createCalls).toHaveLength(1)
    expect(h.inserted).toHaveLength(2)
    expect(await screen.findByText('来自独立学习助教的回答')).toBeTruthy()
  })

  it('shares the same mapping between full-width and right-sidebar entries without calling create twice', async () => {
    const h = await harness()
    const main = renderMain(h)
    await openRow(h.snapshot.courses[0]!.lessons[0]!.title)
    await ask('第一次提问')
    await waitFor(() => expect(h.submits).toBe(1))
    main.unmount()
    expect(h.retainCalls.every(r => r.released)).toBe(true)

    render(<LearningTutorTab t={t} api={h.api} useSessions={h.useSessions} />)
    await openRow(h.snapshot.courses[0]!.lessons[0]!.title)
    await new Promise(r => setTimeout(r, 40))
    expect(h.retainCalls).toHaveLength(1)
    await ask('从右栏继续追问')
    await waitFor(() => expect(h.submits).toBe(2), { timeout: 3000 })
    await waitFor(() => expect(h.retainCalls.length).toBeGreaterThanOrEqual(2))
    expect(h.retainCalls[h.retainCalls.length - 1]!.id).toBe('session-tutor-1')
    expect(h.createCalls).toHaveLength(1)
    expect(h.inserted[1]!.text).toContain('从右栏继续追问')
    expect(JSON.parse(localStorage.getItem(STORE_KEY) ?? '{}').sessions[tutorMappingKey(PROFILE, h.snapshot.courses[0]!.id)].sessionId).toBe('session-tutor-1')
  })

  it('isolates different courses and restores the original course conversation', async () => {
    const h = await harness()
    renderMain(h)
    const titleA = h.snapshot.courses[0]!.lessons[0]!.title
    const titleB = h.snapshot.courses[1]!.lessons[0]!.title
    await openRow(titleA)
    await ask('问题A')
    await waitFor(() => expect(h.submits).toBe(1))
    fireEvent.click(screen.getByRole('button', { name: t('action.back'), hidden: true }))
    await screen.findByRole('button', { name: t('catalog.open', { number: '01', title: titleB }) })
    await openRow(titleB)
    await waitFor(() => expect(screen.getByRole('textbox', { name: t('ai.inputLabel'), hidden: true })).toBeTruthy())
    fireEvent.change(screen.getByRole('textbox', { name: t('ai.inputLabel'), hidden: true }), { target: { value: '问题B' } })
    fireEvent.click(screen.getByRole('button', { name: t('ai.send'), hidden: true }))
    await waitFor(() => expect(h.submits).toBe(2), { timeout: 3000 })
    expect(h.createCalls).toHaveLength(2)
    expect(h.retainCalls.some(r => r.id === 'session-tutor-2')).toBe(true)
    const store = JSON.parse(localStorage.getItem(STORE_KEY) ?? '{}').sessions
    expect(Object.keys(store).sort()).toEqual([tutorMappingKey(PROFILE, 'embedding-lookup'), tutorMappingKey(PROFILE, 'other-course')].sort())
    fireEvent.click(screen.getByRole('button', { name: t('action.back'), hidden: true }))
    await screen.findByRole('button', { name: t('catalog.open', { number: '01', title: titleA }) })
    await openRow(titleA)
    await ask('回到原课程的问题')
    await waitFor(() => expect(h.submits).toBe(3), { timeout: 3000 })
    expect(h.inserted[2]!.text).toContain('回到原课程的问题')
    expect(h.retainCalls.some(r => r.id === 'session-tutor-1' && !r.released)).toBe(true)
    expect(h.createCalls).toHaveLength(2)
  })

  it('preserves the draft and allows retry when creation or sending fails', async () => {
    const failing = await harness({ failCreate: true })
    const view = renderMain(failing)
    await openRow(failing.snapshot.courses[0]!.lessons[0]!.title)
    const question = '创建失败时我的问题应保留'
    await ask(question)
    await waitFor(() => expect(screen.getByText(/没能把问题发给助教/)).toBeTruthy())
    expect((screen.getByRole('textbox', { name: t('ai.inputLabel'), hidden: true }) as HTMLTextAreaElement).value).toBe(question)
    expect(failing.submits).toBe(0)
    view.unmount()

    const retry = await harness()
    renderMain(retry)
    await openRow(retry.snapshot.courses[0]!.lessons[0]!.title)
    await ask('重试的问题')
    await waitFor(() => expect(retry.submits).toBe(1))
    expect(retry.createCalls).toHaveLength(1)
  })

  it('deduplicates concurrent creation for the same profile+course and replaces a stale mapping on next send', async () => {
    const h = await harness()
    const key = tutorMappingKey(PROFILE, 'embedding-lookup')
    const [a, b] = await Promise.all([ensureTutorSession(h.api, key, '课程'), ensureTutorSession(h.api, key, '课程')])
    expect(a).toBe('session-tutor-1')
    expect(b).toBe('session-tutor-1')
    expect(h.createCalls).toHaveLength(1)

    resetTutorSessionRegistryForTests()
    localStorage.setItem(STORE_KEY, JSON.stringify({ version: 2, sessions: { [key]: { sessionId: 'session-deleted-long-ago' } } }))
    const recovered = await harness()
    renderMain(recovered)
    await openRow(recovered.snapshot.courses[0]!.lessons[0]!.title)
    await new Promise(r => setTimeout(r, 30))
    expect(recovered.createCalls).toHaveLength(0)
    await ask('失效后重新提问')
    await waitFor(() => expect(recovered.submits).toBe(1))
    expect(recovered.createCalls).toHaveLength(1)
    expect(JSON.parse(localStorage.getItem(STORE_KEY) ?? '{}').sessions[key].sessionId).toBe('session-tutor-1')
  })

  it('does not attach on course open and subscribes to chat only once after the drawer opens (no render/subscribe loop)', async () => {
    const h = await harness()
    const key = tutorMappingKey(PROFILE, 'embedding-lookup')
    localStorage.setItem(STORE_KEY, JSON.stringify({ version: 2, sessions: { [key]: { sessionId: 'session-existing' } } }))
    h.sessionsSnapshot.byId['session-existing'] = { id: 'session-existing', retainedBy: null }
    renderMain(h)
    await openRow(h.snapshot.courses[0]!.lessons[0]!.title)
    await new Promise(r => setTimeout(r, 120))
    // Merely clicking the course must never bind/subscribe a tutor session.
    expect(h.retainCalls).toHaveLength(0)
    expect(h.chatSubscribeCalls).toBe(0)
    fireEvent.click(screen.getByRole('button', { name: t('ai.toggle'), hidden: true }))
    await waitFor(() => expect(h.retainCalls).toHaveLength(1))
    await waitFor(() => expect(h.chatSubscribeCalls).toBeGreaterThanOrEqual(1))
    const first = h.chatSubscribeCalls
    await new Promise(r => setTimeout(r, 250))
    // retain() publishes a new sessions list (retainedBy). That must not re-run restore/attach or resubscribe hooks.
    expect(h.retainCalls).toHaveLength(1)
    expect(h.chatSubscribeCalls).toBe(first)
    expect(h.createCalls).toHaveLength(0)
  })

  it('does not send or bind a question across courses when the user switches while creation is pending', async () => {
    const h = await harness({ deferCreate: true })
    renderMain(h)
    const titleA = h.snapshot.courses[0]!.lessons[0]!.title
    const titleB = h.snapshot.courses[1]!.lessons[0]!.title
    await openRow(titleA)
    const question = '切换课程时尚未发送的问题'
    await ask(question)
    await waitFor(() => expect(h.resolveCreate).toBeTypeOf('function'))
    fireEvent.click(screen.getByRole('button', { name: t('action.back'), hidden: true }))
    await openRow(titleB)
    h.resolveCreate!('session-created-for-a')
    await waitFor(() => expect(JSON.parse(localStorage.getItem(STORE_KEY) ?? '{}').sessions[tutorMappingKey(PROFILE, 'embedding-lookup')]?.sessionId).toBe('session-created-for-a'))
    expect(h.submits).toBe(0)
    expect(h.inserted).toHaveLength(0)
    expect(h.retainCalls.some(r => r.id === 'session-created-for-a')).toBe(false)
    expect(JSON.parse(localStorage.getItem(STORE_KEY) ?? '{}').sessions[tutorMappingKey(PROFILE, 'other-course')]).toBeUndefined()
    // Opening a different course starts a fresh per-course draft; no silent cross-course send or binding happened.
    expect(h.sessionsSnapshot).toBeDefined()
  })
})
