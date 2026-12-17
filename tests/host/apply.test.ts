import { mkdtemp, rm } from 'node:fs/promises'
import { Readable } from 'node:stream'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import {
  IMPORT_PREVIEW_ROUTE,
  IMPORT_ROUTE,
  LIBRARY_ROUTE,
  LIBRARY_VERSION_ROUTE,
} from '../../src/shared/constants.js'
import { apply } from '../../src/host/index.js'
import { readLibrary } from '../../src/host/library.js'

const fixtureLibrary = fileURLToPath(new URL('../fixtures/library', import.meta.url))
const fixtureLegacy = fileURLToPath(new URL('../fixtures/sample-course', import.meta.url))
const previousLibrary = process.env.DSH_LEARNING_TUTOR_LIBRARY_DIR
const previousLegacy = process.env.DSH_LEARNING_TUTOR_LESSONS_DIR
const previousHome = process.env.DSH_HOME
const previousProfile = process.env.DSH_PROFILE

interface TestRoute {
  kind: string
  path: string
  auth?: string
  resource?: (request: Request, peer?: unknown) => Promise<Response> | Response
  handler?: (req: IncomingMessage, res: ServerResponse, peer?: unknown) => void | Promise<void>
}

let routes: TestRoute[] = []
let tempRoots: string[] = []

function restoreEnv(): void {
  if (previousLibrary === undefined) delete process.env.DSH_LEARNING_TUTOR_LIBRARY_DIR
  else process.env.DSH_LEARNING_TUTOR_LIBRARY_DIR = previousLibrary
  if (previousLegacy === undefined) delete process.env.DSH_LEARNING_TUTOR_LESSONS_DIR
  else process.env.DSH_LEARNING_TUTOR_LESSONS_DIR = previousLegacy
  if (previousHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previousHome
  if (previousProfile === undefined) delete process.env.DSH_PROFILE
  else process.env.DSH_PROFILE = previousProfile
}

afterEach(async () => {
  restoreEnv()
  routes = []
  for (const root of tempRoots) await rm(root, { recursive: true, force: true })
  tempRoots = []
})

async function makeTempRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-lt-apply-'))
  tempRoots.push(root)
  return root
}

function install(): TestRoute[] {
  routes = []
  apply({
    effect: (callback: () => void | (() => void)) => {
      const dispose = callback()
      return () => {
        if (typeof dispose === 'function') dispose()
      }
    },
    webServer: {
      register: (route: TestRoute) => {
        routes.push(route)
        return () => {
          routes = routes.filter(candidate => candidate !== route)
        }
      },
    },
  } as Parameters<typeof apply>[0])
  return routes
}

function route(path: string): TestRoute {
  const found = routes.find(candidate => candidate.path === path)
  if (found === undefined) throw new Error('route was not registered: ' + path)
  return found
}

interface MockResult {
  status: number
  headers: Record<string, string>
  body: string
  json: unknown
}

async function callHandler(handler: NonNullable<TestRoute['handler']>, body: string, peer?: unknown): Promise<MockResult> {
  const request = Readable.from(body === '' ? [] : [Buffer.from(body)])
  Object.assign(request, { method: 'POST' })
  let text = ''
  let status = 0
  const headers: Record<string, string> = {}
  const response = {
    set statusCode(value: number) { status = value },
    get statusCode() { return status },
    setHeader(name: string, value: string) { headers[name.toLowerCase()] = value },
    end(chunk?: string) { if (typeof chunk === 'string') text += chunk },
  }
  await handler(request as unknown as IncomingMessage, response as unknown as ServerResponse, peer)
  return { status, headers, body: text, json: text === '' ? null : JSON.parse(text) }
}

