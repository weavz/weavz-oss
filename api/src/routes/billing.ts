import { Hono } from 'hono'
import { subscriptions, organizations, addonSubscriptions, usageRecords, workspaces, connections, mcpServers } from '@weavz/core/db'
import { eq, and, isNull, count, desc, sql } from 'drizzle-orm'
import { getOrgPlan, getPlanLimits, PLAN_DETAILS, ACTION_ADDONS, SANDBOX_ADDONS, STORAGE_ADDONS, KV_ADDONS, canPurchaseAddon, getUsageSummary, getResourceCounts, getActiveConnectionCount, getStorageUsageBytes, getOrCreateUsageRecord, computeResourceOverage, getSpendCapCents, getStripeClient, isBillingEnforced, STRIPE_SAAS_BUSINESS_TAX_CODE, STRIPE_TAX_BEHAVIOR, sendAddonPurchasedBillingEmail, sendSubscriptionDowngradeBillingEmail, sendTrialStartedBillingEmail, redeemVoucherCode, VoucherError, getActiveSelfServeTrial, startSelfServeTrial, TrialError } from '@weavz/core/billing'
import type { AddonDef, PlanName } from '@weavz/core/billing'
import { logActivity } from '@weavz/core/observability'
import { requireOrgScope } from '@weavz/core/auth'
import type { AppBindings, AppContext } from './_helpers'
import type { Database } from '@weavz/core/db'
import { requireDashboardSession, requireOrg, errorResponse, requiredParam } from './_helpers'
import { findFreshOrganizationSession, lockOrganizationMetadata, parseOrganizationMetadata } from '../lib/organizations/metadata'

const route = new Hono<AppBindings>()

type JsonPlanLimits = {
  [K in keyof ReturnType<typeof getPlanLimits>]: number | null
}

function serializeLimit(value: number): number | null {
  return value === Infinity ? null : value
}

function serializePlanLimits(limits: ReturnType<typeof getPlanLimits>): JsonPlanLimits {
  return Object.fromEntries(
    Object.entries(limits).map(([key, value]) => [key, serializeLimit(value as number)]),
  ) as JsonPlanLimits
}

function runBillingEmail(runtime: { executionCtx?: { waitUntil: (promise: Promise<unknown>) => void } }, promise: Promise<unknown>, label: string) {
  const guarded = promise.catch(error => console.error(`[BillingEmail] Failed to send ${label}:`, error))
  if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(guarded)
  else void guarded
}

function serializeTrial(trial: Awaited<ReturnType<typeof getActiveSelfServeTrial>>) {
  if (!trial) return null
  return {
    id: trial.id,
    plan: trial.plan,
    startsAt: trial.startsAt,
    expiresAt: trial.expiresAt,
    days: trial.days,
  }
}

route.get('/api/v1/billing/plans', requireOrg, requireDashboardSession, async (c: AppContext) => {
  const { config } = c.get('runtime')
  const billingEnabled = !!(config.stripeSecretKey && config.stripeWebhookSecret)
  const prices = {
    pro: [config.stripePriceIdPro, config.stripePriceIdProAnnual],
    team: [config.stripePriceIdTeam, config.stripePriceIdTeamAnnual],
  }
  return c.json({
    plans: PLAN_DETAILS.map((plan) => ({
      ...plan,
      checkout: {
        monthly: billingEnabled && !!prices[plan.name as keyof typeof prices]?.[0],
        annual: billingEnabled && !!prices[plan.name as keyof typeof prices]?.[0] && !!prices[plan.name as keyof typeof prices]?.[1],
      },
      limits: serializePlanLimits(getPlanLimits(plan.name)),
    })),
  })
})

route.get('/api/v1/billing/plan', requireOrg, requireDashboardSession, async (c: AppContext) => {
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db, cache } = runtime

  const plan = await getOrgPlan(db, cache, orgId)
  const limits = getPlanLimits(plan)
  const trial = await getActiveSelfServeTrial(db, orgId)

  const [sub] = await db
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.referenceId, orgId))
    .orderBy(
      sql`case when ${subscriptions.endedAt} is null and ${subscriptions.status} in ('active', 'trialing', 'canceled') then 0 else 1 end`,
      sql`${subscriptions.periodEnd} desc nulls last`,
      desc(subscriptions.createdAt),
    )
    .limit(1)

  // Pending/ended checkout records are billing history, not the subscription
  // to modify. Match entitlement-eligible states before forwarding an ID.
  const currentSubscription = sub && !sub.endedAt && ['active', 'trialing', 'canceled'].includes(sub.status) ? sub : null

  return c.json({
    hasBillingHistory: !!sub,
    orgId,
    plan,
    limits: serializePlanLimits(limits),
    subscription: currentSubscription ? {
      id: currentSubscription.id,
      plan: currentSubscription.plan,
      stripeSubscriptionId: currentSubscription.stripeSubscriptionId,
      status: currentSubscription.status,
      periodStart: currentSubscription.periodStart,
      periodEnd: currentSubscription.periodEnd,
      cancelAtPeriodEnd: currentSubscription.cancelAtPeriodEnd,
      trialEnd: currentSubscription.trialEnd,
      billingInterval: currentSubscription.billingInterval,
    } : null,
    trial: serializeTrial(trial),
    billingEnabled: isBillingEnforced(runtime.config),
  })
})

