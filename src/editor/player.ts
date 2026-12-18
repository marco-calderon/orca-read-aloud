import type { Span } from '../core/timing.ts'
import { wordAt } from '../core/timing.ts'
import type { BlockKind, Word } from '../core/types.ts'
import { pauseBetween } from './pauses.ts'
import { PREFETCH, prefetchWindow, staleClips } from './prefetch.ts'

/** `spoken` rewrites a block for listening; `summary` reads a summary of a long paragraph. */
export type RewriteMode = 'spoken' | 'summary'

/** One sentence in reading order, or a whole block that a language model rewrites first. */
export type PlayItem = {
  block: number
  kind: BlockKind
  sentence: number
  text: string
  words: Word[]
  /** Set when the voice reads the model's text for this block, not `text`. */
  rewrite?: RewriteMode
}

export type Clip = { buffer: AudioBuffer; timings: Span[] }

/** A backend that makes audio the view plays (Kokoro and the cloud voices). */
export type ClipVoice = {
  kind: 'clip'
  prepare(item: PlayItem, ctx: AudioContext, signal: AbortSignal): Promise<Clip>
}

/** A backend that plays by itself and reports words as it goes (Web Speech). */
export type LiveVoice = {
  kind: 'live'
  speak(item: PlayItem, onWord: (word: number) => void, signal: AbortSignal): Promise<void>
  pause(): void
  resume(): void
  /** Starts work for a coming item early (a block rewrite), so it is ready on its turn. */
  warm?(item: PlayItem): void
}

export type Voice = ClipVoice | LiveVoice

export type PlayerStatus = 'idle' | 'loading' | 'playing' | 'paused'
export type PlayerState = { status: PlayerStatus; item: number; word: number }

export class Player {
  private items: PlayItem[] = []
  private voice: Voice | null = null
  private ctx: AudioContext | null = null
  private gain: GainNode | null = null
  private volume = 1
  private speed = 1
  /** Resolves a pause between sentences that waits on a resume (live voices). */
  private resumed: (() => void) | null = null
  private generation = 0
  private clips = new Map<number, { promise: Promise<Clip>; abort: AbortController }>()
  private source: AudioBufferSourceNode | null = null
  private live: AbortController | null = null
  private frame = 0
  private state: PlayerState = { status: 'idle', item: -1, word: -1 }
  private listener: (state: PlayerState) => void
  private onError: (message: string) => void

  constructor(listener: (state: PlayerState) => void, onError: (message: string) => void) {
    this.listener = listener
    this.onError = onError
  }

  get current(): PlayerState {
    return this.state
  }

  /** New items stop the voice. With `resume` (a reading mode change), the player goes to
   *  `resume.index` and plays again from there when `resume.play` is set. */
  setItems(items: PlayItem[], resume?: { index: number; play: boolean }): void {
    this.stop()
    this.items = items
    if (!resume || resume.index < 0) return
    if (resume.play) this.play(resume.index)
    else this.emit({ item: resume.index, word: -1 })
  }

  setVoice(voice: Voice): void {
    const resumeAt = this.state.status === 'idle' ? -1 : this.state.item
    this.stop()
    this.voice = voice
    if (resumeAt >= 0) this.play(resumeAt)
  }

  /** The reading speed, which shortens or lengthens the pauses between sentences. */
  setSpeed(speed: number): void {
    this.speed = speed
  }

  setVolume(volume: number): void {
    this.volume = volume
    if (this.gain) this.gain.gain.value = volume
  }

  /** Plays from sentence `index` to the end of the document. */
  play(index: number): void {
    if (!this.voice || index < 0 || index >= this.items.length) return
    this.halt()
    this.dropStale(index)
    const generation = ++this.generation
    this.emit({ status: 'loading', item: index, word: -1 })
    void this.run(index, generation)
  }

  toggle(fallbackIndex: number): void {
    const { status, item } = this.state
    if (status === 'playing' || status === 'loading') this.pause()
    else if (status === 'paused') this.resume()
    else this.play(item >= 0 ? item : fallbackIndex)
  }

  pause(): void {
    if (this.state.status !== 'playing' && this.state.status !== 'loading') return
    if (this.voice?.kind === 'live') this.voice.pause()
    else void this.ctx?.suspend()
    this.emit({ status: 'paused' })
  }

  resume(): void {
    if (this.state.status !== 'paused') return
    if (this.voice?.kind === 'live') this.voice.resume()
    else void this.ctx?.resume()
    this.resumed?.()
    this.resumed = null
    this.emit({ status: this.source || this.live ? 'playing' : 'loading' })
  }

  stop(): void {
    this.halt()
    this.generation += 1
    for (const clip of this.clips.values()) clip.abort.abort()
    this.clips.clear()
    this.emit({ status: 'idle', word: -1 })
  }

  /** Moves by `delta` sentences, or to the start of the next or previous block. */
  step(delta: number, unit: 'sentence' | 'block'): void {
    const from = Math.max(0, this.state.item)
    let to = from + delta
    if (unit === 'block') {
      const block = this.items[from]?.block ?? 0
      if (delta > 0) {
        to = this.items.findIndex((it) => it.block > block)
      } else {
        const startOfBlock = this.items.findIndex((it) => it.block === block)
        const prevBlock = this.items[startOfBlock - 1]?.block
        to = prevBlock === undefined ? 0 : this.items.findIndex((it) => it.block === prevBlock)
      }
    }
    if (to < 0 || to >= this.items.length) return
    if (this.state.status === 'idle') {
      this.emit({ item: to, word: -1 })
      return
    }
    this.play(to)
  }

