import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Element, Root } from 'hast'
import { buildDocument, type DocOptions } from './document.ts'
import { sentenceText } from './sentences.ts'

function read(markdown: string, options?: DocOptions) {
  const doc = buildDocument(markdown, options)
  return doc.blocks.map((b) => ({
    kind: b.kind,
    sentences: b.sentences.map((s) => sentenceText(b.words, s))
  }))
}

function collect(tree: Root, attr: string): string[] {
  const out: string[] = []
  const walk = (node: Root | Element) => {
    for (const child of node.children) {
      if (child.type !== 'element') continue
      const value = child.properties?.[attr]
      if (value !== undefined) out.push(String(value))
      walk(child)
    }
  }
  walk(tree)
  return out
}

test('headings, paragraphs and list items are blocks in document order', () => {
  assert.deepEqual(read('# Title\n\nFirst one. Second one.\n\n- apple\n- pear\n'), [
    { kind: 'heading', sentences: ['Title'] },
    { kind: 'paragraph', sentences: ['First one.', 'Second one.'] },
    { kind: 'listItem', sentences: ['apple'] },
    { kind: 'listItem', sentences: ['pear'] }
  ])
})

test('a nested list item is its own block after its parent', () => {
  assert.deepEqual(read('1. outer\n   - inner\n2. last\n'), [
    { kind: 'listItem', sentences: ['outer'] },
    { kind: 'listItem', sentences: ['inner'] },
    { kind: 'listItem', sentences: ['last'] }
  ])
})

test('blockquote paragraphs are blocks', () => {
  assert.deepEqual(read('> Quoted text.\n>\n> More.\n'), [
    { kind: 'paragraph', sentences: ['Quoted text.'] },
    { kind: 'paragraph', sentences: ['More.'] }
  ])
})

test('a table is one block read row by row, cells separated by a pause', () => {
  assert.deepEqual(read('| Name | Age |\n| --- | --- |\n| Ada | 36 |\n| Alan | 41 |\n'), [
    { kind: 'table', sentences: ['Name, Age', 'Ada, 36', 'Alan, 41'] }
  ])
})

test('a code block says its line count and is skipped', () => {
  assert.deepEqual(read('```js\nconst a = 1\nconst b = 2\nrun(a, b)\n```\n'), [
    { kind: 'code', sentences: ['Code block, 3 lines.'] }
  ])
  assert.deepEqual(read('```\none\n```\n'), [{ kind: 'code', sentences: ['Code block, 1 line.'] }])
})

test('readCode reads a code block line by line', () => {
  assert.deepEqual(read('```\nconst a = 1\nrun(a)\n```\n', { readCode: true }), [
    { kind: 'code', sentences: ['const a = 1', 'run(a)'] }
  ])
})

test('a mermaid block is a diagram block that says its line count', () => {
  const doc = buildDocument('```mermaid\ngraph TD\n  A --> B\n```\n')
  assert.deepEqual(
    doc.blocks.map((b) => [b.kind, b.sentences.map((s) => sentenceText(b.words, s))]),
    [['mermaid', ['Code block, 2 lines.']]]
  )
  assert.ok(JSON.stringify(doc.tree).includes('graph TD'))
})

test('display math is a block that says Equation', () => {
  assert.deepEqual(read('$$\nE = mc^2\n$$\n'), [{ kind: 'math', sentences: ['Equation.'] }])
})

test('inline math is read from its source', () => {
  assert.deepEqual(read('Energy is $E = mc^2$ here.\n'), [
    { kind: 'paragraph', sentences: ['Energy is E = mc^2 here.'] }
  ])
})

test('images read their alt text, or Image without one', () => {
  assert.deepEqual(read('See ![a red cat](cat.png) and ![](dog.png).\n'), [
    { kind: 'paragraph', sentences: ['See a red cat and Image.'] }
  ])
})

test('links read their text; a bare address reads as link', () => {
  assert.deepEqual(read('Read [the guide](https://x.dev/guide) at https://x.dev now.\n'), [
    { kind: 'paragraph', sentences: ['Read the guide at link now.'] }
  ])
})

