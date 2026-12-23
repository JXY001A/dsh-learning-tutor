import { createStore } from 'zustand/vanilla'
import type { LibrarySnapshot } from '@/shared/types'
import type {
  LibraryLoadError,
  LibraryTab,
  LoadState,
  Notice,
  NoticeTone,
  QuoteSelection,
  ReadingView,
  TextSelection,
  TutorAnchor,
  ViewMode,
} from '@/client/types'

export interface WorkspaceState {
  load: LoadState
  reloadTick: number
  lessonId: string | null
  view: ViewMode
  fileIndex: number
  ask: TextSelection | null
  notice: Notice | null
  activeHeading: string
  tocCollapsed: boolean
  aiOpen: boolean
  tutorAnchor: TutorAnchor | null
  aiQuote: QuoteSelection | null
  aiInput: string
  splitRatio: number
  tocBeforeAi: boolean
  goalDraft: string
  notesOpen: boolean
  libraryTab: LibraryTab
  outlineDraftId: string | null
  firstPreviewDraftId: string | null
  creationFlowToken: number
  importOpen: boolean
  practiceOpen: boolean
  practiceDrafts: Record<string, string>

  refresh: () => void
  beginLoad: () => void
  loadSuccess: (data: LibrarySnapshot) => void
  loadFailure: (error: LibraryLoadError) => void
  openLesson: (id: string, preserveTutorDraft?: boolean) => void
  showCatalog: () => void
  changeView: (next: ReadingView) => void
  setFileIndex: (index: number) => void
  setAsk: (ask: TextSelection | null) => void
  showNotice: (message: string, tone?: NoticeTone) => void
  dismissNotice: (notice: Notice) => void
  setActiveHeading: (id: string) => void
  setTocCollapsed: (collapsed: boolean) => void
  setAiInput: (value: string) => void
  setTutorAnchor: (anchor: TutorAnchor | null) => void
  openTutor: () => void
  closeTutor: () => void
  setTutorOpen: (open: boolean) => void
  setAiQuote: (quote: QuoteSelection | null) => void
  setSplitRatio: (ratio: number) => void
  setGoalDraft: (value: string) => void
  setLibraryTab: (tab: LibraryTab) => void
  openOutline: (draftId: string) => void
  closeOutline: () => void
  openFirstPreview: (draftId: string) => void
  closeFirstPreview: () => void
  openImport: () => void
  closeImport: () => void
  openNotes: () => void
  closeNotes: () => void
  setPracticeOpen: (open: boolean) => void
  setPracticeDraft: (key: string, code: string) => void
}

export const initialWorkspaceState = {
  load: { status: 'loading' } as LoadState,
  reloadTick: 0,
  lessonId: null,
  view: 'catalog',
  fileIndex: 0,
  ask: null,
  notice: null,
  activeHeading: '',
  tocCollapsed: false,
  aiOpen: false,
  tutorAnchor: null,
  aiQuote: null,
  aiInput: '',
  splitRatio: 0.5,
  tocBeforeAi: false,
  goalDraft: '',
  notesOpen: false,
  libraryTab: 'all' as LibraryTab,
  outlineDraftId: null as string | null,
  firstPreviewDraftId: null as string | null,
  creationFlowToken: 0,
  importOpen: false,
  practiceOpen: false,
  practiceDrafts: {},
} satisfies Partial<WorkspaceState>

