import { afterEach, describe, it, expect, vi } from 'vitest'
import { generatePortalUrl, generateAuthErrorMessage, isRecoverableConnectionAuthError } from '../../src/lib/mcp/auth-error'
import { createMockDb } from '../helpers'

const ENCRYPTION_KEY = 'test-encryption-key'

afterEach(() => {
  vi.useRealTimers()
})

describe('isRecoverableConnectionAuthError', () => {
  it('detects provider auth failures returned during action execution', () => {
    expect(isRecoverableConnectionAuthError('Action gmail/list_messages failed: Invalid token')).toBe(true)
    expect(isRecoverableConnectionAuthError('OAuth2 token expired for gmail. Please re-authenticate.')).toBe(true)
    expect(isRecoverableConnectionAuthError('Provider returned 401 Unauthorized')).toBe(true)
    expect(isRecoverableConnectionAuthError('Action gmail/list_messages failed: missing maxResults')).toBe(false)
  })
})

// ============================================================================
// generatePortalUrl
// ============================================================================

describe('generatePortalUrl', () => {
  it('returns null when mcpServer has no endUserId', async () => {
    const db = createMockDb()
    const result = await generatePortalUrl(db, 'http://localhost:3000', ENCRYPTION_KEY, {
      id: '00000000-0000-0000-0000-000000000001',
      orgId: 'org-1',
      workspaceId: '00000000-0000-0000-0000-000000000002',
      endUserId: null,
      name: 'test',
      description: null,
      bearerTokenHash: 'abc',
      mode: 'TOOLS',
      createdBy: 'user1',
      createdAt: new Date(),
      updatedAt: new Date(),
    } as any)
    expect(result).toBeNull()
  })

  it('returns null when mcpServer has no workspaceId', async () => {
    const db = createMockDb()
    const result = await generatePortalUrl(db, 'http://localhost:3000', ENCRYPTION_KEY, {
      id: '00000000-0000-0000-0000-000000000001',
      orgId: 'org-1',
      workspaceId: null,
      endUserId: '00000000-0000-0000-0000-000000000003',
      name: 'test',
      description: null,
      bearerTokenHash: 'abc',
      mode: 'TOOLS',
      createdBy: 'user1',
      createdAt: new Date(),
      updatedAt: new Date(),
    } as any)
    expect(result).toBeNull()
  })

  it('generates a portal URL with eut_ token when both endUserId and workspaceId are set', async () => {
    const db = createMockDb()
    const result = await generatePortalUrl(db, 'http://localhost:3000', ENCRYPTION_KEY, {
      id: '00000000-0000-0000-0000-000000000001',
      orgId: 'org-1',
      workspaceId: '00000000-0000-0000-0000-000000000002',
      endUserId: '00000000-0000-0000-0000-000000000003',
      name: 'test',
      description: null,
      bearerTokenHash: 'abc',
      mode: 'TOOLS',
      createdBy: 'user1',
      createdAt: new Date(),
      updatedAt: new Date(),
    } as any)
    expect(result).not.toBeNull()
    expect(result).toContain('/connect/portal?token=eut_link_v1_')
    expect(result).toContain('http://localhost:3000')
  })

  it('generates stable tokens for the same end user and expiry window', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'))
    const db = createMockDb()
    const server = {
      id: '00000000-0000-0000-0000-000000000001',
      orgId: 'org-1',
      workspaceId: '00000000-0000-0000-0000-000000000002',
      endUserId: '00000000-0000-0000-0000-000000000003',
      name: 'test',
      description: null,
      bearerTokenHash: 'abc',
      mode: 'TOOLS',
      createdBy: 'user1',
      createdAt: new Date(),
      updatedAt: new Date(),
    } as any
    const url1 = await generatePortalUrl(db, 'http://localhost:3000', ENCRYPTION_KEY, server)
    const url2 = await generatePortalUrl(db, 'http://localhost:3000', ENCRYPTION_KEY, server)
    expect(url1).toBe(url2)
  })
})

// ============================================================================
// generateAuthErrorMessage
// ============================================================================

