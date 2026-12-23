/** Shared data shapes for the Host library service and the Client reader. */

/** A reference file shown next to a lesson's notes. */
export interface LessonCodeFile {
  /** Path relative to the lesson directory (for example examples/lookup.py). */
  name: string
  content: string
}

/** One numeric legacy folder as read by the old desktop reader. */
export interface LegacyLesson {
  id: string
  number: string
  title: string
  summary: string
  readme: string
  code: LessonCodeFile[]
}

/** One numbered legacy folder that could not be read. */
export interface LegacyLessonWarning {
  id: string
  message: string
}

/** The read-only payload returned by the old legacy reader. */
export interface LegacyLessonSnapshot {
  source: string
  fetchedAt: string
  lessons: LegacyLesson[]
  warnings: LegacyLessonWarning[]
}

/** Technical conventions a course expects future lessons to follow. */
export interface CourseTechnicalContext {
  language?: string
  dependencies?: string[]
  conventions?: string[]
}

/** Where a course came from. Unknown facts stay absent. */
export type CourseOrigin = 'generated' | 'legacy-import' | 'external-import'

export interface CourseProvenance {
  origin: CourseOrigin
  source?: string
  createdAt?: string
  importedAt?: string
  promptVersion?: string
}

/** One lesson entry in course.json. Arrays omitted by an author normalize to []. */
export interface CoursePackLesson {
  id: string
  title: string
  /** Relative path of the lesson Markdown inside the lesson directory. */
  content: string
  examples: string[]
  dependsOn: string[]
  deliverables: string[]
}

/** The on-disk Course Pack v1 manifest stored at courses/<courseId>/course.json. */
export interface CoursePackManifest {
  schemaVersion: 1
  id: string
  title: string
  goal?: string
  summary?: string
  locale?: string
  technicalContext?: CourseTechnicalContext
  lessons: CoursePackLesson[]
  provenance?: CourseProvenance
  /** Learner facts supplied at authoring time; optional for legacy/external packs. */
  learnerBackground?: string
  /** User-confirmed course-level teaching preferences in submission order. */
  teachingPreferences?: string[]
}

/** One lesson, with its validated files loaded for the Reader. */
export interface LibraryLesson {
  /** Stable lesson ID inside the course. */
  id: string
  /** Reader key: courseId/lessonId (unique across the library). */
  key: string
  courseId: string
  /** Display ordinal derived from array position, not the stable ID. */
  number: string
  title: string
  summary: string
  readme: string
  code: LessonCodeFile[]
  dependsOn: string[]
  deliverables: string[]
}

/** One validated course, ready for the library home and Reader. */
export interface LibraryCourse {
  id: string
  title: string
  goal: string
  summary: string
  locale: string
  technicalContext: CourseTechnicalContext | null
  provenance: CourseProvenance | null
  lessons: LibraryLesson[]
  learnerBackground?: string
  teachingPreferences?: string[]
}

/** A non-fatal problem isolated to one library entry. */
export interface LibraryWarning {
  scope: 'library' | 'course' | 'lesson'
  courseId?: string
  lessonId?: string
  message: string
}

/** The authenticated library snapshot read by the Client. */
export interface LibrarySnapshot {
  /** Display path of the library root (home-relative where possible). */
  source: string
  fetchedAt: string
  /** Lightweight content fingerprint for version polling. */
  version: string
  courses: LibraryCourse[]
  warnings: LibraryWarning[]
  /** M1 authoring drafts; kept out of `courses` until a future publish step. */
  drafts?: CourseDraftView[]
  /** Lesson-1 previews shaped like LibraryCourse so the existing Reader can open them. */
  draftCourses?: LibraryCourse[]
}

/** Admission preview of the old numbered desktop course directory. */
export interface LegacyPreview {
  title: string
  suggestedId: string
  /** ID the import would actually use (may carry a duplicate suffix). */
  targetId: string
  alreadyImported: boolean
  source: string
  lessonCount: number
  codeCount: number
  lessons: Array<{ id: string; number: string; title: string; summary: string; codeCount: number }>
  warnings: string[]
  /** Content fingerprint that a confirming import must present back. */
  previewToken: string
}

