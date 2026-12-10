import { sandboxInstances, type Database } from '@weavz/core/db'
import type { Runtime } from '@weavz/core/providers'
import { and, eq, lt, sql } from 'drizzle-orm'
import { createAdvancedSandboxClient, createCodeModeSandboxClient } from './clients'

const PERSISTENT_SANDBOX_IDLE_MS = 24 * 3600_000
const EPHEMERAL_SANDBOX_LEDGER_MS = 60 * 60_000
const DESTROYED_LEDGER_RETENTION_MS = 7 * 24 * 3600_000
const MAX_CLEANUP_BATCH = 50
const MAX_CLEANUP_ATTEMPTS = 3

export interface TrackSandboxInstanceParams {
  orgId: string
  workspaceId?: string
  endUserId?: string
  sandboxId: string
  runtime: string
  persistent: boolean
  storagePrefix?: string
}

export async function trackSandboxInstance(
  db: Database,
  params: TrackSandboxInstanceParams,
  now = new Date(),
): Promise<void> {
  const expiresAt = new Date(now.getTime() + (params.persistent ? PERSISTENT_SANDBOX_IDLE_MS : EPHEMERAL_SANDBOX_LEDGER_MS))

  await db.insert(sandboxInstances).values({
    orgId: params.orgId,
    workspaceId: params.workspaceId || null,
    endUserId: params.endUserId || null,
    sandboxId: params.sandboxId,
    runtime: params.runtime,
    persistent: params.persistent,
    storagePrefix: params.storagePrefix || null,
    status: 'active',
    cleanupAttempts: 0,
    destroyError: null,
    lastUsedAt: now,
    expiresAt,
    destroyedAt: null,
    updatedAt: now,
  }).onConflictDoUpdate({
    target: sandboxInstances.sandboxId,
    set: {
      orgId: params.orgId,
      workspaceId: params.workspaceId || null,
      endUserId: params.endUserId || null,
      runtime: params.runtime,
      persistent: params.persistent,
      storagePrefix: params.storagePrefix || null,
      status: 'active',
      cleanupAttempts: 0,
      destroyError: null,
      lastUsedAt: now,
      expiresAt,
      destroyedAt: null,
      updatedAt: now,
    },
  })
}

export async function markSandboxDestroyed(
  db: Database,
  sandboxId: string,
  now = new Date(),
): Promise<void> {
  await db.update(sandboxInstances)
    .set({
      status: 'destroyed',
      destroyedAt: now,
      destroyError: null,
      updatedAt: now,
    })
    .where(eq(sandboxInstances.sandboxId, sandboxId))
}

export interface SandboxCleanupResult {
  checked: number
  destroyed: number
  failed: number
  purgedLedgerRows: number
}

export async function cleanupExpiredSandboxInstances(
  runtime: Runtime,
  options: { now?: Date; batchSize?: number } = {},
): Promise<SandboxCleanupResult> {
  const now = options.now || new Date()
  const batchSize = Math.min(Math.max(options.batchSize || MAX_CLEANUP_BATCH, 1), MAX_CLEANUP_BATCH)
  const result: SandboxCleanupResult = { checked: 0, destroyed: 0, failed: 0, purgedLedgerRows: 0 }

  const advancedClient = createAdvancedSandboxClient(runtime.config)
  const codeModeClient = createCodeModeSandboxClient(runtime.config)
  if (!advancedClient && !codeModeClient) return result

  const expired = await runtime.db
    .select()
    .from(sandboxInstances)
    .where(and(
      eq(sandboxInstances.status, 'active'),
      lt(sandboxInstances.expiresAt, now),
      lt(sandboxInstances.cleanupAttempts, MAX_CLEANUP_ATTEMPTS),
    ))
    .limit(batchSize)

  result.checked = expired.length
  for (const instance of expired) {
    try {
      const client = instance.runtime === 'mcp-code' ? codeModeClient : advancedClient
      if (!client) throw new Error(`Sandbox worker not configured for runtime ${instance.runtime}`)
      await client.destroySandbox(instance.sandboxId)
      await markSandboxDestroyed(runtime.db, instance.sandboxId, now)
      result.destroyed += 1
    } catch (error) {
      result.failed += 1
      await runtime.db.update(sandboxInstances)
        .set({
          cleanupAttempts: sql`${sandboxInstances.cleanupAttempts} + 1`,
          destroyError: error instanceof Error ? error.message : String(error),
          updatedAt: now,
        })
        .where(eq(sandboxInstances.id, instance.id))
    }
  }

  const purgeCutoff = new Date(now.getTime() - DESTROYED_LEDGER_RETENTION_MS)
  const purged = await runtime.db.delete(sandboxInstances)
    .where(and(
      eq(sandboxInstances.status, 'destroyed'),
      lt(sandboxInstances.destroyedAt, purgeCutoff),
    ))
    .returning({ id: sandboxInstances.id })
  result.purgedLedgerRows = purged.length

  return result
}
