import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  createMockRuntime,
  createTestApp,
  createMockQueue,
  VALID_ORG,
} from '../helpers'
import { decryptObject } from '@weavz/core/crypto'
import { hashApiKeyForStorage } from '@weavz/core/auth'
import type { Runtime } from '@weavz/core/providers'

afterEach(() => {
  vi.unstubAllGlobals()
})

function createSequencedSelectDb(
  selectResults: unknown[][],
  options: { insertResults?: unknown[][]; insertValues?: unknown[] } = {},
) {
  let selectIdx = 0
  let insertIdx = 0
  const chain = (result: unknown[]) => {
    const obj: Record<string, any> = {}
    obj.from = () => obj
    obj.leftJoin = () => obj
    obj.innerJoin = () => obj
    obj.where = () => obj
    obj.limit = () => obj
    obj.offset = () => obj
    obj.orderBy = () => obj
    obj.onConflictDoNothing = () => Promise.resolve(result)
    obj.onConflictDoUpdate = () => Promise.resolve(result)
    obj.returning = () => Promise.resolve(result)
    obj.values = (values: unknown) => {
      options.insertValues?.push(values)
      return obj
    }
    obj.set = () => obj
    obj.then = (resolve: any, reject: any) => Promise.resolve(result).then(resolve, reject)
    return obj
  }

  const db: any = {
    select: () => {
      const result = selectResults[selectIdx] ?? []
      selectIdx += 1
      return chain(result)
    },
    insert: () => {
      const result = options.insertResults?.[insertIdx] ?? []
      insertIdx += 1
      return chain(result)
    },
    delete: () => chain([]),
    update: () => chain([]),
    execute: () => Promise.resolve([]),
    transaction: async (callback: (tx: any) => Promise<any>) => callback(db),
  }

  return db
}

async function githubWebhookSignature(secret: string, payload: string) {
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(payload))
  const hex = Array.from(new Uint8Array(signature), byte => byte.toString(16).padStart(2, '0')).join('')
  return `sha256=${hex}`
}

describe('Health and root endpoints', () => {
  it('GET / returns status ok', async () => {
    const testApp = createTestApp(createMockRuntime())
    const res = await testApp.request('/')
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.status).toBe('ok')
    expect(json.service).toBe('weavz-api')
  })

  it('GET /health returns healthy', async () => {
    const testApp = createTestApp(createMockRuntime())
    const res = await testApp.request('/health')
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.status).toBe('healthy')
  })
})

