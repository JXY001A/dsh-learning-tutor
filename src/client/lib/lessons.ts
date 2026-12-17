import { LESSONS_ROUTE } from '@/shared/constants'
import type { LessonSnapshot } from '@/shared/types'

interface DshTransportGlobal {
  __DSH_TRANSPORT__?: { streamBaseUrl?: string }
}

/** Resolve the authenticated same-origin lessons URL for web and desktop carriers. */
export function lessonsUrl(): string {
  try {
    const location = globalThis.location
    if (location && (location.protocol === 'http:' || location.protocol === 'https:')) {
      return new URL(LESSONS_ROUTE, location.origin).toString()
    }
    // Desktop loads the app from dsh-app://app. That protocol forwards
    // same-origin requests to the local host with its auth cookie.
    if (location && location.protocol === 'dsh-app:') {
      return new URL(LESSONS_ROUTE, location.href).toString()
    }
    const transport = (globalThis as typeof globalThis & DshTransportGlobal).__DSH_TRANSPORT__
    if (transport && typeof transport.streamBaseUrl === 'string' && transport.streamBaseUrl !== '') {
      return new URL(LESSONS_ROUTE, transport.streamBaseUrl).toString()
    }
  } catch {
    // Fall through to the absolute path; fetch resolves it against the page.
  }
  return LESSONS_ROUTE
}

/** Fetch and validate the Host snapshot. */
export async function loadLessons(signal?: AbortSignal): Promise<LessonSnapshot> {
  const response = await fetch(lessonsUrl(), {
    method: 'GET',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { accept: 'application/json' },
    signal,
  })
  if (!response.ok) {
    let detail = ''
    try {
      const payload: unknown = await response.json()
      if (payload && typeof payload === 'object' && 'message' in payload
        && typeof (payload as { message?: unknown }).message === 'string') {
        detail = `: ${(payload as { message: string }).message}`
      }
    } catch {
      // The status is enough when the body is not the Host's JSON shape.
    }
    throw new Error(`HTTP ${response.status}${detail}`)
  }
  const data: unknown = await response.json()
  if (data === null || typeof data !== 'object' || !Array.isArray((data as { lessons?: unknown }).lessons)) {
    throw new Error('Unexpected lesson payload')
  }
  return data as LessonSnapshot
}
