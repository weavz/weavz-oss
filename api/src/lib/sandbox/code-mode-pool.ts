import type { McpServer } from '@weavz/core/db'
import type { ObservabilityContext } from '@weavz/core/observability'
import type { Runtime, RuntimeConfig } from '@weavz/core/providers'
import type { SandboxClient } from '@weavz/core/sandbox'
import { sql } from 'drizzle-orm'
import { outboundHeaderRecordWithObservability } from '../observability/propagation'
import { markSandboxDestroyed, trackSandboxInstance } from './instances'
import { isBillingEnforced } from '@weavz/core/billing'

const MAX_POOL_SIZE = 5
const DEFAULT_READY_TTL_SECONDS = 90
const CONNECTOR_DEFAULT_POOL_SIZE = 1
const CONNECTOR_READY_TTL_SECONDS = 90
const LEASE_TTL_SECONDS = 10 * 60
const WARMING_TTL_SECONDS = 2 * 60
const GENERATION_TTL_SECONDS = 30 * 24 * 60 * 60
const PRINCIPAL_LIST_TTL_SECONDS = 30 * 24 * 60 * 60
const POOL_KEY_PREFIX = 'mcp-code-sandbox-pool'
const SHARED_PRINCIPAL_KEY = 'shared'

export interface CodeModeSandboxLease {
  sandboxId: string
  pooled: boolean
  slot?: number
  principalKey?: string
  readyTtlSeconds?: number
}

function hashCode(str: string): number {
  let hash = 0
  for (let i = 0; i < str.length; i += 1) {
    const char = str.charCodeAt(i)
    hash = ((hash << 5) - hash) + char
    hash = hash & hash
  }
  return Math.abs(hash)
}

function sandboxIdSegment(value: string): string {
  return hashCode(value).toString(36)
}

export function codeModeExecutionPrincipal(mcpServer: Pick<McpServer, 'endUserId'>): string {
  return mcpServer.endUserId ? `end_user:${mcpServer.endUserId}` : SHARED_PRINCIPAL_KEY
}

function principalSegment(principalKey: string): string {
  return principalKey === SHARED_PRINCIPAL_KEY ? SHARED_PRINCIPAL_KEY : `p${sandboxIdSegment(principalKey)}`
}

function randomCodeModeSandboxId(mcpServer: McpServer, principalKey = codeModeExecutionPrincipal(mcpServer)): string {
  const runId = crypto.randomUUID().replace(/-/g, '').slice(0, 12)
  return `weavz-code-${sandboxIdSegment(mcpServer.id)}-${principalSegment(principalKey)}-${runId}`
}

export function createCodeModePoolSandboxId(
  mcpServerId: string,
  slot: number,
  generation = 0,
  principalKey = SHARED_PRINCIPAL_KEY,
): string {
  return generation > 0
    ? `weavz-code-${sandboxIdSegment(mcpServerId)}-${principalSegment(principalKey)}-s${slot}g${generation}`
    : `weavz-code-${sandboxIdSegment(mcpServerId)}-${principalSegment(principalKey)}-s${slot}`
}

function configuredCodeModeSandboxPoolSize(config: RuntimeConfig): number | undefined {
  if (config.mcpCodeSandboxPoolSize === undefined) return undefined
  const value = config.mcpCodeSandboxPoolSize
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.min(MAX_POOL_SIZE, Math.floor(value)))
}

function isConnectorCodeModeServer(mcpServer?: Pick<McpServer, 'settings'>): boolean {
  const settings = mcpServer?.settings as { connector?: { enabled?: boolean } } | null | undefined
  return settings?.connector?.enabled === true
}

export function codeModeSandboxPoolSize(config: RuntimeConfig, mcpServer?: Pick<McpServer, 'settings'>): number {
  // Warm pools are provider lifetime, even when no user command is running.
  // Finite hosted capacity starts only after its prepaid runtime lease exists.
  if (isBillingEnforced(config)) return 0
  const configured = configuredCodeModeSandboxPoolSize(config)
  if (configured !== undefined) return configured
  return isConnectorCodeModeServer(mcpServer) ? CONNECTOR_DEFAULT_POOL_SIZE : 0
}

