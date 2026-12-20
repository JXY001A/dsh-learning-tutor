import { useT } from '@/client/i18n/context'
import { resolveLessonPager, type LessonPagerLesson } from '@/client/lib/lesson-pager'

interface LessonPagerProps {
  courseLessons: readonly LessonPagerLesson[]
  currentKey: string
  onOpenLesson: (key: string) => void
}

/** Inline previous/next lesson navigation inside the lesson article (same width as body). */
export function LessonPager(props: LessonPagerProps) {
  const t = useT()
  const { previous, next } = resolveLessonPager(props.courseLessons, props.currentKey)
  if (previous === null && next === null) return null
  return (
    <nav className="lr-lessonPager" aria-label={t('pager.label')} data-lr-lesson-pager="">
      {previous !== null ? (
        <button
          type="button"
          className="lr-pagerItem is-prev"
          aria-label={t('pager.previousAria', { title: previous.title })}
          title={previous.title}
          onClick={() => props.onOpenLesson(previous.key)}
        >
          <span className="lr-pagerDirection"><span aria-hidden="true">←</span>{t('pager.previous')}</span>
          <span className="lr-pagerTitle">{previous.title}</span>
        </button>
      ) : null}
      {next !== null ? (
        <button
          type="button"
          className="lr-pagerItem is-next"
          aria-label={t('pager.nextAria', { title: next.title })}
          title={next.title}
          onClick={() => props.onOpenLesson(next.key)}
        >
          <span className="lr-pagerDirection">{t('pager.next')}<span aria-hidden="true">→</span></span>
          <span className="lr-pagerTitle">{next.title}</span>
        </button>
      ) : null}
    </nav>
  )
}
