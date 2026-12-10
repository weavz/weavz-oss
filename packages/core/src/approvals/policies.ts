import { and, asc, eq, isNull, or } from 'drizzle-orm'
import type { Database } from '../db/client'
import { approvalPolicies } from '../db/schema'
import type { ApprovalExecutionContext, ApprovalPolicyEvaluationInput } from './types'

export type ApprovalPolicy = typeof approvalPolicies.$inferSelect

export async function loadCandidateApprovalPolicies(
  db: Database,
  context: Pick<ApprovalExecutionContext, 'orgId' | 'workspaceId'>,
): Promise<ApprovalPolicyEvaluationInput[]> {
  const workspaceCondition = context.workspaceId
    ? or(isNull(approvalPolicies.workspaceId), eq(approvalPolicies.workspaceId, context.workspaceId))
    : isNull(approvalPolicies.workspaceId)

  const rows = await db
    .select()
    .from(approvalPolicies)
    .where(and(
      eq(approvalPolicies.orgId, context.orgId),
      eq(approvalPolicies.enabled, true),
      workspaceCondition,
    ))
    .orderBy(asc(approvalPolicies.priority), asc(approvalPolicies.createdAt))

  return rows.map(row => ({
    id: row.id,
    name: row.name,
    enabled: row.enabled,
    priority: row.priority,
    sources: row.sources,
    mcpServerIds: row.mcpServerIds,
    workspaceIntegrationIds: row.workspaceIntegrationIds,
    integrationAliases: row.integrationAliases,
    integrationNames: row.integrationNames,
    actionNames: row.actionNames,
    connectionStrategies: row.connectionStrategies,
    endUserMode: row.endUserMode,
    decision: row.decision,
    riskMode: row.riskMode,
    rules: row.rules,
    approvers: row.approvers,
    timeoutSeconds: row.timeoutSeconds,
    defaultOnTimeout: row.defaultOnTimeout,
    reuseWindowSeconds: row.reuseWindowSeconds,
    approvalAccessMode: row.approvalAccessMode,
  }))
}
