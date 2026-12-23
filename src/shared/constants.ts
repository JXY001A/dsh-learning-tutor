/** Identifiers shared by the Host and Client faces of the bundle. */
export const PACKAGE_NAME = 'dsh-learning-tutor'

/** Client locale namespace used by the Cordis locale service. */
export const LOCALE_NAMESPACE = 'lessonTutor'

/** Authenticated, same-origin route that serves the unified library snapshot. */
export const LIBRARY_ROUTE = '/dsh-learning-tutor/library.json'

/** Lightweight content-version route used by on-demand polling. */
export const LIBRARY_VERSION_ROUTE = '/dsh-learning-tutor/library/version'

/** Authenticated GET route listing and searching the profile's personal notes. */
export const NOTES_ROUTE = '/dsh-learning-tutor/notes.json'

/** Authenticated POST route for owner-only personal note create/update/delete actions. */
export const NOTES_MUTATE_ROUTE = '/dsh-learning-tutor/notes'

/** Authenticated preview of the legacy numbered desktop course directory. */
export const IMPORT_PREVIEW_ROUTE = '/dsh-learning-tutor/import/preview'

/** Authenticated POST endpoint that copies the previewed legacy course into the library. */
export const IMPORT_ROUTE = '/dsh-learning-tutor/import'

/** Authenticated POST endpoints for owner-only M1 course draft decisions. */
export const AUTHOR_START_ROUTE = '/dsh-learning-tutor/author/start'
export const AUTHOR_CONFIRM_ROUTE = '/dsh-learning-tutor/author/confirm'
export const AUTHOR_CONTINUE_ROUTE = '/dsh-learning-tutor/author/continue'
/** Lightweight status read used only while first-lesson generation is active. */
export const AUTHOR_STATUS_ROUTE = '/dsh-learning-tutor/author/status'
/** Draft-only snapshot fetched after a lightweight status change. */
export const AUTHOR_DRAFTS_ROUTE = '/dsh-learning-tutor/author/drafts'
/** Owner-only action: create a new course-author session from the persisted draft. */
export const AUTHOR_REBIND_ROUTE = '/dsh-learning-tutor/author/rebind'
/** Owner-only action: generate the remaining lessons after the first-lesson preview. */
export const AUTHOR_GENERATE_ROUTE = '/dsh-learning-tutor/author/generate-remaining'
export const AUTHOR_REGENERATE_FIRST_ROUTE = '/dsh-learning-tutor/author/regenerate-first-lesson'
/** Owner-only action: strictly revalidate the full draft and save it into courses/. */
export const AUTHOR_PUBLISH_ROUTE = '/dsh-learning-tutor/author/publish'
/** Owner-only actions for natural-language style feedback and stopping an active run. */
export const AUTHOR_STYLE_ROUTE = '/dsh-learning-tutor/author/style'
export const AUTHOR_STOP_ROUTE = '/dsh-learning-tutor/author/stop'
/** Authenticated same-origin build/protocol diagnostics (read-only, no course contents). */
export const DIAGNOSTICS_ROUTE = '/dsh-learning-tutor/diagnostics'
/** Authenticated same-origin prefix for the bundled browser Python runtime assets. */
export const RUNTIME_ROUTE = '/dsh-learning-tutor/runtime'
export const PLUGIN_VERSION = '0.2.0'

/** DSH-native authoring identities; the preset id is the session-visible value. */
export const COURSE_AUTHOR_SKILL_NAME = 'course-author'
export const COURSE_AUTHOR_PRESET_ID = 'course-author'
/** Dedicated per-course learning assistant preset; never used for authoring. */
export const LEARNING_TUTOR_PRESET_ID = 'learning-tutor'
export const COURSE_AUTHOR_PROMPT_VERSION = 'course-author-m1.3-v4'

/** Legacy alias kept for callers that still name the snapshot route. */
export const LESSONS_ROUTE = LIBRARY_ROUTE

/** Key for the left-sidebar entry and its full-width `main` slot. */
export const SIDEBAR_ENTRY_ID = 'lesson-reader'

/** Right-sidebar tab type owned by this plugin. */
export const TAB_KIND = `${PACKAGE_NAME}:lesson-reader`

/** Visible marker prepended to messages authored by the tutor workspace. */
export const TUTOR_MARKER = '【学习教程助教】'
