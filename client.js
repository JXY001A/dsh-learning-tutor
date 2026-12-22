/**
 * Browser half of “学习教程 · 选中即问”.
 *
 * Registers the left-sidebar full-page learning workspace and an optional
 * right-sidebar tab. It reads the lesson snapshot from the Host half, renders
 * each README as Markdown, shows the same lesson's reference Python code, and
 * turns a text selection into a quote sent to the Session's normal composer.
 */
window.__ModuleLoader__.load({
  id: 'dsh-learning-tutor',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useRef, useSyncExternalStore } = React

    const PACKAGE_NAME = 'dsh-learning-tutor'
    const NS = 'lessonTutor'
    const KIND = PACKAGE_NAME + ':lesson-reader'
    const LESSONS_ROUTE = '/dsh-learning-tutor/lessons.json'
    const GUIDE_ENTRY_ID = 'lesson-reader'

    // ── Copy ──────────────────────────────────────────────────────────────

    const ZH = {
      'tab.title': '学习教程',
      'guide.description': '读本地教程，选中文字即可问助教',
      'catalog.intro': '从第 1 课到第 10 课：先读讲义，再对照同课参考代码，随时划选内容向 AI 助教提问。',
      'catalog.source': '来源：~/Desktop/learn-embedding · 只读',
      'catalog.open': '打开第 {number} 课：{title}',
      'catalog.codeCount': '{count} 个代码文件',
      'catalog.warnings': '{count} 个课程目录无法读取',
      'select.label': '选择课程',
      'view.label': '阅读视图',
      'view.readme': '讲义',
      'view.code': '参考代码',
      'action.refresh': '重新读取',
      'action.back': '返回课程目录',
      'loading': '正在读取课程…',
      'error.load': '读取课程失败',
      'error.retry': '重试',
      'error.hint': '请确认 ~/Desktop/learn-embedding 存在，并且每个课程文件夹里有 README.md。',
      'error.detail': '技术详情',
      'empty.title': '还没有课程',
      'empty.body': '请在 ~/Desktop/learn-embedding 放入 01–10 编号的课程目录，每课包含一个 README.md。',
      'code.empty': '这一课没有参考代码文件。',
      'code.emptyHint': '第 10 课是选学阅读，只有讲义。',
      'code.lines': '共 {count} 行',
      'code.selectFile': '选择参考代码文件',
      'ask.label': '问助教',
      'ask.instruction': '请助教讲解上面引用的这段内容。',
      'ask.codeInstruction': '请助教解释上面引用的这段代码。',
      'ask.codeTitle': '把整段代码发给助教',
      'reading.progress': '阅读进度',
      'ask.summaryLabel': '学习教程',
      'ask.busy': '正在发送消息，请稍后再问助教。',
      'ask.failed': '没能把引用放进输入框，请稍后再试。',
      'ask.sent': '已将引用发给助教',
      'code.copy': '复制',
      'code.copied': '已复制',
      'code.failed': '复制失败',
      'toc.title': '章节目录',
      'toc.label': '本课目录',
      'heading.anchor': '本节锚点',
      'toc.collapse': '收起目录',
      'toc.expand': '展开目录',
      'action.backToNotes': '返回讲义',
      'code.readonly': '参考代码 · 只读 · 选中文字可问助教',
      'workspace.title': 'AI 技术学习工作台',
      'view.split': '分屏对照',
      'catalog.count': '共 {count} 课',
      'catalog.notesOnly': '仅讲义',
      'source.readonly': '只读',
      'main.loading': '正在连接当前会话…',
      'main.noSessionTitle': '还没有可用的会话',
      'main.noSessionBody': '请先在左侧选择一个会话或新建会话，再点「学习教程」。',
      'main.errorTitle': '学习教程暂时无法连接当前会话',
      'main.errorHint': '请先点左侧会话返回，再重新打开「学习教程」。',
      'split.label': '调整讲义与代码分栏宽度',
      'split.copy': '复制代码',
      'split.close': '关闭分屏',
      'code.meta': '只读 · {count} 行',
      'ask.wholeFile': '问助教（整文件）',
      'code.copyAll': '复制全部',
      'ask.draftBusy': '当前输入框有草稿或附件，请先清空或发送后再问助教。',
      'ai.title': 'AI 助教',
      'ai.quotePrefix': '引用：',
      'ai.contextArrow': '↳',
      'ai.locateSource': '定位到讲义原文',
      'ai.copyAnswer': '复制解答',
      'ai.toggle': '打开或关闭 AI 助教',
      'ai.close': '关闭 AI 助教',
      'ai.emptyTitle': '从一个问题开始',
      'ai.emptyBody': '划选讲义或代码里的文字，点击「问助教」；也可以直接在下方输入问题。',
      'ai.you': '你',
      'ai.citation': '引用',
      'ai.locate': '定位原文',
      'ai.removeQuote': '移除',
      'ai.placeholder': '继续追问，或划选新内容提问...',
      'ai.inputLabel': '向 AI 助教提问',
      'ai.enterHint': 'Enter 发送',
      'ai.send': '发送',
    }

    const EN = {
      'tab.title': 'Learning tutor',
      'guide.description': 'Read local lessons and ask the tutor about selected text',
      'catalog.intro': 'From lesson 1 to 10: read the notes, compare that lesson’s reference code, and select any passage to ask the AI tutor.',
      'catalog.source': 'Source: ~/Desktop/learn-embedding · read-only',
      'catalog.open': 'Open lesson {number}: {title}',
      'catalog.codeCount': '{count} code files',
      'catalog.warnings': '{count} lesson folders could not be read',
      'select.label': 'Choose a lesson',
      'view.label': 'Reading view',
      'view.readme': 'Notes',
      'view.code': 'Reference code',
      'action.refresh': 'Reload',
      'action.back': 'Back to course list',
      'loading': 'Loading lessons…',
      'error.load': 'Could not load the lessons',
      'error.retry': 'Retry',
      'error.hint': 'Check that ~/Desktop/learn-embedding exists and each lesson folder contains a README.md.',
      'error.detail': 'Technical details',
      'empty.title': 'No lessons yet',
      'empty.body': 'Put numbered lesson folders 01–10 with a README.md in each under ~/Desktop/learn-embedding.',
      'code.empty': 'This lesson has no reference code files.',
      'code.emptyHint': 'Lesson 10 is optional reading and contains only notes.',
      'code.lines': '{count} lines',
      'code.selectFile': 'Choose a reference code file',
      'ask.label': 'Ask the tutor',
      'ask.instruction': 'Please explain the quoted lesson passage above.',
      'ask.codeInstruction': 'Please explain the quoted code above.',
      'ask.codeTitle': 'Send this code block to the tutor',
      'reading.progress': 'Reading progress',
      'ask.summaryLabel': 'Learning tutor',
      'ask.busy': 'A message is being sent; ask the tutor again in a moment.',
      'ask.failed': 'Could not put the quote into the message box. Please try again.',
      'ask.sent': 'Quote sent to the tutor',
      'code.copy': 'Copy',
      'code.copied': 'Copied',
      'code.failed': 'Copy failed',
      'toc.title': 'Chapters',
      'toc.label': 'On this page',
      'heading.anchor': 'Section anchor',
      'toc.collapse': 'Collapse contents',
      'toc.expand': 'Expand contents',
      'action.backToNotes': 'Back to notes',
      'code.readonly': 'Reference code · read-only · select text to ask',
      'workspace.title': 'AI learning workspace',
      'view.split': 'Split',
      'catalog.count': '{count} lessons',
      'catalog.notesOnly': 'Notes only',
      'source.readonly': 'Read-only',
      'main.loading': 'Connecting to the current session…',
      'main.noSessionTitle': 'No session is available',
      'main.noSessionBody': 'Select or create a session on the left, then open “Learning tutor”.',
      'main.errorTitle': 'The learning workspace cannot connect to this session',
      'main.errorHint': 'Return to a session on the left and reopen “Learning tutor”.',
      'split.label': 'Resize notes and code panes',
      'split.copy': 'Copy code',
      'split.close': 'Close split',
      'code.meta': 'Read-only · {count} lines',
      'ask.wholeFile': 'Ask tutor (whole file)',
      'code.copyAll': 'Copy all',
      'ask.draftBusy': 'The composer already has a draft or attachments. Clear or send it before asking the tutor.',
      'ai.title': 'AI tutor',
      'ai.quotePrefix': 'Quote: ',
      'ai.contextArrow': '↳',
      'ai.locateSource': 'Locate source',
      'ai.copyAnswer': 'Copy answer',
      'ai.toggle': 'Open or close the AI tutor',
      'ai.close': 'Close AI tutor',
      'ai.emptyTitle': 'Start with a question',
      'ai.emptyBody': 'Select notes or code and click “Ask the tutor”, or just type a question below.',
      'ai.you': 'You',
      'ai.citation': 'Quote',
      'ai.locate': 'Locate source',
      'ai.removeQuote': 'Remove',
      'ai.placeholder': 'Ask a follow-up, or select new content...',
      'ai.inputLabel': 'Ask the AI tutor',
      'ai.enterHint': 'Enter to send',
      'ai.send': 'Send',
    }

    // ── Icons (stroke always rides currentColor) ─────────────────────────

    function IconBase({ size = 16, className, children }) {
      return h('svg', {
        xmlns: 'http://www.w3.org/2000/svg',
        width: size,
        height: size,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.8,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        className,
        'aria-hidden': 'true',
        focusable: 'false',
      }, children)
    }

    function BookIcon({ size = 16, className } = {}) {
      return h(IconBase, { size, className },
        h('path', { key: 'p1', d: 'M12 6.7C10.3 5.3 8 4.6 4.6 4.6v13.2c3.4 0 5.7.7 7.4 2.1 1.7-1.4 4-2.1 7.4-2.1V4.6c-3.4 0-5.7.7-7.4 2.1Z' }),
        h('path', { key: 'p2', d: 'M12 6.7v13.2' }),
        h('path', { key: 'p3', d: 'M15.3 9.5h3M15.3 12.4h3' }))
    }

    function RefreshIcon({ size = 15, className } = {}) {
      return h(IconBase, { size, className },
        h('path', { key: 'p1', d: 'M20 12a8 8 0 1 1-2.34-5.66' }),
        h('path', { key: 'p2', d: 'M20 4.5v4.2h-4.2' }))
    }

    function BackIcon({ size = 16, className } = {}) {
      return h(IconBase, { size, className },
        h('path', { key: 'p1', d: 'M14.5 5.5 8 12l6.5 6.5' }),
        h('path', { key: 'p2', d: 'M8.5 12H20' }))
    }

    function ChevronIcon({ size = 14, className } = {}) {
      return h(IconBase, { size, className },
        h('path', { key: 'p1', d: 'm9 5.5 6.5 6.5L9 18.5' }))
    }

    function AskIcon({ size = 14, className } = {}) {
      return h(IconBase, { size, className },
        h('path', { key: 'p1', d: 'M12 3.7c-4.4 0-8 2.9-8 6.5 0 2 1.1 3.8 2.9 5L5.7 20l4-2c.7.1 1.5.2 2.3.2 4.4 0 8-2.9 8-6.5s-3.6-6.5-8-6.5Z' }),
        h('path', { key: 'p2', d: 'M9.3 9.3c.3-1 1.3-1.6 2.6-1.6 1.6 0 2.8.9 2.8 2.2 0 1.6-1.8 1.8-2.7 2.6' }),
        h('circle', { key: 'c1', cx: 12, cy: 15.3, r: 0.7, fill: 'currentColor', stroke: 'none' }))
    }

    function CopyIcon({ size = 13, className } = {}) {
      return h(IconBase, { size, className },
        h('rect', { key: 'r1', x: 9, y: 9, width: 11, height: 11, rx: 2 }),
        h('path', { key: 'p1', d: 'M5 15V6a2 2 0 0 1 2-2h9' }))
    }

    function CheckIcon({ size = 13, className } = {}) {
      return h(IconBase, { size, className }, h('path', { key: 'p1', d: 'm5 12.5 4.2 4.2L19 7' }))
    }

    function TocIcon({ size = 13, className } = {}) {
      return h(IconBase, { size, className }, h('path', { key: 'p1', d: 'M4 6h16M4 12h11M4 18h7' }))
    }

    // ── Markdown: a small, dependency-free parser for the lesson corpus ───

    function CodeIcon({ size = 15, className } = {}) {
      return h(IconBase, { size, className },
        h('path', { key: 'p1', d: 'm9 6-6 6 6 6' }),
        h('path', { key: 'p2', d: 'm15 6 6 6-6 6' }))
    }

    function SplitIcon({ size = 15, className } = {}) {
      return h(IconBase, { size, className },
        h('rect', { key: 'r1', x: 3, y: 4, width: 18, height: 16, rx: 2 }),
        h('path', { key: 'p1', d: 'M12 4v16' }))
    }

    function SparkIcon({ size = 15, className } = {}) {
      return h(IconBase, { size, className },
        h('path', { key: 'p1', d: 'M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3Z' }),
        h('path', { key: 'p2', d: 'M19 16v4M17 18h4' }))
    }

    function LockIcon({ size = 14, className } = {}) {
      return h(IconBase, { size, className },
        h('rect', { key: 'r1', x: 5, y: 11, width: 14, height: 10, rx: 2 }),
        h('path', { key: 'p1', d: 'M8 11V8a4 4 0 0 1 8 0v3' }))
    }

    function CloseIcon({ size = 16, className } = {}) {
      return h(IconBase, { size, className },
        h('path', { key: 'p1', d: 'm6 6 12 12M18 6 6 18' }))
    }

    function SendIcon({ size = 15, className } = {}) {
      return h(IconBase, { size, className },
        h('path', { key: 'p1', d: 'm21 3-7 18-4-8-8-4 19-6Z' }),
        h('path', { key: 'p2', d: 'M10 13 21 3' }))
    }

    function FileIcon({ size = 15, className } = {}) {
      return h(IconBase, { size, className },
        h('path', { key: 'p1', d: 'M6 3h8l4 4v14H6Z' }),
        h('path', { key: 'p2', d: 'M14 3v4h4' }))
    }

    function FolderIcon({ size = 14, className } = {}) {
      return h(IconBase, { size, className },
        h('path', { key: 'p1', d: 'M3 6.5h6.2l2 2H21v10.5H3Z' }))
    }

    function LocateIcon({ size = 14, className } = {}) {
      return h(IconBase, { size, className },
        h('circle', { key: 'c1', cx: 12, cy: 12, r: 6 }),
        h('circle', { key: 'c2', cx: 12, cy: 12, r: 1.5 }),
        h('path', { key: 'p1', d: 'M12 2v4M12 18v4M2 12h4M18 12h4' }))
    }

    const FENCE_RE = /^\s{0,3}```(.*)$/
    const DETAILS_OPEN_RE = /^\s*<details\b/i

    function isHorizontalRule(line) {
      return /^\s{0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)
    }

    function isUnorderedItem(line) {
      return /^\s{0,3}[-*+]\s+/.test(line)
    }

    function isOrderedItem(line) {
      return /^\s{0,3}\d+[.)]\s+/.test(line)
    }

    function startsBlock(line) {
      const trimmed = line.trim()
      return FENCE_RE.test(line)
        || /^#{1,6}\s/.test(trimmed)
        || DETAILS_OPEN_RE.test(line)
        || /^\s{0,3}>\s?/.test(line)
        || isUnorderedItem(line)
        || isOrderedItem(line)
        || isHorizontalRule(line)
        || /^\s*\|/.test(line)
        || /^\s*\$\$/.test(line)
    }

    /**
     * Turn the lesson Markdown into a small block AST. It covers the syntax the
     * lessons use: ATX headings, paragraphs, fenced code, blockquotes, flat
     * ordered/unordered lists, thematic breaks and <details>/<summary> blocks.
     */
    function parseMarkdown(source) {
      const text = String(source === undefined || source === null ? '' : source)
        .replace(/^\uFEFF/, '')
        .replace(/\r\n?/g, '\n')
      return parseMarkdownLines(text.split('\n'))
    }

    function parseMarkdownLines(lines) {
      const blocks = []
      let index = 0
      while (index < lines.length) {
        const line = lines[index]
        if (line.trim() === '') {
          index += 1
          continue
        }

        const fence = FENCE_RE.exec(line)
        if (fence !== null) {
          const language = fence[1].trim()
          const code = []
          index += 1
          while (index < lines.length && !/^\s{0,3}```\s*$/.test(lines[index])) {
            code.push(lines[index])
            index += 1
          }
          if (index < lines.length) index += 1
          blocks.push({ type: 'code', lang: language, code: code.join('\n') })
          continue
        }

        if (DETAILS_OPEN_RE.test(line)) {
          const chunk = []
          while (index < lines.length) {
            chunk.push(lines[index])
            index += 1
            if (/<\/details\s*>/i.test(chunk.join('\n'))) break
          }
          const html = chunk.join('\n')
          const openEnd = html.search(/>/)
          const closeAt = html.search(/<\/details\s*>/i)
          let inner = openEnd === -1 ? '' : html.slice(openEnd + 1, closeAt === -1 ? html.length : closeAt)
          const summaryMatch = /<summary\b[^>]*>([\s\S]*?)<\/summary\s*>/i.exec(inner)
          const summary = summaryMatch === null ? '' : summaryMatch[1].replace(/\s+/g, ' ').trim()
          if (summaryMatch !== null) {
            inner = inner.slice(0, summaryMatch.index) + inner.slice(summaryMatch.index + summaryMatch[0].length)
          }
          blocks.push({ type: 'details', summary, children: parseMarkdown(inner.trim()) })
          continue
        }

        const heading = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line)
        if (heading !== null) {
          blocks.push({ type: 'heading', level: heading[1].length, text: heading[2] })
          index += 1
          continue
        }

        if (isHorizontalRule(line)) {
          blocks.push({ type: 'hr' })
          index += 1
          continue
        }

        if (/^\s{0,3}\$\$/.test(line)) {
          const first = line.trim().replace(/^\$\$/, '')
          if (first.endsWith('$$')) {
            blocks.push({ type: 'math', text: first.slice(0, -2).trim() })
            index += 1
            continue
          }
          const mathLines = first === '' ? [] : [first]
          index += 1
          while (index < lines.length && !lines[index].trim().endsWith('$$')) {
            mathLines.push(lines[index])
            index += 1
          }
          if (index < lines.length) {
            mathLines.push(lines[index].trim().replace(/\$\$$/, ''))
            index += 1
          }
          blocks.push({ type: 'math', text: mathLines.join('\n').trim() })
          continue
        }

        if (/^\s{0,3}\|/.test(line) && index + 1 < lines.length
          && /^\s*\|?\s*:?-{3,}/.test(lines[index + 1])) {
          const splitRow = row => row.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(cell => cell.trim())
          const headers = splitRow(line)
          index += 2
          const rows = []
          while (index < lines.length && lines[index].trim() !== '' && lines[index].includes('|')) {
            rows.push(splitRow(lines[index]))
            index += 1
          }
          blocks.push({ type: 'table', headers, rows })
          continue
        }

        if (/^\s{0,3}>\s?/.test(line)) {
          const quoted = []
          while (index < lines.length && /^\s{0,3}>\s?/.test(lines[index])) {
            quoted.push(lines[index].replace(/^\s{0,3}>\s?/, ''))
            index += 1
          }
          blocks.push({ type: 'blockquote', children: parseMarkdownLines(quoted) })
          continue
        }

        if (isUnorderedItem(line)) {
          const items = []
          while (index < lines.length) {
            const match = /^\s{0,3}[-*+]\s+(.*)$/.exec(lines[index])
            if (match !== null) {
              items.push(match[1])
              index += 1
              continue
            }
            if (lines[index].trim() === '') {
              let lookahead = index + 1
              while (lookahead < lines.length && lines[lookahead].trim() === '') lookahead += 1
              if (lookahead < lines.length && isUnorderedItem(lines[lookahead])) {
                index = lookahead
                continue
              }
            }
            break
          }
          blocks.push({ type: 'list', ordered: false, start: 1, items })
          continue
        }

        if (isOrderedItem(line)) {
          const first = /^\s{0,3}(\d+)[.)]\s+/.exec(line)
          const items = []
          while (index < lines.length) {
            const match = /^\s{0,3}\d+[.)]\s+(.*)$/.exec(lines[index])
            if (match !== null) {
              items.push(match[1])
              index += 1
              continue
            }
            if (lines[index].trim() === '') {
              let lookahead = index + 1
              while (lookahead < lines.length && lines[lookahead].trim() === '') lookahead += 1
              if (lookahead < lines.length && isOrderedItem(lines[lookahead])) {
                index = lookahead
                continue
              }
            }
            break
          }
          blocks.push({ type: 'list', ordered: true, start: first === null ? 1 : Number(first[1]), items })
          continue
        }

        // Paragraph: everything up to a blank line or another block's opener.
        const paragraph = []
        while (index < lines.length && lines[index].trim() !== '' && !startsBlock(lines[index])) {
          paragraph.push(lines[index].trim())
          index += 1
        }
        if (paragraph.length === 0) {
          // Never loop forever on syntax the parser does not recognize.
          paragraph.push(lines[index].trim())
          index += 1
        }
        blocks.push({ type: 'paragraph', text: paragraph.join('\n') })
      }
      return blocks
    }

    /** Split an inline Markdown string into text/code/strong/em/link/strike nodes. */
    function parseInline(source) {
      const text = String(source)
      const nodes = []
      let buffer = ''
      let index = 0
      const flush = () => {
        if (buffer !== '') {
          nodes.push({ type: 'text', text: buffer })
          buffer = ''
        }
      }
      while (index < text.length) {
        const ch = text[index]

        if (ch === '`') {
          let run = 1
          while (text[index + run] === '`') run += 1
          const fence = '`'.repeat(run)
          const end = text.indexOf(fence, index + run)
          if (end !== -1) {
            let code = text.slice(index + run, end).replace(/\n/g, ' ')
            if (code.length > 1 && code.startsWith(' ') && code.endsWith(' ') && code.trim() !== '') {
              code = code.slice(1, -1)
            }
            flush()
            nodes.push({ type: 'code', text: code })
            index = end + run
            continue
          }
        }

        if (text.startsWith('**', index) || text.startsWith('__', index)) {
          const marker = text.slice(index, index + 2)
          const end = text.indexOf(marker, index + 2)
          if (end !== -1 && end > index + 2) {
            flush()
            nodes.push({ type: 'strong', children: parseInline(text.slice(index + 2, end)) })
            index = end + 2
            continue
          }
        }

        if (text.startsWith('~~', index)) {
          const end = text.indexOf('~~', index + 2)
          if (end !== -1 && end > index + 2) {
            flush()
            nodes.push({ type: 'strike', children: parseInline(text.slice(index + 2, end)) })
            index = end + 2
            continue
          }
        }

        if (ch === '[') {
          const link = /^\[([^\]]+)\]\(([^)\s]+)\)/.exec(text.slice(index))
          if (link !== null) {
            flush()
            if (/^(?:https?:|mailto:)/i.test(link[2])) {
              nodes.push({ type: 'link', href: link[2], children: parseInline(link[1]) })
            } else {
              nodes.push({ type: 'text', text: link[1] })
            }
            index += link[0].length
            continue
          }
        }

        if (ch === '*' && text[index + 1] !== '*' && text[index - 1] !== '*') {
          let end = -1
          for (let cursor = index + 1; cursor < text.length; cursor += 1) {
            if (text[cursor] === '*' && text[cursor - 1] !== '*' && text[cursor + 1] !== '*') {
              end = cursor
              break
            }
          }
          if (end !== -1 && text.slice(index + 1, end).trim() !== '') {
            flush()
            nodes.push({ type: 'em', children: parseInline(text.slice(index + 1, end)) })
            index = end + 1
            continue
          }
        }

        buffer += ch
        index += 1
      }
      flush()
      return nodes
    }

    function inlineText(nodes) {
      let text = ''
      for (const node of nodes) {
        if (node.type === 'text' || node.type === 'code') text += node.text
        else if (node.children !== undefined) text += inlineText(node.children)
      }
      return text
    }

    function plainInline(text) {
      return inlineText(parseInline(text)).trim()
    }

    function renderInline(nodes) {
      return nodes.map((node, index) => {
        if (node.type === 'text') return node.text
        if (node.type === 'code') return h('code', { key: index, className: 'lr-inlineCode' }, node.text)
        if (node.type === 'strong') return h('strong', { key: index }, renderInline(node.children))
        if (node.type === 'em') return h('em', { key: index }, renderInline(node.children))
        if (node.type === 'strike') return h('del', { key: index }, renderInline(node.children))
        if (node.type === 'link') {
          return h('a', {
            key: index,
            className: 'lr-link',
            href: node.href,
            target: '_blank',
            rel: 'noreferrer noopener',
          }, renderInline(node.children))
        }
        return null
      })
    }

    function currentHeading(state) {
      return [state.h2, state.h3].filter(Boolean).join(' › ')
    }
    /** Lightweight, dependency-free syntax tint for the tutorial's Python/bash fences. */
    const PY_KEYWORDS = new Set('False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield'.split(' '))
    const SH_KEYWORDS = new Set('if then else elif fi for do done while case esac function in'.split(' '))

    function highlightCode(code, lang) {
      const language = String(lang || '').toLowerCase()
      const python = language === 'python' || language === 'py'
      const shell = language === 'bash' || language === 'sh'
      if (!python && !shell) return code
      const pattern = python
        ? /#[^\n]*|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\b(?:False|None|True|and|as|assert|async|await|break|class|continue|def|del|elif|else|except|finally|for|from|global|if|import|in|is|lambda|nonlocal|not|or|pass|raise|return|try|while|with|yield)\b|\b\d+(?:\.\d+)?\b|\b[A-Za-z_]\w*(?=\s*\()/g
        : /#[^\n]*|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\b(?:if|then|else|elif|fi|for|do|done|while|case|esac|function|in)\b|\b[A-Za-z_]\w*(?=\s*\()/g
      const keywordSet = python ? PY_KEYWORDS : SH_KEYWORDS
      const out = []
      let last = 0
      let index = 0
      let match
      while ((match = pattern.exec(code)) !== null) {
        if (match.index > last) out.push(code.slice(last, match.index))
        const text = match[0]
        const cls = text.startsWith('#') ? 'lr-tokCom'
          : /^["']/.test(text) ? 'lr-tokStr'
            : /^\d/.test(text) ? 'lr-tokNum'
              : keywordSet.has(text) ? 'lr-tokKw' : 'lr-tokFn'
        out.push(h('span', { key: 't' + index++, className: 'lr-tok ' + cls }, text))
        last = pattern.lastIndex
      }
      if (last < code.length) out.push(code.slice(last))
      return out
    }

    /** A code slab with a label, line count and copy action (not just monospace text). */
    function CodeBlock(props) {
      const block = props.block
      const t = props.t
      const heading = props.heading || ''
      const headingId = props.headingId || ''
      const onAsk = props.onAsk
      const [copied, setCopied] = useState(false)
      const [copyError, setCopyError] = useState(false)

      useEffect(() => {
        if (!copied) return undefined
        const timer = setTimeout(() => setCopied(false), 1800)
        return () => clearTimeout(timer)
      }, [copied])

      const copy = (event) => {
        setCopyError(false)
        const text = String(block.code || '')
        // In Desktop the page runs under dsh-app:// and navigator.clipboard
        // may refuse; the synchronous selection fallback works in the same
        // click gesture. Temporarily attach the textarea inside this code
        // block rather than reaching into the rest of the app DOM.
        let copiedWithSelection = false
        try {
          const holder = event && event.currentTarget && typeof event.currentTarget.closest === 'function'
            ? event.currentTarget.closest('.lr-codeBlock') : null
          const area = document.createElement('textarea')
          area.value = text
          area.readOnly = true
          area.setAttribute('aria-hidden', 'true')
          area.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0'
          ;(holder !== null ? holder : document.body).appendChild(area)
          area.focus()
          area.select()
          copiedWithSelection = document.execCommand('copy')
          area.remove()
        } catch (_error) {
          copiedWithSelection = false
        }
        if (copiedWithSelection) { setCopied(true); return }
        try {
          if (typeof navigator === 'undefined' || navigator.clipboard === undefined) throw new Error('clipboard unavailable')
          navigator.clipboard.writeText(text).then(
            () => { setCopied(true) },
            () => { setCopyError(true) },
          )
        } catch (_error) {
          setCopyError(true)
        }
      }

      const language = String(block.lang || '').trim()
      const label = language === '' ? 'code' : language.toUpperCase()
      const codeText = String(block.code || '')
      const codeLines = codeText.split('\n')
      const lineCount = codeLines.length
      return h('div', { className: 'lr-codeBlock', 'data-heading': heading, 'data-heading-id': headingId },
        h('div', { className: 'lr-codeHead' },
          h('span', { className: 'lr-codeLang' }, label),
          h('span', { className: 'lr-codeCount' }, t('code.lines', { count: lineCount })),
          h('span', { className: 'lr-spacer' }),
          typeof onAsk === 'function' ? h('button', {
            type: 'button',
            className: 'lr-copyBtn lr-codeAskBtn',
            onClick: () => onAsk(block.code, heading, headingId),
            'aria-label': t('ask.codeTitle'),
            title: t('ask.codeTitle'),
          }, h(SparkIcon, { size: 15 }), h('span', null, t('ask.label'))) : null,
          h('button', {
            type: 'button',
            className: 'lr-copyBtn',
            onClick: copy,
            'aria-label': copied ? t('code.copied') : (copyError ? t('code.failed') : t('code.copy')),
            title: t('code.copy'),
          }, copied ? h(CheckIcon, { size: 15 }) : h(CopyIcon, { size: 15 }),
          h('span', { 'aria-live': 'polite' }, copied ? t('code.copied') : (copyError ? t('code.failed') : t('code.copy'))))),
        h('pre', { className: 'lr-codePre' }, h('code', { className: 'lr-codeLines' },
          codeLines.map((line, lineIndex) => h('span', { key: lineIndex, className: 'lr-codeLine', 'data-line': lineIndex + 1 },
            h('span', { key: 'n', className: 'lr-ln', 'aria-hidden': 'true' }, String(lineIndex + 1)),
            h('span', { key: 't', className: 'lr-codeText' }, highlightCode(line, block.lang)))))))
    }


    /**
     * Render blocks while tracking the current H2/H3 path. Every selectable
     * block carries that path in `data-heading`, so a selection can name the
     * subheading it came from without reading the DOM around it afterwards.
     */
    function renderBlocks(blocks, prefix, headingState) {
      return blocks.map((block, index) => {
        const key = prefix + '.' + index
        if (block.type === 'heading') {
          const headingText = plainInline(block.text)
          const headingId = 'lr-h-' + headingState.nextId
          headingState.nextId += 1
          if (block.level === 1) {
            headingState.h2 = ''
            headingState.h3 = ''
            headingState.h2id = ''
            headingState.h3id = ''
          } else if (block.level === 2) {
            headingState.h2 = headingText
            headingState.h3 = ''
            headingState.h2id = headingId
            headingState.h3id = ''
          } else {
            headingState.h3 = headingText
            headingState.h3id = headingId
          }
          const label = block.level === 1 ? '' : currentHeading(headingState)
          if (block.level >= 2 && block.level <= 3) {
            headingState.toc.push({ id: headingId, level: block.level, text: headingText })
          }
          const content = [h('span', { key: 'txt', className: 'lr-headingText' }, renderInline(parseInline(block.text)))]
          if (block.level >= 2) {
            content.push(h('a', {
              key: 'anchor',
              className: 'lr-headingAnchor',
              href: '#' + headingId,
              title: headingState.t('heading.anchor'),
              'aria-label': headingState.t('heading.anchor') + ' ' + headingText,
              onClick: (event) => {
                event.preventDefault()
                headingState.jump(headingId)
              },
            }, '#'))
          }
          return h('h' + block.level, {
            key,
            id: headingId,
            className: 'lr-mdHeading lr-mdH' + block.level,
            'data-heading': label,
            'data-heading-id': headingId,
            'data-lr-heading': '',
          }, content)
        }

        const label = currentHeading(headingState)
        const headingLocator = headingState.h3id || headingState.h2id || ''
        if (block.type === 'paragraph') {
          return h('p', { key, className: 'lr-mdP', 'data-heading': label, 'data-heading-id': headingLocator }, renderInline(parseInline(block.text)))
        }
        if (block.type === 'code') {
          return h(CodeBlock, { key, block, heading: label, headingId: headingLocator, t: headingState.t, onAsk: headingState.onAsk })
        }
        if (block.type === 'table') {
          return h('div', { key, className: 'lr-tableWrap', 'data-heading': label, 'data-heading-id': headingLocator },
            h('table', { className: 'lr-mdTable' },
              h('thead', null, h('tr', null, block.headers.map((cell, cellIndex) => h('th', { key: cellIndex }, renderInline(parseInline(cell)))))),
              h('tbody', null, block.rows.map((row, rowIndex) => h('tr', { key: rowIndex },
                row.map((cell, cellIndex) => h('td', { key: cellIndex }, renderInline(parseInline(cell)))))))))
        }
        if (block.type === 'math') {
          return h('div', { key, className: 'lr-mathBlock', 'data-heading': label, 'data-heading-id': headingLocator }, block.text)
        }
        if (block.type === 'blockquote') {
          return h('blockquote', { key, className: 'lr-mdQuote', 'data-heading': label, 'data-heading-id': headingLocator },
            renderBlocks(block.children, key + '.q', headingState))
        }
        if (block.type === 'list') {
          const tag = block.ordered ? 'ol' : 'ul'
          const listProps = { key, className: 'lr-mdList', 'data-heading': label, 'data-heading-id': headingLocator }
          if (block.ordered && block.start !== 1) listProps.start = block.start
          return h(tag, listProps, block.items.map((item, itemIndex) => h('li', {
            key: itemIndex,
            className: 'lr-mdLi',
            'data-heading': label,
          }, renderInline(parseInline(item)))))
        }
        if (block.type === 'details') {
          return h('details', { key, className: 'lr-mdDetails', 'data-heading': label, 'data-heading-id': headingLocator },
            h('summary', { className: 'lr-mdSummary', 'data-heading': label },
              h('span', { className: 'lr-mdChevron' }, h(ChevronIcon, { size: 13 })),
              h('span', null, renderInline(parseInline(block.summary)))),
            h('div', { className: 'lr-mdDetailsBody' },
              renderBlocks(block.children, key + '.d', headingState)))
        }
        if (block.type === 'hr') {
          return h('hr', { key, className: 'lr-mdHr', 'data-heading': label, 'data-heading-id': headingLocator })
        }
        return null
      })
    }

    // ── Host data ─────────────────────────────────────────────────────────

    /** Resolve a Host route against the page carrier (http, dsh-app, or transport). */
    function hostRouteUrl(path) {
      try {
        const loc = globalThis.location
        if (loc && (loc.protocol === 'http:' || loc.protocol === 'https:')) {
          return new URL(path, loc.origin).toString()
        }
        // Desktop loads the app from dsh-app://app. That protocol forwards
        // same-origin requests to the local host with its auth cookie. Going
        // through __DSH_TRANSPORT__.streamBaseUrl directly would bypass that
        // bridge and fail CORS/auth ("Failed to fetch").
        if (loc && loc.protocol === 'dsh-app:') {
          return new URL(path, loc.href).toString()
        }
        const transport = globalThis.__DSH_TRANSPORT__
        if (transport && typeof transport.streamBaseUrl === 'string' && transport.streamBaseUrl !== '') {
          return new URL(path, transport.streamBaseUrl).toString()
        }
      } catch (_error) {
        // Fall through to the absolute path; fetch resolves it against the page.
      }
      return path
    }

    function lessonsUrl() {
      return hostRouteUrl(LESSONS_ROUTE)
    }

    async function loadLessons(signal) {
      const response = await fetch(lessonsUrl(), {
        method: 'GET',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { accept: 'application/json' },
        signal,
      })
      if (!response.ok) {
        let detail = ''
        try {
          const payload = await response.json()
          if (payload && typeof payload.message === 'string') detail = ': ' + payload.message
        } catch (_error) {
          // The status is enough when the body is not the Host's JSON shape.
        }
        throw new Error('HTTP ' + response.status + detail)
      }
      return response.json()
    }

    // ── Python runtime service (M3) ───────────────────────────────────────
    //
    // The reader never runs code automatically. This service is the single
    // browser-contained entry point for explicit "Run" actions: it boots a
    // pinned Pyodide build on demand inside a sandboxed, opaque-origin iframe
    // (sandbox="allow-scripts" only), with a strict CSP inherited by a fresh
    // one-shot Web Worker. Host Python, shell, Node process APIs and the DSH
    // session bridge are never used. The Worker is not treated as the security
    // boundary by itself; see docs/PYTHON_RUNTIME.md for the full threat model.

    const RUNTIME_ROUTE = '/dsh-learning-tutor/runtime'
    const PYODIDE_VERSION = '0.27.7'
    const PYODIDE_PACKAGES = Object.freeze(['numpy'])
    const PYODIDE_ASSET_NAMES = Object.freeze([
      'pyodide.js',
      'pyodide.asm.js',
      'pyodide.asm.wasm',
      'python_stdlib.zip',
      'pyodide-lock.json',
      'numpy-2.0.2-cp312-cp312-pyodide_2024_0_wasm32.whl',
    ])
    const PYTHON_RUNTIME_LIMITS = Object.freeze({
      maxCodeChars: 50000,
      defaultTimeoutMs: 5000,
      minTimeoutMs: 100,
      maxTimeoutMs: 10000,
      defaultOutputLimit: 16000,
      minOutputLimit: 100,
      maxOutputLimit: 64000,
      startupTimeoutMs: 15000,
      valueLimit: 2000,
      errorLimit: 8000,
    })

    function clampInteger(value, fallback, min, max) {
      if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
      const rounded = Math.floor(value)
      if (rounded < min) return min
      if (rounded > max) return max
      return rounded
    }

    function secureRandomHex(byteCount) {
      const cryptoApi = globalThis.crypto
      if (!cryptoApi || typeof cryptoApi.getRandomValues !== 'function') {
        throw new Error('A secure random source is unavailable.')
      }
      const bytes = new Uint8Array(byteCount)
      cryptoApi.getRandomValues(bytes)
      let out = ''
      for (let index = 0; index < bytes.length; index += 1) {
        out += bytes[index].toString(16).padStart(2, '0')
      }
      return out
    }

    function runtimeCsp(nonce) {
      return [
        "default-src 'none'",
        "script-src 'nonce-" + nonce + "' 'wasm-unsafe-eval' blob:",
        "worker-src blob:",
        "connect-src 'none'",
        "img-src 'none'",
        "style-src 'none'",
        "font-src 'none'",
        "media-src 'none'",
        "object-src 'none'",
        "frame-src 'none'",
        "form-action 'none'",
        "base-uri 'none'",
      ].join('; ')
    }

    function buildRuntimeSrcdoc(bridgeSource, workerSource, nonce) {
      const workerJson = JSON.stringify(String(workerSource))
        .replace(/</g, '\\u003c')
        .replace(/\u2028/g, '\\u2028')
        .replace(/\u2029/g, '\\u2029')
      const bridgeSafe = String(bridgeSource).replace(/<\/script/gi, '<\\/script')
      const csp = runtimeCsp(nonce)
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
      return '<!doctype html><html><head><meta charset="utf-8">'
        + '<meta http-equiv="Content-Security-Policy" content="' + csp + '">'
        + '</head><body>'
        + '<script nonce="' + nonce + '">window.__PYODIDE_WORKER_SOURCE__ = ' + workerJson + ';</script>'
        + '<script nonce="' + nonce + '">' + bridgeSafe + '</script>'
        + '</body></html>'
    }

    function runtimeAssetUrl(name) {
      return hostRouteUrl(RUNTIME_ROUTE + '/' + name)
    }

    async function fetchRuntimeText(name, signal) {
      const response = await fetch(runtimeAssetUrl(name), {
        method: 'GET',
        credentials: 'same-origin',
        cache: 'default',
        headers: { accept: 'text/javascript, text/plain, */*' },
        signal,
      })
      if (!response.ok) throw new Error('Runtime asset ' + name + ' failed with HTTP ' + response.status)
      return response.text()
    }

    async function fetchRuntimeBlob(name, signal) {
      const response = await fetch(runtimeAssetUrl(name), {
        method: 'GET',
        credentials: 'same-origin',
        cache: 'default',
        headers: { accept: 'application/octet-stream, */*' },
        signal,
      })
      if (!response.ok) throw new Error('Runtime asset ' + name + ' failed with HTTP ' + response.status)
      return response.blob()
    }

    /**
     * Create a browser-contained Python runtime service.
     *
     * Interface (also documented in docs/PYTHON_RUNTIME.md):
     *   runtime.run(code, { timeoutMs?, outputLimit? }) -> Promise<Result>
     *   runtime.cancel()
     *   runtime.dispose()
     *   runtime.limits / runtime.engine
     *
     * `run` always resolves with a structured Result whose `status` is one of
     * 'ok' | 'error' | 'timeout' | 'rejected' | 'unavailable' | 'cancelled'.
     * Runs are serialized per service instance; a fresh sandboxed iframe and
     * worker are created for each run and torn down afterwards.
     */
    function createPythonRuntime() {
      const limits = PYTHON_RUNTIME_LIMITS
      const engine = Object.freeze({ name: 'pyodide', version: PYODIDE_VERSION, packages: PYODIDE_PACKAGES })
      let sourcesPromise = null
      let assetAbort = null
      let active = null
      let disposed = false
      let queue = Promise.resolve()

      function loadSources() {
        if (sourcesPromise !== null) return sourcesPromise
        const controller = new AbortController()
        assetAbort = controller
        const timer = setTimeout(() => {
          try { controller.abort() } catch (_error) { /* ignore */ }
        }, limits.startupTimeoutMs)
        const request = (async () => {
          try {
            const signal = controller.signal
            const [bridge, worker, ...blobs] = await Promise.all([
              fetchRuntimeText('frame-bridge.js', signal),
              fetchRuntimeText('worker.js', signal),
              ...PYODIDE_ASSET_NAMES.map(name => fetchRuntimeBlob(name, signal)),
            ])
            const assets = {}
            PYODIDE_ASSET_NAMES.forEach((name, index) => { assets[name] = blobs[index] })
            return { bridge, worker, assets }
          } finally {
            clearTimeout(timer)
            if (assetAbort === controller) assetAbort = null
          }
        })()
        sourcesPromise = request
        request.catch(() => {
          if (sourcesPromise === request) sourcesPromise = null
        })
        return request
      }

      function makeResult(status, startedAt, timeoutMs, outputLimit, fields) {
        const source = fields !== null && typeof fields === 'object' ? fields : {}
        const rawStdout = typeof source.stdout === 'string' ? source.stdout : ''
        const rawStderr = typeof source.stderr === 'string' ? source.stderr : ''
        const stdout = rawStdout.slice(0, outputLimit)
        const stderr = rawStderr.slice(0, Math.max(0, outputLimit - stdout.length))
        const rawError = source.error !== null && typeof source.error === 'object' ? source.error : null
        return {
          status,
          stdout,
          stderr,
          value: typeof source.value === 'string' ? source.value.slice(0, limits.valueLimit) : '',
          error: rawError === null ? null : {
            type: String(rawError.type || 'Error').slice(0, 120),
            message: String(rawError.message || 'Execution failed.').slice(0, limits.errorLimit),
          },
          truncated: source.truncated === true || stdout.length < rawStdout.length || stderr.length < rawStderr.length,
          durationMs: Math.max(0, Math.round(Date.now() - startedAt)),
          timeoutMs,
          outputLimit,
          engine,
        }
      }

      function normalizeOptions(options) {
        const raw = options !== null && typeof options === 'object' ? options : {}
        return {
          timeoutMs: clampInteger(raw.timeoutMs, limits.defaultTimeoutMs, limits.minTimeoutMs, limits.maxTimeoutMs),
          outputLimit: clampInteger(raw.outputLimit, limits.defaultOutputLimit, limits.minOutputLimit, limits.maxOutputLimit),
        }
      }

      function execute(code, timeoutMs, outputLimit) {
        const startedAt = Date.now()
        return new Promise((resolve) => {
          let settled = false
          let iframe = null
          let phase = 'connecting'
          let safetyTimer = null
          let runId = ''
          let record = null

          function cleanup() {
            if (safetyTimer !== null) { clearTimeout(safetyTimer); safetyTimer = null }
            if (typeof window !== 'undefined') window.removeEventListener('message', onMessage)
            if (iframe !== null) {
              try {
                if (iframe.contentWindow) iframe.contentWindow.postMessage({ type: 'terminate' }, '*')
              } catch (_error) { /* frame may already be gone */ }
              try {
                if (iframe.parentNode) iframe.parentNode.removeChild(iframe)
                else if (typeof iframe.remove === 'function') iframe.remove()
              } catch (_error) { /* ignore */ }
              iframe = null
            }
            if (active === record) active = null
          }

          function finish(status, fields) {
            if (settled) return
            settled = true
            cleanup()
            resolve(makeResult(status, startedAt, timeoutMs, outputLimit, fields))
          }

          try {
            runId = 'run-' + secureRandomHex(8)
          } catch (error) {
            finish('unavailable', {
              error: {
                type: 'RuntimeUnavailable',
                message: error instanceof Error ? error.message : String(error),
              },
            })
            return
          }

          function postToFrame(message) {
            try {
              if (iframe === null || !iframe.contentWindow) throw new Error('frame unavailable')
              iframe.contentWindow.postMessage(message, '*')
            } catch (_error) {
              finish('unavailable', { error: { type: 'RuntimeUnavailable', message: 'Could not reach the Python runtime frame.' } })
            }
          }

          function handlePayload(payload) {
            if (payload === null || typeof payload !== 'object') {
              finish('error', { error: { type: 'RuntimeError', message: 'The Python runtime returned an invalid result.' } })
              return
            }
            const stdout = typeof payload.stdout === 'string' ? payload.stdout : ''
            const stderr = typeof payload.stderr === 'string' ? payload.stderr : ''
            const value = typeof payload.value === 'string' ? payload.value : ''
            const truncated = payload.truncated === true
            if (payload.ok === true) {
              finish('ok', { stdout, stderr, value, truncated })
              return
            }
            const rawError = payload.error !== null && typeof payload.error === 'object' ? payload.error : {}
            const type = typeof rawError.type === 'string' && rawError.type !== '' ? rawError.type : 'Error'
            const message = typeof rawError.message === 'string' && rawError.message !== '' ? rawError.message : 'Execution failed.'
            if (payload.timedOut === true || type === 'TimeoutError') {
              finish('timeout', {
                stdout,
                stderr,
                value,
                truncated,
                error: { type: 'TimeoutError', message: 'Execution exceeded ' + timeoutMs + ' ms and was terminated.' },
              })
              return
            }
            const infrastructure = type === 'RuntimeInitError' || type === 'RuntimeStartupTimeout'
            finish(infrastructure ? 'unavailable' : 'error', {
              stdout,
              stderr,
              value,
              truncated,
              error: { type, message },
            })
          }

          function onMessage(event) {
            if (settled || iframe === null || event.source !== iframe.contentWindow) return
            const message = event.data
            if (message === null || typeof message !== 'object') return
            if (message.type === 'frame-ready') {
              if (phase !== 'connecting') return
              phase = 'booting'
              postToFrame({ type: 'boot' })
              return
            }
            if (message.type === 'worker-ready') {
              if (phase !== 'booting') return
              phase = 'assets'
              postToFrame({ type: 'assets', assets: sources.assets })
              return
            }
            if (message.type === 'assets-ready') {
              if (phase !== 'assets') return
              phase = 'run-sent'
              postToFrame({
                type: 'run',
                id: runId,
                code,
                timeoutMs,
                outputLimit,
                startupTimeoutMs: limits.startupTimeoutMs,
              })
              return
            }
            if (message.type === 'run-started') {
              if (message.id === runId) phase = 'running'
              return
            }
            if (message.type === 'result') {
              if (message.id !== runId) return
              handlePayload(message.payload)
              return
            }
            if (message.type === 'frame-error') {
              finish('unavailable', {
                error: {
                  type: 'RuntimeFrameError',
                  message: typeof message.message === 'string' && message.message !== ''
                    ? message.message
                    : 'The Python runtime frame failed.',
                },
              })
            }
          }

          record = {
            cancel() {
              finish('cancelled', { error: { type: 'Cancelled', message: 'Execution was cancelled.' } })
            },
          }
          active = record

          const overallBudget = limits.startupTimeoutMs + timeoutMs + 3000
          safetyTimer = setTimeout(() => {
            if (settled) return
            if (phase === 'running') {
              finish('timeout', { error: { type: 'TimeoutError', message: 'Execution exceeded ' + timeoutMs + ' ms and was terminated.' } })
            } else {
              finish('unavailable', {
                error: {
                  type: 'RuntimeStartupTimeout',
                  message: 'Python runtime startup exceeded its ' + limits.startupTimeoutMs + ' ms budget.',
                },
              })
            }
          }, overallBudget)

          if (disposed) {
            finish('unavailable', { error: { type: 'RuntimeDisposed', message: 'This Python runtime has been disposed.' } })
            return
          }
          if (typeof document === 'undefined' || typeof document.createElement !== 'function'
            || typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
            finish('unavailable', { error: { type: 'RuntimeUnavailable', message: 'The Python runtime requires a browser document.' } })
            return
          }

          let sources
          loadSources().then((loaded) => {
            if (settled) return
            if (disposed) {
              finish('unavailable', { error: { type: 'RuntimeDisposed', message: 'This Python runtime has been disposed.' } })
              return
            }
            sources = loaded
            let nonce
            try {
              nonce = secureRandomHex(16)
            } catch (error) {
              finish('unavailable', { error: { type: 'RuntimeUnavailable', message: error instanceof Error ? error.message : String(error) } })
              return
            }
            const host = document.body || document.documentElement
            if (!host) {
              finish('unavailable', { error: { type: 'RuntimeUnavailable', message: 'The page has no mount point for the Python runtime.' } })
              return
            }
            iframe = document.createElement('iframe')
            iframe.setAttribute('sandbox', 'allow-scripts')
            iframe.setAttribute('referrerpolicy', 'no-referrer')
            iframe.setAttribute('aria-hidden', 'true')
            iframe.setAttribute('tabindex', '-1')
            iframe.setAttribute('title', 'Python runtime')
            iframe.style.cssText = 'position:fixed;left:-9999px;top:0;width:1px;height:1px;border:0;pointer-events:none;opacity:0'
            window.addEventListener('message', onMessage)
            phase = 'connecting'
            host.appendChild(iframe)
            iframe.srcdoc = buildRuntimeSrcdoc(sources.bridge, sources.worker, nonce)
          }, (error) => {
            if (settled) return
            if (disposed) {
              finish('cancelled', { error: { type: 'Cancelled', message: 'Execution was cancelled.' } })
              return
            }
            finish('unavailable', {
              error: {
                type: 'RuntimeAssetsUnavailable',
                message: error instanceof Error ? error.message : String(error),
              },
            })
          })
        })
      }

      function run(code, options) {
        const normalized = normalizeOptions(options)
        const startedAt = Date.now()
        if (disposed) {
          return Promise.resolve(makeResult('unavailable', startedAt, normalized.timeoutMs, normalized.outputLimit, {
            error: { type: 'RuntimeDisposed', message: 'This Python runtime has been disposed.' },
          }))
        }
        if (typeof code !== 'string') {
          return Promise.resolve(makeResult('rejected', startedAt, normalized.timeoutMs, normalized.outputLimit, {
            error: { type: 'InvalidCode', message: 'Python code must be a string.' },
          }))
        }
        if (code.length > limits.maxCodeChars) {
          return Promise.resolve(makeResult('rejected', startedAt, normalized.timeoutMs, normalized.outputLimit, {
            error: { type: 'CodeTooLarge', message: 'Python code exceeds the ' + limits.maxCodeChars + ' character limit.' },
          }))
        }
        const task = queue.then(() => execute(code, normalized.timeoutMs, normalized.outputLimit))
        queue = task.then(() => undefined, () => undefined)
        return task
      }

      function cancel() {
        if (active !== null) active.cancel()
      }

      function dispose() {
        if (disposed) return
        disposed = true
        if (active !== null) active.cancel()
        if (assetAbort !== null) {
          try { assetAbort.abort() } catch (_error) { /* ignore */ }
          assetAbort = null
        }
        sourcesPromise = null
      }

      return {
        run,
        cancel,
        dispose,
        limits,
        engine,
      }
    }

    /** Lazily used shared service: nothing is fetched or created until run() is called. */
    const pythonRuntime = createPythonRuntime()

    // ── Reader component ──────────────────────────────────────────────────

    function nodeText(node) {
      if (node === null || node === undefined) return ''
      if (node.kind === 'user' || node.kind === 'steering') {
        const blocks = Array.isArray(node.content) ? node.content : []
        return blocks.map(block => (block && block.type === 'text' && typeof block.text === 'string') ? block.text : '').filter(Boolean).join('\n')
      }
      if (node.kind === 'assistant') {
        const blocks = Array.isArray(node.blocks) ? node.blocks : []
        return blocks.map(block => (block && block.kind === 'text' && typeof block.text === 'string') ? block.text : '').filter(Boolean).join('\n')
      }
      return ''
    }

    function splitTutorPrompt(raw) {
      const plain = String(raw || '').replace(/\r\n?/g, '\n').replace(/^\s*>\s?/gm, '').replace(/^[ \t]+$/gm, '')
      const body = plain.replace(/^【学习教程助教】\s*\n?/, '').trim()
      if (body.startsWith('【')) {
        const end = body.indexOf('】')
        if (end !== -1) {
          const context = body.slice(1, end).trim()
          const rest = body.slice(end + 1).replace(/^\n/, '')
          const splitAt = rest.lastIndexOf('\n\n')
          if (splitAt !== -1) {
            return { context, quote: rest.slice(0, splitAt).trim(), question: rest.slice(splitAt + 2).trim() }
          }
          return { context, quote: rest.trim(), question: '' }
        }
      }
      return { context: '', quote: '', question: body }
    }

    function compactTutorContext(context) {
      const parts = String(context || '').split(' · ')
      if (parts.length < 2) return String(context || '')
      const out = [parts[1]]
      const last = parts[parts.length - 1]
      if (/^L\d+/.test(last) && parts.length > 2) out.push(last)
      return out.join(' · ')
    }

    function readCurrentSessionId() {
      try {
        const raw = window.localStorage.getItem('dsh.sessions.current')
        if (raw === null || raw === '') return null
        const parsed = JSON.parse(raw)
        return parsed && typeof parsed.sessionId === 'string' && parsed.sessionId !== '' ? parsed.sessionId : null
      } catch (_error) {
        return null
      }
    }

    function LearningMainNotice(props) {
      const error = props.error === true
      return h('div', { className: 'lr-root lr-root--main lr-mainFallback' },
        h('style', null, CSS),
        h('div', { className: 'lr-mainNotice', role: error ? 'alert' : 'status' },
          h('span', { className: 'lr-mainNoticeMark' }, error ? h(CloseIcon, { size: 24 }) : h(BookIcon, { size: 26 })),
          h('div', { className: 'lr-mainNoticeTitle' }, props.title),
          props.text ? h('div', { className: 'lr-mainNoticeText' }, props.text) : null,
          props.detail ? h('div', { className: 'lr-mainNoticeDetail' }, props.detail) : null))
    }

    /** The left-sidebar primary entry: a full-width learning workspace, bound to the active DSH session. */
    function LearningMainPage(props) {
      const t = props.t
      const api = props.api
      const useSessions = props.useSessions
      const list = typeof useSessions === 'function' ? useSessions(snapshot => snapshot) : null
      const [binding, setBinding] = useState(null)
      const [problem, setProblem] = useState(null)
      let sessionId = readCurrentSessionId()
      if (sessionId === null && list && list.byId) {
        const row = Object.values(list.byId).find(candidate => candidate && candidate.retainedBy
          && typeof candidate.retainedBy === 'object' && (candidate.retainedBy.mainView || 0) > 0)
        if (row && typeof row.id === 'string') sessionId = row.id
      }
      useEffect(() => {
        if (sessionId === null) {
          setBinding(null)
          return undefined
        }
        let reference = null
        try {
          reference = api.sessions.retain(sessionId, { source: 'mainView', facets: { conversation: true } })
          const source = api.uiSession.bindingSource(reference)
          setBinding({ sessionId, source })
          setProblem(null)
        } catch (error) {
          setBinding(null)
          setProblem(error instanceof Error ? error.message : String(error))
        }
        return () => {
          try { if (reference !== null) reference.release() } catch (_error) { /* released with the view */ }
        }
      }, [sessionId])

      if (sessionId === null) {
        return h(LearningMainNotice, { title: t('main.loading'), text: t('main.noSessionBody') })
      }
      if (problem !== null) {
        return h(LearningMainNotice, { error: true, title: t('main.errorTitle'), text: t('main.errorHint'), detail: problem })
      }
      if (binding === null || binding.sessionId !== sessionId) {
        return h(LearningMainNotice, { title: t('main.loading') })
      }
      return h(ConnectedLessonReader, { source: binding.source, t })
    }

    function ConnectedLessonReader(props) {
      const source = props.source
      const snapshot = useSyncExternalStore(
        callback => source.subscribe(callback),
        () => source.getSnapshot(),
        () => source.getSnapshot(),
      )
      const hooks = snapshot && snapshot.hooks ? snapshot.hooks : null
      const actions = snapshot && snapshot.props ? snapshot.props.inputActions : null
      const ready = hooks !== null && hooks.chat !== undefined && hooks.input !== undefined
        && actions !== null && typeof actions === 'object'
      if (!ready) return h(LearningMainNotice, { title: props.t('main.loading') })
      return h(LessonReaderBridge, {
        t: props.t,
        chat: hooks.chat,
        input: hooks.input,
        inputActions: actions,
      })
    }

    function LessonReaderBridge(props) {
      const chat = props.chat
      const input = props.input
      const useChat = (selector) => {
        const snapshot = useSyncExternalStore(
          callback => chat.subscribe(callback),
          () => chat.getSnapshot(),
          () => chat.getSnapshot(),
        )
        return typeof selector === 'function' ? selector(snapshot) : snapshot
      }
      const useInput = (selector) => {
        const snapshot = useSyncExternalStore(
          callback => input.subscribe(callback),
          () => input.getSnapshot(),
          () => input.getSnapshot(),
        )
        return typeof selector === 'function' ? selector(snapshot) : snapshot
      }
      return h(LessonReader, {
        t: props.t,
        useChat,
        useInput,
        inputActions: props.inputActions,
        standalone: true,
      })
    }

    function LessonReader(props) {
      const t = props.t
      const useInput = props.useInput
      const inputActions = props.inputActions
      const phase = typeof useInput === 'function' ? useInput(snapshot => snapshot.phase) : 'plain'
      const inputDraft = typeof useInput === 'function' ? useInput(snapshot => snapshot.draft) : ''
      const inputAttachments = typeof useInput === 'function' ? useInput(snapshot => snapshot.attachmentIds) : []
      const chatNodes = typeof props.useChat === 'function' ? props.useChat(snapshot => snapshot.legacy.nodes) : []
      const chatPartial = typeof props.useChat === 'function' ? props.useChat(snapshot => snapshot.legacy.partial) : null

      const [load, setLoad] = useState({ status: 'loading' })
      const [reloadTick, setReloadTick] = useState(0)
      const [lessonId, setLessonId] = useState(null)
      const [view, setView] = useState('catalog')
      const [fileIndex, setFileIndex] = useState(0)
      const [ask, setAsk] = useState(null)
      const [notice, setNotice] = useState(null)
      const [activeHeading, setActiveHeading] = useState('')
      const [tocCollapsed, setTocCollapsed] = useState(false)
      const [aiOpen, setAiOpen] = useState(false)
      const [aiQuote, setAiQuote] = useState(null)
      const [aiInput, setAiInput] = useState('')
      const [splitRatio, setSplitRatio] = useState(0.5)

      const rootRef = useRef(null)
      const articleRef = useRef(null)
      const codeScrollRef = useRef(null)
      const scrollRef = useRef(null)
      const splitRef = useRef(null)
      const splitDragRef = useRef(null)
      const tutorScrollRef = useRef(null)
      const noticeTimer = useRef(null)
      const scrollPositions = useRef({})
      const tocBeforeAi = useRef(false)
      const submitLock = useRef(false)

      useEffect(() => {
        const controller = new AbortController()
        let active = true
        setLoad(previous => previous.status === 'ready'
          ? { ...previous, refreshing: true }
          : { status: 'loading' })
        loadLessons(controller.signal).then((data) => {
          if (!active) return
          if (data === null || typeof data !== 'object' || !Array.isArray(data.lessons)) {
            throw new Error('Unexpected lesson payload')
          }
          setLoad({ status: 'ready', data })
        }).catch((error) => {
          if (!active || (error && error.name === 'AbortError')) return
          setLoad({ status: 'error', message: error instanceof Error ? error.message : String(error) })
        })
        return () => {
          active = false
          controller.abort()
        }
      }, [reloadTick])

      useEffect(() => () => {
        if (noticeTimer.current !== null) clearTimeout(noticeTimer.current)
      }, [])

      useEffect(() => {
        if (phase === 'plain') submitLock.current = false
      }, [phase])

      useEffect(() => {
        scrollPositions.current = {}
        setAsk(null)
        setActiveHeading('')
        setTocCollapsed(false)
        setFileIndex(0)
        setSplitRatio(0.5)
        setView('readme')
      }, [lessonId])

      useEffect(() => {
        const frame = requestAnimationFrame(() => {
          if (view === 'readme' && scrollRef.current !== null) {
            scrollRef.current.scrollTop = scrollPositions.current.readme || 0
          } else if (view === 'code' && codeScrollRef.current !== null) {
            codeScrollRef.current.scrollTop = scrollPositions.current.code || 0
          } else if (view === 'split') {
            if (scrollRef.current !== null) scrollRef.current.scrollTop = scrollPositions.current.splitLeft || 0
            if (codeScrollRef.current !== null) codeScrollRef.current.scrollTop = scrollPositions.current.splitRight || 0
          }
        })
        return () => cancelAnimationFrame(frame)
      }, [view, lessonId])

      const lessons = load.status === 'ready' ? load.data.lessons : []
      const lesson = lessonId === null ? null : (lessons.find(item => item.id === lessonId) || null)
      const actualView = lesson === null ? 'catalog' : view

      const tutorMessages = []
      let tutorThreadOpen = false
      if (Array.isArray(chatNodes)) {
        for (const node of chatNodes) {
          if (node.kind === 'user' || node.kind === 'steering') {
            const text = nodeText(node)
            tutorThreadOpen = text.includes('【学习教程助教】')
            if (tutorThreadOpen) {
              const prompt = splitTutorPrompt(text)
              tutorMessages.push({
                key: 'u' + node.seq, role: 'user',
                context: prompt.context,
                question: prompt.question || prompt.quote || text,
                text: prompt.question || prompt.quote || text,
              })
            }
          } else if (tutorThreadOpen && node.kind === 'assistant') {
            const text = nodeText(node)
            if (text.trim() !== '') tutorMessages.push({ key: 'a' + node.seq, role: 'assistant', text })
          }
        }
      }
      let streamingText = ''
      if (tutorThreadOpen && chatPartial && Array.isArray(chatPartial.blocks)) {
        streamingText = chatPartial.blocks
          .filter(block => block && block.kind === 'text' && typeof block.text === 'string')
          .map(block => block.text).join('\n')
      }

      useEffect(() => {
        if (!aiOpen) return
        const scroller = tutorScrollRef.current
        if (scroller !== null) scroller.scrollTop = scroller.scrollHeight
      }, [aiOpen, tutorMessages.length, streamingText.length])

      const showNotice = (message, tone) => {
        setNotice({ message, tone: tone || 'info' })
        if (noticeTimer.current !== null) clearTimeout(noticeTimer.current)
        noticeTimer.current = setTimeout(() => {
          noticeTimer.current = null
          setNotice(null)
        }, 2800)
      }

      const currentTocRef = useRef([])
      const jumpToHeading = (id) => {
        const scroller = scrollRef.current
        if (scroller === null || !id) return
        const target = scroller.querySelector('[id="' + id + '"]')
        if (target === null) return
        const reduce = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
          && window.matchMedia('(prefers-reduced-motion: reduce)').matches
        const top = target.getBoundingClientRect().top - scroller.getBoundingClientRect().top
          + scroller.scrollTop - 16
        scroller.scrollTo({ top: Math.max(0, top), behavior: reduce ? 'auto' : 'smooth' })
        setActiveHeading(id)
      }

      const updateHeadingFromScroll = () => {
        const scroller = scrollRef.current
        if (scroller === null) return
        const headings = scroller.querySelectorAll('[data-lr-heading]')
        if (headings.length === 0) return
        let current = ''
        const probe = scroller.getBoundingClientRect().top + 72
        for (const heading of headings) {
          if (heading.getBoundingClientRect().top <= probe) current = heading.id
          else break
        }
        setActiveHeading(previous => (previous === current ? previous : current))
      }

      const onReaderScroll = () => {
        if (ask !== null) setAsk(null)
        updateHeadingFromScroll()
      }

      const captureSelection = () => {
        if (typeof window === 'undefined' || typeof window.getSelection !== 'function') return
        const root = rootRef.current
        if (root === null) return
        const selection = window.getSelection()
        if (selection === null || selection.rangeCount === 0 || selection.isCollapsed) {
          setAsk(null)
          return
        }
        const range = selection.getRangeAt(0)
        const anchor = range.commonAncestorContainer
        const startEl = anchor.nodeType === 1 ? anchor : anchor.parentElement
        if (startEl === null) return
        const container = startEl.closest('[data-lr-selectable]')
        if (container === null || !root.contains(container)) {
          setAsk(null)
          return
        }
        const source = container.getAttribute('data-lr-source') || 'readme'
        const text = selection.toString().replace(/\r\n?/g, '\n').trim()
        if (text === '') {
          setAsk(null)
          return
        }
        let block = null
        const startElement = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement
        if (startElement && typeof startElement.closest === 'function') block = startElement.closest('[data-heading]')
        if (block !== null && !root.contains(block)) block = null
        const heading = block === null ? '' : (block.getAttribute('data-heading') || '')
        const headingId = block === null ? '' : (block.getAttribute('data-heading-id') || '')
        const lineOf = (node) => {
          const el = node && node.nodeType === 1 ? node : (node && node.parentElement) || null
          const line = el && typeof el.closest === 'function' ? el.closest('[data-line]') : null
          return line === null ? null : Number(line.getAttribute('data-line'))
        }
        const lineStart = lineOf(range.startContainer)
        const lineEnd = lineOf(range.endContainer)
        const rect = typeof range.getBoundingClientRect === 'function'
          ? range.getBoundingClientRect()
          : { top: 0, left: 0, width: 0, height: 0, bottom: 0, right: 0 }
        const rootRect = root.getBoundingClientRect()
        const width = rootRect.width || 360
        const center = Math.max(62, Math.min(rect.left - rootRect.left + rect.width / 2, width - 62))
        const top = Math.max(8, rect.top - rootRect.top - 42)
        setAsk({ text, heading, headingId, lineStart, lineEnd, left: center, top, fileIndex, source })
      }

      const copyText = (text, event) => {
        let ok = false
        try {
          const holder = event && event.currentTarget && typeof event.currentTarget.closest === 'function'
            ? event.currentTarget.closest('.lr-root') : null
          const area = document.createElement('textarea')
          area.value = text
          area.setAttribute('aria-hidden', 'true')
          area.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0'
          ;(holder !== null ? holder : document.body).appendChild(area)
          area.focus()
          area.select()
          ok = document.execCommand('copy')
          area.remove()
        } catch (_error) {
          ok = false
        }
        if (ok) {
          showNotice(t('code.copied'), 'success')
          return true
        }
        try {
          if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            navigator.clipboard.writeText(text).then(
              () => showNotice(t('code.copied'), 'success'),
              () => showNotice(t('code.failed'), 'error'),
            )
            return true
          }
        } catch (_error) {
          // Fall through to the error notice.
        }
        showNotice(t('code.failed'), 'error')
        return false
      }

      const sendAsk = (text, heading, instruction, info) => {
        if (lesson === null) return false
        if (submitLock.current) return false
        if (phase !== 'plain') {
          showNotice(t('ask.busy'), 'error')
          return false
        }
        if ((inputDraft || '').trim() !== '' || (inputAttachments || []).length > 0) {
          showNotice(t('ask.draftBusy'), 'error')
          return false
        }
        submitLock.current = true
        if (aiOpen === false) {
          tocBeforeAi.current = !tocCollapsed
          if (actualView !== 'code') setTocCollapsed(true)
          setAiOpen(true)
        }
        const lineRange = info && info.lineStart
          ? ' · L' + info.lineStart + (info.lineEnd && info.lineEnd !== info.lineStart ? '–' + info.lineEnd : '')
          : ''
        const attribution = (heading === '' ? lesson.title : lesson.title + ' · ' + heading) + lineRange
        const contextBlock = info ? '【' + attribution + '】\n' : ''
        const quoteText = '【学习教程助教】\n' + contextBlock + text + '\n\n' + instruction
        const summary = { label: t('ask.summaryLabel'), title: lesson.title, body: text }
        if (heading !== '') summary.detail = heading
        let inserted = false
        try {
          inserted = inputActions.insertQuote(quoteText, summary)
        } catch (_error) {
          inserted = false
        }
        if (!inserted) {
          submitLock.current = false
          showNotice(t('ask.failed'), 'error')
          return false
        }
        try {
          inputActions.submit()
        } catch (_error) {
          submitLock.current = false
          showNotice(t('ask.failed'), 'error')
          return false
        }
        if (info) setAiQuote({ ...info, lessonTitle: lesson.title, lessonNumber: lesson.number })
        setAiInput('')
        setAsk(null)
        showNotice(t('ask.sent'), 'success')
        return true
      }

      const askTutor = () => {
        if (ask === null) return
        const info = {
          text: ask.text,
          heading: ask.heading,
          headingId: ask.headingId,
          lineStart: ask.lineStart,
          lineEnd: ask.lineEnd,
          fileIndex: ask.fileIndex,
          lessonId,
          source: ask.source || 'readme',
        }
        sendAsk(ask.text, ask.heading, t('ask.instruction'), info)
      }

      const askWholeFile = (file, index) => {
        if (lesson === null) return
        const attribution = file.name
        sendAsk(file.content, attribution, t('ask.codeInstruction'), {
          text: file.content,
          heading: attribution,
          headingId: '',
          lineStart: 1,
          lineEnd: String(file.content).split('\n').length,
          fileIndex: index,
          lessonId,
          source: 'code',
        })
      }

      const toggleAi = () => {
        if (aiOpen) {
          setAiOpen(false)
          if (tocBeforeAi.current) setTocCollapsed(false)
        } else {
          tocBeforeAi.current = !tocCollapsed
          if (actualView !== 'code') setTocCollapsed(true)
            setAiOpen(true)
        }
      }

      const locateQuote = () => {
        if (aiQuote === null) return
        if (aiQuote.source === 'code') {
          if (aiQuote.fileIndex !== null && aiQuote.fileIndex !== undefined) setFileIndex(aiQuote.fileIndex)
          changeView('code')
          window.setTimeout(() => {
            const scroller = codeScrollRef.current
            if (scroller === null) return
            const lineEl = scroller.querySelector('[data-line="' + (aiQuote.lineStart || 1) + '"]')
            if (lineEl) lineEl.scrollIntoView({ block: 'center', behavior: 'smooth' })
          }, 140)
        } else {
          if (view !== 'readme' && view !== 'split') changeView('readme')
          window.setTimeout(() => jumpToHeading(aiQuote.headingId), 140)
        }
      }

      const openLesson = (id) => {
        setLessonId(id)
        setView('readme')
        setFileIndex(0)
        setAsk(null)
        setAiQuote(null)
        setAiInput('')
      }

      const changeView = (next) => {
        if (next === view) return
        if (view === 'readme' && scrollRef.current !== null) scrollPositions.current.readme = scrollRef.current.scrollTop
        if (view === 'code' && codeScrollRef.current !== null) scrollPositions.current.code = codeScrollRef.current.scrollTop
        if (view === 'split') {
          if (scrollRef.current !== null) scrollPositions.current.splitLeft = scrollRef.current.scrollTop
          if (codeScrollRef.current !== null) scrollPositions.current.splitRight = codeScrollRef.current.scrollTop
        }
        if (view === 'readme' && next === 'split' && scrollRef.current !== null) {
          scrollPositions.current.splitLeft = scrollRef.current.scrollTop
        }
        if (view === 'code' && next === 'split' && codeScrollRef.current !== null) {
          scrollPositions.current.splitRight = codeScrollRef.current.scrollTop
        }
        if (view === 'split' && next === 'readme' && scrollPositions.current.splitLeft !== undefined) {
          scrollPositions.current.readme = scrollPositions.current.splitLeft
        }
        if (next === 'split') setTocCollapsed(true)
        if (view === 'split' && next === 'readme') setTocCollapsed(false)
        setAsk(null)
        setView(next)
      }

      const hideAskForPointer = (event) => {
        const target = event.target
        if (target && typeof target.closest === 'function' && target.closest('[data-lr-ask]') !== null) return
        if (ask !== null) setAsk(null)
      }

      const closeAi = () => {
        if (aiOpen) {
          setAiOpen(false)
          if (tocBeforeAi.current) setTocCollapsed(false)
        }
      }

      const courseCount = lessons.length
      const refreshButton = h('button', {
        type: 'button',
        className: 'lr-iconBtn',
        onClick: () => { setAsk(null); setReloadTick(value => value + 1) },
        'aria-label': t('action.refresh'),
        title: t('action.refresh'),
        disabled: load.status === 'loading',
      }, h(RefreshIcon, { size: 18 }))

      const isCatalog = actualView === 'catalog'
      const sourcePath = load.status === 'ready' && typeof load.data.source === 'string' ? load.data.source : ''
      const topbar = h('header', { className: 'lr-topbar' + (isCatalog ? ' is-catalog' : '') },
        isCatalog
          ? h(React.Fragment, null,
              h('div', { className: 'lr-topbarLeft' },
                h('span', { className: 'lr-brandMark' }, h(BookIcon, { size: 18 })),
                h('span', { className: 'lr-workspaceTitle' }, t('workspace.title'))),
              h('div', { className: 'lr-topbarRight' },
                sourcePath === '' ? null : h('span', { className: 'lr-sourcePath' }, h(FolderIcon, { size: 14 }), sourcePath),
                h('span', { className: 'lr-readonlyBadge' }, h(LockIcon, { size: 13 }), t('source.readonly')),
                refreshButton))
          : h(React.Fragment, null,
              h('div', { className: 'lr-topbarLeft' },
                h('button', {
                  type: 'button',
                  className: 'lr-iconBtn',
                  onClick: () => setView('catalog'),
                  'aria-label': t('action.back'),
                  title: t('action.back'),
                }, h(BackIcon, { size: 18 })),
                h('span', { className: 'lr-vrule' }),
                h('div', { className: 'lr-courseSwitch' },
                  h('span', { className: 'lr-courseNumber' }, lesson.number),
                  h('select', {
                    className: 'lr-courseSelect',
                    value: lesson.id,
                    'aria-label': t('select.label'),
                    title: t('select.label'),
                    onChange: (event) => openLesson(event.target.value),
                  }, lessons.map(item => h('option', { key: item.id, value: item.id }, item.title))),
                  h('span', { className: 'lr-courseChevron' }, h(ChevronIcon, { size: 15 })))),
              h('div', { className: 'lr-modeTabs', role: 'tablist', 'aria-label': t('view.label') },
                h('button', {
                  type: 'button', role: 'tab', 'aria-selected': view === 'readme', className: 'lr-modeTab',
                  onClick: () => changeView('readme'),
                }, h(BookIcon, { size: 15 }), h('span', null, t('view.readme'))),
                h('button', {
                  type: 'button', role: 'tab', 'aria-selected': view === 'code', className: 'lr-modeTab',
                  onClick: () => changeView('code'),
                }, h(CodeIcon, { size: 15 }), h('span', null, t('view.code'))),
                h('button', {
                  type: 'button', role: 'tab', 'aria-selected': view === 'split', className: 'lr-modeTab',
                  onClick: () => changeView('split'),
                }, h(SplitIcon, { size: 15 }), h('span', null, t('view.split')))),
              h('div', { className: 'lr-topbarRight' },
                refreshButton,
                h('span', { className: 'lr-vrule' }),
                h('button', {
                  type: 'button',
                  className: 'lr-aiToggle',
                  'aria-pressed': aiOpen ? 'true' : 'false',
                  'aria-label': t('ai.toggle'),
                  title: t('ai.toggle'),
                  onClick: toggleAi,
                }, h(SparkIcon, { size: 16 }), h('span', null, t('ai.title'))))))

      let body = null
      let bodyKind = actualView

      if (load.status === 'loading') {
        body = h('div', { className: 'lr-scroll lr-stateScroll' },
          h('div', { className: 'lr-skeleton', role: 'status', 'aria-label': t('loading') },
            h('div', { className: 'lr-skeletonLine lr-skeletonHeading' }),
            Array.from({ length: 5 }, (_, index) => h('div', { key: index, className: 'lr-skeletonRow' },
              h('div', { className: 'lr-skeletonNum' }),
              h('div', { className: 'lr-skeletonCopy' },
                h('div', { className: 'lr-skeletonLine' }),
                h('div', { className: 'lr-skeletonLine lr-skeletonShort' }))))))
      } else if (load.status === 'error') {
        body = h('div', { className: 'lr-scroll lr-stateScroll' },
          h('div', { className: 'lr-state', role: 'alert' },
            h('div', { className: 'lr-stateTitle' }, t('error.load')),
            h('div', { className: 'lr-stateText' }, t('error.hint')),
            h('details', { className: 'lr-errorDetail' },
              h('summary', null, t('error.detail')),
              h('code', { className: 'lr-errorMessage' }, load.message)),
            h('button', {
              type: 'button', className: 'lr-primaryBtn', onClick: () => setReloadTick(value => value + 1),
            }, t('error.retry'))))
      } else if (lessons.length === 0) {
        body = h('div', { className: 'lr-scroll lr-stateScroll' },
          h('div', { className: 'lr-state' },
            h('div', { className: 'lr-stateTitle' }, t('empty.title')),
            h('div', { className: 'lr-stateText' }, t('empty.body'))))
      } else if (isCatalog) {
        const warnings = Array.isArray(load.data.warnings) ? load.data.warnings : []
        const courseRows = lessons.map(item => h('li', { key: item.id, className: 'lr-courseItem' },
          h('button', {
            type: 'button',
            className: 'lr-courseRow',
            'aria-label': t('catalog.open', { number: item.number, title: item.title }),
            onClick: () => openLesson(item.id),
          },
          h('span', { className: 'lr-courseListNum' }, item.number),
          h('span', { className: 'lr-courseListMain' },
            h('span', { className: 'lr-courseListTitle' }, item.title),
            item.summary === '' ? null : h('span', { className: 'lr-courseListSummary' }, item.summary)),
          h('span', { className: 'lr-courseMeta' },
            h('span', { className: 'lr-courseFileMeta' },
              item.code.length === 0 ? null : h(CodeIcon, { size: 15 }),
              item.code.length === 0 ? t('catalog.notesOnly') : t('catalog.codeCount', { count: item.code.length })),
            h('span', { className: 'lr-courseArrow' }, h(ChevronIcon, { size: 16 }))))))
        body = h('main', { className: 'lr-overviewScroll' },
          h('div', { className: 'lr-overview' },
            h('div', { className: 'lr-overviewHead' },
              h('div', { className: 'lr-overviewHeading' },
                h('h1', { className: 'lr-overviewTitle' }, t('tab.title')),
                h('p', { className: 'lr-overviewIntro' }, t('catalog.intro'))),
              h('span', { className: 'lr-overviewCount' }, t('catalog.count', { count: courseCount }))),
            warnings.length === 0 ? null : h('div', { className: 'lr-warnings' }, t('catalog.warnings', { count: warnings.length })),
            h('ul', { className: 'lr-courseList' }, courseRows)))
      } else {
        const files = Array.isArray(lesson.code) ? lesson.code : []
        const hasFiles = files.length > 0
        const index = hasFiles ? Math.min(Math.max(fileIndex, 0), files.length - 1) : 0
        const file = hasFiles ? files[index] : null

        let articleNodes = null
        let toc = []
        if (actualView === 'readme' || actualView === 'split') {
          const blocks = parseMarkdown(lesson.readme)
          const headingState = {
            h2: '', h3: '', h2id: '', h3id: '', nextId: 0, toc: [], t, jump: jumpToHeading,
            onAsk: (code, headingText, headingId) => sendAsk(code, headingText, t('ask.codeInstruction'), {
              text: code, heading: headingText, headingId: headingId || '', lineStart: 1,
              lineEnd: String(code).split('\n').length, fileIndex: null, lessonId, source: 'readme',
            }),
          }
          const allBlocks = renderBlocks(blocks, 'md', headingState)
          toc = headingState.toc.filter(item => item.level === 2)
          currentTocRef.current = toc
          articleNodes = allBlocks
        }

        const tocAside = toc.length === 0 ? null : h('aside', {
          className: 'lr-toc' + (tocCollapsed ? ' is-collapsed' : ''),
          'aria-label': t('toc.label'),
        },
        tocCollapsed
          ? h('button', {
              type: 'button', className: 'lr-tocToggle', 'aria-label': t('toc.expand'), title: t('toc.expand'),
              onClick: () => setTocCollapsed(false),
            }, h(TocIcon, { size: 17 }))
          : h(React.Fragment, null,
              h('div', { className: 'lr-tocHead' },
                h('span', { className: 'lr-tocTitle' }, t('toc.title')),
                h('button', {
                  type: 'button', className: 'lr-tocToggle', 'aria-label': t('toc.collapse'), title: t('toc.collapse'),
                  onClick: () => setTocCollapsed(true),
                }, h(ChevronIcon, { size: 15 }))),
              h('div', { className: 'lr-tocList' }, toc.map(item => h('button', {
                key: item.id, type: 'button', className: 'lr-tocLink',
                'aria-current': activeHeading === item.id ? 'location' : undefined,
                title: item.text,
                onClick: () => jumpToHeading(item.id),
              }, item.text)))))

        const fileTabs = h('div', { className: 'lr-fileTabs', role: 'tablist', 'aria-label': t('code.selectFile') },
          files.map((candidate, candidateIndex) => h('button', {
            key: candidate.name, type: 'button', role: 'tab', 'aria-selected': candidateIndex === index,
            title: candidate.name, className: 'lr-fileTab',
            onClick: () => { setFileIndex(candidateIndex); setAsk(null) },
          }, h(FileIcon, { size: 14 }), h('span', null, candidate.name))))

        const codeViewer = hasFiles ? h('div', { className: 'lr-codeFrame' },
          h('div', { className: 'lr-fileBar' },
            fileTabs,
            h('div', { className: 'lr-fileBarActions' },
              h('span', { className: 'lr-fileMeta' }, h(LockIcon, { size: 14 }), t('code.meta', { count: String(file.content).split('\n').length })),
              h('span', { className: 'lr-vrule' }),
              h('button', {
                type: 'button', className: 'lr-textBtn', onClick: () => askWholeFile(file, index),
              }, h(SparkIcon, { size: 15 }), t('ask.wholeFile')),
              h('button', {
                type: 'button', className: 'lr-textBtn lr-mutedBtn', onClick: (event) => copyText(file.content, event),
              }, h(CopyIcon, { size: 15 }), t('code.copyAll'))),
          ),
          h('div', { className: 'lr-codeScroll', ref: codeScrollRef, 'data-lr-selectable': '', 'data-lr-source': 'code', onMouseUp: captureSelection, onKeyUp: captureSelection },
            h(CodeBlock, {
              block: { lang: file.name.split('.').pop() || '', code: file.content },
              heading: file.name, headingId: '', t, onAsk: (code, heading) => sendAsk(code, heading, t('ask.codeInstruction'), { text: code, heading, headingId: '', lessonId, source: 'code', fileIndex: index, lineStart: 1, lineEnd: String(code).split('\n').length }),
            }))) : h('div', { className: 'lr-state lr-emptyCode' },
              h('div', { className: 'lr-stateTitle' }, t('code.empty')),
              h('div', { className: 'lr-stateText' }, t('code.emptyHint')))

        if (actualView === 'code') {
          body = h('div', { className: 'lr-workbench' },
            h('main', { className: 'lr-codeMain' }, hasFiles ? codeViewer : h('div', { className: 'lr-scroll lr-stateScroll' }, codeViewer)),
            aiOpen ? renderTutorDrawer() : null)
        } else if (actualView === 'split') {
          body = h('div', { className: 'lr-workbench lr-splitWorkbench' },
            tocAside,
            h('div', { className: 'lr-split', ref: splitRef, style: { gridTemplateColumns: `minmax(0, ${splitRatio}fr) 6px minmax(0, ${1 - splitRatio}fr)` } },
              h('section', { className: 'lr-splitPane lr-splitReader', ref: scrollRef, onScroll: onReaderScroll },
                h('article', {
                  className: 'lr-article', 'data-lr-selectable': '', 'data-lr-source': 'readme',
                  onMouseUp: captureSelection, onKeyUp: captureSelection,
                }, articleNodes)),
              h('div', {
                className: 'lr-splitDivider', role: 'separator',
                'aria-orientation': 'vertical',
                'aria-label': t('split.label'),
                'aria-valuemin': 28, 'aria-valuemax': 72, 'aria-valuenow': Math.round(splitRatio * 100),
                tabIndex: 0,
                onPointerDown: (event) => {
                  event.preventDefault()
                  const container = splitRef.current
                  if (container === null) return
                  splitDragRef.current = { x: event.clientX, ratio: splitRatio, width: container.getBoundingClientRect().width }
                  try { event.currentTarget.setPointerCapture(event.pointerId) } catch (_error) {}
                },
                onPointerMove: (event) => {
                  const drag = splitDragRef.current
                  if (drag === null) return
                  const next = drag.ratio + (event.clientX - drag.x) / drag.width
                  setSplitRatio(Math.min(0.72, Math.max(0.28, next)))
                },
                onPointerUp: (event) => {
                  splitDragRef.current = null
                  try { event.currentTarget.releasePointerCapture(event.pointerId) } catch (_error) {}
                },
                onPointerCancel: () => { splitDragRef.current = null },
                onKeyDown: (event) => {
                  if (event.key === 'ArrowLeft') { event.preventDefault(); setSplitRatio(value => Math.max(0.28, value - 0.03)) }
                  else if (event.key === 'ArrowRight') { event.preventDefault(); setSplitRatio(value => Math.min(0.72, value + 0.03)) }
                },
              }, h('span', { className: 'lr-splitGrip' })),
              h('section', { className: 'lr-splitPane lr-splitCode' },
                hasFiles ? h('div', { className: 'lr-codeFrame lr-codeFrameSplit' },
                  h('div', { className: 'lr-fileBar' }, fileTabs,
                    h('div', { className: 'lr-fileBarActions' },
                      h('button', {
                        type: 'button', className: 'lr-iconBtn lr-fileIconBtn', onClick: (event) => copyText(file.content, event),
                        'aria-label': t('split.copy'), title: t('split.copy'),
                      }, h(CopyIcon, { size: 15 })),
                      h('button', {
                        type: 'button', className: 'lr-iconBtn lr-fileIconBtn', onClick: () => changeView('readme'),
                        'aria-label': t('split.close'), title: t('split.close'),
                      }, h(CloseIcon, { size: 16 })))),
                  h('div', { className: 'lr-codeScroll', ref: codeScrollRef, 'data-lr-selectable': '', 'data-lr-source': 'code', onMouseUp: captureSelection, onKeyUp: captureSelection },
                    h(CodeBlock, {
                      block: { lang: file.name.split('.').pop() || '', code: file.content },
                      heading: file.name, headingId: '', t, onAsk: (code, heading) => sendAsk(code, heading, t('ask.codeInstruction'), { text: code, heading, headingId: '', lessonId, source: 'code', fileIndex: index, lineStart: 1, lineEnd: String(code).split('\n').length }),
                    }))) : h('div', { className: 'lr-state lr-emptyCode' },
                    h('div', { className: 'lr-stateText' }, t('code.emptyHint'))))),
            aiOpen ? renderTutorDrawer() : null)
        } else {
          body = h('div', { className: 'lr-workbench' },
            tocAside,
            h('main', { className: 'lr-readerMain', ref: scrollRef, onScroll: onReaderScroll },
              h('article', {
                ref: articleRef, className: 'lr-article', 'data-lr-selectable': '', 'data-lr-source': 'readme',
                onMouseUp: captureSelection, onKeyUp: captureSelection,
              }, articleNodes)),
            aiOpen ? renderTutorDrawer() : null)
        }
      }


      function submitTutorQuestion() {
        const question = aiInput.trim()
        if (question === '') return
        if (aiQuote !== null) {
          sendAsk(aiQuote.text, aiQuote.heading, question, aiQuote)
        } else {
          sendAsk(question, '', '', null)
        }
      }

      function renderTutorMarkdown(text, messageIndex) {
        const headingState = {
          h2: '', h3: '', h2id: '', h3id: '', nextId: 10000 + messageIndex * 100,
          toc: [], t, jump: () => {}, onAsk: undefined,
        }
        return renderBlocks(parseMarkdown(text), 'tutor.' + messageIndex, headingState)
      }

      function renderTutorDrawer() {
        const quoteHeading = aiQuote === null ? '' : (aiQuote.heading || '')
        const quoteAttribution = aiQuote === null ? '' : [aiQuote.lessonTitle, quoteHeading].filter(Boolean).join(' · ')
        const shortHeading = quoteHeading.includes(' · ') ? quoteHeading.slice(0, quoteHeading.indexOf(' · ')) : quoteHeading
        const lessonNumberText = aiQuote !== null && aiQuote.lessonNumber ? String(Number(aiQuote.lessonNumber) || aiQuote.lessonNumber) : ''
        const lessonLabel = lessonNumberText !== '' ? '第 ' + lessonNumberText + ' 课' : (aiQuote !== null && aiQuote.lessonTitle ? aiQuote.lessonTitle : '')
        const lineLabel = aiQuote !== null && aiQuote.lineStart
          ? 'L' + aiQuote.lineStart + (aiQuote.lineEnd && aiQuote.lineEnd !== aiQuote.lineStart ? '–' + aiQuote.lineEnd : '')
          : ''
        let quoteContextTitle = [lessonLabel, shortHeading].filter(Boolean).join(' · ')
        if (lineLabel !== '') quoteContextTitle = quoteContextTitle === '' ? lineLabel : quoteContextTitle + ' · ' + lineLabel
        if (quoteContextTitle === '') quoteContextTitle = quoteAttribution
        const messageNodes = []
        tutorMessages.forEach((message, messageIndex) => {
          if (message.role === 'user') {
            messageNodes.push(h('div', { key: message.key, className: 'lr-tutorMsg lr-tutorMsg-user' },
              message.context === '' ? null : h('div', { className: 'lr-tutorContext' },
                h('span', { className: 'lr-tutorContextArrow', 'aria-hidden': 'true' }, t('ai.contextArrow')),
                h('span', null, t('ai.quotePrefix') + compactTutorContext(message.context))),
              h('div', { className: 'lr-tutorQuestion' }, message.question || message.text)))
            return
          }
          messageNodes.push(h('div', { key: message.key, className: 'lr-tutorMsg lr-tutorMsg-assistant' },
            h('div', { className: 'lr-tutorText lr-tutorMarkdown' }, renderTutorMarkdown(message.text, messageIndex)),
            h('div', { className: 'lr-tutorActions' },
              aiQuote === null ? null : h('button', {
                type: 'button', className: 'lr-tutorAction', onClick: locateQuote, title: t('ai.locateSource'),
              }, h(LocateIcon, { size: 14 }), t('ai.locateSource')),
              h('button', {
                type: 'button', className: 'lr-tutorAction lr-tutorActionMuted',
                onClick: (event) => copyText(message.text, event), title: t('ai.copyAnswer'),
              }, h(CopyIcon, { size: 14 }), t('ai.copyAnswer')))))
        })
        if (streamingText !== '') {
          messageNodes.push(h('div', { key: 'streaming', className: 'lr-tutorMsg lr-tutorMsg-assistant' },
            h('div', { className: 'lr-tutorText lr-tutorStreaming' }, streamingText,
              h('span', { className: 'lr-typingCaret', 'aria-hidden': 'true' }))))
        }
        return h('aside', { className: 'lr-tutor', 'aria-label': t('ai.title') },
          h('div', { className: 'lr-tutorHead' },
            h('span', { className: 'lr-tutorTitle' }, h(SparkIcon, { size: 18 }), h('span', null, t('ai.title'))),
            h('button', {
              type: 'button', className: 'lr-iconBtn lr-tutorClose', onClick: closeAi,
              'aria-label': t('ai.close'), title: t('ai.close'),
            }, h(CloseIcon, { size: 18 }))),
          h('div', { className: 'lr-tutorBody', ref: tutorScrollRef, 'aria-live': 'polite' },
            tutorMessages.length === 0 && streamingText === ''
              ? h('div', { className: 'lr-tutorEmpty' },
                  h('div', { className: 'lr-tutorEmptyMark' }, h(SparkIcon, { size: 22 })),
                  h('div', { className: 'lr-tutorEmptyTitle' }, t('ai.emptyTitle')),
                  h('p', { className: 'lr-tutorEmptyText' }, t('ai.emptyBody')))
              : messageNodes),
          h('div', { className: 'lr-tutorDock' },
            aiQuote === null ? null : h('div', { className: 'lr-citation' },
              h('div', { className: 'lr-citationHead' },
                h('button', {
                  type: 'button', className: 'lr-citationTitle', onClick: locateQuote, title: t('ai.locate'),
                }, quoteContextTitle),
                h('button', {
                  type: 'button', className: 'lr-citationClose', onClick: () => setAiQuote(null),
                  'aria-label': t('ai.removeQuote'), title: t('ai.removeQuote'),
                }, h(CloseIcon, { size: 14 }))),
              h('div', { className: 'lr-citationText', title: aiQuote.text }, aiQuote.text)),
            h('div', { className: 'lr-tutorComposer' },
              h('textarea', {
                className: 'lr-tutorTextarea', value: aiInput, rows: 2,
                placeholder: t('ai.placeholder'), 'aria-label': t('ai.inputLabel'),
                onChange: event => setAiInput(event.target.value),
                onKeyDown: event => {
                  if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); submitTutorQuestion() }
                },
              }),
              h('div', { className: 'lr-tutorComposerFoot' },
                h('span', { className: 'lr-tutorHint' }, t('ai.enterHint')),
                h('button', {
                  type: 'button', className: 'lr-sendBtn', onClick: submitTutorQuestion,
                  disabled: aiInput.trim() === '' || phase !== 'plain',
                  'aria-label': t('ai.send'), title: t('ai.send'),
                }, h(SendIcon, { size: 15 }), h('span', null, t('ai.send')))))))
      }

      const askBar = ask === null ? null : h('div', {
        className: 'lr-selectionBar', 'data-lr-ask': '',
        style: { left: ask.left + 'px', top: ask.top + 'px' },
        onMouseDown: (event) => event.preventDefault(),
      },
      ask.lineStart !== null && ask.lineStart !== undefined
        ? h('span', { className: 'lr-selectRange' }, 'L' + ask.lineStart + (ask.lineEnd && ask.lineEnd !== ask.lineStart ? '–' + ask.lineEnd : ''))
        : null,
      h('button', { type: 'button', className: 'lr-selAskBtn', onClick: askTutor },
        h(SparkIcon, { size: 15 }), h('span', null, t('ask.label'))),
      h('span', { className: 'lr-selDivider' }),
      h('button', {
        type: 'button', className: 'lr-selCopyBtn',
        onClick: (event) => { copyText(ask.text, event); setAsk(null) },
      }, h(CopyIcon, { size: 15 }), h('span', null, t('code.copy'))))

      return h('div', { ref: rootRef, className: 'lr-root' + (props.standalone === true ? ' lr-root--main' : ''), onMouseDown: hideAskForPointer },
        h('style', null, CSS),
        topbar,
        body,
        askBar,
        notice === null ? null : h('div', { className: 'lr-notice' + (notice.tone === 'error' ? ' is-error' : ''), role: 'status' }, notice.message))
    }

    function LessonTitle(props) {
      return h('span', { className: 'lr-tabTitle' }, props.t('tab.title'))
    }

    // ── Styles (Stitch design tokens; scoped by lr-) ─────────────────────────

    const CSS = `/* DSH AI Learning Workspace — scoped tokens from Stitch DESIGN.md.
   Light is local; dark follows the host's body[data-ds-dark-theme] signal. */
.lr-root {
  --lr-bg: #F6F7F9;
  --lr-surface: #FFFFFF;
  --lr-surface2: #F8F9FB;
  --lr-code: #F4F5F8;
  --lr-hover: #EEF1F6;
  --lr-text: #20242D;
  --lr-muted: #667085;
  --lr-subtle: #626C80;
  --lr-border: #E5E7EB;
  --lr-borderSubtle: #EEF0F4;
  --lr-primary: #4956C8;
  --lr-onPrimary: #FFFFFF;
  --lr-accent: #5865D8;
  --lr-selection: #EEF0FF;
  --lr-onSelection: #3B47B6;
  --lr-callout: #F4F6FC;
  --lr-calloutBorder: #D5DCF6;
  --lr-synKw: #7C3AED;
  --lr-synFn: #2563EB;
  --lr-synStr: #0D7A5F;
  --lr-synNum: #9A4205;
  --lr-synCom: #5E6673;
  --lr-success: #0D7A5F;
  --lr-warning: #B45309;
  --lr-error: #DC2626;
  --lr-font-body: "Inter", "Noto Sans SC", var(--dsh-font-family-text, -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif);
  --lr-font-code: "JetBrains Mono", var(--dsh-font-family-code, ui-monospace, "SF Mono", Menlo, Consolas, monospace);
  position: relative;
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  background: var(--lr-bg);
  color: var(--lr-text);
  font-family: var(--lr-font-body);
  font-size: 15px;
  line-height: 1.6;
  -webkit-font-smoothing: antialiased;
  container-type: inline-size;
  container-name: lr;
}
/* Full-page (left-sidebar) entry. The host reserves the top strip for window chrome. */
.lr-root { box-sizing: border-box; }
.lr-root--main { padding-top: var(--dsh-frame-top-clearance, 0px); }
.lr-mainFallback { align-items: center; justify-content: center; }
.lr-mainNotice { flex: 1 1 auto; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; padding: 24px; text-align: center; color: var(--lr-muted); }
.lr-mainNoticeMark { display: inline-flex; align-items: center; justify-content: center; width: 44px; height: 44px; border-radius: 12px; background: var(--lr-selection); color: var(--lr-primary); margin-bottom: 4px; }
.lr-mainNoticeTitle { color: var(--lr-text); font-size: 17px; line-height: 26px; font-weight: 600; }
.lr-mainNoticeText { max-width: 34em; font-size: 13px; line-height: 22px; }
.lr-mainNoticeDetail { max-width: 36em; color: var(--lr-subtle); font-family: var(--lr-font-code); font-size: 12px; line-height: 18px; white-space: pre-wrap; overflow-wrap: anywhere; }

body[data-ds-dark-theme] .lr-root {
  --lr-bg: #13151B;
  --lr-surface: #191C24;
  --lr-surface2: #1E222C;
  --lr-code: #151820;
  --lr-hover: #252A36;
  --lr-text: #E6E8EF;
  --lr-muted: #9299A8;
  --lr-subtle: #8A92A3;
  --lr-border: #2C313D;
  --lr-borderSubtle: #232732;
  --lr-primary: #8A96FF;
  --lr-onPrimary: #13151B;
  --lr-accent: #8A96FF;
  --lr-selection: #292E49;
  --lr-onSelection: #C7CEFF;
  --lr-callout: #1D2130;
  --lr-calloutBorder: #2F3652;
  --lr-synKw: #C084FC;
  --lr-synFn: #60A5FA;
  --lr-synStr: #34D399;
  --lr-synNum: #FBBF24;
  --lr-synCom: #828B9E;
  --lr-success: #34D399;
  --lr-warning: #FBBF24;
  --lr-error: #F87171;
}
.lr-root *, .lr-root *::before, .lr-root *::after { box-sizing: border-box; }
.lr-root button, .lr-root select, .lr-root textarea { font: inherit; color: inherit; }
.lr-root button { cursor: pointer; }
.lr-root button:focus-visible, .lr-root select:focus-visible, .lr-root textarea:focus-visible, .lr-root a:focus-visible, .lr-root [tabindex="0"]:focus-visible {
  outline: 2px solid var(--lr-primary);
  outline-offset: 2px;
}
.lr-root ::selection { background: var(--lr-selection); color: var(--lr-onSelection); }
.lr-root svg { display: block; flex: none; }
.lr-spacer { flex: 1 1 auto; }
.lr-vrule { width: 1px; height: 16px; flex: none; background: var(--lr-border); }

/* ── Top bar ───────────────────────────────────────────────────────────── */
.lr-topbar {
  flex: none;
  height: 52px;
  padding: 0 16px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  background: var(--lr-surface);
  border-bottom: 1px solid var(--lr-border);
  z-index: 30;
}
.lr-topbar.is-catalog { background: var(--lr-bg); padding-left: max(24px, calc((100% - 860px) / 2 + 24px)); padding-right: max(24px, calc((100% - 860px) / 2 + 24px)); }
.lr-topbarLeft { display: flex; align-items: center; gap: 8px; min-width: 0; flex: 0 1 auto; }
.lr-topbarRight { display: flex; align-items: center; gap: 8px; flex: none; }
.lr-brandMark { display: inline-flex; color: var(--lr-primary); }
.lr-workspaceTitle { font-size: 14px; line-height: 20px; font-weight: 500; white-space: nowrap; }
.lr-sourcePath { display: inline-flex; align-items: center; gap: 4px; color: var(--lr-muted); font-family: var(--lr-font-code); font-size: 12px; line-height: 18px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.lr-sourceIcon { font-family: var(--lr-font-body); font-size: 14px; }
.lr-readonlyBadge { display: inline-flex; align-items: center; gap: 4px; padding: 4px 8px; border: 1px solid var(--lr-border); border-radius: 4px; background: var(--lr-surface2); color: var(--lr-muted); font-size: 12px; line-height: 18px; white-space: nowrap; }
.lr-iconBtn { appearance: none; width: 32px; height: 32px; flex: none; display: inline-flex; align-items: center; justify-content: center; padding: 0; border: 0; border-radius: 6px; background: transparent; color: var(--lr-muted); transition: color 120ms ease-out, background 120ms ease-out; }
.lr-iconBtn:hover:not(:disabled) { color: var(--lr-text); background: var(--lr-hover); }
.lr-iconBtn:disabled { opacity: 0.45; cursor: default; }
.lr-courseSwitch { display: flex; align-items: center; gap: 4px; min-width: 0; max-width: 430px; position: relative; border-radius: 6px; }
.lr-courseSwitch:hover { background: var(--lr-hover); }
.lr-courseNumber { flex: none; color: var(--lr-primary); font-family: var(--lr-font-code); font-size: 12px; font-variant-numeric: tabular-nums; }
.lr-courseSelect { appearance: none; border: 0; background: transparent; padding: 4px 22px 4px 4px; min-width: 0; max-width: 100%; height: 32px; font-size: 14px; font-weight: 500; line-height: 20px; text-overflow: ellipsis; overflow: hidden; white-space: nowrap; border-radius: 6px; }
.lr-courseChevron { position: absolute; right: 4px; top: 50%; transform: translateY(-50%); display: inline-flex; color: var(--lr-muted); pointer-events: none; }
.lr-modeTabs { display: inline-flex; align-items: center; gap: 4px; padding: 4px; flex: none; border: 1px solid var(--lr-border); border-radius: 8px; background: var(--lr-surface2); }
.lr-modeTab { appearance: none; display: inline-flex; align-items: center; gap: 4px; padding: 4px 12px; border: 1px solid transparent; border-radius: 6px; background: transparent; color: var(--lr-muted); font-size: 13px; line-height: 18px; white-space: nowrap; transition: color 120ms ease-out, background 120ms ease-out; }
.lr-modeTab:hover { color: var(--lr-text); }
.lr-modeTab[aria-selected="true"] { color: var(--lr-text); background: var(--lr-surface); border-color: var(--lr-borderSubtle); box-shadow: 0 1px 2px rgba(16, 24, 40, 0.06); }
.lr-modeTab[aria-selected="true"] svg { color: var(--lr-primary); }
.lr-aiToggle { appearance: none; display: inline-flex; align-items: center; gap: 4px; height: 32px; padding: 0 12px; border: 1px solid var(--lr-border); border-radius: 6px; background: var(--lr-surface); color: var(--lr-text); font-size: 13px; line-height: 18px; white-space: nowrap; transition: background 120ms ease-out, border-color 120ms ease-out; }
.lr-aiToggle:hover { background: var(--lr-hover); }
.lr-aiToggle[aria-pressed="true"] { background: var(--lr-selection); color: var(--lr-onSelection); border-color: color-mix(in srgb, var(--lr-primary) 40%, transparent); }
.lr-aiToggle[aria-pressed="true"] svg { color: var(--lr-primary); }

/* ── Workbench layout ──────────────────────────────────────────────────── */
.lr-workbench { flex: 1 1 auto; min-width: 0; min-height: 0; display: flex; position: relative; background: var(--lr-bg); }
.lr-readerMain { flex: 1 1 auto; min-width: 0; overflow-y: auto; background: var(--lr-surface); }
.lr-codeMain { flex: 1 1 auto; width: 100%; max-width: 1040px; min-width: 0; min-height: 0; margin: 0 auto; display: flex; justify-content: center; padding: 24px; overflow: hidden; background: var(--lr-bg); }
.lr-scroll { flex: 1 1 auto; min-height: 0; overflow-y: auto; }
.lr-stateScroll { display: flex; background: var(--lr-bg); }
.lr-state { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; min-height: 180px; width: 100%; padding: 30px 20px; text-align: center; }
.lr-stateTitle { font-weight: 600; font-size: 17px; line-height: 26px; }
.lr-stateText { max-width: 34em; color: var(--lr-muted); font-size: 13px; line-height: 20px; white-space: pre-wrap; overflow-wrap: anywhere; }
.lr-primaryBtn, .lr-btn { appearance: none; display: inline-flex; align-items: center; justify-content: center; padding: 6px 12px; border: 1px solid var(--lr-border); border-radius: 6px; background: var(--lr-surface); color: var(--lr-text); font-size: 13px; }
.lr-primaryBtn { background: var(--lr-primary); color: var(--lr-onPrimary); border-color: transparent; }
.lr-primaryBtn:hover, .lr-btn:hover { opacity: 0.9; }

.lr-toc { flex: none; width: 248px; min-height: 0; display: flex; flex-direction: column; background: var(--lr-surface2); border-right: 1px solid var(--lr-border); overflow: hidden; }
.lr-toc.is-collapsed { width: 40px; align-items: center; }
.lr-tocHead { flex: none; display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 12px 16px; border-bottom: 1px solid var(--lr-borderSubtle); }
.lr-tocTitle { color: var(--lr-muted); font-size: 12px; line-height: 18px; font-weight: 500; }
.lr-tocToggle { appearance: none; width: 24px; height: 24px; flex: none; display: inline-flex; align-items: center; justify-content: center; padding: 0; border: 0; border-radius: 4px; background: transparent; color: var(--lr-subtle); }
.lr-tocToggle:hover { color: var(--lr-text); background: var(--lr-hover); }
.lr-toc.is-collapsed > .lr-tocToggle { margin-top: 12px; width: 28px; height: 28px; border-radius: 6px; }
.lr-tocList { flex: 1 1 auto; overflow-y: auto; padding: 8px; display: flex; flex-direction: column; gap: 4px; }
.lr-tocLink { appearance: none; display: block; width: 100%; border: 0; border-left: 2px solid transparent; border-radius: 6px; padding: 4px 8px; background: transparent; text-align: left; color: var(--lr-muted); font-size: 13px; line-height: 18px; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; transition: color 120ms ease-out, background 120ms ease-out; }
.lr-tocLink:hover { color: var(--lr-text); background: var(--lr-hover); }
.lr-tocLink[aria-current="location"] { color: var(--lr-onSelection); background: var(--lr-selection); border-left-color: var(--lr-primary); font-weight: 500; }
.lr-toc.is-collapsed { justify-content: flex-start; }

.lr-article { max-width: 780px; margin: 0 auto; padding: 32px; overflow-wrap: anywhere; font-size: 15px; line-height: 28px; color: var(--lr-text); }
.lr-only { display: none; }
.lr-srOnly { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0,0,0,0); white-space: nowrap; border: 0; }

/* ── Markdown ──────────────────────────────────────────────────────────── */
.lr-mdHeading { display: flex; align-items: baseline; gap: 6px; font-weight: 600; color: var(--lr-text); scroll-margin-top: 16px; }
.lr-mdH1 { margin: 0 0 16px; font-size: 26px; line-height: 36px; letter-spacing: -0.3px; }
.lr-mdH2 { margin: 28px 0 12px; font-size: 21px; line-height: 30px; letter-spacing: -0.2px; }
.lr-mdH3 { margin: 22px 0 8px; font-size: 17px; line-height: 26px; }
.lr-mdH4, .lr-mdH5, .lr-mdH6 { margin: 18px 0 6px; font-size: 15px; line-height: 24px; }
.lr-headingText { min-width: 0; }
.lr-headingAnchor { flex: none; color: var(--lr-subtle); font-family: var(--lr-font-code); font-size: 13px; line-height: 18px; text-decoration: none; opacity: 0.5; padding: 0 3px; border-radius: 4px; }
.lr-mdHeading:hover .lr-headingAnchor, .lr-headingAnchor:hover { opacity: 1; color: var(--lr-primary); background: var(--lr-hover); }
.lr-mdP { margin: 0 0 16px; }
.lr-mdList { margin: 8px 0 16px; padding-left: 22px; }
.lr-mdLi { padding-left: 2px; }
.lr-mdLi::marker { color: var(--lr-muted); }
.lr-mdQuote { margin: 0 0 24px; padding: 16px; border: 1px solid var(--lr-calloutBorder); border-radius: 8px; background: var(--lr-callout); }
.lr-mdQuote > .lr-mdP { margin: 0 0 4px; font-size: 14px; line-height: 24px; }
.lr-mdQuote > .lr-mdP:last-child { margin-bottom: 0; }
.lr-mdQuote .lr-inlineCode { background: var(--lr-surface); border: 1px solid var(--lr-border); }
.lr-mdDetails { margin: 16px 0; border: 1px solid var(--lr-borderSubtle); border-radius: 8px; background: var(--lr-surface2); }
.lr-mdSummary { display: flex; align-items: center; gap: 8px; padding: 10px 12px; cursor: pointer; font-size: 14px; line-height: 22px; font-weight: 500; }
.lr-mdSummary .lr-mdChevron { display: inline-flex; color: var(--lr-muted); }
.lr-mdDetails[open] .lr-mdChevron { transform: rotate(90deg); }
.lr-mdDetailsBody { padding: 0 12px 12px; }
.lr-mdHr { border: 0; border-top: 1px solid var(--lr-borderSubtle); margin: 24px 0; }
.lr-inlineCode { font-family: var(--lr-font-code); font-size: 12px; line-height: 18px; padding: 2px 4px; border-radius: 4px; background: var(--lr-code); color: var(--lr-text); white-space: break-spaces; }
.lr-link { color: var(--lr-primary); text-decoration: underline; text-underline-offset: 2px; }

/* code block inside a lecture */
.lr-codeBlock { margin: 16px 0; border: 1px solid var(--lr-border); border-radius: 8px; overflow: hidden; background: var(--lr-code); }
.lr-codeHead { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; padding: 8px 12px; border-bottom: 1px solid var(--lr-border); background: var(--lr-surface2); }
.lr-codeLang { display: inline-flex; align-items: center; gap: 8px; font-family: var(--lr-font-code); font-size: 12px; line-height: 18px; font-weight: 500; }
.lr-codeCount { color: var(--lr-muted); font-size: 12px; line-height: 18px; }
.lr-copyBtn { appearance: none; display: inline-flex; align-items: center; gap: 4px; padding: 4px 8px; border: 0; border-radius: 6px; background: transparent; color: var(--lr-muted); font-size: 12px; line-height: 18px; white-space: nowrap; }
.lr-copyBtn:hover { color: var(--lr-text); background: var(--lr-hover); }
.lr-codeAskBtn { color: var(--lr-primary); }
.lr-codeAskBtn:hover { color: var(--lr-primary); background: var(--lr-selection); }
.lr-codePre { margin: 0; padding: 12px; overflow-x: auto; background: var(--lr-code); color: var(--lr-text); font-family: var(--lr-font-code); font-size: 13px; line-height: 22px; tab-size: 2; }
.lr-codeLines { display: block; min-width: max-content; }
.lr-codeLine { display: flex; align-items: baseline; width: max-content; min-width: 100%; padding-right: 16px; }
.lr-codeLine:hover { background: color-mix(in srgb, var(--lr-selection) 50%, transparent); }
.lr-codeLine:hover .lr-ln { color: var(--lr-primary); }
.lr-ln { flex: none; width: 34px; padding-right: 12px; text-align: right; color: var(--lr-subtle); font-variant-numeric: tabular-nums; user-select: none; -webkit-user-select: none; }
.lr-codeText { white-space: pre; }
.lr-tokKw { color: var(--lr-synKw); }
.lr-tokStr { color: var(--lr-synStr); }
.lr-tokCom { color: var(--lr-synCom); }
.lr-tokNum { color: var(--lr-synNum); }
.lr-tokFn { color: var(--lr-synFn); }

/* ── Code view + split ─────────────────────────────────────────────────── */
.lr-codeFrame { flex: 1 1 auto; width: 100%; max-width: 1040px; min-height: 0; display: flex; flex-direction: column; overflow: hidden; border: 1px solid var(--lr-border); border-radius: 8px; background: var(--lr-surface); }
.lr-fileBar { flex: none; display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 8px 12px; border-bottom: 1px solid var(--lr-border); background: var(--lr-surface2); min-width: 0; }
.lr-fileTabs { display: flex; align-items: center; gap: 4px; min-width: 0; overflow: hidden; }
.lr-fileTab { appearance: none; display: inline-flex; align-items: center; gap: 4px; max-width: 250px; padding: 4px 10px; border: 1px solid transparent; border-radius: 6px; background: transparent; color: var(--lr-muted); font-family: var(--lr-font-code); font-size: 12px; line-height: 18px; }
.lr-fileTab svg { color: currentColor; }
.lr-fileTab span:last-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lr-fileTab:hover { color: var(--lr-text); background: var(--lr-hover); }
.lr-fileTab[aria-selected="true"] { color: var(--lr-onSelection); background: var(--lr-selection); }
.lr-fileBarActions { display: flex; align-items: center; gap: 8px; flex: none; }
.lr-fileMeta { display: inline-flex; align-items: center; gap: 4px; color: var(--lr-muted); font-size: 12px; line-height: 18px; white-space: nowrap; }
.lr-textBtn { appearance: none; display: inline-flex; align-items: center; gap: 4px; padding: 4px 8px; border: 0; border-radius: 6px; background: transparent; color: var(--lr-primary); font-size: 12px; line-height: 18px; white-space: nowrap; }
.lr-textBtn:hover { background: var(--lr-selection); }
.lr-fileIconBtn { width: 28px; height: 28px; }
.lr-mutedBtn { color: var(--lr-muted); }
.lr-mutedBtn:hover { color: var(--lr-text); background: var(--lr-hover); }
.lr-codeScroll { flex: 1 1 auto; min-height: 0; overflow: auto; background: var(--lr-code); }
.lr-codeFrame .lr-codeBlock { margin: 0; border: 0; border-radius: 0; background: transparent; }
.lr-codeFrame .lr-codeHead { display: none; }
.lr-codeFrame .lr-codePre { overflow: visible; padding: 16px; background: var(--lr-code); }
.lr-codeFrame .lr-codeLine { padding-right: 20px; }
.lr-emptyCode { flex: 1; min-width: 0; background: var(--lr-surface); }
.lr-codeFrame .lr-emptyCode { border: 0; }
.lr-split { flex: 1 1 auto; min-width: 0; min-height: 0; display: grid; overflow: hidden; }
.lr-splitPane { min-width: 0; min-height: 0; overflow: auto; background: var(--lr-surface); }
.lr-splitReader { overflow-y: auto; padding: 24px 32px; }
.lr-splitReader .lr-article { max-width: 660px; padding: 0; margin: 0 auto; }
.lr-splitCode { display: flex; flex-direction: column; overflow: hidden; background: var(--lr-code); }
.lr-splitCode .lr-codeFrame { max-width: none; border: 0; border-radius: 0; background: var(--lr-code); }
.lr-splitCode .lr-fileBar { background: var(--lr-surface2); }
.lr-splitDivider { position: relative; display: flex; align-items: center; justify-content: center; flex: none; background: var(--lr-borderSubtle); border-left: 1px solid var(--lr-border); border-right: 1px solid var(--lr-border); cursor: col-resize; touch-action: none; user-select: none; }
.lr-splitDivider:hover, .lr-splitDivider:focus-visible { background: color-mix(in srgb, var(--lr-primary) 40%, transparent); }
.lr-splitGrip { display: block; width: 2px; height: 32px; border-radius: 2px; background: color-mix(in srgb, var(--lr-subtle) 50%, transparent); }
.lr-splitDivider:active .lr-splitGrip { background: var(--lr-primary); }

/* selection toolbar */
.lr-selectionBar { position: absolute; z-index: 60; display: flex; align-items: center; gap: 4px; padding: 4px; transform: translateX(-50%); border: 1px solid var(--lr-border); border-radius: 8px; background: var(--lr-surface); box-shadow: 0 6px 20px rgba(16, 24, 40, 0.12); white-space: nowrap; }
.lr-selectRange { padding: 0 4px; color: var(--lr-subtle); font-family: var(--lr-font-code); font-size: 12px; }
.lr-selAskBtn, .lr-selCopyBtn { appearance: none; display: inline-flex; align-items: center; gap: 4px; padding: 4px 8px; border: 0; border-radius: 6px; background: transparent; color: var(--lr-muted); font-size: 12px; line-height: 18px; }
.lr-selAskBtn { color: var(--lr-onSelection); background: var(--lr-selection); font-weight: 500; }
.lr-selAskBtn:hover { opacity: 0.9; }
.lr-selCopyBtn:hover { color: var(--lr-text); background: var(--lr-hover); }
.lr-selDivider { width: 1px; height: 16px; background: var(--lr-border); }

/* notice */
.lr-notice { position: absolute; left: 50%; bottom: 18px; transform: translateX(-50%); z-index: 70; padding: 8px 12px; border: 1px solid var(--lr-border); border-radius: 8px; background: var(--lr-surface); color: var(--lr-text); box-shadow: 0 6px 20px rgba(16, 24, 40, 0.12); font-size: 13px; line-height: 20px; white-space: nowrap; }
.lr-notice.is-error { border-color: color-mix(in srgb, var(--lr-error) 45%, var(--lr-border)); }

/* ── Course overview ───────────────────────────────────────────────────── */
.lr-overviewScroll { flex: 1 1 auto; overflow-y: auto; }
.lr-overview { max-width: 860px; margin: 0 auto; padding: 32px 24px; }
.lr-overviewHead { display: flex; align-items: flex-end; justify-content: space-between; gap: 16px; margin-bottom: 24px; }
.lr-overviewTitle { margin: 0; font-size: 26px; line-height: 36px; font-weight: 600; letter-spacing: -0.3px; }
.lr-overviewCount { color: var(--lr-muted); font-size: 13px; line-height: 18px; white-space: nowrap; }
.lr-overviewIntro { margin: 4px 0 0; color: var(--lr-muted); font-size: 14px; line-height: 20px; }
.lr-overviewSource { color: var(--lr-muted); font-size: 12px; line-height: 18px; margin-bottom: 24px; }
.lr-warnings { margin: 0 0 12px; padding: 6px 9px; border: 1px solid color-mix(in srgb, var(--lr-warning) 45%, transparent); border-radius: 8px; background: color-mix(in srgb, var(--lr-warning) 10%, transparent); font-size: 13px; }
.lr-courseList { list-style: none; margin: 0; padding: 0; border: 1px solid var(--lr-border); border-radius: 8px; background: var(--lr-surface); overflow: hidden; }
.lr-courseItem + .lr-courseItem { border-top: 1px solid var(--lr-borderSubtle); }
.lr-courseRow { appearance: none; width: 100%; display: flex; align-items: center; gap: 16px; padding: 16px 24px; border: 0; background: transparent; text-align: left; color: inherit; transition: background 120ms ease-out; }
.lr-courseRow:hover { background: var(--lr-surface2); }
.lr-courseListNum { flex: none; align-self: flex-start; color: var(--lr-primary); font-family: var(--lr-font-code); font-size: 12px; line-height: 26px; font-weight: 400; font-variant-numeric: tabular-nums; }
.lr-courseListMain { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 4px; }
.lr-courseListTitle { color: var(--lr-text); font-size: 17px; line-height: 26px; font-weight: 600; transition: color 120ms ease-out; }
.lr-courseRow:hover .lr-courseListTitle { color: var(--lr-primary); }
.lr-courseListSummary { color: var(--lr-muted); font-size: 13px; line-height: 18px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.lr-courseMeta { flex: none; display: inline-flex; align-items: center; gap: 12px; }
.lr-courseFileMeta { display: inline-flex; align-items: center; gap: 4px; color: var(--lr-muted); font-size: 12px; line-height: 18px; white-space: nowrap; }
.lr-courseArrow { flex: none; display: inline-flex; color: var(--lr-muted); }
.lr-courseRow:hover .lr-courseArrow { color: var(--lr-primary); }

/* skeleton */
.lr-skeleton { width: 100%; max-width: 860px; margin: 0 auto; padding: 32px 24px; display: flex; flex-direction: column; gap: 9px; }
.lr-skeletonLine { height: 10px; border-radius: 5px; background: var(--lr-borderSubtle); }
.lr-skeletonHeading { width: 36%; height: 16px; margin-bottom: 8px; }
.lr-skeletonRow { display: flex; align-items: flex-start; gap: 12px; padding: 16px; border: 1px solid var(--lr-borderSubtle); border-radius: 8px; background: var(--lr-surface); }
.lr-skeletonNum { flex: none; width: 24px; height: 22px; border-radius: 4px; background: var(--lr-hover); }
.lr-skeletonCopy { flex: 1; display: flex; flex-direction: column; gap: 8px; padding-top: 2px; }
.lr-skeletonShort { width: 58%; }
.lr-skeletonRow, .lr-skeletonNum, .lr-skeletonLine { animation: lr-pulse 1.6s ease-in-out infinite; }
@keyframes lr-pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.46; } }
.lr-errorDetail { max-width: 36em; margin-top: 3px; color: var(--lr-muted); font-size: 12px; text-align: left; }
.lr-errorDetail summary { cursor: pointer; }
.lr-errorMessage { display: block; margin-top: 4px; white-space: pre-wrap; overflow-wrap: anywhere; }

/* ── AI tutor drawer ───────────────────────────────────────────────────── */
.lr-tutor { flex: none; width: 388px; min-width: 0; min-height: 0; display: flex; flex-direction: column; background: var(--lr-surface2); border-left: 1px solid var(--lr-border); }
.lr-tutorHead { flex: none; display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 12px 16px; border-bottom: 1px solid var(--lr-border); }
.lr-tutorTitle { display: inline-flex; align-items: center; gap: 8px; font-size: 14px; line-height: 20px; font-weight: 500; }
.lr-tutorTitle svg { color: var(--lr-primary); }
.lr-tutorClose { width: 28px; height: 28px; }
.lr-tutorBody { flex: 1 1 auto; min-height: 0; overflow-y: auto; padding: 16px; display: flex; flex-direction: column; gap: 16px; background: var(--lr-surface2); }
.lr-tutorEmpty { margin: auto; padding: 24px 12px; text-align: center; color: var(--lr-muted); }
.lr-tutorEmptyMark { display: flex; justify-content: center; margin-bottom: 10px; color: var(--lr-primary); }
.lr-tutorEmptyTitle { margin-bottom: 6px; color: var(--lr-text); font-size: 14px; font-weight: 600; }
.lr-tutorEmptyText { margin: 0; font-size: 13px; line-height: 22px; }
.lr-tutorMsg { display: flex; flex-direction: column; gap: 8px; }
.lr-tutorMsg-user { gap: 4px; }
.lr-tutorContext { display: inline-flex; align-items: center; gap: 4px; color: var(--lr-onSelection); font-family: var(--lr-font-code); font-size: 12px; line-height: 18px; }
.lr-tutorContextArrow { font-family: var(--lr-font-body); font-size: 13px; line-height: 18px; }
.lr-tutorQuestion { padding: 8px 12px; border: 1px solid var(--lr-border); border-radius: 8px; background: var(--lr-surface); color: var(--lr-text); font-size: 14px; line-height: 20px; white-space: pre-wrap; overflow-wrap: anywhere; }
.lr-tutorText { color: var(--lr-text); font-size: 14px; line-height: 24px; white-space: pre-wrap; overflow-wrap: anywhere; }
.lr-tutorMarkdown { white-space: normal; font-size: 14px; line-height: 24px; }
.lr-tutorMarkdown > .lr-mdP { margin: 0 0 10px; }
.lr-tutorMarkdown > .lr-mdP:last-child { margin-bottom: 0; }
.lr-tutorMarkdown .lr-mdH1 { font-size: 19px; line-height: 28px; margin: 0 0 10px; }
.lr-tutorMarkdown .lr-mdH2 { font-size: 17px; line-height: 26px; margin: 16px 0 8px; }
.lr-tutorMarkdown .lr-mdH3 { font-size: 15px; line-height: 24px; margin: 12px 0 6px; }
.lr-tutorMarkdown .lr-mdH4 { font-size: 14px; line-height: 22px; margin: 10px 0 4px; }
.lr-tutorMarkdown .lr-headingAnchor { display: none; }
.lr-tutorMarkdown .lr-mdList { margin: 6px 0 12px; padding-left: 20px; }
.lr-tutorMarkdown .lr-mdQuote { margin: 10px 0; padding: 10px 12px; }
.lr-tutorMarkdown .lr-inlineCode { background: var(--lr-surface); border: 1px solid var(--lr-border); }
.lr-tutorMarkdown .lr-codeBlock { margin: 10px 0 12px; }
.lr-tutorMarkdown .lr-codePre { font-size: 12px; line-height: 20px; padding: 12px; }
.lr-tutorMarkdown .lr-codeHead { padding: 6px 8px; }
.lr-tutorMarkdown .lr-mathBlock { margin: 8px 0; padding: 8px 12px; border-radius: 6px; background: var(--lr-surface); font-family: var(--lr-font-code); font-size: 12px; line-height: 18px; text-align: left; }
.lr-tutorMarkdown .lr-mdTable { font-size: 12px; }
.lr-tutorMarkdown .lr-tableWrap { margin: 10px 0 12px; }
.lr-tutorActions { display: flex; align-items: center; gap: 12px; padding-top: 4px; }
.lr-tutorAction { appearance: none; display: inline-flex; align-items: center; gap: 4px; padding: 0; border: 0; background: transparent; color: var(--lr-primary); font-size: 12px; line-height: 18px; font-family: var(--lr-font-body); }
.lr-tutorAction:hover { text-decoration: underline; }
.lr-tutorActionMuted { color: var(--lr-muted); }
.lr-tutorActionMuted:hover { color: var(--lr-text); text-decoration: none; }
.lr-typingCaret { display: inline-block; width: 6px; height: 15px; margin-left: 2px; vertical-align: text-bottom; border-radius: 1px; background: var(--lr-primary); animation: lr-pulse 0.9s ease-in-out infinite; }
.lr-tutorDock { flex: none; display: flex; flex-direction: column; gap: 8px; padding: 12px; border-top: 1px solid var(--lr-border); background: var(--lr-surface); }
.lr-citation { padding: 4px 8px; overflow: hidden; border: 1px solid var(--lr-calloutBorder); border-radius: 6px; background: var(--lr-callout); }
.lr-citationHead { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.lr-citationTitle { appearance: none; display: block; min-width: 0; padding: 0; border: 0; background: transparent; color: var(--lr-onSelection); font-family: var(--lr-font-code); font-size: 12px; line-height: 18px; text-align: left; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; cursor: pointer; }
.lr-citationClose { appearance: none; flex: none; display: inline-flex; align-items: center; justify-content: center; width: 18px; height: 18px; padding: 0; border: 0; border-radius: 4px; background: transparent; color: var(--lr-muted); }
.lr-citationClose:hover { color: var(--lr-text); }
.lr-citationText { margin-top: 4px; color: var(--lr-muted); font-family: var(--lr-font-code); font-size: 12px; line-height: 18px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.lr-tutorComposer { padding: 8px; border: 1px solid var(--lr-border); border-radius: 8px; background: var(--lr-surface2); }
.lr-tutorTextarea { display: block; width: 100%; min-height: 36px; border: 0; outline: none; resize: none; background: transparent; padding: 0; color: var(--lr-text); font-family: var(--lr-font-body); font-size: 13px; line-height: 18px; }
.lr-tutorTextarea::placeholder { color: var(--lr-subtle); }
.lr-tutorComposerFoot { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 4px; }
.lr-tutorHint { color: var(--lr-subtle); font-size: 12px; line-height: 18px; }
.lr-sendBtn { appearance: none; display: inline-flex; align-items: center; gap: 4px; padding: 4px 12px; border: 0; border-radius: 6px; background: var(--lr-primary); color: var(--lr-onPrimary); font-size: 12px; line-height: 18px; font-weight: 500; }
.lr-sendBtn:hover:not(:disabled) { opacity: 0.9; }
.lr-sendBtn:disabled { opacity: 0.4; cursor: not-allowed; }
.lr-tabTitle { font-size: 14px; font-weight: 500; }


.lr-tableWrap { margin: 16px 0 22px; overflow-x: auto; border: 1px solid var(--lr-borderSubtle); border-radius: 8px; }
.lr-mdTable { width: 100%; border-collapse: collapse; font-size: 13px; line-height: 20px; }
.lr-mdTable th { text-align: left; font-family: var(--lr-font-body); font-weight: 500; padding: 8px 12px; background: var(--lr-surface2); border-bottom: 1px solid var(--lr-border); color: var(--lr-muted); font-size: 12px; line-height: 18px; white-space: nowrap; }
.lr-mdTable td { padding: 8px 12px; border-top: 1px solid var(--lr-borderSubtle); vertical-align: top; }
.lr-mathBlock { margin: 16px 0; padding: 16px 24px; border: 1px solid var(--lr-borderSubtle); border-radius: 8px; background: var(--lr-surface2); color: var(--lr-text); font-family: var(--lr-font-code); font-size: 13px; line-height: 22px; text-align: center; white-space: pre-wrap; overflow-x: auto; }

/* ── Narrow plugin pane: drop chrome before content gets cramped. ─────── */
@container lr (max-width: 1120px) {
  .lr-tutor { width: 360px; }
  .lr-topbar { gap: 8px; padding: 0 12px; }
  .lr-readonlyBadge { display: none; }
  .lr-sourcePath { max-width: 200px; }
}
@container lr (max-width: 960px) {
  .lr-workspaceTitle { display: none; }
  .lr-toc { width: 216px; }
  .lr-tutor { width: min(388px, 44%); }
  .lr-modeTab span { display: none; }
  .lr-modeTab { padding: 4px 9px; }
  .lr-codeMain { padding: 16px; }
  .lr-overview { padding: 26px 18px 40px; }
}
@container lr (max-width: 760px) {
  .lr-topbar { flex-wrap: wrap; height: auto; min-height: 52px; padding-top: 6px; padding-bottom: 6px; row-gap: 4px; }
  .lr-topbarLeft { flex: 1 1 auto; }
  .lr-modeTabs { order: 3; flex: 1 1 100%; justify-content: center; }
  .lr-topbarRight { order: 2; }
  .lr-sourcePath { display: none; }
  .lr-toc { width: 40px; } /* collapsed rail rule; state also auto-collapses in JS */
  .lr-toc:not(.is-collapsed) { width: 200px; position: absolute; z-index: 21; top: 0; bottom: 0; left: 0; box-shadow: 8px 0 24px rgba(16,24,40,.12); }
  .lr-workbench { position: relative; }
  .lr-tutor { position: absolute; z-index: 25; top: 0; right: 0; bottom: 0; width: min(388px, 100%); box-shadow: -8px 0 24px rgba(16,24,40,.12); }
  .lr-article { padding: 24px 18px 48px; }
  .lr-codeMain { padding: 12px; }
  .lr-fileMeta { display: none; }
  .lr-fileBarActions .lr-vrule { display: none; }
  .lr-textBtn span { display: none; }
  .lr-split { display: flex !important; flex-direction: column; }
  .lr-splitReader { flex: 1 1 50%; }
  .lr-splitCode { flex: 1 1 50%; border-top: 1px solid var(--lr-border); }
  .lr-splitDivider { display: none; }
  .lr-splitReader { padding: 20px 18px 32px; }
  .lr-splitReader .lr-article { max-width: none; padding: 0; }
  .lr-tutorHint { display: none; }
}
@media (prefers-reduced-motion: reduce) {
  .lr-root *, .lr-root *::before, .lr-root *::after { animation-duration: 0.01ms !important; animation-iteration-count: 1 !important; transition-duration: 0.01ms !important; scroll-behavior: auto !important; }
}
`

    // ── Plugin entry ──────────────────────────────────────────────────────

    /**
     * Register the tab type, both keyed slot faces, and the one-time auto-open.
     * The returned effect disposer owns all of it: subscribed listeners stop
     * first, then only tabs whose kind is exactly this plugin's kind are closed
     * through sidebarRight.closeIn, then the slot and type registrations end.
     */
    function apply(ctx) {
      const t = ctx.locale.bind(NS)
      ctx.effect(() => ctx.locale.register(NS, { zh: ZH, en: EN }), 'dsh-learning-tutor: dictionaries')

      // Primary entry: the left-sidebar entry opens the learning workspace as a
      // full central page (like the Context Insights panel). The root main slot
      // is not session-scoped, so this bridge retains the currently selected
      // session and materializes its standard chat/input hooks for LessonReader.
      ctx.inject(['slots', 'sessions', 'uiSession'], (mainCtx) => {
        const disposers = []
        try {
          disposers.push(mainCtx.slots.inject('sidebar.panellist', () => mainCtx.slots.register({
            name: 'sidebar.panellist',
            id: GUIDE_ENTRY_ID,
            order: 30,
            label: () => t('tab.title'),
            locale: NS,
          }, (iconProps) => h(BookIcon, { size: iconProps && typeof iconProps.size === 'number' ? iconProps.size : 17 }))))
          disposers.push(mainCtx.slots.inject('main', () => mainCtx.slots.register({
            name: 'main',
            key: GUIDE_ENTRY_ID,
            locale: NS,
          }, (slotProps) => h(LearningMainPage, {
            ...slotProps,
            t,
            api: { sessions: mainCtx.sessions, uiSession: mainCtx.uiSession },
          }))))
        } catch (error) {
          for (const dispose of disposers.reverse()) {
            try { dispose() } catch (_ignored) { /* best effort */ }
          }
          throw error
        }

        mainCtx.effect(() => () => {
          for (const dispose of disposers.reverse()) {
            try { dispose() } catch (_ignored) { /* best effort */ }
          }
        }, 'dsh-learning-tutor: primary workspace entry')
      })

      ctx.inject(['sidebarRightTabs', 'sidebarRight'], (sidebarCtx) => {
        const controller = sidebarCtx.sidebarRight
        const disposers = []
        // Register directly inside the inject callback: the tab registry adds
        // its own effect to the sidebar plugin's fiber, so this must not run
        // from inside an effect callback of ours.
        try {
          disposers.push(sidebarCtx.sidebarRightTabs.register({
            id: KIND,
            kind: KIND,
            title: () => t('tab.title'),
            guide: [{
              id: GUIDE_ENTRY_ID,
              order: 30,
              title: () => t('tab.title'),
              description: () => t('guide.description'),
              icon: BookIcon,
            }],
          }))
          disposers.push(sidebarCtx.slots.inject('sidebar.right.pane.tab', () => sidebarCtx.slots.register({
            name: 'sidebar.right.pane.tab',
            key: KIND,
            locale: NS,
          }, LessonReader)))
          disposers.push(sidebarCtx.slots.inject('sidebar.right.pane.tab.title', () => sidebarCtx.slots.register({
            name: 'sidebar.right.pane.tab.title',
            key: KIND,
            locale: NS,
          }, LessonTitle)))
        } catch (error) {
          for (const dispose of disposers.reverse()) {
            try { dispose() } catch (_ignored) { /* best effort */ }
          }
          throw error
        }

        const openedFor = new Set()
        const sync = () => {
          const sessionId = controller.mounted.getSnapshot()
          if (sessionId === undefined || openedFor.has(sessionId)) return
          openedFor.add(sessionId)
          const opened = controller.openTabs.getSnapshot()
            .some(tab => tab.sessionId === sessionId && tab.kind === KIND)
          if (opened) return
          try {
            const active = controller.active()
            if (active !== undefined && active !== null && active.kind === 'guide') {
              controller.openTab(KIND, { replaceTab: active.id })
            } else {
              controller.openTab(KIND)
            }
          } catch (error) {
            console.warn('dsh-learning-tutor: could not open the lesson tab', error)
          }
        }
        const unsubscribe = controller.mounted.subscribe(sync)
        sync()

        // The effect disposer owns the teardown: stop the auto-open listener
        // first, close only this plugin's exact tab kind, then release the
        // body/title slot seats and the tab-type registration.
        sidebarCtx.effect(() => () => {
          unsubscribe()
          const mine = controller.openTabs.getSnapshot().filter(tab => tab.kind === KIND)
          for (const tab of mine) {
            try { controller.closeIn(tab.sessionId, tab.tabId) } catch (error) {
              console.warn('dsh-learning-tutor: could not close a lesson tab', error)
            }
          }
          for (const dispose of disposers.reverse()) {
            try { dispose() } catch (_ignored) { /* best effort */ }
          }
        }, 'dsh-learning-tutor: sidebar tab and cleanup')
      })
    }

    return {
      name: 'dsh-learning-tutor',
      inject: ['slots', 'locale'],
      apply,
      __lessonTutorInternals: {
        parseMarkdown,
        parseInline,
        renderBlocks,
        loadLessons,
        lessonsUrl,
        hostRouteUrl,
        pythonRuntime,
        createPythonRuntime,
        PYTHON_RUNTIME_LIMITS,
        PYODIDE_VERSION,
        RUNTIME_ROUTE,
        KIND,
        NS,
      },
    }
  },
})
