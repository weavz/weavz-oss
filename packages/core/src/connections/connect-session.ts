import crypto from 'crypto'
import { connectSessions, connections, endUsers, workspaceIntegrations, workspaces, type ConnectSession } from '../db/schema'
import { eq, and, getTableColumns, lt, ne } from 'drizzle-orm'
import { encryptString } from '../crypto/encryption'
import type { Database } from '../db/client'
import { authMethodKeyForConnectionType } from '../types/connection'

const TOKEN_PREFIX = 'cst_'
const TOKEN_EXPIRY_HOURS = 4

function compatibleAliasScope(strategy: string, scope: string, endUserId: string | null | undefined) {
  if (scope === 'USER') return !!endUserId && strategy !== 'fixed'
  if (scope === 'WORKSPACE') return !endUserId && strategy !== 'per_user'
  // Existing organization-scoped sessions remain unbound, but must retain
  // compatible personal/shared intent when an alias is supplied.
  return endUserId ? strategy !== 'fixed' : strategy !== 'per_user'
}

export function generateConnectToken(): { plainToken: string; tokenHash: string } {
  const bytes = crypto.randomBytes(32)
  const plainToken = `${TOKEN_PREFIX}${bytes.toString('base64url')}`
  const tokenHash = crypto.createHash('sha256').update(plainToken).digest('hex')
  return { plainToken, tokenHash }
}

export function hashConnectToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex')
}

export async function createConnectSession(
  db: Database,
  params: {
    orgId: string
    workspaceId?: string
    workspaceIntegrationId?: string
    integrationName: string
    authMethodKey?: string
    connectionName: string
    externalId: string
    endUserId?: string
    scope?: string
    oauthAppMode?: 'weavz_managed' | 'custom'
    oauthAppId?: string
    successRedirectUri?: string
    errorRedirectUri?: string
    origin?: string
    publicUrl: string
  }
): Promise<{ session: ConnectSession; token: string; connectUrl: string }> {
  const scope = params.scope || 'ORGANIZATION'
  let workspaceIntegrationStrategy: typeof workspaceIntegrations.$inferSelect['connectionStrategy'] | null = null
  let workspaceIntegrationConnectionId: string | null = null
  let authMethodKey = params.authMethodKey
  if (params.workspaceIntegrationId) {
    if (!params.workspaceId) throw new Error('Workspace integration requires its workspace')
    const [alias] = await db.select(getTableColumns(workspaceIntegrations)).from(workspaceIntegrations)
      .innerJoin(workspaces, eq(workspaces.id, workspaceIntegrations.workspaceId))
      .where(and(eq(workspaceIntegrations.id, params.workspaceIntegrationId), eq(workspaceIntegrations.workspaceId, params.workspaceId), eq(workspaceIntegrations.integrationName, params.integrationName), eq(workspaces.orgId, params.orgId))).limit(1)
    if (!alias || !compatibleAliasScope(alias.connectionStrategy, scope, params.endUserId)
      || (alias.authMethodKey && authMethodKey && alias.authMethodKey !== authMethodKey)) throw new Error('Workspace integration does not match this connection setup')
    if (params.endUserId) {
      const [identity] = await db.select({ id: endUsers.id }).from(endUsers).where(and(eq(endUsers.id, params.endUserId), eq(endUsers.orgId, params.orgId), eq(endUsers.workspaceId, params.workspaceId))).limit(1)
      if (!identity) throw new Error('End user does not belong to this workspace')
    }
    workspaceIntegrationStrategy = alias.connectionStrategy
    workspaceIntegrationConnectionId = alias.connectionId
    authMethodKey ||= alias.authMethodKey || undefined
  }
  const { plainToken, tokenHash } = generateConnectToken()

  const expiresAt = new Date(Date.now() + TOKEN_EXPIRY_HOURS * 60 * 60 * 1000)

  const [session] = await db
    .insert(connectSessions)
    .values({
      orgId: params.orgId,
      workspaceId: params.workspaceId,
      tokenHash,
      integrationName: params.integrationName,
      workspaceIntegrationId: params.workspaceIntegrationId,
      workspaceIntegrationStrategy,
      workspaceIntegrationConnectionId,
      authMethodKey,
      connectionName: params.connectionName,
      externalId: params.externalId,
      endUserId: params.endUserId,
      scope,
      oauthAppMode: params.oauthAppMode,
      oauthAppId: params.oauthAppId,
      successRedirectUri: params.successRedirectUri,
      errorRedirectUri: params.errorRedirectUri,
      origin: params.origin,
      status: 'PENDING',
      expiresAt,
    })
    .returning()

  const connectUrl = `${params.publicUrl}/connect?token=${encodeURIComponent(plainToken)}`

  return { session, token: plainToken, connectUrl }
}

export async function getConnectSessionByToken(
  db: Database,
  token: string
): Promise<ConnectSession | null> {
  const tokenHash = hashConnectToken(token)

  const [session] = await db
    .select()
    .from(connectSessions)
    .where(eq(connectSessions.tokenHash, tokenHash))
    .limit(1)

  if (!session) return null
  if (new Date() > session.expiresAt) return null
  if (session.status === 'COMPLETED' || session.status === 'FAILED') return null

  return session
}

