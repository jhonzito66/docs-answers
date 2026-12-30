import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { readdirSync } from 'node:fs'
import { Agent, request } from 'node:http'
import { after, beforeEach, test, type TestContext } from 'node:test'
import { setTimeout } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import pg from 'pg'
import { createApp } from '../../src/app.ts'
import { INDEX_KEY, prepareDocuments } from '../../src/documents.ts'
import { inTurns, type Embedder } from '../../src/embedder.ts'
import type { DocumentSummary } from '../../src/schema.ts'
import { testDatabase } from './helpers.ts'

const pool = await testDatabase()
/** Runs in the middle of each addition or replacement, while the model would work. */
let whileEmbedding: (texts: string[]) => unknown = () => {}
const embedder: Embedder = {
  async embedPassages(texts) {
    await whileEmbedding(texts)
    return texts.map((text) => Array.from({ length: 384 }, (_, i) => (i === text.length % 384 ? 1 : 0)))
  },
  embedQuestion: () => Promise.reject(new Error('Not used here')),
}
let logged = ''
const app = createApp({ pool, embedder, mode: 'passages' }, { write: (line) => void (logged += line) })

after(async () => {
  await app.close()
  await pool.end()
})
beforeEach(async () => {
  whileEmbedding = () => {}
  await pool.query('DELETE FROM documents')
})

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE'
async function call(method: Method, path: string, payload?: object | string | Buffer, headers: Record<string, string> = {}) {
  const response = await app.inject({
    method, url: `/api/v1${path}`, payload, headers: { host: 'localhost:3200', ...(payload ? { 'content-type': 'application/json' } : {}), ...headers },
  })
  return { status: response.statusCode, body: response.body ? response.json() : undefined, headers: response.headers }
}
const document = (changes: object = {}) => ({ title: 'A', format: 'markdown', text: `# Title\n\nText ${randomUUID()}`, ...changes })
async function add(changes: object = {}): Promise<DocumentSummary> {
  const { status, body } = await call('POST', '/documents', document(changes))
  assert.equal(status, 201, JSON.stringify(body))
  return body
}
async function assertError(response: ReturnType<typeof call>, status: number, code: string, message?: string) {
  const { status: found, body } = await response
  assert.deepEqual([found, body.error?.code], [status, code], message)
  return body.error
}
/** The status or error code of each response, sorted. */
const outcomes = (answers: Awaited<ReturnType<typeof call>>[]) =>
  answers.map(({ status, body }) => String(body.error?.code ?? status)).sort()
const rows = async (sql: string, values: unknown[] = []) => (await pool.query(sql, values)).rows
const count = async (table: string) => (await rows(`SELECT count(*)::int AS count FROM ${table}`))[0].count
const insertMany = (amount: number) => pool.query(
  `INSERT INTO documents (title, format, text, text_sha256, index_key)
   SELECT 'A', 'text', 'x' || i, encode(sha256(convert_to('x' || i, 'UTF8')), 'hex'), $2 FROM generate_series(1, $1) i`, [amount, INDEX_KEY])
/** Every stored passage is the slice of its document, in order, and every document has some. */
async function assertPassagesFit() {
  for (const { text, passages } of await rows(`SELECT text, (SELECT json_agg(p ORDER BY position) FROM passages p WHERE document_id = d.id) AS passages FROM documents d`)) {
    assert.ok(passages?.length)
    for (const [i, { position, start_at, end_at, body }] of passages.entries()) {
      assert.equal(position, i)
      assert.equal(body, text.slice(start_at, end_at))
    }
  }
}

// Adding, reading, removing