describe('Host routes', () => {
  it('registers exact authenticated library, version, preview and import routes', () => {
    install()
    expect(routes.map(candidate => candidate.path).sort()).toEqual(
      [LIBRARY_ROUTE, LIBRARY_VERSION_ROUTE, IMPORT_PREVIEW_ROUTE, IMPORT_ROUTE].sort(),
    )
    for (const candidate of routes) {
      expect(candidate.kind).toBe('exact')
      expect(candidate.auth).toBe('required')
    }
    expect(route(LIBRARY_ROUTE).resource).toBeTypeOf('function')
    expect(route(LIBRARY_ROUTE).handler).toBeUndefined()
    expect(route(IMPORT_ROUTE).handler).toBeTypeOf('function')
    expect(route(IMPORT_ROUTE).resource).toBeUndefined()
  })

  it('returns the unified library snapshot with no-store JSON headers', async () => {
    process.env.DSH_LEARNING_TUTOR_LIBRARY_DIR = fixtureLibrary
    install()
    const response = await route(LIBRARY_ROUTE).resource!(new Request('http://127.0.0.1' + LIBRARY_ROUTE))
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect(response.headers.get('content-type')).toMatch(/application\/json/)
    const payload = await response.json() as { courses: Array<{ id: string; lessons: unknown[] }>; version: string }
    expect(payload.courses).toHaveLength(1)
    expect(payload.courses[0]?.id).toBe('embedding-lookup')
    expect(payload.courses[0]?.lessons).toHaveLength(3)
    expect(payload.version).toMatch(/^[0-9a-f]+$/)
  })

  it('returns an empty library (not an error) when the library root is missing', async () => {
    const missing = join(tmpdir(), 'dsh-lt-missing-' + Date.now())
    process.env.DSH_LEARNING_TUTOR_LIBRARY_DIR = missing
    install()
    const response = await route(LIBRARY_ROUTE).resource!(new Request('http://127.0.0.1' + LIBRARY_ROUTE))
    expect(response.status).toBe(200)
    const payload = await response.json() as { courses: unknown[]; warnings: unknown[] }
    expect(payload.courses).toEqual([])
    expect(payload.warnings).toEqual([])
  })

  it('answers the version route from the same library', async () => {
    process.env.DSH_LEARNING_TUTOR_LIBRARY_DIR = fixtureLibrary
    install()
    const response = await route(LIBRARY_VERSION_ROUTE).resource!(new Request('http://127.0.0.1' + LIBRARY_VERSION_ROUTE))
    expect(response.status).toBe(200)
    const payload = await response.json() as { version: string }
    expect(payload.version).toMatch(/^[0-9a-f]{16}$/)
  })

  it('previews the legacy fixture and imports it only with owner confirmation', async () => {
    const libraryRoot = await makeTempRoot()
    process.env.DSH_LEARNING_TUTOR_LIBRARY_DIR = libraryRoot
    process.env.DSH_LEARNING_TUTOR_LESSONS_DIR = fixtureLegacy
    install()

    const previewResponse = await route(IMPORT_PREVIEW_ROUTE).resource!(new Request('http://127.0.0.1' + IMPORT_PREVIEW_ROUTE))
    expect(previewResponse.status).toBe(200)
    const previewPayload = await previewResponse.json() as { available: boolean; preview?: { lessonCount: number; previewToken: string } }
    expect(previewPayload.available).toBe(true)
    expect(previewPayload.preview?.lessonCount).toBe(3)
    if (previewPayload.preview === undefined) throw new Error('preview payload missing')
    const previewToken = previewPayload.preview.previewToken
    expect(previewToken).toMatch(/^[0-9a-f]{16}$/)

    const handler = route(IMPORT_ROUTE).handler!
    const missingConfirmation = await callHandler(handler, JSON.stringify({}), { principal: { kind: 'owner' } })
    expect(missingConfirmation.status).toBe(400)
    expect(missingConfirmation.json).toMatchObject({ error: 'confirmation-required' })

    const notOwner = await callHandler(handler, JSON.stringify({ confirm: true, previewToken }), { principal: { kind: 'other' } })
    expect(notOwner.status).toBe(403)

    const missingToken = await callHandler(handler, JSON.stringify({ confirm: true }), { principal: { kind: 'owner' } })
    expect(missingToken.status).toBe(400)
    expect(missingToken.json).toMatchObject({ error: 'preview-token-required' })

    const imported = await callHandler(handler, JSON.stringify({ confirm: true, previewToken }), { principal: { kind: 'owner' } })
    expect(imported.status).toBe(200)
    expect(imported.json).toMatchObject({ imported: { courseId: 'sample-course' } })
    const library = await readLibrary(libraryRoot)
    expect(library.courses.map(course => course.id)).toEqual(['sample-course'])
    expect(library.courses[0]?.lessons).toHaveLength(3)
  })

  it('refuses an unresolved profile instead of writing to a shared default library', async () => {
    delete process.env.DSH_LEARNING_TUTOR_LIBRARY_DIR
    delete process.env.DSH_HOME
    delete process.env.DSH_PROFILE
    install()
    const response = await route(LIBRARY_ROUTE).resource!(new Request('http://127.0.0.1' + LIBRARY_ROUTE))
    expect(response.status).toBe(500)
    const payload = await response.json() as { error: string }
    expect(payload.error).toBe('library-unavailable')
  })
});