route.get('/api/v1/billing/usage', requireOrg, requireDashboardSession, async (c: AppContext) => {
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db, cache } = runtime

  const plan = await getOrgPlan(db, cache, orgId)
  const limits = getPlanLimits(plan)
  const [usage, resources, overages, storageBytes, activeConnectionsThisMonth] = await Promise.all([
    getUsageSummary(db, orgId),
    getResourceCounts(db, orgId),
    computeResourceOverage(db, cache, orgId),
    getStorageUsageBytes(runtime.storage, orgId),
    getActiveConnectionCount(db, orgId),
  ])

  const effectiveLimits = {
    ...limits,
    actions: limits.actions === Infinity ? Infinity : limits.actions + usage.extraActionsQuota,
    sandboxTotalSeconds: limits.sandboxTotalSeconds === Infinity ? Infinity : limits.sandboxTotalSeconds + usage.extraSandboxSeconds,
    storageBytes: limits.storageBytes === Infinity ? Infinity : limits.storageBytes + usage.extraStorageBytes,
    kvEntries: limits.kvEntries === Infinity ? Infinity : limits.kvEntries + usage.extraKvEntries,
  }

  // Read spend cap from org metadata
  let spendCapCents: number | null = null
  const [org] = await db.select({ metadata: organizations.metadata }).from(organizations).where(eq(organizations.id, orgId)).limit(1)
  if (org?.metadata) {
    try {
      const meta = JSON.parse(org.metadata)
      spendCapCents = typeof meta.spendCapCents === 'number' ? meta.spendCapCents : null
    } catch { /* ignore */ }
  }

  return c.json({
    usage,
    resources: { ...resources, storageBytes, activeConnectionsThisMonth },
    limits: serializePlanLimits(effectiveLimits),
    plan,
    overages,
    spendCapCents,
  })
})

route.post('/api/v1/billing/vouchers/redeem', requireOrg, requireDashboardSession, async (c: AppContext) => {
  const scopeCheck = requireOrgScope(c.get('authContext'))
  if (!scopeCheck.allowed) return errorResponse(c, 403, scopeCheck.error, 'SCOPE_DENIED')

  const orgId = c.get('orgId')
  const userId = c.get('userId')
  if (!userId) return errorResponse(c, 401, 'User session required', 'UNAUTHORIZED')

  const runtime = c.get('runtime')
  const { db, cache } = runtime
  const body = await c.req.json().catch(() => ({}))
  const code = typeof body.code === 'string' ? body.code : ''

  try {
    const result = await redeemVoucherCode({ db, cache, orgId, userId, code })
    const metadata = {
      voucherId: result.voucher.id,
      voucherName: result.voucher.name,
      grantId: result.grant.id,
      grantType: result.grant.type,
      plan: result.grant.plan,
      addonId: result.grant.addonId,
      quantity: result.grant.quantity,
      expiresAt: result.grant.expiresAt.toISOString(),
    }
    const logPromise = logActivity(db, {
      orgId,
      type: 'voucher.redeemed',
      resourceId: result.voucher.id,
      status: 'success',
      userId,
      metadata,
    })
    if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(logPromise)
    else await logPromise

    return c.json({
      success: true,
      voucher: {
        id: result.voucher.id,
        name: result.voucher.name,
        type: result.voucher.type,
        plan: result.voucher.plan,
        addonId: result.voucher.addonId,
        quantity: result.voucher.quantity,
        durationMonths: result.voucher.durationMonths,
      },
      grant: {
        id: result.grant.id,
        type: result.grant.type,
        plan: result.grant.plan,
        addonId: result.grant.addonId,
        quantity: result.grant.quantity,
        startsAt: result.grant.startsAt,
        expiresAt: result.grant.expiresAt,
      },
      message: result.grant.type === 'plan'
        ? `${String(result.grant.plan).toUpperCase()} access is active until ${result.grant.expiresAt.toLocaleDateString()}.`
        : 'Additional capacity is active for this organization.',
    })
  } catch (error) {
    if (error instanceof VoucherError) {
      return errorResponse(c, error.status, error.message, error.code)
    }
    throw error
  }
})

