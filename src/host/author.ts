/**
 * M1 course-author draft service (M1.1 first-lesson preview + M1.2 remaining
 * lessons and final save).
 *
 * The Host owns the draft, its revision/confirmation state, file paths and the
 * only write boundary for generated content. Agent tools can submit outline and
 * lesson content for an active Host-issued request; only owner UI actions can
 * confirm an outline, request remaining lessons and save the finished draft
 * into courses/. Unpublished drafts never enter courses/.
 */
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type {
  CourseDraftMetrics,
  CourseDraftPhase,
  CourseLessonMetric,
  CourseLessonRunState,
  CourseDraftSnapshot,
  CourseDraftStatus,
  CourseDraftStatusSnapshot,
  CourseDraftStatusView,
  CourseDraftPublication,
  CourseDraftTimings,
  CourseDraftView,
  CourseOutline,
  CourseOutlineLesson,
  CourseSource,
  CoursePackManifest,
  LessonCodeFile,
  LessonExampleFile,
  LessonHandoff,
  LibraryCourse,
  LibraryLesson,
  LibrarySnapshot,
} from '../shared/types.js'
import { COURSE_AUTHOR_PRESET_ID, COURSE_AUTHOR_PROMPT_VERSION } from '../shared/constants.js'
import {
  COURSE_FILE_COUNT_MAX,
  COURSE_FILE_MAX_BYTES,
  COURSE_TOTAL_FILE_MAX_BYTES,
  loadLibraryCourse,
  validateCoursePack,
} from './course-pack.js'
import { readLibrary } from './library.js'
import { summaryOf } from './lessons.js'

const DRAFT_ID_RE = /^draft-[a-z0-9]+(?:-[a-z0-9]+)*$/
const LESSON_ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const LESSON_MIN_CHARS = 500
const CONTINUE_COOLDOWN_MS = 8_000
/** After the initial invalid submission the Agent may auto-fix and resubmit at most twice. */
export const MAX_AUTOFIX_RETRIES = 2
const STYLE_NOTE_MAX_CHARS = 1000
const STYLE_NOTE_MAX_COUNT = 20

export class AuthorError extends Error {
  readonly code: string
  readonly status: number
  readonly issues: string[]
  constructor(code: string, message: string, options: { status?: number; issues?: string[] } = {}) {
    super(message)
    this.name = 'AuthorError'
    this.code = code
    this.status = options.status ?? 400
    this.issues = options.issues ?? []
  }
}

export interface StoredContinuation {
  requestId: string
  kind: 'first_lesson' | 'remaining_lessons'
  state: 'requested' | 'failed' | 'idle'
  requestedAt: string
  error?: string
  /** True while the owner is explicitly regenerating the existing first lesson. */
  regeneration?: boolean
  /** Review state restored when a regeneration attempt is cancelled, rejected or fails. */
  restoreStatus?: 'first_lesson_review' | 'course_review'
}

/** One validated lesson persisted under .drafts/<draftId>/lessons/<lessonId>/. */
export interface StoredLesson {
  lessonId: string
  title: string
  revision: number
  readmePath: string
  examples: string[]
  handoffPath: string
  savedAt: string
  validation: { structural: boolean; content: boolean; issues: string[] }
}

export type StoredFirstLesson = StoredLesson

export type StoredPublication = CourseDraftPublication

export interface StoredGeneration {
  attemptId: string
  requestId: string
  claimedAt: string
}

/** The persisted draft, including fields the UI should not need to see. */
export interface StoredDraft {
  schemaVersion: 1
  draftId: string
  profileName: string
  sessionId: string | null
  requestId: string | null
  revision: number
  confirmedRevision: number | null
  status: CourseDraftStatus
  goal: string
  learnerBackground: string
  constraints: string
  outline: CourseOutline | null
  sources: CourseSource[]
  /** True only when this draft's bound session was created by the plugin (safe exclusive cancel target). */
  pluginOwnedSession?: boolean
  /** Outcome of the last owner Stop action; null until stopped. */
  lastStop?: { cancelRequested: boolean; cancelError: string | null; at: string } | null
  /** Owner feedback that forms the course-level teaching style contract for later lessons. */
  styleNotes: string[]
  /** Invalid submissions per lesson id for the current owner-requested run. */
  lessonFailures: Record<string, number>
  /** When the current lesson attempt was claimed; used for Host-observable lesson duration. */
  lessonStartedAt: Record<string, string>
  /** First lesson alias kept for the M1.1 preview/API; mirrors lessons[0]. */
  firstLesson: StoredFirstLesson | null
  /** All lessons completed for the current revision, in outline order. */
  lessons: StoredLesson[]
  publication: StoredPublication | null
  timings: CourseDraftTimings
  metrics: CourseDraftMetrics
  continuation: StoredContinuation | null
  generation: StoredGeneration | null
  lastError: string | null
  createdAt: string
  updatedAt: string
}

export interface CreateDraftInput {
  goal: string
  learnerBackground?: string
  constraints?: string
  assumptions?: string[]
  profileName: string
  sessionId?: string
  requestId?: string
}

export interface SaveOutlineInput {
  draftId: string
  expectedRevision: number
  outline: unknown
  sources?: unknown
  /** Required only for an outline with more than ten lessons. */
  lessonCountConfirmed?: boolean
}

export interface WriteFirstLessonInput {
  draftId: string
  expectedRevision: number
  attemptId: string
  lessonId: string
  content: string
  examples?: unknown
  handoff?: unknown
  sources?: unknown
}

export interface FirstLessonValidation {
  structural: boolean
  content: boolean
  issues: string[]
}

export interface AuthorSessionController {
  prompt: (request: {
    sessionId: string
    requestId: string
    mode: 'queue'
    content: Array<{ type: 'text'; text: string }>
  }, signal: AbortSignal) => Promise<unknown>
  /** Create a fresh ordinary session; used only for an explicit owner rebind. */
  create?: (request: { agentPreset?: string }) => Promise<{ sessionId: string; agentPreset?: string }>
  /** Cancel the active user turn of a live session. Only safe on sessions exclusively owned by the plugin. */
  cancel?: (request: { sessionId: string }) => Promise<unknown> | unknown
  /** Read recent durable events; used to attribute the active turn to this plugin's requestId before cancelling. */
  events?: (request: { address: { sessionId: string }; maxMessages?: number }, signal?: AbortSignal) => Promise<unknown> | unknown
}

const TOKEN_NOTE = 'Not exposed by DSH 0.3.0-rc.3 tool context; not estimated.'

