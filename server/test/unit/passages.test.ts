import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { normalizeText, splitPassages } from '../../src/passages.ts'

const corpus = new URL('../../../corpus/fastify/', import.meta.url)

/** AC4, the length limit, and no emoji cut in two. */
function check(text: string, format: 'markdown' | 'text' = 'markdown', maxLength = 1000) {
  const passages = splitPassages(text, format, maxLength)
  let previousEnd = 0
  for (const { start, end } of passages) {
    assert.ok(start >= previousEnd, 'passages do not overlap')
    assert.match(text.slice(previousEnd, start), /^\s*$/, 'only white space is left out')
    const slice = text.slice(start, end)
    assert.ok(slice.length > 0 && slice.length <= maxLength)
    assert.equal(slice, slice.trim())
    assert.ok(slice.isWellFormed())
    previousEnd = end
  }
  assert.match(text.slice(previousEnd), /^\s*$/, 'only white space is left out')
  return passages
}

const slices = (text: string, format: 'markdown' | 'text' = 'markdown', maxLength = 1000) =>
  check(text, format, maxLength).map(({ start, end }) => text.slice(start, end))
const headings = (text: string) => check(text).map(({ heading }) => heading)

test('normalizing removes one byte order mark and makes every line end \\n', () => {
  assert.equal(normalizeText('\uFEFFa\r\nb\rc\n\r\nd'), 'a\nb\nc\n\nd')
})

test('normalizing replaces half an emoji, as PostgreSQL would', () => {
  assert.equal(normalizeText('a\uD800b\uDC00 😀'), 'a\uFFFDb\uFFFD 😀')
})

test('AC4 holds for every bundled document', () => {
  const files = readdirSync(corpus).filter((name) => name.endsWith('.md'))
  assert.ok(files.length > 0)
  for (const name of files) check(normalizeText(readFileSync(new URL(name, corpus), 'utf8')))
})

test('AC4 holds for 3,000 generated texts', () => {
  const parts = [
    '# ', '## a', '###### b #', '#', '#c', '```', '````', '~~~', '```js', '    ', '\t', ' ', ' ', '\n', '\n', '\n\n', '\r\n', '\r',
    '\uFEFF', '\u00A0', '\u2028', '😀', '👩‍👩‍👧', 'e\u0301', 'word', 'x'.repeat(30), '| a | b |', '<b>', '\\', '"',
  ]
  let seed = 1
  const random = (below: number) => (seed = (seed * 48271) % 2147483647) % below
  for (let i = 0; i < 3000; i++) {
    const text = normalizeText(Array.from({ length: random(60) }, () => parts[random(parts.length)]).join(''))
    check(text, i % 4 ? 'markdown' : 'text', 2 + random(40))
  }
})

test('a text without visible characters has no passages', () => {
  for (const text of ['', '\n', ' \n\t\n\n']) assert.deepEqual(splitPassages(text, 'markdown'), [])
})

test('a heading starts a passage and gives it a path', () => {
  const text = 'intro\n# Server\ntext\n## bodyLimit\n### Deep\n## Next ##\n# Other'
  assert.deepEqual(headings(text), ['', 'Server', 'Server > bodyLimit', 'Server > bodyLimit > Deep', 'Server > Next', 'Other'])
  assert.equal(slices(text)[1], '# Server\ntext')
})

test('skipped levels leave no gap in the path', () => {
  assert.deepEqual(headings('### C\n# A\n#### D\n## B'), ['C', 'A', 'A > D', 'A > B'])
})

test('heading forms', () => {
  assert.deepEqual(headings('   ## [Link](#x) and `code` ##'), ['[Link](#x) and `code`'])
  assert.deepEqual(headings('# C#'), ['C#'])
  assert.deepEqual(headings('# A\n# #\nx'), ['A', ''])
  for (const line of ['#tag', '    # code', '####### seven']) assert.deepEqual(headings(line), [''])
})

test('a title in the path has at most 100 characters and no half emoji', () => {
  assert.deepEqual(headings(`# ${'x'.repeat(99)}😀${'y'.repeat(5000)}\n## B`).at(-1), `${'x'.repeat(99)}😀 > B`)
})

test('# inside a code fence is not a heading', () => {
  for (const [open, close] of [['```sh', '```'], ['~~~', '~~~~'], ['````md\n```', '````'], ['  ```sh', '  ```'], ['```\n~~~\n``` x', '```']]) {
    assert.deepEqual(headings(`${open}\n# comment\n${close}\n# Real`), ['', 'Real'], open)
  }
  assert.deepEqual(headings('```inline``` code\n# Real'), ['', 'Real'])
  assert.deepEqual(headings('- ```sh\n  # comment\n  - ```\n  # comment\n  ```\n# Real\ntext\n# Next'), ['', 'Real', 'Next'])
  assert.deepEqual(headings('1. - ~~~\n# comment\n\t~~~\n#\tReal'), ['', 'Real'])
})

test('a fence that never closes goes to the end', () => {
  assert.deepEqual(headings('# A\n```\n# comment\n\n# comment'), ['A'])
})

test('plain text has no headings and no fences', () => {
  assert.deepEqual(slices('# one\n```\n\n# two', 'text'), ['# one\n```\n\n# two'])
  assert.deepEqual(slices('```\naaaa\n\nbbbb', 'text', 12), ['```\naaaa', 'bbbb'])
})

test('paragraphs are joined up to the limit, counted exactly', () => {
  assert.deepEqual(slices('aaaa\n\nbbbb\n\ncccc', 'markdown', 10), ['aaaa\n\nbbbb', 'cccc'])
  assert.deepEqual(slices('aaaa\n\nbbbb\n\ncccc', 'markdown', 9), ['aaaa', 'bbbb', 'cccc'])
  assert.deepEqual(slices('aaaa\n \nbb\nbb', 'markdown', 8), ['aaaa', 'bb\nbb'])
})

test('a blank line inside a fence does not end a block', () => {
  assert.deepEqual(slices('text\n\n```\na\n\nb\n```', 'markdown', 14), ['text', '```\na\n\nb\n```'])
})

test('a long block is cut at a line end, so table rows stay whole', () => {
  const rows = Array.from({ length: 100 }, (_, i) => `| option ${i} | what it does |`)
  const text = rows.join('\n')
  const passages = splitPassages(text, 'markdown').map(({ start, end }) => text.slice(start, end)) // The default limit.
  assert.ok(passages.every((passage) => passage.length <= 1000))
  assert.ok(passages.length > 1)
  assert.deepEqual(passages.flatMap((passage) => passage.split('\n')), rows)
})

test('a long line is cut at a space, and without spaces at the limit', () => {
  assert.deepEqual(slices('aaa bbb ccc', 'markdown', 9), ['aaa bbb', 'ccc'])
  assert.deepEqual(slices('aaa bbb ccc', 'markdown', 7), ['aaa bbb', 'ccc'])
  assert.deepEqual(slices('x'.repeat(5000)).map((passage) => passage.length), [1000, 1000, 1000, 1000, 1000])
})

test('an emoji at the cut goes whole into the next passage', () => {
  assert.deepEqual(slices(`${'x'.repeat(999)}😀y`), ['x'.repeat(999), '😀y'])
  assert.deepEqual(slices(`${'x'.repeat(998)}😀y`), [`${'x'.repeat(998)}😀`, 'y'])
})