route.post('/api/v1/billing/trials/start', requireOrg, requireDashboardSession, async (c: AppContext) => {
  const scopeCheck = requireOrgScope(c.get('authContext'))
  if (!scopeCheck.allowed) return errorResponse(c, 403, scopeCheck.error, 'SCOPE_DENIED')

  const orgId = c.get('orgId')
  const userId = c.get('userId')
  if (!userId) return errorResponse(c, 401, 'User session required', 'UNAUTHORIZED')

  const runtime = c.get('runtime')
  if (!isBillingEnforced(runtime.config)) {
    return errorResponse(c, 400, 'Self-serve trials require hosted billing to be enabled.', 'BILLING_DISABLED')
  }

  const body = await c.req.json().catch(() => ({}))
  const plan = typeof body.plan === 'string' ? body.plan.trim().toLowerCase() : ''

  try {
    const result = await startSelfServeTrial({
      db: runtime.db,
      cache: runtime.cache,
      orgId,
      userId,
      plan,
    })
    const planLabel = result.trial.plan.charAt(0).toUpperCase() + result.trial.plan.slice(1)
    const metadata = {
      plan: result.trial.plan,
      startsAt: result.trial.startsAt.toISOString(),
      expiresAt: result.trial.expiresAt.toISOString(),
      days: result.trial.days,
      status: result.status,
    }

    if (result.status !== 'active') {
      const logPromise = logActivity(runtime.db, {
        orgId,
        type: result.status === 'upgraded' ? 'billing.trial.upgraded' : 'billing.trial.started',
        resourceId: result.trial.id,
        status: 'success',
        userId,
        metadata,
      })
      if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(logPromise)
      else await logPromise

      runBillingEmail(runtime, sendTrialStartedBillingEmail({
        db: runtime.db,
        cache: runtime.cache,
        config: runtime.config,
        orgId,
        planName: result.trial.plan,
        expiresAt: result.trial.expiresAt,
        dedupeKey: `trial-started:${result.trial.id}:${result.trial.plan}`,
      }), 'trial started email')
    }

    return c.json({
      success: true,
      status: result.status,
      trial: serializeTrial(result.trial),
      message: result.status === 'active'
        ? `${planLabel} trial is already active until ${result.trial.expiresAt.toLocaleDateString()}.`
        : `${planLabel} trial is active for 7 days. No credit card needed.`,
    })
  } catch (error) {
    if (error instanceof TrialError) {
      return errorResponse(c, error.status as Parameters<typeof errorResponse>[1], error.message, error.code)
    }
    throw error
  }
})

function annotateAddons(addons: AddonDef[], plan: PlanName | null) {
  return addons.map(a => ({
    ...a,
    requiredPlan: a.minPlan ?? null,
    available: plan ? canPurchaseAddon(plan, a) : null,
  }))
}

function getAddonCatalog() {
  return [
    ...ACTION_ADDONS.map(a => ({ addon: a, category: 'actions' })),
    ...SANDBOX_ADDONS.map(a => ({ addon: a, category: 'sandbox' })),
    ...STORAGE_ADDONS.map(a => ({ addon: a, category: 'storage' })),
    ...KV_ADDONS.map(a => ({ addon: a, category: 'kv' })),
  ]
}

function findAddon(addonId: string): { addon: AddonDef; category: string } | undefined {
  return getAddonCatalog().find(({ addon }) => addon.id === addonId)
}

function formatAddonIncludedAmount(category: string, amount: number): string {
  switch (category) {
    case 'actions':
      return `${amount.toLocaleString()} extra actions`
    case 'sandbox':
      return `${Math.round(amount / 3600).toLocaleString()} hours of sandbox time`
    case 'storage':
      return `${Math.round(amount / (1024 * 1024 * 1024)).toLocaleString()} GB of storage`
    case 'kv':
      return `${amount.toLocaleString()} KV entries`
    default:
      return amount.toLocaleString()
  }
}

export async function getActiveAddonMonthlySpendCents(db: Database, orgId: string): Promise<number> {
  const activeAddons = await db
    .select({
      addonId: addonSubscriptions.addonId,
      quantity: addonSubscriptions.quantity,
    })
    .from(addonSubscriptions)
    .where(eq(addonSubscriptions.orgId, orgId))

  const catalog = getAddonCatalog()
  return activeAddons.reduce((total, sub) => {
    const match = catalog.find(({ addon }) => addon.id === sub.addonId)
    if (!match) return total
    return total + Math.round(match.addon.price * 100) * sub.quantity
  }, 0)
}

function stripeAddonProductId(addonId: string) {
  return `prod_weavz_addon_${addonId.replace(/[^a-zA-Z0-9_]/g, '_')}`
}

function isStripeMissingResourceError(err: unknown) {
  return (err as { code?: string; statusCode?: number })?.code === 'resource_missing'
    || (err as { statusCode?: number })?.statusCode === 404
}

function isStripeAlreadyExistsError(err: unknown) {
  return (err as { code?: string })?.code === 'resource_already_exists'
}

function getStripeProductTaxCode(product: { tax_code?: string | { id?: string } | null }) {
  return typeof product.tax_code === 'string' ? product.tax_code : product.tax_code?.id
}

async function ensureStripeAddonProductTaxConfig(
  stripe: any,
  product: { id: string; tax_code?: string | { id?: string } | null },
  addon: AddonDef,
  category: string,
) {
  if (getStripeProductTaxCode(product) === STRIPE_SAAS_BUSINESS_TAX_CODE) return product

  return stripe.products.update(product.id, {
    name: addon.name,
    tax_code: STRIPE_SAAS_BUSINESS_TAX_CODE,
    metadata: {
      addonId: addon.id,
      category,
      managedBy: 'weavz',
    },
  })
}

