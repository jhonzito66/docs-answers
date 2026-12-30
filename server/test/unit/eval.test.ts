import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { compare, decide, differences, interval, signTest, summarize, type Positions } from '../../src/eval.ts'
import { DEFAULT_SEARCH } from '../../src/search.ts'

const position = (full_text: number | null, vector: number | null, hybrid: number | null, wording: 'same' | 'different' = 'same') =>
  ({ id: 'q', wording, full_text, vector, hybrid })
const many = (amount: number, value: Positions) => Array<Positions>(amount).fill(value)

test('the sign test gives the values worked out by hand', () => {
  assert.equal(signTest(0, 0), 1)
  assert.equal(signTest(1, 0), 1) // 2 * 1/2
  assert.equal(signTest(5, 0), 0.0625) // 2 * 1/32
  assert.equal(signTest(6, 0), 0.03125) // 2 * 1/64
  assert.equal(signTest(0, 6), 0.03125)
  assert.equal(signTest(7, 1), 0.0703125) // 2 * (1 + 8)/256
  assert.equal(signTest(10, 2), 158 / 4096) // 2 * (1 + 12 + 66)/4096
  assert.equal(signTest(3, 3), 1) // 2 * (1 + 6 + 15 + 20)/64 is more than 1
})

test('the interval gives the example of evaluation/README.md', () => {
  const [low, high] = interval(32, 40)
  assert.ok(Math.abs(low - 0.652) < 0.001 && Math.abs(high - 0.895) < 0.001, `${low} to ${high}`)
  // With nothing found, the upper end is z² / (n + z²) = 3.8416 / 23.8416.
  assert.deepEqual(interval(0, 20), [0, 0.1611])
})

test('recall counts the first five and MRR the first ten, for each wording group', () => {
  const { scores } = summarize([
    position(1, 5, null), position(2, 6, null), position(10, 11, null, 'different'), position(null, 20, null, 'different'),
  ])
  const numbers = ({ found, of, recallAt5, mrrAt10 }: (typeof scores)[number]['all']) => [found, of, recallAt5, mrrAt10]
  const [fullText, vector, hybrid] = scores
  assert.deepEqual(scores.map(({ search }) => search), ['full_text', 'vector', 'hybrid'])
  assert.deepEqual(numbers(fullText!.all), [2, 4, 0.5, 0.4]) // (1 + 1/2 + 1/10 + 0) / 4
  assert.deepEqual(numbers(fullText!.same), [2, 2, 1, 0.75])
  assert.deepEqual(numbers(fullText!.different), [0, 2, 0, 0.05])
  assert.deepEqual(numbers(vector!.all), [1, 4, 0.25, 0.0917]) // (1/5 + 1/6) / 4
  assert.deepEqual(numbers(hybrid!.all), [0, 4, 0, 0])
})

test('wins and losses count only questions where one of two searches is right', () => {
  const positions = [position(1, 5, 1), position(6, 5, 1), position(null, 1, 1), position(5, 6, 1), position(9, null, 1)]
  assert.deepEqual(compare(positions, 'vector', 'full_text'), { search: 'vector', against: 'full_text', wins: 2, losses: 1, p: 1 })
})

test('a search replaces the simpler one only if it wins clearly', () => {
  assert.equal(decide(many(40, position(1, 1, 1))), 'full_text')
  assert.equal(decide(many(5, position(null, 1, null))), 'full_text')
  assert.equal(decide(many(6, position(null, 1, null))), 'vector')
  assert.equal(decide([...many(7, position(null, 1, null)), position(1, null, 1)]), 'full_text')
  assert.equal(decide(many(6, position(1, null, null))), 'full_text')
  assert.equal(decide(many(6, position(null, null, 1))), 'hybrid')
  // Hybrid beats full text here, but it must beat vector, the winner so far.
  assert.equal(decide(many(6, position(null, 1, 1))), 'vector')
  assert.equal(decide([...many(6, position(null, 1, 1)), ...many(6, position(null, null, 1))]), 'hybrid')
})

test('a repeated run may differ by one question in each count, and not in its settings', () => {
  const result = (found: number, rest = {}) => ({
    ...summarize([...many(found, position(1, 1, 1)), ...many(20 - found, position(null, 1, 1))]),
    settings: { passageLength: 1000 }, cutQuotes: 0, ...rest,
  })
  assert.deepEqual(differences(result(10), result(10)), [])
  assert.deepEqual(differences(result(10), result(11)), [])
  assert.deepEqual(differences(result(10), result(12)), [
    'full_text, all: 10 of 20 saved, 12 of 20 now', 'full_text, same: 10 of 20 saved, 12 of 20 now'])
  assert.equal(differences(result(10), result(8)).length, 2)
  assert.equal(differences(result(10), result(10, { settings: { passageLength: 500 } })).length, 1)
  assert.equal(differences(result(10), result(10, { cutQuotes: 1 })).length, 1)
})

const results = new URL('../../../evaluation/results/', import.meta.url)
for (const name of readdirSync(results).filter((file) => file.startsWith('search-'))) {
  test(`the numbers of ${name} follow from its positions`, () => {
    const saved = JSON.parse(readFileSync(new URL(name, results), 'utf8'))
    assert.deepEqual(summarize(saved.positions), { scores: saved.scores, comparisons: saved.comparisons })
    if (saved.set === 'held-out') assert.deepEqual([decide(saved.positions), DEFAULT_SEARCH], [saved.decision, saved.decision])
  })
}
