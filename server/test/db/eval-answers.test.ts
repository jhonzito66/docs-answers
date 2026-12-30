import assert from 'node:assert/strict'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, beforeEach, mock, test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createClaude, type Claude, type ModelAnswer } from '../../src/claude.ts'
import { prepareDocuments } from '../../src/documents.ts'
import { costQuestion, createStop, evaluateAnswers, mostTokens, readRun, report, review, summarizeAnswers } from '../../src/eval-answers.ts'
import { hashSources, type Question } from '../../src/eval.ts'
import { limits, type FoundPassage } from '../../src/schema.ts'
import { testDatabase } from './helpers.ts'

// Only this computer, for the database.
const { connect } = Socket.prototype // oxlint-disable-line typescript/unbound-method -- called with its "this" below
mock.method(Socket.prototype, 'connect', function (this: Socket, ...args: any[]) {
  const [first] = args.flat()
  if ((typeof first === 'object' ? first.host : args[1]) !== '127.0.0.1') throw new Error('Tests must not use the network')
  return Reflect.apply(connect, this, args)
})

const pool = await testDatabase()
const embedder = {
  embedPassages: async (texts: string[]) => texts.map(() => Array<number>(384).fill(1)),
  embedQuestion: async () => Array<number>(384).fill(1),
}
await prepareDocuments({ pool, embedder })
const folder = mkdtempSync(join(tmpdir(), 'eval-answers-'))
after(async () => {
  rmSync(folder, { recursive: true })
  await pool.end()
})

// Invented for this test, also those of the "held-out" set.
const ask = (id: string, question: string, set: Question['set'] = 'practice', accepted: Question['accepted'] = []): Question =>
  ({ id, question, set, wording: 'same', accepted })
const source = 'corpus/fastify/Hooks.md'
const hooks = readFileSync(new URL(`../../../${source}`, import.meta.url), 'utf8')
const label = '`receivedEncodedLength` property'
const practice = [ask('a', 'receivedEncodedLength', 'practice', [{ source, quote: label }]), ask('b', 'listen'), ask('c', 'logger')]

const answered = (text: string, citedText?: string, passage = 0): ModelAnswer => ({
  model: 'claude-opus-5-6', requestId: 'req', stopReason: 'end_turn', usage: { inputTokens: 1000, outputTokens: 100 },
  parts: [{ text, citations: citedText ? [{ passage, citedText, start: 0 }] : [] }],
})
const firstWords = ([passage]: FoundPassage[]) => passage!.text.slice(0, 20).trim()

let asked: string[]
let printed: string
let confirmations: string[]
let reply: (question: string, passages: FoundPassage[]) => ReturnType<Claude['ask']>
let current: Partial<Parameters<typeof evaluateAnswers>[0]>
const resultFile = (set: string) => pathToFileURL(join(folder, `answers-${set}.json`))
const claude: Claude = { model: 'claude-opus-5-6', ask: (question, passages) => {
  asked.push(question)
  return reply(question, passages)
} }

beforeEach(() => {
  for (const name of readdirSync(folder)) rmSync(join(folder, name), { recursive: true })
  asked = []
  printed = ''
  confirmations = []
  reply = async (_question, passages) => answered('A statement.', firstWords(passages))
  current = {}
})
const print = (text: string) => void (printed += `${text}\n`)
const run = (changes: typeof current = {}) => evaluateAnswers({
  set: 'practice', commit: 'abc', settings: { code: '1' }, questions: practice, resultFile, print,
  connect: () => claude,
  confirm: async (text) => {
    confirmations.push(text)
    return 'yes'
  },
  withLibrary: (work) => work({ pool, embedder }),
  stopping: () => false,
  ...current, ...changes,
})

test('shows the calls and the highest cost, and pays nothing without a typed "yes"', async () => {
  for (const typed of ['', 'y', 'no', 'yes please']) {
    await run({ confirm: async (text) => {
      confirmations.push(text)
      return typed
    } })
  }
  assert.deepEqual([asked, existsSync(resultFile('practice'))], [[], false])
  assert.match(confirmations[0]!, /3 practice questions, one call each\n +Model +claude-opus-5-6\n +Estimate +about \$0\.08\n +Highest +\$0\.36,/)
  await run({ confirm: async () => ' Yes ' })
  assert.equal(asked.length, 3)
})