async function getOrCreateStripeAddonProduct(
  stripe: any,
  addon: AddonDef,
  category: string,
) {
  const productId = stripeAddonProductId(addon.id)

  try {
    const product = await stripe.products.retrieve(productId)
    return ensureStripeAddonProductTaxConfig(stripe, product, addon, category)
  } catch (err) {
    if (!isStripeMissingResourceError(err)) throw err
  }

  try {
    return await stripe.products.create({
      id: productId,
      name: addon.name,
      tax_code: STRIPE_SAAS_BUSINESS_TAX_CODE,
      metadata: {
        addonId: addon.id,
        category,
        managedBy: 'weavz',
      },
    })
  } catch (err) {
    if (!isStripeAlreadyExistsError(err)) throw err
    const product = await stripe.products.retrieve(productId)
    return ensureStripeAddonProductTaxConfig(stripe, product, addon, category)
  }
}

export async function createStripeAddonItem(
  stripe: any,
  params: {
    stripeSubscriptionId: string
    addon: AddonDef
    category: string
    quantity: number
    orgId: string
    prorationBehavior?: 'always_invoice' | 'create_prorations' | 'none'
  },
) {
  const product = await getOrCreateStripeAddonProduct(stripe, params.addon, params.category)

  return stripe.subscriptionItems.create({
    subscription: params.stripeSubscriptionId,
    payment_behavior: 'error_if_incomplete',
    price_data: {
      currency: 'usd',
      product: product.id,
      recurring: { interval: 'month' },
      tax_behavior: STRIPE_TAX_BEHAVIOR,
      unit_amount: Math.round(params.addon.price * 100),
    },
    proration_behavior: params.prorationBehavior ?? 'always_invoice',
    quantity: params.quantity,
    metadata: {
      addonId: params.addon.id,
      addonName: params.addon.name,
      category: params.category,
      orgId: params.orgId,
    },
  })
}

route.get('/api/v1/billing/addons', requireOrg, requireDashboardSession, async (c: AppContext) => {
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const plan = await getOrgPlan(runtime.db, runtime.cache, orgId)

  return c.json({
    addons: annotateAddons(ACTION_ADDONS, plan),
    sandboxAddons: annotateAddons(SANDBOX_ADDONS, plan),
    storageAddons: annotateAddons(STORAGE_ADDONS, plan),
    kvAddons: annotateAddons(KV_ADDONS, plan),
    capacityPolicy: 'prepaid_addons_no_surprise_overages',
  })
})

/**
 * Purchase an add-on pack as recurring subscription item. Quantity: 1–10 (clamped).
 * Auto-renews monthly until canceled. Tier restrictions:
 * - Free: cannot purchase any add-ons (PLAN_REQUIRED)
 * - Enterprise: must contact sales (ENTERPRISE_CONTACT_SALES)
 * - Pro/Team/Scale: allowed, subject to per-addon minPlan checks
 */
