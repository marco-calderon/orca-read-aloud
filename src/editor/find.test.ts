import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  cueBox,
  findInSegments,
  findInText,
  isFindShortcut,
  itemOfMatch,
  keepMatch,
  matchStatus,
  nextPhase,
  stepMatch
} from './find.ts'

test('findInText ignores case and finds each match from left to right', () => {
  assert.deepEqual(findInText('Read it. READ it again, reader.', 'read'), [
    { start: 0, end: 4 },
    { start: 9, end: 13 },
    { start: 24, end: 28 }
  ])
})

test('findInText finds matches that do not overlap', () => {
  assert.deepEqual(findInText('aaaa', 'aa'), [
    { start: 0, end: 2 },
    { start: 2, end: 4 }
  ])
})

test('findInText finds nothing for an empty query or a text without the query', () => {
  assert.deepEqual(findInText('some text', ''), [])
  assert.deepEqual(findInText('some text', 'other'), [])
})

test('findInText matches any white space with a space', () => {
  assert.deepEqual(findInText('one\ntwo\u00a0three', 'one two three'), [{ start: 0, end: 13 }])
})

test('findInText keeps the offsets of the original text when lowercase changes the length', () => {
  // "İ" (U+0130) lowercases to two code units; the match after it must keep its true offsets.
  const text = 'İstanbul is big'
  const [match] = findInText(text, 'big')
  assert.equal(text.slice(match.start, match.end), 'big')
  const [whole] = findInText(text, 'i̇stanbul')
  assert.equal(text.slice(whole.start, whole.end), 'İstanbul')
})

test('findInText ignores a query over 2048 characters', () => {
  assert.deepEqual(findInText('a'.repeat(3000), 'a'.repeat(2049)), [])
})

const segs = (...parts: [string, number][]) => parts.map(([text, group]) => ({ text, group }))

test('findInSegments finds a match that crosses text nodes of one block', () => {
  // <p><span>Read</span> <span>aloud</span></p>: three text nodes, one block.
  assert.deepEqual(findInSegments(segs(['Read', 0], [' ', 0], ['aloud', 0]), 'd al'), [
    { start: { seg: 0, offset: 3 }, end: { seg: 2, offset: 2 } }
  ])
})

test('findInSegments puts the end of a match in the node of its last character', () => {
  assert.deepEqual(findInSegments(segs(['ab', 0], ['cd', 0]), 'ab'), [
    { start: { seg: 0, offset: 0 }, end: { seg: 0, offset: 2 } }
  ])
})

test('findInSegments does not match across two blocks', () => {
  const parts = segs(['end', 0], ['start', 1])
  assert.deepEqual(findInSegments(parts, 'endstart'), [])
  assert.equal(findInSegments(parts, 'start').length, 1)
})

test('stepMatch moves to the next and previous match and wraps at the ends', () => {
  assert.equal(stepMatch(0, 3, 1), 1)
  assert.equal(stepMatch(2, 3, 1), 0)
  assert.equal(stepMatch(0, 3, -1), 2)
  assert.equal(stepMatch(1, 3, -1), 0)
})

test('stepMatch with no current match goes to the first or the last match', () => {
  assert.equal(stepMatch(-1, 3, 1), 0)
  assert.equal(stepMatch(-1, 3, -1), 2)
  assert.equal(stepMatch(-1, 0, 1), -1)
})

test('keepMatch keeps the current match after a new search when it still exists', () => {
  assert.equal(keepMatch(2, 5), 2)
  assert.equal(keepMatch(7, 5), 0)
  assert.equal(keepMatch(-1, 5), 0)
  assert.equal(keepMatch(3, 0), -1)
})

test('matchStatus shows the position of the current match, or No results', () => {
  assert.equal(matchStatus('', 0, -1), '')
  assert.equal(matchStatus('word', 0, -1), 'No results')
  assert.equal(matchStatus('word', 12, 2), '3/12')
})

const key = (
  key: string,
  mods: Partial<Record<'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey', boolean>> = {}
) => ({
  key,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  ...mods
})

test('isFindShortcut is Cmd+F on macOS and Ctrl+F on other systems', () => {
  assert.equal(isFindShortcut(key('f', { metaKey: true }), true), true)
  assert.equal(isFindShortcut(key('F', { metaKey: true }), true), true)
  assert.equal(isFindShortcut(key('f', { ctrlKey: true }), true), false)
  assert.equal(isFindShortcut(key('f', { ctrlKey: true }), false), true)
  assert.equal(isFindShortcut(key('f', { metaKey: true }), false), false)
  assert.equal(isFindShortcut(key('f'), true), false)
  assert.equal(isFindShortcut(key('f', { metaKey: true, shiftKey: true }), true), false)
  assert.equal(isFindShortcut(key('f', { metaKey: true, altKey: true }), true), false)
})

const items = [
  { block: 0, words: [{ el: 0 }] },
  { block: 1, words: [{ el: 1 }, { el: 2 }] },
  { block: 1, words: [{ el: 3 }] },
  { block: 2, words: [{ el: 4 }] }
]

test('itemOfMatch finds the sentence that holds the word of the match', () => {
  assert.equal(itemOfMatch(items, 2, 1), 1)
  assert.equal(itemOfMatch(items, 3, 1), 2)
})

test('itemOfMatch uses the first sentence of the block when the match is not in a word', () => {
  assert.equal(itemOfMatch(items, null, 1), 1)
  assert.equal(itemOfMatch(items, 99, 2), 3)
  assert.equal(itemOfMatch(items, null, 7), -1)
  assert.equal(itemOfMatch(items, null, null), -1)
})

test('nextPhase opens the bar, and a close keeps it shown until its exit animation ends', () => {
  assert.equal(nextPhase('hidden', 'show'), 'open')
  assert.equal(nextPhase('open', 'close'), 'closing')
  assert.equal(nextPhase('closing', 'exited'), 'hidden')
})

test('nextPhase reopens a closing bar, and the end of the old exit does not hide it', () => {
  assert.equal(nextPhase('closing', 'show'), 'open')
  assert.equal(nextPhase('open', 'exited'), 'open')
  assert.equal(nextPhase('hidden', 'close'), 'hidden')
  assert.equal(nextPhase('hidden', 'exited'), 'hidden')
  assert.equal(nextPhase('open', 'show'), 'open')
})

test('cueBox puts the match box in the coordinates of the scrolled content', () => {
  const rect = { top: 150, left: 90, width: 40, height: 18 }
  assert.deepEqual(cueBox(rect, { top: 100, left: 50 }, { top: 300, left: 0 }), {
    top: 350,
    left: 40,
    width: 40,
    height: 18
  })
})
