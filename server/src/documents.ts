import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox'
import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import type pg from 'pg'
import { Type } from 'typebox'
import { transaction } from './db.ts'
import type { Embedder } from './embedder.ts'
import { MODEL_REVISION } from './model-files.ts'
import { normalizeText, splitPassages, type Passage } from './passages.ts'
import {
  documentInputSchema, documentListSchema, documentSchema, documentSummarySchema, errorSchema, HttpError, idSchema, limits,
  replacementSchema, type AlreadyAddedDetails, type Document, type DocumentInput, type DocumentSummary, type Replacement,
} from './schema.ts'

export type DocumentDeps = { pool: pg.Pool; embedder: Embedder }

/**
 * Says how the stored passages were made. Raise the number when splitPassages, or the text that embed() gives to the model,
 * changes: the next start then prepares every document again. A test fails if you forget it.
 */
export const INDEX_KEY = `bge-small-en-v1.5@${MODEL_REVISION} rules-1`

const summaryColumns = 'id, title, format, version, source, created_at AS "createdAt", updated_at AS "updatedAt"'

type Checked = Pick<DocumentInput, 'title' | 'format' | 'text'> & { sha256: string; passages: Passage[] }

function check(input: DocumentInput): Checked {
  if (Buffer.byteLength(input.text) > limits.documentBytes) {
    throw new HttpError(413, 'text_too_large', `A document can have at most ${limits.documentBytes / 1000} KB.`)
  }
  const title = input.title.toWellFormed().trim()
  const text = normalizeText(input.text)
  if (title.includes('\0') || text.includes('\0')) {
    throw new HttpError(400, 'nul_character', 'This is not a text: it has a NUL character.')
  }
  if (!title) throw new HttpError(400, 'blank_title', 'Give the document a title.')
  if (text.startsWith('%PDF-')) throw new HttpError(400, 'pdf_not_supported', 'This is a PDF. Add Markdown or plain text.')
  const passages = splitPassages(text, input.format)
  if (!passages.length) throw new HttpError(400, 'empty_text', 'This document has no text.')
  if (passages.length > limits.passagesPerDocument) {
    throw new HttpError(413, 'too_many_passages',
      `This document has ${passages.length} short sections, and the limit is ${limits.passagesPerDocument}. Split it into smaller documents.`)
  }
  return { title, format: input.format, text, sha256: createHash('sha256').update(text).digest('hex'), passages }
}

/** Slow. Call it before a transaction, so that nobody waits for a lock meanwhile. */
async function embed(embedder: Embedder, text: string, passages: Passage[]) {
  const bodies = passages.map(({ start, end }) => text.slice(start, end))
  const vectors = await embedder.embedPassages(passages.map(({ heading }, i) => (heading ? `${heading}\n${bodies[i]}` : bodies[i]!)))
  return passages.map((passage, i) => ({ ...passage, body: bodies[i]!, vector: vectors[i]! }))
}
type Embedded = Awaited<ReturnType<typeof embed>>

/** One at a time until the end of the transaction: without this, two requests could both add the last allowed document. */
const lockWrites = (client: pg.PoolClient) => client.query('SELECT pg_advisory_xact_lock(20261230)') // migrate.ts uses 20261229.

async function refuseKnownText(db: pg.Pool | pg.PoolClient, sha256: string, except?: string) {
  const { rows } = await db.query('SELECT id FROM documents WHERE text_sha256 = $1 AND id IS DISTINCT FROM $2::uuid', [sha256, except])
  if (rows[0]) {
    const details: AlreadyAddedDetails = { id: rows[0].id }
    throw new HttpError(409, 'already_added', 'A document with this text is already here.', details)
  }
}

async function countDocuments(db: pg.Pool | pg.PoolClient): Promise<number> {
  return (await db.query('SELECT count(*)::int AS count FROM documents')).rows[0].count
}

async function refuseAddition(db: pg.Pool | pg.PoolClient, sha256: string) {
  await refuseKnownText(db, sha256)
  if ((await countDocuments(db)) >= limits.documents) {
    throw new HttpError(409, 'too_many_documents', `There can be at most ${limits.documents} documents. Remove one first.`)
  }
}