describe('generateAuthErrorMessage', () => {
  it('returns null when server has no endUserId', async () => {
    const db = createMockDb()
    const result = await generateAuthErrorMessage(db, 'http://localhost:3000', ENCRYPTION_KEY, {
      id: '00000000-0000-0000-0000-000000000001',
      orgId: 'org-1',
      workspaceId: '00000000-0000-0000-0000-000000000002',
      endUserId: null,
      name: 'test',
      description: null,
      bearerTokenHash: 'abc',
      mode: 'TOOLS',
      createdBy: 'user1',
      createdAt: new Date(),
      updatedAt: new Date(),
    } as any)
    expect(result).toBeNull()
  })

  it('returns error message with portal URL and integration name', async () => {
    const db = createMockDb()
    const result = await generateAuthErrorMessage(db, 'http://localhost:3000', ENCRYPTION_KEY, {
      id: '00000000-0000-0000-0000-000000000001',
      orgId: 'org-1',
      workspaceId: '00000000-0000-0000-0000-000000000002',
      endUserId: '00000000-0000-0000-0000-000000000003',
      name: 'test',
      description: null,
      bearerTokenHash: 'abc',
      mode: 'TOOLS',
      createdBy: 'user1',
      createdAt: new Date(),
      updatedAt: new Date(),
    } as any, 'Slack')
    expect(result).not.toBeNull()
    expect(result).toContain('Slack needs you to connect or refresh your account')
    expect(result).toContain('Connect portal:')
    expect(result).toContain('/connect/portal?token=eut_link_v1_')
    expect(result).toContain('connect or reconnect your account')
  })

  it('returns a connect portal URL for an exact per-user MCP tool target', async () => {
    const db = createMockDb({
      selectResult: [{
        id: '00000000-0000-0000-0000-000000000004',
        workspaceId: '00000000-0000-0000-0000-000000000002',
        integrationName: 'gmail',
        connectionStrategy: 'per_user',
      }],
    })
    const result = await generateAuthErrorMessage(db, 'http://localhost:3000', ENCRYPTION_KEY, {
      id: '00000000-0000-0000-0000-000000000001',
      orgId: 'org-1',
      workspaceId: '00000000-0000-0000-0000-000000000002',
      endUserId: '00000000-0000-0000-0000-000000000003',
      name: 'test',
      description: null,
      bearerTokenHash: 'abc',
      mode: 'TOOLS',
      createdBy: 'user1',
      createdAt: new Date(),
      updatedAt: new Date(),
    } as any, {
      integrationName: 'gmail',
      integrationDisplayName: 'Gmail',
      workspaceIntegrationId: '00000000-0000-0000-0000-000000000004',
      integrationAlias: 'gmail_user',
    })

    expect(result).not.toBeNull()
    expect(result).toContain('Gmail needs you to connect or refresh your account')
    expect(result).toContain('Connect portal:')
    expect(result).toContain('/connect/portal?token=eut_link_v1_')
    expect(result).toContain('connect or reconnect your account')
  })

  it('keeps MCP recovery portal tokens unscoped and does not rotate stored end-user tokens', async () => {
    const updateValues: Record<string, unknown>[] = []
    const db = {
      select: () => {
        const chain: Record<string, any> = {}
        chain.from = () => chain
        chain.where = () => chain
        chain.limit = () => Promise.resolve([{
          id: '00000000-0000-0000-0000-000000000004',
          workspaceId: '00000000-0000-0000-0000-000000000002',
          integrationName: 'gmail',
          alias: 'gmail',
          connectionStrategy: 'per_user',
        }])
        return chain
      },
      update: () => {
        const chain: Record<string, any> = {}
        chain.set = (values: Record<string, unknown>) => {
          updateValues.push(values)
          return chain
        }
        chain.where = () => Promise.resolve([])
        return chain
      },
    } as any

    const result = await generateAuthErrorMessage(db, 'http://localhost:3000', ENCRYPTION_KEY, {
      id: '00000000-0000-0000-0000-000000000001',
      orgId: 'org-1',
      workspaceId: '00000000-0000-0000-0000-000000000002',
      endUserId: '00000000-0000-0000-0000-000000000003',
      name: 'test',
      description: null,
      bearerTokenHash: 'abc',
      mode: 'TOOLS',
      createdBy: 'user1',
      createdAt: new Date(),
      updatedAt: new Date(),
    } as any, {
      integrationName: 'gmail',
      integrationDisplayName: 'Gmail',
      workspaceIntegrationId: '00000000-0000-0000-0000-000000000004',
      integrationAlias: 'gmail',
    })

    expect(result).toContain('/connect/portal?token=eut_link_v1_')
    expect(updateValues).toEqual([])
  })

  it('recovers the workspace integration by alias when older MCP tool rows have no source id', async () => {
    const db = createMockDb({
      selectResult: [{
        id: '00000000-0000-0000-0000-000000000004',
        workspaceId: '00000000-0000-0000-0000-000000000002',
        integrationName: 'gmail',
        alias: 'gmail',
        connectionStrategy: 'per_user',
      }],
    })
    const result = await generateAuthErrorMessage(db, 'http://localhost:3000', ENCRYPTION_KEY, {
      id: '00000000-0000-0000-0000-000000000001',
      orgId: 'org-1',
      workspaceId: '00000000-0000-0000-0000-000000000002',
      endUserId: '00000000-0000-0000-0000-000000000003',
      name: 'test',
      description: null,
      bearerTokenHash: 'abc',
      mode: 'CODE',
      createdBy: 'user1',
      createdAt: new Date(),
      updatedAt: new Date(),
    } as any, {
      integrationName: 'gmail',
      integrationDisplayName: 'Gmail',
      workspaceIntegrationId: null,
      integrationAlias: 'gmail',
    })

    expect(result).not.toBeNull()
    expect(result).toContain('Gmail needs you to connect or refresh your account')
    expect(result).toContain('Connect portal:')
    expect(result).toContain('/connect/portal?token=eut_link_v1_')
    expect(result).not.toContain('/connect?token=')
  })

  it('does not return an end-user OAuth URL for workspace-managed MCP tool targets', async () => {
    const db = createMockDb({
      selectResult: [{
        id: '00000000-0000-0000-0000-000000000004',
        workspaceId: '00000000-0000-0000-0000-000000000002',
        integrationName: 'gmail',
        connectionStrategy: 'fixed',
        externalId: 'user-123',
        displayName: 'User One',
      }],
    })
    const result = await generateAuthErrorMessage(db, 'http://localhost:3000', ENCRYPTION_KEY, {
      id: '00000000-0000-0000-0000-000000000001',
      orgId: 'org-1',
      workspaceId: '00000000-0000-0000-0000-000000000002',
      endUserId: '00000000-0000-0000-0000-000000000003',
      name: 'test',
      description: null,
      bearerTokenHash: 'abc',
      mode: 'TOOLS',
      createdBy: 'user1',
      createdAt: new Date(),
      updatedAt: new Date(),
    } as any, {
      integrationName: 'gmail',
      integrationDisplayName: 'Gmail',
      workspaceIntegrationId: '00000000-0000-0000-0000-000000000004',
      integrationAlias: 'gmail_workspace',
    })

    expect(result).not.toBeNull()
    expect(result).toContain('Gmail is configured as a workspace-managed connection')
    expect(result).toContain('Ask a workspace admin')
    expect(result).not.toContain('/connect?token=')
    expect(result).not.toContain('/connect/portal?token=')
  })

  it('does not return an end-user portal URL when the exact MCP tool target cannot be verified', async () => {
    const db = createMockDb({ selectResult: [] })
    const result = await generateAuthErrorMessage(db, 'http://localhost:3000', ENCRYPTION_KEY, {
      id: '00000000-0000-0000-0000-000000000001',
      orgId: 'org-1',
      workspaceId: '00000000-0000-0000-0000-000000000002',
      endUserId: '00000000-0000-0000-0000-000000000003',
      name: 'test',
      description: null,
      bearerTokenHash: 'abc',
      mode: 'TOOLS',
      createdBy: 'user1',
      createdAt: new Date(),
      updatedAt: new Date(),
    } as any, {
      integrationName: 'gmail',
      integrationDisplayName: 'Gmail',
      workspaceIntegrationId: '00000000-0000-0000-0000-000000000004',
      integrationAlias: 'gmail_user',
    })

    expect(result).not.toBeNull()
    expect(result).toContain('Gmail is not available for end-user connection from this MCP server')
    expect(result).not.toContain('/connect?token=')
    expect(result).not.toContain('/connect/portal?token=')
  })

  it('uses default message when no integration name provided', async () => {
    const db = createMockDb()
    const result = await generateAuthErrorMessage(db, 'http://localhost:3000', ENCRYPTION_KEY, {
      id: '00000000-0000-0000-0000-000000000001',
      orgId: 'org-1',
      workspaceId: '00000000-0000-0000-0000-000000000002',
      endUserId: '00000000-0000-0000-0000-000000000003',
      name: 'test',
      description: null,
      bearerTokenHash: 'abc',
      mode: 'TOOLS',
      createdBy: 'user1',
      createdAt: new Date(),
      updatedAt: new Date(),
    } as any)
    expect(result).not.toBeNull()
    expect(result).toContain('This integration needs you to connect or refresh your account')
  })
})
