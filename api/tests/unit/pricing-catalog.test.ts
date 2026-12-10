import { describe, expect, it } from 'vitest'
import { PLAN_DETAILS, ACTION_ADDONS, SANDBOX_ADDONS, STORAGE_ADDONS, KV_ADDONS, getSelfServeCheckoutError, isSelfServePaidPlan, shouldSchedulePlanDowngrade } from '../../../packages/core/src/billing/catalog'
import { getPlanLimits, getOrgPlan, getActiveSelfServeTrial, isSelfServeTrialPlan, startSelfServeTrial } from '@weavz/core/billing'
import { createAuth } from '@weavz/core/auth'
import { plans, selfServePlans, platformSignupUrlForPlan, addOns, sandboxAddons, storageAddons, kvAddons } from '../../../website/src/lib/constants'
import { pricingOffers, publicPricingRange } from '../../../website/src/lib/pricing-schema'
import { createMockDb, createMockCache } from '../helpers'

const configured = [
  { name: 'pro', priceId: 'price_pro', annualDiscountPriceId: 'price_pro_year' },
  { name: 'team', priceId: 'price_team', annualDiscountPriceId: 'price_team_year' },
  { name: 'scale', priceId: 'price_scale', annualDiscountPriceId: 'price_scale_year' },
]

