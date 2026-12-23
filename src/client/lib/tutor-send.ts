/**
 * Shared, module-scoped tutor send state.
 *
 * Full-width and right-sidebar entries are separate React mounts, so their send
 * locks and pending confirmations must live outside component state. Entries are
 * keyed by profile + course (or an ephemeral per-mount key when no profile is
 * available in isolated component tests) and survive unmount so another entry
 * for the same course cannot submit a duplicate while a request is unconfirmed.
 */
import type { ChatSnapshot, QuoteSelection } from '@/client/types'
import { TUTOR_MARKER } from '@/shared/constants'
import { extractTutorRequestId, nodeText, unwrapTutorWireText } from '@/client/lib/tutor'
import { resetTutorDraftRegistryForTests } from '@/client/lib/tutor-draft'

export interface TutorSubmissionSnapshot {
  input: string
  quote: QuoteSelection | null
  lessonKey: string
}

export interface SharedTutorSend {
  key: string
  profileKey: string | null
  courseId: string
  requestId: string
  ownerId: string
  lessonKey: string
  prompt: string
  submission: TutorSubmissionSnapshot | null
  clearSelection: boolean
  ephemeral: boolean
  phase: 'sending' | 'pending'
  startedAt: number
  pendingAt: number | null
  recoverableAt: number | null
}

export interface TutorSendState {
  active: SharedTutorSend | null
  confirmed: SharedTutorSend | null
}

export const EMPTY_TUTOR_SEND_STATE: TutorSendState = Object.freeze({ active: null, confirmed: null })

interface ReserveTutorSendInput {
  key: string
  profileKey: string | null
  courseId: string
  requestId: string
  ownerId: string
  lessonKey: string
  prompt: string
  submission: TutorSubmissionSnapshot | null
  clearSelection: boolean
  ephemeral: boolean
}

interface TutorSendTimings {
  receiptTimeoutMs: number
  pendingRecoveryMs: number
}

const states = new Map<string, TutorSendState>()
const listeners = new Map<string, Set<() => void>>()
const timers = new Map<string, Array<ReturnType<typeof globalThis.setTimeout>>>()

let requestSequence = 0
export function createTutorRequestId(): string {
  requestSequence += 1
  return 'tutor-req-' + Date.now().toString(36) + '-' + requestSequence.toString(36) + '-' + Math.random().toString(36).slice(2, 8)
}

export function tutorSendKey(profileKey: string | null, courseId: string, ownerId: string): string {
  return profileKey !== null && profileKey !== '' ? profileKey + '::' + courseId : 'local:' + ownerId + '::' + courseId
}

function notify(key: string): void {
  const listenersForKey = listeners.get(key)
  if (listenersForKey === undefined) return
  for (const listener of [...listenersForKey]) listener()
}

function clearTimers(key: string): void {
  const activeTimers = timers.get(key)
  if (activeTimers === undefined) return
  for (const timer of activeTimers) globalThis.clearTimeout(timer)
  timers.delete(key)
}

function writeState(key: string, state: TutorSendState): void {
  if (state.active === null && state.confirmed === null) states.delete(key)
  else states.set(key, state)
  notify(key)
}

export function getTutorSendState(key: string): TutorSendState {
  return states.get(key) ?? EMPTY_TUTOR_SEND_STATE
}

export function subscribeTutorSend(key: string, listener: () => void): () => void {
  let listenersForKey = listeners.get(key)
  if (listenersForKey === undefined) {
    listenersForKey = new Set()
    listeners.set(key, listenersForKey)
  }
  listenersForKey.add(listener)
  return () => {
    const current = listeners.get(key)
    if (current === undefined) return
    current.delete(listener)
    if (current.size === 0) listeners.delete(key)
  }
}

