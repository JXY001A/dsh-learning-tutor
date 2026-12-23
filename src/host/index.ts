/**
 * Host half of the “学习教程 · 选中即问” bundle.
 *
 * Serves the authenticated, same-origin unified library snapshot plus the
 * legacy preview / copy-import endpoints. No course files are ever modified in
 * place: imports copy into an isolated staging directory and rename on success.
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import {
  AUTHOR_CONFIRM_ROUTE,
  AUTHOR_CONTINUE_ROUTE,
  AUTHOR_DRAFTS_ROUTE,
  AUTHOR_GENERATE_ROUTE,
  AUTHOR_REGENERATE_FIRST_ROUTE,
  AUTHOR_PUBLISH_ROUTE,
  AUTHOR_REBIND_ROUTE,
  AUTHOR_STATUS_ROUTE,
  AUTHOR_STOP_ROUTE,
  AUTHOR_START_ROUTE,
  AUTHOR_STYLE_ROUTE,
  DIAGNOSTICS_ROUTE,
  IMPORT_PREVIEW_ROUTE,
  IMPORT_ROUTE,
  LIBRARY_ROUTE,
  LIBRARY_VERSION_ROUTE,
  NOTES_MUTATE_ROUTE,
  NOTES_ROUTE,
  PACKAGE_NAME,
  PLUGIN_VERSION,
  RUNTIME_ROUTE,
} from '../shared/constants.js'
import { BUILD_ID, BUILD_PROTOCOL_VERSION } from '../shared/build-info.generated.js'
import { importLegacyCourse, LegacyPreviewStaleError, previewLegacyImport } from './import-legacy.js'
import {
  AuthorError,
  addStyleFeedback,
  confirmOutline,
  continueDraftGeneration,
  draftView,
  publishDraft,
  readLibraryWithDrafts,
  readDraftSnapshot,
  readDraftStatusSnapshot,
  rebindDraftSession,
  requestFirstLessonContinuation,
  requestFirstLessonRegeneration,
  requestRemainingContinuation,
  startCourseFromGoal,
  stopDraftGeneration,
  type AuthorSessionController,
} from './author.js'
import { registerCourseAuthor, type CourseAuthorRegistrationContext } from './course-author.js'
import { libraryVersion, resolveLibraryRoot, type ProfileLocation } from './library.js'
import { resolveLessonsDir } from './lessons.js'
import {
  NOTES_BODY_LIMIT_BYTES as NOTES_REQUEST_LIMIT_BYTES,
  NotesError,
  createNote,
  deleteNote,
  listNotes,
  updateNote,
} from './notes.js'
import { RUNTIME_ASSETS, runtimeAssetResponse } from './runtime-assets.js'

export { collectLessons, resolveLessonsDir, titleOf, summaryOf } from './lessons.js'
export { libraryVersion, readLibrary, resolveLibraryRoot } from './library.js'
export { importLegacyCourse, previewLegacyImport } from './import-legacy.js'
export { RUNTIME_ASSETS, RUNTIME_ASSET_NAMES, resolveRuntimeDir, runtimeAssetResponse } from './runtime-assets.js'

/** Human-readable plugin name for diagnostics. */
export const name = PACKAGE_NAME

/** The browser-side webserver service is the only required Host service. */
export const inject = ['webServer', 'profileContext', 'tools', 'skills', 'sessionController']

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
  /** DSH's native registries used by the M1.1 course author. */
  tools?: CourseAuthorRegistrationContext['tools']
  skills?: CourseAuthorRegistrationContext['skills']
  sessionController?: AuthorSessionController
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

async function readJsonBody(req: IncomingMessage, maxBytes: number = BODY_LIMIT_BYTES): Promise<unknown> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array)
    size += buffer.length
    if (size > maxBytes) throw new Error('request body is too large')
    chunks.push(buffer)
  }
  const text = Buffer.concat(chunks).toString('utf8').trim()
  if (text === '') return {}
  return JSON.parse(text) as unknown
}

function isOwnerPeer(peer: HostPeer | undefined): boolean {
  return peer?.principal?.kind === 'owner'
}

function bodyRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

