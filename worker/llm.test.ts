import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  claudeArgs,
  cleanRewrite,
  findClaude,
  Limiter,
  rewritePrompt,
  rewriteText,
  runClaudeCli,
  type LlmConfig
} from './llm.ts'

type Call = { url: string; init: RequestInit }

function fakeFetch(status: number, json: unknown) {
  const calls: Call[] = []
  const fn = async (url: string | URL, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} })
    return new Response(JSON.stringify(json), { status })
  }
  return { fn: fn as typeof fetch, calls }
}

const body = (call: Call) => JSON.parse(String(call.init.body))
const header = (call: Call, name: string) => new Headers(call.init.headers).get(name)

const config = (over: Partial<LlmConfig>): LlmConfig => ({
  backend: 'anthropic',
  model: '',
  apiKey: 'secret',
  ollamaUrl: '',
  claudePath: null,
  claudeConfigDir: '',
  ...over
})

const request = { mode: 'spoken' as const, kind: 'table', text: 'Name, Size. a.txt, 3 KB.' }
const noCli = async () => {
  throw new Error('no CLI in this test')
}

test('the prompt asks for output only and wraps the block text', () => {
  const spoken = rewritePrompt(request)
  assert.match(spoken.system, /Output only/)
  assert.match(spoken.system, /natural/)
  assert.equal(spoken.prompt, 'Block type: table\n<text>\nName, Size. a.txt, 3 KB.\n</text>')
  const summary = rewritePrompt({ ...request, mode: 'summary', kind: 'paragraph' })
  assert.match(summary.system, /summar/i)
  assert.match(summary.system, /Output only/)
})

test('cleanRewrite removes preambles, fences, tags, quotes and markdown', () => {
  assert.equal(cleanRewrite('Here is the rewritten text:\n\nHello there.'), 'Hello there.')
  assert.equal(cleanRewrite('```\nHello there.\n```'), 'Hello there.')
  assert.equal(cleanRewrite('<text>\nHello there.\n</text>'), 'Hello there.')
  assert.equal(cleanRewrite('"Hello there."'), 'Hello there.')
  assert.equal(cleanRewrite('**Hello** there.\n- One.\n- Two.'), 'Hello there. One. Two.')
  // A quote inside the text stays.
  assert.equal(cleanRewrite('He said "go" twice.'), 'He said "go" twice.')
})

test('the Anthropic backend posts to the Messages API with key, model, system and low effort', async () => {
  const fake = fakeFetch(200, {
    stop_reason: 'end_turn',
    content: [{ type: 'text', text: 'The table lists a.txt, three kilobytes.' }]
  })
  const text = await rewriteText(request, config({}), { fetch: fake.fn, runClaude: noCli })
  assert.equal(text, 'The table lists a.txt, three kilobytes.')
  const call = fake.calls[0]
  assert.equal(call.url, 'https://api.anthropic.com/v1/messages')
  assert.equal(header(call, 'x-api-key'), 'secret')
  assert.equal(header(call, 'anthropic-version'), '2023-06-01')
  const sent = body(call)
  assert.equal(sent.model, 'claude-haiku-5-5')
  assert.deepEqual(sent.output_config, { effort: 'low' })
  assert.equal(sent.system, rewritePrompt(request).system)
  assert.deepEqual(sent.messages, [{ role: 'user', content: rewritePrompt(request).prompt }])
})

test('the Anthropic backend names the missing key setting and reports API errors and refusals', async () => {
  const deps = { fetch: fakeFetch(200, {}).fn, runClaude: noCli }
  await assert.rejects(rewriteText(request, config({ apiKey: '' }), deps), /Anthropic API key/)
  const denied = fakeFetch(401, { error: { message: 'invalid x-api-key' } })
  await assert.rejects(
    rewriteText(request, config({}), { fetch: denied.fn, runClaude: noCli }),
    /Anthropic: invalid x-api-key \(HTTP 401\)/
  )
  const refused = fakeFetch(200, { stop_reason: 'refusal', content: [] })
  await assert.rejects(
    rewriteText(request, config({}), { fetch: refused.fn, runClaude: noCli }),
    /declined/
  )
})

test('the Ollama backend posts to the local server with the model and no streaming', async () => {
  const fake = fakeFetch(200, { response: 'Spoken text.' })
  const text = await rewriteText(request, config({ backend: 'ollama', apiKey: '' }), {
    fetch: fake.fn,
    runClaude: noCli
  })
  assert.equal(text, 'Spoken text.')
  assert.equal(fake.calls[0].url, 'http://localhost:11434/api/generate')
  const sent = body(fake.calls[0])
  assert.equal(sent.model, 'llama3.2')
  assert.equal(sent.stream, false)
  assert.equal(sent.system, rewritePrompt(request).system)
  assert.equal(sent.prompt, rewritePrompt(request).prompt)
})

