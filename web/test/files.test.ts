import assert from 'node:assert/strict'
import { test } from 'node:test'
import { limits } from '../../server/src/schema.ts'
import { call } from '../src/api.ts'
import { readFile } from '../src/files.ts'

const file = (name: string, content: BlobPart) => new File([content], name)
const code = (name: string, content: BlobPart) => readFile(file(name, content), limits).then(() => 'read', (error) => error.code)

test('a file becomes a document, and each problem has its own code', async () => {
  assert.deepEqual(await readFile(file('notes.v2.MD', 'é'), limits), { title: 'notes.v2', format: 'markdown', text: 'é' })
  assert.equal(await code('a.pdf', 'x'), 'wrong_type')
  assert.equal(await code('.md', 'x'), 'blank_title')
  assert.equal(await code('a.txt', new Uint8Array([0x41, 0xff])), 'not_utf8')
  assert.equal(await code('a.md', 'a'.repeat(200_001)), 'text_too_large')
})

test('a file that cannot be read is not called a wrong text', async () => {
  const gone = { name: 'a.md', size: 1, arrayBuffer: () => Promise.reject(new DOMException('gone', 'NotFoundError')) }
  await assert.rejects(readFile(gone, limits), { code: 'unreadable' })
})

test('reading from the server has a time limit, and a paid question has none', async (t) => {
  const signals: unknown[] = []
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    signals.push(init.signal)
    return Response.json({})
  })
  await call('GET', '/meta')
  await call('POST', '/answers', {})
  assert.ok(signals[0] instanceof AbortSignal)
  assert.equal(signals[1], undefined)
})
