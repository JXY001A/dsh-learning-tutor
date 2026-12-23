import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { createPortal } from 'react-dom'
import {
  BUBBLE_EDGE_MARGIN,
  BUBBLE_GAP,
  NARROW_CONTAINER_WIDTH,
  PERSONAL_BUBBLE_COLORS,
  boxFromDomRect,
  boxFromElement,
  clampNumber,
  computePersonalBubbleLayout,
  estimateBubbleSize,
  normalizeBubbleText,
  truncateGraphemes,
  visibleBounds,
  visibleViewportBox,
  type Box,
  type BubbleCluster,
  type PersonalBubbleColor,
  type PersonalBubbleItem,
  type PersonalBubbleLayout,
  type PersonalBubbleOffset,
  type PersonalBubblesProps,
  type PlacedBubble,
} from '@/client/lib/personal-bubbles'

export type {
  PersonalBubbleColor,
  PersonalBubbleItem,
  PersonalBubbleOffset,
  PersonalBubblesProps,
}

const HOVER_DELAY_MS = 200
const DRAG_THRESHOLD = 4
const TOGGLE_SIZE = 24

const COLOR_LABELS: Record<PersonalBubbleColor, string> = {
  yellow: '黄',
  green: '绿',
  blue: '蓝',
  purple: '紫',
  red: '红',
}

interface DragSession {
  id: string
  pointerId: number | null
  startX: number
  startY: number
  dx: number
  dy: number
  dragging: boolean
  element: HTMLElement
  raf: number
  baseLeft: number
  baseTop: number
  baseWidth: number
  baseHeight: number
  anchor: Box
  detach: () => void
}

function AvatarGlyph() {
  return (
    <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true" focusable="false">
      <circle cx="8" cy="5.1" r="2.7" fill="currentColor" />
      <path d="M2.9 13.5c.7-2.6 2.6-3.9 5.1-3.9s4.4 1.3 5.1 3.9" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  )
}