export type LegacyPreviewResult =
  | { available: false }
  | { available: true; preview: LegacyPreview }

/** Result returned after a copy import into the unified library. */
export interface LegacyImportResult {
  courseId: string
  title: string
}

/** M1 course-authoring draft states (first-lesson preview in M1.1, remaining lessons and save in M1.2). */
export type CourseDraftStatus =
  | 'outline_draft'
  | 'outline_confirmed'
  | 'generating_first_lesson'
  | 'first_lesson_review'
  | 'generating_remaining'
  | 'course_review'
  | 'published'
  | 'paused'
  | 'needs_retry'
  | 'needs_revision'

/** Which generation phase a retry or continuation belongs to. */
export type CourseDraftPhase = 'first_lesson' | 'remaining_lessons'

export interface CourseOutlineLesson {
  id: string
  title: string
  objective: string
  keyConcepts: string[]
  practice: string
  checkpoint: string
  dependsOn: string[]
  estimatedMinutes: number
}

export interface CourseOutline {
  title: string
  goal: string
  audience: string
  learnerBackground: string
  assumptions: string[]
  prerequisites: string[]
  outcomes: string[]
  teachingStrategy: string
  technicalEnvironment: string
  finalOutcome?: string
  lessons: CourseOutlineLesson[]
  totalEstimatedMinutes: number
}

/** A source actually consulted by the author, not a fabricated citation. */
export interface CourseSource {
  title?: string
  url: string
  version?: string
  checkedAt: string
  note?: string
}

export interface LessonExampleFile {
  path: string
  content: string
}

/** A compact continuity record that the next lesson can receive without the full text. */
export interface LessonHandoff {
  lessonId: string
  title: string
  taught: string[]
  terms: Array<{ term: string; meaning: string }>
  functions: Array<{ name: string; signature: string; purpose: string }>
  variables: Array<{ name: string; meaning: string }>
  exampleFiles: string[]
  exercises: string[]
  reusableForNext: string[]
  nextPrerequisites: string[]
  /** Scope and cautions of the examples; helps the next lesson avoid over-reuse. */
  exampleLimitations?: string[]
  /** How this lesson connects to the next one, including deliberate changes. */
  continuityNotes?: string[]
  /** Key knowledge not covered yet, so the next lesson does not assume it. */
  notYetTaught?: string[]
  generatedAt: string
}

export interface CourseDraftTimings {
  outlineGenerateMs: number | null
  firstLessonGenerateMs: number | null
  firstReadableMs: number | null
  /** Time from requesting remaining lessons to the last one being saved. */
  fullCourseGenerateMs: number | null
}

/** Per-lesson state shown in the draft UI; derived from the Host ledger, never simulated. */
export type CourseLessonRunState = 'pending' | 'generating' | 'validated' | 'failed'

/** Host-observable telemetry for one saved lesson. Model/host usage stays null when unavailable. */
export interface CourseLessonMetric {
  lessonId: string
  title: string
  status: 'validated'
  contextStrategy: 'outline+style+relevant-handoffs'
  model: string | null
  inputTokens: number | null
  outputTokens: number | null
  cacheReadTokens: number | null
  cacheWriteTokens: number | null
  modelCalls: number | null
  toolCalls: number | null
  webFetches: number | null
  markdownBytes: number
  handoffBytes: number
  exampleFiles: string[]
  exampleBytes: number
  startedAt: string | null
  completedAt: string
  durationMs: number | null
  automaticRetries: number
  note: string
}

export interface CourseDraftMetrics {
  firstLessonAttempts: number
  /** Invalid submissions after (or beyond) the first attempt of any lesson. */
  retryCount: number
  /** Submissions for lessons after the first. */
  remainingAttempts: number
  modelCalls: number | null
  tokens: number | null
  tokenNote: string
  /** One record per validated lesson; model-side token fields are null when DSH does not expose them. */
  lessonMetrics: CourseLessonMetric[]
}

/** Record created by the owner-only final save into courses/<courseId>/. */
export interface CourseDraftPublication {
  courseId: string
  publishedAt: string
  revision: number
  lessonCount: number
}