export function codeModeSandboxReadyTtlSeconds(mcpServer?: Pick<McpServer, 'settings'>): number {
  return isConnectorCodeModeServer(mcpServer) ? CONNECTOR_READY_TTL_SECONDS : DEFAULT_READY_TTL_SECONDS
}

function principalListKey(mcpServerId: string): string {
  return `${POOL_KEY_PREFIX}:${mcpServerId}:principals`
}

function slotKey(mcpServerId: string, principalKey: string, slot: number, suffix: string): string {
  return `${POOL_KEY_PREFIX}:${mcpServerId}:principal:${principalKey}:slot:${slot}:${suffix}`
}

async function readPrincipalKeys(runtime: Runtime, mcpServerId: string): Promise<string[]> {
  const value = await runtime.cache.get(principalListKey(mcpServerId))
  if (!value) return [SHARED_PRINCIPAL_KEY]
  try {
    const parsed = JSON.parse(value)
    if (!Array.isArray(parsed)) return [SHARED_PRINCIPAL_KEY]
    const principals = parsed.filter((item): item is string => typeof item === 'string' && item.length > 0)
    return Array.from(new Set([SHARED_PRINCIPAL_KEY, ...principals]))
  } catch {
    return [SHARED_PRINCIPAL_KEY]
  }
}

async function rememberPrincipalKey(runtime: Runtime, mcpServerId: string, principalKey: string): Promise<void> {
  const principals = await readPrincipalKeys(runtime, mcpServerId)
  if (principals.includes(principalKey)) return
  await runtime.cache.set(
    principalListKey(mcpServerId),
    JSON.stringify([...principals, principalKey]),
    PRINCIPAL_LIST_TTL_SECONDS,
  )
}

async function currentGeneration(runtime: Runtime, mcpServerId: string, principalKey: string, slot: number): Promise<number> {
  const value = await runtime.cache.get(slotKey(mcpServerId, principalKey, slot, 'generation'))
  const parsed = value ? Number(value) : 0
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0
}

async function currentSlotSandboxId(runtime: Runtime, mcpServerId: string, principalKey: string, slot: number): Promise<string> {
  return createCodeModePoolSandboxId(mcpServerId, slot, await currentGeneration(runtime, mcpServerId, principalKey, slot), principalKey)
}

async function rotateSlotGeneration(runtime: Runtime, mcpServerId: string, principalKey: string, slot: number): Promise<void> {
  const generationKey = slotKey(mcpServerId, principalKey, slot, 'generation')
  const nextGeneration = (await currentGeneration(runtime, mcpServerId, principalKey, slot)) + 1
  await runtime.cache.set(generationKey, String(nextGeneration), GENERATION_TTL_SECONDS)
}

