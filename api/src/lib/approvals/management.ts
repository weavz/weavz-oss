import type { AppContext } from '../../routes/_helpers'
import { errorResponse } from '../../routes/_helpers'

// Session roles are resolved from current organization membership by auth
// middleware. API/service callers retain their existing scope contract.
export function requireSessionManager(c: AppContext): Response | null {
  const auth = c.get('authContext')
  const canManage = auth?.role?.split(',').some(role => ['owner', 'admin'].includes(role.trim()))
  if (auth?.authMethod === 'session' && !canManage) {
    return errorResponse(c, 403, 'An organization owner or admin must manage organization settings.', 'ORG_MANAGER_REQUIRED')
  }
  return null
}
