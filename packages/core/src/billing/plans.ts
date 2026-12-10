import type { Database } from '../db/client'
import type { CacheProvider } from '../providers/types'
import { adminEntitlementGrants, subscriptions } from '../db/schema'
import { eq, and, inArray, isNull, lte, gt, desc, sql } from 'drizzle-orm'
import {
  PLAN_CACHE_TTL_SECONDS,
  SANDBOX_TIMEOUT_FREE,
  SANDBOX_TIMEOUT_PRO,
  SANDBOX_TIMEOUT_TEAM,
  SANDBOX_TIMEOUT_SCALE,
  SANDBOX_TIMEOUT_ENTERPRISE,
} from './constants'

// ============================================================================
// PLAN LIMITS
// ============================================================================

export interface PlanLimits {
  actions: number
  connections: number
  mcpServers: number
  workspaces: number
  members: number
  apiKeys: number
  endUsers: number
  customOAuthApps: number
  rateLimit: number // requests per minute
  sandboxDurationSeconds: number // legacy field; billing does not impose a per-run timeout
  sandboxTotalSeconds: number // monthly cap
  pollingMinIntervalMinutes: number
  activityRetentionDays: number
  storageBytes: number
  kvEntries: number
  emailsPerDay: number
}

import type { PlanName } from './catalog'
export type { PlanName } from './catalog'

const DEFAULT_PLAN_LIMITS: Record<PlanName, PlanLimits> = {
  free: {
    actions: 20_000,
    connections: Infinity,
    mcpServers: Infinity,
    workspaces: Infinity,
    members: 2,
    apiKeys: 2,
    endUsers: 1_000,
    customOAuthApps: 0,
    rateLimit: 60,
    sandboxDurationSeconds: SANDBOX_TIMEOUT_FREE,
    sandboxTotalSeconds: 600, // 10 min
    pollingMinIntervalMinutes: 5,
    activityRetentionDays: 7,
    storageBytes: 250 * 1024 * 1024, // 250 MB
    kvEntries: 2_500,
    emailsPerDay: 10,
  },
  pro: {
    actions: 200_000,
    connections: Infinity,
    mcpServers: Infinity,
    workspaces: Infinity,
    members: 5,
    apiKeys: 10,
    endUsers: Infinity,
    customOAuthApps: 0,
    rateLimit: 600,
    sandboxDurationSeconds: SANDBOX_TIMEOUT_PRO,
    sandboxTotalSeconds: 7_200, // 2 hr
    pollingMinIntervalMinutes: 1,
    activityRetentionDays: 30,
    storageBytes: 2 * 1024 * 1024 * 1024, // 2 GB
    kvEntries: 25_000,
    emailsPerDay: 100,
  },
  team: {
    actions: 1_000_000,
    connections: Infinity,
    mcpServers: Infinity,
    workspaces: Infinity,
    members: 25,
    apiKeys: 50,
    endUsers: Infinity,
    customOAuthApps: 25,
    rateLimit: 2_000,
    sandboxDurationSeconds: SANDBOX_TIMEOUT_TEAM,
    sandboxTotalSeconds: 36_000, // 10 hr
    pollingMinIntervalMinutes: 1,
    activityRetentionDays: 90,
    storageBytes: 25 * 1024 * 1024 * 1024, // 25 GB
    kvEntries: 250_000,
    emailsPerDay: 500,
  },
  scale: {
    actions: 2_000_000,
    connections: Infinity,
    mcpServers: Infinity,
    workspaces: Infinity,
    members: 100,
    apiKeys: 100,
    endUsers: Infinity,
    customOAuthApps: Infinity,
    rateLimit: 5_000,
    sandboxDurationSeconds: SANDBOX_TIMEOUT_SCALE,
    sandboxTotalSeconds: 180_000, // 50 hr
    pollingMinIntervalMinutes: 1,
    activityRetentionDays: 180,
    storageBytes: 100 * 1024 * 1024 * 1024, // 100 GB
    kvEntries: 1_000_000,
    emailsPerDay: 2_000,
  },
  enterprise: {
    actions: Infinity,
    connections: Infinity,
    mcpServers: Infinity,
    workspaces: Infinity,
    members: Infinity,
    apiKeys: Infinity,
    endUsers: Infinity,
    customOAuthApps: Infinity,
    rateLimit: 10_000,
    sandboxDurationSeconds: SANDBOX_TIMEOUT_ENTERPRISE,
    sandboxTotalSeconds: Infinity,
    pollingMinIntervalMinutes: 1,
    activityRetentionDays: 365,
    storageBytes: Infinity,
    kvEntries: Infinity,
    emailsPerDay: Infinity,
  },
}

