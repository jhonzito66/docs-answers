// The paid part of the evaluation: asks the questions of one group, saves each answer at once and counts what code can count.
// evaluation/README.md says what each number means. eval.ts starts it.
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { checkAnswer } from './citations.ts'
import type { Claude, ModelAnswer, ProviderFailure } from './claude.ts'
import type { DocumentDeps } from './documents.ts'
import type { Question } from './eval.ts'
import { normalizeText } from './passages.ts'
import { limits } from './schema.ts'
import { DEFAULT_SEARCH, search } from './search.ts'

// Dollars for one million tokens, read on 2026-12-30 in https://platform.claude.com/docs/en/about-claude/pricing
const prices: Record<string, { input: number; output: number }> = { 'claude-opus-5-6': { input: 4, output: 20 } }
/** An assumption of plan.md, not a measurement. */
const usualTokens = { inputTokens: 2500, outputTokens: 800 }
/**
 * No request can use more. A token has at least one byte, and a test shows that the largest possible request is under 9,000
 * bytes. The rest is for what the API adds for citations: the documentation calls it "slight" and gives no number.
 */
export const mostTokens = { inputTokens: 10_000, outputTokens: limits.answerTokens }

type Usage = ModelAnswer['usage']
type SavedAnswer = {
  id: string
  hasAnswer: boolean // Whether the documents answer the question.
  askedAt: string
  status: 'answered' | 'not_found' | 'failed'
  /** Of the "I don't know" or of the failure. */
  reason?: string
  /** What was sent, best first. The text is the slice of the document. */
  passages: { source: string; heading: string; start: number; end: number; accepted: boolean }[]
  /** After the check. `supported` is the mark of a person. */
  parts: { text: string; citations: number[]; supported?: 'yes' | 'no' | 'skipped' }[]
  citations: { number: number; source: string; heading: string; start: number; end: number; quote: string; inAcceptedPassage: boolean; touchesAcceptedQuote: boolean }[]
  /** What the model replied, before the check. Absent if the search found nothing and no call was made. */
  raw?: ModelAnswer
  ms?: number
}
type SavedFailure = { id: string; hasAnswer: boolean; at: string } & ProviderFailure
export type Run = {
  set: Question['set']
  commit: string | null
  model: string
  settings: object
  questions: { withAnswer: number; withoutAnswer: number }
  summary?: ReturnType<typeof summarizeAnswers>
  answers: SavedAnswer[]
  /** Calls that gave no answer. They stay here, also if a later run gets the answer. */
  failures: SavedFailure[]
}

export const isAnswer = (accepted: Question['accepted'], source: string | undefined, text: string) =>
  accepted.some((answer) => answer.source === source && text.includes(normalizeText(answer.quote)))

const cost = (model: string, { inputTokens, outputTokens }: Usage) => {
  const price = prices[model]
  if (!price) throw new Error(`No price is known for ${model}. Add it in server/src/eval-answers.ts first.`)
  return (inputTokens * price.input + outputTokens * price.output) / 1e6
}
const dollars = (value: number) => `$${value.toFixed(2)}`
/** Neither spaces nor punctuation alone are a statement. */
const isStatement = ({ text }: { text: string }) => /[\p{L}\p{N}]/u.test(text)

// The file

export function readRun(file: URL): Run {
  const text = readFileSync(file, 'utf8')
  try {
    const run = JSON.parse(text) as Run
    if (Array.isArray(run.answers) && Array.isArray(run.failures)) return run
  } catch {} // The message of JSON.parse does not name the file.
  throw new Error(`${fileURLToPath(file)} is damaged. Repair it, or move it away to start again.`)
}

/** Reads the file again each time, so that marking answers in another terminal loses nothing. A stop leaves the old or the new file. */
function update(file: URL, change: (run: Run) => void) {
  const run = readRun(file)
  change(run)
  run.summary = summarizeAnswers(run)
  const next = `${fileURLToPath(file)}.${process.pid}.tmp`
  writeFileSync(next, `${JSON.stringify(run, null, 2)}\n`, { flush: true })
  renameSync(next, file)
}

// The numbers

