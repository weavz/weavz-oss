import { and, asc, eq } from 'drizzle-orm'
import { syncAllWorkspaceIntegrationsToServer } from '../workspace-sync'
import { mcpServers, workspaces, type Database, type McpServer } from '@weavz/core/db'

export function workspaceMcpEndpoint(publicUrl: string, serverId: string): string {
  return `${publicUrl.replace(/\/$/, '')}/mcp/srv_${serverId}`
}

/** Caller supplies its transaction. Lock order is workspace, then server. */
export async function ensureWorkspaceMcpServer(db: Database, input: {
  orgId: string
  workspaceId: string
  createdBy?: string
}): Promise<McpServer> {
  const [workspace] = await db.select().from(workspaces).where(and(
    eq(workspaces.id, input.workspaceId), eq(workspaces.orgId, input.orgId),
  )).for('update').limit(1)
  if (!workspace) throw new Error('MCP Workspace not found')

  const servers = await db.select().from(mcpServers).where(and(
    eq(mcpServers.workspaceId, workspace.id), eq(mcpServers.orgId, workspace.orgId),
  )).orderBy(asc(mcpServers.createdAt), asc(mcpServers.id))
  const canonical = servers.find(server => server.isCanonical)
  if (canonical) return canonical
  // Old endpoints keep their configuration and principals. No credential or
  // token is copied between endpoints, even when a workspace has several.
  const existing = servers.find(server => server.settings?.connector?.enabled === true && server.mode === 'CODE')
    ?? servers[0]
  if (existing) {
    const [adopted] = await db.update(mcpServers).set({ isCanonical: true })
      .where(eq(mcpServers.id, existing.id)).returning()
    return adopted
  }
  const [server] = await db.insert(mcpServers).values({
    orgId: workspace.orgId, workspaceId: workspace.id, isCanonical: true, legacySetupAvailable: true,
    allowWorkspaceMembers: true, name: workspace.name, mode: 'TOOLS',
    authMode: 'oauth', endUserAccess: 'restricted', endUserId: null,
    suspended: workspace.suspended || !!workspace.suspendedAt,
    suspendedAt: workspace.suspendedAt || (workspace.suspended ? new Date() : null),
    suspendReason: workspace.suspendReason,
    createdBy: input.createdBy || 'system',
    settings: { mcpApp: { enabled: true }, connector: { enabled: true } },
  }).returning()
  await syncAllWorkspaceIntegrationsToServer(db, workspace.id, server.id)
  return server
}

export async function claimWorkspaceMcpEndpoint(db: Database, server: Pick<McpServer, 'id' | 'legacySetupAvailable'>): Promise<void> {
  if (!server.legacySetupAvailable) return
  await db.update(mcpServers).set({ legacySetupAvailable: false }).where(and(
    eq(mcpServers.id, server.id), eq(mcpServers.legacySetupAvailable, true),
  ))
}

export function workspaceWithMcp<T extends { id: string }>(workspace: T, server: McpServer, publicUrl: string) {
  return {
    ...workspace,
    mcpServer: {
      id: server.id, mode: server.mode, authMode: server.authMode,
      endUserAccess: server.endUserAccess, allowWorkspaceMembers: server.allowWorkspaceMembers,
      mcpEndpoint: workspaceMcpEndpoint(publicUrl, server.id),
    },
  }
}
