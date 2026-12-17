import { access, cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { importLegacyCourse, previewLegacyImport } from '../../src/host/import-legacy.js'
import { readLibrary } from '../../src/host/library.js'

const fixtureLegacy = fileURLToPath(new URL('../fixtures/sample-course', import.meta.url))
let tempRoots: string[] = []

afterEach(async () => {
  for (const root of tempRoots) await rm(root, { recursive: true, force: true })
  tempRoots = []
})

async function emptyLibrary(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-lt-import-'))
  tempRoots.push(root)
  return root
}

describe('legacy course import', () => {
  it('previews the numbered legacy directory without writing to the library', async () => {
    const libraryRoot = await emptyLibrary()
    const result = await previewLegacyImport(fixtureLegacy, libraryRoot)
    expect(result.available).toBe(true)
    if (!result.available) return
    expect(result.preview).toMatchObject({
      suggestedId: 'sample-course',
      targetId: 'sample-course',
      alreadyImported: false,
      lessonCount: 3,
      codeCount: 2,
      warnings: [],
    })
    expect(result.preview.lessons.map(lesson => lesson.id)).toEqual(['01-hello', '02-loops', '03-project'])
    expect(result.preview.lessons.map(lesson => lesson.codeCount)).toEqual([1, 1, 0])
    expect((await readLibrary(libraryRoot)).courses).toEqual([])
  })

  it('copies a legacy directory as Course Pack v1 and leaves the source unchanged', async () => {
    const libraryRoot = await emptyLibrary()
    const sourceReadme = await readFile(join(fixtureLegacy, '01_hello', 'README.md'), 'utf8')
    const sourceCode = await readFile(join(fixtureLegacy, '01_hello', 'hello.py'), 'utf8')
    const now = new Date('2026-12-17T06:00:00.000Z')
    const preview = await previewLegacyImport(fixtureLegacy, libraryRoot)
    if (!preview.available) throw new Error('preview missing')
    const result = await importLegacyCourse({ legacyRoot: fixtureLegacy, libraryRoot, now, previewToken: preview.preview.previewToken })
    expect(result).toEqual({ courseId: 'sample-course', title: 'sample-course' })

    const snapshot = await readLibrary(libraryRoot)
    expect(snapshot.courses).toHaveLength(1)
    const course = snapshot.courses[0]!
    expect(course.provenance).toEqual({
      origin: 'legacy-import',
      source: 'legacy:sample-course',
      importedAt: now.toISOString(),
    })
    expect(course.lessons).toHaveLength(3)
    expect(course.lessons.map(lesson => lesson.key)).toEqual([
      'sample-course/01-hello',
      'sample-course/02-loops',
      'sample-course/03-project',
    ])
    expect(course.lessons[0]?.code.map(file => file.name)).toEqual(['examples/hello.py'])
    expect(course.lessons[0]?.readme).toBe(sourceReadme)
    expect(course.lessons[0]?.code[0]?.content).toBe(sourceCode)

    const manifestText = await readFile(join(libraryRoot, 'courses', 'sample-course', 'course.json'), 'utf8')
    expect(manifestText).not.toContain(libraryRoot)
    await expect(access(join(libraryRoot, '.import-staging'))).rejects.toThrow()
    expect(await readFile(join(fixtureLegacy, '01_hello', 'README.md'), 'utf8')).toBe(sourceReadme)
  })

  it('flags an existing course and imports a numbered copy on the second confirmation', async () => {
    const libraryRoot = await emptyLibrary()
    const firstPreview = await previewLegacyImport(fixtureLegacy, libraryRoot)
    if (!firstPreview.available) throw new Error('preview missing')
    await importLegacyCourse({ legacyRoot: fixtureLegacy, libraryRoot, previewToken: firstPreview.preview.previewToken })
    const second = await previewLegacyImport(fixtureLegacy, libraryRoot)
    expect(second.available).toBe(true)
    if (!second.available) return
    expect(second.preview.alreadyImported).toBe(true)
    expect(second.preview.targetId).toBe('sample-course-2')
    const copy = await importLegacyCourse({ legacyRoot: fixtureLegacy, libraryRoot, previewToken: second.preview.previewToken })
    expect(copy.courseId).toBe('sample-course-2')
    expect((await readLibrary(libraryRoot)).courses.map(course => course.id)).toEqual(['sample-course', 'sample-course-2'])
  })

  it('reports an absent legacy directory and refuses to import it', async () => {
    const libraryRoot = await emptyLibrary()
    const missing = join(libraryRoot, 'no-legacy-here')
    await expect(previewLegacyImport(missing, libraryRoot)).resolves.toEqual({ available: false })
    await expect(importLegacyCourse({ legacyRoot: missing, libraryRoot, previewToken: 'unused' })).rejects.toThrow()
    expect((await readLibrary(libraryRoot)).courses).toEqual([])
  })

  it('requires a fresh preview when the legacy source changes after preview', async () => {
    const libraryRoot = await emptyLibrary()
    const legacyRoot = await mkdtemp(join(tmpdir(), 'dsh-lt-legacy-src-'))
    tempRoots.push(legacyRoot)
    await cp(fixtureLegacy, legacyRoot, { recursive: true })
    const first = await previewLegacyImport(legacyRoot, libraryRoot)
    if (!first.available) throw new Error('preview missing')
    const readme = join(legacyRoot, '01_hello', 'README.md')
    await writeFile(readme, (await readFile(readme, 'utf8')) + '\n新增一行。\n')
    await expect(importLegacyCourse({
      legacyRoot,
      libraryRoot,
      previewToken: first.preview.previewToken,
    })).rejects.toMatchObject({ code: 'preview-stale' })
    expect((await readLibrary(libraryRoot)).courses).toEqual([])

    const again = await previewLegacyImport(legacyRoot, libraryRoot)
    if (!again.available) throw new Error('preview missing after change')
    expect(again.preview.previewToken).not.toBe(first.preview.previewToken)
    const imported = await importLegacyCourse({ legacyRoot, libraryRoot, previewToken: again.preview.previewToken })
    expect(imported.courseId).toBe(again.preview.targetId)
  })
});