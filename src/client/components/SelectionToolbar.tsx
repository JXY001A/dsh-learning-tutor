import type { MouseEvent } from 'react'
import { Icon } from '@/client/components/Icon'
import { useT } from '@/client/i18n/context'
import type { TextSelection } from '@/client/types'

export function SelectionToolbar(props: {
  ask: TextSelection | null
  onAsk: () => void
  onCopy: (event: MouseEvent<HTMLButtonElement>) => void
}) {
  const t = useT()
  const ask = props.ask
  if (ask === null) return null
  const lineLabel = ask.lineStart !== null
    ? `L${ask.lineStart}${ask.lineEnd && ask.lineEnd !== ask.lineStart ? `–${ask.lineEnd}` : ''}`
    : null
  return (
    <div
      className="lr-selectionBar"
      data-lr-ask=""
      style={{ left: ask.left, top: ask.top }}
      onMouseDown={event => event.preventDefault()}
    >
      {lineLabel === null ? null : <span className="lr-selectRange">{lineLabel}</span>}
      <button type="button" className="lr-selAskBtn" onClick={props.onAsk}>
        <Icon name="spark" size={15} />
        <span>{t('ask.label')}</span>
      </button>
      <span className="lr-selDivider" />
      <button type="button" className="lr-selCopyBtn" onClick={props.onCopy}>
        <Icon name="copy" size={15} />
        <span>{t('code.copy')}</span>
      </button>
    </div>
  )
}