/** One store per mounted LessonReader, so the sidebar and full page stay independent. */
export function createWorkspaceStore(initial: Partial<Pick<WorkspaceState, 'splitRatio'>> = {}) {
  return createStore<WorkspaceState>()((set, get) => ({
    ...initialWorkspaceState,
    ...initial,
    refresh: () => set(state => ({ reloadTick: state.reloadTick + 1 })),
    beginLoad: () => set(state => ({
      load: state.load.status === 'ready'
        ? { ...state.load, refreshing: true }
        : { status: 'loading' },
    })),
    loadSuccess: (data) => set({ load: { status: 'ready', data, refreshing: false } }),
    loadFailure: (error) => set({ load: { status: 'error', error } }),
    openLesson: (id, preserveTutorDraft = false) => set(state => ({
      lessonId: id,
      notesOpen: false,
      outlineDraftId: null,
      firstPreviewDraftId: null,
      view: 'readme',
      fileIndex: 0,
      ask: null,
      activeHeading: '',
      tocCollapsed: false,
      splitRatio: 0.5,
      practiceOpen: false,
      tutorAnchor: null,
      aiQuote: preserveTutorDraft ? state.aiQuote : null,
      aiInput: preserveTutorDraft ? state.aiInput : '',
      tocBeforeAi: state.aiOpen ? false : state.tocBeforeAi,
    })),
    showCatalog: () => set({ view: 'catalog', notesOpen: false, ask: null, tutorAnchor: null }),
    changeView: (next) => set(state => ({
      view: next,
      ask: null,
      tutorAnchor: null,
      tocCollapsed: next === 'split' ? true : state.view === 'split' && next === 'readme' ? false : state.tocCollapsed,
    })),
    setFileIndex: (index) => set({ fileIndex: index, ask: null, tutorAnchor: null }),
    setAsk: (ask) => set({ ask }),
    showNotice: (message, tone = 'info') => set({ notice: { message, tone } }),
    dismissNotice: (notice) => set(state => (state.notice === notice ? { notice: null } : state)),
    setActiveHeading: (id) => set(state => (state.activeHeading === id ? state : { activeHeading: id })),
    setTocCollapsed: (collapsed) => set({ tocCollapsed: collapsed }),
    setAiInput: (value) => set({ aiInput: value }),
    setTutorAnchor: (anchor) => set({ tutorAnchor: anchor }),
    openTutor: () => set(state => {
      if (state.aiOpen) return state
      return { aiOpen: true }
    }),
    closeTutor: () => set(state => {
      if (!state.aiOpen) return state
      return { aiOpen: false, tutorAnchor: null, tocBeforeAi: false }
    }),
    setTutorOpen: (open) => {
      if (open) {
        const state = get()
        if (state.aiOpen) return
        set({ aiOpen: true, tutorAnchor: null })
      } else get().closeTutor()
    },
    setAiQuote: (quote) => set({ aiQuote: quote }),
    setSplitRatio: (ratio) => set({ splitRatio: Math.min(0.72, Math.max(0.28, ratio)) }),
    setGoalDraft: (value) => set({ goalDraft: value }),
    setLibraryTab: (tab) => set({ libraryTab: tab }),
    openOutline: (draftId) => set(state => ({ outlineDraftId: draftId, firstPreviewDraftId: null, creationFlowToken: state.creationFlowToken + 1, ask: null, lessonId: null, view: 'catalog' })),
    closeOutline: () => set({ outlineDraftId: null }),
    openFirstPreview: (draftId) => set(state => ({ firstPreviewDraftId: draftId, outlineDraftId: null, creationFlowToken: state.creationFlowToken + 1, lessonId: null, view: 'readme', fileIndex: 0, practiceOpen: false, ask: null, activeHeading: '', aiOpen: false, tutorAnchor: null, aiQuote: null })),
    closeFirstPreview: () => set({ firstPreviewDraftId: null }),
    openImport: () => set({ importOpen: true }),
    closeImport: () => set({ importOpen: false }),
    openNotes: () => set({ notesOpen: true, ask: null, tutorAnchor: null }),
    closeNotes: () => set({ notesOpen: false }),
    setPracticeOpen: (open) => set({ practiceOpen: open }),
    setPracticeDraft: (key, code) => set(state => ({
      practiceDrafts: { ...state.practiceDrafts, [key]: code },
    })),
  }))
}

export type WorkspaceStore = ReturnType<typeof createWorkspaceStore>
