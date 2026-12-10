import { and, eq } from 'drizzle-orm'
import { approvalRequests } from '@weavz/core/db'
import type { Runtime } from '@weavz/core/providers'
import {
  approvalAccessModeAllowsDashboard,
  approvalAccessModeAllowsHostedLinks,
  generateStableApprovalLinkToken,
  hostedApprovalUrlForRequest,
  normalizeApprovalAccessMode,
} from '@weavz/core/approvals'

type ApprovalRequestLike = {
  id: string
  status: string
  approvalUrl?: string | null
  approvalAccessMode?: string | null
  approvalTokenExpiresAt?: Date | null
  expiresAt: Date
}

export function dashboardApprovalUrlForRequest(request: ApprovalRequestLike): string | null {
  return approvalAccessModeAllowsDashboard(request.approvalAccessMode)
    ? request.approvalUrl || null
    : null
}

export async function hostedApprovalUrlForPendingRequest(
  runtime: Runtime,
  request: ApprovalRequestLike,
): Promise<string | null> {
  if (!runtime.config.publicUrl || request.status !== 'pending') return null
  if (!approvalAccessModeAllowsHostedLinks(request.approvalAccessMode)) return null

  const tokenExpiresAt = request.approvalTokenExpiresAt || request.expiresAt
  const token = await generateStableApprovalLinkToken(runtime.config.encryptionKey, request.id, tokenExpiresAt)
  const [updated] = await runtime.db.update(approvalRequests)
    .set({
      approvalTokenExpiresAt: tokenExpiresAt,
      updatedAt: new Date(),
    })
    .where(and(
      eq(approvalRequests.id, request.id),
      eq(approvalRequests.status, 'pending'),
    ))
    .returning({ id: approvalRequests.id })

  if (!updated) return null
  return hostedApprovalUrlForRequest(runtime.config.publicUrl, request.id, token) || null
}

export async function approvalUrlsForRequest(runtime: Runtime, request: ApprovalRequestLike) {
  const hostedApprovalUrl = await hostedApprovalUrlForPendingRequest(runtime, request)
  const dashboardUrl = dashboardApprovalUrlForRequest(request)
  return {
    approvalAccessMode: normalizeApprovalAccessMode(request.approvalAccessMode),
    approvalUrl: hostedApprovalUrl || dashboardUrl,
    hostedApprovalUrl,
    dashboardUrl,
  }
}