// ============================================================================
// PLAN DETAILS (for dashboard display)
// ============================================================================

export { PLAN_DETAILS } from './catalog'
export type { PlanDetails } from './catalog'

// ============================================================================
// ADD-ON DEFINITIONS
// ============================================================================

import { ACTION_ADDONS, SANDBOX_ADDONS, STORAGE_ADDONS, KV_ADDONS, PLAN_HIERARCHY } from './catalog'
import type { AddonDef } from './catalog'
export { ACTION_ADDONS, SANDBOX_ADDONS, STORAGE_ADDONS, KV_ADDONS, PLAN_HIERARCHY } from './catalog'
export type { AddonUnit, AddonDef } from './catalog'

const ALL_ADDONS = [...ACTION_ADDONS, ...SANDBOX_ADDONS, ...STORAGE_ADDONS, ...KV_ADDONS]

function normalizePlanName(plan: string | null | undefined): PlanName | null {
  const name = plan?.toLowerCase()
  return name && name in PLAN_HIERARCHY ? name as PlanName : null
}

function higherPlan(a: PlanName, b: PlanName): PlanName {
  return PLAN_HIERARCHY[b] > PLAN_HIERARCHY[a] ? b : a
}

/** Check if a plan meets the minimum tier requirement for an add-on.
 *  Enterprise plans cannot self-serve purchase — must contact sales. */
export function canPurchaseAddon(plan: PlanName, addon: AddonDef): boolean {
  if (plan === 'enterprise') return false
  if (!addon.minPlan) return true
  return PLAN_HIERARCHY[plan] >= PLAN_HIERARCHY[addon.minPlan]
}

/** Get the minimum plan required for an add-on by ID, or null if no restriction */
export function getRequiredPlanForAddon(addonId: string): PlanName | null {
  const addon = ALL_ADDONS.find(a => a.id === addonId)
  return addon?.minPlan ?? null
}

/** Get all add-ons available for a given plan tier */
export function getAvailableAddons(plan: PlanName): {
  actions: AddonDef[]
  sandbox: AddonDef[]
  storage: AddonDef[]
  kv: AddonDef[]
} {
  return {
    actions: ACTION_ADDONS.filter(a => canPurchaseAddon(plan, a)),
    sandbox: SANDBOX_ADDONS.filter(a => canPurchaseAddon(plan, a)),
    storage: STORAGE_ADDONS.filter(a => canPurchaseAddon(plan, a)),
    kv: KV_ADDONS.filter(a => canPurchaseAddon(plan, a)),
  }
}

// ============================================================================
// RESOURCE CAPACITY POLICY
// ============================================================================

/** Legacy export retained for dashboard/API compatibility. Automatic resource
 * overage billing is disabled; finite resource limits are hard capacity caps. */
export const RESOURCE_OVERAGES = {
  connection: { pricePerUnit: 0, freeCapMultiplier: 1 },
  mcpServer: { pricePerUnit: 0, freeCapMultiplier: 1 },
  workspace: { pricePerUnit: 0, freeCapMultiplier: 1 },
  member: { pricePerUnit: 0, freeCapMultiplier: 1 },
} as const

// ============================================================================
// ENV-BASED OVERRIDES
// ============================================================================

