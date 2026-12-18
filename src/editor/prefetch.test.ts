import { test } from 'node:test'
import assert from 'node:assert/strict'
import { prefetchWindow, staleClips } from './prefetch.ts'

test('prefetchWindow covers the sentence that plays and the next ones, inside the document', () => {
  assert.deepEqual(prefetchWindow(0, 5, 100), [0, 1, 2, 3, 4, 5])
  assert.deepEqual(prefetchWindow(97, 5, 100), [97, 98, 99])
  assert.deepEqual(prefetchWindow(0, 5, 0), [])
})

test('staleClips are the prepared sentences a jump left behind or skipped over', () => {
  assert.deepEqual(staleClips([3, 4, 5, 6, 7, 8, 40], 6, 5), [3, 4, 5, 40])
  assert.deepEqual(staleClips([3, 4, 5, 6, 7, 8], 40, 5), [3, 4, 5, 6, 7, 8])
  assert.deepEqual(staleClips([10, 11, 12], 10, 5), [])
})
