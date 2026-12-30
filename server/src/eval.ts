// Measures the three searches on evaluation/questions.json. evaluation/README.md explains the metrics and the rule.
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { isDeepStrictEqual, parseArgs } from 'node:util'
import { createPool } from './db.ts'
import { INDEX_KEY, prepareDocuments } from './documents.ts'
import { createEmbedder, type Embedder } from './embedder.ts'
import { migrate } from './migrate.ts'
import { normalizeText, PASSAGE_LENGTH } from './passages.ts'
import { limits, type SearchMode } from './schema.ts'
import { search, searchSettings } from './search.ts'

export type Question = {
  id: string
  question: string
  set: 'practice' | 'held-out'
  wording: 'same' | 'different'
  accepted: { source: string; quote: string }[] // Empty: the documents have no answer.
}

/** For each search, the place of the first right passage, from 1. Null if it is not in the list. */
export type Positions = { id: string; wording: Question['wording'] } & Record<SearchMode, number | null>

const modes: SearchMode[] = ['full_text', 'vector', 'hybrid']
const groups = ['all', 'same', 'different'] as const
const round = (value: number) => Number(value.toFixed(4))

// Metrics

const isFound = (position: number | null) => position !== null && position <= 5

/** 95% Wilson score interval. */
export function interval(found: number, of: number): [number, number] {
  const z = 1.96
  const share = found / of
  const middle = share + z ** 2 / (2 * of)
  const half = z * Math.sqrt((share * (1 - share)) / of + z ** 2 / (4 * of ** 2))
  const scale = 1 + z ** 2 / of
  return [round(Math.max(0, middle - half) / scale), round((middle + half) / scale)]
}

/** Exact and two-sided: how likely a result at least this uneven is if both searches are equally good. */
export function signTest(wins: number, losses: number): number {
  const total = wins + losses
  let ways = 1 // Ways to choose i of total.
  let sum = 0
  for (let i = 0; i <= Math.min(wins, losses); i++) {
    sum += ways
    ways = (ways * (total - i)) / (i + 1)
  }
  return Math.min(1, (2 * sum) / 2 ** total)
}

function score(places: (number | null)[]) {
  const found = places.filter(isFound).length
  const reciprocal = places.reduce<number>((sum, place) => sum + (place !== null && place <= 10 ? 1 / place : 0), 0)
  return {
    found,
    of: places.length,
    recallAt5: round(found / places.length),
    interval95: interval(found, places.length),
    mrrAt10: round(reciprocal / places.length),
  }
}

export function compare(positions: Positions[], search: SearchMode, against: SearchMode) {
  const wins = positions.filter((p) => isFound(p[search]) && !isFound(p[against])).length
  const losses = positions.filter((p) => !isFound(p[search]) && isFound(p[against])).length
  return { search, against, wins, losses, p: round(signTest(wins, losses)) }
}

/** The decision rule: the simplest search stays unless another one wins clearly. */
export function decide(positions: Positions[]): SearchMode {
  let best: SearchMode = 'full_text'
  for (const candidate of ['vector', 'hybrid'] as const) {
    const { wins, losses } = compare(positions, candidate, best)
    if (wins > losses && signTest(wins, losses) < 0.05) best = candidate
  }
  return best
}

export function summarize(positions: Positions[]) {
  const inGroup = (group: (typeof groups)[number]) => positions.filter(({ wording }) => group === 'all' || wording === group)
  return {
    scores: modes.map((mode) => ({
      search: mode,
      all: score(inGroup('all').map((p) => p[mode])),
      same: score(inGroup('same').map((p) => p[mode])),
      different: score(inGroup('different').map((p) => p[mode])),
    })),
    comparisons: [
      compare(positions, 'vector', 'full_text'),
      compare(positions, 'hybrid', 'full_text'),
      compare(positions, 'hybrid', 'vector'),
    ],
  }
}

type Result = ReturnType<typeof summarize> & { settings: object; cutQuotes: number }

/** Why a new run does not repeat a saved one. Other processors round differently, so a count may differ by one question. */
export function differences(saved: Result, now: Result): string[] {
  const found: string[] = []
  if (!isDeepStrictEqual(saved.settings, now.settings)) found.push('The settings are not those of the saved result')
  if (saved.cutQuotes !== now.cutQuotes) found.push(`Cut quotes: ${saved.cutQuotes} saved, ${now.cutQuotes} now`)
  for (const [i, { search: mode, ...before }] of saved.scores.entries()) {
    for (const group of groups) {
      const after = now.scores[i]![group]
      if (before[group].of !== after.of || Math.abs(before[group].found - after.found) > 1) {
        found.push(`${mode}, ${group}: ${before[group].found} of ${before[group].of} saved, ${after.found} of ${after.of} now`)
      }
    }
  }
  return found
}

// The run

/**
 * Loads the bundled documents into a schema of its own, asks the questions and removes the schema. The library of the person,
 * in "public", is never written.
 */
