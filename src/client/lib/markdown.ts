import GithubSlugger from 'github-slugger'
import type { Element, Root, RootContent } from 'hast'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import remarkParse from 'remark-parse'
import { unified } from 'unified'
import type { Options as SanitizeOptions } from 'rehype-sanitize'
import { defaultSchema } from 'rehype-sanitize'

export interface HeadingItem {
  id: string
  level: number
  text: string
}

interface AstNode {
  type: string
  value?: string
  alt?: string
  depth?: number
  children?: AstNode[]
}

const markdownParser = unified().use(remarkParse).use(remarkGfm).use(remarkMath)

function astText(node: AstNode): string {
  if (typeof node.value === 'string') return node.value
  if (typeof node.alt === 'string' && node.type === 'image') return node.alt
  if (Array.isArray(node.children)) return node.children.map(astText).join('')
  return ''
}

/** Extract h1–h6 headings with the same slug sequence the rehype plugin uses. */
export function collectHeadings(markdown: string, idPrefix = 'lr-h'): HeadingItem[] {
  const tree = markdownParser.parse(markdown) as unknown as AstNode
  const slugger = new GithubSlugger()
  const headings: HeadingItem[] = []
  const walk = (node: AstNode) => {
    if (node.type === 'heading') {
      const text = astText(node).trim()
      headings.push({
        id: `${idPrefix}-${slugger.slug(text)}`,
        level: node.depth ?? 1,
        text,
      })
    }
    for (const child of node.children ?? []) walk(child)
  }
  walk(tree)
  return headings
}

/** The chapter list shown beside the article (level-two headings, matching the old UI). */
export function tocFromHeadings(headings: HeadingItem[]): HeadingItem[] {
  return headings.filter(item => item.level === 2)
}

function hastText(node: Root | RootContent): string {
  if (node.type === 'text') return node.value
  if (node.type === 'element' && node.tagName === 'img') {
    const alt = node.properties?.alt
    return typeof alt === 'string' ? alt : ''
  }
  if ('children' in node) return node.children.map(child => hastText(child)).join('')
  return ''
}

function visitElements(node: Root | RootContent, visit: (element: Element) => void): void {
  if (node.type === 'element') visit(node)
  if ('children' in node) {
    for (const child of node.children) visitElements(child, visit)
  }
}

/**
 * Attach stable IDs plus the current H2/H3 context to every block. Selection
 * handling reads these `data-heading` attributes later, without DOM scraping.
 */
export function rehypeHeadingContexts(idPrefix: string) {
  return (tree: Root): void => {
    const slugger = new GithubSlugger()
    let h2 = ''
    let h3 = ''
    let h2id = ''
    let h3id = ''
    visitElements(tree, element => {
      const tag = element.tagName
      const heading = /^h([1-6])$/.exec(tag)
      if (heading !== null) {
        const level = Number(heading[1])
        const text = hastText(element).trim()
        const id = `${idPrefix}-${slugger.slug(text)}`
        element.properties = { ...element.properties, id, 'data-lr-heading': '' }
        if (level === 1) {
          h2 = ''
          h3 = ''
          h2id = ''
          h3id = ''
        } else if (level === 2) {
          h2 = text
          h3 = ''
          h2id = id
          h3id = ''
        } else {
          h3 = text
          h3id = id
        }
      }
      const label = [h2, h3].filter(Boolean).join(' › ')
      element.properties = {
        ...element.properties,
        'data-heading': label,
        'data-heading-id': h3id || h2id,
      }
    })
  }
}

/**
 * Sanitize raw Markdown HTML before KaTeX adds its generated markup. The
 * allowlist is the GitHub-style default plus the native `details` inputs used
 * by lesson callouts.
 */
export const markdownSanitizeSchema: SanitizeOptions = {
  ...defaultSchema,
  attributes: {
    ...defaultSchema.attributes,
    details: [...(defaultSchema.attributes?.details ?? []), 'open'],
    input: [...(defaultSchema.attributes?.input ?? []), ['checked', true]],
  },
}
