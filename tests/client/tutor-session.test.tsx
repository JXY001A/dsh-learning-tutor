// @vitest-environment jsdom
import { resolve } from 'node:path'
import { useSyncExternalStore } from 'react'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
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
  appendUser: (text: string) => void
  setDiagnosticsFailed: (failed: boolean) => void
  releaseDiagnostics: () => void
}

async function harness(options: { deferCreate?: boolean; failCreate?: boolean; failCreateOnce?: boolean; deferDiagnostics?: boolean; failDiagnostics?: boolean } = {}): Promise<Harness & { resolveCreate?: (id: string) => void }> {
  const base = await readLibrary(fixture)
  const first = base.courses[0]!
  const snapshot = { ...base, drafts: [], draftCourses: [], courses: [first, { ...first, id: 'other-course', title: '另一门课程', goal: '理解另一个主题', lessons: first.lessons.map((lesson, index) => index === 0 ? { ...lesson, id: 'other-first', key: 'other-course/other-first', courseId: 'other-course', title: '另一门课的第一节', readme: first.lessons[0]!.readme.replace(/^# .*$/m, '# 另一门课的第一节') } : { ...lesson, key: 'other-course/' + lesson.id, courseId: 'other-course' }) }] }
  let diagFailed = options.failDiagnostics === true
  let releaseDiag: () => void = () => undefined
  const diagGate = new Promise<void>(resolve => { releaseDiag = resolve })
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (url.endsWith(DIAGNOSTICS_ROUTE)) {
      if (diagFailed) throw new Error('diag down')
      if (options.deferDiagnostics === true) await diagGate
      return { ok: true, status: 200, json: async () => ({ pluginVersion: '0.2.0', hostBuildId: 'x', protocolVersion: 'y', profileKey: PROFILE, tutorPreset: 'learning-tutor', runtime: 'host' }) }
    }
    if (url.endsWith(LIBRARY_ROUTE)) return { ok: true, status: 200, json: async () => snapshot }
    throw new Error('unexpected fetch ' + url)
  }))
  let chatSnapshot = { legacy: { nodes: [{ kind: 'user', seq: 1, content: [{ type: 'text', text: TUTOR_MARKER + '\n【课程A】\n引用\n\n问题' }] }, { kind: 'assistant', seq: 2, blocks: [{ kind: 'text', text: '来自独立学习助教的回答' }] }], partial: null } }
  const chatListeners = new Set<() => void>()
  const emitChat = () => { for (const listener of chatListeners) listener() }
  const appendUser = (text: string) => {
    chatSnapshot = { legacy: { nodes: [...chatSnapshot.legacy.nodes, { kind: 'user', seq: chatSnapshot.legacy.nodes.length + 1, content: [{ type: 'text', text }] }], partial: null } }
    emitChat()
  }
  const inputListeners = new Set<() => void>()
  let inputSnapshot: { phase: string; draft: string; attachmentIds: string[] } = { phase: 'plain', draft: '', attachmentIds: [] }
  const emitInput = () => { for (const listener of inputListeners) listener() }
  const bindingSnapshot = {
    hooks: {
      chat: { subscribe: (listener: () => void) => { state.chatSubscribeCalls += 1; chatListeners.add(listener); return () => { chatListeners.delete(listener) } }, getSnapshot: () => chatSnapshot },
      input: { subscribe: (listener: () => void) => { inputListeners.add(listener); return () => { inputListeners.delete(listener) } }, getSnapshot: () => inputSnapshot },
    },
    props: { inputActions: { insertQuote: (text: string, summary: unknown) => { state.inserted.push({ text, summary }); return true }, submit: () => { state.submits += 1; const inserted = state.inserted[state.inserted.length - 1]; if (inserted !== undefined) { chatSnapshot = { legacy: { nodes: [...chatSnapshot.legacy.nodes, { kind: 'user', seq: chatSnapshot.legacy.nodes.length + 1, content: [{ type: 'text', text: inserted.text }] }], partial: null } }; emitChat() } inputSnapshot = { ...inputSnapshot, phase: 'sending' }; emitInput(); setTimeout(() => { inputSnapshot = { ...inputSnapshot, phase: 'plain' }; emitInput() }, 0) } } },
  }
  let counter = 0
  let createAttempts = 0
  const listListeners = new Set<() => void>()
  const emitList = () => { for (const listener of listListeners) listener() }
  const state: Harness & { resolveCreate?: (id: string) => void } = {
    snapshot, createCalls: [], renameCalls: [], retainCalls: [], inserted: [], submits: 0, chatSubscribeCalls: 0,
    sessionsSnapshot: { byId: {} }, appendUser,
    setDiagnosticsFailed: (failed: boolean) => { diagFailed = failed },
    releaseDiagnostics: () => releaseDiag(),
    useSessions: selector => selector(useSyncExternalStore(listener => { listListeners.add(listener); return () => { listListeners.delete(listener) } }, () => state.sessionsSnapshot)),
    api: {
      sessions: {
        create: (opts: unknown) => {
          state.createCalls.push(opts)
          createAttempts += 1
          if (options.failCreate === true || (options.failCreateOnce === true && createAttempts === 1)) return Promise.reject(new Error('create denied'))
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
  const expanders = await screen.findAllByRole('button', { name: new RegExp('^' + t('library.showLessons')) })
  for (const button of expanders) fireEvent.click(button)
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

async function openIn(container: HTMLElement, title: string) {
  const ui = within(container)
  const expanders = await ui.findAllByRole('button', { name: new RegExp('^' + t('library.showLessons')), hidden: true })
  for (const button of expanders) fireEvent.click(button)
  fireEvent.click(await ui.findByRole('button', { name: t('catalog.open', { number: '01', title }), hidden: true }))
  await ui.findByRole('heading', { name: title, level: 1, hidden: true })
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
    await waitFor(() => expect((screen.getByRole('textbox', { name: t('ai.inputLabel'), hidden: true }) as HTMLTextAreaElement).value).toBe(''))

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
    await waitFor(() => expect((screen.getByRole('textbox', { name: t('ai.inputLabel'), hidden: true }) as HTMLTextAreaElement).value).toBe(''))
    fireEvent.click(screen.getByRole('button', { name: t('action.back'), hidden: true }))
    await screen.findByRole('button', { name: t('library.openCourse', { title: h.snapshot.courses[1]!.title }) })
    await openRow(titleB)
    await waitFor(() => expect(screen.getByRole('textbox', { name: t('ai.inputLabel'), hidden: true })).toBeTruthy())
    fireEvent.change(screen.getByRole('textbox', { name: t('ai.inputLabel'), hidden: true }), { target: { value: '问题B' } })
    fireEvent.click(screen.getByRole('button', { name: t('ai.send'), hidden: true }))
    await waitFor(() => expect(h.submits).toBe(2), { timeout: 3000 })
    await waitFor(() => expect((screen.getByRole('textbox', { name: t('ai.inputLabel'), hidden: true }) as HTMLTextAreaElement).value).toBe(''))
    expect(h.createCalls).toHaveLength(2)
    expect(h.retainCalls.some(r => r.id === 'session-tutor-2')).toBe(true)
    const store = JSON.parse(localStorage.getItem(STORE_KEY) ?? '{}').sessions
    expect(Object.keys(store).sort()).toEqual([tutorMappingKey(PROFILE, 'embedding-lookup'), tutorMappingKey(PROFILE, 'other-course')].sort())
    fireEvent.click(screen.getByRole('button', { name: t('action.back'), hidden: true }))
    await screen.findByRole('button', { name: t('library.openCourse', { title: h.snapshot.courses[0]!.title }) })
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

  it('retries the exact preserved question in the same instance after session creation fails', async () => {
    const h = await harness({ failCreateOnce: true })
    renderMain(h)
    await openRow(h.snapshot.courses[0]!.lessons[0]!.title)
    const question = '创建失败后原样重试的问题'
    await ask(question)
    await waitFor(() => expect(screen.getByText(/没能把问题发给助教/)).toBeTruthy())
    const textarea = screen.getByRole('textbox', { name: t('ai.inputLabel'), hidden: true }) as HTMLTextAreaElement
    expect(textarea.value).toBe(question)
    expect(h.createCalls).toHaveLength(1)
    expect(h.submits).toBe(0)
    fireEvent.click(screen.getByRole('button', { name: t('ai.retrySame'), hidden: true }))
    await waitFor(() => expect(h.submits).toBe(1), { timeout: 3000 })
    expect(h.createCalls).toHaveLength(2)
    expect(h.inserted).toHaveLength(1)
    expect(h.inserted[0]!.text).toContain(question)
    await waitFor(() => expect(textarea.value).toBe(''))
    await waitFor(() => expect(screen.queryByText(/没能把问题发给助教/)).toBeNull())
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

  it('does not treat existing history as a receipt when submit adds no new user message', async () => {
    vi.stubGlobal('__DSH_TUTOR_RECEIPT_TIMEOUT_MS__', 100)
    const h = await harness()
    h.api.uiSession.bindingSource().getSnapshot().props.inputActions.submit = () => { h.submits++ }
    const main = renderMain(h)
    const title = h.snapshot.courses[0]!.lessons[0]!.title
    await openRow(title)
    await ask('same')
    await waitFor(() => expect(h.submits).toBe(1))
    expect(await within(main.container).findByText(t('ask.unconfirmed'))).toBeTruthy()
    const box = within(main.container).getByRole('textbox', { name: t('ai.inputLabel'), hidden: true }) as HTMLTextAreaElement
    expect(box.value).toBe('same')
  }, 5000)

  it('shares pending send with the sidebar after the main entry unmounts and blocks a duplicate send', async () => {
    vi.stubGlobal('__DSH_TUTOR_RECEIPT_TIMEOUT_MS__', 100)
    const h = await harness()
    h.api.uiSession.bindingSource().getSnapshot().props.inputActions.submit = () => { h.submits++ }
    const main = renderMain(h)
    const title = h.snapshot.courses[0]!.lessons[0]!.title
    await openRow(title)
    await ask('same')
    await waitFor(() => expect(h.submits).toBe(1))
    expect(await within(main.container).findByText(t('ask.unconfirmed'))).toBeTruthy()
    main.unmount()
    const tab = render(<LearningTutorTab t={t} api={h.api} useSessions={h.useSessions} />)
    await openIn(tab.container, title)
    const ui = within(tab.container)
    fireEvent.click(await ui.findByRole('button', { name: t('ai.toggle'), hidden: true }))
    expect(await ui.findByText(t('ask.unconfirmed'))).toBeTruthy()
    const sidebarBox = await ui.findByRole('textbox', { name: t('ai.inputLabel'), hidden: true }) as HTMLTextAreaElement
    fireEvent.change(sidebarBox, { target: { value: 'same' } })
    fireEvent.click(ui.getByRole('button', { name: t('ai.send'), hidden: true }))
    await new Promise(r => setTimeout(r, 250))
    expect(h.submits).toBe(1)
    expect(h.createCalls).toHaveLength(1)
  }, 5000)

  it('shares pending send between live main and sidebar entries and blocks send and quick actions', async () => {
    vi.stubGlobal('__DSH_TUTOR_RECEIPT_TIMEOUT_MS__', 100)
    const h = await harness()
    h.api.uiSession.bindingSource().getSnapshot().props.inputActions.submit = () => { h.submits++ }
    const main = renderMain(h)
    const title = h.snapshot.courses[0]!.lessons[0]!.title
    await openRow(title)
    await ask('same')
    await waitFor(() => expect(h.submits).toBe(1))
    expect(await within(main.container).findByText(t('ask.unconfirmed'))).toBeTruthy()
    const tab = render(<LearningTutorTab t={t} api={h.api} useSessions={h.useSessions} />)
    await openIn(tab.container, title)
    const ui = within(tab.container)
    fireEvent.click(await ui.findByRole('button', { name: t('ai.toggle'), hidden: true }))
    expect(await ui.findByText(t('ask.unconfirmed'))).toBeTruthy()
    const sidebarBox = await ui.findByRole('textbox', { name: t('ai.inputLabel'), hidden: true }) as HTMLTextAreaElement
    fireEvent.change(sidebarBox, { target: { value: 'same' } })
    fireEvent.click(ui.getByRole('button', { name: t('ai.send'), hidden: true }))
    await new Promise(r => setTimeout(r, 250))
    expect(h.submits).toBe(1)
    expect(sidebarBox.value).toBe('same')
    const paragraph = ui.getByText((_, element) => element?.tagName === 'P' && (element.textContent ?? '').includes('建立词表和形状为 (4, 3) 的向量矩阵 E'))
    const range = document.createRange()
    range.selectNodeContents(paragraph)
    const selection = window.getSelection()
    if (selection === null) throw new Error('selection unavailable')
    selection.removeAllRanges()
    selection.addRange(range)
    fireEvent.mouseUp(paragraph)
    const quick = await ui.findByRole('button', { name: t('ask.intent.explain'), hidden: true })
    fireEvent.click(quick)
    await new Promise(r => setTimeout(r, 150))
    expect(h.submits).toBe(1)
    expect(h.inserted).toHaveLength(1)
  }, 5000)

  it('shares the draft with an untouched entry and only clears the origin draft when a different draft is pending', async () => {
    vi.stubGlobal('__DSH_TUTOR_RECEIPT_TIMEOUT_MS__', 100)
    const h = await harness({ deferCreate: true })
    const main = renderMain(h)
    const title = h.snapshot.courses[0]!.lessons[0]!.title
    await openRow(title)
    await ask('same')
    await waitFor(() => expect(h.resolveCreate).toBeTypeOf('function'))
    const tab = render(<LearningTutorTab t={t} api={h.api} useSessions={h.useSessions} />)
    await openIn(tab.container, title)
    const ui = within(tab.container)
    fireEvent.click(await ui.findByRole('button', { name: t('ai.toggle'), hidden: true }))
    const sidebarBox = await ui.findByRole('textbox', { name: t('ai.inputLabel'), hidden: true }) as HTMLTextAreaElement
    fireEvent.change(sidebarBox, { target: { value: 'side draft' } })
    fireEvent.click(ui.getByRole('button', { name: t('ai.send'), hidden: true }))
    await new Promise(r => setTimeout(r, 80))
    expect(h.createCalls).toHaveLength(1)
    expect(h.submits).toBe(0)
    expect(sidebarBox.value).toBe('side draft')
    h.resolveCreate!('session-tutor-deferred')
    await waitFor(() => expect(h.submits).toBe(1), { timeout: 3000 })
    expect(h.createCalls).toHaveLength(1)
    const mainBox = await waitFor(() => {
      const box = within(main.container).getByRole('textbox', { name: t('ai.inputLabel'), hidden: true }) as HTMLTextAreaElement
      expect(box.value).toBe('')
      return box
    })
    expect(mainBox.value).toBe('')
    expect(sidebarBox.value).toBe('side draft')
  }, 5000)

  it('clears only the origin entry draft after an exact delayed receipt while another draft stays intact', async () => {
    vi.stubGlobal('__DSH_TUTOR_RECEIPT_TIMEOUT_MS__', 80)
    const h = await harness()
    h.api.uiSession.bindingSource().getSnapshot().props.inputActions.submit = () => { h.submits++ }
    const main = renderMain(h)
    const title = h.snapshot.courses[0]!.lessons[0]!.title
    await openRow(title)
    await ask('主界面问题')
    await waitFor(() => expect(h.submits).toBe(1))
    expect(await within(main.container).findByText(t('ask.unconfirmed'))).toBeTruthy()
    const tab = render(<LearningTutorTab t={t} api={h.api} useSessions={h.useSessions} />)
    await openIn(tab.container, title)
    const ui = within(tab.container)
    fireEvent.click(await ui.findByRole('button', { name: t('ai.toggle'), hidden: true }))
    const sidebarBox = await ui.findByRole('textbox', { name: t('ai.inputLabel'), hidden: true }) as HTMLTextAreaElement
    fireEvent.change(sidebarBox, { target: { value: '侧栏草稿' } })
    fireEvent.click(ui.getByRole('button', { name: t('ai.send'), hidden: true }))
    await new Promise(r => setTimeout(r, 100))
    expect(h.submits).toBe(1)
    h.appendUser(h.inserted[0]!.text)
    await waitFor(() => expect(within(main.container).queryByText(t('ask.unconfirmed'))).toBeNull())
    await waitFor(() => expect((within(main.container).getByRole('textbox', { name: t('ai.inputLabel'), hidden: true }) as HTMLTextAreaElement).value).toBe(''))
    expect(sidebarBox.value).toBe('侧栏草稿')
    expect(within(tab.container).queryByText(t('ask.unconfirmed'))).toBeNull()
    expect(h.submits).toBe(1)
  }, 5000)

  it('blocks retry while another entry has a pending send, then allows the same retry after manual recovery', async () => {
    vi.stubGlobal('__DSH_TUTOR_RECEIPT_TIMEOUT_MS__', 50)
    vi.stubGlobal('__DSH_TUTOR_PENDING_RECOVERY_MS__', 20)
    const h = await harness()
    const actions = h.api.uiSession.bindingSource().getSnapshot().props.inputActions
    const originalInsert = actions.insertQuote
    let insertCalls = 0
    let failFirstInsert = true
    actions.insertQuote = (text: string, summary: unknown) => {
      insertCalls += 1
      if (failFirstInsert) { failFirstInsert = false; return false }
      return originalInsert(text, summary)
    }
    actions.submit = () => { h.submits++ }
    const main = renderMain(h)
    const title = h.snapshot.courses[0]!.lessons[0]!.title
    await openRow(title)
    await ask('主界面问题')
    expect(await within(main.container).findByText(t('ask.failed'))).toBeTruthy()
    expect(insertCalls).toBe(1)
    expect(h.submits).toBe(0)

    const tab = render(<LearningTutorTab t={t} api={h.api} useSessions={h.useSessions} />)
    await openIn(tab.container, title)
    const ui = within(tab.container)
    fireEvent.click(await ui.findByRole('button', { name: t('ai.toggle'), hidden: true }))
    const sidebarBox = await ui.findByRole('textbox', { name: t('ai.inputLabel'), hidden: true }) as HTMLTextAreaElement
    fireEvent.change(sidebarBox, { target: { value: '侧栏问题' } })
    fireEvent.click(ui.getByRole('button', { name: t('ai.send'), hidden: true }))
    await waitFor(() => expect(h.submits).toBe(1), { timeout: 3000 })
    expect(await ui.findByText(t('ask.unconfirmed'), {}, { timeout: 2000 })).toBeTruthy()
    expect(insertCalls).toBe(2)
    expect(h.inserted).toHaveLength(1)

    fireEvent.click(within(main.container).getByRole('button', { name: t('ai.retrySame'), hidden: true }))
    await new Promise(r => setTimeout(r, 150))
    expect(insertCalls).toBe(2)
    expect(h.submits).toBe(1)
    expect(h.inserted).toHaveLength(1)

    fireEvent.click(await ui.findByRole('button', { name: t('ai.releasePending') }))
    await waitFor(() => expect(ui.queryByText(t('ask.unconfirmed'))).toBeNull())
    vi.stubGlobal('__DSH_TUTOR_PENDING_RECOVERY_MS__', 5000)
    fireEvent.click(within(main.container).getByRole('button', { name: t('ai.retrySame'), hidden: true }))
    await waitFor(() => expect(h.submits).toBe(2), { timeout: 3000 })
    expect(insertCalls).toBe(3)
    expect(h.inserted).toHaveLength(2)
    expect(within(main.container).queryByText(t('ask.failed'))).toBeNull()
  }, 10000)

  it('shares the composer draft and staged quote between live main and sidebar entries, preserving a newer draft on old receipts', async () => {
    vi.stubGlobal('__DSH_TUTOR_RECEIPT_TIMEOUT_MS__', 120)
    const h = await harness()
    const binding = h.api.uiSession.bindingSource().getSnapshot()
    binding.props.inputActions.submit = () => { h.submits++ }
    binding.hooks.chat.getSnapshot().legacy.nodes = []
    const main = renderMain(h)
    const title = h.snapshot.courses[0]!.lessons[0]!.title
    await openRow(title)
    const tab = render(<LearningTutorTab t={t} api={h.api} useSessions={h.useSessions} />)
    await openIn(tab.container, title)
    const mainUi = within(main.container)
    const tabUi = within(tab.container)
    fireEvent.click(await mainUi.findByRole('button', { name: t('ai.toggle'), hidden: true }))
    fireEvent.click(await tabUi.findByRole('button', { name: t('ai.toggle'), hidden: true }))
    const mainBox = await mainUi.findByRole('textbox', { name: t('ai.inputLabel'), hidden: true }) as HTMLTextAreaElement
    const tabBox = await tabUi.findByRole('textbox', { name: t('ai.inputLabel'), hidden: true }) as HTMLTextAreaElement
    fireEvent.change(mainBox, { target: { value: '共享草稿' } })
    await waitFor(() => expect(tabBox.value).toBe('共享草稿'))
    fireEvent.change(tabBox, { target: { value: '侧栏更新' } })
    await waitFor(() => expect(tabBox.value).toBe('侧栏更新'))
    expect(mainBox.value).toBe('共享草稿')

    const paragraph = mainUi.getByText((_, element) => element?.tagName === 'P' && (element.textContent ?? '').includes('建立词表和形状为 (4, 3) 的向量矩阵 E'))
    const range = document.createRange()
    range.selectNodeContents(paragraph)
    const selection = window.getSelection()
    if (selection === null) throw new Error('selection unavailable')
    selection.removeAllRanges()
    selection.addRange(range)
    fireEvent.mouseUp(paragraph)
    fireEvent.click(await mainUi.findByRole('button', { name: t('ask.label'), hidden: true }))
    await waitFor(() => expect(main.container.querySelector('.lr-citationText')?.textContent).toContain('建立词表和形状为 (4, 3) 的向量矩阵 E'))
    await waitFor(() => expect(tab.container.querySelector('.lr-citationText')?.textContent).toContain('建立词表和形状为 (4, 3) 的向量矩阵 E'))
    fireEvent.click(await tabUi.findByRole('button', { name: t('ai.removeQuote'), hidden: true }))
    await waitFor(() => expect(main.container.querySelector('.lr-citationText')).toBeNull())
    await waitFor(() => expect(tab.container.querySelector('.lr-citationText')).toBeNull())
    expect(tabBox.value).toBe('侧栏更新')

    fireEvent.change(mainBox, { target: { value: '原问题' } })
    fireEvent.click(mainUi.getByRole('button', { name: t('ai.send'), hidden: true }))
    await waitFor(() => expect(h.submits).toBe(1))
    await mainUi.findByText(t('ask.unconfirmed'))
    fireEvent.change(mainBox, { target: { value: '旧回执到达前的新输入' } })
    await waitFor(() => expect(mainBox.value).toBe('旧回执到达前的新输入'))
    expect(tabBox.value).toBe('侧栏更新')
    h.appendUser(h.inserted[0]!.text)
    await waitFor(() => expect(mainUi.queryByText(t('ask.unconfirmed'))).toBeNull())
    await waitFor(() => expect(tabUi.queryByText(t('ask.unconfirmed'))).toBeNull())
    expect(mainBox.value).toBe('旧回执到达前的新输入')
    expect(tabBox.value).toBe('侧栏更新')
    expect(h.submits).toBe(1)

    fireEvent.click(mainUi.getByRole('button', { name: t('ai.send'), hidden: true }))
    await waitFor(() => expect(h.submits).toBe(2))
    h.appendUser(h.inserted[1]!.text)
    await waitFor(() => expect(mainBox.value).toBe(''))
    expect(tabBox.value).toBe('侧栏更新')
  }, 10000)

  it('waits for shared profile identity before reserving and sends once across both entries', async () => {
    vi.stubGlobal('__DSH_TUTOR_RECEIPT_TIMEOUT_MS__', 120)
    const h = await harness({ deferDiagnostics: true })
    const binding = h.api.uiSession.bindingSource().getSnapshot()
    binding.props.inputActions.submit = () => { h.submits++ }
    binding.hooks.chat.getSnapshot().legacy.nodes = []
    const main = renderMain(h)
    const title = h.snapshot.courses[0]!.lessons[0]!.title
    await openRow(title)
    const tab = render(<LearningTutorTab t={t} api={h.api} useSessions={h.useSessions} />)
    await openIn(tab.container, title)
    const prepare = async (container: HTMLElement) => {
      const ui = within(container)
      fireEvent.click(await ui.findByRole('button', { name: t('ai.toggle'), hidden: true }))
      const box = await ui.findByRole('textbox', { name: t('ai.inputLabel'), hidden: true }) as HTMLTextAreaElement
      fireEvent.change(box, { target: { value: 'same' } })
      return { ui, box }
    }
    const mainView = await prepare(main.container)
    const tabView = await prepare(tab.container)
    fireEvent.click(mainView.ui.getByRole('button', { name: t('ai.send'), hidden: true }))
    fireEvent.click(tabView.ui.getByRole('button', { name: t('ai.send'), hidden: true }))
    await new Promise(r => setTimeout(r, 120))
    expect(h.createCalls).toHaveLength(0)
    expect(h.submits).toBe(0)
    h.releaseDiagnostics()
    await waitFor(() => expect(h.submits).toBe(1), { timeout: 3000 })
    expect(h.createCalls).toHaveLength(1)
    await waitFor(() => expect(document.querySelectorAll('.lr-tutorFeedback').length).toBe(2), { timeout: 2000 })
  }, 10000)

  it('shows retryable profile identity errors on both entries, keeps drafts, and retries once after recovery', async () => {
    vi.stubGlobal('__DSH_TUTOR_RECEIPT_TIMEOUT_MS__', 120)
    const h = await harness({ failDiagnostics: true })
    const binding = h.api.uiSession.bindingSource().getSnapshot()
    binding.props.inputActions.submit = () => { h.submits++ }
    binding.hooks.chat.getSnapshot().legacy.nodes = []
    const main = renderMain(h)
    const title = h.snapshot.courses[0]!.lessons[0]!.title
    await openRow(title)
    const tab = render(<LearningTutorTab t={t} api={h.api} useSessions={h.useSessions} />)
    await openIn(tab.container, title)
    const prepare = async (container: HTMLElement) => {
      const ui = within(container)
      fireEvent.click(await ui.findByRole('button', { name: t('ai.toggle'), hidden: true }))
      const box = await ui.findByRole('textbox', { name: t('ai.inputLabel'), hidden: true }) as HTMLTextAreaElement
      fireEvent.change(box, { target: { value: 'same' } })
      return { ui, box }
    }
    const mainView = await prepare(main.container)
    const tabView = await prepare(tab.container)
    const errorText = t('ai.identityFailed', { message: '无法读取 Host 诊断：diag down' })
    fireEvent.click(mainView.ui.getByRole('button', { name: t('ai.send'), hidden: true }))
    fireEvent.click(tabView.ui.getByRole('button', { name: t('ai.send'), hidden: true }))
    expect(await within(main.container).findByText(errorText)).toBeTruthy()
    expect(await within(tab.container).findByText(errorText)).toBeTruthy()
    expect(h.createCalls).toHaveLength(0)
    expect(h.submits).toBe(0)
    expect(mainView.box.value).toBe('same')
    expect(tabView.box.value).toBe('same')
    h.setDiagnosticsFailed(false)
    fireEvent.click(within(main.container).getByRole('button', { name: t('ai.retrySame'), hidden: true }))
    await waitFor(() => expect(h.submits).toBe(1), { timeout: 3000 })
    expect(h.createCalls).toHaveLength(1)
    await waitFor(() => expect(within(main.container).queryByText(errorText)).toBeNull())
    fireEvent.click(tabView.ui.getByRole('button', { name: t('ai.send'), hidden: true }))
    await new Promise(r => setTimeout(r, 200))
    expect(h.submits).toBe(1)
  }, 10000)

  it('clears the origin draft when a delayed profile identity send echoes the raw prompt', async () => {
    vi.stubGlobal('__DSH_TUTOR_RECEIPT_TIMEOUT_MS__', 120)
    const h = await harness({ deferDiagnostics: true })
    const binding = h.api.uiSession.bindingSource().getSnapshot()
    binding.hooks.chat.getSnapshot().legacy.nodes = []
    const main = renderMain(h)
    const title = h.snapshot.courses[0]!.lessons[0]!.title
    await openRow(title)
    const tab = render(<LearningTutorTab t={t} api={h.api} useSessions={h.useSessions} />)
    await openIn(tab.container, title)
    const ui = within(main.container)
    fireEvent.click(await ui.findByRole('button', { name: t('ai.toggle'), hidden: true }))
    const box = await ui.findByRole('textbox', { name: t('ai.inputLabel'), hidden: true }) as HTMLTextAreaElement
    fireEvent.change(box, { target: { value: 'same' } })
    fireEvent.click(ui.getByRole('button', { name: t('ai.send'), hidden: true }))
    await new Promise(r => setTimeout(r, 80))
    expect(h.createCalls).toHaveLength(0)
    expect(h.submits).toBe(0)
    h.releaseDiagnostics()
    await waitFor(() => expect(h.submits).toBe(1), { timeout: 3000 })
    expect(h.createCalls).toHaveLength(1)
    await waitFor(() => expect(box.value).toBe(''), { timeout: 2000 })
  }, 10000)
})
