import { describe, expect, it } from 'vitest'
import {
  annotationAskContext,
  annotationContainsSelection,
  annotationFullText,
  annotationPersonalNoteContent,
  createFollowUp,
  followUpMatches,
  locateAnnotationSource,
  parseReadingNotes,
  referenceFromQuote,
  type ReadingNote,
} from '@/client/lib/annotation'
import type { QuoteSelection } from '@/client/types'
import type { LibraryLesson } from '@/shared/types'

const lesson: LibraryLesson = {
  id: 'lesson-a',
  key: 'course-a/lesson-a',
  courseId: 'course-a',
  number: '1',
  title: '第 1 课',
  summary: '',
  readme: '# 第 1 课\n\n## 乘积法则\n\n乘积法则写作 $(uv)\' = u\'v + uv\'$，它处理两个变化量的乘积。\n\n## 参考\n\n最后一段用于定位。\n',
  code: [{ name: 'examples/demo.py', content: 'def f(x):\n    return x * x\n' }],
  dependsOn: [],
  deliverables: [],
}

function note(overrides: Partial<ReadingNote> = {}): ReadingNote {
  return {
    id: 'ann-1',
    quote: '最后一段用于定位。',
    answer: '助教回答全文',
    block: '最后一段用于定位。',
    heading: 'lr-h-参考',
    folded: false,
    author: 'robot',
    ...overrides,
  }
}

