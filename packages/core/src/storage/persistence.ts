/**
 * Storage path resolution for persistent storage scoping.
 *
 * Scoping priority:
 * 1. persistenceId provided → external scope: storage/{orgId}/ext/{workspaceId}/{persistenceId}/{path}
 * 2. endUserId + workspaceId → end-user scope: storage/{orgId}/user/{workspaceId}/{endUserId}/{path}
 * 3. workspaceId only → workspace scope: storage/{orgId}/workspace/{workspaceId}/{path}
 * 4. Org fallback: storage/{orgId}/org/{path}
 */

/**
 * Strips traversal segments (.., .) and empty segments from a path.
 * Prevents namespace escape via path traversal in user-supplied inputs.
 */
export function sanitizePath(input: string): string {
  return input
    .split('/')
    .filter(segment => segment !== '..' && segment !== '.' && segment !== '')
    .join('/')
}

export function normalizeExternalIdSegment(input: string): string {
  const value = input.trim()
  if (
    !value ||
    value.length > 128 ||
    value === '.' ||
    value === '..' ||
    value.includes('/') ||
    value.includes('\\') ||
    /[\u0000-\u001f\u007f]/.test(value)
  ) {
    throw new Error('Namespace Key must be a single safe path segment')
  }
  return value
}

export function resolveStoragePath(
  orgId: string,
  workspaceId: string | null | undefined,
  persistenceId: string | undefined,
  path: string,
  endUserId?: string,
): string {
  const safePath = sanitizePath(path)
  if (persistenceId) {
    const safeId = normalizeExternalIdSegment(persistenceId)
    if (workspaceId) {
      return `storage/${orgId}/ext/${workspaceId}/${safeId}/${safePath}`
    }
    return `storage/${orgId}/ext/${safeId}/${safePath}`
  }
  if (endUserId && workspaceId) {
    return `storage/${orgId}/user/${workspaceId}/${endUserId}/${safePath}`
  }
  if (workspaceId) return `storage/${orgId}/workspace/${workspaceId}/${safePath}`
  return `storage/${orgId}/org/${safePath}`
}