export async function getConnectSessionByTokenForPoll(
  db: Database,
  token: string
): Promise<ConnectSession | null> {
  const tokenHash = hashConnectToken(token)

  const [session] = await db
    .select()
    .from(connectSessions)
    .where(eq(connectSessions.tokenHash, tokenHash))
    .limit(1)

  if (!session) return null
  if (new Date() > session.expiresAt) return null

  return session
}

export async function getConnectSessionById(
  db: Database,
  sessionId: string
): Promise<ConnectSession | null> {
  const [session] = await db
    .select()
    .from(connectSessions)
    .where(eq(connectSessions.id, sessionId))
    .limit(1)

  return session || null
}

export async function getConnectSessionByOAuthState(
  db: Database,
  state: string
): Promise<ConnectSession | null> {
  const [session] = await db
    .select()
    .from(connectSessions)
    .where(eq(connectSessions.oauthState, state))
    .limit(1)

  return session || null
}

export async function updateConnectSession(
  db: Database,
  sessionId: string,
  updates: Partial<Pick<ConnectSession, 'status' | 'oauthState' | 'codeVerifier' | 'connectionId' | 'error'>>
): Promise<void> {
  await db
    .update(connectSessions)
    .set(updates)
    .where(eq(connectSessions.id, sessionId))
}

/** Call inside the same transaction as credential creation/replacement. The
 * returned fixed alias can be synced by the API without coupling core to it. */
export async function completeConnectSession(
  db: Database,
  sessionId: string,
  connectionId: string
): Promise<typeof workspaceIntegrations.$inferSelect | null> {
  const [session] = await db.select().from(connectSessions)
    .where(eq(connectSessions.id, sessionId)).limit(1).for('update')
  if (!session || !['PENDING', 'CONNECTING'].includes(session.status) || session.expiresAt <= new Date()) {
    throw new Error('Connect session is no longer available')
  }
  if (session.workspaceIntegrationStrategy && !session.workspaceIntegrationId) {
    throw new Error('Workspace integration was removed during connection setup')
  }

  let boundAlias: typeof workspaceIntegrations.$inferSelect | null = null
  if (session.workspaceIntegrationId) {
    if (!session.workspaceId) throw new Error('Workspace integration changed during connection setup')
    const [alias] = await db.select(getTableColumns(workspaceIntegrations)).from(workspaceIntegrations)
      .innerJoin(workspaces, eq(workspaces.id, workspaceIntegrations.workspaceId)).where(and(
      eq(workspaceIntegrations.id, session.workspaceIntegrationId),
      eq(workspaceIntegrations.workspaceId, session.workspaceId),
      eq(workspaceIntegrations.integrationName, session.integrationName),
      eq(workspaces.orgId, session.orgId),
    )).limit(1).for('update')
    if (!alias || !compatibleAliasScope(alias.connectionStrategy, session.scope, session.endUserId)
      || (session.workspaceIntegrationStrategy && (alias.connectionStrategy !== session.workspaceIntegrationStrategy
        || alias.connectionId !== session.workspaceIntegrationConnectionId))) {
      throw new Error('Workspace integration changed during connection setup')
    }
    const [connection] = await db.select().from(connections).where(and(eq(connections.id, connectionId), eq(connections.orgId, session.orgId))).limit(1)
    const expectedAuthMethod = session.authMethodKey || authMethodKeyForConnectionType(connection?.type)
    if (!connection || connection.workspaceId !== session.workspaceId || (connection.endUserId || null) !== (session.endUserId || null)
      || connection.scope !== (session.scope === 'USER' || session.scope === 'WORKSPACE' ? session.scope : 'ORGANIZATION')
      || connection.integrationName !== session.integrationName || connection.authMethodKey !== expectedAuthMethod || connection.externalId !== session.externalId
      || (alias.authMethodKey && alias.authMethodKey !== expectedAuthMethod)) {
      throw new Error('Connection does not match the workspace integration')
    }
    // Explicit fallback configurations are left to their existing configuration
    // flow. Hosted completion only binds a deliberately fixed shared alias.
    if (session.scope === 'WORKSPACE' && !session.endUserId && alias.connectionStrategy === 'fixed') {
      const [updated] = await db.update(workspaceIntegrations)
        .set({ connectionId, updatedAt: new Date() }).where(eq(workspaceIntegrations.id, alias.id)).returning()
      if (!updated) throw new Error('Workspace integration could not be bound')
      boundAlias = updated
    }
  }

  await db.update(connectSessions)
    .set({ status: 'COMPLETED', connectionId, error: null })
    .where(eq(connectSessions.id, sessionId))
  return boundAlias
}

export async function failConnectSession(
  db: Database,
  sessionId: string,
  error: string
): Promise<void> {
  await db
    .update(connectSessions)
    .set({ status: 'FAILED', error })
    .where(and(
      eq(connectSessions.id, sessionId),
      ne(connectSessions.status, 'COMPLETED'),
    ))
}

export async function cleanupExpiredSessions(db: Database): Promise<void> {
  const cutoff = new Date(Date.now() - 60 * 60 * 1000) // 1 hour buffer past expiry
  await db
    .delete(connectSessions)
    .where(lt(connectSessions.expiresAt, cutoff))
}
