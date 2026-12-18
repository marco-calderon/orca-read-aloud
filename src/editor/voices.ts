import { wordAtChar } from '../core/align.ts'
import { wordTimings } from '../core/timing.ts'
import type { BackendId } from '../protocol.ts'
import type { ClipInbox } from './clips.ts'
import type { ClipVoice, LiveVoice, PlayItem, Voice } from './player.ts'

export type VoiceSettings = { backend: BackendId; voice: string; speed: number; lang: string }

/** Kokoro and the cloud voices: the worker makes each sentence's audio, the view plays it. */
export function workerVoice(settings: VoiceSettings, inbox: ClipInbox): ClipVoice {
  return {
    kind: 'clip',
    async prepare(item, ctx, signal) {
      const words = item.words.map((w) => w.speak)
      const out = await orca.plugin.request(
        'tts.synth',
        { text: item.text, words, ...settings },
        { signal, timeoutMs: 120_000 }
      )
      const bytes = await inbox.take(out.clipId, out.chunks)
      const buffer = await ctx.decodeAudioData(bytes)
      const timings =
        out.timings ??
        wordTimings(
          words.map((speak, i) => ({ speak, phonemes: out.phonemes?.[i] ?? undefined })),
          buffer.duration
        )
      return { buffer, timings }
    }
  }
}

const SPEECH_LANGS: Record<string, string> = {
  'en-us': 'en-US',
  'en-gb': 'en-GB',
  'fr-fr': 'fr-FR',
  it: 'it-IT',
  ja: 'ja-JP',
  cmn: 'zh-CN'
}

function systemVoices(): Promise<SpeechSynthesisVoice[]> {
  const now = speechSynthesis.getVoices()
  if (now.length) return Promise.resolve(now)
  return new Promise((resolve) => {
    const done = () => resolve(speechSynthesis.getVoices())
    speechSynthesis.addEventListener('voiceschanged', done, { once: true })
    setTimeout(done, 1500)
  })
}

/** The system voices through the browser's speech synthesis; boundary events give the words. */
/** `volume` is read at each sentence, so a change applies from the next one. */
export function webSpeechVoice(settings: VoiceSettings, volume: () => number): LiveVoice {
  const lang = SPEECH_LANGS[settings.lang] ?? 'en-US'
  const pick = async () => {
    const voices = await systemVoices()
    const wanted = settings.voice.trim().toLowerCase()
    return (
      (wanted &&
        voices.find(
          (v) => v.name.toLowerCase() === wanted || v.voiceURI.toLowerCase() === wanted
        )) ||
      voices.find((v) => v.lang === lang && v.localService) ||
      voices.find((v) => v.lang.startsWith(lang.slice(0, 2))) ||
      null
    )
  }
  return {
    kind: 'live',
    async speak(item, onWord, signal) {
      const voice = await pick()
      signal.throwIfAborted()
      const words = item.words.map((w) => w.speak)
      await new Promise<void>((resolve, reject) => {
        const utterance = new SpeechSynthesisUtterance(item.text)
        utterance.lang = lang
        if (voice) utterance.voice = voice
        utterance.rate = settings.speed
        utterance.volume = volume()
        utterance.onstart = () => onWord(0)
        utterance.onboundary = (e) => {
          if (e.name === 'word') onWord(wordAtChar(words, e.charIndex))
        }
        utterance.onend = () => resolve()
        utterance.onerror = (e) =>
          e.error === 'interrupted' || e.error === 'canceled'
            ? resolve()
            : reject(new Error(`Web Speech: ${e.error}`))
        signal.addEventListener('abort', () => speechSynthesis.cancel(), { once: true })
        speechSynthesis.speak(utterance)
      })
    },
    pause: () => speechSynthesis.pause(),
    resume: () => speechSynthesis.resume()
  }
}

const MODE_NAMES = { spoken: 'Spoken mode', summary: 'Summary mode' }

/** The language model's text for rewritten blocks, asked once for each block and kept. */
export class Rewriter {
  private texts = new Map<string, Promise<string>>()

  /** The text to speak for `item`: its own text, or the model's text when it is rewritten. */
  text(item: PlayItem): Promise<string> {
    const mode = item.rewrite
    if (!mode) return Promise.resolve(item.text)
    const key = `${mode}|${item.kind}|${item.text}`
    let text = this.texts.get(key)
    if (!text) {
      text = orca.plugin
        .request('llm.rewrite', { mode, kind: item.kind, text: item.text }, { timeoutMs: 120_000 })
        .then(
          (out) => out.text,
          (error: unknown) => {
            this.texts.delete(key)
            const message = error instanceof Error ? error.message : String(error)
            throw new Error(`${MODE_NAMES[mode]}: ${message}`)
          }
        )
      text.catch(() => undefined)
      this.texts.set(key, text)
    }
    return text
  }
}

/** Waits for `promise`, but rejects at once when `signal` aborts. */
function until<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted()
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
  })
}

/** The model's text as the item the voice reads. Its words do not match the page, so they
 *  point at no element; the view highlights the whole block instead. */
function spokenItem(item: PlayItem, text: string): PlayItem {
  const words = text.split(/\s+/).filter(Boolean)
  return { ...item, text, words: words.map((w) => ({ text: w, speak: w, el: -1 })) }
}

/** `voice`, but rewritten blocks speak the model's text. */
export function withRewrites(voice: Voice, rewriter: Rewriter): Voice {
  if (voice.kind === 'clip') {
    return {
      kind: 'clip',
      async prepare(item, ctx, signal) {
        if (!item.rewrite) return voice.prepare(item, ctx, signal)
        const text = await until(rewriter.text(item), signal)
        const clip = await voice.prepare(spokenItem(item, text), ctx, signal)
        // No word times: the block is marked as a whole, so the player sends no word changes.
        return { ...clip, timings: [] }
      }
    }
  }
  return {
    ...voice,
    async speak(item, onWord, signal) {
      if (!item.rewrite) return voice.speak(item, onWord, signal)
      const text = await until(rewriter.text(item), signal)
      return voice.speak(spokenItem(item, text), () => undefined, signal)
    },
    warm(item) {
      void rewriter.text(item).catch(() => undefined)
    }
  }
}