test('adds a document with its passages, reads it, lists it and removes it', async () => {
  const added = await add({ title: ' Limits \n', text: '\uFEFF# Server\r\n\r\nFirst 😀\r\n\r\n## Limit\r\n\r\nSecond' })
  const text = '# Server\n\nFirst 😀\n\n## Limit\n\nSecond'
  assert.equal(added.title, 'Limits')
  assert.deepEqual([added.format, added.version, added.source], ['markdown', 1, null])
  assert.ok(Date.parse(added.createdAt))
  assert.deepEqual((await call('GET', `/documents/${added.id}`)).body, { ...added, text })
  assert.deepEqual((await call('GET', '/documents')).body, { documents: [added] })
  assert.deepEqual(await rows('SELECT position, heading, body, vector_dims(embedding) AS size FROM passages ORDER BY position'), [
    { position: 0, heading: 'Server', body: '# Server\n\nFirst 😀', size: 384 },
    { position: 1, heading: 'Server > Limit', body: '## Limit\n\nSecond', size: 384 },
  ])
  await assertPassagesFit()

  const removed = await call('DELETE', `/documents/${added.id}`)
  assert.deepEqual([removed.status, removed.body], [204, undefined])
  assert.deepEqual([await count('documents'), await count('passages')], [0, 0])
  for (const method of ['GET', 'DELETE'] as const) await assertError(call(method, `/documents/${added.id}`), 404, 'not_found')
})

test('the model reads the path of headings with each passage', async () => {
  let seen: string[] = []
  whileEmbedding = (texts) => { seen = texts }
  await add({ text: 'Before\n\n# Server\n\nText' })
  assert.deepEqual(seen, ['Before', 'Server\n# Server\n\nText'])
})

test('each refused document gives its own error and stores nothing', async () => {
  const json = (text: string) => JSON.stringify(document({ text: 'MARK' })).replace('MARK', text)
  const cases: [string, number, string, object | string | Buffer][] = [
    ['empty', 400, 'empty_text', document({ text: '' })],
    ['only space', 400, 'empty_text', document({ text: '\uFEFF \r\n\t' })],
    ['over 200 KB', 413, 'text_too_large', document({ text: 'x'.repeat(200_001) })],
    ['over 200 KB in UTF-8, not in characters', 413, 'text_too_large', document({ text: 'é'.repeat(100_001) })],
    ['a body over the limit of the server', 413, 'text_too_large', document({ text: 'x'.repeat(1_300_000) })],
    ['NUL', 400, 'nul_character', document({ text: 'a\0b' })],
    ['NUL in the title', 400, 'nul_character', document({ title: 'a\0b' })],
    ['not UTF-8', 400, 'not_utf8', Buffer.from(json('caf\xe9'), 'latin1')],
    ['PDF', 400, 'pdf_not_supported', document({ text: '%PDF-1.7\n...' })],
    ['too many sections', 413, 'too_many_passages', document({ text: '# a\n'.repeat(1001) })],
    ['blank title', 400, 'blank_title', document({ title: ' \u00A0\n' })],
    ['no title', 400, 'invalid_request', document({ title: '' })],
    ['long title', 400, 'invalid_request', document({ title: 'x'.repeat(201) })],
    ['unknown format', 400, 'invalid_request', document({ format: 'pdf' })],
    ['null is not a text', 400, 'invalid_request', document({ text: null })],
    ['unknown field', 400, 'invalid_request', document({ source: 'x' })],
    ['not JSON', 400, 'bad_request', '{'],
  ]
  whileEmbedding = () => assert.fail('The model was called')
  for (const [name, status, code, body] of cases) await assertError(call('POST', '/documents', body), status, code, name)
  await assertError(call('POST', '/documents', JSON.stringify(document()), { 'content-type': 'text/plain' }), 415, 'bad_request')
  assert.equal(await count('documents'), 0)
})

test('accepts a document and a title at their limits', async () => {
  await add({ text: 'é'.repeat(100_000), title: '😀'.repeat(200) })
  await add({ text: `a${'\u0001'.repeat(199_999)}` }) // The longest JSON for a text.
  await add({ text: '# a\n'.repeat(1000) })
  await assertPassagesFit()
})

test('the same text twice is refused with the id of the first, also at the same moment', async () => {
  const first = await add({ text: 'Same\ntext' })
  const error = await assertError(call('POST', '/documents', document({ title: 'B', text: '\uFEFFSame\r\ntext' })), 409, 'already_added')
  assert.deepEqual(error.details, { id: first.id })

  const answers = await Promise.all(Array.from({ length: 5 }, () => call('POST', '/documents', document({ text: 'Race' }))))
  assert.deepEqual(outcomes(answers), ['201', ...Array(4).fill('already_added')])
})

