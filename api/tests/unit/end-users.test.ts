import { describe, it, expect } from 'vitest'
import {
  createEndUserSchema,
  updateEndUserSchema,
  connectTokenSchema,
  inviteEndUserSchema,
} from '../../src/schemas/end-users'
import { renderPortalPage } from '../../src/lib/connect/portal-page'
import {
  generateStableEndUserPortalToken,
  verifyStableEndUserPortalToken,
} from '../../src/lib/connect/end-user-portal-token'
import { createMockRuntime, createTestApp, VALID_ORG } from '../helpers'
import crypto from 'crypto'

// Replicate the token generation logic from end-users route for testing
const TOKEN_PREFIX = 'eut_'
function generateEndUserToken() {
  const bytes = crypto.randomBytes(32)
  const plainToken = `${TOKEN_PREFIX}${bytes.toString('base64url')}`
  const tokenHash = crypto.createHash('sha256').update(plainToken).digest('hex')
  return { plainToken, tokenHash }
}

function hashEndUserToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex')
}

function createSequencedDb(selectResults: unknown[][]) {
  let selectIdx = 0
  const chain = (result: unknown[]) => {
    const obj: Record<string, any> = {}
    obj.from = () => obj
    obj.leftJoin = () => obj
    obj.where = () => obj
    obj.limit = () => obj
    obj.offset = () => obj
    obj.orderBy = () => obj
    obj.groupBy = () => obj
    obj.onConflictDoNothing = () => Promise.resolve(result)
    obj.onConflictDoUpdate = () => Promise.resolve(result)
    obj.returning = () => Promise.resolve(result)
    obj.values = () => obj
    obj.set = () => obj
    obj.then = (resolve: any, reject: any) => Promise.resolve(result).then(resolve, reject)
    return obj
  }

  return {
    select: () => {
      const result = selectResults[selectIdx] ?? []
      selectIdx += 1
      return chain(result)
    },
    insert: () => chain([]),
    update: () => chain([]),
    delete: () => chain([]),
    execute: () => Promise.resolve([]),
    transaction: async (callback: (tx: any) => Promise<any>) => callback({ select: () => chain([]) }),
  } as any
}

describe('End Users — Schema Validation', () => {
  describe('createEndUserSchema', () => {
    it('accepts valid input with required fields only', () => {
      const result = createEndUserSchema.safeParse({
        workspaceId: '550e8400-e29b-41d4-a716-446655440001',
        externalId: 'user-123',
      })
      expect(result.success).toBe(true)
    })

    it('accepts valid input with all fields', () => {
      const result = createEndUserSchema.safeParse({
        workspaceId: '550e8400-e29b-41d4-a716-446655440001',
        externalId: 'user-123',
        displayName: 'John Doe',
        email: 'john@example.com',
        metadata: { plan: 'pro', features: ['sso'] },
      })
      expect(result.success).toBe(true)
      if (result.success) {
        expect(result.data.displayName).toBe('John Doe')
        expect(result.data.email).toBe('john@example.com')
        expect(result.data.metadata).toEqual({ plan: 'pro', features: ['sso'] })
      }
    })

    it('rejects missing workspaceId', () => {
      const result = createEndUserSchema.safeParse({ externalId: 'user-123' })
      expect(result.success).toBe(false)
    })

    it('rejects missing externalId', () => {
      const result = createEndUserSchema.safeParse({
        workspaceId: '550e8400-e29b-41d4-a716-446655440001',
      })
      expect(result.success).toBe(false)
    })

    it('rejects invalid email', () => {
      const result = createEndUserSchema.safeParse({
        workspaceId: '550e8400-e29b-41d4-a716-446655440001',
        externalId: 'user-123',
        email: 'not-an-email',
      })
      expect(result.success).toBe(false)
    })

    it('rejects invalid workspaceId format (not UUID)', () => {
      const result = createEndUserSchema.safeParse({
        workspaceId: 'not-a-uuid',
        externalId: 'user-123',
      })
      expect(result.success).toBe(false)
    })
  })

  describe('updateEndUserSchema', () => {
    it('accepts valid partial update', () => {
      const result = updateEndUserSchema.safeParse({
        displayName: 'Updated Name',
      })
      expect(result.success).toBe(true)
    })

    it('accepts empty object', () => {
      const result = updateEndUserSchema.safeParse({})
      expect(result.success).toBe(true)
    })

    it('rejects invalid email', () => {
      const result = updateEndUserSchema.safeParse({
        email: 'bad-email',
      })
      expect(result.success).toBe(false)
    })
  })

  describe('connectTokenSchema', () => {
    it('accepts empty body (all optional)', () => {
      const result = connectTokenSchema.safeParse({})
      expect(result.success).toBe(true)
    })

    it('accepts body with integrationName', () => {
      const result = connectTokenSchema.safeParse({
        integrationName: 'slack',
      })
      expect(result.success).toBe(true)
    })

    it('accepts body with workspaceIntegrationId', () => {
      const result = connectTokenSchema.safeParse({
        workspaceIntegrationId: '550e8400-e29b-41d4-a716-446655440010',
      })
      expect(result.success).toBe(true)
    })

    it('rejects expiresIn too small (< 3600)', () => {
      const result = connectTokenSchema.safeParse({
        expiresIn: 100,
      })
      expect(result.success).toBe(false)
    })

    it('rejects expiresIn too large (> 2592000)', () => {
      const result = connectTokenSchema.safeParse({
        expiresIn: 3000000,
      })
      expect(result.success).toBe(false)
    })

    it('accepts valid expiresIn', () => {
      const result = connectTokenSchema.safeParse({
        expiresIn: 86400,
      })
      expect(result.success).toBe(true)
    })
  })

  describe('inviteEndUserSchema', () => {
    it('accepts valid invite with email only', () => {
      const result = inviteEndUserSchema.safeParse({
        email: 'user@example.com',
      })
      expect(result.success).toBe(true)
    })

    it('rejects missing email', () => {
      const result = inviteEndUserSchema.safeParse({})
      expect(result.success).toBe(false)
    })

    it('rejects invalid email', () => {
      const result = inviteEndUserSchema.safeParse({
        email: 'not-valid',
      })
      expect(result.success).toBe(false)
    })

    it('accepts workspaceIntegrationId selector', () => {
      const result = inviteEndUserSchema.safeParse({
        email: 'user@example.com',
        workspaceIntegrationId: '550e8400-e29b-41d4-a716-446655440010',
      })
      expect(result.success).toBe(true)
    })
  })
})

