import * as Tabs from '@radix-ui/react-tabs'
import { useEffect, useState, type MouseEvent, type RefObject } from 'react'
import { CodeBlock } from '@/client/components/CodeBlock'
import { Icon } from '@/client/components/Icon'
import { IconButton } from '@/client/components/IconButton'
import { PracticeEditor } from '@/client/components/PracticeEditor'
import { useT } from '@/client/i18n/context'
import { copyText } from '@/client/lib/clipboard'
import { cx } from '@/client/lib/cx'
import type { PythonRuntime } from '@/client/lib/python-runtime'
import { useWorkspace, useWorkspaceStore } from '@/client/store/context'
import type { LibraryLesson } from '@/shared/types'

interface CodePanelProps {
  lesson: LibraryLesson
  variant: 'full' | 'split'
  codeScrollRef: RefObject<HTMLDivElement | null>
  onAskFile?: (index: number) => void
  onCaptureSelection: () => void
  onCloseSplit: () => void
  onScroll?: () => void
  /** Test seam; production uses the shared browser Python runtime service. */
  runtime?: PythonRuntime
}

export function CodePanel(props: CodePanelProps) {
  const t = useT()
  const store = useWorkspaceStore()
  const storedIndex = useWorkspace(state => state.fileIndex)
  const practiceOpen = useWorkspace(state => state.practiceOpen)
  const practiceDrafts = useWorkspace(state => state.practiceDrafts)
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle')
  useEffect(() => { setCopyState('idle') }, [storedIndex])
  useEffect(() => { if (copyState === 'idle') return undefined; const timer = window.setTimeout(() => setCopyState('idle'), 1500); return () => window.clearTimeout(timer) }, [copyState])
  const files = props.lesson.code
  const hasFiles = files.length > 0
  const index = hasFiles ? Math.min(Math.max(storedIndex, 0), files.length - 1) : 0
  const file = hasFiles ? files[index] : null

  if (file === null) {
    const empty = (
      <div className="lr-state lr-emptyCode">
        <div className="lr-stateTitle">{t('code.empty')}</div>
        <div className="lr-stateText">{t('code.emptyHint')}</div>
      </div>
    )
    return props.variant === 'split'
      ? empty
      : <main className="lr-codeMain"><div className="lr-scroll lr-stateScroll">{empty}</div></main>
  }

  const practiceKey = props.lesson.key + '\u0000' + file.name
  const practiceDraft = Object.prototype.hasOwnProperty.call(practiceDrafts, practiceKey)
    ? practiceDrafts[practiceKey]
    : undefined
  const practiceCode = practiceDraft ?? file.content
  const displayedCode = practiceOpen ? practiceCode : file.content

  const onCopy = async (event: MouseEvent<HTMLButtonElement>) => {
    setCopyState('idle'); const ok = await copyText(displayedCode, event.currentTarget.closest<HTMLElement>('.lr-root'))
    setCopyState(ok ? 'copied' : 'failed'); store.getState().showNotice(ok ? t('code.copied') : t('code.copyFailedRetry'), ok ? 'success' : 'error')
  }

  const frame = (
    <div className={cx('lr-codeFrame', props.variant === 'split' && 'lr-codeFrameSplit')}>
      <div className="lr-fileBar">
        <Tabs.Root value={String(index)} onValueChange={value => store.getState().setFileIndex(Number(value))}>
          <Tabs.List className="lr-fileTabs" aria-label={t('code.selectFile')}>
            {files.map((candidate, candidateIndex) => (
              <Tabs.Trigger
                key={candidate.name}
                type="button"
                value={String(candidateIndex)}
                title={candidate.name}
                className="lr-fileTab"
              >
                <Icon name="file" size={14} />
                <span>{candidate.name}</span>
              </Tabs.Trigger>
            ))}
          </Tabs.List>
        </Tabs.Root>

        <div className="lr-fileBarActions">
          {props.variant === 'full' ? (
            <>
              <span className="lr-fileMeta">
                {practiceOpen ? null : <Icon name="lock" size={14} />}
                {practiceOpen
                  ? t('practice.lines', { count: String(practiceCode).split('\n').length })
                  : t('code.meta', { count: String(file.content).split('\n').length })}
              </span>
              <span className="lr-vrule" />
              <button
                type="button"
                className="lr-textBtn"
                aria-pressed={practiceOpen}
                onClick={() => store.getState().setPracticeOpen(!practiceOpen)}
              >
                {practiceOpen ? t('practice.reference') : t('practice.open')}
              </button>
              {props.onAskFile === undefined ? null : (
                <button type="button" className="lr-textBtn" onClick={() => props.onAskFile?.(index)}>
                  <Icon name="spark" size={15} />
                  {t('ask.wholeFile')}
                </button>
              )}
              <button type="button" className="lr-textBtn lr-mutedBtn lr-stableCopy" onClick={onCopy}>
                <Icon name={copyState === 'copied' ? 'check' : 'copy'} size={15} />
                {copyState === 'copied' ? t('code.copied') : copyState === 'failed' ? t('code.copyFailedRetry') : t('code.copyAll')}
              </button>
            </>
          ) : (
            <>
              <IconButton
                icon={practiceOpen ? 'code' : 'file'}
                label={practiceOpen ? t('practice.reference') : t('practice.open')}
                iconSize={15}
                className="lr-fileIconBtn"
                tooltip={false}
                aria-pressed={practiceOpen}
                onClick={() => store.getState().setPracticeOpen(!practiceOpen)}
              />
              <IconButton
                icon={copyState === 'copied' ? 'check' : 'copy'}
                label={copyState === 'copied' ? t('code.copied') : copyState === 'failed' ? t('code.copyFailedRetry') : t('split.copy')}
                iconSize={15}
                className="lr-fileIconBtn"
                tooltip={false}
                onClick={onCopy}
              />
              <IconButton
                icon="close"
                label={t('split.close')}
                iconSize={16}
                className="lr-fileIconBtn"
                tooltip={false}
                onClick={props.onCloseSplit}
              />
            </>
          )}
        </div>
      </div>

      {practiceOpen ? (
        <PracticeEditor
          key={practiceKey}
          filename={file.name}
          source={file.content}
          initialCode={practiceCode}
          {...(props.runtime === undefined ? {} : { runtime: props.runtime })}
          onChange={nextCode => store.getState().setPracticeDraft(practiceKey, nextCode)}
        />
      ) : (
        <div
          className="lr-codeScroll"
          ref={props.codeScrollRef}
          data-lr-selectable=""
          data-lr-source="code"
          onMouseUp={props.onCaptureSelection}
          onKeyUp={props.onCaptureSelection}
          onScroll={props.onScroll}
        >
          <CodeBlock
            code={file.content}
            lang={file.name.split('.').pop() ?? ''}
            heading={file.name}
            headingId=""
            {...(props.onAskFile === undefined ? {} : { onAsk: () => props.onAskFile?.(index) })}
          />
        </div>
      )}
    </div>
  )

  if (props.variant === 'split') return frame
  return <main className="lr-codeMain">{frame}</main>
}
