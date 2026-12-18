/** Word times from backends that report characters (ElevenLabs, Web Speech) or marks (Google). */

import type { Span } from './timing.ts'

/** Start offset of each word in `words.join(' ')`. */
function offsets(words: string[]): number[] {
  const out: number[] = []
  let at = 0
  for (const word of words) {
    out.push(at)
    at += word.length + 1
  }
  return out
}

/** The word that holds character `index` of `words.join(' ')`; -1 for no words. */
export function wordAtChar(words: string[], index: number): number {
  const starts = offsets(words)
  let found = starts.length ? 0 : -1
  for (let i = 0; i < starts.length; i += 1) if (starts[i] <= index) found = i
  return found
}

export type CharacterAlignment = {
  characters: string[]
  character_start_times_seconds: number[]
  character_end_times_seconds: number[]
}

/** ElevenLabs alignment to word spans, or null when it does not match the sentence text. */
export function timingsFromCharacters(
  words: string[],
  alignment: CharacterAlignment
): Span[] | null {
  const text = words.join(' ')
  const { characters, character_start_times_seconds: starts } = alignment
  const ends = alignment.character_end_times_seconds
  if (characters.join('') !== text || starts.length !== characters.length) return null
  const begin = offsets(words)
  return words.map((word, i) => {
    const last = begin[i] + Math.max(0, word.length - 1)
    return { start: starts[begin[i]], end: ends[last] }
  })
}

export type Timepoint = { markName: string; timeSeconds: number }

/** Google SSML marks named `w<index>` to word spans, or null when a word has no mark. */
export function timingsFromMarks(
  count: number,
  marks: Timepoint[],
  duration: number
): Span[] | null {
  const at = new Map(marks.map((m) => [m.markName, m.timeSeconds]))
  const starts: number[] = []
  for (let i = 0; i < count; i += 1) {
    const time = at.get(`w${i}`)
    if (time === undefined) return null
    starts.push(time)
  }
  return starts.map((start, i) => ({ start, end: starts[i + 1] ?? Math.max(start, duration) }))
}
