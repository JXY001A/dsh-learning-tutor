/**
 * Personal notes store.
 *
 * Notes live at <library-root>/notes/<noteId>.json, beside (never inside)
 * courses/ and .drafts/. Each note is written atomically with a revision so
 * plugin/app updates preserve user notes and do not touch course sources.
 */
import { randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { NoteSource, NotesSnapshot, PersonalNote } from '../shared/types.js'

export const NOTES_DIR_NAME = 'notes'
export const NOTES_SCHEMA_VERSION = 1
export const NOTE_TITLE_MAX = 200
export const NOTE_BODY_MAX = 20_000
export const NOTE_QUOTE_MAX = 5_000
export const NOTE_ASSOCIATION_MAX = 200
export const NOTES_BODY_LIMIT_BYTES = 256 * 1024

const NOTE_ID_RE = /^note-[a-z0-9]{16}$/
const ASSOCIATION_KEYS = ['courseId', 'lessonId', 'courseTitle', 'lessonTitle'] as const
const NOTE_KEYS = ['schemaVersion', 'id', 'title', 'body', ...ASSOCIATION_KEYS, 'source', 'createdAt', 'updatedAt', 'revision']

export class NotesError extends Error {
  readonly code: string
  readonly status: number
  constructor(code: string, message: string, status = 400) {
    super(message)
    this.name = 'NotesError'
    this.code = code
    this.status = status
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function has(record: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key)
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function requireString(value: unknown, field: string, max: number): string {
  if (typeof value !== 'string') throw new Error(field + ' must be a string')
  if (Array.from(value).length > max) throw new Error(field + ' is too long')
  return value
}

function normalizedTitle(value: unknown, field = 'title'): string {
  const title = requireString(value, field, NOTE_TITLE_MAX).trim()
  if (title === '') throw new Error(field + ' is required')
  return title
}

function normalizedBody(value: unknown, field = 'body'): string {
  if (typeof value !== 'string') throw new Error(field + ' must be a string')
  if (Array.from(value).length > NOTE_BODY_MAX) throw new Error(field + ' is too long')
  return value
}

function normalizedAssociation(value: unknown, field: string): string {
  const text = requireString(value, field, NOTE_ASSOCIATION_MAX).trim()
  if (text === '') throw new Error(field + ' must not be empty')
  return text
}

function optionalLineNumber(value: unknown, field: string): number | null {
  if (value === null || value === undefined) return null
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new Error(field + ' must be a non-negative integer or null')
  }
  return value
}

function normalizeSource(value: unknown): NoteSource {
  if (!isRecord(value)) throw new Error('source must be an object')
  if (value.kind !== 'selection') throw new Error('source.kind must be "selection"')
  if (value.sourceType !== 'readme' && value.sourceType !== 'code') {
    throw new Error('source.sourceType must be "readme" or "code"')
  }
  const quote = requireString(value.quote, 'source.quote', NOTE_QUOTE_MAX).trim()
  if (quote === '') throw new Error('source.quote is required')
  const source: NoteSource = { kind: 'selection', sourceType: value.sourceType, quote }
  if (value.heading !== undefined && value.heading !== null) {
    const heading = requireString(value.heading, 'source.heading', NOTE_ASSOCIATION_MAX).trim()
    if (heading !== '') source.heading = heading
  }
  if (value.headingId !== undefined && value.headingId !== null) {
    const headingId = requireString(value.headingId, 'source.headingId', NOTE_ASSOCIATION_MAX).trim()
    if (headingId !== '') source.headingId = headingId
  }
  if (has(value, 'lineStart')) source.lineStart = optionalLineNumber(value.lineStart, 'source.lineStart')
  if (has(value, 'lineEnd')) source.lineEnd = optionalLineNumber(value.lineEnd, 'source.lineEnd')
  if (has(value, 'fileIndex')) source.fileIndex = optionalLineNumber(value.fileIndex, 'source.fileIndex')
  if (value.fileName !== undefined && value.fileName !== null) {
    const fileName = requireString(value.fileName, 'source.fileName', NOTE_ASSOCIATION_MAX).trim()
    if (fileName !== '') source.fileName = fileName
  }
  return source
}

function validateStoredNote(value: unknown): PersonalNote {
  if (!isRecord(value)) throw new Error('note must be an object')
  for (const key of Object.keys(value)) {
    if (!NOTE_KEYS.includes(key)) throw new Error('unexpected field: ' + key)
  }
  if (value.schemaVersion !== NOTES_SCHEMA_VERSION) throw new Error('unsupported schemaVersion')
  if (typeof value.id !== 'string' || !NOTE_ID_RE.test(value.id)) throw new Error('invalid id')
  const title = normalizedTitle(value.title)
  const body = normalizedBody(value.body)
  if (typeof value.createdAt !== 'string' || Number.isNaN(Date.parse(value.createdAt))) throw new Error('invalid createdAt')
  if (typeof value.updatedAt !== 'string' || Number.isNaN(Date.parse(value.updatedAt))) throw new Error('invalid updatedAt')
  if (typeof value.revision !== 'number' || !Number.isInteger(value.revision) || value.revision < 0) throw new Error('invalid revision')
  const note: PersonalNote = {
    schemaVersion: NOTES_SCHEMA_VERSION,
    id: value.id,
    title,
    body,
    createdAt: value.createdAt,
    updatedAt: value.updatedAt,
    revision: value.revision,
  }
  for (const key of ASSOCIATION_KEYS) {
    if (!has(value, key)) continue
    note[key] = normalizedAssociation(value[key], key)
  }
  if (has(value, 'source')) note.source = normalizeSource(value.source)
  return note
}

export function notesDirectory(root: string): string {
  return join(root, NOTES_DIR_NAME)
}

function notePath(root: string, id: string): string {
  return join(notesDirectory(root), id + '.json')
}

function safeNoteId(value: unknown): string {
  if (typeof value !== 'string' || !NOTE_ID_RE.test(value)) {
    throw new NotesError('invalid-note-id', 'note id is not valid')
  }
  return value
}

function noteId(): string {
  return 'note-' + randomUUID().replaceAll('-', '').slice(0, 16)
}

async function writeNoteAtomic(path: string, note: PersonalNote): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const temp = path + '.tmp-' + randomUUID()
  try {
    await writeFile(temp, JSON.stringify(note, null, 2) + '\n', 'utf8')
    await rename(temp, path)
  } catch (error) {
    await rm(temp, { force: true }).catch(() => undefined)
    throw error
  }
}

async function readNote(path: string, expectedId: string): Promise<PersonalNote> {
  const raw: unknown = JSON.parse(await readFile(path, 'utf8'))
  const note = validateStoredNote(raw)
  if (note.id !== expectedId) throw new Error('note id does not match its file name')
  return note
}

function queryTokens(query: string): string[] {
  return query.trim().toLowerCase().split(/\s+/).filter(Boolean)
}

/** Case-insensitive search across title, body, association labels and captured source. */
export function noteMatchesQuery(note: PersonalNote, query: string): boolean {
  const tokens = queryTokens(query)
  if (tokens.length === 0) return true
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
  return tokens.every(token => haystack.includes(token))
}

/** List notes newest-first, optionally filtered by a search query. */
export async function listNotes(root: string, query = '', now: Date = new Date()): Promise<NotesSnapshot> {
  const directory = notesDirectory(root)
  let entries: Array<{ name: string; isFile(): boolean }> = []
  try {
    entries = await readdir(directory, { withFileTypes: true })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  const warnings: string[] = []
  const notes: PersonalNote[] = []
  for (const entry of entries.filter(item => item.isFile() && item.name.endsWith('.json') && !item.name.startsWith('.')).sort((a, b) => a.name.localeCompare(b.name))) {
    const id = entry.name.slice(0, -'.json'.length)
    try {
      if (!NOTE_ID_RE.test(id)) throw new Error('invalid id')
      notes.push(await readNote(join(directory, entry.name), id))
    } catch (error) {
      warnings.push(entry.name + ': ' + messageOf(error))
    }
  }
  notes.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt) || right.createdAt.localeCompare(left.createdAt) || left.id.localeCompare(right.id))
  return {
    notes: query.trim() === '' ? notes : notes.filter(note => noteMatchesQuery(note, query)),
    fetchedAt: now.toISOString(),
    warnings,
  }
}

