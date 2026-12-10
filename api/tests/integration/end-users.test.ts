import { describe, it, expect, beforeEach } from 'vitest'
import {
  createMockRuntime,
  createTestApp,
  VALID_ORG,
} from '../helpers'

const SERVICE_HEADERS = {
  'X-Service-Key': 'test-service-key-12345',
  'X-Org-ID': VALID_ORG,
  'Content-Type': 'application/json',
}

const VALID_WORKSPACE_ID = '550e8400-e29b-41d4-a716-446655440001'

// Note: These tests use mock DB so they test HTTP layer, validation, and routing.
// Full DB integration requires real DB (tested via e2e and SDK tests).

describe('End Users API routing', () => {
  let testApp: ReturnType<typeof createTestApp>

  beforeEach(() => {
    testApp = createTestApp(createMockRuntime())
  })

  describe('POST /api/v1/end-users', () => {
    it('rejects without auth', async () => {
      const res = await testApp.request('/api/v1/end-users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workspaceId: VALID_WORKSPACE_ID,
          externalId: 'user-1',
        }),
      })
      expect(res.status).toBe(401)
    })

    it('validates required fields — missing workspaceId', async () => {
      const res = await testApp.request('/api/v1/end-users', {
        method: 'POST',
        headers: SERVICE_HEADERS,
        body: JSON.stringify({ externalId: 'user-1' }),
      })
      expect(res.status).toBe(400)
      const json = await res.json() as any
      expect(json.code).toBe('VALIDATION_ERROR')
    })

    it('validates required fields — missing externalId', async () => {
      const res = await testApp.request('/api/v1/end-users', {
        method: 'POST',
        headers: SERVICE_HEADERS,
        body: JSON.stringify({ workspaceId: VALID_WORKSPACE_ID }),
      })
      expect(res.status).toBe(400)
      const json = await res.json() as any
      expect(json.code).toBe('VALIDATION_ERROR')
    })

    it('validates workspaceId is UUID', async () => {
      const res = await testApp.request('/api/v1/end-users', {
        method: 'POST',
        headers: SERVICE_HEADERS,
        body: JSON.stringify({
          workspaceId: 'not-a-uuid',
          externalId: 'user-1',
        }),
      })
      expect(res.status).toBe(400)
      const json = await res.json() as any
      expect(json.code).toBe('VALIDATION_ERROR')
    })

    it('validates email format', async () => {
      const res = await testApp.request('/api/v1/end-users', {
        method: 'POST',
        headers: SERVICE_HEADERS,
        body: JSON.stringify({
          workspaceId: VALID_WORKSPACE_ID,
          externalId: 'user-1',
          email: 'not-an-email',
        }),
      })
      expect(res.status).toBe(400)
      const json = await res.json() as any
      expect(json.code).toBe('VALIDATION_ERROR')
    })

    it('returns 404 when workspace not found (mock returns empty)', async () => {
      const res = await testApp.request('/api/v1/end-users', {
        method: 'POST',
        headers: SERVICE_HEADERS,
        body: JSON.stringify({
          workspaceId: VALID_WORKSPACE_ID,
          externalId: 'user-1',
        }),
      })
      // Mock DB returns empty array for select, so workspace check fails
      expect(res.status).toBe(404)
    })
  })

  describe('GET /api/v1/end-users', () => {
    it('requires workspaceId query parameter', async () => {
      const res = await testApp.request('/api/v1/end-users', {
        headers: SERVICE_HEADERS,
      })
      expect(res.status).toBe(400)
      const json = await res.json() as any
      expect(json.code).toBe('MISSING_WORKSPACE')
    })

    it('returns 404 when workspace does not exist', async () => {
      const res = await testApp.request(`/api/v1/end-users?workspaceId=${VALID_WORKSPACE_ID}`, {
        headers: SERVICE_HEADERS,
      })
      expect(res.status).toBe(404)
      const json = await res.json() as any
      expect(json.code).toBe('WORKSPACE_NOT_FOUND')
    })

    it('requires auth', async () => {
      const res = await testApp.request(`/api/v1/end-users?workspaceId=${VALID_WORKSPACE_ID}`)
      expect(res.status).toBe(401)
    })
  })

  describe('GET /api/v1/end-users/:id', () => {
    it('returns 404 for non-existent end user', async () => {
      const res = await testApp.request('/api/v1/end-users/550e8400-e29b-41d4-a716-446655440099', {
        headers: SERVICE_HEADERS,
      })
      expect(res.status).toBe(404)
    })
  })

  describe('PATCH /api/v1/end-users/:id', () => {
    it('validates email format on update', async () => {
      const runtime = createMockRuntime({
        selectResult: [{
          id: '550e8400-e29b-41d4-a716-446655440099',
          orgId: VALID_ORG,
          workspaceId: VALID_WORKSPACE_ID,
          externalId: 'user-1',
          displayName: 'Test',
          email: null,
          metadata: null,
          integrationName: 'slack',
          alias: 'slack',
          connectionStrategy: 'per_user',
          createdAt: new Date(),
          updatedAt: new Date(),
        }],
      })
      const app = createTestApp(runtime)

      const res = await app.request('/api/v1/end-users/550e8400-e29b-41d4-a716-446655440099', {
        method: 'PATCH',
        headers: SERVICE_HEADERS,
        body: JSON.stringify({ email: 'bad-email' }),
      })
      expect(res.status).toBe(400)
      const json = await res.json() as any
      expect(json.code).toBe('VALIDATION_ERROR')
    })

    it('returns 404 for non-existent end user', async () => {
      const res = await testApp.request('/api/v1/end-users/550e8400-e29b-41d4-a716-446655440099', {
        method: 'PATCH',
        headers: SERVICE_HEADERS,
        body: JSON.stringify({ displayName: 'Updated' }),
      })
      expect(res.status).toBe(404)
    })
  })

  describe('DELETE /api/v1/end-users/:id', () => {
    it('returns 404 for non-existent end user', async () => {
      const res = await testApp.request('/api/v1/end-users/550e8400-e29b-41d4-a716-446655440099', {
        method: 'DELETE',
        headers: SERVICE_HEADERS,
      })
      expect(res.status).toBe(404)
    })
  })

  describe('POST /api/v1/end-users/:id/connect-token', () => {
    it('returns 404 for non-existent end user', async () => {
      const res = await testApp.request('/api/v1/end-users/550e8400-e29b-41d4-a716-446655440099/connect-token', {
        method: 'POST',
        headers: SERVICE_HEADERS,
        body: JSON.stringify({}),
      })
      expect(res.status).toBe(404)
    })

    it('validates expiresIn range', async () => {
      // Even with a valid user, bad expiresIn should return 400
      const runtime = createMockRuntime({
        selectResult: [{
          id: '550e8400-e29b-41d4-a716-446655440099',
          orgId: VALID_ORG,
          workspaceId: VALID_WORKSPACE_ID,
          externalId: 'user-1',
          displayName: 'Test',
          email: null,
          metadata: null,
          connectTokenHash: null,
          connectTokenConfig: null,
          connectTokenExpiresAt: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        }],
      })
      const app = createTestApp(runtime)

      const res = await app.request('/api/v1/end-users/550e8400-e29b-41d4-a716-446655440099/connect-token', {
        method: 'POST',
        headers: SERVICE_HEADERS,
        body: JSON.stringify({ expiresIn: 10 }),
      })
      expect(res.status).toBe(400)
      const json = await res.json() as any
      expect(json.code).toBe('VALIDATION_ERROR')
    })
  })

  describe('POST /api/v1/end-users/:id/invite', () => {
    it('validates required email', async () => {
      const runtime = createMockRuntime({
        selectResult: [{
          id: '550e8400-e29b-41d4-a716-446655440099',
          orgId: VALID_ORG,
          workspaceId: VALID_WORKSPACE_ID,
          externalId: 'user-1',
          displayName: 'Test',
          email: null,
          metadata: null,
          integrationName: 'slack',
          alias: 'slack',
          connectionStrategy: 'per_user',
          createdAt: new Date(),
          updatedAt: new Date(),
        }],
      })
      const app = createTestApp(runtime)

      const res = await app.request('/api/v1/end-users/550e8400-e29b-41d4-a716-446655440099/invite', {
        method: 'POST',
        headers: SERVICE_HEADERS,
        body: JSON.stringify({}),
      })
      expect(res.status).toBe(400)
      const json = await res.json() as any
      expect(json.code).toBe('VALIDATION_ERROR')
    })

    it('returns 404 for non-existent end user', async () => {
      const res = await testApp.request('/api/v1/end-users/550e8400-e29b-41d4-a716-446655440099/invite', {
        method: 'POST',
        headers: SERVICE_HEADERS,
        body: JSON.stringify({ email: 'user@example.com' }),
      })
      expect(res.status).toBe(404)
    })

    it('creates an invite link and reports email delivery status', async () => {
      const runtime = createMockRuntime({
        selectResult: [{
          id: '550e8400-e29b-41d4-a716-446655440099',
          orgId: VALID_ORG,
          workspaceId: VALID_WORKSPACE_ID,
          externalId: 'user-1',
          displayName: 'Test',
          email: null,
          metadata: null,
          integrationName: 'slack',
          alias: 'slack',
          connectionStrategy: 'per_user',
          createdAt: new Date(),
          updatedAt: new Date(),
        }],
      })
      const app = createTestApp(runtime)

      const res = await app.request('/api/v1/end-users/550e8400-e29b-41d4-a716-446655440099/invite', {
        method: 'POST',
        headers: SERVICE_HEADERS,
        body: JSON.stringify({ email: 'user@example.com', integrationName: 'slack' }),
      })

      expect(res.status).toBe(200)
      const json = await res.json() as any
      expect(json.connectUrl).toContain('/connect/portal?token=')
      expect(json.token).toMatch(/^eut_/)
      expect(json.expiresAt).toEqual(expect.any(String))
      expect(json.emailSent).toBe(true)
    })

    it('accepts workspaceIntegrationId and validates the configured integration is connectable', async () => {
      const runtime = createMockRuntime({
        selectResult: [{
          id: '550e8400-e29b-41d4-a716-446655440099',
          orgId: VALID_ORG,
          workspaceId: VALID_WORKSPACE_ID,
          externalId: 'user-1',
          displayName: 'Test',
          email: null,
          metadata: null,
          integrationName: 'slack',
          alias: 'customer-slack',
          connectionStrategy: 'per_user',
          createdAt: new Date(),
          updatedAt: new Date(),
        }],
      })
      const app = createTestApp(runtime)

      const res = await app.request('/api/v1/end-users/550e8400-e29b-41d4-a716-446655440099/invite', {
        method: 'POST',
        headers: SERVICE_HEADERS,
        body: JSON.stringify({
          email: 'user@example.com',
          workspaceIntegrationId: '550e8400-e29b-41d4-a716-446655440099',
        }),
      })

      expect(res.status).toBe(200)
      const json = await res.json() as any
      expect(json.connectUrl).toContain('/connect/portal?token=')
    })

    it('rejects fixed workspace integrations for end-user invites', async () => {
      const runtime = createMockRuntime({
        selectResult: [{
          id: '550e8400-e29b-41d4-a716-446655440099',
          orgId: VALID_ORG,
          workspaceId: VALID_WORKSPACE_ID,
          externalId: 'user-1',
          displayName: 'Test',
          email: null,
          metadata: null,
          integrationName: 'slack',
          alias: 'slack',
          connectionStrategy: 'fixed',
          createdAt: new Date(),
          updatedAt: new Date(),
        }],
      })
      const app = createTestApp(runtime)

      const res = await app.request('/api/v1/end-users/550e8400-e29b-41d4-a716-446655440099/invite', {
        method: 'POST',
        headers: SERVICE_HEADERS,
        body: JSON.stringify({
          email: 'user@example.com',
          workspaceIntegrationId: '550e8400-e29b-41d4-a716-446655440099',
        }),
      })

      expect(res.status).toBe(400)
      const json = await res.json() as any
      expect(json.code).toBe('INTEGRATION_NOT_CONNECTABLE')
    })
  })

  describe('Portal endpoints', () => {
    it('GET /connect/portal returns HTML page', async () => {
      const res = await testApp.request('/connect/portal')
      expect(res.status).toBe(200)
      const text = await res.text()
      expect(text).toContain('<!DOCTYPE html>')
      expect(text).not.toContain('theme-toggle')
      expect(text).not.toContain('localStorage')
    })

    it('POST /api/v1/end-users/portal/init rejects missing token', async () => {
      const res = await testApp.request('/api/v1/end-users/portal/init', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })
      expect(res.status).toBe(400)
      const json = await res.json() as any
      expect(json.code).toBe('MISSING_TOKEN')
    })

    it('POST /api/v1/end-users/portal/init rejects invalid token', async () => {
      const res = await testApp.request('/api/v1/end-users/portal/init', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: 'eut_invalid_token_abc' }),
      })
      expect(res.status).toBe(401)
      const json = await res.json() as any
      expect(json.code).toBe('INVALID_TOKEN')
    })

    it('POST /api/v1/end-users/portal/start-connect rejects missing token', async () => {
      const res = await testApp.request('/api/v1/end-users/portal/start-connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ integrationName: 'slack' }),
      })
      expect(res.status).toBe(400)
      const json = await res.json() as any
      expect(json.code).toBe('MISSING_TOKEN')
    })

    it('POST /api/v1/end-users/portal/start-connect rejects missing integrationName', async () => {
      const res = await testApp.request('/api/v1/end-users/portal/start-connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: 'eut_test' }),
      })
      expect(res.status).toBe(400)
      const json = await res.json() as any
      expect(json.code).toBe('MISSING_INTEGRATION')
    })
  })
})
