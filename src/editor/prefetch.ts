/** Sentences prepared ahead of the one that plays. Clips are cached on disk, so a sentence
 *  prepared and then skipped costs only Kokoro time, never a second request. */
export const PREFETCH = 5

/** The sentences to prepare when `index` plays: it and the next `ahead`, inside the document. */
export function prefetchWindow(index: number, ahead: number, length: number): number[] {
  const out: number[] = []
  for (let i = index; i <= index + ahead && i < length; i += 1) out.push(i)
  return out
}

/** Prepared sentences outside the window of `index`: a jump made them useless, and their
 *  queued requests would make the sentence the person wants wait behind them. */
export function staleClips(prepared: Iterable<number>, index: number, ahead: number): number[] {
  return [...prepared].filter((i) => i < index || i > index + ahead)
}
