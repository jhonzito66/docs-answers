import type { Answer, Meta, SearchMode } from '../../server/src/schema.ts'
import type { Failure } from './api.ts'

type Limits = Meta['limits']

export const searches: Record<SearchMode, { name: string; note: string }> = {
  full_text: { name: 'Same words', note: 'Finds passages that have words of your question. Works in English.' },
  vector: { name: 'Similar meaning', note: 'Finds passages with a similar meaning, also in other words. It always finds something, even if nothing fits.' },
  hybrid: { name: 'Both', note: 'Joins the two searches. It always finds something, even if nothing fits.' },
}

export const notFound: Record<NonNullable<Answer['reason']>, [heading: string, text: string]> = {
  no_match: ['No passage found', 'No passage has the words of your question. Search works in English and skips words like "what" and "the". Ask with words that the document uses.'],
  not_in_passages: ['I don’t know', 'Claude read these passages and found no answer in them. Another part of your documents may still have it. Ask with words that the document uses, or open a document and look for yourself.'],
  no_verified_citation: ['I don’t know', 'Claude wrote an answer, but none of its sources could be found in your documents. So the answer is not shown. You can read the passages below.'],
}

const unreadable = ['This question could not be read', 'Type it again, as plain text.'] as const
const askErrors: Record<string, readonly [heading: string, text: string, again?: true]> = {
  nul_character: unreadable, not_utf8: unreadable, bad_request: unreadable, text_too_large: unreadable, invalid_request: unreadable,
  search_timeout: ['The search took too long', 'Ask a shorter question.'],
  documents_changed: ['The documents changed. Ask again.', 'A document in this answer changed while it was written, so the answer is not shown.', true],
  busy: ['Another answer is being written', 'One answer is written at a time. Wait for it, then ask again.', true],
  call_limit_reached: ['The limit of paid questions is reached', 'This copy allows {calls} until it is restarted. Failed ones count too.'],
  provider_rate_limited: ['Claude accepts no more requests for now', 'It is a rate limit or a spend limit. Wait a minute, then ask again. If it stays so, look in the Claude Console.', true],
  model_refused: ['Claude did not answer this question', 'Ask it in another way, or read the passages.'],
  answer_cut_off: ['The answer was too long', 'It was cut off, so it is not shown. Ask about one thing only.'],
  provider_timeout: ['The answer took too long', 'Claude did not finish in 60 seconds. This question may still cost money.', true],
  provider_failed: ['Claude gave no answer', 'Try again later. If it stays so, check the key and the spend limit in the Claude Console.', true],
  stopping: ['The server is stopping', 'No paid question was sent. Ask again after it starts.', true],
  database_unavailable: ['The documents cannot be reached', 'The database does not answer. Check that it is running.', true],
  unknown_host: ['Open this app at localhost', 'It only answers on this computer.'],
  cross_site: ['This request was refused', 'It came from another website. Open the app itself.'],
  internal: ['Something went wrong', 'The server had an error. Try again.', true],
  no_reply: ['The server does not answer', 'Check that it is running. After an update it can take a few minutes to prepare your documents.', true],
}

/** For everything except files: asking, and reading the setup, the list or a document. */
export function describeError({ code, message }: Pick<Failure, 'code' | 'message'>, limits?: Limits) {
  const [heading, text, again] = askErrors[code] ?? ['Something went wrong', message, true]
  return { heading, text: text.replace('{calls}', String(limits?.paidCallsPerStart)), again: !!again }
}

const notText = 'This is not a text file.'
const fileErrors: Record<string, string> = {
  wrong_type: 'Only .md and .txt files can be added.',
  text_too_large: 'This file has {size} KB. The limit is {limit} KB. Split it into smaller files.',
  empty_text: 'This file has no text.',
  unreadable: 'This file could not be read. It may have moved or changed. Choose it again.',
  not_utf8: 'This is not a text in UTF-8. Save it as UTF-8, then add it again.',
  nul_character: notText, bad_request: notText, invalid_request: notText,
  pdf_not_supported: 'This is a PDF. Save it as Markdown or plain text, then add it again.',
  blank_title: 'This file needs a name. Rename it, then add it again.',
  already_added: 'You already have this text.',
  too_many_documents: 'You have {documents} documents, and that is the limit. Remove one first.',
  no_reply: 'The server did not answer. Look in the list before you add it again.',
}

export function describeFileError({ code, message }: Pick<Failure, 'code' | 'message'>, bytes: number, limits: Limits): string {
  const other = askErrors[code]
  const text = fileErrors[code] ?? (code === 'too_many_passages' || !other ? message : `${other[0]}. ${other[1]}`)
  return text.replace('{size}', String(Math.ceil(bytes / 1000))).replace('{limit}', String(limits.documentBytes / 1000)).replace('{documents}', String(limits.documents))
}
