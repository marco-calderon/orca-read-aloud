import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Element, ElementContent, Root, RootContent } from 'hast'
import { buildDocument, type DocOptions } from './document.ts'
import { sentenceText } from './sentences.ts'

// Constructs that Orca's markdown preview supports: each one must show as in the preview, read
// as the spoken rules say, and keep every word on a `data-e` element of the tree.

function read(markdown: string, options?: DocOptions) {
  return buildDocument(markdown, options).blocks.map((b) => ({
    kind: b.kind,
    sentences: b.sentences.map((s) => sentenceText(b.words, s))
  }))
}

function elements(tree: Root | Element): Element[] {
  const out: Element[] = []
  const walk = (node: Root | Element) => {
    for (const child of node.children as (RootContent | ElementContent)[]) {
      if (child.type !== 'element') continue
      out.push(child)
      walk(child)
    }
  }
  walk(tree)
  return out
}

function find(tree: Root, test: (el: Element) => boolean): Element | undefined {
  return elements(tree).find(test)
}

function textOf(node: Element | ElementContent): string {
  if (node.type === 'text') return node.value
  if (node.type === 'element') return node.children.map(textOf).join('')
  return ''
}

const classes = (el: Element): string[] => {
  const value = el.properties.className
  if (Array.isArray(value)) return value.map(String)
  return typeof value === 'string' ? (value as string).split(' ') : []
}

/** Every word lights an element of the tree; every block is marked once, in order. */
function assertMarks(markdown: string, options?: DocOptions) {
  const doc = buildDocument(markdown, options)
  const all = elements(doc.tree)
  const ids = new Set(
    all.filter((e) => e.properties.dataE !== undefined).map((e) => e.properties.dataE)
  )
  for (const block of doc.blocks) {
    for (const word of block.words) assert.ok(ids.has(word.el), `word ${word.text} el ${word.el}`)
  }
  assert.deepEqual(
    all.filter((e) => e.properties.dataB !== undefined).map((e) => e.properties.dataB),
    doc.blocks.map((b) => b.id)
  )
  assert.ok(!JSON.stringify(doc.tree).includes('dataRaBlock'), 'no block mark is left')
  return doc
}

test('a GitHub alert is a callout: its label is read first, then its text', () => {
  assert.deepEqual(read('> [!NOTE]\n> Be careful here.\n'), [
    { kind: 'paragraph', sentences: ['Note.', 'Be careful here.'] }
  ])
  const doc = assertMarks('> [!WARNING]\n> Hot.\n')
  const callout = find(doc.tree, (e) => e.properties.dataCallout === 'warning')
  assert.ok(callout, 'callout element')
  assert.equal(callout.tagName, 'div')
  assert.equal(callout.properties.role, 'note')
  const title = find(callout as unknown as Root, (e) => classes(e).includes('ra-callout-title'))
  assert.ok(title)
  assert.equal(textOf(title), 'Warning')
  assert.equal(title.properties.dataE, doc.blocks[0].words[0].el)
})

test('an alert marker that shares its line stays a quote', () => {
  assert.deepEqual(read('> [!NOTE] aside\n'), [{ kind: 'paragraph', sentences: ['[!NOTE] aside'] }])
  const doc = buildDocument('> [!NOTE] aside\n')
  assert.ok(find(doc.tree, (e) => e.tagName === 'blockquote'))
})

test('front matter shows in a box and is not read; YAML and TOML', () => {
  for (const md of ['---\ntitle: X\n---\n# Hello\n', '+++\ntitle = "X"\n+++\n# Hello\n']) {
    const doc = assertMarks(md)
    assert.deepEqual(
      doc.blocks.map((b) => b.kind),
      ['heading']
    )
    const box = doc.tree.children[0] as Element
    assert.ok(classes(box).includes('ra-front-matter'))
    assert.match(textOf(box), /title/)
    assert.equal(box.properties.dataB, undefined)
  }
})

test('inline HTML shows and its text is read with the paragraph', () => {
  const doc = assertMarks('Press <kbd>Ctrl</kbd> and H<sub>2</sub>O now.\n')
  assert.deepEqual(read('Press <kbd>Ctrl</kbd> and H<sub>2</sub>O now.\n'), [
    { kind: 'paragraph', sentences: ['Press Ctrl and H2O now.'] }
  ])
  assert.ok(find(doc.tree, (e) => e.tagName === 'kbd'))
  assert.ok(find(doc.tree, (e) => e.tagName === 'sub'))
})

test('HTML is sanitized as in the preview: no scripts, handlers or javascript links', () => {
  const doc = buildDocument(
    '<p onclick="x()">Hi</p>\n\n<a href="javascript:alert(1)">bad</a> <img src="x.png" onerror="y()">\n'
  )
  const json = JSON.stringify(doc.tree)
  assert.ok(!json.includes('onclick') && !json.includes('onerror') && !json.includes('javascript:'))
  const tagged = buildDocument('<script>alert(1)</script>\n\nText <style>p{}</style>\n')
  assert.ok(!find(tagged.tree, (e) => e.tagName === 'script' || e.tagName === 'style'))
})

test('a details block shows; its markdown paragraphs are read', () => {
  const md = '<details>\n<summary>More</summary>\n\nHidden text.\n\n</details>\n'
  const doc = assertMarks(md)
  assert.ok(find(doc.tree, (e) => e.tagName === 'details'))
  assert.ok(find(doc.tree, (e) => e.tagName === 'summary'))
  assert.deepEqual(read(md), [{ kind: 'paragraph', sentences: ['Hidden text.'] }])
})

