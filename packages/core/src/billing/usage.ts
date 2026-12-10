import { usageRecords, connections, mcpServers, workspaces, members, apiKeys, endUsers, kvEntries, oauthApps, addonSubscriptions, adminEntitlementGrants } from '../db/schema'
import { eq, and, sql, isNull, gte, lte, gt } from 'drizzle-orm'
import type { Database } from '../db/client'
import type { StorageProvider } from '../providers/types'
import { ACTION_ADDONS, SANDBOX_ADDONS, STORAGE_ADDONS, KV_ADDONS, type AddonDef } from './plans'

// Build addon lookup once at module load
const ALL_ADDON_DEFS: AddonDef[] = [...ACTION_ADDONS, ...SANDBOX_ADDONS, ...STORAGE_ADDONS, ...KV_ADDONS]
const ADDON_BY_ID = new Map(ALL_ADDON_DEFS.map(a => [a.id, a]))

// ============================================================================
// PERIOD HELPERS
// ============================================================================

function getCurrentPeriod(): { start: string; end: string } {
  const now = new Date()
  const start = new Date(now.getFullYear(), now.getMonth(), 1)
  const end = new Date(now.getFullYear(), now.getMonth() + 1, 1)
  return { start: start.toISOString(), end: end.toISOString() }
}

// ============================================================================
// USAGE RECORD MANAGEMENT
// ============================================================================

export async function getOrCreateUsageRecord(db: Database, orgId: string) {
  const { start, end } = getCurrentPeriod()

  // Upsert via Drizzle query builder (proper camelCase column mapping)
  await db.insert(usageRecords)
    .values({ orgId, periodStart: new Date(start), periodEnd: new Date(end) })
    .onConflictDoUpdate({
      target: [usageRecords.orgId, usageRecords.periodStart],
      set: { updatedAt: sql`NOW()` },
    })

  // Fetch with Drizzle select for proper column mapping
  const [record] = await db.select().from(usageRecords)
    .where(and(eq(usageRecords.orgId, orgId), eq(usageRecords.periodStart, new Date(start))))

  if (!record) {
    throw new Error(`Failed to create or fetch usage record for org ${orgId}`)
  }

  return record
}

export type UsageMetric =
  | 'actionExecutions'
  | 'codeExecutions'
  | 'sandboxSeconds'

export async function incrementUsage(
  db: Database,
  orgId: string,
  metric: UsageMetric,
  amount = 1,
): Promise<void> {
  const { start, end } = getCurrentPeriod()
  const col = toSnakeCase(metric)

  // Upsert + atomic increment in one query
  await db.execute(sql`
    INSERT INTO usage_records (id, org_id, period_start, period_end, ${sql.raw(col)})
    VALUES (gen_random_uuid(), ${orgId}, ${start}::timestamptz, ${end}::timestamptz, ${amount})
    ON CONFLICT (org_id, period_start)
    DO UPDATE SET ${sql.raw(col)} = usage_records.${sql.raw(col)} + ${amount},
                  updated_at = NOW()
  `)
}

export async function reserveUsage(
  db: Database,
  orgId: string,
  metric: UsageMetric,
  limit: number,
  amount = 1,
): Promise<{ reserved: boolean; current: number }> {
  if (amount <= 0) return { reserved: true, current: 0 }
  if (!Number.isFinite(limit)) {
    await incrementUsage(db, orgId, metric, amount)
    return { reserved: true, current: amount }
  }

  const { start, end } = getCurrentPeriod()
  const col = toSnakeCase(metric)

  const result = await db.execute(sql`
    INSERT INTO usage_records (id, org_id, period_start, period_end, ${sql.raw(col)})
    SELECT gen_random_uuid(), ${orgId}, ${start}::timestamptz, ${end}::timestamptz, ${amount}
    WHERE ${amount} <= ${limit}
    ON CONFLICT (org_id, period_start)
    DO UPDATE SET ${sql.raw(col)} = usage_records.${sql.raw(col)} + ${amount},
                  updated_at = NOW()
    WHERE usage_records.${sql.raw(col)} + ${amount} <= ${limit}
    RETURNING ${sql.raw(col)}
  `)

  const rows = Array.isArray(result) ? result : result.rows
  if (rows.length === 0) return { reserved: false, current: limit }
  const current = Number(rows[0]?.[col] ?? 0)
  return { reserved: true, current }
}

export async function releaseUsage(
  db: Database,
  orgId: string,
  metric: UsageMetric,
  amount = 1,
): Promise<void> {
  if (amount <= 0) return

  const { start } = getCurrentPeriod()
  const col = toSnakeCase(metric)

  await db.execute(sql`
    UPDATE usage_records
    SET ${sql.raw(col)} = GREATEST(${sql.raw(col)} - ${amount}, 0),
        updated_at = NOW()
    WHERE org_id = ${orgId}
      AND period_start = ${start}::timestamptz
  `)
}

