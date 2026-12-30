import { Type, type Static } from 'typebox'

// One definition gives the checks, the TypeScript types and the OpenAPI file. The web app imports only types from here.

export const limits = {
  documents: 100,
  documentBytes: 200_000,
  titleCharacters: 200,
  /** A text of tiny sections would otherwise give 50,000 passages and keep the search model busy for many minutes. */
  passagesPerDocument: 1000,
  questionCharacters: 500,
  /** In one search. */
  foundPassages: 20,
  /** Sent to the model for one answer. */
  answerPassages: 5,
  /** The most that one answer can use, with the thinking of the model. */
  answerTokens: 4000,
  paidCallsAtOnce: 1,
  /** Starts again at zero with the server, so it does not replace a spend limit in the Claude Console. */
  paidCallsPerStart: 100,
}

/** An error that the caller may see. Everything else becomes a 500 without details. */
export class HttpError extends Error {
  statusCode: number
  code: string
  details?: unknown

  constructor(statusCode: number, code: string, message: string, details?: unknown) {
    super(message)
    this.statusCode = statusCode
    this.code = code
    this.details = details
  }
}

export const errorSchema = Type.Object({
  error: Type.Object({ code: Type.String(), message: Type.String(), details: Type.Optional(Type.Unknown()) }),
}, { description: 'An error' })

export const healthSchema = Type.Object({ status: Type.Literal('ok') })

const searchMode = Type.Enum(['full_text', 'vector', 'hybrid'])

export const metaSchema = Type.Object({
  mode: Type.Enum(['passages', 'live']),
  answerModel: Type.Union([Type.String(), Type.Null()], { description: 'The model that writes the answers. Null in `passages` mode.' }),
  defaultSearch: searchMode,
  limits: Type.Object({
    documents: Type.Integer(),
    documentBytes: Type.Integer({ description: 'Of the text in UTF-8' }),
    titleCharacters: Type.Integer(),
    passagesPerDocument: Type.Integer(),
    questionCharacters: Type.Integer(),
    foundPassages: Type.Integer({ description: 'In one search' }),
    answerPassages: Type.Integer({ description: 'Sent to the model for one answer' }),
    answerTokens: Type.Integer({ description: 'Output tokens of one answer, with the thinking of the model' }),
    paidCallsAtOnce: Type.Integer(),
    paidCallsPerStart: Type.Integer({ description: 'Since the start of the server' }),
  }),
})

export const idSchema = Type.Object({ id: Type.String({ format: 'uuid' }) })

const input = {
  title: Type.String({ minLength: 1, maxLength: limits.titleCharacters }),
  format: Type.Enum(['markdown', 'text']),
  text: Type.String({ description: `At most ${limits.documentBytes} bytes in UTF-8. Stored with \\n as line ends.` }),
}
export const documentInputSchema = Type.Object(input, { additionalProperties: false })
export const replacementSchema = Type.Object({
  version: Type.Integer({ minimum: 1, description: 'The version that you read. If it is not the newest one, nothing changes.' }),
  ...input,
}, { additionalProperties: false })

const summary = {
  id: Type.String({ format: 'uuid' }),
  title: Type.String(),
  format: input.format,
  version: Type.Integer(),
  source: Type.Union([Type.String(), Type.Null()], { description: 'Path of a bundled document, or null' }),
  createdAt: Type.String({ format: 'date-time' }),
  updatedAt: Type.String({ format: 'date-time' }),
}
export const documentSummarySchema = Type.Object(summary)
export const documentListSchema = Type.Object({ documents: Type.Array(documentSummarySchema) })
export const documentSchema = Type.Object({ ...summary, text: Type.String() })

export const searchInputSchema = Type.Object({
  question: Type.String({ minLength: 1, maxLength: limits.questionCharacters }),
  mode: Type.Optional(searchMode),
  limit: Type.Optional(Type.Integer({ minimum: 1, maximum: limits.foundPassages, description: 'If absent: 5' })),
}, { additionalProperties: false })
export const foundPassageSchema = Type.Object({
  documentId: summary.id,
  version: Type.Integer({ description: 'Of the document. The positions are only right for this version.' }),
  title: Type.String({ description: 'Of the document' }),
  heading: Type.String({ description: 'Path of headings, such as `Server > bodyLimit`. Empty before the first heading.' }),
  start: Type.Integer({ description: 'JavaScript string index into the text of the document' }),
  end: Type.Integer({ description: 'The index after the last character' }),
  text: Type.String({ description: 'The text of the document from `start` to `end`' }),
})
export const searchResultSchema = Type.Object({ passages: Type.Array(foundPassageSchema) })

export const answerInputSchema = Type.Object({
  question: searchInputSchema.properties.question,
  mode: searchInputSchema.properties.mode,
}, { additionalProperties: false })
const { documentId, version, title, heading, start, end } = foundPassageSchema.properties
export const answerSchema = Type.Object({
  status: Type.Enum(['answered', 'not_found', 'passages_only']),
  reason: Type.Optional(Type.Enum(['no_match', 'not_in_passages', 'no_verified_citation'], { description: 'Only with `not_found`' })),
  parts: Type.Array(Type.Object({
    text: Type.String({ description: 'Written by the model. Show it as text, never as HTML or Markdown.' }),
    citations: Type.Array(Type.Integer(), { description: '`number` of each citation of any piece of this sentence. Empty: no source.' }),
  }), { description: 'The answer, one sentence or line in each part, in order. Joined, they are the whole text. Empty unless `answered`.' }),
  citations: Type.Array(Type.Object({
    number: Type.Integer({ description: 'From 1, in the order of the answer' }),
    documentId, version, title, heading, start, end,
    quote: Type.String({ description: 'The text of the document from `start` to `end`, never text from the model' }),
  })),
  passages: Type.Array(foundPassageSchema, { description: 'What the search found, best first' }),
  model: Type.Optional(Type.String({ description: 'The model that was called' })),
  origin: Type.Optional(Type.Literal('live', { description: 'The answer was written for this request' })),
})

export type ApiError = Static<typeof errorSchema>
export type SearchMode = Static<typeof searchMode>
export type Meta = Static<typeof metaSchema>
export type DocumentInput = Static<typeof documentInputSchema>
export type Replacement = Static<typeof replacementSchema>
export type DocumentSummary = Static<typeof documentSummarySchema>
export type Document = Static<typeof documentSchema>
export type FoundPassage = Static<typeof foundPassageSchema>
export type Answer = Static<typeof answerSchema>
/** "details" of a 409 already_added: the document that has this text. */
export type AlreadyAddedDetails = { id: string }
