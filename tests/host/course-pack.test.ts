import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { loadLibraryCourse, validateCoursePack } from '../../src/host/course-pack.js'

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
    expect(result.manifest?.lessons[0]?.examples).toEqual(['examples/hello.py'])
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
      'embedding-lookup/hello',
      'embedding-lookup/loops',
      'embedding-lookup/project',
    ])
    expect(course.lessons.map(lesson => lesson.number)).toEqual(['01', '02', '03'])
    expect(course.lessons[1]?.code.map(file => file.name)).toEqual(['examples/loops.py', 'examples/loops.js'])
    expect(course.lessons[1]?.dependsOn).toEqual(['hello'])
    expect(course.lessons[0]?.deliverables).toEqual(['运行第一个 Python 示例'])
    expect(course.lessons[0]?.readme).toContain('hello, learning tutor')
  })
})
