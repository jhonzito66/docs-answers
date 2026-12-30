import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox'
import { checkAnswer, type StoredDocument } from './citations.ts'
import type { Claude } from './claude.ts' // Only the type: without live mode, the client is never loaded.
import type { DocumentDeps } from './documents.ts'
import { answerInputSchema, answerSchema, errorSchema, HttpError, limits } from './schema.ts'
import { DEFAULT_SEARCH, search } from './search.ts'

export type AnswerDeps = DocumentDeps & ({ mode: 'passages' } | { mode: 'live'; claude: Claude })

const refusals = {
  documents_changed: [409, 'The documents changed. Ask again.'],
  model_refused: [502, 'The model refused to answer this question.'],
  answer_cut_off: [502, 'The answer was too long and was cut off. Ask a more exact question.'],
  provider_rate_limited: [429, 'The Claude API accepts no more requests for now: a rate limit or a spend limit. Try again later.'],
  provider_timeout: [502, 'The Claude API took too long to answer. Try again later.'],
  provider_failed: [502, 'The Claude API gave no answer. Try again later. If it stays so, check the key and the spend limit in the Claude Console.'],
} as const

function refuse(code: keyof typeof refusals): never {
  const [status, message] = refusals[code]
  throw new HttpError(status, code, message)
}

export const answerRoutes: FastifyPluginAsyncTypebox<AnswerDeps> = async (app, deps) => {
  let running = 0
  let calls = 0
  let stopping = false
  app.addHook('preClose', async () => {
    stopping = true
  })

  app.post('/answers', {
    schema: {
      summary: 'Answer a question from the documents',
      description: `Searches as \`/api/v1/search\` does, with the same \`mode\`, and takes the best ${limits.answerPassages} passages. In \`live\` mode, a model then ` +
        'writes an answer from them: **this is a paid call**, also if the caller does not wait for the answer. It can take a minute.\n\n' +
        '`status` is one of:\n' +
        '- `answered`: `parts` is the answer. Every quote in `citations` was found in the stored document, but nobody checked that it ' +
        'supports the statement. A part without a number in `citations` has no source.\n' +
        '- `not_found`: "I don\'t know". `reason` says why: `no_match` (the search found no passage, and no model was called), `not_in_passages` ' +
        '(the model says that the passages do not answer), `no_verified_citation` (the answer had no citation that could be checked).\n' +
        '- `passages_only`: this copy runs without a model.\n\n' +
        'Errors: 400 `invalid_request`, `blank_question`, `nul_character`, `not_utf8`, `bad_request` (not JSON); ' +
        '409 `documents_changed` (a cited document was replaced or removed meanwhile); 413 `text_too_large`; 415 `bad_request` (another content type); ' +
        `429 \`busy\` (another answer is being written), \`call_limit_reached\` (${limits.paidCallsPerStart} paid calls since the start of the server, failed ones ` +
        'included), `provider_rate_limited`; 502 `model_refused`, `answer_cut_off`, `provider_timeout`, `provider_failed`; 503 `search_timeout`, `stopping`. ' +
        'A failed call is never repeated by the server, and may have been paid.',
      body: answerInputSchema,
      response: { 200: answerSchema, '4xx': errorSchema, '5xx': errorSchema },
    },
  }, async ({ body: { question, mode = DEFAULT_SEARCH }, log, raw }) => {
    const passages = await search(deps, question, mode, limits.answerPassages)
    const nothing = { parts: [], citations: [], passages }
    if (!passages.length) return { status: 'not_found' as const, reason: 'no_match' as const, ...nothing }
    if (deps.mode === 'passages') return { status: 'passages_only' as const, ...nothing }

    // Both can happen during the search. The answer would be paid, and lost.
    if (raw.socket.destroyed) throw new HttpError(499, 'caller_left', 'The caller did not wait for the answer.')
    if (stopping) throw new HttpError(503, 'stopping', 'The server is stopping. Ask again after it starts.')
    if (running >= limits.paidCallsAtOnce) throw new HttpError(429, 'busy', 'Another answer is being written. Wait for it, then ask again.')
    if (calls >= limits.paidCallsPerStart) {
      throw new HttpError(429, 'call_limit_reached', `This server has made its ${limits.paidCallsPerStart} paid calls. Restart it to allow more.`)
    }
    // Counted before the call, because a call that fails may be paid too. If the caller hangs up, the call goes on and
    // still counts as running: stopping it here would not surely stop the cost.
    running++
    calls++
    log.info({ call: { number: calls } }, 'Paid call started') // All that the log has of it if the server is stopped before the end.
    const started = performance.now()
    let answer
    try {
      answer = await deps.claude.ask(question, passages)
    } finally {
      running--
    }
    const call = { number: calls, ms: Math.round(performance.now() - started) }
    if ('error' in answer) {
      log.warn({ call: { ...call, ...answer } }, 'Paid call failed')
      return refuse(answer.error)
    }
    const { parts: _, ...ids } = answer
    log.info({ call: { ...call, ...ids } }, 'Paid call')

    const { rows } = await deps.pool.query<StoredDocument & { id: string }>(
      'SELECT id, version, text FROM documents WHERE id = ANY($1::uuid[])', [passages.map(({ documentId }) => documentId)])
    const checked = checkAnswer(answer, passages, new Map(rows.map((row) => [row.id, row])))
    if (checked.status === 'refused') return refuse(checked.code)
    return { ...nothing, ...checked, model: answer.model, origin: 'live' as const }
  })
}
