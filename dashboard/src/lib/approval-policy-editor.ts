import type { ApprovalPolicy, ApprovalPolicyInput } from './api'

type PolicyPatch = Omit<Partial<ApprovalPolicyInput>, 'workspaceId'> & { workspaceId?: string | null }
type Selection = { workspaceId: string | null; integrationId?: string; actionName?: string; templateId: string }
const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right)

export function approvalRuleNeedsScopeConfirmation(isEditing: boolean, selection: {
  workspaceId?: string | null; integrationId?: string; actionName?: string
}) {
  return !isEditing && (!selection.workspaceId || !selection.integrationId || !selection.actionName)
}

// The simple editor exposes one integration/action and one amount condition.
// Unrepresented API configuration remains intact unless its visible control is
// deliberately changed. Only changed top-level fields belong in a PATCH.
export function approvalPolicyEditorPatch(policy: ApprovalPolicy, draft: ApprovalPolicyInput, selection: Selection): PolicyPatch {
  const next: PolicyPatch = { ...draft, workspaceId: selection.workspaceId }
  const sameTarget = selection.workspaceId === policy.workspaceId
    && (selection.integrationId || null) === (policy.workspaceIntegrationIds[0] || null)
  if (sameTarget) {
    next.workspaceIntegrationIds = policy.workspaceIntegrationIds
    next.integrationAliases = policy.integrationAliases
    next.integrationNames = policy.integrationNames
  }
  if ((selection.actionName || null) === (policy.actionNames[0] || null)) next.actionNames = policy.actionNames

  const rules = { ...policy.rules }
  for (const key of ['actionCategories', 'recipientAllowlist', 'recipientDenylist', 'domainAllowlist', 'domainDenylist', 'storagePathPrefixes'] as const) {
    const value = draft.rules?.[key] || []
    if (!same(value, policy.rules[key] || [])) rules[key] = value
  }
  const priorAmount = policy.rules.amountThresholds?.[0]
  const amount = draft.rules?.amountThresholds?.[0]
  if (!same(amount ? [amount.path, amount.gte ?? amount.gt] : null, priorAmount ? [priorAmount.path, priorAmount.gte ?? priorAmount.gt] : null)) {
    rules.amountThresholds = [
      ...(amount ? [{ path: amount.path, ...(priorAmount?.gt !== undefined && priorAmount.gte === undefined ? { gt: amount.gte ?? amount.gt } : { gte: amount.gte ?? amount.gt }) }] : []),
      ...(policy.rules.amountThresholds?.slice(1) || []),
    ]
  }
  next.rules = rules

  const priorRole = policy.approvers.find(approver => approver.type === 'org_role')
  const draftRole = draft.approvers?.find(approver => approver.type === 'org_role')
  const rolesChanged = !same(draftRole?.roles || [], priorRole?.roles || [])
  let approvers = [...policy.approvers]
  if (rolesChanged && draftRole) {
    const index = approvers.findIndex(approver => approver.type === 'org_role')
    if (index < 0) approvers.push(draftRole)
    else approvers[index] = { ...approvers[index], roles: draftRole.roles }
  }
  const urls = (values: typeof approvers) => values.filter(approver => approver.type === 'webhook').map(approver => approver.webhookUrl)
  if (!same(urls(draft.approvers || []), urls(policy.approvers))) {
    approvers = [...approvers.filter(approver => approver.type !== 'webhook'), ...(draft.approvers || []).filter(approver => approver.type === 'webhook')]
  }
  next.approvers = approvers
  next.metadata = selection.templateId === 'custom' ? policy.metadata ?? undefined : { ...policy.metadata, dashboardTemplate: selection.templateId }
  if ((draft.description || '') === (policy.description || '')) next.description = policy.description ?? undefined

  return Object.fromEntries(Object.entries(next).filter(([key, value]) => value !== undefined && !same(value, policy[key as keyof ApprovalPolicy]))) as PolicyPatch
}
