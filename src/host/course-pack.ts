/**
 * Course Pack v1: pure manifest validation plus loading of one course directory.
 *
 * The manifest is the source of truth. All paths are relative to the lesson
 * directory, must stay inside it (including after resolving symlinks), and are
 * bounded in size before their text is read.
 */
import { readFile, realpath, stat } from 'node:fs/promises'
import { join, sep } from 'node:path'
import type {
  CourseOrigin,
  CoursePackLesson,
  CoursePackManifest,
  CourseProvenance,
  CourseTechnicalContext,
  LessonCodeFile,
  LibraryCourse,
  LibraryLesson,
} from '../shared/types.js'
import { summaryOf } from './lessons.js'

export interface CoursePackIssue {
  path: string
  message: string
}

export interface CoursePackValidation {
  manifest: CoursePackManifest | null
  issues: CoursePackIssue[]
}

export const COURSE_PACK_SCHEMA_VERSION = 1
export const COURSE_ID_MAX_LENGTH = 64
export const COURSE_FILE_MAX_BYTES = 1024 * 1024
export const COURSE_FILE_COUNT_MAX = 300
export const COURSE_TOTAL_FILE_MAX_BYTES = 20 * 1024 * 1024
const LESSON_COUNT_MAX = 200
const ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const ORIGINS: readonly CourseOrigin[] = ['generated', 'legacy-import', 'external-import']

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isText(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== ''
}

function issue(issues: CoursePackIssue[], path: string, message: string): void {
  issues.push({ path, message })
}

function isSafeRelativePath(value: string): boolean {
  if (value.includes('\u0000') || value.includes('\\')) return false
  if (value.startsWith('/') || /^[A-Za-z]:/.test(value)) return false
  const segments = value.split('/')
  return segments.every(segment => segment !== '' && segment !== '.' && segment !== '..')
}

function optionalText(raw: Record<string, unknown>, key: string, issues: CoursePackIssue[], path: string): string | undefined {
  const value = raw[key]
  if (value === undefined) return undefined
  if (typeof value !== 'string') {
    issue(issues, path, key + ' must be a string')
    return undefined
  }
  return value
}

function textArray(
  raw: unknown,
  path: string,
  issues: CoursePackIssue[],
  options: { allowEmpty?: boolean; fallback?: string[] } = {},
): string[] {
  if (raw === undefined) return options.fallback ?? []
  if (!Array.isArray(raw)) {
    issue(issues, path, 'must be an array of strings')
    return []
  }
  if (options.allowEmpty === false && raw.length === 0) {
    issue(issues, path, 'must not be empty')
  }
  const out: string[] = []
  raw.forEach((item, index) => {
    if (!isText(item)) issue(issues, path + '[' + index + ']', 'must be a non-empty string')
    else out.push(item)
  })
  return out
}

function readTechnicalContext(raw: unknown, issues: CoursePackIssue[]): CourseTechnicalContext | undefined {
  if (raw === undefined) return undefined
  if (!isRecord(raw)) {
    issue(issues, 'technicalContext', 'must be an object')
    return undefined
  }
  const context: CourseTechnicalContext = {}
  if (raw.language !== undefined) {
    if (typeof raw.language !== 'string' || raw.language.trim() === '') issue(issues, 'technicalContext.language', 'must be a non-empty string')
    else context.language = raw.language
  }
  if (raw.dependencies !== undefined) context.dependencies = textArray(raw.dependencies, 'technicalContext.dependencies', issues)
  if (raw.conventions !== undefined) context.conventions = textArray(raw.conventions, 'technicalContext.conventions', issues)
  return context
}

function readProvenance(raw: unknown, issues: CoursePackIssue[]): CourseProvenance | undefined {
  if (raw === undefined) return undefined
  if (!isRecord(raw)) {
    issue(issues, 'provenance', 'must be an object')
    return undefined
  }
  if (typeof raw.origin !== 'string' || !ORIGINS.includes(raw.origin as CourseOrigin)) {
    issue(issues, 'provenance.origin', 'must be generated, legacy-import or external-import')
    return undefined
  }
  const provenance: CourseProvenance = { origin: raw.origin as CourseOrigin }
  for (const key of ['source', 'createdAt', 'importedAt', 'promptVersion'] as const) {
    const value = raw[key]
    if (value === undefined) continue
    if (typeof value !== 'string') issue(issues, 'provenance.' + key, 'must be a string')
    else provenance[key] = value
  }
  return provenance
}