function nowIso(): string {
  return new Date().toISOString()
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isText(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== ''
}

function textOrEmpty(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function uniqueStrings(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null
  const out: string[] = []
  for (const item of value) {
    if (!isText(item)) return null
    const text = item.trim()
    if (!out.includes(text)) out.push(text)
  }
  return out
}

function isSafeRelativePath(value: string): boolean {
  if (value.includes('\u0000') || value.includes('\\')) return false
  if (value.startsWith('/') || /^[A-Za-z]:/.test(value)) return false
  return value.split('/').every(segment => segment !== '' && segment !== '.' && segment !== '..')
}

function safeDraftId(draftId: unknown): string {
  if (typeof draftId !== 'string' || !DRAFT_ID_RE.test(draftId)) {
    throw new AuthorError('invalid-draft-id', 'draftId is not a valid course draft id')
  }
  return draftId
}

function draftDirectory(root: string, draftId: string): string {
  return join(root, '.drafts', safeDraftId(draftId))
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}

async function writeJsonAtomic(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const temp = path + '.tmp-' + randomUUID()
  await writeFile(temp, JSON.stringify(value, null, 2) + '\n', 'utf8')
  await rename(temp, path)
}

function draftPath(root: string, draftId: string): string {
  return join(draftDirectory(root, draftId), 'draft.json')
}

function baseDraft(input: CreateDraftInput): StoredDraft {
  const now = nowIso()
  return {
    schemaVersion: 1,
    draftId: 'draft-' + randomUUID().replaceAll('-', '').slice(0, 12),
    profileName: input.profileName,
    sessionId: input.sessionId ?? null,
    pluginOwnedSession: false,
    lastStop: null,
    requestId: input.requestId ?? null,
    revision: 0,
    confirmedRevision: null,
    status: 'outline_draft',
    goal: input.goal.trim(),
    learnerBackground: textOrEmpty(input.learnerBackground),
    constraints: textOrEmpty(input.constraints),
    outline: null,
    sources: [],
    styleNotes: [],
    lessonFailures: {},
    lessonStartedAt: {},
    firstLesson: null,
    lessons: [],
    publication: null,
    timings: { outlineGenerateMs: null, firstLessonGenerateMs: null, firstReadableMs: null, fullCourseGenerateMs: null },
    metrics: {
      firstLessonAttempts: 0,
      retryCount: 0,
      remainingAttempts: 0,
      modelCalls: null,
      tokens: null,
      tokenNote: TOKEN_NOTE,
      lessonMetrics: [],
    },
    continuation: null,
    generation: null,
    lastError: null,
    createdAt: now,
    updatedAt: now,
  }
}

/** Create an unconfirmed draft. No outline or lesson content exists yet. */
export async function createDraft(root: string, input: CreateDraftInput): Promise<StoredDraft> {
  if (!isText(input.goal)) throw new AuthorError('goal-required', 'goal must be a non-empty string')
  if (!isText(input.profileName)) throw new AuthorError('profile-required', 'profileName is required')
  const draft = baseDraft(input)
  await writeJsonAtomic(draftPath(root, draft.draftId), draft)
  return draft
}

interface ReadDraftResult {
  draft: StoredDraft
  directory: string
}

/** Read the single source of truth for one draft, validating its minimal shape. */
export async function readDraft(root: string, draftId: string): Promise<ReadDraftResult> {
  const id = safeDraftId(draftId)
  const directory = draftDirectory(root, id)
  let raw: unknown
  try {
    raw = JSON.parse(await readFile(join(directory, 'draft.json'), 'utf8')) as unknown
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new AuthorError('draft-not-found', 'course draft not found: ' + id, { status: 404 })
    }
    throw new AuthorError('draft-read-failed', 'could not read course draft: ' + (error instanceof Error ? error.message : String(error)), { status: 500 })
  }
  if (!isRecord(raw) || raw.schemaVersion !== 1 || raw.draftId !== id || !isText(raw.goal)
    || typeof raw.revision !== 'number' || typeof raw.status !== 'string' || !isRecord(raw.metrics) || !isRecord(raw.timings)) {
    throw new AuthorError('draft-invalid', 'course draft is malformed: ' + id, { status: 500 })
  }
  const draft = raw as unknown as StoredDraft
  // Forward-compatible defaults for drafts persisted by M1.1 before M1.2 fields existed.
  if (!Array.isArray(draft.lessons)) {
    draft.lessons = draft.firstLesson !== null && draft.firstLesson !== undefined && draft.firstLesson.revision === draft.revision ? [draft.firstLesson] : []
  }
  if (draft.firstLesson === undefined) draft.firstLesson = draft.lessons.find(item => item.revision === draft.revision) ?? null
  if (draft.publication === undefined) draft.publication = null
  if (draft.sources === undefined) draft.sources = []
  if (typeof draft.pluginOwnedSession !== 'boolean') draft.pluginOwnedSession = false
  if (draft.lastStop === undefined) draft.lastStop = null
  if (!Array.isArray(draft.styleNotes)) draft.styleNotes = []
  if (!isRecord(draft.lessonFailures)) draft.lessonFailures = {}
  if (!isRecord(draft.lessonStartedAt)) draft.lessonStartedAt = {}
  if (!Array.isArray(draft.metrics.lessonMetrics)) draft.metrics.lessonMetrics = []
  if (draft.continuation === undefined) draft.continuation = null
  if (draft.continuation !== null && draft.continuation.kind === undefined) draft.continuation.kind = 'first_lesson'
  if (draft.generation === undefined) draft.generation = null
  if (draft.lastError === undefined) draft.lastError = null
  if (draft.timings.fullCourseGenerateMs === undefined) draft.timings.fullCourseGenerateMs = null
  if (typeof draft.metrics.remainingAttempts !== 'number') draft.metrics.remainingAttempts = 0
  // Compatibility: before the single-lesson fix, a completed one-lesson course stayed in first_lesson_review.
  if (isLegacyCompletedSingleLessonDraft(draft)) {
    draft.status = 'course_review'
    draft.continuation = null
    draft.generation = null
    draft.lastError = null
    await writeDraft(root, draft).catch(() => undefined)
  }
  return { draft, directory }
}

export async function writeDraft(root: string, draft: StoredDraft): Promise<void> {
  draft.updatedAt = nowIso()
  await writeJsonAtomic(draftPath(root, draft.draftId), draft)
}

export async function listDraftIds(root: string): Promise<string[]> {
  let entries
  try {
    entries = await readdir(join(root, '.drafts'), { withFileTypes: true })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
  return entries
    .filter(entry => entry.isDirectory() && DRAFT_ID_RE.test(entry.name))
    .map(entry => entry.name)
    .sort()
}

function sourceCheckedAt(value: unknown): string {
  if (typeof value === 'string') {
    const parsed = Date.parse(value)
    if (!Number.isNaN(parsed)) return new Date(parsed).toISOString().slice(0, 10)
  }
  return new Date().toISOString().slice(0, 10)
}

/** Validate real source records. A source cannot exist without an http(s) URL. */
export function normalizeSources(raw: unknown): CourseSource[] {
  if (raw === undefined) return []
  if (!Array.isArray(raw)) throw new AuthorError('sources-invalid', 'sources must be an array')
  const out: CourseSource[] = []
  raw.forEach((value, index) => {
    if (!isRecord(value) || !isText(value.url) || !/^https?:\/\//i.test(value.url)) {
      throw new AuthorError('sources-invalid', `sources[${index}].url must be an http(s) URL`)
    }
    const source: CourseSource = {
      url: value.url.trim(),
      checkedAt: sourceCheckedAt(value.checkedAt),
    }
    if (isText(value.title)) source.title = value.title.trim()
    if (isText(value.version)) source.version = value.version.trim()
    if (isText(value.note)) source.note = value.note.trim()
    out.push(source)
  })
  return out
}

function mergeSources(previous: CourseSource[], next: CourseSource[]): CourseSource[] {
  const seen = new Set(previous.map(source => source.url + '\0' + (source.version ?? '')))
  const out = previous.slice()
  for (const source of next) {
    const key = source.url + '\0' + (source.version ?? '')
    if (!seen.has(key)) {
      seen.add(key)
      out.push(source)
    }
  }
  return out
}

/**
 * Normalize a generated outline. The shape follows the M1.1 product brief and
 * is deliberately kept separate from Course Pack v1: it is a draft artifact.
 */
export function normalizeOutline(raw: unknown, options: { lessonCountConfirmed?: boolean } = {}): { outline: CourseOutline | null; issues: string[] } {
  const issues: string[] = []
  if (!isRecord(raw)) return { outline: null, issues: ['outline must be an object'] }
  const text = (key: string) => {
    if (!isText(raw[key])) issues.push(`outline.${key} must be a non-empty string`)
    return isText(raw[key]) ? raw[key].trim() : ''
  }
  const list = (key: string, allowEmpty = true) => {
    const value = uniqueStrings(raw[key])
    if (value === null) {
      issues.push(`outline.${key} must be an array of non-empty strings`)
      return []
    }
    if (!allowEmpty && value.length === 0) issues.push(`outline.${key} must not be empty`)
    return value
  }
  const title = text('title')
  const goal = text('goal')
  const audience = text('audience')
  const learnerBackground = text('learnerBackground')
  const teachingStrategy = text('teachingStrategy')
  const technicalEnvironment = text('technicalEnvironment')
  const assumptions = list('assumptions')
  const prerequisites = list('prerequisites')
  const outcomes = list('outcomes', false)
  if (raw.finalOutcome !== undefined && typeof raw.finalOutcome !== 'string') issues.push('outline.finalOutcome must be a string')
  if (!Array.isArray(raw.lessons) || raw.lessons.length === 0) {
    issues.push('outline.lessons must contain at least one lesson')
    return { outline: null, issues }
  }
  if (raw.lessons.length > 10 && options.lessonCountConfirmed !== true) {
    issues.push('outline.lessons has more than 10 lessons; ask the user explicitly and pass lessonCountConfirmed: true')
  }
  const lessons: CourseOutlineLesson[] = []
  const ids = new Set<string>()
  raw.lessons.forEach((value, index) => {
    const path = `outline.lessons[${index}]`
    if (!isRecord(value)) {
      issues.push(path + ' must be an object')
      return
    }
    const id = isText(value.id) ? value.id.trim() : ''
    if (!LESSON_ID_RE.test(id) || id.length > 64) issues.push(path + '.id must be lowercase kebab-case')
    else if (ids.has(id)) issues.push(path + '.id duplicates another lesson id')
    ids.add(id)
    const read = (key: string) => {
      if (!isText(value[key])) issues.push(`${path}.${key} must be a non-empty string`)
      return isText(value[key]) ? value[key].trim() : ''
    }
    const concepts = uniqueStrings(value.keyConcepts)
    if (concepts === null || concepts.length === 0) issues.push(path + '.keyConcepts must be a non-empty string array')
    const dependsOn = uniqueStrings(value.dependsOn)
    if (dependsOn === null) issues.push(path + '.dependsOn must be a string array')
    const minutes = value.estimatedMinutes
    if (typeof minutes !== 'number' || !Number.isFinite(minutes) || minutes <= 0) issues.push(path + '.estimatedMinutes must be a positive number')
    lessons.push({
      id,
      title: read('title'),
      objective: read('objective'),
      keyConcepts: concepts ?? [],
      practice: read('practice'),
      checkpoint: read('checkpoint'),
      dependsOn: dependsOn ?? [],
      estimatedMinutes: typeof minutes === 'number' && Number.isFinite(minutes) ? Math.max(1, Math.round(minutes)) : 0,
    })
  })
  lessons.forEach((lesson, index) => {
    const seen = new Set<string>()
    for (const dependency of lesson.dependsOn) {
      if (seen.has(dependency)) issues.push(`outline.lessons[${index}].dependsOn duplicates "${dependency}"`)
      seen.add(dependency)
      const dependencyIndex = lessons.findIndex(candidate => candidate.id === dependency)
      if (dependencyIndex === -1) issues.push(`outline.lessons[${index}].dependsOn references unknown lesson "${dependency}"`)
      else if (dependencyIndex >= index) issues.push(`outline.lessons[${index}].dependsOn must refer to an earlier lesson: "${dependency}"`)
    }
  })
  const total = lessons.reduce((sum, lesson) => sum + lesson.estimatedMinutes, 0)
  if (raw.totalEstimatedMinutes !== undefined && (typeof raw.totalEstimatedMinutes !== 'number' || raw.totalEstimatedMinutes <= 0)) issues.push('outline.totalEstimatedMinutes must be a positive number when present')
  if (issues.length > 0) return { outline: null, issues }
  const finalOutcome = isText(raw.finalOutcome) ? raw.finalOutcome.trim() : undefined
  return {
    outline: {
      title,
      goal,
      audience,
      learnerBackground,
      assumptions,
      prerequisites,
      outcomes,
      teachingStrategy,
      technicalEnvironment,
      ...(finalOutcome === undefined ? {} : { finalOutcome }),
      lessons,
      totalEstimatedMinutes: total,
    },
    issues: [],
  }
}

export async function saveOutline(root: string, input: SaveOutlineInput): Promise<StoredDraft> {
  const { draft } = await readDraft(root, input.draftId)
  if (input.expectedRevision !== draft.revision) {
    throw new AuthorError('revision-conflict', `outline changed (expected revision ${input.expectedRevision}, current ${draft.revision}); read the draft again before saving`, { status: 409 })
  }
  const { outline, issues } = normalizeOutline(input.outline, { lessonCountConfirmed: input.lessonCountConfirmed === true })
  if (outline === null) throw new AuthorError('outline-invalid', 'outline validation failed: ' + issues.join('; '), { issues })
  const sources = input.sources === undefined ? [] : normalizeSources(input.sources)
  const hadProgress = draft.confirmedRevision !== null || draft.firstLesson !== null || draft.lessons.length > 0 || draft.publication !== null
  draft.revision += 1
  draft.confirmedRevision = null
  draft.outline = outline
  draft.status = hadProgress ? 'needs_revision' : 'outline_draft'
  draft.generation = null
  draft.continuation = null
  draft.firstLesson = null
  draft.lessons = []
  draft.publication = null
  draft.lastError = null
  draft.sources = mergeSources(draft.sources, sources)
  draft.timings.outlineGenerateMs = Math.max(0, Date.now() - Date.parse(draft.createdAt))
  draft.timings.firstLessonGenerateMs = null
  draft.timings.firstReadableMs = null
  draft.timings.fullCourseGenerateMs = null
  draft.metrics.remainingAttempts = 0
  draft.metrics.lessonMetrics = []
  draft.lessonFailures = {}
  draft.lessonStartedAt = {}
  await writeDraft(root, draft)
  await writeJsonAtomic(join(draftDirectory(root, draft.draftId), 'outline.json'), outline)
  await writeJsonAtomic(join(draftDirectory(root, draft.draftId), 'sources.json'), draft.sources)
  return draft
}

export async function confirmOutline(root: string, draftId: string, revision: number): Promise<StoredDraft> {
  const { draft } = await readDraft(root, draftId)
  if (revision !== draft.revision) {
    throw new AuthorError('revision-conflict', `outline revision is ${draft.revision}, not ${revision}`, { status: 409 })
  }
  if (draft.outline === null) throw new AuthorError('outline-missing', 'cannot confirm a draft without an outline')
  if (draft.confirmedRevision === revision) return draft
  if (draft.status === 'needs_retry' || draft.status === 'generating_first_lesson' || draft.status === 'first_lesson_review'
    || draft.status === 'generating_remaining' || draft.status === 'course_review' || draft.status === 'published') {
    throw new AuthorError('invalid-state', `cannot confirm while draft is ${draft.status}`, { status: 409 })
  }
  draft.confirmedRevision = revision
  draft.status = 'outline_confirmed'
  draft.continuation = null
  draft.generation = null
  draft.lastError = null
  await writeDraft(root, draft)
  return draft
}

export function continuationPrompt(draft: StoredDraft, requestId: string): string {
  return [
    '【学习教程 · 课程草稿】用户已经在插件中确认了课程大纲。',
    `draftId: ${draft.draftId}`,
    `revision: ${draft.revision}`,
    `requestId: ${requestId}`,
    '请使用 Course Author Skill：直接用上面的 draftId、revision、requestId 调用 course_claim_first_lesson 认领本次生成；它会返回当前 outline 和 attemptId。然后只生成第一课，并调用 course_write_first_lesson 提交第一课与 handoff。',
    '不要先调用 course_get_draft（除非工具返回冲突需要核对）；不要再次请求大纲确认；不要生成后续课；不要直接把文件写到学习库。',
    '如果当前状态不是已确认，或身份/版本不匹配，请说明原因并停止。',
  ].join('\n')
}

export interface ContinuationResult {
  draft: StoredDraft
  started: boolean
  error?: string
}

/**
 * Reserve the next first-lesson generation request, then ask the bound DSH
 * session to continue. The reservation happens first so an old in-flight Agent
 * task can no longer submit after a new request takes over.
 */
export async function requestFirstLessonContinuation(
  root: string,
  draftId: string,
  revision: number,
  sessionController: AuthorSessionController | undefined,
  options: { retry?: boolean } = {},
): Promise<ContinuationResult> {
  const { draft } = await readDraft(root, draftId)
  if (revision !== draft.revision) throw new AuthorError('revision-conflict', `outline revision is ${draft.revision}, not ${revision}`, { status: 409 })
  if (draft.confirmedRevision !== revision) throw new AuthorError('confirmation-required', 'the current outline has not been confirmed by the user')
  if (draft.status === 'first_lesson_review' || (draft.firstLesson !== null && draft.firstLesson.revision === revision)) {
    return { draft, started: false }
  }
  if (!options.retry) {
    if (draft.status === 'generating_first_lesson' || draft.continuation?.state === 'requested' || draft.generation !== null) {
      return { draft, started: false }
    }
    if (draft.status !== 'outline_confirmed') return { draft, started: false }
  } else if (draft.continuation?.state === 'requested') {
    const elapsed = Date.now() - Date.parse(draft.continuation.requestedAt)
    if (Number.isFinite(elapsed) && elapsed < CONTINUE_COOLDOWN_MS) return { draft, started: false }
  }
  const requestId = `course-resume-${randomUUID()}`
  draft.status = 'generating_first_lesson'
  draft.generation = null
  draft.continuation = { requestId, kind: 'first_lesson', state: 'requested', requestedAt: nowIso() }
  draft.lessonFailures = {}
  draft.lessonStartedAt = {}
  draft.lastStop = null
  draft.lastError = null
  await writeDraft(root, draft)
  if (draft.sessionId === null || draft.sessionId === '') {
    return failContinuation(root, draftId, requestId, 'This draft is not linked to a DSH session.')
  }
  if (sessionController === undefined) {
    return failContinuation(root, draftId, requestId, 'The DSH session controller is unavailable in this profile.')
  }
  try {
    await sessionController.prompt({
      sessionId: draft.sessionId,
      requestId,
      mode: 'queue',
      content: [{ type: 'text', text: continuationPrompt(draft, requestId) }],
    }, AbortSignal.timeout(15_000))
    return { draft, started: true }
  } catch (error) {
    return failContinuation(root, draftId, requestId, error instanceof Error ? error.message : String(error))
  }
}

function regenerationActive(draft: StoredDraft): boolean {
  return draft.continuation?.regeneration === true && draft.continuation.state === 'requested'
}

/** Prompt for an explicit owner request to rewrite only the existing first lesson with the latest preferences. */
export function firstLessonRegenerationPrompt(draft: StoredDraft, requestId: string): string {
  return [
    '【学习教程 · 课程草稿】用户已经查看第一课，现在明确要求按照最新教学偏好重新生成第一课。',
    `draftId: ${draft.draftId}`,
    `revision: ${draft.revision}`,
    `requestId: ${requestId}`,
    ...(draft.styleNotes.length === 0 ? [] : [
      '最新课程级教学风格约定（按提交时间从旧到新；本次第一课也必须遵守，但不得改变已确认的大纲目标、范围和顺序）：',
      ...draft.styleNotes.map(note => '- ' + note),
      '偏好处理规则：较早要求与较新的要求冲突时，以列表中更靠后的最新要求为准；不冲突的要求全部继续有效。',
    ]),
    '请使用 Course Author Skill：直接用上面的 draftId、revision、requestId 调用 course_claim_first_lesson；它会返回当前已确认的 outline、第一课目标及 attemptId。只重新生成第一课，并调用 course_write_first_lesson 提交完整正文、参考示例与 handoff。',
    '保留原始学习目标、已确认大纲、课时顺序、课程结构、标题与 lessonId；不要修改大纲或 revision，不要重新请求确认，不要生成第二课或任何剩余课程，不要保存到学习库或发布。',
    '新的第一课必须体现最新教学偏好。Host 会在新内容校验通过后原子替换旧第一课；若校验失败，按 issues 在既有重试预算内修复。完成后停止并简短告诉用户回到插件预览重新生成的第一课。',
  ].join('\n')
}

/** Explicit owner request: regenerate only an existing first lesson, preserving old content until a validated replacement succeeds. */
export async function requestFirstLessonRegeneration(
  root: string,
  draftId: string,
  revision: number,
  sessionController: AuthorSessionController | undefined,
): Promise<ContinuationResult> {
  const { draft } = await readDraft(root, draftId)
  if (revision !== draft.revision) throw new AuthorError('revision-conflict', `outline revision is ${draft.revision}, not ${revision}`, { status: 409 })
  if (draft.confirmedRevision !== revision) throw new AuthorError('confirmation-required', 'the current outline has not been confirmed by the user')
  if (draft.outline === null) throw new AuthorError('outline-missing', 'the draft has no outline')
  if (draft.status === 'published' || draft.publication !== null) throw new AuthorError('published-course', 'a published course cannot regenerate its first lesson', { status: 409 })
  if (regenerationActive(draft) || draft.generation !== null || draft.continuation?.state === 'requested') throw new AuthorError('generation-busy', 'another generation request is active for this draft', { status: 409 })
  const ordered = orderedLessons(draft)
  const eligibleStatus = draft.status === 'first_lesson_review' || (draft.status === 'course_review' && draft.outline.lessons.length === 1)
  if (!eligibleStatus || ordered.length !== 1 || draft.outline.lessons.length < 1) throw new AuthorError('regeneration-invalid-state', 'only an unpublished first-lesson preview before remaining lessons can regenerate the first lesson', { status: 409 })
  const restoreStatus = draft.status === 'course_review' ? 'course_review' as const : 'first_lesson_review' as const
  const requestId = `course-regenerate-first-${randomUUID()}`
  draft.continuation = { requestId, kind: 'first_lesson', state: 'requested', requestedAt: nowIso(), regeneration: true, restoreStatus }
  draft.generation = null
  draft.lessonFailures = {}
  draft.lessonStartedAt = {}
  draft.lastStop = null
  draft.lastError = null
  await writeDraft(root, draft)
  if (draft.sessionId === null || draft.sessionId === '') return failContinuation(root, draftId, requestId, 'This draft is not linked to a DSH session.')
  if (sessionController === undefined) return failContinuation(root, draftId, requestId, 'The DSH session controller is unavailable in this profile.')
  try {
    await sessionController.prompt({ sessionId: draft.sessionId, requestId, mode: 'queue', content: [{ type: 'text', text: firstLessonRegenerationPrompt(draft, requestId) }] }, AbortSignal.timeout(15_000))
    return { draft, started: true }
  } catch (error) {
    return failContinuation(root, draftId, requestId, error instanceof Error ? error.message : String(error))
  }
}

async function failContinuation(root: string, draftId: string, requestId: string, message: string): Promise<ContinuationResult> {
  const { draft } = await readDraft(root, draftId)
  if (draft.continuation?.requestId === requestId) {
    draft.continuation = { ...draft.continuation, state: 'failed', error: message }
    draft.status = draft.continuation.regeneration === true ? (draft.continuation.restoreStatus ?? 'first_lesson_review') : 'needs_retry'
    draft.generation = draft.continuation.regeneration === true ? null : draft.generation
    draft.lastError = message
    await writeDraft(root, draft)
  }
  return { draft, started: false, error: message }
}

export interface RebindResult extends ContinuationResult {
  previousSessionId: string | null
  sessionId: string | null
}

/**
 * Explicit owner recovery: create a fresh Course Author preset session and
 * continue from the persisted outline. It never changes revision/confirmation,
 * never creates a new draft, and never reuses a session from another profile.
 */
export async function rebindFirstLessonSession(
  root: string,
  draftId: string,
  revision: number,
  sessionController: AuthorSessionController | undefined,
): Promise<RebindResult> {
  const { draft } = await readDraft(root, draftId)
  if (revision !== draft.revision) throw new AuthorError('revision-conflict', `outline revision is ${draft.revision}, not ${revision}`, { status: 409 })
  if (draft.confirmedRevision !== revision) throw new AuthorError('confirmation-required', 'the current outline has not been confirmed by the user')
  if (draft.status === 'first_lesson_review' || (draft.firstLesson !== null && draft.firstLesson.revision === revision)) {
    return { draft, started: false, previousSessionId: draft.sessionId, sessionId: draft.sessionId }
  }
  if (sessionController?.create === undefined) {
    throw new AuthorError('session-create-unavailable', 'This DSH Host does not expose session creation for the course-author recovery path.', { status: 503 })
  }
  let created: { sessionId: string; agentPreset?: string }
  try {
    created = await sessionController.create({ agentPreset: COURSE_AUTHOR_PRESET_ID })
  } catch (error) {
    throw new AuthorError('session-create-failed', 'Could not create a new course-author session: ' + (error instanceof Error ? error.message : String(error)), { status: 503 })
  }
  if (!isText(created.sessionId)) {
    throw new AuthorError('session-create-failed', 'The DSH session controller returned no sessionId.', { status: 503 })
  }
  const previousSessionId = draft.sessionId
  draft.sessionId = created.sessionId
  draft.pluginOwnedSession = true
  draft.generation = null
  draft.continuation = null
  draft.lastError = null
  await writeDraft(root, draft)
  const continuation = await requestFirstLessonContinuation(root, draftId, revision, sessionController, { retry: true })
  return { ...continuation, previousSessionId, sessionId: continuation.draft.sessionId }
}

/** Claim the first lesson generation for one confirmed revision. Idempotent for the same request. */
export async function claimFirstLesson(
  root: string,
  input: { draftId: string; expectedRevision: number; requestId: string },
): Promise<{ draft: StoredDraft; attemptId: string }> {
  const { draft } = await readDraft(root, input.draftId)
  if (input.expectedRevision !== draft.revision) {
    throw new AuthorError('revision-conflict', `outline revision is ${draft.revision}, not ${input.expectedRevision}`, { status: 409 })
  }
  if (draft.confirmedRevision !== draft.revision) {
    throw new AuthorError('confirmation-required', 'the current outline has not been confirmed by the user')
  }
  if (draft.outline === null) throw new AuthorError('outline-missing', 'the draft has no outline')
  const regenerating = draft.continuation?.kind === 'first_lesson' && draft.continuation.regeneration === true && draft.continuation.state === 'requested'
  if (draft.status === 'first_lesson_review' && !regenerating) throw new AuthorError('already-generated', 'the first lesson already exists for this revision', { status: 409 })
  if (!isText(input.requestId) || input.requestId.length > 200) throw new AuthorError('request-id-required', 'requestId must be a non-empty string')
  if (draft.continuation === null || draft.continuation.state !== 'requested' || draft.continuation.requestId !== input.requestId) {
    throw new AuthorError('request-stale', 'this requestId is not the active first-lesson request; read the draft again or continue from the plugin', { status: 409 })
  }
  if (draft.generation !== null && draft.generation.requestId !== input.requestId) {
    throw new AuthorError('generation-busy', 'another first-lesson generation is active for this draft', { status: 409 })
  }
  if (draft.generation === null) {
    draft.generation = { attemptId: `attempt-${randomUUID()}`, requestId: input.requestId, claimedAt: nowIso() }
  }
  draft.status = 'generating_first_lesson'
  draft.lastError = null
  const firstId = draft.outline.lessons[0]?.id
  if (firstId !== undefined && draft.lessonStartedAt[firstId] === undefined) draft.lessonStartedAt[firstId] = nowIso()
  await writeDraft(root, draft)
  return { draft, attemptId: draft.generation.attemptId }
}

function validateHandoff(raw: unknown, expected: { lessonId: string; title: string; examples: string[] }, now: string): { handoff: LessonHandoff | null; issues: string[] } {
  const issues: string[] = []
  if (!isRecord(raw)) return { handoff: null, issues: ['handoff must be an object'] }
  if (!isText(raw.lessonId) || raw.lessonId !== expected.lessonId) issues.push('handoff.lessonId must match the lesson')
  if (!isText(raw.title) || raw.title !== expected.title) issues.push('handoff.title must match the lesson title')
  const strings = (key: string, required = true): string[] => {
    const value = uniqueStrings(raw[key])
    if (value === null) {
      issues.push(`handoff.${key} must be an array of non-empty strings`)
      return []
    }
    if (required && value.length === 0) issues.push(`handoff.${key} must not be empty`)
    return value
  }
  const taught = strings('taught')
  const exampleFiles = strings('exampleFiles', false)
  const exercises = strings('exercises')
  const reusableForNext = strings('reusableForNext', false)
  const nextPrerequisites = strings('nextPrerequisites')
  const optionalStrings = (key: string): string[] | undefined => {
    const value = raw[key]
    if (value === undefined) return undefined
    const parsed = uniqueStrings(value)
    if (parsed === null) {
      issues.push(`handoff.${key} must be an array of non-empty strings when present`)
      return undefined
    }
    return parsed.length === 0 ? undefined : parsed
  }
  const exampleLimitations = optionalStrings('exampleLimitations')
  const continuityNotes = optionalStrings('continuityNotes')
  const notYetTaught = optionalStrings('notYetTaught')
  for (const file of exampleFiles) {
    if (!expected.examples.includes(file)) issues.push(`handoff.exampleFiles references an example not submitted: ${file}`)
  }
  const objectList = (key: string, fields: string[]): Array<Record<string, string>> => {
    if (!Array.isArray(raw[key])) {
      issues.push(`handoff.${key} must be an array`)
      return []
    }
    const out: Array<Record<string, string>> = []
    raw[key].forEach((value, index) => {
      if (!isRecord(value)) {
        issues.push(`handoff.${key}[${index}] must be an object`)
        return
      }
      const item: Record<string, string> = {}
      for (const field of fields) {
        if (!isText(value[field])) issues.push(`handoff.${key}[${index}].${field} must be a non-empty string`)
        else item[field] = value[field].trim()
      }
      out.push(item)
    })
    return out
  }
  const terms = objectList('terms', ['term', 'meaning'])
  const functions = objectList('functions', ['name', 'signature', 'purpose'])
  const variables = objectList('variables', ['name', 'meaning'])
  if (issues.length > 0) return { handoff: null, issues }
  return {
    handoff: {
      lessonId: expected.lessonId,
      title: expected.title,
      taught,
      terms: terms as Array<{ term: string; meaning: string }>,
      functions: functions as Array<{ name: string; signature: string; purpose: string }>,
      variables: variables as Array<{ name: string; meaning: string }>,
      exampleFiles,
      exercises,
      reusableForNext,
      nextPrerequisites,
      ...(exampleLimitations === undefined ? {} : { exampleLimitations }),
      ...(continuityNotes === undefined ? {} : { continuityNotes }),
      ...(notYetTaught === undefined ? {} : { notYetTaught }),
      generatedAt: now,
    },
    issues: [],
  }
}

function validateExamples(raw: unknown): { examples: LessonExampleFile[]; issues: string[] } {
  if (raw === undefined) return { examples: [], issues: [] }
  if (!Array.isArray(raw)) return { examples: [], issues: ['examples must be an array'] }
  const issues: string[] = []
  const examples: LessonExampleFile[] = []
  const paths = new Set<string>()
  raw.forEach((value, index) => {
    if (!isRecord(value) || !isText(value.path) || typeof value.content !== 'string') {
      issues.push(`examples[${index}] must have a non-empty path and string content`)
      return
    }
    const path = value.path.trim()
    if (!path.startsWith('examples/') || !isSafeRelativePath(path)) {
      issues.push(`examples[${index}].path must be a safe path under examples/`)
      return
    }
    if (paths.has(path)) {
      issues.push(`examples[${index}].path duplicates ${path}`)
      return
    }
    if (Buffer.byteLength(value.content, 'utf8') > COURSE_FILE_MAX_BYTES) {
      issues.push(`examples[${index}] is larger than 1 MiB`)
      return
    }
    paths.add(path)
    examples.push({ path, content: value.content })
  })
  if (raw.length + 1 > COURSE_FILE_COUNT_MAX) issues.push('too many example files')
  return { examples, issues }
}

/** Validate one outline lesson with M0 Course Pack rules plus M1 content minima. */
function validateLessonAt(draft: StoredDraft, index: number, input: Pick<WriteFirstLessonInput, 'lessonId' | 'content' | 'examples' | 'handoff'>): {
  validation: FirstLessonValidation
  handoff: LessonHandoff | null
  examples: LessonExampleFile[]
} {
  const issues: string[] = []
  if (draft.outline === null) {
    return { validation: { structural: false, content: false, issues: ['draft has no outline'] }, handoff: null, examples: [] }
  }
  const lesson = draft.outline.lessons[index]
  if (lesson === undefined) {
    return { validation: { structural: false, content: false, issues: ['outline has no lesson at position ' + (index + 1)] }, handoff: null, examples: [] }
  }
  const first = index === 0
  const label = first ? 'first' : `lesson ${index + 1}`
  if (!isText(input.lessonId) || input.lessonId !== lesson.id) issues.push(`lessonId must be the ${label} outline lesson id: ${lesson.id}`)
  const content = typeof input.content === 'string' ? input.content : ''
  if (content.trim() === '') issues.push('content must be a non-empty Markdown string')
  if (Buffer.byteLength(content, 'utf8') > COURSE_FILE_MAX_BYTES) issues.push('lesson Markdown is larger than 1 MiB')
  const { examples, issues: exampleIssues } = validateExamples(input.examples)
  issues.push(...exampleIssues)
  const now = nowIso()
  const { handoff, issues: handoffIssues } = validateHandoff(input.handoff, { lessonId: lesson.id, title: lesson.title, examples: examples.map(example => example.path) }, now)
  issues.push(...handoffIssues)

  const manifest = {
    schemaVersion: 1,
    id: draft.draftId,
    title: draft.outline.title,
    goal: draft.outline.goal,
    summary: draft.outline.goal,
    provenance: { origin: 'generated', promptVersion: COURSE_AUTHOR_PROMPT_VERSION },
    lessons: draft.outline.lessons.map((item, itemIndex) => ({
      id: item.id,
      title: item.title,
      content: 'README.md',
      examples: itemIndex === index ? examples.map(example => example.path) : itemIndex < index ? draft.lessons.find(record => record.lessonId === item.id)?.examples ?? [] : [],
      dependsOn: item.dependsOn,
      deliverables: [item.practice],
    })),
  }
  const pack = validateCoursePack(manifest)
  issues.push(...pack.issues.map(issue => issue.path + ': ' + issue.message))

  if (!/^#\s+\S/m.test(content)) issues.push('content needs a level-one heading (# ...)')
  const subheadings = content.match(/^#{2,3}\s+\S.*$/gm) ?? []
  if (subheadings.length < 2) issues.push('content needs at least two section headings (## or ###)')
  if (content.trim().length < LESSON_MIN_CHARS) issues.push(`content is shorter than ${LESSON_MIN_CHARS} characters; write a complete guided lesson`)
  if (!/(本课目标|学完.*能够|你将能够|学习目标|learning objective|by the end)/i.test(content)) issues.push('content needs a clear learner-facing objective')
  if (!/(练习|实践|动手|试一试|exercise|practice|try it|your turn)/i.test(content)) issues.push('content needs an independent practice task')
  if (!/(检查点|自查|验证|checkpoint|expected output|预期输出|预期结果|verify)/i.test(content)) issues.push('content needs a checkpoint or self-check')
  if (!/```[\s\S]*?```/.test(content) && examples.length === 0) issues.push('a programming lesson needs a code example (fenced block or example file)')
  if (/^(.*)```/m.test(content) && ((content.match(/^```/gm) ?? []).length % 2 !== 0)) issues.push('a code fence is not closed')
  if (/\b(TODO|TBD)\b|待补充|待填写/.test(content)) issues.push('content still contains a placeholder')
  if (examples.reduce((sum, example) => sum + Buffer.byteLength(example.content, 'utf8'), 0) + Buffer.byteLength(content, 'utf8') > COURSE_TOTAL_FILE_MAX_BYTES) issues.push('lesson files exceed the total size limit')

  return {
    validation: { structural: issues.length === 0, content: issues.length === 0, issues },
    handoff,
    examples,
  }
}

/** Validate the first lesson with M0's Course Pack validator plus M1.1 content minima. */
export function validateFirstLesson(draft: StoredDraft, input: Pick<WriteFirstLessonInput, 'lessonId' | 'content' | 'examples' | 'handoff'>): {
  validation: FirstLessonValidation
  handoff: LessonHandoff | null
  examples: LessonExampleFile[]
} {
  return validateLessonAt(draft, 0, input)
}

async function replaceLessonDirectory(temp: string, target: string): Promise<void> {
  const backup = target + '.backup-' + randomUUID()
  let hadTarget = false
  try {
    await stat(target)
    hadTarget = true
  } catch {
    // A new first lesson has no previous directory.
  }
  try {
    if (hadTarget) await rename(target, backup)
    await rename(temp, target)
    if (hadTarget) await rm(backup, { recursive: true, force: true })
  } catch (error) {
    try {
      if (!(await pathExists(target)) && (await pathExists(backup))) await rename(backup, target)
    } catch {
      // Best-effort rollback; the previous directory is still on disk.
    }
    throw error
  }
}

async function writeLessonDirectory(draftRoot: string, lesson: CourseOutlineLesson, input: WriteFirstLessonInput, handoff: LessonHandoff, examples: LessonExampleFile[]): Promise<void> {
  const base = join(draftRoot, 'lessons', lesson.id)
  const temp = join(draftRoot, 'lessons', '.tmp-' + randomUUID())
  try {
    await mkdir(temp, { recursive: true })
    await writeFile(join(temp, 'README.md'), input.content, 'utf8')
    for (const example of examples) {
      const target = join(temp, example.path)
      if (!isSafeRelativePath(example.path) || !target.startsWith(temp + '/')) throw new Error('unsafe example path')
      await mkdir(dirname(target), { recursive: true })
      await writeFile(target, example.content, 'utf8')
    }
    await writeFile(join(temp, 'handoff.json'), JSON.stringify(handoff, null, 2) + '\n', 'utf8')
    await replaceLessonDirectory(temp, base)
  } catch (error) {
    await rm(temp, { recursive: true, force: true }).catch(() => undefined)
    throw error
  }
}

function recordLessonFailure(draft: StoredDraft, lessonId: string, kind: 'first' | 'next', issues: string[]): number {
  const failures = (draft.lessonFailures[lessonId] ?? 0) + 1
  draft.lessonFailures[lessonId] = failures
  if (kind === 'first') {
    draft.metrics.firstLessonAttempts += 1
    draft.metrics.retryCount = Math.max(0, draft.metrics.firstLessonAttempts - 1)
  } else {
    draft.metrics.remainingAttempts += 1
    draft.metrics.retryCount += 1
  }
  draft.status = 'needs_retry'
  draft.lastError = issues.join('; ')
  return failures
}

function invalidLesson(draft: StoredDraft, kind: 'first' | 'next', issues: string[], lessonId?: string): number {
  const id = lessonId ?? draft.outline?.lessons[0]?.id ?? 'unknown'
  return recordLessonFailure(draft, id, kind, issues)
}

function retryLimitError(kind: 'first' | 'next', failures: number, issues: string[]): AuthorError {
  const prefix = kind === 'first' ? 'first lesson validation failed: ' : 'lesson validation failed: '
  if (failures > MAX_AUTOFIX_RETRIES) {
    return new AuthorError('retry-limit-reached', `automatic retry limit reached after ${failures} invalid submissions; the Host stopped this attempt. The owner must choose continue/retry from the plugin. Last issues: ` + issues.join('; '), { status: 409, issues })
  }
  return new AuthorError(kind === 'first' ? 'first-lesson-invalid' : 'lesson-invalid', prefix + issues.join('; '), { issues })
}

function recordLessonMetric(draft: StoredDraft, lesson: CourseOutlineLesson, input: WriteFirstLessonInput, handoff: LessonHandoff, examples: LessonExampleFile[], now: string): void {
  const startedAt = draft.lessonStartedAt[lesson.id] ?? null
  const durationMs = startedAt === null ? null : Math.max(0, Date.parse(now) - Date.parse(startedAt))
  const metric: CourseLessonMetric = {
    lessonId: lesson.id,
    title: lesson.title,
    status: 'validated',
    contextStrategy: 'outline+style+relevant-handoffs',
    model: null,
    inputTokens: null,
    outputTokens: null,
    cacheReadTokens: null,
    cacheWriteTokens: null,
    modelCalls: null,
    toolCalls: null,
    webFetches: null,
    markdownBytes: Buffer.byteLength(input.content, 'utf8'),
    handoffBytes: Buffer.byteLength(JSON.stringify(handoff, null, 2) + '\n', 'utf8'),
    exampleFiles: examples.map(example => example.path),
    exampleBytes: examples.reduce((sum, example) => sum + Buffer.byteLength(example.content, 'utf8'), 0),
    startedAt,
    completedAt: now,
    durationMs,
    automaticRetries: draft.lessonFailures[lesson.id] ?? 0,
    note: 'Host-observable values only. Model name and token/call counts are not exposed by DSH 0.3.0-rc.3 tool context and stay null.',
  }
  draft.metrics.lessonMetrics = draft.metrics.lessonMetrics.filter(item => item.lessonId !== lesson.id).concat(metric)
}

/** Validate, then atomically persist the first lesson. Invalid input never touches files. */
export async function writeFirstLesson(root: string, input: WriteFirstLessonInput): Promise<StoredDraft> {
  const { draft, directory } = await readDraft(root, input.draftId)
  if (input.expectedRevision !== draft.revision) {
    throw new AuthorError('revision-conflict', `outline revision is ${draft.revision}, not ${input.expectedRevision}`, { status: 409 })
  }
  if (draft.confirmedRevision !== draft.revision) throw new AuthorError('confirmation-required', 'the current outline has not been confirmed by the user')
  if (draft.generation === null || draft.generation.attemptId !== input.attemptId) {
    throw new AuthorError('attempt-stale', 'this first-lesson generation attempt is not active (another request took over or it already finished)', { status: 409 })
  }
  if (!isText(input.content) || typeof input.content !== 'string') throw new AuthorError('content-required', 'content is required')
  const lesson = draft.outline?.lessons[0]
  if (lesson === undefined) throw new AuthorError('outline-missing', 'the draft has no outline')
  const checked = validateFirstLesson(draft, input)
  if (!checked.validation.structural || checked.handoff === null) {
    const failures = invalidLesson(draft, 'first', checked.validation.issues, lesson.id)
    if (draft.continuation?.regeneration === true) {
      // Validation never touches the existing lesson files. Keep it previewable and retryable.
      if (failures > MAX_AUTOFIX_RETRIES) {
        draft.status = draft.continuation.restoreStatus ?? 'first_lesson_review'
        draft.continuation = { ...draft.continuation, state: 'failed', error: checked.validation.issues.join('; ') }
        draft.generation = null
      } else if (draft.continuation.restoreStatus !== undefined) {
        draft.status = draft.continuation.restoreStatus
      }
    }
    await writeDraft(root, draft)
    throw retryLimitError('first', failures, checked.validation.issues)
  }
  const now = nowIso()
  const nextSources = input.sources === undefined ? [] : normalizeSources(input.sources)
  draft.metrics.firstLessonAttempts += 1
  draft.metrics.retryCount = Math.max(0, draft.metrics.firstLessonAttempts - 1)
  try {
    await writeLessonDirectory(directory, lesson, input, checked.handoff, checked.examples)
    draft.sources = mergeSources(draft.sources, nextSources)
    const record: StoredLesson = {
      lessonId: lesson.id,
      title: lesson.title,
      revision: draft.revision,
      readmePath: `lessons/${lesson.id}/README.md`,
      examples: checked.examples.map(example => example.path),
      handoffPath: `lessons/${lesson.id}/handoff.json`,
      savedAt: now,
      validation: { structural: true, content: true, issues: [] },
    }
    draft.firstLesson = record
    draft.lessons = [record]
    if (draft.timings.firstLessonGenerateMs === null) {
      const confirmedAt = draft.continuation?.requestedAt ?? now
      draft.timings.firstLessonGenerateMs = Math.max(0, Date.parse(now) - Date.parse(confirmedAt))
      draft.timings.firstReadableMs = Math.max(0, Date.parse(now) - Date.parse(draft.createdAt))
    }
    recordLessonMetric(draft, lesson, input, checked.handoff, checked.examples, now)
    delete draft.lessonFailures[lesson.id]
    // The first lesson can also be the last lesson. A completed single-lesson course
    // must enter the same review/publish state used after writeNextLesson finishes a course.
    const allLessonsGenerated = draft.outline !== null && draft.lessons.length >= draft.outline.lessons.length
    draft.status = allLessonsGenerated ? 'course_review' : 'first_lesson_review'
    if (allLessonsGenerated && draft.timings.fullCourseGenerateMs === null) {
      draft.timings.fullCourseGenerateMs = draft.timings.firstLessonGenerateMs
    }
    draft.lastError = null
    draft.continuation = null
    draft.generation = null
    draft.publication = null
    await writeDraft(root, draft)
    await writeJsonAtomic(join(directory, 'sources.json'), draft.sources)
    return draft
  } catch (error) {
    draft.lastError = error instanceof Error ? error.message : String(error)
    if (draft.continuation?.regeneration === true) {
      draft.status = draft.continuation.restoreStatus ?? 'first_lesson_review'
      draft.continuation = { ...draft.continuation, state: 'failed', error: draft.lastError }
      draft.generation = null
    } else draft.status = 'needs_retry'
    await writeDraft(root, draft)
    throw new AuthorError('first-lesson-write-failed', 'could not save the first lesson: ' + draft.lastError, { status: 500 })
  }
}

/** Follow-up prompt for the remaining lessons after the first-lesson preview. */
export function remainingContinuationPrompt(draft: StoredDraft, requestId: string): string {
  const total = draft.outline?.lessons.length ?? 0
  const done = orderedLessons(draft).length
  return [
    '【学习教程 · 课程草稿】用户已经在插件中确认了课程大纲，并完成第一课预览，现在要求继续生成剩余课程。',
    `draftId: ${draft.draftId}`,
    `revision: ${draft.revision}`,
    `requestId: ${requestId}`,
    ...(draft.styleNotes.length === 0 ? [] : [
      '课程级教学风格约定（来自用户按提交时间从旧到新排列的自然语言反馈；后续每课必须遵守，但不得改变已确认的大纲目标、范围和顺序）：',
      ...draft.styleNotes.map(note => '- ' + note),
      '偏好处理规则：若较早的要求与较新的要求冲突，以列表中更靠后的最新要求为准；不冲突的要求全部继续有效。已生成课程不追溯修改，本规则只作用于尚未生成的课程。',
    ]),
    `当前已生成 ${done}/${total} 课。请使用 Course Author Skill：直接用上面的 draftId、revision、requestId 调用 course_claim_next_lesson；它会返回当前 outline、下一课目标、attemptId、课程级教学风格约定和前面相关课的 handoff。`,
    '每次只生成返回的当前一课，并调用 course_write_next_lesson 提交正文、参考示例与 handoff。成功后若工具返回 allLessonsGenerated: true 就停止并简短汇报；否则再次调用 course_claim_next_lesson 认领并生成下一课，直到全部完成。',
    '不要重新生成已完成的课时；不要先调用 course_get_draft（除非工具返回冲突需要核对）；不要再次请求大纲确认；不要直接写学习库。只有用户能在插件里点击保存到学习库。',
    '如果当前状态不可继续，或版本/请求/attempt 不匹配，请说明原因并停止。',
  ].join('\n')
}

/** Reserve and request the remaining-lessons run for an already confirmed draft. */
export async function requestRemainingContinuation(
  root: string,
  draftId: string,
  revision: number,
  sessionController: AuthorSessionController | undefined,
  options: { retry?: boolean } = {},
): Promise<ContinuationResult> {
  const { draft } = await readDraft(root, draftId)
  if (revision !== draft.revision) throw new AuthorError('revision-conflict', `outline revision is ${draft.revision}, not ${revision}`, { status: 409 })
  if (draft.confirmedRevision !== revision) throw new AuthorError('confirmation-required', 'the current outline has not been confirmed by the user')
  if (draft.outline === null) throw new AuthorError('outline-missing', 'the draft has no outline')
  const total = draft.outline.lessons.length
  const ordered = orderedLessons(draft)
  if (ordered.length === 0) return { draft, started: false }
  if (ordered.length >= total) return { draft, started: false }
  if (!options.retry) {
    if (draft.status !== 'first_lesson_review') return { draft, started: false }
    if (draft.continuation?.state === 'requested' || draft.generation !== null) return { draft, started: false }
  } else {
    if (draft.status !== 'generating_remaining' && draft.status !== 'needs_retry' && draft.status !== 'paused') return { draft, started: false }
    if (draft.continuation?.state === 'requested') {
      const elapsed = Date.now() - Date.parse(draft.continuation.requestedAt)
      if (Number.isFinite(elapsed) && elapsed < CONTINUE_COOLDOWN_MS) return { draft, started: false }
    }
  }
  const requestId = `course-remaining-${randomUUID()}`
  draft.status = 'generating_remaining'
  draft.generation = null
  draft.continuation = { requestId, kind: 'remaining_lessons', state: 'requested', requestedAt: nowIso() }
  draft.lessonFailures = {}
  draft.lessonStartedAt = {}
  draft.lastStop = null
  draft.lastError = null
  await writeDraft(root, draft)
  if (draft.sessionId === null || draft.sessionId === '') {
    return failContinuation(root, draftId, requestId, 'This draft is not linked to a DSH session.')
  }
  if (sessionController === undefined) {
    return failContinuation(root, draftId, requestId, 'The DSH session controller is unavailable in this profile.')
  }
  try {
    await sessionController.prompt({
      sessionId: draft.sessionId,
      requestId,
      mode: 'queue',
      content: [{ type: 'text', text: remainingContinuationPrompt(draft, requestId) }],
    }, AbortSignal.timeout(15_000))
    return { draft, started: true }
  } catch (error) {
    return failContinuation(root, draftId, requestId, error instanceof Error ? error.message : String(error))
  }
}

/** Owner retry: continue whichever phase (first lesson or remaining lessons) is unfinished. */
export async function continueDraftGeneration(
  root: string,
  draftId: string,
  revision: number,
  sessionController: AuthorSessionController | undefined,
): Promise<ContinuationResult> {
  const { draft } = await readDraft(root, draftId)
  if (revision !== draft.revision) throw new AuthorError('revision-conflict', `outline revision is ${draft.revision}, not ${revision}`, { status: 409 })
  if (draft.confirmedRevision !== revision) throw new AuthorError('confirmation-required', 'the current outline has not been confirmed by the user')
  if (draft.outline === null) throw new AuthorError('outline-missing', 'the draft has no outline')
  const ordered = orderedLessons(draft)
  if (ordered.length === 0) return requestFirstLessonContinuation(root, draftId, revision, sessionController, { retry: true })
  if (ordered.length < draft.outline.lessons.length) return requestRemainingContinuation(root, draftId, revision, sessionController, { retry: true })
  return { draft, started: false }
}

/** Owner recovery for either phase: create a fresh course-author session from the ledger. */
export async function rebindDraftSession(
  root: string,
  draftId: string,
  revision: number,
  sessionController: AuthorSessionController | undefined,
): Promise<RebindResult> {
  const { draft } = await readDraft(root, draftId)
  if (revision !== draft.revision) throw new AuthorError('revision-conflict', `outline revision is ${draft.revision}, not ${revision}`, { status: 409 })
  if (draft.confirmedRevision !== revision) throw new AuthorError('confirmation-required', 'the current outline has not been confirmed by the user')
  if (draft.outline === null) throw new AuthorError('outline-missing', 'the draft has no outline')
  const ordered = orderedLessons(draft)
  if (ordered.length >= draft.outline.lessons.length) {
    return { draft, started: false, previousSessionId: draft.sessionId, sessionId: draft.sessionId }
  }
  if (sessionController?.create === undefined) {
    throw new AuthorError('session-create-unavailable', 'This DSH Host does not expose session creation for the course-author recovery path.', { status: 503 })
  }
  let created: { sessionId: string; agentPreset?: string }
  try {
    created = await sessionController.create({ agentPreset: COURSE_AUTHOR_PRESET_ID })
  } catch (error) {
    throw new AuthorError('session-create-failed', 'Could not create a new course-author session: ' + (error instanceof Error ? error.message : String(error)), { status: 503 })
  }
  if (!isText(created.sessionId)) {
    throw new AuthorError('session-create-failed', 'The DSH session controller returned no sessionId.', { status: 503 })
  }
  const previousSessionId = draft.sessionId
  draft.sessionId = created.sessionId
  draft.pluginOwnedSession = true
  draft.generation = null
  draft.continuation = null
  draft.lastError = null
  await writeDraft(root, draft)
  const continuation = ordered.length === 0
    ? await requestFirstLessonContinuation(root, draftId, revision, sessionController, { retry: true })
    : await requestRemainingContinuation(root, draftId, revision, sessionController, { retry: true })
  return { ...continuation, previousSessionId, sessionId: continuation.draft.sessionId }
}

/** Read the handoff files relevant to the next lesson: direct dependencies plus the previous lesson. */
async function readRelevantHandoffs(root: string, draft: StoredDraft, lesson: CourseOutlineLesson, ordered: StoredLesson[]): Promise<LessonHandoff[]> {
  const ids = new Set<string>(lesson.dependsOn)
  const previous = ordered[ordered.length - 1]
  if (previous !== undefined) ids.add(previous.lessonId)
  const directory = draftDirectory(root, draft.draftId)
  const handoffs: LessonHandoff[] = []
  for (const id of ids) {
    try {
      const raw: unknown = JSON.parse(await readFile(join(directory, 'lessons', id, 'handoff.json'), 'utf8'))
      if (isRecord(raw) && typeof raw.lessonId === 'string' && Array.isArray(raw.taught)) handoffs.push(raw as unknown as LessonHandoff)
    } catch {
      // A missing optional handoff is omitted rather than blocking generation.
    }
  }
  return handoffs
}

/** Claim the next remaining lesson for the active confirmed request. Idempotent for the same request. */
export async function claimNextLesson(
  root: string,
  input: { draftId: string; expectedRevision: number; requestId: string },
): Promise<{ draft: StoredDraft; attemptId: string; lesson: CourseOutlineLesson; index: number; handoffs: LessonHandoff[] }> {
  const { draft } = await readDraft(root, input.draftId)
  if (input.expectedRevision !== draft.revision) {
    throw new AuthorError('revision-conflict', `outline revision is ${draft.revision}, not ${input.expectedRevision}`, { status: 409 })
  }
  if (draft.confirmedRevision !== draft.revision) {
    throw new AuthorError('confirmation-required', 'the current outline has not been confirmed by the user')
  }
  if (draft.outline === null) throw new AuthorError('outline-missing', 'the draft has no outline')
  const ordered = orderedLessons(draft)
  if (ordered.length >= draft.outline.lessons.length) {
    throw new AuthorError('course-complete', 'all outline lessons have already been generated for this revision', { status: 409 })
  }
  if (ordered.length === 0) {
    throw new AuthorError('first-lesson-required', 'the first lesson must be generated with course_claim_first_lesson before remaining lessons', { status: 409 })
  }
  if (!isText(input.requestId) || input.requestId.length > 200) throw new AuthorError('request-id-required', 'requestId must be a non-empty string')
  if (draft.continuation === null || draft.continuation.state !== 'requested' || draft.continuation.requestId !== input.requestId || draft.continuation.kind !== 'remaining_lessons') {
    throw new AuthorError('request-stale', 'this requestId is not the active remaining-lessons request; read the draft again or continue from the plugin', { status: 409 })
  }
  if (draft.generation !== null && draft.generation.requestId !== input.requestId) {
    throw new AuthorError('generation-busy', 'another remaining-lessons generation is active for this draft', { status: 409 })
  }
  if (draft.generation === null) {
    draft.generation = { attemptId: `attempt-${randomUUID()}`, requestId: input.requestId, claimedAt: nowIso() }
  }
  draft.status = 'generating_remaining'
  draft.lastError = null
  const index = ordered.length
  const lesson = draft.outline.lessons[index]
  if (lesson === undefined) throw new AuthorError('outline-missing', 'the draft has no next lesson')
  if (draft.lessonStartedAt[lesson.id] === undefined) draft.lessonStartedAt[lesson.id] = nowIso()
  await writeDraft(root, draft)
  return { draft, attemptId: draft.generation.attemptId, lesson, index, handoffs: await readRelevantHandoffs(root, draft, lesson, ordered) }
}

/** Validate, then atomically persist the next remaining lesson. Invalid input never touches files. */
export async function writeNextLesson(root: string, input: WriteFirstLessonInput): Promise<StoredDraft> {
  const { draft, directory } = await readDraft(root, input.draftId)
  if (input.expectedRevision !== draft.revision) {
    throw new AuthorError('revision-conflict', `outline revision is ${draft.revision}, not ${input.expectedRevision}`, { status: 409 })
  }
  if (draft.confirmedRevision !== draft.revision) throw new AuthorError('confirmation-required', 'the current outline has not been confirmed by the user')
  if (draft.outline === null) throw new AuthorError('outline-missing', 'the draft has no outline')
  if (draft.generation === null || draft.generation.attemptId !== input.attemptId) {
    throw new AuthorError('attempt-stale', 'this remaining-lessons generation attempt is not active (another request took over or it already finished)', { status: 409 })
  }
  if (draft.continuation === null || draft.continuation.state !== 'requested' || draft.continuation.requestId !== draft.generation.requestId || draft.continuation.kind !== 'remaining_lessons') {
    throw new AuthorError('request-stale', 'the remaining-lessons request is no longer active; continue from the plugin', { status: 409 })
  }
  if (!isText(input.content) || typeof input.content !== 'string') throw new AuthorError('content-required', 'content is required')
  const ordered = orderedLessons(draft)
  const index = ordered.length
  const lesson = draft.outline.lessons[index]
  if (lesson === undefined) throw new AuthorError('course-complete', 'all outline lessons have already been generated for this revision', { status: 409 })
  const checked = validateLessonAt(draft, index, input)
  if (!checked.validation.structural || checked.handoff === null) {
    const failures = invalidLesson(draft, 'next', checked.validation.issues, lesson.id)
    await writeDraft(root, draft)
    const error = retryLimitError('next', failures, checked.validation.issues)
    throw new AuthorError(error.code, `lesson ${index + 1}: ` + error.message, { status: error.status, issues: checked.validation.issues })
  }
  const now = nowIso()
  const requestedAt = draft.continuation.requestedAt
  const nextSources = input.sources === undefined ? [] : normalizeSources(input.sources)
  draft.metrics.remainingAttempts += 1
  try {
    await writeLessonDirectory(directory, lesson, input, checked.handoff, checked.examples)
    draft.sources = mergeSources(draft.sources, nextSources)
    const record: StoredLesson = {
      lessonId: lesson.id,
      title: lesson.title,
      revision: draft.revision,
      readmePath: `lessons/${lesson.id}/README.md`,
      examples: checked.examples.map(example => example.path),
      handoffPath: `lessons/${lesson.id}/handoff.json`,
      savedAt: now,
      validation: { structural: true, content: true, issues: [] },
    }
    draft.lessons = ordered.concat(record)
    recordLessonMetric(draft, lesson, input, checked.handoff, checked.examples, now)
    delete draft.lessonFailures[lesson.id]
    if (draft.lessons.length >= draft.outline.lessons.length) {
      draft.status = 'course_review'
      draft.lastError = null
      draft.continuation = null
      draft.generation = null
      draft.timings.fullCourseGenerateMs = Math.max(0, Date.parse(now) - Date.parse(requestedAt))
    } else {
      draft.status = 'generating_remaining'
      draft.lastError = null
    }
    await writeDraft(root, draft)
    await writeJsonAtomic(join(directory, 'sources.json'), draft.sources)
    return draft
  } catch (error) {
    draft.lastError = error instanceof Error ? error.message : String(error)
    draft.status = 'needs_retry'
    await writeDraft(root, draft)
    throw new AuthorError('lesson-write-failed', 'could not save the lesson: ' + draft.lastError, { status: 500 })
  }
}

/** Owner-only: store natural-language teaching style feedback as the course-level contract. */
export async function addStyleFeedback(root: string, draftId: string, revision: number, feedback: unknown): Promise<StoredDraft> {
  const { draft } = await readDraft(root, draftId)
  if (revision !== draft.revision) throw new AuthorError('revision-conflict', `outline revision is ${draft.revision}, not ${revision}`, { status: 409 })
  if (draft.confirmedRevision !== revision) throw new AuthorError('confirmation-required', 'the current outline has not been confirmed by the user')
  if (draft.outline === null) throw new AuthorError('outline-missing', 'the draft has no outline')
  if (draft.status === 'published') throw new AuthorError('invalid-state', 'a course saved to the library cannot receive style feedback for draft generation', { status: 409 })
  if (regenerationActive(draft)) throw new AuthorError('generation-busy', 'cannot change style while the first lesson is being regenerated', { status: 409 })
  if (typeof feedback !== 'string') throw new AuthorError('style-invalid', 'feedback must be a non-empty string')
  const note = feedback.replace(/\s+/g, ' ').trim()
  if (note === '' || note.length > STYLE_NOTE_MAX_CHARS) throw new AuthorError('style-invalid', `feedback must contain 1–${STYLE_NOTE_MAX_CHARS} characters`)
  // Only the immediately repeated submission is an idempotent no-op. An older preference
  // can be requested again later (A -> B -> A); global includes() would drop that intent.
  if (draft.styleNotes[draft.styleNotes.length - 1] === note) return draft
  if (draft.styleNotes.length >= STYLE_NOTE_MAX_COUNT) throw new AuthorError('style-limit', `at most ${STYLE_NOTE_MAX_COUNT} style notes can be kept for one draft`, { status: 409 })
  draft.styleNotes.push(note)
  await writeDraft(root, draft)
  return draft
}

/** Owner-only: invalidate the run immediately and cancel only a plugin-owned dedicated session turn. */
export async function stopDraftGeneration(root: string, draftId: string, revision: number, sessionController?: AuthorSessionController): Promise<StoredDraft> {
  const { draft } = await readDraft(root, draftId)
  if (revision !== draft.revision) throw new AuthorError('revision-conflict', `outline revision is ${draft.revision}, not ${revision}`, { status: 409 })
  if (draft.confirmedRevision !== revision) throw new AuthorError('confirmation-required', 'the current outline has not been confirmed by the user')
  if (draft.status !== 'generating_first_lesson' && draft.status !== 'generating_remaining') {
    throw new AuthorError('invalid-state', `there is no active generation to stop while draft is ${draft.status}`, { status: 409 })
  }
  let cancelRequested = false
  let cancelError: string | null = null
  const mayCancel = draft.pluginOwnedSession === true
    && draft.sessionId !== null
    && draft.generation !== null
    && draft.continuation?.state === 'requested'
    && draft.continuation.requestId === draft.generation.requestId
    && typeof sessionController?.cancel === 'function'
  if (mayCancel) {
    // Session cancel is turn-granular. Prove the latest durable user turn still carries this plugin's requestId
    // before touching it; otherwise a user may have started another task in the same visible session.
    let owner: boolean | null = null
    let attributionError: string | null = null
    if (typeof sessionController?.events !== 'function') {
      attributionError = 'session event attribution API unavailable'
    } else {
      try {
        const page = await sessionController!.events!({ address: { sessionId: draft.sessionId! }, maxMessages: 40 }, AbortSignal.timeout(2500)) as { records?: unknown[] }
        const records = Array.isArray(page?.records) ? page.records : []
        let lastRpc: string | null = null
        for (const raw of records) {
          const rec = raw as { type?: unknown; data?: unknown; event?: { type?: unknown; data?: unknown } }
          const type = typeof rec.type === 'string' ? rec.type : rec.event?.type
          if (type !== 'user/message') continue
          const data = (rec.data ?? rec.event?.data) as { source?: { rpcId?: unknown }; message?: { source?: { rpcId?: unknown } } } | undefined
          const rpc = data?.source?.rpcId ?? data?.message?.source?.rpcId
          if (typeof rpc === 'string') lastRpc = rpc
        }
        owner = lastRpc !== null && lastRpc === draft.continuation!.requestId
        if (!owner) attributionError = lastRpc === null ? 'no attributable user turn found' : 'latest user turn belongs to another task'
      } catch (error) {
        attributionError = 'attribution read failed: ' + (error instanceof Error ? error.message : String(error))
      }
    }
    if (owner === true) {
      try {
        await sessionController!.cancel!({ sessionId: draft.sessionId! })
        cancelRequested = true
      } catch (error) {
        cancelError = error instanceof Error ? error.message : String(error)
      }
    } else {
      cancelError = attributionError ?? 'active task ownership not proven'
    }
  } else {
    cancelError = draft.pluginOwnedSession === true
      ? 'no active plugin-owned claimed attempt with cancel API'
      : 'shared or externally created session is not exclusively owned by the plugin'
  }
  draft.continuation = null
  draft.generation = null
  draft.status = 'paused'
  draft.lastError = null
  draft.lastStop = { cancelRequested, cancelError, at: nowIso() }
  await writeDraft(root, draft)
  return draft
}

export interface DraftQualityDimension {
  id: 'G0' | 'G1' | 'G2' | 'G3' | 'G4'
  name: string
  passed: boolean
  issues: string[]
  notes: string[]
}

export interface DraftQualityReport {
  draftId: string
  revision: number
  title: string
  checkedAt: string
  status: CourseDraftStatus
  confirmed: boolean
  complete: boolean
  passed: boolean
  runtimeExecuted: false
  independentModelReviewed: false
  blockingIssues: string[]
  dimensions: DraftQualityDimension[]
  lessons: Array<{ lessonId: string; title: string; state: CourseLessonRunState; markdownBytes: number | null; handoffBytes: number | null; exampleFiles: string[]; automaticRetries: number | null; durationMs: number | null }>
  counts: { totalLessons: number; generatedLessons: number; referenceFiles: number; estimatedMinutes: number; sources: number; markdownBytes: number; handoffBytes: number; exampleBytes: number; totalBytes: number }
  credits: { tokens: null; modelCalls: null; note: string }
}

/** Deterministic G0–G4 inspection. Never executes generated code and never calls a model. */
export async function inspectDraftQuality(root: string, draftId: string): Promise<DraftQualityReport> {
  const { draft, directory } = await readDraft(root, draftId)
  const outline = draft.outline
  const ordered = orderedLessons(draft)
  const g0: string[] = []
  const g1: string[] = []
  const g2: string[] = []
  const g3: string[] = []
  const g4: string[] = []
  const notes2: string[] = []
  const notes3: string[] = []
  const contentIssue = /(shorter than|needs a clear|needs an independent|needs a checkpoint|needs a code example|at least two section)/i
  const totalLessons = outline?.lessons.length ?? 0
  if (outline === null) {
    g0.push('draft has no outline')
  }
  if (draft.confirmedRevision !== draft.revision) g4.push('current revision has not been confirmed by the owner')
  const completedIds = new Set(ordered.map(record => record.lessonId))
  const lessonReports: DraftQualityReport['lessons'] = []
  let markdownBytes = 0
  let handoffBytes = 0
  let exampleBytes = 0
  let referenceFiles = 0
  const details: Array<{ lesson: CourseOutlineLesson; content: string }> = []
  for (let index = 0; index < totalLessons; index++) {
    const lesson = outline!.lessons[index]!
    const record = ordered.find(item => item.lessonId === lesson.id)
    const metric = draft.metrics.lessonMetrics.find(item => item.lessonId === lesson.id)
    if (record === undefined) {
      lessonReports.push({ lessonId: lesson.id, title: lesson.title, state: index === ordered.length && draft.status === 'needs_retry' ? 'failed' : 'pending', markdownBytes: null, handoffBytes: null, exampleFiles: [], automaticRetries: metric?.automaticRetries ?? null, durationMs: null })
      continue
    }
    const lessonDirectory = join(directory, 'lessons', lesson.id)
    let content: string | null = null
    const examples: LessonExampleFile[] = []
    let handoff: unknown = null
    try { content = await readFile(join(lessonDirectory, 'README.md'), 'utf8') } catch { g0.push(`lessons/${lesson.id}: README.md is missing`) }
    for (const example of record.examples) {
      if (!isSafeRelativePath(example) || !example.startsWith('examples/')) { g0.push(`lessons/${lesson.id}: unsafe example path ${example}`); continue }
      try { examples.push({ path: example, content: await readFile(join(lessonDirectory, example), 'utf8') }) } catch { g0.push(`lessons/${lesson.id}: example file is missing: ${example}`) }
    }
    try { handoff = JSON.parse(await readFile(join(lessonDirectory, 'handoff.json'), 'utf8')) as unknown } catch { g0.push(`lessons/${lesson.id}: handoff.json is missing or unreadable`) }
    const issues = checkedIssuesForLesson(draft, lesson, content, examples, handoff)
    for (const issue of issues) {
      if (contentIssue.test(issue)) g1.push(`lessons/${lesson.id}: ${issue}`)
      else g0.push(`lessons/${lesson.id}: ${issue}`)
    }
    if (content !== null) {
      const claimedRun = /(已实际运行(通过|验证)|已测试通过|已运行通过|tested successfully)/i.test(content)
      if (claimedRun) g2.push(`lessons/${lesson.id}: text claims execution/testing evidence that the Host did not verify`)
      details.push({ lesson, content })
    }
    const mdBytes = content === null ? 0 : Buffer.byteLength(content, 'utf8')
    const hoBytes = handoff === null ? 0 : Buffer.byteLength(JSON.stringify(handoff, null, 2) + '\n', 'utf8')
    const exBytes = examples.reduce((sum, example) => sum + Buffer.byteLength(example.content, 'utf8'), 0)
    markdownBytes += mdBytes; handoffBytes += hoBytes; exampleBytes += exBytes; referenceFiles += examples.length
    lessonReports.push({ lessonId: lesson.id, title: lesson.title, state: 'validated', markdownBytes: mdBytes, handoffBytes: hoBytes, exampleFiles: examples.map(example => example.path), automaticRetries: metric?.automaticRetries ?? null, durationMs: metric?.durationMs ?? null })
  }
  // G3: dependencies must already be validated and their handoffs present; later lessons must not rely on skipped prerequisites.
  if (outline !== null) {
    for (let index = 0; index < outline.lessons.length; index++) {
      const lesson = outline.lessons[index]!
      if (!completedIds.has(lesson.id)) continue
      for (const dependency of lesson.dependsOn) {
        if (!completedIds.has(dependency)) g3.push(`lessons/${lesson.id}: dependency ${dependency} has no validated lesson/handoff`)
      }
      if (index > 0) {
        const record = ordered.find(item => item.lessonId === lesson.id)
        if (record?.handoffPath === undefined) g3.push(`lessons/${lesson.id}: handoff missing for continuity`)
      }
    }
    notes3.push('自动检查覆盖依赖顺序、已完成课时的 handoff 结构与真实示例引用；函数签名语义一致性、知识断层与最终成果覆盖仍需人工或独立审校。')
  }
  notes2.push(draft.sources.length === 0 ? 'No external sources were recorded for this draft; version-sensitive facts are not independently verified.' : `${draft.sources.length} source(s) were recorded by the author; they are not automatically fetched or verified by the Host.`)
  notes2.push('Generated code is not executed by the Host; technical correctness is limited to static consistency checks.')
  if (outline !== null && totalLessons === 0) g0.push('outline has no lessons')
  if (ordered.length < totalLessons) g4.push(`only ${ordered.length}/${totalLessons} lessons are generated for the current revision`)
  if (ordered.length === totalLessons && totalLessons > 0 && draft.confirmedRevision === draft.revision) {
    const manifest = {
      schemaVersion: 1, id: draft.draftId, title: outline!.title, goal: outline!.goal, summary: outline!.goal,
      provenance: { origin: 'generated', promptVersion: COURSE_AUTHOR_PROMPT_VERSION },
      lessons: outline!.lessons.map(item => ({ id: item.id, title: item.title, content: 'README.md', examples: ordered.find(record => record.lessonId === item.id)?.examples ?? [], dependsOn: item.dependsOn, deliverables: [item.practice] })),
    }
    const pack = validateCoursePack(manifest)
    for (const issue of pack.issues) g4.push('Course Pack strict: ' + issue.path + ': ' + issue.message)
  }
  const complete = totalLessons > 0 && ordered.length === totalLessons
  const dimensions: DraftQualityDimension[] = [
    { id: 'G0', name: 'Structure & safety', passed: g0.length === 0, issues: g0, notes: ['Course Pack v1 shape, safe paths, bounded sizes, Markdown structure, fenced code and placeholders.'] },
    { id: 'G1', name: 'Teaching completeness', passed: g1.length === 0, issues: g1, notes: ['Checks presence of learner objective, code example, practice and observable checkpoint; not a measure of pedagogical quality.'] },
    { id: 'G2', name: 'Technical correctness (static)', passed: g2.length === 0, issues: g2, notes: notes2 },
    { id: 'G3', name: 'Cross-lesson continuity', passed: g3.length === 0, issues: g3, notes: notes3 },
    { id: 'G4', name: 'Ready for library save', passed: g4.length === 0 && complete && draft.confirmedRevision === draft.revision, issues: g4, notes: draft.status === 'published' ? ['Already saved to the formal library for this revision.'] : ['Final strict revalidation and owner confirmation also run again inside the publish route.'] },
  ]
  return {
    draftId: draft.draftId, revision: draft.revision, title: outline?.title ?? '未命名课程草稿', checkedAt: nowIso(), status: draft.status,
    confirmed: draft.confirmedRevision === draft.revision, complete, passed: dimensions.every(dimension => dimension.passed),
    runtimeExecuted: false, independentModelReviewed: false, blockingIssues: dimensions.flatMap(dimension => dimension.issues), dimensions, lessons: lessonReports,
    counts: { totalLessons, generatedLessons: ordered.length, referenceFiles, estimatedMinutes: outline?.totalEstimatedMinutes ?? 0, sources: draft.sources.length, markdownBytes, handoffBytes, exampleBytes, totalBytes: markdownBytes + handoffBytes + exampleBytes },
    credits: { tokens: null, modelCalls: null, note: TOKEN_NOTE },
  }
}

function checkedIssuesForLesson(draft: StoredDraft, lesson: CourseOutlineLesson, content: string | null, examples: LessonExampleFile[], handoff: unknown): string[] {
  if (content === null || handoff === null) return []
  const index = draft.outline?.lessons.findIndex(item => item.id === lesson.id) ?? -1
  if (index < 0) return ['lesson is not part of the outline']
  return validateLessonAt(draft, index, { lessonId: lesson.id, content, examples, handoff }).validation.issues
}

async function allocateCourseId(root: string, title: string): Promise<string> {
  const slug = title.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48).replace(/-+$/g, '')
  const base = /^[a-z0-9][a-z0-9-]*$/.test(slug) ? slug : 'course'
  for (let attempt = 1; attempt < 1000; attempt++) {
    const candidate = attempt === 1 ? base : `${base}-${attempt}`.slice(0, 64).replace(/-+$/g, '')
    if (!(await pathExists(join(root, 'courses', candidate)))) return candidate
  }
  throw new AuthorError('course-id-unavailable', 'could not allocate a unique course id')
}

