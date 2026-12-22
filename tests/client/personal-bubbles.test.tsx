// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PersonalBubbles } from '@/client/components/PersonalBubbles'
import {
  computePersonalBubbleLayout,
  estimateBubbleSize,
  makeBox,
  truncateGraphemes,
  type PersonalBubbleItem,
  type PersonalBubblesProps,
} from '@/client/lib/personal-bubbles'

function domRect(left: number, top: number, width: number, height: number): DOMRect {
  const right = left + width
  const bottom = top + height
  return {
    left,
    top,
    right,
    bottom,
    width,
    height,
    x: left,
    y: top,
    toJSON: () => ({ left, top, right, bottom, width, height, x: left, y: top }),
  } as DOMRect
}

const LONG_TEXT = '一二三四五六七八九十'.repeat(2) + '第二十一二三四五'
const SHORT_TEXT = '测试标注'

function shortItem(overrides: Partial<PersonalBubbleItem> = {}): PersonalBubbleItem {
  return {
    id: 'b1',
    text: SHORT_TEXT,
    color: 'yellow',
    getAnchor: () => domRect(100, 100, 120, 20),
    ...overrides,
  }
}

let containers: HTMLElement[] = []

function mount(options: { items?: PersonalBubbleItem[]; containerRect?: DOMRect } = {}) {
  const container = document.createElement('div')
  document.body.appendChild(container)
  containers.push(container)
  if (options.containerRect) {
    container.getBoundingClientRect = () => options.containerRect as DOMRect
  }
  const callbacks = {
    onMove: vi.fn(),
    onColor: vi.fn(),
    onEdit: vi.fn(),
    onDelete: vi.fn(),
    onAsk: vi.fn(),
  }
  const props: PersonalBubblesProps = {
    container,
    items: options.items ?? [shortItem()],
    ...callbacks,
  }
  const view = render(<PersonalBubbles {...props} />)
  return { container, callbacks, props, view }
}

beforeEach(() => {
  let frameId = 0
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frameId += 1
    callback(frameId)
    return frameId
  })
  vi.stubGlobal('cancelAnimationFrame', (_id: number) => undefined)
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  for (const node of containers) node.remove()
  containers = []
})

describe('personal bubble text helpers', () => {
  it('truncates by grapheme at 20 and appends an ellipsis only when needed', () => {
    expect(truncateGraphemes('短文本')).toEqual({ text: '短文本', truncated: false })
    const exact = '一二三四五六七八九十'.repeat(2)
    expect(truncateGraphemes(exact)).toEqual({ text: exact, truncated: false })
    const truncated = truncateGraphemes(LONG_TEXT)
    expect(truncated.truncated).toBe(true)
    expect(truncated.text).toBe(exact + '…')
    expect(Array.from(truncated.text).length).toBe(21)
  })

  it('does not split ZWJ emoji clusters or combining marks', () => {
    const family = '👨‍👩‍👧‍👦'
    const result = truncateGraphemes(family.repeat(21))
    expect(result.truncated).toBe(true)
    expect(result.text).toBe(family.repeat(20) + '…')
    const combining = 'e\u0301'.repeat(21)
    const truncatedCombining = truncateGraphemes(combining)
    expect(truncatedCombining.text).toBe('e\u0301'.repeat(20) + '…')
  })

  it('flattens newlines and repeated whitespace into one line', () => {
    expect(truncateGraphemes('  第一行\n\n第二行\t收尾  ')).toEqual({ text: '第一行 第二行 收尾', truncated: false })
  })

  it('estimates an avatar-only pill as a square and a full pill wider than the avatar', () => {
    expect(estimateBubbleSize(LONG_TEXT, true)).toEqual({ width: 26, height: 26 })
    const full = estimateBubbleSize(LONG_TEXT, false)
    expect(full.height).toBe(26)
    expect(full.width).toBeGreaterThan(estimateBubbleSize('短', false).width)
  })
})

