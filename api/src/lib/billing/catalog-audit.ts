import type Stripe from 'stripe'
import type { RuntimeConfig } from '@weavz/core/providers'
import { getPlanDetails, type PlanName } from '@weavz/core/billing/catalog'

// Deliberately expose only read methods to this internal diagnostic.
export type BillingCatalogReader = {
  prices: Pick<Stripe['prices'], 'retrieve'>
  billingPortal: { configurations: Pick<Stripe['billingPortal']['configurations'], 'list'> }
}

type AuditConfig = Pick<RuntimeConfig,
  'stripePriceIdPro' | 'stripePriceIdProAnnual' | 'stripePriceIdTeam' | 'stripePriceIdTeamAnnual'
  | 'stripePriceIdScale' | 'stripePriceIdScaleAnnual'>
type Interval = 'month' | 'year'
const readOptions = { timeout: 5_000, maxNetworkRetries: 0 } as const

function configuredPrices(config: AuditConfig) {
  return [
    { plan: 'pro' as const, interval: 'month' as const, id: config.stripePriceIdPro },
    { plan: 'pro' as const, interval: 'year' as const, id: config.stripePriceIdProAnnual },
    { plan: 'team' as const, interval: 'month' as const, id: config.stripePriceIdTeam },
    { plan: 'team' as const, interval: 'year' as const, id: config.stripePriceIdTeamAnnual },
  ]
}

async function auditPrice(reader: BillingCatalogReader, item: { plan: 'pro' | 'team'; interval: Interval; id?: string }) {
  const details = getPlanDetails(item.plan)
  const expected = {
    unitAmount: Math.round((item.interval === 'year' ? details.annualPrice! : details.price!) * 100),
    currency: 'usd', interval: item.interval, intervalCount: 1, active: true,
  }
  const base = { plan: item.plan, interval: item.interval, configured: !!item.id, expected }
  if (!item.id) return { result: { ...base, status: 'missing', valid: false, actual: null, issues: ['price_not_configured'] }, product: null }
  try {
    const price = await reader.prices.retrieve(item.id, {}, readOptions)
    const actual = {
      unitAmount: price.unit_amount ?? null,
      currency: price.currency ?? null,
      interval: price.recurring?.interval ?? null,
      intervalCount: price.recurring?.interval_count ?? null,
      active: price.active,
      livemode: typeof price.livemode === 'boolean' ? price.livemode : null,
    }
    const issues = [
      ...(actual.unitAmount !== expected.unitAmount ? ['amount_mismatch'] : []),
      ...(actual.currency !== expected.currency ? ['currency_mismatch'] : []),
      ...(price.type !== 'recurring' || actual.interval !== expected.interval || actual.intervalCount !== 1 ? ['cadence_mismatch'] : []),
      ...(!actual.active ? ['inactive_price'] : []),
      ...(price.recurring?.usage_type !== 'licensed' || price.billing_scheme !== 'per_unit' || price.transform_quantity ? ['variable_price'] : []),
      ...(actual.livemode === null ? ['mode_unavailable'] : []),
    ]
    // Product identifiers are used only to recognize portal entries. Never
    // include them, price IDs, metadata or complete provider objects in output.
    const product = typeof price.product === 'string' ? price.product : price.product?.id ?? null
    return {
      result: {
        ...base,
        status: actual.livemode === null ? 'unavailable' : issues.length ? 'invalid' : 'valid',
        valid: actual.livemode === null ? null : issues.length === 0,
        actual, issues,
      },
      product,
    }
  } catch (error) {
    const missing = (error as { code?: string })?.code === 'resource_missing'
    return {
      result: { ...base, status: missing ? 'invalid' : 'unavailable', valid: missing ? false : null, actual: null, issues: [missing ? 'price_not_found' : 'provider_unavailable'] },
      product: null,
    }
  }
}

