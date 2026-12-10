import { describe, it, expect, vi } from 'vitest'
import { createMockRuntime, createTestApp, VALID_ORG } from '../helpers'
import { addonSubscriptions, mcpServers, sandboxInstances, usageRecords } from '@weavz/core/db'
import { PgDialect } from 'drizzle-orm/pg-core'
import { hashToken } from '../../src/lib/mcp/protocol'
import { inferMcpConnectorProvider } from '../../src/lib/mcp/connector-profile'

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

async function pkceS256(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  return base64UrlEncode(new Uint8Array(digest))
}

function createSequencedDb(selectResults: unknown[][], options: { insertValues?: unknown[]; insertResults?: unknown[][]; updateResults?: unknown[][] } = {}) {
  let selectIdx = 0
  let insertIdx = 0
  let updateIdx = 0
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

  const nextSelect = () => {
    const result = selectResults[selectIdx] ?? []
    selectIdx += 1
    return result
  }

  const db = {
    select: () => chain(nextSelect()),
    insert: () => chain(options.insertResults?.[insertIdx++] ?? []),
    delete: () => chain([]),
    update: () => chain(options.updateResults?.[updateIdx++] ?? []),
    execute: () => Promise.resolve([]),
    transaction: async (callback: (tx: any) => Promise<any>) => callback(db),
  } as any

  return db
}

function createExecuteCodeQuotaDb(server: unknown, actionExecutions: number, reservationRows: unknown[] = []) {
  const usageRow = { id: 'usage-fixture', orgId: VALID_ORG, periodStart: new Date(new Date().getFullYear(), new Date().getMonth(), 1), actionExecutions, codeExecutions: 0, sandboxSeconds: 0 }
  let receipt: any
  const executeCalls: unknown[] = []
  let executeIdx = 0
  const chain = (result: unknown[]) => {
    const obj: Record<string, any> = {}
    obj.from = () => obj
    obj.leftJoin = () => obj
    obj.where = () => obj
    obj.limit = () => obj
    obj.offset = () => obj
    obj.orderBy = () => obj
    obj.onConflictDoNothing = () => Promise.resolve(result)
    obj.onConflictDoUpdate = () => Promise.resolve(result)
    obj.returning = () => Promise.resolve(result)
    obj.values = () => obj
    obj.set = () => obj
    obj.then = (resolve: any, reject: any) => Promise.resolve(result).then(resolve, reject)
    return obj
  }

  const db = {
    insert: (table: unknown) => {
      const obj = chain([])
      obj.values = (value: any) => { if (table === sandboxInstances) receipt = structuredClone(value); return obj }
      return obj
    },
    update: (table: unknown) => ({ set: (value: any) => {
      const apply = () => {
        if (table === usageRecords) {
          const query = new PgDialect().sqlToQuery(value.sandboxSeconds)
          usageRow.sandboxSeconds = query.sql.includes('greatest') ? Math.max(0, usageRow.sandboxSeconds - Number(query.params[0])) : usageRow.sandboxSeconds + Number(query.params[0])
        } else if (table === sandboxInstances) Object.assign(receipt, value)
        return [{ current: usageRow.sandboxSeconds }]
      }
      return { where: () => ({ returning: () => Promise.resolve(apply()), then: (resolve: any, reject: any) => Promise.resolve().then(apply).then(resolve, reject) }) }
    } }),
    delete: () => chain([]),
    executeCalls,
    execute: (query: unknown) => {
      executeCalls.push(query)
      executeIdx += 1
      return Promise.resolve(executeIdx === 1 ? reservationRows : [])
    },
    select: () => {
      let selectedTable: unknown
      const obj = chain([])
      obj.from = (table: unknown) => {
        selectedTable = table
        return obj
      }
      obj.then = (resolve: any, reject: any) => {
        const result = selectedTable === mcpServers
          ? [server]
          : selectedTable === usageRecords
            ? [usageRow]
            : selectedTable === sandboxInstances && receipt ? [receipt]
            : selectedTable === addonSubscriptions
              ? []
              : []
        return Promise.resolve(result).then(resolve, reject)
      }
      return obj
    },
    transaction: async (callback: (tx: any) => Promise<any>) => callback(db),
  } as any

  return db
}

const SERVICE_HEADERS = {
  'X-Service-Key': 'test-service-key-12345',
  'X-Org-ID': VALID_ORG,
  'Content-Type': 'application/json',
}

