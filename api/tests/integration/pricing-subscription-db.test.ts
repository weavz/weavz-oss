import { afterAll, describe, expect, it } from 'vitest'
import { subscriptions, sessions } from '@weavz/core/db'
import { createCfDb } from '../../../packages/core/src/db/client-cloudflare'
import { shouldSchedulePlanDowngrade } from '../../../packages/core/src/billing/catalog'
import { createMockDb, createMockRuntime, createTestApp, createMockAuthSession, VALID_ORG } from '../helpers'

const source = process.env.WEAVZ_ADMIN_TEST_DATABASE_URL
const url = source ? new URL(source) : null
if (url) url.searchParams.set('options', `${url.searchParams.get('options') ?? ''} -c default_transaction_read_only=on`.trim())
const realDb = url ? createCfDb(url.toString()) : null
afterAll(async () => { await realDb?.$client.end() })

describe.skipIf(!realDb)('current billing subscription selection in PostgreSQL', () => {
  async function requestPlan(rows: Record<string, unknown>[]) {
    const runtime = createMockRuntime()
    await runtime.cache.set(`plan:${VALID_ORG}`, 'scale', 300)
    // Only subscription selection uses the real ORM/SQL; identity is a fixed
    // session fixture, and the CTE shadows the table without writing any data.
    runtime.db.select = ((fields: unknown) => ({ from: (table: unknown) => {
      if (table === subscriptions) return fields ? realDb!.select(fields as any).from(subscriptions) : realDb!.select().from(subscriptions)
      return createMockDb({ selectResult: table === sessions ? [{ activeOrganizationId: VALID_ORG }] : [] }).select(fields as any).from(table as any)
    } })) as any
    const original = realDb!.$client.query.bind(realDb!.$client)
    realDb!.$client.query = ((config: any, values: unknown[] = []) => {
      const query = typeof config === 'string' ? { text: config } : config
      const prefix = `with subscriptions as (select * from jsonb_populate_recordset(null::public.subscriptions, $${values.length + 1}::jsonb)) `
      return original({ ...query, text: prefix + query.text }, [...values, JSON.stringify(rows)])
    }) as any
    try {
      const app = createTestApp(runtime, { auth: createMockAuthSession() })
      const response = await app.request('/api/v1/billing/plan')
      expect(response.status).toBe(200)
      return await response.json()
    } finally {
      realDb!.$client.query = original as any
    }
  }

  const active = { id: '11111111-1111-4111-8111-111111111111', reference_id: VALID_ORG, plan: 'scale', status: 'active', ended_at: null, created_at: '2026-01-01', period_end: '2027-01-01', stripe_subscription_id: 'sub_existing_scale' }

  it.each(['incomplete', 'past_due'])('modifies active Scale rather than a newer %s checkout', async status => {
    const result = await requestPlan([
      active,
      { ...active, id: '22222222-2222-4222-8222-222222222222', plan: 'team', status, created_at: '2026-11-14', period_end: '2028-01-01', stripe_subscription_id: 'sub_pending' },
      { ...active, id: '33333333-3333-4333-8333-333333333333', plan: 'pro', ended_at: '2026-11-13', created_at: '2026-11-15', period_end: '2029-01-01', stripe_subscription_id: 'sub_ended' },
    ])
    expect(result.subscription).toMatchObject({ plan: 'scale', stripeSubscriptionId: 'sub_existing_scale' })
    expect(shouldSchedulePlanDowngrade(result.subscription.plan, 'team')).toBe(true)
  })

  it('keeps billing history accessible without forwarding an ended subscription ID', async () => {
    const result = await requestPlan([{ ...active, ended_at: '2026-11-13' }])
    expect(result.hasBillingHistory).toBe(true)
    expect(result.subscription).toBeNull()
  })
})
