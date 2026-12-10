import { mcpServers, mcpServerTools, workspaceIntegrations } from '@weavz/core/db'
import type { Database } from '@weavz/core/db'
import { eq, and } from 'drizzle-orm'
import { getIntegrationMetadata } from '@weavz/core/integrations'

type WorkspaceIntegration = typeof workspaceIntegrations.$inferSelect

/**
 * Syncs a single workspace integration to all MCP servers in its workspace.
 * Deletes existing synced tools for this integration, then inserts fresh ones.
 * Manual tools (without sourceWorkspaceIntegrationId) are left untouched.
 */
export async function syncWorkspaceIntegrationToServers(
  db: Database,
  pi: WorkspaceIntegration,
  serverIds?: string[],
): Promise<void> {
  const meta = await getIntegrationMetadata(pi.integrationName)
  if (!meta) {
    console.warn(`[Workspace Sync] Integration metadata not found for '${pi.integrationName}' — skipping sync for workspace integration ${pi.id}`)
    return
  }

  // Compute action list (apply enabledActions whitelist)
  let actionNames = Object.keys(meta.actions)
  if (pi.enabledActions && Array.isArray(pi.enabledActions)) {
    const enabledSet = new Set(pi.enabledActions as string[])
    const before = actionNames.length
    actionNames = actionNames.filter(a => enabledSet.has(a))
    if (actionNames.length === 0 && before > 0) {
      console.warn(`[Workspace Sync] enabledActions whitelist for '${pi.alias}' matched 0 of ${before} actions — possible stale metadata cache`)
    }
  }

  // Find all MCP servers in this workspace
  let servers: { id: string }[]
  if (serverIds) {
    servers = serverIds.map(id => ({ id }))
  } else {
    servers = await db.select({ id: mcpServers.id })
      .from(mcpServers)
      .where(eq(mcpServers.workspaceId, pi.workspaceId))
  }

  if (servers.length === 0) return

  for (const server of servers) {
    // Delete existing synced tools for this workspace integration
    await db.delete(mcpServerTools)
      .where(and(
        eq(mcpServerTools.mcpServerId, server.id),
        eq(mcpServerTools.sourceWorkspaceIntegrationId, pi.id),
      ))

    if (actionNames.length === 0) continue

    // Batch insert fresh tools (onConflictDoNothing skips if a manual tool exists)
    await db.insert(mcpServerTools)
      .values(actionNames.map(actionName => ({
        mcpServerId: server.id,
        integrationName: pi.integrationName,
        integrationAlias: pi.alias,
        actionName,
        toolType: 'ACTION' as const,
        connectionId: pi.connectionId,
        sourceWorkspaceIntegrationId: pi.id,
        sortOrder: pi.sortOrder,
      })))
      .onConflictDoNothing({
        target: [mcpServerTools.mcpServerId, mcpServerTools.integrationAlias, mcpServerTools.actionName],
      })
  }
}

/**
 * Syncs all workspace integrations to a specific MCP server.
 * Used when creating a new MCP server to auto-populate it.
 */
export async function syncAllWorkspaceIntegrationsToServer(
  db: Database,
  workspaceId: string,
  serverId: string,
): Promise<void> {
  const pis = await db.select().from(workspaceIntegrations)
    .where(eq(workspaceIntegrations.workspaceId, workspaceId))

  for (const pi of pis) {
    await syncWorkspaceIntegrationToServers(db, pi, [serverId])
  }
}
