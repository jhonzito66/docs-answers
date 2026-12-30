import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readStatements } from '../src/statements.ts'

const cite = (number: number) => ({ number, documentId: 'd', version: 1, title: 'T', heading: '', start: number, end: number + 1, quote: 'q' })
const read = (parts: [string, ...number[]][]) =>
  readStatements({ parts: parts.map(([text, ...citations]) => ({ text, citations })), citations: [cite(1), cite(2)] })
    .map(({ label, text, sources }) => [label, text, sources.map((source) => source.number)])

test('order, several sources for one statement, and one source for several', () => {
  assert.deepEqual(read([['B. ', 2, 1], ['A. ', 1], ['C.']]), [['', 'B.', [2, 1]], ['', 'A.', [1]], ['', 'C.', []]])
})

test('a list number belongs to the next statement and is not a statement without a source', () => {
  assert.deepEqual(read([['1. '], ['First.\n', 1], ['\n'], ['2) '], ['Second.']]), [['1.', 'First.', [1]], ['2)', 'Second.', []]])
})

test('a number that is the whole answer stays a statement', () => {
  assert.deepEqual(read([['It is:\n', 1], ['5.']]), [['', 'It is:', [1]], ['', '5.', []]])
  assert.deepEqual(read([['5. ', 1], ['Really.']]), [['', '5.', [1]], ['', 'Really.', []]])
})
