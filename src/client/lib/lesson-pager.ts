import type { LibraryLesson } from '@/shared/types'

export type LessonPagerLesson = Pick<LibraryLesson, 'key' | 'title' | 'number'>

export interface LessonPagerTargets<T extends LessonPagerLesson = LessonPagerLesson> {
  previous: T | null
  next: T | null
}

/**
 * Resolve the previous/next lesson strictly from the current course's lesson
 * array (the real course directory order). Missing directions are null and a
 * single-lesson course yields both null.
 */
export function resolveLessonPager<T extends LessonPagerLesson>(
  courseLessons: readonly T[],
  currentKey: string | null,
): LessonPagerTargets<T> {
  if (currentKey === null) return { previous: null, next: null }
  const index = courseLessons.findIndex(lesson => lesson.key === currentKey)
  if (index < 0) return { previous: null, next: null }
  return {
    previous: index > 0 ? courseLessons[index - 1]! : null,
    next: index < courseLessons.length - 1 ? courseLessons[index + 1]! : null,
  }
}
