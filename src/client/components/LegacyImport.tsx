import { useState } from 'react'
import { Icon } from '@/client/components/Icon'
import { useT } from '@/client/i18n/context'
import { importLegacy, loadLegacyPreview } from '@/client/lib/lessons'
import { useWorkspaceStore } from '@/client/store/context'
import type { LegacyPreview } from '@/shared/types'

type ImportPhase =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'unavailable' }
  | { kind: 'error'; message: string }
  | { kind: 'preview'; preview: LegacyPreview; importing: boolean; error: string | null }

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Minimal legacy import entry: a user gesture asks the Host for a preview,
 * then a second explicit confirmation copies the previewed course.
 */
export function LegacyImport() {
  const t = useT()
  const store = useWorkspaceStore()
  const [phase, setPhase] = useState<ImportPhase>({ kind: 'idle' })

  const openPreview = async () => {
    setPhase({ kind: 'loading' })
    try {
      const result = await loadLegacyPreview()
      if (!result.available) {
        setPhase({ kind: 'unavailable' })
        return
      }
      setPhase({ kind: 'preview', preview: result.preview, importing: false, error: null })
    } catch (error) {
      setPhase({ kind: 'error', message: messageOf(error) })
    }
  }

  const confirmImport = async () => {
    if (phase.kind !== 'preview' || phase.importing) return
    const preview = phase.preview
    setPhase({ kind: 'preview', preview, importing: true, error: null })
    try {
      const result = await importLegacy(preview.previewToken)
      store.getState().loadSuccess(result.library)
      store.getState().showNotice(t('import.success', { title: result.imported.title }), 'success')
      setPhase({ kind: 'idle' })
    } catch (error) {
      setPhase({ kind: 'preview', preview, importing: false, error: messageOf(error) })
    }
  }

  return (
    <div className="lr-import">
      {phase.kind === 'preview' ? (
        <section className="lr-importPanel" aria-label={t('import.title')}>
          <div className="lr-importHead">
            <div className="lr-importTitle">{t('import.title')}</div>
            <div className="lr-importCounts">
              {t('import.counts', { lessons: phase.preview.lessonCount, code: phase.preview.codeCount })}
            </div>
          </div>
          <p className="lr-importSource">{t('import.source', { source: phase.preview.source })}</p>
          {phase.preview.alreadyImported ? (
            <p className="lr-importExisting">{t('import.existing', { id: phase.preview.targetId })}</p>
          ) : null}
          <ol className="lr-importLessons">
            {phase.preview.lessons.map(lesson => (
              <li key={lesson.id} className="lr-importLesson">
                <span className="lr-importLessonNum">{lesson.number}</span>
                <span className="lr-importLessonTitle">{lesson.title}</span>
                <span className="lr-importLessonMeta">
                  {lesson.codeCount === 0 ? t('catalog.notesOnly') : t('catalog.codeCount', { count: lesson.codeCount })}
                </span>
              </li>
            ))}
          </ol>
          {phase.preview.warnings.length === 0 ? null : (
            <div className="lr-warnings" role="status">
              {t('import.warnings', { count: phase.preview.warnings.length })}
              {' '}
              {phase.preview.warnings.join(' / ')}
            </div>
          )}
          {phase.error === null ? null : (
            <div className="lr-importError" role="alert">{t('import.failed', { message: phase.error })}</div>
          )}
          <div className="lr-importActions">
            <button
              type="button"
              className="lr-primaryBtn"
              disabled={phase.importing}
              onClick={() => { void confirmImport() }}
            >
              {phase.importing
                ? t('import.importing')
                : phase.preview.alreadyImported ? t('import.confirmCopy') : t('import.confirm')}
            </button>
            <button
              type="button"
              className="lr-textBtn"
              disabled={phase.importing}
              onClick={() => setPhase({ kind: 'idle' })}
            >
              {t('import.cancel')}
            </button>
          </div>
        </section>
      ) : null}

      <div className="lr-importBar">
        <button
          type="button"
          className="lr-textBtn lr-importBtn"
          disabled={phase.kind === 'loading' || phase.kind === 'preview'}
          onClick={() => { void openPreview() }}
        >
          <Icon name="folder" size={15} />
          {t('import.action')}
        </button>
        {phase.kind === 'loading' ? <span className="lr-importHint" role="status">{t('import.loading')}</span> : null}
        {phase.kind === 'unavailable' ? <span className="lr-importHint" role="status">{t('import.notFound')}</span> : null}
        {phase.kind === 'error' ? (
          <span className="lr-importHint lr-importError" role="alert">
            {t('import.failed', { message: phase.message })}
          </span>
        ) : null}
      </div>
    </div>
  )
}