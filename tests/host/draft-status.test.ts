import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createDraft, readDraftStatusSnapshot } from '../../src/host/author.js'
import { libraryVersion } from '../../src/host/library.js'

const roots: string[] = []
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }) })

describe('draft-status version', () => {
  it('leaves the legacy M0 library/version unchanged while draft status has its own version', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-lt-status-version-'))
    roots.push(root)
    const before = await libraryVersion(root)
    const statusBefore = await readDraftStatusSnapshot(root)
    await createDraft(root, { goal: '版本测试', profileName: 'test-profile' })
    expect(await libraryVersion(root)).toBe(before)
    const statusAfter = await readDraftStatusSnapshot(root)
    expect(statusAfter.version).not.toBe(statusBefore.version)
  })
})
