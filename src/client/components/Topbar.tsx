import * as Select from '@radix-ui/react-select'
import * as Tabs from '@radix-ui/react-tabs'
import { Icon } from '@/client/components/Icon'
import { IconButton } from '@/client/components/IconButton'
import { useT } from '@/client/i18n/context'
import { useWorkspace, useWorkspaceStore } from '@/client/store/context'
import type { LibraryLesson } from '@/shared/types'
import type { ReadingView, ViewMode } from '@/client/types'

interface TopbarProps {
  lessons: LibraryLesson[]
  lesson: LibraryLesson | null
  view: ViewMode
  sourcePath: string
  busy: boolean
  onRefresh: () => void
  onBackToCatalog: () => void
  onOpenLesson: (id: string) => void
  onChangeView: (view: ReadingView) => void
}

const VIEW_TABS: { value: ReadingView; icon: 'book' | 'code' | 'split'; label: string }[] = [
  { value: 'readme', icon: 'book', label: 'view.readme' },
  { value: 'code', icon: 'code', label: 'view.code' },
  { value: 'split', icon: 'split', label: 'view.split' },
]

export function Topbar(props: TopbarProps) {
  const t = useT()
  const store = useWorkspaceStore()
  const aiOpen = useWorkspace(state => state.aiOpen)
  const isCatalog = props.view === 'catalog' || props.lesson === null
  const refresh = (
    <IconButton
      icon="refresh"
      label={t('action.refresh')}
      tooltip={false}
      disabled={props.busy}
      onClick={props.onRefresh}
    />
  )

  if (isCatalog) {
    return (
      <header className="lr-topbar is-catalog">
        <div className="lr-topbarLeft">
          <span className="lr-brandMark"><Icon name="book" size={18} /></span>
          <span className="lr-workspaceTitle">{t('workspace.title')}</span>
        </div>
        <div className="lr-topbarRight">
          {props.sourcePath === '' ? null : (
            <span className="lr-sourcePath" title={props.sourcePath}>
              <Icon name="folder" size={14} />
              {props.sourcePath}
            </span>
          )}
          <span className="lr-readonlyBadge">
            <Icon name="lock" size={13} />
            {t('source.readonly')}
          </span>
          {refresh}
        </div>
      </header>
    )
  }

  const lesson = props.lesson as LibraryLesson
  const hasCode = lesson.code.length > 0
  return (
    <header className="lr-topbar">
      <div className="lr-topbarLeft">
        <IconButton icon="back" label={t('action.back')} tooltip={false} onClick={props.onBackToCatalog} />
        <span className="lr-vrule" />
        <div className="lr-courseSwitch">
          <span className="lr-courseNumber">{lesson.number}</span>
          <Select.Root value={lesson.key} onValueChange={props.onOpenLesson}>
            <Select.Trigger className="lr-courseSelect" aria-label={t('select.label')}>
              <Select.Value />
              <span className="lr-courseChevron"><Icon name="expand" size={16} /></span>
            </Select.Trigger>
            <Select.Portal>
              <Select.Content
                className="lr-portal lr-selectContent"
                position="popper"
                sideOffset={6}
                align="start"
                collisionPadding={8}
              >
                <Select.Viewport className="lr-selectViewport">
                  {props.lessons.map(item => (
                    <Select.Item key={item.key} value={item.key} className="lr-selectItem">
                      <span className="lr-selectNumber">{item.number}</span>
                      <Select.ItemText>{item.title}</Select.ItemText>
                      <Select.ItemIndicator className="lr-selectIndicator">
                        <Icon name="check" size={16} />
                      </Select.ItemIndicator>
                    </Select.Item>
                  ))}
                </Select.Viewport>
              </Select.Content>
            </Select.Portal>
          </Select.Root>
        </div>
      </div>

      <Tabs.Root
        className="lr-modeTabsRoot"
        value={props.view}
        onValueChange={value => props.onChangeView(value as ReadingView)}
      >
        <Tabs.List className="lr-modeTabs" aria-label={t('view.label')}>
          {VIEW_TABS.filter(tab => hasCode || tab.value === 'readme').map(tab => (
            <Tabs.Trigger
              key={tab.value}
              value={tab.value}
              className="lr-modeTab"
              aria-label={t(tab.label)}
            >
              <Icon name={tab.icon} size={15} />
              <span className="lr-modeTabLabel">{t(tab.label)}</span>
            </Tabs.Trigger>
          ))}
        </Tabs.List>
      </Tabs.Root>

      <div className="lr-topbarRight">
        {refresh}
        <span className="lr-vrule" />
        <button
          type="button"
          className="lr-aiToggle"
          aria-pressed={aiOpen}
          aria-label={t('ai.toggle')}
          title={t('ai.toggle')}
          onClick={() => store.getState().setTutorOpen(!aiOpen)}
        >
          <Icon name="spark" size={16} />
          <span>{t('ai.title')}</span>
        </button>
      </div>
    </header>
  )
}