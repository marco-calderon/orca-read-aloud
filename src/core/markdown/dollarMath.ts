// Orca's rule for inline `$…$` math, which keeps prices and shell variables as text. Adapted from
// Orca (src/shared/markdown/chat-markdown-math.ts and markdown-math-rules.ts), MIT License,
// Copyright (c) 2026 Lovecast Inc. Only the single-dollar text construct is kept; remark-math
// (with `singleDollarTextMath: false`) still reads `$$`.
import type { Code, Construct, State, TokenizeContext, Tokenizer } from 'micromark-util-types'
import type { Processor } from 'unified'

/** Whitespace around TeX delimiters; the end of the text counts too. */
const isSpace = (char: string | undefined): boolean =>
  char === undefined || /^[ \t\r\n]$/.test(char)
const isDigit = (code: number): boolean => code >= 48 && code <= 57
const isAsciiLetter = (code: number): boolean => (code | 32) >= 97 && (code | 32) <= 122

/** True once a `$` body starts with an amount and then has a run of 3+ letters outside TeX
 *  commands and brace groups (`$5 for`): such a body is a price, never math. */
function priceWordScanner(): (char: string) => boolean {
  let lead: 'start' | 'number' | 'amount' | 'notAmount' = 'start'
  let braces = 0
  let command: 'none' | 'escape' | 'name' = 'none'
  let letters = 0
  return (char) => {
    const code = char.charCodeAt(0)
    if (lead !== 'amount') {
      if (lead === 'start') lead = isDigit(code) ? 'number' : 'notAmount'
      else if (lead === 'number' && !isDigit(code) && char !== '.' && char !== ',')
        lead = isSpace(char) || '!):;?'.includes(char) ? 'amount' : 'notAmount'
      return false
    }
    if (command === 'escape') {
      command = isAsciiLetter(code) ? 'name' : 'none'
      return false
    }
    if (command === 'name') {
      if (isAsciiLetter(code)) return false
      command = 'none'
    }
    if (char === '\\') command = 'escape'
    else if (char === '{') braces++
    else if (char === '}' && braces > 0) braces--
    else if (braces === 0 && (isAsciiLetter(code) || (code > 127 && /\p{L}/u.test(char)))) {
      letters++
      return letters >= 3
    }
    letters = 0
    return false
  }
}

/** Ends on a term with its brackets nested; a bare `%` (a TeX comment) never does. */
function isFinishedExpression(body: string): boolean {
  if (!/[\p{L}\p{M}\p{N}\p{Pe}!%|°…∞.]$/u.test(body) || body.replace(/\\[\s\S]/g, '').includes('%'))
    return false
  let depth = 0
  for (const [bracket] of body.matchAll(/[\p{Ps}\p{Pe}]/gu)) {
    depth += /\p{Ps}/u.test(bracket) ? 1 : -1
    if (depth < 0) return false
  }
  return depth === 0
}

/** A number then a space or `!):;?` is a price when a bare word follows, or when a TeX-free body
 *  is no finished expression (`5 (`, `15 /`). */
function isDollarAmount(body: string): boolean {
  if (!/^[0-9][0-9.,]*[ \t\r\n!):;?]/.test(body)) return false
  const hasWord = priceWordScanner()
  for (const char of body) if (hasWord(char)) return true
  return !/\\[a-zA-Z]|[\^_]/.test(body) && !isFinishedExpression(body)
}

const lineEnding = (code: Code): boolean => code !== null && code < -2
const charOf = (code: Code): string | undefined =>
  code === null ? undefined : code < 0 ? ' ' : String.fromCharCode(code)

// remark-math's own token names, so remark-math builds the inlineMath node.
const MATH = 'mathText' as never
const MARKER = 'mathTextSequence' as never
const DATA = 'mathTextData' as never
const LINE_ENDING = 'lineEnding' as never

const tokenize: Tokenizer = function (this: TokenizeContext, effects, ok, nok) {
  const self = this
  let body = ''
  let escaped = false
  let closePrevious: string | undefined
  const isPrice = priceWordScanner()
  return start

  function start(code: Code): State | undefined {
    effects.enter(MATH)
    effects.enter(MARKER)
    effects.consume(code)
    return opening
  }
  function opening(code: Code): State | undefined {
    // `$$` belongs to remark-math; a `$` before a space never opens.
    if (code === 36 || isSpace(charOf(code))) return nok(code)
    effects.exit(MARKER)
    return between(code)
  }
  function between(code: Code): State | undefined {
    if (code === null) return nok(code)
    if (lineEnding(code)) {
      if (add(code)) return nok(code)
      effects.enter(LINE_ENDING)
      effects.consume(code)
      effects.exit(LINE_ENDING)
      return between
    }
    if (code === 36) {
      closePrevious = charOf(self.previous)
      effects.enter(MARKER)
      effects.consume(code)
      return close
    }
    return dataStart(code)
  }
  function close(code: Code): State | undefined {
    // A closer after a space or before a digit is no closer (`$5 + tax $`, `$3$4`).
    const next = charOf(code)
    if (isSpace(closePrevious) || (next !== undefined && next >= '0' && next <= '9'))
      return nok(code)
    if (isDollarAmount(body)) return nok(code)
    effects.exit(MARKER)
    effects.exit(MATH)
    return ok(code)
  }
  function dataStart(code: Code): State | undefined {
    effects.enter(DATA)
    escaped = false
    return data(code)
  }
  function data(code: Code): State | undefined {
    if (code === null || lineEnding(code) || (!escaped && code === 36)) {
      effects.exit(DATA)
      return between(code)
    }
    if (code === 96 || add(code)) return nok(code)
    effects.consume(code)
    escaped = !escaped && code === 92
    return data
  }
  /** Adds a character to the body; true once the body is a price with a bare word. */
  function add(code: number): boolean {
    const char = lineEnding(code) ? '\n' : code < 0 ? ' ' : String.fromCharCode(code)
    body += char
    return isPrice(char)
  }
}

const dollarMath: Construct = {
  name: 'orcaDollarMath',
  tokenize,
  previous(this: TokenizeContext, code: Code) {
    return code !== 36 || this.events.at(-1)?.[1].type === 'characterEscape'
  }
}

/** Orca's `$…$` rule; use after `remark-math` with `singleDollarTextMath: false`. */
export function remarkSingleDollarMath(this: Processor): void {
  const data = this.data() as { micromarkExtensions?: unknown[] }
  ;(data.micromarkExtensions ??= []).push({ text: { 36: dollarMath } })
}
