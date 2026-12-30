import assert from 'node:assert/strict'
import { after, beforeEach, test } from 'node:test'
import { createApp } from '../../src/app.ts'
import { createPool } from '../../src/db.ts'
import type { Embedder } from '../../src/embedder.ts'
import type { DocumentSummary, FoundPassage, SearchMode } from '../../src/schema.ts'
import { testDatabase } from './helpers.ts'

const pool = await testDatabase()

/** Texts with words of the same line are near each other. Every text also has a little of the last number, so no vector is zero. */
const meanings = [/\b(big|large|size)\b/gi, /\b(stop|close|end)\b/gi, /\b(log|print)\b/gi]
const vector = (text: string) =>
  Array.from({ length: 384 }, (_, i) => (i === 383 ? 0.1 : meanings[i] ? (text.match(meanings[i])?.length ?? 0) : 0))
let onQuestion: (question: string) => unknown = () => {}
const embedder: Embedder = {
  embedPassages: async (texts) => texts.map(vector),
  async embedQuestion(question) {
    await onQuestion(question)
    return vector(question)
  },
}
let logged = ''
const app = createApp({ pool, embedder, mode: 'passages' }, { write: (line) => void (logged += line) })

after(async () => {
  await app.close()
  await pool.end()
})
beforeEach(async () => {
  onQuestion = () => {}
  await pool.query('DELETE FROM documents')
})

const modes: SearchMode[] = ['full_text', 'vector', 'hybrid']
async function call(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, payload?: object) {
  const response = await app.inject({ method, url: `/api/v1${path}`, payload, headers: { host: 'localhost:3200' } })
  return { status: response.statusCode, body: response.body ? response.json() : undefined }
}
async function add(text: string, title = 'A'): Promise<DocumentSummary> {
  const { status, body } = await call('POST', '/documents', { title, format: 'markdown', text })
  assert.equal(status, 201, JSON.stringify(body))
  return body
}
async function find(question: string, mode?: SearchMode, limit?: number): Promise<FoundPassage[]> {
  const { status, body } = await call('POST', '/search', { question, mode, limit })
  assert.equal(status, 200, `${JSON.stringify(question)} ${mode}: ${JSON.stringify(body)}`)
  return body.passages
}
const texts = async (...args: Parameters<typeof find>) => (await find(...args)).map(({ text }) => text)

test('every kind of search returns passages with document, version, section, position and text', async () => {
  const text = 'Before 😀\n\n# Server\n\nIntro\n\n## Limit\n\nThe size of a body 😀 is large.'
  const { id } = await add('Old', 'Options')
  await call('PUT', `/documents/${id}`, { version: 1, title: 'Options', format: 'markdown', text })
  await add('# Other\n\nTomatoes', 'Garden')
  const body = '## Limit\n\nThe size of a body 😀 is large.'
  for (const mode of modes) {
    const [first] = await find('size of a body', mode)
    assert.deepEqual(first, {
      documentId: id, version: 2, title: 'Options', heading: 'Server > Limit', start: text.indexOf(body), end: text.length, text: body,
    }, mode)
    assert.equal(text.slice(first!.start, first!.end), first!.text)
  }
})

test('full text finds a passage with some words of the question or other endings, and more words come first', async () => {
  await add('Tomatoes need water', 'A')
  await add('A server listens on a port', 'B')
  await add('Listening', 'C')
  assert.deepEqual(await texts('On which port do servers listen by default?', 'full_text'), ['A server listens on a port', 'Listening'])
  await add('Listening here, a long passage about tomatoes, potatoes, carrots, onions and beans', 'D')
  assert.equal((await texts('listen', 'full_text'))[0], 'Listening', 'With the same words, the shorter passage is better')
  // The heading counts too: the last passage of a section does not repeat it.
  await add(`# Zebra\n\n${'x'.repeat(900)}\n\n${'y'.repeat(900)}`)
  assert.equal((await find('zebra', 'full_text')).length, 2)
})

test('vector search finds other words with the same meaning, nearest first', async () => {
  await add('Tomatoes')
  await add('close large')
  await add('large')
  assert.deepEqual(await texts('big', 'vector'), ['large', 'close large', 'Tomatoes'])
  assert.deepEqual(await texts('big', 'full_text'), [])
  assert.deepEqual(await texts('big', 'hybrid'), ['large', 'close large', 'Tomatoes'])
})

/** 60 passages in one document, with many equal scores in both lists and in the sum. */
const addMany = () => add(Array.from({ length: 60 }, (_, i) =>
  `# Part\n\n${'size '.repeat(i % 3)}${'large '.repeat((i * 7) % 5)}${'close '.repeat((i * 11) % 4)}`).join('\n\n'))

