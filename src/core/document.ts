import type { Element, ElementContent, Root, RootContent, Text } from 'hast'
import type { Nodes as MdastNodes, Root as MdastRoot } from 'mdast'
import rehypeKatex from 'rehype-katex'
import { unified } from 'unified'
import { CALLOUT_LABELS, calloutKind, type CalloutKind } from './markdown/callouts.ts'
import { BLOCK_MARK, KATEX_SETTINGS, markdownToHast } from './markdown/pipeline.ts'
import { DOC_LINK_PREFIX, frontMatterText } from './markdown/textRules.ts'
import { splitSentences, tokenize } from './sentences.ts'
import type { Block, BlockKind, Word } from './types.ts'

export type DocOptions = {
  /** Read code and diagram source line by line instead of saying "Code block, N lines". */
  readCode?: boolean
  /** Returns the highlighted content of a code block's `code` element, or null to keep it plain. */
  highlight?: (code: string, lang: string | undefined) => ElementContent[] | null
}

/** The rendered tree, with `data-b` on blocks and `data-e` on highlight elements, and its speech. */
export type SpeechDoc = { tree: Root; blocks: Block[] }

// A block mark is `<nonce> <kind> <lines>`. Raw HTML in the document cannot know the nonce, so it
// cannot make a block of its own.
const NONCE = Array.from(globalThis.crypto.getRandomValues(new Uint8Array(8)), (b) =>
  b.toString(16).padStart(2, '0')
).join('')

const katex = unified().use(rehypeKatex, KATEX_SETTINGS).freeze()

export function buildDocument(markdown: string, options: DocOptions = {}): SpeechDoc {
  const tree = markdownToHast(markdown, (mdast) => markBlocks(mdast, false))
  const blocks = new SpeechWalker(options).run(tree)
  katex.runSync(tree)
  const frontMatter = frontMatterText(markdown)
  if (frontMatter !== null) tree.children.unshift(frontMatterBox(frontMatter))
  return { tree, blocks }
}

/** The front matter as Orca's preview shows it above the document; it is not read. */
function frontMatterBox(text: string): Element {
  return h('div', { className: ['ra-front-matter'] }, [
    h('div', { className: ['ra-front-matter-box'] }, [
      h('div', { className: ['ra-front-matter-label'] }, [{ type: 'text', value: 'Front Matter' }]),
      h('pre', {}, [{ type: 'text', value: text }])
    ])
  ])
}

/** Puts the block kind on each speakable mdast node; remark-rehype carries it to the element. */
function markBlocks(node: MdastNodes, inListItem: boolean): void {
  let kind: BlockKind | null = null
  let lines: number | undefined
  switch (node.type) {
    case 'heading':
    case 'table':
    case 'listItem':
      kind = node.type
      break
    case 'paragraph':
      kind = inListItem ? null : 'paragraph'
      break
    case 'code':
      kind = node.lang === 'mermaid' ? 'mermaid' : 'code'
      lines = node.value.split('\n').length
      break
    case 'math':
      kind = 'math'
      break
  }
  if (kind) {
    const data = (node.data ??= {}) as { hProperties?: Record<string, unknown> }
    data.hProperties = { ...data.hProperties, [BLOCK_MARK]: `${NONCE} ${kind} ${lines ?? 0}` }
  }
  if ('children' in node) {
    const childInListItem = node.type === 'listItem' || (inListItem && node.type !== 'list')
    for (const child of node.children) markBlocks(child as MdastNodes, childInListItem)
  }
}

/** `attached`: the last thing emitted was a word with no space after it, so text that follows
 *  directly (a stop after an image, the rest of a half-bold word) joins that word. */
type Builder = { block: Block; inCode: boolean; attached: boolean; pendingPause: boolean }

const BREAKING_TAGS = new Set(['br', 'p', 'li', 'td', 'th', 'tr', 'div', 'pre', 'blockquote'])

class SpeechWalker {
  private blocks: Block[] = []
  private elements = 0
  /** The title of the callout we are in, until its first block reads it. */
  private lead: { title: Element; label: string } | null = null
  private options: DocOptions

  constructor(options: DocOptions) {
    this.options = options
  }

  run(tree: Root): Block[] {
    tree.children = this.children(tree.children, null) as RootContent[]
    for (const block of this.blocks) block.sentences = splitSentences(block.words)
    return this.blocks
  }

  private children(nodes: (RootContent | ElementContent)[], builder: Builder | null) {
    const out: (RootContent | ElementContent)[] = []
    for (const node of nodes) {
      if (node.type === 'text') {
        out.push(...this.text(node, builder))
      } else if (node.type === 'element') {
        out.push(this.element(node, builder))
      } else {
        out.push(node)
      }
    }
    return out
  }

