import { useEffect, useRef, useState } from 'react'
import { Icon } from '@/client/components/Icon'
import { IconButton } from '@/client/components/IconButton'
import { useT } from '@/client/i18n/context'
import type { CourseDraftView } from '@/shared/types'

export const QUICK_STYLE_KEYS = [
  'preview.pref.addComments', 'preview.pref.lessMath', 'preview.pref.addExamples',
  'preview.pref.slower', 'preview.pref.jsAnalogy', 'preview.pref.morePractice',
] as const

/** Always-mounted right-side teaching panel. Closing never unmounts the lesson body. */
export function FirstLessonPreferences(props: {
  open: boolean
  draft: CourseDraftView
  onClose: () => void
  onSave: (feedback: string) => Promise<void>
  onRegenerate: (feedback: string) => Promise<void>
}) {
  const t = useT()
  const panelRef = useRef<HTMLElement>(null)
  const [selected, setSelected] = useState<Set<string>>(() => new Set())
  const [freeText, setFreeText] = useState('')
  const [saving, setSaving] = useState<'future' | 'regenerate' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const dirty = selected.size > 0 || freeText.trim() !== ''
  const reset = () => { setSelected(new Set()); setFreeText(''); setError(null); setConfirmDiscard(false) }
  const discardAndClose = () => { reset(); props.onClose() }
  const requestClose = () => { if (dirty) setConfirmDiscard(true); else discardAndClose() }
  useEffect(() => {
    if (!props.open) return undefined
    setConfirmDiscard(false)
    const frame = window.requestAnimationFrame(() => panelRef.current?.focus())
    return () => window.cancelAnimationFrame(frame)
  }, [props.open])
  const toggle = (key: string) => setSelected(previous => { const next = new Set(previous); if (next.has(key)) next.delete(key); else next.add(key); return next })
  const feedback = [...selected].map(key => t(key as Parameters<typeof t>[0])).concat(freeText.trim() === '' ? [] : [freeText.trim()]).join('；')
  const save = async (kind: 'future' | 'regenerate') => {
    if (saving !== null || feedback.length > 1000 || (kind === 'future' && feedback === '')) return
    setSaving(kind); setError(null)
    try {
      if (kind === 'future') await props.onSave(feedback)
      else await props.onRegenerate(feedback)
      reset()
      props.onClose()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught))
    } finally { setSaving(null) }
  }
  return (
    <>
      <div className={'lr-previewPrefsScrim' + (props.open ? ' is-open' : '')} aria-hidden="true" onClick={requestClose} />
      <aside id="lr-preview-preferences" ref={panelRef} tabIndex={-1} className={'lr-previewPrefs' + (props.open ? ' is-open' : '')} aria-hidden={!props.open} aria-label={t('preview.prefs.title')} inert={!props.open} onKeyDown={event => { if (event.key !== 'Escape') return; event.preventDefault(); if (confirmDiscard) setConfirmDiscard(false); else requestClose() }}>
        <div className="lr-previewPrefsHead">
          <div><h2>{t('preview.prefs.title')}</h2><p>{t('preview.prefs.description')}</p></div>
          <IconButton icon="close" label={t('preview.prefs.close')} tooltip={false} onClick={requestClose} />
        </div>
        {confirmDiscard ? (
          <div className="lr-previewPrefsGuard" role="alertdialog" aria-modal="true" aria-labelledby="lr-prefs-guard-title">
            <Icon name="ask" size={22} />
            <h3 id="lr-prefs-guard-title">{t('preview.prefs.discardTitle')}</h3>
            <p>{t('preview.prefs.discardText')}</p>
            <div className="lr-previewPrefsGuardActions">
              <button type="button" className="lr-secondaryBtn" onClick={() => setConfirmDiscard(false)}>{t('preview.prefs.keepEditing')}</button>
              <button type="button" className="lr-secondaryBtn lr-previewDiscard" onClick={discardAndClose}>{t('preview.prefs.discard')}</button>
            </div>
          </div>
        ) : (
          <div className="lr-previewPrefsScroll">
            <section className="lr-previewPrefsSection" aria-labelledby="lr-prefs-existing-title">
              <h3 id="lr-prefs-existing-title">{t('preview.prefs.existing')}</h3>
              {props.draft.styleNotes.length === 0 ? <p className="lr-previewPrefsEmpty">{t('preview.prefs.none')}</p> : (
                <ul className="lr-previewStyleNotes">{props.draft.styleNotes.map((note, index) => <li key={note + String(index)}>{note}</li>)}</ul>
              )}
            </section>
            <section className="lr-previewPrefsSection" aria-labelledby="lr-prefs-quick-title">
              <h3 id="lr-prefs-quick-title">{t('preview.prefs.quick')}</h3>
              <div className="lr-previewQuickOptions">
                {QUICK_STYLE_KEYS.map(key => <button key={key} type="button" className="lr-previewQuickOption" aria-pressed={selected.has(key)} onClick={() => toggle(key)}>{t(key)}{selected.has(key) ? <Icon name="check" size={13} /> : null}</button>)}
              </div>
            </section>
            <section className="lr-previewPrefsSection" aria-labelledby="lr-prefs-free-title">
              <label id="lr-prefs-free-title" htmlFor="lr-prefs-free-input">{t('preview.prefs.free')}</label>
              <textarea id="lr-prefs-free-input" className="lr-previewPrefsInput" value={freeText} maxLength={1000} rows={4} placeholder={t('preview.prefs.freePlaceholder')} onChange={event => { setFreeText(event.target.value); setError(null) }} />
              <div className="lr-previewPrefsCounter">{feedback.length} / 1000</div>
              {feedback.length > 1000 ? <p className="lr-previewPrefsError" role="alert">{t('preview.prefs.tooLong')}</p> : null}
              {error === null ? null : <p className="lr-previewPrefsError" role="alert">{t('preview.prefs.saveFailed', { message: error })}</p>}
            </section>
            <p className="lr-previewPrefsNote"><Icon name="spark" size={14} /><span>{t('preview.prefs.scopeNote')}</span></p>
            <div className="lr-previewPrefsFoot">
              <button type="button" className="lr-secondaryBtn" disabled={saving !== null} onClick={requestClose}>{t('preview.prefs.cancel')}</button>
              <button type="button" className="lr-secondaryBtn" disabled={saving !== null || feedback === '' || feedback.length > 1000} onClick={() => { void save('future') }}>{saving === 'future' ? t('preview.prefs.saving') : t('preview.prefs.futureOnly')}</button>
              <button type="button" className="lr-primaryBtn" disabled={saving !== null || feedback.length > 1000} onClick={() => { void save('regenerate') }}>{saving === 'regenerate' ? t('preview.prefs.regenerating') : t('preview.prefs.regenerate')}</button>
            </div>
          </div>
        )}
      </aside>
    </>
  )
}
