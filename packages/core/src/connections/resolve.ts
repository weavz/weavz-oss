import { connections } from '../db/schema'
import { eq, and, isNull } from 'drizzle-orm'
import { decryptObject, encryptObject, type EncryptedObject } from '../crypto/encryption'
import { refreshOAuth2Token, OAuth2RefreshError } from './oauth2'
import { withLock } from '../kv/dedup'
import { ConnectionType, isOAuth2TokenExpired, type BaseOAuth2ConnectionValue, type OAuth2ConnectionValue } from '../types/connection'
import type { Database } from '../db/client'
import type { CacheProvider } from '../providers/types'

// ============================================================================
// TYPES
// ============================================================================

export interface ResolveConnectionParams {
  integrationName: string
  externalId?: string | null
  orgId: string
  workspaceId?: string | null
  endUserId?: string | null
  authMethodKey?: string | null
}

export interface ResolveConnectionOptions {
  /** Cache provider for distributed locking during OAuth2 token refresh. */
  cache?: CacheProvider
  /** Optional observer called when this process performs an OAuth2 refresh. */
  onOAuthRefresh?: (event: {
    orgId: string
    integrationName: string
    connectionId: string
    oauthAppId: string | null
    startedAt: number
    error?: unknown
  }) => void
}

export interface DecryptedConnection {
  id: string
  orgId: string
  workspaceId: string | null
  endUserId: string | null
  oauthAppId: string | null
  scope: string
  externalId: string
  displayName: string
  integrationName: string
  authMethodKey: string | null
  type: string
  status: string
  createdAt: Date
  updatedAt: Date
  value: Record<string, unknown>
}

export function workspaceIntegrationUserConnectionExternalId(params: {
  endUserId: string
  workspaceIntegrationId: string
}): string {
  return `eu:${params.endUserId}:wi:${params.workspaceIntegrationId}`
}

// ============================================================================
// OAUTH2 AUTO-REFRESH
// ============================================================================

const OAUTH2_TYPES: string[] = [
  ConnectionType.OAUTH2,
  ConnectionType.CLOUD_OAUTH2,
  ConnectionType.PLATFORM_OAUTH2,
]

const LOCK_TTL_S = 60

/**
 * Check if a resolved connection has an expired OAuth2 token and refresh it.
 * Uses distributed locking (when cache is provided) to prevent concurrent refresh storms.
 * Re-reads from DB before refreshing to handle cases where another process already refreshed.
 */
