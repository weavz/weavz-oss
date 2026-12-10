import { workspaceIntegrations } from '@weavz/core/db'
import { and, eq } from 'drizzle-orm'
import type { Database } from '@weavz/core/db'
import type { McpServer } from '@weavz/core/db'
import { generateStableEndUserPortalToken } from '../connect/end-user-portal-token'

const DEFAULT_EXPIRY_SECONDS = 7 * 24 * 60 * 60

type AuthErrorTarget = {
  integrationName?: string
  integrationDisplayName?: string
  workspaceIntegrationId?: string | null
  integrationAlias?: string | null
}

export function isRecoverableConnectionAuthError(message: string): boolean {
  const normalized = message.toLowerCase()
  return [
    'invalid token',
    'expired token',
    'token expired',
    'oauth2 token expired',
    'invalid_grant',
    'refresh token',
    're-authenticate',
    'reauthenticate',
    'unauthorized',
    'authentication failed',
    'authorization failed',
    "reading 'access_token'",
    'reading "access_token"',
    'access_token',
    'missing auth',
    'missing credentials',
    'needs you to connect',
    'connect portal',
  ].some((needle) => normalized.includes(needle))
    || /\b401\b/.test(normalized)
}

function isEndUserConnectionStrategy(strategy: string | null | undefined): boolean {
  return strategy === 'per_user' || strategy === 'per_user_with_fallback'
}

/**
 * Generate a fresh portal URL for the end user.
 * Returns null if the server has no endUserId/workspaceId.
 */
export async function generatePortalUrl(
  db: Database,
  publicUrl: string,
  encryptionKey: string,
  mcpServer: McpServer,
  target?: AuthErrorTarget,
): Promise<string | null> {
  void db
  if (!mcpServer.endUserId || !mcpServer.workspaceId) return null

  const expiresAt = new Date(Date.now() + DEFAULT_EXPIRY_SECONDS * 1000)
  // MCP recovery links intentionally open the full per-user portal. The
  // failing tool is still verified below before a link is created, but showing
  // every connectable workspace integration lets users repair adjacent missing
  // accounts without waiting for the agent to hit them one by one.
  const plainToken = await generateStableEndUserPortalToken(
    encryptionKey,
    mcpServer.endUserId,
    expiresAt,
  )

  return `${publicUrl}/connect/portal?token=${encodeURIComponent(plainToken)}`
}

async function resolveWorkspaceIntegrationTarget(
  db: Database,
  mcpServer: McpServer,
  target?: AuthErrorTarget,
): Promise<typeof workspaceIntegrations.$inferSelect | null> {
  if (!mcpServer.workspaceId || !target?.integrationName) return null

  const conditions = [
    eq(workspaceIntegrations.workspaceId, mcpServer.workspaceId),
    eq(workspaceIntegrations.integrationName, target.integrationName),
  ]

  if (target.workspaceIntegrationId) {
    conditions.push(eq(workspaceIntegrations.id, target.workspaceIntegrationId))
  } else if (target.integrationAlias) {
    conditions.push(eq(workspaceIntegrations.alias, target.integrationAlias))
  } else {
    return null
  }

  const [workspaceIntegration] = await db.select().from(workspaceIntegrations)
    .where(and(...conditions))
    .limit(1)

  return workspaceIntegration || null
}

async function getTargetConnectionStrategy(
  db: Database,
  mcpServer: McpServer,
  target?: AuthErrorTarget,
): Promise<{
  strategy: 'end_user' | 'workspace_managed' | 'missing' | 'generic'
  target?: AuthErrorTarget
}> {
  if (!target?.integrationName) return { strategy: 'generic' }
  const workspaceIntegration = await resolveWorkspaceIntegrationTarget(db, mcpServer, target)
  if (!workspaceIntegration) return { strategy: 'missing' }
  return {
    strategy: isEndUserConnectionStrategy(workspaceIntegration.connectionStrategy) ? 'end_user' : 'workspace_managed',
    target: {
      integrationName: workspaceIntegration.integrationName,
      integrationDisplayName: target.integrationDisplayName,
      workspaceIntegrationId: workspaceIntegration.id,
      integrationAlias: workspaceIntegration.alias,
    },
  }
}

/**
 * Generate an auth error message with a connect portal URL for a specific integration.
 * Exact MCP tool targets only receive end-user portal links when their workspace
 * integration strategy allows per-user connections.
 * Returns enhanced error string if endUserId is set, or null to use default message.
 */
export async function generateAuthErrorMessage(
  db: Database,
  publicUrl: string,
  encryptionKey: string,
  mcpServer: McpServer,
  integrationDisplayNameOrTarget?: string | AuthErrorTarget,
): Promise<string | null> {
  const target = typeof integrationDisplayNameOrTarget === 'string'
    ? { integrationDisplayName: integrationDisplayNameOrTarget }
    : integrationDisplayNameOrTarget
  const which = target?.integrationDisplayName || target?.integrationAlias || target?.integrationName || 'This integration'

  const targetStrategy = await getTargetConnectionStrategy(db, mcpServer, target).catch((err) => {
    console.error('[MCP Auth] Failed to inspect workspace integration strategy:', err)
    return { strategy: 'missing' as const }
  })
  if (targetStrategy.strategy === 'workspace_managed') {
    return (
      `${which} is configured as a workspace-managed connection.\n\n` +
      `Ask a workspace admin to connect or repair this integration in the Weavz dashboard or API, then try again.`
    )
  }

  if (targetStrategy.strategy === 'missing') {
    return (
      `${which} is not available for end-user connection from this MCP server.\n\n` +
      `Ask a workspace admin to check this integration in the Weavz dashboard or API, then try again.`
    )
  }

  const portalUrl = await generatePortalUrl(
    db,
    publicUrl,
    encryptionKey,
    mcpServer,
    targetStrategy.strategy === 'end_user' ? targetStrategy.target : undefined,
  )
  if (!portalUrl) return null

  return (
    `${which} needs you to connect or refresh your account.\n\n` +
    `Connect portal: ${portalUrl}\n\n` +
    `Open this link to check the integration status, connect or reconnect your account, then try again.`
  )
}
