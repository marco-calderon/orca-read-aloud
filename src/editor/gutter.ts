/** A play button: `top` places it on the block's first line; `start` and `end` are the block's
 *  row, in pixels from the top of the document. */
export type Marker = { block: number; top: number; start: number; end: number }

/** The block whose row holds `y`; for nested blocks the innermost. -1 between blocks. */
export function blockAt(markers: Marker[], y: number): number {
  let best: Marker | null = null
  for (const m of markers) {
    if (y < m.start || y >= m.end) continue
    if (!best || m.end - m.start < best.end - best.start) best = m
  }
  return best ? best.block : -1
}