describe('MCP OAuth discovery and dynamic client registration', () => {
  it('advertises dynamic client registration in OAuth metadata', async () => {
    const testApp = createTestApp(createMockRuntime())
    const res = await testApp.request('/.well-known/oauth-authorization-server')

    expect(res.status).toBe(200)
    const json = await res.json() as any
    expect(json.registration_endpoint).toBe('http://localhost:3000/oauth/register')
    expect(json.device_authorization_endpoint).toBe('http://localhost:3000/oauth/device/code')
    expect(json.grant_types_supported).toEqual(['authorization_code', 'refresh_token', 'urn:ietf:params:oauth:grant-type:device_code'])
    expect(json.token_endpoint_auth_methods_supported).toContain('none')
  })

  it('registers public PKCE MCP clients with validated redirect URIs', async () => {
    const testApp = createTestApp(createMockRuntime())
    const res = await testApp.request('/oauth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_name: 'Cursor',
        redirect_uris: ['http://localhost:39117/callback'],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        scope: 'mcp:tools mcp:code',
      }),
    })

    expect(res.status).toBe(201)
    const json = await res.json() as any
    expect(json.client_id).toMatch(/^mcp_client_[0-9a-f]+$/)
    expect(json.redirect_uris).toEqual(['http://localhost:39117/callback'])
    expect(json.grant_types).toEqual(['authorization_code', 'refresh_token'])
    expect(json.token_endpoint_auth_method).toBe('none')
    expect(json.scope).toBe('mcp:tools mcp:code')
  })

  it('registers both advertised MCP scopes when scope is omitted', async () => {
    const testApp = createTestApp(createMockRuntime())
    const res = await testApp.request('/oauth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_name: 'ChatGPT',
        redirect_uris: ['https://chatgpt.com/connector/oauth/test'],
      }),
    })

    expect(res.status).toBe(201)
    expect((await res.json() as any).scope).toBe('mcp:tools mcp:code')
  })

  it('uses the advertised scopes for an empty registration scope', async () => {
    const testApp = createTestApp(createMockRuntime())
    const res = await testApp.request('/oauth/register', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ redirect_uris: ['https://chatgpt.com/connector/oauth/test'], scope: '' }),
    })
    expect(res.status).toBe(201)
    expect((await res.json() as any).scope).toBe('mcp:tools mcp:code')
  })

  it('preserves an explicitly restricted registration scope', async () => {
    const testApp = createTestApp(createMockRuntime())
    const res = await testApp.request('/oauth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        redirect_uris: ['https://chatgpt.com/connector/oauth/test'],
        scope: 'mcp:tools',
      }),
    })

    expect(res.status).toBe(201)
    expect((await res.json() as any).scope).toBe('mcp:tools')
  })

  it('logs out OAuth chooser sessions and returns to login with the authorize callback', async () => {
    const testApp = createTestApp(createMockRuntime())
    const returnUrl = 'http://localhost:3000/oauth/authorize?response_type=code&client_id=mcp_client_test'
    const res = await testApp.request('/oauth/authorize/logout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ return_url: returnUrl }).toString(),
    })

    expect(res.status).toBe(303)
    const location = res.headers.get('location')
    expect(location).toBeTruthy()
    const redirect = new URL(location!)
    expect(redirect.origin).toBe('http://localhost:3000')
    expect(redirect.pathname).toBe('/login')
    expect(redirect.searchParams.get('callbackURL')).toBe(returnUrl)
  })

  it('registers Cursor native MCP clients with trusted callback redirect URIs', async () => {
    const testApp = createTestApp(createMockRuntime())
    const res = await testApp.request('/oauth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_name: 'Cursor',
        redirect_uris: ['cursor://anysphere.cursor-mcp/oauth/callback'],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        scope: 'mcp:tools mcp:code',
      }),
    })

    expect(res.status).toBe(201)
    const json = await res.json() as any
    expect(json.redirect_uris).toEqual(['cursor://anysphere.cursor-mcp/oauth/callback'])
  })

  it('registers Cursor native MCP clients with per-user callback redirect URIs', async () => {
    const testApp = createTestApp(createMockRuntime())
    const res = await testApp.request('/oauth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_name: 'Cursor',
        redirect_uris: ['cursor://anysphere.cursor-mcp/oauth/user-mfc-local/callback'],
        grant_types: ['authorization_code'],
        response_types: ['code'],
        scope: 'mcp:tools',
      }),
    })

    expect(res.status).toBe(201)
    const json = await res.json() as any
    expect(json.redirect_uris).toEqual(['cursor://anysphere.cursor-mcp/oauth/user-mfc-local/callback'])
  })

  it('rejects dynamic client registration with unsafe redirect URIs', async () => {
    const testApp = createTestApp(createMockRuntime())
    const res = await testApp.request('/oauth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        redirect_uris: ['http://evil.example/callback'],
      }),
    })

    expect(res.status).toBe(400)
    const json = await res.json() as any
    expect(json.error).toBe('invalid_redirect_uri')
  })

  it('rejects native redirect URIs outside trusted MCP client callbacks', async () => {
    const testApp = createTestApp(createMockRuntime())
    const res = await testApp.request('/oauth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        redirect_uris: ['cursor://attacker.example/oauth/callback'],
      }),
    })

    expect(res.status).toBe(400)
    const json = await res.json() as any
    expect(json.error).toBe('invalid_redirect_uri')
  })

  it('rejects dynamic client registration with unsupported scopes', async () => {
    const testApp = createTestApp(createMockRuntime())
    const res = await testApp.request('/oauth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        redirect_uris: ['http://localhost:39117/callback'],
        scope: 'mcp:tools admin:all',
      }),
    })

    expect(res.status).toBe(400)
    const json = await res.json() as any
    expect(json.error).toBe('invalid_client_metadata')
  })

  it('uses the public URL for OAuth consent continuation behind internal service bindings', async () => {
    const runtime = createMockRuntime({
      selectResult: [{
        id: '550e8400-e29b-41d4-a716-446655440021',
        orgId: VALID_ORG,
        workspaceId: '550e8400-e29b-41d4-a716-446655440001',
        name: 'Utility Agent',
        mode: 'CODE',
        authMode: 'oauth',
        suspendedAt: null,
      }],
    })
    runtime.config.publicUrl = 'https://dev-platform.weavz.io'
    const app = createTestApp(runtime, {
      auth: {
        api: {
          getSession: async () => ({
            session: { id: 'test-session' },
            user: { id: 'user-1', email: 'user@example.com', name: 'User' },
          }),
        },
      } as any,
    })
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: 'claude-test-client',
      code_challenge: 'challenge',
      code_challenge_method: 'S256',
      redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
      state: 'state',
      scope: 'mcp:tools mcp:code',
      resource: 'https://dev-platform.weavz.io/mcp/srv_550e8400-e29b-41d4-a716-446655440021',
    })

    const res = await app.request(`http://internal/oauth/authorize?${params.toString()}`)

    expect(res.status).toBe(200)
    const html = await res.text()
    expect(html).toContain('https://dev-platform.weavz.io/oauth/authorize?')
    expect(html).not.toContain('http://internal/oauth/authorize')
  })

  it('rejects MCP OAuth authorize requests when resource origin does not match public URL', async () => {
    const runtime = createMockRuntime()
    runtime.config.publicUrl = 'https://dev-platform.weavz.io'
    const app = createTestApp(runtime)
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: 'mcp_client_test',
      code_challenge: 'challenge',
      code_challenge_method: 'S256',
      redirect_uri: 'http://localhost:50471/callback',
      state: 'state',
      scope: 'mcp:tools',
      resource: 'https://attacker.example/mcp/srv_550e8400-e29b-41d4-a716-446655440021',
    })

    const res = await app.request(`/oauth/authorize?${params.toString()}`)

    expect(res.status).toBe(400)
    expect(await res.text()).toContain('MCP endpoint mismatch')
  })
})

