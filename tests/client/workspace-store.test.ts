import { describe, expect, it } from 'vitest'
import { createWorkspaceStore } from '@/client/store/workspace'

describe('workspace store', () => {
  it('opens a lesson in readme mode and resets lesson-local state', () => {
    const store = createWorkspaceStore()
    store.getState().setTocCollapsed(true)
    store.getState().setSplitRatio(0.7)
    store.getState().openLesson('02_loops')
    expect(store.getState()).toMatchObject({
      lessonId: '02_loops',
      view: 'readme',
      fileIndex: 0,
      ask: null,
      activeHeading: '',
      tocCollapsed: false,
      splitRatio: 0.5,
      aiQuote: null,
      aiInput: '',
    })
  })

  it('collapses the TOC when the tutor opens and restores it on close', () => {
    const store = createWorkspaceStore()
    store.getState().openLesson('01_hello')
    store.getState().openTutor()
    expect(store.getState()).toMatchObject({ aiOpen: true, tocCollapsed: true, tocBeforeAi: true })
    store.getState().closeTutor()
    expect(store.getState()).toMatchObject({ aiOpen: false, tocCollapsed: false, tocBeforeAi: false })
  })

  it('enters split mode with a collapsed TOC and clamps the split ratio', () => {
    const store = createWorkspaceStore()
    store.getState().openLesson('01_hello')
    store.getState().changeView('split')
    expect(store.getState().tocCollapsed).toBe(true)
    store.getState().changeView('readme')
    expect(store.getState().tocCollapsed).toBe(false)
    store.getState().setSplitRatio(0.99)
    expect(store.getState().splitRatio).toBe(0.72)
    store.getState().setSplitRatio(0.01)
    expect(store.getState().splitRatio).toBe(0.28)
  })

  it('marks a ready snapshot as refreshing instead of hiding it', () => {
    const store = createWorkspaceStore()
    const data = { source: '~', fetchedAt: '', version: '', courses: [], warnings: [] }
    store.getState().loadSuccess(data)
    store.getState().beginLoad()
    expect(store.getState().load).toEqual({ status: 'ready', data, refreshing: true })
  })
})