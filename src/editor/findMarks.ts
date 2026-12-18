import { findInSegments, type Segment } from './find.ts'

/** Elements whose text is not part of the document: play buttons, diagram drawings, MathML. */
const SKIP = '.ra-gutter, .mermaid-block > svg, .code-block-copy-btn, .katex-mathml, script, style'
/** Elements that start a new block of text. A match never crosses from one to the next. */
const BLOCK =
  'p, li, h1, h2, h3, h4, h5, h6, pre, blockquote, td, th, tr, table, ul, ol, dl, dt, dd, div, details, summary, figure, figcaption'

/**
 * Paints find matches with CSS custom highlights, as Marks does for the spoken word. The names
 * differ (`ra-find`, `ra-find-current`) and the priority is higher, so a match stays visible
 * on top of the word and sentence highlights.
 */
export class FindMarks {
  private all = new Highlight()
  private current = new Highlight()

  constructor() {
    this.all.priority = 1
    this.current.priority = 2
    CSS.highlights.set('ra-find', this.all)
    CSS.highlights.set('ra-find-current', this.current)
  }

  /** Marks each match of `query` in `root` and gives the matches in document order. */
  search(root: HTMLElement, query: string): Range[] {
    this.all.clear()
    this.current.clear()
    if (!query) return []
    const nodes = textNodes(root)
    const groups = new Map<Element, number>()
    const segments: Segment[] = nodes.map((node) => {
      const block = node.parentElement?.closest(BLOCK) ?? root
      let group = groups.get(block)
      if (group === undefined) groups.set(block, (group = groups.size))
      return { text: node.data, group }
    })
    const ranges = findInSegments(segments, query).map(({ start, end }) => {
      const range = new Range()
      range.setStart(nodes[start.seg], start.offset)
      range.setEnd(nodes[end.seg], end.offset)
      return range
    })
    for (const range of ranges) this.all.add(range)
    return ranges
  }

  /** Marks `range` as the current match. Null clears it. */
  setCurrent(range: Range | null): void {
    this.current.clear()
    if (range) this.current.add(range)
  }

  clear(): void {
    this.all.clear()
    this.current.clear()
  }

  dispose(): void {
    this.clear()
    CSS.highlights.delete('ra-find')
    CSS.highlights.delete('ra-find-current')
  }
}

function textNodes(root: HTMLElement): Text[] {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) =>
      node.parentElement?.closest(SKIP) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT
  })
  const out: Text[] = []
  for (let node = walker.nextNode(); node; node = walker.nextNode()) out.push(node as Text)
  return out
}
