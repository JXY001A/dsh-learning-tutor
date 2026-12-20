import { describe, expect, it } from 'vitest'
import { resolveLessonPager } from '@/client/lib/lesson-pager'

const lessons = [
  { key: 'course/l1', title: '第一章 · 第 1 课', number: '01' },
  { key: 'course/l2', title: '第一章 · 第 2 课', number: '02' },
  { key: 'course/l3', title: '第二章 · 第 3 课', number: '03' },
  { key: 'course/l4', title: '第二章 · 第 4 课', number: '04' },
]

describe('lesson pager order', () => {
  it('resolves first, middle and last lessons in the real course order', () => {
    expect(resolveLessonPager(lessons, 'course/l1')).toEqual({ previous: null, next: lessons[1] })
    expect(resolveLessonPager(lessons, 'course/l2')).toEqual({ previous: lessons[0], next: lessons[2] })
    expect(resolveLessonPager(lessons, 'course/l3')).toEqual({ previous: lessons[1], next: lessons[3] })
    expect(resolveLessonPager(lessons, 'course/l4')).toEqual({ previous: lessons[2], next: null })
  })

  it('crosses chapter labels and odd numbering without reordering lessons', () => {
    const mixed = [
      { key: 'c/a', title: '第二章先出现', number: '09' },
      { key: 'c/b', title: '第一章后出现', number: '01' },
      { key: 'c/c', title: '第三章结尾', number: '03' },
    ]
    expect(resolveLessonPager(mixed, 'c/a').next?.key).toBe('c/b')
    expect(resolveLessonPager(mixed, 'c/b').previous?.key).toBe('c/a')
    expect(resolveLessonPager(mixed, 'c/b').next?.key).toBe('c/c')
    expect(resolveLessonPager(mixed, 'c/c').next).toBeNull()
  })

  it('returns null for a single-lesson course, unknown key or missing current lesson', () => {
    expect(resolveLessonPager([lessons[0]!], 'course/l1')).toEqual({ previous: null, next: null })
    expect(resolveLessonPager(lessons, 'course/missing')).toEqual({ previous: null, next: null })
    expect(resolveLessonPager(lessons, null)).toEqual({ previous: null, next: null })
    expect(resolveLessonPager([], 'course/l1')).toEqual({ previous: null, next: null })
  })
})
