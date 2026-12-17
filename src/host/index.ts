/**
 * Host half of the “学习教程 · 选中即问” bundle.
 *
 * It serves one read-only, authenticated same-origin JSON resource with the
 * numbered lessons under ~/Desktop/learn-embedding: each lesson's README.md and
 * its top-level reference .py files. The browser half does all rendering.
 * Nothing under the lessons directory is ever written.
 */
import { LESSONS_ROUTE, PACKAGE_NAME } from '../shared/constants.js'
import { collectLessons, resolveLessonsDir } from './lessons.js'

export { collectLessons, resolveLessonsDir, titleOf, summaryOf } from './lessons.js'

/** Human-readable plugin name for diagnostics. */
export const name = PACKAGE_NAME

/** The browser-side webserver service is the only required Host service. */
export const inject = ['webServer']

/** Exact same-origin GET route read by the browser half. Requires an authenticated Peer. */
export const ROUTE = LESSONS_ROUTE

interface HostWebRoute {
  kind: 'exact'
  path: string
  auth: 'required'
  resource: (request: Request) => Promise<Response> | Response
}

interface HostContext {
  effect: (callback: () => void | (() => void), label?: string) => () => void
  webServer: {
    register: (route: HostWebRoute) => () => void
  }
}

/** Build a JSON response that is never cached by the browser. */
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

/** Cordis entry: register the read-only lessons route for the lifetime of the plugin. */
export function apply(ctx: HostContext): void {
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: LESSONS_ROUTE,
    auth: 'required',
    async resource() {
      try {
        return jsonResponse(200, await collectLessons(resolveLessonsDir()))
      } catch (error) {
        const code = error && typeof error === 'object' ? (error as NodeJS.ErrnoException).code : undefined
        const message = error instanceof Error ? error.message : String(error)
        return jsonResponse(code === 'ENOENT' ? 404 : 500, {
          error: code === 'ENOENT' ? 'lessons-not-found' : 'lessons-unavailable',
          message,
        })
      }
    },
  }), 'dsh-learning-tutor: lessons route')
}
