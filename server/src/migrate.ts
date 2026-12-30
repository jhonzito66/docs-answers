import { readdir, readFile } from 'node:fs/promises'
import type pg from 'pg'
import { transaction } from './db.ts'

/** Applies the new db/NNN_*.sql files in order. Safe to repeat and to run twice at once. Tests pass another folder. */
export async function migrate(pool: pg.Pool, folder = new URL('../db/', import.meta.url)): Promise<void> {
  const files = (await readdir(folder)).filter((name) => /^\d{3}_.*\.sql$/.test(name)).sort()
  for (const name of files) {
    const sql = await readFile(new URL(name, folder), 'utf8')
    await transaction(pool, async (client) => {
      // Any fixed number works; it only has to be the same in every process.
      await client.query('SELECT pg_advisory_xact_lock(20261229)')
      await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
        name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`)
      const applied = await client.query('SELECT 1 FROM schema_migrations WHERE name = $1', [name])
      if (applied.rowCount) return
      await client.query(sql)
      await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [name])
    })
  }
}
