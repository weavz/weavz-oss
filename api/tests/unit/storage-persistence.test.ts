import { describe, it, expect } from 'vitest'
import { normalizeExternalIdSegment, resolveStoragePath, sanitizePath } from '@weavz/core/storage'

describe('sanitizePath', () => {
  it('should strip .. segments', () => {
    expect(sanitizePath('../../evil')).toBe('evil')
  })

  it('should strip . segments', () => {
    expect(sanitizePath('./foo/./bar')).toBe('foo/bar')
  })

  it('should strip empty segments (double slashes)', () => {
    expect(sanitizePath('foo//bar///baz')).toBe('foo/bar/baz')
  })

  it('should strip mixed traversal sequences', () => {
    expect(sanitizePath('../../other-org/../secrets.json')).toBe('other-org/secrets.json')
  })

  it('should return empty string for only traversal segments', () => {
    expect(sanitizePath('../../../..')).toBe('')
  })

  it('should return empty string for empty input', () => {
    expect(sanitizePath('')).toBe('')
  })

  it('should preserve normal paths', () => {
    expect(sanitizePath('data/users/list.json')).toBe('data/users/list.json')
  })

  it('should preserve single segment', () => {
    expect(sanitizePath('file.txt')).toBe('file.txt')
  })
})

describe('resolveStoragePath', () => {
  const orgId = 'org-123'
  const workspaceId = 'proj-456'

  it('should use shared workspace path when workspaceId provided', () => {
    const path = resolveStoragePath(orgId, workspaceId, undefined, 'config.json')
    expect(path).toBe('storage/org-123/workspace/proj-456/config.json')
  })

  it('should use custom namespace path when persistenceId provided', () => {
    const path = resolveStoragePath(orgId, workspaceId, 'ext-789', 'data.csv')
    expect(path).toBe('storage/org-123/ext/proj-456/ext-789/data.csv')
  })

  it('should prefer persistenceId over workspaceId', () => {
    const path = resolveStoragePath(orgId, workspaceId, 'custom-scope', 'file.txt')
    expect(path).toBe('storage/org-123/ext/proj-456/custom-scope/file.txt')
  })

  it('should use org fallback when no workspaceId or persistenceId', () => {
    const path = resolveStoragePath(orgId, null, undefined, 'global.json')
    expect(path).toBe('storage/org-123/org/global.json')
  })

  it('should use org fallback when workspaceId is undefined', () => {
    const path = resolveStoragePath(orgId, undefined, undefined, 'test.txt')
    expect(path).toBe('storage/org-123/org/test.txt')
  })

  it('should handle nested paths', () => {
    const path = resolveStoragePath(orgId, workspaceId, undefined, 'data/users/list.json')
    expect(path).toBe('storage/org-123/workspace/proj-456/data/users/list.json')
  })

  it('should handle empty path', () => {
    const path = resolveStoragePath(orgId, workspaceId, undefined, '')
    expect(path).toBe('storage/org-123/workspace/proj-456/')
  })

  it('should handle empty persistenceId as falsy (falls through to workspace)', () => {
    // Empty string is falsy in JS, so it falls through to workspaceId
    const path = resolveStoragePath(orgId, workspaceId, '', 'file.txt')
    expect(path).toBe('storage/org-123/workspace/proj-456/file.txt')
  })

  // Path traversal prevention tests
  it('should strip .. from path to prevent traversal', () => {
    const path = resolveStoragePath(orgId, workspaceId, undefined, '../../other-org/secrets.json')
    expect(path).toBe('storage/org-123/workspace/proj-456/other-org/secrets.json')
    expect(path).not.toContain('..')
  })

  it('should reject traversal in persistenceId to prevent external-id collisions', () => {
    expect(() => resolveStoragePath(orgId, workspaceId, '../../other-org', 'file.txt'))
      .toThrow('Namespace Key must be a single safe path segment')
  })

  it('should strip . segments from path', () => {
    const path = resolveStoragePath(orgId, workspaceId, undefined, './foo/./bar.json')
    expect(path).toBe('storage/org-123/workspace/proj-456/foo/bar.json')
  })

  it('should handle deeply nested traversal attempt', () => {
    const path = resolveStoragePath(orgId, workspaceId, undefined, 'a/../../../b/../c')
    expect(path).toBe('storage/org-123/workspace/proj-456/a/b/c')
  })

  it('should reject traversal in persistenceId even when path is also unsafe', () => {
    expect(() => resolveStoragePath(orgId, null, '../evil', '../../secrets'))
      .toThrow('Namespace Key must be a single safe path segment')
  })

  // End-user scoped persistence tests
  it('should use end-user scope when endUserId and workspaceId provided', () => {
    const path = resolveStoragePath(orgId, workspaceId, undefined, 'file.txt', 'user-abc')
    expect(path).toBe('storage/org-123/user/proj-456/user-abc/file.txt')
  })

  it('should prefer persistenceId over endUserId', () => {
    const path = resolveStoragePath(orgId, workspaceId, 'custom', 'file.txt', 'user-abc')
    expect(path).toBe('storage/org-123/ext/proj-456/custom/file.txt')
  })

  it('should fall back to org scope when endUserId provided but no workspaceId', () => {
    const path = resolveStoragePath(orgId, null, undefined, 'file.txt', 'user-abc')
    expect(path).toBe('storage/org-123/org/file.txt')
  })

  it('should handle nested paths with end-user scope', () => {
    const path = resolveStoragePath(orgId, workspaceId, undefined, 'data/users/list.json', 'user-abc')
    expect(path).toBe('storage/org-123/user/proj-456/user-abc/data/users/list.json')
  })

  it('should handle empty path with end-user scope', () => {
    const path = resolveStoragePath(orgId, workspaceId, undefined, '', 'user-abc')
    expect(path).toBe('storage/org-123/user/proj-456/user-abc/')
  })
})

describe('normalizeExternalIdSegment', () => {
  it('preserves safe opaque external IDs', () => {
    expect(normalizeExternalIdSegment('agent-project-1')).toBe('agent-project-1')
  })

  it('rejects slash and traversal-looking external IDs instead of collapsing them', () => {
    for (const value of ['a/b', 'a//b', 'a/./b', '../customer', '.', '..', '', '  ', 'x'.repeat(129)]) {
      expect(() => normalizeExternalIdSegment(value)).toThrow('Namespace Key must be a single safe path segment')
    }
  })
})