describe('Auth middleware', () => {
  let testApp: ReturnType<typeof createTestApp>

  beforeEach(() => {
    testApp = createTestApp(createMockRuntime())
  })

  it('rejects requests without any auth', async () => {
    const res = await testApp.request('/api/v1/connections')
    expect(res.status).toBe(401)
  })

  it('accepts service key + org ID', async () => {
    const res = await testApp.request('/api/v1/connections', {
      headers: {
        'X-Service-Key': 'test-service-key-12345',
        'X-Org-ID': VALID_ORG,
      },
    })
    expect(res.status).toBe(200)
  })

  it('accepts additional service keys for rotation and test access', async () => {
    const runtime = createMockRuntime()
    runtime.config.serviceKeys = ['secondary-service-key']
    const app = createTestApp(runtime)

    const res = await app.request('/api/v1/connections', {
      headers: {
        'X-Service-Key': 'secondary-service-key',
        'X-Org-ID': VALID_ORG,
      },
    })
    expect(res.status).toBe(200)
  })

  it('accepts additional service keys on org bootstrap', async () => {
    const runtime = createMockRuntime({
      insertResult: [{ id: VALID_ORG, name: 'Secondary Org', slug: 'secondary-org' }],
    })
    runtime.config.serviceKeys = ['secondary-service-key']
    const app = createTestApp(runtime)

    const res = await app.request('/api/v1/orgs', {
      method: 'POST',
      headers: {
        'X-Service-Key': 'secondary-service-key',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ name: 'Secondary Org', slug: 'secondary-org' }),
    })
    expect(res.status).toBe(201)
    const json = await res.json()
    expect(json.org.id).toBe(VALID_ORG)
  })

  it('rejects invalid service key', async () => {
    const res = await testApp.request('/api/v1/connections', {
      headers: {
        'X-Service-Key': 'wrong-key',
        'X-Org-ID': VALID_ORG,
      },
    })
    expect(res.status).toBe(401)
  })

  it('rejects service key without org ID', async () => {
    const res = await testApp.request('/api/v1/connections', {
      headers: {
        'X-Service-Key': 'test-service-key-12345',
      },
    })
    expect(res.status).toBe(400)
  })

  it('rejects invalid UUID in X-Org-ID', async () => {
    const res = await testApp.request('/api/v1/connections', {
      headers: {
        'X-Service-Key': 'test-service-key-12345',
        'X-Org-ID': 'not-a-uuid',
      },
    })
    expect(res.status).toBe(400)
  })

  it('rejects MCP bearer tokens on /api/v1/* org routes', async () => {
    const runtime = createMockRuntime({
      selectResult: [{
        id: '550e8400-e29b-41d4-a716-446655440021',
        orgId: VALID_ORG,
        workspaceId: null,
        name: 'MCP Server',
        mode: 'TOOLS',
        bearerTokenHash: 'hash',
        createdBy: 'test-user',
        endUserId: null,
        suspendedAt: null,
      }],
    })
    const app = createTestApp(runtime)

    const res = await app.request('/api/v1/connections', {
      headers: {
        Authorization: 'Bearer mcp_test_token',
      },
    })

    expect(res.status).toBe(403)
    const json = await res.json() as any
    expect(json.code).toBe('AUTH_SCOPE_DENIED')
  })

  it('rejects stored end-user MCP bearer tokens on /api/v1/* org routes', async () => {
    const token = 'mcp_stored_end_user_token'
    const runtime = createMockRuntime()
    ;(runtime as any).db = createSequencedSelectDb([
      [],
      [{
        token: {
          id: 'token-1',
          endUserId: '550e8400-e29b-41d4-a716-446655440031',
          tokenHash: await hashApiKeyForStorage(token),
          expiresAt: new Date(Date.now() + 60_000),
          revokedAt: null,
        },
        server: {
          id: '550e8400-e29b-41d4-a716-446655440021',
          orgId: VALID_ORG,
          workspaceId: '550e8400-e29b-41d4-a716-446655440022',
          name: 'Stored token MCP Server',
          mode: 'TOOLS',
          authMode: 'bearer',
          bearerTokenHash: null,
          createdBy: 'test-user',
          endUserId: null,
          suspendedAt: null,
        },
      }],
    ]) as any
    const app = createTestApp(runtime)

    const res = await app.request('/api/v1/connections', {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    })

    expect(res.status).toBe(403)
    const json = await res.json() as any
    expect(json.code).toBe('AUTH_SCOPE_DENIED')
  })

  it('still accepts MCP bearer tokens on /mcp/* protocol endpoint', async () => {
    const runtime = createMockRuntime({
      selectResult: [{
        id: '550e8400-e29b-41d4-a716-446655440021',
        orgId: VALID_ORG,
        workspaceId: null,
        name: 'MCP Server',
        description: null,
        mode: 'TOOLS',
        bearerTokenHash: 'hash',
        createdBy: 'test-user',
        endUserId: null,
        suspendedAt: null,
      }],
    })
    const app = createTestApp(runtime)

    const res = await app.request('/mcp/srv_550e8400-e29b-41d4-a716-446655440021', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer mcp_test_token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {},
      }),
    })

    expect(res.status).toBe(200)
    const json = await res.json() as any
    expect(json.result?.serverInfo?.name).toBe('weavz')
  })

  it('advertises mcp:code in the OAuth challenge for CODE MCP servers', async () => {
    const runtime = createMockRuntime({
      selectResult: [{
        id: '550e8400-e29b-41d4-a716-446655440021',
        orgId: VALID_ORG,
        workspaceId: '550e8400-e29b-41d4-a716-446655440001',
        name: 'Code MCP Server',
        mode: 'CODE',
        authMode: 'oauth',
        bearerTokenHash: null,
        createdBy: 'test-user',
        endUserId: null,
        suspendedAt: null,
      }],
    })
    const app = createTestApp(runtime)

    const res = await app.request('/mcp/srv_550e8400-e29b-41d4-a716-446655440021', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {},
      }),
    })

    expect(res.status).toBe(401)
    expect(res.headers.get('WWW-Authenticate')).toContain('scope="mcp:tools mcp:code"')
  })
})

describe('Public ingress rate limiting', () => {
  it('rate limits public per-trigger webhook ingress by IP before handler work', async () => {
    const runtime = createMockRuntime()
    runtime.config = { ...runtime.config, publicWebhookRateLimitPerMinute: 1 }
    const app = createTestApp(runtime)

    const first = await app.request('/api/v1/webhooks/missing/path', {
      headers: { 'cf-connecting-ip': '203.0.113.10' },
    })
    const second = await app.request('/api/v1/webhooks/missing/path', {
      headers: { 'cf-connecting-ip': '203.0.113.10' },
    })

    expect(first.status).not.toBe(429)
    expect(second.status).toBe(429)
    const json = await second.json() as any
    expect(json.code).toBe('RATE_LIMITED')
  })

  it('rate limits public app-event ingress by IP before event processing', async () => {
    const runtime = createMockRuntime()
    runtime.config = { ...runtime.config, publicWebhookRateLimitPerMinute: 1 }
    const app = createTestApp(runtime)

    const first = await app.request('/api/v1/app-events/not-real', {
      method: 'POST',
      headers: { 'cf-connecting-ip': '203.0.113.11', 'Content-Type': 'application/json' },
      body: JSON.stringify({ event_id: 'evt_123' }),
    })
    const second = await app.request('/api/v1/app-events/not-real', {
      method: 'POST',
      headers: { 'cf-connecting-ip': '203.0.113.11', 'Content-Type': 'application/json' },
      body: JSON.stringify({ event_id: 'evt_123' }),
    })

    expect(first.status).not.toBe(429)
    expect(second.status).toBe(429)
    const json = await second.json() as any
    expect(json.code).toBe('RATE_LIMITED')
  })
})

