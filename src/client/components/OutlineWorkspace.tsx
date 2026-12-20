import { useEffect, useRef, useState } from 'react'
import { Icon } from '@/client/components/Icon'
import { useDraftStatusPolling } from '@/client/components/useDraftStatusPolling'
import { useT } from '@/client/i18n/context'
import { isActivelyGeneratingDraft, courseProgressOf } from '@/client/lib/drafts'
import { confirmDraftOutline, continueFirstLesson, generateRemainingLessons, saveDraftToLibrary } from '@/client/lib/lessons'
import { useWorkspaceStore } from '@/client/store/context'
import type { CourseDraftView, LibrarySnapshot } from '@/shared/types'

type ActionKind = 'confirm' | 'continue' | 'generate' | 'publish'
function messageOf(error: unknown): string { return error instanceof Error ? error.message : String(error) }


function ClampableText(props: { id: string; text: string; expanded: boolean; onToggle: () => void }) {
  const t = useT()
  const ref = useRef<HTMLSpanElement>(null)
  const [overflow, setOverflow] = useState(false)
  useEffect(() => {
    const element = ref.current
    if (element === null) return undefined
    const measure = () => {
      const lineHeight = Number.parseFloat(window.getComputedStyle(element).lineHeight)
      const fourLines = Number.isFinite(lineHeight) && lineHeight > 0 ? lineHeight * 4 : 96
      setOverflow(element.scrollHeight > fourLines + 1)
    }
    measure()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    observer?.observe(element)
    window.addEventListener('resize', measure)
    return () => { observer?.disconnect(); window.removeEventListener('resize', measure) }
  }, [props.text, props.expanded])
  return (
    <>
      <span ref={ref} id={props.id} className={'lr-outlineClampedText' + (props.expanded ? ' is-expanded' : '')}>{props.text}</span>
      {overflow ? <button type="button" className="lr-outlineTextToggle" aria-expanded={props.expanded} aria-controls={props.id} onClick={props.onToggle}>{props.expanded ? t('outline.collapseText') : t('outline.expandText')}</button> : null}
    </>
  )
}