/** The small, stable view the existing library home and draft UI consume. */
export interface CourseDraftView {
  draftId: string
  /** DSH session that created the draft; the goal-start UI correlates only on this value. */
  sessionId: string | null
  title: string
  goal: string
  status: CourseDraftStatus
  revision: number
  confirmedRevision: number | null
  createdAt: string
  updatedAt: string
  outline: CourseOutline | null
  firstLesson: { lessonId: string; title: string } | null
  /** Lessons already saved for the current confirmed revision, in outline order. */
  generatedLessons: Array<{ lessonId: string; title: string }>
  /** Host-derived state for every outline lesson (pending / generating / validated / failed). */
  lessonStates: Array<{ lessonId: string; title: string; state: CourseLessonRunState }>
  /** Course-level teaching style feedback collected from the owner, reused by later lessons. */
  styleNotes: string[]
  totalLessons: number
  previewLessonKey: string | null
  canContinue: boolean
  canGenerateRemaining: boolean
  canPublish: boolean
  /** True while the owner-triggered in-place rewrite of the existing first lesson is pending. */
  regeneratingFirstLesson?: boolean
  /** True only for an unpublished first-lesson preview that may be regenerated with new preferences. */
  canRegenerateFirstLesson?: boolean
  phase: CourseDraftPhase | null
  publishedCourseId: string | null
  publishedAt: string | null
  /** Outcome of the last owner Stop; distinguishes a cancelled plugin-owned request from a paused shared session. */
  stopInfo: { cancelRequested: boolean; cancelError: string | null; at: string } | null
  continuation: { state: 'requested' | 'failed' | 'idle'; message?: string } | null
  lastError: string | null
  sources: CourseSource[]
  timings: CourseDraftTimings
  metrics: CourseDraftMetrics
}

/** Small status payload polled while generation is active; never includes lesson text. */
export interface CourseDraftStatusView {
  draftId: string
  /** DSH session that created this draft through course_create_draft; used to correlate a goal start without guessing by new ID. */
  sessionId: string | null
  /** True only after the outline has been saved; an empty freshly created draft is not an outline result. */
  outlineSaved: boolean
  status: CourseDraftStatus
  revision: number
  confirmedRevision: number | null
  updatedAt: string
  canContinue: boolean
  previewLessonKey: string | null
  generatedLessonCount: number
  totalLessons: number
  canGenerateRemaining: boolean
  canPublish: boolean
  phase: CourseDraftPhase | null
  publishedCourseId: string | null
  continuationState: 'requested' | 'failed' | 'idle' | null
  lastError: string | null
}

export interface CourseDraftStatusSnapshot {
  version: string
  drafts: CourseDraftStatusView[]
}

/** Draft-only data needed after a status change; formal library courses are untouched. */
export interface CourseDraftSnapshot {
  version: string
  drafts: CourseDraftView[]
  draftCourses: LibraryCourse[]
}

/** Where a captured note excerpt came from inside a lesson. */
export interface NoteSource {
  kind: 'selection'
  sourceType: 'readme' | 'code'
  quote: string
  heading?: string
  headingId?: string
  lineStart?: number | null
  lineEnd?: number | null
  fileIndex?: number | null
  fileName?: string
}

/** One personal note stored in the Host profile data directory, separate from courses. */
export interface PersonalNote {
  schemaVersion: 1
  id: string
  title: string
  body: string
  /** Optional association with a course or lesson at capture time. */
  courseId?: string
  lessonId?: string
  courseTitle?: string
  lessonTitle?: string
  source?: NoteSource
  createdAt: string
  updatedAt: string
  revision: number
}

/** Response of the personal notes list/search route. */
export interface NotesSnapshot {
  notes: PersonalNote[]
  fetchedAt: string
  warnings: string[]
}

export interface NoteCreateInput {
  title: string
  body?: string
  courseId?: string
  lessonId?: string
  courseTitle?: string
  lessonTitle?: string
  source?: NoteSource
}

/** Fields omitted stay unchanged; null clears an optional association or source. */
export interface NoteUpdateInput {
  title?: string
  body?: string
  courseId?: string | null
  lessonId?: string | null
  courseTitle?: string | null
  lessonTitle?: string | null
  source?: NoteSource | null
}
