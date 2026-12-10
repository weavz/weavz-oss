import { workspaceIntegrations } from '@weavz/core/db'
import type { Database } from '@weavz/core/db'
import { and, eq } from 'drizzle-orm'

type TargetStatus = 400 | 404

export type WorkspaceIntegrationTarget = typeof workspaceIntegrations.$inferSelect

export class WorkspaceIntegrationTargetError extends Error {
  status: TargetStatus
  code: string
  details?: unknown

  constructor(status: TargetStatus, message: string, code: string, details?: unknown) {
    super(message)
    this.name = 'WorkspaceIntegrationTargetError'
    this.status = status
    this.code = code
    this.details = details
  }
}

export async function resolveWorkspaceIntegrationTarget(
  db: Database,
  params: {
    workspaceId?: string | null
    integrationName: string
    workspaceIntegrationId?: string | null
    integrationAlias?: string | null
    requireTarget?: boolean
    missingMessage?: string
  },
): Promise<WorkspaceIntegrationTarget | null> {
  const workspaceId = params.workspaceId || null
  const workspaceIntegrationId = params.workspaceIntegrationId || null
  const integrationAlias = params.integrationAlias || null
  const hasSelector = Boolean(workspaceIntegrationId || integrationAlias)

  if (integrationAlias && !workspaceId && !workspaceIntegrationId) {
    throw new WorkspaceIntegrationTargetError(
      400,
      'integrationAlias requires workspaceId or workspaceIntegrationId',
      'VALIDATION_ERROR',
    )
  }

  if (!workspaceId && !workspaceIntegrationId) return null

  const conditions = [eq(workspaceIntegrations.integrationName, params.integrationName)]
  if (workspaceId) conditions.push(eq(workspaceIntegrations.workspaceId, workspaceId))
  if (workspaceIntegrationId) conditions.push(eq(workspaceIntegrations.id, workspaceIntegrationId))
  if (integrationAlias) conditions.push(eq(workspaceIntegrations.alias, integrationAlias))

  const matches = await db.select().from(workspaceIntegrations).where(and(...conditions))

  if (matches.length === 0) {
    if (hasSelector) {
      throw new WorkspaceIntegrationTargetError(
        404,
        'Workspace integration not found for this integration and selector',
        'WORKSPACE_INTEGRATION_NOT_FOUND',
      )
    }
    if (params.requireTarget) {
      throw new WorkspaceIntegrationTargetError(
        400,
        params.missingMessage || 'Add this integration to the workspace before selecting it',
        'INTEGRATION_NOT_CONFIGURED',
      )
    }
    return null
  }

  if (matches.length > 1) {
    throw new WorkspaceIntegrationTargetError(
      400,
      `Multiple workspace integrations match '${params.integrationName}'. Specify workspaceIntegrationId or integrationAlias.`,
      'AMBIGUOUS_INTEGRATION',
      { aliases: matches.map(item => item.alias) },
    )
  }

  return matches[0]
}
