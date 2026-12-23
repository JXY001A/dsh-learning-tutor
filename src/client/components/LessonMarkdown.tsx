import { memo, useLayoutEffect, useMemo, useRef, type MouseEvent } from 'react'
import type { Element, ElementContent } from 'hast'
import type { PluggableList } from 'unified'
import rehypeKatex from 'rehype-katex'
import rehypeRaw from 'rehype-raw'
import rehypeSanitize from 'rehype-sanitize'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import { CodeBlock } from '@/client/components/CodeBlock'
import { Icon } from '@/client/components/Icon'
import { markdownSanitizeSchema, rehypeHeadingContexts } from '@/client/lib/markdown'

const REMARK_PLUGINS = [remarkGfm, remarkMath]

function textOfHast(node: ElementContent | Element): string {
  if (node.type === 'text') return node.value
  if ('children' in node) return node.children.map(child => textOfHast(child as ElementContent | Element)).join('')
  return ''
}

function MarkdownHeading(props: any) {
  const { level, children, anchorLinks, onJumpHeading, anchorLabel, node: _node, ...rest } = props
  const Tag = `h${level}`
  const id = typeof rest.id === 'string' ? rest.id : ''
  return (
    <Tag {...rest} className={`lr-mdHeading lr-mdH${level}`}>
      <span className="lr-headingText">{children}</span>
      {anchorLinks && level >= 2 && id ? (
        <a
          className="lr-headingAnchor"
          href={`#${id}`}
          title={anchorLabel ?? ''}
          aria-label={`${anchorLabel ?? ''} ${id}`}
          onClick={(event: MouseEvent<HTMLAnchorElement>) => {
            event.preventDefault()
            onJumpHeading?.(id)
          }}
        >
          #
        </a>
      ) : null}
    </Tag>
  )
}

interface LessonMarkdownProps {
  markdown: string
  idPrefix: string
  variant?: 'article' | 'tutor'
  onAskCode?: (code: string, heading: string, headingId: string) => void
  onJumpHeading?: (id: string) => void
  anchorLabel?: string
}

/** Markdown notes and tutor answers rendered with GFM, KaTeX and safe raw details. */
function LessonMarkdownImpl(props: LessonMarkdownProps) {
  const { idPrefix, onAskCode, onJumpHeading, variant = 'article', anchorLabel } = props
  const rehypePlugins = useMemo<PluggableList>(() => [
    rehypeRaw,
    [rehypeSanitize, markdownSanitizeSchema],
    () => rehypeHeadingContexts(idPrefix),
    rehypeKatex,
  ], [idPrefix])

  // Changing renderer identities remounts selected text on every toolbar update.
  const callbacks = useRef({ onAskCode, onJumpHeading })
  useLayoutEffect(() => {
    callbacks.current = { onAskCode, onJumpHeading }
  }, [onAskCode, onJumpHeading])
  const canJump = typeof onJumpHeading === 'function'
  const canAsk = typeof onAskCode === 'function'
  const components: Components = useMemo(() => {
    const heading = (level: number) => (headingProps: any) => (
      <MarkdownHeading
        {...headingProps}
        level={level}
        anchorLinks={variant === 'article' && canJump}
        onJumpHeading={canJump ? (id: string) => callbacks.current.onJumpHeading?.(id) : undefined}
        anchorLabel={anchorLabel}
      />
    )
    return {
      h1: heading(1),
      h2: heading(2),
      h3: heading(3),
      h4: heading(4),
      h5: heading(5),
      h6: heading(6),
      p: ({ node: _node, children, ...rest }) => <p {...rest} className="lr-mdP">{children}</p>,
      pre: ({ node, children, ...rest }) => {
        const first = node?.children.find((child): child is Element => child.type === 'element' && child.tagName === 'code')
        if (first !== undefined) {
          const classNameValue = first.properties?.className
          const className = Array.isArray(classNameValue) ? classNameValue.join(' ') : String(classNameValue ?? '')
          const language = /language-([\w-]+)/.exec(className)?.[1] ?? ''
          const text = textOfHast(first).replace(/\n$/, '')
          const headingText = typeof first.properties?.['data-heading'] === 'string' ? first.properties['data-heading'] : ''
          const headingId = typeof first.properties?.['data-heading-id'] === 'string' ? first.properties['data-heading-id'] : ''
          return (
            <CodeBlock
              code={text}
              lang={language}
              heading={headingText}
              headingId={headingId}
              onAsk={canAsk ? (code, heading, id) => callbacks.current.onAskCode?.(code, heading, id) : undefined}
            />
          )
        }
        return <pre {...rest} className="lr-codePre">{children}</pre>
      },
      code: ({ node: _node, children, ...rest }) => <code {...rest} className="lr-inlineCode">{children}</code>,
      a: ({ node: _node, children, href, ...rest }) => {
        const external = typeof href === 'string' && !href.startsWith('#')
        return (
          <a
            {...rest}
            className="lr-link"
            href={href}
            {...(external ? { target: '_blank', rel: 'noreferrer noopener' } : {})}
          >
            {children}
          </a>
        )
      },
      table: ({ node: _node, children, ...rest }) => (
        <div className="lr-tableWrap">
          <table {...rest} className="lr-mdTable">{children}</table>
        </div>
      ),
      details: ({ node: _node, children, ...rest }) => <details {...rest} className="lr-mdDetails">{children}</details>,
      summary: ({ node: _node, children, ...rest }) => (
        <summary {...rest} className="lr-mdSummary">
          <span className="lr-mdChevron"><Icon name="chevron" size={14} /></span>
          {children}
        </summary>
      ),
      blockquote: ({ node: _node, children, ...rest }) => <blockquote {...rest} className={variant === 'tutor' ? 'lr-mdQuote lr-tutorKeyCard' : 'lr-mdQuote'}>{children}</blockquote>,
      ul: ({ node: _node, children, ...rest }) => <ul {...rest} className="lr-mdList">{children}</ul>,
      ol: ({ node: _node, children, ...rest }) => <ol {...rest} className="lr-mdList">{children}</ol>,
      li: ({ node: _node, children, ...rest }) => <li {...rest} className="lr-mdLi">{children}</li>,
      hr: ({ node: _node, ...rest }) => <hr {...rest} className="lr-mdHr" />,
      img: ({ node: _node, ...rest }) => <img {...rest} className="lr-mdImage" loading="lazy" alt={rest.alt ?? ''} />,
    }
  }, [anchorLabel, canAsk, canJump, variant])

  return (
    <ReactMarkdown
      remarkPlugins={REMARK_PLUGINS}
      rehypePlugins={rehypePlugins}
      components={components}
    >
      {props.markdown}
    </ReactMarkdown>
  )
}

/** Memoized so parent composer/drag/selection state updates do not re-parse long lesson or tutor transcripts. */
export const LessonMarkdown = memo(LessonMarkdownImpl)
