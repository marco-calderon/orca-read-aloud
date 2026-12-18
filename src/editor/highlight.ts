import type { ElementContent } from 'hast'

// Code colors of Orca's preview: @pierre/highlights with the light-plus and dark-plus themes, as
// `orca-hl` spans that carry both colors (markdown.css picks one for the theme). The rules follow
// Orca's markdown-code-highlight.ts.

export type Highlight = (code: string, lang: string | undefined) => ElementContent[] | null

type Core = typeof import('@pierre/highlights/core')
type Theme = NonNullable<Parameters<Core['codeToTokens']>[1]['themes']>

const PLAIN = new Set(['', 'plain', 'plaintext', 'text', 'txt'])
const MAX_LINE = 20_000

function language(core: Core, lang: string | undefined): string | null {
  const id = lang?.trim().toLowerCase() ?? ''
  const name = id === 'ets' || id === 'arkts' ? 'typescript' : id
  // ansi tokens drop escape bytes, so their spans cannot be cut from the source.
  if (PLAIN.has(name) || name === 'ansi' || name === 'mermaid' || !core.isSupportedLanguage(name))
    return null
  return name
}

function style(html: Record<string, string> | undefined): string | undefined {
  if (!html) return undefined
  const parts: string[] = []
  if (html.color) parts.push(`--orca-hl-light:${html.color}`)
  if (html['--hls-dark']) parts.push(`--orca-hl-dark:${html['--hls-dark']}`)
  if (parts.length === 0) return undefined
  if (html['font-style']) parts.push(`font-style:${html['font-style']}`)
  if (html['font-weight']) parts.push(`font-weight:${html['font-weight']}`)
  return parts.join(';')
}

export function makeHighlight(core: Core, themes: Theme): Highlight {
  return (code, lang) => {
    const id = language(core, lang)
    if (!id || !code) return null
    try {
      const { tokens } = core.codeToTokens(code.replace(/\r(?!\n)/g, ' '), {
        lang: id as never,
        themes,
        tokenizeMaxLineLength: MAX_LINE
      })
      const out: ElementContent[] = []
      let at = 0
      tokens.forEach((line, i) => {
        if (i > 0) {
          const newline = code.startsWith('\r\n', at) ? '\r\n' : '\n'
          out.push({ type: 'text', value: newline })
          at += newline.length
        }
        for (const token of line) {
          const text = code.slice(at, at + token.content.length)
          at += text.length
          const css = style(token.htmlStyle)
          out.push(
            css
              ? {
                  type: 'element',
                  tagName: 'span',
                  properties: { className: ['orca-hl'], style: css },
                  children: [{ type: 'text', value: text }]
                }
              : { type: 'text', value: text }
          )
        }
      })
      if (at < code.length) out.push({ type: 'text', value: code.slice(at) })
      return out
    } catch {
      return null
    }
  }
}

let loading: Promise<Highlight> | null = null

/** Loads the highlighter once; it knows every language Orca's preview colors. */
export function loadHighlight(): Promise<Highlight> {
  loading ??= (async () => {
    const [core, light, dark, wasm] = await Promise.all([
      import('@pierre/highlights/core'),
      import('@pierre/highlights/themes/light-plus'),
      import('@pierre/highlights/themes/dark-plus'),
      import('@pierre/highlights/highlights.wasm')
    ])
    core.init(await WebAssembly.compile(wasm.default))
    return makeHighlight(core, { light: light.default, dark: dark.default } as Theme)
  })()
  loading.catch(() => (loading = null))
  return loading
}
