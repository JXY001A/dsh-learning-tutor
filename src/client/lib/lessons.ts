import {
  AUTHOR_CONFIRM_ROUTE,
  AUTHOR_CONTINUE_ROUTE,
  AUTHOR_DRAFTS_ROUTE,
  AUTHOR_GENERATE_ROUTE,
  AUTHOR_REGENERATE_FIRST_ROUTE,
  AUTHOR_PUBLISH_ROUTE,
  AUTHOR_REBIND_ROUTE,
  AUTHOR_START_ROUTE,
  AUTHOR_STATUS_ROUTE,
  AUTHOR_STOP_ROUTE,
  AUTHOR_STYLE_ROUTE,
  DIAGNOSTICS_ROUTE,
  IMPORT_PREVIEW_ROUTE,
  IMPORT_ROUTE,
  LIBRARY_ROUTE,
} from '@/shared/constants'
import type {
  CourseDraftView,
  CourseDraftSnapshot,
  CourseDraftStatusSnapshot,
  LegacyImportResult,
  LegacyPreviewResult,
  LibrarySnapshot,
} from '@/shared/types'
import type { LibraryLoadError, LoadErrorKind } from '@/client/types'

interface DshTransportGlobal {
  __DSH_TRANSPORT__?: { streamBaseUrl?: string }
}

/** Resolve an authenticated same-origin route for web and desktop carriers. */
export function routeUrl(route: string): string {
  try {
    const location = globalThis.location
    if (location && (location.protocol === 'http:' || location.protocol === 'https:')) {
      return new URL(route, location.origin).toString()
    }
    // Desktop loads the app from dsh-app://app. That protocol forwards
    // same-origin requests to the local host with its auth cookie.
    if (location && location.protocol === 'dsh-app:') {
      return new URL(route, location.href).toString()
    }
    const transport = (globalThis as typeof globalThis & DshTransportGlobal).__DSH_TRANSPORT__
    if (transport && typeof transport.streamBaseUrl === 'string' && transport.streamBaseUrl !== '') {
      return new URL(route, transport.streamBaseUrl).toString()
    }
  } catch {
    // Fall through to the absolute path; fetch resolves it against the page.
  }
  return route
}

export interface HostDiagnostics {
  pluginVersion: string
  hostBuildId: string
  protocolVersion: string
  profileKey: string
  tutorPreset: string
  runtime: string
}

/** Read Host version/build/profile facts for diagnostics and profile-scoped tutor session mapping. */
export async function loadDiagnostics(signal?: AbortSignal): Promise<HostDiagnostics> {
  const data = await fetchJson<unknown>(routeUrl(DIAGNOSTICS_ROUTE), { signal })
  const record = data as Partial<HostDiagnostics> | null
  if (record === null || typeof record !== 'object'
    || typeof record.hostBuildId !== 'string' || typeof record.protocolVersion !== 'string'
    || typeof record.profileKey !== 'string' || typeof record.pluginVersion !== 'string') {
    throw new Error('Unexpected diagnostics payload')
  }
  return record as HostDiagnostics
}

/** The authenticated URL of the unified library snapshot. */
export function libraryUrl(): string {
  return routeUrl(LIBRARY_ROUTE)
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError'
}

/** A library-load failure that already knows its user-actionable category. */
export class LibraryRequestError extends Error {
  readonly kind: LoadErrorKind
  readonly status?: number
  readonly code?: string

  constructor(message: string, kind: LoadErrorKind, status?: number, code?: string) {
    super(message)
    this.name = 'LibraryRequestError'
    this.kind = kind
    this.status = status
    this.code = code
  }
}

async function readErrorBody(response: Response): Promise<{ code?: string; message?: string }> {
  try {
    const payload: unknown = await response.json()
    if (payload !== null && typeof payload === 'object') {
      const record = payload as { code?: unknown; error?: unknown; message?: unknown }
      const code = typeof record.code === 'string'
        ? record.code
        : typeof record.error === 'string' ? record.error : undefined
      return {
        ...(code === undefined ? {} : { code }),
        ...(typeof record.message === 'string' ? { message: record.message } : {}),
      }
    }
  } catch {
    // Not every route's error is JSON (for example a bare 404 from the web server).
  }
  return {}
}

