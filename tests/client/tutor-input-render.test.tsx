// @vitest-environment jsdom
import { resolve } from 'node:path'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { LessonReader } from '@/client/components/LessonReader'
import { ZH } from '@/client/i18n/dictionaries'
import type { Translate } from '@/client/types'
import { resetTutorSendRegistryForTests } from '@/client/lib/tutor-send'
import { readLibrary } from '../../src/host/library.js'

const lessonMarkdownRenders = vi.hoisted(() => ({ count: 0 }))

vi.mock('@/client/components/LessonMarkdown', async importOriginal => {
  const actual = await importOriginal<typeof import('@/client/components/LessonMarkdown')>()
  const React = await import('react')
  return {
    ...actual,
    LessonMarkdown: function CountingLessonMarkdown(props: Record<string, unknown>) {
      lessonMarkdownRenders.count += 1
      return React.createElement(actual.LessonMarkdown, props as never)
    },
  }
})

const fixture = resolve(process.cwd(), 'tests/fixtures/library')
const t: Translate = (key, params) => (ZH[key as keyof typeof ZH] ?? key).replace(/\{(\w+)\}/g, (_, name: string) => String(params?.[name] ?? '{' + name + '}'))

beforeAll(() => {
  class ResizeObserverStub {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  vi.stubGlobal('ResizeObserver', ResizeObserverStub)
  Element.prototype.scrollIntoView = vi.fn()
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }) as unknown as typeof window.matchMedia
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  resetTutorSendRegistryForTests()
  localStorage.clear()
})

async function renderOpenedLesson() {
  const snapshot = await readLibrary(fixture)
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => snapshot })))
  render(<LessonReader t={t} />)
  const first = snapshot.courses[0]?.lessons[0]
  if (first === undefined) throw new Error('fixture lesson missing')
  const expand = await screen.findAllByRole('button', { name: new RegExp('^' + t('library.showLessons')) })
  for (const button of expand) fireEvent.click(button)
  fireEvent.click(await screen.findByRole('button', { name: t('catalog.open', { number: first.number, title: first.title }) }))
  await screen.findByRole('heading', { name: first.title, level: 1 })
}

describe('tutor composer input isolation', () => {
  it('does not re-render the lesson markdown tree for each composer keystroke', async () => {
    await renderOpenedLesson()
    const baselineAfterOpen = lessonMarkdownRenders.count
    expect(baselineAfterOpen).toBeGreaterThan(0)

    fireEvent.click(screen.getByRole('button', { name: t('ai.toggle') }))
    const textarea = await screen.findByRole('textbox', { name: t('ai.inputLabel') }) as HTMLTextAreaElement
    await waitFor(() => expect(document.querySelector('.lr-tutor')).not.toBeNull())
    await new Promise(resolve => setTimeout(resolve, 850))
    const baseline = lessonMarkdownRenders.count

    fireEvent.change(textarea, { target: { value: '写' } })
    expect(textarea.value).toBe('写')
    expect(lessonMarkdownRenders.count).toBe(baseline)

    fireEvent.change(textarea, { target: { value: '写下第二个问题' } })
    expect(textarea.value).toBe('写下第二个问题')
    expect(lessonMarkdownRenders.count).toBe(baseline)
    expect(screen.getByRole('button', { name: t('ai.send') }).hasAttribute('disabled')).toBe(false)
  })
})
