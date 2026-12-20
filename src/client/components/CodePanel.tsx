import * as Tabs from '@radix-ui/react-tabs'
import { useEffect, useState, type MouseEvent, type RefObject } from 'react'
import { CodeBlock } from '@/client/components/CodeBlock'
import { Icon } from '@/client/components/Icon'
import { IconButton } from '@/client/components/IconButton'
import { useT } from '@/client/i18n/context'
import { copyText } from '@/client/lib/clipboard'
import { cx } from '@/client/lib/cx'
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
}

export function CodePanel(props: CodePanelProps) {
  const t = useT()
  const store = useWorkspaceStore()
  const storedIndex = useWorkspace(state => state.fileIndex)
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

  const onCopy = async (event: MouseEvent<HTMLButtonElement>) => {
    setCopyState('idle'); const ok = await copyText(file.content, event.currentTarget.closest<HTMLElement>('.lr-root'))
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
                <Icon name="lock" size={14} />
                {t('code.meta', { count: String(file.content).split('\n').length })}
              </span>
              <span className="lr-vrule" />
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
    </div>
  )

  if (props.variant === 'split') return frame
  return <main className="lr-codeMain">{frame}</main>
}