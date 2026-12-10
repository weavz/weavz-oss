import { describe, it, expect } from 'vitest'
import { persistenceScopeLabel } from '@weavz/core/workspace-integration-settings'
import { resolveStoragePath } from '@weavz/core/storage'
import { buildAdvancedCodeSandboxId } from '@weavz/core/sandbox'

/**
 * End-user scoped persistence tests.
 *
 * Verifies the explicit scope-based resolution:
 * 1. scope='external' + externalId → custom namespace scope (ext:)
 * 2. scope='end_user' + endUserId + workspaceId → current-end-user scope (user:)
 * 3. scope='workspace' → shared workspace scope (workspace:)
 * 4. scope=undefined (default 'end_user') + endUserId → current-end-user scope
 * 5. scope=undefined (default 'end_user') without endUserId → fails closed
 */

describe('KV Store contextId resolution', () => {
  // Inline the resolveContextId logic to test it (same logic as in execute.ts)
  function resolveContextId(
    workspaceId: string | undefined,
    endUserId: string | undefined,
    orgId: string,
    scope?: string,
    externalId?: string,
  ): string {
    const effectiveScope = scope || 'end_user'
    const scopeLabel = persistenceScopeLabel(effectiveScope)
    if (effectiveScope === 'external') {
      if (!workspaceId) throw new Error(`workspaceId is required when Persistence Scope is "${scopeLabel}"`)
      if (!externalId) throw new Error(`Namespace Key is required when Persistence Scope is "${scopeLabel}"`)
      return `ext:${workspaceId}:${externalId}`
    }
    if (effectiveScope === 'workspace') {
      if (!workspaceId) throw new Error(`workspaceId is required when Persistence Scope is "${scopeLabel}"`)
      return `workspace:${workspaceId}`
    }
    if (effectiveScope === 'end_user') {
      if (!workspaceId) throw new Error(`workspaceId is required when Persistence Scope is "${scopeLabel}"`)
      if (!endUserId) throw new Error(`endUserId is required when Persistence Scope is "${scopeLabel}"`)
      return `user:${workspaceId}:${endUserId}`
    }
    throw new Error(`Unsupported Persistence Scope: ${effectiveScope}`)
  }

  it('should return ext: scope when scope=external with externalId', () => {
    expect(resolveContextId('ws-1', 'eu-1', 'org-1', 'external', 'custom-id')).toBe('ext:ws-1:custom-id')
  })

  it('should return user: scope when scope=end_user with endUserId and workspaceId', () => {
    expect(resolveContextId('ws-1', 'eu-1', 'org-1', 'end_user')).toBe('user:ws-1:eu-1')
  })

  it('should return workspace: scope when scope=workspace', () => {
    expect(resolveContextId('ws-1', 'eu-1', 'org-1', 'workspace')).toBe('workspace:ws-1')
  })

  it('should default to current-end-user scope when scope omitted and endUserId present', () => {
    expect(resolveContextId('ws-1', 'eu-1', 'org-1')).toBe('user:ws-1:eu-1')
  })

  it('should fail closed when scope omitted and no endUserId', () => {
    expect(() => resolveContextId('ws-1', undefined, 'org-1')).toThrow('endUserId is required')
  })

  it('should fail closed when scope=end_user but no endUserId', () => {
    expect(() => resolveContextId('ws-1', undefined, 'org-1', 'end_user')).toThrow('endUserId is required')
  })

  it('should fail closed when no workspaceId or endUserId', () => {
    expect(() => resolveContextId(undefined, undefined, 'org-1')).toThrow('workspaceId is required')
  })

  it('should ignore endUserId when scope=workspace', () => {
    expect(resolveContextId('ws-1', 'eu-1', 'org-1', 'workspace')).toBe('workspace:ws-1')
  })

  it('should throw when scope=external but externalId is missing', () => {
    expect(() => resolveContextId('ws-1', 'eu-1', 'org-1', 'external')).toThrow('Namespace Key is required')
    expect(() => resolveContextId('ws-1', 'eu-1', 'org-1', 'external', '')).toThrow('Namespace Key is required')
  })
})

describe('Storage path end-user scoping', () => {
  const orgId = 'org-1'
  const workspaceId = 'ws-1'
  const endUserId = 'eu-abc-123'

  it('should use user/ path when endUserId present', () => {
    const path = resolveStoragePath(orgId, workspaceId, undefined, 'file.txt', endUserId)
    expect(path).toBe('storage/org-1/user/ws-1/eu-abc-123/file.txt')
  })

  it('should use workspace/ path when endUserId absent', () => {
    const path = resolveStoragePath(orgId, workspaceId, undefined, 'file.txt')
    expect(path).toBe('storage/org-1/workspace/ws-1/file.txt')
  })

  it('should use ext/ path when persistenceId overrides endUserId', () => {
    const path = resolveStoragePath(orgId, workspaceId, 'custom', 'file.txt', endUserId)
    expect(path).toBe('storage/org-1/ext/ws-1/custom/file.txt')
  })

  it('should use org/ fallback when endUserId present but no workspaceId', () => {
    const path = resolveStoragePath(orgId, null, undefined, 'file.txt', endUserId)
    expect(path).toBe('storage/org-1/org/file.txt')
  })
})

describe('Advanced Code sandbox ID scoping', () => {
  it('should include endUserId scope in persistent sandbox ID', async () => {
    const workspaceOnly = await buildAdvancedCodeSandboxId('ws-1', undefined, true)
    const userScoped = await buildAdvancedCodeSandboxId('ws-1', 'eu-1', true)
    expect(userScoped).not.toBe(workspaceOnly)
    expect(userScoped).toMatch(/^weavz-adv-[a-f0-9]{16}-u-[a-f0-9]{16}$/)
  })

  it('should omit endUserId scope from persistent sandbox ID when not provided', async () => {
    const id = await buildAdvancedCodeSandboxId('ws-1', undefined, true)
    expect(id).toMatch(/^weavz-adv-[a-f0-9]{16}$/)
  })

  it('should keep ephemeral sandbox IDs short and random', async () => {
    const first = await buildAdvancedCodeSandboxId('ws-1', 'eu-1', false)
    const second = await buildAdvancedCodeSandboxId('ws-1', 'eu-1', false)
    expect(first).toMatch(/^weavz-adv-[a-f0-9]{16}-[a-f0-9]{12}$/)
    expect(first.length).toBeLessThanOrEqual(63)
    expect(second).not.toBe(first)
  })
})