async function refreshOAuth2IfNeeded(
  conn: DecryptedConnection,
  db: Database,
  encryptionKey: string,
  options?: ResolveConnectionOptions,
): Promise<DecryptedConnection> {
  if (!OAUTH2_TYPES.includes(conn.type)) return conn

  const value = conn.value as unknown as BaseOAuth2ConnectionValue
  if (!isOAuth2TokenExpired(value)) return conn

  const doRefresh = async (): Promise<DecryptedConnection> => {
    // Re-read from DB — another process may have already refreshed.
    // Scope by both id AND orgId for defense-in-depth tenant isolation.
    const [freshRow] = await db.select().from(connections)
      .where(and(eq(connections.id, conn.id), eq(connections.orgId, conn.orgId))).limit(1)
    if (!freshRow) return conn

    const freshValue = await decryptObject(freshRow.value as EncryptedObject, encryptionKey)
    if (!isOAuth2TokenExpired(freshValue as unknown as BaseOAuth2ConnectionValue)) {
      return { ...conn, value: freshValue as Record<string, unknown> }
    }

    // Use freshRow.orgId (from DB re-read) for defense-in-depth tenant isolation
    const refreshStartedAt = Date.now()
    let newValue: OAuth2ConnectionValue
    try {
      newValue = await refreshOAuth2Token(
        freshValue as unknown as OAuth2ConnectionValue,
        db, encryptionKey, freshRow.orgId, freshRow.integrationName, freshRow.oauthAppId || undefined,
      )
      options?.onOAuthRefresh?.({
        orgId: freshRow.orgId,
        integrationName: freshRow.integrationName,
        connectionId: freshRow.id,
        oauthAppId: freshRow.oauthAppId,
        startedAt: refreshStartedAt,
      })
    } catch (error) {
      options?.onOAuthRefresh?.({
        orgId: freshRow.orgId,
        integrationName: freshRow.integrationName,
        connectionId: freshRow.id,
        oauthAppId: freshRow.oauthAppId,
        startedAt: refreshStartedAt,
        error,
      })
      throw error
    }
    const encrypted = await encryptObject(newValue, encryptionKey)
    await db.update(connections)
      .set({ value: encrypted, status: 'ACTIVE', updatedAt: new Date() })
      .where(and(eq(connections.id, conn.id), eq(connections.orgId, conn.orgId)))

    return { ...conn, value: newValue as unknown as Record<string, unknown>, status: 'ACTIVE' }
  }

  try {
    if (options?.cache) {
      return await withLock(options.cache, `oauth2:refresh:${conn.orgId}:${conn.id}`, LOCK_TTL_S, doRefresh)
    }
    return await doRefresh()
  } catch (error) {
    // Lock contention — another process is actively refreshing this token.
    // Re-read from DB: the lock holder may have already persisted a fresh token.
    // If still stale, the 15-min refresh threshold means the token likely still has
    // real validity with the OAuth provider, so the action can proceed.
    // Log refresh errors (sanitized) for observability
    if (error instanceof Error && error.message.startsWith('Failed to acquire lock:')) {
      const [freshRow] = await db.select().from(connections)
        .where(and(eq(connections.id, conn.id), eq(connections.orgId, conn.orgId))).limit(1)
      if (freshRow) {
        const freshValue = await decryptObject(freshRow.value as EncryptedObject, encryptionKey)
        return { ...conn, value: freshValue as Record<string, unknown> }
      }
      return conn
    }

    if (error instanceof OAuth2RefreshError && error.isPermanent) {
      await db.update(connections)
        .set({ status: 'ERROR', updatedAt: new Date() })
        .where(and(eq(connections.id, conn.id), eq(connections.orgId, conn.orgId)))
      throw new Error(`OAuth2 token expired for ${conn.integrationName}. Please re-authenticate.`)
    }
    // Non-permanent error: log (sanitized) and return existing token
    const errMsg = error instanceof Error ? error.message.replace(/[a-zA-Z0-9_-]{20,}/g, '[redacted]') : 'unknown'
    console.error(`[OAuth2] Token refresh failed for ${conn.integrationName}: ${errMsg}`)
    return conn
  }
}

// ============================================================================
// PUBLIC API — Connection Resolution with Auto-Refresh
// ============================================================================

/**
 * Resolve a connection using cascading resolution:
 *   externalId direct → user → workspace → org
 *
 * Automatically refreshes expired OAuth2 tokens before returning.
 */
export async function resolveConnection(
  db: Database,
  encryptionKey: string,
  params: ResolveConnectionParams,
  options?: ResolveConnectionOptions,
): Promise<DecryptedConnection> {
  const conn = await resolveConnectionRaw(db, encryptionKey, params)
  return refreshOAuth2IfNeeded(conn, db, encryptionKey, options)
}

/**
 * Resolve connection based on workspace integration strategy.
 * Used by both REST action execute and MCP protocol handler.
 *
 * Automatically refreshes expired OAuth2 tokens before returning.
 */
export async function resolveWorkspaceIntegrationConnection(
  db: Database,
  encryptionKey: string,
  pi: { connectionStrategy: string; connectionId: string | null; integrationName: string; authMethodKey?: string | null },
  params: {
    orgId: string
    workspaceId?: string | null
    endUserId?: string | null
    connectionExternalId?: string | null
    workspaceIntegrationId?: string | null
  },
  options?: ResolveConnectionOptions,
): Promise<DecryptedConnection> {
  const conn = await resolveWorkspaceIntegrationConnectionRaw(db, encryptionKey, pi, params)
  return refreshOAuth2IfNeeded(conn, db, encryptionKey, options)
}

// ============================================================================
// RAW RESOLUTION (no refresh) — internal only
// ============================================================================

