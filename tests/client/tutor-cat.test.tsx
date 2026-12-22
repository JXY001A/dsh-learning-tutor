// @vitest-environment jsdom
import { resolve } from 'node:path'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { TutorCatAvatar, TUTOR_CAT_BODY_PATH, TUTOR_CAT_HAPPY_PATH } from '@/client/components/TutorCatAvatar'
import { TutorDrawer } from '@/client/components/TutorDrawer'
import { I18nProvider } from '@/client/i18n/context'
import { ZH } from '@/client/i18n/dictionaries'
import { catGazeOffset, gazeTransform } from '@/client/lib/tutor-gaze'
import { resetTutorSendRegistryForTests } from '@/client/lib/tutor-send'
import { createWorkspaceStore } from '@/client/store/workspace'
import { WorkspaceProvider } from '@/client/store/context'
import type { Translate } from '@/client/types'
import { readLibrary } from '../../src/host/library.js'

const fixture = resolve(process.cwd(), 'tests/fixtures/library')
const t: Translate = (key, params) => (ZH[key as keyof typeof ZH] ?? key).replace(/\{(\w+)\}/g, (_, name: string) => String(params?.[name] ?? `{${name}}`))

beforeAll(() => {
  class ResizeObserverStub {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  vi.stubGlobal('ResizeObserver', ResizeObserverStub)
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }) as unknown as typeof window.matchMedia
  Element.prototype.scrollIntoView = vi.fn()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  resetTutorSendRegistryForTests()
  localStorage.clear()
})

describe('TutorCatAvatar and gaze math', () => {
  it('renders the exact prototype SVG, eyes and state classes', () => {
    const { container, rerender } = render(<TutorCatAvatar size={56} state="idle" />)
    const host = container.querySelector('.lr-cat') as HTMLElement
    const svg = host.shadowRoot?.querySelector('svg') as SVGSVGElement
    expect(svg.getAttribute('viewBox')).toBe('0 0 64 64')
    expect(svg.getAttribute('width')).toBe('56')
    expect(svg.querySelector('.lr-catBody')?.getAttribute('d')).toBe(TUTOR_CAT_BODY_PATH)
    expect(svg.querySelectorAll('.lr-catBlink rect')).toHaveLength(2)
    expect(svg.querySelectorAll('.lr-catBlink rect')[0]?.getAttribute('x')).toBe('21')
    expect(svg.querySelectorAll('.lr-catBlink rect')[1]?.getAttribute('x')).toBe('37.6')
    expect(svg.querySelector('.lr-catHappy')?.getAttribute('d')).toBe(TUTOR_CAT_HAPPY_PATH)
    expect(svg.querySelector('.lr-catBody')?.getAttribute('fill')).toBe('#1b1c1e')
    expect(svg.querySelector('.lr-catBlink')?.getAttribute('fill')).toBe('#fafafa')
    rerender(<TutorCatAvatar size={56} state="thinking" />)
    expect(svg.classList.contains('is-thinking')).toBe(true)
    rerender(<TutorCatAvatar size={56} state="unread" />)
    expect(svg.classList.contains('is-happy')).toBe(true)
    expect(svg.getAttribute('data-cat-state')).toBe('unread')
  })

  it('maps pointer coordinates through the prototype tanh falloff with ±5.8 / ±4.4 caps', () => {
    expect(catGazeOffset(32, 34)).toEqual({ x: 0, y: 0 })
    expect(catGazeOffset(33, 34)).toEqual({ x: 0, y: 0 })
    expect(catGazeOffset(32 + 3, 34).x).toBeGreaterThan(0)
    expect(catGazeOffset(32 - 20, 34).x).toBeLessThan(0)
    const near = catGazeOffset(32 + 20, 34)
    const far = catGazeOffset(32 + 60, 34)
    expect(Math.abs(far.x)).toBeGreaterThan(Math.abs(near.x))
    for (const point of [[1000, 34], [-1000, 34], [32, 1000], [32, -1000], [1000, 1000]] as const) {
      const offset = catGazeOffset(point[0], point[1])
      expect(Math.abs(offset.x)).toBeLessThanOrEqual(5.8)
      expect(Math.abs(offset.y)).toBeLessThanOrEqual(4.4)
    }
    expect(catGazeOffset(32 + 1000, 34).x).toBeCloseTo(5.8, 2)
    expect(catGazeOffset(32, 34 + 1000).y).toBeCloseTo(4.4, 2)
    expect(gazeTransform({ x: 0, y: 0 })).toBe('')
    expect(gazeTransform({ x: 1.234, y: -2.345 })).toBe('translate(1.23px,-2.35px)')
  })
})

