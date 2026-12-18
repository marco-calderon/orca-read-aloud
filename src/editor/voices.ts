import { wordTimings } from '../core/timing.ts'
import type { BackendId } from '../protocol.ts'
import type { ClipInbox } from './clips.ts'
import type { ClipVoice } from './player.ts'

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
