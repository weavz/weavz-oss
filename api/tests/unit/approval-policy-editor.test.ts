import { describe, expect, it } from 'vitest'
import { approvalPolicyEditorPatch, approvalRuleNeedsScopeConfirmation } from '../../../dashboard/src/lib/approval-policy-editor'
import type { ApprovalPolicy, ApprovalPolicyInput } from '../../../dashboard/src/lib/api'

const policy = {
  id: 'policy', orgId: 'org', workspaceId: 'workspace', name: 'Billing rule', description: null, enabled: true, priority: 0,
  sources: ['mcp_code'], mcpServerIds: ['server-1'], workspaceIntegrationIds: ['instance-1', 'instance-2'],
  integrationAliases: ['billing', 'backup'], integrationNames: ['stripe'], actionNames: ['refund', 'delete_customer'],
  connectionStrategies: [], endUserMode: 'any', decision: 'require_approval', riskMode: 'rules',
  rules: { amountThresholds: [{ path: 'amount', gt: 500 }, { path: 'fee', gte: 5 }], customRule: { preserve: true } },
  approvers: [{ type: 'dashboard_user', userIds: ['reviewer'] }, { type: 'org_role', roles: ['admin'] },
    { type: 'webhook', webhookUrl: 'https://one.example.com' }, { type: 'webhook', webhookUrl: 'https://two.example.com' }, { type: 'end_user' }],
  timeoutSeconds: 600, defaultOnTimeout: 'expire', reuseWindowSeconds: 90, approvalAccessMode: 'dashboard_only',
  metadata: { custom: 'preserve', dashboardTemplate: 'legacy' },
} as unknown as ApprovalPolicy
const selection = { workspaceId: 'workspace', integrationId: 'instance-1', actionName: 'refund', templateId: 'custom' }
function draft(): ApprovalPolicyInput {
  return { name: policy.name, description: '', enabled: true, priority: 0, sources: ['mcp_code'],
    // The All-workspaces editor can open before integration metadata arrives.
    workspaceIntegrationIds: [], integrationAliases: [], integrationNames: [], actionNames: ['refund'], connectionStrategies: [],
    endUserMode: 'any', decision: 'require_approval', riskMode: 'rules',
    rules: { actionCategories: [], amountThresholds: [{ path: 'amount', gte: 500 }], recipientAllowlist: [], recipientDenylist: [], domainAllowlist: [], domainDenylist: [], storagePathPrefixes: [] },
    approvers: [{ type: 'org_role', roles: ['admin'] }, { type: 'webhook', webhookUrl: 'https://one.example.com' }, { type: 'webhook', webhookUrl: 'https://two.example.com' }],
    timeoutSeconds: 600, defaultOnTimeout: 'expire', approvalAccessMode: 'dashboard_only', metadata: { dashboardTemplate: 'custom' } }
}
describe('editing saved access policies', () => {
  it('requires explicit confirmation for every broad scope on a new rule', () => {
    const targeted = { workspaceId: 'workspace', integrationId: 'app', actionName: 'put' }
    expect(approvalRuleNeedsScopeConfirmation(false, targeted)).toBe(false)
    expect(approvalRuleNeedsScopeConfirmation(false, { ...targeted, workspaceId: null })).toBe(true)
    expect(approvalRuleNeedsScopeConfirmation(false, { ...targeted, integrationId: undefined })).toBe(true)
    expect(approvalRuleNeedsScopeConfirmation(false, { ...targeted, actionName: undefined })).toBe(true)
    expect(approvalRuleNeedsScopeConfirmation(false, {})).toBe(true)
  })
  it('preserves intentional wildcard scopes when editing an existing rule', () => {
    expect(approvalRuleNeedsScopeConfirmation(true, {})).toBe(false)
    const broad = { ...policy, workspaceId: null, workspaceIntegrationIds: [], integrationAliases: [], integrationNames: [], actionNames: [] }
    const broadDraft = { ...draft(), workspaceId: undefined, workspaceIntegrationIds: [], integrationAliases: [], integrationNames: [], actionNames: [] }
    expect(approvalPolicyEditorPatch(broad, { ...broadDraft, name: 'Renamed broad rule' }, { workspaceId: null, templateId: 'custom' })).toEqual({ name: 'Renamed broad rule' })
  })
  it('makes no API change for a no-op save, including unrepresented configured values', () => {
    expect(approvalPolicyEditorPatch(policy, draft(), selection)).toEqual({})
  })
  it('does not add broad role reviewers when a policy names specific people only', () => {
    const specific = { ...policy, approvers: [{ type: 'dashboard_user' as const, userIds: ['reviewer'] }] }
    const changed = draft(); changed.approvers = [{ type: 'org_role', roles: [] }]
    expect(approvalPolicyEditorPatch(specific, changed, selection)).toEqual({})
  })
  it('changes only the name without dropping rich scopes, conditions, reviewers or metadata', () => {
    expect(approvalPolicyEditorPatch(policy, { ...draft(), name: 'Renamed' }, selection)).toEqual({ name: 'Renamed' })
  })
  it('keeps strict threshold operators and additional conditions when editing the first amount', () => {
    const changed = draft(); changed.rules!.amountThresholds = [{ path: 'amount', gte: 700 }]
    expect(approvalPolicyEditorPatch(policy, changed, selection)).toEqual({ rules: { ...policy.rules, amountThresholds: [{ path: 'amount', gt: 700 }, { path: 'fee', gte: 5 }] } })
  })
  it('changes role reviewers without deleting explicitly selected people, end users or callbacks', () => {
    const changed = draft(); changed.approvers![0] = { type: 'org_role', roles: ['owner'] }
    expect(approvalPolicyEditorPatch(policy, changed, selection).approvers).toEqual(policy.approvers.map(approver => approver.type === 'org_role' ? { ...approver, roles: ['owner'] } : approver))
  })
  it('allows an intentional target change without resetting unrelated configuration', () => {
    const changed = { ...draft(), workspaceIntegrationIds: ['new-instance'], integrationAliases: ['new-alias'], integrationNames: ['slack'] }
    expect(approvalPolicyEditorPatch(policy, changed, { ...selection, integrationId: 'new-instance' })).toEqual({ workspaceIntegrationIds: ['new-instance'], integrationAliases: ['new-alias'], integrationNames: ['slack'] })
  })
  it('retains a configured zero priority and clears a description only when requested', () => {
    expect(approvalPolicyEditorPatch({ ...policy, description: 'Old' }, draft(), selection)).toEqual({ description: '' })
  })
})
