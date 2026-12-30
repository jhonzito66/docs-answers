import type { Answer, FoundPassage } from '../../server/src/schema.ts'
import { sectionName } from './markdown.ts'

type Citation = Answer['citations'][number]
/** Something that can be opened on the right: a checked quote, or a passage that the search found. */
export type Place = Omit<FoundPassage, 'text'> & { id: string; text: string; number?: number }
export type Statement = { label: string; text: string; sources: Place[] }

export const passagePlaces = (passages: FoundPassage[]): Place[] => passages.map((passage, i) => ({ ...passage, id: `passage-${i}` }))

/** The sentences of an answer in order. The number of a list item is a part of its own: it becomes the label of the next one. */
export function readStatements({ parts, citations }: Pick<Answer, 'parts' | 'citations'>): Statement[] {
  const byNumber = new Map(citations.map((citation) => [citation.number, citation]))
  const statements: Statement[] = []
  let label = ''
  const shown = parts.filter(({ text }) => text.trim())
  for (const [i, part] of shown.entries()) {
    const text = part.text.trim()
    if (!part.citations.length && i < shown.length - 1 && /^(\d{1,3}[.)]|[-*•])$/.test(text)) {
      label = `${label} ${text}`.trim()
      continue
    }
    const cited = part.citations.map((number) => byNumber.get(number)).filter((citation): citation is Citation => !!citation)
    // The same quote can stand under two statements, so the number alone is no id.
    statements.push({ label, text, sources: cited.map(({ quote, ...citation }) => ({ ...citation, text: quote, id: `quote-${i}-${citation.number}` })) })
    label = ''
  }
  return statements
}

/** "Server, handlerTimeout" */
export const placeName = ({ title, heading }: Place) => [title, sectionName(heading, title)].filter(Boolean).join(', ')
