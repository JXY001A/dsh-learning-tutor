import { Icon } from '@/client/components/Icon'
import { useT } from '@/client/i18n/context'
import type { Lesson, LessonWarning } from '@/shared/types'

export function Catalog(props: {
  lessons: Lesson[]
  warnings: LessonWarning[]
  onOpenLesson: (id: string) => void
}) {
  const t = useT()
  return (
    <main className="lr-overviewScroll">
      <div className="lr-overview">
        <div className="lr-overviewHead">
          <div className="lr-overviewHeading">
            <h1 className="lr-overviewTitle">{t('tab.title')}</h1>
            <p className="lr-overviewIntro">{t('catalog.intro')}</p>
          </div>
          <span className="lr-overviewCount">{t('catalog.count', { count: props.lessons.length })}</span>
        </div>
        {props.warnings.length === 0 ? null : (
          <div className="lr-warnings">{t('catalog.warnings', { count: props.warnings.length })}</div>
        )}
        <ul className="lr-courseList">
          {props.lessons.map(item => (
            <li key={item.id} className="lr-courseItem">
              <button
                type="button"
                className="lr-courseRow"
                aria-label={t('catalog.open', { number: item.number, title: item.title })}
                onClick={() => props.onOpenLesson(item.id)}
              >
                <span className="lr-courseListNum">{item.number}</span>
                <span className="lr-courseListMain">
                  <span className="lr-courseListTitle">{item.title}</span>
                  {item.summary === '' ? null : <span className="lr-courseListSummary">{item.summary}</span>}
                </span>
                <span className="lr-courseMeta">
                  <span className="lr-courseFileMeta">
                    {item.code.length === 0 ? null : <Icon name="code" size={15} />}
                    {item.code.length === 0 ? t('catalog.notesOnly') : t('catalog.codeCount', { count: item.code.length })}
                  </span>
                  <span className="lr-courseArrow"><Icon name="chevron" size={16} /></span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </main>
  )
}
