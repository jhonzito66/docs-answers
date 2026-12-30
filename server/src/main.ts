import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createApp, loggable } from './app.ts'
import { readConfig } from './config.ts'
import { createPool } from './db.ts'
import { prepareDocuments } from './documents.ts'
import { createEmbedder } from './embedder.ts'
import { migrate } from './migrate.ts'

/** Never prints the whole error: it can hold document text, or the password of the database. */
function fail(message: string, error: unknown): never {
  console.error(message, loggable(error as Error))
  process.exit(1)
}

const config = readConfig() // First: a wrong configuration must stop the start.

// Without time limits: another process may be migrating or preparing the documents.
const setup = createPool(config.databaseUrl, {})
try {
  await setup.query('SELECT 1')
} catch (error) {
  fail('The database cannot be used. Check DATABASE_URL and that the database runs.', error)
}

const embedder = await createEmbedder()
try {
  await migrate(setup)
  await prepareDocuments({ pool: setup, embedder })
  await setup.end()
} catch (error) {
  fail('The start failed.', error)
}

const pool = createPool(config.databaseUrl)
// Loaded only in live mode, so that without it nothing here can call the paid API.
const answers = config.answers.mode === 'live'
  ? { mode: 'live' as const, claude: (await import('./claude.ts')).createClaude(config.answers.apiKey) }
  : { mode: 'passages' as const }
const web = fileURLToPath(new URL('../../web/dist', import.meta.url))
// The folder is missing until the page is built. The API works without it.
const app = createApp({ pool, embedder, ...answers }, process.stdout, existsSync(web) ? web : undefined)

async function stop() {
  setTimeout(() => process.exit(1), 8_000).unref() // PostgreSQL rolls back what was not committed. A paid answer that is not ready is lost.
  await app.close()
  await pool.end()
}
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => void stop())

await app.listen({ host: config.host, port: config.port })