async function withPoolLock<T>(runtime: Runtime, mcpServerId: string, principalKey: string, fn: () => Promise<T>): Promise<T> {
  const transaction = runtime.db.transaction
  if (typeof transaction !== 'function') return fn()

  const lockKey = hashCode(`${POOL_KEY_PREFIX}:${mcpServerId}:${principalKey}`)
  return transaction.call(runtime.db, async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${lockKey})`)
    return fn()
  }) as Promise<T>
}

export async function acquireCodeModeSandboxLease(runtime: Runtime, mcpServer: McpServer): Promise<CodeModeSandboxLease> {
  const principalKey = codeModeExecutionPrincipal(mcpServer)
  const poolSize = codeModeSandboxPoolSize(runtime.config, mcpServer)
  const readyTtlSeconds = codeModeSandboxReadyTtlSeconds(mcpServer)
  if (poolSize === 0) return { sandboxId: randomCodeModeSandboxId(mcpServer, principalKey), pooled: false, principalKey }

  try {
    return await withPoolLock(runtime, mcpServer.id, principalKey, async () => {
      await rememberPrincipalKey(runtime, mcpServer.id, principalKey)
      for (let slot = 0; slot < poolSize; slot += 1) {
        const readyKey = slotKey(mcpServer.id, principalKey, slot, 'ready')
        const leaseKey = slotKey(mcpServer.id, principalKey, slot, 'lease')
        const sandboxId = await runtime.cache.get(readyKey)
        if (!sandboxId) continue

        const leased = await runtime.cache.setNx(leaseKey, sandboxId, LEASE_TTL_SECONDS)
        if (!leased) continue

        await runtime.cache.delete(readyKey)
        await runtime.cache.delete(slotKey(mcpServer.id, principalKey, slot, 'warming'))
        return { sandboxId, pooled: true, slot, principalKey, readyTtlSeconds }
      }

      return { sandboxId: randomCodeModeSandboxId(mcpServer, principalKey), pooled: false, principalKey }
    })
  } catch (error) {
    console.error(`[MCP] Failed to acquire CODE sandbox pool lease for server ${mcpServer.id}:`, error)
    return { sandboxId: randomCodeModeSandboxId(mcpServer, principalKey), pooled: false, principalKey }
  }
}

export async function releaseCodeModeSandboxLease(
  runtime: Runtime,
  mcpServerId: string,
  lease: CodeModeSandboxLease,
  destroyed: boolean,
): Promise<void> {
  if (!lease.pooled || lease.slot === undefined) return
  const principalKey = lease.principalKey || SHARED_PRINCIPAL_KEY

  await withPoolLock(runtime, mcpServerId, principalKey, async () => {
    await rememberPrincipalKey(runtime, mcpServerId, principalKey)
    const slot = lease.slot!
    const leaseKey = slotKey(mcpServerId, principalKey, slot, 'lease')
    const currentLease = await runtime.cache.get(leaseKey)
    if (currentLease && currentLease !== lease.sandboxId) return
    if (!currentLease) {
      if (destroyed) {
        await runtime.cache.delete(slotKey(mcpServerId, principalKey, slot, 'ready'))
        await rotateSlotGeneration(runtime, mcpServerId, principalKey, slot)
      }
      return
    }
    await runtime.cache.delete(leaseKey)
    await runtime.cache.delete(slotKey(mcpServerId, principalKey, slot, 'warming'))
    if (destroyed) {
      await runtime.cache.delete(slotKey(mcpServerId, principalKey, slot, 'ready'))
      await rotateSlotGeneration(runtime, mcpServerId, principalKey, slot)
      return
    }
    await runtime.cache.set(
      slotKey(mcpServerId, principalKey, slot, 'ready'),
      lease.sandboxId,
      lease.readyTtlSeconds || DEFAULT_READY_TTL_SECONDS,
    )
  })
}

export async function replenishCodeModeSandboxPool(
  sandboxClient: SandboxClient,
  runtime: Runtime,
  mcpServer: McpServer,
  observability?: ObservabilityContext,
): Promise<void> {
  const principalKey = codeModeExecutionPrincipal(mcpServer)
  const poolSize = codeModeSandboxPoolSize(runtime.config, mcpServer)
  const readyTtlSeconds = codeModeSandboxReadyTtlSeconds(mcpServer)
  if (poolSize === 0) return

  const slotsToWarm: Array<{ slot: number; sandboxId: string }> = []
  try {
    await withPoolLock(runtime, mcpServer.id, principalKey, async () => {
      await rememberPrincipalKey(runtime, mcpServer.id, principalKey)
      for (let slot = 0; slot < poolSize; slot += 1) {
        const readyKey = slotKey(mcpServer.id, principalKey, slot, 'ready')
        const leaseKey = slotKey(mcpServer.id, principalKey, slot, 'lease')
        const warmingKey = slotKey(mcpServer.id, principalKey, slot, 'warming')
        const [ready, leased, warming] = await Promise.all([
          runtime.cache.get(readyKey),
          runtime.cache.get(leaseKey),
          runtime.cache.get(warmingKey),
        ])
        if (ready || leased || warming) continue

        const sandboxId = await currentSlotSandboxId(runtime, mcpServer.id, principalKey, slot)
        const claimed = await runtime.cache.setNx(warmingKey, sandboxId, WARMING_TTL_SECONDS)
        if (claimed) slotsToWarm.push({ slot, sandboxId })
      }
    })
  } catch (error) {
    console.error(`[MCP] Failed to inspect CODE sandbox pool for server ${mcpServer.id}:`, error)
    return
  }

  const headers = outboundHeaderRecordWithObservability(undefined, observability)
  await Promise.all(slotsToWarm.map(async ({ slot, sandboxId }) => {
    try {
      await sandboxClient.warmSandbox(sandboxId, headers)
      await trackSandboxInstance(runtime.db, {
        orgId: mcpServer.orgId,
        workspaceId: mcpServer.workspaceId || undefined,
        endUserId: mcpServer.endUserId || undefined,
        sandboxId,
        runtime: 'mcp-code',
        persistent: false,
      })

      await withPoolLock(runtime, mcpServer.id, principalKey, async () => {
        const leaseKey = slotKey(mcpServer.id, principalKey, slot, 'lease')
        const warmingKey = slotKey(mcpServer.id, principalKey, slot, 'warming')
        const currentLease = await runtime.cache.get(leaseKey)
        const currentWarming = await runtime.cache.get(warmingKey)
        const currentSandboxId = await currentSlotSandboxId(runtime, mcpServer.id, principalKey, slot)
        if (!currentLease && currentWarming === sandboxId && currentSandboxId === sandboxId) {
          await runtime.cache.set(slotKey(mcpServer.id, principalKey, slot, 'ready'), sandboxId, readyTtlSeconds)
        }
        if (currentWarming === sandboxId) await runtime.cache.delete(warmingKey)
      })
    } catch (error) {
      console.error(`[MCP] Failed to warm CODE sandbox pool slot ${slot} for server ${mcpServer.id}:`, error)
      await runtime.cache.delete(slotKey(mcpServer.id, principalKey, slot, 'warming')).catch(() => {})
      await sandboxClient.destroySandbox(sandboxId, headers)
        .then(() => markSandboxDestroyed(runtime.db, sandboxId))
        .catch(() => {})
    }
  }))
}

export async function destroyCodeModeSandboxPool(
  sandboxClient: SandboxClient,
  runtime: Runtime,
  mcpServerId: string,
  observability?: ObservabilityContext,
  mcpServer?: Pick<McpServer, 'settings' | 'endUserId'>,
): Promise<void> {
  const poolSize = codeModeSandboxPoolSize(runtime.config, mcpServer)
  if (poolSize === 0) return

  const headers = outboundHeaderRecordWithObservability(undefined, observability)
  const sandboxIds: string[] = []
  const knownPrincipal = mcpServer ? codeModeExecutionPrincipal(mcpServer) : SHARED_PRINCIPAL_KEY
  const principalKeys = Array.from(new Set([
    ...await readPrincipalKeys(runtime, mcpServerId).catch(() => [SHARED_PRINCIPAL_KEY]),
    knownPrincipal,
  ]))
  for (const principalKey of principalKeys) {
    for (let slot = 0; slot < poolSize; slot += 1) {
      const generation = await currentGeneration(runtime, mcpServerId, principalKey, slot).catch(() => 0)
      for (let current = 0; current <= generation; current += 1) {
        sandboxIds.push(createCodeModePoolSandboxId(mcpServerId, slot, current, principalKey))
      }
    }
  }

  await Promise.all(Array.from(new Set(sandboxIds)).map(async (sandboxId) => {
    await sandboxClient.destroySandbox(sandboxId, headers)
      .then(() => markSandboxDestroyed(runtime.db, sandboxId))
      .catch((error) => {
        console.error(`[MCP] Failed to destroy CODE sandbox pool instance ${sandboxId}:`, error)
      })
  }))

  await Promise.all(principalKeys.map(principalKey => withPoolLock(runtime, mcpServerId, principalKey, async () => {
    for (let slot = 0; slot < poolSize; slot += 1) {
      await runtime.cache.delete(slotKey(mcpServerId, principalKey, slot, 'ready'))
      await runtime.cache.delete(slotKey(mcpServerId, principalKey, slot, 'lease'))
      await runtime.cache.delete(slotKey(mcpServerId, principalKey, slot, 'warming'))
      await runtime.cache.delete(slotKey(mcpServerId, principalKey, slot, 'generation'))
    }
  }))).catch(() => {})
  await runtime.cache.delete(principalListKey(mcpServerId)).catch(() => {})
}
