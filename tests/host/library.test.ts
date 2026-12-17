import { cp, mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { readLibrary, resolveLibraryRoot } from '../../src/host/library.js'

const fixtureLibrary = fileURLToPath(new URL('../fixtures/library', import.meta.url))
let tempRoots: string[] = []

afterEach(async () => {
  for (const root of tempRoots) await rm(root, { recursive: true, force: true })
  tempRoots = []
})

describe('unified library', () => {
  it('prefers ctx.profileContext, isolates profiles, and keeps the explicit dev override', () => {
    expect(resolveLibraryRoot({ name: 'work', home: '/data/dsh' }, {} as NodeJS.ProcessEnv))
      .toBe(join('/data/dsh', 'data', 'learning-tutor', 'work'))
    expect(resolveLibraryRoot({ name: 'desktop', home: '/data/dsh' }, {} as NodeJS.ProcessEnv))
      .toBe(join('/data/dsh', 'data', 'learning-tutor', 'desktop'))
    expect(resolveLibraryRoot({ name: 'work', home: '/data/dsh' }, {} as NodeJS.ProcessEnv))
      .not.toBe(resolveLibraryRoot({ name: 'desktop', home: '/data/dsh' }, {} as NodeJS.ProcessEnv))
    expect(resolveLibraryRoot(undefined, { DSH_HOME: '/data/dsh', DSH_PROFILE: 'work' } as NodeJS.ProcessEnv))
      .toBe(join('/data/dsh', 'data', 'learning-tutor', 'work'))
    expect(resolveLibraryRoot({ name: 'desktop', home: '/data/dsh' }, { DSH_LEARNING_TUTOR_LIBRARY_DIR: '/tmp/custom-library' } as NodeJS.ProcessEnv))
      .toBe('/tmp/custom-library')
  })

  it('refuses missing or unsafe profile facts instead of guessing a shared default', () => {
    expect(() => resolveLibraryRoot(undefined, {} as NodeJS.ProcessEnv)).toThrow(/profile facts are unavailable/)
    expect(() => resolveLibraryRoot(undefined, { DSH_HOME: '/data/dsh' } as NodeJS.ProcessEnv)).toThrow(/profile facts are unavailable/)
    expect(() => resolveLibraryRoot(undefined, { DSH_PROFILE: 'desktop' } as NodeJS.ProcessEnv)).toThrow(/profile facts are unavailable/)
    expect(() => resolveLibraryRoot({ name: '../escape', home: '/data/dsh' }, {} as NodeJS.ProcessEnv)).toThrow(/profile name/)
    expect(() => resolveLibraryRoot({ name: 'a..b', home: '/data/dsh' }, {} as NodeJS.ProcessEnv)).toThrow(/profile name/)
    expect(() => resolveLibraryRoot({ name: 'desktop', home: 'relative/path' }, {} as NodeJS.ProcessEnv)).toThrow(/absolute path/)
  })

  it('reads courses and orders lessons by their manifest array', async () => {
    const snapshot = await readLibrary(fixtureLibrary)
    expect(snapshot.courses).toHaveLength(1)
    const course = snapshot.courses[0]!
    expect(course.id).toBe('embedding-lookup')
    expect(course.title).toBe('用 NumPy 理解 Embedding 查表')
    expect(course.goal).toBe('实现向量查表并解释输出形状')
    expect(course.provenance?.origin).toBe('generated')
    expect(course.lessons.map(lesson => lesson.id)).toEqual(['vocabulary', 'lookup', 'check'])
    expect(snapshot.warnings).toEqual([])
    expect(snapshot.version).toMatch(/^[0-9a-f]{16}$/)
    expect(snapshot.source).toContain('library')
  })

  it('explains a missing root as an empty library, not an error', async () => {
    const snapshot = await readLibrary(join(tmpdir(), 'dsh-lt-no-library-' + Date.now()))
    expect(snapshot.courses).toEqual([])
    expect(snapshot.warnings).toEqual([])
  })

  it('isolates a broken course so valid courses remain readable', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-lt-library-'))
    tempRoots.push(root)
    await cp(fixtureLibrary, root, { recursive: true })
    await mkdir(join(root, 'courses', 'broken'))
    await writeFile(join(root, 'courses', 'broken', 'course.json'), JSON.stringify({
      schemaVersion: 1,
      id: 'broken',
      title: 'Broken course',
      lessons: [],
    }))
    const snapshot = await readLibrary(root)
    expect(snapshot.courses.map(course => course.id)).toEqual(['embedding-lookup'])
    expect(snapshot.warnings).toHaveLength(1)
    expect(snapshot.warnings[0]).toMatchObject({ scope: 'course', courseId: 'broken' })
  })

  it('changes the lightweight version when library content changes', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-lt-version-'))
    tempRoots.push(root)
    await cp(fixtureLibrary, root, { recursive: true })
    const before = await readLibrary(root)
    const readme = join(root, 'courses', 'embedding-lookup', 'lessons', 'check', 'README.md')
    await writeFile(readme, 'changed content for the version check\n')
    const after = await readLibrary(root)
    expect(after.version).not.toBe(before.version)
  })

  it('keeps a lesson readable and warns when one reference example is missing', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-lt-tolerate-'))
    tempRoots.push(root)
    await cp(fixtureLibrary, root, { recursive: true })
    await rm(join(root, 'courses', 'embedding-lookup', 'lessons', 'vocabulary', 'examples', 'vocabulary.py'))
    const snapshot = await readLibrary(root)
    expect(snapshot.courses).toHaveLength(1)
    const course = snapshot.courses[0]!
    expect(course.lessons).toHaveLength(3)
    expect(course.lessons[0]?.readme).toContain('建立词表')
    expect(course.lessons[0]?.code).toEqual([])
    expect(snapshot.warnings).toEqual(expect.arrayContaining([
      expect.objectContaining({ scope: 'lesson', courseId: 'embedding-lookup', lessonId: 'vocabulary' }),
    ]))
    expect(snapshot.warnings[0]?.message).toContain('vocabulary.py')
  })
});