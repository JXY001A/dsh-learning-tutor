import { NOTES_MUTATE_ROUTE, NOTES_ROUTE } from '@/shared/constants'
import type { NoteCreateInput, NoteUpdateInput, NotesSnapshot, PersonalNote } from '@/shared/types'
import { routeUrl } from '@/client/lib/host-route'
import { ApiRequestError } from '@/client/lib/lessons'

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function isNote(value: unknown): value is PersonalNote {
  if (value === null || typeof value !== 'object') return false
  const record = value as Partial<PersonalNote>
  return typeof record.id === 'string' && typeof record.title === 'string' && typeof record.body === 'string'
    && typeof record.revision === 'number' && typeof record.createdAt === 'string' && typeof record.updatedAt === 'string'
}

async function requestJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  let response: Response
  try {
    response = await fetch(url, {
      credentials: 'same-origin',
      cache: 'no-store',
      ...init,
      headers: {
        accept: 'application/json',
        ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(init.headers ?? {}),
      },
    })
  } catch (error) {
    throw new Error('fetch failed: ' + messageOf(error))
  }
  if (!response.ok) {
    let code: string | undefined
    let message: string | undefined
    try {
      const payload: unknown = await response.json()
      if (payload !== null && typeof payload === 'object') {
        const record = payload as { code?: unknown; error?: unknown; message?: unknown }
        if (typeof record.code === 'string') code = record.code
        else if (typeof record.error === 'string') code = record.error
        if (typeof record.message === 'string') message = record.message
      }
    } catch {
      // Not every error response carries JSON.
    }
    throw new ApiRequestError(
      ['HTTP ' + response.status, code, message].filter((part): part is string => typeof part === 'string' && part !== '').join(' · '),
      response.status,
      code,
    )
  }
  return response.json() as Promise<T>
}

/** Read the profile's personal notes, newest first. */
export async function loadNotes(signal?: AbortSignal): Promise<NotesSnapshot> {
  const data = await requestJson<unknown>(routeUrl(NOTES_ROUTE), { signal })
  const record = data as Partial<NotesSnapshot> | null
  if (record === null || typeof record !== 'object' || !Array.isArray(record.notes) || !record.notes.every(isNote)) {
    throw new Error('Unexpected notes payload')
  }
  return {
    notes: record.notes,
    fetchedAt: typeof record.fetchedAt === 'string' ? record.fetchedAt : new Date().toISOString(),
    warnings: Array.isArray(record.warnings) ? record.warnings.filter((item): item is string => typeof item === 'string') : [],
  }
}

async function mutateNote<T>(body: Record<string, unknown>): Promise<T> {
  return requestJson<T>(routeUrl(NOTES_MUTATE_ROUTE), {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

/** Create a note; optional course/lesson/source fields preserve capture context. */
export async function createNote(input: NoteCreateInput): Promise<PersonalNote> {
  const data = await mutateNote<{ note?: unknown }>({ action: 'create', ...input })
  if (!isNote(data.note)) throw new Error('Unexpected note response')
  return data.note
}

/** Update title/body (or optional fields) with revision-based conflict protection. */
export async function updateNote(id: string, expectedRevision: number, patch: NoteUpdateInput): Promise<PersonalNote> {
  const data = await mutateNote<{ note?: unknown }>({ action: 'update', id, expectedRevision, ...patch })
  if (!isNote(data.note)) throw new Error('Unexpected note response')
  return data.note
}

/** Delete a note; the caller must present the revision it last read. */
export async function deleteNote(id: string, expectedRevision: number): Promise<void> {
  const data = await mutateNote<{ deleted?: { id?: unknown } }>({ action: 'delete', id, expectedRevision })
  if (data.deleted?.id !== id) throw new Error('Unexpected note delete response')
}

/** Local search matching the Host's terms: every whitespace term must appear somewhere. */
export function noteMatchesQuery(note: PersonalNote, query: string): boolean {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (terms.length === 0) return true
  const haystack = [
    note.title,
    note.body,
    note.courseId,
    note.lessonId,
    note.courseTitle,
    note.lessonTitle,
    note.source?.quote,
    note.source?.heading,
    note.source?.fileName,
  ].filter((value): value is string => typeof value === 'string' && value !== '').join('\n').toLowerCase()
  return terms.every(term => haystack.includes(term))
}
