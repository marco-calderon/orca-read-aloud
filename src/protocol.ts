/** The contract between the editor view and the plugin worker. */

export type BackendId = 'kokoro' | 'webspeech' | 'elevenlabs' | 'openai' | 'google'

export type SynthInput = {
  /** One sentence. */
  text: string
  /** The sentence's words as spoken, for phoneme counts and character timestamps. */
  words: string[]
  backend: BackendId
  voice: string
  speed: number
  lang: string
}

export type SynthOutput = {
  clipId: string
  /** Number of `tts.chunk` posts that carry the audio; the view joins them in `seq` order. */
  chunks: number
  mime: string
  /** Seconds, when the backend knows it; the view reads it from the decoded audio otherwise. */
  duration: number | null
  /** Phonemes per word (Kokoro), for the timing estimate. */
  phonemes: (number | null)[] | null
  /** Real word times in seconds (ElevenLabs). */
  timings: { start: number; end: number }[] | null
  cached: boolean
}

export type ClipChunk = { clipId: string; seq: number; total: number; data: string }

/** A block for the language model: `spoken` rewrites it for listening, `summary` shortens it. */
export type RewriteInput = {
  mode: 'spoken' | 'summary'
  /** The block kind, such as `paragraph` or `table`; the prompt names it. */
  kind: string
  /** The block's text as the voice would say it in normal mode. */
  text: string
}

export type RewriteOutput = { text: string; cached: boolean }

export type StatusOutput = {
  kokoro: { ok: boolean; python: string | null; error: string | null }
}

declare module 'orca' {
  interface PluginRequests {
    'tts.synth': { input: SynthInput; output: SynthOutput }
    'tts.status': { input: Record<string, never>; output: StatusOutput }
    'llm.rewrite': { input: RewriteInput; output: RewriteOutput }
    'cache.clear': { input: Record<string, never>; output: { removed: number } }
  }
  interface PluginPanelEvents {
    'tts.chunk': ClipChunk
  }
}
