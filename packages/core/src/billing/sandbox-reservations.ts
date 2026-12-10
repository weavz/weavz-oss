import { and, eq, isNull, lt, sql } from 'drizzle-orm'
import { sandboxInstances, usageRecords, type Database } from '../db'
import type { CacheProvider, Runtime } from '../providers/types'
import { getActiveAddonQuotas, getOrCreateUsageRecord, incrementUsage } from './usage'
import { getOrgPlan, getPlanLimits } from './plans'
import { isBillingEnforced } from './mode'
import type { SandboxExecutionLease, SandboxLeaseOptions, SandboxLeaseProof } from '../lib/sandbox/sandbox-client'

export interface SandboxSecondsReservation {
  usageRecordId: string
  periodStart: string
  seconds: number
  reservedAt: number
}
export class SandboxQuotaExceededError extends Error {
  constructor(public current: number, public limit: number, public plan: string) {
    super(`Monthly sandbox time limit reached (${current}s/${limit}s on ${plan} plan). Add capacity or wait for the next billing period.`)
  }
}

/** Shared by ordinary code and hosted computers; never serialize only one flow. */
export async function withSandboxUsageLock<T>(db: Database, orgId: string, action: (tx: Database) => Promise<T>): Promise<T> {
  return db.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`hosted-computer:${orgId}`}, 0))`)
    return action(tx as Database)
  }, { isolationLevel: 'read committed' })
}

/** Caller holds withSandboxUsageLock and persists the receipt in that transaction. */
export async function reserveSandboxSecondsInTransaction(db: Database, cache: CacheProvider, orgId: string, seconds: number, options: { billingEnabled: boolean; allowPartial?: boolean }) {
  if (!Number.isSafeInteger(seconds) || seconds < 1 || seconds > 1800) throw new Error('Invalid sandbox reservation duration')
  const usage = await getOrCreateUsageRecord(db, orgId)
  const plan = await getOrgPlan(db, cache, orgId)
  const addons = await getActiveAddonQuotas(db, orgId)
  const limit = options.billingEnabled ? getPlanLimits(plan).sandboxTotalSeconds + addons.extraSandboxSeconds : Infinity
  const amount = options.allowPartial && Number.isFinite(limit) ? Math.min(seconds, Math.max(0, Math.floor(limit - usage.sandboxSeconds))) : seconds
  if (amount < 1) throw new SandboxQuotaExceededError(usage.sandboxSeconds, limit, plan)
  const [reserved] = await db.update(usageRecords).set({ sandboxSeconds: sql`${usageRecords.sandboxSeconds} + ${amount}`, updatedAt: new Date() })
    .where(and(eq(usageRecords.id, usage.id), eq(usageRecords.orgId, orgId), ...(Number.isFinite(limit) ? [sql`${usageRecords.sandboxSeconds} + ${amount} <= ${limit}`] : [])))
    .returning({ current: usageRecords.sandboxSeconds })
  if (!reserved) throw new SandboxQuotaExceededError(usage.sandboxSeconds, limit, plan)
  return { reservation: { usageRecordId: usage.id, periodStart: usage.periodStart.toISOString(), seconds: amount, reservedAt: Date.now() } satisfies SandboxSecondsReservation, plan, limit, current: reserved.current }
}

/** Idempotency belongs to the durable receipt, committed in the same transaction. */
export async function refundSandboxSecondsInTransaction(db: Database, orgId: string, reservation: SandboxSecondsReservation, consumedSeconds: number) {
  if (!Number.isFinite(consumedSeconds) || consumedSeconds < 0) throw new Error('Invalid sandbox settlement')
  const consumed = Math.min(reservation.seconds, Math.ceil(consumedSeconds))
  const refund = reservation.seconds - consumed
  if (refund > 0) await db.update(usageRecords).set({ sandboxSeconds: sql`greatest(${usageRecords.sandboxSeconds} - ${refund}, 0)`, updatedAt: new Date() })
    .where(and(eq(usageRecords.id, reservation.usageRecordId), eq(usageRecords.orgId, orgId), eq(usageRecords.periodStart, new Date(reservation.periodStart))))
  return consumed
}

type CodeReceipt = SandboxSecondsReservation & { settledAt?: number; consumedSeconds?: number; completionUncertain?: boolean }
const LEDGER_RUNTIME = 'billing-code-reservation'

export async function reserveCodeSandboxTime(runtime: Runtime, identity: { orgId: string; workspaceId?: string | null; endUserId?: string | null }, timeoutMs: number, options?: SandboxLeaseOptions) {
  // Runtime timeouts remain bounded even when billing is disabled/unlimited.
  const maximumSeconds = Math.min(300, Math.max(1, Math.ceil(timeoutMs / 1000)))
  return withSandboxUsageLock(runtime.db, identity.orgId, async db => {
    // The runtime owns the physical deadline. Close old accounting receipts
    // conservatively; a receipt expiry alone is never evidence of resource stop.
    const expired = await db.select().from(sandboxInstances).where(and(eq(sandboxInstances.orgId, identity.orgId), eq(sandboxInstances.runtime, LEDGER_RUNTIME), eq(sandboxInstances.status, 'reserved'), lt(sandboxInstances.expiresAt, new Date()))).limit(100)
    for (const row of expired) {
      const receipt = (row.metadata as { reservation?: CodeReceipt } | null)?.reservation
      if (!receipt || receipt.settledAt) continue
      await db.update(sandboxInstances).set({ status: 'destroyed', destroyedAt: new Date(), updatedAt: new Date(), metadata: { ...(row.metadata ?? {}), reservation: { ...receipt, settledAt: Date.now(), consumedSeconds: receipt.seconds, completionUncertain: true } } }).where(eq(sandboxInstances.id, row.id))
    }
    if (options?.persistent) {
      const [active] = await db.select().from(sandboxInstances).where(and(eq(sandboxInstances.orgId, identity.orgId), eq(sandboxInstances.runtime, LEDGER_RUNTIME), eq(sandboxInstances.status, 'reserved'), identity.workspaceId ? eq(sandboxInstances.workspaceId, identity.workspaceId) : isNull(sandboxInstances.workspaceId), identity.endUserId ? eq(sandboxInstances.endUserId, identity.endUserId) : isNull(sandboxInstances.endUserId), sql`${sandboxInstances.metadata}->>'targetSandboxId' = ${options.sandboxId}`)).limit(1)
      const metadata = active?.metadata as { reservation?: CodeReceipt; lease?: SandboxExecutionLease } | null
      if (active && metadata?.reservation && metadata.lease && metadata.lease.expiresAt > Date.now()
        && active.workspaceId === (identity.workspaceId ?? null) && active.endUserId === (identity.endUserId ?? null)) {
        return { id: active.id, orgId: identity.orgId, reservation: metadata.reservation, lease: metadata.lease }
      }
    }
    const result = await reserveSandboxSecondsInTransaction(db, runtime.cache, identity.orgId, maximumSeconds, { billingEnabled: isBillingEnforced(runtime.config), allowPartial: true })
    const id = crypto.randomUUID()
    const lease: SandboxExecutionLease | undefined = options ? {
      id, sandboxId: options.persistent ? `weavz-lease-${id.replace(/-/g, '')}` : options.sandboxId,
      reservedAt: result.reservation.reservedAt, expiresAt: result.reservation.reservedAt + result.reservation.seconds * 1000, persistent: options.persistent,
    } : undefined
    await db.insert(sandboxInstances).values({ id, ...identity, sandboxId: `billing-${id}`, runtime: LEDGER_RUNTIME, status: 'reserved', expiresAt: new Date(lease?.expiresAt ?? result.reservation.reservedAt + result.reservation.seconds * 1000 + 10_000), metadata: { reservation: result.reservation, ...(lease ? { lease, targetSandboxId: options!.sandboxId } : {}) } })
    return { id, orgId: identity.orgId, ...result, lease }
  })
}

export async function settleCodeSandboxTime(runtime: Runtime, id: string, orgId: string, consumedSeconds?: number) {
  return withSandboxUsageLock(runtime.db, orgId, async db => {
    const [row] = await db.select().from(sandboxInstances).where(and(eq(sandboxInstances.id, id), eq(sandboxInstances.orgId, orgId), eq(sandboxInstances.runtime, LEDGER_RUNTIME))).limit(1)
    const receipt = (row?.metadata as { reservation?: CodeReceipt } | null)?.reservation
    if (!row || !receipt) throw new Error('Sandbox reservation not found')
    if (receipt.settledAt && !(receipt.completionUncertain && consumedSeconds !== undefined)) return receipt.consumedSeconds
    // A lost worker response is not proof that execution stopped. Charge at
    // most its prepaid hard timeout, rather than freeing live compute capacity.
    const consumed = await refundSandboxSecondsInTransaction(db, orgId, receipt, consumedSeconds ?? receipt.seconds)
    await db.update(sandboxInstances).set({ status: 'destroyed', destroyedAt: new Date(), updatedAt: new Date(), metadata: { ...(row.metadata ?? {}), reservation: { ...receipt, settledAt: Date.now(), consumedSeconds: consumed, completionUncertain: consumedSeconds === undefined } } }).where(eq(sandboxInstances.id, id))
    return consumed
  })
}

/** Reserve immediately before execution, after approval and setup decisions. */
export async function withPrepaidCodeSandbox<T>(runtime: Runtime, identity: { orgId: string; workspaceId?: string | null; endUserId?: string | null }, timeoutMs: number, execute: (boundedTimeoutMs: number, lease?: SandboxExecutionLease) => Promise<{ value: T; completed: boolean; durationMs?: number; lease?: SandboxLeaseProof }>, options?: SandboxLeaseOptions): Promise<T> {
  if (!isBillingEnforced(runtime.config)) {
    // Self-hosted execution remains unlimited and needs no prepaid ledger.
    const startedAt = Date.now()
    const result = await execute(timeoutMs)
    const duration = typeof result.durationMs === 'number' && Number.isFinite(result.durationMs) ? result.durationMs : Date.now() - startedAt
    const seconds = Math.ceil(Math.max(0, duration) / 1000)
    if (seconds) await incrementUsage(runtime.db, identity.orgId, 'sandboxSeconds', seconds).catch(() => undefined)
    return result.value
  }
  const receipt = await reserveCodeSandboxTime(runtime, identity, timeoutMs, options)
  let consumedSeconds: number | undefined
  const consumeStopProof = (proof: void | SandboxLeaseProof) => {
    if (!receipt.lease || !proof) return
    const stoppedAt = proof.stoppedAt
    if (proof.id === receipt.lease.id && proof.expiresAt === receipt.lease.expiresAt && Number.isSafeInteger(stoppedAt) && stoppedAt! >= receipt.lease.reservedAt) consumedSeconds = Math.ceil((stoppedAt! - receipt.lease.reservedAt) / 1000)
  }
  const confirmStop = async () => {
    if (receipt.lease && options?.stop) {
      try { consumeStopProof(await options.stop(receipt.lease)) } catch { /* retain prepaid capacity until stop is confirmed */ }
    }
  }
  try {
    const result = await execute(Math.min(timeoutMs, receipt.lease ? Math.max(1, receipt.lease.expiresAt - Date.now()) : receipt.reservation.seconds * 1000), receipt.lease)
    if (receipt.lease) {
      consumeStopProof(result.lease)
      if (consumedSeconds === undefined && !receipt.lease.persistent) await confirmStop()
    } else if (result.completed && typeof result.durationMs === 'number' && Number.isFinite(result.durationMs) && result.durationMs >= 0) consumedSeconds = Math.ceil(result.durationMs / 1000)
    return result.value
  } catch (error) {
    await confirmStop()
    throw error
  } finally {
    // Persistent contexts consume their prepaid wall lifetime, including idle
    // time. A completed cell, timeout, or lost stop reply cannot refund a live
    // container. Its exact receipt/deadline remains reusable, never sliding.
    // Await settlement in both runtimes. Retry the same durable receipt if the
    // first response was lost; duplicate commits cannot refund twice.
    if (!receipt.lease || consumedSeconds !== undefined) try { await settleCodeSandboxTime(runtime, receipt.id, identity.orgId, consumedSeconds) } catch (error) {
      try { await settleCodeSandboxTime(runtime, receipt.id, identity.orgId, consumedSeconds) } catch {
        console.error('[Usage] Sandbox settlement pending; prepaid capacity is retained', error instanceof Error ? error.name : 'Error')
      }
    }
  }
}