describe('MCP route security checks', () => {
  it.each([
    ['/mcp/weavz', true],
    ['/mcp/weavz', false],
    ['/mcp/srv_550e8400-e29b-41d4-a716-446655441001', true],
    ['/mcp/srv_550e8400-e29b-41d4-a716-446655441001', false],
  ] as const)('uses the runtime rate limiter for %s (allowed=%s)', async (path, allowed) => {
    const server = {
      id: '550e8400-e29b-41d4-a716-446655441001', orgId: VALID_ORG,
      workspaceId: '550e8400-e29b-41d4-a716-446655441002',
      endUserId: '550e8400-e29b-41d4-a716-446655441003',
      name: 'Connector MCP', authMode: 'oauth', mode: 'CODE',
      settings: { connector: { enabled: true } }, suspendedAt: null,
    }
    const runtime = createMockRuntime()
    runtime.config.stripeSecretKey = 'sk_test_dummy'
    await runtime.cache.set(`plan:${VALID_ORG}`, 'pro', 300)
    const write = vi.spyOn(runtime.cache, 'set').mockRejectedValue(new Error('KV PUT failed: 429 Too Many Requests'))
    const check = vi.fn(async () => ({ allowed, resetAt: Math.floor(Date.now() / 1000) + 60 }))
    runtime.rateLimiter = { check }
    runtime.db = createSequencedDb([[{ server, token: {
      id: '550e8400-e29b-41d4-a716-446655441004', endUserId: server.endUserId,
      scopes: ['mcp:tools', 'mcp:code'],
    } }]])
    const res = await createTestApp(runtime).request(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer mcpo_rate_limiter_fixture' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' }),
    })
    expect(res.status).toBe(allowed ? 200 : 429)
    expect(check).toHaveBeenCalledWith(`rate:${VALID_ORG}`, 600)
    expect(write).not.toHaveBeenCalled()
    if (!allowed) expect(Number(res.headers.get('Retry-After'))).toBeGreaterThan(0)
  })

  it('accepts advertised connector scopes after scope-free dynamic registration', async () => {
    const inserts: any[] = []
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([], { insertValues: inserts })
    const app = createTestApp(runtime)
    const redirectUri = 'https://chatgpt.com/connector/oauth/test'
    const registration = await app.request('/oauth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ redirect_uris: [redirectUri] }),
    })
    expect(registration.status).toBe(201)
    const client = inserts[0]
    expect(client.scopes).toEqual(['mcp:tools', 'mcp:code'])
    runtime.db = createSequencedDb([[client]])
    const params = new URLSearchParams({
      response_type: 'code', client_id: client.clientId, redirect_uri: redirectUri,
      code_challenge: 'challenge', code_challenge_method: 'S256',
      resource: 'http://localhost:3000/mcp/weavz', scope: 'mcp:tools mcp:code',
    })
    const authorize = await app.request(`/oauth/authorize?${params}`)
    expect(authorize.status).toBe(302)
    expect(authorize.headers.get('location')).toContain('/login')
  })

  it('rejects authorization scopes outside an explicit client registration', async () => {
    const runtime = createMockRuntime()
    const redirectUri = 'https://chatgpt.com/connector/oauth/test'
    runtime.db = createSequencedDb([[{
      clientId: 'mcp_client_test', redirectUris: [redirectUri], scopes: ['mcp:tools'],
    }]])
    const app = createTestApp(runtime)
    const params = new URLSearchParams({
      response_type: 'code', client_id: 'mcp_client_test', redirect_uri: redirectUri,
      code_challenge: 'challenge', code_challenge_method: 'S256',
      resource: 'http://localhost:3000/mcp/weavz', scope: 'mcp:tools mcp:code',
    })
    const authorize = await app.request(`/oauth/authorize?${params}`)
    expect(authorize.status).toBe(400)
    expect(await authorize.text()).toContain('Scope not registered')
  })
  it('serves protected resource metadata for the generic connector endpoint', async () => {
    const runtime = createMockRuntime()
    const app = createTestApp(runtime)
    const res = await app.request('/.well-known/oauth-protected-resource/mcp/weavz')

    expect(res.status).toBe(200)
    const json = await res.json() as any
    expect(json.resource).toBe('http://localhost:3000/mcp/weavz')
    expect(json.scopes_supported).toEqual(['mcp:tools', 'mcp:code'])
  })

  it('infers the CLI connector provider from the fixed CLI client id', () => {
    expect(inferMcpConnectorProvider(null, 'weavz-cli')).toBe('cli')
  })

  it('issues OAuth device codes for the Weavz CLI without storing raw codes', async () => {
    const insertValues: unknown[] = []
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([], { insertValues })
    const app = createTestApp(runtime)

    const res = await app.request('/oauth/device/code', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: 'weavz-cli',
        resource: 'http://localhost:3000/mcp/weavz',
        scope: 'mcp:tools mcp:code',
      }),
    })

    expect(res.status).toBe(200)
    const json = await res.json() as any
    expect(json.device_code).toMatch(/^wvzd_[0-9a-f]+$/)
    expect(json.user_code).toMatch(/^WVZ-[A-Z2-9]{4}-[A-Z2-9]{4}$/)
    expect(json.verification_uri).toBe('http://localhost:3000/oauth/device')
    expect(json.verification_uri_complete).toBe(`http://localhost:3000/oauth/device?user_code=${json.user_code}`)
    expect(json.expires_in).toBe(15 * 60)
    expect(json.interval).toBe(5)
    expect(insertValues).toHaveLength(1)
    const row = insertValues[0] as Record<string, unknown>
    expect(row.clientId).toBe('weavz-cli')
    expect(row.provider).toBe('cli')
    expect(row.resource).toBe('http://localhost:3000/mcp/weavz')
    expect(row.scopes).toEqual(['mcp:tools', 'mcp:code'])
    expect(row).not.toHaveProperty('deviceCode')
    expect(row).not.toHaveProperty('userCode')
    expect(row.deviceCodeHash).not.toBe(json.device_code)
    expect(row.userCodeHash).not.toBe(json.user_code)
  })

  it('returns authorization_pending while a CLI device code waits for browser approval', async () => {
    const deviceCode = 'wvzd_pending_device'
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([
      [{
        id: '550e8400-e29b-41d4-a716-446655442001',
        deviceCodeHash: await hashToken(deviceCode),
        clientId: 'weavz-cli',
        resource: 'http://localhost:3000/mcp/weavz',
        scopes: ['mcp:tools', 'mcp:code'],
        intervalSeconds: 5,
        lastPolledAt: null,
        status: 'pending',
        consumedAt: null,
        expiresAt: new Date(Date.now() + 60_000),
      }],
    ])
    const app = createTestApp(runtime)

    const res = await app.request('/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
        device_code: deviceCode,
        client_id: 'weavz-cli',
        resource: 'http://localhost:3000/mcp/weavz',
      }),
    })

    expect(res.status).toBe(400)
    const json = await res.json() as any
    expect(json.error).toBe('authorization_pending')
  })

  it('returns slow_down when a CLI device code is polled faster than its interval', async () => {
    const deviceCode = 'wvzd_slow_device'
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([
      [{
        id: '550e8400-e29b-41d4-a716-446655442002',
        deviceCodeHash: await hashToken(deviceCode),
        clientId: 'weavz-cli',
        resource: 'http://localhost:3000/mcp/weavz',
        scopes: ['mcp:tools', 'mcp:code'],
        intervalSeconds: 5,
        lastPolledAt: new Date(),
        status: 'pending',
        consumedAt: null,
        expiresAt: new Date(Date.now() + 60_000),
      }],
    ])
    const app = createTestApp(runtime)

    const res = await app.request('/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
        device_code: deviceCode,
        client_id: 'weavz-cli',
      }),
    })

    expect(res.status).toBe(400)
    const json = await res.json() as any
    expect(json.error).toBe('slow_down')
    expect(json.interval).toBe(10)
  })

  it('does not approve CLI device codes from GET confirm query strings', async () => {
    const userCode = 'WVZ-ABCD-EFGH'
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([
      [{
        id: '550e8400-e29b-41d4-a716-446655442020',
        userCodeHash: await hashToken(userCode),
        clientId: 'weavz-cli',
        resource: 'http://localhost:3000/mcp/weavz',
        scopes: ['mcp:tools', 'mcp:code'],
        status: 'pending',
        consumedAt: null,
        expiresAt: new Date(Date.now() + 60_000),
      }],
      [{
        workspaceId: '550e8400-e29b-41d4-a716-446655442021',
        workspaceName: 'CLI Workspace',
        workspaceSlug: 'cli-workspace',
        orgId: VALID_ORG,
        orgName: 'Agentec',
        orgSlug: 'agentec',
      }],
    ])
    const app = createTestApp(runtime, { auth: {
      api: {
        getSession: async () => ({
          session: { id: 'session-1' },
          user: { id: 'user-1', email: 'person@example.com', name: 'Person' },
        }),
      },
    } as any })

    const res = await app.request(`/oauth/device?user_code=${encodeURIComponent(userCode)}&confirm=1`)

    expect(res.status).toBe(200)
    const html = await res.text()
    expect(html).toContain('Authorize Weavz CLI')
    expect(html).toContain('method="post"')
    expect(html).not.toContain('CLI authorized')
  })

  it('exchanges an approved CLI device code for connector MCP OAuth tokens', async () => {
    const deviceCode = 'wvzd_approved_device'
    const workspaceId = '550e8400-e29b-41d4-a716-446655442101'
    const endUserId = '550e8400-e29b-41d4-a716-446655442102'
    const serverId = '550e8400-e29b-41d4-a716-446655442103'
    const insertValues: unknown[] = []
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([
      [{
        id: '550e8400-e29b-41d4-a716-446655442104',
        deviceCodeHash: await hashToken(deviceCode),
        clientId: 'weavz-cli',
        resource: 'http://localhost:3000/mcp/weavz',
        scopes: ['mcp:tools', 'mcp:code'],
        intervalSeconds: 5,
        lastPolledAt: null,
        status: 'approved',
        consumedAt: null,
        expiresAt: new Date(Date.now() + 60_000),
        orgId: VALID_ORG,
        mcpServerId: serverId,
        workspaceId,
        endUserId,
      }],
      [{
        id: serverId,
        orgId: VALID_ORG,
        workspaceId,
        endUserId,
        name: 'CLI Connector MCP',
        authMode: 'oauth',
        mode: 'CODE',
        settings: { connector: { enabled: true, provider: 'cli' } },
        suspendedAt: null,
      }],
    ], { insertValues, updateResults: [[{ id: '550e8400-e29b-41d4-a716-446655442104' }]] })
    const app = createTestApp(runtime)

    const res = await app.request('/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
        device_code: deviceCode,
        client_id: 'weavz-cli',
        resource: 'http://localhost:3000/mcp/weavz',
      }),
    })

    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(res.headers.get('pragma')).toBe('no-cache')
    const json = await res.json() as any
    expect(json.access_token).toMatch(/^mcpo_/)
    expect(json.refresh_token).toMatch(/^mcpr_/)
    expect(json.scope).toBe('mcp:tools mcp:code')
    expect(json.resource).toBe('http://localhost:3000/mcp/weavz')
    expect(insertValues).toHaveLength(2)
    expect((insertValues[0] as Record<string, unknown>).issuedBy).toBe('mcp_oauth_device')
    expect((insertValues[1] as Record<string, unknown>).issuedBy).toBe('mcp_oauth_device_refresh_token')
  })

  it('rejects consumed CLI device codes as single use', async () => {
    const deviceCode = 'wvzd_consumed_device'
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([
      [{
        id: '550e8400-e29b-41d4-a716-446655442105',
        deviceCodeHash: await hashToken(deviceCode),
        clientId: 'weavz-cli',
        resource: 'http://localhost:3000/mcp/weavz',
        scopes: ['mcp:tools', 'mcp:code'],
        intervalSeconds: 5,
        lastPolledAt: null,
        status: 'approved',
        consumedAt: new Date(),
        expiresAt: new Date(Date.now() + 60_000),
      }],
    ])
    const app = createTestApp(runtime)

    const res = await app.request('/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
        device_code: deviceCode,
        client_id: 'weavz-cli',
      }),
    })

    expect(res.status).toBe(400)
    const json = await res.json() as any
    expect(json.error).toBe('invalid_grant')
  })

  it('redirects generic connector OAuth authorization to login before provisioning', async () => {
    const runtime = createMockRuntime()
    runtime.config = { ...runtime.config, dashboardUrl: 'http://localhost:3001' }
    const app = createTestApp(runtime)
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: 'claude-test-client',
      redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
      code_challenge: 'pkce-challenge',
      code_challenge_method: 'S256',
      resource: 'http://localhost:3000/mcp/weavz',
      scope: 'mcp:tools mcp:code',
    })

    const res = await app.request(`/oauth/authorize?${params.toString()}`)

    expect(res.status).toBe(302)
    const location = res.headers.get('location')
    expect(location).toContain('http://localhost:3001/login')
    expect(decodeURIComponent(decodeURIComponent(location || ''))).toContain('/mcp/weavz')
  })

  it('asks signed-in connector users to choose a workspace when more than one is available', async () => {
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([
      [
        {
          workspaceId: '550e8400-e29b-41d4-a716-446655441101',
          workspaceName: 'Sales Ops',
          workspaceSlug: 'sales-ops',
          orgId: VALID_ORG,
          orgName: 'Agentec',
          orgSlug: 'agentec',
        },
        {
          workspaceId: '550e8400-e29b-41d4-a716-446655441102',
          workspaceName: 'Engineering',
          workspaceSlug: 'engineering',
          orgId: VALID_ORG,
          orgName: 'Agentec',
          orgSlug: 'agentec',
        },
      ],
    ])
    const app = createTestApp(runtime, { auth: {
      api: {
        getSession: async () => ({
          session: { id: 'session-1' },
          user: { id: 'user-1', email: 'person@example.com', name: 'Person' },
        }),
      },
    } as any })
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: 'claude-test-client',
      redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
      code_challenge: 'pkce-challenge',
      code_challenge_method: 'S256',
      resource: 'http://localhost:3000/mcp/weavz',
      scope: 'mcp:tools mcp:code',
    })

    const res = await app.request(`/oauth/authorize?${params.toString()}`)

    expect(res.status).toBe(200)
    const html = await res.text()
    expect(html).toContain('Choose a workspace')
    expect(html).toContain('Sales Ops')
    expect(html).toContain('Engineering')
    expect(html).toContain('workspace_id=550e8400-e29b-41d4-a716-446655441101')
    expect(html).toContain('workspace_id=550e8400-e29b-41d4-a716-446655441102')
    expect(html).toContain('Start with a new workspace')
    expect(html).toContain('workspace_action=new')
  })

  it('does not issue OAuth authorization codes from GET confirm query strings', async () => {
    const insertValues: unknown[] = []
    const serverId = '550e8400-e29b-41d4-a716-446655441090'
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([
      [{
        id: serverId,
        orgId: VALID_ORG,
        workspaceId: '550e8400-e29b-41d4-a716-446655441091',
        name: 'Utility Agent',
        mode: 'CODE',
        authMode: 'oauth',
        endUserAccess: 'open',
        suspendedAt: null,
      }],
      [],
    ], { insertValues })
    const app = createTestApp(runtime, { auth: {
      api: {
        getSession: async () => ({
          session: { id: 'session-1' },
          user: { id: 'user-1', email: 'person@example.com', name: 'Person' },
        }),
      },
    } as any })
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: 'claude-test-client',
      redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
      code_challenge: 'pkce-challenge',
      code_challenge_method: 'S256',
      resource: `http://localhost:3000/mcp/srv_${serverId}`,
      scope: 'mcp:tools mcp:code',
      confirm: '1',
    })

    const res = await app.request(`/oauth/authorize?${params.toString()}`)

    expect(res.status).toBe(200)
    const html = await res.text()
    expect(html).toContain('Authorize MCP client')
    expect(html).toContain('method="post"')
    expect(res.headers.get('location')).toBeNull()
    expect(insertValues).toHaveLength(0)
  })

  it('auto-selects the only available connector workspace before showing OAuth consent', async () => {
    const workspaceId = '550e8400-e29b-41d4-a716-446655441111'
    const endUserId = '550e8400-e29b-41d4-a716-446655441112'
    const serverId = '550e8400-e29b-41d4-a716-446655441113'
    const profile = {
      id: '550e8400-e29b-41d4-a716-446655441114',
      provider: 'claude',
      authUserId: 'user-1',
      orgId: VALID_ORG,
      workspaceId,
      endUserId,
      mcpServerId: serverId,
      resource: 'http://localhost:3000/mcp/weavz',
      metadata: {},
      createdAt: new Date(),
      updatedAt: new Date(),
    }
    const server = {
      id: serverId,
      orgId: VALID_ORG,
      workspaceId,
      endUserId,
      name: 'Production MCP',
      authMode: 'oauth',
      mode: 'CODE',
      settings: { connector: { enabled: true, provider: 'claude' } },
      suspendedAt: null,
    }
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([
      [
        {
          workspaceId,
          workspaceName: 'Production',
          workspaceSlug: 'production',
          orgId: VALID_ORG,
          orgName: 'Agentec',
          orgSlug: 'agentec',
        },
      ],
      [profile],
      [server],
      [{ id: endUserId, orgId: VALID_ORG, workspaceId, authUserId: 'user-1', externalId: 'connector:claude:user-1' }],
      [{ id: workspaceId, orgId: VALID_ORG, name: 'Production', slug: 'production' }],
      [],
    ])
    const app = createTestApp(runtime, { auth: {
      api: {
        getSession: async () => ({
          session: { id: 'session-1' },
          user: { id: 'user-1', email: 'person@example.com', name: 'Person' },
        }),
      },
    } as any })
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: 'claude-test-client',
      redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
      code_challenge: 'pkce-challenge',
      code_challenge_method: 'S256',
      resource: 'http://localhost:3000/mcp/weavz',
      scope: 'mcp:tools mcp:code',
    })

    const res = await app.request(`/oauth/authorize?${params.toString()}`)

    expect(res.status).toBe(200)
    const html = await res.text()
    expect(html).toContain('Connect Production MCP')
    expect(html).toContain('Authorize MCP client')
    expect(html).toContain('Signed in as')
    expect(html).toContain('person@example.com')
    expect(html).not.toContain('Choose a workspace')
  })

  it('rejects ambiguous connector workspace choices', async () => {
    const runtime = createMockRuntime()
    const app = createTestApp(runtime, { auth: {
      api: {
        getSession: async () => ({
          session: { id: 'session-1' },
          user: { id: 'user-1', email: 'person@example.com', name: 'Person' },
        }),
      },
    } as any })
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: 'openai-test-client',
      redirect_uri: 'https://chatgpt.com/connector_platform_oauth_redirect',
      code_challenge: 'pkce-challenge',
      code_challenge_method: 'S256',
      resource: 'http://localhost:3000/mcp/weavz',
      scope: 'mcp:tools mcp:code',
      workspace_id: '550e8400-e29b-41d4-a716-446655441111',
      workspace_action: 'new',
    })

    const res = await app.request(`/oauth/authorize?${params.toString()}`)

    expect(res.status).toBe(400)
    expect(await res.text()).toContain('Choose one workspace path')
  })

  it('uses the selected connector workspace before showing OAuth consent', async () => {
    const workspaceId = '550e8400-e29b-41d4-a716-446655441201'
    const endUserId = '550e8400-e29b-41d4-a716-446655441202'
    const serverId = '550e8400-e29b-41d4-a716-446655441203'
    const profile = {
      id: '550e8400-e29b-41d4-a716-446655441204',
      provider: 'claude',
      authUserId: 'user-1',
      orgId: VALID_ORG,
      workspaceId,
      endUserId,
      mcpServerId: serverId,
      resource: 'http://localhost:3000/mcp/weavz',
      metadata: {},
      createdAt: new Date(),
      updatedAt: new Date(),
    }
    const server = {
      id: serverId,
      orgId: VALID_ORG,
      workspaceId,
      endUserId,
      name: 'Selected Workspace MCP',
      authMode: 'oauth',
      mode: 'CODE',
      settings: { connector: { enabled: true, provider: 'claude' } },
      suspendedAt: null,
    }
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([
      [
        {
          workspaceId,
          workspaceName: 'Selected Workspace',
          workspaceSlug: 'selected',
          orgId: VALID_ORG,
          orgName: 'Agentec',
          orgSlug: 'agentec',
        },
        {
          workspaceId: '550e8400-e29b-41d4-a716-446655441205',
          workspaceName: 'Other Workspace',
          workspaceSlug: 'other',
          orgId: VALID_ORG,
          orgName: 'Agentec',
          orgSlug: 'agentec',
        },
      ],
      [profile],
      [server],
      [{ id: endUserId, orgId: VALID_ORG, workspaceId, authUserId: 'user-1', externalId: 'connector:claude:user-1' }],
      [{ id: workspaceId, orgId: VALID_ORG, name: 'Selected Workspace', slug: 'selected' }],
      [],
    ])
    const app = createTestApp(runtime, { auth: {
      api: {
        getSession: async () => ({
          session: { id: 'session-1' },
          user: { id: 'user-1', email: 'person@example.com', name: 'Person' },
        }),
      },
    } as any })
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: 'claude-test-client',
      redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
      code_challenge: 'pkce-challenge',
      code_challenge_method: 'S256',
      resource: 'http://localhost:3000/mcp/weavz',
      scope: 'mcp:tools mcp:code',
      workspace_id: workspaceId,
    })

    const res = await app.request(`/oauth/authorize?${params.toString()}`)

    expect(res.status).toBe(200)
    const html = await res.text()
    expect(html).toContain('Connect Selected Workspace MCP')
    expect(html).toContain('Authorize MCP client')
    expect(html).toContain(`workspace_id=${workspaceId}`)
    expect(html).not.toContain('Choose a workspace')
  })

  it('downscopes broad connector OAuth requests for Tool Mode connector servers', async () => {
    const workspaceId = '550e8400-e29b-41d4-a716-446655441211'
    const endUserId = '550e8400-e29b-41d4-a716-446655441212'
    const serverId = '550e8400-e29b-41d4-a716-446655441213'
    const profile = {
      id: '550e8400-e29b-41d4-a716-446655441214',
      provider: 'chatgpt',
      authUserId: 'user-1',
      orgId: VALID_ORG,
      workspaceId,
      endUserId,
      mcpServerId: serverId,
      resource: 'http://localhost:3000/mcp/weavz',
      metadata: {},
      createdAt: new Date(),
      updatedAt: new Date(),
    }
    const server = {
      id: serverId,
      orgId: VALID_ORG,
      workspaceId,
      endUserId,
      name: 'Tool Mode Connector MCP',
      authMode: 'oauth',
      mode: 'TOOLS',
      settings: { connector: { enabled: true, provider: 'chatgpt' } },
      suspendedAt: null,
    }
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([
      [
        {
          workspaceId,
          workspaceName: 'Selected Workspace',
          workspaceSlug: 'selected',
          orgId: VALID_ORG,
          orgName: 'Agentec',
          orgSlug: 'agentec',
        },
      ],
      [profile],
      [server],
      [{ id: endUserId, orgId: VALID_ORG, workspaceId, authUserId: 'user-1', externalId: 'connector:chatgpt:user-1' }],
      [{ id: workspaceId, orgId: VALID_ORG, name: 'Selected Workspace', slug: 'selected' }],
      [],
    ])
    const app = createTestApp(runtime, { auth: {
      api: {
        getSession: async () => ({
          session: { id: 'session-1' },
          user: { id: 'user-1', email: 'person@example.com', name: 'Person' },
        }),
      },
    } as any })
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: 'openai-test-client',
      redirect_uri: 'https://chatgpt.com/connector_platform_oauth_redirect',
      code_challenge: 'pkce-challenge',
      code_challenge_method: 'S256',
      resource: 'http://localhost:3000/mcp/weavz',
      scope: 'mcp:tools mcp:code',
      workspace_id: workspaceId,
    })

    const res = await app.request(`/oauth/authorize?${params.toString()}`)

    expect(res.status).toBe(200)
    const html = await res.text()
    expect(html).toContain('Connect Tool Mode Connector MCP')
    expect(html).toContain('Scopes</span><span>mcp:tools</span>')
    expect(html).not.toContain('Scope not available')
    expect(html).not.toContain('mcp:tools, mcp:code')
  })

  it('accepts equivalent connector and concrete resources during OAuth code exchange', async () => {
    const workspaceId = '550e8400-e29b-41d4-a716-446655441221'
    const endUserId = '550e8400-e29b-41d4-a716-446655441222'
    const serverId = '550e8400-e29b-41d4-a716-446655441223'
    const code = 'mcpc_connector_code'
    const verifier = 'connector-code-verifier'
    const redirectUri = 'https://chatgpt.com/connector_platform_oauth_redirect'
    const clientId = 'openai-test-client'
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([
      [{
        id: '550e8400-e29b-41d4-a716-446655441224',
        orgId: VALID_ORG,
        mcpServerId: serverId,
        workspaceId,
        endUserId,
        redirectUri,
        clientId,
        resource: 'http://localhost:3000/mcp/weavz',
        codeChallenge: await pkceS256(verifier),
        codeChallengeMethod: 'S256',
        scopes: ['mcp:tools'],
        expiresAt: new Date(Date.now() + 60_000),
      }],
      [{
        id: serverId,
        orgId: VALID_ORG,
        workspaceId,
        endUserId,
        name: 'Connector MCP',
        authMode: 'oauth',
        mode: 'TOOLS',
        settings: { connector: { enabled: true, provider: 'chatgpt' } },
        suspendedAt: null,
      }],
    ], { updateResults: [[{ id: '550e8400-e29b-41d4-a716-446655441224' }]] })
    const app = createTestApp(runtime)
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
      client_id: clientId,
      code_verifier: verifier,
      resource: `http://localhost:3000/mcp/srv_${serverId}`,
    })

    const res = await app.request('/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    })

    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(res.headers.get('pragma')).toBe('no-cache')
    const json = await res.json() as any
    expect(json.token_type).toBe('Bearer')
    expect(json.scope).toBe('mcp:tools')
    expect(json.resource).toBe(`http://localhost:3000/mcp/srv_${serverId}`)
    expect(json.access_token).toMatch(/^mcpo_/)
    expect(json.refresh_token).toMatch(/^mcpr_/)
  })

  it('challenges unauthenticated generic connector MCP requests with connector metadata', async () => {
    const runtime = createMockRuntime()
    const app = createTestApp(runtime)
    const res = await app.request('/mcp/weavz', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' }),
    })

    expect(res.status).toBe(401)
    expect(res.headers.get('www-authenticate')).toContain('/.well-known/oauth-protected-resource/mcp/weavz')
  })

  it('rejects MCP OAuth tokens on customer REST API routes', async () => {
    const runtime = createMockRuntime()
    const app = createTestApp(runtime)
    const res = await app.request('/api/v1/end-users', {
      headers: { Authorization: 'Bearer mcpo_rest_boundary' },
    })

    expect(res.status).toBe(401)
    const json = await res.json() as any
    expect(json.error).toBe('Authentication required')
  })

  it('serves generic connector MCP requests for connector OAuth tokens', async () => {
    const token = 'mcpo_connector_route'
    const server = {
      id: '550e8400-e29b-41d4-a716-446655441001',
      orgId: VALID_ORG,
      workspaceId: '550e8400-e29b-41d4-a716-446655441002',
      endUserId: '550e8400-e29b-41d4-a716-446655441003',
      name: 'Connector MCP',
      authMode: 'oauth',
      mode: 'CODE',
      settings: { connector: { enabled: true, provider: 'claude' } },
      suspendedAt: null,
    }
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([
      [{
        token: {
          id: '550e8400-e29b-41d4-a716-446655441004',
          endUserId: server.endUserId,
          scopes: ['mcp:tools', 'mcp:code'],
        },
        server,
      }],
    ])
    const app = createTestApp(runtime)
    const res = await app.request('/mcp/weavz', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' }),
    })

    expect(res.status).toBe(200)
    const json = await res.json() as any
    expect(json.result.serverInfo.name).toBe('weavz')
  })

  it('rejects tool creation when connection integration mismatches tool integration', async () => {
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([
      // Server lookup
      [{
        id: '550e8400-e29b-41d4-a716-446655440031',
        orgId: VALID_ORG,
        workspaceId: '550e8400-e29b-41d4-a716-446655440001',
        endUserId: null,
      }],
      // Workspace ownership lookup
      [{ id: '550e8400-e29b-41d4-a716-446655440001' }],
      // Alias conflict lookup
      [],
      // Connection lookup
      [{
        id: '550e8400-e29b-41d4-a716-446655440032',
        integrationName: 'slack',
        workspaceId: '550e8400-e29b-41d4-a716-446655440001',
        endUserId: null,
      }],
    ])

    const app = createTestApp(runtime)
    const res = await app.request('/api/v1/mcp/servers/550e8400-e29b-41d4-a716-446655440031/tools', {
      method: 'POST',
      headers: SERVICE_HEADERS,
      body: JSON.stringify({
        integrationName: 'gmail',
        actionName: 'send_email',
        connectionId: '550e8400-e29b-41d4-a716-446655440032',
      }),
    })

    expect(res.status).toBe(400)
    const json = await res.json() as any
    expect(json.code).toBe('CONNECTION_MISMATCH')
  })

  it('rejects tool patch when connectionId is not string/null', async () => {
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([
      // Server lookup
      [{
        id: '550e8400-e29b-41d4-a716-446655440041',
        orgId: VALID_ORG,
        workspaceId: '550e8400-e29b-41d4-a716-446655440001',
        endUserId: null,
      }],
      // Workspace ownership lookup
      [{ id: '550e8400-e29b-41d4-a716-446655440001' }],
      // Current tool lookup
      [{
        integrationName: 'slack',
      }],
    ])

    const app = createTestApp(runtime)
    const res = await app.request('/api/v1/mcp/servers/550e8400-e29b-41d4-a716-446655440041/tools/550e8400-e29b-41d4-a716-446655440042', {
      method: 'PATCH',
      headers: SERVICE_HEADERS,
      body: JSON.stringify({
        connectionId: 12345,
      }),
    })

    expect(res.status).toBe(400)
    const json = await res.json() as any
    expect(json.code).toBe('VALIDATION_ERROR')
  })

  it('rejects tool creation when partial action mismatches tool action', async () => {
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([
      // Server lookup
      [{
        id: '550e8400-e29b-41d4-a716-446655440071',
        orgId: VALID_ORG,
        workspaceId: '550e8400-e29b-41d4-a716-446655440001',
        endUserId: null,
      }],
      // Workspace ownership lookup
      [{ id: '550e8400-e29b-41d4-a716-446655440001' }],
      // Alias conflict lookup
      [],
      // Partial lookup
      [{
        id: '550e8400-e29b-41d4-a716-446655440072',
        name: 'wrong-action',
        integrationName: 'gmail',
        actionName: 'read_email',
      }],
    ])

    const app = createTestApp(runtime)
    const res = await app.request('/api/v1/mcp/servers/550e8400-e29b-41d4-a716-446655440071/tools', {
      method: 'POST',
      headers: SERVICE_HEADERS,
      body: JSON.stringify({
        integrationName: 'gmail',
        actionName: 'send_email',
        partialIds: ['wrong-action'],
      }),
    })

    expect(res.status).toBe(400)
    const json = await res.json() as any
    expect(json.code).toBe('PARTIAL_MISMATCH')
  })

  it('rejects tool patch when partialIds are not scoped to the current action', async () => {
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([
      // Server lookup
      [{
        id: '550e8400-e29b-41d4-a716-446655440081',
        orgId: VALID_ORG,
        workspaceId: '550e8400-e29b-41d4-a716-446655440001',
        endUserId: null,
      }],
      // Workspace ownership lookup
      [{ id: '550e8400-e29b-41d4-a716-446655440001' }],
      // Current tool lookup
      [{
        integrationName: 'slack',
        actionName: 'send_message',
      }],
      // Partial lookup
      [{
        id: '550e8400-e29b-41d4-a716-446655440082',
        name: 'wrong-action',
        integrationName: 'slack',
        actionName: 'create_channel',
      }],
    ])

    const app = createTestApp(runtime)
    const res = await app.request('/api/v1/mcp/servers/550e8400-e29b-41d4-a716-446655440081/tools/550e8400-e29b-41d4-a716-446655440083', {
      method: 'PATCH',
      headers: SERVICE_HEADERS,
      body: JSON.stringify({
        partialIds: ['wrong-action'],
      }),
    })

    expect(res.status).toBe(400)
    const json = await res.json() as any
    expect(json.code).toBe('PARTIAL_MISMATCH')
  })

  it('rejects tool patch when partialIds is not an array or null', async () => {
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([
      // Server lookup
      [{
        id: '550e8400-e29b-41d4-a716-446655440091',
        orgId: VALID_ORG,
        workspaceId: '550e8400-e29b-41d4-a716-446655440001',
        endUserId: null,
      }],
      // Workspace ownership lookup
      [{ id: '550e8400-e29b-41d4-a716-446655440001' }],
      // Current tool lookup
      [{
        integrationName: 'slack',
        actionName: 'send_message',
      }],
    ])

    const app = createTestApp(runtime)
    const res = await app.request('/api/v1/mcp/servers/550e8400-e29b-41d4-a716-446655440091/tools/550e8400-e29b-41d4-a716-446655440092', {
      method: 'PATCH',
      headers: SERVICE_HEADERS,
      body: JSON.stringify({
        partialIds: 'wrong-action',
      }),
    })

    expect(res.status).toBe(400)
    const json = await res.json() as any
    expect(json.code).toBe('VALIDATION_ERROR')
  })

  it('rejects dashboard protocol proxy calls for suspended MCP servers', async () => {
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([
      [{
        id: '550e8400-e29b-41d4-a716-446655440051',
        orgId: VALID_ORG,
        workspaceId: null,
        suspendedAt: new Date(),
      }],
    ])

    const app = createTestApp(runtime)
    const res = await app.request('/api/v1/mcp/servers/550e8400-e29b-41d4-a716-446655440051/protocol', {
      method: 'POST',
      headers: SERVICE_HEADERS,
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {},
      }),
    })

    expect(res.status).toBe(403)
    const json = await res.json() as any
    expect(json.code).toBe('MCP_SUSPENDED')
  })

  it('rejects execute-code calls for suspended MCP servers', async () => {
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([
      [{
        id: '550e8400-e29b-41d4-a716-446655440061',
        orgId: VALID_ORG,
        workspaceId: null,
        suspendedAt: new Date(),
      }],
    ])

    const app = createTestApp(runtime)
    const res = await app.request('/api/v1/mcp/servers/550e8400-e29b-41d4-a716-446655440061/execute-code', {
      method: 'POST',
      headers: SERVICE_HEADERS,
      body: JSON.stringify({ code: 'return 1' }),
    })

    expect(res.status).toBe(403)
    const json = await res.json() as any
    expect(json.code).toBe('MCP_SUSPENDED')
  })

  it('rejects invalid execute-code approval wait overrides', async () => {
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([
      [{
        id: '550e8400-e29b-41d4-a716-446655440161',
        orgId: VALID_ORG,
        workspaceId: null,
        suspendedAt: null,
        mode: 'CODE',
        settings: {},
      }],
    ])

    const app = createTestApp(runtime)
    const res = await app.request('/api/v1/mcp/servers/550e8400-e29b-41d4-a716-446655440161/execute-code', {
      method: 'POST',
      headers: SERVICE_HEADERS,
      body: JSON.stringify({ approvalId: 'apr_code_wait', waitForApprovalSeconds: 90 }),
    })

    expect(res.status).toBe(400)
    const json = await res.json() as any
    expect(json.code).toBe('INVALID_CODE_EXECUTE_REQUEST')
    expect(json.error).toContain('between 0 and 60')
  })

  it('does not reject execute-code wrapper calls when only action quota is exhausted', async () => {
    const runtime = createMockRuntime()
    runtime.config = { ...runtime.config, stripeSecretKey: 'sk_test_dummy' }
    await runtime.cache.set(`plan:${VALID_ORG}`, 'free', 60)
    runtime.db = createExecuteCodeQuotaDb({
      id: '550e8400-e29b-41d4-a716-446655440101',
      orgId: VALID_ORG,
      workspaceId: null,
      suspendedAt: null,
      mode: 'CODE',
    }, 1_000)

    const app = createTestApp(runtime)
    const res = await app.request('/api/v1/mcp/servers/550e8400-e29b-41d4-a716-446655440101/execute-code', {
      method: 'POST',
      headers: SERVICE_HEADERS,
      body: JSON.stringify({ code: 'return 1' }),
    })

    expect(res.status).toBe(200)
    const json = await res.json() as any
    expect(json.isError).toBe(false)
    expect(json.content[0].text).toContain('## Result')
  })

  it('executes code through QuickJS fallback when no sandbox worker is configured', async () => {
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([
      [{
        id: '550e8400-e29b-41d4-a716-446655440111',
        orgId: VALID_ORG,
        workspaceId: null,
        suspendedAt: null,
        mode: 'CODE',
      }],
      [],
    ])

    const app = createTestApp(runtime)
    const res = await app.request('/api/v1/mcp/servers/550e8400-e29b-41d4-a716-446655440111/execute-code', {
      method: 'POST',
      headers: SERVICE_HEADERS,
      body: JSON.stringify({ code: 'console.log("route quickjs"); return { value: 42 }' }),
    })

    expect(res.status).toBe(200)
    const json = await res.json() as any
    expect(json.isError).toBe(false)
    expect(json.content[0].text).toContain('"value": 42')
    expect(json.content[0].text).toContain('route quickjs')
  })

  it('executes code through the MCP sandbox worker when full CODE sandbox config is present', async () => {
    const runtime = createMockRuntime()
    runtime.config = {
      ...runtime.config,
      mcpSandboxWorkerUrl: 'https://mcp-sandbox.example.com',
      mcpSandboxWorkerSecret: 'sandbox-secret',
    }
    runtime.db = createSequencedDb([
      [{
        id: '550e8400-e29b-41d4-a716-446655440121',
        orgId: VALID_ORG,
        workspaceId: null,
        suspendedAt: null,
        mode: 'CODE',
      }],
      [],
    ])

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      output: { runtime: 'cf-sandbox-route' },
      logs: [],
      actionsExecuted: [],
      durationMs: 20,
      error: null,
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }))

    try {
      const app = createTestApp(runtime)
      const res = await app.request('/api/v1/mcp/servers/550e8400-e29b-41d4-a716-446655440121/execute-code', {
        method: 'POST',
        headers: SERVICE_HEADERS,
        body: JSON.stringify({ code: 'return { runtime: "cf-sandbox-route" }' }),
      })

      expect(res.status).toBe(200)
      const json = await res.json() as any
      expect(json.isError).toBe(false)
      expect(json.content[0].text).toContain('"runtime": "cf-sandbox-route"')
      expect(fetchSpy).toHaveBeenCalledTimes(2)
      expect(fetchSpy.mock.calls[0][0]).toBe('https://mcp-sandbox.example.com/api/execute')
      expect(fetchSpy.mock.calls[1][0]).toMatch(/^https:\/\/mcp-sandbox\.example\.com\/api\/sandbox\/weavz-code-/)
      const request = JSON.parse((fetchSpy.mock.calls[0][1] as RequestInit).body as string)
      expect(request.sandboxId).toMatch(/^weavz-code-[a-z0-9]+-shared-[a-f0-9]{12}$/)
    } finally {
      fetchSpy.mockRestore()
    }
  })

  it('meters execute-code wrapper usage when sandbox worker code fails', async () => {
    const runtime = createMockRuntime()
    runtime.config = {
      ...runtime.config,
      mcpSandboxWorkerUrl: 'https://mcp-sandbox.example.com',
      mcpSandboxWorkerSecret: 'sandbox-secret',
    }
    const db = createExecuteCodeQuotaDb({
      id: '550e8400-e29b-41d4-a716-446655440122',
      orgId: VALID_ORG,
      workspaceId: null,
      suspendedAt: null,
      mode: 'CODE',
    }, 0)
    runtime.db = db

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      output: null,
      logs: ['before failure'],
      actionsExecuted: [],
      durationMs: 20,
      error: 'boom',
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }))
    let now = 1_700_000_000_000
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => {
      now += 1000
      return now
    })

    try {
      const app = createTestApp(runtime)
      const res = await app.request('/api/v1/mcp/servers/550e8400-e29b-41d4-a716-446655440122/execute-code', {
        method: 'POST',
        headers: SERVICE_HEADERS,
        body: JSON.stringify({ code: 'throw new Error("boom")' }),
      })

      expect(res.status).toBe(200)
      const json = await res.json() as any
      expect(json.isError).toBe(true)
      expect(json.content[0].text).toContain('boom')
      expect(db.executeCalls).toHaveLength(2)
    } finally {
      fetchSpy.mockRestore()
      nowSpy.mockRestore()
    }
  })

  it('does not reserve action usage for the execute-code wrapper', async () => {
    const runtime = createMockRuntime()
    runtime.config = { ...runtime.config, stripeSecretKey: 'sk_test_dummy' }
    await runtime.cache.set(`plan:${VALID_ORG}`, 'free', 60)
    const db = createExecuteCodeQuotaDb({
      id: '550e8400-e29b-41d4-a716-446655440131',
      orgId: VALID_ORG,
      workspaceId: null,
      suspendedAt: null,
      mode: 'CODE',
    }, 999, [{ action_executions: 1_000 }])
    runtime.db = db

    const app = createTestApp(runtime)
    const res = await app.request('/api/v1/mcp/servers/550e8400-e29b-41d4-a716-446655440131/execute-code', {
      method: 'POST',
      headers: SERVICE_HEADERS,
      body: JSON.stringify({ code: 'return 1' }),
    })

    expect(res.status).toBe(200)
    expect(db.executeCalls.length).toBeGreaterThanOrEqual(1)
    const rawQueries = db.executeCalls.map((query: any) => new PgDialect().sqlToQuery(query).sql)
    expect(rawQueries.some((query: string) => query.includes('action_executions'))).toBe(false)
    expect(rawQueries.some((query: string) => query.includes('code_executions'))).toBe(true)
  })
})
