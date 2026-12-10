import { describe, it, expect } from 'vitest'
import { checkWorkspaceAccess, getAllowedWorkspaceIds, requireOrgScope, type AuthContext } from '@weavz/core/auth'

const sessionAuth: AuthContext = { orgId: 'org-1', userId: 'user-1', authMethod: 'session' }
const serviceKeyAuth: AuthContext = { orgId: 'org-1', authMethod: 'service_key' }
const mcpBearerAuth: AuthContext = { orgId: 'org-1', authMethod: 'mcp_bearer', mcpServerId: 'mcp-1' }
const apiKeyOrgScope: AuthContext = { orgId: 'org-1', authMethod: 'api_key', permissions: { scope: 'org' } }
const apiKeyNullPerms: AuthContext = { orgId: 'org-1', authMethod: 'api_key', permissions: null }
const apiKeyNoPerms: AuthContext = { orgId: 'org-1', authMethod: 'api_key' }
const apiKeyWorkspaceScope: AuthContext = {
  orgId: 'org-1',
  authMethod: 'api_key',
  permissions: { scope: 'workspace', workspaceIds: ['proj-1', 'proj-2'] },
}

describe('API Key Scoping Helpers', () => {
  describe('checkWorkspaceAccess', () => {
    it('should allow session auth for any workspace', () => {
      expect(checkWorkspaceAccess(sessionAuth, 'proj-x')).toEqual({ allowed: true })
    })

    it('should allow service_key auth for any workspace', () => {
      expect(checkWorkspaceAccess(serviceKeyAuth, 'proj-x')).toEqual({ allowed: true })
    })

    it('should allow mcp_bearer auth for any workspace', () => {
      expect(checkWorkspaceAccess(mcpBearerAuth, 'proj-x')).toEqual({ allowed: true })
    })

    it('should allow undefined authContext', () => {
      expect(checkWorkspaceAccess(undefined, 'proj-x')).toEqual({ allowed: true })
    })

    it('should allow api_key with null permissions', () => {
      expect(checkWorkspaceAccess(apiKeyNullPerms, 'proj-x')).toEqual({ allowed: true })
    })

    it('should allow api_key with undefined permissions', () => {
      expect(checkWorkspaceAccess(apiKeyNoPerms, 'proj-x')).toEqual({ allowed: true })
    })

    it('should allow api_key with scope=org', () => {
      expect(checkWorkspaceAccess(apiKeyOrgScope, 'proj-x')).toEqual({ allowed: true })
    })

    it('should allow api_key with scope=workspace when workspaceId matches', () => {
      expect(checkWorkspaceAccess(apiKeyWorkspaceScope, 'proj-1')).toEqual({ allowed: true })
      expect(checkWorkspaceAccess(apiKeyWorkspaceScope, 'proj-2')).toEqual({ allowed: true })
    })

    it('should block api_key with scope=workspace when workspaceId does not match', () => {
      const result = checkWorkspaceAccess(apiKeyWorkspaceScope, 'proj-999')
      expect(result.allowed).toBe(false)
      if (!result.allowed) {
        expect(result.error).toContain('does not have access')
      }
    })

    it('should block api_key with scope=workspace when no workspaceId provided', () => {
      const result = checkWorkspaceAccess(apiKeyWorkspaceScope, undefined)
      expect(result.allowed).toBe(false)
      if (!result.allowed) {
        expect(result.error).toContain('requires a workspaceId')
      }
    })
  })

  describe('getAllowedWorkspaceIds', () => {
    it('should return null for session auth', () => {
      expect(getAllowedWorkspaceIds(sessionAuth)).toBeNull()
    })

    it('should return null for service_key auth', () => {
      expect(getAllowedWorkspaceIds(serviceKeyAuth)).toBeNull()
    })

    it('should return null for mcp_bearer auth', () => {
      expect(getAllowedWorkspaceIds(mcpBearerAuth)).toBeNull()
    })

    it('should return null for undefined authContext', () => {
      expect(getAllowedWorkspaceIds(undefined)).toBeNull()
    })

    it('should return null for api_key with null permissions', () => {
      expect(getAllowedWorkspaceIds(apiKeyNullPerms)).toBeNull()
    })

    it('should return null for api_key with undefined permissions', () => {
      expect(getAllowedWorkspaceIds(apiKeyNoPerms)).toBeNull()
    })

    it('should return null for api_key with scope=org', () => {
      expect(getAllowedWorkspaceIds(apiKeyOrgScope)).toBeNull()
    })

    it('should return workspaceIds for api_key with scope=workspace', () => {
      expect(getAllowedWorkspaceIds(apiKeyWorkspaceScope)).toEqual(['proj-1', 'proj-2'])
    })

    it('fails closed for persisted workspace scope without workspaceIds', () => {
      const malformed: AuthContext = { orgId: 'org-1', authMethod: 'api_key', permissions: { scope: 'workspace' } }
      expect(getAllowedWorkspaceIds(malformed)).toEqual([])
      expect(checkWorkspaceAccess(malformed, 'proj-1').allowed).toBe(false)
    })
  })

  describe('requireOrgScope', () => {
    it('should allow session auth', () => {
      expect(requireOrgScope(sessionAuth)).toEqual({ allowed: true })
    })

    it('should allow service_key auth', () => {
      expect(requireOrgScope(serviceKeyAuth)).toEqual({ allowed: true })
    })

    it('should allow mcp_bearer auth', () => {
      expect(requireOrgScope(mcpBearerAuth)).toEqual({ allowed: true })
    })

    it('should allow undefined authContext', () => {
      expect(requireOrgScope(undefined)).toEqual({ allowed: true })
    })

    it('should allow api_key with null permissions', () => {
      expect(requireOrgScope(apiKeyNullPerms)).toEqual({ allowed: true })
    })

    it('should allow api_key with undefined permissions', () => {
      expect(requireOrgScope(apiKeyNoPerms)).toEqual({ allowed: true })
    })

    it('should allow api_key with scope=org', () => {
      expect(requireOrgScope(apiKeyOrgScope)).toEqual({ allowed: true })
    })

    it('should block api_key with scope=workspace', () => {
      const result = requireOrgScope(apiKeyWorkspaceScope)
      expect(result.allowed).toBe(false)
      if (!result.allowed) {
        expect(result.error).toContain('org-wide API key')
        expect(result.error).toContain('Workspace-scoped keys cannot access')
      }
    })
  })
})