/** Cordis entry: register the authenticated library and import routes. */
export function apply(ctx: HostContext): void {
  const libraryRoot = (): string => resolveLibraryRoot(ctx.profileContext)
  const profileName = (): string => ctx.profileContext?.name ?? process.env.DSH_PROFILE ?? 'override'
  ctx.effect(() => {
    const disposers = [
      ctx.webServer.register({
        kind: 'exact',
        path: DIAGNOSTICS_ROUTE,
        auth: 'required',
        async resource() {
          try {
            const profile = profileName()
            const home = ctx.profileContext?.home ?? process.env.DSH_HOME ?? ''
            const profileKey = createHash('sha256').update(profile + '\0' + home).digest('hex').slice(0, 12)
            return jsonResponse(200, {
              pluginVersion: PLUGIN_VERSION,
              hostBuildId: BUILD_ID,
              protocolVersion: BUILD_PROTOCOL_VERSION,
              profileKey,
              tutorPreset: 'learning-tutor',
              runtime: 'host',
            })
          } catch (error) {
            return jsonResponse(500, failure(error, 'diagnostics-unavailable'))
          }
        },
      }),
      ctx.webServer.register({
        kind: 'exact',
        path: LIBRARY_ROUTE,
        auth: 'required',
        async resource() {
          try {
            return jsonResponse(200, await readLibraryWithDrafts(libraryRoot()))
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
        path: NOTES_ROUTE,
        auth: 'required',
        async resource(request) {
          try {
            const query = new URL(request.url).searchParams.get('q') ?? ''
            return jsonResponse(200, await listNotes(libraryRoot(), query))
          } catch (error) {
            return jsonResponse(500, failure(error, 'notes-unavailable'))
          }
        },
      }),
      ctx.webServer.register({
        kind: 'exact',
        path: NOTES_MUTATE_ROUTE,
        auth: 'required',
        async handler(req, res, peer) {
          if (req.method !== 'POST') {
            res.setHeader('allow', 'POST')
            sendJson(res, 405, { error: 'method-not-allowed' })
            return
          }
          if (!isOwnerPeer(peer)) {
            sendJson(res, 403, { error: 'owner-required', message: 'Only the owner of this DSH profile may change personal notes.' })
            return
          }
          let body: Record<string, unknown> | null
          try {
            body = bodyRecord(await readJsonBody(req, NOTES_REQUEST_LIMIT_BYTES))
          } catch (error) {
            sendJson(res, 400, { error: 'invalid-request-body', message: messageOf(error) })
            return
          }
          if (body === null) {
            sendJson(res, 400, { error: 'invalid-request', message: 'note action body must be an object.' })
            return
          }
          try {
            if (body.action === 'create') {
              sendJson(res, 200, { note: await createNote(libraryRoot(), body) })
            } else if (body.action === 'update') {
              sendJson(res, 200, { note: await updateNote(libraryRoot(), body) })
            } else if (body.action === 'delete') {
              sendJson(res, 200, { deleted: await deleteNote(libraryRoot(), body) })
            } else {
              sendJson(res, 400, { error: 'invalid-action', code: 'invalid-action', message: 'action must be create, update or delete.' })
            }
          } catch (error) {
            const status = error instanceof NotesError ? error.status : 500
            const code = error instanceof NotesError ? error.code : errorCodeOf(error, 'note-action-failed')
            sendJson(res, status, { error: code, code, message: diagnosticOf(error) })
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
            sendJson(res, 200, { imported, library: await readLibraryWithDrafts(libraryRoot()) })
          } catch (error) {
            const status = error instanceof LegacyPreviewStaleError ? 409 : 500
            const code = error instanceof LegacyPreviewStaleError ? 'preview-stale' : 'import-failed'
            sendJson(res, status, { error: code, code: errorCodeOf(error, code), message: diagnosticOf(error) })
          }
        },
      }),
      ctx.webServer.register({
        kind: 'exact',
        path: AUTHOR_START_ROUTE,
        auth: 'required',
        async handler(req, res, peer) {
          if (req.method !== 'POST') {
            res.setHeader('allow', 'POST')
            sendJson(res, 405, { error: 'method-not-allowed' })
            return
          }
          if (!isOwnerPeer(peer)) {
            sendJson(res, 403, { error: 'owner-required', message: 'Only the owner of this DSH profile may start a course from the library.' })
            return
          }
          let body: Record<string, unknown> | null
          try {
            body = bodyRecord(await readJsonBody(req))
          } catch (error) {
            sendJson(res, 400, { error: 'invalid-request-body', message: messageOf(error) })
            return
          }
          if (body === null || typeof body.goal !== 'string') {
            sendJson(res, 400, { error: 'invalid-request', message: 'goal must be a non-empty string.' })
            return
          }
          if (typeof body.clientRequestId !== 'string') {
            sendJson(res, 400, { error: 'invalid-client-request-id', code: 'invalid-client-request-id', message: 'clientRequestId is required for a stable creation intent.' })
            return
          }
          if (body.learnerBackground !== undefined && typeof body.learnerBackground !== 'string') {
            sendJson(res, 400, { error: 'invalid-request', message: 'learnerBackground must be a string when provided.' })
            return
          }
          if (body.constraints !== undefined && typeof body.constraints !== 'string') {
            sendJson(res, 400, { error: 'invalid-request', message: 'constraints must be a string when provided.' })
            return
          }
          try {
            const before = await readDraftStatusSnapshot(libraryRoot())
            const started = await startCourseFromGoal(libraryRoot(), profileName(), {
              clientRequestId: body.clientRequestId,
              goal: body.goal,
              ...(typeof body.learnerBackground === 'string' ? { learnerBackground: body.learnerBackground } : {}),
              ...(typeof body.constraints === 'string' ? { constraints: body.constraints } : {}),
            }, ctx.sessionController)
            sendJson(res, 200, {
              started: true,
              sessionId: started.sessionId,
              requestId: started.requestId,
              clientRequestId: started.clientRequestId,
              duplicate: started.duplicate,
              ...(started.deliveryUnknown === true ? { deliveryUnknown: true } : {}),
              existingDraftIds: before.drafts.map(draft => draft.draftId),
            })
          } catch (error) {
            const status = error instanceof AuthorError ? error.status : 500
            const code = error instanceof AuthorError ? error.code : errorCodeOf(error, 'course-start-failed')
            sendJson(res, status, { error: code, code, message: diagnosticOf(error) })
          }
        },
      }),
      ctx.webServer.register({
        kind: 'exact',
        path: AUTHOR_CONFIRM_ROUTE,
        auth: 'required',
        async handler(req, res, peer) {
          if (req.method !== 'POST') {
            res.setHeader('allow', 'POST')
            sendJson(res, 405, { error: 'method-not-allowed' })
            return
          }
          if (!isOwnerPeer(peer)) {
            sendJson(res, 403, { error: 'owner-required', message: 'Only the owner of this DSH profile may confirm a course outline.' })
            return
          }
          let body: Record<string, unknown> | null
          try {
            body = bodyRecord(await readJsonBody(req))
          } catch (error) {
            sendJson(res, 400, { error: 'invalid-request-body', message: messageOf(error) })
            return
          }
          if (body === null || typeof body.draftId !== 'string' || typeof body.revision !== 'number' || !Number.isInteger(body.revision)) {
            sendJson(res, 400, { error: 'invalid-request', message: 'draftId and an integer revision are required.' })
            return
          }
          try {
            await confirmOutline(libraryRoot(), body.draftId, body.revision)
            const continuation = await requestFirstLessonContinuation(
              libraryRoot(), body.draftId, body.revision, ctx.sessionController,
            )
            const library = await readLibraryWithDrafts(libraryRoot())
            sendJson(res, 200, {
              draft: draftView(continuation.draft),
              library,
              started: continuation.started,
              ...(continuation.error === undefined ? {} : { continuationError: continuation.error }),
            })
          } catch (error) {
            const status = error instanceof AuthorError ? error.status : 500
            const code = error instanceof AuthorError ? error.code : errorCodeOf(error, 'outline-confirm-failed')
            sendJson(res, status, {
              error: code,
              code,
              message: diagnosticOf(error),
              ...(error instanceof AuthorError && error.issues.length > 0 ? { issues: error.issues } : {}),
            })
          }
        },
      }),
      ctx.webServer.register({
        kind: 'exact',
        path: AUTHOR_CONTINUE_ROUTE,
        auth: 'required',
        async handler(req, res, peer) {
          if (req.method !== 'POST') {
            res.setHeader('allow', 'POST')
            sendJson(res, 405, { error: 'method-not-allowed' })
            return
          }
          if (!isOwnerPeer(peer)) {
            sendJson(res, 403, { error: 'owner-required', message: 'Only the owner of this DSH profile may continue first-lesson generation.' })
            return
          }
          let body: Record<string, unknown> | null
          try {
            body = bodyRecord(await readJsonBody(req))
          } catch (error) {
            sendJson(res, 400, { error: 'invalid-request-body', message: messageOf(error) })
            return
          }
          if (body === null || typeof body.draftId !== 'string' || typeof body.revision !== 'number' || !Number.isInteger(body.revision)) {
            sendJson(res, 400, { error: 'invalid-request', message: 'draftId and an integer revision are required.' })
            return
          }
          try {
            const continuation = await continueDraftGeneration(
              libraryRoot(), body.draftId, body.revision, ctx.sessionController,
            )
            sendJson(res, 200, {
              draft: draftView(continuation.draft),
              library: await readLibraryWithDrafts(libraryRoot()),
              started: continuation.started,
              ...(continuation.error === undefined ? {} : { continuationError: continuation.error }),
            })
          } catch (error) {
            const status = error instanceof AuthorError ? error.status : 500
            const code = error instanceof AuthorError ? error.code : errorCodeOf(error, 'first-lesson-continue-failed')
            sendJson(res, status, { error: code, code, message: diagnosticOf(error) })
          }
        },
      }),
      ctx.webServer.register({
        kind: 'exact',
        path: AUTHOR_STATUS_ROUTE,
        auth: 'required',
        async resource() {
          try {
            return jsonResponse(200, await readDraftStatusSnapshot(libraryRoot()))
          } catch (error) {
            return jsonResponse(500, failure(error, 'author-status-failed'))
          }
        },
      }),
      ctx.webServer.register({
        kind: 'exact',
        path: AUTHOR_DRAFTS_ROUTE,
        auth: 'required',
        async resource() {
          try {
            return jsonResponse(200, await readDraftSnapshot(libraryRoot()))
          } catch (error) {
            return jsonResponse(500, failure(error, 'author-drafts-failed'))
          }
        },
      }),
      ctx.webServer.register({
        kind: 'exact',
        path: AUTHOR_REBIND_ROUTE,
        auth: 'required',
        async handler(req, res, peer) {
          if (req.method !== 'POST') {
            res.setHeader('allow', 'POST')
            sendJson(res, 405, { error: 'method-not-allowed' })
            return
          }
          if (!isOwnerPeer(peer)) {
            sendJson(res, 403, { error: 'owner-required', message: 'Only the owner of this DSH profile may bind a new course-author session.' })
            return
          }
          let body: Record<string, unknown> | null
          try {
            body = bodyRecord(await readJsonBody(req))
          } catch (error) {
            sendJson(res, 400, { error: 'invalid-request-body', message: messageOf(error) })
            return
          }
          if (body === null || typeof body.draftId !== 'string' || typeof body.revision !== 'number' || !Number.isInteger(body.revision)) {
            sendJson(res, 400, { error: 'invalid-request', message: 'draftId and an integer revision are required.' })
            return
          }
          if (body.confirm !== true) {
            sendJson(res, 400, { error: 'confirmation-required', message: 'Set confirm: true after explicitly choosing to create a new course-author session.' })
            return
          }
          try {
            const rebind = await rebindDraftSession(
              libraryRoot(), body.draftId, body.revision, ctx.sessionController,
            )
            sendJson(res, 200, {
              draft: draftView(rebind.draft),
              library: await readLibraryWithDrafts(libraryRoot()),
              started: rebind.started,
              sessionId: rebind.sessionId,
              ...(rebind.error === undefined ? {} : { continuationError: rebind.error }),
            })
          } catch (error) {
            const status = error instanceof AuthorError ? error.status : 500
            const code = error instanceof AuthorError ? error.code : errorCodeOf(error, 'course-author-rebind-failed')
            sendJson(res, status, { error: code, code, message: diagnosticOf(error) })
          }
        },
      }),
      ctx.webServer.register({
        kind: 'exact',
        path: AUTHOR_GENERATE_ROUTE,
        auth: 'required',
        async handler(req, res, peer) {
          if (req.method !== 'POST') {
            res.setHeader('allow', 'POST')
            sendJson(res, 405, { error: 'method-not-allowed' })
            return
          }
          if (!isOwnerPeer(peer)) {
            sendJson(res, 403, { error: 'owner-required', message: 'Only the owner of this DSH profile may request the remaining lessons.' })
            return
          }
          let body: Record<string, unknown> | null
          try {
            body = bodyRecord(await readJsonBody(req))
          } catch (error) {
            sendJson(res, 400, { error: 'invalid-request-body', message: messageOf(error) })
            return
          }
          if (body === null || typeof body.draftId !== 'string' || typeof body.revision !== 'number' || !Number.isInteger(body.revision)) {
            sendJson(res, 400, { error: 'invalid-request', message: 'draftId and an integer revision are required.' })
            return
          }
          try {
            const continuation = await requestRemainingContinuation(
              libraryRoot(), body.draftId, body.revision, ctx.sessionController,
            )
            sendJson(res, 200, {
              draft: draftView(continuation.draft),
              library: await readLibraryWithDrafts(libraryRoot()),
              started: continuation.started,
              ...(continuation.error === undefined ? {} : { continuationError: continuation.error }),
            })
          } catch (error) {
            const status = error instanceof AuthorError ? error.status : 500
            const code = error instanceof AuthorError ? error.code : errorCodeOf(error, 'remaining-generation-failed')
            sendJson(res, status, { error: code, code, message: diagnosticOf(error) })
          }
        },
      }),
      ctx.webServer.register({
        kind: 'exact',
        path: AUTHOR_REGENERATE_FIRST_ROUTE,
        auth: 'required',
        async handler(req, res, peer) {
          if (req.method !== 'POST') { res.setHeader('allow', 'POST'); sendJson(res, 405, { error: 'method-not-allowed' }); return }
          if (!isOwnerPeer(peer)) { sendJson(res, 403, { error: 'owner-required', message: 'Only the owner of this DSH profile may regenerate the first lesson.' }); return }
          let body: Record<string, unknown> | null
          try { body = bodyRecord(await readJsonBody(req)) } catch (error) { sendJson(res, 400, { error: 'invalid-request-body', message: messageOf(error) }); return }
          if (body === null || typeof body.draftId !== 'string' || typeof body.revision !== 'number' || !Number.isInteger(body.revision)) { sendJson(res, 400, { error: 'invalid-request', message: 'draftId and an integer revision are required.' }); return }
          try {
            const continuation = await requestFirstLessonRegeneration(libraryRoot(), body.draftId, body.revision, ctx.sessionController)
            sendJson(res, 200, { draft: draftView(continuation.draft), library: await readLibraryWithDrafts(libraryRoot()), started: continuation.started, ...(continuation.error === undefined ? {} : { continuationError: continuation.error }) })
          } catch (error) {
            const status = error instanceof AuthorError ? error.status : 500
            const code = error instanceof AuthorError ? error.code : errorCodeOf(error, 'first-lesson-regeneration-failed')
            sendJson(res, status, { error: code, code, message: diagnosticOf(error), ...(error instanceof AuthorError && error.issues.length > 0 ? { issues: error.issues } : {}) })
          }
        },
      }),
      ctx.webServer.register({
        kind: 'exact',
        path: AUTHOR_PUBLISH_ROUTE,
        auth: 'required',
        async handler(req, res, peer) {
          if (req.method !== 'POST') {
            res.setHeader('allow', 'POST')
            sendJson(res, 405, { error: 'method-not-allowed' })
            return
          }
          if (!isOwnerPeer(peer)) {
            sendJson(res, 403, { error: 'owner-required', message: 'Only the owner of this DSH profile may save a course draft into the library.' })
            return
          }
          let body: Record<string, unknown> | null
          try {
            body = bodyRecord(await readJsonBody(req))
          } catch (error) {
            sendJson(res, 400, { error: 'invalid-request-body', message: messageOf(error) })
            return
          }
          if (body === null || typeof body.draftId !== 'string' || typeof body.revision !== 'number' || !Number.isInteger(body.revision)) {
            sendJson(res, 400, { error: 'invalid-request', message: 'draftId and an integer revision are required.' })
            return
          }
          if (body.confirm !== true) {
            sendJson(res, 400, { error: 'confirmation-required', message: 'Set confirm: true after reviewing the complete draft and choosing to save it to the library.' })
            return
          }
          try {
            const draft = await publishDraft(libraryRoot(), body.draftId, body.revision)
            sendJson(res, 200, {
              draft: draftView(draft),
              library: await readLibraryWithDrafts(libraryRoot()),
            })
          } catch (error) {
            const status = error instanceof AuthorError ? error.status : 500
            const code = error instanceof AuthorError ? error.code : errorCodeOf(error, 'course-publish-failed')
            sendJson(res, status, {
              error: code,
              code,
              message: diagnosticOf(error),
              ...(error instanceof AuthorError && error.issues.length > 0 ? { issues: error.issues } : {}),
            })
          }
        },
      }),
      ctx.webServer.register({
        kind: 'exact',
        path: AUTHOR_STYLE_ROUTE,
        auth: 'required',
        async handler(req, res, peer) {
          if (req.method !== 'POST') {
            res.setHeader('allow', 'POST')
            sendJson(res, 405, { error: 'method-not-allowed' })
            return
          }
          if (!isOwnerPeer(peer)) {
            sendJson(res, 403, { error: 'owner-required', message: 'Only the owner of this DSH profile may adjust the course teaching style.' })
            return
          }
          let body: Record<string, unknown> | null
          try {
            body = bodyRecord(await readJsonBody(req))
          } catch (error) {
            sendJson(res, 400, { error: 'invalid-request-body', message: messageOf(error) })
            return
          }
          if (body === null || typeof body.draftId !== 'string' || typeof body.revision !== 'number' || !Number.isInteger(body.revision)) {
            sendJson(res, 400, { error: 'invalid-request', message: 'draftId and an integer revision are required.' })
            return
          }
          try {
            const draft = await addStyleFeedback(libraryRoot(), body.draftId, body.revision, body.feedback)
            sendJson(res, 200, {
              draft: draftView(draft),
              library: await readLibraryWithDrafts(libraryRoot()),
              started: false,
            })
          } catch (error) {
            const status = error instanceof AuthorError ? error.status : 500
            const code = error instanceof AuthorError ? error.code : errorCodeOf(error, 'course-style-failed')
            sendJson(res, status, { error: code, code, message: diagnosticOf(error) })
          }
        },
      }),
      ctx.webServer.register({
        kind: 'exact',
        path: AUTHOR_STOP_ROUTE,
        auth: 'required',
        async handler(req, res, peer) {
          if (req.method !== 'POST') {
            res.setHeader('allow', 'POST')
            sendJson(res, 405, { error: 'method-not-allowed' })
            return
          }
          if (!isOwnerPeer(peer)) {
            sendJson(res, 403, { error: 'owner-required', message: 'Only the owner of this DSH profile may stop course generation.' })
            return
          }
          let body: Record<string, unknown> | null
          try {
            body = bodyRecord(await readJsonBody(req))
          } catch (error) {
            sendJson(res, 400, { error: 'invalid-request-body', message: messageOf(error) })
            return
          }
          if (body === null || typeof body.draftId !== 'string' || typeof body.revision !== 'number' || !Number.isInteger(body.revision)) {
            sendJson(res, 400, { error: 'invalid-request', message: 'draftId and an integer revision are required.' })
            return
          }
          try {
            const draft = await stopDraftGeneration(libraryRoot(), body.draftId, body.revision, ctx.sessionController)
            sendJson(res, 200, {
              draft: draftView(draft),
              library: await readLibraryWithDrafts(libraryRoot()),
              started: false,
            })
          } catch (error) {
            const status = error instanceof AuthorError ? error.status : 500
            const code = error instanceof AuthorError ? error.code : errorCodeOf(error, 'course-stop-failed')
            sendJson(res, status, { error: code, code, message: diagnosticOf(error) })
          }
        },
      }),
    ]
    for (const assetName of Object.keys(RUNTIME_ASSETS)) {
      disposers.push(ctx.webServer.register({
        kind: 'exact',
        path: RUNTIME_ROUTE + '/' + assetName,
        auth: 'required',
        resource: (request) => runtimeAssetResponse(request, assetName),
      }))
    }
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

  if (ctx.tools !== undefined && ctx.skills !== undefined) {
    const authorContext: CourseAuthorRegistrationContext = { tools: ctx.tools, skills: ctx.skills }
    ctx.effect(
      () => registerCourseAuthor(authorContext, { libraryRoot, profileName }),
      'dsh-learning-tutor: course author skill and tools',
    )
  }
}