describe('personal bubble layout', () => {
  const bounds = makeBox(0, 0, 800, 600)
  const anchor = makeBox(100, 100, 200, 20)
  const size = { width: 80, height: 26 }

  it('prefers the right side whitespace at the last line top-right corner', () => {
    const layout = computePersonalBubbleLayout({
      items: [{ id: 'a', anchor, size, offset: null }],
      bounds,
    })
    expect(layout.bubbles).toHaveLength(1)
    const placed = layout.bubbles[0]!
    expect({ left: placed.left, top: placed.top }).toEqual({ left: 306, top: 100 })
    expect(placed.effectiveOffset).toEqual({ x: 6, y: 0 })
    expect(placed.auto).toBe(true)
    expect(placed.clamped).toBe(false)
  })

  it('falls back to the left side when the right side cannot fit inside bounds', () => {
    const layout = computePersonalBubbleLayout({
      items: [{ id: 'a', anchor, size, offset: null }],
      bounds: makeBox(0, 0, 360, 600),
    })
    const placed = layout.bubbles[0]!
    expect({ left: placed.left, top: placed.top }).toEqual({ left: 14, top: 100 })
  })

  it('staggers a second bubble at the same anchor below the first one', () => {
    const layout = computePersonalBubbleLayout({
      items: [
        { id: 'a', anchor, size, offset: null },
        { id: 'b', anchor, size, offset: null },
      ],
      bounds,
    })
    expect(layout.bubbles).toHaveLength(2)
    const [first, second] = layout.bubbles
    expect({ left: first!.left, top: first!.top }).toEqual({ left: 306, top: 100 })
    expect({ left: second!.left, top: second!.top }).toEqual({ left: 306, top: 132 })
  })

  it('aggregates bubbles that cannot be staggered into a cluster and expands them on demand', () => {
    const tightBounds = makeBox(0, 0, 200, 70)
    const tightAnchor = makeBox(10, 10, 160, 44)
    const clusterSizeInput = { width: 121, height: 26 }
    const items = [
      { id: 'a', anchor: tightAnchor, size: clusterSizeInput, offset: null },
      { id: 'b', anchor: tightAnchor, size: clusterSizeInput, offset: null },
    ]
    const layout = computePersonalBubbleLayout({ items, bounds: tightBounds })
    expect(layout.bubbles).toHaveLength(0)
    expect(layout.clusters).toHaveLength(1)
    const cluster = layout.clusters[0]!
    expect(cluster.itemIds).toEqual(['a', 'b'])
    expect(cluster.left).toBeGreaterThanOrEqual(6)
    expect(cluster.left + cluster.width).toBeLessThanOrEqual(194)
    expect(cluster.top).toBeGreaterThanOrEqual(6)
    expect(cluster.top + cluster.height).toBeLessThanOrEqual(64)

    const expanded = computePersonalBubbleLayout({
      items,
      bounds: tightBounds,
      expandedClusters: [cluster.id],
    })
    expect(expanded.clusters).toHaveLength(1)
    expect(expanded.bubbles.map(bubble => bubble.id)).toEqual(['a', 'b'])
    for (const bubble of expanded.bubbles) {
      expect(bubble.clusterId).toBe(cluster.id)
      expect(bubble.left).toBeGreaterThanOrEqual(6)
      expect(bubble.left + bubble.width).toBeLessThanOrEqual(194)
      expect(bubble.top).toBeGreaterThanOrEqual(6)
      expect(bubble.top + bubble.height).toBeLessThanOrEqual(64)
    }
  })

  it('keeps saved offsets but clamps the displayed position only while the bounds are smaller', () => {
    const savedOffset = { x: 500, y: 10 }
    const small = computePersonalBubbleLayout({
      items: [{ id: 'a', anchor, size, offset: savedOffset }],
      bounds: makeBox(0, 0, 500, 400),
    })
    const clamped = small.bubbles[0]!
    expect({ left: clamped.left, top: clamped.top }).toEqual({ left: 414, top: 110 })
    expect(clamped.clamped).toBe(true)
    expect(clamped.offset).toEqual(savedOffset)
    expect(clamped.effectiveOffset).toEqual({ x: 114, y: 10 })

    const wide = computePersonalBubbleLayout({
      items: [{ id: 'a', anchor, size, offset: savedOffset }],
      bounds: makeBox(0, 0, 1000, 400),
    })
    const restored = wide.bubbles[0]!
    expect({ left: restored.left, top: restored.top }).toEqual({ left: 800, top: 110 })
    expect(restored.clamped).toBe(false)
    expect(restored.offset).toEqual(savedOffset)
  })

  it('hides items whose anchor is missing', () => {
    const layout = computePersonalBubbleLayout({
      items: [
        { id: 'gone', anchor: null, size, offset: null },
        { id: 'shown', anchor, size, offset: null },
      ],
      bounds,
    })
    expect(layout.hiddenIds).toEqual(['gone'])
    expect(layout.bubbles.map(bubble => bubble.id)).toEqual(['shown'])
  })
})

