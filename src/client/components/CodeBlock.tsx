import { useEffect, useState, type MouseEvent, type ReactNode } from 'react'
import { useT } from '@/client/i18n/context'
import { copyText } from '@/client/lib/clipboard'
import { cx } from '@/client/lib/cx'
import { Icon } from '@/client/components/Icon'

const PY_KEYWORDS = new Set(
  'False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield'.split(' '),
)
const SH_KEYWORDS = new Set('if then else elif fi for do done while case esac function in'.split(' '))
const JS_KEYWORDS = new Set(
  'async await break case catch class const continue debugger default delete do else enum export extends false finally for from function if implements import in instanceof interface let new null of private protected public readonly return static super switch this throw true try type typeof undefined var void while with yield'.split(' '),
)

function highlightLine(code: string, lang: string | undefined): ReactNode[] {
  const language = String(lang || '').toLowerCase()
  const python = language === 'python' || language === 'py'
  const shell = language === 'bash' || language === 'sh'
  const js = ['javascript', 'js', 'jsx', 'typescript', 'ts', 'tsx', 'mjs', 'cjs'].includes(language)
  const json = language === 'json'
  if (!python && !shell && !js && !json) return [code]
  const pattern = python
    ? /#[^\n]*|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\b(?:False|None|True|and|as|assert|async|await|break|class|continue|def|del|elif|else|except|finally|for|from|global|if|import|in|is|lambda|nonlocal|not|or|pass|raise|return|try|while|with|yield)\b|\b\d+(?:\.\d+)?\b|\b[A-Za-z_]\w*(?=\s*\()/g
    : shell
      ? /#[^\n]*|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\b(?:if|then|else|elif|fi|for|do|done|while|case|esac|function|in)\b|\b[A-Za-z_]\w*(?=\s*\()/g
      : js
        ? /\/\/[^\n]*|\/\*[^*]*\*+(?:[^/*][^*]*\*+)*\/|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`|\b(?:async|await|break|case|catch|class|const|continue|debugger|default|delete|do|else|enum|export|extends|false|finally|for|from|function|if|implements|import|in|instanceof|interface|let|new|null|of|private|protected|public|readonly|return|static|super|switch|this|throw|true|try|type|typeof|undefined|var|void|while|with|yield)\b|\b\d+(?:\.\d+)?\b|\b[A-Za-z_$][\w$]*(?=\s*\()/g
        : /"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\b(?:true|false|null)\b|-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b/g
  const keywords = python ? PY_KEYWORDS : shell ? SH_KEYWORDS : JS_KEYWORDS
  const out: ReactNode[] = []
  let last = 0
  let tokenIndex = 0
  let match: RegExpExecArray | null
  while ((match = pattern.exec(code)) !== null) {
    if (match.index > last) out.push(code.slice(last, match.index))
    const text = match[0]
    const cls = /^(#|\/\/|\/\*)/.test(text) ? 'lr-tokCom'
      : /^["'`]/.test(text) ? 'lr-tokStr'
        : /^-?\d/.test(text) ? 'lr-tokNum'
          : keywords.has(text) ? 'lr-tokKw' : 'lr-tokFn'
    out.push(<span key={`t${tokenIndex++}`} className={`lr-tok ${cls}`}>{text}</span>)
    last = pattern.lastIndex
  }
  if (last < code.length) out.push(code.slice(last))
  return out
}

interface CodeBlockProps {
  code: string
  lang?: string
  heading?: string
  headingId?: string
  className?: string
  onAsk?: (code: string, heading: string, headingId: string) => void
}

/** A code slab with language, line count, copy and optional ask action. */
export function CodeBlock(props: CodeBlockProps) {
  const t = useT()
  const [copied, setCopied] = useState(false)
  const [copyError, setCopyError] = useState(false)
  const code = String(props.code || '')
  const lines = code.split('\n')

  useEffect(() => {
    if (!copied) return undefined
    const timer = window.setTimeout(() => setCopied(false), 1500)
    return () => window.clearTimeout(timer)
  }, [copied])

  const onCopy = async (event: MouseEvent<HTMLButtonElement>) => {
    setCopyError(false); setCopied(false)
    const holder = event.currentTarget.closest<HTMLElement>('.lr-codeBlock')
    const ok = await copyText(code, holder)
    if (ok) setCopied(true)
    else setCopyError(true)
  }

  const language = String(props.lang || '').trim()
  const label = language === '' ? 'code' : language.toUpperCase()

  return (
    <div
      className={cx('lr-codeBlock', props.className)}
      data-heading={props.heading ?? ''}
      data-heading-id={props.headingId ?? ''}
    >
      <div className="lr-codeHead">
        <span className="lr-codeLang">{label}</span>
        <span className="lr-codeCount">{t('code.lines', { count: lines.length })}</span>
        <span className="lr-spacer" />
        {props.onAsk ? (
          <button
            type="button"
            className="lr-copyBtn lr-codeAskBtn"
            onClick={() => props.onAsk?.(code, props.heading ?? '', props.headingId ?? '')}
            aria-label={t('ask.codeTitle')}
            title={t('ask.codeTitle')}
          >
            <Icon name="spark" size={15} />
            <span>{t('ask.label')}</span>
          </button>
        ) : null}
        <button
          type="button"
          className="lr-copyBtn"
          onClick={onCopy}
          aria-label={copied ? t('code.copied') : (copyError ? t('code.copyFailedRetry') : t('code.copy'))}
          title={t('code.copy')}
        >
          <Icon name={copied ? 'check' : 'copy'} size={15} />
          <span aria-live="polite">
            {copied ? t('code.copied') : (copyError ? t('code.copyFailedRetry') : t('code.copy'))}
          </span>
        </button>
      </div>
      <pre className="lr-codePre">
        <code className="lr-codeLines">
          {lines.map((line, lineIndex) => (
            <span key={lineIndex} className="lr-codeLine" data-line={lineIndex + 1}>
              <span className="lr-ln" aria-hidden="true">{lineIndex + 1}</span>
              <span className="lr-codeText">{highlightLine(line, props.lang)}</span>
            </span>
          ))}
        </code>
      </pre>
    </div>
  )
}