export function summarizeAnswers({ model, questions, answers, failures }: Omit<Run, 'summary'>) {
  const unanswered = new Map(failures.filter(({ id }) => !answers.some((answer) => answer.id === id)).map((failure) => [failure.id, failure]))
  const group = (hasAnswer: boolean, of: number) => {
    const inGroup = answers.filter((answer) => answer.hasAnswer === hasAnswer)
    const count = (status: SavedAnswer['status']) => inGroup.filter((answer) => answer.status === status).length
    const withoutReply = [...unanswered.values()].filter((failure) => failure.hasAnswer === hasAnswer).length
    return {
      of, answered: count('answered'), notFound: count('not_found'), failed: count('failed') + withoutReply,
      // The model wrote something, but no quote could be checked. So this is no judgement of the model that it does not know.
      notVerified: inGroup.filter(({ reason }) => reason === 'no_verified_citation').length,
      notAsked: of - inGroup.length - withoutReply,
    }
  }
  const answerable = answers.filter(({ hasAnswer }) => hasAnswer)
  const citing = (field: 'inAcceptedPassage' | 'touchesAcceptedQuote') =>
    answerable.filter(({ citations }) => citations.some((citation) => citation[field])).length
  const statements = answers.flatMap(({ parts }) => parts).filter(isStatement)
  const cited = statements.filter(({ citations }) => citations.length)
  const marked = (mark: string) => cited.filter(({ supported }) => supported === mark).length
  const calls = answers.flatMap(({ raw }) => raw ?? [])
  const usage = {
    inputTokens: calls.reduce((sum, call) => sum + call.usage.inputTokens, 0),
    outputTokens: calls.reduce((sum, call) => sum + call.usage.outputTokens, 0),
  }
  const middle = (times: number[]) => (times[Math.floor((times.length - 1) / 2)]! + times[Math.ceil((times.length - 1) / 2)]!) / 2
  const times = answers.flatMap(({ ms }) => ms ?? []).sort((a, b) => a - b)
  return {
    withAnswer: {
      ...group(true, questions.withAnswer),
      citesAcceptedPassage: citing('inAcceptedPassage'),
      citesAcceptedQuote: citing('touchesAcceptedQuote'),
      notFoundWithAcceptedPassageSent: answerable.filter(({ status, passages }) =>
        status === 'not_found' && passages.some(({ accepted }) => accepted)).length,
    },
    withoutAnswer: group(false, questions.withoutAnswer),
    statements: { all: statements.length, withoutSource: statements.length - cited.length, withQuote: cited.length },
    supported: { yes: marked('yes'), no: marked('no'), notReviewed: cited.length - marked('yes') - marked('no') },
    calls: { answered: calls.length, failed: failures.length },
    ...usage,
    dollars: Number(cost(model, usage).toFixed(4)),
    seconds: times.length ? { median: middle(times) / 1000, longest: times.at(-1)! / 1000 } : null,
  }
}

function countNotAsked(run: Run) {
  const { withAnswer, withoutAnswer } = summarizeAnswers(run)
  return withAnswer.notAsked + withoutAnswer.notAsked
}

export function report(run: Run): string {
  const { withAnswer, withoutAnswer, statements, supported, calls, seconds, ...total } = summarizeAnswers(run)
  const notAsked = countNotAsked(run)
  const counts = (group: typeof withoutAnswer) =>
    `  answered ${group.answered}, "I don't know" ${group.notFound}, failed ${group.failed}${group.notAsked ? `, not asked yet ${group.notAsked}` : ''}\n` +
    `  In ${group.notVerified} of the "I don't know", the model wrote an answer, and code refused it because no quote could be checked.`
  return [
    `${run.set} questions, answered by ${run.model}${notAsked ? ` - NOT COMPLETE, ${notAsked} not asked yet` : ''}`,
    '',
    `${withAnswer.of} questions that the documents answer`,
    counts(withAnswer),
    `  Of the ${withAnswer.answered} answered, ${withAnswer.citesAcceptedPassage} quote a passage with an accepted answer, and ${withAnswer.citesAcceptedQuote} quote the accepted words.`,
    `  Of the ${withAnswer.notFound} "I don't know", ${withAnswer.notFoundWithAcceptedPassageSent} had a passage with an accepted answer. For the others, the search did not find one.`,
    '  Does not prove: that an answer is right, or that another quote is wrong. Another passage may answer too.',
    '',
    `${withoutAnswer.of} questions without an answer in the documents`,
    counts(withoutAnswer),
    `  "I don't know" is right here, also if it came from code and not from the model. Does not prove: how other questions would do. These are few, and an AI agent wrote them.`,
    '',
    `${statements.all} statements in the answers`,
    `  with a checked quote ${statements.withQuote}, without a source ${statements.withoutSource}`,
    '  Does not prove: that the quote supports the statement. Code checks only that the quote is in the document. The number of a',
    '  list item counts as a statement.',
    `  Marked by a person: supported ${supported.yes}, not supported ${supported.no}, not reviewed ${supported.notReviewed}`,
    '',
    `${dollars(total.dollars)} for ${calls.answered} saved answers: ${total.inputTokens} tokens in, ${total.outputTokens} out`,
    `  Does not count: ${calls.failed} failed calls, and a call cut by a stop. They may have been paid. The Claude Console has the bill.`,
    ...(seconds ? [`${seconds.median.toFixed(1)} seconds for an answer (median), ${seconds.longest.toFixed(1)} for the slowest. Does not prove: the time on another day.`] : []),
  ].join('\n')
}

