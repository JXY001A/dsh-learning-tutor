import { describe, expect, it } from 'vitest'
import { collectTutorThread, compactTutorContext, extractTutorRequestId, nodeText, splitTutorPrompt, TUTOR_REFERENCE_PREFIX, TUTOR_REQUEST_PREFIX, unwrapTutorWireText, type TutorReference } from '@/client/lib/tutor'
import { buildTutorPrompt } from '@/client/lib/tutor-context'
import { tutorReceiptMatches } from '@/client/lib/tutor-send'
import { TUTOR_MARKER } from '@/shared/constants'

describe('tutor prompt parsing', () => {
  it('splits attribution, quote and follow-up question', () => {
    const prompt = `${TUTOR_MARKER}\n【第 1 课 · 本课目标】\n第一段\n第二段\n\n请解释这个例子`
    expect(splitTutorPrompt(prompt)).toEqual({
      context: '第 1 课 · 本课目标',
      quote: '第一段\n第二段',
      question: '请解释这个例子',
      reference: null,
    })
  })

  it('keeps an unmarked prompt as a plain question', () => {
    expect(splitTutorPrompt('直接提问')).toEqual({ context: '', quote: '', question: '直接提问', reference: null })
  })

  it('restores the locator owned by each historical question without exposing metadata in the question', () => {
    const first: TutorReference = { courseId: 'c', lessonId: 'a', source: 'readme', headingId: 'h-a', fileId: null, fileIndex: null, lineStart: 3, lineEnd: 5, selectionText: '余弦公式' }
    const second: TutorReference = { ...first, lessonId: 'b', source: 'code', headingId: '', fileId: 'examples/b.py', fileIndex: 0, lineStart: 12, lineEnd: 13, selectionText: 'np.dot(a, b)' }
    const firstPrompt = TUTOR_MARKER + '\n【第 1 课 · 余弦】\n余弦公式\n\n问题一\n' + TUTOR_REFERENCE_PREFIX + encodeURIComponent(JSON.stringify(first))
    const secondPrompt = TUTOR_MARKER + '\n【第 2 课 · 代码】\n' + TUTOR_REFERENCE_PREFIX + encodeURIComponent(JSON.stringify(second)) + '\n【本次问题】\n问题二'
    const parsed = splitTutorPrompt(firstPrompt)
    expect(parsed.question).toBe('问题一'); expect(parsed.reference).toEqual(first); expect(parsed.quote).not.toContain(TUTOR_REFERENCE_PREFIX)
    const thread = collectTutorThread([{ kind: 'user', seq: 1, content: [{ type: 'text', text: firstPrompt }] }, { kind: 'assistant', seq: 2, blocks: [{ kind: 'text', text: '回答一' }] }, { kind: 'user', seq: 3, content: [{ type: 'text', text: secondPrompt }] }, { kind: 'assistant', seq: 4, blocks: [{ kind: 'text', text: '回答二' }] }], null)
    expect(thread.messages.map(message => message.reference?.selectionText)).toEqual(['余弦公式', '余弦公式', 'np.dot(a, b)', 'np.dot(a, b)'])
  })

  it('shortens the context chip to the heading and line range', () => {
    expect(compactTutorContext('第 1 课 · 本课目标 · L3–5')).toBe('本课目标 · L3–5')
    expect(compactTutorContext('第 1 课 · 本课目标')).toBe('本课目标')
  })

  it('round-trips a multi-line student question with > lines and blank lines through a budgeted prompt', () => {
    const question = '第一段\n\n> x = E[ids]\n> 这里为什么能取出多行？\n\n最后一段'
    const reference: TutorReference = {
      courseId: 'c', lessonId: 'a', source: 'readme', headingId: 'h', fileId: null, fileIndex: null,
      lineStart: null, lineEnd: null, selectionText: 'E[ids] 会按顺序取出多行。',
    }
    const readme = '# 查表\n\nE[ids] 会按顺序取出多行。\n\n后续段落。\n'
    const { prompt } = buildTutorPrompt({
      course: { id: 'c', title: '课程' },
      lesson: { id: 'a', title: '第 1 课', number: '1', readme, code: [] },
      question,
      source: 'readme',
      selectionText: reference.selectionText,
      heading: '查表',
      reference,
    })
    const parsed = splitTutorPrompt(prompt)
    expect(parsed.question).toBe(question)
    expect(parsed.reference).toEqual(reference)
    expect(parsed.quote).toBe(reference.selectionText)
  })

  it('parses legacy prompts and strips > only from the quote section', () => {
    const reference: TutorReference = {
      courseId: 'c', lessonId: 'a', source: 'readme', headingId: 'h', fileId: null, fileIndex: null,
      lineStart: 3, lineEnd: 5, selectionText: '余弦公式',
    }
    const legacy = TUTOR_MARKER + '\n【第 1 课 · 余弦】\n> 余弦公式\n> 第二行\n\n请解释这个例子\n' + TUTOR_REFERENCE_PREFIX + encodeURIComponent(JSON.stringify(reference))
    const parsed = splitTutorPrompt(legacy)
    expect(parsed.context).toBe('第 1 课 · 余弦')
    expect(parsed.quote).toBe('余弦公式\n第二行')
    expect(parsed.question).toBe('请解释这个例子')
    expect(parsed.reference).toEqual(reference)
  })

  it('preserves > lines and blank lines in unmarked plain questions too', () => {
    const question = '先看这里\n\n> a = 1\n> b = 2\n\n这可能吗？'
    expect(splitTutorPrompt(question)).toEqual({ context: '', quote: '', question, reference: null })
  })

  it('strips the private request identity from display while remaining compatible with old messages', () => {
    const question = '第一段\n\n> x = 1\n\n最后一段'
    const reference: TutorReference = {
      courseId: 'c', lessonId: 'a', source: 'readme', headingId: 'h', fileId: null, fileIndex: null,
      lineStart: null, lineEnd: null, selectionText: 'x = 1',
    }
    const { prompt } = buildTutorPrompt({
      course: { id: 'c', title: '课程' },
      lesson: { id: 'a', title: '第 1 课', readme: '# 标题\n\nx = 1\n', code: [] },
      question,
      source: 'readme',
      selectionText: reference.selectionText,
      heading: '标题',
      reference,
      requestId: 'tutor-req-test-1',
    })
    expect(prompt).toContain(TUTOR_REQUEST_PREFIX + 'tutor-req-test-1')
    expect(extractTutorRequestId(prompt)).toBe('tutor-req-test-1')
    const parsed = splitTutorPrompt(prompt)
    expect(parsed.question).toBe(question)
    expect(parsed.question).not.toContain(TUTOR_REQUEST_PREFIX)
    expect(parsed.quote).toBe(reference.selectionText)
    const old = TUTOR_MARKER + '\n【第 1 课】\n旧引用\n\n老问题'
    expect(extractTutorRequestId(old)).toBeNull()
    expect(splitTutorPrompt(old).question).toBe('老问题')
  })

  it('accepts one complete host-wrapped blockquote layer and preserves student > lines, blank lines and literal markers', () => {
    const requestId = 'tutor-req-host-1'
    const question = '> x\n\n' + '问'.repeat(20) + '\n请解释【助教请求标识】ABC'
    const { prompt } = buildTutorPrompt({
      course: { id: 'c', title: '课程' },
      lesson: { id: 'a', title: '查表', number: '1', readme: '# 查表', code: [] },
      question,
      source: 'none',
      selectionText: '',
      heading: '',
      requestId,
    })
    const wire = prompt.replace(/\r\n?/g, '\n').split('\n').map(line => '> ' + line).join('\n')
    expect(unwrapTutorWireText(wire)).toBe(prompt)
    expect(extractTutorRequestId(wire)).toBe(requestId)
    expect(splitTutorPrompt(wire).question).toBe(question)
    const entry = { requestId, prompt } as never
    expect(tutorReceiptMatches({ legacy: { nodes: [{ kind: 'user', content: [{ type: 'text', text: wire }] }] } }, entry)).toBe(true)
    expect(tutorReceiptMatches({ legacy: { nodes: [{ kind: 'user', content: [{ type: 'text', text: prompt }] }] } }, entry)).toBe(true)
    expect(tutorReceiptMatches({ legacy: { nodes: [{ kind: 'user', content: [{ type: 'text', text: wire.replace('请解释', '别解释') }] }] } }, entry)).toBe(false)
    const old = TUTOR_MARKER + '\n【第 1 课】\n> 旧引用\n\n老问题'
    const wrappedOld = old.split('\n').map(line => '> ' + line).join('\n')
    expect(extractTutorRequestId(wrappedOld)).toBeNull()
    expect(splitTutorPrompt(wrappedOld).question).toBe('老问题')
  })

  it('keeps the request identity inside the exact context budget', () => {
    const requestId = 'tutor-req-budget-1'
    const question = '问'.repeat(2000)
    const build = (maxTotalChars: number) => buildTutorPrompt({
      course: { id: 'c', title: '课程' },
      lesson: { id: 'a', title: '查表', number: '1', readme: '# 查表', code: [] },
      question,
      source: 'none',
      selectionText: '',
      heading: '',
      requestId,
      limits: { maxAuxChars: 0, maxTotalChars },
    })
    const exact = build(22000).prompt.length
    expect(extractTutorRequestId(build(exact).prompt)).toBe(requestId)
    expect(() => build(exact - 1)).toThrow(/总预算/)
  })

  it('disambiguates standalone question markers in lesson text, selection and the student question', () => {
    const requestId = 'tutor-req-collision-1'
    const selectionText = '第一段\n【本次问题】\n第二段'
    const question = '我的问题\n\n【本次问题】\n> 引用行\n\n最后一行'
    const readme = '# 正文\n\n第一段\n【本次问题】\n第二段\n\n后一段落：\n【本次问题】\n仍使用主表。\n'
    const reference: TutorReference = {
      courseId: 'c', lessonId: 'a', source: 'readme', headingId: 'h', fileId: null, fileIndex: null,
      lineStart: null, lineEnd: null, selectionText,
    }
    const { prompt } = buildTutorPrompt({
      course: { id: 'c', title: '课程' },
      lesson: { id: 'a', title: '第 1 课', number: '1', readme, code: [] },
      question,
      source: 'readme',
      selectionText,
      heading: '正文',
      reference,
      requestId,
    })
    const wire = prompt.replace(/\r\n?/g, '\n').split('\n').map(line => '> ' + line).join('\n')
    for (const raw of [prompt, wire]) {
      const parsed = splitTutorPrompt(raw)
      expect(parsed.question).toBe(question)
      expect(parsed.quote).toBe(selectionText)
      expect(parsed.reference).toEqual(reference)
    }
    const entry = { requestId, prompt } as never
    expect(tutorReceiptMatches({ legacy: { nodes: [{ kind: 'user', content: [{ type: 'text', text: prompt }] }] } }, entry)).toBe(true)
    expect(tutorReceiptMatches({ legacy: { nodes: [{ kind: 'user', content: [{ type: 'text', text: wire }] }] } }, entry)).toBe(true)
    const leadingMarkerQuestion = '【本次问题】\n> 开头就是学生自己的行\n\n继续'
    const leading = buildTutorPrompt({
      course: { id: 'c', title: '课程' },
      lesson: { id: 'a', title: '第 1 课', number: '1', readme, code: [] },
      question: leadingMarkerQuestion,
      source: 'readme',
      selectionText,
      heading: '正文',
      reference,
      requestId: 'tutor-req-collision-2',
    })
    expect(splitTutorPrompt(leading.prompt).question).toBe(leadingMarkerQuestion)
  })

  it('keeps legacy prompt parsing compatible when the student question contains a standalone marker', () => {
    const question = '老问题\n\n【本次问题】\n> 保留\n\n继续'
    const legacy = TUTOR_MARKER + '\n【第 1 课 · 余弦】\n余弦公式\n\n【本次问题】\n' + question
    expect(splitTutorPrompt(legacy).question).toBe(question)
    const wrapped = legacy.split('\n').map(line => '> ' + line).join('\n')
    expect(splitTutorPrompt(wrapped).question).toBe(question)
  })
})

