import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { createApp } from '../../src/app.ts'

const folder = await mkdtemp(join(tmpdir(), 'docs-answers-web-'))
const root = join(folder, 'dist')
await mkdir(join(root, 'assets'), { recursive: true })
await writeFile(join(root, 'index.html'), '<div id="root"></div>')
await writeFile(join(root, 'icon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>')
await writeFile(join(root, 'assets/index-abc.js'), 'export {}')
await writeFile(join(root, 'assets/index-abc.css'), 'body {}')
await writeFile(join(folder, 'secret.txt'), 'SECRET')

// None of these requests may need the database or the model.
const app = createApp({ pool: undefined as any, embedder: undefined as any, mode: 'passages' }, undefined, root)
after(async () => {
  await app.close()
  await rm(folder, { recursive: true })
})
const get = (url: string, headers: Record<string, string> = {}) => app.inject({ url, headers: { host: 'localhost:3200', ...headers } })

test('the page and its files have the right type, caching and security headers', async () => {
  const askEveryTime = 'public, max-age=0'
  const forever = 'public, max-age=31536000, immutable'
  const table = [
    ['/', 'text/html; charset=utf-8', askEveryTime],
    ['/icon.svg', 'image/svg+xml', askEveryTime],
    ['/assets/index-abc.js', 'application/javascript; charset=utf-8', forever],
    ['/assets/index-abc.css', 'text/css; charset=utf-8', forever],
  ] as const
  for (const [url, type, caching] of table) {
    const response = await get(url)
    assert.equal(response.statusCode, 200, url)
    assert.equal(response.headers['content-type'], type, url)
    assert.equal(response.headers['cache-control'], caching, url)
    assert.equal(response.headers['content-security-policy'], "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; " +
      "img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'", url)
    assert.equal(response.headers['x-content-type-options'], 'nosniff', url)
    assert.equal(response.headers['referrer-policy'], 'no-referrer', url)
    assert.equal((await get(url, { 'if-none-match': String(response.headers.etag) })).statusCode, 304, url)
  }
})

test('every other address is a JSON 404, and none leaves the folder', async () => {
  const paths = [
    '/api', '/api/unknown', '/api/v1/unknown', '/unknown', '/assets', '/assets/', '/assets/old.js',
    '/../secret.txt', '/assets/../../secret.txt', '/%2e%2e/secret.txt', '/assets/..%2f..%2fsecret.txt', '/..%5csecret.txt', '//secret.txt',
  ]
  for (const url of paths) {
    const response = await get(url)
    assert.equal(response.statusCode, 404, url)
    assert.equal(response.json().error.code, 'not_found', url)
  }
})

test('the page is refused to other Host names, and /docs still works beside it', async () => {
  assert.equal((await get('/', { host: 'evil.example' })).statusCode, 403)
  assert.equal((await get('/docs/')).statusCode, 200)
})
