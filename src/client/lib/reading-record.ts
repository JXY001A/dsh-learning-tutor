import { loadDiagnosticsCached } from '@/client/lib/diagnostics-cache'

export const READING_RECORD_STORAGE_KEY = 'dsh.learning-tutor.reading.v1'

export interface ReadingRecordInput {
  courseId: string
  courseTitle: string
  lessonId: string
  lessonKey: string
  lessonTitle: string
  lessonNumber: string
}

export interface ReadingEntry extends ReadingRecordInput {
  readAt: string
}

interface ReadingStorage {
  version: 1
  profiles: Record<string, Record<string, ReadingEntry>>
}

function readStorage(): ReadingStorage {
  try {
    const raw = globalThis.localStorage?.getItem(READING_RECORD_STORAGE_KEY)
    if (!raw) return { version: 1, profiles: {} }
    const parsed = JSON.parse(raw) as { version?: unknown; profiles?: unknown }
    if (parsed === null || typeof parsed !== 'object' || parsed.version !== 1) return { version: 1, profiles: {} }
    const profiles = parsed.profiles
    if (profiles === null || typeof profiles !== 'object' || Array.isArray(profiles)) return { version: 1, profiles: {} }
    return { version: 1, profiles: profiles as Record<string, Record<string, ReadingEntry>> }
  } catch {
    return { version: 1, profiles: {} }
  }
}

function writeStorage(storage: ReadingStorage): void {
  try {
    globalThis.localStorage?.setItem(READING_RECORD_STORAGE_KEY, JSON.stringify(storage))
  } catch {
    // Storage may be unavailable; reading records are best-effort.
  }
}

function entriesForProfile(profileKey: string): ReadingEntry[] {
  const table = readStorage().profiles[profileKey]
  if (table === null || typeof table !== 'object') return []
  return Object.values(table).filter((entry): entry is ReadingEntry =>
    entry !== null && typeof entry === 'object'
    && typeof entry.courseId === 'string' && typeof entry.lessonKey === 'string'
    && typeof entry.readAt === 'string' && !Number.isNaN(Date.parse(entry.readAt)),
  )
}

/** Record that a real lesson from the formal library was opened. Drafts are never recorded. */
export async function recordReading(input: ReadingRecordInput): Promise<void> {
  let profileKey: string
  try {
    profileKey = (await loadDiagnosticsCached()).profileKey
  } catch {
    return
  }
  if (typeof profileKey !== 'string' || profileKey === '') return
  const storage = readStorage()
  const table = storage.profiles[profileKey] ?? {}
  const latest = entriesForProfile(profileKey).sort((left, right) => right.readAt.localeCompare(left.readAt))[0]
  let readAtMs = Date.now()
  const latestMs = latest === undefined ? Number.NaN : Date.parse(latest.readAt)
  if (Number.isFinite(latestMs) && latestMs >= readAtMs) readAtMs = latestMs + 1
  table[input.courseId] = { ...input, readAt: new Date(readAtMs).toISOString() }
  storage.profiles[profileKey] = table
  writeStorage(storage)
}

/** Reading entry for each course in this profile, newest first. */
export async function loadReadingEntries(): Promise<ReadingEntry[]> {
  let profileKey: string
  try {
    profileKey = (await loadDiagnosticsCached()).profileKey
  } catch {
    return []
  }
  if (typeof profileKey !== 'string' || profileKey === '') return []
  return entriesForProfile(profileKey).sort((left, right) => right.readAt.localeCompare(left.readAt))
}
