import { useCallback, useEffect, useRef } from 'react'
import type { WorkspaceStore } from '@/client/store/workspace'
import type { QuoteSelection } from '@/client/types'

export interface TutorDraftSnapshot {
  input: string
  quote: QuoteSelection | null
}

const drafts = new Map<string, TutorDraftSnapshot>()
const listeners = new Map<string, Set<() => void>>()

/**
 * Draft and staged quote identity scope:
 * - a real hashed profile key isolates different identities;
 * - direct standalone readers share a local scope (used by visual dual-entry checks);
 * - production entries that are still waiting for diagnostics share a pending scope
 *   and migrate to the resolved profile key once it arrives.
 */
export function tutorDraftIdentity(profileKey: string | null | undefined): string {
  if (typeof profileKey === 'string' && profileKey !== '') return profileKey
  return profileKey === undefined ? '__local__' : '__pending__'
}

export function tutorDraftKey(profileKey: string | null | undefined, courseId: string | null, lessonKey: string | null): string | null {
  if (courseId === null || courseId === '' || lessonKey === null || lessonKey === '') return null
  return tutorDraftIdentity(profileKey) + '::' + courseId + '::' + lessonKey
}

export function readTutorDraft(key: string): TutorDraftSnapshot | undefined {
  return drafts.get(key)
}

export function writeTutorDraft(key: string, snapshot: TutorDraftSnapshot): void {
  const previous = drafts.get(key)
  if (previous !== undefined && previous.input === snapshot.input && previous.quote === snapshot.quote) return
  drafts.set(key, { input: snapshot.input, quote: snapshot.quote })
  const bucket = listeners.get(key)
  if (bucket === undefined) return
  for (const listener of [...bucket]) {
    try { listener() } catch { /* listener failures stay isolated */ }
  }
}

export function subscribeTutorDraft(key: string, listener: () => void): () => void {
  let bucket = listeners.get(key)
  if (bucket === undefined) { bucket = new Set(); listeners.set(key, bucket) }
  bucket.add(listener)
  return () => {
    const current = listeners.get(key)
    if (current === undefined) return
    current.delete(listener)
    if (current.size === 0) listeners.delete(key)
  }
}

export function resetTutorDraftRegistryForTests(): void {
  drafts.clear()
  listeners.clear()
}

export interface SharedTutorDraftControl {
  /** Mark an input event as a local edit even when the textarea value happens to equal the already-synced value. */
  markLocalDraftEdit: () => void
  /** Flush a debounced local draft write immediately (submit, blur, lesson switch, IME commit). */
  flushDraft: () => void
  /** Opening a composer on an already-populated draft claims that draft locally so another entry cannot overwrite it silently. */
  markComposerOpen: () => void
}

const DRAFT_SYNC_DELAY_MS = 80

/**
 * Keep same-identity + same-course + same-lesson entries' draft and quote in sync
 * while preserving deliberately different local drafts:
 * - an untouched entry follows the shared draft and quote live;
 * - a locally edited entry keeps its own draft until cleared, so two live entries
 *   cannot silently overwrite each other's unsent text;
 * - a stale local clear (for example an old receipt) never wipes a newer shared draft.
 */
