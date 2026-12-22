/**
 * Mirror an annotation's supplementary Q&A into the existing personal-notes
 * Host API. Local annotation content is written first and never discarded when
 * this sync fails; callers surface the failure explicitly and offer a retry.
 */
import { ApiRequestError } from '@/client/lib/lessons'
import { createNote, updateNote } from '@/client/lib/notes'
import { annotationPersonalNoteContent, type ReadingNote } from '@/client/lib/annotation'
import type { LibraryLesson } from '@/shared/types'

export interface AnnotationSyncOutcome {
  status: 'synced' | 'failed'
  personalNote?: { noteId: string; revision: number }
  error?: string
  /** The linked Host note no longer exists (HTTP 404); the next retry creates a new one. */
  missing?: boolean
}

const queues = new Map<string, Promise<unknown>>()

/** Serialize syncs per annotation so revision checks cannot race within one window. */
export function enqueueAnnotationSync<T>(key: string, task: () => Promise<T>): Promise<T> {
  const previous = queues.get(key) ?? Promise.resolve()
  const run = previous.then(task, task)
  const settled = run.then(() => undefined, () => undefined)
  queues.set(key, settled)
  void settled.then(() => {
    if (queues.get(key) === settled) queues.delete(key)
  })
  return run
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function isNotFound(error: unknown): boolean {
  return error instanceof ApiRequestError && (error.status === 404 || error.code === 'note-not-found')
}

export async function syncAnnotationPersonalNote(
  lesson: LibraryLesson,
  note: ReadingNote,
  courseTitle?: string,
): Promise<AnnotationSyncOutcome> {
  const content = annotationPersonalNoteContent(lesson, note)
  const payload = {
    title: content.title,
    body: content.body,
    courseId: content.courseId,
    lessonId: content.lessonId,
    ...(content.lessonTitle.trim() === '' ? {} : { lessonTitle: content.lessonTitle.trim() }),
    ...(courseTitle !== undefined && courseTitle.trim() !== '' ? { courseTitle: courseTitle.trim() } : {}),
    ...(content.source === undefined ? {} : { source: content.source }),
  }
  const linked = note.personalNote
  if (linked !== undefined && linked.missing !== true) {
    try {
      const saved = await updateNote(linked.noteId, linked.revision, payload)
      return { status: 'synced', personalNote: { noteId: saved.id, revision: saved.revision } }
    } catch (error) {
      if (isNotFound(error)) return { status: 'failed', missing: true, error: messageOf(error) }
      return { status: 'failed', error: messageOf(error) }
    }
  }
  try {
    const saved = await createNote(payload)
    return { status: 'synced', personalNote: { noteId: saved.id, revision: saved.revision } }
  } catch (error) {
    return { status: 'failed', error: messageOf(error) }
  }
}

/** Short, explicit user-facing failure text. Never claims success. */
export function annotationSyncFailureMessage(error: string | undefined): string {
  const detail = (error ?? '').trim() || '个人笔记接口不可用'
  return `补充问答已保留在标注中，但同步到个人笔记失败：${detail}。内容未丢失，可重试同步。`
}
