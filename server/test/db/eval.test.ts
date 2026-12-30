import assert from 'node:assert/strict'
import { after, beforeEach, test } from 'node:test'
import type { Embedder } from '../../src/embedder.ts'
import { measure, type Question } from '../../src/eval.ts'
import { testDatabase } from './helpers.ts'

const pool = await testDatabase()
after(() => pool.end())

// A person's own document with an old index_key: preparing documents in the wrong schema would change it.
beforeEach(() => pool.query(`DROP SCHEMA IF EXISTS eval CASCADE; DELETE FROM documents;
  INSERT INTO documents (title, format, text, text_sha256, index_key)
  VALUES ('Mine', 'text', 'listen', encode(sha256(convert_to('listen', 'UTF8')), 'hex'), 'old');
  INSERT INTO passages (document_id, position, heading, start_at, end_at, body, embedding)
  SELECT id, 0, '', 0, 6, 'listen', array_fill(1, ARRAY[384])::vector FROM documents`))

const embedder: Embedder = {
  embedPassages: async (texts) => texts.map(() => Array<number>(384).fill(1)),
  embedQuestion: async () => Array<number>(384).fill(1),
}
// Invented for this test. The quotes are real lines of the documents.
const ask = (question: string, ...quotes: [file: string, quote: string][]): Question =>
  ({ id: question, question, set: 'practice', wording: 'same', accepted: quotes.map(([file, quote]) => ({ source: `corpus/fastify/${file}.md`, quote })) })

const library = async () => (await pool.query(`SELECT to_jsonb(d) AS document, to_jsonb(p) AS passage,
  (SELECT json_agg(m ORDER BY name) FROM schema_migrations m) AS migrations FROM documents d JOIN passages p ON document_id = d.id`)).rows
const schemas = async () => (await pool.query("SELECT 1 FROM pg_namespace WHERE nspname = 'eval'")).rowCount

test('measures the bundled documents and leaves the library of the person as it was', async () => {
  const before = await library()
  const { positions, passages, cutQuotes } = await measure(process.env.TEST_DATABASE_URL!, embedder, [
    ask('fluent-json-stringify', ['Hooks', 'no such text'], ['Hooks', '# Hooks']),
    ask('xyzzy', ['Hooks', '# Hooks']),
  ])
  assert.ok(passages > 500, `${passages} passages`)
  assert.equal(cutQuotes, 1)
  assert.equal(positions[1]!.full_text, null)
  assert.deepEqual(await library(), before)
  assert.equal(before.length, 1)
  assert.equal(await schemas(), 0)
})

test('needs the whole quote and its own document', async () => {
  const quote = '## Request/Reply Hooks'
  const found = async (...quotes: [string, string][]) =>
    (await measure(process.env.TEST_DATABASE_URL!, embedder, [ask('Request/Reply Hooks', ...quotes)])).positions[0]!.full_text
  assert.notEqual(await found(['Hooks', quote]), null)
  assert.equal(await found(['Routes', quote]), null)
  assert.equal(await found(['Hooks', `${quote} and more`]), null)
})

test('a run that fails or was stopped does not touch the library, and the next one works', async () => {
  const before = await library()
  let calls = 0
  const failing = { ...embedder, embedPassages: async (texts: string[]) => {
    if (++calls === 3) throw new Error('Stopped')
    return embedder.embedPassages(texts)
  } }
  await assert.rejects(measure(process.env.TEST_DATABASE_URL!, failing, []), /Stopped/)
  assert.equal(await schemas(), 0)
  await pool.query('CREATE SCHEMA eval; CREATE TABLE eval.documents (left_behind int)') // As after a SIGKILL.
  await measure(process.env.TEST_DATABASE_URL!, embedder, [])
  assert.deepEqual(await library(), before)
})

test('refuses to run beside another evaluation', async () => {
  let second: Promise<unknown> | undefined
  const slow = { ...embedder, embedPassages: async (texts: string[]) => {
    second ??= assert.rejects(measure(process.env.TEST_DATABASE_URL!, embedder, []), /Another evaluation is running/)
    await second
    return embedder.embedPassages(texts)
  } }
  await measure(process.env.TEST_DATABASE_URL!, slow, [])
  assert.ok(second)
})