test('at most 100 documents, also when several arrive at the same moment', async () => {
  await insertMany(99)
  const answers = await Promise.all(Array.from({ length: 5 }, () => call('POST', '/documents', document())))
  assert.deepEqual(outcomes(answers), ['201', ...Array(4).fill('too_many_documents')])
  assert.equal(await count('documents'), 100)
  whileEmbedding = () => assert.fail('The model was called')
  await assertError(call('POST', '/documents', document()), 409, 'too_many_documents')
})

// Replacing

test('replaces a document and all its passages', async () => {
  const { id, createdAt } = await add({ text: '# One\n\n# Two\n\n# Three' })
  const { status, body } = await call('PUT', `/documents/${id}`, { version: 1, title: 'B', format: 'text', text: 'New' })
  assert.equal(status, 200)
  assert.deepEqual([body.id, body.version, body.title, body.format, body.createdAt], [id, 2, 'B', 'text', createdAt])
  assert.ok(body.updatedAt > createdAt)
  assert.deepEqual(await rows('SELECT body FROM passages'), [{ body: 'New' }])
  // The same text again, for example to change only the title, is not "already added".
  assert.equal((await call('PUT', `/documents/${id}`, { version: 2, title: 'C', format: 'text', text: 'New' })).body.version, 3)
})

test('a refused replacement changes nothing', async () => {
  const other = await add({ text: 'Other' })
  const { id } = await add({ text: 'Mine' })
  const put = (changes: object, to = id) => call('PUT', `/documents/${to}`, { ...document(), version: 1, ...changes })
  await assertError(put({ version: 2 }), 409, 'stale_version')
  await assertError(put({ version: undefined }), 400, 'invalid_request')
  await assertError(put({ text: 'a\0' }), 400, 'nul_character')
  await assertError(put({}, randomUUID()), 404, 'not_found')
  await assertError(put({}, 'not-an-id'), 400, 'invalid_request')
  assert.deepEqual((await assertError(put({ text: 'Other' }), 409, 'already_added')).details, { id: other.id })
  assert.deepEqual(await rows('SELECT text, version FROM documents ORDER BY text'), [{ text: 'Mine', version: 1 }, { text: 'Other', version: 1 }])
  await assertPassagesFit()
})

test('of two replacements of the same version, the second is refused', async () => {
  const { id } = await add()
  const put = () => call('PUT', `/documents/${id}`, { ...document(), version: 1 })
  const answers = await Promise.all([put(), put(), put()])
  assert.deepEqual(outcomes(answers), ['200', 'stale_version', 'stale_version'])
  await assertPassagesFit()

  whileEmbedding = () => pool.query('DELETE FROM documents')
  await assertError(call('PUT', `/documents/${id}`, { ...document(), version: 2 }), 404, 'not_found')
  assert.equal(await count('passages'), 0)
})

test('two documents cannot get the same text at the same moment', async () => {
  const [a, b] = [await add(), await add()]
  const answers = await Promise.all([a, b].map(({ id }) => call('PUT', `/documents/${id}`, { ...document({ text: 'Same' }), version: 1 })))
  assert.deepEqual(outcomes(answers), ['200', 'already_added'])
})

test('during replacements, one query sees passages of one version only', async () => {
  const text = (version: number) => Array.from({ length: 30 }, () => `# Part\n\nversion ${version}`).join('\n\n')
  const { id } = await add({ text: text(1) })
  let done = false
  const reader = (async () => {
    let reads = 0
    for (; !done; reads++) {
      const found = await rows('SELECT version, body FROM documents d JOIN passages p ON p.document_id = d.id')
      assert.equal(found.length, 30)
      for (const { version, body } of found) assert.equal(body, `# Part\n\nversion ${version}`)
    }
    return reads
  })()
  try {
    for (let version = 1; version <= 30; version++) {
      assert.equal((await call('PUT', `/documents/${id}`, { ...document({ text: text(version + 1) }), version })).status, 200)
    }
  } finally {
    done = true
  }
  assert.ok((await reader) >= 10)
})