async function resolveConnectionRaw(
  db: Database,
  encryptionKey: string,
  params: ResolveConnectionParams,
): Promise<DecryptedConnection> {
  const { integrationName, externalId, orgId, workspaceId, endUserId, authMethodKey } = params

  // Direct externalId lookup
  if (externalId) {
    const conn = await findConnection(db, encryptionKey, { orgId, integrationName, externalId, authMethodKey })
    if (conn) {
      if (workspaceId) {
        if (conn.workspaceId && conn.workspaceId !== workspaceId) {
          throw new Error('CONNECTION_SCOPE_MISMATCH')
        }
      } else if (conn.workspaceId) {
        throw new Error('CONNECTION_SCOPE_MISMATCH')
      }
      if (!endUserId && conn.endUserId) {
        throw new Error('CONNECTION_SCOPE_MISMATCH')
      }
      if (endUserId && conn.endUserId && conn.endUserId !== endUserId) {
        throw new Error('CONNECTION_SCOPE_MISMATCH')
      }
      return conn
    }
    throw new Error(`No ${integrationName} connection with externalId '${externalId}' found`)
  }

  // Cascading resolution: endUser → workspace → org
  if (endUserId) {
    const userConn = await findConnection(db, encryptionKey, { orgId, endUserId, integrationName, authMethodKey })
    if (userConn) return userConn
  }

  if (workspaceId) {
    const workspaceConn = await findConnection(db, encryptionKey, {
      orgId, workspaceId, integrationName,
      authMethodKey,
    })
    if (workspaceConn) return workspaceConn
  }

  const orgConn = await findConnection(db, encryptionKey, { orgId, integrationName, authMethodKey })
  if (orgConn) return orgConn

  throw new Error(`No ${integrationName} connection found`)
}

async function resolveWorkspaceIntegrationConnectionRaw(
  db: Database,
  encryptionKey: string,
  pi: { connectionStrategy: string; connectionId: string | null; integrationName: string; authMethodKey?: string | null },
  params: {
    orgId: string
    workspaceId?: string | null
    endUserId?: string | null
    connectionExternalId?: string | null
    workspaceIntegrationId?: string | null
  },
): Promise<DecryptedConnection> {
  // 1. Explicit externalId override always wins (REST escape hatch)
  if (params.connectionExternalId) {
    return resolveConnectionRaw(db, encryptionKey, {
      integrationName: pi.integrationName,
      externalId: params.connectionExternalId,
      orgId: params.orgId,
      workspaceId: params.workspaceId,
      endUserId: params.endUserId,
      authMethodKey: pi.authMethodKey,
    })
  }

  // 2. Strategy-based resolution
  switch (pi.connectionStrategy) {
    case 'fixed':
      if (!pi.connectionId) throw new Error('CONNECTION_REMOVED')
      return getConnectionByIdScoped(db, encryptionKey, {
        connectionId: pi.connectionId,
        orgId: params.orgId,
        integrationName: pi.integrationName,
        workspaceId: params.workspaceId,
        endUserId: params.endUserId,
        authMethodKey: pi.authMethodKey,
      })

    case 'per_user':
      if (!params.endUserId) throw new Error('USER_AUTH_REQUIRED')
      if (params.workspaceIntegrationId) {
        const aliasScopedConn = await findConnection(db, encryptionKey, {
          orgId: params.orgId,
          workspaceId: params.workspaceId,
          endUserId: params.endUserId,
          integrationName: pi.integrationName,
          authMethodKey: pi.authMethodKey,
          externalId: workspaceIntegrationUserConnectionExternalId({
            endUserId: params.endUserId,
            workspaceIntegrationId: params.workspaceIntegrationId,
          }),
        })
        if (aliasScopedConn) return aliasScopedConn
      }
      return findUserConnection(db, encryptionKey, {
        endUserId: params.endUserId,
        orgId: params.orgId,
        integrationName: pi.integrationName,
        authMethodKey: pi.authMethodKey,
      })

    case 'per_user_with_fallback': {
      if (params.endUserId) {
        if (params.workspaceIntegrationId) {
          const aliasScopedConn = await findConnection(db, encryptionKey, {
            orgId: params.orgId,
            workspaceId: params.workspaceId,
            endUserId: params.endUserId,
            integrationName: pi.integrationName,
            authMethodKey: pi.authMethodKey,
            externalId: workspaceIntegrationUserConnectionExternalId({
              endUserId: params.endUserId,
              workspaceIntegrationId: params.workspaceIntegrationId,
            }),
          })
          if (aliasScopedConn) return aliasScopedConn
        }
        const userConn = await findConnection(db, encryptionKey, {
          orgId: params.orgId,
          endUserId: params.endUserId,
          integrationName: pi.integrationName,
          authMethodKey: pi.authMethodKey,
        })
        if (userConn) return userConn
      }
      if (!pi.connectionId) throw new Error('CONNECTION_REQUIRED')
      return getConnectionByIdScoped(db, encryptionKey, {
        connectionId: pi.connectionId,
        orgId: params.orgId,
        integrationName: pi.integrationName,
        workspaceId: params.workspaceId,
        endUserId: params.endUserId,
        authMethodKey: pi.authMethodKey,
      })
    }

    default:
      throw new Error(`Unknown connection strategy: ${pi.connectionStrategy}`)
  }
}

