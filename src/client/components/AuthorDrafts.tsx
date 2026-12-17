import { useEffect, useState } from 'react'
import { Icon } from '@/client/components/Icon'
import { useT } from '@/client/i18n/context'
import { confirmDraftOutline, continueFirstLesson, loadLibrary } from '@/client/lib/lessons'
import { useWorkspaceStore } from '@/client/store/context'
import type { CourseDraftView, LibrarySnapshot } from '@/shared/types'

type ActionKind = 'confirm' | 'continue'

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function signatureOf(drafts: CourseDraftView[]): string {
  return drafts.map(draft => draft.draftId + ':' + draft.revision + ':' + draft.status + ':' + draft.updatedAt).join('|')
}

function statusNote(t: ReturnType<typeof useT>, draft: CourseDraftView): { text: string; tone: 'info' | 'error' | 'success' } {
  if (draft.continuation?.state === 'failed') {
    return { text: t('draft.continuationFailed', { message: draft.lastError ?? draft.continuation.message ?? '' }), tone: 'error' }
  }
  switch (draft.status) {
    case 'outline_draft':
    case 'needs_revision':
      return { text: t('draft.confirmNote'), tone: 'info' }
    case 'outline_confirmed':
      return { text: t('draft.confirmedNote'), tone: 'info' }
    case 'generating_first_lesson':
      return { text: t('draft.generatingNote'), tone: 'info' }
    case 'needs_retry':
      return { text: t('draft.retryNote'), tone: 'error' }
    case 'first_lesson_review':
      return { text: draft.previewLessonKey === null ? t('draft.readMissing') : t('draft.firstLessonReady'), tone: 'success' }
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
  busy: boolean
  onAction: (draft: CourseDraftView, kind: ActionKind) => void
  onOpenLesson: (key: string) => void
}) {
  const t = useT()
  const draft = props.draft
  const note = statusNote(t, draft)
  const showConfirm = canConfirm(draft)
  const showContinue = draft.canContinue && (draft.status === 'outline_confirmed' || draft.status === 'generating_first_lesson' || draft.status === 'needs_retry')
  const showPreview = draft.status === 'first_lesson_review' && draft.previewLessonKey !== null
  const seconds = draft.timings.firstLessonGenerateMs === null
    ? null
    : Math.round(draft.timings.firstLessonGenerateMs / 100) / 10
  return (
    <article className="lr-draftCard" aria-busy={props.busy} aria-label={draft.title}>
      <div className="lr-draftCardHead">
        <div className="lr-draftCardHeading">
          <h3 className="lr-draftTitle">{draft.title}</h3>
          <p className="lr-draftGoal">{draft.goal}</p>
        </div>
        <span className={`lr-draftStatus is-${draft.status}`}>{t('draft.status.' + draft.status)}</span>
      </div>
      <div className="lr-draftMeta">
        <span className="lr-draftBadge">{t('draft.notInLibrary')}</span>
        <span>{t('draft.lessons', { count: draft.outline?.lessons.length ?? 0 })}</span>
        {draft.outline === null ? null : <span>{t('draft.totalMinutes', { count: draft.outline.totalEstimatedMinutes })}</span>}
        <span>{t('draft.savedAt', { time: new Date(draft.updatedAt).toLocaleString() })}</span>
      </div>
      {draft.outline === null ? null : <OutlineDetail draft={draft} />}
      <div className={`lr-draftNote${note.tone === 'error' ? ' is-error' : note.tone === 'success' ? ' is-success' : ''}`} role={note.tone === 'error' ? 'alert' : 'status'}>
        {note.text}
        {draft.status === 'needs_retry' && draft.lastError !== null && draft.continuation?.state !== 'failed' ? (
          <span className="lr-draftErrorDetail"> · {draft.lastError}</span>
        ) : null}
      </div>
      {draft.status === 'first_lesson_review' ? (
        <div className="lr-draftQuality">
          <Icon name="check" size={14} />
          <span>{t('draft.qualityPassed')}</span>
          {seconds === null ? null : <span>{t('draft.metrics', { seconds, retries: draft.metrics.retryCount })}</span>}
        </div>
      ) : null}
      <div className="lr-draftActions">
        {showConfirm ? (
          <button type="button" className="lr-primaryBtn lr-draftPrimary" disabled={props.busy} onClick={() => props.onAction(draft, 'confirm')}>
            {props.busy ? t('draft.confirming') : t('draft.confirm')}
          </button>
        ) : null}
        {showContinue ? (
          <button type="button" className={showConfirm ? 'lr-textBtn' : 'lr-primaryBtn lr-draftPrimary'} disabled={props.busy} onClick={() => props.onAction(draft, 'continue')}>
            {props.busy ? t('draft.requesting') : t('draft.retry')}
          </button>
        ) : null}
        {showPreview ? (
          <button type="button" className="lr-primaryBtn lr-draftPrimary" onClick={() => props.onOpenLesson(draft.previewLessonKey as string)}>
            {t('draft.readFirstLesson')}
          </button>
        ) : null}
      </div>
    </article>
  )
}

/** Draft area on the existing library home. It reuses the library snapshot and Reader. */
export function AuthorDrafts(props: { snapshot: LibrarySnapshot; onOpenLesson: (key: string) => void }) {
  const t = useT()
  const store = useWorkspaceStore()
  const drafts = props.snapshot.drafts ?? []
  const [busyId, setBusyId] = useState<string | null>(null)
  const [actionError, setActionError] = useState<{ draftId: string; message: string } | null>(null)
  const polling = drafts.some(draft => draft.status === 'outline_confirmed' || draft.status === 'generating_first_lesson')
  const signature = signatureOf(drafts)

  useEffect(() => {
    if (!polling) return undefined
    let cancelled = false
    const timer = window.setInterval(() => {
      void loadLibrary().then(next => {
        if (cancelled) return
        if (signatureOf(next.drafts ?? []) !== signature) store.getState().loadSuccess(next)
      }).catch(() => undefined)
    }, 1500)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [polling, signature, store])

  const act = async (draft: CourseDraftView, kind: ActionKind) => {
    if (busyId !== null) return
    setBusyId(draft.draftId)
    setActionError(null)
    try {
      const result = kind === 'confirm'
        ? await confirmDraftOutline(draft.draftId, draft.revision)
        : await continueFirstLesson(draft.draftId, draft.revision)
      store.getState().loadSuccess(result.library)
      if (result.continuationError !== undefined) {
        store.getState().showNotice(t(kind === 'confirm' ? 'draft.continuationFailed' : 'draft.continueFailed', { message: result.continuationError }), 'error')
      }
    } catch (error) {
      const message = messageOf(error)
      setActionError({ draftId: draft.draftId, message })
      store.getState().showNotice(t(kind === 'confirm' ? 'draft.confirmFailed' : 'draft.continueFailed', { message }), 'error')
      store.getState().refresh()
    } finally {
      setBusyId(null)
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
            <DraftCard draft={draft} busy={busyId === draft.draftId} onAction={(item, kind) => { void act(item, kind) }} onOpenLesson={props.onOpenLesson} />
            {actionError?.draftId === draft.draftId ? <div className="lr-draftActionError" role="alert">{actionError.message}</div> : null}
          </div>
        ))}
      </div>
    </section>
  )
}
