type GuideIdentity = { userId: string; orgId: string }
export type ClientGuideProgress = { clientId: string; clientName: string }
export function clientSetupScopeKey(endpoint: string, identity: GuideIdentity | null, workspaceId?: string) {
  return JSON.stringify([endpoint, identity?.userId ?? null, identity?.orgId ?? null, workspaceId ?? null])
}
function key(identity: GuideIdentity | null, workspaceId: string) {
  return identity && workspaceId ? `weavz:client-guide:v1:${identity.userId}:${identity.orgId}:${workspaceId}` : ''
}
export function readClientGuideProgress(identity: GuideIdentity | null, workspaceId: string): ClientGuideProgress | null {
  const storageKey = key(identity, workspaceId)
  if (!storageKey) return null
  try {
    const value: unknown = JSON.parse(localStorage.getItem(storageKey) || 'null')
    if (!value || typeof value !== 'object') return null
    const candidate = value as Record<string, unknown>
    if (typeof candidate.clientId !== 'string' || typeof candidate.clientName !== 'string' || !candidate.clientId || !candidate.clientName || candidate.clientId.length > 80 || candidate.clientName.length > 100) return null
    return { clientId: candidate.clientId, clientName: candidate.clientName }
  } catch { return null }
}
export function writeClientGuideProgress(identity: GuideIdentity | null, workspaceId: string, progress: ClientGuideProgress) {
  const storageKey = key(identity, workspaceId)
  if (!storageKey) return
  try { localStorage.setItem(storageKey, JSON.stringify(progress)) } catch { /* Setup still works without storage. */ }
}