describe('reading annotation model compatibility', () => {
  it('loads legacy records that predate follow-up fields unchanged', () => {
    const legacy = [{ id: 'old', quote: '原文', answer: '回答', block: '原文', heading: 'lr-h-a', folded: false }]
    const parsed = parseReadingNotes(JSON.parse(JSON.stringify(legacy)))
    expect(parsed).toHaveLength(1)
    expect(parsed[0]).toMatchObject({ id: 'old', quote: '原文', answer: '回答', folded: false })
    expect(parsed[0]?.followUps).toBeUndefined()
    expect(parsed[0]?.author).toBeUndefined()
  })

  it('keeps the original annotation when optional follow-up data is malformed', () => {
    const raw = [{ id: 'old', quote: '原文', answer: '回答', block: '原文', heading: '', folded: true, followUps: [{ bad: true }, { id: 'f1', question: '问', answer: '答' }], syncError: 42 }]
    const parsed = parseReadingNotes(raw)
    expect(parsed[0]?.followUps).toEqual([{ id: 'f1', question: '问', answer: '答', createdAt: new Date(0).toISOString() }])
    expect(parsed[0]?.syncError).toBeUndefined()
    expect(parsed[0]?.folded).toBe(true)
  })

  it('rejects records missing required base fields', () => {
    expect(() => parseReadingNotes([{ id: 'broken', quote: 'x' }])).toThrow()
    expect(() => parseReadingNotes({})).toThrow()
  })

  it('prefers edited/full answer text for annotation context and falls back to summary/quote', () => {
    expect(annotationFullText(note({ answer: '完整回答', editedAnswer: '我的修改' }))).toBe('我的修改')
    expect(annotationFullText(note({ answer: '', summary: '要点', quote: '原句' }))).toBe('要点')
    expect(annotationFullText(note({ answer: '', quote: '原句' }))).toBe('原句')
  })

  it('dedupes follow-ups by request id or exact content and derives stable ids', () => {
    const first = createFollowUp({ question: '为什么？', answer: '因为。', requestId: 'tutor-req-1' })
    expect(first.id).toBe('fu-tutor-req-1')
    expect(first.noteSynced).toBe(false)
    expect(followUpMatches(first, { question: '改写的问题', answer: '改写答案', requestId: 'tutor-req-1' })).toBe(true)
    expect(followUpMatches(first, { question: '为什么？', answer: '因为。' })).toBe(true)
    expect(followUpMatches(first, { question: '另一个问题', answer: '另一个答案' })).toBe(false)
    const legacy = { ...first, id: 'fu-old', requestId: undefined }
    expect(followUpMatches(legacy, { question: '为什么？', answer: '因为。' })).toBe(true)
  })

  it('locates the original lesson passage or reference code for association', () => {
    const readme = locateAnnotationSource(lesson, note())
    expect(readme).toMatchObject({ source: 'readme', headingId: 'lr-h-参考', headingTitle: '参考' })
    const codeNote = note({ quote: 'return x * x', source: 'code', fileId: 'examples/demo.py', fileIndex: 0 })
    const code = locateAnnotationSource(lesson, codeNote)
    expect(code).toMatchObject({ source: 'code', fileId: 'examples/demo.py', fileIndex: 0, lineStart: 2, lineEnd: 2, headingTitle: 'examples/demo.py' })
    const inferredCode = locateAnnotationSource(lesson, note({ quote: 'return x * x', heading: '' }))
    expect(inferredCode).toMatchObject({ source: 'code', fileId: 'examples/demo.py' })
  })

  it('builds annotation context and a lossless tutor reference with annotation + selected segment', () => {
    const target = note({ editedAnswer: '修改后的完整标注' })
    const context = annotationAskContext(lesson, target, '选中的一段')
    expect(context).toMatchObject({
      id: 'ann-1', author: 'robot', quote: '最后一段用于定位。', fullText: '修改后的完整标注',
      heading: '参考', headingId: 'lr-h-参考', source: 'readme', selectedText: '选中的一段',
    })
    const quote: QuoteSelection = {
      text: '选中的一段', heading: '参考', headingId: 'lr-h-参考', lineStart: 7, lineEnd: 7, fileIndex: null,
      source: 'readme', courseId: 'course-a', lessonId: 'lesson-a', fileId: null, lessonTitle: '第 1 课', lessonNumber: '1', annotation: context,
    }
    const reference = referenceFromQuote(quote)
    expect(reference).toMatchObject({ annotationId: 'ann-1', selectionText: '最后一段用于定位。', selectedText: '选中的一段', headingId: 'lr-h-参考' })
    const whole = { ...quote, text: '最后一段用于定位。', annotation: annotationAskContext(lesson, target) }
    const wholeReference = referenceFromQuote(whole)
    expect(wholeReference.annotationId).toBe('ann-1')
    expect(wholeReference.selectionText).toBe('最后一段用于定位。')
    expect(wholeReference.selectedText).toBeUndefined()
  })

  it('accepts rendered formula selections whose visible glyphs differ from Markdown/KaTeX source', () => {
    const formulaNote = note({ answer: '公式：$w = w - lr \\cdot dw$，以及 $f(x)=x^2\\sin x$。' })
    expect(annotationContainsSelection(formulaNote, 'w = w − lr · dw')).toBe(true)
    expect(annotationContainsSelection(formulaNote, 'w = w - lr \\cdot dw')).toBe(true)
    expect(annotationContainsSelection(formulaNote, 'f(x)=x2sinx')).toBe(true)
    expect(annotationContainsSelection(formulaNote, '完全无关的选段')).toBe(false)
  })

  it('formats a companion personal note body with the original annotation and follow-up turns', () => {
    const target = note({
      summary: '一句话要点', editedAnswer: '完整回答', followUps: [{
        id: 'fu-1', question: '为什么？', answer: '因为这样。', selectedText: '完整回答', createdAt: '2026-12-22T00:00:00.000Z', noteSynced: true,
      }],
    })
    const content = annotationPersonalNoteContent(lesson, target)
    expect(content.title).toBe('一句话要点')
    expect(content.body).toContain('> 原文摘录')
    expect(content.body).toContain('完整回答')
    expect(content.body).toContain('## 补充问答')
    expect(content.body).toContain('**问：** 为什么？')
    expect(content.body).toContain('因为这样。')
    expect(content.source).toMatchObject({ kind: 'selection', sourceType: 'readme', quote: '最后一段用于定位。', heading: '参考' })
    const answerOnly = annotationPersonalNoteContent(lesson, note({ quote: '', answer: '无原文回答' }))
    expect(answerOnly.source).toBeUndefined()
    expect(answerOnly.body).toContain('无原文回答')
  })
})
