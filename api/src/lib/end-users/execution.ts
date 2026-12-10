import { findAuthenticatedWorkspaceEndUser } from './authenticated'
import type { AppContext } from '../../routes/_helpers'
import { errorResponse } from '../../routes/_helpers'

/** Dashboard execution uses the signed-in person's identity. Organization roles
 * authorize workspace configuration, never impersonation of an end user.
 * API/service credentials retain their explicit delegated identity contract. */
export async function resolveSessionExecutionEndUser(c: AppContext, target: {
  workspaceId?: string | null
  endUserId?: string | null
}): Promise<{ allowed: true; endUserId: string | null } | { allowed: false; response: Response }> {
  const auth = c.get('authContext')
  if (auth?.authMethod !== 'session') return { allowed: true, endUserId: target.endUserId ?? null }
  const deny = () => ({ allowed: false as const, response: errorResponse(c, 403,
    'Dashboard execution can only use your own end-user identity. Use a trusted backend API key for delegated execution.',
    'END_USER_ACCESS_DENIED') })
  if (!auth.userId || (!target.workspaceId && target.endUserId)) return deny()
  if (!target.workspaceId) return { allowed: true, endUserId: null }
  const owned = await findAuthenticatedWorkspaceEndUser(c.get('runtime').db, {
    orgId: c.get('orgId'), workspaceId: target.workspaceId, authUserId: auth.userId,
    ...(target.endUserId ? { preferredEndUserId: target.endUserId } : {}),
  })
  if (target.endUserId && !owned) return deny()
  return { allowed: true, endUserId: owned?.id ?? null }
}
