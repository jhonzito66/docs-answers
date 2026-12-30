import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createPool, transaction } from '../../src/db.ts'
import { testDatabase } from './helpers.ts'

test('a query that takes too long is stopped in the database, not only abandoned', async () => {
  const admin = await testDatabase()
  const pool = createPool(process.env.TEST_DATABASE_URL!, { statement_timeout: 200, query_timeout: 5_000 })
  try {
    await assert.rejects(transaction(pool, (client) => client.query("SELECT pg_sleep(4), 'slow'")), { code: '57014' })
    const { rows } = await admin.query("SELECT 1 FROM pg_stat_activity WHERE state = 'active' AND query LIKE 'SELECT pg_sleep%'")
    assert.equal(rows.length, 0)
  } finally {
    await pool.end()
    await admin.end()
  }
})
