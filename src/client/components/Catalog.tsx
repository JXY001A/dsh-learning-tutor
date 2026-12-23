import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { Icon } from '@/client/components/Icon'
import { AuthorDrafts } from '@/client/components/AuthorDrafts'
import { ContinueLearning, relativeReadingTime, resumeLessonForCourse } from '@/client/components/ContinueLearning'
import { GoalComposer } from '@/client/components/GoalComposer'
import { LegacyImport } from '@/client/components/LegacyImport'
import { useDraftStatusPolling } from '@/client/components/useDraftStatusPolling'
import { useT } from '@/client/i18n/context'
import { isActivelyGeneratingDraft, libraryDraftBuckets } from '@/client/lib/drafts'
import { loadReadingEntries, type ReadingEntry } from '@/client/lib/reading-record'
import { useWorkspace, useWorkspaceStore } from '@/client/store/context'
import type { CourseDraftView, LibraryCourse, LibrarySnapshot } from '@/shared/types'
import type { LibraryTab } from '@/client/types'

export { libraryDraftBuckets } from '@/client/lib/drafts'

function originKey(course: LibraryCourse): string {
  switch (course.provenance?.origin) {
    case 'generated': return 'origin.generated'
    case 'legacy-import': return 'origin.legacy'
    case 'external-import': return 'origin.external'
    default: return 'origin.unknown'
  }
}

function uniqueCourses(courses: LibraryCourse[]): LibraryCourse[] {
  const seen = new Set<string>()
  return courses.filter(course => {
    if (seen.has(course.id)) return false
    seen.add(course.id)
    return true
  })
}

/**
 * Library home: goal composer, optional continue-learning card, and three
 * mutually exclusive categories:
 * - all: formal courses only
 * - drafts: unpublished, inactive course drafts only
 * - generating: active generation drafts only
 * Draft status polling is decoupled from the visible list (one observer while
 * active work exists, idle otherwise).
 */
