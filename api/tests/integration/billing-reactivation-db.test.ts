import { afterAll, describe, expect, it } from 'vitest'
import postgres from 'postgres'
import { getTableName } from 'drizzle-orm'
import { PgDialect } from 'drizzle-orm/pg-core'
import { reactivateSuspendedResources } from '@weavz/core/billing'

const url = process.env.WEAVZ_ADMIN_TEST_DATABASE_URL
const client = url ? postgres(url, { max: 1, prepare: false, connect_timeout: 10, connection: { default_transaction_read_only: 'on' } }) : null
afterAll(async () => { await client?.end({ timeout: 2 }) })

describe.skipIf(!client)('billing reactivation boundaries in PostgreSQL', () => {
  it('reactivates only this organization’s billing suspensions, preserving manual and security decisions', async () => {
    const predicates: Array<{ table: any; predicate: any }> = []
    const db: any = {
      execute: async () => [],
      transaction: async (run: (tx: any) => unknown) => run(db),
      update: (table: unknown) => ({ set: () => ({ where: (predicate: unknown) => {
        predicates.push({ table, predicate })
        return Promise.resolve([])
      } }) }),
    }
    await reactivateSuspendedResources(db, 'org-1')
    expect(predicates).toHaveLength(3)
    for (const { table, predicate } of predicates) {
      const name = getTableName(table)
      const compiled = new PgDialect().sqlToQuery(predicate)
      // Actual production predicates run over read-only CTE fixtures. No
      // customer tables are read or modified by this test.
      const rows = await client!.unsafe(`with "${name}"(id, org_id, suspended, suspend_reason) as (values
        ('billing', 'org-1', true, 'plan_limit_exceeded'),
        ('manual', 'org-1', true, 'manual_security_review'),
        ('other-org', 'org-2', true, 'plan_limit_exceeded'),
        ('active', 'org-1', false, 'plan_limit_exceeded')
      ) select id from "${name}" where ${compiled.sql}`, compiled.params as any[])
      expect(rows.map(row => row.id)).toEqual(['billing'])
    }
  })
})
