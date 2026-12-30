import type { ModelAnswer } from './claude.ts'
import type { Answer, FoundPassage } from './schema.ts'

export type StoredDocument = { version: number; text: string }

export type CheckedAnswer =
  | Required<Pick<Answer, 'parts' | 'citations'>> & { status: 'answered' }
  | { status: 'not_found'; reason: NonNullable<Answer['reason']> }
  | { status: 'refused'; code: 'model_refused' | 'answer_cut_off' | 'provider_failed' | 'documents_changed' }

/**
 * Decides what of an answer may be shown. `documents` are the stored documents by id, read after the call. Every quote in
 * the result is a slice of one of them, never text from the model.
 */
export function checkAnswer({ stopReason, parts }: Pick<ModelAnswer, 'stopReason' | 'parts'>, passages: FoundPassage[], documents: Map<string, StoredDocument>): CheckedAnswer {
  if (stopReason === 'refusal') return { status: 'refused', code: 'model_refused' }
  if (stopReason === 'max_tokens' || stopReason === 'model_context_window_exceeded') return { status: 'refused', code: 'answer_cut_off' }
  if (stopReason !== 'end_turn') return { status: 'refused', code: 'provider_failed' }

  // The parts are joined because the API may cut the text anywhere. The backslashes are Markdown.
  if (/NOT\\?_IN\\?_PASSAGES/i.test(parts.map(({ text }) => text).join(''))) return { status: 'not_found', reason: 'not_in_passages' }

  const citations: Answer['citations'] = []
  const checkedParts: Answer['parts'] = []
  for (const { text, citations: pointers } of parts) {
    if (!text) continue
    const numbers = new Set<number>()
    // A citation of nothing but space supports no statement.
    for (const pointer of text.trim() ? pointers : []) {
      const passage = passages[pointer.passage]
      const place = passage && findQuote(passage.text, pointer.citedText, pointer.start)
      if (!place) continue
      const { documentId, version, title, heading } = passage
      const document = documents.get(documentId)
      if (document?.version !== version) return { status: 'refused', code: 'documents_changed' }
      const [start, end] = [passage.start + place.at, passage.start + place.at + place.length]
      let known = citations.find((other) => other.documentId === documentId && other.start === start && other.end === end)
      if (!known) {
        known = { number: citations.length + 1, documentId, version, title, heading, start, end, quote: document.text.slice(start, end) }
        citations.push(known)
      }
      numbers.add(known.number)
    }
    checkedParts.push({ text, citations: [...numbers] })
  }
  return citations.length ? { status: 'answered', parts: checkedParts, citations } : { status: 'not_found', reason: 'no_verified_citation' }
}

/**
 * The place of the quote in the passage. If it is there more than once: the one nearest to where the API says. The docs do
 * not say if that index counts an emoji as 1 or, like JavaScript, as 2, so both are compared.
 * shortcut: after emoji, a repeated quote can fit both ways of counting, and then the first place wins. If the docs ever
 * name the unit, compare only that one.
 */
function findQuote(text: string, citedText: string, start: number) {
  const quote = citedText.trim()
  if (!quote) return undefined
  const expected = start + citedText.length - citedText.trimStart().length
  let best: { at: number; length: number } | undefined
  let bestDistance = Infinity
  for (let at = text.indexOf(quote); at >= 0; at = text.indexOf(quote, at + 1)) {
    const distance = Math.min(Math.abs(at - expected), Math.abs(Array.from(text.slice(0, at)).length - expected))
    if (distance < bestDistance) [best, bestDistance] = [{ at, length: quote.length }, distance]
  }
  return best
}
