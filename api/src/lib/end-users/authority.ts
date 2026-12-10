import { and, eq } from 'drizzle-orm'
import { endUsers } from '@weavz/core/db'
import type { AppContext } from '../../routes/_helpers'
import { errorResponse } from '../../routes/_helpers'

function sessionWriteOrigin(c: AppContext): Response | null {
  const { config } = c.get('runtime')
  let origin = c.req.header('Origin')
  if (!origin && c.req.header('Referer')) {
    try { origin = new URL(c.req.header('Referer')!).origin } catch { origin = 'invalid' }
  }
  const allowed = [config.publicUrl, config.dashboardUrl].filter(Boolean).map(url => new URL(url!).origin)
  return (origin ? !allowed.includes(origin) : c.req.header('X-Requested-With') !== 'XMLHttpRequest')
    ? errorResponse(c, 403, 'A same-origin dashboard request is required', 'CSRF_FAILED') : null
}

/** requireOrg resolves this role from the current sessions/members DB rows. */
export function requireSessionEndUserManagement(c: AppContext): Response | null {
  const auth = c.get('authContext')
  if (auth?.authMethod !== 'session') return null
  if (!auth.role?.split(',').some(role => ['owner', 'admin'].includes(role.trim()))) {
    return errorResponse(c, 403, 'An organization owner or admin must manage end users.', 'ORG_MANAGER_REQUIRED')
  }
  return sessionWriteOrigin(c)
}

/** A dashboard capability may act as its signed-in person. Managers may also
 * delegate unlinked customer/test identities; another person's auth-linked
 * identity is never authorized by an organization role. API/service keys keep
 * their existing trusted-backend delegation contract. */
export async function requireSessionEndUserCapability(c: AppContext, target: {
  workspaceId?: string | null
  endUserId?: string | null
}): Promise<Response | null> {
  const auth = c.get('authContext')
  if (auth?.authMethod !== 'session') return null
  const csrf = sessionWriteOrigin(c)
  if (csrf) return csrf
  if (!target.endUserId) return requireSessionEndUserManagement(c)
  if (!auth.userId || !target.workspaceId) return denied()
  const [identity] = await c.get('runtime').db.select({ authUserId: endUsers.authUserId }).from(endUsers).where(and(
    eq(endUsers.id, target.endUserId), eq(endUsers.orgId, c.get('orgId')), eq(endUsers.workspaceId, target.workspaceId),
  )).limit(1)
  if (!identity) return denied()
  if (identity.authUserId === auth.userId) return null
  if (identity.authUserId) return denied()
  return requireSessionEndUserManagement(c)

  function denied() {
    return errorResponse(c, 403, 'Dashboard access cannot be issued for another signed-in person. Use a trusted backend API key for delegated end-user access.', 'END_USER_ACCESS_DENIED')
  }
}
