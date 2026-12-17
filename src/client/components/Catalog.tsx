import { Icon } from '@/client/components/Icon'
import { AuthorDrafts } from '@/client/components/AuthorDrafts'
import { LegacyImport } from '@/client/components/LegacyImport'
import { useT } from '@/client/i18n/context'
import type { LibraryCourse, LibrarySnapshot } from '@/shared/types'

function originKey(course: LibraryCourse): string {
  switch (course.provenance?.origin) {
    case 'generated': return 'origin.generated'
    case 'legacy-import': return 'origin.legacy'
    case 'external-import': return 'origin.external'
    default: return 'origin.unknown'
  }
}

/**
 * Minimal library home: one card per course with its goal, origin and lessons.
 * Courses come from the validated unified library snapshot; the legacy import
 * entry stays a user gesture and reuses the same snapshot refresh path.
 */
export function Catalog(props: { snapshot: LibrarySnapshot; onOpenLesson: (key: string) => void }) {
  const t = useT()
  const courses = props.snapshot.courses
  const warnings = props.snapshot.warnings
  return (
    <main className="lr-overviewScroll">
      <div className="lr-overview">
        <div className="lr-overviewHead">
          <div className="lr-overviewHeading">
            <h1 className="lr-overviewTitle">{t('tab.title')}</h1>
            <p className="lr-overviewIntro">{t('catalog.intro')}</p>
          </div>
          <span className="lr-overviewCount">{t('catalog.courseCount', { count: courses.length })}</span>
        </div>
        <div className="lr-overviewSource">{t('catalog.source', { source: props.snapshot.source })}</div>
        <AuthorDrafts snapshot={props.snapshot} onOpenLesson={props.onOpenLesson} />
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
        {courses.length === 0 ? (
          <div className="lr-libraryEmpty">
            <div className="lr-stateTitle">{t('empty.title')}</div>
            <div className="lr-stateText">{t('empty.body')}</div>
          </div>
        ) : (
          <div className="lr-libraryCourses">
            {courses.map(course => {
              const codeCount = course.lessons.reduce((total, lesson) => total + lesson.code.length, 0)
              const describedBy = 'lr-course-' + course.id
              return (
                <section key={course.id} className="lr-courseCard" aria-labelledby={describedBy}>
                  <header className="lr-courseCardHead">
                    <div className="lr-courseCardHeading">
                      <h2 id={describedBy} className="lr-courseCardTitle">{course.title}</h2>
                      {course.goal === '' && course.summary === '' ? null : (
                        <p className="lr-courseCardGoal">{course.goal === '' ? course.summary : course.goal}</p>
                      )}
                    </div>
                    <div className="lr-courseCardMeta">
                      <span className="lr-courseFileMeta">{t('catalog.lessonCount', { count: course.lessons.length })}</span>
                      <span className="lr-courseFileMeta">
                        {codeCount === 0 ? t('catalog.notesOnly') : t('catalog.codeCount', { count: codeCount })}
                      </span>
                      <span className="lr-originBadge">{t(originKey(course))}</span>
                    </div>
                  </header>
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
                </section>
              )
            })}
          </div>
        )}
      </div>
    </main>
  )
}