describe('Approval API security', () => {
  const approvalId = 'apr_test'
  const workspaceId = '550e8400-e29b-41d4-a716-446655440010'
  const apiKey = 'wvz_approval_test_key'

  function approvalRequest(overrides: Record<string, unknown> = {}) {
    return {
      id: approvalId,
      orgId: VALID_ORG,
      workspaceId,
      status: 'pending',
      requestedByType: 'api_key',
      requestedById: 'other-key',
      integrationName: 'slack',
      integrationAlias: 'team_chat',
      actionName: 'send_channel_message',
      source: 'rest',
      expiresAt: new Date(Date.now() + 60_000),
      ...overrides,
    }
  }

  async function appWithApiKey(permissions: Record<string, unknown> | null, request = approvalRequest()) {
    const keyHash = await hashApiKeyForStorage(apiKey)
    const runtime = createMockRuntime()
    runtime.db = createSequencedSelectDb([
      [{
        id: 'key-1',
        orgId: VALID_ORG,
        keyHash,
        permissions,
        expiresAt: null,
      }],
      [request],
      request.workspaceId ? [{ id: request.workspaceId }] : [],
    ]) as Runtime['db']
    return createTestApp(runtime)
  }

  it('requires explicit approval decision permission for API keys', async () => {
    const app = await appWithApiKey({ scope: 'org' })

    const res = await app.request(`/api/v1/approvals/${approvalId}/approve`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ reason: 'approved' }),
    })

    expect(res.status).toBe(403)
    const json = await res.json() as any
    expect(json.code).toBe('APPROVAL_DECISION_SCOPE_REQUIRED')
  })

  it('allows a decision-capable API key to reach request state checks for its own request', async () => {
    const app = await appWithApiKey(
      { scope: 'org', approvals: { decide: true } },
      approvalRequest({ requestedById: 'key-1', status: 'approved' }),
    )

    const res = await app.request(`/api/v1/approvals/${approvalId}/approve`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ reason: 'approved' }),
    })

    expect(res.status).toBe(409)
    const json = await res.json() as any
    expect(json.code).toBe('APPROVAL_ALREADY_DECIDED')
  })

  it('blocks workspace-scoped API keys from org-level approval requests by id', async () => {
    const app = await appWithApiKey(
      { scope: 'workspace', workspaceIds: [workspaceId], approvals: { decide: true } },
      approvalRequest({ workspaceId: null }),
    )

    const res = await app.request(`/api/v1/approvals/${approvalId}`, {
      headers: { Authorization: `Bearer ${apiKey}` },
    })

    expect(res.status).toBe(403)
    const json = await res.json() as any
    expect(json.code).toBe('SCOPE_DENIED')
  })
})

describe('Connections API validation', () => {
  let testApp: ReturnType<typeof createTestApp>

  beforeEach(() => {
    testApp = createTestApp(createMockRuntime())
  })

  it('POST /api/v1/connections rejects invalid body', async () => {
    const res = await testApp.request('/api/v1/connections', {
      method: 'POST',
      headers: {
        'X-Service-Key': 'test-service-key-12345',
        'X-Org-ID': VALID_ORG,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ invalid: true }),
    })
    expect(res.status).toBe(400)
    const json = await res.json() as any
    expect(json.code).toBe('VALIDATION_ERROR')
  })

  it('POST /api/v1/connections rejects unsupported connection type', async () => {
    const res = await testApp.request('/api/v1/connections', {
      method: 'POST',
      headers: {
        'X-Service-Key': 'test-service-key-12345',
        'X-Org-ID': VALID_ORG,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        type: 'UNSUPPORTED_TYPE', externalId: 'ext-1',
        displayName: 'Test', integrationName: 'http',
      }),
    })
    expect(res.status).toBe(400)
    const json = await res.json() as any
    expect(json.code).toBe('VALIDATION_ERROR')
  })

  it('POST /api/v1/connections rejects authMethodKey incompatible with connection type', async () => {
    const res = await testApp.request('/api/v1/connections', {
      method: 'POST',
      headers: {
        'X-Service-Key': 'test-service-key-12345',
        'X-Org-ID': VALID_ORG,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        type: 'SECRET_TEXT',
        externalId: 'api-token',
        displayName: 'API Token',
        integrationName: 'slack',
        authMethodKey: 'oauth2',
        secretText: 'secret',
      }),
    })
    expect(res.status).toBe(400)
    const json = await res.json() as any
    expect(json.code).toBe('INVALID_AUTH_METHOD')
  })

  it('POST /api/v1/connections preserves OAuth2 auth props', async () => {
    const insertValues: unknown[] = []
    const runtime = createMockRuntime({
      selectResult: [{
        id: '00000000-0000-0000-0000-000000000001',
        displayName: 'Platform Zoho',
        clientId: 'platform-client',
        orgId: null,
      }],
      insertValues,
      insertResult: [{
        id: 'conn-zoho',
        externalId: 'zoho-oauth',
        displayName: 'Zoho OAuth',
        integrationName: 'zoho-mail',
        type: 'OAUTH2',
        endUserId: null,
        orgId: VALID_ORG,
        workspaceId: null,
        scope: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      }],
    })
    const app = createTestApp(runtime)

    const res = await app.request('/api/v1/connections', {
      method: 'POST',
      headers: {
        'X-Service-Key': 'test-service-key-12345',
        'X-Org-ID': VALID_ORG,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        type: 'OAUTH2',
        externalId: 'zoho-oauth',
        displayName: 'Zoho OAuth',
        integrationName: 'zoho-mail',
        accessToken: 'test-access-token',
        props: { location: 'zoho.eu' },
      }),
    })

    expect(res.status).toBe(201)
    const connectionInsert = insertValues.find((value): value is { integrationName: string; externalId: string; value: unknown } => {
      return typeof value === 'object' && value !== null &&
        (value as Record<string, unknown>).integrationName === 'zoho-mail' &&
        (value as Record<string, unknown>).externalId === 'zoho-oauth'
    })
    expect(connectionInsert).toBeDefined()
    const decrypted = await decryptObject<Record<string, unknown>>(connectionInsert!.value as any, runtime.config.encryptionKey)
    expect(decrypted.props).toEqual({ location: 'zoho.eu' })
  })
})

