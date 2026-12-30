import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'

type Question = {
  id: string
  question: string
  set: 'practice' | 'held-out'
  wording: 'same' | 'different'
  accepted: { source: string; quote: string }[]
}

const root = new URL('../../../', import.meta.url)
const questions = JSON.parse(readFileSync(new URL('evaluation/questions.json', root), 'utf8')) as Question[]
const sources = readdirSync(new URL('corpus/fastify/', root))
  .filter((name) => name.endsWith('.md') && name !== 'SOURCE.md')
  .map((name) => `corpus/fastify/${name}`)

const count = (set: string, answerable: boolean) =>
  questions.filter((q) => q.set === set && q.accepted.length > 0 === answerable).length

test('each group has the planned number of questions', () => {
  assert.equal(questions.length, 80)
  assert.equal(count('practice', true), 20)
  assert.equal(count('practice', false), 5)
  assert.equal(count('held-out', true), 40)
  assert.equal(count('held-out', false), 15)
})

test('half of the questions with an answer use other words', () => {
  const answerable = questions.filter((q) => q.accepted.length > 0)
  assert.equal(answerable.filter((q) => q.wording === 'same').length, 30)
  assert.equal(answerable.filter((q) => q.wording === 'different').length, 30)
})

test('ids and question texts are unique', () => {
  assert.equal(new Set(questions.map((q) => q.id)).size, 80)
  assert.equal(new Set(questions.map((q) => q.question.trim().toLowerCase())).size, 80)
})

test('every quote is in its document', () => {
  for (const { id, accepted } of questions) {
    for (const { source, quote } of accepted) {
      assert.ok(sources.includes(source), `${id}: unknown source ${source}`)
      assert.ok(quote.trim().length > 0, `${id}: empty quote`)
      assert.ok(readFileSync(new URL(source, root), 'utf8').includes(quote), `${id}: not in ${source}: ${quote}`)
    }
  }
})

test('every document answers at least one question', () => {
  assert.equal(sources.length, 20)
  const used = new Set(questions.flatMap((q) => q.accepted.map((a) => a.source)))
  assert.deepEqual(sources.filter((source) => !used.has(source)), [])
})
