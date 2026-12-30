import { Type, type Static } from 'typebox'

// One definition gives the checks, the TypeScript types and the OpenAPI file. The web app imports only types from here.

export const limits = {
  documents: 100,
  documentBytes: 200_000,
  titleCharacters: 200,
  /** A text of tiny sections would otherwise give 50,000 passages and keep the search model busy for many minutes. */
  passagesPerDocument: 1000,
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

export const metaSchema = Type.Object({
  mode: Type.Enum(['passages', 'live']),
  limits: Type.Object({
    documents: Type.Integer(),
    documentBytes: Type.Integer({ description: 'Of the text in UTF-8' }),
    titleCharacters: Type.Integer(),
    passagesPerDocument: Type.Integer(),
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

export type ApiError = Static<typeof errorSchema>
export type Meta = Static<typeof metaSchema>
export type DocumentInput = Static<typeof documentInputSchema>
export type Replacement = Static<typeof replacementSchema>
export type DocumentSummary = Static<typeof documentSummarySchema>
export type Document = Static<typeof documentSchema>
/** "details" of a 409 already_added: the document that has this text. */
export type AlreadyAddedDetails = { id: string }
