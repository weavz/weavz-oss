import type { Database } from '../db/client'
import type { CacheProvider } from '../providers/types'
import { getOrgPlan, getPlanLimits, type PlanLimits } from './plans'
import { getUsageSummary, getResourceCounts, reserveUsage, type UsageSummary } from './usage'
import { organizations } from '../db/schema'
import { eq } from 'drizzle-orm'
import type { BillingModeOptions } from './mode'

// ============================================================================
// QUOTA CHECK RESULT
// ============================================================================

export interface QuotaCheckResult {
  allowed: boolean
  current: number
  limit: number
  plan: string
  overIncluded?: boolean // true when usage has reached the included amount
}

export interface ActionUsageReservationResult extends QuotaCheckResult {
  reserved: boolean
}

// ============================================================================
// QUOTA EXCEEDED ERROR
// ============================================================================

export class QuotaExceededError extends Error {
  public code = 'QUOTA_EXCEEDED' as const
  public details: { metric: string; current: number; limit: number; plan: string }

  constructor(metric: string, current: number, limit: number, plan: string) {
    super(`Quota exceeded: ${metric} (${current}/${limit} on ${plan} plan)`)
    this.name = 'QuotaExceededError'
    this.details = { metric, current, limit, plan }
  }
}

// ============================================================================
// SPEND CAP
// ============================================================================

export async function getSpendCapCents(db: Database, orgId: string): Promise<number | null> {
  const [org] = await db.select({ metadata: organizations.metadata }).from(organizations).where(eq(organizations.id, orgId)).limit(1)
  if (!org?.metadata) return null
  try {
    const meta = JSON.parse(org.metadata)
    return typeof meta.spendCapCents === 'number' ? meta.spendCapCents : null
  } catch {
    return null
  }
}

// ============================================================================
// RESOURCE LIMIT EXCESS
// ============================================================================

export interface ResourceOverages {
  connections: number
  mcpServers: number
  workspaces: number
  members: number
  estimatedMonthlyCents: number
}

export async function computeResourceOverage(
  db: Database,
  cache: CacheProvider,
  orgId: string,
): Promise<ResourceOverages> {
  const plan = await getOrgPlan(db, cache, orgId)
  const limits = getPlanLimits(plan)
  const resources = await getResourceCounts(db, orgId)

  const connectionOverage = Math.max(0, resources.connections - limits.connections)
  const mcpServerOverage = Math.max(0, resources.mcpServers - limits.mcpServers)
  const workspaceOverage = Math.max(0, resources.workspaces - limits.workspaces)
  const memberOverage = Math.max(0, resources.members - limits.members)

  const estimatedMonthlyCents = 0

  return { connections: connectionOverage, mcpServers: mcpServerOverage, workspaces: workspaceOverage, members: memberOverage, estimatedMonthlyCents }
}

// ============================================================================
// RESOURCE QUOTA — connections, MCP servers, members, workspaces, apiKeys, endUsers
// ============================================================================

type ResourceMetric = 'connections' | 'mcpServers' | 'workspaces' | 'members' | 'apiKeys' | 'endUsers' | 'customOAuthApps'

export async function checkResourceQuota(
  db: Database,
  cache: CacheProvider,
  orgId: string,
  metric: ResourceMetric,
  currentCount?: number,
  options: BillingModeOptions = {},
): Promise<QuotaCheckResult> {
  if (options.billingEnabled === false) {
    return { allowed: true, current: currentCount ?? 0, limit: Infinity, plan: 'self-hosted' }
  }

  const plan = await getOrgPlan(db, cache, orgId)
  const limits = getPlanLimits(plan)
  const limit = limits[metric]

  // Infinity means unlimited
  if (limit === Infinity) {
    return { allowed: true, current: currentCount ?? 0, limit, plan }
  }

  const current = currentCount ?? (await getResourceCounts(db, orgId))[metric]

  // All finite resource quotas are hard capacity limits. Customers can upgrade
  // or add prepaid capacity; we do not create automatic surprise overage bills.
  return { allowed: current < limit, current, limit, plan, overIncluded: current >= limit || undefined }
}

