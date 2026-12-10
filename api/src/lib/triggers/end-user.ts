import { and, eq } from 'drizzle-orm'
import { endUsers, type Database } from '@weavz/core/db'

export async function resolveTriggerEndUserId(
  db: Database,
  params: { orgId: string; workspaceId: string; externalId?: string },
): Promise<string | null> {
  if (!params.externalId) return null

  const [endUser] = await db.select().from(endUsers).where(
    and(
      eq(endUsers.orgId, params.orgId),
      eq(endUsers.workspaceId, params.workspaceId),
      eq(endUsers.externalId, params.externalId),
    ),
  ).limit(1)

  if (!endUser) {
    throw new Error('END_USER_NOT_FOUND')
  }

  return endUser.id
}