async function renderDrawer(overrides: { busy?: boolean; phase?: string; streamingText?: string; messages?: Parameters<typeof TutorDrawer>[0]['thread']['messages']; feedbacks?: Parameters<typeof TutorDrawer>[0]['feedbacks']; onStop?: () => void } = {}) {
  const snapshot = await readLibrary(fixture)
  const lesson = snapshot.courses[0]!.lessons[0]!
  const store = createWorkspaceStore()
  store.getState().openLesson(lesson.id)
  const onSubmit = vi.fn()
  const onLocate = vi.fn()
  const onRetry = vi.fn()
  const props = {
    lesson,
    phase: overrides.phase ?? 'plain',
    busy: overrides.busy ?? false,
    thread: { open: true, messages: overrides.messages ?? [], streamingText: overrides.streamingText ?? '' },
    onSubmit,
    onLocate,
    feedbacks: overrides.feedbacks,
    onRetry,
    onStop: overrides.onStop,
  }
  const view = render(
    <I18nProvider t={t}>
      <WorkspaceProvider store={store}>
        <TutorDrawer {...props} />
      </WorkspaceProvider>
    </I18nProvider>,
  )
  return { store, onSubmit, onLocate, onRetry, view, props }
}

describe('cat tutor states and window behavior', () => {
  it('opens with a brief happy eyes state, binds thinking to real busy state, and keeps stop/error feedback intact', async () => {
    const onStop = vi.fn()
    const { store, view, props, onRetry } = await renderDrawer({
      messages: [{ key: 'u1', role: 'user', question: '为什么？', text: '为什么？', reference: { courseId: 'embedding-lookup', lessonId: 'lesson-01', source: 'readme', headingId: 'h', fileId: null, fileIndex: null, lineStart: null, lineEnd: null, selectionText: '原文引用' } }],
    })
    fireEvent.click(document.querySelector('.lr-tutorRobot')!)
    const dialog = await screen.findByRole('dialog', { name: t('ai.title') })
    expect(dialog.querySelector('.lr-tutorHeadCatBtn .lr-cat')?.getAttribute('data-cat-state')).toBe('happy')
    await waitFor(() => expect(dialog.querySelector('.lr-tutorHeadCatBtn .lr-cat')?.getAttribute('data-cat-state')).toBe('idle'), { timeout: 1200 })
    expect(dialog.querySelector('.lr-tutorReference')?.textContent).toContain('原文引用')

    view.rerender(
      <I18nProvider t={t}>
        <WorkspaceProvider store={store}>
          <TutorDrawer {...props} phase="sending" busy thread={{ open: true, messages: props.thread.messages, streamingText: '正在思考' }} onStop={onStop} />
        </WorkspaceProvider>
      </I18nProvider>,
    )
    await waitFor(() => expect(document.querySelector('.lr-tutor')?.getAttribute('data-cat-state')).toBe('thinking'))
    expect(document.querySelector('.lr-tutorHeadCatBtn .lr-cat')?.classList.contains('is-thinking')).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: t('draft.stop') }))
    expect(onStop).toHaveBeenCalledTimes(1)

    view.rerender(
      <I18nProvider t={t}>
        <WorkspaceProvider store={store}>
          <TutorDrawer {...props} busy={false} phase="plain" feedbacks={[{ kind: 'error', phase: 'submit', message: '发送失败，请重试' }]} thread={{ open: true, messages: props.thread.messages, streamingText: '' }} onStop={onStop} />
        </WorkspaceProvider>
      </I18nProvider>,
    )
    await waitFor(() => expect(document.querySelector('.lr-tutor')?.getAttribute('data-cat-state')).toBe('error'))
    expect(document.querySelector('.lr-tutorHeadCatBtn .lr-cat')?.classList.contains('is-thinking')).toBe(false)
    expect(screen.getByRole('alert').textContent).toContain('发送失败，请重试')
    expect(document.querySelector('.lr-tutorQuestion')?.textContent).toBe('为什么？')
    expect(document.querySelector('.lr-tutorRefText')?.textContent).toContain('原文引用')
    fireEvent.click(screen.getByRole('button', { name: t('ai.retrySame') }))
    expect(onRetry).toHaveBeenCalledTimes(1)
  })

  it('shows unread smile while collapsed, does not auto-open, then clears unread and keeps messages/draft on reopen', async () => {
    const { store, view, props } = await renderDrawer({ messages: [{ key: 'a1', role: 'assistant', text: '已有回答' }] })
    fireEvent.click(document.querySelector('.lr-tutorRobot')!)
    await screen.findByRole('dialog', { name: t('ai.title') })
    store.getState().setAiInput('保留草稿')
    view.rerender(
      <I18nProvider t={t}>
        <WorkspaceProvider store={store}>
          <TutorDrawer {...props} phase="sending" thread={{ open: true, messages: props.thread.messages, streamingText: '回答中' }} />
        </WorkspaceProvider>
      </I18nProvider>,
    )
    await waitFor(() => expect(document.querySelector('.lr-tutor')?.getAttribute('data-cat-state')).toBe('thinking'))
    fireEvent.click(document.querySelector('.lr-tutorHeadCatBtn')!)
    await waitFor(() => expect(document.querySelector('.lr-tutor')).toBeNull())
    expect(store.getState().aiOpen).toBe(false)
    view.rerender(
      <I18nProvider t={t}>
        <WorkspaceProvider store={store}>
          <TutorDrawer {...props} phase="plain" thread={{ open: false, messages: [...props.thread.messages, { key: 'a2', role: 'assistant', text: '新的回答' }], streamingText: '' }} />
        </WorkspaceProvider>
      </I18nProvider>,
    )
    await waitFor(() => expect(document.querySelector('.lr-tutorRobot')?.getAttribute('data-cat-state')).toBe('unread'))
    expect(document.querySelector('.lr-tutor')).toBeNull()
    expect(document.querySelector('.lr-tutorRobot .lr-cat')?.classList.contains('is-happy')).toBe(true)
    fireEvent.click(document.querySelector('.lr-tutorRobot')!)
    await screen.findByRole('dialog', { name: t('ai.title') })
    await waitFor(() => expect(document.querySelector('.lr-tutor')?.getAttribute('data-cat-state')).not.toBe('unread'))
    expect(document.querySelector('.lr-tutor')?.textContent).toContain('新的回答')
    expect((document.querySelector('.lr-tutorTextarea') as HTMLTextAreaElement).value).toBe('保留草稿')
  })

  it('collapses from the header cat button and keeps the launcher available', async () => {
    const { store } = await renderDrawer()
    fireEvent.click(document.querySelector('.lr-tutorRobot')!)
    const dialog = await screen.findByRole('dialog', { name: t('ai.title') })
    expect(dialog.querySelector('.lr-tutorHeadCatBtn')).toBeTruthy()
    fireEvent.click(dialog.querySelector('.lr-tutorHeadCatBtn')!)
    await waitFor(() => expect(document.querySelector('.lr-tutor')).toBeNull())
    expect(store.getState().aiOpen).toBe(false)
    const robot = document.querySelector('.lr-tutorRobot') as HTMLElement
    expect(robot.style.left).not.toBe('')
    expect(robot.style.top).not.toBe('')
  })

  it('restores from a maximized frame while dragging the title bar from its old position', async () => {
    const { store } = await renderDrawer()
    fireEvent.click(document.querySelector('.lr-tutorRobot')!)
    const dialog = await screen.findByRole('dialog', { name: t('ai.title') })
    fireEvent.click(screen.getByRole('button', { name: t('ai.maximize') }))
    await waitFor(() => expect(dialog.getAttribute('data-mode')).toBe('expanded'))
    const expandedLeft = dialog.style.left
    const expandedTop = dialog.style.top
    const head = dialog.querySelector('.lr-tutorHead') as HTMLElement
    fireEvent.mouseDown(head, { button: 0, clientX: 700, clientY: 300 })
    fireEvent.mouseMove(window, { clientX: 560, clientY: 380 })
    fireEvent.mouseUp(window)
    await waitFor(() => expect(dialog.getAttribute('data-mode')).not.toBe('expanded'))
    expect({ left: dialog.style.left, top: dialog.style.top }).not.toEqual({ left: expandedLeft, top: expandedTop })
    expect(dialog.getAttribute('data-pinned')).toBe('true')
    expect(store.getState().aiOpen).toBe(true)
  })
})
