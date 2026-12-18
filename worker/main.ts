import type { OrcaWorkerApi } from 'orca/worker'
import { readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { RewriteInput, RewriteOutput, SynthInput, SynthOutput } from '../src/protocol.ts'
import { cacheKey, ClipCache, type ClipMeta } from './cache.ts'
import { DEFAULT_MODELS, synthesizeCloud, type CloudBackend } from './cloud.ts'
import { findKokoroPython, KokoroHelper } from './kokoro.ts'
import {
  DEFAULT_LLM_MODELS,
  findClaude,
  Limiter,
  PROMPT_VERSION,
  rewriteText,
  runClaudeCli,
  type LlmBackend,
  type LlmConfig
} from './llm.ts'

/** Base64 characters per `tts.chunk` post; Orca accepts at most 256 KiB a post. */
const CHUNK_CHARS = 192 * 1024
const CACHE_LIMIT_BYTES = 500 * 1024 * 1024
/** Rewrites that run at once; the view asks for several blocks ahead. */
const LLM_CONCURRENCY = 3

let kokoro: KokoroHelper | null = null

export function cacheDir(home: string, platform: string, xdg: string | undefined): string {
  if (platform === 'darwin') return join(home, 'Library', 'Caches', 'orca-read-aloud')
  return join(xdg || join(home, '.cache'), 'orca-read-aloud')
}

export default function activate(orca: OrcaWorkerApi) {
  const home = process.env.HOME ?? ''
  const cache = new ClipCache(cacheDir(home, process.platform, process.env.XDG_CACHE_HOME))
  cache.prune(CACHE_LIMIT_BYTES)
  let kokoroPython: string | null = null

  const setting = async <T>(key: string, fallback: T): Promise<T> => {
    const value = await orca.settings.get(key)
    return value === undefined || value === null ? fallback : (value as T)
  }

  const helper = async (): Promise<KokoroHelper> => {
    const python = findKokoroPython(home, await setting('pythonPath', ''))
    if (!python) {
      throw codeError(
        'unavailable',
        'Kokoro is not installed: no ~/.local/bin/kokoro-tts. Install kokoro-tts or set "Python for Kokoro".'
      )
    }
    if (kokoro && kokoroPython !== python) {
      kokoro.stop()
      kokoro = null
    }
    kokoroPython = python
    kokoro ??= new KokoroHelper(python, home, (m) => orca.log(m))
    return kokoro
  }

  const clearCache = () => {
    const removed = cache.clear()
    orca.log(`cleared ${removed} cached clips`)
    return removed
  }

  orca.settings.onDidChange(async ({ key }) => {
    if (key === 'clearCache' && (await orca.settings.get('clearCache')) === true) {
      clearCache()
      await orca.settings.set('clearCache', false)
    }
    if (key === 'pythonPath') {
      kokoro?.stop()
      kokoro = null
    }
  })

  orca.commands.register('clearCache', () => {
    const removed = clearCache()
    return `Read Aloud: removed ${removed} cached ${removed === 1 ? 'clip' : 'clips'}.`
  })

  orca.panels.handle('cache.clear', () => ({ removed: clearCache() }))

  orca.panels.handle('tts.status', async () => {
    try {
      const h = await helper()
      await h.start()
      return { kokoro: { ok: true, python: kokoroPython, error: null } }
    } catch (error) {
      return { kokoro: { ok: false, python: kokoroPython, error: (error as Error).message } }
    }
  })

  /** The cloud model in use, part of the cache key since it changes the audio. */
  const modelFor = async (backend: string): Promise<string> => {
    if (backend === 'openai') return setting('openaiModel', DEFAULT_MODELS.openai)
    if (backend === 'elevenlabs') return setting('elevenlabsModel', DEFAULT_MODELS.elevenlabs)
    return ''
  }

  orca.panels.handle('tts.synth', async (input: SynthInput, { panel, signal }) => {
    const model = await modelFor(input.backend)
    const key = cacheKey('audio', {
      text: input.text,
      backend: input.backend,
      voice: input.voice,
      speed: input.speed,
      lang: input.lang,
      model
    })
    let hit = cache.get(key)
    const cached = hit !== null
    if (!hit) {
      hit = await synthesize(input, model, cache.pathOf(key) + '.wav', signal)
      cache.put(key, hit.bytes, hit.meta)
    }
    const output: SynthOutput = {
      clipId: `${key.slice(0, 16)}-${Date.now().toString(36)}`,
      chunks: 0,
      mime: hit.meta.mime,
      duration: hit.meta.duration ?? null,
      phonemes: hit.meta.phonemes ?? null,
      timings: hit.meta.timings ?? null,
      cached
    }
    output.chunks = postClip(orca, panel.id, output.clipId, hit.bytes)
    return output
  })

  const llmLimiter = new Limiter(LLM_CONCURRENCY)
  /** Rewrites in progress, so two requests for one block share one model call. */
  const rewriting = new Map<string, Promise<string>>()

  const llmConfig = async (): Promise<LlmConfig> => {
    const backend = await setting<LlmBackend>('llm', 'claude-cli')
    return {
      backend,
      model: (await setting('llmModel', '')).trim() || DEFAULT_LLM_MODELS[backend],
      apiKey: await setting('anthropicApiKey', ''),
      ollamaUrl: await setting('ollamaUrl', ''),
      claudePath:
        backend === 'claude-cli' ? findClaude(home, await setting('claudePath', '')) : null,
      claudeConfigDir:
        (await setting('claudeConfigDir', '')).trim() || process.env.CLAUDE_CONFIG_DIR || ''
    }
  }

  orca.panels.handle('llm.rewrite', async (input: RewriteInput): Promise<RewriteOutput> => {
    const config = await llmConfig()
    const key = cacheKey('rewrite', {
      text: `${input.mode}|${input.kind}|${input.text}`,
      backend: config.backend,
      voice: `prompt-v${PROMPT_VERSION}`,
      speed: 1,
      lang: '',
      model: config.model
    })
    const hit = cache.get(key)
    if (hit) return { text: hit.bytes.toString('utf8'), cached: true }
    let job = rewriting.get(key)
    if (!job) {
      // Not tied to one view's signal: the result goes to the cache for the next request.
      job = llmLimiter
        .run(() => rewriteText(input, config, { fetch, runClaude: runClaudeCli }))
        .then((text) => {
          cache.put(key, Buffer.from(text, 'utf8'), { mime: 'text/plain' })
          return text
        })
        .finally(() => rewriting.delete(key))
      rewriting.set(key, job)
    }
    return { text: await job, cached: false }
  })

  async function synthesize(
    input: SynthInput,
    model: string,
    scratch: string,
    signal: AbortSignal
  ): Promise<{ bytes: Buffer; meta: ClipMeta }> {
    if (
      input.backend === 'openai' ||
      input.backend === 'elevenlabs' ||
      input.backend === 'google'
    ) {
      const backend: CloudBackend = input.backend
      const apiKey = await setting(`${backend}ApiKey`, '')
      return synthesizeCloud(backend, { ...input, apiKey, model }, fetch, signal)
    }
    if (input.backend !== 'kokoro') {
      throw codeError('invalid_params', `The ${input.backend} voice plays in the view, not here.`)
    }
    const result = await (
      await helper()
    ).synth(
      {
        text: input.text,
        words: input.words,
        voice: input.voice || 'af_heart',
        speed: input.speed || 1,
        lang: input.lang || 'en-us',
        out: scratch
      },
      signal
    )
    const bytes = readFileSync(scratch)
    rmSync(scratch, { force: true })
    return {
      bytes,
      meta: { mime: 'audio/wav', duration: result.duration, phonemes: result.phonemes }
    }
  }
}

export function deactivate() {
  kokoro?.stop()
  kokoro = null
}

function postClip(orca: OrcaWorkerApi, panel: string, clipId: string, bytes: Buffer): number {
  const data = bytes.toString('base64')
  const total = Math.max(1, Math.ceil(data.length / CHUNK_CHARS))
  for (let seq = 0; seq < total; seq += 1) {
    const slice = data.slice(seq * CHUNK_CHARS, (seq + 1) * CHUNK_CHARS)
    orca.panels.post('tts.chunk', { clipId, seq, total, data: slice }, { panel })
  }
  return total
}

function codeError(code: string, message: string): Error {
  return Object.assign(new Error(message), { code })
}
