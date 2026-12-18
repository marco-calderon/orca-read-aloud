import { test } from 'node:test'
import assert from 'node:assert/strict'
import { timingsFromCharacters, timingsFromMarks, wordAtChar } from './align.ts'

const words = ['Hi', 'there,', 'you.']
// "Hi there, you." -> words start at 0, 3 and 10

test('wordAtChar maps a character index of the joined sentence to its word', () => {
  assert.equal(wordAtChar(words, 0), 0)
  assert.equal(wordAtChar(words, 1), 0)
  assert.equal(wordAtChar(words, 2), 0) // the space after a word still belongs to it
  assert.equal(wordAtChar(words, 3), 1)
  assert.equal(wordAtChar(words, 10), 2)
  assert.equal(wordAtChar(words, 99), 2)
  assert.equal(wordAtChar([], 0), -1)
})

test('timingsFromCharacters takes each word from its first to its last character', () => {
  const text = words.join(' ')
  const starts = [...text].map((_, i) => i * 0.1)
  const ends = starts.map((s) => s + 0.1)
  const spans = timingsFromCharacters(words, {
    characters: [...text],
    character_start_times_seconds: starts,
    character_end_times_seconds: ends
  })
  assert.ok(spans)
  assert.deepEqual(
    spans.map((s) => [Number(s.start.toFixed(2)), Number(s.end.toFixed(2))]),
    [
      [0, 0.2],
      [0.3, 0.9],
      [1, 1.4]
    ]
  )
})

test('timingsFromCharacters gives up when the characters are not the sentence', () => {
  assert.equal(
    timingsFromCharacters(words, {
      characters: ['x'],
      character_start_times_seconds: [0],
      character_end_times_seconds: [1]
    }),
    null
  )
})

test('timingsFromMarks uses each word mark as its start and the next as its end', () => {
  const spans = timingsFromMarks(
    3,
    [
      { markName: 'w0', timeSeconds: 0.1 },
      { markName: 'w1', timeSeconds: 0.5 },
      { markName: 'w2', timeSeconds: 1.2 }
    ],
    2
  )
  assert.deepEqual(spans, [
    { start: 0.1, end: 0.5 },
    { start: 0.5, end: 1.2 },
    { start: 1.2, end: 2 }
  ])
})

test('timingsFromMarks gives up when a word has no mark', () => {
  assert.equal(timingsFromMarks(2, [{ markName: 'w0', timeSeconds: 0 }], 1), null)
})
