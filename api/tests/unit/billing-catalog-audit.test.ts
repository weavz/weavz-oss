import { beforeEach, describe, expect, it, vi } from 'vitest'
import { auditBillingCatalog } from '../../src/lib/billing/catalog-audit'
import { createMockRuntime, createTestApp } from '../helpers'

const provider = vi.hoisted(() => ({ getStripeClient: vi.fn() }))
vi.mock('@weavz/core/billing', async importOriginal => ({ ...await importOriginal<any>(), getStripeClient: provider.getStripeClient }))

const config = {
  stripePriceIdPro: 'price_pro_month', stripePriceIdProAnnual: 'price_pro_year',
  stripePriceIdTeam: 'price_team_month', stripePriceIdTeamAnnual: 'price_team_year',
  stripePriceIdScale: 'price_scale_month', stripePriceIdScaleAnnual: 'price_scale_year',
}
const priceIds = [config.stripePriceIdPro, config.stripePriceIdProAnnual, config.stripePriceIdTeam, config.stripePriceIdTeamAnnual]
function price(index = 0) {
  return {
    id: priceIds[index], unit_amount: [2900, 29000, 12900, 129000][index], currency: 'usd', active: true, livemode: true,
    type: 'recurring', recurring: { interval: index % 2 === 0 ? 'month' : 'year', interval_count: 1, usage_type: 'licensed' },
    billing_scheme: 'per_unit', transform_quantity: null, product: index < 2 ? 'prod_pro' : 'prod_team',
    metadata: { secret: 'private-provider-data' }, nickname: 'customer@example.com',
  }
}
function portal(overrides: Record<string, unknown> = {}) {
  return { active: true, is_default: true, livemode: true, features: { subscription_update: { enabled: false, default_allowed_updates: [], ...overrides } }, metadata: { secret: 'private-portal-data' } }
}
function reader(prices = priceIds.map((_id, index) => price(index)), configuration = portal()) {
  const retrieve = vi.fn(async (id: string) => prices[priceIds.indexOf(id)])
  const list = vi.fn(async () => ({ data: [configuration], has_more: false }))
  // Any accidental write or unrelated resource access fails the verification.
  const readonlyResource = (methods: Record<string, unknown>) => new Proxy(methods, { get(target, key: string) {
    if (!(key in target)) throw new Error(`Unexpected provider operation: ${key}`)
    return target[key]
  } })
  const client = { prices: readonlyResource({ retrieve }), billingPortal: { configurations: readonlyResource({ list }) } } as any
  return { client, retrieve, list }
}

