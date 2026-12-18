import type { SpeechDoc } from '../core/document.ts'

/** A heading in the table of contents. `block` is its block id (`data-b`) and its key. */
export type TocEntry = { block: number; level: number; title: string; children: TocEntry[] }

/** A visible row: an entry and its nesting depth in the list. */
export type TocRow = { entry: TocEntry; depth: number }

/** Orca's preview lists h1 to h5. */
const MAX_LEVEL = 5

/**
 * The headings h1 to h5 as a tree, as in Orca's preview: a heading goes under the closest heading
 * above it with a lower level. A heading with no text is not listed.
 */
export function tableOfContents(doc: Pick<SpeechDoc, 'blocks'>): TocEntry[] {
  const root: TocEntry = { block: -1, level: 0, title: '', children: [] }
  const stack: TocEntry[] = [root]
  for (const block of doc.blocks) {
    const level = block.level
    if (block.kind !== 'heading' || !level || level > MAX_LEVEL) continue
    const title = block.words
      .map((w) => w.text)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim()
    if (!title) continue
    while (stack.at(-1)!.level >= level) stack.pop()
    const entry: TocEntry = { block: block.id, level, title, children: [] }
    stack.at(-1)!.children.push(entry)
    stack.push(entry)
  }
  return root.children
}

/** The rows to show: each entry, and the children of each entry that is not collapsed. */
export function tocRows(toc: TocEntry[], collapsed: ReadonlySet<number>): TocRow[] {
  const rows: TocRow[] = []
  const walk = (entries: TocEntry[], depth: number) => {
    for (const entry of entries) {
      rows.push({ entry, depth })
      if (!collapsed.has(entry.block)) walk(entry.children, depth + 1)
    }
  }
  walk(toc, 0)
  return rows
}

/** True when an entry has children; then each row keeps a space for the expand button. */
export function hasNesting(toc: TocEntry[]): boolean {
  return toc.some((e) => e.children.length > 0)
}

function each(toc: TocEntry[], visit: (entry: TocEntry) => void): void {
  for (const entry of toc) {
    visit(entry)
    each(entry.children, visit)
  }
}

/** The entries to collapse for "Collapse to H<level>": those with children at `level` or deeper. */
export function collapseToLevel(toc: TocEntry[], level: number): Set<number> {
  const out = new Set<number>()
  each(toc, (e) => e.children.length > 0 && e.level >= level && out.add(e.block))
  return out
}

/** A new set with `block` collapsed if it was expanded, or expanded if it was collapsed. */
export function toggleCollapsed(collapsed: ReadonlySet<number>, block: number): Set<number> {
  const out = new Set(collapsed)
  if (!out.delete(block)) out.add(block)
  return out
}

/** The collapsed entries that still have children after the document changed. */
export function keepCollapsed(collapsed: ReadonlySet<number>, toc: TocEntry[]): Set<number> {
  const out = new Set<number>()
  each(toc, (e) => e.children.length > 0 && collapsed.has(e.block) && out.add(e.block))
  return out
}

/**
 * The heading of the section at `line`: the last heading whose top is at or above it. `tops` are
 * in document order. -1 when the line is above the first heading.
 */
export function headingAt(tops: { block: number; top: number }[], line: number): number {
  let found = -1
  for (const h of tops) {
    if (h.top > line) break
    found = h.block
  }
  return found
}

/** The listed heading of the section that holds `block`, or -1 before the first heading. */
export function headingOfBlock(toc: TocEntry[], block: number): number {
  let found = -1
  each(toc, (e) => {
    if (e.block <= block) found = e.block
  })
  return found
}

/** The row to mark for `heading`: the heading, or its highest collapsed ancestor, which is the
 *  closest one that is shown. -1 when the heading is not listed. */
export function activeHeading(
  toc: TocEntry[],
  collapsed: ReadonlySet<number>,
  heading: number
): number {
  const pathTo = (entries: TocEntry[], trail: TocEntry[]): TocEntry[] | null => {
    for (const entry of entries) {
      if (entry.block === heading) return [...trail, entry]
      const found = pathTo(entry.children, [...trail, entry])
      if (found) return found
    }
    return null
  }
  const path = pathTo(toc, [])
  if (!path) return -1
  const hidden = path.slice(0, -1).find((e) => collapsed.has(e.block))
  return (hidden ?? path.at(-1)!).block
}
