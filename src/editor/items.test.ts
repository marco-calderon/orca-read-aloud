import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildDocument } from '../core/document.ts'
import { playItems, resumeAfterSwitch } from './items.ts'

const MD = [
  '# Setup',
  '',
  'First sentence here. Second sentence here.',
  '',
  '- one item',
  '',
  '```js',
  'let a = 1',
  '```',
  ''
].join('\n')

const view = (mode: 'normal' | 'spoken' | 'summary', limit = 40) =>
  playItems(buildDocument(MD), mode, limit).map((it) => ({
    block: it.block,
    text: it.text,
    rewrite: it.rewrite ?? null
  }))

test('normal mode reads each sentence as written', () => {
  assert.deepEqual(view('normal'), [
    { block: 0, text: 'Setup', rewrite: null },
    { block: 1, text: 'First sentence here.', rewrite: null },
    { block: 1, text: 'Second sentence here.', rewrite: null },
    { block: 2, text: 'one item', rewrite: null },
    { block: 3, text: 'Code block, 1 line.', rewrite: null }
  ])
})

test('spoken mode makes one rewritten item for each text block and keeps code as is', () => {
  assert.deepEqual(view('spoken'), [
    { block: 0, text: 'Setup', rewrite: null },
    { block: 1, text: 'First sentence here. Second sentence here.', rewrite: 'spoken' },
    { block: 2, text: 'one item', rewrite: 'spoken' },
    { block: 3, text: 'Code block, 1 line.', rewrite: null }
  ])
})

test('spoken mode reads a heading of plain words as written, and rewrites one with symbols', () => {
  const doc = buildDocument('# Getting started\n\n## Step 2: run `npm test`\n')
  assert.deepEqual(
    playItems(doc, 'spoken', 40).map((it) => it.rewrite ?? null),
    [null, 'spoken']
  )
})

test('a rewritten item holds all the words of its block, for the block highlight', () => {
  const items = playItems(buildDocument(MD), 'spoken', 40)
  assert.equal(items[1].words.length, 6)
})

test('summary mode summarizes only paragraphs at or over the word limit', () => {
  assert.deepEqual(view('summary', 6), [
    { block: 0, text: 'Setup', rewrite: null },
    { block: 1, text: 'First sentence here. Second sentence here.', rewrite: 'summary' },
    { block: 2, text: 'one item', rewrite: null },
    { block: 3, text: 'Code block, 1 line.', rewrite: null }
  ])
  // Under the limit, the paragraph is read as written, sentence by sentence.
  assert.equal(view('summary', 7).filter((it) => it.rewrite).length, 0)
})

test('a mode switch while the voice plays starts the new mode at the start of the same block', () => {
  const doc = buildDocument(MD)
  const normal = playItems(doc, 'normal', 40)
  const spoken = playItems(doc, 'spoken', 40)
  // Item 2 is the second sentence of block 1; spoken mode reads block 1 as one item.
  assert.deepEqual(resumeAfterSwitch({ status: 'playing', item: 2, word: 3 }, normal, spoken), {
    index: 1,
    play: true
  })
  assert.deepEqual(resumeAfterSwitch({ status: 'loading', item: 1, word: -1 }, spoken, normal), {
    index: 1,
    play: true
  })
})

test('a mode switch while paused or stopped keeps the place but does not play', () => {
  const doc = buildDocument(MD)
  const normal = playItems(doc, 'normal', 40)
  const spoken = playItems(doc, 'spoken', 40)
  assert.deepEqual(resumeAfterSwitch({ status: 'paused', item: 3, word: 0 }, normal, spoken), {
    index: 2,
    play: false
  })
  assert.deepEqual(resumeAfterSwitch({ status: 'idle', item: 2, word: -1 }, normal, spoken), {
    index: 1,
    play: false
  })
})

test('a mode switch with no place, or a place the new items do not have, starts nowhere', () => {
  const doc = buildDocument(MD)
  const normal = playItems(doc, 'normal', 40)
  assert.deepEqual(resumeAfterSwitch({ status: 'idle', item: -1, word: -1 }, normal, normal), {
    index: -1,
    play: false
  })
  assert.deepEqual(resumeAfterSwitch({ status: 'playing', item: 9, word: -1 }, normal, normal), {
    index: -1,
    play: false
  })
  assert.deepEqual(resumeAfterSwitch({ status: 'playing', item: 4, word: -1 }, normal, []), {
    index: -1,
    play: false
  })
})
