import { useEffect } from 'react'
import { draftStatusSignature, draftViewStatusSignature, libraryDraftBuckets } from '@/client/lib/drafts'
import { loadDraftSnapshot, loadDraftStatuses } from '@/client/lib/lessons'
import { useWorkspaceStore } from '@/client/store/context'
import type { LibrarySnapshot } from '@/shared/types'

const POLL_INTERVAL_MS = 1500

/**
 * Lightweight draft-status observer decoupled from the visible draft list.
 * It runs once per mounted library home while any active generation exists,
 * regardless of which category tab is selected, and is idle otherwise.
 */
export function useDraftStatusPolling(snapshot: LibrarySnapshot): void {
  const store = useWorkspaceStore()
  const drafts = snapshot.drafts ?? []
  const active = libraryDraftBuckets(drafts).active.length > 0
  const signature = draftViewStatusSignature(drafts)

  useEffect(() => {
    if (!active) return undefined
    let cancelled = false
    let timer: number | undefined
    const controller = new AbortController()
    const poll = async () => {
      try {
        const status = await loadDraftStatuses(controller.signal)
        if (cancelled) return
        if (draftStatusSignature(status.drafts) !== signature) {
          const next = await loadDraftSnapshot(controller.signal)
          if (cancelled) return
          const state = store.getState()
          if (state.load.status === 'ready') {
            state.loadSuccess({ ...state.load.data, drafts: next.drafts, draftCourses: next.draftCourses })
          } else {
            state.refresh()
          }
          return
        }
      } catch {
        // Transient failures retry on the next interval; unmount aborts everything.
      }
      if (!cancelled) timer = window.setTimeout(() => { void poll() }, POLL_INTERVAL_MS)
    }
    timer = window.setTimeout(() => { void poll() }, POLL_INTERVAL_MS)
    return () => {
      cancelled = true
      if (timer !== undefined) window.clearTimeout(timer)
      controller.abort()
    }
  }, [active, signature, store])
}

