import { createApp, loggable } from './app.ts'
import { readConfig } from './config.ts'
import { createPool } from './db.ts'
import { prepareDocuments } from './documents.ts'
import { createEmbedder } from './embedder.ts'
import { migrate } from './migrate.ts'

const config = readConfig() // First: a wrong configuration must stop the start.
const embedder = await createEmbedder()

try {
  // Without time limits: another process may be migrating or preparing the documents.
  const setup = createPool(config.databaseUrl, {})
  await migrate(setup)
  console.log('Preparing the documents. The first start can take a minute or more.')
  await prepareDocuments({ pool: setup, embedder })
  await setup.end()
} catch (error) {
  // Never the whole error: it can hold document text, or the password of the database.
  console.error('The start failed:', loggable(error as Error))
  process.exit(1)
}

const pool = createPool(config.databaseUrl)
const app = createApp({ pool, embedder, mode: config.answers.mode }, process.stdout)

async function stop() {
  setTimeout(() => process.exit(1), 8_000).unref() // PostgreSQL rolls back what was not committed.
  await app.close()
  await pool.end()
}
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => void stop())

await app.listen({ host: config.host, port: config.port })
