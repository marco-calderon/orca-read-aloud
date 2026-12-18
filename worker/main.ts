import type { OrcaWorkerApi } from 'orca/worker'
import { mkdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SynthInput, SynthOutput } from '../src/protocol.ts'
import { findKokoroPython, KokoroHelper } from './kokoro.ts'

/** Base64 characters per `tts.chunk` post; Orca accepts at most 256 KiB a post. */
const CHUNK_CHARS = 192 * 1024

let kokoro: KokoroHelper | null = null

export default function activate(orca: OrcaWorkerApi) {
  const home = process.env.HOME ?? ''
  const clipDir = join(tmpdir(), 'orca-read-aloud')
  mkdirSync(clipDir, { recursive: true })
  let clipCount = 0

  const helper = (): KokoroHelper => {
    if (kokoro) return kokoro
    const python = findKokoroPython(home, '')
    if (!python) throw codeError('unavailable', 'kokoro-tts is not installed')
    kokoro = new KokoroHelper(python, home, (m) => orca.log(m))
    return kokoro
  }

  orca.panels.handle('tts.status', async () => {
    const python = findKokoroPython(home, '')
    try {
      await helper().start()
      return { kokoro: { ok: true, python, error: null } }
    } catch (error) {
      return { kokoro: { ok: false, python, error: (error as Error).message } }
    }
  })

  orca.panels.handle('tts.synth', async (input: SynthInput, { panel, signal }) => {
    const clipId = `clip-${Date.now()}-${clipCount++}`
    const out = join(clipDir, `${clipId}.wav`)
    const result = await helper().synth(
      {
        text: input.text,
        words: input.words,
        voice: input.voice || 'af_heart',
        speed: input.speed || 1,
        lang: input.lang || 'en-us',
        out
      },
      signal
    )
    const chunks = postClip(orca, panel.id, clipId, readFileSync(out))
    const output: SynthOutput = {
      clipId,
      chunks,
      mime: 'audio/wav',
      duration: result.duration,
      phonemes: result.phonemes,
      timings: null,
      cached: false
    }
    return output
  })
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