describe('endUserId rename', () => {
  let testApp: ReturnType<typeof createTestApp>

  beforeEach(() => {
    testApp = createTestApp(createMockRuntime({
      insertResult: [{
        id: 'conn-1',
        externalId: 'ext-1',
        displayName: 'Test',
        integrationName: 'amazon-s3',
        type: 'CUSTOM_AUTH',
        endUserId: 'end-user-123',
        orgId: VALID_ORG,
        workspaceId: null,
        scope: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      }],
    }))
  })

  it('POST /api/v1/connections accepts endUserId in body', async () => {
    const res = await testApp.request('/api/v1/connections', {
      method: 'POST',
      headers: {
        'X-Service-Key': 'test-service-key-12345',
        'X-Org-ID': VALID_ORG,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        type: 'CUSTOM_AUTH',
        externalId: 'ext-1',
        displayName: 'Test',
        integrationName: 'amazon-s3',
        endUserId: 'end-user-123',
        props: { accessKeyId: 'test', secretAccessKey: 'test', bucket: 'bucket' },
      }),
    })
    // Should pass validation (not 400 VALIDATION_ERROR)
    // May fail for other reasons with mock DB, but not validation
    expect(res.status).not.toBe(400)
  })

  it('POST /api/v1/connections returns endUserId (not userId) in response', async () => {
    const res = await testApp.request('/api/v1/connections', {
      method: 'POST',
      headers: {
        'X-Service-Key': 'test-service-key-12345',
        'X-Org-ID': VALID_ORG,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        type: 'CUSTOM_AUTH',
        externalId: 'ext-1',
        displayName: 'Test',
        integrationName: 'amazon-s3',
        endUserId: 'end-user-123',
        props: { accessKeyId: 'test', secretAccessKey: 'test', bucket: 'bucket' },
      }),
    })
    if (res.status === 201) {
      const json = await res.json() as any
      expect(json.connection).toHaveProperty('endUserId')
      expect(json.connection).not.toHaveProperty('userId')
    }
  })

  it('POST /api/v1/actions/execute accepts endUserId in body', async () => {
    const res = await testApp.request('/api/v1/actions/execute', {
      method: 'POST',
      headers: {
        'X-Service-Key': 'test-service-key-12345',
        'X-Org-ID': VALID_ORG,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        integrationName: 'http',
        actionName: 'send_request',
        input: { url: 'https://example.com' },
        workspaceId: '550e8400-e29b-41d4-a716-446655440001',
        endUserId: 'end-user-456',
      }),
    })
    // Should not fail on validation — endUserId is accepted
    const json = await res.json() as any
    expect(json.code).not.toBe('VALIDATION_ERROR')
  })

  it('POST /api/v1/connections/resolve accepts endUserId', async () => {
    const res = await testApp.request('/api/v1/connections/resolve', {
      method: 'POST',
      headers: {
        'X-Service-Key': 'test-service-key-12345',
        'X-Org-ID': VALID_ORG,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        integrationName: 'http',
        workspaceId: '550e8400-e29b-41d4-a716-446655440001',
        endUserId: 'end-user-789',
      }),
    })
    const json = await res.json() as any
    expect(json.code).not.toBe('VALIDATION_ERROR')
  })
})

