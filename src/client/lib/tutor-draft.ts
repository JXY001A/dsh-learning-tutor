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
  /** Opening a composer on an already-populated draft claims that draft locally so another entry cannot overwrite it silently. */
  markComposerOpen: () => void
}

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
  const markLocalDraftEdit = useCallback(() => { localDraftEditedRef.current = true }, [])
  const markComposerOpen = useCallback(() => { if (store.getState().aiInput !== '') localDraftEditedRef.current = true }, [store])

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
    const canonical = readTutorDraft(key)
    let nextCanonical = next
    if (inputChanged && state.aiInput === '' && canonical !== undefined && canonical.input !== '' && canonical.input !== previous.aiInput) {
      // A stale local clear (e.g. an old receipt for an older submission) must not erase a newer shared draft.
      nextCanonical = { input: canonical.input, quote: quoteChanged ? state.aiQuote : canonical.quote }
    }
    if (canonical === undefined || nextCanonical.input !== canonical.input || nextCanonical.quote !== canonical.quote) writeTutorDraft(key, nextCanonical)
  }), [store])

  useEffect(() => {
    const previousKey = boundKeyRef.current
    if (previousKey !== null && previousKey !== sharedKey) writeTutorDraft(previousKey, lastLocalRef.current)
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
    return subscribeTutorDraft(sharedKey, () => {
      const latest = readTutorDraft(sharedKey)
      if (latest === undefined) return
      const state = store.getState()
      const nextInput = localDraftEditedRef.current ? state.aiInput : latest.input
      const nextQuote = latest.quote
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
  }, [sharedKey, store])
  return { markLocalDraftEdit, markComposerOpen }
}
