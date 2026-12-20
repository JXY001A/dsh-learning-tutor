import { useState, type ReactNode } from 'react'
import { Icon } from '@/client/components/Icon'
import { useT } from '@/client/i18n/context'
import {
  adjustDraftStyle,
  confirmDraftOutline,
  continueFirstLesson,
  generateRemainingLessons,
  rebindFirstLessonSession,
  saveDraftToLibrary,
  stopDraftGeneration,
} from '@/client/lib/lessons'
import { courseProgressOf } from '@/client/lib/drafts'
import { useWorkspaceStore } from '@/client/store/context'
import type { CourseDraftView, LibrarySnapshot } from '@/shared/types'

type ActionKind = 'confirm' | 'continue' | 'rebind' | 'generate' | 'publish' | 'style' | 'stop'

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function statusNote(t: ReturnType<typeof useT>, draft: CourseDraftView): { text: string; tone: 'info' | 'error' | 'success' } {
  const done = draft.generatedLessons.length
  const total = draft.totalLessons
  const activeIndex = draft.lessonStates.find(item => item.state === 'generating')?.lessonId
  const active = activeIndex === undefined ? Math.min(total, done + 1) : Math.max(1, draft.lessonStates.findIndex(item => item.lessonId === activeIndex) + 1)
  if (draft.continuation?.state === 'failed') {
    const message = draft.lastError ?? draft.continuation.message ?? ''
    return draft.phase === 'remaining_lessons'
      ? { text: t('draft.remainingContinuationFailed', { message }), tone: 'error' }
      : { text: t('draft.continuationFailed', { message }), tone: 'error' }
  }
  switch (draft.status) {
    case 'outline_draft':
    case 'needs_revision':
      return { text: t('draft.confirmNote'), tone: 'info' }
    case 'outline_confirmed':
      return { text: t('draft.confirmedNote'), tone: 'info' }
    case 'generating_first_lesson':
      return { text: t('draft.generatingNote'), tone: 'info' }
    case 'generating_remaining':
      return { text: t('draft.generatingRemainingNote', { done, total, active }), tone: 'info' }
    case 'paused':
      return {
        text: draft.stopInfo?.cancelRequested === true ? t('draft.pausedCancelledNote', { done, total }) : t('draft.pausedNote', { done, total }),
        tone: 'info',
      }
    case 'needs_retry':
      return draft.phase === 'remaining_lessons' && done > 0
        ? { text: t('draft.remainingRetryNote', { done, total }), tone: 'error' }
        : { text: t('draft.retryNote'), tone: 'error' }
    case 'first_lesson_review':
      return { text: draft.previewLessonKey === null ? t('draft.readMissing') : t('draft.firstLessonReady'), tone: 'success' }
    case 'course_review':
      return { text: t('draft.courseReviewNote', { total }), tone: 'success' }
    case 'published':
      return { text: t('draft.publishedNote'), tone: 'success' }
    default:
      return { text: '', tone: 'info' }
  }
}

function canConfirm(draft: CourseDraftView): boolean {
  return draft.outline !== null
    && draft.confirmedRevision !== draft.revision
    && (draft.status === 'outline_draft' || draft.status === 'needs_revision')
}