describe('Connect API validation', () => {
  it('POST /api/v1/connect/token rejects missing fields', async () => {
    const testApp = createTestApp(createMockRuntime())
    const res = await testApp.request('/api/v1/connect/token', {
      method: 'POST',
      headers: {
        'X-Service-Key': 'test-service-key-12345',
        'X-Org-ID': VALID_ORG,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ integrationName: 'gmail' }),
    })
    expect(res.status).toBe(400)
    const json = await res.json() as any
    expect(json.code).toBe('VALIDATION_ERROR')
  })

  it('POST /api/v1/connect/token requires auth', async () => {
    const testApp = createTestApp(createMockRuntime())
    const res = await testApp.request('/api/v1/connect/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ integrationName: 'gmail', connectionName: 'Test', externalId: 'ext-1' }),
    })
    expect(res.status).toBe(401)
  })

  it('POST /api/v1/connect/token checks workspace scope before OAuth app policy', async () => {
    const apiKey = 'wvz_abcdef1234567890abcdef1234567890abcdef1234567890abcdef12345678'
    const targetWorkspaceId = '550e8400-e29b-41d4-a716-446655440001'
    const allowedWorkspaceId = '550e8400-e29b-41d4-a716-446655440002'
    const runtime = createMockRuntime()
    ;(runtime as any).db = createSequencedSelectDb([[
      {
        id: '550e8400-e29b-41d4-a716-446655440080',
        orgId: VALID_ORG,
        keyHash: await hashApiKeyForStorage(apiKey),
        keyPrefix: 'wvz_abcdef',
        permissions: { scope: 'workspace', workspaceIds: [allowedWorkspaceId] },
        expiresAt: null,
      },
    ]])
    const testApp = createTestApp(runtime)

    const res = await testApp.request('/api/v1/connect/token', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        integrationName: 'gmail',
        connectionName: 'Gmail',
        externalId: 'gmail-default',
        workspaceId: targetWorkspaceId,
      }),
    })

    expect(res.status).toBe(403)
    const json = await res.json() as any
    expect(json.code).toBe('SCOPE_DENIED')
  })

  it('POST /api/v1/connect/token accepts non-OAuth workspace integrations', async () => {
    const workspaceId = '550e8400-e29b-41d4-a716-446655440001'
    const workspaceIntegrationId = '550e8400-e29b-41d4-a716-446655440090'
    const insertValues: unknown[] = []
    const session = {
      id: '550e8400-e29b-41d4-a716-446655440091',
      orgId: VALID_ORG,
      workspaceId,
      workspaceIntegrationId,
      tokenHash: 'abc123',
      integrationName: 'airtable',
      authMethodKey: 'api_key',
      connectionName: 'Airtable',
      externalId: 'airtable-user',
      status: 'PENDING',
      scope: 'USER',
      expiresAt: new Date(Date.now() + 60_000),
      createdAt: new Date(),
    }
    const runtime = createMockRuntime()
    ;(runtime as any).db = createSequencedSelectDb(
      [
        [{ id: workspaceId }],
        [{
          id: workspaceIntegrationId,
          workspaceId,
          integrationName: 'airtable',
          authMethodKey: 'api_key',
          oauthAppMode: null,
          oauthAppId: null,
        }],
      ],
      { insertResults: [[session]], insertValues },
    )
    const testApp = createTestApp(runtime)

    const res = await testApp.request('/api/v1/connect/token', {
      method: 'POST',
      headers: {
        'X-Service-Key': 'test-service-key-12345',
        'X-Org-ID': VALID_ORG,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        integrationName: 'airtable',
        workspaceIntegrationId,
        connectionName: 'Airtable',
        externalId: 'airtable-user',
        workspaceId,
        scope: 'USER',
      }),
    })

    expect(res.status).toBe(200)
    const json = await res.json() as any
    expect(json.token).toMatch(/^cst_/)
    expect(json.connectUrl).toContain('/connect?token=cst_')
    expect(insertValues[0]).toMatchObject({
      orgId: VALID_ORG,
      workspaceId,
      workspaceIntegrationId,
      integrationName: 'airtable',
      authMethodKey: 'api_key',
      connectionName: 'Airtable',
      externalId: 'airtable-user',
      scope: 'USER',
    })
    expect((insertValues[0] as any).oauthAppMode).toBeUndefined()
    expect((insertValues[0] as any).oauthAppId).toBeUndefined()
  })

  it('POST /api/v1/connect/init rejects missing token', async () => {
    const testApp = createTestApp(createMockRuntime())
    const res = await testApp.request('/api/v1/connect/init', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    })
    expect(res.status).toBe(400)
  })

  it('POST /api/v1/connect/init rejects invalid token', async () => {
    const testApp = createTestApp(createMockRuntime())
    const res = await testApp.request('/api/v1/connect/init', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: 'cst_invalid_token_12345' }),
    })
    expect(res.status).toBe(401)
  })

  it('POST /api/v1/connect/complete rejects missing token', async () => {
    const testApp = createTestApp(createMockRuntime())
    const res = await testApp.request('/api/v1/connect/complete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    })
    expect(res.status).toBe(400)
  })

  it('POST /api/v1/connect/complete does not replace a duplicate connection from another workspace', async () => {
    const sessionWorkspaceId = '550e8400-e29b-41d4-a716-446655440001'
    const existingWorkspaceId = '550e8400-e29b-41d4-a716-446655440002'
    const updateSets: Array<Record<string, unknown>> = []
    const session = {
      id: '550e8400-e29b-41d4-a716-446655440010',
      orgId: VALID_ORG,
      workspaceId: sessionWorkspaceId,
      endUserId: '550e8400-e29b-41d4-a716-446655440011',
      scope: 'USER',
      tokenHash: 'abc123',
      integrationName: 'telegram-bot',
      connectionName: 'Telegram Bot',
      externalId: 'shared-telegram',
      status: 'CONNECTING',
      oauthAppId: null,
      expiresAt: new Date(Date.now() + 60_000),
      createdAt: new Date(),
    }
    const existingConnection = {
      id: '550e8400-e29b-41d4-a716-446655440012',
      orgId: VALID_ORG,
      workspaceId: existingWorkspaceId,
      endUserId: '550e8400-e29b-41d4-a716-446655440013',
      scope: 'USER',
      externalId: 'shared-telegram',
      displayName: 'Other Telegram Bot',
      integrationName: 'telegram-bot',
      type: 'SECRET_TEXT',
      status: 'ACTIVE',
      value: {},
      oauthAppId: null,
      suspended: false,
      suspendedAt: null,
      suspendReason: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    }
    const selects = [[session], [existingConnection]]
    let selectIndex = 0
    const chain = (result: unknown[], options: { duplicateInsert?: boolean } = {}) => {
      const obj: Record<string, any> = {}
      obj.from = () => obj
      obj.where = () => obj
      obj.limit = () => obj
      obj.values = () => obj
      obj.set = (value: Record<string, unknown>) => {
        updateSets.push(value)
        return obj
      }
      obj.returning = () => options.duplicateInsert
        ? Promise.reject({ code: '23505' })
        : Promise.resolve(result)
      obj.then = (resolve: any, reject: any) => Promise.resolve(result).then(resolve, reject)
      return obj
    }
    const db: any = {
      select: () => chain(selects[selectIndex++] ?? []),
      insert: () => chain([], { duplicateInsert: true }),
      update: () => chain([]),
      delete: () => chain([]),
      execute: () => Promise.resolve([]),
      transaction: async (callback: (tx: any) => Promise<any>) => callback(db),
    }
    const runtime = createMockRuntime()
    ;(runtime as any).db = db
    const testApp = createTestApp(runtime)

    const res = await testApp.request('/api/v1/connect/complete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: 'cst_test_token', secretText: 'bot-token' }),
    })

    expect(res.status).toBe(409)
    const json = await res.json() as any
    expect(json.code).toBe('DUPLICATE_CONNECTION')
    expect(updateSets).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ displayName: 'Telegram Bot', workspaceId: sessionWorkspaceId }),
    ]))
    expect(updateSets).toEqual(expect.arrayContaining([
      expect.objectContaining({ status: 'FAILED' }),
    ]))
  })

  it('GET /connect returns HTML page', async () => {
    const testApp = createTestApp(createMockRuntime())
    const res = await testApp.request('/connect?token=cst_test')
    expect(res.status).toBe(200)
    const text = await res.text()
    expect(text).toContain('<!DOCTYPE html>')
    expect(text).toContain('weavz-connect-result')
    expect(text).not.toContain('theme-toggle')
    expect(text).not.toContain('localStorage')
  })

  it('POST /api/v1/connect/property-options resolves custom auth dropdowns with connect token scope', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      anthropic: {
        models: {
          'claude-test-model': { id: 'claude-test-model', name: 'Claude Test Model' },
        },
      },
    }), { status: 200 })))

    const runtime = createMockRuntime({
      selectResult: [{
        id: '550e8400-e29b-41d4-a716-446655440010',
        orgId: VALID_ORG,
        workspaceId: '550e8400-e29b-41d4-a716-446655440001',
        tokenHash: 'hash-not-used-by-mock',
        integrationName: 'ai-toolkit',
        connectionName: 'AI Toolkit',
        externalId: 'ai-toolkit-default',
        status: 'CONNECTING',
        expiresAt: new Date(Date.now() + 60_000),
        createdAt: new Date(),
      }],
    })
    const testApp = createTestApp(runtime)

    const res = await testApp.request('/api/v1/connect/property-options', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token: 'cst_test_token',
        propertyName: 'model',
        input: { provider: 'anthropic' },
      }),
    })

    expect(res.status).toBe(200)
    const json = await res.json() as any
    expect(json.options).toEqual([
      { label: 'Claude Test Model', value: 'claude-test-model' },
    ])
  })
})

