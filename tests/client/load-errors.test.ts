import { afterEach, describe, expect, it, vi } from 'vitest'
import { LibraryRequestError, loadLibrary, toLoadError } from '@/client/lib/lessons'

afterEach(() => {
  vi.unstubAllGlobals()
})

function respondWith(status: number, body: unknown): void {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(
    typeof body === 'string' ? body : JSON.stringify(body),
    { status, headers: { 'content-type': 'application/json' } },
  )))
}

describe('library load error classification', () => {
  it('classifies 401/403 as auth failures', async () => {
    respondWith(401, { error: 'unauthorized' })
    await expect(loadLibrary()).rejects.toMatchObject({ kind: 'auth', status: 401 })
    respondWith(403, { error: 'owner-required' })
    await expect(loadLibrary()).rejects.toMatchObject({ kind: 'auth', status: 403 })
  })

  it('classifies 404 as a missing Host route', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('Not Found', { status: 404 })))
    await expect(loadLibrary()).rejects.toMatchObject({ kind: 'route', status: 404 })
  })

  it('classifies profile and filesystem Host failures by their code', async () => {
    respondWith(500, { error: 'library-unavailable', code: 'library-profile-unresolved', message: 'no profile facts' })
    await expect(loadLibrary()).rejects.toMatchObject({ kind: 'profile', status: 500 })
    respondWith(500, { error: 'library-unavailable', code: 'EACCES', message: 'permission denied' })
    await expect(loadLibrary()).rejects.toMatchObject({ kind: 'filesystem', status: 500 })
    respondWith(500, { error: 'library-unavailable', message: 'boom' })
    await expect(loadLibrary()).rejects.toMatchObject({ kind: 'server', status: 500 })
  })

  it('classifies network and parse failures separately', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('fetch failed') }))
    await expect(loadLibrary()).rejects.toMatchObject({ kind: 'network' })
    respondWith(200, 'not-json')
    await expect(loadLibrary()).rejects.toMatchObject({ kind: 'parse' })
    respondWith(200, { not: 'a library snapshot' })
    await expect(loadLibrary()).rejects.toMatchObject({ kind: 'parse' })
  })

  it('returns a valid snapshot and maps arbitrary errors to unknown', async () => {
    const snapshot = { source: '~', fetchedAt: 'now', version: 'v', courses: [], warnings: [] }
    respondWith(200, snapshot)
    await expect(loadLibrary()).resolves.toEqual(snapshot)
    expect(toLoadError(new Error('other'))).toEqual({ kind: 'unknown', message: 'other' })
  })

  it('exposes the classified error through toLoadError', () => {
    expect(toLoadError(new LibraryRequestError('HTTP 404 · Not Found', 'route', 404))).toEqual({
      kind: 'route',
      message: 'HTTP 404 · Not Found',
      status: 404,
    })
  })
})
