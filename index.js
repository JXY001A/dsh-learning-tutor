/**
 * Host half of the “学习教程 · 选中即问” bundle.
 *
 * It serves one read-only, authenticated same-origin JSON resource with the
 * numbered lessons under ~/Desktop/learn-embedding: each lesson's README.md and
 * its top-level reference .py files. The browser half does all rendering.
 * Nothing under the lessons directory is ever written.
 *
 * Set DSH_LEARNING_TUTOR_LESSONS_DIR to use a different course directory
 * (useful for local development and the fixture-based check script).
 */
import { readdir, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** Human-readable plugin name for diagnostics. */
export const name = 'dsh-learning-tutor'

/** The browser-side webserver service is the only required Host service. */
export const inject = ['webServer']

/** Exact same-origin GET route read by the browser half. Requires an authenticated Peer. */
export const LESSONS_ROUTE = '/dsh-learning-tutor/lessons.json'

/** Source directory. Read at request time; never created or modified. */
export const LESSONS_DIR = process.env.DSH_LEARNING_TUTOR_LESSONS_DIR
  || join(homedir(), 'Desktop', 'learn-embedding')

/** Only the numbered lesson folders 01 through 10 belong to this page. */
const LESSON_DIR_RE = /^(0[1-9]|10)_[^/]+$/

/** Reference code is the top-level .py file next to the lesson README. */
const CODE_FILE_RE = /\.py$/

/** The longest catalog blurb, counted in code points. */
const SUMMARY_LIMIT = 96

/** Strip the inline Markdown used in a heading or paragraph for plain display. */
function plainInline(text) {
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1')
    .trim()
}

/** First level-one heading of a Markdown document, skipping fenced code. */
function titleOf(markdown, fallback) {
  let inFence = false
  for (const line of markdown.replace(/^\uFEFF/, '').split(/\r\n?|\n/)) {
    if (/^```/.test(line.trim())) {
      inFence = !inFence
      continue
    }
    if (inFence) continue
    const match = /^#\s+(.+?)\s*#*\s*$/.exec(line)
    if (match !== null) return plainInline(match[1]) || fallback
  }
  return fallback
}

/** A short blurb: the first ordinary paragraph after the title, if any. */
function summaryOf(markdown) {
  const lines = markdown.replace(/^\uFEFF/, '').split(/\r\n?|\n/)
  let inFence = false
  let seenTitle = false
  let buffer = []
  const flush = () => {
    const text = plainInline(buffer.join(' ').replace(/\s+/g, ' '))
    buffer = []
    return text
  }
  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (/^```/.test(line)) {
      inFence = !inFence
      continue
    }
    if (inFence) continue
    if (!seenTitle) {
      if (/^#\s+/.test(line)) seenTitle = true
      continue
    }
    if (line === '') {
      if (buffer.length > 0) return limitSummary(flush())
      continue
    }
    if (/^(#{1,6})\s/.test(line) || /^>/.test(line) || /^[-*+]\s/.test(line)
      || /^\d+[.)]\s/.test(line) || /^<details\b/i.test(line) || /^---+$/.test(line)) {
      if (buffer.length > 0) return limitSummary(flush())
      continue
    }
    buffer.push(line)
  }
  return buffer.length > 0 ? limitSummary(flush()) : ''
}

/** Cut a blurb to the summary limit without splitting a surrogate pair. */
function limitSummary(text) {
  const chars = Array.from(text)
  if (chars.length <= SUMMARY_LIMIT) return text
  return `${chars.slice(0, SUMMARY_LIMIT).join('')}…`
}

/**
 * Read the ten lesson folders.
 * @param {string} root directory holding the numbered lesson folders
 * @returns {Promise<{source: string, fetchedAt: string, lessons: object[], warnings: {id: string, message: string}[]}>}
 */
export async function collectLessons(root = LESSONS_DIR) {
  const entries = await readdir(root, { withFileTypes: true })
  const directories = entries
    .filter(entry => entry.isDirectory() && LESSON_DIR_RE.test(entry.name))
    .map(entry => entry.name)
    .sort((left, right) => left.localeCompare(right, 'en', { numeric: true }))

  const warnings = []
  const lessons = []
  for (const directory of directories) {
    try {
      const [files, readme] = await Promise.all([
        readdir(join(root, directory), { withFileTypes: true }),
        readFile(join(root, directory, 'README.md'), 'utf8'),
      ])
      const codeNames = files
        .filter(entry => entry.isFile() && CODE_FILE_RE.test(entry.name))
        .map(entry => entry.name)
        .sort((left, right) => left.localeCompare(right, 'en', { numeric: true }))
      const code = []
      for (const codeName of codeNames) {
        code.push({
          name: codeName,
          content: await readFile(join(root, directory, codeName), 'utf8'),
        })
      }
      const number = directory.slice(0, 2)
      lessons.push({
        id: directory,
        number,
        title: titleOf(readme, directory),
        summary: summaryOf(readme),
        readme,
        code,
      })
    } catch (error) {
      warnings.push({ id: directory, message: error instanceof Error ? error.message : String(error) })
    }
  }
  return {
    source: '~/Desktop/learn-embedding',
    fetchedAt: new Date().toISOString(),
    lessons,
    warnings,
  }
}

/** Build a JSON response that is never cached by the browser. */
function jsonResponse(status, value) {
  return new Response(JSON.stringify(value), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  })
}

/**
 * Cordis entry: register the read-only lessons route for the lifetime of the plugin.
 * @param ctx Host context carrying webServer.
 */
export function apply(ctx) {
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: LESSONS_ROUTE,
    auth: 'required',
    async resource(request) {
      try {
        return jsonResponse(200, await collectLessons(LESSONS_DIR))
      } catch (error) {
        const code = error && typeof error === 'object' ? error.code : undefined
        const message = error instanceof Error ? error.message : String(error)
        return jsonResponse(code === 'ENOENT' ? 404 : 500, {
          error: code === 'ENOENT' ? 'lessons-not-found' : 'lessons-unavailable',
          message,
        })
      }
    },
  }), 'dsh-learning-tutor: lessons route')
}
