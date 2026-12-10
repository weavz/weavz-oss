import { afterAll, describe, expect, it } from 'vitest'
import { eq, sql } from 'drizzle-orm'
import { createCfDb } from '../../../packages/core/src/db/client-cloudflare'
import { organizations } from '@weavz/core/db'
import { createMockRuntime, createTestApp } from '../helpers'

// The real schema detects driver encoding, row shape, date and transaction
// regressions that mock builders cannot. PostgreSQL enforces read-only access.
const databaseUrl = process.env.WEAVZ_ADMIN_TEST_DATABASE_URL
const readonlyUrl = databaseUrl ? new URL(databaseUrl) : null
if (readonlyUrl) readonlyUrl.searchParams.set('options', `${readonlyUrl.searchParams.get('options') ?? ''} -c default_transaction_read_only=on`.trim())
const db = readonlyUrl ? createCfDb(readonlyUrl.toString()) : null

afterAll(async () => { await db?.$client.end() })

describe.skipIf(!db)('Cloudflare node-postgres database adapter', () => {
  it('preserves query-builder mapping, raw results, parameters and nested transactions', async () => {
    const rows = await db!.select({ id: organizations.id, createdAt: organizations.createdAt }).from(organizations).limit(1)
    expect(rows.length).toBe(1)
    expect(rows[0].createdAt).toBeInstanceOf(Date)
    const raw = await db!.execute(sql`select ${rows[0].id}::text as id, ${JSON.stringify({ ok: true })}::jsonb as value`)
    expect(raw.rows[0]).toEqual({ id: rows[0].id, value: { ok: true } })
    const selected = await db!.transaction(tx => tx.transaction(inner => inner.select({ id: organizations.id }).from(organizations).where(eq(organizations.id, rows[0].id))))
    expect(selected).toEqual([{ id: rows[0].id }])
    const readonly = await db!.execute(sql`show default_transaction_read_only`)
    expect(readonly.rows[0].default_transaction_read_only).toBe('on')
  })

  it('runs every admin overview query and reconciles the pg result rows', async () => {
    const runtime = createMockRuntime()
    runtime.db = db!
    runtime.config.productAdminEmails = ['admin@example.com']
    const app = createTestApp(runtime, { auth: { api: { getSession: async () => ({ user: { id: 'admin', email: 'admin@example.com', name: 'Admin', image: null }, session: { id: 'session' } }) } } as any })
    const res = await app.request('/api/internal/admin/overview')
    expect(res.status).toBe(200)
    const { overview, planSummaries } = await res.json()
    const counts = await db!.execute(sql`select (select count(*)::int from organizations) as organizations, (select count(*)::int from workspaces) as workspaces`)
    expect(overview.organizations).toBe(counts.rows[0].organizations)
    expect(overview.workspaces).toBe(counts.rows[0].workspaces)
    expect(planSummaries.reduce((total: number, row: any) => total + row.organizationCount, 0)).toBe(overview.organizations)
    const vouchers = await app.request('/api/internal/admin/vouchers')
    expect(vouchers.status).toBe(200)
    const { metrics } = await vouchers.json()
    expect(metrics.activeVouchers + metrics.revokedVouchers + metrics.expiredVouchers + metrics.exhaustedVouchers).toBeLessThanOrEqual(metrics.totalVouchers)
  })
})
