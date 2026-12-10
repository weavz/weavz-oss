import { and, eq, sql } from 'drizzle-orm'
import { checkStorageQuota, getOrgPlan, getPlanLimits, getUsageSummary } from '@weavz/core/billing'
import { kvEntries, workspaceIntegrations } from '@weavz/core/db'
import { resolveStoragePath, normalizeExternalIdSegment } from '@weavz/core/storage'
import {
  advancedCodeSettingsFromWorkspaceSettings,
  isPersistenceSettingsIntegration,
  normalizeWorkspaceIntegrationSettings,
  persistenceScopeLabel,
  persistenceSettingsFromWorkspaceSettings,
  type AdvancedCodeSettings,
  type PersistenceSettings,
  type WorkspaceIntegrationSettings,
} from '@weavz/core/workspace-integration-settings'
import type { Runtime } from '@weavz/core/providers'
import { createDownloadFileUrl } from '../files/execution-files'
import { enqueueBillingLimitWarning } from '../billing/limit-warnings'

export interface WorkspaceIntegrationSettingsParams {
  integrationName: string
  workspaceId?: string
  workspaceIntegrationId?: string | null
  workspaceIntegrationSettings?: unknown
}

export interface PersistenceHelperParams extends WorkspaceIntegrationSettingsParams {
  runtime: Runtime
  orgId: string
  endUserId?: string
  billingEnabled: boolean
}

export async function resolveExecutionWorkspaceIntegrationSettings(
  runtime: Runtime,
  params: WorkspaceIntegrationSettingsParams,
): Promise<WorkspaceIntegrationSettings> {
  if (params.workspaceIntegrationSettings !== undefined) {
    return normalizeWorkspaceIntegrationSettings(params.integrationName, params.workspaceIntegrationSettings)
  }

  if (!params.workspaceIntegrationId || !params.workspaceId) {
    return normalizeWorkspaceIntegrationSettings(params.integrationName, undefined)
  }

  const [workspaceIntegration] = await runtime.db
    .select({ settings: workspaceIntegrations.settings })
    .from(workspaceIntegrations)
    .where(and(
      eq(workspaceIntegrations.id, params.workspaceIntegrationId),
      eq(workspaceIntegrations.workspaceId, params.workspaceId),
      eq(workspaceIntegrations.integrationName, params.integrationName),
    ))
    .limit(1)

  return normalizeWorkspaceIntegrationSettings(params.integrationName, workspaceIntegration?.settings)
}

export function resolveAdvancedCodeSettingsFromWorkspaceSettings(settings: unknown): AdvancedCodeSettings {
  return advancedCodeSettingsFromWorkspaceSettings(settings)
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return btoa(binary)
}

