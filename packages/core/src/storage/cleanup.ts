import { organizations } from '../db/schema'
import type { Runtime } from '../providers/types'

/**
 * Cleans up temporary files (action-downloaded files) older than 24 hours.
 * Only targets storage/{orgId}/temp/ — user-uploaded files under
 * storage/{orgId}/workspace/, /ext/, /org/ are NEVER touched.
 */
export async function cleanupTempFiles(runtime: Runtime): Promise<void> {
  const { db, storage } = runtime
  const orgs = await db.select({ id: organizations.id }).from(organizations)
  const cutoff = new Date(Date.now() - 24 * 3600_000)

  for (const org of orgs) {
    const files = await storage.listWithSizes(`storage/${org.id}/temp/`)
    for (const f of files) {
      if (f.lastModified < cutoff) {
        await storage.delete(f.key)
      }
    }
  }
}

async function deletePrefix(runtime: Runtime, prefix: string): Promise<number> {
  const files = await runtime.storage.listWithSizes(prefix)
  for (const file of files) {
    await runtime.storage.delete(file.key)
  }
  return files.length
}

/**
 * Deletes all storage namespaces that are owned by a workspace.
 * This is only for explicit workspace deletion. Runtime/container cleanup must
 * not call this, because mounted storage is durable user data.
 */
export async function cleanupWorkspaceStorage(
  runtime: Runtime,
  orgId: string,
  workspaceId: string,
): Promise<number> {
  const prefixes = [
    `storage/${orgId}/workspace/${workspaceId}/`,
    `storage/${orgId}/user/${workspaceId}/`,
    `storage/${orgId}/ext/${workspaceId}/`,
    `storage/${orgId}/temp/${workspaceId}/`,
  ]

  let deleted = 0
  for (const prefix of prefixes) {
    deleted += await deletePrefix(runtime, prefix)
  }
  return deleted
}