export async function measure(databaseUrl: string, embedder: Embedder, questions: Question[]) {
  // "public" is needed for the vector extension.
  const pool = createPool(`${databaseUrl}${databaseUrl.includes('?') ? '&' : '?'}options=-c%20search_path%3Deval,public`, {})
  try {
    const owner = await pool.connect()
    try {
      // Without the schema, every name below would mean a table in "public". So a second run must not remove it meanwhile.
      const { rows: [lock] } = await owner.query('SELECT pg_try_advisory_lock(20261231) AS mine')
      if (!lock.mine) throw new Error('Another evaluation is running in this database.')
      await owner.query('DROP SCHEMA IF EXISTS eval CASCADE; CREATE SCHEMA eval') // A run that was stopped leaves it behind.
      try {
        await migrate(pool)
        await prepareDocuments({ pool, embedder })
        const { rows: documents } = await pool.query<{ id: string; source: string; bodies: string[] }>(
          'SELECT d.id, source, array_agg(body) AS bodies FROM eval.documents d JOIN eval.passages ON document_id = d.id GROUP BY d.id')

        const isAnswer = (accepted: Question['accepted'], source: string | undefined, text: string) =>
          accepted.some((answer) => answer.source === source && text.includes(normalizeText(answer.quote)))
        const cutQuotes = questions.flatMap(({ accepted }) => accepted)
          .filter((answer) => !documents.some(({ source, bodies }) => bodies.some((body) => isAnswer([answer], source, body)))).length

        const positions: Positions[] = []
        for (const { id, question, wording, accepted } of questions) {
          const place = async (mode: SearchMode) => {
            const passages = await search({ pool, embedder }, question, mode, limits.foundPassages)
            const index = passages.findIndex(({ documentId, text }) =>
              isAnswer(accepted, documents.find((document) => document.id === documentId)?.source, text))
            return index < 0 ? null : index + 1
          }
          positions.push({ id, wording, full_text: await place('full_text'), vector: await place('vector'), hybrid: await place('hybrid') })
        }
        return { passages: documents.reduce((sum, { bodies }) => sum + bodies.length, 0), cutQuotes, positions }
      } finally {
        await owner.query('DROP SCHEMA IF EXISTS eval CASCADE')
      }
    } finally {
      owner.release(true) // Closes the connection, which also gives the lock back.
    }
  } finally {
    await pool.end()
  }
}

/** The commit that was measured. Null if there are changes on top of it, or no git. */
function measuredCommit(root: URL): string | null {
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  try {
    return git('status', '--porcelain', '--', '.', ':!evaluation/results') ? null : git('rev-parse', 'HEAD')
  } catch {
    return null
  }
}

async function main() {
  const { values: { 'held-out': heldOut, check } } = parseArgs({
    options: { 'held-out': { type: 'boolean', default: false }, check: { type: 'boolean', default: false } },
  })
  const set = heldOut ? 'held-out' : 'practice'
  const root = new URL('../../', import.meta.url)
  const resultFile = (name: Question['set']) => new URL(`evaluation/results/search-${name}.json`, root)
  const readResult = async (name: Question['set']) => JSON.parse(await readFile(resultFile(name), 'utf8')) as Result
  const settings = { index: INDEX_KEY, passageLength: PASSAGE_LENGTH, ...searchSettings }
  const commit = measuredCommit(root)
  // Everything that can stop a run comes before the measurement: nobody may see held-out numbers that are not saved.
  const saved = check ? await readResult(set) : undefined
  if (heldOut && !check) {
    if (existsSync(resultFile(set))) throw new Error('The held-out questions were already measured, and they are measured once. Use --check to repeat the run.')
    if (!commit) throw new Error('Commit the settings before the held-out run.')
    if (!isDeepStrictEqual((await readResult('practice')).settings, settings)) {
      throw new Error('These are not the settings of the saved practice result. Run the practice questions first.')
    }
  }
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set')

  const questions = (JSON.parse(await readFile(new URL('evaluation/questions.json', root), 'utf8')) as Question[])
    .filter((question) => question.set === set && question.accepted.length)
  const { positions, passages, cutQuotes } = await measure(process.env.DATABASE_URL, await createEmbedder(), questions)
  const summary = summarize(positions)
  const result = {
    set,
    commit,
    settings,
    passages,
    cutQuotes,
    ...summary,
    ...(heldOut && { decision: decide(positions) }),
    positions,
  }

  if (!saved) {
    await mkdir(new URL('.', resultFile(set)), { recursive: true })
    await writeFile(resultFile(set), `${JSON.stringify(result, null, 2)}\n`, { flag: heldOut ? 'wx' : 'w' })
    console.log(`Saved in evaluation/results/search-${set}.json`)
  }
  console.log(`${questions.length} ${set} questions with an answer, ${passages} passages, ${cutQuotes} quotes cut between two passages`)
  console.table(summary.scores.flatMap(({ search: mode, ...scores }) => groups.map((group) => {
    const { found, of, recallAt5, interval95, mrrAt10 } = scores[group]
    return { search: mode, wording: group, found: `${found} of ${of}`, 'Recall@5': recallAt5, '95%': interval95.join(' to '), 'MRR@10': mrrAt10 }
  })))
  console.table(summary.comparisons)

  if (saved) {
    const found = differences(saved, result)
    if (found.length) throw new Error(`This run does not repeat the saved result:\n${found.join('\n')}`)
    console.log('Counts are within one question of the saved result.')
  }
}

if (import.meta.main) await main()