describe('Connect quota enforcement', () => {
  it('does not enforce resource quotas when Stripe is not configured', async () => {
    const runtime = createMockRuntime({
      selectResult: [{ count: 999 }],
      insertResult: [{
        id: '550e8400-e29b-41d4-a716-446655440090',
        orgId: VALID_ORG,
        name: 'Self-hosted key',
        keyPrefix: 'wvz_test',
        permissions: null,
        expiresAt: null,
        createdAt: new Date(),
      }],
    })
    const testApp = createTestApp(runtime)

    const res = await testApp.request('/api/v1/api-keys', {
      method: 'POST',
      headers: {
        'X-Service-Key': 'test-service-key-12345',
        'X-Org-ID': VALID_ORG,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ name: 'Self-hosted key' }),
    })

    expect(res.status).toBe(201)
  })

  it('POST /api/v1/connect/token blocks when connection quota is exceeded', async () => {
    const runtime = createMockRuntime({
      // Used by getResourceCounts() inside checkResourceQuota()
      selectResult: [{ count: 999 }],
    })
    runtime.config.stripeSecretKey = 'sk_test_dummy'
    const testApp = createTestApp(runtime)

    const res = await testApp.request('/api/v1/connect/token', {
      method: 'POST',
      headers: {
        'X-Service-Key': 'test-service-key-12345',
        'X-Org-ID': VALID_ORG,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        integrationName: 'ai-toolkit',
        connectionName: 'Quota Test',
        externalId: 'quota-test-ext',
        workspaceId: '550e8400-e29b-41d4-a716-446655440001',
      }),
    })

    expect(res.status).toBe(403)
    const json = await res.json() as any
    expect(json.code).toBe('QUOTA_EXCEEDED')
  })

  it('POST /api/v1/connect/complete re-checks quota before creating a connection', async () => {
    const mockSession = {
      id: '550e8400-e29b-41d4-a716-446655440010',
      orgId: VALID_ORG,
      workspaceId: '550e8400-e29b-41d4-a716-446655440001',
      tokenHash: 'abc123',
      workspaceIntegrationId: null,
      integrationName: 'openai',
      authMethodKey: 'api_key',
      oauthAppMode: null,
      oauthAppId: null,
      connectionName: 'Session Connection',
      externalId: 'session-ext',
      status: 'CONNECTING',
      expiresAt: new Date(Date.now() + 60_000),
      createdAt: new Date(),
      count: 999, // Used by getResourceCounts() inside checkResourceQuota()
    }

    const runtime = createMockRuntime({
      selectResult: [mockSession],
    })
    runtime.config.stripeSecretKey = 'sk_test_dummy'
    const testApp = createTestApp(runtime)

    const res = await testApp.request('/api/v1/connect/complete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: 'cst_test_token' }),
    })

    expect(res.status).toBe(403)
    const json = await res.json() as any
    expect(json.code).toBe('QUOTA_EXCEEDED')
  })

  it('POST /api/v1/end-users/portal/start-connect blocks when connection quota is exceeded', async () => {
    const mockEndUser = {
      id: '550e8400-e29b-41d4-a716-446655440011',
      orgId: VALID_ORG,
      workspaceId: '550e8400-e29b-41d4-a716-446655440001',
      externalId: 'eu-1',
      displayName: 'End User',
      connectTokenHash: 'abc123',
      connectTokenExpiresAt: new Date(Date.now() + 60_000),
      integrationName: 'ai-toolkit',
      alias: 'ai-toolkit',
      connectionStrategy: 'per_user',
      count: 999, // Used by getResourceCounts() inside checkResourceQuota()
    }

    const runtime = createMockRuntime({
      selectResult: [mockEndUser],
    })
    runtime.config.stripeSecretKey = 'sk_test_dummy'
    const testApp = createTestApp(runtime)

    const res = await testApp.request('/api/v1/end-users/portal/start-connect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: 'eut_test_token', integrationName: 'ai-toolkit' }),
    })

    expect(res.status).toBe(403)
    const json = await res.json() as any
    expect(json.code).toBe('QUOTA_EXCEEDED')
  })
})

describe('Integrations API (no auth required)', () => {
  it('GET /api/v1/integrations lists available integrations', async () => {
    const testApp = createTestApp(createMockRuntime())
    const res = await testApp.request('/api/v1/integrations')
    expect(res.status).toBe(200)
    const json = await res.json() as any
    expect(json.integrations).toBeInstanceOf(Array)
    expect(json.total).toBeGreaterThanOrEqual(1)
  }, 60_000)

  it('GET /api/v1/integrations?name=nonexistent returns 404', async () => {
    const testApp = createTestApp(createMockRuntime())
    const res = await testApp.request('/api/v1/integrations?name=nonexistent-integration-xyz')
    expect(res.status).toBe(404)
  })
})

describe('Auth endpoints', () => {
  it('GET /api/v1/auth/providers returns provider status', async () => {
    const testApp = createTestApp(createMockRuntime())
    const res = await testApp.request('/api/v1/auth/providers')
    expect(res.status).toBe(200)
    const json = await res.json() as any
    expect(json.email).toBe(true)
    expect(json.github).toBe(false)
    expect(json.google).toBe(false)
    expect(json.apple).toBe(false)
  })

  it('GET /api/v1/auth/providers reflects configured providers', async () => {
    const runtime = createMockRuntime()
    runtime.config.githubClientId = 'gh-id'
    runtime.config.githubClientSecret = 'gh-secret'
    const testApp = createTestApp(runtime)
    const res = await testApp.request('/api/v1/auth/providers')
    const json = await res.json() as any
    expect(json.github).toBe(true)
    expect(json.google).toBe(false)
  })

  it('POST /api/auth/* returns 503 when auth not configured', async () => {
    const testApp = createTestApp(createMockRuntime())
    const res = await testApp.request('/api/auth/sign-in/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'test@test.com', password: 'password' }),
    })
    expect(res.status).toBe(503)
    const json = await res.json() as any
    expect(json.error).toBe('Auth not configured')
  })

  it('GET /api/v1/auth/me returns 503 when auth not configured', async () => {
    const testApp = createTestApp(createMockRuntime())
    const res = await testApp.request('/api/v1/auth/me')
    expect(res.status).toBe(503)
    const json = await res.json() as any
    expect(json.code).toBe('AUTH_DISABLED')
  })

  it('POST /api/v1/auth/set-active-org returns 503 when auth not configured', async () => {
    const testApp = createTestApp(createMockRuntime())
    const res = await testApp.request('/api/v1/auth/set-active-org', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orgId: VALID_ORG }),
    })
    expect(res.status).toBe(503)
    const json = await res.json() as any
    expect(json.code).toBe('AUTH_DISABLED')
  })

  it('POST /api/v1/auth/create-org returns 503 when auth not configured', async () => {
    const testApp = createTestApp(createMockRuntime())
    const res = await testApp.request('/api/v1/auth/create-org', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Test Org', slug: 'test-org' }),
    })
    expect(res.status).toBe(503)
    const json = await res.json() as any
    expect(json.code).toBe('AUTH_DISABLED')
  })
})

