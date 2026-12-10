import { getConnectionWithRefresh, resolveWorkspaceIntegrationConnection, type DecryptedConnection } from '@weavz/core/connections'
import { workspaceIntegrations, workspaces, type Database } from '@weavz/core/db'
import type { CacheProvider, Runtime } from '@weavz/core/providers'
import type { ObservabilityContext } from '@weavz/core/observability'
import { and, eq } from 'drizzle-orm'
import {
  observedConnectionOptions,
  recordConnectionResolution,
  resolveConnectionObserved,
} from '@api/lib/observability/connections'

interface TriggerConnectionObservability {
  runtime?: Runtime
  observability?: ObservabilityContext
}

/**
 * Resolve a connection for a trigger source using its connectionResolve config.
 * Returns the decrypted value (auth object) — used when running triggers locally.
 */
export async function resolveConnectionForTrigger(
  db: Database,
  cache: CacheProvider,
  encryptionKey: string,
  connectionResolve: Record<string, unknown> | null,
  options?: TriggerConnectionObservability,
): Promise<unknown | null> {
  const connection = await resolveScopedConnectionForTrigger(db, cache, encryptionKey, connectionResolve, options)
  return connection?.value ?? null
}

/**
 * Resolve the full DecryptedConnection for a trigger source.
 * Returns the full connection object (id + value) — needed for shard execution
 * where scopeAuthForAction requires the connection id for token refresh callbacks.
 */
export async function resolveFullConnectionForTrigger(
  db: Database,
  cache: CacheProvider,
  encryptionKey: string,
  connectionResolve: Record<string, unknown> | null,
  options?: TriggerConnectionObservability,
): Promise<DecryptedConnection | null> {
  return resolveScopedConnectionForTrigger(db, cache, encryptionKey, connectionResolve, options)
}

async function resolveScopedConnectionForTrigger(
  db: Database,
  cache: CacheProvider,
  encryptionKey: string,
  connectionResolve: Record<string, unknown> | null,
  options?: TriggerConnectionObservability,
): Promise<DecryptedConnection | null> {
  if (!connectionResolve) return null

  const orgId = connectionResolve.orgId as string
  const externalId = connectionResolve.externalId as string
  const authMethodKey = typeof connectionResolve.authMethodKey === 'string' ? connectionResolve.authMethodKey : null
  const integrationName = typeof connectionResolve.integrationName === 'string' ? connectionResolve.integrationName : undefined
  const workspaceId = typeof connectionResolve.workspaceId === 'string' ? connectionResolve.workspaceId : null
  const endUserId = typeof connectionResolve.endUserId === 'string' ? connectionResolve.endUserId : null
  const workspaceIntegrationId = typeof connectionResolve.workspaceIntegrationId === 'string' ? connectionResolve.workspaceIntegrationId : null

  if (!orgId) return null

  if (workspaceIntegrationId) {
    const conditions = [eq(workspaceIntegrations.id, workspaceIntegrationId)]
    if (workspaceId) conditions.push(eq(workspaceIntegrations.workspaceId, workspaceId))

    const [workspaceIntegration] = await db.select().from(workspaceIntegrations)
      .where(and(...conditions))
      .limit(1)

    if (!workspaceIntegration) {
      console.warn(`Workspace integration not found for trigger connection resolution: ${workspaceIntegrationId}`)
      return null
    }

    const [workspace] = await db.select({ id: workspaces.id }).from(workspaces)
      .where(and(eq(workspaces.id, workspaceIntegration.workspaceId), eq(workspaces.orgId, orgId)))
      .limit(1)

    if (!workspace) {
      console.warn(`Workspace integration org mismatch for trigger connection resolution: ${workspaceIntegrationId}`)
      return null
    }

    const resolve = () => resolveWorkspaceIntegrationConnection(db, encryptionKey, workspaceIntegration, {
        orgId,
        workspaceId: workspaceIntegration.workspaceId,
        endUserId,
        connectionExternalId: externalId || null,
        workspaceIntegrationId: workspaceIntegration.id,
      }, options?.runtime
        ? observedConnectionOptions(options.runtime, options.observability)
        : { cache })

    if (options?.runtime) {
      return recordConnectionResolution(options.runtime, options.observability, undefined, {
        mode: 'trigger',
        integrationName: workspaceIntegration.integrationName,
        connectionStrategy: workspaceIntegration.connectionStrategy,
        orgId,
        workspaceId: workspaceIntegration.workspaceId,
        endUserId,
        externalIdProvided: Boolean(externalId),
      }, resolve)
    }
    return resolve()
  }

  if (!externalId) return null

  if (options?.runtime && integrationName) {
    try {
	      return await resolveConnectionObserved(options.runtime, {
	        integrationName,
	        externalId,
	        orgId,
	        workspaceId,
	        endUserId,
	        authMethodKey,
	      }, options.observability)
    } catch (error) {
      console.warn(`Connection not found: ${externalId}`)
      return null
    }
  }

  const connection = await getScopedConnectionForTrigger(db, cache, encryptionKey, connectionResolve, orgId, externalId, integrationName, authMethodKey)
  if (!connection) {
    console.warn(`Connection not found: ${externalId}`)
    return null
  }

  return {
    id: connection.id,
    orgId: connection.orgId,
    workspaceId: connection.workspaceId,
    endUserId: connection.endUserId,
    oauthAppId: connection.oauthAppId,
    scope: connection.scope,
    externalId: connection.externalId,
    displayName: connection.displayName,
    integrationName: connection.integrationName,
    authMethodKey: connection.authMethodKey,
    type: connection.type,
    status: connection.status,
    createdAt: connection.createdAt,
    updatedAt: connection.updatedAt,
    value: connection.value as Record<string, unknown>,
  }
}

/**
 * Get a connection by externalId + orgId with auto-refresh.
 */
export async function getConnectionById(
  db: Database,
  cache: CacheProvider,
  encryptionKey: string,
  orgId: string,
  connectionExternalId: string
): Promise<unknown | null> {
  const connection = await getConnectionWithRefresh(db, cache, encryptionKey, orgId, connectionExternalId)
  if (!connection) return null
  return connection.value
}

async function getScopedConnectionForTrigger(
  db: Database,
  cache: CacheProvider,
  encryptionKey: string,
  connectionResolve: Record<string, unknown>,
  orgId: string,
  externalId: string,
  integrationName?: string,
  authMethodKey?: string | null,
) {
  const connection = await getConnectionWithRefresh(db, cache, encryptionKey, orgId, externalId, integrationName, authMethodKey)
  if (!connection) return null

  const workspaceId = typeof connectionResolve.workspaceId === 'string' ? connectionResolve.workspaceId : null
  const endUserId = typeof connectionResolve.endUserId === 'string' ? connectionResolve.endUserId : null

  if (workspaceId) {
    if (connection.workspaceId && connection.workspaceId !== workspaceId) throw new Error('CONNECTION_SCOPE_MISMATCH')
  } else if (connection.workspaceId) {
    throw new Error('CONNECTION_SCOPE_MISMATCH')
  }

  if (!endUserId && connection.endUserId) throw new Error('CONNECTION_SCOPE_MISMATCH')
  if (endUserId && connection.endUserId && connection.endUserId !== endUserId) throw new Error('CONNECTION_SCOPE_MISMATCH')

  return connection
}
