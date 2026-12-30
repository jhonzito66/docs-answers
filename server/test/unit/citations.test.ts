import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkAnswer } from '../../src/citations.ts'
import type { Pointer } from '../../src/claude.ts'
import type { FoundPassage } from '../../src/schema.ts'

/** Each text is a document with some text before and after its only passage. */
const before = 'Intro 😀\n\n'
function library(...texts: string[]) {
  const passages = texts.map((text, i): FoundPassage => ({
    documentId: `doc-${i}`, version: 3, title: `Title ${i}`, heading: `Heading ${i}`, start: before.length, end: before.length + text.length, text,
  }))
  const documents = new Map(texts.map((text, i) => [`doc-${i}`, { version: 3, text: `${before}${text}\n\nEnd` }]))
  return { passages, documents }
}
const point = (citedText: string, start = 0, passage = 0): Pointer => ({ passage, citedText, start })
const said = (text: string, ...citations: Pointer[]) => ({ text, citations })
type Part = ReturnType<typeof said>
const check = (parts: Part[], { passages, documents } = library('One. Two.'), stopReason: string | null = 'end_turn') =>
  checkAnswer({ stopReason, parts }, passages, documents)
/** The places of the quotes in the first passage, and the quotes. */
function places(text: string, ...pointers: Pointer[]) {
  const checked = check([said('Claim', ...pointers)], library(text))
  return checked.status === 'answered' ? checked.citations.map(({ start, quote }) => [start - before.length, quote]) : checked
}
const unverified = { status: 'not_found', reason: 'no_verified_citation' }
const marked = { status: 'not_found', reason: 'not_in_passages' }

test('a checked answer keeps its parts, numbers its citations and says where each quote is', () => {
  const { passages, documents } = library('One. Two. ', 'Three.')
  const answer = [said('So '), said('a', point('Two. ', 5)), said(' and '), said('b', point('Three.', 0, 1), point('Two.', 5)), said('.')]
  const quote = (i: number, number: number, text: string, at: number) => ({
    number, documentId: `doc-${i}`, version: 3, title: `Title ${i}`, heading: `Heading ${i}`, start: before.length + at, end: before.length + at + text.length, quote: text,
  })
  const checked = check(answer, { passages, documents })
  assert.deepEqual(checked, {
    status: 'answered',
    parts: [{ text: 'So ', citations: [] }, { text: 'a', citations: [1] }, { text: ' and ', citations: [] }, { text: 'b', citations: [2, 1] }, { text: '.', citations: [] }],
    citations: [quote(0, 1, 'Two.', 5), quote(1, 2, 'Three.', 0)],
  })
  assert.ok(checked.status === 'answered')
  for (const { documentId, start, end, quote } of checked.citations) assert.equal(documents.get(documentId)!.text.slice(start, end), quote)
})

test('the quote comes from the stored document, not from the model or the passage', () => {
  const { passages } = library('One.')
  // It cannot happen while the version is the same. It shows which text is used.
  const checked = check([said('Claim', point('One.'))], { passages, documents: new Map([['doc-0', { version: 3, text: `${before}1234` }]]) })
  assert.equal(checked.status === 'answered' && checked.citations[0]!.quote, '1234')
})

test('a false quote, an unknown passage and a quote of another passage are dropped', () => {
  const passages = library('One. Two.', 'Three.')
  for (const pointer of [
    point('False.'), point('one.'), point('One.  Two.'), point('One. Two. Three.'), point('Intro'), point('Heading 0'),
    point('One.', 0, 2), point('One.', 0, -1), point('One.', 0, 0.5), point('One.', 0, NaN), point('Three.', 0, 0),
    point(''), point(' \n\u00a0'),
  ]) {
    assert.deepEqual(check([said('Claim', pointer)], passages), unverified, JSON.stringify(pointer))
    const checked = check([said('Claim', pointer, point('One.'))], passages)
    assert.deepEqual(checked.status === 'answered' && checked.citations.map(({ quote }) => quote), ['One.'], 'the real one beside it stays')
  }
})

test('spaces at the ends of a quote do not count, and it can go over two sentences', () => {
  assert.deepEqual(places('One. Two.\n\nThree.', point('One. ')), [[0, 'One.']])
  assert.deepEqual(places('One. Two.\n\nThree.', point(' Two.\n\n', 4)), [[5, 'Two.']])
  assert.deepEqual(places('One. Two.\n\nThree.', point('Two.\n\nThree.', 5)), [[5, 'Two.\n\nThree.']])
})