describe('End Users — Token Generation', () => {
  it('generates token with eut_ prefix', () => {
    const { plainToken, tokenHash } = generateEndUserToken()
    expect(plainToken).toMatch(/^eut_/)
    expect(plainToken.length).toBeGreaterThan(10)
    expect(tokenHash).toMatch(/^[0-9a-f]{64}$/)
  })

  it('generates unique tokens', () => {
    const a = generateEndUserToken()
    const b = generateEndUserToken()
    expect(a.plainToken).not.toBe(b.plainToken)
    expect(a.tokenHash).not.toBe(b.tokenHash)
  })

  it('hash is deterministic for same token', () => {
    const { plainToken, tokenHash } = generateEndUserToken()
    const rehashed = hashEndUserToken(plainToken)
    expect(rehashed).toBe(tokenHash)
  })

  it('token contains enough entropy (>= 40 chars)', () => {
    const { plainToken } = generateEndUserToken()
    // eut_ prefix (4 chars) + 32 bytes base64url (~43 chars) = ~47 chars total
    expect(plainToken.length).toBeGreaterThanOrEqual(40)
  })

  it('stable portal tokens verify without relying on the rotating stored token hash', async () => {
    const expiresAt = new Date(Date.now() + 60_000)
    const token = await generateStableEndUserPortalToken(
      'test-secret',
      '550e8400-e29b-41d4-a716-446655440001',
      expiresAt,
    )

    const verified = await verifyStableEndUserPortalToken('test-secret', token)
    expect(verified?.endUserId).toBe('550e8400-e29b-41d4-a716-446655440001')
    expect(verified?.expiresAt.toISOString()).toBe(new Date(Math.floor(expiresAt.getTime() / 1000) * 1000).toISOString())
    await expect(verifyStableEndUserPortalToken('wrong-secret', token)).resolves.toBeNull()
  })
})