route.post('/api/v1/billing/addons/purchase', requireOrg, requireDashboardSession, async (c: AppContext) => {
  const scopeCheck = requireOrgScope(c.get('authContext'))
  if (!scopeCheck.allowed) return errorResponse(c, 403, scopeCheck.error, 'SCOPE_DENIED')
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db, cache } = runtime

  // Block if billing not enabled (self-hosted can't charge)
  if (!isBillingEnforced(runtime.config)) {
    return errorResponse(c, 400, 'Add-on purchases require billing to be enabled', 'BILLING_DISABLED')
  }
  // Block free-tier from purchasing add-ons
  const plan = await getOrgPlan(db, cache, orgId)
  if (plan === 'free') {
    return errorResponse(c, 403, 'Add-on packs require a paid plan. Upgrade to Pro or higher.', 'PLAN_REQUIRED')
  }
  // Enterprise plans have custom pricing — must contact sales
  if (plan === 'enterprise') {
    return errorResponse(c, 403, 'Enterprise plans include custom add-on provisioning. Please contact sales@weavz.io for adjustments.', 'ENTERPRISE_CONTACT_SALES')
  }

  const body = await c.req.json()
  const addonId = body.addonId as string
  const quantity = Math.max(1, Math.min(10, Math.floor(Number(body.quantity) || 1)))

  const match = findAddon(addonId)
  if (!match) {
    return errorResponse(c, 400, `Unknown add-on: ${addonId}`, 'INVALID_ADDON')
  }

  const { addon, category } = match

  // Tier validation (free + enterprise already handled above)
  if (!canPurchaseAddon(plan, addon)) {
    const requiredPlan = addon.minPlan ?? 'pro'
    return errorResponse(
      c, 403,
      `${addon.name} requires ${requiredPlan.charAt(0).toUpperCase() + requiredPlan.slice(1)} plan or higher. Please upgrade your plan first.`,
      'PLAN_UPGRADE_REQUIRED',
    )
  }

  const totalCost = addon.price * quantity
  const totalAmount = addon.amount * quantity

  // Check spend cap before purchase
  const spendCap = await getSpendCapCents(db, orgId)
  if (spendCap !== null) {
    const currentAddonSpendCents = await getActiveAddonMonthlySpendCents(db, orgId)
    const newAddonCost = totalCost * 100 // cents
    const projectedMonthlyCents = currentAddonSpendCents + newAddonCost

    if (projectedMonthlyCents > spendCap) {
      return errorResponse(
        c,
        400,
        `Add-on purchase would exceed spend cap ($${spendCap / 100}). This add-on: $${newAddonCost / 100}, projected monthly add-on spend: $${projectedMonthlyCents / 100}.`,
        'SPEND_CAP_EXCEEDED',
      )
    }
  }

  // Get org subscription
  const [sub] = await db
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.referenceId, orgId))
    .limit(1)

  if (!sub?.stripeSubscriptionId) {
    return errorResponse(c, 404, 'No active subscription found', 'NO_SUBSCRIPTION')
  }
  if (sub.cancelAtPeriodEnd) {
    return errorResponse(c, 400, 'Add-ons cannot be purchased while the subscription is scheduled for cancellation. Reactivate the subscription first.', 'SUBSCRIPTION_CANCELING')
  }

  const stripe = getStripeClient(runtime.config)
  if (!stripe) {
    return errorResponse(c, 500, 'Stripe client not initialized', 'STRIPE_ERROR')
  }

  try {
    // Create Stripe subscription item FIRST (can be retried if DB fails)
    const item = await createStripeAddonItem(stripe, {
      stripeSubscriptionId: sub.stripeSubscriptionId,
      addon,
      category,
      quantity,
      orgId,
    })

    // Use DB transaction to ensure atomicity of DB operations
    await db.transaction(async (tx) => {
      // Store subscription item ID in DB for later cancellation
      await tx.insert(addonSubscriptions).values({
        id: crypto.randomUUID(),
        orgId,
        addonId: addon.id,
        category,
        quantity,
        stripeSubscriptionItemId: item.id,
        createdAt: new Date(),
      })

      // Write addon quota to current-period usage_records for historical tracking.
      // NOTE: The source of truth for addon quotas is addon_subscriptions (queried
      // by getActiveAddonQuotas). These writes are redundant but kept for audit trail.
      const usageRecord = await getOrCreateUsageRecord(tx as unknown as Database, orgId)
      switch (category) {
        case 'actions':
          await tx.update(usageRecords)
            .set({ extraActionsQuota: (usageRecord.extraActionsQuota || 0) + totalAmount })
            .where(eq(usageRecords.id, usageRecord.id))
          break
        case 'sandbox':
          await tx.update(usageRecords)
            .set({ extraSandboxSeconds: (usageRecord.extraSandboxSeconds || 0) + totalAmount })
            .where(eq(usageRecords.id, usageRecord.id))
          break
        case 'storage':
          await tx.update(usageRecords)
            .set({ extraStorageBytes: (usageRecord.extraStorageBytes || 0) + totalAmount })
            .where(eq(usageRecords.id, usageRecord.id))
          break
        case 'kv':
          await tx.update(usageRecords)
            .set({ extraKvEntries: (usageRecord.extraKvEntries || 0) + totalAmount })
            .where(eq(usageRecords.id, usageRecord.id))
          break
      }
    })

    const logPromise = logActivity(db, {
      orgId, type: 'addon.purchased',
      resourceId: addonId, status: 'success',
      metadata: { addonId, addonName: addon.name, amount: totalAmount, price: totalCost, quantity, recurring: true },
    })
    if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(logPromise)

    runBillingEmail(runtime, sendAddonPurchasedBillingEmail({
      db,
      cache,
      config: runtime.config,
      orgId,
      addonName: addon.name,
      quantity,
      monthlyCost: totalCost,
      includedAmount: formatAddonIncludedAmount(category, totalAmount),
      dedupeKey: `addon-purchased:${orgId}:${item.id}`,
    }), 'add-on purchase email')

    // Build human-readable message
    let message: string
    switch (category) {
      case 'actions':
        message = `Added ${totalAmount.toLocaleString()} extra actions (renews monthly)`
        break
      case 'sandbox':
        message = `Added ${Math.round(totalAmount / 3600)} hours of sandbox time (renews monthly)`
        break
      case 'storage':
        message = `Added ${Math.round(totalAmount / (1024 * 1024 * 1024))} GB of storage (renews monthly)`
        break
      case 'kv':
        message = `Added ${totalAmount.toLocaleString()} KV entries (renews monthly)`
        break
      default:
        message = `Added ${addon.name} (renews monthly)`
    }

    // Soft limit warning for high-volume purchases
    const warning = (quantity >= 5 || totalCost >= 500)
      ? 'Consider upgrading your plan for better included limits.'
      : undefined

    return c.json({
      success: true,
      addon: { id: addon.id, name: addon.name, amount: totalAmount },
      quantity,
      totalCost,
      message,
      subscriptionItemId: item.id,
      recurring: true,
      ...(warning ? { warning } : {}),
    })
  } catch (err) {
    console.error('[Billing] Addon purchase failed:', {
      orgId,
      addonId: addon.id,
      quantity,
      totalCost,
      error: err instanceof Error ? err.message : String(err),
    })
    return errorResponse(c, 500, 'Failed to purchase addon', 'STRIPE_ERROR')
  }
})

/**
 * List active add-on subscriptions for the org
 * Includes both active and scheduled-for-cancellation addons
 */