// Bundled documents and the start

const corpus = new URL('../../../corpus/fastify/', import.meta.url)
const bundledNames = readdirSync(corpus).filter((name) => !['SOURCE.md', 'LICENSE'].includes(name))
const prepare = (db = pool) => prepareDocuments({ pool: db, embedder })

test('the first start adds the bundled documents, and the next one changes nothing', async () => {
  await prepare()
  const { documents } = (await call('GET', '/documents')).body as { documents: DocumentSummary[] }
  assert.equal(documents.length, 20)
  assert.deepEqual(new Set(documents.map(({ source }) => source)), new Set(bundledNames.map((name) => `corpus/fastify/${name}`)))
  assert.ok(documents.some(({ title }) => title === 'Validation and Serialization'))
  await assertPassagesFit()
  whileEmbedding = () => assert.fail('The model was called')
  await prepare()
  assert.deepEqual((await call('GET', '/documents')).body, { documents })
})

test('a removed or replaced bundled document does not come back, unless all are removed', async () => {
  await prepare()
  const { documents } = (await call('GET', '/documents')).body as { documents: DocumentSummary[] }
  await call('DELETE', `/documents/${documents[0]!.id}`)
  const put = async (id: string, version: number, text: string) =>
    (await call('PUT', `/documents/${id}`, { version, title: 'Mine', format: 'markdown', text })).body.source
  const { text } = (await call('GET', `/documents/${documents[1]!.id}`)).body
  assert.equal(await put(documents[1]!.id, 1, text), documents[1]!.source) // Only another title.
  assert.equal(await put(documents[1]!.id, 2, 'Mine'), null)
  await prepare()
  assert.equal(await count('documents'), 19)
  await pool.query('DELETE FROM documents')
  await prepare()
  assert.equal(await count('documents'), 20)
})

test('two first starts at once, with one connection, add the documents once', async () => {
  const small = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL, max: 1 })
  try {
    await Promise.all([prepare(small), prepare(small)])
  } finally {
    await small.end()
  }
  assert.equal(await count('documents'), 20)
  await assertPassagesFit()
})

test('a document added during the first start is kept, and nothing is added to it', async () => {
  whileEmbedding = async () => {
    whileEmbedding = () => {}
    await add()
  }
  await prepare()
  assert.equal(await count('documents'), 1)
})

const makeOld = () => pool.query("WITH old AS (UPDATE documents SET index_key = 'old') UPDATE passages SET body = 'old'")

test('the next start prepares every old document again, and no other', async () => {
  await add()
  await add({ title: 'B' })
  await makeOld()
  const current = await add({ title: 'C' })
  const [before] = await rows('SELECT array_agg(id) AS ids FROM passages WHERE document_id = $1', [current.id])
  const { documents } = (await call('GET', '/documents')).body
  await Promise.all([prepare(), prepare()])
  await assertPassagesFit()
  assert.deepEqual(await rows('SELECT DISTINCT index_key FROM documents'), [{ index_key: INDEX_KEY }])
  assert.deepEqual((await call('GET', '/documents')).body.documents, documents, 'version and dates stay')
  assert.deepEqual(await rows('SELECT array_agg(id) AS ids FROM passages WHERE document_id = $1', [current.id]), [before])
})

test('preparing again does not touch a document that another process replaces or removes meanwhile', async () => {
  const { id } = await add()
  await makeOld()
  const text = 'Newer'
  whileEmbedding = async () => {
    whileEmbedding = () => {}
    assert.equal((await call('PUT', `/documents/${id}`, { ...document({ text }), version: 1 })).status, 200)
    await makeOld() // As if the other process were an older version of the app.
  }
  await prepare()
  assert.deepEqual(await rows('SELECT body FROM passages'), [{ body: text }])

  await makeOld()
  whileEmbedding = () => pool.query('DELETE FROM documents')
  await prepare()
  assert.equal(await count('passages'), 0)
})