  private element(node: Element, outer: Builder | null): Element {
    hoistCodeMarks(node)
    const props = node.properties
    const mark = readMark(props[BLOCK_MARK])
    delete props[BLOCK_MARK]
    let builder = outer
    if (mark) {
      const { kind, lines } = mark
      const block: Block = { id: this.blocks.length, kind, words: [], sentences: [] }
      if (kind === 'heading') block.level = Number(node.tagName.slice(1))
      this.blocks.push(block)
      builder = { block, inCode: false, attached: false, pendingPause: false }
      if (this.lead) {
        this.phrase(builder, this.lead.title, `${this.lead.label}.`)
        this.endRun(builder)
        this.lead = null
      }
      if (kind === 'code') return this.codeBlock(node, builder, lines)
      if (kind === 'mermaid') return this.mermaidBlock(node, builder, lines)
      if (kind === 'math') return this.mathBlock(node, builder)
      props.dataB = block.id
    }
    const callout = node.tagName === 'blockquote' ? calloutKind(props.dataCallout) : null
    if (callout) return this.callout(node, callout, builder)
    if (!builder) {
      node.children = this.children(node.children, null) as ElementContent[]
      return node
    }
    const classes = classList(node)
    if (node.tagName === 'img') {
      this.phrase(builder, node, String(props.alt ?? '').trim() || 'Image')
      return node
    }
    // Inline math: the sanitizer keeps only `language-math` (block math is a `pre`, read above).
    if (node.tagName === 'code' && classes.includes('language-math')) {
      const wrapper: Element = h('span', { className: ['ra-math'] }, [node])
      this.phrase(builder, wrapper, cleanTex(textOf(node)))
      return wrapper
    }
    if (node.tagName === 'a' && 'dataFootnoteRef' in props) return node
    if (node.tagName === 'a' && String(props.href ?? '').startsWith(DOC_LINK_PREFIX)) {
      props.className = ['markdown-doc-link']
    } else if (node.tagName === 'a' && looksLikeUrl(textOf(node))) {
      this.phrase(builder, node, 'link', textOf(node))
      return node
    }
    node.children = this.children(node.children, builder) as ElementContent[]
    if (node.tagName === 'tr') this.endRun(builder)
    if (node.tagName === 'td' || node.tagName === 'th') builder.pendingPause = true
    if (BREAKING_TAGS.has(node.tagName)) builder.attached = false
    return node
  }

  /** A GitHub alert, drawn as Orca's preview draws it: a note with an icon and a label. The
   *  label is read as the first sentence of the first block inside. */
  private callout(quote: Element, kind: CalloutKind, builder: Builder | null): Element {
    const label = CALLOUT_LABELS[kind]
    const title = h('div', { className: ['ra-callout-title'] }, [
      calloutIcon(kind),
      { type: 'text', value: label }
    ])
    const outerLead = this.lead
    this.lead = builder ? null : { title, label }
    if (builder) this.phrase(builder, title, `${label}.`)
    const body = this.children(quote.children, builder) as ElementContent[]
    this.lead = outerLead
    return h('div', { role: 'note', dataCallout: kind, className: ['ra-callout'] }, [
      title,
      ...body
    ])
  }

  private codeBlock(pre: Element, builder: Builder, lines: number): Element {
    const code = pre.children.find((c): c is Element => c.type === 'element') ?? pre
    const lang = classList(code)
      .find((c) => c.startsWith('language-'))
      ?.slice('language-'.length)
    const highlighted = this.options.highlight?.(textOf(code), lang)
    if (highlighted && code !== pre) code.children = highlighted
    pre.properties.dataB = builder.block.id
    if (this.options.readCode) {
      builder.inCode = true
      pre.children = this.children(pre.children, builder) as ElementContent[]
    } else {
      this.phrase(builder, pre, lineCount(lines))
    }
    return pre
  }

  private mermaidBlock(pre: Element, builder: Builder, lines: number): Element {
    const source = textOf(pre).replace(/\n$/, '')
    const div = h(
      'div',
      { className: ['ra-mermaid'], dataB: builder.block.id, dataSource: source },
      [h('pre', {}, [{ type: 'text', value: source }])]
    )
    if (this.options.readCode) {
      const el = this.elements++
      div.properties.dataE = el
      for (const line of source.split('\n')) {
        for (const token of tokenize(line)) this.push(builder, { text: token, speak: token, el })
        this.endRun(builder)
      }
    } else {
      this.phrase(builder, div, lineCount(lines))
    }
    return div
  }

  private mathBlock(pre: Element, builder: Builder): Element {
    const div = h('div', { className: ['ra-math-block'], dataB: builder.block.id }, [pre])
    pre.properties = {}
    this.phrase(builder, div, 'Equation.')
    return div
  }

  /** Words from `phrase` that all light up `element`. `shown` replaces the text of a lone word. */
  private phrase(builder: Builder, element: Element, phrase: string, shown?: string): void {
    const el = this.elements++
    element.properties.dataE = el
    for (const token of tokenize(phrase))
      this.push(builder, { text: shown ?? token, speak: token, el })
    builder.attached = true
  }

  private push(builder: Builder, word: Word): void {
    const last = builder.block.words.at(-1)
    if (builder.pendingPause && last && !last.breakAfter && !/[,.;:!?]$/.test(last.speak)) {
      last.speak += ','
    }
    builder.pendingPause = false
    builder.block.words.push(word)
  }