/**
 * Owner-only final save. Re-validates every draft file on disk, builds the
 * Course Pack manifest and atomically moves a complete copy into courses/.
 * Any failure leaves courses/ untouched and the draft in course_review.
 */
export async function publishDraft(root: string, draftId: string, revision: number): Promise<StoredDraft> {
  const { draft, directory } = await readDraft(root, draftId)
  if (revision !== draft.revision) throw new AuthorError('revision-conflict', `outline revision is ${draft.revision}, not ${revision}`, { status: 409 })
  if (draft.confirmedRevision !== revision) throw new AuthorError('confirmation-required', 'the current outline has not been confirmed by the user')
  if (draft.status === 'published' && draft.publication !== null && draft.publication.revision === revision) return draft
  if (regenerationActive(draft)) throw new AuthorError('generation-busy', 'cannot publish while the first lesson is being regenerated', { status: 409 })
  if (draft.outline === null) throw new AuthorError('outline-missing', 'the draft has no outline')
  if (draft.status !== 'course_review') {
    throw new AuthorError('invalid-state', `cannot save draft while it is ${draft.status}; finish generating every lesson first`, { status: 409 })
  }
  const issues: string[] = []
  const verified: Array<{ lesson: CourseOutlineLesson; record: StoredLesson; content: string; examples: LessonExampleFile[] }> = []
  const ordered = orderedLessons(draft)
  if (ordered.length !== draft.outline.lessons.length) {
    issues.push(`only ${ordered.length}/${draft.outline.lessons.length} lessons have been generated for this revision`)
  }
  for (let index = 0; index < draft.outline.lessons.length; index++) {
    const lesson = draft.outline.lessons[index]!
    const record = ordered[index]
    if (record === undefined || record.lessonId !== lesson.id) {
      issues.push(`lessons/${lesson.id}: lesson has not been generated`)
      continue
    }
    const lessonDirectory = join(directory, 'lessons', lesson.id)
    let content: string
    try {
      content = await readFile(join(lessonDirectory, 'README.md'), 'utf8')
    } catch {
      issues.push(`lessons/${lesson.id}: README.md is missing`)
      continue
    }
    const examples: LessonExampleFile[] = []
    let examplesOk = true
    for (const example of record.examples) {
      if (!isSafeRelativePath(example) || !example.startsWith('examples/')) {
        issues.push(`lessons/${lesson.id}: unsafe example path ${example}`)
        examplesOk = false
        continue
      }
      try {
        examples.push({ path: example, content: await readFile(join(lessonDirectory, example), 'utf8') })
      } catch {
        issues.push(`lessons/${lesson.id}: example file is missing: ${example}`)
        examplesOk = false
      }
    }
    if (!examplesOk || examples.length !== record.examples.length) continue
    let handoff: unknown
    try {
      handoff = JSON.parse(await readFile(join(lessonDirectory, 'handoff.json'), 'utf8')) as unknown
    } catch {
      issues.push(`lessons/${lesson.id}: handoff.json is missing or unreadable`)
      continue
    }
    const checked = validateLessonAt(draft, index, { lessonId: lesson.id, content, examples, handoff })
    for (const issue of checked.validation.issues) issues.push(`lessons/${lesson.id}: ${issue}`)
    verified.push({ lesson, record, content, examples })
  }
  if (issues.length > 0) {
    throw new AuthorError('publish-validation-failed', 'final validation failed: ' + issues.join('; '), { status: 422, issues })
  }
  const courseId = await allocateCourseId(root, draft.outline.title)
  const manifest: CoursePackManifest = {
    schemaVersion: 1,
    id: courseId,
    title: draft.outline.title,
    goal: draft.outline.goal,
    summary: draft.outline.finalOutcome ?? draft.outline.goal,
    technicalContext: { conventions: [`教学策略：${draft.outline.teachingStrategy}`, `技术环境：${draft.outline.technicalEnvironment}`] },
    lessons: verified.map(item => ({
      id: item.lesson.id,
      title: item.lesson.title,
      content: 'README.md',
      examples: item.examples.map(example => example.path),
      dependsOn: item.lesson.dependsOn,
      deliverables: [item.lesson.practice],
    })),
    provenance: { origin: 'generated', createdAt: draft.createdAt, promptVersion: COURSE_AUTHOR_PROMPT_VERSION, source: 'course-author:' + draft.draftId },
    learnerBackground: draft.outline.learnerBackground,
    teachingPreferences: draft.styleNotes.slice(),
  }
  const pack = validateCoursePack(manifest)
  if (pack.manifest === null) {
    throw new AuthorError('publish-validation-failed', 'course package validation failed: ' + pack.issues.map(issue => issue.path + ': ' + issue.message).join('; '), { status: 422, issues: pack.issues.map(issue => issue.path + ': ' + issue.message) })
  }
  const coursesDirectory = join(root, 'courses')
  const staging = join(directory, 'publish-' + randomUUID())
  const target = join(coursesDirectory, courseId)
  await mkdir(coursesDirectory, { recursive: true })
  try {
    await mkdir(staging, { recursive: true })
    await writeFile(join(staging, 'course.json'), JSON.stringify(pack.manifest, null, 2) + '\n', 'utf8')
    for (const item of verified) {
      const lessonRoot = join(staging, 'lessons', item.lesson.id)
      await mkdir(lessonRoot, { recursive: true })
      await writeFile(join(lessonRoot, 'README.md'), item.content, 'utf8')
      for (const example of item.examples) {
        const destination = join(lessonRoot, example.path)
        await mkdir(dirname(destination), { recursive: true })
        await writeFile(destination, example.content, 'utf8')
      }
    }
    const strict = await loadLibraryCourse(staging, courseId, { strict: true })
    if (strict.course === null) {
      throw new AuthorError('publish-validation-failed', 'staged course did not load strictly: ' + strict.issues.map(issue => issue.path + ': ' + issue.message).join('; '), { status: 422 })
    }
    await rename(staging, target)
    try {
      draft.status = 'published'
      draft.publication = { courseId, publishedAt: nowIso(), revision: draft.revision, lessonCount: verified.length }
      draft.continuation = null
      draft.generation = null
      draft.lastError = null
      await writeDraft(root, draft)
    } catch (error) {
      // Keep the ledger and courses/ consistent: an unrecorded copy is rolled back.
      await rm(target, { recursive: true, force: true }).catch(() => undefined)
      throw error
    }
    return draft
  } catch (error) {
    if (error instanceof AuthorError) throw error
    throw new AuthorError('publish-failed', 'could not save the course into the library: ' + (error instanceof Error ? error.message : String(error)), { status: 500 })
  } finally {
    await rm(staging, { recursive: true, force: true }).catch(() => undefined)
  }
}