route.get('/api/v1/billing/addons/active', requireOrg, requireDashboardSession, async (c: AppContext) => {
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db } = runtime

  // Get subscription to fetch period end date
  const [sub] = await db
    .select({ periodEnd: subscriptions.periodEnd })
    .from(subscriptions)
    .where(eq(subscriptions.referenceId, orgId))
    .limit(1)

  const periodEnd = sub?.periodEnd || null

  const activeAddons = await db
    .select()
    .from(addonSubscriptions)
    .where(eq(addonSubscriptions.orgId, orgId))

  // Enrich with addon details
  const allAddons = getAddonCatalog()

  const enriched = activeAddons.map(sub => {
    const match = allAddons.find(({ addon }) => addon.id === sub.addonId)
    return {
      id: sub.id,
      addonId: sub.addonId,
      addonName: match?.addon.name || sub.addonId,
      category: sub.category,
      quantity: sub.quantity,
      price: match ? match.addon.price * sub.quantity : 0,
      amount: match ? match.addon.amount * sub.quantity : 0,
      createdAt: sub.createdAt,
      stripeSubscriptionItemId: sub.stripeSubscriptionItemId,
      canceledAt: sub.canceledAt,
      periodEnd,
    }
  })

  return c.json({ addons: enriched })
})

/**
 * Cancel recurring add-on subscription item renewal.
 * The Stripe item is removed immediately with no proration, while the DB row
 * remains until the next billing cycle so quota stays active through period end.
 */
route.delete('/api/v1/billing/addons/:addonSubscriptionId', requireOrg, requireDashboardSession, async (c: AppContext) => {
  const scopeCheck = requireOrgScope(c.get('authContext'))
  if (!scopeCheck.allowed) return errorResponse(c, 403, scopeCheck.error, 'SCOPE_DENIED')
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db } = runtime
  const addonSubId = requiredParam(c, 'addonSubscriptionId')

  if (!isBillingEnforced(runtime.config)) {
    return errorResponse(c, 400, 'Add-on cancellation requires billing to be enabled', 'BILLING_DISABLED')
  }

  const [addonSub] = await db
    .select()
    .from(addonSubscriptions)
    .where(and(
      eq(addonSubscriptions.id, addonSubId),
      eq(addonSubscriptions.orgId, orgId)
    ))
    .limit(1)

  if (!addonSub) {
    return errorResponse(c, 404, 'Addon subscription not found', 'NOT_FOUND')
  }

  if (addonSub.canceledAt) {
    return errorResponse(c, 400, 'Addon subscription already canceled', 'ALREADY_CANCELED')
  }

  const stripe = getStripeClient(runtime.config)
  if (!stripe) {
    return errorResponse(c, 500, 'Stripe client not initialized', 'STRIPE_ERROR')
  }

  try {
    // Stop future renewal immediately without issuing a prorated credit.
    // The DB row stays until the next billing cycle so quota remains active.
    await stripe.subscriptionItems.del(addonSub.stripeSubscriptionItemId, {
      proration_behavior: 'none',
    })

    await db
      .update(addonSubscriptions)
      .set({ canceledAt: new Date() })
      .where(eq(addonSubscriptions.id, addonSubId))
  } catch (err) {
    console.error('[Billing] Addon cancellation failed:', err)
    return errorResponse(c, 500, 'Failed to cancel add-on', 'STRIPE_ERROR')
  }

  const logPromise = logActivity(db, {
    orgId,
    type: 'addon.canceled_scheduled',
    resourceId: addonSubId,
    status: 'success',
    metadata: { addonId: addonSub.addonId, category: addonSub.category },
  })
  if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(logPromise)

  return c.json({ success: true })
})

/**
 * Reactivate a scheduled add-on cancellation.
 * If the Stripe item was removed during cancellation, recreate it without
 * immediate proration because the customer kept current-period quota and did
 * not receive a cancellation credit.
 */
