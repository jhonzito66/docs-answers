import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { readConfig } from '../../src/config.ts'

const DATABASE_URL = 'postgres://localhost/docs'
const key = 'not-a-real-key'

test('a key alone does not turn live mode on', () => {
  for (const env of [{}, { ANSWERS: '' }, { ANSWERS: 'passages' }]) {
    assert.deepEqual(readConfig({ DATABASE_URL, ANTHROPIC_API_KEY: key, ...env }).answers, { mode: 'passages' })
  }
})

test('live mode needs ANSWERS=live and a key', () => {
  assert.deepEqual(readConfig({ DATABASE_URL, ANSWERS: 'live', ANTHROPIC_API_KEY: ` ${key}\n` }).answers, { mode: 'live', apiKey: key })
  for (const ANTHROPIC_API_KEY of [undefined, '', ' ']) {
    assert.throws(() => readConfig({ DATABASE_URL, ANSWERS: 'live', ANTHROPIC_API_KEY }), /ANSWERS=live needs ANTHROPIC_API_KEY/)
  }
})

test('refuses another value without repeating it: it could be a key in the wrong variable', () => {
  for (const ANSWERS of [key, 'LIVE', 'true']) {
    assert.throws(() => readConfig({ DATABASE_URL, ANSWERS }), { message: 'ANSWERS must be "passages" or "live"' })
  }
})

test('needs a database, and listens on this computer only', () => {
  assert.throws(() => readConfig({}), /DATABASE_URL is not set/)
  const { host, port } = readConfig({ DATABASE_URL, HOST: '', PORT: '' })
  assert.deepEqual({ host, port }, { host: '127.0.0.1', port: 3200 })
})

test('the port is checked at once', () => {
  for (const PORT of ['0', '65536', '-1', '3200.5', '1e3', 'abc', ' ']) {
    assert.throws(() => readConfig({ DATABASE_URL, PORT }), { message: 'PORT must be a whole number from 1 to 65535' }, PORT)
  }
  for (const PORT of ['1', '65535']) assert.equal(readConfig({ DATABASE_URL, PORT }).port, Number(PORT))
})

test('the server does not start in live mode without a key', () => {
  const main = fileURLToPath(new URL('../../src/main.ts', import.meta.url))
  // Nothing listens on port 1: if the check were missing, the start would fail with another message.
  const env = { PATH: process.env.PATH, ANSWERS: 'live', DATABASE_URL: 'postgres://127.0.0.1:1/none' }
  const { status, stderr } = spawnSync(process.execPath, [main], { env, encoding: 'utf8' })
  assert.equal(status, 1)
  assert.match(stderr, /ANSWERS=live needs ANTHROPIC_API_KEY/)
})