export interface StartCourseFromGoalInput {
  clientRequestId: string
  goal: string
  learnerBackground?: string
  constraints?: string
}

export interface StartCourseFromGoalResult {
  sessionId: string
  requestId: string
  clientRequestId: string
  duplicate: boolean
  /** The session exists but prompt admission could not be confirmed; never re-send automatically. */
  deliveryUnknown?: boolean
}

type StartRequestStatus = 'reserved' | 'prompted' | 'failed' | 'delivery_unknown'

/** Durable ledger entry for one explicit goal-start intent (profile-scoped via library root). */
interface StoredStartRequest {
  schemaVersion: 1
  clientRequestId: string
  profileName: string
  goal: string
  learnerBackground: string
  constraints: string
  status: StartRequestStatus
  sessionId: string | null
  promptRequestId: string
  createdAt: string
  updatedAt: string
  promptedAt?: string
  errorCode?: string
  errorStatus?: number
  errorMessage?: string
}

interface InFlightStart {
  fingerprint: string
  promise: Promise<StartCourseFromGoalResult>
}

const START_REQUEST_ID_RE = /^[A-Za-z0-9._-]{8,128}$/
const startRequestsInFlight = new Map<string, InFlightStart>()

function startRequestDirectory(root: string): string {
  return join(root, '.author-start-requests')
}

