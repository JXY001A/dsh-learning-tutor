import type { CourseDraftStatusView, CourseDraftView } from '@/shared/types'

/** Active generation statuses that need live status observation. */
export function isActivelyGeneratingStatus(status: string, continuationState?: string | null): boolean {
  if (status === 'outline_confirmed' || status === 'generating_first_lesson' || status === 'generating_remaining') return true
  return status === 'needs_retry' && continuationState === 'requested'
}

export function isActivelyGeneratingDraft(draft: CourseDraftView): boolean {
  return draft.regeneratingFirstLesson === true || isActivelyGeneratingStatus(draft.status, draft.continuation?.state)
}

export function draftStatusKey(draft: CourseDraftView): CourseDraftStatusView {
  return {
    draftId: draft.draftId,
    sessionId: draft.sessionId,
    outlineSaved: draft.outline !== null,
    status: draft.status,
    revision: draft.revision,
    confirmedRevision: draft.confirmedRevision,
    updatedAt: draft.updatedAt,
    canContinue: draft.canContinue,
    previewLessonKey: draft.previewLessonKey,
    generatedLessonCount: draft.generatedLessons.length,
    totalLessons: draft.totalLessons,
    canGenerateRemaining: draft.canGenerateRemaining,
    canPublish: draft.canPublish,
    phase: draft.phase,
    publishedCourseId: draft.publishedCourseId,
    continuationState: draft.continuation?.state ?? null,
    lastError: draft.lastError,
  }
}

export function draftStatusSignature(drafts: CourseDraftStatusView[]): string {
  return JSON.stringify(drafts.slice().sort((left, right) => left.draftId.localeCompare(right.draftId, 'en')))
}

export function draftViewStatusSignature(drafts: CourseDraftView[]): string {
  return draftStatusSignature(drafts.map(draftStatusKey))
}

export interface DraftBuckets {
  /** All unpublished drafts (for diagnostics/tests); the all-courses tab never uses this list. */
  all: CourseDraftView[]
  inactive: CourseDraftView[]
  active: CourseDraftView[]
}

/** Stable-ID buckets: unpublished drafts split into inactive drafts and active generation. */
export function libraryDraftBuckets(drafts: CourseDraftView[] | undefined): DraftBuckets {
  const seen = new Set<string>()
  const unpublished: CourseDraftView[] = []
  for (const draft of drafts ?? []) {
    if (seen.has(draft.draftId)) continue
    seen.add(draft.draftId)
    if (draft.status === 'published') continue
    unpublished.push(draft)
  }
  const active = unpublished.filter(isActivelyGeneratingDraft)
  const inactive = unpublished.filter(draft => !isActivelyGeneratingDraft(draft))
  return { all: unpublished, inactive, active }
}

/** Shared course-creation flow rules used by the library cards and outline workspace. */
export type CourseFlowStage = 'outline' | 'first_lesson' | 'remaining_lessons' | 'complete'
export type CourseRecoveryAction = 'first_lesson' | 'remaining_lessons' | null

export interface CourseProgress {
  step: 1 | 2 | 3 | 4
  stage: CourseFlowStage
  /** Only an explicit recovery of an interrupted/paused run. Never set while generating. */
  recovery: CourseRecoveryAction
  /** An explicit owner action for generating remaining lessons after reviewing the first. */
  canGenerateRemaining: boolean
  canPublish: boolean
  complete: boolean
}

/**
 * One authoritative mapping for progress, stage and continuation affordances.
 * Host canContinue describes eligibility, not whether a run is already active.
 */
export function courseProgressOf(draft: Pick<CourseDraftView,
  'status' | 'outline' | 'confirmedRevision' | 'revision' | 'generatedLessons' | 'totalLessons'
  | 'canContinue' | 'canGenerateRemaining' | 'canPublish'>): CourseProgress {
  const done = draft.generatedLessons.length
  const total = draft.totalLessons
  const complete = total > 0 && done >= total
  let step: CourseProgress['step']
  switch (draft.status) {
    case 'outline_draft':
    case 'needs_revision':
      step = 1
      break
    case 'outline_confirmed':
    case 'generating_first_lesson':
    case 'first_lesson_review':
      step = 2
      break
    case 'generating_remaining':
      step = 3
      break
    case 'paused':
    case 'needs_retry':
      step = complete ? 4 : done === 0 ? 2 : 3
      break
    case 'course_review':
    case 'published':
      step = 4
      break
    default:
      step = complete ? 4 : done > 0 ? 3 : draft.confirmedRevision === draft.revision ? 2 : 1
  }
  const stage: CourseFlowStage = step === 1 ? 'outline' : step === 2 ? 'first_lesson' : step === 3 ? 'remaining_lessons' : 'complete'
  let recovery: CourseRecoveryAction = null
  if (draft.canContinue && draft.confirmedRevision === draft.revision && !complete
    && (draft.status === 'outline_confirmed' || draft.status === 'paused' || draft.status === 'needs_retry')) {
    recovery = done === 0 ? 'first_lesson' : 'remaining_lessons'
  }
  return {
    step,
    stage,
    recovery,
    canGenerateRemaining: draft.canGenerateRemaining && draft.status === 'first_lesson_review' && done > 0 && done < total,
    canPublish: draft.canPublish && draft.status === 'course_review' && complete,
    complete,
  }
}
