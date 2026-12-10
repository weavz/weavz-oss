import { afterEach, describe, expect, it, vi } from 'vitest'
import { stripe } from '@better-auth/stripe'
import { createAuth } from '@weavz/core/auth'
import { PgDialect } from 'drizzle-orm/pg-core'
import { createMockDb } from '../helpers'

const managedOrg = 'org-owner'
const memberOrg = 'org-member'
const userId = 'multi-org-user'
const dashboardUrl = 'https://dashboard.example.com'
const dialect = new PgDialect()
const reachedResource = new Error('Stopped at protected subscription lookup')
const operations = ['upgradeSubscription', 'cancelSubscription', 'restoreSubscription', 'createBillingPortal'] as const

function fixture(activeOrganizationId = memberOrg) {
  const membershipReads: unknown[][] = []
  const db = createMockDb()
  db.select = () => ({
    from() { return this },
    where(condition: Parameters<typeof dialect.sqlToQuery>[0]) {
      const { params } = dialect.sqlToQuery(condition)
      membershipReads.push(params)
      return { limit: async () => [{ role: params[0] === managedOrg && params[1] === userId ? 'owner' : 'member' }] }
    },
  })

  // Reuse Weavz's configured authorization callback, rather than copying its
  // role logic into the fixture. Constructing auth does not contact Stripe.
  const auth = createAuth(db, {
    secret: 'fixture-secret-'.repeat(3), baseUrl: 'https://api.example.com',
    dashboardUrl, trustedOrigins: [dashboardUrl],
    stripeSecretKey: 'sk_test_fixture_only', stripeWebhookSecret: 'whsec_fixture_only',
    stripePlans: [{ name: 'pro', priceId: 'price_fixture_pro' }],
  }) as any
  const configured = auth.options.plugins.find((plugin: any) => plugin.id === 'stripe').options
  const authorizeReference = vi.fn(configured.subscription.authorizeReference)
  const createPortal = vi.fn(async () => ({ url: 'https://billing.example.com/session' }))
  const stripeClient = { billingPortal: { sessions: { create: createPortal } } }
  const plugin = stripe({
    ...configured,
    stripeClient,
    subscription: { ...configured.subscription, authorizeReference },
  } as any)

  const resourceReads: Array<{ model: string; where: Array<{ field: string; value: string }> }> = []
  const adapter = {
    findOne: vi.fn(async (query: any) => {
      resourceReads.push(query)
      if (query.model !== 'organization') throw new Error('Unexpected resource lookup')
      return { id: query.where[0].value, stripeCustomerId: `cus_${query.where[0].value}` }
    }),
    findMany: vi.fn(async (query: any) => {
      resourceReads.push(query)
      // Stop cancel/restore/upgrade after their real handler selects the
      // protected resource; no financial side effects are needed for this bug.
      throw reachedResource
    }),
  }
  const context = {
    session: { user: { id: userId, email: 'owner@example.com', emailVerified: true }, session: { activeOrganizationId } },
    options: { baseURL: 'https://api.example.com', trustedOrigins: [dashboardUrl], advanced: {} },
    baseURL: 'https://api.example.com/api/auth', trustedOrigins: [dashboardUrl],
    isTrustedOrigin: (url: string) => url.startsWith('/') || new URL(url).origin === dashboardUrl,
    logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() }, adapter,
  }
  async function invoke(operation: typeof operations[number], body: Record<string, unknown> = {}, query?: Record<string, string>) {
    const endpoint = plugin.endpoints[operation] as any
    return endpoint({
      body: { customerType: 'organization', plan: 'pro', returnUrl: `${dashboardUrl}/billing`, disableRedirect: true, ...body },
      query,
      request: new Request(`https://api.example.com/api/auth${endpoint.path}`, { method: 'POST', headers: { origin: dashboardUrl } }),
      context,
    })
  }
  return { invoke, authorizeReference, membershipReads, resourceReads, adapter, createPortal }
}

afterEach(() => vi.restoreAllMocks())

describe.each(operations)('Stripe reference authorization: %s', operation => {
  async function expectManagedResource(f: ReturnType<typeof fixture>, body: Record<string, unknown> = {}, query?: Record<string, string>) {
    const response = f.invoke(operation, body, query)
    if (operation === 'createBillingPortal') {
      await expect(response).resolves.toMatchObject({ url: 'https://billing.example.com/session' })
      expect(f.createPortal).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ customer: `cus_${managedOrg}` }))
    } else {
      await expect(response).rejects.toBe(reachedResource)
      expect(f.createPortal).not.toHaveBeenCalled()
    }
    expect(f.authorizeReference).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ referenceId: managedOrg }), expect.anything())
    expect(f.membershipReads).toEqual([[managedOrg, userId]])
    expect(f.resourceReads.length).toBeGreaterThan(0)
    expect(f.resourceReads.every(query => query.where.some(filter => filter.value === managedOrg))).toBe(true)
    expect(JSON.stringify(f.resourceReads)).not.toContain(memberOrg)
  }

  it('uses the query-authorized organization in the handler despite a different active organization', async () => {
    await expectManagedResource(fixture(), {}, { referenceId: managedOrg })
  })

  it('preserves normal active-owner billing access', async () => {
    await expectManagedResource(fixture(managedOrg))
  })

  it.each([
    [{ referenceId: memberOrg }, undefined],
    [{ referenceId: memberOrg }, { referenceId: managedOrg }],
    [{}, undefined],
  ])('rejects member-only references before protected reads or provider calls: %j', async (body, query) => {
    const f = fixture()
    await expect(f.invoke(operation, body, query)).rejects.toMatchObject({ body: { code: 'UNAUTHORIZED' } })
    expect(f.membershipReads).toEqual([[memberOrg, userId]])
    expect(f.resourceReads).toEqual([])
    expect(f.createPortal).not.toHaveBeenCalled()
  })
})