async function auditPortal(reader: BillingCatalogReader, config: AuditConfig, knownProducts: Set<string>) {
  const unknown = {
    livemode: null as boolean | null,
    subscriptionUpdateEnabled: null, priceChangesEnabled: null,
    allowedWeavzPlanNames: [] as PlanName[], unknownProducts: true, unknownPrices: true,
    scaleExposed: null, valid: null as boolean | null,
  }
  try {
    // The app creates portal sessions without an explicit configuration, so the
    // effective active default is the relevant one. Do not enumerate customers.
    const response = await reader.billingPortal.configurations.list({ is_default: true, active: true, limit: 2 }, readOptions)
    if (response.data.length === 0 && !response.has_more) return { ...unknown, status: 'not_configured' }
    const configuration = response.data[0]
    if (response.has_more || response.data.length !== 1 || !configuration?.active || !configuration.is_default) return { ...unknown, status: 'unknown_configuration' }
    const livemode = typeof configuration.livemode === 'boolean' ? configuration.livemode : null
    if (livemode === null) return { ...unknown, status: 'unavailable' }
    const update = configuration.features?.subscription_update
    if (!update || typeof update.enabled !== 'boolean' || !Array.isArray(update.default_allowed_updates)) return { ...unknown, livemode, status: 'unknown_configuration' }
    const priceChangesEnabled = update.enabled && update.default_allowed_updates.includes('price')
    if (!priceChangesEnabled) return {
      status: 'verified', livemode, subscriptionUpdateEnabled: update.enabled, priceChangesEnabled,
      allowedWeavzPlanNames: [] as PlanName[], unknownProducts: false, unknownPrices: false, scaleExposed: false, valid: true,
    }
    if (!Array.isArray(update.products) || update.products.length === 0) return { ...unknown, livemode, status: 'unknown_configuration', subscriptionUpdateEnabled: update.enabled, priceChangesEnabled }
    const knownPrices = new Map<string, PlanName>()
    for (const item of configuredPrices(config)) if (item.id) knownPrices.set(item.id, item.plan)
    if (config.stripePriceIdScale) knownPrices.set(config.stripePriceIdScale, 'scale')
    if (config.stripePriceIdScaleAnnual) knownPrices.set(config.stripePriceIdScaleAnnual, 'scale')
    const allowed = new Set<PlanName>()
    let unknownProducts = false
    let unknownPrices = false
    for (const product of update.products) {
      if (!Array.isArray(product.prices) || product.prices.length === 0) {
        unknownProducts = true
        unknownPrices = true
        continue
      }
      const mapped = product.prices.map(id => knownPrices.get(id))
      // Legacy Scale is recognized by its configured price identifiers without
      // retrieving unrelated products or expanding the audit into account data.
      if (!knownProducts.has(product.product) && !mapped.includes('scale')) unknownProducts = true
      if (mapped.some(plan => !plan)) unknownPrices = true
      for (const plan of mapped) if (plan) allowed.add(plan)
    }
    const allowedWeavzPlanNames = (['pro', 'team', 'scale'] as const).filter(plan => allowed.has(plan))
    const scaleExposed = allowed.has('scale')
    return {
      status: 'verified', livemode, subscriptionUpdateEnabled: update.enabled, priceChangesEnabled, allowedWeavzPlanNames,
      unknownProducts, unknownPrices, scaleExposed, valid: !scaleExposed && !unknownProducts && !unknownPrices,
    }
  } catch {
    return { ...unknown, status: 'unavailable' }
  }
}

export async function auditBillingCatalog(reader: BillingCatalogReader | null, config: AuditConfig) {
  if (!reader) return { billingEnabled: false, status: 'not_configured', mode: 'unknown', liveVerified: false, prices: [], portal: null }
  const items = configuredPrices(config)
  // The price requests and portal lookup are all bounded, read-only requests.
  const prices = await Promise.all(items.map(item => auditPrice(reader, item)))
  const knownProducts = new Set(prices.flatMap(item => item.product ? [item.product] : []))
  const portal = await auditPortal(reader, config, knownProducts)
  const results = prices.map(item => item.result)
  const unavailable = results.some(item => item.status === 'unavailable') || portal.status === 'unavailable'
  const modes = [...results.map(item => item.actual?.livemode ?? null), portal.livemode]
  const mode = modes.some(value => value === null) ? 'unknown'
    : modes.every(value => value === true) ? 'live'
    : modes.every(value => value === false) ? 'test' : 'mixed'
  // "verified" checks the catalog within its reported mode. Only liveVerified
  // proves every checked price and effective portal configuration is live.
  // Do not infer production mode from URLs or expose any Stripe key material.
  const verified = results.every(item => item.valid === true) && portal.valid === true && (mode === 'live' || mode === 'test')
  return {
    billingEnabled: true,
    status: unavailable ? 'unavailable' : verified ? 'verified' : 'issues_found',
    mode, liveVerified: verified && mode === 'live',
    prices: results, portal,
  }
}