function OutlineDetail(props: { draft: CourseDraftView }) {
  const t = useT()
  const outline = props.draft.outline
  if (outline === null) return null
  const defaultOpen = props.draft.status === 'outline_draft' || props.draft.status === 'needs_revision'
  const stateById = new Map(props.draft.lessonStates.map(item => [item.lessonId, item.state]))
  const showStates = props.draft.confirmedRevision !== null || props.draft.status === 'published'
  return (
    <details className="lr-draftOutline" open={defaultOpen}>
      <summary className="lr-draftOutlineSummary">
        <span>{t('draft.viewOutline')}</span>
        <span className="lr-draftOutlineCount">
          {t('draft.lessons', { count: outline.lessons.length })} · {t('draft.totalMinutes', { count: outline.totalEstimatedMinutes })}
        </span>
      </summary>
      <div className="lr-draftOutlineBody">
        <dl className="lr-draftFacts">
          <div><dt>{t('draft.audience')}</dt><dd>{outline.audience}</dd></div>
          <div><dt>{t('draft.learnerBackground')}</dt><dd>{outline.learnerBackground}{outline.assumptions.length === 0 ? '' : ' · ' + outline.assumptions.join('；')}</dd></div>
          <div><dt>{t('draft.prerequisites')}</dt><dd>{outline.prerequisites.length === 0 ? '—' : outline.prerequisites.join('；')}</dd></div>
          <div><dt>{t('draft.teachingStrategy')}</dt><dd>{outline.teachingStrategy}</dd></div>
          <div><dt>{t('draft.technicalEnvironment')}</dt><dd>{outline.technicalEnvironment}</dd></div>
          {outline.finalOutcome === undefined ? null : (
            <div><dt>{t('draft.finalOutcome')}</dt><dd>{outline.finalOutcome}</dd></div>
          )}
        </dl>
        <div className="lr-draftOutcomeBlock">
          <div className="lr-draftBlockLabel">{t('draft.outcomes')}</div>
          <ul className="lr-draftOutcomeList">
            {outline.outcomes.map(outcome => <li key={outcome}>{outcome}</li>)}
          </ul>
        </div>
        <ol className="lr-draftLessonList">
          {outline.lessons.map((lesson, index) => (
            <li key={lesson.id} className="lr-draftLesson">
              <div className="lr-draftLessonHead">
                <span className="lr-draftLessonNumber">{String(index + 1).padStart(2, '0')}</span>
                <span className="lr-draftLessonTitle">{lesson.title}</span>
                {showStates ? (
                  <span className={`lr-draftLessonState is-${stateById.get(lesson.id) ?? 'pending'}`}>
                    {stateById.get(lesson.id) === 'validated' ? <Icon name="check" size={13} /> : null}
                    {t('draft.lessonState.' + (stateById.get(lesson.id) ?? 'pending'))}
                  </span>
                ) : null}
                <span className="lr-draftLessonMinutes">{t('draft.minutes', { count: lesson.estimatedMinutes })}</span>
              </div>
              <p className="lr-draftLessonObjective">{lesson.objective}</p>
              <div className="lr-draftLessonLine"><b>{t('draft.coreKnowledge')}</b> {lesson.keyConcepts.join(' · ')}</div>
              <div className="lr-draftLessonLine"><b>{t('draft.practice')}</b> {lesson.practice}</div>
              <div className="lr-draftLessonLine"><b>{t('draft.checkpoint')}</b> {lesson.checkpoint}</div>
              {lesson.dependsOn.length === 0 ? null : (
                <div className="lr-draftLessonLine"><b>{t('draft.dependsOn')}</b> {lesson.dependsOn.join(' / ')}</div>
              )}
            </li>
          ))}
        </ol>
        {props.draft.sources.length === 0 ? null : (
          <div className="lr-draftSources">
            <div className="lr-draftBlockLabel">{t('draft.sources')}</div>
            <ul>
              {props.draft.sources.map(source => (
                <li key={source.url + ':' + (source.version ?? '')}>
                  <a href={source.url} target="_blank" rel="noreferrer noopener">{source.title ?? source.url}</a>
                  {source.version === undefined ? '' : ' · ' + source.version}
                  {' · '}{t('draft.sourceChecked', { date: source.checkedAt })}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </details>
  )
}

function DraftCard(props: {
  draft: CourseDraftView
  busyKind: ActionKind | null
  onAction: (draft: CourseDraftView, kind: ActionKind, feedback?: string) => void
  onOpenOutline: (draftId: string) => void
  onOpenPreview: (draftId: string) => void
}) {
  const t = useT()
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [styleOpen, setStyleOpen] = useState(false)
  const [styleText, setStyleText] = useState('')
  const draft = props.draft
  const note = statusNote(t, draft)
  const done = draft.generatedLessons.length
  const total = draft.totalLessons
  const showConfirm = canConfirm(draft)
  const progress = courseProgressOf(draft)
  const showContinue = progress.recovery !== null
  const showRebind = showContinue
  const showGenerate = progress.canGenerateRemaining
  const showPublish = progress.canPublish
  const showPreview = draft.confirmedRevision === draft.revision && draft.outline !== null
    && draft.status !== 'published' && draft.status !== 'outline_draft' && draft.status !== 'needs_revision'
  const busy = props.busyKind !== null
  const published = draft.status === 'published'
  const active = draft.status === 'generating_first_lesson' || draft.status === 'generating_remaining'
  const canRegenerate = draft.canRegenerateFirstLesson === true
  const showStyle = draft.outline !== null && draft.confirmedRevision === draft.revision && !published
    && draft.regeneratingFirstLesson !== true && (canRegenerate || (!progress.complete && (done > 0 || total > 1)))
  const referenceFiles = draft.metrics.lessonMetrics.reduce((sum, metric) => sum + metric.exampleFiles.length, 0)
  const firstSeconds = draft.timings.firstLessonGenerateMs === null
    ? null
    : Math.round(draft.timings.firstLessonGenerateMs / 100) / 10
  const remainingSeconds = draft.timings.fullCourseGenerateMs === null
    ? null
    : Math.round(draft.timings.fullCourseGenerateMs / 100) / 10
  const previewLabel = draft.status === 'first_lesson_review'
    ? t('draft.readFirstLesson')
    : done === 0 ? t('preview.openGenerating') : t('preview.openPreview')
  const continueLabel = progress.recovery === 'remaining_lessons' ? t('outline.continueRemaining') : t('outline.continueFirst')

  type PrimaryKind = ActionKind | 'preview'
  const primaryKind: PrimaryKind | null = showConfirm
    ? 'confirm'
    : showPublish
      ? 'publish'
      : draft.status === 'first_lesson_review' && showPreview
        ? 'preview'
        : showContinue && !active
          ? 'continue'
          : showGenerate
            ? 'generate'
            : showPreview
              ? 'preview'
              : null

  const primaryButton = (() => {
    if (primaryKind === null) return null
    if (primaryKind === 'preview') {
      return (
        <button
          type="button"
          className="lr-primaryBtn lr-draftPrimary"
          onClick={() => props.onOpenPreview(draft.draftId)}
        >
          {previewLabel}
        </button>
      )
    }
    const label = primaryKind === 'confirm'
      ? (props.busyKind === 'confirm' ? t('draft.confirming') : t('draft.confirm'))
      : primaryKind === 'publish'
        ? (props.busyKind === 'publish' ? t('draft.publishing') : t('draft.publish'))
        : primaryKind === 'continue'
          ? (props.busyKind === 'continue' ? t('draft.requesting') : continueLabel)
          : (props.busyKind === 'generate' ? t('draft.generatingRemaining') : t('draft.generateRemaining'))
    return (
      <button type="button" className="lr-primaryBtn lr-draftPrimary" disabled={busy} onClick={() => props.onAction(draft, primaryKind)}>
        {label}
      </button>
    )
  })()

  const secondaryActions: ReactNode[] = []
  if (showConfirm && primaryKind !== 'confirm') {
    secondaryActions.push(
      <button key="confirm" type="button" className="lr-textBtn" disabled={busy} onClick={() => props.onAction(draft, 'confirm')}>
        {props.busyKind === 'confirm' ? t('draft.confirming') : t('draft.confirm')}
      </button>,
    )
  }
  if (showPublish && primaryKind !== 'publish') {
    secondaryActions.push(
      <button key="publish" type="button" className="lr-textBtn" disabled={busy} onClick={() => props.onAction(draft, 'publish')}>
        {props.busyKind === 'publish' ? t('draft.publishing') : t('draft.publish')}
      </button>,
    )
  }
  if (showContinue && primaryKind !== 'continue') {
    secondaryActions.push(
      <button key="continue" type="button" className="lr-textBtn" disabled={busy} onClick={() => props.onAction(draft, 'continue')}>
        {props.busyKind === 'continue' ? t('draft.requesting') : continueLabel}
      </button>,
    )
  }
  if (showRebind) {
    secondaryActions.push(
      <button key="rebind" type="button" className="lr-textBtn" disabled={busy} onClick={() => props.onAction(draft, 'rebind')}>
        {props.busyKind === 'rebind' ? t('draft.rebinding') : t('draft.rebindSession')}
      </button>,
    )
  }
  if (showPreview && primaryKind !== 'preview') {
    secondaryActions.push(
      <button key="preview" type="button" className="lr-textBtn" onClick={() => props.onOpenPreview(draft.draftId)}>
        {previewLabel}
      </button>,
    )
  }
  if (showStyle) {
    secondaryActions.push(
      <button key="style" type="button" className="lr-textBtn" disabled={busy} onClick={() => setStyleOpen(open => !open)}>
        {styleOpen ? t('draft.styleClose') : t('draft.adjustStyle')}
      </button>,
    )
  }
  if (showGenerate && primaryKind !== 'generate') {
    secondaryActions.push(
      <button key="generate" type="button" className="lr-textBtn" disabled={busy} onClick={() => props.onAction(draft, 'generate')}>
        {props.busyKind === 'generate' ? t('draft.generatingRemaining') : t('draft.generateRemaining')}
      </button>,
    )
  }

  return (
    <article className="lr-draftCard" aria-busy={busy} aria-label={draft.title}>
      <div className="lr-draftRow">
        <div className="lr-draftRowMain">
          <div className="lr-draftRowTitleLine">
            <h3 className="lr-draftTitle">{draft.title}</h3>
            <span className={`lr-draftStatus is-${draft.status}`}>{t('draft.status.' + draft.status)}</span>
          </div>
          <p className={`lr-draftNote${note.tone === 'error' ? ' is-error' : note.tone === 'success' ? ' is-success' : ''}`} role={note.tone === 'error' ? 'alert' : 'status'}>
            {note.text}
            {draft.status === 'needs_retry' && draft.lastError !== null && draft.continuation?.state !== 'failed' ? (
              <span className="lr-draftErrorDetail"> · {draft.lastError}</span>
            ) : null}
          </p>
          <div className="lr-draftRowMeta">
            <span>{t('draft.completedProgress', { done, total })}</span>
            <span>{published && draft.publishedAt !== null ? t('draft.publishedAt', { time: new Date(draft.publishedAt).toLocaleString() }) : t('draft.savedAt', { time: new Date(draft.updatedAt).toLocaleString() })}</span>
          </div>
        </div>
        <div className="lr-draftRowActions">
          {draft.outline === null ? null : (
            <button type="button" className="lr-textBtn lr-draftOpenOutline" onClick={() => props.onOpenOutline(draft.draftId)}>
              {t('outline.open')}
            </button>
          )}
          {active ? (
            <button type="button" className="lr-textBtn lr-draftStop" disabled={busy} onClick={() => props.onAction(draft, 'stop')}>
              {props.busyKind === 'stop' ? t('draft.stopping') : t('draft.stop')}
            </button>
          ) : null}
          {primaryButton}
          <button
            type="button"
            className="lr-textBtn lr-draftDetailsBtn"
            aria-expanded={detailsOpen}
            onClick={() => setDetailsOpen(open => { const next = !open; if (!next) setStyleOpen(false); return next })}
          >
            {detailsOpen ? t('draft.hideDetails') : t('draft.details')}
          </button>
        </div>
      </div>
      {detailsOpen ? (
        <div className="lr-draftDetails">
          <p className="lr-draftGoal">{draft.goal}</p>
          <div className="lr-draftMeta">
            <span className="lr-draftBadge">{published ? t('draft.savedToLibrary') : t('draft.notInLibrary')}</span>
            <span>{t('draft.lessons', { count: draft.outline?.lessons.length ?? 0 })}</span>
            {draft.outline === null ? null : <span>{t('draft.totalMinutes', { count: draft.outline.totalEstimatedMinutes })}</span>}
            {done > 0 && !published ? <span>{t('draft.generatedProgress', { done, total })}</span> : null}
            {done > 0 && (referenceFiles > 0 || draft.status === 'course_review' || published) ? <span>{t('draft.referenceFiles', { count: referenceFiles })}</span> : null}
          </div>
          {draft.outline === null ? null : <OutlineDetail draft={draft} />}
          {draft.styleNotes.length === 0 ? null : (
            <div className="lr-draftStyleNotes">
              <div className="lr-draftBlockLabel">{t('draft.styleNotes')}</div>
              <ul>{draft.styleNotes.map(noteItem => <li key={noteItem}>{noteItem}</li>)}</ul>
            </div>
          )}
          {draft.status === 'first_lesson_review' || draft.status === 'course_review' ? (
            <div className="lr-draftQuality">
              <Icon name="check" size={14} />
              <span>{draft.status === 'course_review' ? t('draft.fullQualityPassed', { count: total }) : t('draft.qualityPassed')}</span>
              {draft.status === 'first_lesson_review' && firstSeconds !== null ? <span>{t('draft.metrics', { seconds: firstSeconds, retries: draft.metrics.retryCount })}</span> : null}
              {draft.status === 'course_review' && remainingSeconds !== null ? <span>{t('draft.fullMetrics', { seconds: remainingSeconds, retries: draft.metrics.retryCount })}</span> : null}
            </div>
          ) : null}
          {secondaryActions.length > 0 ? <div className="lr-draftActions">{secondaryActions}</div> : null}
          {showStyle && styleOpen ? (
            <form className="lr-draftStyleForm" onSubmit={event => {
              event.preventDefault()
              const feedback = styleText.trim()
              if (feedback === '' || busy) return
              props.onAction(draft, 'style', feedback)
              setStyleOpen(false)
              setStyleText('')
            }}>
              <textarea
                className="lr-draftStyleInput"
                aria-label={t('draft.adjustStyle')}
                placeholder={t('draft.stylePlaceholder')}
                maxLength={1000}
                rows={2}
                value={styleText}
                onChange={event => setStyleText(event.target.value)}
              />
              <div className="lr-draftStyleRow">
                <span className="lr-draftStyleTip">{t('draft.styleHint')}</span>
                <button type="submit" className="lr-primaryBtn lr-draftStyleSubmit" disabled={busy || styleText.trim() === ''}>
                  {props.busyKind === 'style' ? t('draft.styleSaving') : t('draft.styleSubmit')}
                </button>
              </div>
            </form>
          ) : null}
          {showGenerate ? <p className="lr-draftRebindHint">{t('draft.generateHint')}</p> : null}
          {showPublish ? <p className="lr-draftRebindHint">{t('draft.publishHint')}</p> : null}
          {showRebind ? <p className="lr-draftRebindHint">{t('draft.rebindHint')}</p> : null}
        </div>
      ) : null}
    </article>
  )
}

/** Draft area on the existing library home. It reuses the library snapshot and Reader. */
export function AuthorDrafts(props: {
  snapshot: LibrarySnapshot
  onOpenLesson: (key: string) => void
  onOpenOutline: (draftId: string) => void
  onOpenPreview: (draftId: string) => void
  /** Optional filtered view; defaults to all drafts in the snapshot. */
  drafts?: CourseDraftView[]
  /** Notifies the library so a card that changes bucket stays visible. */
  onActionComplete?: (draft: CourseDraftView) => void
}) {
  const t = useT()
  const store = useWorkspaceStore()
  const drafts = props.drafts ?? props.snapshot.drafts ?? []
  const [busy, setBusy] = useState<{ draftId: string; kind: ActionKind } | null>(null)
  const [actionError, setActionError] = useState<{ draftId: string; message: string } | null>(null)
  const errorKey = (kind: ActionKind): Parameters<typeof t>[0] => {
    switch (kind) {
      case 'confirm': return 'draft.confirmFailed'
      case 'rebind': return 'draft.rebindFailed'
      case 'generate': return 'draft.generateFailed'
      case 'publish': return 'draft.publishFailed'
      case 'style': return 'draft.styleFailed'
      case 'stop': return 'draft.stopFailed'
      default: return 'draft.continueFailed'
    }
  }

  const act = async (draft: CourseDraftView, kind: ActionKind, feedback?: string) => {
    if (busy !== null) return
    setBusy({ draftId: draft.draftId, kind })
    setActionError(null)
    try {
      const result = kind === 'confirm'
        ? await confirmDraftOutline(draft.draftId, draft.revision)
        : kind === 'rebind'
          ? await rebindFirstLessonSession(draft.draftId, draft.revision)
          : kind === 'generate'
            ? await generateRemainingLessons(draft.draftId, draft.revision)
            : kind === 'publish'
              ? await saveDraftToLibrary(draft.draftId, draft.revision)
              : kind === 'style'
                ? await adjustDraftStyle(draft.draftId, draft.revision, feedback ?? '')
                : kind === 'stop'
                  ? await stopDraftGeneration(draft.draftId, draft.revision)
                  : await continueFirstLesson(draft.draftId, draft.revision)
      store.getState().loadSuccess(result.library)
      if (result.continuationError !== undefined) {
        const key = kind === 'confirm' ? 'draft.continuationFailed' : kind === 'rebind' ? 'draft.rebindFailed' : kind === 'generate' ? 'draft.generateFailed' : 'draft.continueFailed'
        store.getState().showNotice(t(key, { message: result.continuationError }), 'error')
      } else if (kind === 'rebind' && result.started) {
        store.getState().showNotice(t('draft.rebindDone'), 'success')
      } else if (kind === 'publish' && result.draft.status === 'published') {
        store.getState().showNotice(t('draft.publishDone'), 'success')
      } else if (kind === 'style') {
        store.getState().showNotice(t('draft.styleSaved'), 'success')
      } else if (kind === 'stop') {
        store.getState().showNotice(t('draft.stopDone'), 'success')
      }
      props.onActionComplete?.(result.draft)
    } catch (error) {
      const message = messageOf(error)
      setActionError({ draftId: draft.draftId, message })
      store.getState().showNotice(t(errorKey(kind), { message }), 'error')
      store.getState().refresh()
    } finally {
      setBusy(null)
    }
  }

  if (drafts.length === 0) return null
  return (
    <section className="lr-draftSection" aria-labelledby="lr-draft-section-title">
      <div className="lr-draftSectionHead">
        <div>
          <h2 id="lr-draft-section-title" className="lr-draftSectionTitle">{t('draft.sectionTitle')}</h2>
          <p className="lr-draftSectionHint">{t('draft.sectionHint')}</p>
        </div>
        <span className="lr-draftSectionCount">{t('draft.count', { count: drafts.length })}</span>
      </div>
      <div className="lr-draftList">
        {drafts.map(draft => (
          <div key={draft.draftId}>
            <DraftCard
              draft={draft}
              busyKind={busy?.draftId === draft.draftId ? busy.kind : null}
              onAction={(item, kind, feedback) => { void act(item, kind, feedback) }}
              onOpenOutline={props.onOpenOutline}
              onOpenPreview={props.onOpenPreview}
            />
            {actionError?.draftId === draft.draftId ? <div className="lr-draftActionError" role="alert">{actionError.message}</div> : null}
          </div>
        ))}
      </div>
    </section>
  )
}
