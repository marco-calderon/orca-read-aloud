import { test } from 'node:test'
import assert from 'node:assert/strict'
import { synthesizeCloud, type CloudRequest } from './cloud.ts'

type Call = { url: string; init: RequestInit }

function fakeFetch(response: { status?: number; json?: unknown; bytes?: Uint8Array<ArrayBuffer> }) {
  const calls: Call[] = []
  const fn = async (url: string | URL, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} })
    const status = response.status ?? 200
    if (response.bytes) return new Response(response.bytes, { status })
    return new Response(JSON.stringify(response.json ?? {}), { status })
  }
  return { fn: fn as typeof fetch, calls }
}

const request: CloudRequest = {
  text: 'Hi there.',
  words: ['Hi', 'there.'],
  voice: '',
  speed: 1.5,
  lang: 'en-gb',
  apiKey: 'secret',
  model: ''
}

const body = (call: Call) => JSON.parse(String(call.init.body))
const header = (call: Call, name: string) => new Headers(call.init.headers).get(name)

test('OpenAI posts the sentence to the speech endpoint with key, voice, model and speed', async () => {
  const fake = fakeFetch({ bytes: new Uint8Array([1, 2, 3]) })
  const result = await synthesizeCloud('openai', request, fake.fn)
  assert.equal(fake.calls[0].url, 'https://api.openai.com/v1/audio/speech')
  assert.equal(header(fake.calls[0], 'authorization'), 'Bearer secret')
  assert.deepEqual(body(fake.calls[0]), {
    model: 'tts-1',
    voice: 'alloy',
    input: 'Hi there.',
    response_format: 'mp3',
    speed: 1.5
  })
  assert.deepEqual([...result.bytes], [1, 2, 3])
  assert.equal(result.meta.mime, 'audio/mpeg')
})

test('OpenAI leaves out speed for models that refuse it', async () => {
  const fake = fakeFetch({ bytes: new Uint8Array([1]) })
  await synthesizeCloud('openai', { ...request, model: 'gpt-4o-mini-tts', voice: 'nova' }, fake.fn)
  assert.deepEqual(body(fake.calls[0]), {
    model: 'gpt-4o-mini-tts',
    voice: 'nova',
    input: 'Hi there.',
    response_format: 'mp3'
  })
})

test('ElevenLabs asks for timestamps and turns them into word timings', async () => {
  const text = 'Hi there.'
  const fake = fakeFetch({
    json: {
      audio_base64: Buffer.from([9, 9]).toString('base64'),
      alignment: {
        characters: [...text],
        character_start_times_seconds: [...text].map((_, i) => i / 10),
        character_end_times_seconds: [...text].map((_, i) => i / 10 + 0.1)
      }
    }
  })
  const result = await synthesizeCloud('elevenlabs', request, fake.fn)
  assert.equal(
    fake.calls[0].url,
    'https://api.elevenlabs.io/v1/text-to-speech/21m00Tcm4TlvDq8ikWAM/with-timestamps?output_format=mp3_44100_128'
  )
  assert.equal(header(fake.calls[0], 'xi-api-key'), 'secret')
  assert.deepEqual(body(fake.calls[0]), {
    text,
    model_id: 'eleven_multilingual_v2',
    voice_settings: { speed: 1.2 }
  })
  assert.deepEqual([...result.bytes], [9, 9])
  assert.equal(result.meta.timings?.length, 2)
  assert.equal(result.meta.timings?.[1].start, 0.3)
})

test('Google sends SSML with a mark per word and reads the mark times back', async () => {
  const fake = fakeFetch({
    json: {
      audioContent: Buffer.from([7]).toString('base64'),
      timepoints: [
        { markName: 'w0', timeSeconds: 0.05 },
        { markName: 'w1', timeSeconds: 0.4 }
      ]
    }
  })
  const result = await synthesizeCloud(
    'google',
    { ...request, text: 'A <b> & c', words: ['A', '<b>', '&', 'c'] },
    fake.fn
  )
  assert.equal(
    fake.calls[0].url,
    'https://texttospeech.googleapis.com/v1beta1/text:synthesize?key=secret'
  )
  const sent = body(fake.calls[0])
  assert.equal(
    sent.input.ssml,
    '<speak><mark name="w0"/>A <mark name="w1"/>&lt;b&gt; <mark name="w2"/>&amp; <mark name="w3"/>c</speak>'
  )
  assert.deepEqual(sent.voice, { languageCode: 'en-GB' })
  assert.deepEqual(sent.audioConfig, { audioEncoding: 'MP3', speakingRate: 1.5 })
  assert.deepEqual(sent.enableTimePointing, ['SSML_MARK'])
  assert.deepEqual([...result.bytes], [7])
  // Not every word got a mark back, so the view estimates instead.
  assert.equal(result.meta.timings, null)
})

test('Google sends a chosen voice name', async () => {
  const fake = fakeFetch({ json: { audioContent: '' } })
  await synthesizeCloud('google', { ...request, voice: 'en-GB-Neural2-A' }, fake.fn)
  assert.deepEqual(body(fake.calls[0]).voice, { languageCode: 'en-GB', name: 'en-GB-Neural2-A' })
})

test('a missing API key fails before any request, naming the setting', async () => {
  const fake = fakeFetch({})
  await assert.rejects(synthesizeCloud('openai', { ...request, apiKey: '' }, fake.fn), {
    message: /OpenAI API key/
  })
  assert.equal(fake.calls.length, 0)
})

test('an API error reaches the view with the service message', async () => {
  const fake = fakeFetch({
    status: 401,
    json: { error: { message: 'Incorrect API key provided' } }
  })
  await assert.rejects(synthesizeCloud('openai', request, fake.fn), {
    message: /OpenAI: Incorrect API key provided \(HTTP 401\)/
  })
})
