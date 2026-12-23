import assert from 'node:assert/strict'
import test from 'node:test'

let definition = null
globalThis.window = {
  __ModuleLoader__: {
    load(value) { definition = value },
  },
}
await import('../client.js')
assert.ok(definition !== null, 'client module registered with the DSH loader')

let activeHarness = null
const React = {
  Fragment: Symbol('Fragment'),
  createElement(type, props, ...children) {
    return { type, props: props || {}, children }
  },
  useState(initialValue) {
    const harness = activeHarness
    const index = harness.cursor++
    if (!(index in harness.values)) {
      harness.values[index] = typeof initialValue === 'function' ? initialValue() : initialValue
    }
    return [
      harness.values[index],
      value => {
        const previous = harness.values[index]
        harness.values[index] = typeof value === 'function' ? value(previous) : value
      },
    ]
  },
  useRef(initialValue) {
    const harness = activeHarness
    const index = harness.cursor++
    if (!(index in harness.values)) harness.values[index] = { current: initialValue }
    return harness.values[index]
  },
  useEffect() {
    activeHarness.cursor++
  },
  useSyncExternalStore(_subscribe, getSnapshot) {
    return getSnapshot()
  },
}

const client = definition.factory(name => {
  assert.equal(name, 'react')
  return React
})
const PracticeEditor = client.__lessonTutorInternals.PracticeEditor

function createHarness() {
  const harness = { cursor: 0, values: [] }
  return {
    render(props) {
      harness.cursor = 0
      activeHarness = harness
      try {
        return PracticeEditor(props)
      } finally {
        activeHarness = null
      }
    },
  }
}

function find(node, predicate) {
  if (Array.isArray(node)) {
    for (const child of node) {
      const match = find(child, predicate)
      if (match !== null) return match
    }
    return null
  }
  if (node === null || node === undefined || typeof node !== 'object') return null
  if (predicate(node)) return node
  for (const child of node.children || []) {
    const match = find(child, predicate)
    if (match !== null) return match
  }
  return null
}

function all(node, predicate, output = []) {
  if (Array.isArray(node)) {
    for (const child of node) all(child, predicate, output)
    return output
  }
  if (node === null || node === undefined || typeof node !== 'object') return output
  if (predicate(node)) output.push(node)
  for (const child of node.children || []) all(child, predicate, output)
  return output
}

function translate(key, values = {}) {
  const labels = {
    'practice.title': 'Practice copy',
    'practice.editorLabel': 'Practice code editor: {filename}',
    'practice.editHint': 'Tab inserts four spaces.',
    'practice.run': 'Run',
    'practice.stop': 'Stop',
    'practice.reset': 'Reset',
    'practice.status': 'Run status',
    'practice.status.ready': 'Ready',
    'practice.status.unavailable': 'Runner not connected',
    'practice.status.running': 'Running',
    'practice.status.stopped': 'Stopped',
    'practice.status.error': 'Run failed',
    'practice.stdout': 'stdout',
    'practice.stderr': 'stderr',
    'practice.output.empty': '(no output)',
    'practice.error.result': 'Invalid runner result.',
    'practice.notice': 'Separate copy.',
  }
  return (labels[key] || key).replace(/\{(\w+)\}/g, (_match, name) => String(values[name]))
}

function controls(tree) {
  return Object.fromEntries(all(tree, node => node.type === 'button').map(button => [
    button.children.join(''),
    button,
  ]))
}

test('edits a separate copy with line numbers and reset, and disables Run without a runner', () => {
  const source = 'print("example")\n'
  const harness = createHarness()
  const props = { filename: 'example.py', source, t: translate }
  let tree = harness.render(props)
  let editor = find(tree, node => node.type === 'textarea')

  assert.equal(editor.props.value, source)
  assert.equal(editor.props['aria-label'], 'Practice code editor: example.py')
  assert.deepEqual(find(tree, node => node.props.className === 'lr-practiceGutter').children[0].map(line => line.children[0]), ['1', '2'])
  assert.equal(controls(tree).Run.props.disabled, true)
  assert.equal(find(tree, node => node.props.role === 'status').children[1].children[0], 'Runner not connected')

  editor.props.onChange({ target: { value: 'print("draft")' } })
  tree = harness.render(props)
  assert.equal(find(tree, node => node.type === 'textarea').props.value, 'print("draft")')
  assert.equal(source, 'print("example")\n')

  controls(tree).Reset.props.onClick()
  tree = harness.render(props)
  assert.equal(find(tree, node => node.type === 'textarea').props.value, source)
})