describe('PersonalBubbles component', () => {
  it('renders the contract attributes, color, avatar and 20-grapheme truncated single line', () => {
    const { container } = mount({ items: [shortItem({ id: 'note-1', text: LONG_TEXT, color: 'green' })] })
    const bubble = container.querySelector('[data-personal-bubble="note-1"]')
    expect(bubble).not.toBeNull()
    expect(bubble!.hasAttribute('data-personal-drag')).toBe(true)
    expect(bubble!.getAttribute('data-pb-color')).toBe('green')
    expect(container.querySelector('[data-toggle-personal]')).not.toBeNull()
    const text = bubble!.querySelector('.lr-pbText')!
    expect(text.textContent).toBe('一二三四五六七八九十'.repeat(2) + '…')
    expect(bubble!.querySelector('.lr-pbAvatar svg')).not.toBeNull()
    expect(bubble!.querySelector('.lr-pbPill')!.getAttribute('aria-expanded')).toBe('false')
  })

  it('pins the action row on click and wires edit, delete, ask, color and reset', () => {
    const { container, callbacks } = mount()
    const pill = container.querySelector('[data-personal-bubble="b1"] .lr-pbPill')!
    fireEvent.click(pill)
    expect(container.querySelector('[data-pb-actions]')).not.toBeNull()
    expect(pill.getAttribute('aria-expanded')).toBe('true')
    expect(container.querySelector('[data-personal-ask]')).not.toBeNull()

    fireEvent.click(container.querySelector('[data-pb-action="edit"]')!)
    expect(callbacks.onEdit).toHaveBeenCalledWith('b1')
    fireEvent.click(container.querySelector('[data-pb-action="delete"]')!)
    expect(callbacks.onDelete).toHaveBeenCalledWith('b1')
    fireEvent.click(container.querySelector('[data-personal-ask]')!)
    expect(callbacks.onAsk).toHaveBeenCalledWith('b1')
    fireEvent.click(container.querySelector('[data-pb-swatch="blue"]')!)
    expect(callbacks.onColor).toHaveBeenCalledWith('b1', 'blue')
    fireEvent.click(container.querySelector('[data-pb-action="reset"]')!)
    expect(callbacks.onMove).toHaveBeenCalledWith('b1', null)
    expect(container.querySelector('[data-pb-actions]')).toBeNull()

    fireEvent.click(pill)
    expect(container.querySelector('[data-pb-actions]')).not.toBeNull()
    fireEvent.pointerDown(document.body)
    expect(container.querySelector('[data-pb-actions]')).toBeNull()
  })

  it('edits on double click and closes pin state with Escape', () => {
    const { container, callbacks } = mount()
    const pill = container.querySelector('[data-personal-bubble="b1"] .lr-pbPill')!
    fireEvent.doubleClick(pill)
    expect(callbacks.onEdit).toHaveBeenCalledWith('b1')
    fireEvent.click(pill)
    expect(container.querySelector('[data-pb-actions]')).not.toBeNull()
    fireEvent.keyDown(pill, { key: 'Escape' })
    expect(container.querySelector('[data-pb-actions]')).toBeNull()
  })

  it('shows the full text after about 200ms hover or immediately on focus when truncated', () => {
    const { container } = mount({ items: [shortItem({ id: 'b1', text: LONG_TEXT })] })
    vi.useFakeTimers()
    const wrapper = container.querySelector('[data-personal-bubble="b1"]')!
    const pill = wrapper.querySelector('.lr-pbPill')!
    expect(container.querySelector('[data-personal-tooltip]')).toBeNull()
    fireEvent.pointerEnter(wrapper)
    expect(container.querySelector('[data-personal-tooltip]')).toBeNull()
    act(() => {
      vi.advanceTimersByTime(199)
    })
    expect(container.querySelector('[data-personal-tooltip]')).toBeNull()
    act(() => {
      vi.advanceTimersByTime(1)
    })
    const tooltip = container.querySelector('[data-personal-tooltip]')
    expect(tooltip).not.toBeNull()
    expect(tooltip!.textContent).toBe(LONG_TEXT)
    expect(tooltip!.getAttribute('role')).toBe('tooltip')
    fireEvent.pointerLeave(wrapper)
    expect(container.querySelector('[data-personal-tooltip]')).toBeNull()
    fireEvent.focus(pill)
    expect(container.querySelector('[data-personal-tooltip]')).not.toBeNull()
    fireEvent.blur(pill)
    expect(container.querySelector('[data-personal-tooltip]')).toBeNull()
  })

  it('does not show a tooltip for text that fits within 20 graphemes', () => {
    const { container } = mount()
    const wrapper = container.querySelector('[data-personal-bubble="b1"]')!
    fireEvent.pointerEnter(wrapper)
    fireEvent.focus(wrapper.querySelector('.lr-pbPill')!)
    expect(container.querySelector('[data-personal-tooltip]')).toBeNull()
  })

  it('shows the leader line only while hovering or dragging', () => {
    const { container } = mount()
    const wrapper = container.querySelector('[data-personal-bubble="b1"]')!
    const pill = wrapper.querySelector('.lr-pbPill')!
    expect(container.querySelector('[data-personal-leader]')).toBeNull()
    fireEvent.pointerEnter(wrapper)
    expect(container.querySelector('[data-personal-leader]')).not.toBeNull()
    fireEvent.pointerLeave(wrapper)
    expect(container.querySelector('[data-personal-leader]')).toBeNull()
    fireEvent.pointerDown(pill, { clientX: 400, clientY: 110, button: 0, pointerId: 1, pointerType: 'mouse' })
    fireEvent.pointerMove(window, { clientX: 420, clientY: 125, pointerId: 1 })
    expect(container.querySelector('[data-personal-leader]')).not.toBeNull()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(container.querySelector('[data-personal-leader]')).toBeNull()
  })

  it('drags with a rAF transform, reports the offset relative to the anchor corner on release, and clears the transform', () => {
    const { container, callbacks } = mount()
    const wrapper = container.querySelector('[data-personal-bubble="b1"]') as HTMLElement
    const pill = wrapper.querySelector('.lr-pbPill')!
    expect(wrapper.style.left).toBe('226px')
    expect(wrapper.style.top).toBe('100px')

    fireEvent.pointerDown(pill, { clientX: 400, clientY: 110, button: 0, pointerId: 1, pointerType: 'mouse' })
    fireEvent.pointerMove(window, { clientX: 420, clientY: 125, pointerId: 1 })
    expect(wrapper.style.transform).toBe('translate3d(20px, 15px, 0px)')
    expect(wrapper.classList.contains('is-dragging')).toBe(true)
    fireEvent.pointerUp(window, { clientX: 420, clientY: 125, pointerId: 1 })

    expect(callbacks.onMove).toHaveBeenCalledTimes(1)
    expect(callbacks.onMove).toHaveBeenCalledWith('b1', { x: 26, y: 15 })
    expect(wrapper.style.transform).toBe('')
    expect(wrapper.classList.contains('is-dragging')).toBe(false)
    expect(wrapper.style.left).toBe('246px')
    expect(wrapper.style.top).toBe('115px')
  })

  it('ignores small pointer movement so a click still pins instead of dragging', () => {
    const { container, callbacks } = mount()
    const wrapper = container.querySelector('[data-personal-bubble="b1"]') as HTMLElement
    const pill = wrapper.querySelector('.lr-pbPill')!
    fireEvent.pointerDown(pill, { clientX: 400, clientY: 110, button: 0, pointerId: 1, pointerType: 'mouse' })
    fireEvent.pointerMove(window, { clientX: 402, clientY: 111, pointerId: 1 })
    expect(wrapper.style.transform).toBe('')
    fireEvent.pointerUp(window, { clientX: 402, clientY: 111, pointerId: 1 })
    expect(callbacks.onMove).not.toHaveBeenCalled()
    fireEvent.click(pill)
    expect(container.querySelector('[data-pb-actions]')).not.toBeNull()
  })

  it('cancels an active drag on Escape without calling onMove', () => {
    const { container, callbacks } = mount()
    const wrapper = container.querySelector('[data-personal-bubble="b1"]') as HTMLElement
    const pill = wrapper.querySelector('.lr-pbPill')!
    fireEvent.pointerDown(pill, { clientX: 400, clientY: 110, button: 0, pointerId: 1, pointerType: 'mouse' })
    fireEvent.pointerMove(window, { clientX: 440, clientY: 140, pointerId: 1 })
    expect(wrapper.style.transform).toBe('translate3d(40px, 30px, 0px)')
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(wrapper.style.transform).toBe('')
    expect(callbacks.onMove).not.toHaveBeenCalled()
  })

  it('supports keyboard arrow nudging and reports offsets relative to the anchor corner', () => {
    const { container, callbacks } = mount()
    const pill = container.querySelector('[data-personal-bubble="b1"] .lr-pbPill')!
    fireEvent.focus(pill)
    fireEvent.keyDown(pill, { key: 'ArrowRight' })
    expect(callbacks.onMove).toHaveBeenLastCalledWith('b1', { x: 7, y: 0 })
    fireEvent.keyDown(pill, { key: 'ArrowDown', shiftKey: true })
    expect(callbacks.onMove).toHaveBeenLastCalledWith('b1', { x: 7, y: 10 })
    fireEvent.keyDown(pill, { key: 'ArrowLeft' })
    expect(callbacks.onMove).toHaveBeenLastCalledWith('b1', { x: 6, y: 10 })
  })

  it('follows the anchor when the container scrolls', () => {
    let anchor = domRect(100, 100, 100, 20)
    const item = shortItem({ getAnchor: () => anchor })
    const { container } = mount({ items: [item] })
    const wrapper = container.querySelector('[data-personal-bubble="b1"]') as HTMLElement
    expect(wrapper.style.left).toBe('206px')
    expect(wrapper.style.top).toBe('100px')
    anchor = domRect(100, 60, 100, 20)
    act(() => {
      fireEvent.scroll(window)
    })
    expect(wrapper.style.top).toBe('60px')
    expect(wrapper.style.left).toBe('206px')
  })

  it('clamps saved offsets temporarily on container resize without overwriting the saved value', () => {
    const containerRect = domRect(0, 0, 600, 400)
    const item = shortItem({ offset: { x: 500, y: 10 }, getAnchor: () => domRect(100, 100, 200, 20) })
    const { container, callbacks } = mount({ items: [item], containerRect })
    const wrapper = container.querySelector('[data-personal-bubble="b1"]') as HTMLElement
    expect(wrapper.style.left).toBe('509px')
    expect(wrapper.style.top).toBe('110px')
    expect(callbacks.onMove).not.toHaveBeenCalled()

    const div = container.querySelector('[data-pb-overlay]')!.parentElement!
    div.getBoundingClientRect = () => domRect(0, 0, 1000, 600)
    act(() => {
      fireEvent.resize(window)
    })
    expect(wrapper.style.left).toBe('800px')
    expect(wrapper.style.top).toBe('110px')
    expect(callbacks.onMove).not.toHaveBeenCalled()

    div.getBoundingClientRect = () => domRect(0, 0, 600, 400)
    act(() => {
      fireEvent.resize(window)
    })
    expect(wrapper.style.left).toBe('509px')
    expect(callbacks.onMove).not.toHaveBeenCalled()
  })

  it('collapses to avatars on a narrow container and toggles with data-toggle-personal', () => {
    const { container } = mount({
      items: [shortItem({ getAnchor: () => domRect(80, 60, 120, 20) })],
      containerRect: domRect(0, 0, 400, 300),
    })
    const wrapper = container.querySelector('[data-personal-bubble="b1"]') as HTMLElement
    const toggle = container.querySelector('[data-toggle-personal]')!
    expect(wrapper.hasAttribute('data-pb-avatar-only')).toBe(true)
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(toggle)
    expect(wrapper.hasAttribute('data-pb-avatar-only')).toBe(false)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(toggle)
    expect(wrapper.hasAttribute('data-pb-avatar-only')).toBe(true)
  })

  it('renders a cluster when bubbles cannot be staggered and expands its members on click', () => {
    const clusterAnchor = () => domRect(10, 10, 160, 44)
    const { container } = mount({
      items: [
        shortItem({ id: 'c1', text: '个人标注一', getAnchor: clusterAnchor }),
        shortItem({ id: 'c2', text: '个人标注二', getAnchor: clusterAnchor }),
      ],
      containerRect: domRect(0, 0, 200, 70),
    })
    const clusterButton = container.querySelector('[data-personal-cluster]')
    expect(clusterButton).not.toBeNull()
    expect(container.querySelectorAll('[data-personal-bubble]')).toHaveLength(0)
    expect(clusterButton!.textContent).toContain('+2')
    fireEvent.click(clusterButton!)
    const members = container.querySelectorAll('[data-personal-bubble]')
    expect(members).toHaveLength(2)
    expect(Array.from(members).map(node => node.getAttribute('data-personal-bubble'))).toEqual(['c1', 'c2'])
    fireEvent.click(clusterButton!)
    expect(container.querySelectorAll('[data-personal-bubble]')).toHaveLength(0)
  })

  it('hides bubbles whose anchor lookup returns null', () => {
    const { container } = mount({ items: [shortItem({ getAnchor: () => null })] })
    expect(container.querySelector('[data-personal-bubble]')).toBeNull()
    expect(container.querySelector('[data-toggle-personal]')).not.toBeNull()
  })
})
