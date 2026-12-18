import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cacheKey, ClipCache, type AudioKeyInput } from './cache.ts'

const base: AudioKeyInput = {
  text: 'Hello there.',
  backend: 'kokoro',
  voice: 'af_heart',
  speed: 1,
  lang: 'en-us',
  model: ''
}

test('cacheKey is a stable sha-256 hex digest', () => {
  assert.match(cacheKey('audio', base), /^[0-9a-f]{64}$/)
  assert.equal(cacheKey('audio', base), cacheKey('audio', { ...base }))
})

test('cacheKey changes with each input that changes the audio', () => {
  const keys = new Set([
    cacheKey('audio', base),
    cacheKey('audio', { ...base, text: 'Hello there!' }),
    cacheKey('audio', { ...base, backend: 'openai' }),
    cacheKey('audio', { ...base, voice: 'am_adam' }),
    cacheKey('audio', { ...base, speed: 1.25 }),
    cacheKey('audio', { ...base, lang: 'en-gb' }),
    cacheKey('audio', { ...base, model: 'tts-1' }),
    cacheKey('rewrite', base)
  ])
  assert.equal(keys.size, 8)
})

test('cacheKey ignores whitespace runs and float noise in the speed', () => {
  assert.equal(cacheKey('audio', { ...base, text: '  Hello \n there. ' }), cacheKey('audio', base))
  assert.equal(cacheKey('audio', { ...base, speed: 1.0000001 }), cacheKey('audio', base))
})

test('cacheKey keeps field boundaries apart', () => {
  assert.notEqual(
    cacheKey('audio', { ...base, text: 'a', voice: 'b c' }),
    cacheKey('audio', { ...base, text: 'a b', voice: 'c' })
  )
})

function tempCache() {
  return new ClipCache(mkdtempSync(join(tmpdir(), 'ra-cache-')))
}

test('ClipCache returns what was put, and nothing for an unknown key', () => {
  const cache = tempCache()
  assert.equal(cache.get('nope'), null)
  cache.put('k1', Buffer.from('RIFF'), { mime: 'audio/wav', duration: 1.5, phonemes: [2] })
  const hit = cache.get('k1')
  assert.ok(hit)
  assert.equal(hit.bytes.toString(), 'RIFF')
  assert.deepEqual(hit.meta, { mime: 'audio/wav', duration: 1.5, phonemes: [2] })
})

test('ClipCache.clear removes every clip and says how many', () => {
  const cache = tempCache()
  cache.put('a', Buffer.from('1'), { mime: 'audio/wav' })
  cache.put('b', Buffer.from('2'), { mime: 'audio/mpeg' })
  assert.equal(cache.clear(), 2)
  assert.equal(cache.get('a'), null)
  assert.deepEqual(readdirSync(cache.dir), [])
})

test('ClipCache.prune drops the least recently used clips over the size limit', () => {
  const cache = tempCache()
  cache.put('old', Buffer.alloc(100), { mime: 'audio/wav' })
  cache.put('new', Buffer.alloc(100), { mime: 'audio/wav' })
  const past = new Date(Date.now() - 60_000)
  utimesSync(cache.pathOf('old'), past, past)
  cache.prune(150)
  assert.equal(cache.get('old'), null)
  assert.ok(cache.get('new'))
})
