import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { COURSE_FILE_COUNT_MAX, loadLibraryCourse, validateCoursePack } from '../../src/host/course-pack.js'

const fixtureLibrary = fileURLToPath(new URL('../fixtures/library', import.meta.url))
const fixtureCourse = fixtureLibrary + '/courses/embedding-lookup'

function base() {
  return {
    schemaVersion: 1,
    id: 'demo',
    title: 'Demo',
    goal: 'A goal',
    lessons: [{ id: 'one', title: 'One', content: 'README.md' }],
  }
}

function messages(raw: unknown): string[] {
  return validateCoursePack(raw).issues.map(issue => issue.path + ': ' + issue.message)
}

describe('Course Pack v1 validation', () => {
  it('accepts the library fixture and normalizes omitted arrays', async () => {
    const raw = JSON.parse(await readFile(fixtureCourse + '/course.json', 'utf8')) as Record<string, unknown>
    const result = validateCoursePack(raw)
    expect(result.issues).toEqual([])
    expect(result.manifest?.lessons).toHaveLength(3)
    expect(result.manifest?.lessons[0]?.examples).toEqual(['examples/vocabulary.py'])
    expect(result.manifest?.lessons[0]?.dependsOn).toEqual([])
    expect(result.manifest?.lessons[2]?.examples).toEqual([])
    expect(result.manifest?.technicalContext?.language).toBe('python')
    expect(result.manifest?.provenance?.origin).toBe('generated')
  })

  it('rejects bad schema versions, IDs, titles, duplicate IDs and empty lessons', () => {
    expect(messages({ ...base(), schemaVersion: 2 }).join(' ')).toContain('schemaVersion')
    expect(messages({ ...base(), id: 'Bad ID' }).join(' ')).toContain('id')
    expect(messages({ ...base(), title: ' ' }).join(' ')).toContain('title')
    expect(messages({ ...base(), lessons: [] }).join(' ')).toContain('at least one lesson')
    expect(messages({ ...base(), lessons: [
      { id: 'one', title: 'One', content: 'README.md' },
      { id: 'one', title: 'Again', content: 'README.md' },
    ] }).join(' ')).toContain('duplicates lesson id')
  })

  it('rejects unsafe paths and unknown, duplicate or cyclic dependencies', () => {
    expect(messages({ ...base(), lessons: [{ id: 'one', title: 'One', content: '../secret.md' }] }).join(' ')).toContain('safe relative path')
    expect(messages({ ...base(), lessons: [{ id: 'one', title: 'One', content: 'README.md', examples: ['/etc/passwd'] }] }).join(' ')).toContain('unsafe example path')
    expect(messages({ ...base(), lessons: [{ id: 'one', title: 'One', content: 'README.md', dependsOn: ['nope'] }] }).join(' ')).toContain('unknown lesson')
    expect(messages({ ...base(), lessons: [{ id: 'one', title: 'One', content: 'README.md', dependsOn: ['one'] }] }).join(' ')).toContain('cannot depend on itself')
    expect(messages({ ...base(), lessons: [
      { id: 'a', title: 'A', content: 'README.md', dependsOn: ['b'] },
      { id: 'b', title: 'B', content: 'README.md', dependsOn: ['a'] },
    ] }).join(' ')).toContain('dependency cycle')
  })

  it('requires a goal for generated courses but allows legacy imports without one', () => {
    const generated = { ...base(), goal: undefined, provenance: { origin: 'generated' } }
    expect(messages(generated).join(' ')).toContain('required for generated courses')
    const legacy = { ...base(), goal: undefined, provenance: { origin: 'legacy-import' } }
    expect(validateCoursePack(legacy).issues).toEqual([])
  })

  it('loads the validated fixture lessons with multilingual examples and stable keys', async () => {
    const loaded = await loadLibraryCourse(fixtureCourse, 'embedding-lookup')
    expect(loaded.issues).toEqual([])
    const course = loaded.course!
    expect(course.id).toBe('embedding-lookup')
    expect(course.lessons.map(lesson => lesson.key)).toEqual([
      'embedding-lookup/vocabulary',
      'embedding-lookup/lookup',
      'embedding-lookup/check',
    ])
    expect(course.lessons.map(lesson => lesson.number)).toEqual(['01', '02', '03'])
    expect(course.lessons[1]?.code.map(file => file.name)).toEqual(['examples/lookup.py'])
    expect(course.lessons[1]?.dependsOn).toEqual(['vocabulary'])
    expect(course.lessons[0]?.deliverables).toEqual(['构造形状为 (4, 3) 的 E'])
    expect(course.lessons[0]?.readme).toContain('建立词表')
  })

  it('requires every dependsOn target to be an earlier lesson in array order', () => {
    const forward = {
      ...base(),
      lessons: [
        { id: 'first', title: 'First', content: 'README.md' },
        { id: 'second', title: 'Second', content: 'README.md', dependsOn: ['third'] },
        { id: 'third', title: 'Third', content: 'README.md' },
      ],
    }
    expect(messages(forward).join(' ')).toContain('appears earlier')
    const backwards = {
      ...base(),
      lessons: [
        { id: 'first', title: 'First', content: 'README.md' },
        { id: 'second', title: 'Second', content: 'README.md', dependsOn: ['first'] },
        { id: 'third', title: 'Third', content: 'README.md', dependsOn: ['first', 'second'] },
      ],
    }
    expect(validateCoursePack(backwards).issues).toEqual([])
  })

  it('caps the total number of referenced files', () => {
    const examples = Array.from({ length: COURSE_FILE_COUNT_MAX }, (_, index) => 'examples/f' + index + '.txt')
    const raw = { ...base(), lessons: [{ id: 'one', title: 'One', content: 'README.md', examples }] }
    expect(messages(raw).join(' ')).toContain('at most ' + COURSE_FILE_COUNT_MAX + ' files')
  })

  it('accepts any-language example files from a course pack', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-lt-multi-'))
    try {
      await cp(fixtureCourse, root, { recursive: true })
      const examplesDir = join(root, 'lessons', 'lookup', 'examples')
      await writeFile(join(examplesDir, 'lookup.js'), 'console.log([1, 2, 3][0])\n')
      const manifestPath = join(root, 'course.json')
      const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as { lessons: Array<{ examples: string[] }>; id: string }
      manifest.lessons[1]!.examples.push('examples/lookup.js')
      await writeFile(manifestPath, JSON.stringify(manifest))
      const loaded = await loadLibraryCourse(root, 'embedding-lookup')
      expect(loaded.issues).toEqual([])
      expect(loaded.course?.lessons[1]?.code.map(file => file.name)).toEqual(['examples/lookup.py', 'examples/lookup.js'])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('keeps strict import validation but tolerates a missing example for daily reading', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-lt-tolerate-'))
    try {
      await cp(fixtureCourse, root, { recursive: true })
      await rm(join(root, 'lessons', 'vocabulary', 'examples', 'vocabulary.py'))
      const strict = await loadLibraryCourse(root, 'embedding-lookup', { strict: true })
      expect(strict.course).toBeNull()
      expect(strict.issues.some(issue => issue.path.includes('vocabulary.py'))).toBe(true)
      const tolerant = await loadLibraryCourse(root, 'embedding-lookup')
      expect(tolerant.course?.lessons).toHaveLength(3)
      expect(tolerant.course?.lessons[0]?.code).toEqual([])
      expect(tolerant.warnings.some(issue => issue.path.includes('vocabulary.py'))).toBe(true)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('rejects a course whose referenced files exceed the total byte budget', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-lt-budget-'))
    try {
      const course = join(root, 'big')
      const examples = Array.from({ length: 21 }, (_, index) => 'examples/big' + index + '.txt')
      // A minimal course directory: one lesson and 21 one-MiB example files.
      await mkdir(join(course, 'lessons', 'one', 'examples'), { recursive: true })
      await writeFile(join(course, 'lessons', 'one', 'README.md'), '# Small heading\n')
      for (const example of examples) {
        await writeFile(join(course, 'lessons', 'one', example), 'a'.repeat(1024 * 1024))
      }
      await writeFile(join(course, 'course.json'), JSON.stringify({
        schemaVersion: 1,
        id: 'big',
        title: 'Big course',
        goal: 'Exceed the byte budget',
        lessons: [{ id: 'one', title: 'One', content: 'README.md', examples }],
      }))
      const loaded = await loadLibraryCourse(course, 'big')
      expect(loaded.course).toBeNull()
      expect(loaded.issues.some(issue => issue.message.includes('bytes in total'))).toBe(true)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
});