export function useSharedTutorDraft(profileKey: string | null | undefined, courseId: string | null, lessonKey: string | null, store: WorkspaceStore): SharedTutorDraftControl {
  const sharedKey = tutorDraftKey(profileKey, courseId, lessonKey)
  const boundKeyRef = useRef<string | null>(null)
  const lastLocalRef = useRef<TutorDraftSnapshot>({ input: store.getState().aiInput, quote: store.getState().aiQuote })
  const applyingRemoteRef = useRef(false)
  const localDraftEditedRef = useRef(false)
  const pendingWriteRef = useRef<{ key: string; snapshot: TutorDraftSnapshot } | null>(null)
  const syncTimerRef = useRef<ReturnType<typeof globalThis.setTimeout> | null>(null)
  const flushDraft = useCallback(() => {
    if (syncTimerRef.current !== null) {
      globalThis.clearTimeout(syncTimerRef.current)
      syncTimerRef.current = null
    }
    const pending = pendingWriteRef.current
    pendingWriteRef.current = null
    if (pending !== null) writeTutorDraft(pending.key, pending.snapshot)
  }, [])
  const queueWrite = useCallback((key: string, snapshot: TutorDraftSnapshot) => {
    pendingWriteRef.current = { key, snapshot }
    if (syncTimerRef.current !== null) return
    syncTimerRef.current = globalThis.setTimeout(() => {
      syncTimerRef.current = null
      const pending = pendingWriteRef.current
      pendingWriteRef.current = null
      if (pending !== null) writeTutorDraft(pending.key, pending.snapshot)
    }, DRAFT_SYNC_DELAY_MS)
  }, [])
  const markLocalDraftEdit = useCallback(() => { localDraftEditedRef.current = true }, [])
  const markComposerOpen = useCallback(() => { if (store.getState().aiInput !== '') localDraftEditedRef.current = true }, [store])

  useEffect(() => () => flushDraft(), [flushDraft])

  useEffect(() => store.subscribe((state, previous) => {
    if (state.aiInput === previous.aiInput && state.aiQuote === previous.aiQuote) return
    // Lesson switches clear or preserve the composer inside openLesson; the bind effect saves
    // the last real draft to the old lesson key before binding the new key.
    if (state.lessonId !== previous.lessonId) return
    if (applyingRemoteRef.current) return
    const inputChanged = state.aiInput !== previous.aiInput
    const quoteChanged = state.aiQuote !== previous.aiQuote
    if (inputChanged) localDraftEditedRef.current = state.aiInput !== ''
    const next = { input: state.aiInput, quote: state.aiQuote }
    lastLocalRef.current = next
    const key = boundKeyRef.current
    if (key === null) return
    // Flush a pending keystroke before evaluating a clear, otherwise the stale-clear guard can
    // compare against an older shared value and resurrect old text.
    if (inputChanged && state.aiInput === '') flushDraft()
    const canonical = readTutorDraft(key)
    let nextCanonical = next
    if (inputChanged && state.aiInput === '' && canonical !== undefined && canonical.input !== '' && canonical.input !== previous.aiInput) {
      // A stale local clear (e.g. an old receipt for an older submission) must not erase a newer shared draft.
      nextCanonical = { input: canonical.input, quote: quoteChanged ? state.aiQuote : canonical.quote }
    }
    if (canonical === undefined || nextCanonical.input !== canonical.input || nextCanonical.quote !== canonical.quote) {
      if (inputChanged && state.aiInput !== '' && !quoteChanged) queueWrite(key, nextCanonical)
      else { flushDraft(); writeTutorDraft(key, nextCanonical) }
    }
  }), [store, flushDraft, queueWrite])

  useEffect(() => {
    const previousKey = boundKeyRef.current
    if (previousKey !== null && previousKey !== sharedKey) {
      flushDraft()
      writeTutorDraft(previousKey, lastLocalRef.current)
    }
    boundKeyRef.current = sharedKey
    localDraftEditedRef.current = false
    if (sharedKey === null) {
      const now = store.getState()
      lastLocalRef.current = { input: now.aiInput, quote: now.aiQuote }
      return undefined
    }
    const existing = readTutorDraft(sharedKey)
    const now = store.getState()
    if (existing !== undefined) {
      const sameDraft = now.aiInput === existing.input
      const sameQuote = now.aiQuote === existing.quote
      const canAdopt = now.aiInput === '' || sameDraft
      if (canAdopt && (!sameDraft || !sameQuote)) {
        applyingRemoteRef.current = true
        if (!sameDraft) now.setAiInput(existing.input)
        if (!sameQuote) now.setAiQuote(existing.quote)
        applyingRemoteRef.current = false
        lastLocalRef.current = { input: existing.input, quote: existing.quote }
      } else if (!canAdopt) {
        const initial = { input: now.aiInput, quote: now.aiQuote }
        localDraftEditedRef.current = initial.input !== ''
        lastLocalRef.current = initial
        writeTutorDraft(sharedKey, initial)
      } else {
        lastLocalRef.current = { input: existing.input, quote: existing.quote }
      }
    } else {
      const initial = { input: now.aiInput, quote: now.aiQuote }
      lastLocalRef.current = initial
      localDraftEditedRef.current = initial.input !== ''
      if (initial.input !== '' || initial.quote !== null) writeTutorDraft(sharedKey, initial)
    }
    const off = subscribeTutorDraft(sharedKey, () => {
      const latest = readTutorDraft(sharedKey)
      if (latest === undefined) return
      const state = store.getState()
      const nextInput = localDraftEditedRef.current ? state.aiInput : latest.input
      const nextQuote = latest.quote
      const pending = pendingWriteRef.current
      if (pending !== null && pending.key === sharedKey) {
        // A debounced local edit must carry the newest quote/remote state when it lands,
        // otherwise an older queued snapshot would erase a quote staged from another entry.
        pendingWriteRef.current = { key: sharedKey, snapshot: { input: nextInput, quote: nextQuote } }
      }
      if (nextInput === state.aiInput && nextQuote === state.aiQuote) {
        lastLocalRef.current = { input: nextInput, quote: nextQuote }
        return
      }
      applyingRemoteRef.current = true
      if (nextInput !== state.aiInput) state.setAiInput(nextInput)
      if (nextQuote !== state.aiQuote) state.setAiQuote(nextQuote)
      applyingRemoteRef.current = false
      lastLocalRef.current = { input: nextInput, quote: nextQuote }
    })
    return () => {
      // Unsubscribe first: flushing while still listening can feed the just-cleared next-lesson
      // store value back into lastLocalRef and overwrite the old lesson's pending draft.
      off()
      flushDraft()
    }
  }, [sharedKey, store, flushDraft])
  return { markLocalDraftEdit, flushDraft, markComposerOpen }
}
