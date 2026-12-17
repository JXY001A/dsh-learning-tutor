import { useT } from '@/client/i18n/context'
import type { LibraryLoadError } from '@/client/types'

export function LoadingState() {
  const t = useT()
  return (
    <div className="lr-scroll lr-stateScroll">
      <div className="lr-skeleton" role="status" aria-label={t('loading')}>
        <div className="lr-skeletonLine lr-skeletonHeading" />
        {Array.from({ length: 5 }, (_, index) => (
          <div key={index} className="lr-skeletonRow">
            <div className="lr-skeletonNum" />
            <div className="lr-skeletonCopy">
              <div className="lr-skeletonLine" />
              <div className="lr-skeletonLine lr-skeletonShort" />
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

export function ErrorState(props: { error: LibraryLoadError; onRetry: () => void }) {
  const t = useT()
  return (
    <div className="lr-scroll lr-stateScroll">
      <div className="lr-state" role="alert">
        <div className="lr-stateTitle">{t('error.load')}</div>
        <div className="lr-stateText">{t('error.hint.' + props.error.kind)}</div>
        <details className="lr-errorDetail">
          <summary>{t('error.detail')}</summary>
          <code className="lr-errorMessage">{props.error.message}</code>
        </details>
        <button type="button" className="lr-primaryBtn" onClick={props.onRetry}>{t('error.retry')}</button>
      </div>
    </div>
  )
}

export function EmptyState() {
  const t = useT()
  return (
    <div className="lr-scroll lr-stateScroll">
      <div className="lr-state">
        <div className="lr-stateTitle">{t('empty.title')}</div>
        <div className="lr-stateText">{t('empty.body')}</div>
      </div>
    </div>
  )
}
