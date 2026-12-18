import type { ClipChunk } from '../protocol.ts'

type Entry = { parts: string[]; got: number; total: number; done?: (bytes: ArrayBuffer) => void }

/** Joins the base64 `tts.chunk` posts of each clip. Posts can arrive before or after the answer. */
export class ClipInbox {
  private entries = new Map<string, Entry>()

  add(chunk: ClipChunk): void {
    const entry = this.entry(chunk.clipId, chunk.total)
    if (entry.parts[chunk.seq] === undefined) {
      entry.parts[chunk.seq] = chunk.data
      entry.got += 1
    }
    this.settle(chunk.clipId, entry)
  }

  /** The clip's bytes once all `total` chunks are in; rejects after `timeoutMs`. */
  take(clipId: string, total: number, timeoutMs = 15000): Promise<ArrayBuffer> {
    const entry = this.entry(clipId, total)
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.entries.delete(clipId)
        reject(new Error(`audio for ${clipId} did not arrive (${entry.got}/${total} parts)`))
      }, timeoutMs)
      entry.done = (bytes) => {
        clearTimeout(timer)
        resolve(bytes)
      }
      this.settle(clipId, entry)
    })
  }

  private entry(clipId: string, total: number): Entry {
    let entry = this.entries.get(clipId)
    if (!entry) {
      entry = { parts: new Array(total), got: 0, total }
      this.entries.set(clipId, entry)
    }
    return entry
  }

  private settle(clipId: string, entry: Entry): void {
    if (!entry.done || entry.got < entry.total) return
    this.entries.delete(clipId)
    entry.done(decodeBase64(entry.parts.join('')))
  }
}

function decodeBase64(data: string): ArrayBuffer {
  const binary = atob(data)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return bytes.buffer
}
