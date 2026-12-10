import { and, eq, inArray, isNotNull } from 'drizzle-orm'
import { mcpServers, workspaceIntegrations, type Database, type WorkspaceIntegration } from '@weavz/core/db'
import { getIntegrationAuthConfig } from '@weavz/core/integrations'

export type McpAuthMode = 'oauth' | 'bearer' | 'oauth_and_bearer'

export interface BearerCompatibilityIssue {
  id: string
  alias: string
  integrationName: string
  connectionStrategy: WorkspaceIntegration['connectionStrategy']
  reason: 'strict_per_user' | 'missing_fallback_connection'
}

export interface BearerCompatibility {
  compatible: boolean
  issues: BearerCompatibilityIssue[]
}

export function allowsBearer(authMode: McpAuthMode | null | undefined): boolean {
  // Undefined keeps legacy rows and lightweight unit-test fixtures working.
  // New rows default to explicit OAuth-only unless bearer is requested.
  return authMode === undefined || authMode === null || authMode === 'bearer' || authMode === 'oauth_and_bearer'
}

export function allowsOAuth(authMode: McpAuthMode | null | undefined): boolean {
  return authMode === 'oauth' || authMode === 'oauth_and_bearer'
}

export function getBearerCompatibilityMessage(issues: BearerCompatibilityIssue[]): string {
  if (issues.length === 0) return 'Workspace is compatible with static bearer MCP auth.'
  const aliases = issues.slice(0, 3).map(issue => issue.alias).join(', ')
  const suffix = issues.length > 3 ? ` and ${issues.length - 3} more` : ''
  return `Static bearer MCP auth cannot be used while this workspace has strict per-user integrations (${aliases}${suffix}). Use MCP OAuth, or change those integrations to fixed/fallback-backed auth.`
}

export function isBearerCompatibleWorkspaceIntegration(
  integration: Pick<WorkspaceIntegration, 'connectionStrategy' | 'connectionId'>
): boolean {
  if (integration.connectionStrategy === 'fixed') return !!integration.connectionId
  if (integration.connectionStrategy === 'per_user_with_fallback') return !!integration.connectionId
  return false
}

export async function getBearerCompatibility(
  db: Database,
  workspaceId: string,
): Promise<BearerCompatibility> {
  const rows = await db.select({
    id: workspaceIntegrations.id,
    alias: workspaceIntegrations.alias,
    integrationName: workspaceIntegrations.integrationName,
    authMethodKey: workspaceIntegrations.authMethodKey,
    connectionStrategy: workspaceIntegrations.connectionStrategy,
    connectionId: workspaceIntegrations.connectionId,
  }).from(workspaceIntegrations)
    .where(eq(workspaceIntegrations.workspaceId, workspaceId))

  const issues: BearerCompatibilityIssue[] = []
  for (const row of rows) {
    const authConfig = await getIntegrationAuthConfig(row.integrationName, row.authMethodKey).catch(() => null)
    if (!authConfig || authConfig.type === 'NONE') continue

    if (row.connectionStrategy === 'per_user') {
      issues.push({
        id: row.id,
        alias: row.alias,
        integrationName: row.integrationName,
        connectionStrategy: row.connectionStrategy,
        reason: 'strict_per_user',
      })
    } else if (row.connectionStrategy === 'per_user_with_fallback' && !row.connectionId) {
      issues.push({
        id: row.id,
        alias: row.alias,
        integrationName: row.integrationName,
        connectionStrategy: row.connectionStrategy,
        reason: 'missing_fallback_connection',
      })
    }
  }

  return { compatible: issues.length === 0, issues }
}

export async function getBearerEnabledServersForWorkspace(
  db: Database,
  workspaceId: string,
) {
  return db.select({
    id: mcpServers.id,
    name: mcpServers.name,
    authMode: mcpServers.authMode,
  }).from(mcpServers)
    .where(and(
      eq(mcpServers.workspaceId, workspaceId),
      inArray(mcpServers.authMode, ['bearer', 'oauth_and_bearer']),
      isNotNull(mcpServers.bearerTokenHash),
    ))
}

export interface BearerServerBlockDetails {
  code: 'MCP_BEARER_BLOCKS_PER_USER'
  title: string
  message: string
  actionLabel: string
  docsUrl: string
}

function formatServerList(serverNames: string[]): { names: string; suffix: string; count: number } {
  const visible = serverNames.slice(0, 3).filter(Boolean)
  const names = visible.join(', ') || 'this MCP server'
  const suffix = serverNames.length > 3 ? ` and ${serverNames.length - 3} more` : ''
  return { names, suffix, count: serverNames.length }
}

export function getBearerServerBlockDetails(serverNames: string[]): BearerServerBlockDetails {
  const { names, suffix, count } = formatServerList(serverNames)
  const target = count <= 1 ? names : 'those MCP servers'
  return {
    code: 'MCP_BEARER_BLOCKS_PER_USER',
    title: 'Static bearer blocks per-user credentials',
    message: `Static bearer is enabled on ${names}${suffix}. Per-user integrations such as Gmail and Figma need Weavz to know which end user owns the credential. Disable static bearer on ${target}, then try Add + Connect again. If this MCP server must keep static bearer for service clients, configure a workspace credential or fallback from the dashboard instead.`,
    actionLabel: count <= 1 ? `Open ${names} settings` : 'Open MCP settings',
    docsUrl: 'https://weavz.io/docs/guides/weavz-mcp-app#troubleshooting',
  }
}

export function getBearerServerBlockMessage(serverNames: string[]): string {
  return getBearerServerBlockDetails(serverNames).message
}
