import type { Sentence, Word } from './types.ts'

/** Words that end in a period but rarely end a sentence. Lowercase, without the final period. */
const ABBREVIATIONS = new Set([
  'mr',
  'mrs',
  'ms',
  'dr',
  'prof',
  'sr',
  'jr',
  'st',
  'vs',
  'e.g',
  'i.e',
  'cf',
  'approx',
  'no',
  'fig',
  'eq',
  'vol',
  'ch',
  'sec',
  'inc',
  'ltd',
  'co',
  'corp',
  'dept',
  'est',
  'jan',
  'feb',
  'mar',
  'apr',
  'jun',
  'jul',
  'aug',
  'sep',
  'sept',
  'oct',
  'nov',
  'dec',
  'mt',
  'ft',
  'al'
])

const CLOSERS = /["'”’)\]}*_`]+$/
const OPENERS = /^["'“‘([{*_`]+/

export function tokenize(text: string): string[] {
  return text.split(/\s+/).filter(Boolean)
}

/** True when the word ends a sentence by its own punctuation. */
export function endsSentence(token: string): boolean {
  const bare = token.replace(CLOSERS, '')
  if (/[!?]$/.test(bare) || /\.\.\.$|…$/.test(bare)) return true
  if (!bare.endsWith('.')) return false
  const stem = bare.slice(0, -1).replace(OPENERS, '').toLowerCase()
  if (/^\p{L}$/u.test(stem)) return false // an initial such as "J."
  return !ABBREVIATIONS.has(stem)
}

export type SplitOptions = {
  /** Cut sentences longer than this, at their last comma inside the limit when there is one. */
  maxWords?: number
}

export function splitSentences(words: Word[], options: SplitOptions = {}): Sentence[] {
  const maxWords = options.maxWords ?? 60
  const sentences: Sentence[] = []
  let start = 0
  for (let i = 0; i < words.length; i += 1) {
    const isLast = i === words.length - 1
    if (isLast || words[i].breakAfter || endsSentence(words[i].text)) {
      pushCut(sentences, words, start, i + 1, maxWords)
      start = i + 1
    }
  }
  return sentences
}

function pushCut(out: Sentence[], words: Word[], start: number, end: number, maxWords: number) {
  while (end - start > maxWords) {
    let cut = start + maxWords
    for (let i = start + maxWords - 1; i > start; i -= 1) {
      if (/[,;:]$/.test(words[i].text.replace(CLOSERS, ''))) {
        cut = i + 1
        break
      }
    }
    out.push({ start, end: cut })
    start = cut
  }
  if (end > start) out.push({ start, end })
}

export function sentenceText(words: Word[], sentence: Sentence): string {
  return words
    .slice(sentence.start, sentence.end)
    .map((w) => w.speak)
    .join(' ')
}
