import { useEffect, useRef, useState } from 'react'
import * as Select from '@radix-ui/react-select'
import * as Tabs from '@radix-ui/react-tabs'
import { Icon } from '@/client/components/Icon'
import { IconButton } from '@/client/components/IconButton'
import { useT } from '@/client/i18n/context'
import { loadDiagnostics, type HostDiagnostics } from '@/client/lib/lessons'
import { useWorkspaceStore } from '@/client/store/context'
import type { LibraryLesson } from '@/shared/types'
import type { ReadingView, ViewMode } from '@/client/types'
import { PLUGIN_VERSION, DIAGNOSTICS_ROUTE } from '@/shared/constants'
import { BUILD_ID, BUILD_PROTOCOL_VERSION } from '@/shared/build-info.generated'
import {
  readAnnotationVisibility,
  subscribeAnnotationVisibility,
  toggleAnnotationVisibility,
  type AnnotationVisibility,
} from '@/client/lib/personal-annotation-store'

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
  onOpenNotes: () => void
}

const VIEW_TABS: { value: ReadingView; icon: 'book' | 'code' | 'split'; label: string }[] = [
  { value: 'readme', icon: 'book', label: 'view.readme' },
  { value: 'code', icon: 'code', label: 'view.code' },
  { value: 'split', icon: 'split', label: 'view.split' },
]

function AnnotationVisibilityToggle() {
  const [visibility, setVisibility] = useState<AnnotationVisibility>(() => readAnnotationVisibility())
  useEffect(() => {
    setVisibility(readAnnotationVisibility())
    return subscribeAnnotationVisibility(setVisibility)
  }, [])
  const allVisible = visibility.personal && visibility.robot
  const entries: Array<{ kind: 'personal' | 'robot' | 'all'; label: string; title: string; attr: string; active: boolean }> = [
    { kind: 'personal', label: '个人', title: visibility.personal ? '隐藏个人标注' : '显示个人标注', attr: 'data-toggle-personal-visibility', active: visibility.personal },
    { kind: 'robot', label: '助教', title: visibility.robot ? '隐藏助教标注' : '显示助教标注', attr: 'data-toggle-robot-visibility', active: visibility.robot },
    { kind: 'all', label: allVisible ? '隐藏全部' : '显示全部', title: allVisible ? '隐藏全部标注' : '显示全部标注', attr: 'data-toggle-all-visibility', active: allVisible },
  ]
  return (
    <div className="lr-modeTabs" role="group" aria-label="标注显示" data-annotation-visibility={`${visibility.personal ? 'personal' : ''}${visibility.robot ? ' robot' : ''}`.trim() || 'none'}>
      {entries.map(entry => (
        <button
          key={entry.kind}
          type="button"
          className="lr-modeTab"
          aria-pressed={entry.active}
          aria-label={entry.title}
          title={entry.title}
          {...{ [entry.attr]: '' }}
          style={{
            padding: '4px 8px',
            fontSize: 12,
            ...(entry.active ? {
              color: 'var(--lr-text)',
              background: 'var(--lr-surface)',
              borderColor: 'var(--lr-borderSubtle)',
              boxShadow: '0 1px 2px rgba(16, 24, 40, 0.06)',
            } : {}),
          }}
          onClick={() => setVisibility(toggleAnnotationVisibility(entry.kind))}
        >
          {entry.label}
        </button>
      ))}
    </div>
  )
}