  private async run(start: number, generation: number): Promise<void> {
    const alive = () => generation === this.generation
    for (let index = start; index < this.items.length; index += 1) {
      this.emit({
        status: this.state.status === 'paused' ? 'paused' : 'loading',
        item: index,
        word: -1
      })
      try {
        if (this.voice?.kind === 'live') {
          this.prefetch(index)
          await this.speakLive(this.voice, index)
        } else if (this.voice) {
          this.prefetch(index)
          const clip = await this.clips.get(index)!.promise
          if (!alive()) return
          this.dropBefore(index)
          await this.playClip(clip, index, generation)
        }
      } catch (error) {
        if (!alive()) return
        this.onError(error instanceof Error ? error.message : String(error))
        this.stop()
        return
      }
      if (!alive()) return
      const next = this.items[index + 1] ?? null
      await this.silence(pauseBetween(this.items[index], next, this.speed))
      if (!alive()) return
    }
    this.emit({ status: 'idle', item: -1, word: -1 })
  }

  private prefetch(index: number): void {
    const voice = this.voice
    if (voice?.kind === 'live') {
      for (const i of prefetchWindow(index, PREFETCH, this.items.length))
        voice.warm?.(this.items[i])
      return
    }
    if (voice?.kind !== 'clip') return
    const ctx = this.audio()
    for (const i of prefetchWindow(index, PREFETCH, this.items.length)) {
      if (this.clips.has(i)) continue
      const abort = new AbortController()
      const promise = voice.prepare(this.items[i], ctx, abort.signal)
      promise.catch(() => undefined)
      this.clips.set(i, { promise, abort })
    }
  }

  private dropBefore(index: number): void {
    for (const key of this.clips.keys()) if (key < index) this.clips.delete(key)
  }

  /** Cancels prepared sentences a jump made useless, so their requests leave the queue. */
  private dropStale(index: number): void {
    for (const key of staleClips(this.clips.keys(), index, PREFETCH)) {
      this.clips.get(key)?.abort.abort()
      this.clips.delete(key)
    }
  }

  private playClip(clip: Clip, index: number, generation: number): Promise<void> {
    const ctx = this.audio()
    return new Promise((resolve) => {
      const source = ctx.createBufferSource()
      source.buffer = clip.buffer
      source.connect(this.gain!)
      this.source = source
      const startedAt = ctx.currentTime
      source.onended = () => {
        cancelAnimationFrame(this.frame)
        if (this.source === source) this.source = null
        resolve()
      }
      source.start()
      if (this.state.status !== 'paused') this.emit({ status: 'playing' })
      this.prefetch(index + 1)
      const tick = () => {
        if (generation !== this.generation) return
        const word = wordAt(clip.timings, ctx.currentTime - startedAt)
        if (word !== this.state.word) this.emit({ word })
        this.frame = requestAnimationFrame(tick)
      }
      tick()
    })
  }

  /** A pause between sentences. Clip voices play silence on the audio clock, so pause and stop
   *  hold it too; live voices wait on a timer, then on a resume if the person paused. */
  private silence(seconds: number): Promise<void> {
    if (seconds <= 0) return Promise.resolve()
    if (this.voice?.kind === 'live') {
      return new Promise<void>((resolve) => setTimeout(resolve, seconds * 1000)).then(() =>
        this.state.status === 'paused'
          ? new Promise<void>((resolve) => (this.resumed = resolve))
          : undefined
      )
    }
    const ctx = this.audio()
    const buffer = ctx.createBuffer(
      1,
      Math.max(1, Math.round(ctx.sampleRate * seconds)),
      ctx.sampleRate
    )
    return new Promise((resolve) => {
      const source = ctx.createBufferSource()
      source.buffer = buffer
      source.connect(this.gain!)
      source.onended = () => {
        if (this.source === source) this.source = null
        resolve()
      }
      this.source = source
      source.start()
    })
  }

  private speakLive(voice: LiveVoice, index: number): Promise<void> {
    const abort = new AbortController()
    this.live = abort
    if (this.state.status !== 'paused') this.emit({ status: 'playing' })
    return voice
      .speak(this.items[index], (word) => this.emit({ word }), abort.signal)
      .finally(() => {
        if (this.live === abort) this.live = null
      })
  }

  /** Silences what plays now without touching prepared clips. */
  private halt(): void {
    cancelAnimationFrame(this.frame)
    if (this.source) {
      this.source.onended = null
      try {
        this.source.stop()
      } catch {
        // never started
      }
      this.source = null
    }
    this.live?.abort()
    this.live = null
    this.resumed = null
    if (this.ctx?.state === 'suspended') void this.ctx.resume()
  }

  private audio(): AudioContext {
    if (!this.ctx) {
      this.ctx = new AudioContext()
      this.gain = this.ctx.createGain()
      this.gain.gain.value = this.volume
      this.gain.connect(this.ctx.destination)
    }
    return this.ctx
  }

  private emit(change: Partial<PlayerState>): void {
    this.state = { ...this.state, ...change }
    this.listener(this.state)
  }
}
