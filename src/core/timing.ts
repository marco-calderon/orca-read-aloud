/** Word timing estimates for backends that return audio only (Kokoro, OpenAI, Google). */

export type TimedWord = { speak: string; phonemes?: number }
export type Span = { start: number; end: number }

/** Pause weight, in phoneme units, after a word that ends with this punctuation. */
const PAUSES: [RegExp, number][] = [
  [/[.!?…]["'”’)\]]*$/, 4],
  [/[,;:—–]["'”’)\]]*$/, 2]
]

const DIGIT_PHONEMES = 6
const SPELLED_LETTER_PHONEMES = 2.5
const LETTER_PHONEMES = 0.85

/** A rough phoneme count from spelling, used when no phonemizer is at hand. */
export function estimatePhonemes(word: string): number {
  const digits = word.replace(/[^0-9]/g, '').length
  const letters = word.replace(/[^\p{L}]/gu, '')
  let count = digits * DIGIT_PHONEMES
  const acronym = letters.length > 1 && letters.length <= 5 && letters === letters.toUpperCase()
  if (acronym) {
    count += letters.length * SPELLED_LETTER_PHONEMES
  } else {
    count += letters.length * LETTER_PHONEMES
  }
  return Math.max(1, Math.round(count))
}

function pauseAfter(word: string): number {
  for (const [pattern, weight] of PAUSES) if (pattern.test(word)) return weight
  return 0
}

/** Spreads `duration` seconds over the words in proportion to their phonemes and pauses. */
export function wordTimings(words: TimedWord[], duration: number): Span[] {
  if (words.length === 0) return []
  const speech = words.map((w) => Math.max(1, w.phonemes ?? estimatePhonemes(w.speak)))
  // The pause after the last word is silence the trimmed clip does not hold.
  const pauses = words.map((w, i) => (i === words.length - 1 ? 0 : pauseAfter(w.speak)))
  const total = speech.reduce((a, b) => a + b, 0) + pauses.reduce((a, b) => a + b, 0)
  const scale = duration > 0 ? duration / total : 0
  const spans: Span[] = []
  let at = 0
  for (let i = 0; i < words.length; i += 1) {
    const start = at
    at += speech[i] * scale
    spans.push({ start, end: at })
    at += pauses[i] * scale
  }
  return spans
}

/** Index of the word at `time`: the last word that started, or -1 before the first. */
export function wordAt(spans: Span[], time: number): number {
  let lo = 0
  let hi = spans.length - 1
  let found = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (spans[mid].start <= time) {
      found = mid
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  return found
}