// The run

/** For Ctrl+C. The first press lets the running call end. npm passes the signal on, so one press can arrive twice. */
export function createStop(exit: (code: number) => void, now: () => number, print: (text: string) => void) {
  let stoppedAt: number | undefined
  return {
    stopping: () => stoppedAt !== undefined,
    press() {
      if (stoppedAt === undefined) {
        stoppedAt = now()
        print('\nStopping after this answer is saved. That can take a minute. Ctrl+C again stops at once and can lose a paid answer.')
      } else if (now() - stoppedAt > 1000) exit(130)
    },
  }
}

export function costQuestion(set: string, model: string, left: number, saved: number): string {
  const highest = Math.ceil(Number((left * cost(model, mostTokens) * 100).toFixed(6))) / 100 // 300.00000000000006 cents are 300.
  const { input, output } = prices[model]!
  return `This run costs money. It is paid by the account of your key.

  Questions   ${left} ${set} questions, one call each${saved ? ` (${saved} more are saved and are not paid again)` : ''}
  Model       ${model}
  Estimate    about ${dollars(left * cost(model, usualTokens))}
  Highest     ${dollars(highest)}, if every answer has the greatest length

Prices of 2026-12-30: $${input} for a million tokens in, $${output} out, before tax. Each answer is saved at once. You can stop with
Ctrl+C, and the same command goes on later.

Type yes to start: `
}

type Options = {
  set: Question['set']
  commit: string | null
  settings: object
  /** Of this set only. */
  questions: Question[]
  resultFile: (set: Question['set']) => URL
  /** Called only if there is something to pay. Throws without a key. */
  connect: () => Claude
  confirm: (text: string) => Promise<string>
  withLibrary: (work: (deps: DocumentDeps) => Promise<void>) => Promise<void>
  stopping: () => boolean
  print: (text: string) => void
}

export async function evaluateAnswers({ set, commit, settings, questions, resultFile, connect, confirm, withLibrary, stopping, print }: Options) {
  const file = resultFile(set)
  const saved = existsSync(file) ? readRun(file) : undefined
  const left = questions.filter(({ id }) => !saved?.answers.some((answer) => answer.id === id)).length
  const sameSettings = saved && isDeepStrictEqual(saved.settings, settings)
  // After a change, a complete practice result is old and must make room. A complete held-out result stays the only one.
  if (saved && !left && (sameSettings || set === 'held-out')) {
    print(`All answers are saved, and nothing is asked or paid again.\n\n${report(saved)}`)
    return
  }

  // Everything that can stop a run comes before the cost question.
  if (saved && !sameSettings) {
    const path = `evaluation/results/answers-${set}`
    throw new Error(`The code or the settings changed since the saved ${set} answers, and one result must not mix both.` + (set === 'practice'
      ? `\nTo start again and keep the old ones: mv ${path}.json ${path}-$(date +%s).json`
      : ` Go back to commit ${saved.commit} to finish it.`))
  }
  if (set === 'held-out') {
    if (!commit) throw new Error('Commit the settings before the held-out run.')
    const practice = existsSync(resultFile('practice')) ? readRun(resultFile('practice')) : undefined
    if (!practice || !isDeepStrictEqual(practice.settings, settings) || countNotAsked(practice)) {
      throw new Error('There is no complete practice result with these settings. Run the practice questions first.')
    }
  }
  const claude = connect()

  if ((await confirm(costQuestion(set, claude.model, left, questions.length - left))).trim().toLowerCase() !== 'yes') {
    print('Nothing was asked, and nothing was paid.')
    return
  }
  await withLibrary(async (deps) => {
    if (!saved) { // Written before the first call: a folder that cannot be written to must not cost anything.
      const withAnswer = questions.filter(({ accepted }) => accepted.length).length
      const run: Run = {
        set, commit, model: claude.model, settings, questions: { withAnswer, withoutAnswer: questions.length - withAnswer }, answers: [], failures: [],
      }
      writeFileSync(file, JSON.stringify(run), { flag: 'wx' })
    }
    await askAll(file, questions, deps, claude, stopping, print)
  })
  print(`\nSaved in evaluation/results/answers-${set}.json\n\n${report(readRun(file))}`)
  const missing = questions.length - readRun(file).answers.length
  if (missing) print(`\n${missing} questions have no answer yet. The same command asks only these.`)
}

