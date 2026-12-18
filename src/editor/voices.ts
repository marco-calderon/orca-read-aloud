import { wordAtChar } from '../core/align.ts'
import { wordTimings } from '../core/timing.ts'
import type { BackendId } from '../protocol.ts'
import type { ClipInbox } from './clips.ts'
import type { ClipVoice, LiveVoice } from './player.ts'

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
