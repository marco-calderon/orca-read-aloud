/**
 * Find in the document: the text search and the match list, without the DOM. The find bar works
 * like the one in Orca's markdown preview: no case, Enter and Shift+Enter step with wrap, and the
 * status shows "3/12".
 */

export type TextMatch = { start: number; end: number }
/** A text node of the view, and the block it is in. Matches never cross two blocks. */
export type Segment = { text: string; group: number }
export type Point = { seg: number; offset: number }
export type SegmentMatch = { start: Point; end: Point }

/** A longer query finds nothing, as in Orca. */
const MAX_QUERY = 2048
/** Goes between the text of two blocks. A query cannot hold it, so no match crosses it. */
const BLOCK_BREAK = '\u0000'

/** Lowercase text, with each white space as a space, and the source offset of each unit. */
function fold(text: string): { text: string; starts: number[]; ends: number[] } {
  let out = ''
  const starts: number[] = []
  const ends: number[] = []
  let i = 0
  for (const ch of text) {
    const folded = /\s/u.test(ch) ? ' ' : ch.toLocaleLowerCase()
    for (let k = 0; k < folded.length; k++) {
      starts.push(i)
      ends.push(i + ch.length)
    }
    out += folded
    i += ch.length
  }
  return { text: out, starts, ends }
}

/** Each place `query` is in `text`, from left to right, with no overlap. Case does not matter. */
export function findInText(text: string, query: string): TextMatch[] {
  if (!query || query.length > MAX_QUERY) return []
  const hay = fold(text)
  const needle = fold(query).text
  const out: TextMatch[] = []
  let from = 0
  for (;;) {
    const at = hay.text.indexOf(needle, from)
    if (at === -1) break
    const last = at + needle.length - 1
    out.push({ start: hay.starts[at], end: hay.ends[last] })
    from = at + needle.length
  }
  return out
}

/** Finds `query` in the joined text of `segments`. A match can cross the nodes of one block. */
export function findInSegments(segments: Segment[], query: string): SegmentMatch[] {
  const offsets: number[] = []
  let joined = ''
  segments.forEach((s, i) => {
    if (i > 0 && s.group !== segments[i - 1].group) joined += BLOCK_BREAK
    offsets.push(joined.length)
    joined += s.text
  })
  /** The segment that holds the character at `at` of the joined text. */
  const segAt = (at: number): number => {
    let lo = 0
    let hi = offsets.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (offsets[mid] <= at) lo = mid
      else hi = mid - 1
    }
    return lo
  }
  return findInText(joined, query).map(({ start, end }) => {
    const first = segAt(start)
    const last = segAt(end - 1)
    return {
      start: { seg: first, offset: start - offsets[first] },
      end: { seg: last, offset: end - offsets[last] }
    }
  })
}

/** The match after (`delta` 1) or before (-1) `active`, with wrap. With none, the first or last. */
export function stepMatch(active: number, count: number, delta: 1 | -1): number {
  if (count === 0) return -1
  const from = active >= 0 ? active : delta === 1 ? -1 : 0
  return (from + delta + count) % count
}

/** The current match after a new search: the same one when it still exists, else the first. */
export function keepMatch(active: number, count: number): number {
  if (count === 0) return -1
  return active >= 0 && active < count ? active : 0
}

/** The text beside the find input. */
export function matchStatus(query: string, count: number, active: number): string {
  if (!query) return ''
  if (count === 0) return 'No results'
  return `${active + 1}/${count}`
}

type KeyLike = {
  key: string
  metaKey: boolean
  ctrlKey: boolean
  altKey: boolean
  shiftKey: boolean
}

/** Cmd+F on macOS, Ctrl+F on other systems: Orca's "Find in editor" key. */
export function isFindShortcut(e: KeyLike, mac: boolean): boolean {
  if (e.key.toLowerCase() !== 'f' || e.altKey || e.shiftKey) return false
  return mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey
}

type ItemLike = { block: number; words: { el: number }[] }

/**
 * The play item that holds a match: the item with the word element `el` when there is one, else
 * the first item of block `block`. -1 when no item fits.
 */
export function itemOfMatch(items: ItemLike[], el: number | null, block: number | null): number {
  if (el !== null) {
    const index = items.findIndex((it) => it.words.some((w) => w.el === el))
    if (index >= 0) return index
  }
  if (block === null) return -1
  return items.findIndex((it) => it.block === block)
}

/** The find bar is shown while open, and while closing until its exit animation ends. */
export type BarPhase = 'hidden' | 'open' | 'closing'

/** The bar phase after `event`. A show during the exit reopens the bar from where it is. */
export function nextPhase(phase: BarPhase, event: 'show' | 'close' | 'exited'): BarPhase {
  if (event === 'show') return 'open'
  if (event === 'close') return phase === 'open' ? 'closing' : phase
  return phase === 'closing' ? 'hidden' : phase
}

type Box = { top: number; left: number; width: number; height: number }

/** The box of a match (`rect`, in the window) in the content of a scroller at `view`. */
export function cueBox(
  rect: Box,
  view: { top: number; left: number },
  scroll: { top: number; left: number }
): Box {
  return {
    top: rect.top - view.top + scroll.top,
    left: rect.left - view.left + scroll.left,
    width: rect.width,
    height: rect.height
  }
}
