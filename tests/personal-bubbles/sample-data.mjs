export const SAMPLE_DATA = Object.freeze({
  palette: Object.freeze(['yellow', 'blue', 'green', 'pink', 'purple']),
  anchors: Object.freeze({
    body: Object.freeze({
      kind: 'body',
      quote: 'A fixed paragraph used to exercise body-text annotation positioning.',
    }),
    code: Object.freeze({
      kind: 'code',
      language: 'python',
      quote: 'for item in items:\n    print(item)',
    }),
  }),
  annotations: Object.freeze([
    Object.freeze({ id: 'text-20', text: '12345678901234567890', color: 'yellow', anchor: 'body' }),
    Object.freeze({ id: 'text-21', text: '123456789012345678901', color: 'blue', anchor: 'body' }),
    Object.freeze({ id: 'emoji-text', text: 'Save the 🐳 note 🌊', color: 'green', anchor: 'body' }),
    Object.freeze({ id: 'body-anchor', text: 'Body anchor sample', color: 'pink', anchor: 'body' }),
    Object.freeze({ id: 'code-anchor', text: 'Code anchor sample', color: 'purple', anchor: 'code' }),
  ]),
  performanceCounts: Object.freeze([100, 500]),
})

export function makePerformanceAnnotations(count) {
  if (!SAMPLE_DATA.performanceCounts.includes(count)) {
    throw new RangeError(`Unsupported fixed performance sample size: ${count}`)
  }
  return Array.from({ length: count }, (_, index) => ({
    id: `perf-${count}-${String(index + 1).padStart(3, '0')}`,
    text: `Performance sample ${index + 1}`,
    color: SAMPLE_DATA.palette[index % SAMPLE_DATA.palette.length],
    anchor: index % 2 === 0 ? 'body' : 'code',
  }))
}
