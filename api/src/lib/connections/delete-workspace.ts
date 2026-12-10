import { connections, kvEntries, workspaces, type Database } from '@weavz/core/db'
import { and, eq, like, or } from 'drizzle-orm'

// Lock the workspace before enumerating connections. FK inserts that reference
// it cannot race past the subsequent cascade without first waiting for the lock.
export async function deleteWorkspaceWithConnections(db: Database, orgId: string, id: string) {
  return db.transaction(async tx => {
    const [existing] = await tx.select({ id: workspaces.id }).from(workspaces)
      .where(and(eq(workspaces.id, id), eq(workspaces.orgId, orgId))).limit(1).for('update')
    if (!existing) return { deleted: false as const, connections: [] }

    const snapshot = await tx.select({ integrationName: connections.integrationName, orgId: connections.orgId, oauthAppId: connections.oauthAppId, value: connections.value }).from(connections).where(and(
      eq(connections.orgId, orgId), eq(connections.workspaceId, id), eq(connections.integrationName, 'wakatime'),
    )).for('update')
    const deleted = await tx.delete(workspaces)
      .where(and(eq(workspaces.id, id), eq(workspaces.orgId, orgId)))
      .returning({ id: workspaces.id })
    if (!deleted.length) return { deleted: false as const, connections: [] }

    await tx.delete(kvEntries).where(and(
      eq(kvEntries.orgId, orgId),
      or(
        eq(kvEntries.contextId, `workspace:${id}`),
        like(kvEntries.contextId, `user:${id}:%`),
        like(kvEntries.contextId, `ext:${id}:%`),
      ),
    ))
    return { deleted: true as const, connections: snapshot }
  })
}