test('headings get the slug ids of the preview', () => {
  const doc = buildDocument('# Hello World\n\n## Hello World\n\n<h3 id="mine">Own</h3>\n')
  const ids = elements(doc.tree)
    .filter((e) => /^h\d$/.test(e.tagName))
    .map((e) => e.properties.id)
  assert.deepEqual(ids, ['hello-world', 'hello-world-1', 'user-content-mine'])
})

test('a single dollar keeps prices as text; math still works', () => {
  assert.deepEqual(read('It costs $5 and $10 today.\n'), [
    { kind: 'paragraph', sentences: ['It costs $5 and $10 today.'] }
  ])
  assert.deepEqual(read('Set $HOME and $PATH first.\n'), [
    { kind: 'paragraph', sentences: ['Set $HOME and $PATH first.'] }
  ])
  assert.deepEqual(read('So $x^2$ and $$y_1$$ hold.\n'), [
    { kind: 'paragraph', sentences: ['So x^2 and y_1 hold.'] }
  ])
  const doc = assertMarks('So $x^2$ holds.\n')
  assert.ok(JSON.stringify(doc.tree).includes('katex'))
})

test('KaTeX uses the preview settings: \\href stays inert', () => {
  const doc = buildDocument('$$\n\\href{https://x.dev}{x}\n$$\n')
  assert.ok(!find(doc.tree, (e) => e.tagName === 'a'))
})

test('a document link reads its label and is drawn as a link', () => {
  assert.deepEqual(read('See [[Setup Guide|the guide]] and [[Notes]].\n'), [
    { kind: 'paragraph', sentences: ['See the guide and Notes.'] }
  ])
  const doc = assertMarks('See [[Setup Guide|the guide]].\n')
  const link = find(doc.tree, (e) => e.tagName === 'a')
  assert.ok(link)
  assert.equal(link.properties.href, '#orca-doc-link=Setup%20Guide')
  assert.ok(classes(link).includes('markdown-doc-link'))
})

test('footnotes: the reference is not read, the note is; the section label is hidden text', () => {
  const md = 'Text[^1] here.\n\n[^1]: The note.\n'
  const doc = assertMarks(md)
  const blocks = read(md)
  assert.deepEqual(blocks[0], { kind: 'paragraph', sentences: ['Text here.'] })
  assert.equal(blocks.length, 2)
  assert.match(blocks[1].sentences.join(' '), /^The note\./)
  const label = find(doc.tree, (e) => e.tagName === 'h2')
  assert.ok(label && classes(label).includes('sr-only'))
  assert.ok(find(doc.tree, (e) => e.tagName === 'a' && 'dataFootnoteRef' in e.properties))
})

test('task list items read their text and keep their checkboxes', () => {
  const md = '- [x] done thing\n- [ ] open thing\n'
  assert.deepEqual(read(md), [
    { kind: 'listItem', sentences: ['done thing'] },
    { kind: 'listItem', sentences: ['open thing'] }
  ])
  const doc = assertMarks(md)
  const boxes = elements(doc.tree).filter((e) => e.tagName === 'input')
  assert.deepEqual(
    boxes.map((b) => Boolean(b.properties.checked)),
    [true, false]
  )
})

test('CJK emphasis next to punctuation parses as in the preview', () => {
  const doc = buildDocument('**中文。**中文\n')
  assert.ok(find(doc.tree, (e) => e.tagName === 'strong'))
})

test('a highlighted code block keeps its pre, block and element marks', () => {
  const highlight = (code: string): ElementContent[] => [
    {
      type: 'element',
      tagName: 'span',
      properties: { className: ['orca-hl'], style: '--orca-hl-light:#00f' },
      children: [{ type: 'text', value: code }]
    }
  ]
  const doc = assertMarks('```ts\nconst a = 1\n```\n', { highlight })
  const pre = find(doc.tree, (e) => e.tagName === 'pre')!
  assert.equal(pre.properties.dataB, 0)
  assert.equal(pre.properties.dataE, doc.blocks[0].words[0].el)
  const code = pre.children[0] as Element
  assert.equal(code.tagName, 'code')
  assert.deepEqual(code.properties.className, ['language-ts'])
  const span = code.children[0] as Element
  assert.deepEqual(span.properties.className, ['orca-hl'])
  const read = assertMarks('```ts\nconst a = 1\n```\n', { highlight, readCode: true })
  assert.deepEqual(
    read.blocks[0].words.map((w) => w.speak),
    ['const', 'a', '=', '1']
  )
})

test('a rich document keeps every word on an element and every block marked', () => {
  assertMarks(
    [
      '---',
      'title: Rich',
      '---',
      '# Rich [[Doc]]',
      '',
      '> [!TIP]',
      '> Use **bold** and <kbd>K</kbd>.',
      '',
      '| a | b |',
      '|---|---|',
      '| $x$ | ![cat](c.png) |',
      '',
      '- [x] task[^n]',
      '',
      '```mermaid',
      'graph TD',
      '```',
      '',
      '$$',
      'E=mc^2',
      '$$',
      '',
      '[^n]: Note text.',
      ''
    ].join('\n')
  )
})