function errorKindFor(status: number, code?: string): LoadErrorKind {
  if (status === 401 || status === 403) return 'auth'
  if (status === 404) return 'route'
  if (code === 'library-profile-unresolved' || code === 'library-profile-invalid' || code === 'library-home-invalid') return 'profile'
  if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS' || code === 'ENOTDIR') return 'filesystem'
  return status >= 500 ? 'server' : 'unknown'
}

function errorDetailText(status: number, detail: { code?: string; message?: string }): string {
  return ['HTTP ' + status, detail.code, detail.message].filter((part): part is string => typeof part === 'string' && part !== '').join(' · ')
}

export class ApiRequestError extends Error {
  readonly status: number
  readonly code?: string

  constructor(message: string, status: number, code?: string) {
    super(message)
    this.name = 'ApiRequestError'
    this.status = status
    this.code = code
  }
}

async function fetchJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(url, {
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { accept: 'application/json', ...(init.headers ?? {}) },
    ...init,
  })
  if (!response.ok) {
    const detail = await readErrorBody(response)
    throw new ApiRequestError(
      errorDetailText(response.status, detail),
      response.status,
      detail.code,
    )
  }
  return response.json() as Promise<T>
}

function isLibrarySnapshot(value: unknown): value is LibrarySnapshot {
  return value !== null
    && typeof value === 'object'
    && Array.isArray((value as { courses?: unknown }).courses)
}

/** Fetch and validate the unified library snapshot, classifying known failures. */
export async function loadLibrary(signal?: AbortSignal): Promise<LibrarySnapshot> {
  let response: Response
  try {
    response = await fetch(libraryUrl(), {
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { accept: 'application/json' },
      signal,
    })
  } catch (error) {
    if (isAbortError(error)) throw error
    throw new LibraryRequestError('fetch failed: ' + messageOf(error), 'network')
  }
  if (!response.ok) {
    const detail = await readErrorBody(response)
    throw new LibraryRequestError(
      errorDetailText(response.status, detail),
      errorKindFor(response.status, detail.code),
      response.status,
      detail.code,
    )
  }
  let data: unknown
  try {
    data = await response.json()
  } catch (error) {
    throw new LibraryRequestError('invalid JSON: ' + messageOf(error), 'parse', response.status)
  }
  if (!isLibrarySnapshot(data)) {
    throw new LibraryRequestError('unexpected library payload', 'parse', response.status)
  }
  return data
}

/** Turn any thrown library-load error into the state the error panel renders. */
export function toLoadError(error: unknown): LibraryLoadError {
  if (error instanceof LibraryRequestError) {
    return {
      kind: error.kind,
      message: error.message,
      ...(error.status === undefined ? {} : { status: error.status }),
      ...(error.code === undefined ? {} : { code: error.code }),
    }
  }
  return { kind: 'unknown', message: messageOf(error) }
}

/** Read the legacy import preview (no write happens here). */
export async function loadLegacyPreview(): Promise<LegacyPreviewResult> {
  const data = await fetchJson<unknown>(routeUrl(IMPORT_PREVIEW_ROUTE))
  if (data === null || typeof data !== 'object') throw new Error('Unexpected import preview payload')
  return data as LegacyPreviewResult
}

/** Confirm copying the previewed legacy course into the library. */
export async function importLegacy(previewToken: string): Promise<{ imported: LegacyImportResult; library: LibrarySnapshot }> {
  const data = await fetchJson<unknown>(routeUrl(IMPORT_ROUTE), {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ confirm: true, previewToken }),
  })
  if (data === null || typeof data !== 'object' || !isLibrarySnapshot((data as { library?: unknown }).library)) {
    throw new Error('Unexpected import response')
  }
  return data as { imported: LegacyImportResult; library: LibrarySnapshot }
}

export interface AuthorActionResponse {
  draft: CourseDraftView
  library: LibrarySnapshot
  started: boolean
  continuationError?: string
}

async function authorAction(route: string, draftId: string, revision: number, extra: Record<string, unknown> = {}): Promise<AuthorActionResponse> {
  const data = await fetchJson<unknown>(routeUrl(route), {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ draftId, revision, ...extra }),
  })
  if (data === null || typeof data !== 'object'
    || !isLibrarySnapshot((data as { library?: unknown }).library)
    || (data as { draft?: unknown }).draft === null
    || typeof (data as { draft?: unknown }).draft !== 'object') {
    throw new Error('Unexpected authoring response')
  }
  return data as AuthorActionResponse
}