test('a wrong place never moves a quote to a wrong text', () => {
  for (const start of [0, 3, 9999, -5]) assert.deepEqual(places('One. Two.', point('Two.', start)), [[5, 'Two.']], String(start))
})

test('of a repeated quote, the place that the API names is taken, however it counts an emoji', () => {
  const text = 'Yes. No. Yes. No. Yes.'
  for (const at of [0, 9, 18]) assert.deepEqual(places(text, point('Yes. ', at)), [[at, 'Yes.']])
  // The space before the quote belongs to the citation: 8 means 9.
  assert.deepEqual(places('a a', point(' a', 1)), [[2, 'a']])
  assert.deepEqual(places('aaaa', point('aa', 1)), [[1, 'aa']], 'also when the places overlap')

  // Five emoji: 10 in JavaScript, 5 in a language that counts whole characters. The marks above letters count in both.
  const emoji = '😀😀😀😀😀 cafe\u0301. Yes. Yes. Yes.'
  for (const at of [18, 23, 28]) {
    assert.equal(emoji.slice(at, at + 4), 'Yes.')
    assert.deepEqual(places(emoji, point('Yes.', at)), [[at, 'Yes.']], 'counted as in JavaScript')
  }
  const wide = '😀😀😀😀😀 cafe\u0301. Yes, and no. Yes.'
  for (const at of [18, 31]) assert.deepEqual(places(wide, point('Yes', at - 5)), [[at, 'Yes']], 'counted as whole characters')
})

test('the same place twice is one citation, and two passages with the same text are two', () => {
  assert.deepEqual(places('One. Two.', point('One.'), point('One. ')), [[0, 'One.']])
  const checked = check([said('Claim', point('Same.', 0, 1)), said('Other', point('Same.', 0, 0))], library('Same.', 'Same.'))
  assert.ok(checked.status === 'answered')
  assert.deepEqual(checked.citations.map(({ number, documentId }) => [number, documentId]), [[1, 'doc-1'], [2, 'doc-0']])
})

test('the marker wins over any other text and over real citations', () => {
  const cited = said('Claim', point('One.'))
  for (const parts of [
    [said('NOT_IN_PASSAGES')], [said(' not_in_passages.\n')], [said('NOT\\_IN\\_PASSAGES')], [cited, said('NOT_IN_PASSAGES')],
    [said('Sorry, **NOT_IN_PASSAGES**. But:'), cited], [cited, said('NOT_IN_'), said('PASSAGES')], [said('NOT_IN_PASSAGES', point('One.'))],
  ]) assert.deepEqual(check(parts), marked, JSON.stringify(parts))
  assert.equal(check([said('It is not in passages 2 and 3.', point('One.'))]).status, 'answered')
})

test('an answer without text or without a checked citation is not shown', () => {
  for (const parts of [[], [said('')], [said('Claim')], [said('Claim', point('False.')), said('More')], [said('', point('One.'))], [said(' \n', point('One.'))]]) {
    assert.deepEqual(check(parts), unverified, JSON.stringify(parts))
  }
})

test('only a finished answer is read, whatever is in it', () => {
  const parts = [said('Claim', point('One.')), said('NOT_IN_PASSAGES')]
  for (const [stopReason, code] of [
    ['refusal', 'model_refused'], ['max_tokens', 'answer_cut_off'], ['model_context_window_exceeded', 'answer_cut_off'],
    ['tool_use', 'provider_failed'], ['pause_turn', 'provider_failed'], ['added_later', 'provider_failed'], [null, 'provider_failed'],
  ] as const) assert.deepEqual(check(parts, undefined, stopReason), { status: 'refused', code }, String(stopReason))
})

test('a cited document that is gone or has another version refuses the answer; one that is not cited does not', () => {
  const { passages, documents } = library('One.', 'Two.')
  const cites = (i: number) => [said('Claim', point(['One.', 'Two.'][i]!, 0, i))]
  const changed = { status: 'refused', code: 'documents_changed' }
  documents.set('doc-0', { ...documents.get('doc-0')!, version: 4 }) // The same text.
  assert.deepEqual(check(cites(0), { passages, documents }), changed)
  assert.equal(check(cites(1), { passages, documents }).status, 'answered')
  documents.delete('doc-0')
  assert.deepEqual(check(cites(0), { passages, documents }), changed)
  assert.deepEqual(check([...cites(1), ...cites(0)], { passages, documents }), changed)
  assert.equal(check(cites(1), { passages, documents }).status, 'answered')
})
