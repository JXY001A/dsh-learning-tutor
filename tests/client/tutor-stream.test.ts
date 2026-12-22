import { describe, expect, it } from 'vitest'
import { stabilizeStreamingMarkdown } from '@/client/lib/tutor-stream'

describe('streaming Markdown stabilization', () => {
  it('closes an unfinished fenced code block and is stable once the real fence arrives', () => {
    const partial = '先看代码：\n\n```python\nimport sympy as sp\n'
    const stabilized = stabilizeStreamingMarkdown(partial)
    expect(stabilized).toContain('```python')
    expect(stabilized.trimEnd().endsWith('```')).toBe(true)
    const final = partial + '```\n'
    expect(stabilizeStreamingMarkdown(final)).toBe(final)
    expect(stabilizeStreamingMarkdown(final).trimEnd()).toBe(stabilized.trimEnd())
  })

  it('closes balanced display math while streaming, but leaves an incomplete brace open', () => {
    expect(stabilizeStreamingMarkdown('$$\\frac{1}{2}')).toBe('$$\\frac{1}{2}\n$$')
    expect(stabilizeStreamingMarkdown('$$\\frac{1}{2')).toBe('$$\\frac{1}{2')
    expect(stabilizeStreamingMarkdown('$$\\frac{1}{2}$$')).toBe('$$\\frac{1}{2}$$')
    expect(stabilizeStreamingMarkdown('```\n$$\n```')).toBe('```\n$$\n```')
  })

  it('hides incomplete table headers/separators and partial rows while streaming without touching complete tables', () => {
    const head = '| 部分 | 导数 | 依据 |'
    const sep = '| --- | --- | --- |'
    const row1 = '| $x^2$ | $2x$ | 幂法则 |'
    const row2 = '| $\\sin x$ | $\\cos x$ | 三角函数导数 |'
    expect(stabilizeStreamingMarkdown('结论如下：\n\n' + head)).toBe('结论如下：\n')
    expect(stabilizeStreamingMarkdown(head + '\n| --- |')).not.toContain('|')
    expect(stabilizeStreamingMarkdown(head + '\n| --- | --- |')).not.toContain('|')
    const partialRow = stabilizeStreamingMarkdown('说明：\n\n' + head + '\n' + sep + '\n| $x^2$ | $2x$')
    expect(partialRow).toContain(head)
    expect(partialRow).toContain(sep)
    expect(partialRow).not.toContain('| $x^2$ | $2x$')
    const complete = '说明：\n\n' + head + '\n' + sep + '\n' + row1 + '\n' + row2
    expect(stabilizeStreamingMarkdown(complete)).toBe(complete)
    expect(stabilizeStreamingMarkdown(complete + '\n')).toBe(complete + '\n')
  })

  it('leaves tables inside code fences untouched and supports a pipe-less header', () => {
    const fenced = '```md\n| a | b |\n| --- |\n```'
    expect(stabilizeStreamingMarkdown(fenced)).toBe(fenced)
    expect(stabilizeStreamingMarkdown('A | B\n| --- | --- |\n| 1')).toBe('A | B\n| --- | --- |')
    expect(stabilizeStreamingMarkdown('A | B\n| --- | --- |\n| 1 | 2 |')).toBe('A | B\n| --- | --- |\n| 1 | 2 |')
  })

  it('hides a trailing unpaired inline math fragment while streaming and keeps complete or escaped dollars', () => {
    expect(stabilizeStreamingMarkdown('> **易错点**：不要漏掉第二项 $x')).toBe('> **易错点**：不要漏掉第二项')
    const complete = '> **易错点**：不要漏掉第二项 $x^2\\cos x$；两项都要保留。'
    expect(stabilizeStreamingMarkdown(complete)).toBe(complete)
    expect(stabilizeStreamingMarkdown('价格是 \\$5，公式 $x')).toBe('价格是 \\$5，公式')
    expect(stabilizeStreamingMarkdown('行内代码 `$x` 和公式 $y$')).toBe('行内代码 `$x` 和公式 $y$')
  })
})