/** Validate and normalize one parsed course.json value. */
export function validateCoursePack(raw: unknown): CoursePackValidation {
  const issues: CoursePackIssue[] = []
  if (!isRecord(raw)) return { manifest: null, issues: [{ path: '$', message: 'course.json must be a JSON object' }] }
  if (raw.schemaVersion !== COURSE_PACK_SCHEMA_VERSION) issue(issues, 'schemaVersion', 'must be 1')
  const id = isText(raw.id) ? raw.id : ''
  if (!ID_RE.test(id) || id.length > COURSE_ID_MAX_LENGTH) issue(issues, 'id', 'must be a lowercase kebab-case ID (max 64 characters)')
  const title = isText(raw.title) ? raw.title.trim() : ''
  if (title === '') issue(issues, 'title', 'must be a non-empty string')
  const goal = optionalText(raw, 'goal', issues, 'goal')
  const summary = optionalText(raw, 'summary', issues, 'summary')
  const locale = optionalText(raw, 'locale', issues, 'locale')
  const technicalContext = readTechnicalContext(raw.technicalContext, issues)
  const provenance = readProvenance(raw.provenance, issues)
  const learnerBackground = optionalText(raw, 'learnerBackground', issues, 'learnerBackground')
  const teachingPreferences = raw.teachingPreferences === undefined ? undefined : textArray(raw.teachingPreferences, 'teachingPreferences', issues)

  if (!Array.isArray(raw.lessons)) {
    issue(issues, 'lessons', 'must be an array')
    return { manifest: null, issues }
  }
  if (raw.lessons.length === 0) issue(issues, 'lessons', 'must contain at least one lesson')
  if (raw.lessons.length > LESSON_COUNT_MAX) issue(issues, 'lessons', 'must contain at most ' + LESSON_COUNT_MAX + ' lessons')

  const lessons: CoursePackLesson[] = []
  const lessonIds = new Set<string>()
  raw.lessons.forEach((value, index) => {
    const path = 'lessons[' + index + ']'
    if (!isRecord(value)) {
      issue(issues, path, 'must be an object')
      return
    }
    const lessonId = isText(value.id) ? value.id.trim() : ''
    if (!ID_RE.test(lessonId) || lessonId.length > COURSE_ID_MAX_LENGTH) {
      issue(issues, path + '.id', 'must be a lowercase kebab-case ID (max 64 characters)')
    } else if (lessonIds.has(lessonId)) {
      issue(issues, path + '.id', 'duplicates lesson id "' + lessonId + '"')
    } else {
      lessonIds.add(lessonId)
    }
    const lessonTitle = isText(value.title) ? value.title.trim() : ''
    if (lessonTitle === '') issue(issues, path + '.title', 'must be a non-empty string')
    const lessonContent = isText(value.content) ? value.content : ''
    if (lessonContent === '' || !isSafeRelativePath(lessonContent)) {
      issue(issues, path + '.content', 'must be a safe relative path inside the lesson directory')
    }
    const rawExamples = textArray(value.examples, path + '.examples', issues)
    const examples: string[] = []
    for (const example of rawExamples) {
      if (!isSafeRelativePath(example)) issue(issues, path + '.examples', 'unsafe example path: ' + example)
      else if (examples.includes(example)) issue(issues, path + '.examples', 'duplicates example path: ' + example)
      else examples.push(example)
    }
    lessons.push({
      id: lessonId,
      title: lessonTitle,
      content: lessonContent,
      examples,
      dependsOn: textArray(value.dependsOn, path + '.dependsOn', issues),
      deliverables: textArray(value.deliverables, path + '.deliverables', issues),
    })
  })

  // Dependencies may refer only to existing lessons, without duplicates or cycles.
  for (let index = 0; index < lessons.length; index++) {
    const lesson = lessons[index] as CoursePackLesson
    const seen = new Set<string>()
    for (const dependency of lesson.dependsOn) {
      if (seen.has(dependency)) issue(issues, 'lessons[' + index + '].dependsOn', 'duplicates dependency "' + dependency + '"')
      seen.add(dependency)
      if (dependency === lesson.id) issue(issues, 'lessons[' + index + '].dependsOn', 'a lesson cannot depend on itself')
      else if (!lessonIds.has(dependency)) issue(issues, 'lessons[' + index + '].dependsOn', 'unknown lesson "' + dependency + '"')
      else if (lessons.findIndex(candidate => candidate.id === dependency) >= index) {
        issue(issues, 'lessons[' + index + '].dependsOn', 'must refer to a lesson that appears earlier in the lessons array:"' + dependency + '"')
      }
    }
  }
  const totalFiles = lessons.reduce((count, lesson) => count + 1 + lesson.examples.length, 0)
  if (totalFiles > COURSE_FILE_COUNT_MAX) issue(issues, 'lessons', 'must reference at most ' + COURSE_FILE_COUNT_MAX + ' files (content + examples)')
  const visit = new Map<string, 'visiting' | 'done'>()
  const reportCycle = (lessonId: string, trail: string[]): void => {
    issue(issues, 'lessons.dependsOn', 'dependency cycle: ' + trail.concat(lessonId).join(' -> '))
  }
  const walk = (lessonId: string, trail: string[]): void => {
    const state = visit.get(lessonId)
    if (state === 'done') return
    if (state === 'visiting') {
      reportCycle(lessonId, trail.slice(trail.indexOf(lessonId)))
      return
    }
    visit.set(lessonId, 'visiting')
    const lesson = lessons.find(candidate => candidate.id === lessonId)
    for (const dependency of lesson?.dependsOn ?? []) walk(dependency, trail.concat(lessonId))
    visit.set(lessonId, 'done')
  }
  for (const lesson of lessons) walk(lesson.id, [])

  if (provenance?.origin === 'generated' && goal === undefined) {
    issue(issues, 'goal', 'is required for generated courses')
  }
  if (issues.length > 0) return { manifest: null, issues }
  return {
    manifest: {
      schemaVersion: COURSE_PACK_SCHEMA_VERSION,
      id,
      title,
      ...(goal === undefined ? {} : { goal }),
      ...(summary === undefined ? {} : { summary }),
      ...(locale === undefined ? {} : { locale }),
      ...(technicalContext === undefined ? {} : { technicalContext }),
      ...(provenance === undefined ? {} : { provenance }),
      ...(learnerBackground === undefined ? {} : { learnerBackground }),
      ...(teachingPreferences === undefined ? {} : { teachingPreferences }),
      lessons,
    },
    issues: [],
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function readTextInside(baseDir: string, relativePath: string): Promise<string> {
  const base = await realpath(baseDir)
  const target = await realpath(join(baseDir, relativePath))
  if (target !== base && !target.startsWith(base + sep)) {
    throw new Error('path resolves outside the lesson directory')
  }
  const info = await stat(target)
  if (!info.isFile()) throw new Error('not a regular file')
  if (info.size > COURSE_FILE_MAX_BYTES) throw new Error('file exceeds ' + COURSE_FILE_MAX_BYTES + ' bytes')
  return readFile(target, 'utf8')
}

export interface LoadedCourse {
  course: LibraryCourse | null
  /** Problems that make the course unreadable. */
  issues: CoursePackIssue[]
  /** Tolerated problems: the lesson stays readable without the missing reference file. */
  warnings: CoursePackIssue[]
}

export interface LoadCourseOptions {
  /** Import/publish keep strict: a missing example makes the whole pack fail. */
  strict?: boolean
}

/** Validate one courses/<id>/ directory and read every file the manifest names. */
export async function loadLibraryCourse(
  courseDirectory: string,
  directoryName: string,
  options: LoadCourseOptions = {},
): Promise<LoadedCourse> {
  const issues: CoursePackIssue[] = []
  const warnings: CoursePackIssue[] = []
  const strict = options.strict === true
  let raw: unknown
  try {
    const text = (await readFile(join(courseDirectory, 'course.json'), 'utf8')).replace(/^\uFEFF/, '')
    raw = JSON.parse(text)
  } catch (error) {
    return { course: null, issues: [{ path: 'course.json', message: messageOf(error) }], warnings }
  }
  const validation = validateCoursePack(raw)
  if (validation.manifest === null) return { course: null, issues: validation.issues, warnings }
  const manifest = validation.manifest
  if (manifest.id !== directoryName) {
    issue(issues, 'id', 'course id "' + manifest.id + '" must match its directory name "' + directoryName + '"')
    return { course: null, issues, warnings }
  }

  const lessons: LibraryLesson[] = []
  let totalBytes = 0
  const accountBytes = (text: string): void => {
    totalBytes += Buffer.byteLength(text, 'utf8')
    if (totalBytes > COURSE_TOTAL_FILE_MAX_BYTES) {
      issue(issues, 'lessons', 'course files exceed ' + COURSE_TOTAL_FILE_MAX_BYTES + ' bytes in total')
    }
  }
  for (let index = 0; index < manifest.lessons.length; index++) {
    const spec = manifest.lessons[index] as CoursePackLesson
    const lessonDirectory = join(courseDirectory, 'lessons', spec.id)
    try {
      const readme = await readTextInside(lessonDirectory, spec.content)
      accountBytes(readme)
      const code: LessonCodeFile[] = []
      for (const example of spec.examples) {
        try {
          const content = await readTextInside(lessonDirectory, example)
          accountBytes(content)
          code.push({ name: example, content })
        } catch (error) {
          const problem = { path: 'lessons/' + spec.id + '/' + example, message: messageOf(error) }
          if (strict) issues.push(problem)
          else warnings.push(problem)
        }
      }
      if (issues.length === 0) {
        lessons.push({
          id: spec.id,
          key: manifest.id + '/' + spec.id,
          courseId: manifest.id,
          number: String(index + 1).padStart(2, '0'),
          title: spec.title,
          summary: summaryOf(readme),
          readme,
          code,
          dependsOn: spec.dependsOn,
          deliverables: spec.deliverables,
        })
      }
    } catch (error) {
      issue(issues, 'lessons/' + spec.id + '/' + spec.content, messageOf(error))
    }
  }
  if (issues.length > 0) return { course: null, issues, warnings }
  return {
    course: {
      id: manifest.id,
      title: manifest.title,
      goal: manifest.goal ?? '',
      summary: manifest.summary ?? '',
      locale: manifest.locale ?? '',
      technicalContext: manifest.technicalContext ?? null,
      provenance: manifest.provenance ?? null,
      ...(manifest.learnerBackground === undefined ? {} : { learnerBackground: manifest.learnerBackground }),
      ...(manifest.teachingPreferences === undefined ? {} : { teachingPreferences: manifest.teachingPreferences }),
      lessons,
    },
    issues: [],
    warnings,
  }
}
