// @vitest-environment jsdom
import { resolve } from 'node:path'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { LearningMainPage } from '@/client/components/LessonReader'
import { ZH } from '@/client/i18n/dictionaries'
import type { Translate } from '@/client/types'
import { TUTOR_MARKER } from '@/shared/constants'
import { readLibrary } from '../../src/host/library.js'

const fixture = resolve(process.cwd(), 'tests/fixtures/library')
const t: Translate = (key, params) => (ZH[key as keyof typeof ZH] ?? key).replace(/\{(\w+)\}/g, (_, name: string) => String(params?.[name] ?? '{' + name + '}'))

beforeAll(() => {
  class ResizeObserverStub { observe() {} unobserve() {} disconnect() {} }
  vi.stubGlobal('ResizeObserver', ResizeObserverStub)
  Element.prototype.scrollIntoView = vi.fn()
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }) as unknown as typeof window.matchMedia
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); localStorage.clear() })

describe('dedicated per-course tutor session', () => {
  it('creates one learning-tutor session on first lesson open, reuses it for that course, and renders its isolated thread', async () => {
    const snapshot = await readLibrary(fixture)
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => snapshot })))
    const createCalls: unknown[] = []
    const retainCalls: Array<{ id: string; spec: unknown; released: boolean }> = []
    const calls: string[] = []
    const chatSnapshot = { legacy: { nodes: [
      { kind: 'user', seq: 1, content: [{ type: 'text', text: TUTOR_MARKER + '\n【第1课】\n引用\n\n问题' }] },
      { kind: 'assistant', seq: 2, blocks: [{ kind: 'text', text: '来自独立学习助教会话的回答' }] },
    ], partial: null } }
    const inputSnapshot = { phase: 'plain', draft: '', attachmentIds: [] }
    const binding = { hooks: { chat: { subscribe: () => () => {}, getSnapshot: () => chatSnapshot }, input: { subscribe: () => () => {}, getSnapshot: () => inputSnapshot } }, props: { inputActions: { insertQuote: () => { calls.push('insert'); return true }, submit: () => { calls.push('submit') } } } }
    const api = {
      sessions: {
        create: async (options: unknown) => { createCalls.push(options); return 'session-tutor-fixture' },
        retain: (id: string, spec: unknown) => { const rec = { id, spec, released: false }; retainCalls.push(rec); return { release: () => { rec.released = true } } },
      },
      uiSession: { bindingSource: () => ({ subscribe: () => () => {}, getSnapshot: () => binding }) },
    }
    const sessionsSnapshot = { byId: {} }
    const { unmount } = render(<LearningMainPage t={t} api={api as never} useSessions={(selector) => selector(sessionsSnapshot)} />)
    const first = snapshot.courses[0]?.lessons[0]
    if (first === undefined) throw new Error('fixture lesson missing')
    fireEvent.click(await screen.findByRole('button', { name: t('catalog.open', { number: first.number, title: first.title }) }))
    await waitFor(() => expect(createCalls).toHaveLength(1))
    expect(createCalls[0]).toEqual({ agentPreset: 'learning-tutor' })
    await waitFor(() => expect(retainCalls).toHaveLength(1))
    expect(retainCalls[0]).toMatchObject({ id: 'session-tutor-fixture', spec: { source: 'lessonTutor', facets: { conversation: true } } })
    expect(JSON.parse(localStorage.getItem('dsh.learning-tutor.tutorSessions.v1') ?? '{}')).toEqual({ [snapshot.courses[0]!.id]: 'session-tutor-fixture' })
    // The tutor drawer reads the dedicated session's hooks, not the user's main conversation.
    fireEvent.click(screen.getByRole('button', { name: t('ai.toggle') }))
    expect(await screen.findByText('来自独立学习助教会话的回答')).toBeTruthy()
    unmount()
    expect(retainCalls[0]?.released).toBe(true)
  })
})