function startRequestPath(root: string, clientRequestId: string): string {
  return join(startRequestDirectory(root), clientRequestId + '.json')
}

function startFingerprint(input: { profileName: string; goal: string; learnerBackground: string; constraints: string }): string {
  return createHash('sha256')
    .update(input.profileName + '\0' + input.goal + '\0' + input.learnerBackground + '\0' + input.constraints)
    .digest('hex')
}

async function readStartRequest(root: string, clientRequestId: string): Promise<StoredStartRequest | null> {
  const path = startRequestPath(root, clientRequestId)
  let raw: string
  try {
    raw = await readFile(path, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw new AuthorError('start-request-read-failed', 'could not read the course start request: ' + (error instanceof Error ? error.message : String(error)), { status: 500 })
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw) as unknown
  } catch (error) {
    throw new AuthorError('start-request-invalid', 'the stored course start request is malformed: ' + (error instanceof Error ? error.message : String(error)), { status: 500 })
  }
  if (!isRecord(parsed) || parsed.schemaVersion !== 1
    || typeof parsed.clientRequestId !== 'string' || parsed.clientRequestId !== clientRequestId
    || typeof parsed.profileName !== 'string' || typeof parsed.goal !== 'string'
    || typeof parsed.learnerBackground !== 'string' || typeof parsed.constraints !== 'string'
    || typeof parsed.promptRequestId !== 'string' || typeof parsed.status !== 'string') {
    throw new AuthorError('start-request-invalid', 'the stored course start request has an unexpected shape', { status: 500 })
  }
  return parsed as unknown as StoredStartRequest
}