async function refuseOldVersion(db: pg.Pool | pg.PoolClient, id: string, version: number) {
  const { rows } = await db.query('SELECT version FROM documents WHERE id = $1 FOR UPDATE', [id])
  if (!rows[0]) throw notFound()
  if (rows[0].version !== version) {
    throw new HttpError(409, 'stale_version', 'This document changed after you opened it. Open it again.')
  }
}

const notFound = () => new HttpError(404, 'not_found', 'This document does not exist.')

async function insertDocument(client: pg.PoolClient, document: Checked, passages: Embedded, source: string | null) {
  const { rows } = await client.query(
    `INSERT INTO documents (title, format, text, text_sha256, source, index_key) VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING ${summaryColumns}`,
    [document.title, document.format, document.text, document.sha256, source, INDEX_KEY],
  )
  await insertPassages(client, rows[0].id, passages)
  return rows[0] as DocumentSummary
}

async function insertPassages(client: pg.PoolClient, documentId: string, passages: Embedded) {
  await client.query(
    `INSERT INTO passages (document_id, position, heading, start_at, end_at, body, embedding)
     SELECT $1, * FROM unnest($2::int[], $3::text[], $4::int[], $5::int[], $6::text[], $7::vector[])`,
    [
      documentId, passages.map((_, i) => i), passages.map(({ heading }) => heading), passages.map(({ start }) => start),
      passages.map(({ end }) => end), passages.map(({ body }) => body), passages.map(({ vector }) => JSON.stringify(vector)),
    ],
  )
}

async function addDocument({ pool, embedder }: DocumentDeps, input: DocumentInput): Promise<DocumentSummary> {
  const document = check(input)
  await refuseAddition(pool, document.sha256) // Only saves time. The check that counts is the one under the lock.
  const passages = await embed(embedder, document.text, document.passages)
  return transaction(pool, async (client) => {
    await lockWrites(client)
    await refuseAddition(client, document.sha256)
    return insertDocument(client, document, passages, null)
  })
}

async function replaceDocument({ pool, embedder }: DocumentDeps, id: string, input: Replacement): Promise<DocumentSummary> {
  const document = check(input)
  const refuse = async (db: pg.Pool | pg.PoolClient) => {
    await refuseOldVersion(db, id, input.version)
    await refuseKnownText(db, document.sha256, id)
  }
  await refuse(pool) // Only saves time, as above.
  const passages = await embed(embedder, document.text, document.passages)
  return transaction(pool, async (client) => {
    await lockWrites(client)
    await refuse(client)
    const { rows } = await client.query(
      // With another text it is no longer the bundled document.
      `UPDATE documents SET title = $2, format = $3, text = $4, text_sha256 = $5, index_key = $6, version = version + 1,
         updated_at = now(), source = CASE WHEN text_sha256 = $5 THEN source END
       WHERE id = $1 RETURNING ${summaryColumns}`,
      [id, document.title, document.format, document.text, document.sha256, INDEX_KEY],
    )
    await client.query('DELETE FROM passages WHERE document_id = $1', [id])
    await insertPassages(client, id, passages)
    return rows[0]
  })
}

/**
 * Runs before the port opens. Adds the bundled documents if there are none, then prepares again each document whose passages
 * were made with another model or other rules. Safe to stop at any point and to run in two processes: both may do the slow
 * part, but only one writes.
 */
export async function prepareDocuments({ pool, embedder }: DocumentDeps): Promise<void> {
  const { rows: [found] } = await pool.query(
    'SELECT count(*)::int AS total, count(*) FILTER (WHERE index_key <> $1)::int AS old FROM documents', [INDEX_KEY])
  if (!found.total || found.old) console.log('Preparing the documents. This can take a minute or more.')
  if (!found.total) await addBundledDocuments({ pool, embedder })
  for (;;) {
    const { rows: [old] } = await pool.query('SELECT id, version, format, text FROM documents WHERE index_key <> $1 LIMIT 1', [INDEX_KEY])
    if (!old) return
    const passages = await embed(embedder, old.text, splitPassages(old.text, old.format))
    await transaction(pool, async (client) => {
      const { rowCount } = await client.query(
        'UPDATE documents SET index_key = $1 WHERE id = $2 AND version = $3 AND index_key <> $1', [INDEX_KEY, old.id, old.version])
      if (!rowCount) return // Another process prepared, replaced or removed it meanwhile.
      await client.query('DELETE FROM passages WHERE document_id = $1', [old.id])
      await insertPassages(client, old.id, passages)
    })
  }
}