test('the cost of both real groups is the one worked out by hand', () => {
  // 2,500 * $4 + 800 * $20 = $0.026, and 10,000 * $4 + 4,000 * $20 = $0.12.
  assert.match(costQuestion('practice', claude.model, 25, 0), /about \$0\.65\n +Highest +\$3\.00,/)
  assert.match(costQuestion('held-out', claude.model, 55, 0), /about \$1\.43\n +Highest +\$6\.60,/)
  assert.throws(() => costQuestion('practice', 'another-model', 25, 0), /No price is known/)
})

test('the largest possible request has fewer bytes than the highest cost allows tokens', async () => {
  const { rows } = await pool.query<FoundPassage>(`SELECT document_id AS "documentId", version, title, heading, start_at AS start, end_at AS "end", body AS text
    FROM passages JOIN documents d ON d.id = document_id ORDER BY octet_length(body) + octet_length(heading) DESC LIMIT ${limits.answerPassages}`)
  let bytes = 0
  await createClaude('test-key', async (_url, init) => {
    bytes = Buffer.byteLength(init!.body as string)
    return Response.json({}, { status: 400 })
  }).ask('x'.repeat(limits.questionCharacters), rows)
  assert.ok(bytes > 5000 && bytes < 9000, `${bytes} bytes`)
  assert.equal(mostTokens.outputTokens, limits.answerTokens)
})

test('without a key it stops before the cost question', async () => {
  await assert.rejects(run({ connect: () => { throw new Error('ANTHROPIC_API_KEY is not set') } }), /ANTHROPIC_API_KEY is not set/)
  assert.deepEqual([confirmations, existsSync(resultFile('practice'))], [[], false])
})