describe('Webhook ingress route', () => {
  it('accepts signed GitHub Marketplace JSON pings before generic webhook lookup', async () => {
    const runtime = createMockRuntime({ selectResult: [] })
    runtime.config.githubMarketplaceWebhookSecret = 'github-marketplace-secret'
    const testApp = createTestApp(runtime)
    const body = JSON.stringify({ zen: 'Keep it logically awesome.' })
    const signature = await githubWebhookSignature(runtime.config.githubMarketplaceWebhookSecret, body)

    const res = await testApp.request('/api/v1/webhooks/github-marketplace', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-GitHub-Event': 'ping',
        'X-GitHub-Delivery': 'delivery-json-1',
        'X-Hub-Signature-256': signature,
      },
      body,
    })

    expect(res.status).toBe(200)
    const json = await res.json() as any
    expect(json).toMatchObject({ ok: true, event: 'ping', deliveryId: 'delivery-json-1' })
  })

  it('accepts signed GitHub Marketplace form-encoded payloads', async () => {
    const runtime = createMockRuntime()
    runtime.config.githubMarketplaceWebhookSecret = 'github-marketplace-secret'
    const testApp = createTestApp(runtime)
    const body = new URLSearchParams({
      payload: JSON.stringify({
        action: 'purchased',
        marketplace_purchase: { account: { id: 42 } },
      }),
    }).toString()
    const signature = await githubWebhookSignature(runtime.config.githubMarketplaceWebhookSecret, body)

    const res = await testApp.request('/api/v1/webhooks/github-marketplace', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'X-GitHub-Event': 'marketplace_purchase',
        'X-GitHub-Delivery': 'delivery-form-1',
        'X-Hub-Signature-256': signature,
      },
      body,
    })

    expect(res.status).toBe(200)
    const json = await res.json() as any
    expect(json).toMatchObject({
      ok: true,
      event: 'marketplace_purchase',
      deliveryId: 'delivery-form-1',
      action: 'purchased',
    })
  })

  it('rejects GitHub Marketplace webhooks with invalid signatures', async () => {
    const runtime = createMockRuntime()
    runtime.config.githubMarketplaceWebhookSecret = 'github-marketplace-secret'
    const testApp = createTestApp(runtime)

    const res = await testApp.request('/api/v1/webhooks/github-marketplace', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-GitHub-Event': 'ping',
        'X-GitHub-Delivery': 'delivery-bad-signature',
        'X-Hub-Signature-256': 'sha256=0000000000000000000000000000000000000000000000000000000000000000',
      },
      body: JSON.stringify({ zen: 'bad signature' }),
    })

    expect(res.status).toBe(401)
    const json = await res.json() as any
    expect(json.code).toBe('INVALID_SIGNATURE')
  })

  it('fails closed when the GitHub Marketplace webhook secret is missing', async () => {
    const testApp = createTestApp(createMockRuntime())

    const res = await testApp.request('/api/v1/webhooks/github-marketplace', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-GitHub-Event': 'ping',
        'X-GitHub-Delivery': 'delivery-missing-secret',
      },
      body: JSON.stringify({ zen: 'missing secret' }),
    })

    expect(res.status).toBe(503)
    const json = await res.json() as any
    expect(json.code).toBe('WEBHOOK_NOT_CONFIGURED')
  })

  it('returns 404 for unknown webhook path', async () => {
    const testApp = createTestApp(createMockRuntime({ selectResult: [] }))
    const res = await testApp.request('/api/v1/webhooks/unknown/path', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ test: true }),
    })
    expect(res.status).toBe(404)
  })
})

describe('Workspace route path validation', () => {
  const authHeaders = {
    'X-Service-Key': 'test-service-key-12345',
    'X-Org-ID': VALID_ORG,
  }

  it('rejects invalid workspace IDs before querying uuid columns', async () => {
    const testApp = createTestApp(createMockRuntime())
    const res = await testApp.request('/api/v1/workspaces/nonexistent-id', {
      headers: authHeaders,
    })

    expect(res.status).toBe(400)
    const json = await res.json() as any
    expect(json.code).toBe('VALIDATION_ERROR')
    expect(json.error).toContain('Invalid path parameter: id')
  })

  it('rejects invalid workspace integration path IDs before querying uuid columns', async () => {
    const testApp = createTestApp(createMockRuntime())
    const res = await testApp.request('/api/v1/workspaces/not-a-uuid/integrations/not-a-uuid', {
      method: 'DELETE',
      headers: authHeaders,
    })

    expect(res.status).toBe(400)
    const json = await res.json() as any
    expect(json.code).toBe('VALIDATION_ERROR')
    expect(json.error).toContain('Invalid path parameter: workspaceId')
  })
})

describe('Runtime middleware injection', () => {
  it('runtime is available in route handlers', async () => {
    const testApp = createTestApp(createMockRuntime())
    const res = await testApp.request('/api/v1/connections', {
      headers: {
        'X-Service-Key': 'test-service-key-12345',
        'X-Org-ID': VALID_ORG,
      },
    })
    expect(res.status).toBe(200)
  })

  it('different runtimes are isolated between test apps', async () => {
    const runtime1 = createMockRuntime({ selectResult: [{ conn: { id: '1' }, euExternalId: null }] })
    const runtime2 = createMockRuntime({ selectResult: [] })

    const app1 = createTestApp(runtime1)
    const app2 = createTestApp(runtime2)

    const res1 = await app1.request('/api/v1/connections', {
      headers: {
        'X-Service-Key': 'test-service-key-12345',
        'X-Org-ID': VALID_ORG,
      },
    })
    const res2 = await app2.request('/api/v1/connections', {
      headers: {
        'X-Service-Key': 'test-service-key-12345',
        'X-Org-ID': VALID_ORG,
      },
    })

    const json1 = await res1.json() as any
    const json2 = await res2.json() as any
    expect(json1.connections.length).toBe(1)
    expect(json2.connections.length).toBe(0)
  })
})