export async function incrementSandboxSeconds(
  db: Database,
  orgId: string,
  seconds: number,
): Promise<void> {
  await incrementUsage(db, orgId, 'sandboxSeconds', seconds)
}

// ============================================================================
// ADDON QUOTA COMPUTATION
// ============================================================================

export interface AddonQuotas {
  extraActionsQuota: number
  extraSandboxSeconds: number
  extraStorageBytes: number
  extraKvEntries: number
}

/**
 * Compute addon quotas from active addon_subscriptions and temporary admin grants.
 * These are the source of truth for addon quotas — NOT usage_records.extra_*.
 * Includes canceled-but-not-yet-deleted addons (cancel-at-period-end pattern:
 * the row remains in DB providing quota until handleInvoiceCreated deletes it).
 */
export async function getActiveAddonQuotas(db: Database, orgId: string): Promise<AddonQuotas> {
  const now = new Date()
  const quotas: AddonQuotas = {
    extraActionsQuota: 0,
    extraSandboxSeconds: 0,
    extraStorageBytes: 0,
    extraKvEntries: 0,
  }

  function applyAddonQuota(addonId: string | null | undefined, quantity: number | null | undefined) {
    const addon = addonId ? ADDON_BY_ID.get(addonId) : undefined
    if (!addon) return
    const total = addon.amount * Math.max(1, quantity ?? 1)
    switch (addon.unit) {
      case 'actions': quotas.extraActionsQuota += total; break
      case 'sandbox_hours': quotas.extraSandboxSeconds += total; break
      case 'storage_bytes': quotas.extraStorageBytes += total; break
      case 'kv_entries': quotas.extraKvEntries += total; break
    }
  }

  const [subs, grants] = await Promise.all([
    db
      .select({ addonId: addonSubscriptions.addonId, quantity: addonSubscriptions.quantity })
      .from(addonSubscriptions)
      .where(eq(addonSubscriptions.orgId, orgId)),
    db
      .select({ addonId: adminEntitlementGrants.addonId, quantity: adminEntitlementGrants.quantity })
      .from(adminEntitlementGrants)
      .where(
        and(
          eq(adminEntitlementGrants.orgId, orgId),
          eq(adminEntitlementGrants.type, 'addon'),
          isNull(adminEntitlementGrants.revokedAt),
          lte(adminEntitlementGrants.startsAt, now),
          gt(adminEntitlementGrants.expiresAt, now),
        ),
      ),
  ])

  for (const sub of subs) applyAddonQuota(sub.addonId, sub.quantity)
  for (const grant of grants) applyAddonQuota(grant.addonId, grant.quantity)

  return quotas
}

// ============================================================================
// USAGE SUMMARY
// ============================================================================

export interface UsageSummary {
  actionExecutions: number
  codeExecutions: number
  sandboxSeconds: number
  extraActionsQuota: number
  extraSandboxSeconds: number
  extraStorageBytes: number
  extraKvEntries: number
}

/**
 * Get usage counters for the current period + addon quotas from addon_subscriptions.
 * Addon quotas are computed from addon_subscriptions (recurring source of truth),
 * NOT from usage_records.extra_* columns (which only reflect the purchase-time snapshot).
 */
export async function getUsageSummary(db: Database, orgId: string): Promise<UsageSummary> {
  const [record, addonQuotas] = await Promise.all([
    getOrCreateUsageRecord(db, orgId),
    getActiveAddonQuotas(db, orgId),
  ])
  return {
    actionExecutions: record.actionExecutions,
    codeExecutions: record.codeExecutions,
    sandboxSeconds: record.sandboxSeconds,
    extraActionsQuota: addonQuotas.extraActionsQuota,
    extraSandboxSeconds: addonQuotas.extraSandboxSeconds,
    extraStorageBytes: addonQuotas.extraStorageBytes,
    extraKvEntries: addonQuotas.extraKvEntries,
  }
}

export async function addExtraActionsQuota(
  db: Database,
  orgId: string,
  amount: number,
): Promise<void> {
  const { start, end } = getCurrentPeriod()

  await db.execute(sql`
    INSERT INTO usage_records (id, org_id, period_start, period_end, extra_actions_quota)
    VALUES (gen_random_uuid(), ${orgId}, ${start}::timestamptz, ${end}::timestamptz, ${amount})
    ON CONFLICT (org_id, period_start)
    DO UPDATE SET extra_actions_quota = usage_records.extra_actions_quota + ${amount},
                  updated_at = NOW()
  `)
}