export function Topbar(props: TopbarProps) {
  const t = useT()
  const store = useWorkspaceStore()
  const [diagnostics, setDiagnostics] = useState<HostDiagnostics | null>(null)
  const [diagnosticsError, setDiagnosticsError] = useState<string | null>(null)
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  const moreRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!moreOpen) return undefined
    const onPointerDown = (event: PointerEvent) => {
      if (moreRef.current !== null && event.target instanceof Node && !moreRef.current.contains(event.target)) setMoreOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMoreOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [moreOpen])
  const toggleDiagnostics = () => {
    const next = !diagnosticsOpen
    setDiagnosticsOpen(next)
    if (!next) return
    setDiagnosticsError(null)
    void loadDiagnostics().then(setDiagnostics, error => setDiagnosticsError(error instanceof Error ? error.message : String(error)))
  }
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
          <span className="lr-brandMark"><Icon name="book" size={19} /></span>
          <span className="lr-workspaceTitle">{t('library.brand')}</span>
        </div>
        <div className="lr-topbarRight">
          <button type="button" className="lr-secondaryBtn lr-topbarNotes" aria-label={t('notes.entry')} title={t('notes.entry')} onClick={props.onOpenNotes}>
            <Icon name="note" size={15} />
            <span>{t('notes.entry')}</span>
          </button>
          <button type="button" className="lr-secondaryBtn lr-topbarImport" aria-label={t('import.action')} onClick={() => store.getState().openImport()}>
            <Icon name="folder" size={15} />
            <span>{t('import.action')}</span>
          </button>
          <div className="lr-moreWrap" ref={moreRef}>
            <button
              type="button"
              className="lr-secondaryBtn lr-topbarMoreBtn"
              aria-haspopup="menu"
              aria-expanded={moreOpen}
              aria-label={t('library.more')}
              onClick={() => setMoreOpen(open => !open)}
            >
              <span>{t('library.more')}</span>
              <Icon name="expand" size={14} />
            </button>
            {moreOpen ? (
              <div className="lr-moreMenu" role="menu" aria-label={t('library.moreTitle')}>
                <div className="lr-moreInfo">
                  <span className="lr-moreLabel">{t('library.sourceLabel')}</span>
                  <span className="lr-moreSource" title={props.sourcePath}>{props.sourcePath === '' ? '—' : props.sourcePath}</span>
                  <span className="lr-readonlyBadge">
                    <Icon name="lock" size={13} />
                    {t('source.readonly')}
                  </span>
                </div>
                <div className="lr-moreDivider" />
                <button
                  type="button"
                  role="menuitem"
                  className="lr-moreItem"
                  aria-label={t('action.refresh')}
                  disabled={props.busy}
                  onClick={() => { setMoreOpen(false); props.onRefresh() }}
                >
                  <Icon name="refresh" size={15} />
                  <span>{t('action.refresh')}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="lr-moreItem"
                  aria-label="构建诊断"
                  title="查看 Host / Client 构建与协议版本"
                  onClick={() => { setMoreOpen(false); toggleDiagnostics() }}
                >
                  <Icon name="check" size={15} />
                  <span>构建诊断</span>
                </button>
              </div>
            ) : null}
          </div>
        </div>
        {diagnosticsOpen ? (
          <div className="lr-diagnosticsPanel" role="dialog" aria-label="构建诊断" style={{ position: 'absolute', top: 52, right: 16, zIndex: 1000, maxWidth: 520, padding: '10px 14px', borderRadius: 8, border: '1px solid var(--lr-border)', background: 'var(--lr-surface)', boxShadow: '0 8px 24px rgba(0,0,0,.18)', fontSize: 12, lineHeight: '20px' }}>
            <div><b>Plugin Version:</b> {diagnostics?.pluginVersion ?? PLUGIN_VERSION}</div>
            <div><b>Client Build ID:</b> <code>{BUILD_ID}</code></div>
            <div><b>Host Build ID:</b> <code>{diagnostics?.hostBuildId ?? '…'}</code></div>
            <div><b>Protocol Version:</b> <code>{diagnostics?.protocolVersion ?? '…'}</code> (client expects <code>{BUILD_PROTOCOL_VERSION}</code>)</div>
            <div><b>Host/Client 一致:</b> {diagnostics === null ? '…' : (diagnostics.hostBuildId === BUILD_ID && diagnostics.protocolVersion === BUILD_PROTOCOL_VERSION ? '是 ✓' : '否 — 请重新加载插件或刷新页面')}</div>
            <div><b>Host route:</b> {DIAGNOSTICS_ROUTE} · <b>Profile key:</b> {diagnostics?.profileKey ?? '…'}</div>
            {diagnosticsError === null ? null : <div role="alert">诊断读取失败：{diagnosticsError}</div>}
          </div>
        ) : null}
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
        <AnnotationVisibilityToggle />
        <button type="button" className="lr-secondaryBtn lr-topbarNotes" aria-label={t('notes.entry')} title={t('notes.entry')} onClick={props.onOpenNotes}>
          <Icon name="note" size={15} />
          <span>{t('notes.entry')}</span>
        </button>
        {refresh}
      </div>
    </header>
  )
}