async function addBundledDocuments({ pool, embedder }: DocumentDeps) {
  const folder = new URL('../../corpus/fastify/', import.meta.url)
  const names = (await readdir(folder)).filter((name) => name.endsWith('.md') && name !== 'SOURCE.md').sort()
  const ready: { document: Checked; passages: Embedded; source: string }[] = []
  for (const name of names) {
    const title = name.slice(0, -'.md'.length).replaceAll('-', ' ')
    const document = check({ title, format: 'markdown', text: await readFile(new URL(name, folder), 'utf8') })
    ready.push({ document, passages: await embed(embedder, document.text, document.passages), source: `corpus/fastify/${name}` })
  }
  await transaction(pool, async (client) => {
    await lockWrites(client)
    if (await countDocuments(client)) return // Another process was faster.
    for (const { document, passages, source } of ready) await insertDocument(client, document, passages, source)
  })
}

export const documentRoutes: FastifyPluginAsyncTypebox<DocumentDeps> = async (app, deps) => {
  const { pool } = deps
  const errors = { '4xx': errorSchema, '5xx': errorSchema }
  const inputErrors = '400 `invalid_request`, `empty_text`, `blank_title`, `nul_character`, `not_utf8`, `pdf_not_supported`; ' +
    '409 `already_added` (`details.id` is the document with this text); 413 `text_too_large`, `too_many_passages`'

  app.get('/documents', {
    schema: { summary: 'List the documents, without their text', response: { 200: documentListSchema, ...errors } },
  }, async () => ({
    documents: (await pool.query(`SELECT ${summaryColumns} FROM documents ORDER BY created_at, title, id`)).rows,
  }))

  app.post('/documents', {
    schema: {
      summary: 'Add a document',
      description: 'The document can be found as soon as this request ends, which can take many seconds for a long text. Vector search ' +
        'reads the first 512 tokens of each passage, which in English is nearly always all of it; full text search reads everything. ' +
        `There can be at most ${limits.documents} documents, and ${limits.passagesPerDocument.toLocaleString('en')} passages in each: a passage ends at ` +
        `each heading and after 1,000 characters at the latest. Errors: ${inputErrors}; ` +
        '409 `too_many_documents`.',
      body: documentInputSchema,
      response: { 201: documentSummarySchema, ...errors },
    },
  }, async (request, reply) => reply.code(201).send(await addDocument(deps, request.body)))

  app.get('/documents/:id', {
    schema: {
      summary: 'Read a document',
      description: 'Positions in a document are JavaScript string indexes into `text`. Errors: 404 `not_found`.',
      params: idSchema,
      response: { 200: documentSchema, ...errors },
    },
  }, async (request) => {
    const { rows } = await pool.query(`SELECT ${summaryColumns}, text FROM documents WHERE id = $1`, [request.params.id])
    if (!rows[0]) throw notFound()
    return rows[0] as Document
  })

  app.put('/documents/:id', {
    schema: {
      summary: 'Replace a document',
      description: `Errors: 404 \`not_found\`; 409 \`stale_version\`; ${inputErrors}.`,
      params: idSchema,
      body: replacementSchema,
      response: { 200: documentSummarySchema, ...errors },
    },
  }, (request) => replaceDocument(deps, request.params.id, request.body))

  app.delete('/documents/:id', {
    schema: {
      summary: 'Remove a document',
      description: 'If no document is left, the next start adds the bundled ones again. Errors: 404 `not_found`.',
      params: idSchema,
      response: { 204: Type.Null({ description: 'Removed' }), ...errors },
    },
  }, async (request, reply) => {
    const { rowCount } = await pool.query('DELETE FROM documents WHERE id = $1', [request.params.id])
    if (!rowCount) throw notFound()
    return reply.code(204).send(null)
  })
}