export async function addExtraSandboxSeconds(
  db: Database,
  orgId: string,
  seconds: number,
): Promise<void> {
  const { start, end } = getCurrentPeriod()

  await db.execute(sql`
    INSERT INTO usage_records (id, org_id, period_start, period_end, extra_sandbox_seconds)
    VALUES (gen_random_uuid(), ${orgId}, ${start}::timestamptz, ${end}::timestamptz, ${seconds})
    ON CONFLICT (org_id, period_start)
    DO UPDATE SET extra_sandbox_seconds = usage_records.extra_sandbox_seconds + ${seconds},
                  updated_at = NOW()
  `)
}

// ============================================================================
// RESOURCE COUNTS
// ============================================================================

export interface ResourceCounts {
  connections: number
  mcpServers: number
  workspaces: number
  members: number
  apiKeys: number
  endUsers: number
  customOAuthApps: number
  kvEntries: number
}

export async function getResourceCounts(db: Database, orgId: string): Promise<ResourceCounts> {
  const [connCount] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(connections)
    .where(and(eq(connections.orgId, orgId), eq(connections.status, 'ACTIVE'), isNull(connections.suspendedAt)))

  const [mcpCount] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(mcpServers)
    .where(and(eq(mcpServers.orgId, orgId), isNull(mcpServers.suspendedAt)))

  const [projCount] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(workspaces)
    .where(and(eq(workspaces.orgId, orgId), isNull(workspaces.suspendedAt)))

  const [memberCount] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(members)
    .where(eq(members.organizationId, orgId))

  const [keyCount] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(apiKeys)
    .where(eq(apiKeys.orgId, orgId))

  const [euCount] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(endUsers)
    .where(eq(endUsers.orgId, orgId))

  const [oauthAppCount] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(oauthApps)
    .where(eq(oauthApps.orgId, orgId))

  const [kvCount] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(kvEntries)
    .where(eq(kvEntries.orgId, orgId))

  return {
    connections: connCount?.count ?? 0,
    mcpServers: mcpCount?.count ?? 0,
    workspaces: projCount?.count ?? 0,
    members: memberCount?.count ?? 0,
    apiKeys: keyCount?.count ?? 0,
    endUsers: euCount?.count ?? 0,
    customOAuthApps: oauthAppCount?.count ?? 0,
    kvEntries: kvCount?.count ?? 0,
  }
}

/**
 * Count active connections for the current billing month.
 * Active = connection has been successfully used at least once since period start.
 */
export async function getActiveConnectionCount(
  db: Database,
  orgId: string,
  activeSince: Date = new Date(getCurrentPeriod().start)
): Promise<number> {
  const [countRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(connections)
    .where(and(
      eq(connections.orgId, orgId),
      eq(connections.status, 'ACTIVE'),
      isNull(connections.suspendedAt),
      gte(connections.lastUsedAt, activeSince),
    ))

  return countRow?.count ?? 0
}

export async function addExtraStorageBytes(
  db: Database,
  orgId: string,
  bytes: number,
): Promise<void> {
  const { start, end } = getCurrentPeriod()

  await db.execute(sql`
    INSERT INTO usage_records (id, org_id, period_start, period_end, extra_storage_bytes)
    VALUES (gen_random_uuid(), ${orgId}, ${start}::timestamptz, ${end}::timestamptz, ${bytes})
    ON CONFLICT (org_id, period_start)
    DO UPDATE SET extra_storage_bytes = usage_records.extra_storage_bytes + ${bytes},
                  updated_at = NOW()
  `)
}

export async function addExtraKvEntries(
  db: Database,
  orgId: string,
  entries: number,
): Promise<void> {
  const { start, end } = getCurrentPeriod()

  await db.execute(sql`
    INSERT INTO usage_records (id, org_id, period_start, period_end, extra_kv_entries)
    VALUES (gen_random_uuid(), ${orgId}, ${start}::timestamptz, ${end}::timestamptz, ${entries})
    ON CONFLICT (org_id, period_start)
    DO UPDATE SET extra_kv_entries = usage_records.extra_kv_entries + ${entries},
                  updated_at = NOW()
  `)
}

export async function getStorageUsageBytes(storage: StorageProvider, orgId: string): Promise<number> {
  try {
    const files = await storage.listWithSizes(`storage/${orgId}/`)
    return files.reduce((sum, f) => sum + f.size, 0)
  } catch {
    return 0
  }
}

// ============================================================================
// HELPERS
// ============================================================================

function toSnakeCase(str: string): string {
  return str.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)
}
