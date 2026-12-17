/**
 * M1.1 course-author draft service.
 *
 * The Host owns the draft, its revision/confirmation state, file paths and the
 * only write boundary for generated content. Agent tools can submit outline and
 * lesson content; only an owner UI action can confirm an outline and continue
 * generation. Drafts never enter courses/ in M1.1.
 */
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type {
  CourseDraftMetrics,
  CourseDraftSnapshot,
  CourseDraftStatus,
  CourseDraftStatusSnapshot,
  CourseDraftStatusView,
  CourseDraftTimings,
  CourseDraftView,
  CourseOutline,
  CourseOutlineLesson,
  CourseSource,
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
  validateCoursePack,
} from './course-pack.js'
import { readLibrary } from './library.js'
import { summaryOf } from './lessons.js'

const DRAFT_ID_RE = /^draft-[a-z0-9]+(?:-[a-z0-9]+)*$/
const LESSON_ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const FIRST_LESSON_MIN_CHARS = 500
const CONTINUE_COOLDOWN_MS = 8_000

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

export interface StoredFirstLesson {
  lessonId: string
  title: string
  revision: number
  readmePath: string
  examples: string[]
  handoffPath: string
  savedAt: string
  validation: { structural: boolean; content: boolean; issues: string[] }
}

export interface StoredContinuation {
  requestId: string
  state: 'requested' | 'failed' | 'idle'
  requestedAt: string
  error?: string
}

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
  firstLesson: StoredFirstLesson | null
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
    requestId: input.requestId ?? null,
    revision: 0,
    confirmedRevision: null,
    status: 'outline_draft',
    goal: input.goal.trim(),
    learnerBackground: textOrEmpty(input.learnerBackground),
    constraints: textOrEmpty(input.constraints),
    outline: null,
    sources: [],
    firstLesson: null,
    timings: { outlineGenerateMs: null, firstLessonGenerateMs: null, firstReadableMs: null },
    metrics: {
      firstLessonAttempts: 0,
      retryCount: 0,
      modelCalls: null,
      tokens: null,
      tokenNote: TOKEN_NOTE,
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
  return { draft: raw as unknown as StoredDraft, directory }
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
  const hadProgress = draft.confirmedRevision !== null || draft.firstLesson !== null
  draft.revision += 1
  draft.confirmedRevision = null
  draft.outline = outline
  draft.status = hadProgress ? 'needs_revision' : 'outline_draft'
  draft.generation = null
  draft.continuation = null
  draft.firstLesson = null
  draft.lastError = null
  draft.sources = mergeSources(draft.sources, sources)
  draft.timings.outlineGenerateMs = Math.max(0, Date.now() - Date.parse(draft.createdAt))
  draft.timings.firstLessonGenerateMs = null
  draft.timings.firstReadableMs = null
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
  if (draft.status === 'needs_retry' || draft.status === 'generating_first_lesson' || draft.status === 'first_lesson_review') {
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
  draft.continuation = { requestId, state: 'requested', requestedAt: nowIso() }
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

async function failContinuation(root: string, draftId: string, requestId: string, message: string): Promise<ContinuationResult> {
  const { draft } = await readDraft(root, draftId)
  if (draft.continuation?.requestId === requestId) {
    draft.continuation = { ...draft.continuation, state: 'failed', error: message }
    draft.status = 'needs_retry'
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
  if (draft.status === 'first_lesson_review') throw new AuthorError('already-generated', 'the first lesson already exists for this revision', { status: 409 })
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
  await writeDraft(root, draft)
  return { draft, attemptId: draft.generation.attemptId }
}

function validateHandoff(raw: unknown, expected: { lessonId: string; title: string; examples: string[] }, now: string): { handoff: LessonHandoff | null; issues: string[] } {
  const issues: string[] = []
  if (!isRecord(raw)) return { handoff: null, issues: ['handoff must be an object'] }
  if (!isText(raw.lessonId) || raw.lessonId !== expected.lessonId) issues.push('handoff.lessonId must match the first lesson')
  if (!isText(raw.title) || raw.title !== expected.title) issues.push('handoff.title must match the first lesson title')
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

/** Validate the first lesson with M0's Course Pack validator plus M1.1 content minima. */
export function validateFirstLesson(draft: StoredDraft, input: Pick<WriteFirstLessonInput, 'lessonId' | 'content' | 'examples' | 'handoff'>): {
  validation: FirstLessonValidation
  handoff: LessonHandoff | null
  examples: LessonExampleFile[]
} {
  const issues: string[] = []
  if (draft.outline === null) {
    return { validation: { structural: false, content: false, issues: ['draft has no outline'] }, handoff: null, examples: [] }
  }
  const lesson = draft.outline.lessons[0]
  if (lesson === undefined) {
    return { validation: { structural: false, content: false, issues: ['outline has no first lesson'] }, handoff: null, examples: [] }
  }
  if (!isText(input.lessonId) || input.lessonId !== lesson.id) issues.push(`lessonId must be the first outline lesson id: ${lesson.id}`)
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
    lessons: draft.outline.lessons.map((item, index) => ({
      id: item.id,
      title: item.title,
      content: `lessons/${item.id}/README.md`,
      examples: index === 0 ? examples.map(example => example.path) : [],
      dependsOn: item.dependsOn,
      deliverables: [item.practice],
    })),
  }
  const pack = validateCoursePack(manifest)
  issues.push(...pack.issues.map(issue => issue.path + ': ' + issue.message))

  if (!/^#\s+\S/m.test(content)) issues.push('content needs a level-one heading (# ...)')
  const subheadings = content.match(/^#{2,3}\s+\S.*$/gm) ?? []
  if (subheadings.length < 2) issues.push('content needs at least two section headings (## or ###)')
  if (content.trim().length < FIRST_LESSON_MIN_CHARS) issues.push(`content is shorter than ${FIRST_LESSON_MIN_CHARS} characters; write a complete guided first lesson`)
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

function invalidFirstLesson(draft: StoredDraft, issues: string[]): StoredDraft {
  draft.metrics.firstLessonAttempts += 1
  draft.metrics.retryCount = Math.max(0, draft.metrics.firstLessonAttempts - 1)
  draft.status = 'needs_retry'
  draft.lastError = issues.join('; ')
  return draft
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
    invalidFirstLesson(draft, checked.validation.issues)
    await writeDraft(root, draft)
    throw new AuthorError('first-lesson-invalid', 'first lesson validation failed: ' + checked.validation.issues.join('; '), { issues: checked.validation.issues })
  }
  const now = nowIso()
  const nextSources = input.sources === undefined ? [] : normalizeSources(input.sources)
  draft.metrics.firstLessonAttempts += 1
  draft.metrics.retryCount = Math.max(0, draft.metrics.firstLessonAttempts - 1)
  try {
    await writeLessonDirectory(directory, lesson, input, checked.handoff, checked.examples)
    draft.sources = mergeSources(draft.sources, nextSources)
    draft.firstLesson = {
      lessonId: lesson.id,
      title: lesson.title,
      revision: draft.revision,
      readmePath: `lessons/${lesson.id}/README.md`,
      examples: checked.examples.map(example => example.path),
      handoffPath: `lessons/${lesson.id}/handoff.json`,
      savedAt: now,
      validation: { structural: true, content: true, issues: [] },
    }
    if (draft.timings.firstLessonGenerateMs === null) {
      const confirmedAt = draft.continuation?.requestedAt ?? now
      draft.timings.firstLessonGenerateMs = Math.max(0, Date.parse(now) - Date.parse(confirmedAt))
      draft.timings.firstReadableMs = Math.max(0, Date.parse(now) - Date.parse(draft.createdAt))
    }
    draft.status = 'first_lesson_review'
    draft.lastError = null
    draft.continuation = null
    draft.generation = null
    await writeDraft(root, draft)
    await writeJsonAtomic(join(directory, 'sources.json'), draft.sources)
    return draft
  } catch (error) {
    draft.lastError = error instanceof Error ? error.message : String(error)
    draft.status = 'needs_retry'
    await writeDraft(root, draft)
    throw new AuthorError('first-lesson-write-failed', 'could not save the first lesson: ' + draft.lastError, { status: 500 })
  }
}

/** The preview course id is distinct from a published course id. */
export function previewCourseId(draftId: string): string {
  return 'preview-' + safeDraftId(draftId)
}

function previewLessonKey(draftId: string, lessonId: string): string {
  return previewCourseId(draftId) + '/' + lessonId
}

export function draftView(draft: StoredDraft): CourseDraftView {
  const currentFirst = draft.firstLesson !== null && draft.firstLesson.revision === draft.revision ? draft.firstLesson : null
  return {
    draftId: draft.draftId,
    title: draft.outline?.title ?? '未命名课程草稿',
    goal: draft.goal,
    status: draft.status,
    revision: draft.revision,
    confirmedRevision: draft.confirmedRevision,
    createdAt: draft.createdAt,
    updatedAt: draft.updatedAt,
    outline: draft.outline,
    firstLesson: currentFirst === null ? null : { lessonId: currentFirst.lessonId, title: currentFirst.title },
    previewLessonKey: currentFirst === null ? null : previewLessonKey(draft.draftId, currentFirst.lessonId),
    canContinue: draft.outline !== null && draft.confirmedRevision === draft.revision && draft.status !== 'first_lesson_review',
    continuation: draft.continuation === null ? null : { state: draft.continuation.state, ...(draft.continuation.error === undefined ? {} : { message: draft.continuation.error }) },
    lastError: draft.lastError,
    sources: draft.sources,
    timings: { ...draft.timings },
    metrics: { ...draft.metrics },
  }
}

async function readDraftPreviewCourse(root: string, draft: StoredDraft): Promise<LibraryCourse | null> {
  if (draft.outline === null || draft.firstLesson === null || draft.firstLesson.revision !== draft.revision) return null
  if (draft.status !== 'first_lesson_review') return null
  const lesson = draft.outline.lessons[0]
  if (lesson === undefined) return null
  const directory = draftDirectory(root, draft.draftId)
  try {
    const readme = await readFile(join(directory, 'lessons', lesson.id, 'README.md'), 'utf8')
    const code: LessonCodeFile[] = []
    for (const example of draft.firstLesson.examples) {
      if (!isSafeRelativePath(example)) continue
      try {
        code.push({ name: example, content: await readFile(join(directory, 'lessons', lesson.id, example), 'utf8') })
      } catch {
        // A missing optional example must not make the whole draft invisible.
      }
    }
    const courseId = previewCourseId(draft.draftId)
    const libraryLesson: LibraryLesson = {
      id: lesson.id,
      key: courseId + '/' + lesson.id,
      courseId,
      number: '01',
      title: lesson.title,
      summary: summaryOf(readme),
      readme,
      code,
      dependsOn: lesson.dependsOn,
      deliverables: [lesson.practice],
    }
    return {
      id: courseId,
      title: draft.outline.title,
      goal: draft.outline.goal,
      summary: 'AI 生成草稿 · 第一课预览',
      locale: '',
      technicalContext: null,
      provenance: {
        origin: 'generated',
        promptVersion: COURSE_AUTHOR_PROMPT_VERSION,
        createdAt: draft.createdAt,
      },
      lessons: [libraryLesson],
    }
  } catch {
    return null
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
      } else if (draft.status === 'first_lesson_review') {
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
        status: view.status,
        revision: view.revision,
        confirmedRevision: view.confirmedRevision,
        updatedAt: view.updatedAt,
        canContinue: view.canContinue,
        previewLessonKey: view.previewLessonKey,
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