async function writeStartRequest(root: string, record: StoredStartRequest): Promise<void> {
  record.updatedAt = nowIso()
  await writeJsonAtomic(startRequestPath(root, record.clientRequestId), record)
}

/** Atomically claim a brand-new request id; an existing file wins the race. */
async function reserveStartRequest(root: string, record: StoredStartRequest): Promise<StoredStartRequest> {
  const path = startRequestPath(root, record.clientRequestId)
  await mkdir(dirname(path), { recursive: true })
  try {
    await writeFile(path, JSON.stringify(record, null, 2) + '\n', { encoding: 'utf8', flag: 'wx' })
    return record
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
      throw new AuthorError('start-request-write-failed', 'could not persist the course start request: ' + (error instanceof Error ? error.message : String(error)), { status: 500 })
    }
    const existing = await readStartRequest(root, record.clientRequestId)
    if (existing === null) {
      throw new AuthorError('start-request-write-failed', 'could not reserve the course start request', { status: 500 })
    }
    return existing
  }
}

function assertSameStartIntent(
  record: StoredStartRequest,
  profileName: string,
  input: { goal: string; learnerBackground: string; constraints: string },
): void {
  if (record.profileName !== profileName || record.goal !== input.goal
    || record.learnerBackground !== input.learnerBackground || record.constraints !== input.constraints) {
    throw new AuthorError('request-conflict', 'clientRequestId was already used for a different learning goal or profile', { status: 409 })
  }
}