// It cannot see a change of MAX_TOKENS, or of how a vector is made from the model's output (which token, the scaling), in
// embedder.ts. Those need a new number in INDEX_KEY too.
test('the index key changes with the passages and with the text for the model', async () => {
  const hash = createHash('sha256')
  whileEmbedding = (texts) => void hash.update(JSON.stringify(texts))
  await prepare()
  for (const { text } of await rows(`SELECT json_agg(json_build_array(start_at, end_at) ORDER BY source COLLATE "C", position)::text AS text
    FROM passages p JOIN documents d ON d.id = document_id`)) hash.update(text)
  assert.deepEqual([INDEX_KEY, hash.digest('hex')], [
    'bge-small-en-v1.5@5c38ec7c405ec4b44b94cc5a9bb96e735b38267a rules-1',
    '6cbea6ed0c5c6b763e3ebb37cc69a460857cda1db1db337f79f35ffa6ca147d5',
  ],
    'If you changed how passages are made: raise the number in INDEX_KEY, then update both values here.')
})

// A process killed in the middle. It writes until the test lets it touch "passages", which the test has locked.

async function killWhileWriting(t: TestContext, work: string) {
  const file = (name: string) => JSON.stringify(new URL(`../../src/${name}.ts`, import.meta.url))
  const script = `
    import { createApp } from ${file('app')}
    import { createPool } from ${file('db')}
    import { prepareDocuments } from ${file('documents')}
    const pool = createPool(process.env.TEST_DATABASE_URL + '?application_name=child', {})
    const embedder = { embedPassages: async (texts) => texts.map(() => Array(384).fill(1)) }
    const app = createApp({ pool, embedder, mode: 'passages' })
    ${work}`
  const lock = await pool.connect()
  await lock.query('BEGIN; LOCK TABLE passages')
  const child = spawn(process.execPath, ['--input-type=module', '--eval', script], { stdio: ['ignore', 'ignore', 'inherit'] })
  t.after(() => child.kill('SIGKILL'))
  try {
    const waiting = "SELECT 1 FROM pg_stat_activity WHERE application_name = 'child' AND wait_event_type = 'Lock'"
    while (!(await rows(waiting)).length) assert.equal(child.exitCode, null, 'The child ended before it wrote a passage')
    child.kill('SIGKILL')
    assert.deepEqual(await once(child, 'exit'), [null, 'SIGKILL'])
  } finally {
    await lock.query('COMMIT')
    lock.release()
  }
  while ((await rows("SELECT 1 FROM pg_stat_activity WHERE application_name = 'child'")).length);
}

test('a process killed while it adds a document leaves nothing', { timeout: 20_000 }, async (t) => {
  await killWhileWriting(t, `await app.inject({ method: 'POST', url: '/api/v1/documents', headers: { host: 'localhost' },
    payload: { title: 'A', format: 'text', text: 'Half' } })`)
  assert.deepEqual([await count('documents'), await count('passages')], [0, 0])
  await add({ text: 'Half' })
})

test('a first start killed in the middle leaves nothing, and the next one adds all', { timeout: 20_000 }, async (t) => {
  await killWhileWriting(t, 'await prepareDocuments({ pool, embedder })')
  assert.deepEqual([await count('documents'), await count('passages')], [0, 0])
  await prepare()
  assert.equal(await count('documents'), 20)
})

test('a start killed while it prepares old documents again is finished by the next one', { timeout: 20_000 }, async (t) => {
  await add()
  await add()
  await makeOld()
  await killWhileWriting(t, 'await prepareDocuments({ pool, embedder })')
  assert.deepEqual(await rows('SELECT index_key, (SELECT body FROM passages WHERE document_id = d.id) AS body FROM documents d'),
    Array(2).fill({ index_key: 'old', body: 'old' }))
  await prepare()
  await assertPassagesFit()
  assert.deepEqual(await rows('SELECT DISTINCT index_key FROM documents'), [{ index_key: INDEX_KEY }])
})

