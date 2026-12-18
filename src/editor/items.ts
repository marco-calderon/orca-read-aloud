import type { SpeechDoc } from '../core/document.ts'
import { sentenceText } from '../core/sentences.ts'
import type { Block, BlockKind } from '../core/types.ts'
import type { PlayItem, PlayerState, RewriteMode } from './player.ts'

export type ReadingMode = 'normal' | RewriteMode

/** Blocks the spoken mode rewrites. Code and diagrams keep their short notice. */
const SPOKEN_KINDS = new Set<BlockKind>(['heading', 'paragraph', 'listItem', 'table', 'math'])

/** A word a voice says well as written: letters, with at most a closing comma or stop. A heading
 *  of such words skips the model, which saves its wait at the start of each section. */
const PLAIN_WORD = /^[\p{L}'’-]+[,.!?]?$/u

/** How `block` is read in `mode`: rewritten by the language model, or as written (null). */
export function rewriteOf(
  block: Block,
  mode: ReadingMode,
  summaryWordLimit: number
): RewriteMode | null {
  if (mode === 'spoken') {
    if (block.kind === 'heading' && block.words.every((w) => PLAIN_WORD.test(w.speak))) return null
    return SPOKEN_KINDS.has(block.kind) ? 'spoken' : null
  }
  if (mode === 'summary') {
    return block.kind === 'paragraph' && block.words.length >= summaryWordLimit ? 'summary' : null
  }
  return null
}

/**
 * The reading order. A block read as written gives one item for each sentence. A rewritten block
 * gives one item for the whole block: the model's text has no words that match the page, so the
 * view highlights the block.
 */
export function playItems(doc: SpeechDoc, mode: ReadingMode, summaryWordLimit: number): PlayItem[] {
  return doc.blocks.flatMap((block): PlayItem[] => {
    const rewrite = rewriteOf(block, mode, summaryWordLimit)
    if (rewrite) {
      const text = block.sentences.map((s) => sentenceText(block.words, s)).join(' ')
      return [{ block: block.id, kind: block.kind, sentence: 0, text, words: block.words, rewrite }]
    }
    return block.sentences.map((s, sentence) => ({
      block: block.id,
      kind: block.kind,
      sentence,
      text: sentenceText(block.words, s),
      words: block.words.slice(s.start, s.end)
    }))
  })
}

/**
 * Where the player goes when the reading mode changes `before` into `after`: the first item of the
 * block it was on (or of the next block the new mode reads). It plays again only when it was
 * playing. A paused clip belongs to the old mode, so a pause becomes a stop at that place.
 */
export function resumeAfterSwitch(
  state: PlayerState,
  before: PlayItem[],
  after: PlayItem[]
): { index: number; play: boolean } {
  const block = state.item >= 0 ? before[state.item]?.block : undefined
  const index = block === undefined ? -1 : after.findIndex((it) => it.block >= block)
  const running = state.status === 'playing' || state.status === 'loading'
  return { index, play: running && index >= 0 }
}