function failedStartError(record: StoredStartRequest): AuthorError {
  return new AuthorError(
    record.errorCode ?? 'course-start-failed',
    record.errorMessage ?? 'the previous course start failed for this clientRequestId',
    { status: record.errorStatus ?? 503 },
  )
}

/** Prompt that starts a fresh Course Author session from the library goal box. */
export function courseStartPrompt(input: Pick<StartCourseFromGoalInput, 'goal' | 'learnerBackground' | 'constraints'>): string {
  const lines = [
    '【学习教程 · 创建课程】用户已经在学习库首页填写了学习目标，请直接按 Course Author Skill 开始设计课程。',
    '学习目标：' + (input.goal ?? '').trim(),
  ]
  const background = textOrEmpty(input.learnerBackground)
  if (background !== '') lines.push('已知基础：' + background)
  const constraints = textOrEmpty(input.constraints)
  if (constraints !== '') lines.push('学习偏好与限制：' + constraints)
  lines.push(
    '请在本回合内直接完成：调用 course_create_draft（传入 goal、已知 learnerBackground 与 constraints，以及合理假设 assumptions）→ 设计完整大纲 → 调用 course_save_outline 保存完整大纲。',
    '若信息不足，请基于合理假设继续完成大纲，并把假设写入 assumptions；不要停下来向用户提问或等待回答。',
    '大纲保存后，用 2–5 行告诉用户到「学习教程」的学习库草稿卡查看并确认。不要确认大纲，不要生成第一课，不要保存到学习库，不要直接写文件，不要执行代码。',
  )
  return lines.join('\n')
}

async function executeStartCourseRequest(
  root: string,
  profileName: string,
  input: { clientRequestId: string; goal: string; learnerBackground: string; constraints: string },
  sessionController: AuthorSessionController,
): Promise<StartCourseFromGoalResult> {
  let record = await readStartRequest(root, input.clientRequestId)
  if (record === null) {
    const now = nowIso()
    const candidate: StoredStartRequest = {
      schemaVersion: 1,
      clientRequestId: input.clientRequestId,
      profileName,
      goal: input.goal,
      learnerBackground: input.learnerBackground,
      constraints: input.constraints,
      status: 'reserved',
      sessionId: null,
      promptRequestId: 'course-start-' + input.clientRequestId,
      createdAt: now,
      updatedAt: now,
    }
    record = await reserveStartRequest(root, candidate)
  }
  assertSameStartIntent(record, profileName, input)
  if (record.status === 'prompted' && isText(record.sessionId)) {
    return { sessionId: record.sessionId, requestId: record.promptRequestId, clientRequestId: input.clientRequestId, duplicate: true }
  }
  if (record.status === 'failed') throw failedStartError(record)
  if (record.status === 'delivery_unknown' && isText(record.sessionId)) {
    return { sessionId: record.sessionId, requestId: record.promptRequestId, clientRequestId: input.clientRequestId, duplicate: true, deliveryUnknown: true }
  }
  if (record.status === 'reserved' && isText(record.sessionId)) {
    // A previous process persisted the session but did not record whether the prompt was delivered.
    // Never re-deliver automatically: that could duplicate a charged model turn.
    throw new AuthorError('request-delivery-unknown', 'this course start already created a session but delivery was not confirmed; it will not be re-sent automatically', { status: 409 })
  }
  if (sessionController.create === undefined) {
    throw new AuthorError('session-create-unavailable', 'This DSH Host does not expose session creation for the library goal entry.', { status: 503 })
  }

  let created: { sessionId: string; agentPreset?: string }
  try {
    created = await sessionController.create({ agentPreset: COURSE_AUTHOR_PRESET_ID })
  } catch (error) {
    record.status = 'failed'
    record.errorCode = 'session-create-failed'
    record.errorStatus = 503
    record.errorMessage = 'Could not create a new course-author session: ' + (error instanceof Error ? error.message : String(error))
    await writeStartRequest(root, record).catch(() => undefined)
    throw new AuthorError('session-create-failed', record.errorMessage, { status: 503 })
  }
  if (!isText(created.sessionId)) {
    record.status = 'failed'
    record.errorCode = 'session-create-failed'
    record.errorStatus = 503
    record.errorMessage = 'The DSH session controller returned no sessionId.'
    await writeStartRequest(root, record).catch(() => undefined)
    throw new AuthorError('session-create-failed', record.errorMessage, { status: 503 })
  }
  record.sessionId = created.sessionId
  await writeStartRequest(root, record)

  try {
    await sessionController.prompt({
      sessionId: created.sessionId,
      requestId: record.promptRequestId,
      mode: 'queue',
      content: [{ type: 'text', text: courseStartPrompt({ goal: input.goal, learnerBackground: input.learnerBackground, constraints: input.constraints }) }],
    }, AbortSignal.timeout(15_000))
  } catch (error) {
    const code = error !== null && typeof error === 'object' && typeof (error as { code?: unknown }).code === 'string'
      ? (error as { code: string }).code
      : ''
    const definitelyRejected = /^(?:gateway\/bad-request|session\/(?:not-found|agent-busy|attachment-invalid|invalid-time-zone))$/.test(code)
    if (definitelyRejected) {
      record.status = 'failed'
      record.errorCode = 'course-prompt-failed'
      record.errorStatus = 503
      record.errorMessage = 'Could not send the goal to the new course-author session: ' + (error instanceof Error ? error.message : String(error))
      await writeStartRequest(root, record).catch(() => undefined)
      throw new AuthorError('course-prompt-failed', record.errorMessage, { status: 503 })
    }
    // Timeout/disconnect after the request was admitted is ambiguous. The session may
    // already be running a charged turn; keep its identity and never re-deliver.
    record.status = 'delivery_unknown'
    record.errorCode = 'request-delivery-unknown'
    record.errorStatus = 409
    record.errorMessage = 'The prompt may have been accepted, but delivery could not be confirmed: ' + (error instanceof Error ? error.message : String(error))
    await writeStartRequest(root, record)
    return { sessionId: created.sessionId, requestId: record.promptRequestId, clientRequestId: input.clientRequestId, duplicate: false, deliveryUnknown: true }
  }

  record.status = 'prompted'
  record.promptedAt = nowIso()
  await writeStartRequest(root, record)
  return { sessionId: created.sessionId, requestId: record.promptRequestId, clientRequestId: input.clientRequestId, duplicate: false }
}