/** Owner-only UI action: confirm the reviewed outline revision and request continuation. */
export function confirmDraftOutline(draftId: string, revision: number): Promise<AuthorActionResponse> {
  return authorAction(AUTHOR_CONFIRM_ROUTE, draftId, revision)
}

/** Owner-only UI action: retry/continue first-lesson generation for the confirmed revision. */
export function continueFirstLesson(draftId: string, revision: number): Promise<AuthorActionResponse> {
  return authorAction(AUTHOR_CONTINUE_ROUTE, draftId, revision)
}

/** Owner-only action: create a new Course Author preset session and continue this draft. */
export function rebindFirstLessonSession(draftId: string, revision: number): Promise<AuthorActionResponse> {
  return authorAction(AUTHOR_REBIND_ROUTE, draftId, revision, { confirm: true })
}

/** Owner-only action: after reviewing the first lesson, generate the remaining outline lessons. */
export function generateRemainingLessons(draftId: string, revision: number): Promise<AuthorActionResponse> {
  return authorAction(AUTHOR_GENERATE_ROUTE, draftId, revision)
}

/** Owner-only action: revalidate the complete draft and save it into the formal library. */
export function regenerateFirstLesson(draftId: string, revision: number): Promise<AuthorActionResponse> {
  return authorAction(AUTHOR_REGENERATE_FIRST_ROUTE, draftId, revision)
}
export function saveDraftToLibrary(draftId: string, revision: number): Promise<AuthorActionResponse> {
  return authorAction(AUTHOR_PUBLISH_ROUTE, draftId, revision, { confirm: true })
}

/** Owner-only action: store natural-language teaching style feedback for later lessons. */
export function adjustDraftStyle(draftId: string, revision: number, feedback: string): Promise<AuthorActionResponse> {
  return authorAction(AUTHOR_STYLE_ROUTE, draftId, revision, { feedback })
}

/** Owner-only action: stop the active generation run; old attempts can no longer submit. */
export function stopDraftGeneration(draftId: string, revision: number): Promise<AuthorActionResponse> {
  return authorAction(AUTHOR_STOP_ROUTE, draftId, revision)
}

/** Minimal polling payload: only draft status fields, never full courses or lesson text. */
export async function loadDraftStatuses(signal?: AbortSignal): Promise<CourseDraftStatusSnapshot> {
  const data = await fetchJson<unknown>(routeUrl(AUTHOR_STATUS_ROUTE), { signal })
  if (data === null || typeof data !== 'object'
    || typeof (data as { version?: unknown }).version !== 'string'
    || !Array.isArray((data as { drafts?: unknown }).drafts)) {
    throw new Error('Unexpected draft status payload')
  }
  return data as CourseDraftStatusSnapshot
}

/** Draft-only data; lets an active generation update without reloading formal courses. */
export async function loadDraftSnapshot(signal?: AbortSignal): Promise<CourseDraftSnapshot> {
  const data = await fetchJson<unknown>(routeUrl(AUTHOR_DRAFTS_ROUTE), { signal })
  if (data === null || typeof data !== 'object'
    || !Array.isArray((data as { drafts?: unknown }).drafts)
    || !Array.isArray((data as { draftCourses?: unknown }).draftCourses)) {
    throw new Error('Unexpected draft snapshot payload')
  }
  return data as CourseDraftSnapshot
}


export interface StartCourseInput {
  clientRequestId: string
  goal: string
  learnerBackground?: string
  constraints?: string
}

export interface StartCourseResponse {
  started: boolean
  sessionId: string
  requestId: string
  clientRequestId?: string
  duplicate?: boolean
  existingDraftIds?: string[]
}

/** Owner-only library goal entry: create a fresh Course Author session and ask for an outline. */
export async function startCourseFromGoal(input: StartCourseInput): Promise<StartCourseResponse> {
  const data = await fetchJson<unknown>(routeUrl(AUTHOR_START_ROUTE), {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(input),
  })
  if (data === null || typeof data !== 'object'
    || typeof (data as { sessionId?: unknown }).sessionId !== 'string'
    || (data as { sessionId: string }).sessionId === '') {
    throw new Error('Unexpected course start response')
  }
  return data as StartCourseResponse
}
