import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildDocument } from '../core/document.ts'
import {
  activeHeading,
  collapseToLevel,
  hasNesting,
  headingAt,
  headingOfBlock,
  keepCollapsed,
  tableOfContents,
  toggleCollapsed,
  tocRows,
  type TocEntry
} from './toc.ts'

const MD = [
  '# Guide', // block 0
  '',
  'Intro text.', // 1
  '',
  '## Install', // 2
  '',
  'Run it.', // 3
  '',
  '### From *source*', // 4
  '',
  '###### Too deep', // 5
  '',
  '## Use', // 6
  '',
  '- item', // 7
  '',
  '# Appendix' // 8
].join('\n')

const shape = (entries: TocEntry[]): unknown[] =>
  entries.map((e) =>
    e.children.length ? [e.block, e.title, shape(e.children)] : [e.block, e.title]
  )

test('the table of contents nests headings h1 to h5 by level, as in Orca', () => {
  const toc = tableOfContents(buildDocument(MD))
  assert.deepEqual(shape(toc), [
    [
      0,
      'Guide',
      [
        [2, 'Install', [[4, 'From source']]],
        [6, 'Use']
      ]
    ],
    [8, 'Appendix']
  ])
  assert.equal(toc[0].level, 1)
  assert.equal(toc[0].children[0].children[0].level, 3)
})

test('a heading under a skipped level nests under the closest lower level', () => {
  const toc = tableOfContents(buildDocument('## A\n\n#### B\n\n### C\n\n# D\n\n### E'))
  assert.deepEqual(shape(toc), [
    [
      0,
      'A',
      [
        [1, 'B'],
        [2, 'C']
      ]
    ],
    [3, 'D', [[4, 'E']]]
  ])
})

test('a document without headings, or with only empty ones, has an empty table', () => {
  assert.deepEqual(tableOfContents(buildDocument('Just text.\n\n- a list')), [])
  assert.deepEqual(tableOfContents(buildDocument('#\n\ntext')), [])
})

test('titles are the shown text: inline code, link text and image alt text', () => {
  const toc = tableOfContents(buildDocument('# The `npm  test` [command](x.md) ![logo](l.png)'))
  assert.equal(toc[0].title, 'The npm test command logo')
})

test('rows list the visible entries with their depth; a collapsed entry hides its children', () => {
  const toc = tableOfContents(buildDocument(MD))
  const rows = (collapsed: Set<number>) =>
    tocRows(toc, collapsed).map((r) => [r.entry.block, r.depth])
  assert.deepEqual(rows(new Set()), [
    [0, 0],
    [2, 1],
    [4, 2],
    [6, 1],
    [8, 0]
  ])
  assert.deepEqual(rows(new Set([2])), [
    [0, 0],
    [2, 1],
    [6, 1],
    [8, 0]
  ])
  assert.deepEqual(rows(new Set([0])), [
    [0, 0],
    [8, 0]
  ])
})

test('hasNesting tells if any entry has children', () => {
  assert.equal(hasNesting(tableOfContents(buildDocument(MD))), true)
  assert.equal(hasNesting(tableOfContents(buildDocument('# A\n\n# B'))), false)
})

test('collapse to level N collapses the entries with children at level N or deeper', () => {
  const toc = tableOfContents(buildDocument(MD))
  assert.deepEqual([...collapseToLevel(toc, 1)].sort(), [0, 2])
  assert.deepEqual([...collapseToLevel(toc, 2)], [2])
  assert.deepEqual([...collapseToLevel(toc, 3)], [])
  assert.deepEqual([...collapseToLevel(toc, 5)], [])
})

test('toggleCollapsed adds or removes one entry and keeps the old set', () => {
  const before = new Set([2])
  assert.deepEqual([...toggleCollapsed(before, 0)].sort(), [0, 2])
  assert.deepEqual([...toggleCollapsed(before, 2)], [])
  assert.deepEqual([...before], [2])
})

test('keepCollapsed drops entries that no longer have children after an edit', () => {
  const toc = tableOfContents(buildDocument('# A\n\n## B\n\n# C'))
  assert.deepEqual([...keepCollapsed(new Set([0, 2, 9]), toc)], [0])
})

test('headingAt gives the last heading at or above the line, or -1 before the first', () => {
  const tops = [
    { block: 0, top: -400 },
    { block: 2, top: -10 },
    { block: 6, top: 30 },
    { block: 8, top: 500 }
  ]
  assert.equal(headingAt(tops, 40), 6)
  assert.equal(headingAt(tops, 30), 6)
  assert.equal(headingAt(tops, 29), 2)
  assert.equal(headingAt([{ block: 3, top: 50 }], 20), -1)
  assert.equal(headingAt([], 20), -1)
})

test('headingOfBlock gives the section that holds a block', () => {
  const toc = tableOfContents(buildDocument(MD))
  assert.equal(headingOfBlock(toc, 1), 0)
  assert.equal(headingOfBlock(toc, 3), 2)
  assert.equal(headingOfBlock(toc, 5), 4) // h6 is not listed: its section is the h3 above
  assert.equal(headingOfBlock(toc, 7), 6)
  assert.equal(headingOfBlock(toc, 8), 8)
  assert.equal(headingOfBlock(tableOfContents(buildDocument('text\n\n# A')), 0), -1)
})

test('activeHeading marks the closest shown entry when the heading is in a collapsed one', () => {
  const toc = tableOfContents(buildDocument(MD))
  assert.equal(activeHeading(toc, new Set(), 4), 4)
  assert.equal(activeHeading(toc, new Set([2]), 4), 2)
  assert.equal(activeHeading(toc, new Set([0, 2]), 4), 0)
  assert.equal(activeHeading(toc, new Set([0]), 8), 8)
  assert.equal(activeHeading(toc, new Set(), -1), -1)
})