// ============================================================================
// HELPERS
// ============================================================================

async function findUserConnection(
  db: Database,
  encryptionKey: string,
  params: { endUserId: string; orgId: string; integrationName: string; authMethodKey?: string | null }
): Promise<DecryptedConnection> {
  const conn = await findConnection(db, encryptionKey, {
    orgId: params.orgId,
    endUserId: params.endUserId,
    integrationName: params.integrationName,
    authMethodKey: params.authMethodKey,
  })
  if (!conn) {
    throw new Error(`USER_CONNECTION_REQUIRED`)
  }
  return conn
}

export async function getConnectionById(
  db: Database,
  encryptionKey: string,
  connectionId: string
): Promise<DecryptedConnection> {
  const [conn] = await db
    .select()
    .from(connections)
    .where(eq(connections.id, connectionId))
    .limit(1)

  if (!conn) throw new Error(`Connection ${connectionId} not found`)

  return {
    ...conn,
    value: await decryptObject(conn.value as EncryptedObject, encryptionKey),
  }
}

interface ScopedConnectionLookup {
  connectionId: string
  orgId: string
  integrationName: string
  workspaceId?: string | null
  endUserId?: string | null
  authMethodKey?: string | null
}

async function getConnectionByIdScoped(
  db: Database,
  encryptionKey: string,
  params: ScopedConnectionLookup
): Promise<DecryptedConnection> {
  const [conn] = await db
    .select()
    .from(connections)
    .where(and(
      eq(connections.id, params.connectionId),
      eq(connections.orgId, params.orgId),
      eq(connections.integrationName, params.integrationName),
    ))
    .limit(1)

  if (!conn) throw new Error(`Connection ${params.connectionId} not found`)

  if (params.workspaceId) {
    if (conn.workspaceId && conn.workspaceId !== params.workspaceId) {
      throw new Error('CONNECTION_SCOPE_MISMATCH')
    }
  } else if (conn.workspaceId) {
    throw new Error('CONNECTION_SCOPE_MISMATCH')
  }

  if (!params.endUserId && conn.endUserId) {
    throw new Error('CONNECTION_SCOPE_MISMATCH')
  }
  if (params.endUserId && conn.endUserId && conn.endUserId !== params.endUserId) {
    throw new Error('CONNECTION_SCOPE_MISMATCH')
  }
  if (params.authMethodKey && conn.authMethodKey !== params.authMethodKey) {
    throw new Error('CONNECTION_AUTH_METHOD_MISMATCH')
  }

  return {
    ...conn,
    value: await decryptObject(conn.value as EncryptedObject, encryptionKey),
  }
}

interface FindConnectionParams {
  orgId: string
  workspaceId?: string | null
  endUserId?: string | null
  integrationName: string
  externalId?: string | null
  authMethodKey?: string | null
}

export async function findConnection(
  db: Database,
  encryptionKey: string,
  params: FindConnectionParams
): Promise<DecryptedConnection | null> {
  const conditions = [
    eq(connections.orgId, params.orgId),
    eq(connections.integrationName, params.integrationName),
  ]

  if (params.authMethodKey) {
    conditions.push(eq(connections.authMethodKey, params.authMethodKey))
  }

  if (params.externalId) {
    conditions.push(eq(connections.externalId, params.externalId))
  } else if (params.endUserId) {
    conditions.push(eq(connections.endUserId, params.endUserId))
  } else if (params.workspaceId) {
    conditions.push(eq(connections.workspaceId, params.workspaceId))
    conditions.push(isNull(connections.endUserId))
  } else {
    conditions.push(isNull(connections.workspaceId))
    conditions.push(isNull(connections.endUserId))
  }

  const rows = await db
    .select()
    .from(connections)
    .where(and(...conditions))
    .limit(2)

  if (rows.length > 1) {
    const authMethodKeys = new Set(rows.map(row => row.authMethodKey || ''))
    if (!params.authMethodKey && authMethodKeys.size > 1) {
      throw new Error('CONNECTION_AUTH_METHOD_REQUIRED')
    }
    throw new Error('CONNECTION_EXTERNAL_ID_REQUIRED')
  }

  const [conn] = rows
  if (!conn) return null

  return {
    ...conn,
    value: await decryptObject(conn.value as EncryptedObject, encryptionKey),
  }
}