test('the Ollama backend says when the server does not answer', async () => {
  const down = (async () => {
    throw new TypeError('fetch failed')
  }) as typeof fetch
  await assert.rejects(
    rewriteText(request, config({ backend: 'ollama', ollamaUrl: 'http://box:1/' }), {
      fetch: down,
      runClaude: noCli
    }),
    /Ollama: no server at http:\/\/box:1/
  )
})

test('the Claude CLI backend runs claude with the model, the system prompt and no tools', async () => {
  let seen: { path: string; args: string[]; input: string; configDir: string } | null = null
  const runClaude = async (path: string, args: string[], input: string, configDir: string) => {
    seen = { path, args, input, configDir }
    return 'Here is the text:\nSpoken text.\n'
  }
  const text = await rewriteText(
    request,
    config({ backend: 'claude-cli', claudePath: '/bin/claude', claudeConfigDir: '/home/c' }),
    { fetch: fakeFetch(200, {}).fn, runClaude }
  )
  assert.equal(text, 'Spoken text.')
  assert.deepEqual(seen, {
    path: '/bin/claude',
    args: claudeArgs('haiku', rewritePrompt(request).system),
    input: rewritePrompt(request).prompt,
    configDir: '/home/c'
  })
  const args = claudeArgs('haiku', 'S')
  assert.deepEqual(args.slice(0, 3), ['-p', '--model', 'haiku'])
  assert.ok(args.includes('--no-session-persistence'))
  assert.deepEqual(args.slice(args.indexOf('--tools'), args.indexOf('--tools') + 2), [
    '--tools',
    ''
  ])
  assert.deepEqual(args.slice(-2), ['--system-prompt', 'S'])
})

test('the Claude CLI backend says how to fix a missing claude', async () => {
  await assert.rejects(
    rewriteText(request, config({ backend: 'claude-cli' }), {
      fetch: fakeFetch(200, {}).fn,
      runClaude: noCli
    }),
    /Claude Code CLI not found/
  )
})

test('findClaude takes the setting first, then the usual install places', () => {
  const has = (paths: string[]) => (p: string) => paths.includes(p)
  assert.equal(findClaude('/h', '/x/claude', has(['/x/claude'])), '/x/claude')
  assert.equal(findClaude('/h', '', has(['/h/.local/bin/claude'])), '/h/.local/bin/claude')
  assert.equal(findClaude('/h', '', has(['/opt/homebrew/bin/claude'])), '/opt/homebrew/bin/claude')
  assert.equal(findClaude('/h', '', has([])), null)
})

test('runClaudeCli sends the prompt on stdin, sets the config folder, and reports failures', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ra-claude-'))
  const ok = join(dir, 'ok.sh')
  writeFileSync(ok, '#!/bin/sh\nprintf "%s|%s|" "$CLAUDE_CONFIG_DIR" "$2"\ncat\n')
  chmodSync(ok, 0o755)
  assert.equal(await runClaudeCli(ok, ['-p', 'haiku'], 'in', '/cfg'), '/cfg|haiku|in')

  const bad = join(dir, 'bad.sh')
  writeFileSync(bad, '#!/bin/sh\necho "Not logged in"\nexit 1\n')
  chmodSync(bad, 0o755)
  await assert.rejects(runClaudeCli(bad, [], '', ''), /Not logged in.*Claude config folder/s)

  const slow = join(dir, 'slow.sh')
  writeFileSync(slow, '#!/bin/sh\nsleep 5\n')
  chmodSync(slow, 0o755)
  const abort = new AbortController()
  const run = runClaudeCli(slow, [], '', '', abort.signal)
  abort.abort()
  await assert.rejects(run, /abort/i)
})

test('Limiter runs at most n jobs at once, in order', async () => {
  const limiter = new Limiter(2)
  let running = 0
  let most = 0
  const order: number[] = []
  const job = (n: number) =>
    limiter.run(async () => {
      running += 1
      most = Math.max(most, running)
      await new Promise((r) => setTimeout(r, 5))
      order.push(n)
      running -= 1
      return n
    })
  assert.deepEqual(await Promise.all([1, 2, 3, 4, 5].map(job)), [1, 2, 3, 4, 5])
  assert.equal(most, 2)
  assert.deepEqual(order.slice(0, 2).sort(), [1, 2])
})
