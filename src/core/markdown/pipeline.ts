import type { Root } from 'hast'
import type { Root as MdastRoot } from 'mdast'
import rehypeRaw from 'rehype-raw'
import rehypeSanitize, { defaultSchema, type Options as Schema } from 'rehype-sanitize'
import rehypeSlug from 'rehype-slug'
import remarkCjkFriendly from 'remark-cjk-friendly/parseOnly'
import remarkFrontmatter from 'remark-frontmatter'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import remarkParse from 'remark-parse'
import remarkRehype from 'remark-rehype'
import { unified } from 'unified'
import { remarkGitHubCallouts, CALLOUT_KINDS } from './callouts.ts'
import { remarkSingleDollarMath } from './dollarMath.ts'
import { remarkDocLinks, remarkGfmTagFilter, remarkLineBreaks } from './textRules.ts'

// The markdown pipeline of Orca's preview (markdown-preview-plugins.ts in Orca 1.4.314), in the
// same order. Left out: two steps that only make parsing faster (remarkSkipImpossibleGfm) or
// move a link end before non-ASCII punctuation (remarkAutolinkLiteralProseBoundary), and the
// local file link rewrite, which needs the file path that a plugin frame does not get.

/** KaTeX settings of Orca's preview: `\href` and friends stay inert, sizes are capped. */
export const KATEX_SETTINGS = {
  trust: false,
  maxSize: 20,
  maxExpand: 1000,
  strict: 'ignore'
} as const

/** Authored ids get this prefix from the sanitizer; heading slugs do not. */
export const HTML_ID_PREFIX = 'user-content-'

/** The property that carries a block mark through the sanitizer (`data-ra-block`). */
export const BLOCK_MARK = 'dataRaBlock'

const SCHEMA: Schema = {
  ...defaultSchema,
  clobberPrefix: HTML_ID_PREFIX,
  tagNames: [...(defaultSchema.tagNames ?? []), 'details', 'summary', 'kbd', 'sub', 'sup', 'ins'],
  protocols: {
    ...defaultSchema.protocols,
    href: [...(defaultSchema.protocols?.href ?? []), 'file'],
    src: [...(defaultSchema.protocols?.src ?? []), 'file', 'attachment']
  },
  attributes: {
    ...defaultSchema.attributes,
    // BLOCK_MARK is ours: it lets block marks through; the speech walker removes every one.
    '*': [...(defaultSchema.attributes?.['*'] ?? []), 'id', BLOCK_MARK],
    a: [...(defaultSchema.attributes?.a ?? []), 'href', 'title'],
    blockquote: [
      ...(defaultSchema.attributes?.blockquote ?? []),
      ['dataCallout', ...CALLOUT_KINDS]
    ],
    code: [
      ...(defaultSchema.attributes?.code ?? []),
      ['className', /^language-[\w-]+$/, 'math-inline', 'math-display']
    ],
    div: [...(defaultSchema.attributes?.div ?? []), ['className', /^language-[\w-]+$/], 'align'],
    details: [
      ...(defaultSchema.attributes?.details ?? []),
      'open',
      ['className', 'orca-details'],
      ['dataOrcaToggle', 'heading-1', 'heading-2', 'heading-3', 'heading-4', 'heading-5']
    ],
    h1: [...(defaultSchema.attributes?.h1 ?? []), 'id'],
    h2: [...(defaultSchema.attributes?.h2 ?? []), 'id'],
    h3: [...(defaultSchema.attributes?.h3 ?? []), 'id'],
    h4: [...(defaultSchema.attributes?.h4 ?? []), 'id'],
    h5: [...(defaultSchema.attributes?.h5 ?? []), 'id'],
    h6: [...(defaultSchema.attributes?.h6 ?? []), 'id'],
    img: [...(defaultSchema.attributes?.img ?? []), 'src', 'alt', 'title', 'width', 'height'],
    input: [...(defaultSchema.attributes?.input ?? []), 'type', 'checked', 'disabled'],
    pre: [...(defaultSchema.attributes?.pre ?? []), ['className', /^language-[\w-]+$/]],
    span: [...(defaultSchema.attributes?.span ?? []), ['className', /^hljs(?:-[\w-]+)?$/]],
    td: [...(defaultSchema.attributes?.td ?? []), 'align'],
    th: [...(defaultSchema.attributes?.th ?? []), 'align']
  }
}

const parser = unified()
  .use(remarkParse)
  .use(remarkGfm)
  .use(remarkCjkFriendly)
  .use(remarkGitHubCallouts)
  .use(remarkLineBreaks)
  .use(remarkGfmTagFilter)
  .use(remarkFrontmatter, ['yaml', 'toml'])
  .use(remarkMath, { singleDollarTextMath: false })
  .use(remarkSingleDollarMath)
  .use(remarkDocLinks)
  .freeze()

const toHtml = unified()
  .use(remarkRehype, { allowDangerousHtml: true })
  .use(rehypeRaw)
  .use(rehypeSanitize, SCHEMA)
  .use(rehypeSlug)
  .freeze()

/**
 * Markdown to the sanitized HTML tree of Orca's preview, before code highlighting and KaTeX.
 * `mark` runs on the markdown tree first; marks it puts in `hProperties[BLOCK_MARK]` survive.
 */
export function markdownToHast(markdown: string, mark: (tree: MdastRoot) => void): Root {
  const mdast = parser.runSync(parser.parse(markdown)) as MdastRoot
  mark(mdast)
  return toHtml.runSync(mdast) as Root
}
