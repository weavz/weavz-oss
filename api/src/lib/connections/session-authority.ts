import { and, eq } from 'drizzle-orm'
import { connections, endUsers, workspaceIntegrations } from '@weavz/core/db'
import type { AppContext } from '../../routes/_helpers'
import { errorResponse } from '../../routes/_helpers'

/** Call after verifying a dashboard session, including setup before an active
 * organization exists. This check deliberately does not depend on authContext. */
export function requireSessionSameOrigin(c: AppContext): Response | null {
  const { config } = c.get('runtime')
  let origin = c.req.header('Origin')
  if (!origin && c.req.header('Referer')) {
    try { origin = new URL(c.req.header('Referer')!).origin } catch { origin = 'invalid' }
  }
  const allowedOrigins = [config.publicUrl, config.dashboardUrl].filter(Boolean).map(url => new URL(url!).origin)
  if (origin ? !allowedOrigins.includes(origin) : c.req.header('X-Requested-With') !== 'XMLHttpRequest') {
    return errorResponse(c, 403, 'A same-origin dashboard request is required', 'CSRF_FAILED')
  }
  return null
}

/** Session authority is fresh organization membership from requireOrg. Customer
 * API/service credentials retain their existing delegated scope contract. */
export async function requireSessionConnectionWrite(c: AppContext, target: {
  scope?: string | null
  workspaceId?: string | null
  endUserId?: string | null
  endUserExternalId?: string | null
  workspaceIntegrationId?: string
  connectionId?: string
  integrationName?: string
  externalId?: string
  authMethodKey?: string | null
}): Promise<{ allowed: true; endUserId?: string } | { allowed: false; response: Response }> {
  const auth = c.get('authContext')
  if (auth?.authMethod !== 'session') return { allowed: true }
  const csrf = requireSessionSameOrigin(c)
  if (csrf) return { allowed: false, response: csrf }
  if (auth.role?.split(',').some(role => ['owner', 'admin'].includes(role.trim()))) return { allowed: true }
  const deny = () => ({ allowed: false as const, response: errorResponse(c, 403,
    'Only an organization owner or admin can manage shared connections. Members can connect their own accounts.',
    'CONNECTION_ACCESS_DENIED') })
  if (target.scope !== 'USER' || !target.workspaceId || !auth.userId || (!target.endUserId && !target.endUserExternalId)) return deny()

  const db = c.get('runtime').db
  const [identity] = await db.select({ id: endUsers.id }).from(endUsers).where(and(
    eq(endUsers.orgId, c.get('orgId')),
    eq(endUsers.workspaceId, target.workspaceId),
    eq(endUsers.authUserId, auth.userId),
    target.endUserId ? eq(endUsers.id, target.endUserId) : eq(endUsers.externalId, target.endUserExternalId!),
  )).limit(1)
  if (!identity) return deny()

  if (target.workspaceIntegrationId) {
    const [alias] = await db.select().from(workspaceIntegrations).where(and(
      eq(workspaceIntegrations.id, target.workspaceIntegrationId),
      eq(workspaceIntegrations.workspaceId, target.workspaceId),
    )).limit(1)
    if (!alias || alias.connectionStrategy === 'fixed'
      || (target.integrationName && alias.integrationName !== target.integrationName)
      || (alias.authMethodKey && alias.authMethodKey !== target.authMethodKey)) return deny()
  }

  // A personal credential must not be used to replace or delete a fixed alias.
  // Looking up the existing target also prevents cross-user reconnects through
  // an attacker-chosen externalId before a hosted bearer session is issued.
  let connectionId = target.connectionId
  if (!connectionId && target.integrationName && target.externalId) {
    const [existing] = await db.select().from(connections).where(and(
      eq(connections.orgId, c.get('orgId')),
      eq(connections.integrationName, target.integrationName),
      eq(connections.externalId, target.externalId),
      target.authMethodKey ? eq(connections.authMethodKey, target.authMethodKey) : undefined,
    )).limit(1)
    if (existing) {
      if (existing.scope !== 'USER' || existing.workspaceId !== target.workspaceId || existing.endUserId !== identity.id) return deny()
      connectionId = existing.id
    }
  }
  if (connectionId) {
    const [fixedAlias] = await db.select({ id: workspaceIntegrations.id }).from(workspaceIntegrations).where(and(
      eq(workspaceIntegrations.connectionId, connectionId),
      eq(workspaceIntegrations.connectionStrategy, 'fixed'),
    )).limit(1)
    if (fixedAlias) return deny()
  }
  return { allowed: true, endUserId: identity.id }
}
