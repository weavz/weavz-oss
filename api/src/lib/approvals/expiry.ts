import { and, eq, lte } from 'drizzle-orm'
import { approvalDecisions, approvalReceipts, approvalRequests } from '@weavz/core/db'
import type { ApprovalRequest } from '@weavz/core/approvals'
import type { Runtime } from '@weavz/core/providers'
import { logActivity } from '@weavz/core/observability'
import { deliverApprovalLifecycleWebhooks } from './webhook-delivery'

export interface ApprovalExpirySweepResult {
  checked: number
  expired: number
  receiptsDeleted: number
}

export async function expireApprovalRequest(
  runtime: Runtime,
  request: ApprovalRequest,
  options: { now?: Date; actorType?: string; actorId?: string | null } = {},
): Promise<ApprovalRequest | null> {
  const now = options.now || new Date()
  const timeoutDecision = request.defaultOnTimeout === 'expire' ? 'expired' : 'rejected'
  const timeoutEvent = timeoutDecision === 'expired' ? 'approval.expired' : 'approval.rejected'
  const [expired] = await runtime.db.update(approvalRequests)
    .set({ status: timeoutDecision, decidedAt: now, updatedAt: now })
    .where(and(
      eq(approvalRequests.id, request.id),
      eq(approvalRequests.orgId, request.orgId),
      eq(approvalRequests.status, 'pending'),
      lte(approvalRequests.expiresAt, now),
    ))
    .returning()

  if (!expired) return null

  await runtime.db.insert(approvalDecisions).values({
    approvalRequestId: expired.id,
    orgId: expired.orgId,
    workspaceId: expired.workspaceId,
    decision: timeoutDecision,
    decidedByType: options.actorType || 'system',
    decidedById: options.actorId || null,
    reason: timeoutDecision === 'expired'
      ? 'Approval request expired before a decision was recorded.'
      : 'Approval request timed out and was rejected automatically.',
    metadata: {
      sweep: options.actorType !== 'approval_link',
      defaultOnTimeout: request.defaultOnTimeout || 'reject',
    },
  })

  const logPromise = logActivity(runtime.db, {
    orgId: expired.orgId,
    type: timeoutEvent,
    integrationName: expired.integrationName,
    actionName: expired.actionName,
    resourceId: expired.id,
    status: 'success',
    workspaceId: expired.workspaceId || undefined,
    metadata: {
      source: expired.source,
      integrationAlias: expired.integrationAlias,
      actorType: options.actorType || 'system',
      defaultOnTimeout: request.defaultOnTimeout || 'reject',
    },
  })

  const webhookPromise = deliverApprovalLifecycleWebhooks(runtime, expired, timeoutEvent)
  await Promise.all([logPromise, webhookPromise])
  return expired
}

export async function sweepExpiredApprovals(
  runtime: Runtime,
  options: { now?: Date; limit?: number } = {},
): Promise<ApprovalExpirySweepResult> {
  const now = options.now || new Date()
  const limit = options.limit || 100

  const expiredCandidates = await runtime.db.select()
    .from(approvalRequests)
    .where(and(eq(approvalRequests.status, 'pending'), lte(approvalRequests.expiresAt, now)))
    .limit(limit)

  let expired = 0
  for (const request of expiredCandidates) {
    const updated = await expireApprovalRequest(runtime, request, { now, actorType: 'system' })
    if (updated) expired += 1
  }

  const deletedReceipts = await runtime.db.delete(approvalReceipts)
    .where(lte(approvalReceipts.expiresAt, now))
    .returning({ id: approvalReceipts.id })

  return {
    checked: expiredCandidates.length,
    expired,
    receiptsDeleted: deletedReceipts.length,
  }
}