/** M2.2 phase one: inspect the real saved outline, then take only the next explicit owner action. */
export function OutlineWorkspace(props: {
  draft: CourseDraftView
  snapshot: LibrarySnapshot
  onBack: () => void
  onOpenPreview: (draftId: string) => void
}) {
  const t = useT()
  const store = useWorkspaceStore()
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(props.draft.outline?.lessons.slice(0, 1).map(lesson => lesson.id) ?? []))
  const [busy, setBusy] = useState<ActionKind | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [expandedText, setExpandedText] = useState<Record<'goal' | 'outcome', boolean>>({ goal: false, outcome: false })
  const outlineScrollRef = useRef<HTMLElement>(null)
  useDraftStatusPolling(props.snapshot)
  const draft = props.draft
  const outline = draft.outline
  const progress = courseProgressOf(draft)
  const step = progress.step
  const steps = ['outline.step.confirm', 'outline.step.preview', 'outline.step.generate', 'outline.step.done'] as const
  const canConfirm = outline !== null && draft.confirmedRevision !== draft.revision && (draft.status === 'outline_draft' || draft.status === 'needs_revision')
  const recovery = progress.recovery
  const canGenerateRemaining = progress.canGenerateRemaining
  const canPublish = progress.canPublish
  const hasPreview = draft.previewLessonKey !== null && draft.generatedLessons.length > 0
  const done = draft.generatedLessons.length
  const total = draft.totalLessons
  useEffect(() => {
    if (isActivelyGeneratingDraft(draft)) store.getState().setLibraryTab('generating')
    else if ((draft.status === 'first_lesson_review' || draft.status === 'course_review') && store.getState().libraryTab === 'generating') store.getState().setLibraryTab('drafts')
  }, [draft, store])
  const toggle = (id: string) => setExpanded(previous => { const next = new Set(previous); if (next.has(id)) next.delete(id); else next.add(id); return next })
  const toggleText = (field: 'goal' | 'outcome') => {
    const scrollTop = outlineScrollRef.current?.scrollTop ?? 0
    setExpandedText(previous => ({ ...previous, [field]: !previous[field] }))
    window.requestAnimationFrame(() => { if (outlineScrollRef.current !== null) outlineScrollRef.current.scrollTop = scrollTop })
  }
  const act = async (kind: ActionKind) => {
    if (busy !== null) return
    const flowToken = store.getState().creationFlowToken
    const flowDraftId = draft.draftId
    setBusy(kind); setError(null)
    try {
      const result = kind === 'confirm'
        ? await confirmDraftOutline(draft.draftId, draft.revision)
        : kind === 'continue'
          ? await continueFirstLesson(draft.draftId, draft.revision)
          : kind === 'generate'
            ? await generateRemainingLessons(draft.draftId, draft.revision)
            : await saveDraftToLibrary(draft.draftId, draft.revision)
      const live = store.getState()
      const stillInSameCreationFlow = live.creationFlowToken === flowToken && live.outlineDraftId === flowDraftId && live.firstPreviewDraftId === null
      if (stillInSameCreationFlow) store.getState().loadSuccess(result.library)
      else store.getState().refresh()
      if (kind === 'confirm' && stillInSameCreationFlow && result.draft.outline !== null && result.draft.confirmedRevision === result.draft.revision
        && result.draft.status !== 'outline_draft' && result.draft.status !== 'needs_revision' && result.draft.status !== 'published') {
        store.getState().openFirstPreview(result.draft.draftId)
      }
      if (result.continuationError !== undefined) {
        const key = kind === 'generate' ? 'draft.generateFailed' : kind === 'publish' ? 'draft.publishFailed' : kind === 'confirm' ? 'outline.confirmFailed' : 'outline.continueFailed'
        store.getState().showNotice(t(key, { message: result.continuationError }), 'error')
      }
      if (kind === 'publish' && result.draft.status === 'published') store.getState().showNotice(t('draft.publishDone'), 'success')
    } catch (caught) {
      const message = messageOf(caught)
      if (store.getState().creationFlowToken === flowToken && store.getState().outlineDraftId === flowDraftId) setError(t(kind === 'confirm' ? 'outline.confirmFailed' : kind === 'generate' ? 'draft.generateFailed' : kind === 'publish' ? 'draft.publishFailed' : 'outline.continueFailed', { message }))
      store.getState().refresh()
    } finally { setBusy(null) }
  }
  const statusText = draft.status === 'published' ? t('outline.status.published')
    : draft.status === 'course_review' ? t('outline.status.readyToSave', { total })
      : draft.status === 'generating_remaining' ? t('outline.status.generatingRemaining')
        : draft.status === 'first_lesson_review' ? t('outline.status.review')
          : draft.status === 'generating_first_lesson' || draft.status === 'outline_confirmed' ? t('outline.status.generating')
            : canConfirm ? null
              : recovery !== null ? (recovery === 'first_lesson' ? t('outline.status.firstRecover') : t('outline.status.remainingRecover', { done, total }))
                : t('outline.status.confirmed')
  const subtitle = canConfirm ? t('outline.subtitle')
    : draft.status === 'first_lesson_review' ? t('outline.subtitle.firstReady')
      : draft.status === 'generating_first_lesson' || draft.status === 'outline_confirmed' ? t('outline.subtitle.firstGenerating')
        : draft.status === 'generating_remaining' ? t('outline.subtitle.remainingGenerating')
          : draft.status === 'course_review' ? t('outline.subtitle.readyToSave', { total })
            : draft.status === 'published' ? t('outline.subtitle.published')
              : recovery === 'first_lesson' ? t('outline.subtitle.recoverFirst')
                : recovery === 'remaining_lessons' ? t('outline.subtitle.recoverRemaining', { done, total }) : t('outline.subtitle')
  const breadcrumb = step === 1 ? 'outline.breadcrumbConfirm' : step === 2 ? 'preview.breadcrumb' : step === 3 ? 'outline.breadcrumbGenerate' : 'outline.breadcrumbDone'
  const busyLabel = busy === 'confirm' ? t('outline.confirming') : busy === 'generate' ? t('draft.generatingRemaining') : busy === 'publish' ? t('draft.publishing') : t('draft.requesting')
  const recoveryLabel = recovery === 'remaining_lessons' ? t('outline.continueRemaining') : t('outline.continueFirst')
  return (
    <div className="lr-outlineWorkspace">
      <header className="lr-outlineTopbar">
        <div className="lr-outlineTopbarLeft"><span className="lr-brandMark"><Icon name="book" size={19} /></span><span className="lr-workspaceTitle">Learning Tutor</span></div>
        <nav className="lr-outlineCrumb" aria-label="Breadcrumb"><button type="button" onClick={props.onBack}>{t('outline.breadcrumbLibrary')}</button><span>/</span><span>{t('outline.breadcrumbCreate')}</span><span>/</span><strong>{t(breadcrumb)}</strong></nav>
        <button type="button" className="lr-secondaryBtn lr-outlineBack" aria-label={t('outline.back')} onClick={props.onBack}><Icon name="back" size={15} /><span className="lr-outlineBackLabel">{t('outline.back')}</span></button>
      </header>
      <main className="lr-outlineScroll" ref={outlineScrollRef}>
        <div className="lr-outlineContainer">
          <div className="lr-outlineHero"><h1>{t('outline.title')}</h1><p>{subtitle}</p></div>
          <ol className="lr-outlineSteps" aria-label={t('outline.eyebrow')}>
            {steps.map((key, index) => <li key={key} className={index + 1 === step ? 'is-current' : index + 1 < step ? 'is-complete' : ''} aria-current={index + 1 === step ? 'step' : undefined}><span className="lr-outlineStepNum">{index + 1 < step ? <Icon name="check" size={13} /> : String(index + 1).padStart(2, '0')}</span><span>{t(key)}</span></li>)}
          </ol>
          {outline === null ? (
            <div className="lr-outlineEmpty" role="status"><p>{t('outline.noOutline')}</p><button type="button" className="lr-secondaryBtn" onClick={props.onBack}>{t('outline.back')}</button></div>
          ) : (
            <>
              <section className="lr-outlineSummary" aria-labelledby="lr-outline-course-title">
                <div className="lr-outlineTitleRow"><h2 id="lr-outline-course-title">{outline.title}</h2><span className="lr-outlineSaved">{t('outline.saved')}</span></div>
                <div className="lr-outlineMeta"><span>{t('outline.metaLessons', { count: outline.lessons.length })}</span><span>{t('outline.metaMinutes', { count: outline.totalEstimatedMinutes })}</span><span>{t('outline.revision', { revision: draft.revision })}</span></div>
                {statusText === null ? null : <p className="lr-outlineStatusLine" role="status">{statusText}</p>}
                <dl className="lr-outlineFacts">
                  <div className="lr-outlineFactMain"><dt>{t('outline.goal')}</dt><dd><ClampableText id="lr-outline-goal-text" text={outline.goal} expanded={expandedText.goal} onToggle={() => toggleText('goal')} /></dd></div>
                  {outline.finalOutcome === undefined ? null : <div className="lr-outlineFactMain"><dt>{t('outline.finalOutcome')}</dt><dd><ClampableText id="lr-outline-outcome-text" text={outline.finalOutcome} expanded={expandedText.outcome} onToggle={() => toggleText('outcome')} /></dd></div>}
                </dl>
                <details className="lr-outlineMore">
                  <summary>{t('outline.courseDetails')}</summary>
                  <dl className="lr-outlineDetailGrid">
                    <div><dt>{t('outline.audience')}</dt><dd>{outline.audience}</dd></div>
                    <div><dt>{t('outline.technical')}</dt><dd>{outline.technicalEnvironment}</dd></div>
                    <div><dt>{t('draft.learnerBackground')}</dt><dd>{outline.learnerBackground}{outline.assumptions.length === 0 ? '' : ' · ' + outline.assumptions.join('；')}</dd></div>
                    <div><dt>{t('draft.prerequisites')}</dt><dd>{outline.prerequisites.length === 0 ? '—' : outline.prerequisites.join('；')}</dd></div>
                    <div><dt>{t('draft.teachingStrategy')}</dt><dd>{outline.teachingStrategy}</dd></div>
                    <div><dt>{t('outline.outcomes')}</dt><dd><ul className="lr-outlineOutcomeList">{outline.outcomes.map(item => <li key={item}>{item}</li>)}</ul></dd></div>
                  </dl>
                </details>
              </section>
              <section className="lr-outlineChapters" aria-labelledby="lr-outline-chapters-title">
                <div className="lr-outlineSectionHead"><div><h2 id="lr-outline-chapters-title">{t('outline.chapters')}</h2><span>{t('outline.lessonCount', { count: outline.lessons.length })}</span></div><div className="lr-outlineExpandAll"><button type="button" className="lr-textBtn" onClick={() => setExpanded(new Set(outline.lessons.map(item => item.id)))}>{t('outline.expandAll')}</button><button type="button" className="lr-textBtn" onClick={() => setExpanded(new Set())}>{t('outline.collapseAll')}</button></div></div>
                <ol className="lr-outlineLessonList">
                  {outline.lessons.map((lesson, index) => {
                    const open = expanded.has(lesson.id)
                    const panelId = 'lr-outline-lesson-' + index
                    return <li key={lesson.id} className="lr-outlineLesson">
                      <button type="button" className="lr-outlineLessonToggle" aria-expanded={open} aria-controls={panelId} onClick={() => toggle(lesson.id)}>
                        <span className="lr-outlineLessonNum">{String(index + 1).padStart(2, '0')}</span><span className="lr-outlineLessonHeading"><strong>{lesson.title}</strong><span>{lesson.objective}</span></span><span className="lr-outlineLessonMinutes">{t('outline.minutes', { count: lesson.estimatedMinutes })}</span><span className="lr-outlineChevron"><Icon name="expand" size={16} /></span>
                      </button>
                      {open ? <div id={panelId} className="lr-outlineLessonBody"><div className="lr-outlineLessonBlock"><span>{t('outline.objective')}</span><p>{lesson.objective}</p></div><div className="lr-outlineLessonBlock"><span>{t('outline.concepts')}</span><div className="lr-outlineConceptList">{lesson.keyConcepts.map(concept => <span key={concept}>{concept}</span>)}</div></div><div className="lr-outlineLessonPair"><div><span>{t('outline.practice')}</span><p>{lesson.practice}</p></div><div><span>{t('outline.checkpoint')}</span><p>{lesson.checkpoint}</p></div></div>{lesson.dependsOn.length === 0 ? null : <div className="lr-outlineLessonBlock"><span>{t('draft.dependsOn')}</span><p>{lesson.dependsOn.join(' / ')}</p></div>}</div> : null}
                    </li>
                  })}
                </ol>
              </section>
              <footer className="lr-outlineFoot">
                <div><p>{canConfirm ? t('outline.footNote') : statusText}</p><span>{t('outline.lessonProgress', { done, total })}</span></div>
                <div className="lr-outlineFootActions">
                  {hasPreview ? <button type="button" className="lr-secondaryBtn" onClick={() => props.onOpenPreview(draft.draftId)}>{t('outline.previewFirst')}</button> : null}
                  {recovery === null ? null : <button type="button" className="lr-primaryBtn" disabled={busy !== null} onClick={() => { void act('continue') }}>{busy === 'continue' ? busyLabel : recoveryLabel}</button>}
                  {canGenerateRemaining ? <button type="button" className="lr-primaryBtn" disabled={busy !== null} onClick={() => { void act('generate') }}>{busy === 'generate' ? busyLabel : t('outline.generateRemaining')}</button> : null}
                  {canPublish ? <button type="button" className="lr-primaryBtn" disabled={busy !== null} onClick={() => { void act('publish') }}>{busy === 'publish' ? busyLabel : t('draft.publish')}</button> : null}
                  {canConfirm ? <button type="button" className="lr-primaryBtn" disabled={busy !== null} onClick={() => { void act('confirm') }}>{busy === 'confirm' ? busyLabel : t('outline.confirm')}</button> : null}
                  {draft.status === 'published' ? null : <button type="button" className="lr-secondaryBtn" onClick={props.onBack}>{t('outline.back')}</button>}
                </div>
              </footer>
              {error === null ? null : <p className="lr-outlineError" role="alert">{error}</p>}
            </>
          )}
        </div>
      </main>
    </div>
  )
}
