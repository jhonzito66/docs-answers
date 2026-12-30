import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { cp, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { createPool, transaction } from '../../src/db.ts'
import { migrate } from '../../src/migrate.ts'
import { testDatabase } from './helpers.ts'

const pool = await testDatabase()
after(() => pool.end())

const emptyDatabase = () => pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public')
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')
const vector = (length: number) => JSON.stringify(Array.from({ length }, () => 0.5))

async function insert(table: string, row: Record<string, unknown>) {
  const columns = Object.keys(row)
  const { rows } = await pool.query(
    `INSERT INTO ${table} (${columns.join()}) VALUES (${columns.map((_, i) => `$${i + 1}`).join()}) RETURNING *`,
    Object.values(row),
  )
  return rows[0]
}

function insertDocument(changes: Record<string, unknown> = {}) {
  const text = randomUUID()
  return insert('documents', { title: 'A', format: 'markdown', text, text_sha256: sha256(text), index_key: 'k', ...changes })
}

const insertPassage = (document_id: string, changes: Record<string, unknown> = {}) =>
  insert('passages', { document_id, position: 0, heading: '', start_at: 0, end_at: 4, body: 'body', embedding: vector(384), ...changes })

async function snapshot() {
  const tables = ['schema_migrations', 'documents', 'passages']
  return Promise.all(tables.map(async (table) => (await pool.query(`SELECT * FROM ${table} ORDER BY 1`)).rows))
}

test('migrating again changes nothing', async () => {
  await insertPassage((await insertDocument()).id)
  const before = await snapshot()
  assert.ok(before.every((rows) => rows.length > 0))
  await migrate(pool)
  assert.deepEqual(await snapshot(), before)
})

test('several migrations at once, from an empty database, apply each file once', async () => {
  await emptyDatabase()
  await Promise.all(Array.from({ length: 5 }, () => migrate(pool)))
  assert.equal((await pool.query('SELECT * FROM schema_migrations')).rowCount, 1)
})

test('an old database gets only the new file, and a file that stops in the middle leaves nothing', async () => {
  await insertPassage((await insertDocument()).id)
  const before = await snapshot()
  const folder = await mkdtemp(join(tmpdir(), 'migrations-'))
  try {
    await cp(new URL('../../db/', import.meta.url), folder, { recursive: true })
    const run = async (sql: string) => {
      await writeFile(join(folder, '999_next.sql'), sql)
      await migrate(pool, pathToFileURL(`${folder}/`))
    }
    const half = 'CREATE TABLE next (id int); DELETE FROM documents;'
    await assert.rejects(run(`${half} SELECT 1/0`), /division by zero/)
    assert.deepEqual(await snapshot(), before)
    // Stops later: after the whole file, when its name is recorded.
    await assert.rejects(run(`${half} ALTER TABLE schema_migrations ADD CONSTRAINT stop CHECK (name < '999')`), { constraint: 'stop' })
    assert.deepEqual(await snapshot(), before)

    await run('CREATE TABLE next (id int)') // Fails if the first try left the table.
    const [files, ...data] = await snapshot()
    assert.deepEqual(files!.map((row) => row.name), [...before[0]!.map((row) => row.name), '999_next.sql'])
    assert.deepEqual(data, before.slice(1))
  } finally {
    await rm(folder, { recursive: true })
    await emptyDatabase()
    await migrate(pool)
  }
})

test('tables made in another schema can be removed without removing the vector type', async () => {
  await emptyDatabase()
  await pool.query('DROP SCHEMA IF EXISTS other CASCADE; CREATE SCHEMA other') // A killed run leaves it behind.
  const url = new URL(process.env.TEST_DATABASE_URL!)
  url.searchParams.set('options', '-c search_path=other,public')
  const other = createPool(url.href)
  try {
    await migrate(other)
  } finally {
    await other.end()
    await pool.query('DROP SCHEMA other CASCADE')
  }
  assert.equal((await pool.query("SELECT to_regtype('public.vector') AS type")).rows[0].type, 'vector')
  await migrate(pool)
})

test('tests refuse a database whose name does not end in _test', async () => {
  const url = new URL(process.env.TEST_DATABASE_URL!)
  url.pathname = '/postgres'
  // If the guard ever breaks, this test must fail without erasing anything.
  url.searchParams.set('options', '-c default_transaction_read_only=on')
  await assert.rejects(testDatabase(url.href), /Refusing to erase database "postgres"/)
})

test('tests fail when TEST_DATABASE_URL is missing', async () => {
  await assert.rejects(testDatabase(''), /TEST_DATABASE_URL is not set/)
})

test('a connection lost during a transaction rejects without ending the process', async () => {
  await assert.rejects(transaction(pool, (client) => client.query('SELECT pg_terminate_backend(pg_backend_pid())')))
  assert.equal((await pool.query('SELECT 1')).rowCount, 1)
})

test('a transaction that cannot commit rejects, even if the failed query was swallowed', async () => {
  await assert.rejects(transaction(pool, (client) => client.query('SELECT 1/0').catch(() => 'swallowed')), /rolled back/)
})

test('a new document starts at version 1', async () => {
  assert.equal((await insertDocument()).version, 1)
})

test('the same text cannot be there twice', async () => {
  const text = 'Same text, with ç and 🙂'
  const same = { text, text_sha256: sha256(text) }
  await insertDocument(same)
  await assert.rejects(insertDocument({ ...same, title: 'B', format: 'text' }), { constraint: 'documents_text_sha256_key' })

  const other = await insertDocument()
  await assert.rejects(pool.query('UPDATE documents SET text = $2, text_sha256 = $3 WHERE id = $1', [other.id, text, same.text_sha256]),
    { constraint: 'documents_text_sha256_key' })
  // A wrong or forgotten hash would go around the rule.
  await assert.rejects(pool.query('UPDATE documents SET text = $2 WHERE id = $1', [other.id, text]), { constraint: 'hash_is_of_text' })
})

test('a title has 1 to 200 characters', async () => {
  for (const title of ['', 'a'.repeat(201)]) {
    await assert.rejects(insertDocument({ title }), { constraint: 'documents_title_check' }, `${title.length}`)
  }
  await insertDocument({ title: 'a' })
  await insertDocument({ title: '🙂'.repeat(200) })
})

test('the format is markdown or text', async () => {
  await insertDocument({ format: 'text' })
  for (const format of ['pdf', 'Markdown', '']) {
    await assert.rejects(insertDocument({ format }), { constraint: 'documents_format_check' }, format)
  }
})

test('an empty document is refused', async () => {
  await assert.rejects(insertDocument({ text: '', text_sha256: sha256('') }), { constraint: 'documents_text_check' })
})

test('only the source of a document may be missing', async () => {
  for (const column of ['title', 'format', 'text', 'text_sha256', 'version', 'index_key', 'created_at', 'updated_at']) {
    await assert.rejects(insertDocument({ [column]: null }), { code: '23502', column }, column)
  }
  assert.equal((await insertDocument()).source, null)
})

test('no part of a passage may be missing', async () => {
  const { id } = await insertDocument()
  for (const column of ['document_id', 'position', 'heading', 'start_at', 'end_at', 'body', 'embedding']) {
    await assert.rejects(insertPassage(id, { [column]: null }), { code: '23502', column }, column)
  }
})

test('a vector has exactly 384 numbers', async () => {
  const { id } = await insertDocument()
  for (const length of [383, 385]) {
    await assert.rejects(insertPassage(id, { embedding: vector(length) }), /expected 384 dimensions/, `${length}`)
  }
  await insertPassage(id)
})

test('a passage starts at 0 or later and ends after its start', async () => {
  const { id } = await insertDocument()
  for (const [start_at, end_at] of [[-1, 4], [4, 4], [5, 4]]) {
    await assert.rejects(insertPassage(id, { start_at, end_at }), { constraint: 'start_before_end' }, `${start_at} ${end_at}`)
  }
  await insertPassage(id, { start_at: 0, end_at: 1 })
})

test('a position is used once in a document', async () => {
  const { id } = await insertDocument()
  await insertPassage(id)
  await assert.rejects(insertPassage(id, { start_at: 4, end_at: 8 }), { constraint: 'passages_document_id_position_key' })
  await insertPassage(id, { position: 1 })
  await insertPassage((await insertDocument()).id)
})

test('a passage needs a document and is removed with it', async () => {
  await assert.rejects(insertPassage(randomUUID()), { constraint: 'passages_document_id_fkey' })
  const removed = await insertDocument()
  const kept = await insertDocument()
  await insertPassage(removed.id)
  await insertPassage(kept.id)
  await pool.query('DELETE FROM documents WHERE id = $1', [removed.id])
  const { rows } = await pool.query('SELECT document_id FROM passages WHERE document_id IN ($1, $2)', [removed.id, kept.id])
  assert.deepEqual(rows, [{ document_id: kept.id }])
})

test('the word index finds a passage by its heading and by its body, in other word forms', async () => {
  const passage = await insertPassage((await insertDocument()).id, { heading: 'Server > Uploads', body: 'The limits of requests' })
  await transaction(pool, async (client) => {
    await client.query('SET LOCAL enable_seqscan = off')
    for (const word of ['uploading', 'limited']) {
      const query = `SELECT id FROM passages WHERE words @@ to_tsquery('english', '${word}')`
      assert.deepEqual((await client.query(query)).rows, [{ id: passage.id }], word)
      assert.match(JSON.stringify((await client.query(`EXPLAIN ${query}`)).rows), /passages_words/)
    }
  })
})
