import { makePerformanceAnnotations, SAMPLE_DATA } from './sample-data.mjs'

const sample = (id) => {
  const annotation = SAMPLE_DATA.annotations.find((entry) => entry.id === id)
  if (!annotation) throw new Error(`Unknown fixed annotation sample: ${id}`)
  return annotation
}

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

function same(actual, expected, message) {
  assert(actual === expected, `${message}: expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`)
}

function finiteRect(rect, label) {
  assert(rect && ['x', 'y', 'width', 'height'].every((key) => Number.isFinite(rect[key])), `${label} must have finite x/y/width/height`)
  assert(rect.width > 0 && rect.height > 0, `${label} must have positive dimensions`)
}

function timingSamples(result, count) {
  for (const key of ['frameMs', 'scrollMs', 'dragMs']) {
    assert(Array.isArray(result?.[key]) && result[key].length > 0, `${count}-bubble ${key} timing samples are required`)
    assert(result[key].every((value) => Number.isFinite(value) && value >= 0), `${count}-bubble ${key} timings must be finite non-negative milliseconds`)
  }
}

const cases = [
  {
    id: 'text-20-and-21',
    requires: ['mount', 'readBubble'],
    async run(adapter) {
      await adapter.mount({ annotations: [sample('text-20'), sample('text-21')] })
      for (const id of ['text-20', 'text-21']) same((await adapter.readBubble(id)).text, sample(id).text, `${id} text round-trip`)
    },
  },
  {
    id: 'emoji-text',
    requires: ['mount', 'readBubble'],
    async run(adapter) {
      await adapter.mount({ annotations: [sample('emoji-text')] })
      same((await adapter.readBubble('emoji-text')).text, sample('emoji-text').text, 'emoji text round-trip')
    },
  },
  {
    id: 'hover-actions',
    requires: ['mount', 'hover', 'readBubble'],
    async run(adapter) {
      await adapter.mount({ annotations: [sample('body-anchor')] })
      await adapter.hover('body-anchor')
      assert((await adapter.readBubble('body-anchor')).hoverActionsVisible === true, 'hover actions should be visible after pointer hover')
    },
  },
  {
    id: 'five-colors',
    requires: ['mount', 'readBubble'],
    async run(adapter) {
      await adapter.mount({
        annotations: SAMPLE_DATA.palette.map((color, index) => ({
          id: `color-${color}`,
          text: `Color sample ${index + 1}`,
          color,
          anchor: 'body',
        })),
      })
      for (const color of SAMPLE_DATA.palette) {
        same((await adapter.readBubble(`color-${color}`)).color, color, `${color} color selection`)
      }
    },
  },
  {
    id: 'body-and-code-positioning',
    requires: ['mount', 'readBubble', 'readAnchorRect'],
    async run(adapter) {
      await adapter.mount({ annotations: [sample('body-anchor'), sample('code-anchor')] })
      for (const id of ['body-anchor', 'code-anchor']) {
        const bubble = await adapter.readBubble(id)
        const anchor = await adapter.readAnchorRect(id)
        finiteRect(bubble.rect, `${id} bubble`)
        finiteRect(anchor, `${id} source anchor`)
        same(bubble.anchorKind, sample(id).anchor, `${id} source kind`)
      }
    },
  },
  {
    id: 'drag-and-refresh',
    requires: ['mount', 'readBubble', 'drag', 'reload'],
    async run(adapter) {
      await adapter.mount({ annotations: [sample('body-anchor')] })
      const before = (await adapter.readBubble('body-anchor')).rect
      await adapter.drag('body-anchor', { x: 37, y: 29 })
      const moved = (await adapter.readBubble('body-anchor')).rect
      assert(Math.abs(moved.x - before.x - 37) <= 2 && Math.abs(moved.y - before.y - 29) <= 2, 'drag should move the bubble by the requested offset')
      await adapter.reload()
      const refreshed = (await adapter.readBubble('body-anchor')).rect
      assert(Math.abs(refreshed.x - moved.x) <= 2 && Math.abs(refreshed.y - moved.y) <= 2, 'dragged position should survive refresh')
    },
  },
  {
    id: 'global-visibility-toggle',
    requires: ['mount', 'setGloballyVisible', 'readBubble'],
    async run(adapter) {
      await adapter.mount({ annotations: [sample('body-anchor'), sample('code-anchor')] })
      await adapter.setGloballyVisible(false)
      for (const id of ['body-anchor', 'code-anchor']) same((await adapter.readBubble(id)).visible, false, `${id} hidden globally`)
      await adapter.setGloballyVisible(true)
      for (const id of ['body-anchor', 'code-anchor']) same((await adapter.readBubble(id)).visible, true, `${id} restored globally`)
    },
  },
  {
    id: 'edit-delete-undo',
    requires: ['mount', 'edit', 'delete', 'undoDelete', 'readBubble'],
    async run(adapter) {
      await adapter.mount({ annotations: [sample('body-anchor')] })
      await adapter.edit('body-anchor', 'Edited annotation')
      same((await adapter.readBubble('body-anchor')).text, 'Edited annotation', 'edited text')
      await adapter.delete('body-anchor')
      same(await adapter.readBubble('body-anchor'), null, 'deleted annotation')
      await adapter.undoDelete('body-anchor')
      same((await adapter.readBubble('body-anchor')).text, 'Edited annotation', 'undo restores edited annotation')
    },
  },
  {
    id: 'ask-tutor-context-no-auto-send',
    requires: ['mount', 'readTutorComposer', 'askTutor'],
    async run(adapter) {
      const existing = { text: 'Keep my existing draft', attachments: ['existing-context.py'] }
      await adapter.mount({ annotations: [sample('body-anchor')], tutorComposer: existing })
      const before = await adapter.readTutorComposer()
      await adapter.askTutor('body-anchor')
      const after = await adapter.readTutorComposer()
      same(after.text, before.text, 'ask-tutor preserves composer text')
      same(JSON.stringify(after.attachments), JSON.stringify(before.attachments), 'ask-tutor preserves existing attachments')
      same(after.sendCount, before.sendCount, 'ask-tutor does not auto-send')
      assert(after.context?.includes(sample('body-anchor').text), 'ask-tutor context should include the selected annotation')
    },
  },
  {
    id: 'narrow-screen-clustering',
    requires: ['mount', 'setViewport', 'readClusters'],
    async run(adapter) {
      const annotations = SAMPLE_DATA.annotations
      await adapter.mount({ annotations })
      await adapter.setViewport({ width: 320, height: 640 })
      const clusters = await adapter.readClusters()
      assert(Array.isArray(clusters) && clusters.length > 0, 'narrow viewport should expose at least one annotation cluster')
      assert(clusters.some((cluster) => Array.isArray(cluster.annotationIds) && cluster.annotationIds.length > 1), 'narrow viewport should combine nearby annotations into a cluster')
    },
  },
  {
    id: 'light-dark-themes',
    requires: ['mount', 'setTheme', 'readThemeColors'],
    async run(adapter) {
      await adapter.mount({ annotations: [sample('body-anchor')], theme: 'light' })
      await adapter.setTheme('light')
      const light = await adapter.readThemeColors('body-anchor')
      await adapter.setTheme('dark')
      const dark = await adapter.readThemeColors('body-anchor')
      assert(typeof light.background === 'string' && light.background.length > 0, 'light theme background should be available')
      assert(typeof dark.background === 'string' && dark.background.length > 0, 'dark theme background should be available')
      assert(light.background !== dark.background, 'light and dark themes should use distinct bubble backgrounds')
    },
  },
  ...SAMPLE_DATA.performanceCounts.map((count) => ({
    id: `${count}-bubble-frame-scroll-drag-timing`,
    requires: ['mount', 'measurePerformance'],
    async run(adapter) {
      const annotations = makePerformanceAnnotations(count)
      await adapter.mount({ annotations })
      const result = await adapter.measurePerformance({
        annotationCount: count,
        scenarios: ['frame', 'scroll', 'drag'],
      })
      timingSamples(result, count)
      return { sampleCount: count, frameMs: result.frameMs, scrollMs: result.scrollMs, dragMs: result.dragMs }
    },
  })),
]

