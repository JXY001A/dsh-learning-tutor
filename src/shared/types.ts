/** A reference file shown next to a lesson's notes. */
export interface LessonCodeFile {
  name: string
  content: string
}

/** One numbered lesson folder. */
export interface Lesson {
  id: string
  number: string
  title: string
  summary: string
  readme: string
  code: LessonCodeFile[]
}

/** One numbered folder that could not be read. */
export interface LessonWarning {
  id: string
  message: string
}

/** The read-only payload returned by the Host route. */
export interface LessonSnapshot {
  source: string
  fetchedAt: string
  lessons: Lesson[]
  warnings: LessonWarning[]
}
