import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { CodePanel } from '@/client/components/CodePanel'
import { FirstLessonPreferences } from '@/client/components/FirstLessonPreferences'
import { Icon } from '@/client/components/Icon'
import { LessonMarkdown } from '@/client/components/LessonMarkdown'
import { useDraftStatusPolling } from '@/client/components/useDraftStatusPolling'
import { useT } from '@/client/i18n/context'
import { courseProgressOf, isActivelyGeneratingDraft } from '@/client/lib/drafts'
import { continueFirstLesson, generateRemainingLessons, adjustDraftStyle, regenerateFirstLesson, saveDraftToLibrary } from '@/client/lib/lessons'
import { collectHeadings, tocFromHeadings } from '@/client/lib/markdown'
import { useWorkspace, useWorkspaceStore } from '@/client/store/context'
import type { LibraryLesson, LibrarySnapshot, CourseDraftView } from '@/shared/types'

const PREVIEW_MD_PREFIX = 'lr-preview-md-'
const VIEWS = ['readme', 'code', 'split'] as const
type PreviewView = typeof VIEWS[number]
function messageOf(error: unknown): string { return error instanceof Error ? error.message : String(error) }
function normalizedHeading(text: string): string {
  return text.replace(/^第\s*\d+\s*课\s*/u, '').replace(/[\s\p{P}\p{S}]/gu, '').toLowerCase()
}
/** Whether the preview's course-title row would simply repeat the Markdown H1. */
export function lessonHeadingDuplicates(title: string, markdown: string): boolean {
  const firstH1 = collectHeadings(markdown).find(item => item.level === 1)
  if (firstH1 === undefined) return false
  const left = normalizedHeading(title)
  const right = normalizedHeading(firstH1.text)
  return left !== '' && right !== '' && (left === right || left.startsWith(right) || right.startsWith(left))
}
function previewCopy(t: ReturnType<typeof useT>, draft: CourseDraftView, done: number, total: number): string {
  if (draft.status === 'published') return t('preview.subtitle.published')
  if (draft.regeneratingFirstLesson === true) return t('preview.subtitle.regeneratingFirst')
  if (draft.status === 'course_review') return t('preview.subtitle.readyToSave')
  if (draft.status === 'generating_remaining') return t('preview.subtitle.remainingGenerating')
  if (draft.status === 'first_lesson_review') return done >= total && total > 0 ? t('preview.subtitle.singleComplete') : t('preview.subtitle.review')
  if (draft.status === 'generating_first_lesson' || draft.status === 'outline_confirmed') return t('preview.subtitle.firstGenerating')
  return t('preview.subtitle.firstRecover')
}

