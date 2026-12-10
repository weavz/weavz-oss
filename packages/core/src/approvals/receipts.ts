import { and, eq, gt, isNull } from 'drizzle-orm'
import type { Database } from '../db/client'
import { approvalReceipts, approvalRequests } from '../db/schema'
import { createApprovalInputHash } from './hash'
import type { ApprovalExecutionContext } from './types'

export type ApprovalReceipt = typeof approvalReceipts.$inferSelect
export type ApprovalReceiptInsert = typeof approvalReceipts.$inferInsert
export type ApprovalRequestForReceipt = typeof approvalRequests.$inferSelect

function nowOr(value?: Date): Date {
  return value || new Date()
}

export async function buildApprovalReceiptInsert(
  request: ApprovalRequestForReceipt,
  options: {
    actorType?: string | null
    actorId?: string | null
    expiresAt?: Date
  } = {},
): Promise<ApprovalReceiptInsert> {
  return {
    approvalRequestId: request.id,
    orgId: request.orgId,
    workspaceId: request.workspaceId,
    endUserId: request.endUserId,
    source: request.source,
    mcpServerId: request.mcpServerId,
    integrationName: request.integrationName,
    integrationAlias: request.integrationAlias,
    actionName: request.actionName,
    inputHash: request.inputHash,
    idempotencyKey: request.idempotencyKey,
    actorType: options.actorType || request.requestedByType,
    actorId: options.actorId || request.requestedById,
    expiresAt: options.expiresAt || request.expiresAt,
  }
}

export async function findActiveApprovalReceipt(
  db: Database,
  context: ApprovalExecutionContext,
  options: { now?: Date; inputHash?: string; actorType?: string } = {},
): Promise<ApprovalReceipt | null> {
  const inputHash = options.inputHash || await createApprovalInputHash(context)
  const now = nowOr(options.now)
  const conditions = [
    eq(approvalReceipts.orgId, context.orgId),
    eq(approvalReceipts.source, context.source),
    eq(approvalReceipts.integrationName, context.integrationName),
    eq(approvalReceipts.actionName, context.actionName),
    eq(approvalReceipts.inputHash, inputHash),
    gt(approvalReceipts.expiresAt, now),
    isNull(approvalReceipts.consumedAt),
  ]

  if (options.actorType) conditions.push(eq(approvalReceipts.actorType, options.actorType))

  if (context.workspaceId) conditions.push(eq(approvalReceipts.workspaceId, context.workspaceId))
  else conditions.push(isNull(approvalReceipts.workspaceId))

  if (context.endUserId) conditions.push(eq(approvalReceipts.endUserId, context.endUserId))
  else conditions.push(isNull(approvalReceipts.endUserId))

  if (context.mcpServerId) conditions.push(eq(approvalReceipts.mcpServerId, context.mcpServerId))
  else conditions.push(isNull(approvalReceipts.mcpServerId))

  if (context.integrationAlias) conditions.push(eq(approvalReceipts.integrationAlias, context.integrationAlias))
  else conditions.push(isNull(approvalReceipts.integrationAlias))

  if (context.idempotencyKey) conditions.push(eq(approvalReceipts.idempotencyKey, context.idempotencyKey))
  else conditions.push(isNull(approvalReceipts.idempotencyKey))

  const [receipt] = await db
    .select()
    .from(approvalReceipts)
    .where(and(...conditions))
    .limit(1)

  return receipt || null
}

export async function createApprovalReceipt(
  db: Database,
  receipt: ApprovalReceiptInsert,
): Promise<ApprovalReceipt> {
  const [created] = await db.insert(approvalReceipts).values(receipt).returning()
  return created
}

export async function consumeApprovalReceipt(
  db: Database,
  receiptId: string,
  options: { now?: Date; actorType?: string } = {},
): Promise<ApprovalReceipt | null> {
  const now = nowOr(options.now)
  const [updated] = await db
    .update(approvalReceipts)
    .set({ consumedAt: now })
    .where(and(
      eq(approvalReceipts.id, receiptId),
      options.actorType ? eq(approvalReceipts.actorType, options.actorType) : undefined,
      isNull(approvalReceipts.consumedAt),
      gt(approvalReceipts.expiresAt, now),
    ))
    .returning()
  if (!updated) return null
  await db
    .update(approvalRequests)
    .set({ status: 'consumed', consumedAt: now, updatedAt: now })
    .where(eq(approvalRequests.id, updated.approvalRequestId))
  return updated
}

export async function consumeMatchingApprovalReceipt(
  db: Database,
  context: ApprovalExecutionContext,
  options: { now?: Date; inputHash?: string; actorType?: string } = {},
): Promise<ApprovalReceipt | null> {
  const receipt = await findActiveApprovalReceipt(db, context, options)
  if (!receipt) return null
  return consumeApprovalReceipt(db, receipt.id, options)
}