// Retired connection/workspace overrides cannot restore removed plan caps.
const LIMIT_KEY_MAP: Record<string, keyof PlanLimits> = {
  ACTIONS: 'actions',
  MEMBERS: 'members',
  API_KEYS: 'apiKeys',
  END_USERS: 'endUsers',
  CUSTOM_OAUTH_APPS: 'customOAuthApps',
  RATE_LIMIT: 'rateLimit',
  SANDBOX_DURATION: 'sandboxDurationSeconds',
  SANDBOX_TOTAL_SECONDS: 'sandboxTotalSeconds',
  POLLING_MIN_INTERVAL: 'pollingMinIntervalMinutes',
  ACTIVITY_RETENTION_DAYS: 'activityRetentionDays',
  STORAGE_BYTES: 'storageBytes',
  KV_ENTRIES: 'kvEntries',
  EMAILS_PER_DAY: 'emailsPerDay',
}

let resolvedLimits: Record<PlanName, PlanLimits> | null = null

export function buildPlanLimits(env: Record<string, string | undefined>): Record<PlanName, PlanLimits> {
  const result = structuredClone(DEFAULT_PLAN_LIMITS)

  for (const tier of ['FREE', 'PRO', 'TEAM', 'SCALE', 'ENTERPRISE'] as const) {
    const planName = tier.toLowerCase() as PlanName
    for (const [envKey, limitKey] of Object.entries(LIMIT_KEY_MAP)) {
      const val = env[`PLAN_${tier}_${envKey}`]
      if (val !== undefined && val !== '') {
        const num = Number(val)
        if (!isNaN(num)) {
          ;(result[planName] as unknown as Record<string, number>)[limitKey] = num
        }
      }
    }
  }

  resolvedLimits = result
  return result
}

export function getPlanLimits(planName: string): PlanLimits {
  const limits = resolvedLimits ?? DEFAULT_PLAN_LIMITS
  const name = planName.toLowerCase() as PlanName
  return limits[name] ?? limits.free
}

// ============================================================================
// ORG PLAN RESOLUTION
// ============================================================================

export async function getOrgPlan(
  db: Database,
  cache: CacheProvider,
  orgId: string,
): Promise<PlanName> {
  const cacheKey = `plan:${orgId}`
  const cached = await cache.get(cacheKey)
  if (cached) return cached as PlanName

  const [sub] = await db
    .select({ plan: subscriptions.plan, endedAt: subscriptions.endedAt })
    .from(subscriptions)
    .where(
      and(
        eq(subscriptions.referenceId, orgId),
        inArray(subscriptions.status, ['active', 'trialing', 'canceled']),
      ),
    )
    .orderBy(sql`${subscriptions.periodEnd} desc nulls last`, desc(subscriptions.createdAt))
    .limit(1)

  const now = new Date()
  const activeGrantRows = await db
    .select({ plan: adminEntitlementGrants.plan })
    .from(adminEntitlementGrants)
    .where(
      and(
        eq(adminEntitlementGrants.orgId, orgId),
        eq(adminEntitlementGrants.type, 'plan'),
        isNull(adminEntitlementGrants.revokedAt),
        lte(adminEntitlementGrants.startsAt, now),
        gt(adminEntitlementGrants.expiresAt, now),
      ),
    )

  // If subscription ended, return 'free' regardless of DB plan value.
  let plan = (sub?.endedAt ? null : normalizePlanName(sub?.plan)) || 'free'
  for (const grant of activeGrantRows) {
    const grantPlan = normalizePlanName(grant.plan)
    if (grantPlan) plan = higherPlan(plan, grantPlan)
  }

  try {
    await cache.set(cacheKey, plan, PLAN_CACHE_TTL_SECONDS)
  } catch (error) {
    // Concurrent cache misses can race to cache the same DB-derived plan. KV
    // rejects same-key writes within a second; that must not fail the request.
    if (!(error instanceof Error && /KV PUT failed:\s*429\b/.test(error.message))) throw error
  }
  return plan
}

export async function invalidatePlanCache(cache: CacheProvider, orgId: string): Promise<void> {
  await cache.delete(`plan:${orgId}`)
}
