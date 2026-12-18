import type { Element, ElementContent, Root, RootContent, Text } from 'hast'
import type { Nodes as MdastNodes, Root as MdastRoot } from 'mdast'
import rehypeKatex from 'rehype-katex'
import remarkBreaks from 'remark-breaks'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import remarkParse from 'remark-parse'
import remarkRehype from 'remark-rehype'
import { unified } from 'unified'
import { splitSentences, tokenize } from './sentences.ts'
import type { Block, BlockKind, Word } from './types.ts'

export type DocOptions = {
  /** Read code and diagram source line by line instead of saying "Code block, N lines". */
  readCode?: boolean
  /** Returns a highlighted `pre` for a code block, or null to keep it plain. */
  highlight?: (code: string, lang: string | undefined) => Element | null
}

/** The rendered tree, with `data-b` on blocks and `data-e` on highlight elements, and its speech. */
export type SpeechDoc = { tree: Root; blocks: Block[] }

const FRONT_MATTER = /^---\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/

export function buildDocument(markdown: string, options: DocOptions = {}): SpeechDoc {
  const source = markdown.replace(FRONT_MATTER, '')
  const parser = unified().use(remarkParse).use(remarkGfm).use(remarkMath).use(remarkBreaks)
  const mdast = parser.runSync(parser.parse(source)) as MdastRoot
  markBlocks(mdast, false)
  const tree = unified().use(remarkRehype).runSync(mdast) as Root
  const blocks = new SpeechWalker(options).run(tree)
  unified().use(rehypeKatex, { throwOnError: false, strict: false }).runSync(tree)
  return { tree, blocks }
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
    data.hProperties = { ...data.hProperties, dataBlockKind: kind, dataLines: lines }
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
    const kind = props.dataBlockKind as BlockKind | undefined
    let builder = outer
    if (kind) {
      delete props.dataBlockKind
      const block: Block = { id: this.blocks.length, kind, words: [], sentences: [] }
      if (kind === 'heading') block.level = Number(node.tagName.slice(1))
      this.blocks.push(block)
      builder = { block, inCode: false, attached: false, pendingPause: false }
      const lines = Number(props.dataLines)
      delete props.dataLines
      if (kind === 'code') return this.codeBlock(node, builder, lines)
      if (kind === 'mermaid') return this.mermaidBlock(node, builder, lines)
      if (kind === 'math') return this.mathBlock(node, builder)
      props.dataB = block.id
    }
    if (!builder) {
      node.children = this.children(node.children, null) as ElementContent[]
      return node
    }
    const classes = classList(node)
    if (node.tagName === 'img') {
      this.phrase(builder, node, String(props.alt ?? '').trim() || 'Image')
      return node
    }
    if (node.tagName === 'code' && classes.includes('math-inline')) {
      const wrapper: Element = h('span', { className: ['ra-math'] }, [node])
      this.phrase(builder, wrapper, cleanTex(textOf(node)))
      return wrapper
    }
    if (node.tagName === 'a' && 'dataFootnoteRef' in props) return node
    if (node.tagName === 'a' && looksLikeUrl(textOf(node))) {
      this.phrase(builder, node, 'link', textOf(node))
      return node
    }
    node.children = this.children(node.children, builder) as ElementContent[]
    if (node.tagName === 'tr') this.endRun(builder)
    if (node.tagName === 'td' || node.tagName === 'th') builder.pendingPause = true
    if (BREAKING_TAGS.has(node.tagName)) builder.attached = false
    return node
  }

  private codeBlock(pre: Element, builder: Builder, lines: number): Element {
    const code = pre.children.find((c): c is Element => c.type === 'element') ?? pre
    const lang = classList(code)
      .find((c) => c.startsWith('language-'))
      ?.slice('language-'.length)
    const highlighted = this.options.highlight?.(textOf(code).replace(/\n$/, ''), lang)
    if (highlighted) {
      const { class: className, ...rest } = highlighted.properties
      pre.properties = { ...rest, className: className ? String(className).split(' ') : [] }
      pre.children = highlighted.children
    }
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
  if (!code || code.properties.dataBlockKind === undefined) return
  node.properties.dataBlockKind = code.properties.dataBlockKind
  node.properties.dataLines = code.properties.dataLines
  delete code.properties.dataBlockKind
  delete code.properties.dataLines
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