route.post('/api/v1/billing/addons/:addonSubscriptionId/reactivate', requireOrg, requireDashboardSession, async (c: AppContext) => {
  const scopeCheck = requireOrgScope(c.get('authContext'))
  if (!scopeCheck.allowed) return errorResponse(c, 403, scopeCheck.error, 'SCOPE_DENIED')
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db } = runtime
  const addonSubId = requiredParam(c, 'addonSubscriptionId')

  if (!isBillingEnforced(runtime.config)) {
    return errorResponse(c, 400, 'Add-on reactivation requires billing to be enabled', 'BILLING_DISABLED')
  }

  const [addonSub] = await db
    .select()
    .from(addonSubscriptions)
    .where(and(
      eq(addonSubscriptions.id, addonSubId),
      eq(addonSubscriptions.orgId, orgId)
    ))
    .limit(1)

  if (!addonSub) {
    return errorResponse(c, 404, 'Addon subscription not found', 'NOT_FOUND')
  }

  if (!addonSub.canceledAt) {
    return errorResponse(c, 400, 'Addon subscription not scheduled for cancellation', 'NOT_SCHEDULED')
  }

  const match = findAddon(addonSub.addonId)
  if (!match) {
    return errorResponse(c, 400, `Unknown add-on: ${addonSub.addonId}`, 'INVALID_ADDON')
  }

  const [sub] = await db
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.referenceId, orgId))
    .limit(1)

  if (!sub?.stripeSubscriptionId) {
    return errorResponse(c, 404, 'No active subscription found', 'NO_SUBSCRIPTION')
  }

  const stripe = getStripeClient(runtime.config)
  if (!stripe) {
    return errorResponse(c, 500, 'Stripe client not initialized', 'STRIPE_ERROR')
  }

  try {
    let stripeSubscriptionItemId = addonSub.stripeSubscriptionItemId
    try {
      await stripe.subscriptionItems.retrieve(addonSub.stripeSubscriptionItemId)
    } catch (err) {
      const missing = (err as { code?: string; statusCode?: number })?.code === 'resource_missing'
        || (err as { code?: string; statusCode?: number })?.statusCode === 404
      if (!missing) throw err

      const item = await createStripeAddonItem(stripe, {
        stripeSubscriptionId: sub.stripeSubscriptionId,
        addon: match.addon,
        category: match.category,
        quantity: addonSub.quantity,
        orgId,
        prorationBehavior: 'none',
      })
      stripeSubscriptionItemId = item.id
    }

    await db
      .update(addonSubscriptions)
      .set({ canceledAt: null, stripeSubscriptionItemId })
      .where(eq(addonSubscriptions.id, addonSubId))
  } catch (err) {
    console.error('[Billing] Addon reactivation failed:', err)
    return errorResponse(c, 500, 'Failed to reactivate add-on', 'STRIPE_ERROR')
  }

  const logPromise = logActivity(db, {
    orgId,
    type: 'addon.reactivated',
    resourceId: addonSubId,
    status: 'success',
    metadata: { addonId: addonSub.addonId, category: addonSub.category },
  })
  if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(logPromise)

  return c.json({ success: true })
})

route.patch('/api/v1/billing/spend-cap', requireOrg, requireDashboardSession, async (c: AppContext) => {
  const scopeCheck = requireOrgScope(c.get('authContext'))
  if (!scopeCheck.allowed) return errorResponse(c, 403, scopeCheck.error, 'SCOPE_DENIED')
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db } = runtime

  const body = await c.req.json()
  const maxCents = body.maxCents as number | null

  if (maxCents !== null && (typeof maxCents !== 'number' || !Number.isFinite(maxCents) || maxCents < 0 || maxCents > 10_000_00)) {
    return errorResponse(c, 400, 'maxCents must be between 0 and 1000000 (i.e. $0–$10,000), or null to disable', 'VALIDATION_ERROR')
  }

  const session = await c.get('auth')?.api.getSession({ headers: c.req.raw.headers })
  if (!session) return errorResponse(c, 401, 'Sign in to manage this project.', 'UNAUTHENTICATED')
  const result = await db.transaction(async tx => {
    // Share the project setup lock order and read metadata only after the row
    // lock is held. A previously read JSON document could erase another change.
    const org = await lockOrganizationMetadata(tx, orgId)
    if (!org) return 'NOT_FOUND' as const
    const fresh = await findFreshOrganizationSession(tx, { orgId, userId: session.user.id, sessionId: session.session.id }, true)
    if (!fresh) return 'ACCESS_CHANGED' as const
    const meta = parseOrganizationMetadata(org.metadata)
    if (!meta) return 'METADATA_UNSUPPORTED' as const
    if (maxCents === null) delete meta.spendCapCents
    else meta.spendCapCents = maxCents
    await tx.update(organizations).set({ metadata: JSON.stringify(meta) }).where(eq(organizations.id, orgId))
    return 'UPDATED' as const
  })
  if (result === 'NOT_FOUND') return errorResponse(c, 404, 'Project not found.', 'NOT_FOUND')
  if (result === 'ACCESS_CHANGED') return errorResponse(c, 403, 'Your project access changed. Refresh and try again.', 'PROJECT_SESSION_CHANGED')
  if (result === 'METADATA_UNSUPPORTED') return errorResponse(c, 409, 'Project metadata needs administrator review.', 'ORGANIZATION_METADATA_UNSUPPORTED')

  return c.json({ success: true, spendCapCents: maxCents })
})

/**
 * Cancel subscription at period end
 * Subscription remains active with full access until period ends
 * Addon quotas remain until period end
 */
