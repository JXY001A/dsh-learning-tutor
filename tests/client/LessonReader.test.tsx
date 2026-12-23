// @vitest-environment jsdom
import { resolve } from 'node:path'
import { useSyncExternalStore } from 'react'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { LessonReader } from '@/client/components/LessonReader'
import { ZH } from '@/client/i18n/dictionaries'
import type { Translate } from '@/client/types'
import type { ChatNode, ChatSnapshot, InputSnapshot, SnapshotHook, TutorStopResult } from '@/client/types'
import { DIAGNOSTICS_ROUTE, TUTOR_MARKER } from '@/shared/constants'
import { extractTutorRequestId, TUTOR_REFERENCE_PREFIX, type TutorReference } from '@/client/lib/tutor'
import { annotationStorageKey } from '@/client/lib/annotation'
import { resetDiagnosticsCache } from '@/client/lib/diagnostics-cache'
import { resetTutorSendRegistryForTests } from '@/client/lib/tutor-send'
import { collectHeadings } from '@/client/lib/markdown'
import { readLibrary } from '../../src/host/library.js'
import { previewLegacyImport } from '../../src/host/import-legacy.js'

const fixture = resolve(process.cwd(), 'tests/fixtures/library')

const t: Translate = (key, params) => {
  const template = ZH[key as keyof typeof ZH] ?? key
  return template.replace(/\{(\w+)\}/g, (_, name: string) => String(params?.[name] ?? `{${name}}`))
}

function acknowledgingActions(initialNodes: ChatNode[] = []) {
  let chat: ChatSnapshot = { legacy: { nodes: initialNodes, partial: null } }; let lastPrompt = ''; const listeners = new Set<() => void>(); const emit = () => { for (const listener of listeners) listener() }
  const appendUser = (text: string) => { chat = { legacy: { nodes: [...(chat.legacy?.nodes ?? []), { kind: 'user', seq: 100 + (chat.legacy?.nodes?.length ?? 0), content: [{ type: 'text', text }] }], partial: null } }; emit() }
  const actions = { insertQuote: vi.fn((text: string) => { lastPrompt = text; return true }), submit: vi.fn(() => { appendUser(lastPrompt) }) }
  const useChat: SnapshotHook<ChatSnapshot> = selector => selector(useSyncExternalStore(listener => { listeners.add(listener); return () => { listeners.delete(listener) } }, () => chat))
  return { actions, useChat, appendUser, lastPrompt: () => lastPrompt }
}

beforeAll(() => {
  class ResizeObserverStub {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  vi.stubGlobal('ResizeObserver', ResizeObserverStub)
  Element.prototype.scrollIntoView = vi.fn()
  window.matchMedia = vi.fn().mockReturnValue({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }) as unknown as typeof window.matchMedia
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  resetTutorSendRegistryForTests()
  localStorage.clear()
})

async function renderOpenedLesson(overrides: {
  useInput?: SnapshotHook<InputSnapshot>
  inputActions?: { insertQuote: (text: string, summary: unknown) => boolean; submit: () => void }
  requestTutorActions?: () => Promise<{ insertQuote: (text: string, summary: unknown) => boolean; submit: () => void }>
  useChat?: SnapshotHook<ChatSnapshot>
  tutorStop?: () => TutorStopResult | Promise<TutorStopResult> | void
  snapshot?: Awaited<ReturnType<typeof readLibrary>>
  diagnosticsProfile?: string
} = {}) {
  const { snapshot: snapshotOverride, diagnosticsProfile, ...readerProps } = overrides
  const snapshot = snapshotOverride ?? await readLibrary(fixture)
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (diagnosticsProfile !== undefined && url.endsWith(DIAGNOSTICS_ROUTE)) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ pluginVersion: '0.2.0', hostBuildId: 'x', protocolVersion: 'y', profileKey: diagnosticsProfile, tutorPreset: 'learning-tutor', runtime: 'host' }),
      }
    }
    return { ok: true, status: 200, json: async () => snapshot }
  }))
  render(<LessonReader t={t} {...readerProps} />)
  const first = snapshot.courses[0]?.lessons[0]
  if (first === undefined) throw new Error('fixture lesson missing')
  const expand = await screen.findAllByRole('button', { name: new RegExp('^' + t('library.showLessons')) })
  for (const button of expand) fireEvent.click(button)
  const row = await screen.findByRole('button', {
    name: t('catalog.open', { number: first.number, title: first.title }),
  })
  fireEvent.click(row)
  await screen.findByRole('heading', { name: first.title, level: 1 })
  return snapshot
}

function activateTab(name: string) {
  fireEvent.mouseDown(screen.getByRole('tab', { name }), { button: 0, ctrlKey: false })
}

function selectParagraph(paragraph: HTMLElement) {
  const range = document.createRange()
  range.selectNodeContents(paragraph)
  const selection = window.getSelection()
  if (selection === null) throw new Error('selection unavailable')
  selection.removeAllRanges()
  selection.addRange(range)
  fireEvent.mouseUp(paragraph)
}

