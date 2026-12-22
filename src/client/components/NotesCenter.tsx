import * as Dialog from '@radix-ui/react-dialog'
import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { Icon } from '@/client/components/Icon'
import { useT } from '@/client/i18n/context'
import { ApiRequestError } from '@/client/lib/lessons'
import { createNote, deleteNote, loadNotes, noteMatchesQuery, updateNote } from '@/client/lib/notes'
import { cx } from '@/client/lib/cx'
import type { NoteCreateInput } from '@/shared/types'
import type { PersonalNote } from '@/shared/types'

export interface NotesContext {
  courseId: string
  courseTitle: string
  lessonId: string
  lessonTitle: string
}

type LoadPhase =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready' }

type DiscardAction =
  | { kind: 'select'; note: PersonalNote }
  | { kind: 'new' }
  | { kind: 'close' }
  | null

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function excerptOf(note: PersonalNote): string {
  const text = (note.body.trim() !== '' ? note.body : note.source?.quote ?? '').replace(/\s+/g, ' ').trim()
  const chars = Array.from(text)
  return chars.length > 120 ? chars.slice(0, 120).join('') + '…' : text
}

/**
 * Independent notes center: list, search, create, edit and delete personal
 * notes persisted by the Host. When opened from a lesson it offers optional
 * association for newly created notes; captured excerpts render read-only.
 */