route.post('/api/v1/billing/subscription/cancel', requireOrg, requireDashboardSession, async (c: AppContext) => {
  const scopeCheck = requireOrgScope(c.get('authContext'))
  if (!scopeCheck.allowed) return errorResponse(c, 403, scopeCheck.error, 'SCOPE_DENIED')
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db, cache } = runtime

  if (!isBillingEnforced(runtime.config)) {
    return errorResponse(c, 400, 'Subscription cancellation requires billing to be enabled', 'BILLING_DISABLED')
  }

  const body = await c.req.json()
  const reason = body.reason as string | undefined // optional cancellation reason

  // Get org subscription
  const [sub] = await db
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.referenceId, orgId))
    .limit(1)

  if (!sub?.stripeSubscriptionId) {
    return errorResponse(c, 404, 'No active subscription found', 'NO_SUBSCRIPTION')
  }

  if (sub.status === 'canceled' || sub.endedAt) {
    return errorResponse(c, 400, 'Subscription already canceled', 'ALREADY_CANCELED')
  }

  const stripe = getStripeClient(runtime.config)
  if (!stripe) {
    return errorResponse(c, 500, 'Stripe client not initialized', 'STRIPE_ERROR')
  }

  try {
    // Cancel subscription in Stripe (always at period end)
    const updatedSub = await stripe.subscriptions.update(sub.stripeSubscriptionId, {
      cancel_at_period_end: true,
      cancellation_details: reason ? { comment: reason } : undefined,
    })

    // Update local DB
    await db
      .update(subscriptions)
      .set({
        cancelAtPeriodEnd: updatedSub.cancel_at_period_end,
        cancelAt: updatedSub.cancel_at ? new Date(updatedSub.cancel_at * 1000) : null,
        canceledAt: updatedSub.canceled_at ? new Date(updatedSub.canceled_at * 1000) : null,
        status: updatedSub.status,
        updatedAt: new Date(),
      })
      .where(eq(subscriptions.id, sub.id))

    // Note: No cache invalidation needed - plan name doesn't change until period ends

    const logPromise = logActivity(db, {
      orgId,
      type: 'subscription.canceled_scheduled',
      status: 'success',
      metadata: { reason, cancelAt: updatedSub.cancel_at, periodEnd: updatedSub.current_period_end },
    })
    if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(logPromise)

    const effectiveAt = updatedSub.cancel_at || updatedSub.current_period_end || sub.periodEnd
    runBillingEmail(runtime, sendSubscriptionDowngradeBillingEmail({
      db,
      cache,
      config: runtime.config,
      orgId,
      currentPlanName: sub.plan,
      targetPlanName: 'free',
      effectiveAt,
      dedupeKey: `subscription-downgrade:${sub.stripeSubscriptionId}:free:${String(effectiveAt || '')}`,
    }), 'subscription downgrade email')

    return c.json({
      success: true,
      cancelAtPeriodEnd: updatedSub.cancel_at_period_end,
      cancelAt: updatedSub.cancel_at,
      periodEnd: updatedSub.current_period_end,
    })
  } catch (err) {
    console.error('[Billing] Subscription cancellation failed:', err)
    return errorResponse(c, 500, 'Failed to cancel subscription', 'STRIPE_ERROR')
  }
})

/**
 * Reactivate a scheduled cancellation (undo cancel_at_period_end)
 */
route.post('/api/v1/billing/subscription/reactivate', requireOrg, requireDashboardSession, async (c: AppContext) => {
  const scopeCheck = requireOrgScope(c.get('authContext'))
  if (!scopeCheck.allowed) return errorResponse(c, 403, scopeCheck.error, 'SCOPE_DENIED')
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db } = runtime

  if (!isBillingEnforced(runtime.config)) {
    return errorResponse(c, 400, 'Subscription reactivation requires billing to be enabled', 'BILLING_DISABLED')
  }

  const [sub] = await db
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.referenceId, orgId))
    .limit(1)

  if (!sub?.stripeSubscriptionId || !sub.cancelAtPeriodEnd) {
    return errorResponse(c, 400, 'No scheduled cancellation to reactivate', 'NOT_SCHEDULED')
  }

  const stripe = getStripeClient(runtime.config)
  if (!stripe) {
    return errorResponse(c, 500, 'Stripe client not initialized', 'STRIPE_ERROR')
  }

  try {
    const updatedSub = await stripe.subscriptions.update(sub.stripeSubscriptionId, {
      cancel_at_period_end: false,
    })

    await db
      .update(subscriptions)
      .set({
        cancelAtPeriodEnd: false,
        cancelAt: null,
        updatedAt: new Date(),
      })
      .where(eq(subscriptions.id, sub.id))

    const logPromise = logActivity(db, {
      orgId,
      type: 'subscription.reactivated',
      status: 'success',
    })
    if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(logPromise)

    return c.json({ success: true })
  } catch (err) {
    console.error('[Billing] Reactivation failed:', err)
    return errorResponse(c, 500, 'Failed to reactivate subscription', 'STRIPE_ERROR')
  }
})

// ── Get suspended resource counts ───────────────────────────────────────
route.get('/api/v1/billing/suspended', requireOrg, requireDashboardSession, async (c: AppContext) => {
  const orgId = c.get('orgId')
  const { db } = c.get('runtime')

  const [suspendedWorkspaces, suspendedConnections, suspendedServers] = await Promise.all([
    db.select({ count: count() })
      .from(workspaces)
      .where(and(eq(workspaces.orgId, orgId), eq(workspaces.suspended, true))),
    db.select({ count: count() })
      .from(connections)
      .where(and(eq(connections.orgId, orgId), eq(connections.suspended, true))),
    db.select({ count: count() })
      .from(mcpServers)
      .where(and(eq(mcpServers.orgId, orgId), eq(mcpServers.suspended, true))),
  ])

  const total =
    suspendedWorkspaces[0].count +
    suspendedConnections[0].count +
    suspendedServers[0].count

  return c.json({
    total,
    workspaces: suspendedWorkspaces[0].count,
    connections: suspendedConnections[0].count,
    mcpServers: suspendedServers[0].count,
  })
})

export default route