/** Atomically reserve the single send slot for this profile+course before async session creation. */
export function reserveTutorSend(input: ReserveTutorSendInput, timing: TutorSendTimings): SharedTutorSend | null {
  if (getTutorSendState(input.key).active !== null) return null
  clearTimers(input.key)
  const now = Date.now()
  const active: SharedTutorSend = {
    ...input,
    phase: 'sending',
    startedAt: now,
    pendingAt: null,
    recoverableAt: null,
  }
  states.set(input.key, { active, confirmed: null })
  const pendingTimer = globalThis.setTimeout(() => {
    const state = states.get(input.key)
    if (state === undefined || state.active === null || state.active.requestId !== active.requestId) return
    const pendingAt = Date.now()
    const pending: SharedTutorSend = {
      ...state.active,
      phase: 'pending',
      pendingAt,
      recoverableAt: pendingAt + timing.pendingRecoveryMs,
    }
    states.set(input.key, { active: pending, confirmed: null })
    notify(input.key)
    const recoverableDelay = Math.max(0, (pending.recoverableAt ?? pendingAt) - Date.now()) + 10
    const recoveryTimer = globalThis.setTimeout(() => {
      const live = states.get(input.key)?.active
      if (live === undefined || live === null || live.requestId !== pending.requestId) return
      // New object identity so useSyncExternalStore subscribers re-render for the recovery action.
      states.set(input.key, { active: { ...live }, confirmed: null })
      notify(input.key)
    }, recoverableDelay)
    const currentTimers = timers.get(input.key) ?? []
    timers.set(input.key, [...currentTimers, recoveryTimer])
  }, timing.receiptTimeoutMs)
  timers.set(input.key, [pendingTimer])
  notify(input.key)
  return active
}

/** Release a reservation when the send itself failed before acceptance. */
export function failTutorSend(key: string, requestId: string): boolean {
  const state = states.get(key)
  if (state === undefined || state.active === null || state.active.requestId !== requestId) return false
  clearTimers(key)
  writeState(key, { active: null, confirmed: null })
  return true
}

/** Atomically settle an exact receipt, keeping a tombstone so only the owner mount clears its draft. */
export function confirmTutorSend(key: string, requestId: string): SharedTutorSend | null {
  const state = states.get(key)
  if (state === undefined || state.active === null || state.active.requestId !== requestId) return null
  const confirmed = state.active
  clearTimers(key)
  writeState(key, { active: null, confirmed })
  return confirmed
}

export function acknowledgeTutorSendConfirmation(key: string, requestId: string): void {
  const state = states.get(key)
  if (state === undefined || state.confirmed === null || state.confirmed.requestId !== requestId) return
  writeState(key, { active: null, confirmed: null })
}

/** User-driven manual recovery: only after the recoverable window and only the active request. */
export function releaseTutorSend(key: string, requestId: string): boolean {
  const state = states.get(key)
  if (state === undefined || state.active === null || state.active.requestId !== requestId) return false
  if (state.active.phase !== 'pending' || state.active.recoverableAt === null || Date.now() < state.active.recoverableAt) return false
  clearTimers(key)
  writeState(key, { active: null, confirmed: null })
  return true
}

export function tutorSendRecoverable(entry: SharedTutorSend): boolean {
  return entry.phase === 'pending' && entry.recoverableAt !== null && Date.now() >= entry.recoverableAt
}

function normalizePromptText(text: string): string {
  return text.replace(/\r\n?/g, '\n').trim()
}

/** A receipt must be a tutor user node with the exact request id AND the exact submitted prompt. */
export function tutorReceiptMatches(snapshot: ChatSnapshot, entry: SharedTutorSend): boolean {
  const nodes = snapshot.legacy?.nodes
  if (!Array.isArray(nodes)) return false
  const expectedPrompt = normalizePromptText(entry.prompt)
  for (const node of nodes) {
    if (node.kind !== 'user' && node.kind !== 'steering') continue
    const text = nodeText(node)
    if (!text.includes(TUTOR_MARKER)) continue
    if (extractTutorRequestId(text) !== entry.requestId) continue
    if (normalizePromptText(unwrapTutorWireText(text)) === expectedPrompt) return true
  }
  return false
}

/** Ephemeral local reservations are cleared only when their owning mount unmounts. */
export function disposeTutorSendsForOwner(ownerId: string): void {
  for (const [key, state] of [...states.entries()]) {
    const activeEphemeral = state.active?.ephemeral === true && state.active.ownerId === ownerId
    const confirmedEphemeral = state.confirmed?.ephemeral === true && state.confirmed.ownerId === ownerId
    if (!activeEphemeral && !confirmedEphemeral) continue
    clearTimers(key)
    writeState(key, { active: null, confirmed: null })
  }
}

/** Test hook shared with resetTutorSessionRegistryForTests(). */
export function resetTutorSendRegistryForTests(): void {
  resetTutorDraftRegistryForTests()
  for (const key of [...timers.keys()]) clearTimers(key)
  states.clear()
  for (const key of [...listeners.keys()]) notify(key)
  listeners.clear()
}
