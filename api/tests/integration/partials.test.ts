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

// Note: These tests use mock DB so they test HTTP layer, validation, and routing.
// Full DB integration requires real DB (tested via e2e).

describe('Partials API routing', () => {
  let testApp: ReturnType<typeof createTestApp>

  beforeEach(() => {
    testApp = createTestApp(createMockRuntime())
  })

  describe('POST /api/v1/partials', () => {
    it('rejects without auth', async () => {
      const res = await testApp.request('/api/v1/partials', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workspaceId: '550e8400-e29b-41d4-a716-446655440001',
          integrationName: 'slack',
          name: 'test',
        }),
      })
      expect(res.status).toBe(401)
    })

    it('validates required fields', async () => {
      const res = await testApp.request('/api/v1/partials', {
        method: 'POST',
        headers: SERVICE_HEADERS,
        body: JSON.stringify({}),
      })
      expect(res.status).toBe(400)
      const json = await res.json()
      expect(json.code).toBe('VALIDATION_ERROR')
    })

    it('validates workspaceId is UUID', async () => {
      const res = await testApp.request('/api/v1/partials', {
        method: 'POST',
        headers: SERVICE_HEADERS,
        body: JSON.stringify({
          workspaceId: 'not-a-uuid',
          integrationName: 'slack',
          name: 'test',
        }),
      })
      expect(res.status).toBe(400)
    })

    it('validates name max length', async () => {
      const res = await testApp.request('/api/v1/partials', {
        method: 'POST',
        headers: SERVICE_HEADERS,
        body: JSON.stringify({
          workspaceId: '550e8400-e29b-41d4-a716-446655440001',
          integrationName: 'slack',
          name: 'a'.repeat(101),
        }),
      })
      expect(res.status).toBe(400)
    })

    it('rejects action and trigger scopes together', async () => {
      const res = await testApp.request('/api/v1/partials', {
        method: 'POST',
        headers: SERVICE_HEADERS,
        body: JSON.stringify({
          workspaceId: '550e8400-e29b-41d4-a716-446655440001',
          integrationName: 'slack',
          actionName: 'send_channel_message',
          triggerName: 'new_message',
          name: 'ambiguous',
          values: { channel: 'C123' },
        }),
      })
      expect(res.status).toBe(400)
      const json = await res.json()
      expect(json.code).toBe('VALIDATION_ERROR')
    })
  })

  describe('GET /api/v1/partials', () => {
    it('requires workspaceId query param', async () => {
      const res = await testApp.request('/api/v1/partials', {
        headers: SERVICE_HEADERS,
      })
      expect(res.status).toBe(400)
      const json = await res.json()
      expect(json.code).toBe('MISSING_WORKSPACE_ID')
    })
  })

  describe('GET /api/v1/partials/:id', () => {
    it('returns 404 for non-existent partial', async () => {
      const res = await testApp.request('/api/v1/partials/550e8400-e29b-41d4-a716-446655440099', {
        headers: SERVICE_HEADERS,
      })
      expect(res.status).toBe(404)
    })
  })

  describe('DELETE /api/v1/partials/:id', () => {
    it('returns 404 for non-existent partial', async () => {
      const res = await testApp.request('/api/v1/partials/550e8400-e29b-41d4-a716-446655440099', {
        method: 'DELETE',
        headers: SERVICE_HEADERS,
      })
      expect(res.status).toBe(404)
    })
  })

  describe('POST /api/v1/partials/:id/set-default', () => {
    it('returns 404 for non-existent partial', async () => {
      const res = await testApp.request('/api/v1/partials/550e8400-e29b-41d4-a716-446655440099/set-default', {
        method: 'POST',
        headers: SERVICE_HEADERS,
        body: JSON.stringify({ isDefault: true }),
      })
      expect(res.status).toBe(404)
    })
  })
})

describe('Action execute — workspaceId required', () => {
  let testApp: ReturnType<typeof createTestApp>

  beforeEach(() => {
    testApp = createTestApp(createMockRuntime())
  })

  it('rejects execute without workspaceId', async () => {
    const res = await testApp.request('/api/v1/actions/execute', {
      method: 'POST',
      headers: SERVICE_HEADERS,
      body: JSON.stringify({
        integrationName: 'slack',
        actionName: 'send_channel_message',
        input: {},
      }),
    })
    expect(res.status).toBe(400)
    const json = await res.json()
    expect(json.code).toBe('VALIDATION_ERROR')
  })
})

describe('Trigger enable — workspaceId required', () => {
  let testApp: ReturnType<typeof createTestApp>

  beforeEach(() => {
    testApp = createTestApp(createMockRuntime())
  })

  it('rejects enable without workspaceId', async () => {
    const res = await testApp.request('/api/v1/triggers/enable', {
      method: 'POST',
      headers: SERVICE_HEADERS,
      body: JSON.stringify({
        integrationName: 'slack',
        triggerName: 'new_message',
        callbackUrl: 'https://example.com/callback',
      }),
    })
    expect(res.status).toBe(400)
    const json = await res.json()
    expect(json.code).toBe('VALIDATION_ERROR')
  })
})

describe('MCP server create — workspaceId required', () => {
  let testApp: ReturnType<typeof createTestApp>

  beforeEach(() => {
    testApp = createTestApp(createMockRuntime())
  })

  it('rejects create without workspaceId', async () => {
    const res = await testApp.request('/api/v1/mcp/servers', {
      method: 'POST',
      headers: SERVICE_HEADERS,
      body: JSON.stringify({
        name: 'Test Server',
      }),
    })
    expect(res.status).toBe(400)
    const json = await res.json()
    expect(json.code).toBe('VALIDATION_ERROR')
  })
})

describe('Connection resolve — workspaceId required', () => {
  let testApp: ReturnType<typeof createTestApp>

  beforeEach(() => {
    testApp = createTestApp(createMockRuntime())
  })

  it('rejects resolve without workspaceId', async () => {
    const res = await testApp.request('/api/v1/connections/resolve', {
      method: 'POST',
      headers: SERVICE_HEADERS,
      body: JSON.stringify({
        integrationName: 'slack',
      }),
    })
    expect(res.status).toBe(400)
    const json = await res.json()
    expect(json.code).toBe('VALIDATION_ERROR')
  })
})
