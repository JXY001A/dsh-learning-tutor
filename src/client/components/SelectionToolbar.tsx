import { useEffect, useState, type MouseEvent } from 'react'
import { Icon } from '@/client/components/Icon'
import { useT } from '@/client/i18n/context'
import type { TextSelection } from '@/client/types'

export type AskIntent = 'explain' | 'example' | 'deeper' | 'codeExplain' | 'codeLines' | 'codeWhy'

export function SelectionToolbar(props: { ask: TextSelection | null; onAsk: () => void; onIntent: (intent: AskIntent) => void; onCopy: (event: MouseEvent<HTMLButtonElement>) => Promise<boolean>; onAnnotate?: () => void; onSaveNote: () => void }) {
  const t = useT()
  const ask = props.ask
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle')
  useEffect(() => { setCopyState('idle') }, [ask?.text, ask?.left, ask?.top])
  if (ask === null) return null
  const lineLabel = ask.lineStart !== null ? 'L' + ask.lineStart + (ask.lineEnd && ask.lineEnd !== ask.lineStart ? '–' + ask.lineEnd : '') : null
  const intents: AskIntent[] = ask.source === 'code' ? ['codeExplain', 'codeLines', 'codeWhy'] : ['explain', 'example', 'deeper']
  const handleCopy = async (event: MouseEvent<HTMLButtonElement>) => {
    const ok = await props.onCopy(event)
    setCopyState(ok ? 'copied' : 'failed')
  }
  return (
    <div className="lr-selectionBar" data-lr-ask="" style={{ left: ask.left, top: ask.top }} onMouseDown={event => event.preventDefault()}>
      {lineLabel === null ? null : <span className="lr-selectRange">{lineLabel}</span>}
      {intents.map(intent => <button key={intent} type="button" className="lr-selIntentBtn" onClick={() => props.onIntent(intent)}>{t('ask.intent.' + intent)}</button>)}
      <span className="lr-selDivider" />
      <button type="button" className="lr-selAskBtn" onClick={props.onAsk}><Icon name="spark" size={15} /><span>{t('ask.label')}</span></button>
      {props.onAnnotate === undefined ? null : <button type="button" className="lr-selNoteBtn" title={t('ask.noteHint')} onClick={props.onAnnotate}><Icon name="book" size={15} /><span>{t('ask.note')}</span></button>}
      <button type="button" className="lr-selCaptureBtn" aria-label={t('notes.capture')} title={t('notes.captureTitle')} onClick={props.onSaveNote}>
        <Icon name="note" size={15} />
        <span>{t('notes.capture')}</span>
      </button>
      <button type="button" className={'lr-selCopyBtn' + (copyState === 'copied' ? ' is-copied' : copyState === 'failed' ? ' is-failed' : '')} onClick={event => { void handleCopy(event) }}>
        <Icon name={copyState === 'copied' ? 'check' : 'copy'} size={15} />
        <span aria-live="polite">{copyState === 'copied' ? t('code.copied') : copyState === 'failed' ? t('code.copyFailedRetry') : t('code.copy')}</span>
      </button>
    </div>
  )
}
