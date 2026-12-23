/**
 * Legacy numbered-course recognition, preview, and copy import.
 *
 * The source directory is only read. An import writes a Course Pack v1 into a
 * staging directory inside the library and renames it into courses/<id>
 * only after the generated pack validates.
 */
import { createHash, randomUUID } from 'node:crypto'
import { access, mkdir, rename, rm, rmdir, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type {
  CoursePackLesson,
  CoursePackManifest,
  LegacyImportResult,
  LegacyPreview,
  LegacyPreviewResult,
} from '../shared/types.js'
import { loadLibraryCourse } from './course-pack.js'
import { resolveLibraryRoot } from './library.js'
import { collectLessons, displayPath, resolveLessonsDir } from './lessons.js'

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Lowercase ASCII slug for IDs. Non-ASCII titles fall back to a safe prefix. */
export function slugify(value: string): string {
  const ascii = value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  const slug = ascii.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 56)
  return slug === '' ? 'legacy-course' : slug
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

async function uniqueCourseId(libraryRoot: string, base: string): Promise<string> {
  for (let suffix = 1; suffix < 1000; suffix++) {
    const candidate = suffix === 1 ? base : base.slice(0, 50) + '-' + suffix
    if (!(await pathExists(join(libraryRoot, 'courses', candidate)))) return candidate
  }
  throw new Error('could not allocate a unique course id')
}

function lessonSpecs(lessons: Awaited<ReturnType<typeof collectLessons>>['lessons']): CoursePackLesson[] {
  const used = new Set<string>()
  return lessons.map((lesson, index) => {
    let base = slugify(lesson.id)
    if (base === 'legacy-course') base = 'lesson-' + String(index + 1).padStart(2, '0')
    let id = base
    let suffix = 2
    while (used.has(id)) {
      id = base.slice(0, 58) + '-' + suffix
      suffix += 1
    }
    used.add(id)
    return {
      id,
      title: lesson.title,
      content: 'README.md',
      examples: lesson.code.map(file => 'examples/' + file.name),
      dependsOn: [],
      deliverables: [],
    }
  })
}

function buildLegacyManifest(
  snapshot: Awaited<ReturnType<typeof collectLessons>>,
  legacyRoot: string,
  targetId: string,
  now: Date,
): CoursePackManifest {
  const title = basename(legacyRoot) || 'legacy-course'
  const summary = snapshot.lessons.find(lesson => lesson.summary !== '')?.summary ?? ''
  return {
    schemaVersion: 1,
    id: targetId,
    title,
    ...(summary === '' ? {} : { summary }),
    lessons: lessonSpecs(snapshot.lessons),
    provenance: {
      origin: 'legacy-import',
      source: 'legacy:' + (basename(legacyRoot) || 'learn-embedding'),
      importedAt: now.toISOString(),
    },
  }
}

/** Read and describe the legacy directory without writing anything. */
export async function previewLegacyImport(
  legacyRoot: string = resolveLessonsDir(),
  libraryRoot: string = resolveLibraryRoot(),
): Promise<LegacyPreviewResult> {
  let snapshot
  try {
    snapshot = await collectLessons(legacyRoot)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR') return { available: false }
    throw error
  }
  if (snapshot.lessons.length === 0) return { available: false }
  const baseId = slugify(basename(legacyRoot) || 'legacy-course')
  const targetId = await uniqueCourseId(libraryRoot, baseId)
  const codeCount = snapshot.lessons.reduce((total, lesson) => total + lesson.code.length, 0)
  const specs = lessonSpecs(snapshot.lessons)
  const preview: LegacyPreview = {
    title: basename(legacyRoot) || 'legacy-course',
    suggestedId: baseId,
    targetId,
    alreadyImported: targetId !== baseId,
    source: displayPath(legacyRoot),
    lessonCount: snapshot.lessons.length,
    codeCount,
    lessons: snapshot.lessons.map((lesson, index) => ({
      id: specs[index]?.id ?? '',
      number: lesson.number,
      title: lesson.title,
      summary: lesson.summary,
      codeCount: lesson.code.length,
    })),
    warnings: snapshot.warnings.map(warning => warning.id + ': ' + warning.message),
    previewToken: legacyFingerprint(snapshot),
  }
  return { available: true, preview }
}

export interface LegacyImportOptions {
  legacyRoot?: string
  libraryRoot?: string
  now?: Date
  /** Fingerprint returned by previewLegacyImport; a changed source requires a new preview. */
  previewToken: string
}

export class LegacyPreviewStaleError extends Error {
  readonly code = 'preview-stale'
  constructor() {
    super('legacy source changed after the preview; preview it again before importing')
    this.name = 'LegacyPreviewStaleError'
  }
}

/** Content-based preview fingerprint, independent of file mtimes. */
function legacyFingerprint(snapshot: Awaited<ReturnType<typeof collectLessons>>): string {
  const hash = createHash('sha1').update('legacy-preview-v1\0')
  for (const lesson of snapshot.lessons) {
    hash.update('lesson\0' + lesson.id + '\0' + lesson.title + '\0' + lesson.readme + '\0')
    for (const file of lesson.code) hash.update('file\0' + file.name + '\0' + file.content + '\0')
  }
  for (const warning of snapshot.warnings) hash.update('warning\0' + warning.id + '\0' + warning.message + '\0')
  return hash.digest('hex').slice(0, 16)
}

/** Copy a recognised legacy course into the library as Course Pack v1. */
export async function importLegacyCourse(options: LegacyImportOptions): Promise<LegacyImportResult> {
  const legacyRoot = options.legacyRoot ?? resolveLessonsDir()
  const libraryRoot = options.libraryRoot ?? resolveLibraryRoot()
  const snapshot = await collectLessons(legacyRoot)
  if (snapshot.lessons.length === 0) throw new Error('no legacy lessons were found')
  if (legacyFingerprint(snapshot) !== options.previewToken) throw new LegacyPreviewStaleError()
  const targetId = await uniqueCourseId(libraryRoot, slugify(basename(legacyRoot) || 'legacy-course'))
  const manifest = buildLegacyManifest(snapshot, legacyRoot, targetId, options.now ?? new Date())
  const stagingParent = join(libraryRoot, '.import-staging')
  const staging = join(stagingParent, 'legacy-' + randomUUID())
  try {
    await mkdir(join(staging, 'lessons'), { recursive: true })
    for (let index = 0; index < snapshot.lessons.length; index++) {
      const source = snapshot.lessons[index]
      const spec = manifest.lessons[index]
      if (source === undefined || spec === undefined) continue
      const lessonDirectory = join(staging, 'lessons', spec.id)
      await mkdir(join(lessonDirectory, 'examples'), { recursive: true })
      await writeFile(join(lessonDirectory, 'README.md'), source.readme, 'utf8')
      for (const file of source.code) {
        await writeFile(join(lessonDirectory, 'examples', file.name), file.content, 'utf8')
      }
    }
    await writeFile(join(staging, 'course.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8')
    const loaded = await loadLibraryCourse(staging, targetId, { strict: true })
    if (loaded.course === null) {
      throw new Error('imported pack failed validation: ' + loaded.issues.map(item => item.path + ': ' + item.message).join('; '))
    }
    await mkdir(join(libraryRoot, 'courses'), { recursive: true })
    await rename(staging, join(libraryRoot, 'courses', targetId))
    try {
      await rmdir(stagingParent)
    } catch {
      // Another import can reuse the staging directory.
    }
    return { courseId: targetId, title: manifest.title }
  } catch (error) {
    await rm(staging, { recursive: true, force: true }).catch(() => {})
    throw new Error('legacy import failed: ' + messageOf(error))
  }
}