test('runs edited Python only through the injected executor and displays its streams and status', async () => {
  const source = 'print("reference")'
  const calls = []
  const execution = {
    async run(code, options) {
      calls.push({ code, ...options })
      return { stdout: 'practice output\n', stderr: 'practice warning', status: 0 }
    },
  }
  const harness = createHarness()
  const props = { filename: 'example.py', source, execution, t: translate }
  let tree = harness.render(props)
  find(tree, node => node.type === 'textarea').props.onChange({ target: { value: 'print("edited")' } })
  tree = harness.render(props)
  await controls(tree).Run.props.onClick()

  tree = harness.render(props)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].code, 'print("edited")')
  assert.equal(calls[0].language, 'python')
  assert.ok(calls[0].signal instanceof AbortSignal)
  assert.equal(find(tree, node => node.type === 'pre' && node.children[0] === 'practice output\n').children[0], 'practice output\n')
  assert.equal(find(tree, node => node.type === 'pre' && node.children[0] === 'practice warning').children[0], 'practice warning')
  assert.equal(find(tree, node => node.props.role === 'status').children[1].children[0], '0')
})

test('editing during a run aborts it, re-enables controls, and ignores its late result', async () => {
  const runs = []
  const execution = {
    run(code, options) {
      return new Promise(resolve => runs.push({ code, signal: options.signal, resolve }))
    },
  }
  const harness = createHarness()
  const props = { filename: 'example.py', source: 'print(1)', execution, t: translate }
  let tree = harness.render(props)
  const firstRun = controls(tree).Run.props.onClick()

  tree = harness.render(props)
  find(tree, node => node.type === 'textarea').props.onChange({ target: { value: 'print(2)' } })
  assert.equal(runs[0].signal.aborted, true)

  tree = harness.render(props)
  assert.equal(controls(tree).Run.props.disabled, false)
  assert.equal(controls(tree).Stop.props.disabled, true)
  assert.equal(find(tree, node => node.props.role === 'status').children[1].children[0], 'Ready')
  const secondRun = controls(tree).Run.props.onClick()
  assert.equal(runs.length, 2)
  assert.equal(runs[1].code, 'print(2)')

  runs[0].resolve({ stdout: 'stale output', stderr: '', status: 'complete' })
  await firstRun
  tree = harness.render(props)
  assert.equal(find(tree, node => node.props.role === 'status').children[1].children[0], 'Running')

  runs[1].resolve({ stdout: 'current output', stderr: '', status: 'complete' })
  await secondRun
  tree = harness.render(props)
  assert.equal(find(tree, node => node.type === 'pre' && node.children[0] === 'current output').children[0], 'current output')
  assert.equal(find(tree, node => node.type === 'pre' && node.children[0] === 'stale output'), null)
})

test('Stop aborts the injected run and ignores a late result', async () => {
  let signal
  let finishRun
  const execution = {
    run(_code, options) {
      signal = options.signal
      return new Promise(resolve => { finishRun = resolve })
    },
  }
  const harness = createHarness()
  const props = { filename: 'example.py', source: 'print(1)', execution, t: translate }
  let tree = harness.render(props)
  const run = controls(tree).Run.props.onClick()
  tree = harness.render(props)
  controls(tree).Stop.props.onClick()

  assert.equal(signal.aborted, true)
  tree = harness.render(props)
  assert.equal(find(tree, node => node.props.role === 'status').children[1].children[0], 'Stopped')

  finishRun({ stdout: 'late output', stderr: '', status: 'complete' })
  await run
  tree = harness.render(props)
  assert.equal(find(tree, node => node.type === 'pre' && node.children[0] === '(no output)') !== null, true)
})
