import type { Context, Next } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { apiKeys, sessions, members, mcpOAuthTokens, mcpServers } from '../db/schema'
import { and, eq, gt, isNull } from 'drizzle-orm'
import type { Runtime } from '../providers/types'
import type { Auth } from './auth'
import { recordEmailActivity } from './email-activity'

// The API and core have distinct Hono installations in the public lockfile.
// Check exceptions created by this module using its own class, not a duck-typed object.
export function isCoreAuthHttpException(error: unknown): error is HTTPException {
  return error instanceof HTTPException
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface ApiKeyPermissions {
  scope: 'org' | 'workspace'
  workspaceIds?: string[]
  approvals?: {
    decide?: boolean
  }
}

export interface AuthContext {
  orgId: string
  userId?: string
  role?: string
  authMethod: 'service_key' | 'api_key' | 'session' | 'mcp_bearer'
  permissions?: ApiKeyPermissions | null
  apiKeyId?: string
  mcpServerId?: string
  endUserId?: string | null
}

type ScopeResult = { allowed: true } | { allowed: false; error: string }

export function checkWorkspaceAccess(authContext: AuthContext | undefined, workspaceId: string | undefined): ScopeResult {
  if (!authContext || authContext.authMethod !== 'api_key') return { allowed: true }
  const perms = authContext.permissions as ApiKeyPermissions | null | undefined
  if (!perms || perms.scope === 'org') return { allowed: true }
  if (perms.scope === 'workspace') {
    if (!workspaceId) return { allowed: false, error: 'Workspace-scoped API key requires a workspaceId' }
    if (perms.workspaceIds?.includes(workspaceId)) return { allowed: true }
    return { allowed: false, error: 'API key does not have access to this workspace' }
  }
  return { allowed: true }
}

export function getAllowedWorkspaceIds(authContext: AuthContext | undefined): string[] | null {
  if (!authContext || authContext.authMethod !== 'api_key') return null
  const perms = authContext.permissions as ApiKeyPermissions | null | undefined
  if (!perms || perms.scope === 'org') return null
  if (perms.scope === 'workspace') return perms.workspaceIds ?? []
  return null
}

export function requireOrgScope(authContext: AuthContext | undefined): ScopeResult {
  if (!authContext || authContext.authMethod !== 'api_key') return { allowed: true }
  const perms = authContext.permissions as ApiKeyPermissions | null | undefined
  if (!perms || perms.scope === 'org') return { allowed: true }
  if (perms.scope === 'workspace') {
    return { allowed: false, error: 'This endpoint requires an org-wide API key. Workspace-scoped keys cannot access org administration routes.' }
  }
  return { allowed: true }
}

function serviceKeyMatches(provided: string, configured: string): boolean {
  const maxLength = Math.max(provided.length, configured.length)
  let diff = provided.length ^ configured.length
  for (let i = 0; i < maxLength; i++) {
    diff |= (provided.charCodeAt(i) || 0) ^ (configured.charCodeAt(i) || 0)
  }
  return diff === 0
}

export function isConfiguredServiceKey(provided: string, config: Runtime['config']): boolean {
  const configuredKeys = [
    config.serviceKey,
    ...(config.serviceKeys ?? []),
  ].filter((key): key is string => Boolean(key))

  return configuredKeys.some(key => serviceKeyMatches(provided, key))
}

/**
 * 4-path auth middleware:
 * 1. X-Service-Key + X-Org-ID  → service-to-service (Agentec)
 * 2. Authorization: Bearer wvz_ → API key (SaaS customers)
 * 3. Cookie (BetterAuth)        → dashboard session
 * 4. Authorization: Bearer mcp_ → MCP bearer token (route-level scope restrictions apply)
 *
 * MCP OAuth access tokens (`mcpo_`, `mcpa_`) are intentionally accepted only by the MCP
 * protocol endpoints. Customer REST APIs must use service keys, `wvz_` API keys,
 * or dashboard sessions.
 */
export function createAuthMiddleware() {
  return async (c: Context<{ Variables: { orgId: string; userId?: string; runtime: Runtime; auth?: Auth; authContext?: AuthContext } }>, next: Next) => {
    const runtime = c.get('runtime')
    const { db, config } = runtime

    // Path 1: Service key (Agentec backend)
    const serviceKey = c.req.header('X-Service-Key')
    if (serviceKey) {
      if (!isConfiguredServiceKey(serviceKey, config)) {
        throw new HTTPException(401, { message: 'Invalid service key' })
      }
      const orgId = c.req.header('X-Org-ID')
      if (!orgId || !UUID_REGEX.test(orgId)) {
        throw new HTTPException(400, { message: 'X-Org-ID header required with service key' })
      }
      const userId = c.req.header('X-User-ID') || undefined
      c.set('orgId', orgId)
      if (userId) c.set('userId', userId)
      c.set('authContext', { orgId, userId, authMethod: 'service_key' })
      recordEmailActivity(runtime, { orgId })
      return next()
    }

    // Path 2: API key (SaaS customers)
    const authHeader = c.req.header('Authorization')
    if (authHeader?.startsWith('Bearer wvz_')) {
      const token = authHeader.slice(7) // Remove "Bearer "
      const tokenHash = await hashApiKey(token)

      const [key] = await db.select().from(apiKeys)
        .where(eq(apiKeys.keyHash, tokenHash))
        .limit(1)

      if (!key) {
        throw new HTTPException(401, { message: 'Invalid API key' })
      }

      if (key.expiresAt && key.expiresAt < new Date()) {
        throw new HTTPException(401, { message: 'API key expired' })
      }

      // Update last used (fire and forget)
      db.update(apiKeys)
        .set({ lastUsedAt: new Date() })
        .where(eq(apiKeys.id, key.id))
        .then(() => {})
        .catch(e => console.error('[Auth] lastUsedAt update failed:', e))

      recordEmailActivity(runtime, { orgId: key.orgId })
      c.set('orgId', key.orgId)
      c.set('authContext', {
        orgId: key.orgId,
        authMethod: 'api_key',
        apiKeyId: key.id,
        permissions: key.permissions as ApiKeyPermissions | null | undefined,
      })
      return next()
    }

    // Path 4: MCP protocol tokens
    if (authHeader?.startsWith('Bearer mcp_')) {
      const token = authHeader.slice(7)
      const tokenHash = await hashApiKey(token)

      const [server] = await db.select().from(mcpServers)
        .where(eq(mcpServers.bearerTokenHash, tokenHash))
        .limit(1)

      if (server && server.authMode !== 'oauth') {
        recordEmailActivity(runtime, { orgId: server.orgId })
        c.set('orgId', server.orgId)
        c.set('authContext', {
          orgId: server.orgId,
          authMethod: 'mcp_bearer',
          mcpServerId: server.id,
          endUserId: server.endUserId,
        })
        return next()
      }

      const [row] = await db.select({
        token: mcpOAuthTokens,
        server: mcpServers,
      }).from(mcpOAuthTokens)
        .innerJoin(mcpServers, eq(mcpOAuthTokens.mcpServerId, mcpServers.id))
        .where(and(
          eq(mcpOAuthTokens.tokenHash, tokenHash),
          isNull(mcpOAuthTokens.revokedAt),
          gt(mcpOAuthTokens.expiresAt, new Date()),
        ))
        .limit(1)

      if (!row || (row.server.authMode !== 'bearer' && row.server.authMode !== 'oauth_and_bearer')) {
        throw new HTTPException(401, { message: 'Invalid MCP bearer token' })
      }

      recordEmailActivity(runtime, { orgId: row.server.orgId })
      c.set('orgId', row.server.orgId)
      c.set('authContext', {
        orgId: row.server.orgId,
        authMethod: 'mcp_bearer',
        mcpServerId: row.server.id,
        endUserId: row.token.endUserId,
      })
      return next()
    }

    // Path 3: BetterAuth session cookie
    const auth = c.get('auth') as Auth | undefined
    if (auth) {
      try {
        const session = await auth.api.getSession({ headers: c.req.raw.headers })
        if (session) {
          // Read activeOrganizationId from DB (bypasses BetterAuth's cookie cache)
          const [dbSession] = await db.select({ activeOrganizationId: sessions.activeOrganizationId, role: members.role })
            .from(sessions)
            .leftJoin(members, and(eq(members.organizationId, sessions.activeOrganizationId), eq(members.userId, sessions.userId)))
            .where(and(eq(sessions.id, session.session.id), eq(sessions.userId, session.user.id), gt(sessions.expiresAt, new Date())))
            .limit(1)
          if (!dbSession) throw new HTTPException(401, { message: 'Session is no longer valid. Sign in again.' })
          const activeOrgId = dbSession.activeOrganizationId || null
          if (!activeOrgId) {
            throw new HTTPException(403, { message: 'No active organization. Select an organization first.' })
          }
          if (!dbSession.role) throw new HTTPException(403, { message: 'You are no longer a member of the active organization.' })
          recordEmailActivity(runtime, { userId: session.user.id })
          c.set('orgId', activeOrgId)
          c.set('userId', session.user.id)
          c.set('authContext', { orgId: activeOrgId, userId: session.user.id, role: dbSession.role, authMethod: 'session' })
          return next()
        }
      } catch (e) {
        if (e instanceof HTTPException) throw e
        // Session check failed — fall through
      }
    }

    throw new HTTPException(401, { message: 'Authentication required' })
  }
}

async function hashApiKey(key: string): Promise<string> {
  const encoder = new TextEncoder()
  const data = encoder.encode(key)
  const hashBuffer = await crypto.subtle.digest('SHA-256', data)
  const hashArray = Array.from(new Uint8Array(hashBuffer))
  return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('')
}

export function generateApiKey(): { plainKey: string; prefix: string } {
  const bytes = new Uint8Array(32)
  crypto.getRandomValues(bytes)
  const hex = Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('')
  const plainKey = `wvz_${hex}`
  const prefix = plainKey.slice(0, 12)
  return { plainKey, prefix }
}

export async function hashApiKeyForStorage(key: string): Promise<string> {
  return hashApiKey(key)
}
