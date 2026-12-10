import { afterAll, describe, expect, it } from 'vitest'
import postgres from 'postgres'
import { drizzle } from 'drizzle-orm/postgres-js'
import { PgDialect } from 'drizzle-orm/pg-core'
import { createMockRuntime, createTestApp } from '../helpers'

// Opt in against a real schema to catch SQL syntax and driver encoding bugs that
// mock query builders cannot detect. Every connection is read-only.
const databaseUrl = process.env.WEAVZ_ADMIN_TEST_DATABASE_URL
const client = databaseUrl ? postgres(databaseUrl, {
  max: 2, prepare: false, connect_timeout: 10, idle_timeout: 1,
  connection: { default_transaction_read_only: 'on' },
}) : null

afterAll(async () => { await client?.end({ timeout: 2 }) })

function adminApp(db: any) {
  const runtime = createMockRuntime()
  runtime.db = db
  runtime.config.productAdminEmails = ['admin@example.com']
  return createTestApp(runtime, { auth: {
    api: { getSession: async () => ({ user: { id: 'admin', email: 'admin@example.com', name: 'Admin', image: null }, session: { id: 'session' } }) },
  } as any })
}

describe.skipIf(!client)('admin statistics on PostgreSQL', () => {
  it('runs every overview query and agrees with independent platform counts', async () => {
    const app = adminApp(drizzle(client!))
    const res = await app.request('/api/internal/admin/overview')
    expect(res.status).toBe(200)
    const body = await res.json()
    const [counts] = await client!`select
      (select count(*)::int from organizations) as organizations,
      (select count(*)::int from users) as users,
      (select count(*)::int from workspaces) as workspaces,
      (select count(*)::int from mcp_servers) as mcp_servers,
      (select count(*)::int from api_keys) as api_keys`
    expect(body.overview.organizations).toBe(counts.organizations)
    expect(body.overview.users).toBe(counts.users)
    expect(body.overview.apiKeys).toBe(counts.api_keys)
    expect(body.overview.workspaces).toBe(counts.workspaces)
    expect(body.overview.mcpServers).toBe(counts.mcp_servers)
    expect(body.overview.activePlanGrants + body.overview.activeAddonGrants).toBe(body.overview.activeEntitlementGrants)
    expect(body.planSummaries.reduce((total: number, row: any) => total + row.organizationCount, 0)).toBe(counts.organizations)
    expect(body.planSummaries.reduce((total: number, row: any) => total + row.actionExecutionsThisMonth, 0)).toBe(body.overview.actionExecutionsThisMonth)
  })

  it('runs all voucher queries without reporting more inactive codes than exist', async () => {
    const res = await adminApp(drizzle(client!)).request('/api/internal/admin/vouchers')
    expect(res.status).toBe(200)
    const { metrics } = await res.json()
    expect(metrics.activeVouchers + metrics.revokedVouchers + metrics.expiredVouchers + metrics.exhaustedVouchers).toBeLessThanOrEqual(metrics.totalVouchers)
  })

  it('counts revoked, expired, exhausted, and scheduled overlaps only once', async () => {
    const dialect = new PgDialect()
    const db = { execute: async (query: any) => {
      const compiled = dialect.sqlToQuery(query)
      if (!compiled.sql.includes('as "totalVouchers"')) return []
      // Read-only CTE fixtures exercise the actual route SQL on PostgreSQL.
      return client!.unsafe(`with voucher_codes(revoked_at, valid_from, valid_until, max_redemptions, redemption_count) as (values
        (null::timestamp, now() - interval '1 day', null::timestamp, 1, 0),
        (now(), now() - interval '2 days', now() - interval '1 day', 1, 1),
        (null::timestamp, now() - interval '2 days', now() - interval '1 day', 1, 1),
        (null::timestamp, now() - interval '1 day', null::timestamp, 1, 1),
        (null::timestamp, now() + interval '1 day', null::timestamp, 1, 1)
      ), voucher_redemptions as (select null::uuid as org_id, null::timestamp as redeemed_at where false)
      ${compiled.sql}`, compiled.params as any[])
    } }
    const res = await adminApp(db).request('/api/internal/admin/vouchers')
    expect(res.status).toBe(200)
    expect((await res.json()).metrics).toMatchObject({ totalVouchers: 5, activeVouchers: 1, revokedVouchers: 1, expiredVouchers: 1, exhaustedVouchers: 1 })
  })
})
