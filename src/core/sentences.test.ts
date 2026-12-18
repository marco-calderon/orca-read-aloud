import { test } from 'node:test'
import assert from 'node:assert/strict'
import { splitSentences, sentenceText, tokenize } from './sentences.ts'
import type { Word } from './types.ts'

const words = (text: string): Word[] => tokenize(text).map((t) => ({ text: t, speak: t, el: 0 }))
const split = (text: string) => {
  const ws = words(text)
  return splitSentences(ws).map((s) => sentenceText(ws, s))
}

test('tokenize splits on any whitespace and keeps punctuation on the word', () => {
  assert.deepEqual(tokenize('  Hello,\n world!  '), ['Hello,', 'world!'])
  assert.deepEqual(tokenize(''), [])
})

test('splits on period, question mark and exclamation mark', () => {
  assert.deepEqual(split('One two. Three? Four! Five'), ['One two.', 'Three?', 'Four!', 'Five'])
})

test('a closing quote or bracket after the stop still ends the sentence', () => {
  assert.deepEqual(split('He said "stop." Then (he left.) Done'), [
    'He said "stop."',
    'Then (he left.)',
    'Done'
  ])
})

test('common abbreviations and initials do not end a sentence', () => {
  assert.deepEqual(split('Ask Dr. Smith, e.g. today. J. R. R. Tolkien wrote it. Mr. X vs. Y.'), [
    'Ask Dr. Smith, e.g. today.',
    'J. R. R. Tolkien wrote it.',
    'Mr. X vs. Y.'
  ])
})

test('decimals, versions and ellipses inside a word do not split it', () => {
  assert.deepEqual(split('Pi is 3.14 in v1.2.3 builds... Next one.'), [
    'Pi is 3.14 in v1.2.3 builds...',
    'Next one.'
  ])
})

test('breakAfter forces a sentence end', () => {
  const ws = words('Name Age Ada 36')
  ws[1].breakAfter = true
  assert.deepEqual(
    splitSentences(ws).map((s) => sentenceText(ws, s)),
    ['Name Age', 'Ada 36']
  )
})

test('a run longer than the word limit is cut at its last comma inside the limit, else hard', () => {
  const ws = words(Array.from({ length: 70 }, (_, i) => (i === 45 ? 'w,' : 'w')).join(' '))
  const sentences = splitSentences(ws, { maxWords: 40 })
  assert.deepEqual(
    sentences.map((s) => s.end - s.start),
    [40, 30]
  )
  const withComma = words(Array.from({ length: 30 }, (_, i) => (i === 12 ? 'w,' : 'w')).join(' '))
  assert.deepEqual(
    splitSentences(withComma, { maxWords: 20 }).map((s) => s.end - s.start),
    [13, 17]
  )
})

test('no words gives no sentences', () => {
  assert.deepEqual(splitSentences([]), [])
})

test('sentenceText joins the spoken form', () => {
  const ws: Word[] = [
    { text: '[img]', speak: 'A cat', el: 0 },
    { text: 'sits.', speak: 'sits.', el: 1 }
  ]
  assert.equal(sentenceText(ws, { start: 0, end: 2 }), 'A cat sits.')
})