export function Catalog(props: { snapshot: LibrarySnapshot; onOpenLesson: (key: string) => void; onOpenOutline: (draftId: string) => void; onOpenPreview: (draftId: string) => void }) {
  const t = useT()
  const store = useWorkspaceStore()
  const tab = useWorkspace(state => state.libraryTab)
  const courses = uniqueCourses(props.snapshot.courses)
  const warnings = props.snapshot.warnings
  const buckets = libraryDraftBuckets(props.snapshot.drafts)
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set())
  const [readingEntries, setReadingEntries] = useState<ReadingEntry[]>([])
  useDraftStatusPolling(props.snapshot)
  const activeKey = buckets.active.map(draft => draft.draftId).sort().join(',')
  const inactiveKey = buckets.inactive.map(draft => draft.draftId).sort().join(',')
  const previousBuckets = useRef({ activeKey, inactiveKey })
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({})

  // When a background poll moves the last active draft into drafts (or back),
  // follow it so the user does not lose sight of the card they were watching.
  useEffect(() => {
    const previous = previousBuckets.current
    if (previous.activeKey !== activeKey || previous.inactiveKey !== inactiveKey) {
      if (tab === 'generating' && activeKey === '' && inactiveKey !== previous.inactiveKey) {
        store.getState().setLibraryTab('drafts')
      } else if (tab === 'drafts' && inactiveKey === '' && activeKey !== previous.activeKey) {
        store.getState().setLibraryTab('generating')
      }
      previousBuckets.current = { activeKey, inactiveKey }
    }
  }, [activeKey, inactiveKey, tab, store])

  useEffect(() => {
    let cancelled = false
    void loadReadingEntries().then(entries => {
      if (!cancelled) setReadingEntries(entries)
    }).catch(() => {
      if (!cancelled) setReadingEntries([])
    })
    return () => { cancelled = true }
  }, [props.snapshot])

  const setTab = (next: LibraryTab) => store.getState().setLibraryTab(next)
  const tabs: Array<{ id: LibraryTab; key: string; count: number }> = [
    { id: 'all', key: 'library.tab.all', count: courses.length },
    { id: 'drafts', key: 'library.tab.drafts', count: buckets.inactive.length },
    { id: 'generating', key: 'library.tab.generating', count: buckets.active.length },
  ]
  const visibleDrafts = tab === 'drafts' ? buckets.inactive : tab === 'generating' ? buckets.active : []
  const onActionComplete = (draft: CourseDraftView) => {
    const current = store.getState().libraryTab
    if (draft.status === 'published') {
      store.getState().setLibraryTab('all')
      return
    }
    const active = isActivelyGeneratingDraft(draft)
    if (current === 'drafts' && active) store.getState().setLibraryTab('generating')
    else if (current === 'generating' && !active) store.getState().setLibraryTab('drafts')
  }
  const onTabKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>, index: number) => {
    let nextIndex: number | null = null
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % tabs.length
    else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + tabs.length) % tabs.length
    else if (event.key === 'Home') nextIndex = 0
    else if (event.key === 'End') nextIndex = tabs.length - 1
    if (nextIndex === null) return
    event.preventDefault()
    const next = tabs[nextIndex]
    if (next === undefined) return
    setTab(next.id)
    window.requestAnimationFrame(() => tabRefs.current[next.id]?.focus())
  }
  const toggleCourse = (courseId: string) => {
    setExpanded(previous => {
      const next = new Set(previous)
      if (next.has(courseId)) next.delete(courseId)
      else next.add(courseId)
      return next
    })
  }

  return (
    <main className="lr-overviewScroll" id={'lr-library-panel-' + tab}>
      <div className="lr-overview lr-libraryHome">
        <GoalComposer />
        <ContinueLearning snapshot={props.snapshot} entries={readingEntries} onOpenLesson={props.onOpenLesson} />

        <section className="lr-librarySection" aria-labelledby="lr-library-title">
          <div className="lr-libraryHead">
            <h2 id="lr-library-title" className="lr-sectionTitle">{t('library.libraryTitle')}</h2>
            <div className="lr-libraryTabs" role="tablist" aria-label={t('library.tabsLabel')}>
              {tabs.map((item, index) => (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  id={'lr-library-tab-' + item.id}
                  aria-controls={'lr-library-panel-' + item.id}
                  aria-selected={tab === item.id}
                  tabIndex={tab === item.id ? 0 : -1}
                  ref={node => { tabRefs.current[item.id] = node }}
                  className="lr-libraryTab"
                  onClick={() => setTab(item.id)}
                  onKeyDown={event => onTabKeyDown(event, index)}
                >
                  <span>{t(item.key)}</span>
                  <span className="lr-libraryTabCount">{item.count}</span>
                </button>
              ))}
            </div>
          </div>

          <LegacyImport />

          {warnings.length === 0 ? null : (
            <details className="lr-warnings">
              <summary>{t('catalog.warnings', { count: warnings.length })}</summary>
              <ul className="lr-warningList">
                {warnings.map((warning, index) => (
                  <li key={warning.courseId ?? 'library' + ':' + index}>
                    {warning.courseId === undefined ? '' : warning.courseId + ': '}{warning.message}
                  </li>
                ))}
              </ul>
            </details>
          )}

          {tab === 'all' ? (
            courses.length === 0 ? (
              <div className="lr-libraryEmpty">
                <div className="lr-stateTitle">{t('library.emptyTitle')}</div>
                <div className="lr-stateText">{t('library.emptyBody')}</div>
              </div>
            ) : (
              <div className="lr-libraryCourses">
                {courses.map((course, courseIndex) => {
                  const codeCount = course.lessons.reduce((total, item) => total + item.code.length, 0)
                  const describedBy = 'lr-course-' + course.id
                  const firstLesson = course.lessons[0]
                  const language = course.technicalContext?.language?.trim()
                  const entry = readingEntries.find(candidate => candidate.courseId === course.id)
                  const resume = resumeLessonForCourse(course, readingEntries)
                  const targetLesson = resume ?? firstLesson
                  const isExpanded = expanded.has(course.id)
                  const readLabel = entry === undefined ? t('library.neverRead') : relativeReadingTime(entry.readAt, t)
                  return (
                    <section key={course.id} className="lr-courseCard" aria-labelledby={describedBy}>
                      <div className="lr-courseCardHead">
                        <span className="lr-courseSeq">{String(courseIndex + 1).padStart(2, '0')}</span>
                        <button
                          type="button"
                          className="lr-courseMainBtn"
                          aria-label={t('library.openCourse', { title: course.title })}
                          disabled={targetLesson === undefined}
                          onClick={() => { if (targetLesson !== undefined) props.onOpenLesson(targetLesson.key) }}
                        >
                          <span id={describedBy} className="lr-courseCardTitle">{course.title}</span>
                          {course.goal === '' && course.summary === '' ? null : (
                            <span className="lr-courseCardGoal">{course.goal === '' ? course.summary : course.goal}</span>
                          )}
                        </button>
                        <div className="lr-courseCardMeta">
                          {language === undefined || language === '' ? null : (
                            <span className="lr-courseFileMeta lr-courseLanguage">{language}</span>
                          )}
                          <span className="lr-courseFileMeta">{t('catalog.lessonCount', { count: course.lessons.length })}</span>
                          {codeCount === 0 ? null : (
                            <span className="lr-courseFileMeta lr-courseCodeCount">{t('catalog.codeCount', { count: codeCount })}</span>
                          )}
                          <span className={`lr-courseReadMeta${entry === undefined ? ' is-unread' : ''}`}>{readLabel}</span>
                          <span className="lr-originBadge">{t(originKey(course))}</span>
                          <button
                            type="button"
                            className="lr-courseExpand"
                            aria-expanded={isExpanded}
                            aria-label={(isExpanded ? t('library.hideLessons') : t('library.showLessons')) + '：' + course.title}
                            onClick={() => toggleCourse(course.id)}
                          >
                            <span className="lr-courseExpandLabel">{isExpanded ? t('library.hideLessons') : t('library.showLessons')}</span>
                            <Icon name={isExpanded ? 'expand' : 'chevron'} size={14} />
                          </button>
                        </div>
                      </div>
                      {isExpanded ? (
                        <ul className="lr-courseList lr-lessonList">
                          {course.lessons.map(lesson => (
                            <li key={lesson.key} className="lr-courseItem">
                              <button
                                type="button"
                                className="lr-courseRow"
                                aria-label={t('catalog.open', { number: lesson.number, title: lesson.title })}
                                onClick={() => props.onOpenLesson(lesson.key)}
                              >
                                <span className="lr-courseListNum">{lesson.number}</span>
                                <span className="lr-courseListMain">
                                  <span className="lr-courseListTitle">{lesson.title}</span>
                                  {lesson.summary === '' ? null : <span className="lr-courseListSummary">{lesson.summary}</span>}
                                </span>
                                <span className="lr-courseMeta">
                                  <span className="lr-courseFileMeta">
                                    {lesson.code.length === 0 ? null : <Icon name="code" size={15} />}
                                    {lesson.code.length === 0
                                      ? t('catalog.notesOnly')
                                      : t('catalog.codeCount', { count: lesson.code.length })}
                                  </span>
                                  <span className="lr-courseArrow"><Icon name="chevron" size={16} /></span>
                                </span>
                              </button>
                            </li>
                          ))}
                        </ul>
                      ) : null}
                    </section>
                  )
                })}
              </div>
            )
          ) : null}

          {visibleDrafts.length > 0 ? (
            <AuthorDrafts
              snapshot={props.snapshot}
              drafts={visibleDrafts}
              onOpenLesson={props.onOpenLesson}
              onOpenOutline={props.onOpenOutline}
              onOpenPreview={props.onOpenPreview}
              onActionComplete={onActionComplete}
            />
          ) : null}

          {tab === 'drafts' && visibleDrafts.length === 0 ? (
            <div className="lr-libraryEmpty">
              <div className="lr-stateText">{t('library.noDrafts')}</div>
            </div>
          ) : null}
          {tab === 'generating' && visibleDrafts.length === 0 ? (
            <div className="lr-libraryEmpty">
              <div className="lr-stateText">{t('library.noGenerating')}</div>
            </div>
          ) : null}
        </section>
      </div>
    </main>
  )
}
