import { describe, expect, it } from 'vitest'
import { approvalPreviewScope, enabledPoliciesInScope } from '../../../dashboard/src/lib/approval-policy-summary'

describe('app preview approval policy scope', () => {
  it('separates rule checks by identity, Project and workspace', () => {
    const identity = { userId: 'user-a', orgId: 'project-a' }
    const scope = approvalPreviewScope(identity, 'workspace-a')
    expect(approvalPreviewScope({ ...identity }, 'workspace-a')).toBe(scope)
    expect(approvalPreviewScope({ ...identity, userId: 'user-b' }, 'workspace-a')).not.toBe(scope)
    expect(approvalPreviewScope({ ...identity, orgId: 'project-b' }, 'workspace-a')).not.toBe(scope)
    expect(approvalPreviewScope(identity, 'workspace-b')).not.toBe(scope)
    expect(approvalPreviewScope(null, 'workspace-a')).toBeNull()
    expect(approvalPreviewScope(identity)).toBeNull()
  })
  it('counts enabled project-wide and current-workspace rules only', () => {
    const policies = [
      { workspaceId: null, enabled: true },
      { workspaceId: 'workspace-a', enabled: true },
      { workspaceId: 'workspace-b', enabled: true },
      { workspaceId: 'workspace-a', enabled: false },
      { workspaceId: null, enabled: false },
    ]
    expect(enabledPoliciesInScope(policies, 'workspace-a')).toBe(2)
    expect(enabledPoliciesInScope(policies, 'workspace-b')).toBe(2)
    expect(enabledPoliciesInScope(policies, 'workspace-c')).toBe(1)
    expect(enabledPoliciesInScope([], 'workspace-a')).toBe(0)
  })
})