test('ten additions at once open their database connections while the model blocks the process', { timeout: 20_000 }, async (t) => {
  // As in db.ts and with one slow CPU, but five times faster: 5 s for a connection, and 1 s for a batch.
  const slowPool = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL, connectionTimeoutMillis: 1_000 })
  let started = () => {}
  const working = new Promise<void>((resolve) => { started = resolve })
  const embedBatch = inTurns(async (texts: string[]) => {
    started()
    await new Promise(setImmediate) // The real model also lets the process breathe once for each batch.
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200) // Blocks, as the real model does.
    return embedder.embedPassages(texts)
  })
  const embedPassages = async (texts: string[]) => (await Promise.all(texts.map((text) => embedBatch([text])))).flat()
  const server = createApp({ pool: slowPool, embedder: { ...embedder, embedPassages }, mode: 'passages' })
  t.after(async () => {
    await server.close()
    await slowPool.end()
  })
  const post = async (text: string) => (await server.inject({
    method: 'POST', url: '/api/v1/documents', payload: document({ text }), headers: { host: 'localhost' },
  })).statusCode
  const first = post('# Title\n\nText\n\n'.repeat(12)) // Twelve batches.
  await working
  const others = Array.from({ length: 9 }, () => post(randomUUID()))
  assert.deepEqual(await Promise.all([first, ...others]), Array(10).fill(201))
})

// The server

test('refuses requests from other websites and for other hosts', async () => {
  const post = (headers: Record<string, string>) => call('POST', '/documents', document(), headers)
  for (const origin of ['https://evil.example', 'http://localhost:5173', 'http://localhost', 'null']) {
    await assertError(post({ origin }), 403, 'cross_site', origin)
  }
  const { id } = await add()
  for (const method of ['PUT', 'DELETE'] as const) {
    await assertError(call(method, `/documents/${id}`, undefined, { origin: 'https://evil.example' }), 403, 'cross_site')
  }
  for (const host of ['evil.example', 'localhost.evil.example', '127.0.0.1.evil.example:3200', '192.168.0.2']) {
    await assertError(call('GET', '/documents', undefined, { host }), 403, 'unknown_host', host)
    await assertError(post({ host, origin: `http://${host}` }), 403, 'unknown_host', host)
  }
  assert.equal((await app.inject({ url: '/docs/', headers: { host: 'evil.example' } })).statusCode, 403)
  assert.equal(await count('documents'), 1)
  for (const host of ['localhost:3200', '127.0.0.1:3200', '[::1]:3200', 'LOCALHOST']) {
    const { status, headers } = await post({ host, origin: `http://${host}` })
    assert.equal(status, 201, host)
    assert.equal(headers['access-control-allow-origin'], undefined)
  }
})

test('health, meta and unknown addresses', async () => {
  logged = ''
  assert.deepEqual((await call('GET', '/health')).body, { status: 'ok' })
  assert.equal(logged, '') // Docker asks every few seconds.
  assert.deepEqual((await call('GET', '/meta')).body, {
    mode: 'passages',
    answerModel: null,
    defaultSearch: 'full_text',
    limits: {
      documents: 100, documentBytes: 200_000, titleCharacters: 200, passagesPerDocument: 1000, questionCharacters: 500, foundPassages: 20,
      answerPassages: 5, answerTokens: 4000, paidCallsAtOnce: 1, paidCallsPerStart: 100,
    },
  })
  await assertError(call('GET', '/nothing'), 404, 'not_found')
  await assertError(call('GET', '/documents/%'), 400, 'bad_request')

  const noDatabase = new pg.Pool({ host: '127.0.0.1', port: 1 })
  const broken = createApp({ pool: noDatabase, embedder, mode: 'passages' }, { write: (line) => void (logged += line) })
  const response = await broken.inject({ url: '/api/v1/health', headers: { host: 'localhost' } })
  assert.deepEqual([response.statusCode, response.json().error.code], [503, 'database_unavailable'])
  assert.match(logged, /The database does not answer/)
  await broken.close()
})

