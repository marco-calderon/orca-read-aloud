import { test } from 'node:test'
import assert from 'node:assert/strict'
import { helperScript } from './kokoro.ts'

test('helperScript decodes the module URL, so a folder with a space still works', () => {
  assert.equal(
    helperScript('file:///Users/me/Library/Application%20Support/orca/plugins/x/worker/kokoro.ts'),
    '/Users/me/Library/Application Support/orca/plugins/x/worker/kokoro_server.py'
  )
})
