import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { RewriteInput } from '../src/protocol.ts'

/** The language model that rewrites blocks for the spoken and summary modes. */
export type LlmBackend = 'claude-cli' | 'anthropic' | 'ollama'

export type LlmConfig = {
  backend: LlmBackend
  /** Empty uses the backend's default model. */
  model: string
  /** Anthropic API key. */
  apiKey: string
  /** Empty uses http://localhost:11434. */
  ollamaUrl: string
  /** The `claude` executable, when found. */
  claudePath: string | null
  /** CLAUDE_CONFIG_DIR for the CLI; empty keeps the CLI's own default (~/.claude). */
  claudeConfigDir: string
}

export const DEFAULT_LLM_MODELS: Record<LlmBackend, string> = {
  'claude-cli': 'haiku',
  anthropic: 'claude-haiku-5-5',
  ollama: 'llama3.2'
}

/** Part of the cache key: a change to the prompts must not reuse old rewrites. */
export const PROMPT_VERSION = 1

const RULES =
  'Do not add facts, comments or opinions. ' +
  'Say symbols, abbreviations, units, numbers, code names and file paths the way a person says them aloud. ' +
  'Say a web address as a short name. ' +
  'Write in the language of the text. ' +
  'Output only the text to speak, as plain sentences: no markdown, no lists, no quotes around it, no notes, no preamble.'

const SYSTEM = {
  spoken:
    'You prepare text from a markdown document for a text-to-speech voice. ' +
    'Rewrite the text in <text> so that it sounds natural when a person hears it. ' +
    'Keep all of its meaning and every fact, and keep it about as long as the original. ' +
    'Turn a table row into a short sentence. ' +
    RULES,
  summary:
    'You summarize one paragraph of a document for a listener. ' +
    'Write a summary of the text in <text> that keeps its main point, in one to three short sentences ' +
    'and at most half as long as the text. ' +
    RULES
}

const KIND_LABELS: Record<string, string> = { listItem: 'list item' }

export function rewritePrompt(request: RewriteInput): { system: string; prompt: string } {
  const kind = KIND_LABELS[request.kind] ?? request.kind
  return {
    system: SYSTEM[request.mode],
    prompt: `Block type: ${kind}\n<text>\n${request.text}\n</text>`
  }
}

