import { describe, expect, it } from 'vitest'
import { collectTutorThread, compactTutorContext, nodeText, splitTutorPrompt } from '@/client/lib/tutor'
import { TUTOR_MARKER } from '@/shared/constants'

describe('tutor prompt parsing', () => {
  it('splits attribution, quote and follow-up question', () => {
    const prompt = `${TUTOR_MARKER}\n【第 1 课 · 本课目标】\n第一段\n第二段\n\n请解释这个例子`
    expect(splitTutorPrompt(prompt)).toEqual({
      context: '第 1 课 · 本课目标',
      quote: '第一段\n第二段',
      question: '请解释这个例子',
    })
  })

  it('keeps an unmarked prompt as a plain question', () => {
    expect(splitTutorPrompt('直接提问')).toEqual({ context: '', quote: '', question: '直接提问' })
  })

  it('shortens the context chip to the heading and line range', () => {
    expect(compactTutorContext('第 1 课 · 本课目标 · L3–5')).toBe('本课目标 · L3–5')
    expect(compactTutorContext('第 1 课 · 本课目标')).toBe('本课目标')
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
