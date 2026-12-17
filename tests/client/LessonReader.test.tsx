// @vitest-environment jsdom
import { resolve } from 'node:path'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { LessonReader } from '@/client/components/LessonReader'
import { ZH } from '@/client/i18n/dictionaries'
import type { Translate } from '@/client/types'
import type { InputSnapshot, SnapshotHook } from '@/client/types'
import { TUTOR_MARKER } from '@/shared/constants'
import { collectLessons } from '../../src/host/lessons.js'

const fixture = resolve(process.cwd(), 'tests/fixtures/sample-course')

const t: Translate = (key, params) => {
  const template = ZH[key as keyof typeof ZH] ?? key
  return template.replace(/\{(\w+)\}/g, (_, name: string) => String(params?.[name] ?? `{${name}}`))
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
})

async function renderOpenedLesson(overrides: {
  useInput?: SnapshotHook<InputSnapshot>
  inputActions?: { insertQuote: (text: string, summary: unknown) => boolean; submit: () => void }
} = {}) {
  const snapshot = await collectLessons(fixture)
  vi.stubGlobal('fetch', vi.fn(async () => ({
    ok: true,
    status: 200,
    json: async () => snapshot,
  })))
  render(<LessonReader t={t} {...overrides} />)
  const first = snapshot.lessons[0]
  if (first === undefined) throw new Error('fixture lesson missing')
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

describe('LessonReader in a DOM', () => {
  it('opens a catalog row, renders notes and switches to the Radix code tab', async () => {
    const snapshot = await renderOpenedLesson()
    expect(screen.getByRole('tab', { name: t('view.readme') }).getAttribute('aria-selected')).toBe('true')
    expect(screen.getAllByText('本课目标').length).toBeGreaterThan(0)

    activateTab(t('view.code'))
    expect(await screen.findByText(snapshot.lessons[0]?.code[0]?.name ?? '')).toBeTruthy()
    expect(screen.getByRole('button', { name: t('ask.wholeFile') })).toBeTruthy()
  })

  it('opens the non-modal tutor dialog and closes it again', async () => {
    await renderOpenedLesson()
    fireEvent.click(screen.getByRole('button', { name: t('ai.toggle') }))
    const dialog = await screen.findByRole('dialog', { name: t('ai.title') })
    expect(dialog).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: t('ai.close') }))
    expect(screen.queryByRole('dialog', { name: t('ai.title') })).toBeNull()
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

    const paragraph = screen.getByText('这一课用一个最小脚本认识课程的结构：讲义、参考代码和一个可核对的运行结果。')
    const range = document.createRange()
    range.selectNodeContents(paragraph)
    const selection = window.getSelection()
    if (selection === null) throw new Error('selection unavailable')
    selection.removeAllRanges()
    selection.addRange(range)
    fireEvent.mouseUp(paragraph)

    fireEvent.click(await screen.findByRole('button', { name: t('ask.label') }))

    await waitFor(() => expect(inputActions.insertQuote).toHaveBeenCalledTimes(1))
    const [prompt, summary] = inputActions.insertQuote.mock.calls[0] as unknown as [string, { title: string }]
    expect(prompt).toContain(TUTOR_MARKER)
    expect(prompt).toContain('这一课用一个最小脚本认识课程的结构')
    expect(prompt).toContain(t('ask.instruction'))
    expect(summary.title).toBe('第 1 课｜你好，学习教程')
    expect(inputActions.submit).toHaveBeenCalledTimes(1)
    expect(await screen.findByRole('dialog', { name: t('ai.title') })).toBeTruthy()
  })
})