test('an answer is saved before the next call, and a run that broke goes on without paying again', async () => {
  reply = async (question, passages) => {
    if (question === 'listen') {
      assert.deepEqual(readRun(resultFile('practice')).answers.map(({ id }) => id), ['a'])
      throw new Error('The process broke')
    }
    return answered('A statement.', firstWords(passages))
  }
  await assert.rejects(run(), /The process broke/)
  reply = async () => answered('NOT_IN_PASSAGES')
  await run()
  assert.deepEqual(asked, ['receivedEncodedLength', 'listen', 'listen', 'logger'])
  assert.match(confirmations[1]!, /2 practice questions, one call each \(1 more are saved/)

  // Complete: only the report, without a key or a question.
  await run({ connect: () => assert.fail('needs no key') })
  assert.deepEqual([asked.length, confirmations.length], [4, 2])
  assert.match(printed, /nothing is asked or paid again/)
  assert.deepEqual(readdirSync(folder), ['answers-practice.json'])
})

test('a stop lets the call that is running end, and saves it', async () => {
  let stopping = false
  reply = async (_question, passages) => {
    stopping = true
    return answered('A statement.', firstWords(passages))
  }
  await run({ stopping: () => stopping })
  assert.deepEqual([asked.length, readRun(resultFile('practice')).answers.length], [1, 1])
  assert.match(printed, /NOT COMPLETE, 2 not asked yet[^]*2 questions have no answer yet\. The same command asks only these/)
})

test('two runs at the same time do not pay for the same question', async () => {
  await run({ confirm: async () => {
    // Another terminal finishes while this one waits for the answer of the person.
    await run({ confirm: async () => 'yes' })
    return 'yes'
  } }).catch((error: { code?: string }) => assert.equal(error.code, 'EEXIST'))
  assert.equal(asked.length, 3)

  rmSync(resultFile('practice'))
  asked = []
  await run({ stopping: () => asked.length === 1 })
  await run({ confirm: async () => {
    await run()
    return 'yes'
  } })
  assert.equal(asked.length, 3)
})

test('a failure is saved and stays, and only the next run asks again', async () => {
  reply = async (question) => question === 'listen'
    ? { error: 'provider_failed', type: 'OverloadedError', status: 529, requestId: 'req' } : answered('NOT_IN_PASSAGES')
  await run()
  assert.equal(asked.length, 3)
  const saved = readRun(resultFile('practice'))
  assert.deepEqual([saved.summary!.withoutAnswer.failed, saved.failures[0]!.type], [1, 'OverloadedError'])
  reply = async () => answered('NOT_IN_PASSAGES')
  await run()
  const { summary, failures } = readRun(resultFile('practice'))
  assert.deepEqual([asked.length, summary!.withoutAnswer.failed, failures.length, summary!.calls], [4, 0, 1, { answered: 3, failed: 1 }])
})

test('three failures in a row stop the run', async () => {
  reply = async () => ({ error: 'provider_failed', type: 'AuthenticationError', status: 401 })
  await run({ questions: [...practice, ask('d', 'hook')] })
  assert.equal(asked.length, 3)
  assert.match(printed, /Stopped after three failures in a row\. Check the key/)
})

test('an answer between failures starts the count again', async () => {
  reply = async (question) => question === 'plugin' ? answered('NOT_IN_PASSAGES') : { error: 'provider_failed', type: 'OverloadedError', status: 529 }
  await run({ questions: ['listen', 'logger', 'plugin', 'hook', 'route'].map((question) => ask(question, question)) })
  assert.equal(asked.length, 5)
})

test('if the file cannot be written, no call is made', async () => {
  mkdirSync(`${fileURLToPath(resultFile('practice'))}.${process.pid}.tmp`) // In the place of the file that is written first.
  await assert.rejects(run(), /EISDIR/)
  assert.deepEqual(asked, [])
})

test('a damaged result file is named, and nothing is paid', async () => {
  for (const content of ['', '{"answers": [', '{}']) {
    writeFileSync(resultFile('practice'), content)
    await assert.rejects(run(), /answers-practice\.json is damaged/)
  }
  assert.deepEqual([confirmations, asked], [[], []])
})

test('an answer without a checked quote is "I don\'t know", and the report says how many are of this kind', async () => {
  reply = async (question) => question === 'logger' ? answered('NOT_IN_PASSAGES') : answered('From memory.')
  await run()
  assert.match(printed, /I don't know" 1, failed 0\n  In 1 of the "I don't know"[^]*I don't know" 2, failed 0\n  In 1 of the "I don't know"/)
})

test('one Ctrl+C that arrives twice does not end the process, and a second press does', () => {
  let time = 5000
  const exits: number[] = []
  const stop = createStop((code) => exits.push(code), () => time, () => {})
  assert.equal(stop.stopping(), false)
  stop.press()
  stop.press()
  time += 1000
  stop.press()
  assert.deepEqual([stop.stopping(), exits], [true, []])
  time += 1
  stop.press()
  assert.deepEqual(exits, [130])
})

test('a change in a prompt, a question or a document is a change of the settings', () => {
  const root = new URL('../../../', import.meta.url)
  const copy = pathToFileURL(`${folder}/`)
  const files = ['server/src/claude.ts', 'server/src/citations.ts', 'server/src/passages.ts', 'server/src/search.ts', 'evaluation/questions.json', source]
  for (const path of [...files, 'corpus/fastify']) cpSync(new URL(path, root), new URL(path, copy), { recursive: true })
  const before = hashSources(copy)
  assert.equal(before, hashSources(root))
  writeFileSync(new URL('corpus/fastify/.DS_Store', copy), 'made by Finder, ignored by Git')
  assert.equal(hashSources(copy), before)
  for (const path of files) {
    const content = readFileSync(new URL(path, copy))
    writeFileSync(new URL(path, copy), Buffer.concat([content, Buffer.from(' ')]))
    assert.notEqual(hashSources(copy), before, path)
    writeFileSync(new URL(path, copy), content)
  }
  rmSync(new URL('corpus/fastify/Hooks.md', copy))
  assert.notEqual(hashSources(copy), before)
})

test('a refused or cut-off answer was paid: it is a result, and is not asked again', async () => {
  reply = async () => ({ ...answered('Half'), stopReason: 'max_tokens' })
  await run()
  await run()
  assert.equal(asked.length, 3)
  assert.deepEqual(readRun(resultFile('practice')).answers.map(({ status, reason, parts }) => [status, reason, parts]),
    practice.map(() => ['failed', 'answer_cut_off', []]))
})

test('a call that uses more than the highest cost allows is saved and is the last one', async () => {
  reply = async () => ({ ...answered('NOT_IN_PASSAGES'), usage: { inputTokens: mostTokens.inputTokens + 1, outputTokens: 1 } })
  await assert.rejects(run(), /more tokens than the highest cost allows/)
  assert.deepEqual([asked.length, readRun(resultFile('practice')).answers.length], [1, 1])
})

test('a question without a word to search for is "I don\'t know" without a call', async () => {
  await run({ questions: [ask('a', 'what is the')] })
  const { answers: [answer], summary } = readRun(resultFile('practice'))
  assert.deepEqual([asked, answer!.status, answer!.reason, summary!.dollars], [[], 'not_found', 'no_match', 0])
})

test('answers of other code or settings are never mixed or overwritten', async () => {
  await run({ stopping: () => asked.length === 1 })
  await assert.rejects(run({ settings: { code: '2' } }), /mv evaluation\/results\/answers-practice\.json/)
  assert.equal(asked.length, 1)
  await run() // Also when it is complete: the old report must not look like one of the new prompt.
  printed = ''
  await assert.rejects(run({ settings: { code: '2' } }), /mv evaluation\/results\/answers-practice\.json/)
  assert.deepEqual([asked.length, printed], [3, ''])
})

test('the held-out run needs a commit and a complete practice run with the same settings, and is made once', async () => {
  const heldOut = { set: 'held-out', questions: [ask('x', 'listen', 'held-out'), ask('y', 'logger', 'held-out')] } satisfies typeof current
  await assert.rejects(run(heldOut), /no complete practice result/)
  await run({ stopping: () => asked.length === 1 })
  await assert.rejects(run(heldOut), /no complete practice result/)
  await run()
  await assert.rejects(run({ ...heldOut, commit: null }), /Commit the settings/)
  await assert.rejects(run({ ...heldOut, settings: { code: '2' } }), /no complete practice result/)
  assert.equal(asked.length, 3)

  await run({ ...heldOut, stopping: () => asked.length === 4 }) // Interrupted, so it may go on, but only as it began.
  await assert.rejects(run({ ...heldOut, settings: { code: '2' } }), /Go back to commit abc/)
  await assert.rejects(run({ ...heldOut, commit: null }), /Commit the settings/)
  await run(heldOut)
  const complete = readFileSync(resultFile('held-out'), 'utf8')
  await run({ ...heldOut, settings: { code: '2' } })
  assert.deepEqual([asked.length, readFileSync(resultFile('held-out'), 'utf8')], [5, complete])
})

test('says if a quote is in an accepted passage and if it touches the accepted words', async () => {
  const questions = [ask('a', 'receivedEncodedLength', 'practice', [{ source, quote: label }])]
  let accepted = -1
  reply = async (_question, passages) => {
    accepted = passages.findIndex(({ text }) => text.includes(label))
    return {
      ...answered(''),
      parts: [
        { text: 'One. ', citations: [{ passage: accepted, citedText: label.slice(1, 9), start: 0 }] },
        { text: 'Two. ', citations: [{ passage: accepted, citedText: passages[accepted]!.text.slice(-15), start: 0 }] },
        { text: 'Three. ', citations: [{ passage: accepted ? 0 : 1, citedText: passages[accepted ? 0 : 1]!.text.slice(0, 15), start: 0 }] },
        { text: 'Four.', citations: [] },
      ],
    }
  }
  await run({ questions })
  const { answers: [answer], summary } = readRun(resultFile('practice'))
  assert.deepEqual(answer!.citations.map((citation) => [citation.inAcceptedPassage, citation.touchesAcceptedQuote]), [[true, true], [true, false], [false, false]])
  assert.equal(answer!.citations[0]!.quote, label.slice(1, 9))
  assert.ok(hooks.includes(label) && answer!.passages[accepted]!.accepted)
  assert.deepEqual(summary!.statements, { all: 4, withoutSource: 1, withQuote: 3 })
  assert.deepEqual([summary!.withAnswer.citesAcceptedPassage, summary!.withAnswer.citesAcceptedQuote], [1, 1])
})

test('the numbers are the ones worked out by hand, and a mark counts only with a quote', () => {
  const answer = { askedAt: '', passages: [], citations: [], parts: [] }
  const raw = answered('')
  const part = (citations: number[], supported?: 'yes' | 'no' | 'skipped') => ({ text: 'Words.', citations, ...(supported && { supported }) })
  const summary = summarizeAnswers({
    set: 'practice', commit: null, model: 'claude-opus-5-6', settings: {}, questions: { withAnswer: 4, withoutAnswer: 4 },
    answers: [
      { ...answer, id: '1', hasAnswer: true, status: 'answered', raw, ms: 3000, parts: [part([1], 'yes'), part([1]), part([1], 'no'), part([1], 'skipped'), part([], 'yes'), { text: ' ', citations: [] }] },
      { ...answer, id: '2', hasAnswer: true, status: 'not_found', raw, ms: 1000, passages: [{ source: '', heading: '', start: 0, end: 1, accepted: true }] },
      { ...answer, id: '3', hasAnswer: true, status: 'not_found', reason: 'no_verified_citation' },
      { ...answer, id: '4', hasAnswer: false, status: 'answered', raw, ms: 9000 },
      { ...answer, id: '6', hasAnswer: false, status: 'not_found', reason: 'no_verified_citation', raw, ms: 4000 },
    ],
    failures: ['5', '5', '1'].map((id) => ({ id, hasAnswer: id === '1', at: '', error: 'provider_failed', type: 'E' })),
  })
  assert.deepEqual(summary, {
    withAnswer: { of: 4, answered: 1, notFound: 2, notVerified: 1, failed: 0, notAsked: 1, citesAcceptedPassage: 0, citesAcceptedQuote: 0, notFoundWithAcceptedPassageSent: 1 },
    withoutAnswer: { of: 4, answered: 1, notFound: 1, notVerified: 1, failed: 1, notAsked: 1 },
    statements: { all: 5, withoutSource: 1, withQuote: 4 },
    supported: { yes: 1, no: 1, notReviewed: 2 },
    calls: { answered: 4, failed: 3 },
    inputTokens: 4000, outputTokens: 400,
    dollars: 0.024, // 4 * (1000 * 4 + 100 * 20) / 1,000,000
    seconds: { median: 3.5, longest: 9 }, // Of 1, 3, 4 and 9.
  })
})

test('marks are saved one by one, can be stopped, and a report without marks says "not reviewed"', async () => {
  reply = async (_question, passages) => answered('A \u001b[31mstatement\u001b[0m.', firstWords(passages))
  await run()
  assert.match(printed, /Marked by a person: supported 0, not supported 0, not reviewed 3/)
  const file = resultFile('practice')
  const mark = async (...keys: string[]) => {
    printed = ''
    await review(file, practice, async () => {
      if (!keys.length) throw new Error('The terminal was closed')
      return keys.shift()!
    }, print)
  }
  const marks = () => readRun(file).answers.map(({ parts }) => parts[0]!.supported)

  await assert.rejects(mark('x', 'y'), /closed/)
  assert.deepEqual(marks(), ['yes', undefined, undefined])
  assert.ok(!printed.includes('\u001b'))
  await mark('n', '\u0003')
  assert.deepEqual(marks(), ['yes', 'no', undefined])
  assert.match(printed, /1 of 2[^]*supported 1, not supported 1, not reviewed 1/)
  await mark('s')
  assert.match(printed, /Nothing is left to mark[^]*supported 1, not supported 1, not reviewed 1/)
  await mark()
  assert.match(printed, /Nothing is left to mark/)
})

const results = new URL('../../../evaluation/results/', import.meta.url)
for (const name of readdirSync(results).filter((file) => file.startsWith('answers-') && file.endsWith('.json'))) {
  test(`the numbers of ${name} follow from its answers`, () => {
    const saved = readRun(new URL(name, results))
    assert.deepEqual(summarizeAnswers(saved), saved.summary)
    assert.ok(report(saved))
  })
}