describe('DSH chat nodes', () => {
  it('reads user and assistant text defensively', () => {
    expect(nodeText({ kind: 'user', content: [{ type: 'text', text: 'hi' }, { type: 'image' }] })).toBe('hi')
    expect(nodeText({ kind: 'assistant', blocks: [{ kind: 'text', text: 'hello' }] })).toBe('hello')
    expect(nodeText(null)).toBe('')
  })

  it('shows only the marked tutor thread and its streaming tail', () => {
    const thread = collectTutorThread([
      { kind: 'user', seq: 1, content: [{ type: 'text', text: '普通消息' }] },
      { kind: 'assistant', seq: 2, blocks: [{ kind: 'text', text: '普通回答' }] },
      { kind: 'user', seq: 3, content: [{ type: 'text', text: `${TUTOR_MARKER}\n【第 1 课】\n引用\n\n问题` }] },
      { kind: 'assistant', seq: 4, blocks: [{ kind: 'text', text: '回答' }] },
    ], { blocks: [{ kind: 'text', text: '正在输出' }] })

    expect(thread.open).toBe(true)
    expect(thread.messages.map(message => message.role)).toEqual(['user', 'assistant'])
    expect(thread.messages[0]?.context).toBe('第 1 课')
    expect(thread.messages[0]?.question).toBe('问题')
    expect(thread.streamingText).toBe('正在输出')
  })

  it('extracts note metadata from a follow-up answer even when it has no textbook citation', () => {
    const first = `${TUTOR_MARKER}
【第 1 课】
选中的原文

解释一下`
    const followUp = `${TUTOR_MARKER}
【第 1 课】

再详细一点`
    const thread = collectTutorThread([
      { kind: 'user', seq: 1, content: [{ type: 'text', text: first }] },
      { kind: 'assistant', seq: 2, blocks: [{ kind: 'text', text: '第一轮解释。\n\n【LR_NOTE_V1】第一轮要点' }] },
      { kind: 'user', seq: 3, content: [{ type: 'text', text: followUp }] },
      { kind: 'assistant', seq: 4, blocks: [{ kind: 'text', text: '第二轮解释。\n\n【LR_NOTE_V1】第二轮要点' }] },
    ], { blocks: [{ kind: 'text', text: '第三轮解释。\n\n【LR_NOTE_V1】第三轮要点' }] })
    expect(thread.messages.filter(message => message.role === 'assistant').map(message => ({ text: message.text, summary: message.summary, reference: message.reference }))).toEqual([
      { text: '第一轮解释。', summary: '第一轮要点', reference: null },
      { text: '第二轮解释。', summary: '第二轮要点', reference: null },
    ])
    expect(thread.streamingText.trimEnd()).toBe('第三轮解释。')
    expect(JSON.stringify(thread)).not.toContain('LR_NOTE_V1')
  })

  it('closes the thread when a later ordinary user message appears', () => {
    const thread = collectTutorThread([
      { kind: 'user', seq: 1, content: [{ type: 'text', text: `${TUTOR_MARKER}\n问题` }] },
      { kind: 'user', seq: 2, content: [{ type: 'text', text: '普通消息' }] },
      { kind: 'assistant', seq: 3, blocks: [{ kind: 'text', text: '普通回答' }] },
    ], null)
    expect(thread.open).toBe(false)
    expect(thread.messages).toHaveLength(1)
  })
})
