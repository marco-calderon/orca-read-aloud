/** One spoken token. `text` is what the view shows; `speak` is what the voice says. */
export type Word = {
  text: string
  speak: string
  /** Index of the highlight element (`data-e`) this word lights up. Several words can share one. */
  el: number
  /** The sentence ends after this word, whatever its punctuation (table rows, headings, list items). */
  breakAfter?: boolean
}

/** A sentence is the half-open word range [start, end) of its block. */
export type Sentence = { start: number; end: number }

export type BlockKind =
  | 'heading'
  | 'paragraph'
  | 'listItem'
  | 'table'
  | 'code'
  | 'mermaid'
  | 'math'

export type Block = {
  /** Block index in document order; the view marks the element with `data-b`. */
  id: number
  kind: BlockKind
  words: Word[]
  sentences: Sentence[]
}