  private text(node: Text, builder: Builder | null): ElementContent[] {
    if (!builder) return [node]
    const out: ElementContent[] = []
    for (const part of node.value.split(/(\s+)/)) {
      if (!part) continue
      if (/^\s+$/.test(part)) {
        if (builder.inCode && part.includes('\n')) this.endRun(builder)
        builder.attached = false
        out.push({ type: 'text', value: part })
        continue
      }
      const last = builder.block.words.at(-1)
      let el: number
      if (builder.attached && last) {
        last.text += part
        last.speak += part
        el = last.el
      } else {
        el = this.elements++
        this.push(builder, { text: part, speak: part, el })
      }
      builder.attached = true
      out.push(h('span', { className: ['ra-w'], dataE: el }, [{ type: 'text', value: part }]))
    }
    return out
  }

  /** Ends the sentence at the last word so far: a table row, a code line. */
  private endRun(builder: Builder): void {
    const last: Word | undefined = builder.block.words.at(-1)
    builder.pendingPause = false
    builder.attached = false
    if (last) last.breakAfter = true
  }
}

/** remark-rehype puts a code node's data on the inner `code`; the block is the whole `pre`. */
function hoistCodeMarks(node: Element): void {
  if (node.tagName !== 'pre') return
  const code = node.children.find((c): c is Element => c.type === 'element')
  if (!code || code.properties[BLOCK_MARK] === undefined) return
  node.properties[BLOCK_MARK] = code.properties[BLOCK_MARK]
  delete code.properties[BLOCK_MARK]
}

const BLOCK_KINDS = new Set<BlockKind>([
  'heading',
  'paragraph',
  'listItem',
  'table',
  'code',
  'mermaid',
  'math'
])

/** The kind and line count of a block mark; null for no mark, or one not made by markBlocks. */
function readMark(value: unknown): { kind: BlockKind; lines: number } | null {
  if (typeof value !== 'string') return null
  const [nonce, kind, lines] = value.split(' ')
  if (nonce !== NONCE || !BLOCK_KINDS.has(kind as BlockKind)) return null
  return { kind: kind as BlockKind, lines: Number(lines) }
}

// Icons of Orca's callouts: Lucide (ISC License, Copyright (c) Lucide Contributors).
const CALLOUT_ICONS: Record<CalloutKind, [string, Record<string, string>][]> = {
  note: [
    ['circle', { cx: '12', cy: '12', r: '10' }],
    ['path', { d: 'M12 16v-4' }],
    ['path', { d: 'M12 8h.01' }]
  ],
  tip: [
    [
      'path',
      {
        d: 'M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5'
      }
    ],
    ['path', { d: 'M9 18h6' }],
    ['path', { d: 'M10 22h4' }]
  ],
  important: [
    [
      'path',
      {
        d: 'M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2z'
      }
    ],
    ['path', { d: 'M12 15h.01' }],
    ['path', { d: 'M12 7v4' }]
  ],
  warning: [
    ['path', { d: 'm21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3' }],
    ['path', { d: 'M12 9v4' }],
    ['path', { d: 'M12 17h.01' }]
  ],
  caution: [
    ['path', { d: 'M12 16h.01' }],
    ['path', { d: 'M12 8v4' }],
    [
      'path',
      {
        d: 'M15.312 2a2 2 0 0 1 1.414.586l4.688 4.688A2 2 0 0 1 22 8.688v6.624a2 2 0 0 1-.586 1.414l-4.688 4.688a2 2 0 0 1-1.414.586H8.688a2 2 0 0 1-1.414-.586l-4.688-4.688A2 2 0 0 1 2 15.312V8.688a2 2 0 0 1 .586-1.414l4.688-4.688A2 2 0 0 1 8.688 2z'
      }
    ]
  ]
}

function calloutIcon(kind: CalloutKind): Element {
  return h(
    'svg',
    {
      xmlns: 'http://www.w3.org/2000/svg',
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      strokeWidth: '2',
      strokeLinecap: 'round',
      strokeLinejoin: 'round',
      ariaHidden: 'true',
      className: ['ra-callout-icon']
    },
    CALLOUT_ICONS[kind].map(([tag, attrs]) => h(tag, { ...attrs }, []))
  )
}

function h(
  tagName: string,
  properties: Element['properties'],
  children: ElementContent[]
): Element {
  return { type: 'element', tagName, properties, children }
}

function classList(node: Element): string[] {
  const value: unknown = node.properties.className
  if (Array.isArray(value)) return value.map(String)
  return typeof value === 'string' ? value.split(' ') : []
}

function textOf(node: Element | ElementContent): string {
  if (node.type === 'text') return node.value
  if (node.type === 'element') return node.children.map(textOf).join('')
  return ''
}

function lineCount(lines: number): string {
  return `Code block, ${lines} ${lines === 1 ? 'line' : 'lines'}.`
}

function looksLikeUrl(text: string): boolean {
  return /^(https?:\/\/|www\.|mailto:)\S+$/i.test(text.trim())
}

function cleanTex(tex: string): string {
  return tex
    .replace(/\\([a-zA-Z]+)/g, '$1')
    .replace(/[{}\\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}
