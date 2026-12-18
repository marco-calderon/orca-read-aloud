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
      post: () => undefined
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