function ToggleGlyph(props: { collapsed: boolean }) {
  const path = props.collapsed ? 'M3.5 6.2 8 10.7l4.5-4.5' : 'M3.5 9.8 8 5.3l4.5 4.5'
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false">
      <path d={path} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function LeaderLine(props: { bubble: PlacedBubble; dx: number; dy: number; overlayLeft: number; overlayTop: number; color: PersonalBubbleColor }) {
  const { bubble, dx, dy, overlayLeft, overlayTop } = props
  const anchorX = bubble.anchor.right - overlayLeft
  const anchorY = bubble.anchor.top - overlayTop
  const rectLeft = bubble.left + dx - overlayLeft
  const rectTop = bubble.top + dy - overlayTop
  const attachX = clampNumber(anchorX, rectLeft, rectLeft + bubble.width)
  const attachY = clampNumber(anchorY, rectTop, rectTop + bubble.height)
  const minX = Math.min(anchorX, attachX) - 3
  const minY = Math.min(anchorY, attachY) - 3
  const width = Math.abs(attachX - anchorX) + 6
  const height = Math.abs(attachY - anchorY) + 6
  return (
    <svg
      className="lr-pbLeader"
      data-personal-leader=""
      data-pb-color={props.color}
      aria-hidden="true"
      style={{ left: minX, top: minY, width, height }}
    >
      <line x1={anchorX - minX} y1={anchorY - minY} x2={attachX - minX} y2={attachY - minY} />
      <circle cx={attachX - minX} cy={attachY - minY} r={2.4} />
    </svg>
  )
}

export function PersonalBubbles(props: PersonalBubblesProps) {
  const { container, items } = props
  const overlayRef = useRef<HTMLDivElement | null>(null)
  const pillRefs = useRef(new Map<string, HTMLButtonElement>())
  const dragRef = useRef<DragSession | null>(null)
  const suppressClickRef = useRef(false)
  const hoverTimerRef = useRef<number | null>(null)
  const focusedIdRef = useRef<string | null>(null)

  const [measured, setMeasured] = useState<Record<string, { width: number; height: number }>>({})
  const [, bumpFrame] = useState(0)
  const [collapsedOverride, setCollapsedOverride] = useState<boolean | null>(null)
  const [expandedClusters, setExpandedClusters] = useState<string[]>([])
  const [pinnedId, setPinnedId] = useState<string | null>(null)
  const [hoverId, setHoverId] = useState<string | null>(null)
  const [tooltipId, setTooltipId] = useState<string | null>(null)
  const [draggingId, setDraggingId] = useState<string | null>(null)
  const [dragDelta, setDragDelta] = useState<{ id: string; dx: number; dy: number } | null>(null)
  const [optimistic, setOptimistic] = useState<Record<string, PersonalBubbleOffset | null>>({})

  const prevOffsetsRef = useRef(new Map<string, PersonalBubbleOffset | null>())

  const containerRect = boxFromElement(container)
  const overlayRect = overlayRef.current ? boxFromElement(overlayRef.current) : null
  const overlayLeft = overlayRect?.left ?? 0
  const overlayTop = overlayRect?.top ?? 0
  const viewport = visibleViewportBox()
  const bounds = visibleBounds(containerRect, viewport)
  const layoutWidth = containerRect.width > 0.5 ? containerRect.width : viewport.width
  const narrow = layoutWidth < NARROW_CONTAINER_WIDTH
  const avatarOnly = collapsedOverride ?? narrow

  const itemById = new Map<string, PersonalBubbleItem>()
  for (const item of items) itemById.set(item.id, item)

  const layoutItems = items.map(item => {
    const anchor = boxFromDomRect(item.getAnchor())
    const sizeKey = `${item.id}:${avatarOnly ? 'a' : 't'}`
    const measuredSize = measured[sizeKey]
    const size = measuredSize ?? estimateBubbleSize(item.text, avatarOnly)
    const offset = Object.prototype.hasOwnProperty.call(optimistic, item.id)
      ? optimistic[item.id] ?? null
      : item.offset ?? null
    return { id: item.id, anchor, size, offset }
  })
  const layout: PersonalBubbleLayout = computePersonalBubbleLayout({
    items: layoutItems,
    bounds,
    expandedClusters,
    gap: BUBBLE_GAP,
    margin: BUBBLE_EDGE_MARGIN,
  })

  const latestLayoutRef = useRef(layout)
  latestLayoutRef.current = layout
  const dragBounds = {
    left: bounds.left + BUBBLE_EDGE_MARGIN,
    top: bounds.top + BUBBLE_EDGE_MARGIN,
    right: Math.max(bounds.left + BUBBLE_EDGE_MARGIN, bounds.right - BUBBLE_EDGE_MARGIN),
    bottom: Math.max(bounds.top + BUBBLE_EDGE_MARGIN, bounds.bottom - BUBBLE_EDGE_MARGIN),
  }
  const latestDragBoundsRef = useRef(dragBounds)
  latestDragBoundsRef.current = dragBounds

  function clearHoverTimer() {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current)
      hoverTimerRef.current = null
    }
  }

  function detachSession(session: DragSession) {
    session.detach()
    if (session.raf) {
      cancelAnimationFrame(session.raf)
      session.raf = 0
    }
    session.element.style.transform = ''
    session.element.classList.remove('is-dragging')
    try {
      if (session.pointerId !== null) session.element.releasePointerCapture?.(session.pointerId)
    } catch {
      // pointer capture is best-effort
    }
  }

  function cancelDrag(session: DragSession) {
    detachSession(session)
    if (dragRef.current === session) dragRef.current = null
    suppressClickRef.current = session.dragging
    setDraggingId(current => (current === session.id ? null : current))
    setDragDelta(current => (current && current.id === session.id ? null : current))
  }

  function startDrag(event: ReactPointerEvent<HTMLDivElement>, bubble: PlacedBubble) {
    if (event.button !== 0 && event.pointerType !== 'touch') return
    const target = event.target as HTMLElement | null
    if (target?.closest('[data-pb-actions]')) return
    if (dragRef.current !== null) return
    event.stopPropagation()
    suppressClickRef.current = false
    const element = event.currentTarget
    const pointerId = typeof event.pointerId === 'number' ? event.pointerId : null
    const session: DragSession = {
      id: bubble.id,
      pointerId,
      startX: event.clientX,
      startY: event.clientY,
      dx: 0,
      dy: 0,
      dragging: false,
      element,
      raf: 0,
      baseLeft: bubble.left,
      baseTop: bubble.top,
      baseWidth: bubble.width,
      baseHeight: bubble.height,
      anchor: bubble.anchor,
      detach: () => undefined,
    }
    const matchesPointer = (ev: { pointerId?: number }) => session.pointerId === null
      || typeof ev.pointerId !== 'number'
      || ev.pointerId === session.pointerId
    const onMove = (ev: globalThis.PointerEvent) => {
      if (dragRef.current !== session || !matchesPointer(ev)) return
      let dx = ev.clientX - session.startX
      let dy = ev.clientY - session.startY
      if (!session.dragging) {
        if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return
        session.dragging = true
        session.element.classList.add('is-dragging')
        setDraggingId(session.id)
        try {
          if (pointerId !== null) element.setPointerCapture?.(pointerId)
        } catch {
          // pointer capture is best-effort
        }
      }
      const limits = latestDragBoundsRef.current
      if (limits.right >= limits.left) {
        dx = clampNumber(dx, limits.left - session.baseLeft, limits.right - (session.baseLeft + session.baseWidth))
      }
      if (limits.bottom >= limits.top) {
        dy = clampNumber(dy, limits.top - session.baseTop, limits.bottom - (session.baseTop + session.baseHeight))
      }
      session.dx = dx
      session.dy = dy
      if (ev.cancelable) ev.preventDefault()
      if (session.raf === 0) {
        session.raf = 1
        const frame = requestAnimationFrame(() => {
          session.raf = 0
          if (dragRef.current !== session) return
          session.element.style.transform = `translate3d(${Math.round(session.dx)}px, ${Math.round(session.dy)}px, 0)`
          setDragDelta({ id: session.id, dx: session.dx, dy: session.dy })
        })
        if (session.raf === 1) session.raf = frame
      }
    }
    const finish = (ev: globalThis.PointerEvent, cancelled: boolean) => {
      if (dragRef.current !== session || !matchesPointer(ev)) return
      const wasDragging = session.dragging
      const dx = cancelled ? 0 : session.dx
      const dy = cancelled ? 0 : session.dy
      detachSession(session)
      dragRef.current = null
      suppressClickRef.current = wasDragging
      if (wasDragging) {
        window.setTimeout(() => {
          suppressClickRef.current = false
        }, 0)
      }
      setDraggingId(current => (current === session.id ? null : current))
      setDragDelta(current => (current && current.id === session.id ? null : current))
      if (!wasDragging || cancelled) return
      const currentBubble = latestLayoutRef.current.bubbles.find(candidate => candidate.id === session.id)
      const anchor = currentBubble?.anchor ?? session.anchor
      const offset: PersonalBubbleOffset = {
        x: Math.round(session.baseLeft + dx - anchor.right),
        y: Math.round(session.baseTop + dy - anchor.top),
      }
      setOptimistic(prev => ({ ...prev, [session.id]: offset }))
      props.onMove(session.id, offset)
    }
    const onUp = (ev: globalThis.PointerEvent) => finish(ev, false)
    const onCancel = (ev: globalThis.PointerEvent) => finish(ev, true)
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault()
        cancelDrag(session)
      }
    }
    session.detach = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
      window.removeEventListener('keydown', onKeyDown, true)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
    window.addEventListener('keydown', onKeyDown, true)
    dragRef.current = session
  }

  function nudge(bubble: PlacedBubble, dx: number, dy: number) {
    const next: PersonalBubbleOffset = {
      x: Math.round(bubble.effectiveOffset.x + dx),
      y: Math.round(bubble.effectiveOffset.y + dy),
    }
    setOptimistic(prev => ({ ...prev, [bubble.id]: next }))
    props.onMove(bubble.id, next)
  }

  function resetBubble(id: string) {
    setOptimistic(prev => ({ ...prev, [id]: null }))
    setPinnedId(null)
    props.onMove(id, null)
  }

  function handlePillClick(event: ReactMouseEvent<HTMLButtonElement>, bubble: PlacedBubble) {
    if (suppressClickRef.current) {
      suppressClickRef.current = false
      event.preventDefault()
      event.stopPropagation()
      return
    }
    if (event.detail > 1) return
    event.stopPropagation()
    const next = pinnedId === bubble.id ? null : bubble.id
    setPinnedId(next)
    if (next !== null) {
      clearHoverTimer()
      setTooltipId(null)
    }
  }

  function handlePillKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>, bubble: PlacedBubble) {
    if (event.key === 'Escape') {
      setPinnedId(null)
      setTooltipId(null)
      clearHoverTimer()
      return
    }
    const step = event.shiftKey ? 10 : 1
    let dx = 0
    let dy = 0
    if (event.key === 'ArrowLeft') dx = -step
    else if (event.key === 'ArrowRight') dx = step
    else if (event.key === 'ArrowUp') dy = -step
    else if (event.key === 'ArrowDown') dy = step
    else return
    event.preventDefault()
    event.stopPropagation()
    nudge(bubble, dx, dy)
  }

  function handleEnter(id: string, truncated: boolean) {
    setHoverId(id)
    clearHoverTimer()
    if (!truncated) return
    hoverTimerRef.current = window.setTimeout(() => {
      hoverTimerRef.current = null
      setTooltipId(id)
    }, HOVER_DELAY_MS)
  }

  function handleLeave(id: string) {
    setHoverId(current => (current === id ? null : current))
    clearHoverTimer()
    if (focusedIdRef.current !== id) {
      setTooltipId(current => (current === id ? null : current))
    }
  }

  function handleFocus(id: string, truncated: boolean) {
    focusedIdRef.current = id
    clearHoverTimer()
    if (truncated) setTooltipId(id)
  }

  function handleBlur(id: string) {
    if (focusedIdRef.current === id) focusedIdRef.current = null
    setTooltipId(current => (current === id ? null : current))
  }

  function toggleCluster(id: string) {
    setExpandedClusters(current => (current.includes(id) ? current.filter(value => value !== id) : [...current, id]))
  }

  useLayoutEffect(() => {
    bumpFrame(value => value + 1)
  }, [container])

  // Runs after every render so new/removed pills are measured; state only changes when a size actually changed.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const overlay = overlayRef.current
    if (overlay && containerRect.width > 0.5 && containerRect.height > 0.5) {
      const overlayBox = boxFromElement(overlay)
      const dx = containerRect.left + container.clientLeft - overlayBox.left
      const dy = containerRect.top + container.clientTop - overlayBox.top
      if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
        overlay.style.left = `${(Number.parseFloat(overlay.style.left) || 0) + dx}px`
        overlay.style.top = `${(Number.parseFloat(overlay.style.top) || 0) + dy}px`
        bumpFrame(value => value + 1)
      }
    }
    let changed = false
    const next = { ...measured }
    for (const [id, element] of pillRefs.current) {
      if (!element.isConnected) continue
      const rect = element.getBoundingClientRect()
      if (!(rect.width > 0) || !(rect.height > 0)) continue
      const key = `${id}:${avatarOnly ? 'a' : 't'}`
      const width = Math.round(rect.width)
      const height = Math.round(rect.height)
      const prev = next[key]
      if (!prev || prev.width !== width || prev.height !== height) {
        next[key] = { width, height }
        changed = true
      }
    }
    if (changed) setMeasured(next)
  })

  useEffect(() => {
    let raf = 0
    let alive = true
    const schedule = () => {
      if (!alive || raf !== 0) return
      raf = 1
      const frame = requestAnimationFrame(() => {
        raf = 0
        if (alive) bumpFrame(value => value + 1)
      })
      if (raf === 1) raf = frame
    }
    const visual = window.visualViewport
    window.addEventListener('scroll', schedule, true)
    window.addEventListener('resize', schedule)
    visual?.addEventListener('resize', schedule)
    visual?.addEventListener('scroll', schedule)
    window.addEventListener('lr:tutor-layout', schedule)
    window.addEventListener('lr:annotation-layout', schedule)
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule)
    observer?.observe(container)
    const fonts = (document as Document & { fonts?: FontFaceSet }).fonts
    fonts?.ready.then(schedule).catch(() => undefined)
    return () => {
      alive = false
      if (raf !== 0) cancelAnimationFrame(raf)
      window.removeEventListener('scroll', schedule, true)
      window.removeEventListener('resize', schedule)
      visual?.removeEventListener('resize', schedule)
      visual?.removeEventListener('scroll', schedule)
      window.removeEventListener('lr:tutor-layout', schedule)
      window.removeEventListener('lr:annotation-layout', schedule)
      observer?.disconnect()
    }
  }, [container])

  useEffect(() => {
    const current = new Map<string, PersonalBubbleOffset | null>()
    const ids = new Set<string>()
    for (const item of items) {
      ids.add(item.id)
      current.set(item.id, item.offset ?? null)
    }
    setOptimistic(prev => {
      const keys = Object.keys(prev)
      if (keys.length === 0) return prev
      let changed = false
      const next = { ...prev }
      for (const key of keys) {
        if (!ids.has(key)) {
          delete next[key]
          changed = true
          continue
        }
        const hadPrev = prevOffsetsRef.current.has(key)
        const prevProp = prevOffsetsRef.current.get(key) ?? null
        const currentProp = current.get(key) ?? null
        if (hadPrev && prevProp !== currentProp) {
          delete next[key]
          changed = true
        }
      }
      return changed ? next : prev
    })
    prevOffsetsRef.current = current
  }, [items])

  useEffect(() => {
    if (pinnedId !== null && !items.some(item => item.id === pinnedId)) setPinnedId(null)
  }, [items, pinnedId])

  useEffect(() => {
    if (pinnedId === null) return
    const onDown = (event: globalThis.PointerEvent) => {
      const target = event.target as Element | null
      const bubbleEl = target?.closest?.('[data-personal-bubble]')
      if (bubbleEl && bubbleEl.getAttribute('data-personal-bubble') === pinnedId) return
      setPinnedId(null)
    }
    document.addEventListener('pointerdown', onDown, true)
    return () => document.removeEventListener('pointerdown', onDown, true)
  }, [pinnedId])

  useEffect(() => () => {
    clearHoverTimer()
    const session = dragRef.current
    if (session) {
      detachSession(session)
      dragRef.current = null
    }
  }, [])

  const leaderBubbleId = draggingId ?? hoverId
  const leaderBubble = leaderBubbleId === null ? undefined : layout.bubbles.find(bubble => bubble.id === leaderBubbleId)
  const leaderColor = leaderBubble ? itemById.get(leaderBubble.id)?.color ?? 'yellow' : 'yellow'
  const leaderDx = dragDelta && leaderBubble && dragDelta.id === leaderBubble.id ? dragDelta.dx : 0
  const leaderDy = dragDelta && leaderBubble && dragDelta.id === leaderBubble.id ? dragDelta.dy : 0

  const toggleLeft = (containerRect.width > 0.5 ? containerRect.right : viewport.right) - overlayLeft - TOGGLE_SIZE - 8
  const toggleTop = (containerRect.height > 0.5 ? containerRect.top : viewport.top) - overlayTop + 8

  const renderBubble = (bubble: PlacedBubble) => {
    const item = itemById.get(bubble.id)
    if (!item) return null
    const { text: shownText, truncated } = truncateGraphemes(item.text)
    const fullText = normalizeBubbleText(item.text)
    const pinned = pinnedId === bubble.id
    const isDragging = draggingId === bubble.id
    const color = item.color
    const actionsAbove = bubble.top + bubble.height + 124 > bounds.bottom
    const actionsEnd = bubble.left + 224 > bounds.right
    return (
      <div
        key={bubble.id}
        className={'lr-pbBubble' + (isDragging ? ' is-dragging' : '') + (pinned ? ' is-pinned' : '')}
        data-personal-bubble={bubble.id}
        data-personal-drag=""
        data-pb-color={color}
        data-pb-avatar-only={avatarOnly ? '' : undefined}
        data-pb-cluster-item={bubble.clusterId}
        style={{ left: bubble.left - overlayLeft, top: bubble.top - overlayTop, zIndex: pinned || isDragging ? 5 : 1 }}
        onPointerDown={event => startDrag(event, bubble)}
        onPointerEnter={() => handleEnter(bubble.id, truncated)}
        onPointerLeave={() => handleLeave(bubble.id)}
        onKeyDown={event => {
          if (event.key !== 'Escape') return
          setPinnedId(null)
          setTooltipId(null)
          clearHoverTimer()
        }}
      >
        <button
          ref={node => {
            if (node) pillRefs.current.set(bubble.id, node)
            else pillRefs.current.delete(bubble.id)
          }}
          type="button"
          className="lr-pbPill"
          aria-label={avatarOnly ? fullText : undefined}
          aria-expanded={pinned}
          aria-haspopup="true"
          onClick={event => handlePillClick(event, bubble)}
          onDoubleClick={event => {
            event.preventDefault()
            event.stopPropagation()
            setPinnedId(null)
            props.onEdit(bubble.id)
          }}
          onKeyDown={event => handlePillKeyDown(event, bubble)}
          onFocus={() => handleFocus(bubble.id, truncated)}
          onBlur={() => handleBlur(bubble.id)}
        >
          <span className="lr-pbAvatar" aria-hidden="true"><AvatarGlyph /></span>
          <span className="lr-pbText">{shownText}</span>
        </button>
        {pinned ? (
          <div
            className={'lr-pbActions' + (actionsAbove ? ' is-above' : '') + (actionsEnd ? ' is-end' : '')}
            data-pb-actions=""
            role="group"
            aria-label="个人标注操作"
          >
            <button type="button" className="lr-pbAction" data-pb-action="edit" onClick={() => props.onEdit(bubble.id)}>编辑</button>
            <button type="button" className="lr-pbAction" data-pb-action="delete" onClick={() => props.onDelete(bubble.id)}>删除</button>
            <button type="button" className="lr-pbAction lr-pbAsk" data-personal-ask="" data-pb-action="ask" onClick={() => props.onAsk(bubble.id)}>问猫</button>
            <span className="lr-pbSwatches" role="group" aria-label="换色">
              {PERSONAL_BUBBLE_COLORS.map(option => (
                <button
                  key={option}
                  type="button"
                  className="lr-pbSwatch"
                  data-pb-color={option}
                  data-pb-swatch={option}
                  data-pb-action="color"
                  aria-label={'换为' + COLOR_LABELS[option] + '色'}
                  aria-pressed={option === color}
                  onClick={() => props.onColor(bubble.id, option)}
                />
              ))}
            </span>
            <button type="button" className="lr-pbAction" data-pb-action="reset" onClick={() => resetBubble(bubble.id)}>复位</button>
          </div>
        ) : null}
        {tooltipId === bubble.id && truncated && !pinned ? (
          <div className={'lr-pbTooltip' + (actionsAbove ? ' is-above' : '')} role="tooltip" data-personal-tooltip="">{fullText}</div>
        ) : null}
      </div>
    )
  }

  const renderCluster = (cluster: BubbleCluster) => {
    const members = cluster.itemIds.map(id => itemById.get(id)).filter((item): item is PersonalBubbleItem => item !== undefined)
    const color = members[0]?.color ?? 'yellow'
    const expanded = expandedClusters.includes(cluster.id)
    return (
      <div
        key={cluster.id}
        className="lr-pbBubble lr-pbCluster"
        data-pb-color={color}
        style={{ left: cluster.left - overlayLeft, top: cluster.top - overlayTop, zIndex: expanded ? 6 : 2 }}
      >
        <button
          type="button"
          className="lr-pbClusterBtn"
          data-personal-cluster={cluster.id}
          aria-expanded={expanded}
          aria-haspopup="true"
          aria-label={cluster.itemIds.length + ' 条个人标注'}
          onClick={() => toggleCluster(cluster.id)}
        >
          <span className="lr-pbClusterAvatars" aria-hidden="true">
            {members.slice(0, 3).map((item, index) => (
              <span
                key={item.id}
                className="lr-pbAvatar lr-pbClusterAvatar"
                data-pb-color={item.color}
                style={{ marginLeft: index === 0 ? 0 : -8 }}
              >
                <AvatarGlyph />
              </span>
            ))}
          </span>
          <span className="lr-pbClusterCount">+{cluster.itemIds.length}</span>
        </button>
      </div>
    )
  }

  return createPortal(
    <div ref={overlayRef} className="lr-pbOverlay lr-portal" data-pb-overlay="">
      {items.length > 0 ? (
        <button
          type="button"
          className="lr-pbToggle"
          data-toggle-personal=""
          aria-expanded={!avatarOnly}
          aria-label={avatarOnly ? '展开个人标注' : '收起个人标注为头像'}
          title={avatarOnly ? '展开个人标注' : '收起个人标注为头像'}
          style={{ left: toggleLeft, top: toggleTop }}
          onClick={() => setCollapsedOverride(!avatarOnly)}
        >
          <ToggleGlyph collapsed={avatarOnly} />
        </button>
      ) : null}
      {leaderBubble ? (
        <LeaderLine
          bubble={leaderBubble}
          dx={leaderDx}
          dy={leaderDy}
          overlayLeft={overlayLeft}
          overlayTop={overlayTop}
          color={leaderColor}
        />
      ) : null}
      {layout.bubbles.map(renderBubble)}
      {layout.clusters.map(renderCluster)}
    </div>,
    container,
  )
}

export default PersonalBubbles
