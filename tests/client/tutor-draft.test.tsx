// @vitest-environment jsdom
import { resolve } from 'node:path'
import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { LessonReader } from '@/client/components/LessonReader'
import { ZH } from '@/client/i18n/dictionaries'
import type { Translate } from '@/client/types'
import { resetTutorSendRegistryForTests } from '@/client/lib/tutor-send'
import { readLibrary } from '../../src/host/library.js'

const fixture = resolve(process.cwd(), 'tests/fixtures/library')
const t: Translate = (key, params) => {
  const template = ZH[key as keyof typeof ZH] ?? key
  return template.replace(/\{(\w+)\}/g, (_, name: string) => String(params?.[name] ?? `{${name}}`))
}

beforeAll(() => {
  class ResizeObserverStub { observe() {} unobserve() {} disconnect() {} }
  vi.stubGlobal('ResizeObserver', ResizeObserverStub)
  Element.prototype.scrollIntoView = vi.fn()
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }) as unknown as typeof window.matchMedia
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  resetTutorSendRegistryForTests()
})

async function openLesson(container: HTMLElement, title: string, number = '01') {
  const ui = within(container)
  const expanders = await ui.findAllByRole('button', { name: new RegExp('^' + t('library.showLessons')), hidden: true })
  for (const button of expanders) fireEvent.click(button)
  fireEvent.click(await ui.findByRole('button', { name: t('catalog.open', { number, title }), hidden: true }))
  await ui.findByRole('heading', { name: title, level: 1, hidden: true })
}

describe('shared tutor draft and quote', () => {
  it('shares live draft and quote for same identity/course/lesson and isolates different identities and lessons', async () => {
    const snapshot = await readLibrary(fixture)
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => snapshot })))
    const lesson1 = snapshot.courses[0]!.lessons[0]!
    const lesson2 = snapshot.courses[0]!.lessons[1]!
    const first = render(<LessonReader t={t} profileKey="profile-one" />)
    const second = render(<LessonReader t={t} profileKey="profile-one" />)
    const third = render(<LessonReader t={t} profileKey="profile-two" />)
    await openLesson(first.container, lesson1.title)
    await openLesson(second.container, lesson1.title)
    await openLesson(third.container, lesson1.title)
    const firstUi = within(first.container)
    const secondUi = within(second.container)
    const thirdUi = within(third.container)
    fireEvent.click(await firstUi.findByRole('button', { name: t('ai.toggle'), hidden: true }))
    fireEvent.click(await secondUi.findByRole('button', { name: t('ai.toggle'), hidden: true }))
    fireEvent.click(await thirdUi.findByRole('button', { name: t('ai.toggle'), hidden: true }))
    const firstBox = await firstUi.findByRole('textbox', { name: t('ai.inputLabel'), hidden: true }) as HTMLTextAreaElement
    const secondBox = await secondUi.findByRole('textbox', { name: t('ai.inputLabel'), hidden: true }) as HTMLTextAreaElement
    const thirdBox = await thirdUi.findByRole('textbox', { name: t('ai.inputLabel'), hidden: true }) as HTMLTextAreaElement

    fireEvent.change(firstBox, { target: { value: '第一课共享草稿' } })
    await waitFor(() => expect(secondBox.value).toBe('第一课共享草稿'))
    expect(thirdBox.value).toBe('')

    fireEvent.change(thirdBox, { target: { value: '另一身份草稿' } })
    await waitFor(() => expect(thirdBox.value).toBe('另一身份草稿'))
    expect(firstBox.value).toBe('第一课共享草稿')
    expect(secondBox.value).toBe('第一课共享草稿')

    const paragraph = firstUi.getByText((_, element) => element?.tagName === 'P' && (element.textContent ?? '').includes('建立词表和形状为 (4, 3) 的向量矩阵 E'))
    const range = document.createRange()
    range.selectNodeContents(paragraph)
    const selection = window.getSelection()
    if (selection === null) throw new Error('selection unavailable')
    selection.removeAllRanges()
    selection.addRange(range)
    fireEvent.mouseUp(paragraph)
    fireEvent.click(await firstUi.findByRole('button', { name: t('ask.label'), hidden: true }))
    await waitFor(() => expect(second.container.querySelector('.lr-citationText')?.textContent).toContain('建立词表和形状为 (4, 3) 的向量矩阵 E'))
    expect(third.container.querySelector('.lr-citationText')).toBeNull()

    fireEvent.click(await secondUi.findByRole('button', { name: t('pager.nextAria', { title: lesson2.title }), hidden: true }))
    await secondUi.findByRole('heading', { name: lesson2.title, level: 1, hidden: true })
    await waitFor(() => expect(second.container.querySelector('.lr-citationText')).toBeNull())
    expect(secondBox.value).toBe('')
    expect(firstBox.value).toBe('第一课共享草稿')
    expect(first.container.querySelector('.lr-citationText')?.textContent).toContain('建立词表和形状为 (4, 3) 的向量矩阵 E')

    fireEvent.change(secondBox, { target: { value: '第二课独立草稿' } })
    await waitFor(() => expect(secondBox.value).toBe('第二课独立草稿'))
    expect(firstBox.value).toBe('第一课共享草稿')
    expect(thirdBox.value).toBe('另一身份草稿')

    fireEvent.click(await secondUi.findByRole('button', { name: t('pager.previousAria', { title: lesson1.title }), hidden: true }))
    await secondUi.findByRole('heading', { name: lesson1.title, level: 1, hidden: true })
    await waitFor(() => expect(secondBox.value).toBe('第一课共享草稿'))
    fireEvent.click(await secondUi.findByRole('button', { name: t('pager.nextAria', { title: lesson2.title }), hidden: true }))
    await secondUi.findByRole('heading', { name: lesson2.title, level: 1, hidden: true })
    await waitFor(() => expect(secondBox.value).toBe('第二课独立草稿'))
  }, 20000)
})
