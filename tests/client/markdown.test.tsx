import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { LessonMarkdown } from '@/client/components/LessonMarkdown'
import { I18nProvider } from '@/client/i18n/context'
import { ZH } from '@/client/i18n/dictionaries'
import { collectHeadings, tocFromHeadings } from '@/client/lib/markdown'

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
})