describe('LessonReader in a DOM', () => {
  it('opens a catalog row, renders notes and switches to the Radix code tab', async () => {
    const snapshot = await renderOpenedLesson()
    expect(screen.getByRole('tab', { name: t('view.readme') }).getAttribute('aria-selected')).toBe('true')
    expect(screen.getAllByText('本课目标').length).toBeGreaterThan(0)

    activateTab(t('view.code'))
    expect(await screen.findByText(snapshot.courses[0]?.lessons[0]?.code[0]?.name ?? '')).toBeTruthy()
    expect(screen.getByRole('button', { name: t('ask.wholeFile') })).toBeTruthy()
  })

  it('drags the floating robot icon and the open tutor bubble with the mouse', async () => {
    await renderOpenedLesson(); const robot = screen.getByRole('button', { name: t('ai.toggle') }); const x0 = robot.style.left; const y0 = robot.style.top
    fireEvent.mouseDown(robot, { button: 0, clientX: 800, clientY: 700 }); fireEvent.mouseMove(window, { clientX: 600, clientY: 500 }); fireEvent.mouseUp(window)
    expect({ x: robot.style.left, y: robot.style.top }).not.toEqual({ x: x0, y: y0 })
    await new Promise(resolve => setTimeout(resolve, 10)); fireEvent.click(robot); const dialog = await screen.findByRole('dialog', { name: t('ai.title') }); const head = dialog.querySelector('.lr-tutorHead') as HTMLElement
    const left0 = dialog.style.left; const top0 = dialog.style.top
    fireEvent.mouseDown(head, { button: 0, clientX: 700, clientY: 300 }); fireEvent.mouseMove(window, { clientX: 500, clientY: 400 }); fireEvent.mouseUp(window)
    expect({ left: dialog.style.left, top: dialog.style.top }).not.toEqual({ left: left0, top: top0 }); expect(dialog.style.transform).toBe('')
    fireEvent.click(screen.getByRole('button', { name: t('ai.close') })); expect(screen.queryByRole('dialog', { name: t('ai.title') })).toBeNull()
  })

  it('mounts only the recent tutor transcript tail and loads history in batches on demand', async () => {
    const nodes: ChatNode[] = []
    for (let i = 0; i < 6; i += 1) {
      nodes.push({ kind: 'user', seq: i * 2 + 1, content: [{ type: 'text', text: `${TUTOR_MARKER}\n【历史】\n第 ${i + 1} 个问题` }] })
      nodes.push({ kind: 'assistant', seq: i * 2 + 2, blocks: [{ kind: 'text', text: `第 ${i + 1} 个回答` }] })
    }
    const chat: ChatSnapshot = { legacy: { nodes, partial: null } }
    const useChat: SnapshotHook<ChatSnapshot> = selector => selector(chat)
    await renderOpenedLesson({ useChat })
    fireEvent.click(screen.getByRole('button', { name: t('ai.toggle') }))
    await screen.findByRole('dialog', { name: t('ai.title') })
    await waitFor(() => expect(document.querySelectorAll('.lr-tutorMsg')).toHaveLength(2))
    const loadEarlier = document.querySelector<HTMLButtonElement>('[data-tutor-load-earlier]')
    expect(loadEarlier?.textContent).toContain('还有 10 条')
    fireEvent.click(loadEarlier!)
    await waitFor(() => expect(document.querySelectorAll('.lr-tutorMsg')).toHaveLength(10))
    expect(document.querySelector('[data-tutor-load-earlier]')?.textContent).toContain('还有 2 条')
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-tutor-load-earlier]')!)
    await waitFor(() => expect(document.querySelectorAll('.lr-tutorMsg')).toHaveLength(12))
    expect(document.querySelector('[data-tutor-load-earlier]')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: t('ai.close') }))
    expect(screen.queryByRole('dialog', { name: t('ai.title') })).toBeNull()
  })

  it('keeps the latest replies visible when a shrunk long transcript falls behind the lazy start index', async () => {
    const nodes: ChatNode[] = []
    for (let i = 0; i < 6; i += 1) {
      nodes.push({ kind: 'user', seq: i * 2 + 1, content: [{ type: 'text', text: `${TUTOR_MARKER}\n【历史】\n旧问题 ${i + 1}` }] })
      nodes.push({ kind: 'assistant', seq: i * 2 + 2, blocks: [{ kind: 'text', text: `旧回答 ${i + 1}` }] })
    }
    let chat: ChatSnapshot = { legacy: { nodes, partial: null } }
    const listeners = new Set<() => void>()
    const emit = () => { for (const listener of listeners) listener() }
    const useChat: SnapshotHook<ChatSnapshot> = selector => selector(useSyncExternalStore(listener => {
      listeners.add(listener); return () => { listeners.delete(listener) }
    }, () => chat))
    await renderOpenedLesson({ useChat })
    fireEvent.click(screen.getByRole('button', { name: t('ai.toggle') }))
    await screen.findByRole('dialog', { name: t('ai.title') })
    await waitFor(() => expect(document.querySelectorAll('.lr-tutorMsg')).toHaveLength(2))
    expect(document.querySelector('.lr-tutor')?.textContent).toContain('旧问题 6')

    const nextNodes: ChatNode[] = []
    for (let i = 0; i < 4; i += 1) {
      nextNodes.push({ kind: 'user', seq: i * 2 + 1, content: [{ type: 'text', text: `${TUTOR_MARKER}\n【历史】\n收缩后问题 ${i + 1}` }] })
      nextNodes.push({ kind: 'assistant', seq: i * 2 + 2, blocks: [{ kind: 'text', text: `收缩后回答 ${i + 1}` }] })
    }
    nextNodes.push({ kind: 'user', seq: 101, content: [{ type: 'text', text: `${TUTOR_MARKER}\n【历史】\n新的问题` }] })
    nextNodes.push({ kind: 'assistant', seq: 102, blocks: [{ kind: 'text', text: '新的回答' }] })
    chat = { legacy: { nodes: nextNodes, partial: null } }
    emit()
    await waitFor(() => expect(document.querySelector('.lr-tutor')?.textContent).toContain('新的回答'))
    expect(document.querySelectorAll('.lr-tutorMsg')).toHaveLength(2)
    expect(document.querySelector('.lr-tutor')?.textContent).toContain('新的问题')
  })

  it('opens a content dialog for manual annotation and saves only after confirmation', async () => {
    resetDiagnosticsCache()
    localStorage.clear()
    const snapshot = await renderOpenedLesson({ diagnosticsProfile: 'profile-manual' })
    const lesson = snapshot.courses[0]!.lessons[0]!
    const paragraph = screen.getByText((_, element) => element?.tagName === 'P' && (element.textContent ?? '').includes('建立词表和形状为 (4, 3) 的向量矩阵 E'))
    selectParagraph(paragraph)
    fireEvent.click(await screen.findByRole('button', { name: t('ask.note'), hidden: true }))
    const dialog = await screen.findByRole('dialog', { name: '添加标注' })
    expect(localStorage.getItem(annotationStorageKey('profile-manual', lesson.courseId, lesson.id))).toBeNull()
    expect(document.querySelector('[data-personal-bubble]')).toBeNull()
    const textarea = within(dialog).getByRole('textbox', { name: '标注内容' }) as HTMLTextAreaElement
    fireEvent.change(textarea, { target: { value: '这是我手动填写的标记内容' } })
    fireEvent.click(within(dialog).getByRole('button', { name: '确定' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '添加标注' })).toBeNull())
    const saved = JSON.parse(localStorage.getItem(annotationStorageKey('profile-manual', lesson.courseId, lesson.id)) ?? '[]') as Array<Record<string, unknown>>
    expect(saved).toHaveLength(1)
    expect(saved[0]).toMatchObject({ author: 'user', answer: '这是我手动填写的标记内容', quote: paragraph.textContent })
  })

  it('opens the non-modal tutor dialog and closes it again', async () => {
    await renderOpenedLesson()
    fireEvent.click(screen.getByRole('button', { name: t('ai.toggle') }))
    const dialog = await screen.findByRole('dialog', { name: t('ai.title') })
    expect(dialog).toBeTruthy()
    expect(screen.getByRole('separator', { name: t('ai.resize') })).toBeTruthy()
    fireEvent.pointerDown(document.body); fireEvent.mouseDown(document.body); expect(screen.getByRole('dialog', { name: t('ai.title') })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: t('ai.maximize') })); expect(screen.getByRole('button', { name: t('ai.restoreSize') }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: t('ai.close') }))
    expect(screen.queryByRole('dialog', { name: t('ai.title') })).toBeNull()
  })

  it('shows the floating robot by default, expands a non-modal bubble and returns focus to the robot on close', async () => {
    await renderOpenedLesson()
    const robot = document.querySelector('.lr-tutorRobot') as HTMLButtonElement
    expect(robot).toBeTruthy()
    expect(robot.getAttribute('aria-label')).toBe(t('ai.toggle'))
    expect(robot.getAttribute('aria-pressed')).toBe('false')
    expect(document.querySelector('[data-lr-tutor-robot]')).toBe(robot)
    expect(document.querySelector('.lr-tutor')).toBeNull()
    fireEvent.click(robot)
    const dialog = await screen.findByRole('dialog', { name: t('ai.title') })
    expect(dialog.className).toContain('lr-tutorBubble')
    expect(dialog.getAttribute('data-direction')).toBeTruthy()
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('textbox', { name: t('ai.inputLabel') })))
    fireEvent.keyDown(dialog, { key: 'Escape' })
    await waitFor(() => expect(document.querySelector('.lr-tutor')).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(robot))
  })

  it('renders a streaming answer with unfinished code as safe Markdown without raw fences', async () => {
    const partial = '推导代码：\n\n```python\nimport sympy as sp\nprint(sp.diff(x**2, x))'
    const chat: ChatSnapshot = { legacy: { nodes: [{ kind: 'user', seq: 1, content: [{ type: 'text', text: TUTOR_MARKER + '\n【第 1 课】\n问题' }] }], partial: { blocks: [{ kind: 'text', text: partial }] } } }
    const useChat: SnapshotHook<ChatSnapshot> = selector => selector(chat)
    await renderOpenedLesson({ useChat })
    fireEvent.click(screen.getByRole('button', { name: t('ai.toggle') }))
    const streaming = await waitFor(() => {
      const node = document.querySelector('.lr-tutorStreaming')
      if (node === null) throw new Error('streaming node missing')
      return node
    })
    expect(streaming.querySelector('.lr-codeBlock')).toBeTruthy()
    expect(streaming.textContent).toContain('sympy')
    expect(streaming.textContent).not.toContain('```python')
  })

  it('switches to split view without losing the file tabs', async () => {
    await renderOpenedLesson()
    activateTab(t('view.split'))
    expect(await screen.findByRole('separator', { name: t('split.label') })).toBeTruthy()
    expect(screen.getByRole('tablist', { name: t('code.selectFile') })).toBeTruthy()
  })

  it('turns a text selection into a quoted question in the current DSH input', async () => {
    const snapshot: InputSnapshot = { phase: 'plain', draft: '', attachmentIds: [] }
    const useInput: SnapshotHook<InputSnapshot> = selector => selector(snapshot)
    const inputActions = { insertQuote: vi.fn(() => true), submit: vi.fn() }
    await renderOpenedLesson({ useInput, inputActions })

    const paragraph = screen.getByText((_, element) => element?.tagName === 'P' && (element.textContent ?? '').includes('建立词表和形状为 (4, 3) 的向量矩阵 E'))
    const marks = new Map<string, Set<Range>>()
    const css = globalThis.CSS
    vi.stubGlobal('CSS', Object.assign(Object.create(css ?? null), { highlights: marks }))
    vi.stubGlobal('Highlight', class extends Set<Range> { constructor(r: Range) { super([r]) } })
    const range = document.createRange()
    range.selectNodeContents(paragraph)
    const selection = window.getSelection()
    if (selection === null) throw new Error('selection unavailable')
    selection.removeAllRanges()
    selection.addRange(range)
    const original = range.toString()
    fireEvent.mouseUp(paragraph)
    expect(selection.toString()).toBe(original)

    fireEvent.click(await screen.findByRole('button', { name: t('ask.label') }))
    expect(await screen.findByRole('dialog', { name: t('ai.title') })).toBeTruthy()
    expect(inputActions.insertQuote).not.toHaveBeenCalled(); expect(inputActions.submit).not.toHaveBeenCalled()
    const textarea = screen.getByRole('textbox', { name: t('ai.inputLabel') }) as HTMLTextAreaElement
    await waitFor(() => expect(document.activeElement).toBe(textarea))
    fireEvent.change(textarea, { target: { value: '我的总结问题' } })
    expect(paragraph.isConnected).toBe(true)
    expect([...(marks.get('lr-tutor-quote') ?? [])][0]?.toString()).toBe(original)
    fireEvent.click(screen.getByRole('button', { name: t('ai.removeQuote') }))
    expect(marks.has('lr-tutor-quote')).toBe(false)
    expect(textarea.value).toBe('我的总结问题')
    expect(screen.queryByRole('button', { name: t('ai.removeQuote') })).toBeNull()
    expect(inputActions.submit).not.toHaveBeenCalled()
  })

  it('clears the selection toolbar when clicking elsewhere collapses the native selection', async () => {
    await renderOpenedLesson()
    const paragraph = screen.getByText((_, element) => element?.tagName === 'P' && (element.textContent ?? '').includes('建立词表和形状为 (4, 3) 的向量矩阵 E'))
    const range = document.createRange(); range.selectNodeContents(paragraph)
    const selection = window.getSelection(); if (selection === null) throw new Error('selection unavailable')
    selection.removeAllRanges(); selection.addRange(range); fireEvent.mouseUp(paragraph)
    expect(await screen.findByRole('button', { name: t('ask.label') })).toBeTruthy()
    selection.removeAllRanges()
    document.dispatchEvent(new Event('selectionchange'))
    await waitFor(() => expect(screen.queryByRole('button', { name: t('ask.label') })).toBeNull())
  })

  it('does not flash the selection toolbar when mouseup fires before the selection collapse', async () => {
    await renderOpenedLesson()
    const paragraph = screen.getByText((_, element) => element?.tagName === 'P' && (element.textContent ?? '').includes('建立词表和形状为 (4, 3) 的向量矩阵 E'))
    const range = document.createRange(); range.selectNodeContents(paragraph)
    const selection = window.getSelection(); if (selection === null) throw new Error('selection unavailable')
    selection.removeAllRanges(); selection.addRange(range); fireEvent.mouseUp(paragraph)
    expect(await screen.findByRole('button', { name: t('ask.label') })).toBeTruthy()
    fireEvent.mouseDown(paragraph)
    await waitFor(() => expect(screen.queryByRole('button', { name: t('ask.label') })).toBeNull())
    // Worst-case browser order: mouseup before selectionchange. Do not revive the stale toolbar.
    fireEvent.mouseUp(paragraph)
    expect(screen.queryByRole('button', { name: t('ask.label') })).toBeNull()
    selection.removeAllRanges(); document.dispatchEvent(new Event('selectionchange'))
    await new Promise(resolve => window.setTimeout(resolve, 40))
    expect(screen.queryByRole('button', { name: t('ask.label') })).toBeNull()
  })

  it('sends a quick explain intent directly but still preserves the unsent tutor composer text', async () => {
    const snapshot: InputSnapshot = { phase: 'plain', draft: '', attachmentIds: [] }
    const useInput: SnapshotHook<InputSnapshot> = selector => selector(snapshot)
    const { actions: inputActions, useChat } = acknowledgingActions()
    await renderOpenedLesson({ useInput, inputActions, useChat })
    const paragraph = screen.getByText((_, element) => element?.tagName === 'P' && (element.textContent ?? '').includes('建立词表和形状为 (4, 3) 的向量矩阵 E'))
    const range = document.createRange(); range.selectNodeContents(paragraph); const selection = window.getSelection(); if (selection === null) throw new Error('selection unavailable'); selection.removeAllRanges(); selection.addRange(range); fireEvent.mouseUp(paragraph)
    fireEvent.click(await screen.findByRole('button', { name: t('ask.intent.explain') }))
    await waitFor(() => expect(inputActions.insertQuote).toHaveBeenCalledTimes(1))
    expect(inputActions.submit).toHaveBeenCalledTimes(1)
    const [prompt] = inputActions.insertQuote.mock.calls[0] as unknown as [string]
    expect(prompt).toContain(t('ask.intentPrompt.explain')); expect(prompt).toContain('建立词表和形状为 (4, 3) 的向量矩阵 E'); expect(prompt).toContain('50–150 个中文字'); expect(prompt).toContain('【引用定位元数据】')
  })

  it('keeps later follow-up text and a new citation when an earlier async session creation finally dispatches', async () => {
    const snapshot: InputSnapshot = { phase: 'plain', draft: '', attachmentIds: [] }
    const useInput: SnapshotHook<InputSnapshot> = selector => selector(snapshot)
    let resolveActions!: (actions: { insertQuote: (text: string, summary: unknown) => boolean; submit: () => void }) => void
    const pending = new Promise<{ insertQuote: (text: string, summary: unknown) => boolean; submit: () => void }>(resolve => { resolveActions = resolve })
    const requestTutorActions = vi.fn(() => pending); const { actions, useChat } = acknowledgingActions()
    await renderOpenedLesson({ useInput, requestTutorActions, useChat })
    fireEvent.click(screen.getByRole('button', { name: t('ai.toggle') }))
    const textarea = screen.getByRole('textbox', { name: t('ai.inputLabel') }) as HTMLTextAreaElement
    fireEvent.change(textarea, { target: { value: '第一次问题 A' } })
    fireEvent.click(screen.getByRole('button', { name: t('ai.send') }))
    await waitFor(() => expect(requestTutorActions).toHaveBeenCalledTimes(1))
    expect(textarea.value).toBe('第一次问题 A')
    fireEvent.change(textarea, { target: { value: '用户后来输入的追问 B' } })
    const paragraph = screen.getByText((_, element) => element?.tagName === 'P' && (element.textContent ?? '').includes('建立词表和形状为 (4, 3) 的向量矩阵 E'))
    const range = document.createRange(); range.selectNodeContents(paragraph); const selection = window.getSelection(); if (selection === null) throw new Error('selection unavailable'); selection.removeAllRanges(); selection.addRange(range); fireEvent.mouseUp(paragraph)
    fireEvent.click(await screen.findByRole('button', { name: t('ask.label') }))
    expect(screen.getByRole('button', { name: t('ai.removeQuote') })).toBeTruthy()
    resolveActions(actions)
    await waitFor(() => expect(actions.submit).toHaveBeenCalledTimes(1))
    expect(actions.insertQuote).toHaveBeenCalledTimes(1)
    expect((actions.insertQuote.mock.calls[0] as unknown as [string])[0]).toContain('第一次问题 A')
    expect(textarea.value).toBe('用户后来输入的追问 B')
    expect(screen.getByRole('button', { name: t('ai.removeQuote') })).toBeTruthy()
  })

  it('does not claim success or clear the draft when submit returns but no native tutor message appears', async () => {
    const snapshot: InputSnapshot = { phase: 'plain', draft: '', attachmentIds: [] }; const useInput: SnapshotHook<InputSnapshot> = selector => selector(snapshot); const inputActions = { insertQuote: vi.fn(() => true), submit: vi.fn() }
    await renderOpenedLesson({ useInput, inputActions }); fireEvent.click(screen.getByRole('button', { name: t('ai.toggle') })); const textarea = screen.getByRole('textbox', { name: t('ai.inputLabel') }) as HTMLTextAreaElement; fireEvent.change(textarea, { target: { value: '没有回执的问题' } }); fireEvent.click(screen.getByRole('button', { name: t('ai.send') }))
    await waitFor(() => expect(inputActions.submit).toHaveBeenCalledTimes(1), { timeout: 1000 }); expect(await screen.findByText(t('ask.unconfirmed'), {}, { timeout: 6000 })).toBeTruthy(); expect(textarea.value).toBe('没有回执的问题'); expect(inputActions.submit).toHaveBeenCalledTimes(1); expect(screen.queryByText(t('ask.sent'))).toBeNull()
  })

  it('sends a staged lesson-one quote with lesson-one context even after locating a historical lesson-two answer', async () => {
    const snapshot = await readLibrary(fixture)
    const first = snapshot.courses[0]!.lessons[0]!; const second = snapshot.courses[0]!.lessons[1]!
    const ref: TutorReference = { courseId: second.courseId, lessonId: second.id, source: 'readme', headingId: '', fileId: null, fileIndex: null, lineStart: 1, lineEnd: 1, selectionText: '第二课历史材料' }
    const { actions: inputActions, useChat } = acknowledgingActions([
      { kind: 'user', seq: 1, content: [{ type: 'text', text: TUTOR_MARKER + '\n【历史】\n第二课历史材料\n\n当时的问题\n' + TUTOR_REFERENCE_PREFIX + encodeURIComponent(JSON.stringify(ref)) }] },
      { kind: 'assistant', seq: 2, blocks: [{ kind: 'text', text: '第二课的历史回答' }] },
    ])
    await renderOpenedLesson({ useChat, inputActions })
    const paragraph = screen.getByText((_, element) => element?.tagName === 'P' && (element.textContent ?? '').includes('建立词表和形状为 (4, 3) 的向量矩阵 E'))
    const range = document.createRange(); range.selectNodeContents(paragraph); const selection = window.getSelection(); if (selection === null) throw new Error('selection unavailable'); selection.removeAllRanges(); selection.addRange(range); fireEvent.mouseUp(paragraph)
    fireEvent.click(await screen.findByRole('button', { name: t('ask.label') }))
    expect(screen.queryByText(t('ai.refContent'))).toBeNull(); expect(screen.getByText('第二课历史材料')).toBeTruthy(); expect(document.querySelector('.lr-tutor')?.textContent).not.toContain('【本次问题】'); expect(document.querySelector('.lr-tutor')?.textContent).not.toContain('【局部上下文】')
    const textarea = screen.getByRole('textbox', { name: t('ai.inputLabel') }) as HTMLTextAreaElement
    fireEvent.change(textarea, { target: { value: '这个第一课引用的问题不能绑到第二课' } })
    fireEvent.click(screen.getByRole('button', { name: t('ai.locate') }))
    await screen.findByRole('heading', { name: second.title, level: 1 })
    expect(textarea.value).toBe('这个第一课引用的问题不能绑到第二课')
    expect(screen.getByRole('button', { name: t('ai.removeQuote') })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: t('ai.send') }))
    await waitFor(() => expect(inputActions.submit).toHaveBeenCalledTimes(1))
    const [prompt, summary] = inputActions.insertQuote.mock.calls[0] as unknown as [string, { title: string }]
    expect(summary.title).toBe(first.title)
    expect(prompt).toContain('当前课：第 ' + first.number + ' 课 · ' + first.title)
    expect(prompt).not.toContain('当前课：第 ' + second.number + ' 课 · ' + second.title)
    const encoded = /【引用定位元数据】([^\n]+)/.exec(prompt)?.[1]
    const sent = JSON.parse(decodeURIComponent(encoded ?? '')) as TutorReference
    expect(sent).toMatchObject({ courseId: first.courseId, lessonId: first.id, source: 'readme', selectionText: paragraph.textContent?.trim() })
    await waitFor(() => expect(textarea.value).toBe('')); await waitFor(() => expect(screen.queryByRole('button', { name: t('ai.removeQuote') })).toBeNull())
  })

  it('shows the library home with course goal, lesson count and the legacy import entry', async () => {
    const snapshot = await readLibrary(fixture)
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => snapshot,
    })))
    render(<LessonReader t={t} />)
    expect(await screen.findByRole('button', { name: t('library.openCourse', { title: '用 NumPy 理解 Embedding 查表' }) })).toBeTruthy()
    expect(screen.getByText('实现向量查表并解释输出形状')).toBeTruthy()
    expect(screen.getByText(t('catalog.lessonCount', { count: 3 }))).toBeTruthy()
    expect(screen.getByRole('button', { name: t('import.action') })).toBeTruthy()
  })

  it('previews the legacy import and reloads the library after confirmation', async () => {
    const snapshot = await readLibrary(fixture)
    const legacyFixture = resolve(process.cwd(), 'tests/fixtures/sample-course')
    const previewResult = await previewLegacyImport(legacyFixture, fixture)
    if (!previewResult.available) throw new Error('preview fixture missing')
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/import/preview')) {
        return { ok: true, status: 200, json: async () => previewResult } as Response
      }
      if (url.includes('/import') && init?.method === 'POST') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ imported: { courseId: 'sample-course', title: 'sample-course' }, library: snapshot }),
        } as Response
      }
      return { ok: true, status: 200, json: async () => snapshot } as Response
    })
    vi.stubGlobal('fetch', fetchMock)
    render(<LessonReader t={t} />)
    await screen.findByRole('button', { name: t('library.openCourse', { title: '用 NumPy 理解 Embedding 查表' }) })

    fireEvent.click(screen.getByRole('button', { name: t('import.action') }))
    expect(await screen.findByText(t('import.title'))).toBeTruthy()
    expect(screen.getByText(t('import.counts', { lessons: 3, code: 2 }))).toBeTruthy()
    expect(await screen.findByText('第 1 课｜你好，学习教程')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: t('import.confirm') }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/dsh-learning-tutor/import'),
      expect.objectContaining({ method: 'POST' }),
    ))
    await waitFor(() => expect(screen.queryByText(t('import.title'))).toBeNull())
  })

  it('hides code and split tabs for a notes-only lesson', async () => {
    const snapshot = await readLibrary(fixture)
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => snapshot,
    })))
    render(<LessonReader t={t} />)
    const lesson = snapshot.courses[0]?.lessons[2]
    if (lesson === undefined) throw new Error('notes-only lesson missing')
    const expand = await screen.findAllByRole('button', { name: new RegExp('^' + t('library.showLessons')) })
    for (const button of expand) fireEvent.click(button)
    const row = await screen.findByRole('button', {
      name: t('catalog.open', { number: lesson.number, title: lesson.title }),
    })
    fireEvent.click(row)
    await screen.findByRole('heading', { name: lesson.title, level: 1 })
    expect(screen.queryByRole('tab', { name: t('view.code') })).toBeNull()
    expect(screen.queryByRole('tab', { name: t('view.split') })).toBeNull()
    expect(screen.getByRole('tab', { name: t('view.readme') })).toBeTruthy()
  })
  it('scrolls to and visibly pulses the located source after switching lessons', async () => {
    const snapshot = await readLibrary(fixture)
    const second = snapshot.courses[0]!.lessons[1]!
    const heading = collectHeadings(second.readme, 'lr-h').find(item => item.text.includes('步骤 1'))
    if (heading === undefined) throw new Error('fixture heading missing')
    const selection = 'E[ids] 会按 ids 的顺序依次取出多行，重复的 ID 会取出同一行。'
    const ref: TutorReference = { courseId: second.courseId, lessonId: second.id, source: 'readme', headingId: heading.id, fileId: null, fileIndex: null, lineStart: null, lineEnd: null, selectionText: selection }
    const { actions: inputActions, useChat } = acknowledgingActions([
      { kind: 'user', seq: 1, content: [{ type: 'text', text: TUTOR_MARKER + '\n【历史】\n' + selection + '\n\n当时的问题\n' + TUTOR_REFERENCE_PREFIX + encodeURIComponent(JSON.stringify(ref)) }] },
      { kind: 'assistant', seq: 2, blocks: [{ kind: 'text', text: '第二课的回答' }] },
    ])
    const marks = new Map<string, Set<Range>>()
    const css = globalThis.CSS
    vi.stubGlobal('CSS', Object.assign(Object.create(css ?? null), { highlights: marks }))
    vi.stubGlobal('Highlight', class extends Set<Range> { constructor(r: Range) { super([r]) } })
    await renderOpenedLesson({ useChat, inputActions })
    fireEvent.click(screen.getByRole('button', { name: t('ai.toggle') }))
    fireEvent.click(await screen.findByRole('button', { name: t('ai.locate') }))
    await screen.findByRole('heading', { name: second.title, level: 1 })
    await waitFor(() => expect([...(marks.get('lr-tutor-locate') ?? [])][0]?.toString()).toBe(selection))
    expect(document.querySelector('.lr-locateFlash')).toBeNull()
  })

  it('highlights only the quoted code substring after locating, not the entire code block', async () => {
    const snapshot = await readLibrary(fixture)
    const second = snapshot.courses[0]!.lessons[1]!
    const heading = collectHeadings(second.readme, 'lr-h').find(item => item.text.includes('步骤 1'))
    if (heading === undefined) throw new Error('fixture heading missing')
    const selection = 'return E[ids]'
    const ref: TutorReference = { courseId: second.courseId, lessonId: second.id, source: 'readme', headingId: heading.id, fileId: null, fileIndex: null, lineStart: null, lineEnd: null, selectionText: selection }
    const { actions: inputActions, useChat } = acknowledgingActions([
      { kind: 'user', seq: 1, content: [{ type: 'text', text: TUTOR_MARKER + '\n【历史】\n' + selection + '\n\n当时的问题\n' + TUTOR_REFERENCE_PREFIX + encodeURIComponent(JSON.stringify(ref)) }] },
      { kind: 'assistant', seq: 2, blocks: [{ kind: 'text', text: '第二课的回答' }] },
    ])
    const marks = new Map<string, Set<Range>>()
    const css = globalThis.CSS
    vi.stubGlobal('CSS', Object.assign(Object.create(css ?? null), { highlights: marks }))
    vi.stubGlobal('Highlight', class extends Set<Range> { constructor(r: Range) { super([r]) } })
    await renderOpenedLesson({ useChat, inputActions })
    fireEvent.click(screen.getByRole('button', { name: t('ai.toggle') }))
    fireEvent.click(await screen.findByRole('button', { name: t('ai.locate') }))
    await screen.findByRole('heading', { name: second.title, level: 1 })
    await waitFor(() => expect([...(marks.get('lr-tutor-locate') ?? [])][0]?.toString()).toBe(selection))
    expect(document.querySelector('.lr-locateFlash')).toBeNull()
  })

  it('shows the delivered stop control only when a dedicated tutor turn is streaming and calls the optional stop', async () => {
    const onStop = vi.fn()
    const chat: ChatSnapshot = { legacy: { nodes: [{ kind: 'user', seq: 1, content: [{ type: 'text', text: TUTOR_MARKER + '\n【第 1 课】\n问题' }] }], partial: { blocks: [{ kind: 'text', text: '正在生成' }] } } }
    const useChat: SnapshotHook<ChatSnapshot> = selector => selector(chat)
    await renderOpenedLesson({ useChat, tutorStop: onStop })
    fireEvent.click(screen.getByRole('button', { name: t('ai.toggle') }))
    fireEvent.click(await screen.findByRole('button', { name: t('draft.stop') }))
    expect(onStop).toHaveBeenCalledTimes(1)
  })

  it('does not send a tutor question on Enter while an IME composition is active', async () => {
    const snapshot: InputSnapshot = { phase: 'plain', draft: '', attachmentIds: [] }
    const useInput: SnapshotHook<InputSnapshot> = selector => selector(snapshot)
    const inputActions = { insertQuote: vi.fn(() => true), submit: vi.fn() }
    await renderOpenedLesson({ useInput, inputActions })
    fireEvent.click(screen.getByRole('button', { name: t('ai.toggle') }))
    const box = await screen.findByRole('textbox', { name: t('ai.inputLabel') })
    fireEvent.change(box, { target: { value: 'nihao' } })
    fireEvent.compositionStart(box)
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(inputActions.insertQuote).not.toHaveBeenCalled()
    fireEvent.compositionEnd(box)
    fireEvent.keyDown(box, { key: 'Enter' })
    await waitFor(() => expect(inputActions.insertQuote).toHaveBeenCalledTimes(1))
  })

  it('keeps the draft and retries the exact question in the same instance after insertQuote returns false', async () => {
    const snapshot: InputSnapshot = { phase: 'plain', draft: '', attachmentIds: [] }
    const useInput: SnapshotHook<InputSnapshot> = selector => selector(snapshot)
    const { actions, useChat } = acknowledgingActions()
    actions.insertQuote.mockReturnValueOnce(false)
    await renderOpenedLesson({ useInput, inputActions: actions, useChat })
    fireEvent.click(screen.getByRole('button', { name: t('ai.toggle') }))
    const textarea = await screen.findByRole('textbox', { name: t('ai.inputLabel') }) as HTMLTextAreaElement
    fireEvent.change(textarea, { target: { value: '插入失败的问题' } })
    fireEvent.click(screen.getByRole('button', { name: t('ai.send') }))
    expect(await screen.findByText(t('ask.failed'))).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toContain(t('ask.failed'))
    expect(textarea.value).toBe('插入失败的问题')
    expect(actions.insertQuote).toHaveBeenCalledTimes(1)
    expect(actions.submit).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: t('ai.retrySame') }))
    await waitFor(() => expect(actions.submit).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(textarea.value).toBe(''))
    await waitFor(() => expect(screen.queryByText(t('ask.failed'))).toBeNull())
    expect(actions.insertQuote).toHaveBeenCalledTimes(2)
    expect(actions.insertQuote.mock.calls[1]?.[0]).toBe(actions.insertQuote.mock.calls[0]?.[0])
  })

  it('clears a retryable insert error when the composer draft is edited', async () => {
    const snapshot: InputSnapshot = { phase: 'plain', draft: '', attachmentIds: [] }
    const useInput: SnapshotHook<InputSnapshot> = selector => selector(snapshot)
    const { actions, useChat } = acknowledgingActions()
    actions.insertQuote.mockReturnValueOnce(false)
    await renderOpenedLesson({ useInput, inputActions: actions, useChat })
    fireEvent.click(screen.getByRole('button', { name: t('ai.toggle') }))
    const textarea = await screen.findByRole('textbox', { name: t('ai.inputLabel') }) as HTMLTextAreaElement
    fireEvent.change(textarea, { target: { value: '插入失败的问题' } })
    fireEvent.click(screen.getByRole('button', { name: t('ai.send') }))
    expect(await screen.findByText(t('ask.failed'))).toBeTruthy()
    expect(textarea.value).toBe('插入失败的问题')

    fireEvent.change(textarea, { target: { value: '改过的问题' } })
    await waitFor(() => expect(screen.queryByText(t('ask.failed'))).toBeNull())
    expect(textarea.value).toBe('改过的问题')
  })

  it('keeps the draft and retries the exact question in the same instance when submit throws', async () => {
    const snapshot: InputSnapshot = { phase: 'plain', draft: '', attachmentIds: [] }
    const useInput: SnapshotHook<InputSnapshot> = selector => selector(snapshot)
    const { actions, useChat } = acknowledgingActions()
    const denied = new Error('submit denied')
    actions.submit.mockImplementationOnce(() => { throw denied })
    await renderOpenedLesson({ useInput, inputActions: actions, useChat })
    fireEvent.click(screen.getByRole('button', { name: t('ai.toggle') }))
    const textarea = await screen.findByRole('textbox', { name: t('ai.inputLabel') }) as HTMLTextAreaElement
    fireEvent.change(textarea, { target: { value: '提交失败的问题' } })
    fireEvent.click(screen.getByRole('button', { name: t('ai.send') }))
    expect(await screen.findByText(t('ask.submitFailed', { message: 'submit denied' }))).toBeTruthy()
    expect(textarea.value).toBe('提交失败的问题')
    expect(actions.submit).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: t('ai.retrySame') }))
    await waitFor(() => expect(actions.submit).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(textarea.value).toBe(''))
    await waitFor(() => expect(screen.queryByText(t('ask.submitFailed', { message: 'submit denied' }))).toBeNull())
    expect(actions.insertQuote).toHaveBeenCalledTimes(2)
    expect(actions.insertQuote.mock.calls[1]?.[0]).toBe(actions.insertQuote.mock.calls[0]?.[0])
  })

  it('tracks an unconfirmed send, blocks reopen and quick-intent duplicates, and preserves a new draft on late receipt', async () => {
    const snapshot: InputSnapshot = { phase: 'plain', draft: '', attachmentIds: [] }
    const useInput: SnapshotHook<InputSnapshot> = selector => selector(snapshot)
    const { actions, useChat, appendUser, lastPrompt } = acknowledgingActions()
    actions.submit.mockImplementation(() => { /* receipt arrives later */ })
    await renderOpenedLesson({ useInput, inputActions: actions, useChat })
    fireEvent.click(screen.getByRole('button', { name: t('ai.toggle') }))
    const textarea = await screen.findByRole('textbox', { name: t('ai.inputLabel') }) as HTMLTextAreaElement
    fireEvent.change(textarea, { target: { value: '超时的问题' } })
    fireEvent.click(screen.getByRole('button', { name: t('ai.send') }))
    await waitFor(() => expect(actions.submit).toHaveBeenCalledTimes(1), { timeout: 1000 })
    expect(await screen.findByText(t('ask.unconfirmed'), {}, { timeout: 6000 })).toBeTruthy()
    expect(textarea.value).toBe('超时的问题')
    expect((screen.getByRole('button', { name: t('ai.send') }) as HTMLButtonElement).disabled).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: t('ai.close') }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: t('ai.title') })).toBeNull())
    fireEvent.click(screen.getByRole('button', { name: t('ai.toggle') }))
    expect(await screen.findByText(t('ask.unconfirmed'))).toBeTruthy()
    expect(actions.submit).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: t('ai.close') }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: t('ai.title') })).toBeNull())
    const paragraph = screen.getByText((_, element) => element?.tagName === 'P' && (element.textContent ?? '').includes('建立词表和形状为 (4, 3) 的向量矩阵 E'))
    selectParagraph(paragraph)
    fireEvent.click(await screen.findByRole('button', { name: t('ask.intent.explain') }))
    expect(await screen.findByText(t('ask.unconfirmed'))).toBeTruthy()
    expect(actions.insertQuote).toHaveBeenCalledTimes(1)
    expect(actions.submit).toHaveBeenCalledTimes(1)

    const box = screen.getByRole('textbox', { name: t('ai.inputLabel') }) as HTMLTextAreaElement
    fireEvent.change(box, { target: { value: '新的草稿' } })
    expect(box.value).toBe('新的草稿')
    appendUser(lastPrompt())
    await waitFor(() => expect(screen.queryByText(t('ask.unconfirmed'))).toBeNull(), { timeout: 2000 })
    expect((screen.getByRole('textbox', { name: t('ai.inputLabel') }) as HTMLTextAreaElement).value).toBe('新的草稿')
    expect(actions.insertQuote).toHaveBeenCalledTimes(1)
    expect(actions.submit).toHaveBeenCalledTimes(1)
  }, 15000)

  it('offers a bounded unlock path for a stuck pending send without losing the draft', async () => {
    vi.stubGlobal('__DSH_TUTOR_RECEIPT_TIMEOUT_MS__', 20)
    vi.stubGlobal('__DSH_TUTOR_PENDING_RECOVERY_MS__', 20)
    const snapshot: InputSnapshot = { phase: 'plain', draft: '', attachmentIds: [] }
    const useInput: SnapshotHook<InputSnapshot> = selector => selector(snapshot)
    const { actions, useChat } = acknowledgingActions()
    actions.submit.mockImplementation(() => { /* keep pending */ })
    await renderOpenedLesson({ useInput, inputActions: actions, useChat })
    fireEvent.click(screen.getByRole('button', { name: t('ai.toggle') }))
    const textarea = await screen.findByRole('textbox', { name: t('ai.inputLabel') }) as HTMLTextAreaElement
    fireEvent.change(textarea, { target: { value: '待恢复的问题' } })
    fireEvent.click(screen.getByRole('button', { name: t('ai.send') }))
    expect(await screen.findByText(t('ask.unconfirmedStale'), {}, { timeout: 2000 })).toBeTruthy()
    expect(textarea.value).toBe('待恢复的问题')
    fireEvent.click(screen.getByRole('button', { name: t('ai.releasePending') }))
    await waitFor(() => expect(screen.queryByText(t('ask.unconfirmedStale'))).toBeNull())
    const send = screen.getByRole('button', { name: t('ai.send') }) as HTMLButtonElement
    expect(send.disabled).toBe(false)
    expect((screen.getByRole('textbox', { name: t('ai.inputLabel') }) as HTMLTextAreaElement).value).toBe('待恢复的问题')
    fireEvent.click(send)
    await waitFor(() => expect(actions.submit).toHaveBeenCalledTimes(2))
  })

  it('shows a persistent stop failure and lets the user stop again', async () => {
    const stop = vi.fn<() => Promise<TutorStopResult>>()
      .mockResolvedValueOnce({ ok: false, error: { message: 'cancel denied' } })
      .mockResolvedValueOnce({ ok: true })
    const chat: ChatSnapshot = { legacy: { nodes: [{ kind: 'user', seq: 1, content: [{ type: 'text', text: TUTOR_MARKER + '\n【第 1 课】\n问题' }] }], partial: { blocks: [{ kind: 'text', text: '正在生成' }] } } }
    const useChat: SnapshotHook<ChatSnapshot> = selector => selector(chat)
    await renderOpenedLesson({ useChat, tutorStop: stop })
    fireEvent.click(screen.getByRole('button', { name: t('ai.toggle') }))
    fireEvent.click(await screen.findByRole('button', { name: t('draft.stop') }))
    expect(await screen.findByText(t('ai.stopFailed', { message: 'cancel denied' }))).toBeTruthy()
    expect(stop).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: t('ai.retryStop') })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: t('ai.retryStop') }))
    await waitFor(() => expect(stop).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(screen.queryByText(t('ai.stopFailed', { message: 'cancel denied' }))).toBeNull())
  })

  it('shows a persistent stop failure when cancel throws', async () => {
    const stop = vi.fn<() => Promise<TutorStopResult>>()
      .mockRejectedValueOnce(new Error('cancel exploded'))
      .mockResolvedValueOnce({ ok: true })
    const chat: ChatSnapshot = { legacy: { nodes: [{ kind: 'user', seq: 1, content: [{ type: 'text', text: TUTOR_MARKER + '\n【第 1 课】\n问题' }] }], partial: { blocks: [{ kind: 'text', text: '正在生成' }] } } }
    const useChat: SnapshotHook<ChatSnapshot> = selector => selector(chat)
    await renderOpenedLesson({ useChat, tutorStop: stop })
    fireEvent.click(screen.getByRole('button', { name: t('ai.toggle') }))
    fireEvent.click(await screen.findByRole('button', { name: t('draft.stop') }))
    expect(await screen.findByText(t('ai.stopFailed', { message: 'cancel exploded' }))).toBeTruthy()
    expect(stop).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: t('ai.retryStop') }))
    await waitFor(() => expect(stop).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(screen.queryByText(t('ai.stopFailed', { message: 'cancel exploded' }))).toBeNull())
  })

  it('keeps a pending send scoped to its course and does not clear another course draft', async () => {
    vi.stubGlobal('__DSH_TUTOR_RECEIPT_TIMEOUT_MS__', 30)
    const base = await readLibrary(fixture)
    const original = base.courses[0]!
    const second = {
      ...original,
      id: 'other-course',
      title: '另一门课程',
      goal: '理解另一个主题',
      lessons: original.lessons.map((lesson, index) => index === 0
        ? { ...lesson, id: 'other-first', key: 'other-course/other-first', courseId: 'other-course', title: '另一门课的第一节', readme: lesson.readme.replace(/^# .*$/m, '# 另一门课的第一节') }
        : { ...lesson, key: 'other-course/' + lesson.id, courseId: 'other-course' }),
    }
    const snapshot = { ...base, courses: [original, second] }
    let activeChat: ChatSnapshot = { legacy: { nodes: [], partial: null } }
    const chatListeners = new Set<() => void>()
    const emitChat = () => { for (const listener of chatListeners) listener() }
    const useChat: SnapshotHook<ChatSnapshot> = selector => selector(useSyncExternalStore(listener => { chatListeners.add(listener); return () => { chatListeners.delete(listener) } }, () => activeChat))
    const actions = { insertQuote: vi.fn((_text: string, _summary: unknown) => true), submit: vi.fn() }
    const inputSnapshot: InputSnapshot = { phase: 'plain', draft: '', attachmentIds: [] }
    const useInput: SnapshotHook<InputSnapshot> = selector => selector(inputSnapshot)
    await renderOpenedLesson({ snapshot, useChat, inputActions: actions, useInput })
    fireEvent.click(screen.getByRole('button', { name: t('ai.toggle') }))
    const firstBox = await screen.findByRole('textbox', { name: t('ai.inputLabel') }) as HTMLTextAreaElement
    fireEvent.change(firstBox, { target: { value: '课程A的待确认问题' } })
    fireEvent.click(screen.getByRole('button', { name: t('ai.send') }))
    expect(await screen.findByText(t('ask.unconfirmed'), {}, { timeout: 2000 })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: t('action.back'), hidden: true }))
    const expand = await screen.findAllByRole('button', { name: new RegExp('^' + t('library.showLessons')), hidden: true })
    for (const button of expand) fireEvent.click(button)
    const bFirst = second.lessons[0]!
    fireEvent.click(await screen.findByRole('button', { name: t('catalog.open', { number: bFirst.number, title: bFirst.title }), hidden: true }))
    await screen.findByRole('heading', { name: bFirst.title, level: 1 })
    activeChat = { legacy: { nodes: [], partial: null } }
    emitChat()
    const bBox = screen.getByRole('textbox', { name: t('ai.inputLabel'), hidden: true }) as HTMLTextAreaElement
    fireEvent.change(bBox, { target: { value: '课程B的新草稿' } })
    expect(bBox.value).toBe('课程B的新草稿')
    expect(screen.queryByText(t('ask.unconfirmed'))).toBeNull()

    activeChat = { legacy: { nodes: [{ kind: 'user', seq: 1, content: [{ type: 'text', text: TUTOR_MARKER + '\n【另一门】\n课程B的消息\n\n问题' }] }], partial: null } }
    emitChat()
    await new Promise(resolve => window.setTimeout(resolve, 350))
    expect((screen.getByRole('textbox', { name: t('ai.inputLabel'), hidden: true }) as HTMLTextAreaElement).value).toBe('课程B的新草稿')

    fireEvent.click(screen.getByRole('button', { name: t('action.back'), hidden: true }))
    const expandAgain = await screen.findAllByRole('button', { name: new RegExp('^' + t('library.showLessons')), hidden: true })
    for (const button of expandAgain) fireEvent.click(button)
    const aFirst = original.lessons[0]!
    activeChat = { legacy: { nodes: [], partial: null } }
    emitChat()
    fireEvent.click(await screen.findByRole('button', { name: t('catalog.open', { number: aFirst.number, title: aFirst.title }), hidden: true }))
    await screen.findByRole('heading', { name: aFirst.title, level: 1 })
    expect(await screen.findByText(t('ask.unconfirmed'), {}, { timeout: 2000 })).toBeTruthy()
    expect(actions.submit).toHaveBeenCalledTimes(1)
  }, 15000)

  it('distinguishes a late receipt from a released same-text resend and keeps the edited draft', async () => {
    vi.stubGlobal('__DSH_TUTOR_RECEIPT_TIMEOUT_MS__', 60)
    vi.stubGlobal('__DSH_TUTOR_PENDING_RECOVERY_MS__', 20)
    const snapshot: InputSnapshot = { phase: 'plain', draft: '', attachmentIds: [] }
    const useInput: SnapshotHook<InputSnapshot> = selector => selector(snapshot)
    const { actions, useChat, appendUser, lastPrompt } = acknowledgingActions()
    actions.submit.mockImplementation(() => {})
    await renderOpenedLesson({ useInput, inputActions: actions, useChat })
    fireEvent.click(screen.getByRole('button', { name: t('ai.toggle') }))
    const textarea = await screen.findByRole('textbox', { name: t('ai.inputLabel') }) as HTMLTextAreaElement
    fireEvent.change(textarea, { target: { value: '同一问题' } })
    fireEvent.click(screen.getByRole('button', { name: t('ai.send') }))
    await waitFor(() => expect(actions.submit).toHaveBeenCalledTimes(1))
    const firstPrompt = lastPrompt()
    fireEvent.click(await screen.findByRole('button', { name: t('ai.releasePending') }))
    await waitFor(() => expect(screen.queryByText(t('ask.unconfirmed'))).toBeNull())
    expect(textarea.value).toBe('同一问题')
    vi.stubGlobal('__DSH_TUTOR_PENDING_RECOVERY_MS__', 5000)
    fireEvent.click(screen.getByRole('button', { name: t('ai.send') }))
    await waitFor(() => expect(actions.submit).toHaveBeenCalledTimes(2))
    const secondPrompt = lastPrompt()
    expect(secondPrompt).not.toBe(firstPrompt)
    expect(secondPrompt).toContain('同一问题')
    expect(await screen.findByText(t('ask.unconfirmed'), {}, { timeout: 2000 })).toBeTruthy()
    appendUser(firstPrompt)
    await new Promise(resolve => window.setTimeout(resolve, 200))
    expect(screen.getByText(t('ask.unconfirmed'))).toBeTruthy()
    expect(textarea.value).toBe('同一问题')
    expect(actions.submit).toHaveBeenCalledTimes(2)
    fireEvent.change(textarea, { target: { value: '新的草稿' } })
    appendUser(secondPrompt)
    await waitFor(() => expect(screen.queryByText(t('ask.unconfirmed'))).toBeNull(), { timeout: 2000 })
    expect(textarea.value).toBe('新的草稿')
    const tutorText = document.querySelector('.lr-tutor')?.textContent ?? ''
    expect(tutorText).not.toContain('【助教请求标识】')
    expect(tutorText).toContain('同一问题')
    const requestId = /【助教请求标识】([^\s]+)/.exec(secondPrompt)?.[1] ?? 'never-a-request-id'
    expect(tutorText).not.toContain(requestId)
  }, 15000)

  it('ignores unrelated tutor-marked or ordinary messages during sending and pending confirmation', async () => {
    vi.stubGlobal('__DSH_TUTOR_RECEIPT_TIMEOUT_MS__', 80)
    const snapshot: InputSnapshot = { phase: 'plain', draft: '', attachmentIds: [] }
    const useInput: SnapshotHook<InputSnapshot> = selector => selector(snapshot)
    const { actions, useChat, appendUser, lastPrompt } = acknowledgingActions()
    actions.submit.mockImplementation(() => {})
    await renderOpenedLesson({ useInput, inputActions: actions, useChat })
    fireEvent.click(screen.getByRole('button', { name: t('ai.toggle') }))
    const textarea = await screen.findByRole('textbox', { name: t('ai.inputLabel') }) as HTMLTextAreaElement
    fireEvent.change(textarea, { target: { value: 'B-only' } })
    fireEvent.click(screen.getByRole('button', { name: t('ai.send') }))
    await waitFor(() => expect(actions.submit).toHaveBeenCalledTimes(1))
    const bPrompt = lastPrompt()
    appendUser(bPrompt.replaceAll('B-only', 'unrelated'))
    expect(await screen.findByText(t('ask.unconfirmed'), {}, { timeout: 2000 })).toBeTruthy()
    appendUser('ordinary')
    appendUser(`${TUTOR_MARKER}\n【其他】\n无关的问题`)
    await new Promise(resolve => window.setTimeout(resolve, 200))
    expect(screen.getByText(t('ask.unconfirmed'))).toBeTruthy()
    expect(textarea.value).toBe('B-only')
    expect(actions.submit).toHaveBeenCalledTimes(1)
  }, 10000)

  it('ignores existing history without this request identity', async () => {
    vi.stubGlobal('__DSH_TUTOR_RECEIPT_TIMEOUT_MS__', 60)
    const snapshot: InputSnapshot = { phase: 'plain', draft: '', attachmentIds: [] }
    const useInput: SnapshotHook<InputSnapshot> = selector => selector(snapshot)
    const { actions, useChat } = acknowledgingActions([
      { kind: 'user', seq: 1, content: [{ type: 'text', text: `${TUTOR_MARKER}\n【旧】\n旧问题` }] },
    ])
    actions.submit.mockImplementation(() => {})
    await renderOpenedLesson({ useInput, inputActions: actions, useChat })
    fireEvent.click(screen.getByRole('button', { name: t('ai.toggle') }))
    const textarea = await screen.findByRole('textbox', { name: t('ai.inputLabel') }) as HTMLTextAreaElement
    fireEvent.change(textarea, { target: { value: '新问题' } })
    fireEvent.click(screen.getByRole('button', { name: t('ai.send') }))
    await waitFor(() => expect(actions.submit).toHaveBeenCalledTimes(1))
    expect(await screen.findByText(t('ask.unconfirmed'), {}, { timeout: 2000 })).toBeTruthy()
    expect(textarea.value).toBe('新问题')
    expect(actions.submit).toHaveBeenCalledTimes(1)
  }, 10000)

  it('isolates shared pending state across different profiles', async () => {
    vi.stubGlobal('__DSH_TUTOR_RECEIPT_TIMEOUT_MS__', 50)
    const base = await readLibrary(fixture)
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => base,
    })))
    const inputSnapshot: InputSnapshot = { phase: 'plain', draft: '', attachmentIds: [] }
    const useInput: SnapshotHook<InputSnapshot> = selector => selector(inputSnapshot)
    const profileA = acknowledgingActions()
    const profileB = acknowledgingActions()
    profileA.actions.submit.mockImplementation(() => {})
    profileB.actions.submit.mockImplementation(() => {})
    const viewA = render(<LessonReader t={t} useChat={profileA.useChat} useInput={useInput} inputActions={profileA.actions} profileKey="profile-a" />)
    const viewB = render(<LessonReader t={t} useChat={profileB.useChat} useInput={useInput} inputActions={profileB.actions} profileKey="profile-b" />)
    const lesson = base.courses[0]!.lessons[0]!
    for (const container of [viewA.container, viewB.container]) {
      const ui = within(container)
      const expanders = await ui.findAllByRole('button', { name: new RegExp('^' + t('library.showLessons')) })
      for (const button of expanders) fireEvent.click(button)
      fireEvent.click(await ui.findByRole('button', { name: t('catalog.open', { number: lesson.number, title: lesson.title }) }))
      await ui.findByRole('heading', { name: lesson.title, level: 1 })
      fireEvent.click(ui.getByRole('button', { name: t('ai.toggle') }))
    }
    const uiA = within(viewA.container)
    const uiB = within(viewB.container)
    fireEvent.change(uiA.getByRole('textbox', { name: t('ai.inputLabel') }), { target: { value: 'A问题' } })
    fireEvent.click(uiA.getByRole('button', { name: t('ai.send') }))
    await waitFor(() => expect(profileA.actions.submit).toHaveBeenCalledTimes(1))
    expect(await uiA.findByText(t('ask.unconfirmed'), {}, { timeout: 2000 })).toBeTruthy()
    expect(uiB.queryByText(t('ask.unconfirmed'))).toBeNull()
    fireEvent.change(uiB.getByRole('textbox', { name: t('ai.inputLabel') }), { target: { value: 'B问题' } })
    fireEvent.click(uiB.getByRole('button', { name: t('ai.send') }))
    await waitFor(() => expect(profileB.actions.submit).toHaveBeenCalledTimes(1), { timeout: 2000 })
    expect(profileB.actions.insertQuote).toHaveBeenCalledTimes(1)
    profileA.appendUser(profileA.lastPrompt())
    await waitFor(() => expect(uiA.queryByText(t('ask.unconfirmed'))).toBeNull(), { timeout: 2000 })
    expect(await uiB.findByText(t('ask.unconfirmed'), {}, { timeout: 2000 })).toBeTruthy()
  }, 15000)

  it('confirms a host-wrapped receipt and displays only the student question without prompt framing', async () => {
    vi.stubGlobal('__DSH_TUTOR_RECEIPT_TIMEOUT_MS__', 60)
    const snapshot: InputSnapshot = { phase: 'plain', draft: '', attachmentIds: [] }
    const useInput: SnapshotHook<InputSnapshot> = selector => selector(snapshot)
    const { actions, useChat, appendUser, lastPrompt } = acknowledgingActions()
    actions.submit.mockImplementation(() => {})
    await renderOpenedLesson({ useInput, inputActions: actions, useChat })
    fireEvent.click(screen.getByRole('button', { name: t('ai.toggle') }))
    const textarea = await screen.findByRole('textbox', { name: t('ai.inputLabel') }) as HTMLTextAreaElement
    const question = '> x\n\n请解释【助教请求标识】ABC'
    fireEvent.change(textarea, { target: { value: question } })
    fireEvent.click(screen.getByRole('button', { name: t('ai.send') }))
    await waitFor(() => expect(actions.submit).toHaveBeenCalledTimes(1))
    const rawPrompt = lastPrompt()
    const wire = rawPrompt.split('\n').map(line => '> ' + line).join('\n')
    expect(await screen.findByText(t('ask.unconfirmed'), {}, { timeout: 2000 })).toBeTruthy()
    expect(textarea.value).toBe(question)
    const realId = extractTutorRequestId(rawPrompt) ?? 'never-a-request-id'
    appendUser(wire)
    await waitFor(() => expect(screen.queryByText(t('ask.unconfirmed'))).toBeNull(), { timeout: 2000 })
    expect(textarea.value).toBe('')
    const tutorText = document.querySelector('.lr-tutor')?.textContent ?? ''
    expect(tutorText).toContain('请解释【助教请求标识】ABC')
    expect(tutorText).not.toContain('【学习教程助教】')
    expect(tutorText).not.toContain('【本次问题】')
    expect(tutorText).not.toContain(realId)
  }, 10000)

  it('keeps a standalone marker line inside the student question when displaying a host-wrapped receipt', async () => {
    vi.stubGlobal('__DSH_TUTOR_RECEIPT_TIMEOUT_MS__', 60)
    const snapshot: InputSnapshot = { phase: 'plain', draft: '', attachmentIds: [] }
    const useInput: SnapshotHook<InputSnapshot> = selector => selector(snapshot)
    const { actions, useChat, appendUser, lastPrompt } = acknowledgingActions()
    actions.submit.mockImplementation(() => {})
    await renderOpenedLesson({ useInput, inputActions: actions, useChat })
    fireEvent.click(screen.getByRole('button', { name: t('ai.toggle') }))
    const textarea = await screen.findByRole('textbox', { name: t('ai.inputLabel') }) as HTMLTextAreaElement
    const question = '【本次问题】\n第一句\n\n【本次问题】\n> 学生自己的引用行\n\n最后一句'
    fireEvent.change(textarea, { target: { value: question } })
    fireEvent.click(screen.getByRole('button', { name: t('ai.send') }))
    await waitFor(() => expect(actions.submit).toHaveBeenCalledTimes(1))
    const rawPrompt = lastPrompt()
    const wire = rawPrompt.split('\n').map(line => '> ' + line).join('\n')
    expect(await screen.findByText(t('ask.unconfirmed'), {}, { timeout: 2000 })).toBeTruthy()
    appendUser(wire)
    await waitFor(() => expect(screen.queryByText(t('ask.unconfirmed'))).toBeNull(), { timeout: 2000 })
    expect(textarea.value).toBe('')
    const tutorText = document.querySelector('.lr-tutor')?.textContent ?? ''
    expect(document.querySelector('.lr-tutorQuestion')?.textContent).toBe(question)
    expect(tutorText).not.toContain('【学习教程助教】')
    expect(tutorText).not.toContain('【补充的局部上下文')
  }, 10000)

  it('renders inline previous/next navigation across chapters, jumps with scroll reset and syncs the TOC', async () => {
    const snapshot = await readLibrary(fixture)
    const base = snapshot.courses[0]!
    const chapterLessons = base.lessons.map((lesson, index) => ({
      ...lesson,
      title: (index < 2 ? '第一章｜' : '第二章｜') + lesson.title,
      readme: lesson.readme.replace(/^# .+$/m, '# ' + (index < 2 ? '第一章｜' : '第二章｜') + lesson.title),
    }))
    const extra = { ...chapterLessons[2]!, id: 'capstone', key: base.id + '/capstone', number: '04', title: '第三章｜综合应用', readme: chapterLessons[2]!.readme.replace(/^# .+$/m, '# 第三章｜综合应用'), dependsOn: [], deliverables: [], code: [] }
    const patched = { ...snapshot, courses: [{ ...base, lessons: [...chapterLessons, extra] }] }
    await renderOpenedLesson({ snapshot: patched })
    const first = chapterLessons[0]!, second = chapterLessons[1]!, third = chapterLessons[2]!, fourth = extra
    let nav = await screen.findByRole('navigation', { name: t('pager.label') })
    expect(document.querySelector('.lr-article')?.lastElementChild).toBe(nav)
    expect(within(nav).queryByRole('button', { name: t('pager.previousAria', { title: first.title }) })).toBeNull()
    expect(within(nav).queryByText(t('pager.previous'))).toBeNull()
    const nextFirst = within(nav).getByRole('button', { name: t('pager.nextAria', { title: second.title }) })
    expect(nextFirst.textContent).toContain('下一课')
    expect(nextFirst.textContent).toContain('→')
    expect(nextFirst.textContent).toContain(second.title)

    const originalRect = HTMLElement.prototype.getBoundingClientRect
    const rectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.hasAttribute('data-lr-heading')) {
        return { x: 0, y: 200, top: 200, left: 0, right: 200, bottom: 230, width: 200, height: 30, toJSON() { return this } } as DOMRect
      }
      return originalRect.call(this)
    })
    try {
      const scroller = document.querySelector('.lr-readerMain') as HTMLElement
      scroller.scrollTop = 420
      fireEvent.click(nextFirst)
      await screen.findByRole('heading', { name: second.title, level: 1 })
      await waitFor(() => expect(scroller.scrollTop).toBe(0))
      await waitFor(() => {
        const active = document.querySelector('.lr-tocLink[aria-current="location"]')
        const firstToc = document.querySelector('.lr-tocLink')
        expect(active).not.toBeNull()
        expect(active?.textContent).toBe(firstToc?.textContent)
      })
      nav = screen.getByRole('navigation', { name: t('pager.label') })
      expect(within(nav).getByRole('button', { name: t('pager.previousAria', { title: first.title }) }).textContent).toContain('←')
      expect(within(nav).getByRole('button', { name: t('pager.nextAria', { title: third.title }) })).toBeTruthy()
      fireEvent.click(within(nav).getByRole('button', { name: t('pager.nextAria', { title: third.title }) }))
      await screen.findByRole('heading', { name: third.title, level: 1 })
      nav = screen.getByRole('navigation', { name: t('pager.label') })
      expect(within(nav).getByRole('button', { name: t('pager.previousAria', { title: second.title }) })).toBeTruthy()
      expect(within(nav).getByRole('button', { name: t('pager.nextAria', { title: fourth.title }) })).toBeTruthy()
      fireEvent.click(within(nav).getByRole('button', { name: t('pager.nextAria', { title: fourth.title }) }))
      await screen.findByRole('heading', { name: fourth.title, level: 1 })
      nav = screen.getByRole('navigation', { name: t('pager.label') })
      expect(within(nav).getByRole('button', { name: t('pager.previousAria', { title: third.title }) })).toBeTruthy()
      expect(within(nav).queryByText(t('pager.next'))).toBeNull()
      expect(within(nav).queryByRole('button', { name: t('pager.nextAria', { title: third.title }) })).toBeNull()
      await waitFor(() => expect(scroller.scrollTop).toBe(0))
    } finally {
      rectSpy.mockRestore()
    }
  }, 15000)

  it('hides the whole pager row for a single-lesson course', async () => {
    const snapshot = await readLibrary(fixture)
    const base = snapshot.courses[0]!
    const single = { ...snapshot, courses: [{ ...base, lessons: [base.lessons[0]!] }] }
    await renderOpenedLesson({ snapshot: single })
    await screen.findByRole('heading', { name: base.lessons[0]!.title, level: 1 })
    expect(screen.queryByRole('navigation', { name: t('pager.label') })).toBeNull()
    expect(document.querySelector('[data-lr-lesson-pager]')).toBeNull()
  })

  it('never crosses course boundaries in either direction', async () => {
    const snapshot = await readLibrary(fixture)
    const base = snapshot.courses[0]!
    const secondCourse = {
      ...base,
      id: 'second-course',
      title: '第二门课程',
      lessons: [
        { ...base.lessons[0]!, id: 's1', key: 'second-course/s1', courseId: 'second-course', title: '第二门｜第一课', readme: base.lessons[0]!.readme.replace(/^# .+$/m, '# 第二门｜第一课'), number: '01', dependsOn: [] },
        { ...base.lessons[1]!, id: 's2', key: 'second-course/s2', courseId: 'second-course', title: '第二门｜第二课', readme: base.lessons[1]!.readme.replace(/^# .+$/m, '# 第二门｜第二课'), number: '02', dependsOn: ['s1'] },
      ],
    }
    await renderOpenedLesson({ snapshot: { ...snapshot, courses: [base, secondCourse] } })
    let nav = screen.getByRole('navigation', { name: t('pager.label') })
    fireEvent.click(within(nav).getByRole('button', { name: t('pager.nextAria', { title: base.lessons[1]!.title }) }))
    await screen.findByRole('heading', { name: base.lessons[1]!.title, level: 1 })
    nav = screen.getByRole('navigation', { name: t('pager.label') })
    fireEvent.click(within(nav).getByRole('button', { name: t('pager.nextAria', { title: base.lessons[2]!.title }) }))
    await screen.findByRole('heading', { name: base.lessons[2]!.title, level: 1 })
    nav = screen.getByRole('navigation', { name: t('pager.label') })
    expect(within(nav).queryByText(t('pager.next'))).toBeNull()
    expect(within(nav).queryByRole('button', { name: t('pager.nextAria', { title: '第二门｜第一课' }) })).toBeNull()
    expect(within(nav).getByRole('button', { name: t('pager.previousAria', { title: base.lessons[1]!.title }) })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: t('action.back') }))
    const expanders = await screen.findAllByRole('button', { name: new RegExp('^' + t('library.showLessons')) })
    for (const button of expanders) fireEvent.click(button)
    fireEvent.click(await screen.findByRole('button', { name: t('catalog.open', { number: '01', title: '第二门｜第一课' }) }))
    await screen.findByRole('heading', { name: '第二门｜第一课', level: 1 })
    nav = screen.getByRole('navigation', { name: t('pager.label') })
    expect(within(nav).queryByText(t('pager.previous'))).toBeNull()
    expect(within(nav).queryByRole('button', { name: t('pager.previousAria', { title: base.lessons[2]!.title }) })).toBeNull()
    expect(within(nav).getByRole('button', { name: t('pager.nextAria', { title: '第二门｜第二课' }) })).toBeTruthy()
  }, 15000)

  it('renders and works in split view using the same lesson switch', async () => {
    const snapshot = await readLibrary(fixture)
    await renderOpenedLesson({ snapshot })
    activateTab(t('view.split'))
    await screen.findByRole('separator', { name: t('split.label') })
    const nav = await screen.findByRole('navigation', { name: t('pager.label') })
    expect(document.querySelector('.lr-splitReader')?.contains(nav)).toBe(true)
    const second = snapshot.courses[0]!.lessons[1]!
    fireEvent.click(within(nav).getByRole('button', { name: t('pager.nextAria', { title: second.title }) }))
    await screen.findByRole('heading', { name: second.title, level: 1 })
    expect(await screen.findByRole('navigation', { name: t('pager.label') })).toBeTruthy()
  }, 15000)

  it('keeps the CSS highlight for a formula-containing multi-line quote after composer focus and clears it when stale', async () => {
    const snapshot = await readLibrary(fixture)
    const base = snapshot.courses[0]!
    const baseLesson = base.lessons[0]!
    const formulaReadme = [
      '# ' + baseLesson.title,
      '',
      '> 学习检查点：如果 $x$ 只是很小地变化，$f(x)$ 的变化量与 $x$ 的变化量之比会趋近于导数。',
      '',
      '## 公式小节',
      '',
      '这里用于验证公式选区高亮。',
    ].join('\n')
    const patched = { ...snapshot, courses: [{ ...base, lessons: [{ ...baseLesson, readme: formulaReadme }, ...base.lessons.slice(1)] }] }
    const inputActions = { insertQuote: vi.fn(() => true), submit: vi.fn() }
    await renderOpenedLesson({ snapshot: patched, inputActions })
    const marks = new Map<string, Set<Range>>()
    const css = globalThis.CSS
    vi.stubGlobal('CSS', Object.assign(Object.create(css ?? null), { highlights: marks }))
    vi.stubGlobal('Highlight', class extends Set<Range> { constructor(r: Range) { super([r]) } })
    const paragraph = document.querySelector('.lr-mdQuote p') as HTMLElement
    expect(paragraph).toBeTruthy()
    const range = document.createRange()
    range.selectNodeContents(paragraph)
    const selection = window.getSelection()
    if (selection === null) throw new Error('selection unavailable')
    selection.removeAllRanges()
    selection.addRange(range)
    fireEvent.mouseUp(paragraph)
    fireEvent.click(await screen.findByRole('button', { name: t('ask.label') }))
    await screen.findByRole('dialog', { name: t('ai.title') })
    const textarea = screen.getByRole('textbox', { name: t('ai.inputLabel') }) as HTMLTextAreaElement
    await waitFor(() => expect(document.activeElement).toBe(textarea))
    fireEvent.change(textarea, { target: { value: '公式选区问题' } })
    const expected = '学习检查点：如果 x 只是很小地变化，f(x) 的变化量与 x 的变化量之比会趋近于导数。'
    expect((document.querySelector('.lr-citationText') as HTMLElement).textContent).toBe(expected)
    expect((marks.get('lr-tutor-quote')?.size ?? 0)).toBe(1)
    expect(document.querySelector('.lr-tutor')?.textContent).not.toContain('katex-mathml')

    activateTab(t('view.code'))
    await waitFor(() => expect(marks.has('lr-tutor-quote')).toBe(false))
    activateTab(t('view.readme'))
    await screen.findByRole('heading', { name: baseLesson.title, level: 1 })
    await waitFor(() => expect((marks.get('lr-tutor-quote')?.size ?? 0)).toBe(1))
    fireEvent.click(screen.getByRole('button', { name: t('ai.removeQuote') }))
    await waitFor(() => expect(marks.has('lr-tutor-quote')).toBe(false))
    expect(textarea.value).toBe('公式选区问题')
  }, 15000)

  it('pins the bubble, expands a visibly larger reading mode, and restores with the draft intact', async () => {
    const snapshot: InputSnapshot = { phase: 'plain', draft: '', attachmentIds: [] }
    const useInput: SnapshotHook<InputSnapshot> = selector => selector(snapshot)
    const inputActions = { insertQuote: vi.fn(() => true), submit: vi.fn() }
    await renderOpenedLesson({ useInput, inputActions })
    fireEvent.click(screen.getByRole('button', { name: t('ai.toggle') }))
    await screen.findByRole('dialog', { name: t('ai.title') })
    const textarea = screen.getByRole('textbox', { name: t('ai.inputLabel') }) as HTMLTextAreaElement
    fireEvent.change(textarea, { target: { value: '保留草稿' } })
    const initial = document.querySelector('.lr-tutor') as HTMLElement
    const normalWidth = parseFloat(initial.style.width)
    const normalHeight = parseFloat(initial.style.height)
    const normalMaxHeight = parseFloat(initial.style.maxHeight)

    fireEvent.click(screen.getByRole('button', { name: t('ai.pin') }))
    await waitFor(() => {
      const pin = screen.getByRole('button', { name: t('ai.unpin') })
      expect(pin.getAttribute('aria-pressed')).toBe('true')
      expect(document.querySelector('.lr-tutor')?.getAttribute('data-pinned')).toBe('true')
    })
    fireEvent.click(screen.getByRole('button', { name: t('ai.unpin') }))
    await waitFor(() => expect(document.querySelector('.lr-tutor')?.getAttribute('data-pinned')).toBe('false'))

    fireEvent.click(screen.getByRole('button', { name: t('ai.maximize') }))
    await waitFor(() => expect(document.querySelector('.lr-tutor')?.getAttribute('data-mode')).toBe('expanded'))
    const expanded = document.querySelector('.lr-tutor') as HTMLElement
    expect(parseFloat(expanded.style.width)).toBeGreaterThan(normalWidth + 100)
    expect(parseFloat(expanded.style.height)).toBeGreaterThan(normalMaxHeight)
    expect(expanded.className).toContain('is-maximized')
    expect(textarea.value).toBe('保留草稿')

    fireEvent.click(screen.getByRole('button', { name: t('ai.restoreSize') }))
    await waitFor(() => expect(document.querySelector('.lr-tutor')?.getAttribute('data-mode')).not.toBe('expanded'))
    const restored = document.querySelector('.lr-tutor') as HTMLElement
    expect(parseFloat(restored.style.width)).toBe(normalWidth)
    expect(parseFloat(restored.style.height)).toBe(normalHeight)
    expect(restored.className).not.toContain('is-maximized')
    expect(textarea.value).toBe('保留草稿')
  }, 15000)


  it('resizes the tutor window rightward from the right handle and downward from the bottom handle while preserving pin', async () => {
    await renderOpenedLesson();
    const robot = document.querySelector('.lr-tutorRobot') as HTMLElement
    fireEvent.click(robot)
    await screen.findByRole('dialog', { name: t('ai.title') })
    const dialog = document.querySelector('.lr-tutor') as HTMLElement
    const head = dialog.querySelector('.lr-tutorHead') as HTMLElement
    // Move away from the right boundary so there is room to grow rightward.
    fireEvent.mouseDown(head, { button: 0, clientX: 500, clientY: 300 })
    fireEvent.mouseMove(window, { clientX: 380, clientY: 330 })
    fireEvent.mouseUp(window, { clientX: 380, clientY: 330 })
    const width0 = parseFloat(dialog.style.width)
    const height0 = parseFloat(dialog.style.height)
    const left0 = parseFloat(dialog.style.left)
    const top0 = parseFloat(dialog.style.top)

    // Dragging the window pins it; resizing must not clear that pin.
    expect(dialog.getAttribute('data-pinned')).toBe('true')

    const rightHandle = screen.getByRole('separator', { name: t('ai.resize') })
    fireEvent.pointerDown(rightHandle, { button: 0, pointerId: 1, clientX: 500, clientY: 300 })
    fireEvent.pointerMove(rightHandle, { pointerId: 1, clientX: 600, clientY: 300 })
    fireEvent.pointerUp(rightHandle, { pointerId: 1, clientX: 600, clientY: 300 })
    expect(parseFloat(dialog.style.width)).toBeGreaterThan(width0)
    expect(parseFloat(dialog.style.width)).toBeCloseTo(width0 + 100, 0)
    expect(parseFloat(dialog.style.left)).toBeCloseTo(left0, 0)
    expect(dialog.getAttribute('data-pinned')).toBe('true')

    // Dragging the right handle left must narrow it (the old formula was inverted).
    const widthAfterGrow = parseFloat(dialog.style.width)
    fireEvent.pointerDown(rightHandle, { button: 0, pointerId: 2, clientX: 600, clientY: 300 })
    fireEvent.pointerMove(rightHandle, { pointerId: 2, clientX: 560, clientY: 300 })
    fireEvent.pointerUp(rightHandle, { pointerId: 2, clientX: 560, clientY: 300 })
    expect(parseFloat(dialog.style.width)).toBeLessThan(widthAfterGrow)
    expect(dialog.getAttribute('data-pinned')).toBe('true')

    const bottomHandle = screen.getByRole('separator', { name: t('ai.resizeHeight') })
    fireEvent.pointerDown(bottomHandle, { button: 0, pointerId: 3, clientX: 500, clientY: 400 })
    fireEvent.pointerMove(bottomHandle, { pointerId: 3, clientX: 500, clientY: 440 })
    fireEvent.pointerUp(bottomHandle, { pointerId: 3, clientX: 500, clientY: 440 })
    expect(parseFloat(dialog.style.height)).toBeGreaterThan(height0)
    expect(parseFloat(dialog.style.height)).toBeCloseTo(height0 + 40, 0)
    expect(parseFloat(dialog.style.top)).toBeCloseTo(top0, 0)
    expect(dialog.getAttribute('data-pinned')).toBe('true')
    expect(screen.getByRole('button', { name: t('ai.unpin') })).toBeTruthy()

    // Top-left grip resizes both axes while keeping the bottom-right corner anchored.
    const leftBeforeNW = parseFloat(dialog.style.left)
    const topBeforeNW = parseFloat(dialog.style.top)
    const widthBeforeNW = parseFloat(dialog.style.width)
    const heightBeforeNW = parseFloat(dialog.style.height)
    const rightBeforeNW = leftBeforeNW + widthBeforeNW
    const bottomBeforeNW = topBeforeNW + heightBeforeNW
    const nwHandle = screen.getByRole('separator', { name: t('ai.resizeTopLeft') })
    fireEvent.pointerDown(nwHandle, { button: 0, pointerId: 6, clientX: 300, clientY: 200 })
    fireEvent.pointerMove(nwHandle, { pointerId: 6, clientX: 276, clientY: 176 })
    fireEvent.pointerUp(nwHandle, { pointerId: 6, clientX: 276, clientY: 176 })
    expect(parseFloat(dialog.style.left)).toBeCloseTo(leftBeforeNW - 24, 0)
    expect(parseFloat(dialog.style.top)).toBeCloseTo(topBeforeNW - 24, 0)
    expect(parseFloat(dialog.style.width)).toBeCloseTo(widthBeforeNW + 24, 0)
    expect(parseFloat(dialog.style.height)).toBeCloseTo(heightBeforeNW + 24, 0)
    expect(parseFloat(dialog.style.left) + parseFloat(dialog.style.width)).toBeCloseTo(rightBeforeNW, 0)
    expect(parseFloat(dialog.style.top) + parseFloat(dialog.style.height)).toBeCloseTo(bottomBeforeNW, 0)
    fireEvent.pointerDown(nwHandle, { button: 0, pointerId: 7, clientX: 300, clientY: 200 })
    fireEvent.pointerMove(nwHandle, { pointerId: 7, clientX: 324, clientY: 224 })
    fireEvent.pointerUp(nwHandle, { pointerId: 7, clientX: 324, clientY: 224 })
    expect(parseFloat(dialog.style.width)).toBeCloseTo(widthBeforeNW, 0)
    expect(parseFloat(dialog.style.height)).toBeCloseTo(heightBeforeNW, 0)
  }, 15000)

  it('keeps the window position and size after close and reopen, and restores both after remount', async () => {
    await renderOpenedLesson()
    const robot = document.querySelector('.lr-tutorRobot') as HTMLElement
    fireEvent.click(robot)
    await screen.findByRole('dialog', { name: t('ai.title') })
    let dialog = document.querySelector('.lr-tutor') as HTMLElement
    const head = dialog.querySelector('.lr-tutorHead') as HTMLElement
    fireEvent.mouseDown(head, { button: 0, clientX: 500, clientY: 300 })
    fireEvent.mouseMove(window, { clientX: 420, clientY: 270 })
    fireEvent.mouseUp(window, { clientX: 420, clientY: 270 })
    const rightHandle = screen.getByRole('separator', { name: t('ai.resize') })
    fireEvent.pointerDown(rightHandle, { button: 0, pointerId: 4, clientX: 400, clientY: 300 })
    fireEvent.pointerMove(rightHandle, { pointerId: 4, clientX: 480, clientY: 300 })
    fireEvent.pointerUp(rightHandle, { pointerId: 4, clientX: 480, clientY: 300 })
    const bottomHandle = screen.getByRole('separator', { name: t('ai.resizeHeight') })
    fireEvent.pointerDown(bottomHandle, { button: 0, pointerId: 5, clientX: 400, clientY: 400 })
    fireEvent.pointerMove(bottomHandle, { pointerId: 5, clientX: 400, clientY: 430 })
    fireEvent.pointerUp(bottomHandle, { pointerId: 5, clientX: 400, clientY: 430 })
    const saved = { left: dialog.style.left, top: dialog.style.top, width: dialog.style.width, height: dialog.style.height }
    expect(saved.width).not.toBe('')
    expect(saved.height).not.toBe('')

    fireEvent.click(screen.getByRole('button', { name: t('ai.close') }))
    expect(screen.queryByRole('dialog', { name: t('ai.title') })).toBeNull()
    fireEvent.click(robot)
    await screen.findByRole('dialog', { name: t('ai.title') })
    dialog = document.querySelector('.lr-tutor') as HTMLElement
    expect({ left: dialog.style.left, top: dialog.style.top, width: dialog.style.width, height: dialog.style.height }).toEqual(saved)
  }, 15000)

  it('does not reposition the tutor window when the lesson is scrolled', async () => {
    await renderOpenedLesson()
    fireEvent.click(document.querySelector('.lr-tutorRobot') as HTMLElement)
    await screen.findByRole('dialog', { name: t('ai.title') })
    const dialog = document.querySelector('.lr-tutor') as HTMLElement
    const robot = document.querySelector('.lr-tutorRobot') as HTMLElement
    const before = { left: dialog.style.left, top: dialog.style.top, width: dialog.style.width, height: dialog.style.height, robotLeft: robot.style.left, robotTop: robot.style.top }
    const reader = document.querySelector('.lr-readerMain') as HTMLElement
    reader.scrollTop = 400
    fireEvent.scroll(reader)
    fireEvent.scroll(document)
    await new Promise(resolveTimer => setTimeout(resolveTimer, 40))
    expect({ left: dialog.style.left, top: dialog.style.top, width: dialog.style.width, height: dialog.style.height, robotLeft: robot.style.left, robotTop: robot.style.top }).toEqual(before)
  }, 15000)

  it('keeps the outer window frame stable while an AI answer streams', async () => {
    let chat: ChatSnapshot = { legacy: { nodes: [], partial: null } }
    const listeners = new Set<() => void>()
    const useChat: SnapshotHook<ChatSnapshot> = selector => selector(useSyncExternalStore(listener => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }, () => chat))
    await renderOpenedLesson({ useChat })
    fireEvent.click(document.querySelector('.lr-tutorRobot') as HTMLElement)
    await screen.findByRole('dialog', { name: t('ai.title') })
    const dialog = document.querySelector('.lr-tutor') as HTMLElement
    const before = { width: dialog.style.width, height: dialog.style.height, left: dialog.style.left, top: dialog.style.top }
    expect(parseFloat(before.height)).toBeGreaterThan(0)
    chat = { legacy: { nodes: [{ kind: 'user', seq: 1, content: [{ type: 'text', text: TUTOR_MARKER + '\n【第 1 课】\n问题' }] }], partial: { blocks: [{ kind: 'text', text: '流式回答'.repeat(200) }] } } }
    for (const listener of listeners) listener()
    await waitFor(() => expect((document.querySelector('.lr-tutorStreaming')?.textContent ?? '').length).toBeGreaterThan(100))
    expect({ width: dialog.style.width, height: dialog.style.height, left: dialog.style.left, top: dialog.style.top }).toEqual(before)
  }, 15000)

  it('keeps lesson content interactive while the non-modal tutor window is open', async () => {
    await renderOpenedLesson()
    fireEvent.click(document.querySelector('.lr-tutorRobot') as HTMLElement)
    await screen.findByRole('dialog', { name: t('ai.title') })
    const reader = document.querySelector('.lr-readerMain') as HTMLElement
    expect(reader.getAttribute('aria-hidden')).toBeNull()
    expect(reader.hasAttribute('inert')).toBe(false)
    expect(document.body.hasAttribute('data-scroll-locked')).toBe(false)
    expect(document.querySelector('.lr-tutorOverlay')).toBeNull()
  }, 15000)

  it('keeps the floating robot position across close and reopen and docks the window inward from it', async () => {
    await renderOpenedLesson()
    const robot = document.querySelector('.lr-tutorRobot') as HTMLElement
    fireEvent.mouseDown(robot, { button: 0, clientX: 900, clientY: 700 })
    fireEvent.mouseMove(window, { clientX: 500, clientY: 360 })
    fireEvent.mouseUp(window, { clientX: 500, clientY: 360 })
    await new Promise(resolveTimer => setTimeout(resolveTimer, 10))
    const robotPos = { left: robot.style.left, top: robot.style.top }
    fireEvent.click(robot)
    await screen.findByRole('dialog', { name: t('ai.title') })
    const dialog = document.querySelector('.lr-tutor') as HTMLElement
    const frame = { left: dialog.style.left, top: dialog.style.top, width: dialog.style.width, height: dialog.style.height }
    expect(parseFloat(frame.width)).toBe(420)
    fireEvent.click(screen.getByRole('button', { name: t('ai.close') }))
    expect({ left: robot.style.left, top: robot.style.top }).toEqual(robotPos)
    fireEvent.click(robot)
    await screen.findByRole('dialog', { name: t('ai.title') })
    const reopened = document.querySelector('.lr-tutor') as HTMLElement
    expect({ left: reopened.style.left, top: reopened.style.top, width: reopened.style.width, height: reopened.style.height }).toEqual(frame)
  }, 15000)

})