// ============================================================================
// USAGE QUOTA — actions
// ============================================================================

type UsageMetric = 'actions'

async function getQuotaUsageSummary(
  db: Database,
  cache: CacheProvider,
  orgId: string,
  useCache: boolean,
): Promise<UsageSummary> {
  if (!useCache) return getUsageSummary(db, orgId)

  // Cache usage summary briefly for read-only quota checks.
  const usageCacheKey = `usage:${orgId}`
  const cachedUsage = await cache.get(usageCacheKey)
  if (cachedUsage) {
    try {
      return JSON.parse(cachedUsage)
    } catch {
      // Corrupt cache — fall through to DB query
    }
  }

  const usage = await getUsageSummary(db, orgId)
  await cache.set(usageCacheKey, JSON.stringify(usage), 60)
  return usage
}

export async function checkUsageQuota(
  db: Database,
  cache: CacheProvider,
  orgId: string,
  metric: UsageMetric,
  options: BillingModeOptions = {},
): Promise<QuotaCheckResult> {
  if (options.billingEnabled === false) {
    return { allowed: true, current: 0, limit: Infinity, plan: 'self-hosted' }
  }

  const plan = await getOrgPlan(db, cache, orgId)
  const limits = getPlanLimits(plan)
  const baseLimit = limits[metric]

  if (baseLimit === Infinity) {
    return { allowed: true, current: 0, limit: baseLimit, plan }
  }

  // Action tiers are prepaid capacity limits on every finite plan, so they
  // must not rely on stale cached usage.
  const usage = await getQuotaUsageSummary(db, cache, orgId, false)

  const current = usage.actionExecutions
  // Effective limit = base plan limit + purchased extra actions
  const effectiveLimit = baseLimit + usage.extraActionsQuota

  const isOver = current >= effectiveLimit
  return { allowed: !isOver, current, limit: effectiveLimit, plan, overIncluded: isOver || undefined }
}

export async function reserveActionUsageQuota(
  db: Database,
  cache: CacheProvider,
  orgId: string,
  amount = 1,
  options: BillingModeOptions = {},
): Promise<ActionUsageReservationResult> {
  if (options.billingEnabled === false) {
    return { allowed: true, current: 0, limit: Infinity, plan: 'self-hosted', reserved: false }
  }

  const plan = await getOrgPlan(db, cache, orgId)
  const limits = getPlanLimits(plan)
  const baseLimit = limits.actions

  if (baseLimit === Infinity) {
    return { allowed: true, current: 0, limit: baseLimit, plan, reserved: false }
  }

  const usage = await getQuotaUsageSummary(db, cache, orgId, false)
  const effectiveLimit = baseLimit + usage.extraActionsQuota
  const reservation = await reserveUsage(db, orgId, 'actionExecutions', effectiveLimit, amount)

  return {
    allowed: reservation.reserved,
    current: reservation.reserved ? reservation.current : Math.max(usage.actionExecutions, effectiveLimit),
    limit: effectiveLimit,
    plan,
    reserved: reservation.reserved,
  }
}

// ============================================================================
// SANDBOX QUOTA
// ============================================================================

