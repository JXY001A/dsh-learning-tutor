/**
 * Host half of the “学习教程 · 选中即问” bundle.
 *
 * Serves the authenticated, same-origin unified library snapshot plus the
 * legacy preview / copy-import endpoints. No course files are ever modified in
 * place: imports copy into an isolated staging directory and rename on success.
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import { homedir } from 'node:os'
import {
  IMPORT_PREVIEW_ROUTE,
  IMPORT_ROUTE,
  LIBRARY_ROUTE,
  LIBRARY_VERSION_ROUTE,
  PACKAGE_NAME,
} from '../shared/constants.js'
import { importLegacyCourse, LegacyPreviewStaleError, previewLegacyImport } from './import-legacy.js'
import { libraryVersion, readLibrary, resolveLibraryRoot, type ProfileLocation } from './library.js'
import { resolveLessonsDir } from './lessons.js'

export { collectLessons, resolveLessonsDir, titleOf, summaryOf } from './lessons.js'
export { libraryVersion, readLibrary, resolveLibraryRoot } from './library.js'
export { importLegacyCourse, previewLegacyImport } from './import-legacy.js'

/** Human-readable plugin name for diagnostics. */
export const name = PACKAGE_NAME

/** The browser-side webserver service is the only required Host service. */
export const inject = ['webServer', 'profileContext']

/** Current snapshot route (kept under this export name for existing callers). */
export const ROUTE = LIBRARY_ROUTE

interface HostPeer {
  principal?: { kind?: string }
}

interface HostWebRoute {
  kind: 'exact'
  path: string
  auth: 'required'
  resource?: (request: Request, peer?: HostPeer) => Promise<Response> | Response
  handler?: (req: IncomingMessage, res: ServerResponse, peer?: HostPeer) => void | Promise<void>
}

interface HostWebServer {
  register: (route: HostWebRoute) => () => void
}

interface HostContext {
  effect: (callback: () => void | (() => void), label?: string) => () => void
  webServer: HostWebServer
  /** Launcher-owned profile facts (name and DSH home) from ctx.profileContext. */
  profileContext?: ProfileLocation
}

const BODY_LIMIT_BYTES = 16 * 1024

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function errorCodeOf(error: unknown, fallback: string): string {
  const code = error !== null && typeof error === 'object' ? (error as { code?: unknown }).code : undefined
  return typeof code === 'string' && code !== '' ? code : fallback
}

/** Keep a bounded diagnostic and replace the local home path with ~. */
function diagnosticOf(error: unknown): string {
  const home = homedir()
  return messageOf(error).split(home).join('~').slice(0, 500)
}

function failure(error: unknown, fallback: string): { error: string; code: string; message: string } {
  return { error: fallback, code: errorCodeOf(error, fallback), message: diagnosticOf(error) }
}

function jsonResponse(status: number, value: unknown): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  })
}

function sendJson(res: ServerResponse, status: number, value: unknown): void {
  const body = JSON.stringify(value)
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.setHeader('x-content-type-options', 'nosniff')
  res.setHeader('content-length', Buffer.byteLength(body))
  res.end(body)
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array)
    size += buffer.length
    if (size > BODY_LIMIT_BYTES) throw new Error('request body is too large')
    chunks.push(buffer)
  }
  const text = Buffer.concat(chunks).toString('utf8').trim()
  if (text === '') return {}
  return JSON.parse(text) as unknown
}

function isOwnerPeer(peer: HostPeer | undefined): boolean {
  return peer?.principal?.kind === 'owner'
}

/** Cordis entry: register the authenticated library and import routes. */
export function apply(ctx: HostContext): void {
  const libraryRoot = (): string => resolveLibraryRoot(ctx.profileContext)
  ctx.effect(() => {
    const disposers = [
      ctx.webServer.register({
        kind: 'exact',
        path: LIBRARY_ROUTE,
        auth: 'required',
        async resource() {
          try {
            return jsonResponse(200, await readLibrary(libraryRoot()))
          } catch (error) {
            return jsonResponse(500, failure(error, 'library-unavailable'))
          }
        },
      }),
      ctx.webServer.register({
        kind: 'exact',
        path: LIBRARY_VERSION_ROUTE,
        auth: 'required',
        async resource() {
          try {
            return jsonResponse(200, { version: await libraryVersion(libraryRoot()) })
          } catch (error) {
            return jsonResponse(500, failure(error, 'library-unavailable'))
          }
        },
      }),
      ctx.webServer.register({
        kind: 'exact',
        path: IMPORT_PREVIEW_ROUTE,
        auth: 'required',
        async resource() {
          try {
            return jsonResponse(200, await previewLegacyImport(resolveLessonsDir(), libraryRoot()))
          } catch (error) {
            return jsonResponse(500, failure(error, 'import-preview-unavailable'))
          }
        },
      }),
      ctx.webServer.register({
        kind: 'exact',
        path: IMPORT_ROUTE,
        auth: 'required',
        async handler(req, res, peer) {
          if (req.method !== 'POST') {
            res.setHeader('allow', 'POST')
            sendJson(res, 405, { error: 'method-not-allowed' })
            return
          }
          if (!isOwnerPeer(peer)) {
            sendJson(res, 403, { error: 'owner-required', message: 'Only the owner of this DSH profile may import a course.' })
            return
          }
          let body: unknown
          try {
            body = await readJsonBody(req)
          } catch (error) {
            sendJson(res, 400, { error: 'invalid-request-body', message: messageOf(error) })
            return
          }
          const record = typeof body === 'object' && body !== null ? body as { confirm?: unknown; previewToken?: unknown } : null
          if (record === null || record.confirm !== true) {
            sendJson(res, 400, { error: 'confirmation-required', message: 'Set confirm: true after reviewing the import preview.' })
            return
          }
          if (typeof record.previewToken !== 'string' || record.previewToken === '') {
            sendJson(res, 400, { error: 'preview-token-required', message: 'Import needs the previewToken returned by the import preview.' })
            return
          }
          try {
            const imported = await importLegacyCourse({ libraryRoot: libraryRoot(), previewToken: record.previewToken })
            sendJson(res, 200, { imported, library: await readLibrary(libraryRoot()) })
          } catch (error) {
            const status = error instanceof LegacyPreviewStaleError ? 409 : 500
            const code = error instanceof LegacyPreviewStaleError ? 'preview-stale' : 'import-failed'
            sendJson(res, status, { error: code, code: errorCodeOf(error, code), message: diagnosticOf(error) })
          }
        },
      }),
    ]
    return () => {
      for (const dispose of disposers.reverse()) {
        try {
          dispose()
        } catch {
          // Best effort during partial registration failure or teardown.
        }
      }
    }
  }, 'dsh-learning-tutor: library routes')
}