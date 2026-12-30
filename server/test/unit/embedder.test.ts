// The download, against a small server on this computer. The tests with the real model are in test/model.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer, type RequestListener } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { ensureModelFiles } from '../../src/model-files.ts'

const content = Buffer.alloc(300_000, 'model')

async function setUp(t: TestContext, answer: RequestListener) {
  const directory = await mkdtemp(join(tmpdir(), 'model-files-'))
  t.after(() => rm(directory, { recursive: true }))
  let requests = 0
  const server = createServer((request, response) => {
    requests += 1
    answer(request, response)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/model.onnx`
  const files = [{ name: 'model.onnx', url, sha256: createHash('sha256').update(content).digest('hex') }]
  return { directory, path: join(directory, 'model.onnx'), run: () => ensureModelFiles(directory, files), requests: () => requests }
}

test('downloads a missing file once, then needs no request', async (t) => {
  const { directory, path, run, requests } = await setUp(t, (_, response) => response.end(content))
  await run()
  assert.deepEqual(await readFile(path), content)
  assert.deepEqual(await readdir(directory), ['model.onnx'])
  await run()
  assert.equal(requests(), 1)
})

test('refuses a wrong checksum and leaves no file', async (t) => {
  const { directory, run } = await setUp(t, (_, response) => response.end('something else'))
  await assert.rejects(run, (error: Error) => /Wrong checksum/.test((error.cause as Error).message))
  assert.deepEqual(await readdir(directory), [])
})

test('leaves no file when the download stops in the middle', async (t) => {
  const { directory, run } = await setUp(t, (_, response) => {
    response.writeHead(200, { 'content-length': content.length })
    response.write(content.subarray(0, 100_000), () => response.destroy())
  })
  await assert.rejects(run, /Could not download model\.onnx/)
  assert.deepEqual(await readdir(directory), [])
})

test('refuses an error answer', async (t) => {
  const { directory, run } = await setUp(t, (_, response) => response.writeHead(503).end())
  await assert.rejects(run, (error: Error) => /answered 503/.test((error.cause as Error).message))
  assert.deepEqual(await readdir(directory), [])
})

test('replaces a damaged file', async (t) => {
  const { path, run } = await setUp(t, (_, response) => response.end(content))
  await writeFile(path, content.subarray(1))
  await run()
  assert.deepEqual(await readFile(path), content)
})

test('two downloads at the same time do not damage each other', async (t) => {
  const { directory, path, run, requests } = await setUp(t, (_, response) => {
    response.write(content.subarray(0, 100_000))
    setTimeout(() => response.end(content.subarray(100_000)), 50)
  })
  await Promise.all([run(), run()])
  assert.equal(requests(), 2)
  assert.deepEqual(await readFile(path), content)
  assert.deepEqual(await readdir(directory), ['model.onnx'])
})
