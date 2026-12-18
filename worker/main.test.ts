import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import activate, { cacheDir, deactivate } from './main.ts'

// The worker keeps its cache under HOME; point it at an empty folder.
const home = mkdtempSync(join(tmpdir(), 'ra-home-'))
process.env.HOME = home
const dir = cacheDir(home, process.platform, process.env.XDG_CACHE_HOME)

type Handler = (input: unknown, context: unknown) => unknown

/** The parts of Orca's worker API the plugin uses, in memory. */
function fakeOrca(initial: Record<string, unknown> = {}) {
  const settings = { ...initial }
  const listeners: ((change: { key: string }) => unknown)[] = []
  const commands = new Map<string, () => unknown>()
  const handlers = new Map<string, Handler>()
  const orca = {
    log: () => undefined,
    settings: {
      get: async (key?: string) => (key ? settings[key] : settings),
      set: async (key: string, value: unknown) => {
        settings[key] = value
        await Promise.all(listeners.map((l) => l({ key })))
      },
      onDidChange: (listener: (change: { key: string }) => unknown) => {
        listeners.push(listener)
        return { dispose: () => undefined }
      }
    },
    commands: { register: (id: string, fn: () => unknown) => commands.set(id, fn) },
    panels: {
      handle: (name: string, fn: Handler) => handlers.set(name, fn),
      post: (_event: string, _payload: unknown): void => undefined
    }
  }
  return { orca, settings, commands, handlers }
}

function seed(count: number) {
  for (let i = 0; i < count; i += 1) {
    writeFileSync(join(dir, `k${i}.audio`), 'x')
    writeFileSync(join(dir, `k${i}.json`), '{"mime":"audio/wav"}')
  }
}

test('the clear-cache command empties the cache and says how many clips went', async () => {
  const fake = fakeOrca()
  activate(fake.orca as never)
  seed(2)
  assert.equal(await fake.commands.get('clearCache')!(), 'Read Aloud: removed 2 cached clips.')
  assert.deepEqual(readdirSync(dir), [])
  deactivate()
})

test('turning on the clear-cache setting clears the cache and turns it off again', async () => {
  const fake = fakeOrca({ clearCache: false })
  activate(fake.orca as never)
  seed(3)
  await fake.orca.settings.set('clearCache', true)
  await new Promise((resolve) => setTimeout(resolve, 10))
  assert.deepEqual(readdirSync(dir), [])
  assert.equal(fake.settings.clearCache, false)
  deactivate()
})

test('the view can clear the cache too', async () => {
  const fake = fakeOrca()
  activate(fake.orca as never)
  seed(1)
  assert.deepEqual(await fake.handlers.get('cache.clear')!({}, {}), { removed: 1 })
  deactivate()
})

test('the cache folder follows the platform convention', () => {
  assert.equal(cacheDir('/h', 'darwin', undefined), '/h/Library/Caches/orca-read-aloud')
  assert.equal(cacheDir('/h', 'linux', undefined), '/h/.cache/orca-read-aloud')
  assert.equal(cacheDir('/h', 'linux', '/x'), '/x/orca-read-aloud')
})

test('a cloud sentence uses the key and model from settings, then comes from the cache', async () => {
  const fake = fakeOrca({ openaiApiKey: 'sk-test', openaiModel: 'tts-1-hd' })
  const posts: unknown[] = []
  fake.orca.panels.post = (_event: string, payload: unknown) => void posts.push(payload)
  const calls: { url: string; body: Record<string, unknown> }[] = []
  const realFetch = globalThis.fetch
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url: String(url), body: JSON.parse(String(init.body)) })
    return new Response(new Uint8Array([1, 2, 3]))
  }) as typeof fetch
  try {
    activate(fake.orca as never)
    const input = {
      text: 'Cloud voice test.',
      words: ['Cloud', 'voice', 'test.'],
      backend: 'openai',
      voice: 'nova',
      speed: 1,
      lang: 'en-us'
    }
    const context = { panel: { id: 'p1' }, signal: new AbortController().signal }
    const first = (await fake.handlers.get('tts.synth')!(input, context)) as Record<string, unknown>
    assert.equal(first.cached, false)
    assert.equal(first.mime, 'audio/mpeg')
    assert.equal(calls[0].body.model, 'tts-1-hd')
    assert.equal(calls[0].body.voice, 'nova')
    assert.equal(posts.length, 1)
    const second = (await fake.handlers.get('tts.synth')!(input, context)) as Record<
      string,
      unknown
    >
    assert.equal(second.cached, true)
    assert.equal(calls.length, 1)
  } finally {
    globalThis.fetch = realFetch
    deactivate()
  }
})

test('a cloud sentence without a key fails with a message that names the setting', async () => {
  const fake = fakeOrca({})
  activate(fake.orca as never)
  const input = { text: 'x', words: ['x'], backend: 'google', voice: '', speed: 1, lang: 'en-us' }
  await assert.rejects(
    async () =>
      fake.handlers.get('tts.synth')!(input, {
        panel: { id: 'p' },
        signal: new AbortController().signal
      }),
    { message: /Google API key/ }
  )
  deactivate()
})

test('a block rewrite uses the language model from settings, then comes from the cache', async () => {
  const fake = fakeOrca({ llm: 'anthropic', anthropicApiKey: 'sk-ant', llmModel: '' })
  const calls: Record<string, unknown>[] = []
  const realFetch = globalThis.fetch
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    calls.push(JSON.parse(String(init.body)))
    return new Response(
      JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'Short one.' }] })
    )
  }) as typeof fetch
  try {
    activate(fake.orca as never)
    const rewrite = fake.handlers.get('llm.rewrite')!
    const context = { panel: { id: 'p' }, signal: new AbortController().signal }
    const input = { mode: 'summary', kind: 'paragraph', text: 'A long paragraph.' }
    assert.deepEqual(await rewrite(input, context), { text: 'Short one.', cached: false })
    assert.equal(calls[0].model, 'claude-haiku-5-5')
    assert.deepEqual(await rewrite(input, context), { text: 'Short one.', cached: true })
    assert.equal(calls.length, 1)
    // Another mode is another rewrite.
    await rewrite({ ...input, mode: 'spoken' }, context)
    assert.equal(calls.length, 2)
  } finally {
    globalThis.fetch = realFetch
    deactivate()
  }
})
