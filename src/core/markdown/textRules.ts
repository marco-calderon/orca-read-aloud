import type { Nodes, Root } from 'mdast'

type Node = { type: string; value?: string; children?: Node[] }

/** Each line ending in text becomes a hard break, as in Orca's preview (like remark-breaks). */
export function remarkLineBreaks() {
  return (tree: Root) => splitLines(tree as Node)
}

function splitLines(node: Node): void {
  if (!node.children) return
  const out: Node[] = []
  for (const child of node.children) {
    if (child.type === 'text' && child.value && /[\r\n]/.test(child.value)) {
      const lines = child.value.split(/\r\n|\r|\n/)
      lines.forEach((line, i) => {
        if (i > 0) out.push({ type: 'break' })
        if (line) out.push({ type: 'text', value: line })
      })
    } else {
      splitLines(child)
      out.push(child)
    }
  }
  node.children = out
}

// GFM's tag filter, as GitHub applies it: these tags would turn the rest of the document into
// raw text, so their `<` becomes `&lt;` and they show as text. Same pattern as Orca's preview.
const RAW_TEXT_TAG =
  /<(?=\/?(?:title|textarea|style|xmp|iframe|noembed|noframes|script|plaintext)[\t\n\f\r />])/gi

export function remarkGfmTagFilter() {
  return (tree: Root) => filterTags(tree)
}

function filterTags(node: Nodes): void {
  if (node.type === 'html') node.value = node.value.replace(RAW_TEXT_TAG, '&lt;')
  else if ('children' in node) for (const child of node.children) filterTags(child)
}

/** Orca's links to other documents: `[[Target]]` or `[[Target|label]]`. */
export const DOC_LINK_PREFIX = '#orca-doc-link='

export function remarkDocLinks() {
  return (tree: Root) => docLinks(tree as Node)
}

function docLinks(node: Node): void {
  if (!node.children || node.type === 'link' || node.type === 'image') return
  const out: Node[] = []
  for (const child of node.children) {
    if (child.type === 'text' && child.value !== undefined) out.push(...splitDocLinks(child.value))
    else {
      docLinks(child)
      out.push(child)
    }
  }
  node.children = out
}

function splitDocLinks(value: string): Node[] {
  const out: Node[] = []
  let at = 0
  let text = ''
  while (at < value.length) {
    const start = value.indexOf('[[', at)
    const end = start === -1 ? -1 : value.indexOf(']]', start + 2)
    if (end === -1) break
    const link = parseDocLink(value.slice(start + 2, end))
    if (!link) {
      text += value.slice(at, end + 2)
    } else {
      text += value.slice(at, start)
      if (text) out.push({ type: 'text', value: text })
      text = ''
      out.push({
        type: 'link',
        url: DOC_LINK_PREFIX + encodeURIComponent(link.target),
        title: null,
        children: [{ type: 'text', value: link.label }]
      } as Node)
    }
    at = end + 2
  }
  text += value.slice(at)
  if (text) out.push({ type: 'text', value: text })
  return out
}

function parseDocLink(raw: string): { target: string; label: string } | null {
  if (/[[\]]/.test(raw)) return null
  const bar = raw.indexOf('|')
  const target = (bar === -1 ? raw : raw.slice(0, bar)).trim()
  const alias = bar === -1 ? null : raw.slice(bar + 1).trim() || null
  if (!target || /[\r\n]/.test(target) || (alias && /[\r\n]/.test(alias))) return null
  if (bar !== -1 && alias === null) return null
  return { target, label: alias ?? target }
}

// A leading `---` (YAML) or `+++` (TOML) block, as Orca's preview finds it.
const FRONT_MATTER = /^\uFEFF?(---|\+\+\+)[ \t]*\r?\n(?:[\s\S]*?\r?\n)??\1[ \t]*(?:\r?\n|$)/

/** The text inside the front matter fences, or null when the document has none. */
export function frontMatterText(markdown: string): string | null {
  const match = FRONT_MATTER.exec(markdown)
  if (!match) return null
  return match[0]
    .replace(/^\uFEFF?(?:---|\+\+\+)[ \t]*\r?\n/, '')
    .replace(/(?:^|\r?\n)(?:---|\+\+\+)[ \t]*(?:\r?\n)?$/, '')
    .trim()
}