/**
 * Owner-only library entry: create a fresh Course Author preset session and ask it
 * to design an outline from the goal. The Agent itself creates and saves the draft
 * through the existing course_* tools; this function writes no draft files.
 *
 * Reliable dedupe: one durable record per (profile library root, clientRequestId)
 * plus an in-process in-flight map covering concurrent duplicate submissions.
 */
export async function startCourseFromGoal(
  root: string,
  profileName: string,
  input: StartCourseFromGoalInput,
  sessionController?: AuthorSessionController,
): Promise<StartCourseFromGoalResult> {
  if (typeof input.clientRequestId !== 'string' || !START_REQUEST_ID_RE.test(input.clientRequestId)) {
    throw new AuthorError('invalid-client-request-id', 'clientRequestId must be 8-128 characters of letters, digits, dot, underscore or hyphen')
  }
  if (!isText(profileName)) throw new AuthorError('profile-required', 'profileName is required')
  const goal = textOrEmpty(input.goal)
  if (goal === '') throw new AuthorError('goal-required', 'goal must be a non-empty string')
  if (goal.length > 4000) throw new AuthorError('goal-too-long', 'goal must be at most 4000 characters')
  const learnerBackground = textOrEmpty(input.learnerBackground)
  if (learnerBackground.length > 1000) throw new AuthorError('background-too-long', 'learnerBackground must be at most 1000 characters')
  const constraints = textOrEmpty(input.constraints)
  if (constraints.length > 1500) throw new AuthorError('constraints-too-long', 'constraints must be at most 1500 characters')
  if (sessionController?.create === undefined) {
    throw new AuthorError('session-create-unavailable', 'This DSH Host does not expose session creation for the library goal entry.', { status: 503 })
  }
  const normalized = { clientRequestId: input.clientRequestId, goal, learnerBackground, constraints }
  const fingerprint = startFingerprint({ profileName, ...normalized })
  const key = root + '\0' + profileName + '\0' + input.clientRequestId
  const inFlight = startRequestsInFlight.get(key)
  if (inFlight !== undefined) {
    if (inFlight.fingerprint !== fingerprint) {
      throw new AuthorError('request-conflict', 'clientRequestId was already used for a different learning goal or profile', { status: 409 })
    }
    return inFlight.promise
  }
  const promise = executeStartCourseRequest(root, profileName, normalized, sessionController)
  startRequestsInFlight.set(key, { fingerprint, promise })
  try {
    return await promise
  } finally {
    if (startRequestsInFlight.get(key)?.promise === promise) startRequestsInFlight.delete(key)
  }
}

/** The preview course id is distinct from a published course id. */
export function previewCourseId(draftId: string): string {
  return 'preview-' + safeDraftId(draftId)
}

function previewLessonKey(draftId: string, lessonId: string): string {
  return previewCourseId(draftId) + '/' + lessonId
}

function orderedLessons(draft: StoredDraft): StoredLesson[] {
  if (draft.outline === null) return []
  const byId = new Map(draft.lessons.filter(record => record.revision === draft.revision).map(record => [record.lessonId, record]))
  return draft.outline.lessons.map(lesson => byId.get(lesson.id)).filter((record): record is StoredLesson => record !== undefined)
}

function isLegacyCompletedSingleLessonDraft(draft: StoredDraft): boolean {
  return draft.status === 'first_lesson_review' && draft.outline !== null && draft.confirmedRevision === draft.revision
    && draft.outline.lessons.length === 1 && orderedLessons(draft).length === 1
}

function phaseOf(draft: StoredDraft, ordered: StoredLesson[]): CourseDraftPhase | null {
  if (draft.outline === null) return null
  if (ordered.length === 0) {
    return draft.status === 'outline_confirmed' || draft.status === 'generating_first_lesson' || draft.status === 'needs_retry' ? 'first_lesson' : null
  }
  if (ordered.length < draft.outline.lessons.length) return 'remaining_lessons'
  return null
}

function lessonStatesFor(draft: StoredDraft, ordered: StoredLesson[]): Array<{ lessonId: string; title: string; state: CourseLessonRunState }> {
  if (draft.outline === null) return []
  const validated = new Set(ordered.map(record => record.lessonId))
  return draft.outline.lessons.map((lesson, index) => {
    if (validated.has(lesson.id)) return { lessonId: lesson.id, title: lesson.title, state: 'validated' as const }
    let state: CourseLessonRunState = 'pending'
    if (index === ordered.length) {
      if (draft.status === 'needs_retry') state = 'failed'
      else if ((draft.status === 'generating_first_lesson' || draft.status === 'generating_remaining') && draft.generation !== null) state = 'generating'
    }
    return { lessonId: lesson.id, title: lesson.title, state }
  })
}

export function draftView(draft: StoredDraft): CourseDraftView {
  const ordered = orderedLessons(draft)
  const total = draft.outline?.lessons.length ?? 0
  const complete = total > 0 && ordered.length === total
  const currentFirst = draft.firstLesson !== null && draft.firstLesson.revision === draft.revision ? draft.firstLesson : null
  const published = draft.status === 'published'
  const regenActive = regenerationActive(draft)
  return {
    draftId: draft.draftId,
    sessionId: draft.sessionId,
    title: draft.outline?.title ?? '未命名课程草稿',
    goal: draft.goal,
    status: draft.status,
    revision: draft.revision,
    confirmedRevision: draft.confirmedRevision,
    createdAt: draft.createdAt,
    updatedAt: draft.updatedAt,
    outline: draft.outline,
    firstLesson: currentFirst === null ? null : { lessonId: currentFirst.lessonId, title: currentFirst.title },
    generatedLessons: ordered.map(record => ({ lessonId: record.lessonId, title: record.title })),
    lessonStates: lessonStatesFor(draft, ordered),
    styleNotes: draft.styleNotes.slice(),
    totalLessons: total,
    previewLessonKey: !published && ordered.length > 0 ? previewLessonKey(draft.draftId, ordered[0]!.lessonId) : null,
    canContinue: !regenActive && draft.outline !== null && draft.confirmedRevision === draft.revision
      && ['outline_confirmed', 'generating_first_lesson', 'generating_remaining', 'needs_retry', 'paused'].includes(draft.status),
    canGenerateRemaining: !regenActive && draft.confirmedRevision === draft.revision && draft.status === 'first_lesson_review' && ordered.length > 0 && ordered.length < total,
    canPublish: !regenActive && draft.confirmedRevision === draft.revision && draft.status === 'course_review' && complete,
    regeneratingFirstLesson: regenActive,
    canRegenerateFirstLesson: !regenActive && draft.generation === null && draft.outline !== null && draft.confirmedRevision === draft.revision && ordered.length === 1 && (draft.status === 'first_lesson_review' || (draft.status === 'course_review' && total === 1)),
    phase: phaseOf(draft, ordered),
    publishedCourseId: draft.publication?.courseId ?? null,
    publishedAt: draft.publication?.publishedAt ?? null,
    stopInfo: draft.lastStop === undefined || draft.lastStop === null ? null : { ...draft.lastStop },
    continuation: draft.continuation === null ? null : { state: draft.continuation.state, ...(draft.continuation.error === undefined ? {} : { message: draft.continuation.error }) },
    lastError: draft.lastError,
    sources: draft.sources,
    timings: { ...draft.timings },
    metrics: { ...draft.metrics, lessonMetrics: draft.metrics.lessonMetrics.map(metric => ({ ...metric, exampleFiles: metric.exampleFiles.slice() })) },
  }
}

async function readDraftPreviewCourse(root: string, draft: StoredDraft): Promise<LibraryCourse | null> {
  if (draft.outline === null || draft.status === 'published') return null
  const records = orderedLessons(draft)
  if (records.length === 0) return null
  const directory = draftDirectory(root, draft.draftId)
  const courseId = previewCourseId(draft.draftId)
  const lessons: LibraryLesson[] = []
  for (const record of records) {
    const outlineLesson = draft.outline.lessons.find(candidate => candidate.id === record.lessonId)
    if (outlineLesson === undefined) continue
    try {
      const readme = await readFile(join(directory, 'lessons', record.lessonId, 'README.md'), 'utf8')
      const code: LessonCodeFile[] = []
      for (const example of record.examples) {
        if (!isSafeRelativePath(example)) continue
        try {
          code.push({ name: example, content: await readFile(join(directory, 'lessons', record.lessonId, example), 'utf8') })
        } catch {
          // A missing optional example must not make the whole draft invisible.
        }
      }
      lessons.push({
        id: outlineLesson.id,
        key: previewLessonKey(draft.draftId, outlineLesson.id),
        courseId,
        number: String(lessons.length + 1).padStart(2, '0'),
        title: outlineLesson.title,
        summary: summaryOf(readme),
        readme,
        code,
        dependsOn: outlineLesson.dependsOn,
        deliverables: [outlineLesson.practice],
      })
    } catch {
      // Skip an unreadable generated lesson; the rest of the draft stays previewable.
    }
  }
  if (lessons.length === 0) return null
  return {
    id: courseId,
    title: draft.outline.title,
    goal: draft.outline.goal,
    summary: `AI 生成草稿 · 已生成 ${lessons.length}/${draft.outline.lessons.length} 课`,
    locale: '',
    technicalContext: null,
    provenance: {
      origin: 'generated',
      promptVersion: COURSE_AUTHOR_PROMPT_VERSION,
      createdAt: draft.createdAt,
    },
    lessons,
  }
}

/** Read visible draft views and their first-lesson preview courses for the library snapshot. */
export async function readDraftViews(root: string): Promise<{ drafts: CourseDraftView[]; draftCourses: LibraryCourse[] }> {
  const ids = await listDraftIds(root)
  const drafts: CourseDraftView[] = []
  const previews: LibraryCourse[] = []
  for (const id of ids) {
    try {
      const { draft } = await readDraft(root, id)
      if (draft.outline === null) continue
      const view = draftView(draft)
      const preview = await readDraftPreviewCourse(root, draft)
      if (preview !== null) {
        previews.push(preview)
      } else {
        view.previewLessonKey = null
      }
      drafts.push(view)
    } catch {
      // A single malformed/removed draft must not hide the rest of the library.
    }
  }
  drafts.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
  return { drafts, draftCourses: previews }
}

/**
 * Tiny polling payload: no courses, outlines, Markdown, or examples. The
 * version changes only when the visible draft state changes.
 */
export async function readDraftStatusSnapshot(root: string): Promise<CourseDraftStatusSnapshot> {
  const statuses: CourseDraftStatusView[] = []
  for (const id of await listDraftIds(root)) {
    try {
      const { draft } = await readDraft(root, id)
      const view = draftView(draft)
      statuses.push({
        draftId: view.draftId,
        // The fresh course-author session is the stable correlation anchor for a goal start.
        sessionId: draft.sessionId,
        outlineSaved: draft.outline !== null,
        status: view.status,
        revision: view.revision,
        confirmedRevision: view.confirmedRevision,
        updatedAt: view.updatedAt,
        canContinue: view.canContinue,
        previewLessonKey: view.previewLessonKey,
        generatedLessonCount: view.generatedLessons.length,
        totalLessons: view.totalLessons,
        canGenerateRemaining: view.canGenerateRemaining,
        canPublish: view.canPublish,
        phase: view.phase,
        publishedCourseId: view.publishedCourseId,
        continuationState: view.continuation?.state ?? null,
        lastError: view.lastError,
      })
    } catch {
      // A malformed/removed draft must not break status polling for the others.
    }
  }
  statuses.sort((left, right) => left.draftId.localeCompare(right.draftId, 'en'))
  const version = createHash('sha1')
    .update('dsh-learning-tutor-draft-status-v1\0')
    .update(JSON.stringify(statuses))
    .digest('hex')
    .slice(0, 16)
  return { version, drafts: statuses }
}

/** Draft-only full data fetched after the status version changes (no formal courses). */
export async function readDraftSnapshot(root: string): Promise<CourseDraftSnapshot> {
  const { drafts, draftCourses } = await readDraftViews(root)
  const status = await readDraftStatusSnapshot(root)
  return { version: status.version, drafts, draftCourses }
}

/** Library snapshot plus read-only draft views for the existing library home. */
export async function readLibraryWithDrafts(root: string): Promise<LibrarySnapshot> {
  const snapshot = await readLibrary(root)
  const { drafts, draftCourses } = await readDraftViews(root)
  return { ...snapshot, drafts, draftCourses }
}

export { previewLessonKey as draftPreviewLessonKey }