describe('public pricing and checkout policy', () => {
  it('offers only Free, Pro and Team while preserving legacy identifiers and terms', () => {
    expect(selfServePlans.map(plan => [plan.name, plan.monthlyPrice, plan.annualPrice])).toEqual([
      ['Free', 0, 0], ['Pro', 29, 290], ['Team', 129, 1290],
    ])
    expect(PLAN_DETAILS.map(plan => plan.name)).toEqual(['free', 'pro', 'team', 'scale', 'enterprise'])
    expect(PLAN_DETAILS.find(plan => plan.name === 'scale')).toMatchObject({ price: 299, annualPrice: 2990, purchaseMode: 'contact' })
    expect(getPlanLimits('scale')).toMatchObject({ actions: 2_000_000, connections: Infinity, sandboxTotalSeconds: 180_000 })
  })

  it('keeps public prices and capacity limits aligned with enforcement', () => {
    for (const plan of plans) {
      const name = plan.name.toLowerCase()
      const source = PLAN_DETAILS.find(candidate => candidate.name === name)!
      expect(plan.monthlyPrice).toBe(source.price ?? -1)
      expect(plan.annualPrice).toBe(source.annualPrice ?? -1)
      const limits = getPlanLimits(name)
      for (const field of ['actions', 'connections', 'mcpServers', 'workspaces', 'members', 'apiKeys', 'endUsers', 'customOAuthApps', 'rateLimit', 'kvEntries'] as const) expect(plan.limits[field]).toBe(limits[field])
    }
    expect(addOns.map(pack => pack.price)).toEqual(ACTION_ADDONS.map(pack => pack.price))
    expect(sandboxAddons.map(pack => pack.price)).toEqual(SANDBOX_ADDONS.map(pack => pack.price))
    expect(storageAddons.map(pack => pack.price)).toEqual(STORAGE_ADDONS.map(pack => pack.price))
    expect(kvAddons.map(pack => pack.price)).toEqual(KV_ADDONS.map(pack => pack.price))
    expect(storageAddons.map(pack => pack.bytes)).toEqual(STORAGE_ADDONS.map(pack => pack.amount))
    expect(kvAddons.map(pack => pack.amount)).toEqual(KV_ADDONS.map(pack => pack.amount))
  })

  it('routes old Scale signup links to sales without a trial or checkout', () => {
    const url = new URL(platformSignupUrlForPlan('scale', true, { trial: true, checkout: true }))
    expect(url.pathname).toBe('/contact')
    expect(url.searchParams.has('checkout')).toBe(false)
    expect(url.searchParams.has('trial')).toBe(false)
    expect(new URL(platformSignupUrlForPlan('pro', true, { trial: true })).searchParams.get('plan')).toBe('pro')
  })

  it('derives structured offers only from currently offered prices', () => {
    expect(pricingOffers.map(offer => offer.price)).toEqual(['0', '29', '129'])
    expect(publicPricingRange).toMatchObject({ lowPrice: '0', highPrice: '129', offerCount: '3' })
    expect(pricingOffers.every(offer => offer.url.endsWith(offer.name.split(' ')[1].toLowerCase()))).toBe(true)
  })

  it('blocks direct Scale checkout even when a legacy price is configured', () => {
    expect(getSelfServeCheckoutError('scale', false, configured)?.code).toBe('PLAN_CONTACT_SALES')
    expect(getSelfServeCheckoutError('enterprise', false, configured)?.code).toBe('PLAN_CONTACT_SALES')
    expect(getSelfServeCheckoutError('invalid', false, configured)?.code).toBe('INVALID_PLAN')
    for (const plan of ['pro', 'team']) for (const annual of [true, false]) expect(getSelfServeCheckoutError(plan, annual, configured)).toBeNull()
  })

  it('does not silently replace an unavailable annual price with monthly checkout', () => {
    expect(getSelfServeCheckoutError('pro', true, [{ name: 'pro', priceId: 'price_pro' }])?.code).toBe('BILLING_INTERVAL_UNAVAILABLE')
    expect(getSelfServeCheckoutError('pro', false, [])?.code).toBe('BILLING_INTERVAL_UNAVAILABLE')
  })

  it('schedules paid downgrades and distinguishes subscription terms from granted access', () => {
    expect(shouldSchedulePlanDowngrade('scale', 'team')).toBe(true)
    expect(shouldSchedulePlanDowngrade('team', 'pro')).toBe(true)
    expect(shouldSchedulePlanDowngrade('pro', 'team')).toBe(false)
    expect(shouldSchedulePlanDowngrade('pro', 'pro')).toBe(false)
    // A grant alone is not a paid subscription to downgrade.
    expect(shouldSchedulePlanDowngrade(undefined, 'team')).toBe(false)
  })

  it('installs policy before both user and organization subscription requests', async () => {
    const auth = createAuth(createMockDb(), { secret: 'x'.repeat(32), baseUrl: 'http://localhost:3000', trustedOrigins: [] }) as any
    const before = auth.options.hooks.before
    for (const customerType of ['user', 'organization']) {
      await expect(before({ path: '/subscription/upgrade', body: { plan: 'scale', customerType }, context: {} })).rejects.toMatchObject({ body: { code: 'PLAN_CONTACT_SALES' } })
    }
    await expect(before({ path: '/stripe/webhook', body: { plan: 'scale' }, context: {} })).resolves.toBeUndefined()
    await expect(before({ path: '/subscription/cancel', body: { plan: 'scale' }, context: {} })).resolves.toBeUndefined()
  })

  it('rejects new Scale trials but still reads existing Scale trials and access', async () => {
    const db = createMockDb()
    const cache = createMockCache()
    await expect(startSelfServeTrial({ db, cache, orgId: 'org', userId: 'user', plan: 'scale' })).rejects.toMatchObject({ code: 'INVALID_TRIAL_PLAN' })
    expect(isSelfServePaidPlan('scale')).toBe(false)
    expect(isSelfServeTrialPlan('scale')).toBe(true)
    const oldTrial = { id: 'existing-trial', plan: 'scale', startsAt: new Date(), expiresAt: new Date(Date.now() + 1000) }
    expect(await getActiveSelfServeTrial(createMockDb({ selectResult: [oldTrial] }), 'org')).toMatchObject({ plan: 'scale' })
    await cache.set('plan:org', 'scale', 300)
    expect(await getOrgPlan(db, cache, 'org')).toBe('scale')
  })
})
