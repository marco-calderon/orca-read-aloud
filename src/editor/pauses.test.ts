import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { BlockKind } from '../core/types.ts'
import { pauseBetween } from './pauses.ts'

const item = (block: number, kind: BlockKind, last: string) => ({
  block,
  kind,
  words: [{ text: last, speak: last, el: 0 }]
})

test('sentences in one paragraph get a short pause', () => {
  assert.equal(pauseBetween(item(0, 'paragraph', 'one.'), item(0, 'paragraph', 'two.'), 1), 0.35)
})

test('a new paragraph gets a longer pause, and a heading the longest', () => {
  assert.equal(pauseBetween(item(0, 'paragraph', 'end.'), item(1, 'paragraph', 'x'), 1), 0.75)
  assert.equal(pauseBetween(item(0, 'heading', 'Title'), item(1, 'paragraph', 'x'), 1), 0.9)
  assert.equal(pauseBetween(item(0, 'paragraph', 'end.'), item(1, 'heading', 'Next'), 1), 0.9)
})

test('list items and table rows get a middle pause', () => {
  assert.equal(pauseBetween(item(0, 'listItem', 'apple'), item(1, 'listItem', 'pear'), 1), 0.5)
  assert.equal(pauseBetween(item(0, 'table', '36'), item(0, 'table', '41'), 1), 0.4)
})

test('a long sentence cut at a comma continues after a breath', () => {
  assert.equal(pauseBetween(item(0, 'paragraph', 'word,'), item(0, 'paragraph', 'x'), 1), 0.15)
})

test('pauses shrink as the speed rises', () => {
  assert.equal(pauseBetween(item(0, 'paragraph', 'end.'), item(1, 'paragraph', 'x'), 1.5), 0.5)
})

test('there is no pause after the last sentence', () => {
  assert.equal(pauseBetween(item(0, 'paragraph', 'end.'), null, 1), 0)
})
