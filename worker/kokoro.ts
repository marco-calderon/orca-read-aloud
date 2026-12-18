import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createInterface } from 'node:readline'

export type KokoroSynth = { duration: number; sampleRate: number; phonemes: (number | null)[] }

type Pending = {
  resolve: (value: Record<string, unknown>) => void
  reject: (error: Error) => void
}

/** The helper beside this module, as a file path. `URL.pathname` would keep `%20` for spaces,
 *  and Orca installs plugins under `~/Library/Application Support`. */
export function helperScript(moduleUrl: string): string {
  return fileURLToPath(new URL('./kokoro_server.py', moduleUrl))
}

const SCRIPT = helperScript(import.meta.url)

/** The Python that runs kokoro-tts: the shebang of `~/.local/bin/kokoro-tts`, unless overridden. */
export function findKokoroPython(home: string, override: string): string | null {
  if (override.trim()) return override.trim()
  const launcher = join(home, '.local', 'bin', 'kokoro-tts')
  try {
    const first = readFileSync(launcher, 'utf8').split('\n', 1)[0]
    if (first.startsWith('#!')) {
      const python = first.slice(2).trim().split(/\s+/)[0]
      if (python && existsSync(python)) return python
    }
  } catch {
    // no kokoro-tts install
  }
  return null
}

export function kokoroModelFiles(home: string) {
  const dir = join(home, '.local', 'share', 'kokoro-tts')
  return { model: join(dir, 'kokoro-v1.0.onnx'), voices: join(dir, 'voices-v1.0.bin') }
}

/** One long-running Python process that keeps the Kokoro model loaded. Requests run in order. */
export class KokoroHelper {
  private child: ChildProcessWithoutNullStreams | null = null
  private ready: Promise<void> | null = null
  private pending = new Map<number, Pending>()
  private nextId = 1
  private queue: Promise<unknown> = Promise.resolve()
  private stderr: string[] = []
  private python: string
  private home: string
  private log: (message: string) => void

  constructor(python: string, home: string, log: (message: string) => void) {
    this.python = python
    this.home = home
    this.log = log
  }

  start(): Promise<void> {
    if (this.ready) return this.ready
    const { model, voices } = kokoroModelFiles(this.home)
    if (!existsSync(model) || !existsSync(voices)) {
      return Promise.reject(new Error(`Kokoro model files not found in ${model}`))
    }
    const child = spawn(this.python, ['-u', SCRIPT, '--model', model, '--voices', voices], {
      env: { ...process.env, PYTHONUNBUFFERED: '1' },
      stdio: ['pipe', 'pipe', 'pipe']
    })
    this.child = child
    child.stderr.on('data', (data: Buffer) => {
      this.stderr.push(String(data))
      if (this.stderr.length > 20) this.stderr.shift()
    })
    this.ready = new Promise<void>((resolve, reject) => {
      const lines = createInterface({ input: child.stdout })
      lines.on('line', (line) => {
        let message: Record<string, unknown>
        try {
          message = JSON.parse(line)
        } catch {
          return
        }
        if ('ready' in message) {
          if (message.ready) resolve()
          else reject(new Error(String(message.error)))
          return
        }
        const waiter = this.pending.get(Number(message.id))
        if (!waiter) return
        this.pending.delete(Number(message.id))
        if (message.ok) waiter.resolve(message)
        else waiter.reject(new Error(String(message.error)))
      })
      child.on('error', (error) => reject(error))
      child.on('exit', (code) => {
        const detail = this.stderr.join('').trim().split('\n').slice(-3).join(' ')
        const error = new Error(`Kokoro helper stopped (exit ${code}). ${detail}`.trim())
        this.log(error.message)
        reject(error)
        for (const waiter of this.pending.values()) waiter.reject(error)
        this.pending.clear()
        this.child = null
        this.ready = null
      })
    })
    return this.ready
  }

  /** Writes a WAV of `text` to `out`. Skips the work when `signal` aborts before its turn. */
  synth(
    request: {
      text: string
      words: string[]
      voice: string
      speed: number
      lang: string
      out: string
    },
    signal?: AbortSignal
  ): Promise<KokoroSynth> {
    const run = async () => {
      signal?.throwIfAborted()
      await this.start()
      const answer = await this.send({ op: 'synth', ...request })
      return answer as unknown as KokoroSynth
    }
    const result = this.queue.then(run, run)
    this.queue = result.catch(() => undefined)
    return result
  }

  private send(request: Record<string, unknown>): Promise<Record<string, unknown>> {
    const child = this.child
    if (!child) return Promise.reject(new Error('Kokoro helper is not running'))
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      child.stdin.write(JSON.stringify({ id, ...request }) + '\n')
    })
  }

  stop(): void {
    this.child?.kill()
    this.child = null
    this.ready = null
  }
}