const PREAMBLE = /^(here is|here's|sure|okay|ok)\b[^\n]*[:.!]\s*\n/i

/** The model's text as one line of plain sentences, whatever wrapping it added. */
export function cleanRewrite(raw: string): string {
  let text = raw.trim()
  text = text.replace(PREAMBLE, '').trim()
  text = text.replace(/^```[\w-]*\s*\n?/, '').replace(/\n?```$/, '')
  text = text.replace(/<\/?text>/g, '')
  text = text
    .split('\n')
    .map((line) => line.replace(/^\s*(?:[-*+]\s+|\d+[.)]\s+|#+\s+|>\s*)/, '').trim())
    .filter(Boolean)
    .join(' ')
  text = text.replace(/(\*\*|__)(.+?)\1/g, '$2').replace(/`([^`]*)`/g, '$1')
  text = text.replace(/\s+/g, ' ').trim()
  const quoted = /^["“](.*)["”]$/.exec(text)
  if (quoted && !/["“”]/.test(quoted[1])) text = quoted[1].trim()
  return text
}

export function claudeArgs(model: string, system: string): string[] {
  return [
    '-p',
    '--model',
    model,
    '--tools',
    '',
    '--no-session-persistence',
    '--setting-sources',
    '',
    '--strict-mcp-config',
    '--system-prompt',
    system
  ]
}

/** The `claude` executable: the setting, else the usual install places. Orca's worker has a
 *  short PATH, so the search does not use it. */
export function findClaude(
  home: string,
  override: string,
  exists: (path: string) => boolean = existsSync
): string | null {
  const wanted = override.trim()
  if (wanted) return exists(wanted) ? wanted : null
  const places = [
    join(home, '.local', 'bin', 'claude'),
    join(home, '.claude', 'local', 'claude'),
    '/opt/homebrew/bin/claude',
    '/usr/local/bin/claude'
  ]
  return places.find((p) => exists(p)) ?? null
}

/** Runs the CLI once: the prompt goes on stdin, the answer comes on stdout. */
export function runClaudeCli(
  path: string,
  args: string[],
  input: string,
  configDir: string,
  signal?: AbortSignal,
  timeoutMs = 90_000
): Promise<string> {
  return new Promise((resolve, reject) => {
    const env = { ...process.env }
    if (configDir) env.CLAUDE_CONFIG_DIR = configDir
    const child = spawn(path, args, { cwd: tmpdir(), env, signal, timeout: timeoutMs })
    let out = ''
    let err = ''
    child.stdout.on('data', (d: Buffer) => (out += d.toString()))
    child.stderr.on('data', (d: Buffer) => (err += d.toString()))
    child.on('error', (error) => reject(error))
    child.on('close', (code, sig) => {
      if (code === 0) return resolve(out)
      const detail = (out + '\n' + err).trim().split('\n').slice(-3).join(' ').trim()
      const hint = /log(ged)? ?in|auth/i.test(detail)
        ? ' Run claude in a terminal to sign in, or set "Claude config folder" in Settings > Plugins > Read Aloud.'
        : ''
      reject(
        new Error(
          `Claude Code CLI failed (${sig ?? `exit ${code}`})${detail ? `: ${detail}` : ''}.${hint}`
        )
      )
    })
    child.stdin.on('error', () => undefined)
    child.stdin.end(input)
  })
}

export type LlmDeps = {
  fetch: typeof fetch
  runClaude: (
    path: string,
    args: string[],
    input: string,
    configDir: string,
    signal?: AbortSignal
  ) => Promise<string>
}

/** The block's text, rewritten for listening or summarized, as one line. */
export async function rewriteText(
  request: RewriteInput,
  config: LlmConfig,
  deps: LlmDeps,
  signal?: AbortSignal
): Promise<string> {
  const { system, prompt } = rewritePrompt(request)
  const model = config.model.trim() || DEFAULT_LLM_MODELS[config.backend]
  let raw: string
  if (config.backend === 'anthropic') {
    raw = await anthropic(config.apiKey, model, system, prompt, deps.fetch, signal)
  } else if (config.backend === 'ollama') {
    raw = await ollama(config.ollamaUrl, model, system, prompt, deps.fetch, signal)
  } else {
    if (!config.claudePath) {
      throw codeError(
        'unavailable',
        'Claude Code CLI not found. Install it, or set "Claude Code CLI path" in Settings > Plugins > Read Aloud.'
      )
    }
    raw = await deps.runClaude(
      config.claudePath,
      claudeArgs(model, system),
      prompt,
      config.claudeConfigDir,
      signal
    )
  }
  const text = cleanRewrite(raw)
  if (!text) throw codeError('action_failed', 'The language model gave no text.')
  return text
}

async function anthropic(
  apiKey: string,
  model: string,
  system: string,
  prompt: string,
  fetchFn: typeof fetch,
  signal?: AbortSignal
): Promise<string> {
  if (!apiKey.trim()) {
    throw codeError(
      'invalid_params',
      'Set the Anthropic API key in Settings > Plugins > Read Aloud.'
    )
  }
  const response = await fetchFn('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'x-api-key': apiKey.trim(),
      'anthropic-version': '2023-06-01',
      'content-type': 'application/json'
    },
    body: JSON.stringify({
      model,
      max_tokens: 4000,
      system,
      output_config: { effort: 'low' },
      messages: [{ role: 'user', content: prompt }]
    }),
    signal
  })
  const json = (await response.json().catch(() => ({}))) as {
    error?: { message?: string }
    stop_reason?: string
    content?: { type: string; text?: string }[]
  }
  if (!response.ok) {
    const detail = json.error?.message ?? response.statusText
    throw codeError('action_failed', `Anthropic: ${detail} (HTTP ${response.status})`)
  }
  if (json.stop_reason === 'refusal') {
    throw codeError('action_failed', 'Anthropic: the model declined to rewrite this block.')
  }
  return (json.content ?? [])
    .filter((b) => b.type === 'text')
    .map((b) => b.text ?? '')
    .join('')
}

async function ollama(
  url: string,
  model: string,
  system: string,
  prompt: string,
  fetchFn: typeof fetch,
  signal?: AbortSignal
): Promise<string> {
  const base = (url.trim() || 'http://localhost:11434').replace(/\/+$/, '')
  let response: Response
  try {
    response = await fetchFn(`${base}/api/generate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model, system, prompt, stream: false }),
      signal
    })
  } catch (error) {
    if (signal?.aborted) throw error
    throw codeError(
      'unavailable',
      `Ollama: no server at ${base}. Start Ollama, or set "Ollama URL".`
    )
  }
  const json = (await response.json().catch(() => ({}))) as { error?: string; response?: string }
  if (!response.ok) {
    throw codeError(
      'action_failed',
      `Ollama: ${json.error ?? response.statusText} (HTTP ${response.status})`
    )
  }
  return json.response ?? ''
}

/** Runs at most `limit` jobs at once; the rest wait in order. */
export class Limiter {
  private active = 0
  private waiting: (() => void)[] = []
  private limit: number

  constructor(limit: number) {
    this.limit = limit
  }

  async run<T>(job: () => Promise<T>): Promise<T> {
    if (this.active >= this.limit) await new Promise<void>((resolve) => this.waiting.push(resolve))
    this.active += 1
    try {
      return await job()
    } finally {
      this.active -= 1
      this.waiting.shift()?.()
    }
  }
}

function codeError(code: string, message: string): Error {
  return Object.assign(new Error(message), { code })
}
