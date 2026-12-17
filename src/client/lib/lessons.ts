import { IMPORT_PREVIEW_ROUTE, IMPORT_ROUTE, LIBRARY_ROUTE } from '@/shared/constants'
import type { LegacyImportResult, LegacyPreviewResult, LibrarySnapshot } from '@/shared/types'

interface DshTransportGlobal {
  __DSH_TRANSPORT__?: { streamBaseUrl?: string }
}

/** Resolve an authenticated same-origin route for web and desktop carriers. */
function routeUrl(route: string): string {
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

/** The authenticated URL of the unified library snapshot. */
export function libraryUrl(): string {
  return routeUrl(LIBRARY_ROUTE)
}

async function errorDetail(response: Response): Promise<string> {
  try {
    const payload: unknown = await response.json()
    if (payload && typeof payload === 'object' && 'message' in payload) {
      const message = (payload as { message?: unknown }).message
      if (typeof message === 'string' && message !== '') return ': ' + message
    }
  } catch {
    // The status is enough when the body is not the Host's JSON shape.
  }
  return ''
}

async function fetchJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(url, {
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { accept: 'application/json', ...(init.headers ?? {}) },
    ...init,
  })
  if (!response.ok) {
    throw new Error('HTTP ' + response.status + (await errorDetail(response)))
  }
  return response.json() as Promise<T>
}

function isLibrarySnapshot(value: unknown): value is LibrarySnapshot {
  return value !== null
    && typeof value === 'object'
    && Array.isArray((value as { courses?: unknown }).courses)
}

/** Fetch and validate the unified library snapshot. */
export async function loadLibrary(signal?: AbortSignal): Promise<LibrarySnapshot> {
  const data = await fetchJson<unknown>(libraryUrl(), { signal })
  if (!isLibrarySnapshot(data)) throw new Error('Unexpected library payload')
  return data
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