/** Create one note. The caller never chooses the id or timestamps. */
export async function createNote(root: string, input: unknown, now: Date = new Date()): Promise<PersonalNote> {
  try {
    if (!isRecord(input)) throw new Error('note input must be an object')
    const title = normalizedTitle(input.title)
    const body = has(input, 'body') ? normalizedBody(input.body) : ''
    const source = has(input, 'source') && input.source !== null && input.source !== undefined
      ? normalizeSource(input.source)
      : undefined
    const timestamp = now.toISOString()
    const note: PersonalNote = {
      schemaVersion: NOTES_SCHEMA_VERSION,
      id: noteId(),
      title,
      body,
      createdAt: timestamp,
      updatedAt: timestamp,
      revision: 0,
    }
    for (const key of ASSOCIATION_KEYS) {
      if (has(input, key) && input[key] !== null && input[key] !== undefined) note[key] = normalizedAssociation(input[key], key)
    }
    if (source !== undefined) note.source = source
    await writeNoteAtomic(notePath(root, note.id), note)
    return note
  } catch (error) {
    if (error instanceof NotesError) throw error
    throw new NotesError('invalid-note', messageOf(error))
  }
}

const noteMutationQueues = new Map<string, Promise<void>>()

/** Serialize mutations for one note file so revision checks cannot race. */
async function withNoteMutationLock<T>(path: string, task: () => Promise<T>): Promise<T> {
  const previous = noteMutationQueues.get(path) ?? Promise.resolve()
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  const queued = previous.then(() => gate)
  noteMutationQueues.set(path, queued)
  await previous
  try {
    return await task()
  } finally {
    release()
    if (noteMutationQueues.get(path) === queued) noteMutationQueues.delete(path)
  }
}

