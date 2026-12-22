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

  it('keeps the reading layout stable when the floating tutor opens and closes', () => {
    const store = createWorkspaceStore()
    store.getState().openLesson('01_hello')
    store.getState().openTutor()
    expect(store.getState()).toMatchObject({ aiOpen: true, tocCollapsed: false, tocBeforeAi: false })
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

  it('keeps the goal draft and library tab when entering a lesson and returning', () => {
    const store = createWorkspaceStore()
    store.getState().setGoalDraft('想学 Embedding')
    store.getState().setLibraryTab('drafts')
    store.getState().openLesson('embedding-lookup/lookup')
    store.getState().showCatalog()
    expect(store.getState()).toMatchObject({ goalDraft: '想学 Embedding', libraryTab: 'drafts', view: 'catalog' })
  })

  it('opens and closes the import preview request flag', () => {
    const store = createWorkspaceStore()
    store.getState().openImport()
    expect(store.getState().importOpen).toBe(true)
    store.getState().closeImport()
    expect(store.getState().importOpen).toBe(false)
  })

  it('marks a ready snapshot as refreshing instead of hiding it', () => {
    const store = createWorkspaceStore()
    const data = { source: '~', fetchedAt: '', version: '', courses: [], warnings: [] }
    store.getState().loadSuccess(data)
    store.getState().beginLoad()
    expect(store.getState().load).toEqual({ status: 'ready', data, refreshing: true })
  })

  it('keeps practice drafts in memory and closes practice mode when opening a lesson', () => {
    const store = createWorkspaceStore()
    store.getState().openLesson('embedding-lookup/lookup')
    store.getState().setPracticeDraft('embedding-lookup/lookup\u0000lookup.py', 'print("draft")')
    store.getState().setPracticeOpen(true)
    expect(store.getState()).toMatchObject({
      practiceOpen: true,
      practiceDrafts: { 'embedding-lookup/lookup\u0000lookup.py': 'print("draft")' },
    })
    store.getState().openLesson('embedding-lookup/vocabulary')
    expect(store.getState().practiceOpen).toBe(false)
    expect(store.getState().practiceDrafts['embedding-lookup/lookup\u0000lookup.py']).toBe('print("draft")')
  })
})
