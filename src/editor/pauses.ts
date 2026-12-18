import type { BlockKind, Word } from '../core/types.ts'

type Spoken = { block: number; kind: BlockKind; words: Word[] }

/** Seconds of silence after `item` before `next`, at speed 1. Kokoro and the cloud voices trim
 *  the silence around each clip, so without these the sentences run into each other. */
const PAUSE = {
  breath: 0.15,
  sentence: 0.35,
  row: 0.4,
  listItem: 0.5,
  block: 0.75,
  heading: 0.9
}

export function pauseBetween(item: Spoken, next: Spoken | null, speed: number): number {
  if (!next) return 0
  let pause: number
  if (item.kind === 'heading' || (next.block !== item.block && next.kind === 'heading')) {
    pause = PAUSE.heading
  } else if (next.block !== item.block) {
    pause = item.kind === 'listItem' && next.kind === 'listItem' ? PAUSE.listItem : PAUSE.block
  } else if (item.kind === 'table') {
    pause = PAUSE.row
  } else {
    const last = item.words.at(-1)?.speak ?? ''
    pause = /[,;:—–]["'”’)\]]*$/.test(last) ? PAUSE.breath : PAUSE.sentence
  }
  return Math.round((pause / Math.max(0.5, speed)) * 1000) / 1000
}