/** Update one note with optimistic revision checking. */
export async function updateNote(root: string, input: unknown, now: Date = new Date()): Promise<PersonalNote> {
  try {
    if (!isRecord(input)) throw new Error('note update must be an object')
    const id = safeNoteId(input.id)
    const expectedRevision = input.expectedRevision
    if (typeof expectedRevision !== 'number' || !Number.isInteger(expectedRevision) || expectedRevision < 0) {
      throw new Error('expectedRevision must be a non-negative integer')
    }
    const path = notePath(root, id)
    return await withNoteMutationLock(path, async () => {
      let existing: PersonalNote
      try {
        existing = await readNote(path, id)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new NotesError('note-not-found', 'note does not exist', 404)
        throw error
      }
      if (expectedRevision !== existing.revision) {
        throw new NotesError('revision-conflict', `note revision is ${existing.revision}, not ${expectedRevision}`, 409)
      }
      const next: PersonalNote = {
        schemaVersion: NOTES_SCHEMA_VERSION,
        id: existing.id,
        title: has(input, 'title') ? normalizedTitle(input.title) : existing.title,
        body: has(input, 'body') ? normalizedBody(input.body) : existing.body,
        createdAt: existing.createdAt,
        updatedAt: now.toISOString(),
        revision: existing.revision + 1,
      }
      for (const key of ASSOCIATION_KEYS) {
        if (!has(input, key)) {
          if (existing[key] !== undefined) next[key] = existing[key]
        } else if (input[key] !== null) {
          next[key] = normalizedAssociation(input[key], key)
        }
      }
      if (!has(input, 'source')) {
        if (existing.source !== undefined) next.source = existing.source
      } else if (input.source !== null) {
        next.source = normalizeSource(input.source)
      }
      await writeNoteAtomic(path, next)
      return next
    })
  } catch (error) {
    if (error instanceof NotesError) throw error
    throw new NotesError('invalid-note', messageOf(error))
  }
}

/** Delete one note with optimistic revision checking. */
export async function deleteNote(root: string, input: unknown): Promise<{ id: string }> {
  if (!isRecord(input)) throw new NotesError('invalid-note', 'note delete input must be an object')
  const id = safeNoteId(input.id)
  const expectedRevision = input.expectedRevision
  if (typeof expectedRevision !== 'number' || !Number.isInteger(expectedRevision) || expectedRevision < 0) {
    throw new NotesError('invalid-note', 'expectedRevision must be a non-negative integer')
  }
  const path = notePath(root, id)
  return withNoteMutationLock(path, async () => {
    let existing: PersonalNote
    try {
      existing = await readNote(path, id)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new NotesError('note-not-found', 'note does not exist', 404)
      throw new NotesError('invalid-note', messageOf(error))
    }
    if (expectedRevision !== existing.revision) {
      throw new NotesError('revision-conflict', `note revision is ${existing.revision}, not ${expectedRevision}`, 409)
    }
    await rm(path, { force: true })
    return { id }
  })
}