describe('read-only billing catalog audit', () => {
  it('validates all immutable monthly/annual price fields with bounded read requests', async () => {
    const { client, retrieve, list } = reader()
    const result = await auditBillingCatalog(client, config)
    expect(result.status).toBe('verified')
    expect(result).toMatchObject({ mode: 'live', liveVerified: true })
    expect(result.prices.every(item => item.actual?.livemode === true)).toBe(true)
    expect(result.portal).toMatchObject({ livemode: true })
    expect(result.prices.map(item => item.expected.unitAmount)).toEqual([2900, 29000, 12900, 129000])
    expect(result.prices.every(item => item.configured && item.valid)).toBe(true)
    expect(retrieve).toHaveBeenCalledTimes(4)
    for (const [, params, options] of retrieve.mock.calls as any[]) {
      expect(params).toEqual({})
      expect(options).toEqual({ timeout: 5000, maxNetworkRetries: 0 })
    }
    expect(list).toHaveBeenCalledWith({ active: true, is_default: true, limit: 2 }, { timeout: 5000, maxNetworkRetries: 0 })
    const json = JSON.stringify(result)
    expect(json).not.toMatch(/price_pro_|price_team_|prod_pro|prod_team|private-|customer@example/)
  })

  it('verifies a valid test catalog without claiming live verification', async () => {
    const rows = priceIds.map((_id, index) => ({ ...price(index), livemode: false }))
    const configuration = { ...portal(), livemode: false }
    const result = await auditBillingCatalog(reader(rows, configuration).client, config)
    expect(result).toMatchObject({ status: 'verified', mode: 'test', liveVerified: false })
    expect(result.prices.every(item => item.valid && item.actual?.livemode === false)).toBe(true)
    expect(result.portal).toMatchObject({ valid: true, livemode: false })
  })

  it.each(['price', 'portal'])('rejects mixed live/test modes from the %s response', async source => {
    const rows = priceIds.map((_id, index) => price(index))
    const configuration = portal()
    if (source === 'price') rows[0].livemode = false
    else configuration.livemode = false
    const result = await auditBillingCatalog(reader(rows, configuration).client, config)
    expect(result).toMatchObject({ status: 'issues_found', mode: 'mixed', liveVerified: false })
  })

  it.each([undefined, null, 'true', 1])('never infers live mode from a missing or malformed price mode: %s', async livemode => {
    const rows = priceIds.map((_id, index) => price(index))
    rows[0] = { ...rows[0], livemode } as any
    const result = await auditBillingCatalog(reader(rows).client, config)
    expect(result).toMatchObject({ status: 'unavailable', mode: 'unknown', liveVerified: false })
    expect(result.prices[0]).toMatchObject({ valid: null, status: 'unavailable', actual: { livemode: null }, issues: ['mode_unavailable'] })
  })

  it.each([undefined, null, 'true', 1])('never infers live mode from a missing or malformed portal mode: %s', async livemode => {
    const result = await auditBillingCatalog(reader(undefined, { ...portal(), livemode } as any).client, config)
    expect(result).toMatchObject({ status: 'unavailable', mode: 'unknown', liveVerified: false })
    expect(result.portal).toMatchObject({ valid: null, status: 'unavailable', livemode: null })
  })

  it.each([
    { patch: { unit_amount: 3000 }, issue: 'amount_mismatch' },
    { patch: { currency: 'eur' }, issue: 'currency_mismatch' },
    { patch: { active: false }, issue: 'inactive_price' },
    { patch: { recurring: { interval: 'year', interval_count: 1, usage_type: 'licensed' } }, issue: 'cadence_mismatch' },
    { patch: { recurring: { interval: 'month', interval_count: 3, usage_type: 'licensed' } }, issue: 'cadence_mismatch' },
    { patch: { type: 'one_time', recurring: null }, issue: 'cadence_mismatch' },
    { patch: { unit_amount: null, billing_scheme: 'tiered' }, issue: 'variable_price' },
    { patch: { recurring: { interval: 'month', interval_count: 1, usage_type: 'metered' } }, issue: 'variable_price' },
  ])('reports mismatched or variable prices: $issue', async ({ patch, issue }) => {
    const rows = priceIds.map((_id, index) => price(index))
    rows[0] = { ...rows[0], ...patch } as any
    const result = await auditBillingCatalog(reader(rows).client, config)
    expect(result.status).toBe('issues_found')
    expect(result).toMatchObject({ mode: 'live', liveVerified: false })
    expect(result.prices[0]).toMatchObject({ valid: false, status: 'invalid' })
    expect(result.prices[0].issues).toContain(issue)
  })

  it('reports missing configuration without issuing a request for a missing price', async () => {
    const { client, retrieve } = reader()
    const result = await auditBillingCatalog(client, { ...config, stripePriceIdProAnnual: undefined })
    expect(result.status).toBe('issues_found')
    expect(result.prices[1]).toMatchObject({ configured: false, valid: false, status: 'missing', actual: null })
    expect(retrieve).toHaveBeenCalledTimes(3)
    expect(await auditBillingCatalog(null, config)).toEqual({ billingEnabled: false, status: 'not_configured', mode: 'unknown', liveVerified: false, prices: [], portal: null })
  })

  it('distinguishes invalid price IDs from provider failures without exposing errors', async () => {
    const first = reader()
    first.retrieve.mockRejectedValueOnce({ code: 'resource_missing', message: 'price_secret customer data' })
    const missing = await auditBillingCatalog(first.client, config)
    expect(missing.prices[0]).toMatchObject({ status: 'invalid', valid: false, issues: ['price_not_found'] })
    const second = reader()
    second.retrieve.mockRejectedValueOnce(new Error('private-api-key'))
    const unavailable = await auditBillingCatalog(second.client, config)
    expect(unavailable.status).toBe('unavailable')
    expect(unavailable.prices[0]).toMatchObject({ status: 'unavailable', valid: null })
    expect(JSON.stringify(unavailable)).not.toContain('private-api-key')
  })

  it('flags Scale exposed by the effective default portal, even though direct checkout blocks it', async () => {
    const configuration = portal({ enabled: true, default_allowed_updates: ['price'], products: [
      { product: 'prod_pro', prices: [config.stripePriceIdPro] },
      { product: 'prod_scale', prices: [config.stripePriceIdScale] },
    ] })
    const result = await auditBillingCatalog(reader(undefined, configuration).client, config)
    expect(result.status).toBe('issues_found')
    expect(result.liveVerified).toBe(false)
    expect(result.portal).toMatchObject({ status: 'verified', priceChangesEnabled: true, allowedWeavzPlanNames: ['pro', 'scale'], scaleExposed: true, valid: false })
  })

  it('recognizes only approved targets and does not mistake quantity-only changes for price changes', async () => {
    const configuration = portal({ enabled: true, default_allowed_updates: ['price'], products: [
      { product: 'prod_pro', prices: [config.stripePriceIdPro, config.stripePriceIdProAnnual] },
      { product: 'prod_team', prices: [config.stripePriceIdTeam, config.stripePriceIdTeamAnnual] },
    ] })
    expect((await auditBillingCatalog(reader(undefined, configuration).client, config)).portal).toMatchObject({ valid: true, allowedWeavzPlanNames: ['pro', 'team'] })
    const quantityOnly = portal({ enabled: true, default_allowed_updates: ['quantity'], products: [{ product: 'prod_scale', prices: [config.stripePriceIdScale] }] })
    expect((await auditBillingCatalog(reader(undefined, quantityOnly).client, config)).portal).toMatchObject({ subscriptionUpdateEnabled: true, priceChangesEnabled: false, allowedWeavzPlanNames: [], scaleExposed: false, valid: true })
  })

  it('flags unknown products and prices without disclosing their identities', async () => {
    const configuration = portal({ enabled: true, default_allowed_updates: ['price'], products: [{ product: 'prod_other_business', prices: ['price_other_business'] }] })
    const result = await auditBillingCatalog(reader(undefined, configuration).client, config)
    expect(result.portal).toMatchObject({ unknownProducts: true, unknownPrices: true, valid: false })
    expect(JSON.stringify(result)).not.toContain('other_business')
  })

  it.each(['missing', 'multiple', 'unrecognized', 'failure'])('never treats an %s default portal as verified', async scenario => {
    const { client, list } = reader()
    if (scenario === 'missing') list.mockResolvedValue({ data: [], has_more: false })
    if (scenario === 'multiple') list.mockResolvedValue({ data: [portal(), portal()], has_more: false })
    if (scenario === 'unrecognized') list.mockResolvedValue({ data: [portal({ enabled: true, default_allowed_updates: ['price'] })], has_more: false })
    if (scenario === 'failure') list.mockRejectedValue(new Error('provider secret'))
    const result = await auditBillingCatalog(client, config)
    expect(result.status).not.toBe('verified')
    expect(result.portal?.valid).toBeNull()
    expect(JSON.stringify(result)).not.toContain('provider secret')
  })
})

