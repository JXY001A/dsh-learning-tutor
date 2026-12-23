import type { ReactNode } from 'react'
import { BookIcon } from '@/client/components/Icon'
import { LearningMainPage, LearningTutorTab, LessonTitle } from '@/client/components/LessonReader'
import type {
  ClientContext,
  MainPageProps,
  MainPageSlotProps,
  SidebarRightTabController,
} from '@/client/dsh'
import { EN, ZH } from '@/client/i18n/dictionaries'
import styles from '@/client/styles/index.css?inline'
import type { Translate } from '@/client/types'
import {
  LOCALE_NAMESPACE,
  SIDEBAR_ENTRY_ID,
  TAB_KIND,
} from '@/shared/constants'

/** The locale namespace is also the tab title copy family. */
const NS = LOCALE_NAMESPACE
const GUIDE_ENTRY_ID = SIDEBAR_ENTRY_ID

function installStyles(ctx: ClientContext): void {
  ctx.effect(() => {
    const style = document.createElement('style')
    style.dataset.dshLearningTutor = 'styles'
    style.textContent = styles
    document.head.appendChild(style)
    return () => style.remove()
  }, 'dsh-learning-tutor: styles')
}

function registerMainEntry(ctx: ClientContext, t: Translate): void {
  ctx.inject(['slots', 'sessions', 'uiSession'], mainCtx => {
    const sessions = mainCtx.sessions
    const uiSession = mainCtx.uiSession
    if (sessions === undefined || uiSession === undefined) return
    const disposers: (() => void)[] = []
    try {
      disposers.push(mainCtx.slots.inject('sidebar.panellist', () => mainCtx.slots.register({
        name: 'sidebar.panellist',
        id: GUIDE_ENTRY_ID,
        order: 30,
        label: () => t('tab.title'),
        locale: NS,
      }, (iconProps: { size?: number }): ReactNode => (
        <BookIcon size={typeof iconProps?.size === 'number' ? iconProps.size : 17} />
      ))))

      disposers.push(mainCtx.slots.inject('main', () => mainCtx.slots.register({
        name: 'main',
        key: GUIDE_ENTRY_ID,
        locale: NS,
      }, (slotProps: MainPageSlotProps): ReactNode => (
        <LearningMainPage
          {...slotProps}
          t={t}
          api={{ sessions, uiSession }}
        />
      ))))
    } catch (error) {
      for (const dispose of disposers.reverse()) {
        try {
          dispose()
        } catch {
          // Best effort during partial registration failure.
        }
      }
      throw error
    }

    mainCtx.effect(() => () => {
      for (const dispose of disposers.reverse()) {
        try {
          dispose()
        } catch {
          // Best effort during disposal.
        }
      }
    }, 'dsh-learning-tutor: primary workspace entry')
  })
}

function registerSidebar(ctx: ClientContext, t: Translate): void {
  ctx.inject(['sidebarRightTabs', 'sidebarRight', 'sessions', 'uiSession'], sidebarCtx => {
    const controller: SidebarRightTabController | undefined = sidebarCtx.sidebarRight
    const tabs = sidebarCtx.sidebarRightTabs
    if (controller === undefined || tabs === undefined) return
    const disposers: (() => void)[] = []

    try {
      disposers.push(tabs.register({
        id: TAB_KIND,
        kind: TAB_KIND,
        title: () => t('tab.title'),
        guide: [{
          id: GUIDE_ENTRY_ID,
          order: 30,
          title: () => t('tab.title'),
          description: () => t('guide.description'),
          icon: BookIcon,
        }],
      }))
      disposers.push(sidebarCtx.slots.inject('sidebar.right.pane.tab', () => sidebarCtx.slots.register({
        name: 'sidebar.right.pane.tab',
        key: TAB_KIND,
        locale: NS,
      }, (slotProps: { t?: Translate; useSessions?: MainPageProps['useSessions'] }) => {
        const sessions = sidebarCtx.sessions
        const uiSession = sidebarCtx.uiSession
        if (sessions === undefined || uiSession === undefined) {
          return <div role="alert" className="lr-draftActionError">学习助教需要 DSH 会话服务；当前入口不可用，未向主会话发送任何内容。</div>
        }
        return <LearningTutorTab t={slotProps.t ?? t} api={{ sessions, uiSession }} {...(slotProps.useSessions ? { useSessions: slotProps.useSessions } : {})} />
      })))
      disposers.push(sidebarCtx.slots.inject('sidebar.right.pane.tab.title', () => sidebarCtx.slots.register({
        name: 'sidebar.right.pane.tab.title',
        key: TAB_KIND,
        locale: NS,
      }, LessonTitle)))
    } catch (error) {
      for (const dispose of disposers.reverse()) {
        try {
          dispose()
        } catch {
          // Best effort during partial registration failure.
        }
      }
      throw error
    }

    const openedFor = new Set<string>()
    const sync = () => {
      const sessionId = controller.mounted.getSnapshot()
      if (sessionId === undefined || openedFor.has(sessionId)) return
      openedFor.add(sessionId)
      const opened = controller.openTabs.getSnapshot()
        .some(tab => tab.sessionId === sessionId && tab.kind === TAB_KIND)
      if (opened) return
      try {
        const active = controller.active()
        if (active !== undefined && active !== null && active.kind === 'guide') {
          controller.openTab(TAB_KIND, { replaceTab: active.id })
        } else {
          controller.openTab(TAB_KIND)
        }
      } catch (error) {
        console.warn('dsh-learning-tutor: could not open the lesson tab', error)
      }
    }
    const unsubscribe = controller.mounted.subscribe(sync)
    sync()

    sidebarCtx.effect(() => () => {
      unsubscribe()
      const mine = controller.openTabs.getSnapshot().filter(tab => tab.kind === TAB_KIND)
      for (const tab of mine) {
        try {
          controller.closeIn(tab.sessionId, tab.tabId)
        } catch (error) {
          console.warn('dsh-learning-tutor: could not close a lesson tab', error)
        }
      }
      for (const dispose of disposers.reverse()) {
        try {
          dispose()
        } catch {
          // Best effort during disposal.
        }
      }
    }, 'dsh-learning-tutor: sidebar tab and cleanup')
  })
}

/** Cordis Client entry: dictionaries, styles, the full-width page and the sidebar tab. */
export function apply(ctx: ClientContext): void {
  const t = ctx.locale.bind(NS)
  ctx.effect(() => ctx.locale.register(NS, { zh: ZH, en: EN }), 'dsh-learning-tutor: dictionaries')
  installStyles(ctx)
  registerMainEntry(ctx, t)
  registerSidebar(ctx, t)
}

