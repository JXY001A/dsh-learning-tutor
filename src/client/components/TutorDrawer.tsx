import * as Dialog from '@radix-ui/react-dialog'
import { useEffect, useRef, type MouseEvent } from 'react'
import { Icon } from '@/client/components/Icon'
import { IconButton } from '@/client/components/IconButton'
import { LessonMarkdown } from '@/client/components/LessonMarkdown'
import { useT } from '@/client/i18n/context'
import { copyText } from '@/client/lib/clipboard'
import { compactTutorContext, quoteContextTitle, type TutorThread } from '@/client/lib/tutor'
import { useWorkspace, useWorkspaceStore } from '@/client/store/context'
import type { LibraryLesson } from '@/shared/types'

interface TutorDrawerProps {
  lesson: LibraryLesson | null
  phase: string
  busy?: boolean
  thread: TutorThread
  onSubmit: () => void
  onLocate: () => void
}

export function TutorDrawer(props: TutorDrawerProps) {
  const t = useT()
  const store = useWorkspaceStore()
  const aiOpen = useWorkspace(state => state.aiOpen)
  const aiQuote = useWorkspace(state => state.aiQuote)
  const aiInput = useWorkspace(state => state.aiInput)
  const scrollerRef = useRef<HTMLDivElement>(null)
  const lesson = props.lesson
  const quoteTitle = quoteContextTitle(aiQuote)

  useEffect(() => {
    if (!aiOpen) return
    const scroller = scrollerRef.current
    if (scroller !== null) scroller.scrollTop = scroller.scrollHeight
  }, [aiOpen, props.thread.messages.length, props.thread.streamingText.length, aiQuote])

  if (lesson === null) return null

  const onCopyAnswer = async (event: MouseEvent<HTMLButtonElement>, text: string) => {
    const ok = await copyText(text, event.currentTarget.closest<HTMLElement>('.lr-root'))
    store.getState().showNotice(ok ? t('code.copied') : t('code.failed'), ok ? 'success' : 'error')
  }

  const empty = props.thread.messages.length === 0 && props.thread.streamingText === ''

  return (
    <Dialog.Root open={aiOpen} onOpenChange={open => store.getState().setTutorOpen(open)} modal={false}>
      <Dialog.Content className="lr-tutor">
        <Dialog.Title className="lr-srOnly">{t('ai.title')}</Dialog.Title>
        <Dialog.Description className="lr-srOnly">{t('ai.emptyBody')}</Dialog.Description>

        <div className="lr-tutorHead">
          <span className="lr-tutorTitle">
            <Icon name="spark" size={18} />
            <span>{t('ai.title')}</span>
          </span>
          <Dialog.Close asChild>
            <IconButton icon="close" label={t('ai.close')} tooltip={false} className="lr-tutorClose" />
          </Dialog.Close>
        </div>

        <div className="lr-tutorBody" ref={scrollerRef} aria-live="polite">
          {empty ? (
            <div className="lr-tutorEmpty">
              <div className="lr-tutorEmptyMark"><Icon name="spark" size={22} /></div>
              <div className="lr-tutorEmptyTitle">{t('ai.emptyTitle')}</div>
              <p className="lr-tutorEmptyText">{t('ai.emptyBody')}</p>
            </div>
          ) : null}

          {props.thread.messages.map((message, messageIndex) => {
            if (message.role === 'user') {
              return (
                <div key={message.key} className="lr-tutorMsg lr-tutorMsg-user">
                  {message.context === '' ? null : (
                    <div className="lr-tutorContext">
                      <span className="lr-tutorContextArrow" aria-hidden="true">{t('ai.contextArrow')}</span>
                      <span>{t('ai.quotePrefix') + compactTutorContext(message.context ?? '')}</span>
                    </div>
                  )}
                  <div className="lr-tutorQuestion">{message.question || message.text}</div>
                </div>
              )
            }
            return (
              <div key={message.key} className="lr-tutorMsg lr-tutorMsg-assistant">
                <div className="lr-tutorText lr-tutorMarkdown">
                  <LessonMarkdown markdown={message.text} idPrefix={`tutor-${messageIndex}`} variant="tutor" />
                </div>
                <div className="lr-tutorActions">
                  {aiQuote === null ? null : (
                    <button
                      type="button"
                      className="lr-tutorAction"
                      onClick={props.onLocate}
                      title={t('ai.locateSource')}
                    >
                      <Icon name="locate" size={14} />
                      {t('ai.locateSource')}
                    </button>
                  )}
                  <button
                    type="button"
                    className="lr-tutorAction lr-tutorActionMuted"
                    onClick={event => void onCopyAnswer(event, message.text)}
                    title={t('ai.copyAnswer')}
                  >
                    <Icon name="copy" size={14} />
                    {t('ai.copyAnswer')}
                  </button>
                </div>
              </div>
            )
          })}

          {props.thread.streamingText === '' ? null : (
            <div className="lr-tutorMsg lr-tutorMsg-assistant">
              <div className="lr-tutorText lr-tutorStreaming">
                {props.thread.streamingText}
                <span className="lr-typingCaret" aria-hidden="true" />
              </div>
            </div>
          )}
        </div>

        <div className="lr-tutorDock">
          {aiQuote === null ? null : (
            <div className="lr-citation">
              <div className="lr-citationHead">
                <button
                  type="button"
                  className="lr-citationTitle"
                  onClick={props.onLocate}
                  title={t('ai.locate')}
                >
                  {quoteTitle}
                </button>
                <button
                  type="button"
                  className="lr-citationClose"
                  aria-label={t('ai.removeQuote')}
                  title={t('ai.removeQuote')}
                  onClick={() => store.getState().setAiQuote(null)}
                >
                  <Icon name="close" size={14} />
                </button>
              </div>
              <div className="lr-citationText" title={aiQuote.text}>{aiQuote.text}</div>
            </div>
          )}

          <div className="lr-tutorComposer">
            <textarea
              className="lr-tutorTextarea"
              value={aiInput}
              rows={2}
              placeholder={t('ai.placeholder')}
              aria-label={t('ai.inputLabel')}
              onChange={event => store.getState().setAiInput(event.target.value)}
              onKeyDown={event => {
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault()
                  props.onSubmit()
                }
              }}
            />
            <div className="lr-tutorComposerFoot">
              <span className="lr-tutorHint">{props.busy === true ? t('ai.creating') : t('ai.enterHint')}</span>
              <button
                type="button"
                className="lr-sendBtn"
                onClick={props.onSubmit}
                disabled={aiInput.trim() === '' || props.phase !== 'plain' || props.busy === true}
                aria-label={t('ai.send')}
                title={t('ai.send')}
              >
                <Icon name="send" size={15} />
                <span>{t('ai.send')}</span>
              </button>
            </div>
          </div>
        </div>
      </Dialog.Content>
    </Dialog.Root>
  )
}