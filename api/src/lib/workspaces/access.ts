import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import { checkWorkspaceAccess, type AuthContext } from '@weavz/core/auth'
import { workspaces, type Database } from '@weavz/core/db'

type WorkspaceAccessResult =
  | { allowed: true }
  | { allowed: false; status: 400 | 403 | 404; error: string; code: string }

const workspaceIdSchema = z.string().uuid()

export async function verifyOrgWorkspaceAccess(
  db: Database,
  authContext: AuthContext | undefined,
  orgId: string,
  workspaceId: string,
): Promise<WorkspaceAccessResult> {
  const scopeCheck = checkWorkspaceAccess(authContext, workspaceId)
  if (!scopeCheck.allowed) {
    return {
      allowed: false,
      status: 403,
      error: scopeCheck.error,
      code: 'SCOPE_DENIED',
    }
  }

  if (!workspaceIdSchema.safeParse(workspaceId).success) {
    return { allowed: false, status: 400, error: 'workspaceId must be a valid UUID', code: 'VALIDATION_ERROR' }
  }

  const [workspace] = await db.select({ id: workspaces.id }).from(workspaces)
    .where(and(eq(workspaces.id, workspaceId), eq(workspaces.orgId, orgId)))
    .limit(1)

  if (!workspace) {
    return {
      allowed: false,
      status: 404,
      error: 'Workspace not found',
      code: 'WORKSPACE_NOT_FOUND',
    }
  }

  return { allowed: true }
}
