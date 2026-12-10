import type { Database } from '../db/client'
import { activityLog } from '../db/schema'
import { and, eq, lt } from 'drizzle-orm'

export interface LogActivityParams {
  orgId: string
  type: string
  integrationName?: string
  actionName?: string
  triggerName?: string
  resourceId?: string
  status: 'success' | 'error'
  duration?: number
  userId?: string
  workspaceId?: string
  metadata?: Record<string, unknown>
}

export async function logActivity(db: Database, params: LogActivityParams): Promise<void> {
  try {
    await db.insert(activityLog).values({
      orgId: params.orgId,
      type: params.type,
      integrationName: params.integrationName,
      actionName: params.actionName,
      triggerName: params.triggerName,
      resourceId: params.resourceId,
      status: params.status,
      duration: params.duration,
      userId: params.userId,
      workspaceId: params.workspaceId,
      metadata: params.metadata,
    })
  } catch (err) {
    // Activity logging should never break the main flow
    console.error('[ActivityLog] Failed to log activity:', err)
  }
}

const DEFAULT_RETENTION_DAYS = 90

export async function deleteExpiredActivityLogs(
  db: Database,
  retentionDays: number = DEFAULT_RETENTION_DAYS,
  orgId?: string,
): Promise<number> {
  const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000)
  const conditions = [lt(activityLog.createdAt, cutoff)]
  if (orgId) conditions.push(eq(activityLog.orgId, orgId))
  const deleted = await db
    .delete(activityLog)
    .where(and(...conditions))
    .returning({ id: activityLog.id })
  return deleted.length
}
