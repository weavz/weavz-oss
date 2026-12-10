export const approvalSources = ['rest', 'sdk', 'mcp_tools', 'mcp_code', 'playground', 'trigger'] as const
export type ApprovalSource = typeof approvalSources[number]

export const approvalRequestStatuses = ['pending', 'approved', 'rejected', 'expired', 'canceled', 'consumed'] as const
export type ApprovalRequestStatus = typeof approvalRequestStatuses[number]

export const approvalDecisionValues = ['approved', 'rejected', 'canceled', 'expired'] as const
export type ApprovalDecision = typeof approvalDecisionValues[number]

export const approvalPolicyDecisions = ['require_approval', 'notify_only', 'block', 'auto_approve'] as const
export type ApprovalPolicyDecision = typeof approvalPolicyDecisions[number]

export const approvalRiskModes = ['always', 'rules', 'model_assisted'] as const
export type ApprovalRiskMode = typeof approvalRiskModes[number]

export const approvalEndUserModes = ['any', 'end_user_present', 'no_end_user'] as const
export type ApprovalEndUserMode = typeof approvalEndUserModes[number]

export const approvalTimeoutDecisions = ['reject', 'expire'] as const
export type ApprovalTimeoutDecision = typeof approvalTimeoutDecisions[number]

export const approvalAccessModes = ['dashboard_only', 'dashboard_and_hosted_link', 'hosted_link_only'] as const
export type ApprovalAccessMode = typeof approvalAccessModes[number]

export const approvalActivityTypes = [
  'approval.requested',
  'approval.approved',
  'approval.rejected',
  'approval.canceled',
  'approval.expired',
  'approval.consumed',
  'approval.policy.created',
  'approval.policy.updated',
  'approval.policy.deleted',
] as const
export type ApprovalActivityType = typeof approvalActivityTypes[number]

export type ApprovalMcpMode = 'TOOLS' | 'CODE'
export type ApprovalMcpAuthMode = 'oauth' | 'bearer' | 'oauth_and_bearer'
export type ApprovalConnectionStrategy = 'fixed' | 'per_user' | 'per_user_with_fallback'

export interface ApprovalApproverSpec {
  type: 'org_role' | 'dashboard_user' | 'end_user' | 'webhook'
  roles?: Array<'owner' | 'admin' | 'member'>
  userIds?: string[]
  webhookUrl?: string
}

export interface ApprovalPolicyRuleSet {
  actionCategories?: string[]
  amountThresholds?: Array<{ path: string; gte?: number; gt?: number }>
  recipientAllowlist?: string[]
  recipientDenylist?: string[]
  domainAllowlist?: string[]
  domainDenylist?: string[]
  storagePathPrefixes?: string[]
}

export interface ApprovalExecutionContext {
  orgId: string
  workspaceId?: string | null
  endUserId?: string | null
  source: ApprovalSource
  mcpServerId?: string | null
  mcpMode?: ApprovalMcpMode | null
  mcpAuthMode?: ApprovalMcpAuthMode | null
  workspaceIntegrationId?: string | null
  integrationName: string
  integrationAlias?: string | null
  actionName: string
  connectionStrategy?: ApprovalConnectionStrategy | null
  connectionScopeSummary?: string | null
  partialIds?: string[]
  enforcedKeys?: string[]
  actionCategories?: string[]
  input: unknown
  idempotencyKey?: string | null
  externalCorrelationId?: string | null
  requestedByType?: string | null
  requestedById?: string | null
}

export type ApprovalEvaluationDecision = 'allow' | ApprovalPolicyDecision

export interface ApprovalPolicyEvaluationInput {
  id: string
  name: string
  enabled: boolean
  priority: number
  sources?: unknown
  mcpServerIds?: unknown
  workspaceIntegrationIds?: unknown
  integrationAliases?: unknown
  integrationNames?: unknown
  actionNames?: unknown
  connectionStrategies?: unknown
  endUserMode?: string
  decision: ApprovalPolicyDecision
  riskMode?: ApprovalRiskMode
  rules?: unknown
  approvers?: unknown
  timeoutSeconds?: number
  defaultOnTimeout?: string
  reuseWindowSeconds?: number | null
  approvalAccessMode?: ApprovalAccessMode | string | null
}

export interface ApprovalPolicyMatch {
  policy: ApprovalPolicyEvaluationInput
  reasons: string[]
}

export interface ApprovalEvaluationResult {
  decision: ApprovalEvaluationDecision
  matchedPolicy?: ApprovalPolicyEvaluationInput
  matches: ApprovalPolicyMatch[]
  reasons: string[]
}

export interface ApprovalInputPreview {
  value: unknown
  redactedPaths: string[]
  truncated: boolean
}