const endpoint = '/api/internal/admin/billing-catalog'
function app(email: string | null) {
  const runtime = createMockRuntime()
  Object.assign(runtime.config, config, { stripeSecretKey: 'not-a-real-key', productAdminEmails: ['admin@example.com'] })
  const auth = { api: { getSession: async () => email ? { user: { id: 'user', email, name: 'Operator', image: null }, session: { id: 'session' } } : null } }
  return createTestApp(runtime, { auth: auth as any })
}

describe('internal billing audit authorization', () => {
  beforeEach(() => { provider.getStripeClient.mockReset(); provider.getStripeClient.mockReturnValue(reader().client) })

  it.each([
    {},
    { 'X-Service-Key': 'test-service-key-12345', 'X-Org-ID': '11111111-1111-4111-8111-111111111111' },
    { Authorization: 'Bearer wvz_test_key' },
  ])('rejects non-session authentication without querying the provider', async headers => {
    expect((await app(null).request(endpoint, { headers })).status).toBe(401)
    expect(provider.getStripeClient).not.toHaveBeenCalled()
  })

  it('rejects signed-in organization users who are not product administrators', async () => {
    expect((await app('member@example.com').request(endpoint)).status).toBe(403)
    expect(provider.getStripeClient).not.toHaveBeenCalled()
  })

  it('allows the existing product-admin session and disables response caching', async () => {
    const response = await app('admin@example.com').request(endpoint)
    expect(response.status).toBe(200)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(await response.json()).toMatchObject({ billingEnabled: true, status: 'verified', mode: 'live', liveVerified: true })
  })

  it('reports unknown provider mode as unavailable through the actual admin route', async () => {
    const rows = priceIds.map((_id, index) => price(index))
    delete (rows[0] as any).livemode
    provider.getStripeClient.mockReturnValueOnce(reader(rows).client)
    const response = await app('admin@example.com').request(endpoint)
    expect(response.status).toBe(503)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(await response.json()).toMatchObject({ status: 'unavailable', mode: 'unknown', liveVerified: false })
  })

  it('keeps a valid test-mode audit distinct from live verification through the admin route', async () => {
    const rows = priceIds.map((_id, index) => ({ ...price(index), livemode: false }))
    provider.getStripeClient.mockReturnValueOnce(reader(rows, { ...portal(), livemode: false }).client)
    const response = await app('admin@example.com').request(endpoint)
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ status: 'verified', mode: 'test', liveVerified: false })
  })

  it('handles missing billing and provider initialization/unavailability explicitly', async () => {
    provider.getStripeClient.mockReturnValueOnce(null)
    const missing = await app('admin@example.com').request(endpoint)
    expect(missing.status).toBe(200)
    expect(await missing.json()).toMatchObject({ billingEnabled: false, status: 'not_configured' })
    provider.getStripeClient.mockImplementationOnce(() => { throw new Error('private-secret') })
    const failed = await app('admin@example.com').request(endpoint)
    expect(failed.status).toBe(503)
    expect(JSON.stringify(await failed.json())).not.toContain('private-secret')
    const unavailable = reader()
    unavailable.retrieve.mockRejectedValueOnce(new Error('private-provider-error'))
    provider.getStripeClient.mockReturnValueOnce(unavailable.client)
    const providerFailure = await app('admin@example.com').request(endpoint)
    expect(providerFailure.status).toBe(503)
    expect(await providerFailure.json()).toMatchObject({ status: 'unavailable' })
  })
})