export async function checkSandboxQuota(
  db: Database,
  cache: CacheProvider,
  orgId: string,
  options: BillingModeOptions = {},
): Promise<{ allowed: boolean; secondsUsed: number; secondsLimit: number; maxDuration: number; plan: string }> {
  if (options.billingEnabled === false) {
    return { allowed: true, secondsUsed: 0, secondsLimit: Infinity, maxDuration: Infinity, plan: 'self-hosted' }
  }

  const plan = await getOrgPlan(db, cache, orgId)
  const limits = getPlanLimits(plan)

  if (limits.sandboxTotalSeconds === Infinity) {
    return {
      allowed: true,
      secondsUsed: 0,
      secondsLimit: Infinity,
      maxDuration: limits.sandboxDurationSeconds,
      plan,
    }
  }

  // Sandbox time is a hard cap on every finite plan, so avoid stale cached usage.
  const usage = await getQuotaUsageSummary(db, cache, orgId, false)

  const effectiveLimit = limits.sandboxTotalSeconds + usage.extraSandboxSeconds
  return {
    allowed: usage.sandboxSeconds < effectiveLimit,
    secondsUsed: usage.sandboxSeconds,
    secondsLimit: effectiveLimit,
    maxDuration: limits.sandboxDurationSeconds,
    plan,
  }
}

// ============================================================================
// STORAGE QUOTA
// ============================================================================

export async function checkStorageQuota(
  db: Database,
  cache: CacheProvider,
  orgId: string,
  currentBytes: number,
  usage?: UsageSummary,
  options: BillingModeOptions = {},
): Promise<QuotaCheckResult> {
  if (options.billingEnabled === false) {
    return { allowed: true, current: currentBytes, limit: Infinity, plan: 'self-hosted' }
  }

  const plan = await getOrgPlan(db, cache, orgId)
  const limits = getPlanLimits(plan)

  if (limits.storageBytes === Infinity) {
    return { allowed: true, current: currentBytes, limit: Infinity, plan }
  }

  const usageSummary = usage ?? await getUsageSummary(db, orgId)
  const effectiveLimit = limits.storageBytes + usageSummary.extraStorageBytes

  return { allowed: currentBytes < effectiveLimit, current: currentBytes, limit: effectiveLimit, plan }
}

// ============================================================================
// KV QUOTA
// ============================================================================

export async function checkKvQuota(
  db: Database,
  cache: CacheProvider,
  orgId: string,
  currentEntries: number,
  usage?: UsageSummary,
  options: BillingModeOptions = {},
): Promise<QuotaCheckResult> {
  if (options.billingEnabled === false) {
    return { allowed: true, current: currentEntries, limit: Infinity, plan: 'self-hosted' }
  }

  const plan = await getOrgPlan(db, cache, orgId)
  const limits = getPlanLimits(plan)

  if (limits.kvEntries === Infinity) {
    return { allowed: true, current: currentEntries, limit: Infinity, plan }
  }

  const usageSummary = usage ?? await getUsageSummary(db, orgId)
  const effectiveLimit = limits.kvEntries + usageSummary.extraKvEntries

  return { allowed: currentEntries < effectiveLimit, current: currentEntries, limit: effectiveLimit, plan }
}

// ============================================================================
// EMAIL QUOTA
// ============================================================================

/**
 * Check and atomically increment email quota.
 * ATOMIC: Increments FIRST, then checks. This eliminates the check-then-act race.
 * Returns the new count after increment and whether it's allowed.
 */
export async function checkAndIncrementEmailQuota(
  cache: CacheProvider,
  orgId: string,
  limits: PlanLimits,
): Promise<{ allowed: boolean; current: number; limit: number }> {
  if (limits.emailsPerDay === Infinity) {
    return { allowed: true, current: 1, limit: Infinity }
  }

  const today = new Date().toISOString().slice(0, 10) // YYYY-MM-DD
  const key = `email:daily:${orgId}:${today}`

  // ATOMIC: Increment first (Redis INCR is atomic)
  const newCount = await cache.incr(key)

  // Set TTL if this is first increment
  if (newCount === 1) {
    await cache.set(key, String(newCount), 86_400) // 24hr TTL
  }

  // Check after increment
  const allowed = newCount <= limits.emailsPerDay

  return { allowed, current: newCount, limit: limits.emailsPerDay }
}

// ============================================================================
// POLLING HELPERS
// ============================================================================

export function getPollingMinInterval(limits: PlanLimits): number {
  return limits.pollingMinIntervalMinutes
}