async function askAll(file: URL, questions: Question[], deps: DocumentDeps, claude: Claude, stopping: () => boolean, print: (text: string) => void) {
  const { rows } = await deps.pool.query<{ id: string; version: number; source: string; text: string }>('SELECT id, version, source, text FROM documents')
  const documents = new Map(rows.map((row) => [row.id, row]))
  let failuresInARow = 0

  for (const [index, { id, question, accepted }] of questions.entries()) {
    // Read again: another terminal may have asked it meanwhile.
    if (readRun(file).answers.some((answer) => answer.id === id)) continue
    // The same search and the same number of passages as POST /answers.
    const passages = await search(deps, question, DEFAULT_SEARCH, limits.answerPassages)
    if (stopping()) return
    if (passages.length) update(file, () => {}) // A full disk must stop the run here, before a call is paid.
    const base = { id, hasAnswer: accepted.length > 0 }
    const askedAt = new Date().toISOString()
    const started = performance.now()
    const raw = passages.length ? await claude.ask(question, passages) : undefined
    const ms = Math.round(performance.now() - started)
    const progress = `${index + 1} of ${questions.length}  ${id}`

    if (raw && 'error' in raw) {
      update(file, (run) => run.failures.push({ ...base, at: askedAt, ...raw }))
      print(`${progress}  no answer: ${raw.type}${raw.status ? ` ${raw.status}` : ''}`)
      if (++failuresInARow === 3) {
        print('Stopped after three failures in a row. Check the key, the spend limit and the network, then run the same command again.')
        return
      }
      continue
    }
    failuresInARow = 0

    const checked = raw ? checkAnswer(raw, passages, documents) : { status: 'not_found' as const, reason: 'no_match' }
    const sent = passages.map(({ documentId, heading, start, end, text }) => {
      const { source } = documents.get(documentId)!
      return { source, heading, start, end, accepted: isAnswer(accepted, source, text) }
    })
    const answer: SavedAnswer = {
      ...base,
      askedAt,
      status: checked.status === 'refused' ? 'failed' : checked.status,
      ...(checked.status === 'refused' && { reason: checked.code }),
      ...(checked.status === 'not_found' && { reason: checked.reason }),
      passages: sent,
      parts: checked.status === 'answered' ? checked.parts : [],
      citations: checked.status !== 'answered' ? [] : checked.citations.map(({ number, documentId, heading, start, end, quote }) => {
        const { source, text } = documents.get(documentId)!
        return {
          number, source, heading, start, end, quote,
          inAcceptedPassage: sent.some((passage) => passage.accepted && passage.source === source && passage.start <= start && end <= passage.end),
          touchesAcceptedQuote: accepted.some((label) => label.source === source &&
            places(text, normalizeText(label.quote)).some((at) => start < at + normalizeText(label.quote).length && at < end)),
        }
      }),
      ...(raw && { raw, ms }),
    }
    update(file, (run) => run.answers.push(answer))
    print(`${progress}  ${answer.status}${raw ? `  ${dollars(cost(claude.model, raw.usage))}` : ''}`)
    if (raw && raw.usage.inputTokens > mostTokens.inputTokens) {
      throw new Error('Stopped: this call used more tokens than the highest cost allows. The answer is saved.')
    }
  }
}

function places(text: string, quote: string): number[] {
  const found: number[] = []
  for (let at = text.indexOf(quote); at >= 0; at = text.indexOf(quote, at + 1)) found.push(at)
  return found
}

// The marks of a person

/** Text of a model or a document could otherwise move the cursor or hide a line in the terminal. */
const plain = (text: string) => text.trim().replace(/[^\P{C}\n\t]/gu, '')

/** Shows each statement that has a quote and no mark yet. Every mark is saved at once. */
export async function review(file: URL, questions: Question[], readKey: () => Promise<string>, print: (text: string) => void) {
  const open = readRun(file).answers.flatMap(({ id, parts, citations }) => parts.flatMap((part, index) =>
    isStatement(part) && part.citations.length && !part.supported
      ? [{ id, index, text: part.text, quotes: citations.filter(({ number }) => part.citations.includes(number)) }] : []))
  if (open.length) print('Does the quote support the statement?  y = yes, n = no, s = skip, q = stop. You can stop at any time and go on later.')
  for (const [at, { id, index, text, quotes }] of open.entries()) {
    print([
      `\n--- ${at + 1} of ${open.length} ---`,
      `Question:  ${plain(questions.find((question) => question.id === id)?.question ?? id)}`,
      `Statement: ${plain(text)}`,
      ...quotes.map(({ quote, source }) => `Quote:     ${plain(quote)}\n           (${source})`),
      'y / n / s / q',
    ].join('\n'))
    let mark: 'yes' | 'no' | 'skipped' | undefined
    while (!mark) {
      const key = (await readKey()).toLowerCase()
      if (key === 'q' || key === '\x03') return print(`\n${report(readRun(file))}`) // Ctrl+C is only a key here.
      mark = ({ y: 'yes', n: 'no', s: 'skipped' } as const)[key]
    }
    print(mark)
    update(file, (run) => { run.answers.find((answer) => answer.id === id)!.parts[index]!.supported = mark })
  }
  print(`\nNothing is left to mark.\n\n${report(readRun(file))}`)
}
