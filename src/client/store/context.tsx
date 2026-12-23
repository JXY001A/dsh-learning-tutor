import { createContext, useContext, type ReactNode } from 'react'
import { useStore } from 'zustand'
import type { WorkspaceState, WorkspaceStore } from '@/client/store/workspace'

const WorkspaceStoreContext = createContext<WorkspaceStore | null>(null)

export function WorkspaceProvider(props: { store: WorkspaceStore; children: ReactNode }) {
  return (
    <WorkspaceStoreContext.Provider value={props.store}>
      {props.children}
    </WorkspaceStoreContext.Provider>
  )
}

export function useWorkspaceStore(): WorkspaceStore {
  const store = useContext(WorkspaceStoreContext)
  if (store === null) throw new Error('dsh-learning-tutor: missing WorkspaceProvider')
  return store
}

export function useWorkspace<Selected>(selector: (state: WorkspaceState) => Selected): Selected {
  return useStore(useWorkspaceStore(), selector)
}