export async function runPersonalBubblesAcceptance(adapter = globalThis.PersonalBubblesAcceptanceAdapter) {
  const results = []
  for (const test of cases) {
    if (!adapter) {
      results.push({ id: test.id, status: 'PENDING_INTEGRATION', reason: 'PersonalBubbles acceptance adapter is not installed' })
      continue
    }
    const missing = test.requires.filter((method) => typeof adapter[method] !== 'function')
    if (missing.length) {
      results.push({ id: test.id, status: 'PENDING_INTEGRATION', reason: `adapter methods unavailable: ${missing.join(', ')}` })
      continue
    }
    try {
      const evidence = await test.run(adapter)
      results.push({ id: test.id, status: 'PASS', ...(evidence ? { evidence } : {}) })
    } catch (error) {
      results.push({ id: test.id, status: 'FAIL', reason: error instanceof Error ? error.message : String(error) })
    }
  }
  return {
    integrationMarker: adapter ? 'ADAPTER_PRESENT' : 'PERSONAL_BUBBLES_UNAVAILABLE',
    results,
  }
}

if (typeof globalThis.window !== 'undefined') {
  const report = await runPersonalBubblesAcceptance()
  globalThis.window.__PERSONAL_BUBBLES_ACCEPTANCE_REPORT__ = report
  console.info('PersonalBubbles acceptance report', report)
}
