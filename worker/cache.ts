import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync
} from 'node:fs'
import { join } from 'node:path'

export type AudioKeyInput = {
  text: string
  backend: string
  voice: string
  speed: number
  lang: string
  /** The cloud model, when the backend has several; empty otherwise. */
  model: string
}

/** `audio` for voice clips; `rewrite` is kept for the v1.1 spoken and summary modes. */
export type CacheKind = 'audio' | 'rewrite'

/** A hash of everything that changes the result, so a hit is always the same audio. */
export function cacheKey(kind: CacheKind, input: AudioKeyInput): string {
  const parts = [
    kind,
    input.text.replace(/\s+/g, ' ').trim(),
    input.backend,
    input.voice,
    Math.round(input.speed * 100) / 100,
    input.lang,
    input.model
  ]
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex')
}

export type ClipMeta = {
  mime: string
  duration?: number | null
  phonemes?: (number | null)[] | null
  timings?: { start: number; end: number }[] | null
}

/** Clips on disk: `<key>.audio` holds the bytes and `<key>.json` the meta. */
export class ClipCache {
  readonly dir: string

  constructor(dir: string) {
    this.dir = dir
    mkdirSync(dir, { recursive: true })
  }

  pathOf(key: string): string {
    return join(this.dir, `${key}.audio`)
  }

  get(key: string): { bytes: Buffer; meta: ClipMeta } | null {
    const audio = this.pathOf(key)
    const meta = join(this.dir, `${key}.json`)
    if (!existsSync(audio) || !existsSync(meta)) return null
    try {
      const result = { bytes: readFileSync(audio), meta: JSON.parse(readFileSync(meta, 'utf8')) }
      const now = new Date()
      utimesSync(audio, now, now)
      return result
    } catch {
      return null
    }
  }

  put(key: string, bytes: Buffer, meta: ClipMeta): void {
    const audio = this.pathOf(key)
    writeFileSync(`${audio}.part`, bytes)
    renameSync(`${audio}.part`, audio)
    writeFileSync(join(this.dir, `${key}.json`), JSON.stringify(meta))
  }

  /** Removes every clip; returns how many there were. */
  clear(): number {
    let removed = 0
    for (const name of readdirSync(this.dir)) {
      if (name.endsWith('.audio')) removed += 1
      rmSync(join(this.dir, name), { force: true, recursive: true })
    }
    return removed
  }

  /** Deletes the least recently used clips until the audio fits in `maxBytes`. */
  prune(maxBytes: number): void {
    const clips = readdirSync(this.dir)
      .filter((name) => name.endsWith('.audio'))
      .map((name) => {
        const stat = statSync(join(this.dir, name))
        return { key: name.slice(0, -'.audio'.length), size: stat.size, used: stat.mtimeMs }
      })
      .sort((a, b) => a.used - b.used)
    let total = clips.reduce((sum, c) => sum + c.size, 0)
    for (const clip of clips) {
      if (total <= maxBytes) break
      rmSync(this.pathOf(clip.key), { force: true })
      rmSync(join(this.dir, `${clip.key}.json`), { force: true })
      total -= clip.size
    }
  }
}
