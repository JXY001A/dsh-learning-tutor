import { useEffect, useState } from 'react'
import { Icon } from '@/client/components/Icon'
import { useT } from '@/client/i18n/context'
import { loadReadingEntries, type ReadingEntry } from '@/client/lib/reading-record'
import type { LibraryCourse, LibraryLesson, LibrarySnapshot } from '@/shared/types'
import type { Translate } from '@/client/types'

export function relativeReadingTime(iso: string, t: Translate): string {
  const parsed = Date.parse(iso)
  if (Number.isNaN(parsed)) return ''
  const minutes = Math.max(0, Math.floor((Date.now() - parsed) / 60_000))
  if (minutes < 1) return t('library.readAgo.justNow')
  if (minutes < 60) return t('library.readAgo.minutes', { count: minutes })
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return t('library.readAgo.hours', { count: hours })
  return t('library.readAgo.days', { count: Math.floor(hours / 24) })
}

/** True when the course lesson title already starts with its own "第 N 课" label. */
export function titleHasLessonNumber(title: string, number: string): boolean {
  const numeric = Number.parseInt(number, 10)
  if (!Number.isFinite(numeric)) return false
  return new RegExp(`^\\s*第\\s*0*${numeric}\\s*课(?:\\s|[｜|·:：\\-—])`).test(title)
}

/** Format "第 N 课 · title · time" without repeating a number already present in the title. */
export function lessonMetaLine(number: string, title: string, time: string, t: Translate): string {
  if (titleHasLessonNumber(title, number)) {
    return time === '' ? title : t('library.lessonMetaNoNumber', { title, time })
  }
  return time === ''
    ? t('library.lessonMetaTitle', { number, title })
    : t('library.continueMeta', { number, title, time })
}

export function resumeLessonForCourse(course: LibraryCourse, entries: ReadingEntry[]): LibraryLesson | undefined {
  const entry = entries.find(candidate => candidate.courseId === course.id)
  if (entry === undefined) return undefined
  return course.lessons.find(lesson => lesson.key === entry.lessonKey || lesson.id === entry.lessonId)
}

interface ContinueTarget {
  course: LibraryCourse
  lesson: LibraryLesson
  readAt: string
}

/** Continue-learning card backed only by a real, still-valid reading record. */
export function ContinueLearning(props: { snapshot: LibrarySnapshot; onOpenLesson: (key: string) => void; entries?: ReadingEntry[] }) {
  const t = useT()
  const [loaded, setLoaded] = useState<ReadingEntry[]>([])
  const provided = props.entries !== undefined

  useEffect(() => {
    if (provided) return undefined
    let cancelled = false
    void loadReadingEntries().then(entries => {
      if (!cancelled) setLoaded(entries)
    }).catch(() => {
      if (!cancelled) setLoaded([])
    })
    return () => { cancelled = true }
  }, [provided, props.snapshot])

  const entries = provided ? (props.entries ?? []) : loaded
  let target: ContinueTarget | null = null
  for (const entry of entries) {
    const course = props.snapshot.courses.find(candidate => candidate.id === entry.courseId)
    if (course === undefined) continue
    const lesson = course.lessons.find(candidate => candidate.key === entry.lessonKey || candidate.id === entry.lessonId)
    if (lesson === undefined) continue
    target = { course, lesson, readAt: entry.readAt }
    break
  }

  if (target === null) return null
  const time = relativeReadingTime(target.readAt, t)
  const meta = lessonMetaLine(target.lesson.number, target.lesson.title, time, t)
  return (
    <section className="lr-continue" aria-labelledby="lr-continue-title">
      <h2 id="lr-continue-title" className="lr-sectionTitle">{t('library.continueTitle')}</h2>
      <button
        type="button"
        className="lr-continueCard"
        aria-label={t('library.continueOpen', { title: target.course.title })}
        onClick={() => props.onOpenLesson(target.lesson.key)}
      >
        <span className="lr-continueIcon"><Icon name="book" size={20} /></span>
        <span className="lr-continueMain">
          <span className="lr-continueCourse">{target.course.title}</span>
          <span className="lr-continueMeta">{meta}</span>
        </span>
        <span className="lr-continueAction">
          <span>{t('library.continueAction')}</span>
          <Icon name="chevron" size={15} />
        </span>
      </button>
    </section>
  )
}
