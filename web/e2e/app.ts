import { expect, type Locator, type Page, test as base } from '@playwright/test'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createApp } from '../../server/src/app.ts'
import type { Claude, ModelAnswer, ProviderFailure } from '../../server/src/claude.ts'
import { prepareDocuments } from '../../server/src/documents.ts'
import type { Embedder } from '../../server/src/embedder.ts'
import type { DocumentInput, DocumentSummary, FoundPassage } from '../../server/src/schema.ts'
import { testDatabase } from '../../server/test/db/helpers.ts'

export { expect }

const webRoot = fileURLToPath(new URL('../dist', import.meta.url))
const embedder: Embedder = {
  embedPassages: async (texts) => texts.map(() => Array(384).fill(1)),
  embedQuestion: async () => Array(384).fill(1),
}

type Reply = ModelAnswer | ProviderFailure
type Server = {
  /** What the fake Claude answers. A test must set it: there is no other answer. */
  reply: (passages: FoundPassage[]) => Reply | Promise<Reply>
  /** The questions of all "paid" calls. */
  calls: string[]
  addExamples: () => Promise<void>
}

/** The real server and database with the built page. Live mode has this fake in place of the only code that calls the API. */
export const test = base.extend<{ mode: 'passages' | 'live'; server: Server }>({
  mode: ['live', { option: true }],
  server: [async ({ mode, baseURL }, provide) => {
    if (!existsSync(webRoot)) throw new Error('web/dist is missing. Run "npm run test:e2e", which builds it.')
    const pool = await testDatabase()
    const server: Server = {
      reply: () => { throw new Error('This test did not expect a paid call') },
      calls: [],
      addExamples: () => prepareDocuments({ pool, embedder }),
    }
    const claude: Claude = {
      model: 'fake',
      ask: async (question, passages) => {
        server.calls.push(question)
        return server.reply(passages)
      },
    }
    const app = createApp({ pool, embedder, ...(mode === 'live' ? { mode, claude } : { mode }) }, undefined, webRoot)
    await app.listen({ host: '127.0.0.1', port: Number(new URL(baseURL!).port) })
    await provide(server)
    await app.close()
    await pool.end()
  }, { auto: true }],

  // In every test: nothing leaves this computer, and the page breaks no rule of its Content-Security-Policy.
  page: async ({ page, baseURL }, provide) => {
    const problems: string[] = []
    page.on('request', (request) => { if (new URL(request.url()).origin !== baseURL) problems.push(`Request to ${request.url()}`) })
    page.on('console', (message) => { if (message.text().includes('Content Security Policy')) problems.push(message.text()) })
    page.on('pageerror', (error) => problems.push(String(error)))
    await provide(page)
    expect(problems).toEqual([])
  },
})

/** An answer of the fake. A part with a quote points to the first passage that has it, as the API does. */
export function says(passages: FoundPassage[], ...parts: [text: string, quote?: string][]): ModelAnswer {
  return {
    model: 'fake', stopReason: 'end_turn', usage: { inputTokens: 1, outputTokens: 1 },
    parts: parts.map(([text, quote]) => {
      const passage = Math.max(0, passages.findIndex((other) => quote && other.text.includes(quote)))
      return { text, citations: quote ? [{ passage, citedText: quote, start: Math.max(0, passages[passage]!.text.indexOf(quote)) }] : [] }
    }),
  }
}
export const failed: ProviderFailure = { error: 'provider_failed', type: 'Fake' }

/** What happens outside this browser tab: a plain call of the API. */
export async function api<T = DocumentSummary>(page: Page, method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, data?: object): Promise<T> {
  const response = await page.request.fetch(`/api/v1${path}`, { method, data })
  expect(response.ok(), await response.text()).toBe(true)
  return (response.status() === 204 ? undefined : await response.json()) as T
}
export const add = (page: Page, title: string, text: string, format: DocumentInput['format'] = 'markdown') =>
  api(page, 'POST', '/documents', { title, format, text } satisfies DocumentInput)

export const field = (page: Page) => page.getByRole('textbox', { name: 'Ask your documents a question' })
export const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: true })
export const heading = (page: Page, name: string) => page.getByRole('heading', { name, exact: true })
/** The documents on the right, or the library. */
export const sheet = (page: Page) => page.getByRole('complementary', { name: 'Documents' })
export const mark = (page: Page) => sheet(page).locator('mark')
/** The marked text of a quote or a passage, whole, also if it crosses several elements. */
export const marked = async (page: Page) => (await sheet(page).locator('[data-place]').allTextContents()).join('')

export async function ask(page: Page, question: string) {
  await expect(button(page, /^(Ask|Find passages)$/)).toBeEnabled() // Until the setup has loaded, Enter does nothing.
  await field(page).fill(question)
  await field(page).press('Enter')
}
export async function choose(page: Page, ...files: { name: string; text: string | Buffer }[]) {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), button(page, 'Add documents').click()])
  await chooser.setFiles(files.map(({ name, text }) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(text) })))
}

/** The page has drawn what just arrived. For checks that something did not change. */
export const settle = (page: Page) => page.evaluate(() => new Promise((resolve) => { requestAnimationFrame(() => setTimeout(resolve)) }))

/** Goes there with the Tab key only. */
export async function tabTo(page: Page, target: Locator) {
  for (let i = 0; i < 60; i++) {
    if (await target.evaluate((element) => element === document.activeElement)) return
    await page.keyboard.press('Tab')
  }
  throw new Error(`The Tab key does not reach ${String(target)}`)
}
