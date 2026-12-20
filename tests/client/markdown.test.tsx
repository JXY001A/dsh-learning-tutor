import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { LessonMarkdown } from '@/client/components/LessonMarkdown'
import { I18nProvider } from '@/client/i18n/context'
import { ZH } from '@/client/i18n/dictionaries'
import { collectHeadings, tocFromHeadings } from '@/client/lib/markdown'
import { stabilizeStreamingMarkdown } from '@/client/lib/tutor-stream'

function t(key: string): string {
  return ZH[key as keyof typeof ZH] ?? key
}

function render(markdown: string): string {
  return renderToStaticMarkup(
    <I18nProvider t={t}>
      <LessonMarkdown markdown={markdown} idPrefix="test" />
    </I18nProvider>,
  )
}

function renderTutor(markdown: string): string {
  return renderToStaticMarkup(
    <I18nProvider t={t}>
      <LessonMarkdown markdown={markdown} idPrefix="tutor-test" variant="tutor" />
    </I18nProvider>,
  )
}

describe('heading extraction', () => {
  it('uses stable, duplicate-safe IDs and leaves code fences alone', () => {
    const headings = collectHeadings([
      '# 标题',
      '',
      '## 本课目标',
      '',
      '```md',
      '## 代码里的标题',
      '```',
      '',
      '## 本课目标',
      '',
      '### 练习',
    ].join('\n'), 'test')

    expect(headings.map(item => item.text)).toEqual(['标题', '本课目标', '本课目标', '练习'])
    expect(headings.map(item => item.id)).toEqual([
      'test-标题',
      'test-本课目标',
      'test-本课目标-1',
      'test-练习',
    ])
    expect(tocFromHeadings(headings).map(item => item.text)).toEqual(['本课目标', '本课目标'])
  })
})

describe('LessonMarkdown', () => {
  it('renders GFM, KaTeX and raw details through the sanitized pipeline', () => {
    const html = render([
      '# 公式',
      '',
      '## 本课目标',
      '',
      '| 名称 | 值 |',
      '| --- | --- |',
      '| 平方 | $a^2$ |',
      '',
      '$$',
      '\\frac{1}{2}',
      '$$',
      '',
      '<details open><summary>答案</summary>',
      '',
      '**42**',
      '',
      '</details>',
      '',
      '```python',
      'print("hi")',
      '```',
    ].join('\n'))

    expect(html).toContain('data-lr-heading')
    expect(html).toContain('data-heading="本课目标"')
    expect(html).toContain('class="katex"')
    expect(html).toContain('katex-display')
    expect(html).toContain('<details')
    expect(html).toContain('class="lr-mdSummary"')
    expect(html).toContain('class="lr-tableWrap"')
    expect(html).toContain('class="lr-codeBlock"')
    expect(html).toContain('print')
  })

  it('strips scripts and inline event handlers from raw HTML', () => {
    const html = render('hello <script>alert(1)</script><img src=x onerror=alert(1)> world')
    expect(html).not.toContain('<script')
    expect(html).not.toContain('onerror')
    expect(html).toContain('hello')
  })

  it('renders the derivative sample with one styled key card, numbered steps, display KaTeX, table, highlighted code and copy', () => {
    const answer = [
      '> **重点**：求 $f(x)=x^2\\sin x$ 的导数，关键是乘积法则。',
      '',
      '1. 设 $u=x^2$，$v=\\sin x$。',
      '2. 分别求导：$u\'=2x$，$v\'=\\cos x$。',
      '3. 代入乘积法则：',
      '',
      '$$',
      'f\'(x)=2x\\sin x+x^2\\cos x',
      '$$',
      '',
      '| 部分 | 导数 | 说明 |',
      '| --- | --- | --- |',
      '| $x^2$ | $2x$ | 幂法则 |',
      '| $\\sin x$ | $\\cos x$ | 三角函数 |',
      '',
      '```python',
      'import sympy as sp',
      'x = sp.Symbol("x")',
      'sp.diff(x**2 * sp.sin(x), x)',
      '```',
      '',
      '> **易错点**：不要漏掉第二项的 $x^2\\cos x$。',
      '',
      '<script>alert(1)</script>',
      '<img src=x onerror=alert(1)>',
    ].join('\n')
    const html = renderTutor(answer)
    expect((html.match(/lr-tutorKeyCard/g) ?? []).length).toBeGreaterThanOrEqual(2)
    expect(html).toContain('katex-display')
    expect(html).toContain('lr-tableWrap')
    expect(html).toContain('lr-codeBlock')
    expect(html).toContain('lr-tokKw')
    expect(html).toContain('lr-copyBtn')
    expect(html).not.toContain('<script')
    expect(html).not.toContain('onerror')
  })

  it('renders an incomplete streaming code block as safe Markdown without raw fences', () => {
    const streaming = stabilizeStreamingMarkdown('推导如下：\n\n```python\nimport sympy as sp\ndiff = sp.diff')
    const html = renderTutor(streaming)
    expect(html).toContain('lr-codeBlock')
    expect(html).toContain('sympy')
    expect(html).not.toContain('```python')
  })
})