test('the logs never hold document text, also after an error', async () => {
  const secret = 'SecretWord'
  logged = ''
  await add({ title: secret, text: secret })
  await call('GET', `/documents?question=${secret}`)
  await call('POST', '/documents', `{"text": "${secret}`)
  await call('POST', '/documents', document({ title: secret, format: secret }))
  // PostgreSQL repeats the whole row in the "detail" of this error.
  await pool.query(`ALTER TABLE documents ADD CONSTRAINT no_more CHECK (title <> 'Broken')`)
  try {
    const error = await assertError(call('POST', '/documents', document({ title: 'Broken', text: secret + secret })), 500, 'internal')
    assert.doesNotMatch(JSON.stringify(error), /Secret|no_more/)
  } finally {
    await pool.query('ALTER TABLE documents DROP CONSTRAINT no_more')
  }
  whileEmbedding = ([text]) => { throw new Error(`Cannot read ${text}\n    at ${secret} (secret.js:1)`) }
  await assertError(call('POST', '/documents', document({ text: `${secret} 3` })), 500, 'internal')

  assert.match(logged, /"err":\{"code":"23514","constraint":"no_more"\}/)
  assert.match(logged, /"err":\{"name":"Error","at":\[/)
  assert.match(logged, /"url":"\/api\/v1\/documents"/)
  assert.doesNotMatch(logged, /Secret/)
})

test('a stop during an addition finishes it, then ends in spite of the open connection', { timeout: 5_000 }, async (t) => {
  const server = createApp({ pool, embedder, mode: 'passages' })
  const agent = new Agent({ keepAlive: true })
  t.after(() => agent.destroy())
  const address = await server.listen({ host: '127.0.0.1', port: 0 })
  let closed: Promise<unknown> | undefined
  whileEmbedding = async () => {
    closed = server.close()
    await setTimeout(100) // close() looks for idle connections now, and this one is not idle yet.
  }
  const outgoing = request(`${address}/api/v1/documents`, { agent, method: 'POST', headers: { 'content-type': 'application/json' } })
  outgoing.end(JSON.stringify(document()))
  const [response] = await once(outgoing, 'response')
  response.resume()
  assert.equal(response.statusCode, 201)
  await closed
  assert.equal(await count('documents'), 1)
})

test('the OpenAPI file is the committed one and lists every route', async (t) => {
  const { body } = await call('GET', '/openapi.json')
  const routes = Object.entries<object>(body.paths).flatMap(([path, methods]) => Object.keys(methods).map((method) => `${method} ${path}`))
  assert.deepEqual(routes.sort(), [
    'delete /api/v1/documents/{id}', 'get /api/v1/documents', 'get /api/v1/documents/{id}', 'get /api/v1/health', 'get /api/v1/meta',
    'get /api/v1/openapi.json', 'post /api/v1/answers', 'post /api/v1/documents', 'post /api/v1/search', 'put /api/v1/documents/{id}',
  ])
  // Not a full validation: no validator for OpenAPI is installed.
  assert.match(body.openapi, /^3\.1\.\d$/)
  for (const [path, methods] of Object.entries<Record<string, any>>(body.paths)) {
    for (const { parameters = [], responses } of Object.values(methods)) {
      const names = parameters.map((parameter: { name: string; in: string; required: boolean }) => {
        assert.deepEqual([parameter.in, parameter.required], ['path', true])
        return `{${parameter.name}}`
      })
      assert.deepEqual(path.match(/\{.+?\}/g) ?? [], names)
      for (const [status, { description }] of Object.entries<{ description: string }>(responses)) {
        assert.match(status, /^[1-5](\d\d|XX)$/)
        assert.equal(typeof description, 'string')
      }
    }
  }
  // To update the file: node --test --test-update-snapshots server/test/db/documents.test.ts
  t.assert.fileSnapshot(body, fileURLToPath(new URL('../../../docs/openapi.json', import.meta.url)))
})

test('/docs has its own content security policy, and the API keeps the strict one', async () => {
  const page = await app.inject({ url: '/docs/', headers: { host: 'localhost' } })
  assert.equal(page.statusCode, 200)
  assert.match(String(page.headers['content-security-policy']), /style-src 'self' 'unsafe-inline'/)
  assert.doesNotMatch(String((await call('GET', '/health')).headers['content-security-policy']), /unsafe/)
})
