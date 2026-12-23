// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { readableTextFromRange, rangeFromReadableText } from '@/client/lib/selection-text'

function formula(visible: string, mathml: string): string {
  return `<span class="katex"><span class="katex-mathml"><math><semantics><mrow>${mathml}</mrow><annotation>${mathml}</annotation></semantics></math></span><span class="katex-html">${visible}</span></span>`
}

function buildArticle(): HTMLElement {
  document.body.innerHTML = [
    '<article data-lr-selectable data-lr-source="readme">',
    '<p>学习检查点：如果 ' + formula('x', 'xx') + ' 只是很小地变化，' + formula('f(x)', 'f(x)f(x)') + ' 的变化量与 ' + formula('x', 'xx') + ' 的变化量之比会趋近于导数。</p>',
    '<p>第二段普通文字</p>',
    '</article>',
  ].join('')
  return document.querySelector('article')!
}

describe('readable selection text and range lookup', () => {
  it('keeps visible KaTeX output once and drops hidden MathML duplicates', () => {
    const article = buildArticle()
    const paragraph = article.querySelector('p')!
    const range = document.createRange()
    range.selectNodeContents(paragraph)
    const text = readableTextFromRange(range)
    expect(text).toBe('学习检查点：如果 x 只是很小地变化，f(x) 的变化量与 x 的变化量之比会趋近于导数。')
    expect(text).not.toContain('\n')
    expect(text).not.toContain('xx')
    const recreated = rangeFromReadableText(article, text)
    expect(recreated).not.toBeNull()
    expect(readableTextFromRange(recreated!)).toBe(text)
  })

  it('preserves line breaks across block elements and can recreate the range', () => {
    const article = buildArticle()
    const range = document.createRange()
    range.setStart(article.querySelectorAll('p')[0]!.firstChild!, 2)
    range.setEnd(article.querySelectorAll('p')[1]!.firstChild!, 4)
    const text = readableTextFromRange(range)
    expect(text).toContain('\n第二段')
    const recreated = rangeFromReadableText(article, text)
    expect(recreated).not.toBeNull()
    expect(readableTextFromRange(recreated!)).toBe(text)
  })


  it('extracts multi-line code selections without hidden line numbers or MathML duplicates', () => {
    document.body.innerHTML = [
      '<div class="lr-codeBlock"><code>',
      '<span class="lr-codeLine"><span class="lr-ln" aria-hidden="true">1</span><span class="lr-codeText">w = w - lr * dw</span></span>',
      '<span class="lr-codeLine"><span class="lr-ln" aria-hidden="true">2</span><span class="lr-codeText">b = b - lr * db</span></span>',
      '</code></div>',
    ].join('')
    const block = document.querySelector('.lr-codeBlock')!
    const range = document.createRange()
    range.selectNodeContents(block)
    expect(readableTextFromRange(range)).toBe('w = w - lr * dw\nb = b - lr * db')
  })

})