test('hybrid is the sum of 1 / (60 + position) over the first 20 of each list', async () => {
  await addMany()
  const question = 'size close'
  const scores = new Map<number, number>()
  for (const mode of ['full_text', 'vector'] as const) {
    const list = await find(question, mode, 20)
    assert.equal(list.length, 20)
    for (const [i, { start }] of list.entries()) scores.set(start, (scores.get(start) ?? 0) + 1 / (61 + i))
  }
  assert.ok(scores.size > 20 && scores.size < 40, 'Some passages are in both lists, some in one')
  // The ids grow with the start, in one document.
  const expected = [...scores].sort(([a, x], [b, y]) => (Math.abs(x - y) < 1e-12 ? a - b : y - x)).map(([start]) => start)
  for (const limit of [1, 3, 5, 20]) {
    assert.deepEqual((await find(question, 'hybrid', limit)).map(({ start }) => start), expected.slice(0, limit), `limit ${limit}`)
  }
})

test('equal scores come in the order of the ids, as numbers, wherever the rows are stored', async () => {
  await pool.query('ALTER TABLE passages ALTER COLUMN id RESTART WITH 91') // "100" comes before "91" in a text.
  await add('# Large\n\n'.repeat(30))
  await pool.query('UPDATE passages SET position = position WHERE id % 3 = 0') // Moves these rows to the end of the table.
  for (const mode of modes) {
    const all = (await find('large', mode, 20)).map(({ start }) => start)
    assert.deepEqual(all, Array.from({ length: 20 }, (_, i) => i * '# Large\n\n'.length), mode)
    assert.deepEqual((await find('large', mode, 3)).map(({ start }) => start), all.slice(0, 3), mode)
  }

  // First and second in one list, second and first in the other: the same sum.
  await pool.query('DELETE FROM documents')
  await add('# large\n\nzebra tomato potato onion carrot')
  await add('zebra zebra')
  assert.deepEqual((await texts('zebra big', 'full_text'))[0], 'zebra zebra')
  assert.match((await texts('zebra big', 'vector'))[0]!, /^# large/)
  assert.match((await texts('zebra big', 'hybrid'))[0]!, /^# large/)
})

test('without a mode and a limit: the default search of /meta, and five passages', async () => {
  await addMany()
  onQuestion = () => assert.fail('The model was called')
  assert.equal((await call('GET', '/meta')).body.defaultSearch, 'full_text')
  assert.deepEqual(await find('size close'), await find('size close', 'full_text', 5))
  assert.equal((await find('size close')).length, 5)
})

test('any text is a question', async () => {
  await add('Open example.com/a\'b&c|d:*(e)!f and /usr/lo\'cal "now" \\ or C:\\temp\\x')
  const questions = [
    `it's`, `'`, `''`, `"`, `"open`, '\\', '\\\\', `\\'`, `'\\`, `open\\`, `C:\\temp\\x`, `a & b | !c`, '&', '|', '!', '!!open', 'open:*', 'open:ABCD', ':*', '(', ')', '((open',
    '<->', 'a <2> b', `'a' & 'b`, '$1', '$$', '%s %', `'; DROP TABLE passages; --`, `E'\\''`, '{1,2}', '[1,2]', 'NULL', '\u0001\u001f\u007f', '\u00a0x', '\u200b',
    '<a href="x\'y">', '&amp;', `http://user:pass@example.com:80/a'b?c='d'&e=\\f#g`, `x@y.com'`, '-1.5e-10', '日本語', 'مرحبا', 'İSTANBUL', '😀', '\ud83d', 'open \udc00 \ud83d', '\ufffe\uffff',
    'x'.repeat(500), '😀'.repeat(500), '𠀀'.repeat(500), 'İ'.repeat(500), '\\'.repeat(500), `'`.repeat(500), `/a'`.repeat(166), 'a '.repeat(250), 'null', '__proto__',
  ]
  // Random ones, always the same: pieces that mean something to a query or to the parser of PostgreSQL.
  const pieces = [`'`, '\\', '"', '&', '|', '!', ':', '*', '(', ')', '<->', ' ', '/', '.', '@', '-', '=', '?', '#', 'open', 'x.com/', 'http://', '/usr/', 'é', '😀', '\ud83d', '1']
  let seed = 1
  const random = (below: number) => (seed = (seed * 48271) % 2147483647) % below
  for (let i = 0; i < 1000; i++) questions.push(`q${Array.from({ length: 1 + random(12) }, () => pieces[random(pieces.length)]).join('')}`)
  for (const question of questions) {
    for (const mode of question.length > 60 || questions.indexOf(question) < 70 ? modes : (['full_text'] as const)) await find(question, mode)
  }
  // The signs are searched, not only survived.
  assert.equal((await find(`example.com/a'b&c|d:*(e)!f`, 'full_text')).length, 1)
  assert.equal((await find(`or /a'b&c|d:*(e)!f`, 'full_text')).length, 1)
})

test('refuses what is not a question before the model works', async () => {
  onQuestion = () => assert.fail('The model was called')
  const cases: [string, object][] = [
    ['invalid_request', {}],
    ['invalid_request', { question: '' }],
    ['invalid_request', { question: null }],
    ['invalid_request', { question: ['a'] }],
    ['invalid_request', { question: 'x'.repeat(501) }],
    ['blank_question', { question: ' \n\t\u00a0\ufeff' }],
    ['nul_character', { question: 'a\0b' }],
    ['nul_character', { question: '\0' }],
    ['invalid_request', { question: 'a', limit: 0 }],
    ['invalid_request', { question: 'a', limit: 21 }],
    ['invalid_request', { question: 'a', limit: 1.5 }],
    ['invalid_request', { question: 'a', limit: '5' }],
    ['invalid_request', { question: 'a', mode: 'fulltext' }],
    ['invalid_request', { question: 'a', documentId: 'x' }],
  ]
  for (const mode of modes) {
    for (const [code, body] of cases) {
      const response = await call('POST', '/search', { mode, ...body })
      assert.deepEqual([response.status, response.body.error?.code], [400, code], JSON.stringify(body))
    }
  }
})

test('nothing to find is an empty list, not an error', async () => {
  for (const mode of modes) assert.deepEqual(await find('large', mode), [])
  await add('What is the large thing?')
  for (const question of ['what is the', '?!', '😀', 'tomato']) {
    assert.deepEqual(await find(question, 'full_text'), [], question)
    // The nearest passage always exists.
    assert.equal((await find(question, 'vector')).length, 1)
    assert.equal((await find(question, 'hybrid')).length, 1)
  }
})

test('a search over the time limit says what to do', async () => {
  const hurried = createPool(process.env.TEST_DATABASE_URL!, { statement_timeout: 100 })
  const hurriedApp = createApp({ pool: hurried, embedder, mode: 'passages' })
  const blocker = await pool.connect()
  try {
    await blocker.query('BEGIN; LOCK TABLE passages')
    const response = await hurriedApp.inject({ method: 'POST', url: '/api/v1/search', payload: { question: 'size' }, headers: { host: 'localhost:3200' } })
    assert.equal(response.statusCode, 503)
    assert.equal(response.json().error.code, 'search_timeout')
  } finally {
    await blocker.query('ROLLBACK')
    blocker.release()
    await hurriedApp.close()
    await hurried.end()
  }
})

test('during replacements, a search sees passages of one version only', async () => {
  const text = (version: number) => Array.from({ length: 10 }, () => `# Large\n\nversion ${version}`).join('\n\n')
  const { id } = await add(text(1), 'version 1')
  let done = false
  const reader = async (mode: SearchMode) => {
    const versions = new Set<number>()
    while (!done) {
      const found = await find('large version', mode, 20)
      assert.equal(found.length, 10)
      for (const { version, title, text } of found) {
        assert.deepEqual([title, text, version], [`version ${version}`, `# Large\n\nversion ${version}`, found[0]!.version], mode)
      }
      versions.add(found[0]!.version)
    }
    return versions.size
  }
  const readers = Promise.all(modes.map(reader))
  try {
    for (let version = 1; version <= 60; version++) {
      const { status } = await call('PUT', `/documents/${id}`, { title: `version ${version + 1}`, format: 'markdown', text: text(version + 1), version })
      assert.equal(status, 200)
    }
  } finally {
    done = true
  }
  for (const versions of await readers) assert.ok(versions >= 5, `Only ${versions} versions were seen`)
})

test('a document replaced or removed while the model reads the question', async () => {
  const { id } = await add('large old')
  onQuestion = () => call('PUT', `/documents/${id}`, { title: 'B', format: 'text', text: 'large new', version: 1 })
  assert.deepEqual((await find('large', 'hybrid')).map(({ version, title, text }) => [version, title, text]), [[2, 'B', 'large new']])
  onQuestion = () => call('DELETE', `/documents/${id}`)
  assert.deepEqual(await find('large', 'hybrid'), [])
})

test('no question reaches the log or the text of a query, also after an error', async (t) => {
  const secret = 'SecretWord'
  logged = ''
  const query = t.mock.method(pool, 'query')
  for (const mode of modes) await find(`${secret}'s \\ example.com/${secret}`, mode)
  await call('POST', '/search', { question: secret, mode: secret })
  await call('POST', '/search', { question: secret + '\0' })
  await app.inject({ method: 'POST', url: `/api/v1/search?question=${secret}`, headers: { host: 'localhost', 'content-type': 'application/json' }, payload: `{"question": "${secret}` })

  const failed = async (mode: SearchMode) => {
    const { status, body } = await call('POST', '/search', { question: secret, mode })
    assert.deepEqual([status, body.error.code], [500, 'internal'])
    assert.doesNotMatch(JSON.stringify(body), /secret/i)
  }
  onQuestion = (question) => { throw new Error(`Cannot read ${question}\n    at ${question} (x.js:1)`) }
  await failed('vector')
  onQuestion = () => {}
  await pool.query('ALTER TABLE passages RENAME COLUMN words TO other')
  try {
    await failed('full_text')
  } finally {
    await pool.query('ALTER TABLE passages RENAME COLUMN other TO words')
  }
  assert.match(logged, /"err":\{"name":"Error","at":\[/)
  assert.match(logged, /"err":\{"code":"42703"/)
  assert.doesNotMatch(logged, /secret/i)
  // PostgreSQL logs the text of a failed query, but not its values.
  assert.ok(query.mock.callCount() >= 4)
  for (const { arguments: [sql] } of query.mock.calls) assert.doesNotMatch(String(sql), /secret/i)
})
