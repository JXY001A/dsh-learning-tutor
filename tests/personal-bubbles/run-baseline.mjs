import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { runPersonalBubblesAcceptance } from './browser-acceptance.mjs'
import { makePerformanceAnnotations, SAMPLE_DATA } from './sample-data.mjs'

const reportPath = process.argv[2] ? resolve(process.argv[2]) : null
const text20 = SAMPLE_DATA.annotations.find(({ id }) => id === 'text-20').text
const text21 = SAMPLE_DATA.annotations.find(({ id }) => id === 'text-21').text
assert.equal([...text20].length, 20, '20-character fixed sample')
assert.equal([...text21].length, 21, '21-character fixed sample')
assert.ok(SAMPLE_DATA.annotations.some(({ text }) => /[\u{1F300}-\u{1FAFF}]/u.test(text)), 'emoji fixed sample')
assert.deepEqual(SAMPLE_DATA.palette, ['yellow', 'blue', 'green', 'pink', 'purple'])
for (const count of SAMPLE_DATA.performanceCounts) {
  const first = makePerformanceAnnotations(count)
  assert.equal(first.length, count)
  assert.deepEqual(first, makePerformanceAnnotations(count), `${count}-bubble data is deterministic`)
}

const acceptance = await runPersonalBubblesAcceptance(undefined)
assert.equal(acceptance.integrationMarker, 'PERSONAL_BUBBLES_UNAVAILABLE')
assert.ok(acceptance.results.length > 0)
assert.ok(acceptance.results.every(({ status }) => status === 'PENDING_INTEGRATION'), 'no feature result may pass without PersonalBubbles')

const report = {
  reportType: 'personal-bubbles-baseline',
  harness: 'standalone-node-no-dependencies',
  baselineStatus: 'BASELINE_OK',
  integrationMarker: acceptance.integrationMarker,
  fixedSampleEvidence: {
    text20CodePoints: [...text20].length,
    text21CodePoints: [...text21].length,
    emojiSamplePresent: true,
    palette: SAMPLE_DATA.palette,
    deterministicPerformanceCounts: SAMPLE_DATA.performanceCounts,
  },
  browserAvailability: 'NOT_PROBED_BY_BASELINE',
  results: acceptance.results,
}
const json = `${JSON.stringify(report, null, 2)}\n`
if (reportPath) await writeFile(reportPath, json)
process.stdout.write(json)
