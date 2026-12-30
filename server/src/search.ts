import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox'
import type { DocumentDeps } from './documents.ts'
import { errorSchema, HttpError, limits, searchInputSchema, searchResultSchema, type FoundPassage, type SearchMode } from './schema.ts'

/** Kept by the rule and the held-out result in evaluation/README.md: no other search won clearly. */
export const DEFAULT_SEARCH: SearchMode = 'full_text'

/** Saved in every result file of the evaluation. 1 in ts_rank_cd divides the score by 1 + the logarithm of the length. */
export const searchSettings = { listLength: limits.foundPassages, lengthNormalization: 1, fusionConstant: 60 }

// Each list is the best 20 passages of one kind of search, numbered from 1. Equal scores are sorted by id in SQL: in JavaScript
// an id is a string, and "10" comes before "9". `value` is the placeholder of the question or of its vector.

// The words come from to_tsvector and are quoted by PostgreSQL itself, so the cast to tsquery never sees the question. An error
// in that cast would write the question to the log of the database. No words left gives NULL, which matches nothing.
const byWords = (value: string) => `(
  SELECT id, row_number() OVER (ORDER BY ts_rank_cd(words, query, ${searchSettings.lengthNormalization}) DESC, id) AS place
  FROM passages, (SELECT string_agg(array_to_tsvector(ARRAY[lexeme])::text, ' | ')::tsquery AS query
                  FROM unnest(to_tsvector('english', ${value}::text))) AS question
  WHERE words @@ query ORDER BY place LIMIT ${searchSettings.listLength})`

// Reads every vector: exact, and fast enough for this many passages.
const byMeaning = (value: string) => `(
  SELECT id, row_number() OVER (ORDER BY embedding <=> ${value}::vector, id) AS place
  FROM passages ORDER BY place LIMIT ${searchSettings.listLength})`

/** The passages that fit best, best first. At most 20. */
export async function search({ pool, embedder }: DocumentDeps, question: string, mode: SearchMode, limit: number): Promise<FoundPassage[]> {
  if (question.includes('\0')) throw new HttpError(400, 'nul_character', 'This is not a text: it has a NUL character.')
  if (!question.trim()) throw new HttpError(400, 'blank_question', 'Write a question.')

  const values: unknown[] = [limit]
  const lists: string[] = []
  if (mode !== 'vector') lists.push(byWords(`$${values.push(question)}`))
  if (mode !== 'full_text') lists.push(byMeaning(`$${values.push(JSON.stringify(await embedder.embedQuestion(question)))}`))

  // One statement, so that a document replaced or removed meanwhile is seen whole or not at all. The sum is Reciprocal Rank
  // Fusion, with its usual constant 60. With a single list it keeps the order of that list.
  const { rows } = await pool.query(
    `WITH best AS (
       SELECT id, sum(1.0 / (${searchSettings.fusionConstant} + place)) AS score FROM (${lists.join(' UNION ALL ')}) AS found
       GROUP BY id ORDER BY score DESC, id LIMIT $1)
     SELECT d.id AS "documentId", d.version, d.title, p.heading, p.start_at AS start, p.end_at AS "end", p.body AS text
     FROM best JOIN passages p USING (id) JOIN documents d ON d.id = p.document_id
     ORDER BY best.score DESC, p.id`,
    values,
  ).catch((error: { code?: string }) => {
    // The time limit of db.ts. Only a full library and a long question of common words, many at once, come near it.
    if (error.code === '57014') throw new HttpError(503, 'search_timeout', 'The search took too long. Ask a shorter question.')
    throw error
  })
  return rows
}

export const searchRoutes: FastifyPluginAsyncTypebox<DocumentDeps> = async (app, deps) => {
  app.post('/search', {
    schema: {
      summary: 'Find the passages that fit a question',
      description: 'Without `mode`, it uses `defaultSearch` of `/api/v1/meta`. The best passage comes first, and equal ones always ' +
        'come in the same order. `full_text` finds passages with at least one word of the question, not counting words like "what" ' +
        'or "the"; if there is none, `passages` is empty. `vector` compares the meaning and always finds something, also when no ' +
        'passage fits. `hybrid` joins the first ' +
        `${limits.foundPassages} of both. Search works in English. Errors: 400 \`invalid_request\`, \`blank_question\`, ` +
        '`nul_character`, `not_utf8`, `bad_request` (not JSON); 413 `text_too_large`; 415 `bad_request` (another content type); 503 `search_timeout`.',
      body: searchInputSchema,
      response: { 200: searchResultSchema, '4xx': errorSchema, '5xx': errorSchema },
    },
  }, async ({ body: { question, mode = DEFAULT_SEARCH, limit = 5 } }) => ({ passages: await search(deps, question, mode, limit) }))
}
