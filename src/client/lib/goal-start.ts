export const GOAL_START_STORAGE_KEY = 'dsh.learning-tutor.goalStart.v1'

export type GoalStartPhase =
  | 'submitting'
  | 'waiting'
  | 'draft_created'
  | 'timed_out'
  | 'needs_recheck'
  | 'retryable_error'

export interface GoalStartPrefs {
  background: string
  style: string
  size: string
  language: string
}

export interface GoalStartIntent {
  clientRequestId: string
  profileKey: string
  fingerprint: string
  goal: string
  learnerBackground?: string
  constraints?: string
  prefs?: GoalStartPrefs
  sessionId: string | null
  promptRequestId?: string
  phase: GoalStartPhase
  editing?: boolean
  startedAt: string
  updatedAt: string
  error?: string
}

interface GoalStartStorage {
  version: 1
  profiles: Record<string, GoalStartIntent>
}

function readStorage(): GoalStartStorage {
  try {
    const raw = globalThis.localStorage?.getItem(GOAL_START_STORAGE_KEY)
    if (!raw) return { version: 1, profiles: {} }
    const parsed = JSON.parse(raw) as { version?: unknown; profiles?: unknown }
    if (parsed === null || typeof parsed !== 'object' || parsed.version !== 1) return { version: 1, profiles: {} }
    if (parsed.profiles === null || typeof parsed.profiles !== 'object' || Array.isArray(parsed.profiles)) {
      return { version: 1, profiles: {} }
    }
    return { version: 1, profiles: parsed.profiles as Record<string, GoalStartIntent> }
  } catch {
    return { version: 1, profiles: {} }
  }
}

function writeStorage(storage: GoalStartStorage): void {
  try {
    globalThis.localStorage?.setItem(GOAL_START_STORAGE_KEY, JSON.stringify(storage))
  } catch {
    // Persistence is best-effort; the in-memory flow still works for this mount.
  }
}

export function goalStartFingerprint(goal: string, prefs: GoalStartPrefs): string {
  return JSON.stringify([goal.trim(), prefs.background, prefs.style, prefs.size, prefs.language])
}

export function newGoalStartRequestId(): string {
  const cryptoValue = globalThis.crypto
  if (cryptoValue !== undefined && typeof cryptoValue.randomUUID === 'function') return cryptoValue.randomUUID()
  return 'req-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12)
}

export function readGoalStart(profileKey: string): GoalStartIntent | null {
  if (profileKey === '' || profileKey === 'unknown') return null
  const intent = readStorage().profiles[profileKey]
  if (intent === null || typeof intent !== 'object') return null
  if (typeof intent.clientRequestId !== 'string' || intent.clientRequestId === ''
    || typeof intent.goal !== 'string' || intent.goal === ''
    || typeof intent.startedAt !== 'string' || typeof intent.phase !== 'string') {
    return null
  }
  return intent
}

export function saveGoalStart(intent: GoalStartIntent): void {
  if (intent.profileKey === '' || intent.profileKey === 'unknown') return
  const storage = readStorage()
  storage.profiles[intent.profileKey] = { ...intent, updatedAt: new Date().toISOString() }
  writeStorage(storage)
}

export function clearGoalStart(profileKey: string, clientRequestId?: string): void {
  const storage = readStorage()
  const current = storage.profiles[profileKey]
  if (current === undefined) return
  if (clientRequestId !== undefined && current.clientRequestId !== clientRequestId) return
  delete storage.profiles[profileKey]
  writeStorage(storage)
}
