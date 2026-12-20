import { Icon } from '@/client/components/Icon'
import { useT } from '@/client/i18n/context'
import type { HeadingItem } from '@/client/lib/markdown'
import { useWorkspace, useWorkspaceStore } from '@/client/store/context'

export function Toc(props: { headings: HeadingItem[]; onJump: (id: string) => void }) {
  const t = useT()
  const collapsed = useWorkspace(state => state.tocCollapsed)
  const activeHeading = useWorkspace(state => state.activeHeading)
  const store = useWorkspaceStore()
  if (props.headings.length === 0) return null

  if (collapsed) {
    return (
      <aside className="lr-toc is-collapsed" aria-label={t('toc.label')}>
        <button
          type="button"
          className="lr-tocToggle"
          aria-label={t('toc.expand')}
          title={t('toc.expand')}
          onClick={() => store.getState().setTocCollapsed(false)}
        >
          <Icon name="toc" size={17} />
        </button>
      </aside>
    )
  }

  return (
    <aside className="lr-toc" aria-label={t('toc.label')}>
      <div className="lr-tocHead">
        <span className="lr-tocTitle">{t('toc.title')}</span>
        <button
          type="button"
          className="lr-tocToggle"
          aria-label={t('toc.collapse')}
          title={t('toc.collapse')}
          onClick={() => store.getState().setTocCollapsed(true)}
        >
          <Icon name="chevron" size={15} />
        </button>
      </div>
      <div className="lr-tocList">
        {props.headings.map(item => (
          <button
            key={item.id}
            type="button"
            className="lr-tocLink"
            data-heading-id={item.id}
            aria-current={activeHeading === item.id ? 'location' : undefined}
            title={item.text}
            onClick={() => props.onJump(item.id)}
          >
            {item.text}
          </button>
        ))}
      </div>
    </aside>
  )
}
