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

test('"Yes." joins the next statement, but never with a source that is not its own', () => {
  assert.deepEqual(read([['Yes. '], ['It works.', 1]]), [['', 'Yes.', []], ['', 'It works.', [1]]])
  assert.deepEqual(read([['Yes. '], ['It works.']]), [['Yes.', 'It works.', []]])
  assert.deepEqual(read([['No. ', 1, 2], ['It does not.', 2, 1]]), [['No.', 'It does not.', [2, 1]]])
  assert.deepEqual(read([['Yes. ', 1], ['It works.', 2]]), [['', 'Yes.', [1]], ['', 'It works.', [2]]])
  assert.deepEqual(read([['Yes. ', 1], ['It works.']]), [['', 'Yes.', [1]], ['', 'It works.', []]])
  assert.deepEqual(read([['Yes.', 1]]), [['', 'Yes.', [1]]])
})

test('each source has its own id, also when two statements share a quote', () => {
  const ids = readStatements({ parts: [{ text: 'A.', citations: [1, 2] }, { text: 'B.', citations: [1] }], citations: [cite(1), cite(2)] })
    .flatMap((statement) => statement.sources).map((source) => source.id)
  assert.equal(new Set(ids).size, 3)
})
