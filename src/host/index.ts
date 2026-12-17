/**
 * Host half of the “学习教程 · 选中即问” bundle.
 *
 * Serves the authenticated, same-origin unified library snapshot plus the
 * legacy preview / copy-import endpoints. No course files are ever modified in
 * place: imports copy into an isolated staging directory and rename on success.
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  IMPORT_PREVIEW_ROUTE,
  IMPORT_ROUTE,
  LIBRARY_ROUTE,
  LIBRARY_VERSION_ROUTE,
  PACKAGE_NAME,
} from '../shared/constants.js'
import { importLegacyCourse, previewLegacyImport } from './import-legacy.js'
import { libraryVersion, readLibrary, resolveLibraryRoot } from './library.js'

export { collectLessons, resolveLessonsDir, titleOf, summaryOf } from './lessons.js'
export { libraryVersion, readLibrary, resolveLibraryRoot } from './library.js'
export { importLegacyCourse, previewLegacyImport } from './import-legacy.js'

/** Human-readable plugin name for diagnostics. */
export const name = PACKAGE_NAME

/** The browser-side webserver service is the only required Host service. */
export const inject = ['webServer']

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
}

const BODY_LIMIT_BYTES = 16 * 1024

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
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
  ctx.effect(() => {
    const disposers = [
      ctx.webServer.register({
        kind: 'exact',
        path: LIBRARY_ROUTE,
        auth: 'required',
        async resource() {
          try {
            return jsonResponse(200, await readLibrary())
          } catch (error) {
            return jsonResponse(500, { error: 'library-unavailable', message: messageOf(error) })
          }
        },
      }),
      ctx.webServer.register({
        kind: 'exact',
        path: LIBRARY_VERSION_ROUTE,
        auth: 'required',
        async resource() {
          try {
            return jsonResponse(200, { version: await libraryVersion(resolveLibraryRoot()) })
          } catch (error) {
            return jsonResponse(500, { error: 'library-unavailable', message: messageOf(error) })
          }
        },
      }),
      ctx.webServer.register({
        kind: 'exact',
        path: IMPORT_PREVIEW_ROUTE,
        auth: 'required',
        async resource() {
          try {
            return jsonResponse(200, await previewLegacyImport())
          } catch (error) {
            return jsonResponse(500, { error: 'import-preview-unavailable', message: messageOf(error) })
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
          if (typeof body !== 'object' || body === null || (body as { confirm?: unknown }).confirm !== true) {
            sendJson(res, 400, { error: 'confirmation-required', message: 'Set confirm: true after reviewing the import preview.' })
            return
          }
          try {
            const imported = await importLegacyCourse()
            sendJson(res, 200, { imported, library: await readLibrary() })
          } catch (error) {
            sendJson(res, 500, { error: 'import-failed', message: messageOf(error) })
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
