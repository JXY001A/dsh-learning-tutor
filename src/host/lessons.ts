/**
 * Read the numbered lesson folders without ever writing to them.
 *
 * The default root is ~/Desktop/learn-embedding. Set
 * DSH_LEARNING_TUTOR_LESSONS_DIR to override it at request time (useful for
 * local development and fixture-based tests).
 */
import { readdir, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { LegacyLesson as Lesson, LegacyLessonSnapshot as LessonSnapshot, LegacyLessonWarning as LessonWarning } from '../shared/types.js'

/** Only the numbered lesson folders 01 through 10 belong to this page. */
const LESSON_DIR_RE = /^(0[1-9]|10)_[^/]+$/

/** Reference code is the top-level .py file next to the lesson README. */
const CODE_FILE_RE = /\.py$/

/** The longest catalog blurb, counted in code points. */
const SUMMARY_LIMIT = 96

/** Directory read when no explicit root is provided. */
export function resolveLessonsDir(): string {
  return process.env.DSH_LEARNING_TUTOR_LESSONS_DIR || join(homedir(), 'Desktop', 'learn-embedding')
}

/** Present a local path with the home directory abbreviated. */
export function displayPath(path: string): string {
  const home = homedir()
  return path === home ? '~' : path.startsWith(`${home}/`) ? `~/${path.slice(home.length + 1)}` : path
}

/** Strip the inline Markdown used in a heading or paragraph for plain display. */
function plainInline(text: string): string {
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
export function titleOf(markdown: string, fallback: string): string {
  let inFence = false
  for (const line of markdown.replace(/^\uFEFF/, '').split(/\r\n?|\n/)) {
    if (/^```/.test(line.trim())) {
      inFence = !inFence
      continue
    }
    if (inFence) continue
    const match = /^#\s+(.+?)\s*#*\s*$/.exec(line)
    if (match !== null) return plainInline(match[1] ?? '') || fallback
  }
  return fallback
}

/** A short blurb: the first ordinary paragraph after the title, if any. */
export function summaryOf(markdown: string): string {
  const lines = markdown.replace(/^\uFEFF/, '').split(/\r\n?|\n/)
  let inFence = false
  let seenTitle = false
  let buffer: string[] = []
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
function limitSummary(text: string): string {
  const chars = Array.from(text)
  if (chars.length <= SUMMARY_LIMIT) return text
  return `${chars.slice(0, SUMMARY_LIMIT).join('')}…`
}

/** Read the numbered lesson folders and return a browser-ready snapshot. */
export async function collectLessons(root: string = resolveLessonsDir()): Promise<LessonSnapshot> {
  const entries = await readdir(root, { withFileTypes: true })
  const directories = entries
    .filter(entry => entry.isDirectory() && LESSON_DIR_RE.test(entry.name))
    .map(entry => entry.name)
    .sort((left, right) => left.localeCompare(right, 'en', { numeric: true }))

  const warnings: LessonWarning[] = []
  const lessons: Lesson[] = []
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
      lessons.push({
        id: directory,
        number: directory.slice(0, 2),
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
    source: displayPath(root),
    fetchedAt: new Date().toISOString(),
    lessons,
    warnings,
  }
}