test('inline code, emphasis and strikethrough are read as text', () => {
  assert.deepEqual(read('Call `run()` **now**, not ~~later~~.\n'), [
    { kind: 'paragraph', sentences: ['Call run() now, not later.'] }
  ])
})

test('front matter is not shown or read', () => {
  const doc = buildDocument('---\ntitle: X\n---\n# Hello\n')
  assert.deepEqual(
    doc.blocks.map((b) => b.kind),
    ['heading']
  )
  assert.ok(!JSON.stringify(doc.tree).includes('title: X'))
})

test('thematic breaks and empty input give no blocks', () => {
  assert.deepEqual(read('***\n'), [])
  assert.deepEqual(read(''), [])
})

test('every word points at an element in the tree and every block is marked', () => {
  const doc = buildDocument(
    '# A b\n\nText with ![alt words](x.png) and $x$.\n\n| h |\n|---|\n| c |\n'
  )
  const elements = new Set(collect(doc.tree, 'dataE'))
  for (const block of doc.blocks) {
    for (const word of block.words) assert.ok(elements.has(String(word.el)), `el ${word.el}`)
  }
  assert.deepEqual(
    collect(doc.tree, 'dataB'),
    doc.blocks.map((b) => String(b.id))
  )
})

test('words of an image alt text share the image element', () => {
  const doc = buildDocument('![two words](x.png)\n')
  const [first, second] = doc.blocks[0].words
  assert.equal(first.el, second.el)
})

test('a word split by inline marks is one spoken word that lights all its parts', () => {
  const doc = buildDocument('un**believ**able words\n')
  const words = doc.blocks[0].words
  assert.deepEqual(
    words.map((w) => w.speak),
    ['unbelievable', 'words']
  )
  const parts = collect(doc.tree, 'dataE').filter((e) => e === String(words[0].el))
  assert.equal(parts.length, 3)
})

test('a single newline is a line break, as in Orca preview', () => {
  const doc = buildDocument('one\ntwo\n')
  assert.ok(JSON.stringify(doc.tree).includes('"tagName":"br"'))
  assert.deepEqual(
    doc.blocks[0].words.map((w) => w.speak),
    ['one', 'two']
  )
})

test('a highlighted code block replaces the pre and keeps its block and element marks', () => {
  const highlight = (code: string): Element => ({
    type: 'element',
    tagName: 'pre',
    properties: { class: 'shiki', style: 'color:red' },
    children: [
      {
        type: 'element',
        tagName: 'code',
        properties: {},
        children: [{ type: 'text', value: code }]
      }
    ]
  })
  const doc = buildDocument('```ts\nconst a = 1\n```\n', { highlight })
  const pre = doc.tree.children[0] as Element
  assert.equal(pre.tagName, 'pre')
  assert.deepEqual(pre.properties.className, ['shiki'])
  assert.equal(pre.properties.dataB, 0)
  assert.equal(pre.properties.dataE, doc.blocks[0].words[0].el)
  const code = pre.children[0] as Element
  assert.equal(code.tagName, 'code')
  assert.equal((code.children[0] as Element).type, 'text')
})

test('a mermaid block becomes a top-level diagram element, not a div inside a pre', () => {
  const doc = buildDocument('```mermaid\ngraph TD\n```\n')
  const node = doc.tree.children[0] as Element
  assert.equal(node.tagName, 'div')
  assert.deepEqual(node.properties.className, ['ra-mermaid'])
  assert.equal(node.properties.dataSource, 'graph TD')
})

test('a heading block has the level of its h1 to h6 element; other blocks have none', () => {
  const doc = buildDocument('# One\n\n### Three\n\ntext\n\n###### Six\n')
  assert.deepEqual(
    doc.blocks.map((b) => [b.kind, b.level]),
    [
      ['heading', 1],
      ['heading', 3],
      ['paragraph', undefined],
      ['heading', 6]
    ]
  )
})
