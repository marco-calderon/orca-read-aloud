import { test } from 'node:test'
import assert from 'node:assert/strict'
import { blockAt } from './gutter.ts'

const markers = [
  { block: 0, top: 4, start: 0, end: 40 }, // a paragraph
  { block: 1, top: 64, start: 60, end: 160 }, // a list item that holds block 2
  { block: 2, top: 104, start: 100, end: 130 }
]

test('blockAt finds the block on the pointer row', () => {
  assert.equal(blockAt(markers, 10), 0)
  assert.equal(blockAt(markers, 70), 1)
})

test('blockAt prefers the innermost of nested blocks', () => {
  assert.equal(blockAt(markers, 110), 2)
  assert.equal(blockAt(markers, 140), 1)
})

test('blockAt finds nothing in the gap between blocks', () => {
  assert.equal(blockAt(markers, 50), -1)
  assert.equal(blockAt([], 10), -1)
})
