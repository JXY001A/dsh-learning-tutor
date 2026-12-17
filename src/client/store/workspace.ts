import { createStore } from 'zustand/vanilla'
import type { LibrarySnapshot } from '@/shared/types'
import type {
  LibraryLoadError,
  LoadState,
  Notice,
  NoticeTone,
  QuoteSelection,
  ReadingView,
  TextSelection,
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
  aiQuote: QuoteSelection | null
  aiInput: string
  splitRatio: number
  tocBeforeAi: boolean

  refresh: () => void
  beginLoad: () => void
  loadSuccess: (data: LibrarySnapshot) => void
  loadFailure: (error: LibraryLoadError) => void
  openLesson: (id: string) => void
  showCatalog: () => void
  changeView: (next: ReadingView) => void
  setFileIndex: (index: number) => void
  setAsk: (ask: TextSelection | null) => void
  showNotice: (message: string, tone?: NoticeTone) => void
  dismissNotice: (notice: Notice) => void
  setActiveHeading: (id: string) => void
  setTocCollapsed: (collapsed: boolean) => void
  setAiInput: (value: string) => void
  openTutor: () => void
  closeTutor: () => void
  setTutorOpen: (open: boolean) => void
  setAiQuote: (quote: QuoteSelection | null) => void
  setSplitRatio: (ratio: number) => void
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
  aiQuote: null,
  aiInput: '',
  splitRatio: 0.5,
  tocBeforeAi: false,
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
    openLesson: (id) => set(state => ({
      lessonId: id,
      view: 'readme',
      fileIndex: 0,
      ask: null,
      activeHeading: '',
      tocCollapsed: false,
      splitRatio: 0.5,
      aiQuote: null,
      aiInput: '',
      tocBeforeAi: state.aiOpen ? false : state.tocBeforeAi,
    })),
    showCatalog: () => set({ view: 'catalog', ask: null }),
    changeView: (next) => set(state => ({
      view: next,
      ask: null,
      tocCollapsed: next === 'split' ? true : state.view === 'split' && next === 'readme' ? false : state.tocCollapsed,
    })),
    setFileIndex: (index) => set({ fileIndex: index, ask: null }),
    setAsk: (ask) => set({ ask }),
    showNotice: (message, tone = 'info') => set({ notice: { message, tone } }),
    dismissNotice: (notice) => set(state => (state.notice === notice ? { notice: null } : state)),
    setActiveHeading: (id) => set(state => (state.activeHeading === id ? state : { activeHeading: id })),
    setTocCollapsed: (collapsed) => set({ tocCollapsed: collapsed }),
    setAiInput: (value) => set({ aiInput: value }),
    openTutor: () => set(state => {
      if (state.aiOpen) return state
      return {
        aiOpen: true,
        tocBeforeAi: !state.tocCollapsed,
        tocCollapsed: state.view === 'code' ? state.tocCollapsed : true,
      }
    }),
    closeTutor: () => set(state => {
      if (!state.aiOpen) return state
      return {
        aiOpen: false,
        tocCollapsed: state.tocBeforeAi ? false : state.tocCollapsed,
        tocBeforeAi: false,
      }
    }),
    setTutorOpen: (open) => {
      if (open) get().openTutor()
      else get().closeTutor()
    },
    setAiQuote: (quote) => set({ aiQuote: quote }),
    setSplitRatio: (ratio) => set({ splitRatio: Math.min(0.72, Math.max(0.28, ratio)) }),
  }))
}

export type WorkspaceStore = ReturnType<typeof createWorkspaceStore>