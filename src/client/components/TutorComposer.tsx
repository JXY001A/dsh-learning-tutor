import { Icon } from '@/client/components/Icon'
import { useT } from '@/client/i18n/context'
import { referenceFromQuote } from '@/client/lib/annotation'
import { quoteContextTitle, type TutorReference } from '@/client/lib/tutor'
import { useWorkspace, useWorkspaceStore } from '@/client/store/context'
import type { TutorFeedback } from '@/client/types'
import type { LibraryLesson } from '@/shared/types'
import { useCallback, useEffect, useRef } from 'react'

export interface TutorComposerProps {
  lesson: LibraryLesson
  running: boolean
  hasError: boolean
  away: boolean
  onReturnLatest: () => void
  feedbacks?: TutorFeedback[]
  onRetry?: () => void
  onReleasePending?: () => void
  onLocate: (reference: TutorReference) => void
  onComposerInput?: () => void
  onComposerCommit?: () => void
  composingRef: { current: boolean }
  effectiveWidth: number
  onSubmit: () => void
  onStop?: () => void
}

function supportsFieldSizing(): boolean {
  return typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('field-sizing', 'content')
}

/**
 * High-frequency input leaf. Only this component subscribes to aiInput so a
 * keystroke never renders the transcript, launcher or window shell.
 */
export function TutorComposer(props: TutorComposerProps) {
  const t = useT()
  const store = useWorkspaceStore()
  const aiOpen = useWorkspace(state => state.aiOpen)
  const aiInput = useWorkspace(state => state.aiInput)
  const aiQuote = useWorkspace(state => state.aiQuote)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const { lesson, running, feedbacks } = props
  const pending = feedbacks?.some(item => item.kind === 'pending') === true
  const canSend = !running && !pending && aiInput.trim() !== ''
  const canStop = running && props.onStop !== undefined
  const fieldSizing = supportsFieldSizing()
  const quoteTitle = aiQuote?.source === 'code' && aiQuote.fileId
    ? quoteContextTitle({ ...aiQuote, heading: aiQuote.fileId })
    : quoteContextTitle(aiQuote)
  const composerReference: TutorReference | null = aiQuote === null ? null : (() => {
    const base = referenceFromQuote(aiQuote)
    if (base.fileId === null && base.source === 'code' && base.fileIndex !== null && aiQuote.lessonId === lesson.id) {
      return { ...base, fileId: lesson.code[base.fileIndex]?.name ?? null }
    }
    return base
  })()

  useEffect(() => {
    if (!aiOpen) return undefined
    const frame = window.requestAnimationFrame(() => textareaRef.current?.focus())
    return () => window.cancelAnimationFrame(frame)
  }, [aiOpen, aiQuote])

  // Fallback for engines without CSS field-sizing; modern Electron/Chromium uses CSS only.
  useEffect(() => {
    if (fieldSizing) return
    const area = textareaRef.current
    if (area === null) return
    area.style.height = 'auto'
    area.style.height = Math.min(100, Math.max(43, area.scrollHeight)) + 'px'
  }, [aiInput, aiOpen, fieldSizing, props.effectiveWidth])

  const send = useCallback(() => {
    if (!canSend || props.composingRef.current) return
    props.onSubmit()
    textareaRef.current?.focus({ preventScroll: true })
  }, [canSend, props])

  const stop = useCallback(() => {
    props.onStop?.()
  }, [props])

  return (
    <div className={'lr-tutorDock' + (running ? ' is-busy' : '') + (props.hasError ? ' is-error' : '')}>
      {(feedbacks ?? []).map(item => (
        <div key={item.phase} className={'lr-tutorFeedback' + (item.kind === 'error' ? ' is-error' : '')} role={item.kind === 'error' ? 'alert' : 'status'}>
          <span className="lr-tutorFeedbackText">{item.message}</span>
          {item.kind === 'error' && props.onRetry !== undefined ? (
            <button type="button" className="lr-tutorFeedbackBtn" onClick={props.onRetry}>{item.phase === 'stop' ? t('ai.retryStop') : t('ai.retrySame')}</button>
          ) : null}
          {item.kind === 'pending' && item.recoverable === true && props.onReleasePending !== undefined ? (
            <button type="button" className="lr-tutorFeedbackBtn" onClick={props.onReleasePending}>{t('ai.releasePending')}</button>
          ) : null}
        </div>
      ))}
      {props.away && <button type="button" className="lr-returnLatest" aria-label={t('ai.title') + ' ↓'} onClick={props.onReturnLatest}>↓</button>}
      {aiQuote === null ? null : (
        <div className="lr-citation">
          <div className="lr-citationHead"><button type="button" className="lr-citationTitle" onClick={() => { if (composerReference !== null) props.onLocate(composerReference) }} title={t('ai.locate')}>{quoteTitle}</button><button type="button" className="lr-citationClose" aria-label={t('ai.removeQuote')} title={t('ai.removeQuote')} onClick={() => store.getState().setAiQuote(null)}><Icon name="close" size={14} /></button></div>
          <div className={'lr-citationText' + (aiQuote.source === 'code' ? ' is-code' : '')} tabIndex={0} title={aiQuote.text}>{aiQuote.text}</div>
        </div>
      )}
      <div className="lr-tutorComposer">
        <textarea ref={textareaRef} className="lr-tutorTextarea" value={aiInput} rows={1} style={{ maxHeight: 100 }} placeholder={t('ai.placeholder')} aria-label={t('ai.inputLabel')}
          onChange={event => { props.onComposerInput?.(); store.getState().setAiInput(event.target.value) }}
          onBlur={() => props.onComposerCommit?.()}
          onCompositionStart={() => { props.composingRef.current = true }}
          onCompositionEnd={() => { props.composingRef.current = false; props.onComposerCommit?.() }}
          onKeyDown={event => { if (props.composingRef.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return; if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); send() } }} />
        <div className="lr-tutorComposerFoot">
          <span className="lr-tutorHint" title={t('ai.enterHint')}>
            <Icon name="book" size={14} />
            {running ? <><span className="lr-tutorThinkingDots" aria-hidden="true"><i /><i /><i /></span>{t('ai.sending')}</> : t('ai.thisLesson')}
          </span>
          <button type="button" className="lr-sendBtn" onClick={canStop ? stop : send} disabled={!canStop && !canSend}
            aria-label={canStop ? t('draft.stop') : t('ai.send')} title={canStop ? t('draft.stop') : t('ai.send')}>
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              {canStop ? <rect x="6" y="6" width="12" height="12" rx="1" fill="currentColor" stroke="none" /> : <path d="M12 20V4M5 11l7-7 7 7" />}
            </svg>
          </button>
        </div>
      </div>
    </div>
  )
}
