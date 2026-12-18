import {
  timingsFromCharacters,
  timingsFromMarks,
  type CharacterAlignment
} from '../src/core/align.ts'
import type { ClipMeta } from './cache.ts'

export type CloudBackend = 'elevenlabs' | 'openai' | 'google'

export type CloudRequest = {
  text: string
  words: string[]
  voice: string
  speed: number
  lang: string
  apiKey: string
  /** Empty uses the backend's default model. */
  model: string
}

export type CloudResult = { bytes: Buffer; meta: ClipMeta }

const NAMES: Record<CloudBackend, string> = {
  elevenlabs: 'ElevenLabs',
  openai: 'OpenAI',
  google: 'Google'
}

export const DEFAULT_MODELS: Record<CloudBackend, string> = {
  elevenlabs: 'eleven_multilingual_v2',
  openai: 'tts-1',
  google: ''
}

const GOOGLE_LANGUAGES: Record<string, string> = {
  'en-us': 'en-US',
  'en-gb': 'en-GB',
  'fr-fr': 'fr-FR',
  it: 'it-IT',
  ja: 'ja-JP',
  cmn: 'cmn-CN'
}

export async function synthesizeCloud(
  backend: CloudBackend,
  request: CloudRequest,
  fetchFn: typeof fetch = fetch,
  signal?: AbortSignal
): Promise<CloudResult> {
  if (!request.apiKey.trim()) {
    throw codeError(
      'invalid_params',
      `Set the ${NAMES[backend]} API key in Settings > Plugins > Read Aloud.`
    )
  }
  const model = request.model || DEFAULT_MODELS[backend]
  if (backend === 'openai') return openai(request, model, fetchFn, signal)
  if (backend === 'elevenlabs') return elevenlabs(request, model, fetchFn, signal)
  return google(request, fetchFn, signal)
}

async function openai(r: CloudRequest, model: string, fetchFn: typeof fetch, signal?: AbortSignal) {
  // tts-1 and tts-1-hd take a speed; gpt-4o-mini-tts refuses it.
  const speed = model.startsWith('tts-1') ? { speed: clamp(r.speed, 0.25, 4) } : {}
  const response = await fetchFn('https://api.openai.com/v1/audio/speech', {
    method: 'POST',
    signal,
    headers: { Authorization: `Bearer ${r.apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      voice: r.voice || 'alloy',
      input: r.text,
      response_format: 'mp3',
      ...speed
    })
  })
  await check('openai', response)
  return { bytes: Buffer.from(await response.arrayBuffer()), meta: { mime: 'audio/mpeg' } }
}

async function elevenlabs(
  r: CloudRequest,
  model: string,
  fetchFn: typeof fetch,
  signal?: AbortSignal
) {
  const voice = encodeURIComponent(r.voice || '21m00Tcm4TlvDq8ikWAM')
  const response = await fetchFn(
    `https://api.elevenlabs.io/v1/text-to-speech/${voice}/with-timestamps?output_format=mp3_44100_128`,
    {
      method: 'POST',
      signal,
      headers: { 'xi-api-key': r.apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: r.text,
        model_id: model,
        // ElevenLabs takes speeds from 0.7 to 1.2 only.
        voice_settings: { speed: clamp(r.speed, 0.7, 1.2) }
      })
    }
  )
  await check('elevenlabs', response)
  const json = (await response.json()) as { audio_base64: string; alignment?: CharacterAlignment }
  return {
    bytes: Buffer.from(json.audio_base64, 'base64'),
    meta: {
      mime: 'audio/mpeg',
      timings: json.alignment ? timingsFromCharacters(r.words, json.alignment) : null
    }
  }
}

async function google(r: CloudRequest, fetchFn: typeof fetch, signal?: AbortSignal) {
  const ssml = `<speak>${r.words.map((w, i) => `<mark name="w${i}"/>${escapeXml(w)}`).join(' ')}</speak>`
  const languageCode = GOOGLE_LANGUAGES[r.lang] ?? 'en-US'
  const response = await fetchFn(
    `https://texttospeech.googleapis.com/v1beta1/text:synthesize?key=${encodeURIComponent(r.apiKey)}`,
    {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        input: { ssml },
        voice: r.voice ? { languageCode, name: r.voice } : { languageCode },
        audioConfig: { audioEncoding: 'MP3', speakingRate: clamp(r.speed, 0.25, 4) },
        enableTimePointing: ['SSML_MARK']
      })
    }
  )
  await check('google', response)
  const json = (await response.json()) as {
    audioContent: string
    timepoints?: { markName: string; timeSeconds: number }[]
  }
  return {
    bytes: Buffer.from(json.audioContent ?? '', 'base64'),
    meta: {
      mime: 'audio/mpeg',
      // The clip length is unknown here; the view reads it from the decoded audio.
      timings: json.timepoints ? timingsFromMarks(r.words.length, json.timepoints, 0) : null
    }
  }
}

async function check(backend: CloudBackend, response: Response): Promise<void> {
  if (response.ok) return
  let detail = response.statusText
  try {
    const json = (await response.json()) as {
      error?: { message?: string } | string
      detail?: { message?: string } | string
    }
    const e = json.error ?? json.detail
    detail = (typeof e === 'string' ? e : e?.message) ?? detail
  } catch {
    // not JSON
  }
  throw codeError('action_failed', `${NAMES[backend]}: ${detail} (HTTP ${response.status})`)
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value || 1))
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function codeError(code: string, message: string): Error {
  return Object.assign(new Error(message), { code })
}