export function createPersistenceHelpers(params: PersistenceHelperParams) {
  const {
    runtime,
    orgId,
    workspaceId,
    endUserId,
    integrationName,
    billingEnabled,
  } = params

  let persistenceSettingsPromise: Promise<PersistenceSettings> | null = null

  async function getPersistenceSettings(): Promise<PersistenceSettings> {
    if (!persistenceSettingsPromise) {
      persistenceSettingsPromise = resolveExecutionWorkspaceIntegrationSettings(runtime, params)
        .then(settings => isPersistenceSettingsIntegration(integrationName)
          ? persistenceSettingsFromWorkspaceSettings(settings)
          : persistenceSettingsFromWorkspaceSettings(undefined))
    }
    return persistenceSettingsPromise
  }

  async function resolveStorageScope(): Promise<{ persistenceId?: string; resolvedEndUserId?: string }> {
    const settings = await getPersistenceSettings()
    const scopeLabel = persistenceScopeLabel(settings.scope)
    if (settings.scope === 'external') {
      if (!workspaceId) throw new Error(`workspaceId is required when Persistence Scope is "${scopeLabel}"`)
      if (!settings.externalId) throw new Error(`Namespace Key is required when Persistence Scope is "${scopeLabel}"`)
      return { persistenceId: normalizeExternalIdSegment(settings.externalId) }
    }
    if (settings.scope === 'workspace') {
      if (!workspaceId) throw new Error(`workspaceId is required when Persistence Scope is "${scopeLabel}"`)
      return {}
    }
    if (settings.scope === 'end_user') {
      if (!workspaceId) throw new Error(`workspaceId is required when Persistence Scope is "${scopeLabel}"`)
      if (!endUserId) throw new Error(`endUserId is required when Persistence Scope is "${scopeLabel}"`)
      return { resolvedEndUserId: endUserId }
    }
    throw new Error(`Unsupported Persistence Scope: ${settings.scope}`)
  }

  async function resolveContextId(): Promise<string> {
    const settings = await getPersistenceSettings()
    const scopeLabel = persistenceScopeLabel(settings.scope)
    if (settings.scope === 'external') {
      if (!workspaceId) throw new Error(`workspaceId is required when Persistence Scope is "${scopeLabel}"`)
      if (!settings.externalId) throw new Error(`Namespace Key is required when Persistence Scope is "${scopeLabel}"`)
      return `ext:${workspaceId}:${normalizeExternalIdSegment(settings.externalId)}`
    }
    if (settings.scope === 'workspace') {
      if (!workspaceId) throw new Error(`workspaceId is required when Persistence Scope is "${scopeLabel}"`)
      return `workspace:${workspaceId}`
    }
    if (settings.scope === 'end_user') {
      if (!workspaceId) throw new Error(`workspaceId is required when Persistence Scope is "${scopeLabel}"`)
      if (!endUserId) throw new Error(`endUserId is required when Persistence Scope is "${scopeLabel}"`)
      return `user:${workspaceId}:${endUserId}`
    }
    throw new Error(`Unsupported Persistence Scope: ${settings.scope}`)
  }

  const __storage = {
    read: async (path: string, outputEncoding?: string) => {
      const { persistenceId, resolvedEndUserId } = await resolveStorageScope()
      const key = resolveStoragePath(orgId, workspaceId, persistenceId, path, resolvedEndUserId)
      const data = await runtime.storage.get(key)
      if (!data) return null
      if (outputEncoding === 'base64') return bytesToBase64(new Uint8Array(data))
      return new TextDecoder().decode(data)
    },
    write: async (path: string, content: string | Uint8Array, contentType?: string) => {
      if (billingEnabled) {
        const prefix = `storage/${orgId}/`
        const files = await runtime.storage.listWithSizes(prefix)
        const currentBytes = files.reduce((sum, f) => sum + f.size, 0)
        const newBytes = typeof content === 'string' ? new TextEncoder().encode(content).length : content.byteLength
        const quota = await checkStorageQuota(runtime.db, runtime.cache, orgId, currentBytes + newBytes, undefined, { billingEnabled })
        enqueueBillingLimitWarning(runtime, {
          orgId,
          metric: 'storageBytes',
          metricLabel: 'Filesystem storage',
          current: quota.current,
          limit: quota.limit,
          planName: quota.plan,
        })
        if (!quota.allowed) throw new Error(`Storage quota exceeded (${quota.plan} plan)`)
      }
      const { persistenceId, resolvedEndUserId } = await resolveStorageScope()
      const key = resolveStoragePath(orgId, workspaceId, persistenceId, path, resolvedEndUserId)
      await runtime.storage.put(key, content, contentType)
    },
    delete: async (path: string) => {
      const { persistenceId, resolvedEndUserId } = await resolveStorageScope()
      const key = resolveStoragePath(orgId, workspaceId, persistenceId, path, resolvedEndUserId)
      await runtime.storage.delete(key)
    },
    list: async (prefix: string) => {
      const { persistenceId, resolvedEndUserId } = await resolveStorageScope()
      const fullPrefix = resolveStoragePath(orgId, workspaceId, persistenceId, prefix, resolvedEndUserId)
      const keys = await runtime.storage.list(fullPrefix)
      const basePrefix = resolveStoragePath(orgId, workspaceId, persistenceId, '', resolvedEndUserId)
      return keys.map(k => k.startsWith(basePrefix) ? k.slice(basePrefix.length) : k)
    },
    getDownloadUrl: async (path: string, expiresIn?: number) => {
      const { persistenceId, resolvedEndUserId } = await resolveStorageScope()
      const key = resolveStoragePath(orgId, workspaceId, persistenceId, path, resolvedEndUserId)
      const ttl = Math.max(60, Math.min(3600, Number.isFinite(expiresIn) ? Math.floor(expiresIn as number) : 3600))
      return createDownloadFileUrl(runtime, key, workspaceId, ttl)
    },
  }

  const __kvStore = {
    get: async (key: string) => {
      const contextId = await resolveContextId()
      const [entry] = await runtime.db
        .select()
        .from(kvEntries)
        .where(and(eq(kvEntries.orgId, orgId), eq(kvEntries.contextId, contextId), eq(kvEntries.key, key)))
        .limit(1)
      return entry?.value
    },
    put: async (key: string, value: unknown) => {
      const contextId = await resolveContextId()
      if (billingEnabled) {
        const plan = await getOrgPlan(runtime.db, runtime.cache, orgId)
        const limits = getPlanLimits(plan)
        if (limits.kvEntries !== Infinity) {
          const usage = await getUsageSummary(runtime.db, orgId)
          const effectiveLimit = limits.kvEntries + usage.extraKvEntries
          const [stats] = await runtime.db
            .select({
              total: sql<number>`count(*)::int`,
              existing: sql<number>`(count(*) filter (where ${kvEntries.contextId} = ${contextId} and ${kvEntries.key} = ${key}))::int`,
            })
            .from(kvEntries)
            .where(eq(kvEntries.orgId, orgId))
          const projectedEntries = (stats?.total ?? 0) + ((stats?.existing ?? 0) > 0 ? 0 : 1)
          const result = await runtime.db.execute(sql`
            INSERT INTO kv_entries (id, org_id, context_id, key, value)
            SELECT gen_random_uuid(), ${orgId}, ${contextId}, ${key}, ${JSON.stringify(value)}::jsonb
            WHERE (
              EXISTS (SELECT 1 FROM kv_entries WHERE org_id = ${orgId} AND context_id = ${contextId} AND key = ${key})
              OR (SELECT count(*)::int FROM kv_entries WHERE org_id = ${orgId}) < ${effectiveLimit}
            )
            ON CONFLICT (org_id, context_id, key)
            DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()
            RETURNING id
          `)
          enqueueBillingLimitWarning(runtime, {
            orgId,
            metric: 'kvEntries',
            metricLabel: 'KV entries',
            current: projectedEntries,
            limit: effectiveLimit,
            planName: plan,
          })
          const rows = Array.isArray(result) ? result : result.rows
          if (rows.length === 0) {
            throw new Error(`KV store quota exceeded (${plan} plan)`)
          }
          return
        }
      }
      await runtime.db
        .insert(kvEntries)
        .values({ orgId, contextId, key, value })
        .onConflictDoUpdate({
          target: [kvEntries.orgId, kvEntries.contextId, kvEntries.key],
          set: { value, updatedAt: new Date() },
        })
    },
    delete: async (key: string) => {
      const contextId = await resolveContextId()
      await runtime.db
        .delete(kvEntries)
        .where(and(eq(kvEntries.orgId, orgId), eq(kvEntries.contextId, contextId), eq(kvEntries.key, key)))
    },
  }

  return { __storage, __kvStore }
}