/** First-lesson preview uses the real draft/course snapshot and existing Markdown + CodePanel renderers. */
export function FirstLessonPreview(props: {
  draft: CourseDraftView
  lesson: LibraryLesson | null
  snapshot: LibrarySnapshot
  onBackOutline: () => void
  onBackLibrary: () => void
}) {
  const t = useT()
  const store = useWorkspaceStore()
  const storedView = useWorkspace(state => state.view)
  const activeHeading = useWorkspace(state => state.activeHeading)
  const fileIndex = useWorkspace(state => state.fileIndex)
  const [styleOpen, setStyleOpen] = useState(false)
  const [busy, setBusy] = useState<'continue' | 'generate' | 'publish' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const actionLock = useRef(false)
  const styleButtonRef = useRef<HTMLButtonElement>(null)
  const mainScrollRef = useRef<HTMLDivElement>(null)
  const codeScrollRef = useRef<HTMLDivElement>(null)
  const splitReaderRef = useRef<HTMLElement>(null)
  const readmeScroll = useRef(0)
  const codeScrolls = useRef<Record<number, number>>({})
  const splitReaderScroll = useRef(0)
  const splitCodeScrolls = useRef<Record<number, number>>({})
  const draft = props.draft
  const progress = courseProgressOf(draft)
  const done = draft.generatedLessons.length
  const total = draft.totalLessons
  const remaining = Math.max(0, total - done)
  const hasLesson = props.lesson !== null
  const withCode = props.lesson !== null && props.lesson.code.length > 0
  const view: PreviewView = storedView === 'code' || storedView === 'split' ? (withCode ? storedView : 'readme') : 'readme'
  const headings = useMemo(() => props.lesson === null ? [] : collectHeadings(props.lesson.readme, PREVIEW_MD_PREFIX), [props.lesson])
  const toc = useMemo(() => tocFromHeadings(headings), [headings])
  const duplicateTitle = props.lesson !== null && lessonHeadingDuplicates(props.lesson.title, props.lesson.readme)
  useDraftStatusPolling(props.snapshot)
  useEffect(() => {
    if (isActivelyGeneratingDraft(draft)) store.getState().setLibraryTab('generating')
    else if ((draft.status === 'first_lesson_review' || draft.status === 'course_review') && store.getState().libraryTab === 'generating') store.getState().setLibraryTab('drafts')
  }, [draft, store])
  useLayoutEffect(() => {
    if (view === 'readme') {
      if (mainScrollRef.current !== null) mainScrollRef.current.scrollTop = readmeScroll.current
    } else if (view === 'code') {
      if (codeScrollRef.current !== null) codeScrollRef.current.scrollTop = codeScrolls.current[fileIndex] ?? 0
    } else {
      if (splitReaderRef.current !== null) splitReaderRef.current.scrollTop = splitReaderScroll.current
      if (codeScrollRef.current !== null) codeScrollRef.current.scrollTop = splitCodeScrolls.current[fileIndex] ?? 0
    }
  }, [view, fileIndex, props.lesson?.key])
  const rememberMainScroll = () => { if (view === 'readme' && mainScrollRef.current !== null) readmeScroll.current = mainScrollRef.current.scrollTop }
  const rememberSplitReaderScroll = () => { if (view === 'split' && splitReaderRef.current !== null) splitReaderScroll.current = splitReaderRef.current.scrollTop }
  const rememberCodeScroll = () => {
    const element = codeScrollRef.current
    if (element === null) return
    if (view === 'code') codeScrolls.current[fileIndex] = element.scrollTop
    else if (view === 'split') splitCodeScrolls.current[fileIndex] = element.scrollTop
  }
  const changeView = (next: PreviewView) => {
    if (view === 'readme' && mainScrollRef.current !== null) readmeScroll.current = mainScrollRef.current.scrollTop
    else if (view === 'code' && codeScrollRef.current !== null) codeScrolls.current[fileIndex] = codeScrollRef.current.scrollTop
    else if (view === 'split') {
      if (splitReaderRef.current !== null) splitReaderScroll.current = splitReaderRef.current.scrollTop
      if (codeScrollRef.current !== null) splitCodeScrolls.current[fileIndex] = codeScrollRef.current.scrollTop
    }
    store.getState().changeView(next)
  }
  const onViewKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let next: number | null = null
    if (event.key === 'ArrowRight') next = (index + 1) % VIEWS.length
    else if (event.key === 'ArrowLeft') next = (index - 1 + VIEWS.length) % VIEWS.length
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = VIEWS.length - 1
    if (next === null) return
    const candidate = VIEWS[next]!
    if ((candidate === 'code' || candidate === 'split') && !withCode) return
    event.preventDefault()
    changeView(candidate)
    window.requestAnimationFrame(() => document.getElementById('lr-preview-tab-' + candidate)?.focus())
  }
  const jumpToHeading = (id: string) => {
    store.getState().setActiveHeading(id)
    if (view === 'code') store.getState().changeView('readme')
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => {
      document.getElementById(id)?.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
    }))
  }
  const closePreferences = () => { setStyleOpen(false); window.requestAnimationFrame(() => styleButtonRef.current?.focus()) }
  const act = async (kind: 'continue' | 'generate' | 'publish') => {
    if (actionLock.current || busy !== null) return
    if (kind === 'generate' && (!progress.canGenerateRemaining || remaining <= 0)) return
    if (kind === 'publish' && !progress.canPublish) return
    actionLock.current = true; setBusy(kind); setError(null)
    try {
      const result = kind === 'generate'
        ? await generateRemainingLessons(draft.draftId, draft.revision)
        : kind === 'publish'
          ? await saveDraftToLibrary(draft.draftId, draft.revision)
          : await continueFirstLesson(draft.draftId, draft.revision)
      store.getState().loadSuccess(result.library)
      if (kind === 'publish' && result.draft.status === 'published') {
        store.getState().showNotice(t('draft.publishDone'), 'success')
        store.getState().closeFirstPreview()
        return
      }
      if (result.continuationError !== undefined) {
        const message = t(kind === 'generate' ? 'draft.generateFailed' : 'outline.continueFailed', { message: result.continuationError })
        setError(message); store.getState().showNotice(message, 'error')
      }
    } catch (caught) {
      const message = t(kind === 'generate' ? 'draft.generateFailed' : kind === 'publish' ? 'draft.publishFailed' : 'outline.continueFailed', { message: messageOf(caught) })
      setError(message); store.getState().refresh()
    } finally { actionLock.current = false; setBusy(null) }
  }
  const savePreferences = async (feedback: string, regenerate = false) => {
    let revision = draft.revision
    if (feedback.trim() !== '') {
      const styled = await adjustDraftStyle(draft.draftId, revision, feedback)
      store.getState().loadSuccess(styled.library)
      revision = styled.draft.revision
      if (!regenerate) store.getState().showNotice(t('preview.prefs.saved'), 'success')
    }
    if (!regenerate) return
    const result = await regenerateFirstLesson(draft.draftId, revision)
    store.getState().loadSuccess(result.library)
    if (!result.started) throw new Error(result.continuationError ?? t('preview.prefs.regenerateNotStarted'))
    store.getState().showNotice(t('preview.prefs.regenerateStarted'), 'success')
  }
  const canRegenerate = draft.canRegenerateFirstLesson === true
  const showStyle = draft.confirmedRevision === draft.revision && draft.status !== 'published' && draft.outline !== null
    && draft.regeneratingFirstLesson !== true && (canRegenerate || (!progress.complete && (done > 0 || total > 1)))
  const subtitle = previewCopy(t, draft, done, total)
  const footerNote = draft.status === 'published' ? t('preview.footer.published')
    : draft.regeneratingFirstLesson === true ? (draft.lastError === null ? t('preview.footer.regeneratingFirst') : t('preview.footer.regenerateRecover'))
    : draft.status === 'course_review' ? t('preview.footer.readyToSave', { total })
      : draft.status === 'generating_remaining' ? t('preview.footer.remainingGenerating', { done, total })
        : draft.status === 'first_lesson_review' ? (remaining > 0 ? t('preview.footer.review', { remaining }) : t('preview.footer.singleComplete'))
          : progress.recovery === 'first_lesson' ? t('preview.footer.recoverFirst')
            : hasLesson ? t('preview.footer.firstReady') : t('preview.footer.firstGenerating')
  return (
    <div className="lr-previewWorkspace">
      <header className="lr-outlineTopbar lr-previewTopbar">
        <div className="lr-outlineTopbarLeft"><span className="lr-brandMark"><Icon name="book" size={19} /></span><span className="lr-workspaceTitle">Learning Tutor</span></div>
        <nav className="lr-outlineCrumb" aria-label="Breadcrumb"><button type="button" onClick={props.onBackLibrary}>{t('outline.breadcrumbLibrary')}</button><span>/</span><span>{t('outline.breadcrumbCreate')}</span><span>/</span><strong>{t('preview.breadcrumb')}</strong></nav>
        <button type="button" className="lr-secondaryBtn lr-outlineBack" aria-label={t('outline.back')} onClick={props.onBackLibrary}><Icon name="back" size={15} /><span className="lr-outlineBackLabel">{t('outline.back')}</span></button>
      </header>
      <div className="lr-previewBody">
        <aside className="lr-previewCourseNav" aria-label={t('outline.chapters')}>
          <h2>{t('outline.chapters')}</h2>
          <ol className="lr-previewCourseList">
            {draft.outline?.lessons.map((item, index) => (
              <li key={item.id} className={index === 0 ? 'is-current' : ''}>
                <div className="lr-previewCourseItem"><span>{String(index + 1).padStart(2, '0')}</span><strong>{item.title}</strong></div>
                {index > 0 ? <span className="lr-previewPending">{draft.generatedLessons.some(doneItem => doneItem.lessonId === item.id) ? t('preview.generated') : t('preview.pending')}</span> : null}
                {index === 0 && toc.length > 0 && hasLesson ? <ol className="lr-previewToc">{toc.map(heading => <li key={heading.id}><button type="button" aria-current={activeHeading === heading.id ? 'location' : undefined} onClick={() => jumpToHeading(heading.id)}>{heading.text}</button></li>)}</ol> : null}
              </li>
            ))}
          </ol>
        </aside>
        <div className="lr-previewMain">
          <div className="lr-previewScroll" ref={mainScrollRef} onScroll={rememberMainScroll}>
            <div className="lr-previewContent">
              <header className="lr-previewHero"><h1>{t('preview.title')}</h1><p>{subtitle}</p></header>
              <ol className="lr-outlineSteps lr-previewSteps" aria-label={t('outline.eyebrow')}>
                {(['outline.step.confirm', 'outline.step.preview', 'outline.step.generate', 'outline.step.done'] as const).map((key, index) => <li key={key} className={index + 1 === progress.step ? 'is-current' : index + 1 < progress.step ? 'is-complete' : ''} aria-current={index + 1 === progress.step ? 'step' : undefined}><span className="lr-outlineStepNum">{index + 1 < progress.step ? <Icon name="check" size={13} /> : String(index + 1).padStart(2, '0')}</span><span>{t(key)}</span></li>)}
              </ol>
              {!hasLesson ? (
                <div className="lr-previewGenerating">
                  <div className="lr-previewSkeleton" aria-hidden="true"><span /><span /><span /><span /><span /></div>
                  <p role="status">{subtitle}</p>
                </div>
              ) : (
                <>
                  <div className={"lr-previewDocHead" + (duplicateTitle ? " is-compact" : "")}><div><span>{t('preview.lessonNumber', { number: props.lesson!.number })}</span>{duplicateTitle ? null : <h2>{props.lesson!.title}</h2>}<div className="lr-previewDocMeta">{t('outline.minutes', { count: draft.outline?.lessons[0]?.estimatedMinutes ?? 0 })} · {draft.outline?.technicalEnvironment}</div></div></div>
                  <div className="lr-previewViewBar"><div className="lr-previewViewTabs" role="tablist" aria-label={t('preview.viewLabel')}>
                    {VIEWS.map((candidate, index) => {
                      const disabled = (candidate === 'code' || candidate === 'split') && !withCode
                      return <button key={candidate} id={'lr-preview-tab-' + candidate} type="button" role="tab" aria-selected={view === candidate} aria-controls="lr-preview-pane" tabIndex={view === candidate ? 0 : -1} disabled={disabled} onClick={() => changeView(candidate)} onKeyDown={event => onViewKeyDown(event, index)}>{t('preview.tab.' + candidate)}</button>
                    })}
                  </div></div>
                  <div id="lr-preview-pane" role="tabpanel" aria-labelledby={'lr-preview-tab-' + view} className={'lr-previewPane is-' + view}>
                    {view === 'readme' ? <article className="lr-article lr-previewArticle"><LessonMarkdown markdown={props.lesson!.readme} idPrefix={PREVIEW_MD_PREFIX} anchorLabel={t('heading.anchor')} onJumpHeading={jumpToHeading} /></article> : null}
                    {view === 'code' ? <div className="lr-previewCodeHost"><CodePanel lesson={props.lesson!} variant="full" codeScrollRef={codeScrollRef} onCaptureSelection={() => undefined} onCloseSplit={() => changeView('readme')} onScroll={rememberCodeScroll} /></div> : null}
                    {view === 'split' ? <div className="lr-split lr-previewSplit"><section className="lr-splitPane lr-splitReader" ref={splitReaderRef} onScroll={rememberSplitReaderScroll}><article className="lr-previewArticle"><LessonMarkdown markdown={props.lesson!.readme} idPrefix={PREVIEW_MD_PREFIX} anchorLabel={t('heading.anchor')} onJumpHeading={jumpToHeading} /></article></section><section className="lr-splitPane lr-previewSplitCode"><CodePanel lesson={props.lesson!} variant="split" codeScrollRef={codeScrollRef} onCaptureSelection={() => undefined} onCloseSplit={() => changeView('readme')} onScroll={rememberCodeScroll} /></section></div> : null}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
      <footer className="lr-previewFoot">
        <div><p>{footerNote}</p><span>{t('outline.lessonProgress', { done, total })}</span></div>
        <div className="lr-previewFootActions">
          <button type="button" className="lr-secondaryBtn" onClick={props.onBackOutline}>{t('preview.backOutline')}</button>
          {showStyle ? <button ref={styleButtonRef} type="button" className="lr-secondaryBtn" aria-expanded={styleOpen} aria-controls="lr-preview-preferences" onClick={() => setStyleOpen(open => !open)}>{t('preview.adjustStyle')}</button> : null}
          {progress.recovery === 'first_lesson' ? <button type="button" className="lr-primaryBtn" disabled={busy !== null} onClick={() => { void act('continue') }}>{busy === 'continue' ? t('draft.requesting') : t('outline.continueFirst')}</button> : null}
          {progress.recovery === 'remaining_lessons' ? <button type="button" className="lr-primaryBtn" disabled={busy !== null} onClick={() => { void act('continue') }}>{busy === 'continue' ? t('draft.requesting') : t('outline.continueRemaining')}</button> : null}
          {progress.canGenerateRemaining && remaining > 0 ? <button type="button" className="lr-primaryBtn" disabled={busy !== null} onClick={() => { void act('generate') }}>{busy === 'generate' ? t('preview.generatingRemaining') : t('preview.generateRemaining', { count: remaining })}</button> : null}
          {progress.canPublish ? <button type="button" className="lr-primaryBtn" disabled={busy !== null} onClick={() => { void act('publish') }}>{busy === 'publish' ? t('draft.publishing') : t('draft.publish')}</button> : null}
        </div>
      </footer>
      {error === null ? null : <p className="lr-previewError" role="alert">{error}</p>}
      <FirstLessonPreferences open={styleOpen} draft={draft} onClose={closePreferences} onSave={feedback => savePreferences(feedback, false)} onRegenerate={feedback => savePreferences(feedback, true)} />
    </div>
  )
}
