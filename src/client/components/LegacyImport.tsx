import * as Dialog from '@radix-ui/react-dialog'
import { useEffect, useState } from 'react'
import { Icon } from '@/client/components/Icon'
import { IconButton } from '@/client/components/IconButton'
import { useT } from '@/client/i18n/context'
import { ApiRequestError, importLegacy, loadLegacyPreview } from '@/client/lib/lessons'
import { useWorkspace, useWorkspaceStore } from '@/client/store/context'
import type { LegacyPreview } from '@/shared/types'

type ImportPhase =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'unavailable' }
  | { kind: 'error'; message: string }
  | { kind: 'preview'; preview: LegacyPreview; importing: boolean; error: string | null; stale: boolean }

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function isStaleError(error: unknown): boolean {
  return error instanceof ApiRequestError && (error.status === 409 || error.code === 'preview-stale')
}

/**
 * Legacy import entry: the Host previews a copy, then a second explicit owner
 * gesture confirms. The preview token is single-use; a stale preview must be
 * refreshed before the old confirmation can be used again.
 */
export function LegacyImport() {
  const t = useT()
  const store = useWorkspaceStore()
  const importOpen = useWorkspace(state => state.importOpen)
  const [phase, setPhase] = useState<ImportPhase>({ kind: 'idle' })

  const close = () => {
    setPhase({ kind: 'idle' })
    store.getState().closeImport()
  }

  const openPreview = async () => {
    setPhase({ kind: 'loading' })
    try {
      const result = await loadLegacyPreview()
      if (!result.available) {
        setPhase({ kind: 'unavailable' })
        return
      }
      setPhase({ kind: 'preview', preview: result.preview, importing: false, error: null, stale: false })
    } catch (error) {
      setPhase({ kind: 'error', message: messageOf(error) })
    }
  }

  useEffect(() => {
    if (!importOpen) return
    if (phase.kind === 'idle') void openPreview()
    // openPreview is recreated per render; only the open gesture should trigger it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [importOpen])

  const confirmImport = async () => {
    if (phase.kind !== 'preview' || phase.importing || phase.stale) return
    const preview = phase.preview
    setPhase({ kind: 'preview', preview, importing: true, error: null, stale: false })
    try {
      const result = await importLegacy(preview.previewToken)
      store.getState().loadSuccess(result.library)
      store.getState().showNotice(t('import.success', { title: result.imported.title }), 'success')
      close()
    } catch (error) {
      if (isStaleError(error)) {
        setPhase({ kind: 'preview', preview, importing: false, error: null, stale: true })
        return
      }
      setPhase({ kind: 'preview', preview, importing: false, error: messageOf(error), stale: false })
    }
  }

  const open = phase.kind !== 'idle'
  return (
    <Dialog.Root open={open} onOpenChange={next => { if (!next) close() }}>
      <Dialog.Portal>
        <Dialog.Overlay className="lr-portal lr-importOverlay" />
        <Dialog.Content className="lr-portal lr-importDialog" aria-describedby="lr-import-desc">
          <div className="lr-importDialogHead">
            <div className="lr-importDialogHeading">
              <span className="lr-importDialogMark"><Icon name="folder" size={18} /></span>
              <div>
                <Dialog.Title className="lr-importTitle">
                  {phase.kind === 'preview' ? t('import.title') : t('import.action')}
                </Dialog.Title>
                <Dialog.Description id="lr-import-desc" className="lr-importDescription">
                  {t('import.modalDescription')}
                </Dialog.Description>
              </div>
            </div>
            <Dialog.Close asChild>
              <IconButton icon="close" label={t('import.close')} tooltip={false} />
            </Dialog.Close>
          </div>

          {phase.kind === 'loading' ? (
            <div className="lr-importDialogBody"><p className="lr-importHint" role="status">{t('import.loading')}</p></div>
          ) : null}

          {phase.kind === 'unavailable' ? (
            <div className="lr-importDialogBody">
              <p className="lr-importHint" role="status">{t('import.notFound')}</p>
              <div className="lr-importActions">
                <button type="button" className="lr-secondaryBtn" onClick={close}>{t('import.cancel')}</button>
              </div>
            </div>
          ) : null}

          {phase.kind === 'error' ? (
            <div className="lr-importDialogBody">
              <p className="lr-importError" role="alert">{t('import.failed', { message: phase.message })}</p>
              <div className="lr-importActions">
                <button type="button" className="lr-primaryBtn" onClick={() => { void openPreview() }}>{t('import.rePreview')}</button>
                <button type="button" className="lr-secondaryBtn" onClick={close}>{t('import.cancel')}</button>
              </div>
            </div>
          ) : null}

          {phase.kind === 'preview' ? (
            <>
              <div className="lr-importDialogBody">
                <section className="lr-importSection" aria-label={t('import.sourceLabel')}>
                  <span className="lr-importLabel">{t('import.sourceLabel')}</span>
                  <div className="lr-importSourceBox">
                    <span className="lr-importSourcePath">
                      <Icon name="folder" size={15} />
                      {phase.preview.source}
                    </span>
                    <span className="lr-importSourceBadge">{t('import.onlyRead')}</span>
                  </div>
                </section>

                <section className="lr-importSection" aria-label={t('import.previewLabel')}>
                  <div className="lr-importPreviewHead">
                    <div>
                      <span className="lr-importLabel">{t('import.previewLabel')}</span>
                      <h3 id="lr-import-title" className="lr-importPreviewTitle">{phase.preview.title}</h3>
                    </div>
                    <span className="lr-importCounts">
                      {t('import.counts', { lessons: phase.preview.lessonCount, code: phase.preview.codeCount })}
                    </span>
                  </div>
                  {phase.preview.alreadyImported ? (
                    <p className="lr-importExisting">{t('import.existing', { id: phase.preview.targetId })}</p>
                  ) : null}
                  <ol className="lr-importLessons" aria-labelledby="lr-import-title">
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
                </section>

                <div className="lr-importNote">{t('import.copyNote')}</div>
                {phase.preview.warnings.length === 0 ? null : (
                  <div className="lr-warnings" role="status">
                    {t('import.warnings', { count: phase.preview.warnings.length })}
                    {' '}
                    {phase.preview.warnings.join(' / ')}
                  </div>
                )}
                {phase.stale ? (
                  <div className="lr-importStale" role="alert">
                    <span>{t('import.stale')}</span>
                    <button type="button" className="lr-textBtn" onClick={() => { void openPreview() }}>
                      {t('import.rePreview')}
                    </button>
                  </div>
                ) : null}
                {phase.error === null ? null : (
                  <div className="lr-importError" role="alert">{t('import.failed', { message: phase.error })}</div>
                )}
              </div>

              <div className="lr-importDialogFoot">
                <button type="button" className="lr-secondaryBtn" disabled={phase.importing} onClick={close}>
                  {t('import.cancel')}
                </button>
                {phase.stale ? null : (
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
                )}
              </div>
            </>
          ) : null}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
