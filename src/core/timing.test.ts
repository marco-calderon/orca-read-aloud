import { test } from 'node:test'
import assert from 'node:assert/strict'
import { estimatePhonemes, wordTimings, wordAt } from './timing.ts'

test('estimatePhonemes grows with word length and ignores punctuation', () => {
  assert.ok(estimatePhonemes('a') < estimatePhonemes('cat'))
  assert.ok(estimatePhonemes('cat') < estimatePhonemes('elephant'))
  assert.equal(estimatePhonemes('"cat,"'), estimatePhonemes('cat'))
})

test('estimatePhonemes spells short acronyms and expands numbers', () => {
  assert.ok(estimatePhonemes('API') >= 5)
  assert.ok(estimatePhonemes('1,234') > estimatePhonemes('one') * 4)
})

test('estimatePhonemes gives a word with nothing to say the minimum weight', () => {
  assert.equal(estimatePhonemes('—'), 1)
})

test('wordTimings splits the clip in proportion to phonemes', () => {
  assert.deepEqual(
    wordTimings(
      [
        { speak: 'x', phonemes: 1 },
        { speak: 'y', phonemes: 3 }
      ],
      4
    ),
    [
      { start: 0, end: 1 },
      { start: 1, end: 4 }
    ]
  )
})

test('wordTimings leaves a pause after commas and stops, but not after the last word', () => {
  // weights: 2 + comma pause 2 + 2 + stop pause 4 + 2 = 12 units over 12 s; trimmed clips end on speech
  assert.deepEqual(
    wordTimings(
      [
        { speak: 'a,', phonemes: 2 },
        { speak: 'b.', phonemes: 2 },
        { speak: 'c.', phonemes: 2 }
      ],
      12
    ),
    [
      { start: 0, end: 2 },
      { start: 4, end: 6 },
      { start: 10, end: 12 }
    ]
  )
})

test('wordTimings estimates phonemes when the backend gives none', () => {
  const t = wordTimings([{ speak: 'I' }, { speak: 'understand' }], 3)
  assert.equal(t[0].start, 0)
  assert.ok(t[1].end - t[1].start > t[0].end - t[0].start)
  assert.ok(Math.abs(t[1].end - 3) < 1e-9)
})

test('wordTimings returns nothing for no words or a zero-length clip', () => {
  assert.deepEqual(wordTimings([], 3), [])
  assert.deepEqual(wordTimings([{ speak: 'a' }], 0), [{ start: 0, end: 0 }])
})

test('wordAt finds the word being spoken, holding the last one through pauses', () => {
  const t = [
    { start: 0, end: 1 },
    { start: 2, end: 3 }
  ]
  assert.equal(wordAt(t, 0.5), 0)
  assert.equal(wordAt(t, 1.5), 0)
  assert.equal(wordAt(t, 2), 1)
  assert.equal(wordAt(t, 9), 1)
  assert.equal(wordAt(t, -1), -1)
  assert.equal(wordAt([], 1), -1)
})
