/** Counts enabled Project-wide and exact-workspace policies, not policies matching a particular action. */
export function enabledPoliciesInScope(
  policies: readonly { workspaceId: string | null; enabled: boolean }[],
  workspaceId: string,
): number {
  return policies.filter(policy => policy.enabled && (policy.workspaceId === null || policy.workspaceId === workspaceId)).length
}
export function approvalPreviewScope(identity: { userId: string; orgId: string } | null, workspaceId?: string): string | null {
  return identity && workspaceId ? JSON.stringify([identity.userId, identity.orgId, workspaceId]) : null
}
