import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { limits } from '../../server/src/schema.ts'
import { describeError, describeFileError } from '../src/texts.ts'

type Path = Record<string, { description?: string }>
const { info, paths } = JSON.parse(readFileSync(new URL('../../docs/openapi.json', import.meta.url), 'utf8')) as { info: { description: string }; paths: Record<string, Path> }
/** The codes that the documentation of the API names after "Errors:", so that a new one without a text fails here. */
const codes = (path: string, method: string) => {
  const description = paths[path]?.[method]?.description?.split('Errors:')[1]
  assert.ok(description, `${method} ${path}`)
  return [...`${description} ${info.description.split('Any request')[1]}`.matchAll(/`([a-z0-9_]+)`/g)].map((match) => match[1]!)
}
const unknown = describeError({ code: 'new', message: 'From the server' })

test('an unknown code shows the message of the server', () => {
  assert.deepEqual(unknown, { heading: 'Something went wrong', text: 'From the server', again: true })
  assert.equal(describeFileError({ code: 'new', message: 'From the server' }, 1, limits), 'From the server')
})

test('every error of a question has its own text', () => {
  const found = new Set([...codes('/api/v1/search', 'post'), ...codes('/api/v1/answers', 'post'), 'database_unavailable', 'internal', 'no_reply'])
  found.delete('blank_question') // Never sent: the form says it under the field.
  assert.ok(found.size >= 18, [...found].join(' '))
  for (const code of found) assert.notEqual(describeError({ code, message: 'From the server' }, limits).text, 'From the server', code)
  assert.match(describeError({ code: 'call_limit_reached', message: '' }, limits).text, /allows 100 /)
})

test('every error of a file has its own text', () => {
  const found = codes('/api/v1/documents', 'post').filter((code) => code !== 'too_many_passages') // The server knows the number.
  assert.ok(found.length >= 11, found.join(' '))
  for (const code of [...found, 'wrong_type', 'unreadable', 'internal', 'no_reply']) {
    const text = describeFileError({ code, message: 'From the server' }, 250_001, limits)
    assert.notEqual(text, 'From the server', code)
    assert.doesNotMatch(text, /[{}]|undefined/)
  }
  assert.equal(describeFileError({ code: 'text_too_large', message: '' }, 250_001, limits), 'This file has 251 KB. The limit is 200 KB. Split it into smaller files.')
})