export function NotesCenter({ context, onClose }: { context: NotesContext | null; onClose: () => void }) {
  const t = useT()
  const [phase, setPhase] = useState<LoadPhase>({ status: 'loading' })
  const [reloadTick, setReloadTick] = useState(0)
  const [notes, setNotes] = useState<PersonalNote[]>([])
  const [warnings, setWarnings] = useState<string[]>([])
  const [query, setQuery] = useState('')
  const [activeId, setActiveId] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [linkContext, setLinkContext] = useState(context !== null)
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [statusMessage, setStatusMessage] = useState('')
  const [pendingDiscard, setPendingDiscard] = useState<DiscardAction>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const initialFocusRef = useRef(false)
  const [returnFocusTarget] = useState<HTMLElement | null>(() => {
    if (typeof document === 'undefined') return null
    const active = document.activeElement
    return active instanceof HTMLElement && active !== document.body ? active : null
  })

  const seedNote = (note: PersonalNote) => {
    setCreating(false)
    setActiveId(note.id)
    setTitle(note.title)
    setBody(note.body)
    setLinkContext(context !== null)
    setConfirmDelete(false)
    setStatusMessage('')
    setError(null)
  }

  useEffect(() => {
    const controller = new AbortController()
    setPhase({ status: 'loading' })
    loadNotes(controller.signal).then(snapshot => {
      setNotes(snapshot.notes)
      setWarnings(snapshot.warnings)
      setPhase({ status: 'ready' })
      const first = snapshot.notes[0]
      if (first !== undefined) {
        setCreating(false)
        setActiveId(first.id)
        setTitle(first.title)
        setBody(first.body)
      } else {
        setCreating(false)
        setActiveId(null)
        setTitle('')
        setBody('')
      }
      setConfirmDelete(false)
      setError(null)
      setStatusMessage('')
    }, (reason: unknown) => {
      if (reason instanceof Error && reason.name === 'AbortError') return
      setPhase({ status: 'error', message: messageOf(reason) })
    })
    return () => controller.abort()
  }, [reloadTick])

  useEffect(() => {
    if (phase.status !== 'ready' || initialFocusRef.current) return
    initialFocusRef.current = true
    searchRef.current?.focus()
  }, [phase.status])

  const activeNote = creating ? null : (notes.find(note => note.id === activeId) ?? null)
  const filteredNotes = notes.filter(note => noteMatchesQuery(note, query))
  const trimmedTitle = title.trim()
  const dirty = creating
    ? (title.trim() !== '' || body !== '')
    : activeNote !== null && (title !== activeNote.title || body !== activeNote.body)
  const canSave = !saving && trimmedTitle !== '' && (creating || dirty)

  const associationLabel = (note: PersonalNote): string => {
    const course = note.courseTitle?.trim() || note.courseId || ''
    const lesson = note.lessonTitle?.trim() || note.lessonId || ''
    if (course !== '' && lesson !== '') return t('notes.association', { course, lesson })
    if (course !== '') return t('notes.associationCourse', { course })
    return ''
  }

  const contextLabel = (): string => {
    if (context === null) return ''
    return t('notes.linkContext', {
      course: context.courseTitle.trim() === '' ? context.courseId : context.courseTitle,
      lesson: context.lessonTitle.trim() === '' ? context.lessonId : context.lessonTitle,
    })
  }

  const startNew = () => {
    setCreating(true)
    setActiveId(null)
    setTitle('')
    setBody('')
    setLinkContext(context !== null)
    setConfirmDelete(false)
    setError(null)
    setStatusMessage('')
  }

  const performDiscardAction = (action: NonNullable<DiscardAction>) => {
    if (action.kind === 'select') seedNote(action.note)
    else if (action.kind === 'new') startNew()
    else onClose()
  }

  const requestDiscardAction = (action: NonNullable<DiscardAction>) => {
    if (dirty) {
      setPendingDiscard(action)
      return
    }
    performDiscardAction(action)
  }

  const confirmDiscard = () => {
    const action = pendingDiscard
    setPendingDiscard(null)
    if (action !== null) performDiscardAction(action)
  }

  useEffect(() => {
    if (!dirty) return undefined
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [dirty])

  const save = async () => {
    if (!canSave) return
    setSaving(true)
    setError(null)
    setStatusMessage('')
    try {
      if (creating) {
        const input: NoteCreateInput = { title: trimmedTitle, body }
        if (context !== null && linkContext) {
          input.courseId = context.courseId
          input.lessonId = context.lessonId
          if (context.courseTitle.trim() !== '') input.courseTitle = context.courseTitle.trim()
          if (context.lessonTitle.trim() !== '') input.lessonTitle = context.lessonTitle.trim()
        }
        const saved = await createNote(input)
        setNotes(current => [saved, ...current.filter(note => note.id !== saved.id)])
        setCreating(false)
        setActiveId(saved.id)
        setTitle(saved.title)
        setBody(saved.body)
        setStatusMessage(t('notes.saved'))
      } else if (activeNote !== null) {
        const saved = await updateNote(activeNote.id, activeNote.revision, { title: trimmedTitle, body })
        setNotes(current => [saved, ...current.filter(note => note.id !== saved.id)])
        setActiveId(saved.id)
        setTitle(saved.title)
        setBody(saved.body)
        setStatusMessage(t('notes.saved'))
      }
    } catch (reason) {
      if (reason instanceof ApiRequestError && (reason.status === 409 || reason.code === 'revision-conflict')) {
        setError(t('notes.conflict'))
      } else {
        setError(t('notes.saveFailed', { message: messageOf(reason) }))
      }
    } finally {
      setSaving(false)
    }
  }

  const remove = async () => {
    if (activeNote === null || deleting) return
    setDeleting(true)
    setError(null)
    try {
      await deleteNote(activeNote.id, activeNote.revision)
      const remaining = notes.filter(note => note.id !== activeNote.id)
      setNotes(remaining)
      setConfirmDelete(false)
      setStatusMessage('')
      const next = remaining.find(note => noteMatchesQuery(note, query)) ?? remaining[0]
      if (next !== undefined) {
        seedNote(next)
      } else {
        setActiveId(null)
        setTitle('')
        setBody('')
        setCreating(false)
      }
    } catch (reason) {
      setConfirmDelete(false)
      setError(t('notes.deleteFailed', { message: messageOf(reason) }))
    } finally {
      setDeleting(false)
    }
  }

  const onTitleChange = (event: ChangeEvent<HTMLInputElement>) => {
    setTitle(event.target.value)
    setStatusMessage('')
  }
  const onBodyChange = (event: ChangeEvent<HTMLTextAreaElement>) => {
    setBody(event.target.value)
    setStatusMessage('')
  }

  const source = activeNote?.source
  const sourceMeta = source === undefined
    ? ''
    : [
        t(source.sourceType === 'code' ? 'notes.sourceTypeCode' : 'notes.sourceTypeReadme'),
        source.fileName ?? '',
        source.heading ?? '',
        source.lineStart !== null && source.lineStart !== undefined
          ? 'L' + source.lineStart + (source.lineEnd !== null && source.lineEnd !== undefined && source.lineEnd !== source.lineStart ? '–' + source.lineEnd : '')
          : '',
      ].filter(part => part !== '').join(' · ')

  const editorFields = (
    <>
      <div className="lr-notesFieldGroup">
        <label htmlFor="lr-notes-title-input">{t('notes.titleLabel')}</label>
        <input
          id="lr-notes-title-input"
          type="text"
          value={title}
          maxLength={200}
          placeholder={t('notes.titlePlaceholder')}
          onChange={onTitleChange}
        />
      </div>
      <div className="lr-notesFieldGroup lr-notesBodyField">
        <label htmlFor="lr-notes-body-input">{t('notes.bodyLabel')}</label>
        <textarea
          id="lr-notes-body-input"
          value={body}
          maxLength={20000}
          rows={12}
          placeholder={t('notes.bodyPlaceholder')}
          onChange={onBodyChange}
        />
      </div>
    </>
  )

  const editorFooter = (
    <div className="lr-notesEditorFoot">
      <div className="lr-notesFeedback">
        <span role="status">{saving ? t('notes.saving') : statusMessage}</span>
        {error === null ? null : <span className="lr-notesError" role="alert">{error}</span>}
        {trimmedTitle === '' && (creating ? (title !== '' || body !== '') : dirty) ? <span className="lr-notesHint">{t('notes.titleRequired')}</span> : null}
      </div>
      <div className="lr-notesActions">
        {confirmDelete && activeNote !== null ? (
          <>
            <span className="lr-notesConfirmText">{t('notes.deleteConfirm')}</span>
            <button type="button" className="lr-secondaryBtn" onClick={() => setConfirmDelete(false)} disabled={deleting}>
              {t('notes.cancel')}
            </button>
            <button type="button" className="lr-notesDangerBtn" onClick={() => { void remove() }} disabled={deleting}>
              {t('notes.deleteConfirmAction')}
            </button>
          </>
        ) : (
          <>
            {activeNote !== null ? (
              <button type="button" className="lr-notesDangerGhost" onClick={() => setConfirmDelete(true)} disabled={saving || deleting}>
                {t('notes.delete')}
              </button>
            ) : null}
            <button type="button" className="lr-primaryBtn" onClick={() => { void save() }} disabled={!canSave}>
              {t('notes.save')}
            </button>
          </>
        )}
      </div>
    </div>
  )

  return (
    <>
      <Dialog.Root open onOpenChange={next => { if (!next) requestDiscardAction({ kind: 'close' }) }}>
        <Dialog.Content
          className="lr-notesOverlay"
          aria-describedby={undefined}
          data-notes-center=""
          onCloseAutoFocus={event => {
            if (returnFocusTarget !== null && returnFocusTarget.isConnected) {
              event.preventDefault()
              returnFocusTarget.focus()
            }
          }}
        >
      <header className="lr-notesHeader">
        <div className="lr-notesHeaderLeft">
          <button type="button" className="lr-iconBtn" aria-label={t('notes.close')} title={t('notes.close')} onClick={() => requestDiscardAction({ kind: 'close' })}>
            <Icon name="back" size={18} />
          </button>
          <span className="lr-notesHeaderMark"><Icon name="note" size={18} /></span>
          <Dialog.Title asChild>
            <h1 className="lr-notesTitle">{t('notes.title')}</h1>
          </Dialog.Title>
          {phase.status === 'ready' ? <span className="lr-notesCount">{t('notes.count', { count: filteredNotes.length })}</span> : null}
        </div>
        <button type="button" className="lr-primaryBtn lr-notesNewBtn" onClick={() => requestDiscardAction({ kind: 'new' })}>
          <Icon name="noteAdd" size={16} />
          <span>{t('notes.new')}</span>
        </button>
      </header>

      {phase.status === 'loading' ? (
        <div className="lr-notesState" role="status">{t('notes.loading')}</div>
      ) : phase.status === 'error' ? (
        <div className="lr-notesState" role="alert">
          <p className="lr-notesStateText">{t('notes.loadFailed', { message: phase.message })}</p>
          <button type="button" className="lr-secondaryBtn" onClick={() => setReloadTick(value => value + 1)}>
            {t('notes.retry')}
          </button>
        </div>
      ) : (
        <div className="lr-notesBody">
          <aside className="lr-notesSidebar" aria-label={t('notes.title')}>
            <div className="lr-notesSearch">
              <Icon name="search" size={16} />
              <input
                ref={searchRef}
                id="lr-notes-search-input"
                type="search"
                aria-label={t('notes.searchLabel')}
                placeholder={t('notes.searchPlaceholder')}
                value={query}
                onChange={event => setQuery(event.target.value)}
              />
            </div>
            {warnings.length === 0 ? null : (
              <div className="lr-notesWarnings" role="status">{t('notes.warnings', { count: warnings.length })}</div>
            )}
            {filteredNotes.length > 0 ? (
              <ul className="lr-notesList">
                {filteredNotes.map(note => {
                  const excerpt = excerptOf(note)
                  const associated = associationLabel(note)
                  return (
                    <li key={note.id}>
                      <button
                        type="button"
                        className={cx('lr-notesItem', !creating && activeId === note.id && 'is-active')}
                        aria-current={!creating && activeId === note.id ? 'true' : undefined}
                        onClick={() => requestDiscardAction({ kind: 'select', note })}
                      >
                        <span className="lr-notesItemTitle">{note.title}</span>
                        {excerpt === '' ? null : <span className="lr-notesItemSnippet">{excerpt}</span>}
                        <span className="lr-notesItemMeta">
                          {associated !== '' ? associated : t('notes.updated', { date: note.updatedAt.slice(0, 10) })}
                        </span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            ) : notes.length === 0 ? (
              <div className="lr-notesListEmpty">
                <div className="lr-notesListEmptyTitle">{t('notes.emptyTitle')}</div>
                <p>{t('notes.emptyBody')}</p>
              </div>
            ) : (
              <div className="lr-notesListEmpty">
                <div className="lr-notesListEmptyTitle">{t('notes.noResults')}</div>
                <p>{t('notes.noResultsHint')}</p>
              </div>
            )}
          </aside>

          <main className="lr-notesEditor">
            {creating ? (
              <section className="lr-notesPane" aria-label={t('notes.newTitle')}>
                <div className="lr-notesPaneHead">
                  <h2>{t('notes.newTitle')}</h2>
                  {context === null ? null : (
                    <label className="lr-notesLinkContext">
                      <input
                        type="checkbox"
                        checked={linkContext}
                        onChange={event => setLinkContext(event.target.checked)}
                      />
                      <span>{contextLabel()}</span>
                    </label>
                  )}
                </div>
                {editorFields}
                {editorFooter}
              </section>
            ) : activeNote !== null ? (
              <section className="lr-notesPane" aria-label={activeNote.title}>
                <div className="lr-notesPaneHead">
                  <h2>{activeNote.title}</h2>
                  <span className="lr-notesUpdated">{t('notes.updated', { date: activeNote.updatedAt.slice(0, 10) })}</span>
                </div>
                {associationLabel(activeNote) === '' ? null : (
                  <div className="lr-notesAssociation">{associationLabel(activeNote)}</div>
                )}
                {source === undefined ? null : (
                  <figure className="lr-notesSource">
                    <figcaption>
                      <span>{t('notes.sourceLabel')}</span>
                      {sourceMeta === '' ? null : <small>{sourceMeta}</small>}
                    </figcaption>
                    <blockquote>{source.quote}</blockquote>
                  </figure>
                )}
                {editorFields}
                {editorFooter}
              </section>
            ) : (
              <div className="lr-notesState">
                <div className="lr-notesStateTitle">{t('notes.selectTitle')}</div>
                <p className="lr-notesStateText">{t('notes.selectBody')}</p>
              </div>
            )}
          </main>
        </div>
        )}
        </Dialog.Content>
      </Dialog.Root>
      <Dialog.Root open={pendingDiscard !== null} onOpenChange={next => { if (!next) setPendingDiscard(null) }}>
        <Dialog.Portal>
          <Dialog.Overlay className="lr-portal lr-notesDiscardOverlay" />
          <Dialog.Content className="lr-portal lr-notesDiscardDialog" aria-describedby="lr-notes-discard-desc">
            <Dialog.Title className="lr-notesDiscardTitle">{t('notes.discardTitle')}</Dialog.Title>
            <Dialog.Description id="lr-notes-discard-desc" className="lr-notesDiscardBody">
              {t('notes.discardBody')}
            </Dialog.Description>
            <div className="lr-notesDiscardActions">
              <Dialog.Close asChild>
                <button type="button" className="lr-secondaryBtn">{t('notes.discardStay')}</button>
              </Dialog.Close>
              <button type="button" className="lr-notesDangerBtn" onClick={confirmDiscard}>{t('notes.discardConfirm')}</button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  )
}
