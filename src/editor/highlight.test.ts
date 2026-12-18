import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Element, ElementContent } from 'hast'
import * as core from '@pierre/highlights'
import darkPlus from '@pierre/highlights/themes/dark-plus'
import lightPlus from '@pierre/highlights/themes/light-plus'
import { makeHighlight } from './highlight.ts'

const highlight = makeHighlight(core, { light: lightPlus, dark: darkPlus })
const text = (nodes: ElementContent[]) =>
  nodes.map((n) => (n.type === 'text' ? n.value : textOf(n as Element))).join('')
const textOf = (el: Element): string => text(el.children)

test('code is cut into orca-hl spans with both theme colors, text unchanged', () => {
  const code = 'const a = "x"\nrun(a)\n'
  const out = highlight(code, 'ts')
  assert.ok(out)
  assert.equal(text(out), code)
  const spans = out.filter((n): n is Element => n.type === 'element')
  assert.ok(spans.length > 2)
  for (const span of spans) {
    assert.deepEqual(span.properties.className, ['orca-hl'])
    assert.match(
      String(span.properties.style),
      /--orca-hl-light:#[0-9a-f]+;--orca-hl-dark:#[0-9a-f]+/i
    )
  }
})

test('plain, unknown and mermaid fences are not highlighted', () => {
  for (const lang of [undefined, 'text', 'plaintext', 'no-such-lang', 'mermaid', 'ansi'])
    assert.equal(highlight('a b\n', lang), null)
})
