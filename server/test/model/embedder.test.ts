// These tests use the real model and download it if it is missing. They run with `npm run test:model`, not with `npm test`.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { InferenceSession } from 'onnxruntime-node'
import { createEmbedder } from '../../src/embedder.ts'

const embedder = await createEmbedder()

const similarity = (a: number[], b: number[]) => a.reduce((sum, value, i) => sum + value * b[i]!, 0)
const largestDifference = (a: number[], b: number[]) => Math.max(...a.map((value, i) => Math.abs(value - b[i]!)))

test('gives the published values', async () => {
  // First numbers for this model and text in the tests of another project, with its tolerance:
  // https://github.com/qdrant/fastembed/blob/main/tests/test_text_onnx_embeddings.py
  const published = [0.01522374, -0.02271799, 0.00860278, -0.07424029, 0.00386434]
  const [vector] = await embedder.embedPassages(['hello world'])
  assert.ok(largestDifference(published, vector!) < 1e-3)
})

test('gives 384 numbers and length 1, also for an empty text', async () => {
  const vectors = await embedder.embedPassages(['A server listens on a port.', '', ' \n '])
  vectors.push(await embedder.embedQuestion('Which port?'))
  assert.equal(vectors.length, 4)
  for (const vector of vectors) {
    assert.equal(vector.length, 384)
    assert.ok(Math.abs(Math.hypot(...vector) - 1) < 1e-9)
  }
  assert.deepEqual(await embedder.embedPassages([]), [])
})

test('puts the same meaning nearer than another subject', async () => {
  const [first, same, other] = await embedder.embedPassages([
    'The request is refused when the body is too large.',
    'Payloads above the size limit are rejected.',
    'My grandmother grows tomatoes in her garden.',
  ])
  assert.ok(similarity(first!, same!) > similarity(first!, other!) + 0.1)
})

test('gives a text the same vector alone and beside longer texts, in the same order', async () => {
  const texts = Array.from({ length: 19 }, (_, i) => `Option ${i} changes the server. `.repeat(1 + ((i * 7) % 19)))
  const together = await embedder.embedPassages(texts)
  assert.equal(together.length, texts.length)
  for (const [i, text] of texts.entries()) {
    const [alone] = await embedder.embedPassages([text])
    assert.ok(largestDifference(alone!, together[i]!) < 1e-5)
  }
})

test('reads 512 tokens and ignores the rest', async () => {
  // One token per word, and two of the 512 mark the start and the end.
  const words = (count: number) => 'server '.repeat(count)
  const [full, lastWordRead, wordAfterTheEnd] = await embedder.embedPassages([
    words(510),
    `${words(509)}tomato`,
    `${words(510)}tomato`,
  ])
  assert.ok(largestDifference(full!, wordAfterTheEnd!) < 1e-5)
  assert.ok(largestDifference(full!, lastWordRead!) > 1e-3)
})

test('adds the prefix of the model card to questions only', async () => {
  const question = 'How do I limit the body size?'
  const [withPrefix, without] = await embedder.embedPassages([
    `Represent this sentence for searching relevant passages: ${question}`,
    question,
  ])
  const vector = await embedder.embedQuestion(question)
  assert.ok(largestDifference(vector, withPrefix!) < 1e-5)
  assert.ok(largestDifference(vector, without!) > 1e-3)
})

test('runs one batch at a time, and a failed one does not stop the next', async (t) => {
  let active = 0
  let runs = 0
  const run = async ({ input_ids: { dims } }: { input_ids: { dims: number[] } }) => {
    assert.equal(++active, 1)
    await new Promise(setImmediate)
    active -= 1
    if (++runs === 2) throw new Error('Second run')
    return { last_hidden_state: { data: new Float32Array(dims[0]! * dims[1]! * 384).fill(1) } }
  }
  t.mock.method(InferenceSession, 'create', async () => ({ run }))
  const fake = await createEmbedder()
  const twelve = Array<string>(12).fill('text') // Three batches.
  const results = await Promise.allSettled([fake.embedPassages(twelve), fake.embedPassages(twelve), fake.embedQuestion('Which?')])
  assert.deepEqual(results.map(({ status }) => status), ['fulfilled', 'rejected', 'fulfilled'])
  assert.equal(runs, 5) // Three, one that failed, and the question.
})

test('starts the runtime without its usage data', async (t) => {
  // With usage data on, the runtime writes a database and a device id in the home folder. It turns itself off when it
  // sees CI variables, so the new process gets none of them.
  const home = await mkdtemp(join(tmpdir(), 'embedder-home-'))
  t.after(() => rm(home, { recursive: true }))
  const script = `import { createEmbedder } from '${new URL('../../src/embedder.ts', import.meta.url)}'; await createEmbedder()`
  const result = spawnSync(process.execPath, ['--input-type=module', '--eval', script], {
    env: { HOME: home, PATH: process.env.PATH },
    encoding: 'utf8',
  })
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(await readdir(home), [])
})
