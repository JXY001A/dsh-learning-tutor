import { afterEach, describe, expect, it } from 'vitest'
import { fileURLToPath } from 'node:url'
import { collectLessons, displayPath, resolveLessonsDir, summaryOf, titleOf } from '../../src/host/lessons.js'

const fixture = fileURLToPath(new URL('../fixtures/sample-course', import.meta.url))
const previous = process.env.DSH_LEARNING_TUTOR_LESSONS_DIR

afterEach(() => {
  if (previous === undefined) delete process.env.DSH_LEARNING_TUTOR_LESSONS_DIR
  else process.env.DSH_LEARNING_TUTOR_LESSONS_DIR = previous
})

describe('lesson collection', () => {
  it('reads the numbered fixture folders, READMEs and top-level Python files', async () => {
    const snapshot = await collectLessons(fixture)
    expect(snapshot.lessons.map(lesson => lesson.number)).toEqual(['01', '02', '03'])
    expect(snapshot.lessons.map(lesson => lesson.title)).toEqual([
      '第 1 课｜你好，学习教程',
      '第 2 课｜用循环整理数据',
      '第 3 课｜把步骤串成一个小项目',
    ])
    expect(snapshot.lessons.map(lesson => lesson.code.length)).toEqual([1, 1, 0])
    expect(snapshot.lessons[0]?.code[0]?.name).toBe('hello.py')
    expect(snapshot.warnings).toEqual([])
    expect(snapshot.source).toBe(displayPath(fixture))
  })

  it('ignores folders outside the 01–10 convention', async () => {
    const snapshot = await collectLessons(fixture)
    expect(snapshot.lessons.every(lesson => /^(0[1-9]|10)_/.test(lesson.id))).toBe(true)
  })

  it('reports the root configured at request time', () => {
    process.env.DSH_LEARNING_TUTOR_LESSONS_DIR = '/tmp/another-course'
    expect(resolveLessonsDir()).toBe('/tmp/another-course')
  })

  it('rejects a missing root instead of returning an empty catalog', async () => {
    await expect(collectLessons(`${fixture}-missing`)).rejects.toMatchObject({ code: 'ENOENT' })
  })
})

describe('Markdown summaries', () => {
  it('uses the first H1 and the first ordinary paragraph, skipping fences', () => {
    const markdown = '# 标题\n\n```python\n# not a heading\n```\n\n## 小节\n\n第一段 **加粗** 和 `code`。\n'
    expect(titleOf(markdown, 'fallback')).toBe('标题')
    expect(summaryOf(markdown)).toBe('第一段 加粗 和 code。')
  })

  it('falls back to the folder name when no H1 exists', () => {
    expect(titleOf('no heading here', '01_lesson')).toBe('01_lesson')
    expect(summaryOf('# Only a title')).toBe('')
  })
})
