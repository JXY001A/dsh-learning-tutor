/** Identifiers shared by the Host and Client faces of the bundle. */
export const PACKAGE_NAME = 'dsh-learning-tutor'

/** Client locale namespace used by the Cordis locale service. */
export const LOCALE_NAMESPACE = 'lessonTutor'

/** Authenticated, same-origin route that serves the read-only lesson snapshot. */
export const LESSONS_ROUTE = '/dsh-learning-tutor/lessons.json'

/** Key for the left-sidebar entry and its full-width `main` slot. */
export const SIDEBAR_ENTRY_ID = 'lesson-reader'

/** Right-sidebar tab type owned by this plugin. */
export const TAB_KIND = `${PACKAGE_NAME}:lesson-reader`

/** Visible marker prepended to messages authored by the tutor workspace. */
export const TUTOR_MARKER = '【学习教程助教】'