describe('End Users — API Routes', () => {
  it('lists connector member end users with workspace-scoped connection counts', async () => {
    const workspaceId = '550e8400-e29b-41d4-a716-446655440001'
    const endUserId = '550e8400-e29b-41d4-a716-446655440002'
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([
      [{ id: workspaceId }],
      [{
        id: endUserId,
        orgId: VALID_ORG,
        workspaceId,
        externalId: 'connector:custom:user_123',
        authUserId: 'user_123',
        displayName: 'Connector User',
        email: 'connector@example.com',
        metadata: { source: 'mcp_connector' },
        connectTokenHash: null,
        connectTokenConfig: null,
        connectTokenExpiresAt: null,
        createdAt: new Date('2026-06-10T00:00:00Z'),
        updatedAt: new Date('2026-06-10T00:00:00Z'),
      }],
      [{ total: 1 }],
      [{ endUserId, total: 6 }],
    ])
    const app = createTestApp(runtime)

    const res = await app.request(`/api/v1/end-users?workspaceId=${workspaceId}`, {
      headers: {
        'X-Service-Key': 'test-service-key-12345',
        'X-Org-ID': VALID_ORG,
      },
    })
    const json = await res.json() as any

    expect(res.status, JSON.stringify(json)).toBe(200)
    expect(json.endUsers).toHaveLength(1)
    expect(json.endUsers[0]).toMatchObject({
      id: endUserId,
      type: 'member',
      connectionCount: 6,
    })
  })

  it('returns end-user detail connections with dashboard connection fields', async () => {
    const workspaceId = '550e8400-e29b-41d4-a716-446655440001'
    const endUserId = '550e8400-e29b-41d4-a716-446655440002'
    const createdAt = new Date('2026-06-10T00:00:00Z')
    const updatedAt = new Date('2026-06-10T00:05:00Z')
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([
      [{
        id: endUserId,
        orgId: VALID_ORG,
        workspaceId,
        externalId: 'connector:custom:user_123',
        authUserId: 'user_123',
        displayName: 'Connector User',
        email: 'connector@example.com',
        metadata: { source: 'mcp_connector' },
        connectTokenHash: null,
        connectTokenConfig: null,
        connectTokenExpiresAt: null,
        createdAt,
        updatedAt,
      }],
      [{ id: workspaceId }],
      [{
        id: '550e8400-e29b-41d4-a716-446655440010',
        orgId: VALID_ORG,
        workspaceId,
        endUserId,
        externalId: 'gmail-user-123',
        displayName: 'Personal Gmail',
        integrationName: 'gmail',
        type: 'OAUTH2',
        status: 'ACTIVE',
        scope: 'USER',
        createdAt,
        updatedAt,
      }],
    ])
    const app = createTestApp(runtime)

    const res = await app.request(`/api/v1/end-users/${endUserId}`, {
      headers: {
        'X-Service-Key': 'test-service-key-12345',
        'X-Org-ID': VALID_ORG,
      },
    })
    const json = await res.json() as any

    expect(res.status, JSON.stringify(json)).toBe(200)
    expect(json.endUser.connectionCount).toBe(1)
    expect(json.connections).toHaveLength(1)
    expect(json.connections[0]).toMatchObject({
      displayName: 'Personal Gmail',
      integrationName: 'gmail',
      externalId: 'gmail-user-123',
      status: 'ACTIVE',
      scope: 'USER',
      workspaceId,
      endUserId: 'connector:custom:user_123',
    })
    expect(json.connections[0].updatedAt).toBeTruthy()
  })
})

describe('End Users — Portal Page', () => {
  it('starts connects with the configured workspace integration id', () => {
    const html = renderPortalPage('http://localhost:3000')

    expect(html).toContain('data-workspace-integration-id')
    expect(html).toContain('workspaceIntegrationId: workspaceIntegrationId')
    expect(html).toContain('/api/v1/end-users/portal/start-connect')
    expect(html).toContain('/api/v1/connect/session/poll')
  })

  it('does not list no-auth workspace integrations as connectable', async () => {
    const { plainToken, tokenHash } = generateEndUserToken()
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([
      [{
        id: '550e8400-e29b-41d4-a716-446655440001',
        orgId: '550e8400-e29b-41d4-a716-446655440099',
        workspaceId: '550e8400-e29b-41d4-a716-446655440002',
        externalId: 'user-1',
        displayName: 'User One',
        email: 'user@example.com',
        connectTokenHash: tokenHash,
        connectTokenConfig: null,
        connectTokenExpiresAt: new Date(Date.now() + 60_000),
        createdAt: new Date(),
        updatedAt: new Date(),
      }],
      [{ name: 'Workspace' }],
      [
        {
          id: '550e8400-e29b-41d4-a716-446655440003',
          workspaceId: '550e8400-e29b-41d4-a716-446655440002',
          integrationName: 'gmail',
          alias: 'gmail',
          displayName: 'Gmail',
          connectionStrategy: 'per_user',
          sortOrder: 0,
        },
        {
          id: '550e8400-e29b-41d4-a716-446655440004',
          workspaceId: '550e8400-e29b-41d4-a716-446655440002',
          integrationName: 'kv-store',
          alias: 'kv',
          displayName: 'KV Store',
          connectionStrategy: 'per_user',
          sortOrder: 1,
        },
      ],
      [],
    ])

    const app = createTestApp(runtime)
    const res = await app.request('/api/v1/end-users/portal/init', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: plainToken }),
    })

    const json = await res.json() as any
    expect(res.status, JSON.stringify(json)).toBe(200)
    expect(json.integrations.map((integration: any) => integration.name)).toEqual(['gmail'])
  })
})
