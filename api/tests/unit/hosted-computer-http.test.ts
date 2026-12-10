import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createServer } from 'node:http'
import { brotliCompressSync, gzipSync } from 'node:zlib'
import { getTableColumns, getTableName } from 'drizzle-orm'
import { PgDialect } from 'drizzle-orm/pg-core'
import { apiKeys, computerSessions, endUsers, mcpServers, members, sessions, workspaces } from '@weavz/core/db'
import { hashApiKeyForStorage, type Auth } from '@weavz/core/auth'
import { createMockRuntime, createTestApp, VALID_ORG } from '../helpers'
import { mintHostedComputerAccess, saveHostedComputerCheckpoint, settleHostedComputerSession } from '../../src/lib/computer-control/hosted-session-manager'

vi.mock('../../src/lib/computer-control/hosted-session-manager', async importOriginal => {
  const actual = await importOriginal<typeof import('../../src/lib/computer-control/hosted-session-manager')>()
  return {
    ...actual,
    mintHostedComputerAccess: vi.fn(),
    saveHostedComputerCheckpoint: vi.fn(),
    settleHostedComputerSession: vi.fn(),
  }
})

const SESSION_ID = '550e8400-e29b-41d4-a716-446655440001'
const WORKSPACE_ID = '550e8400-e29b-41d4-a716-446655440002'
const OTHER_WORKSPACE = '550e8400-e29b-41d4-a716-446655440003'
const END_USER_ID = '550e8400-e29b-41d4-a716-446655440004'
const INTEGRATION_ID = '550e8400-e29b-41d4-a716-446655440005'
const OTHER_ORG = '550e8400-e29b-41d4-a716-446655440006'
const USER_ID = 'better-auth-random-user'
const API_KEY = 'wvz_' + 'a'.repeat(64)
const ACCESS_PATH = '/api/v1/computer-sessions/' + SESSION_ID + '/access'
const EVENT_PATH = '/api/internal/computer-sessions/' + SESSION_ID + '/events'
const mint = vi.mocked(mintHostedComputerAccess)
const checkpoint = vi.mocked(saveHostedComputerCheckpoint)
const settle = vi.mocked(settleHostedComputerSession)

type Row = Record<string, any>
type Query = { table: string; sql: string; params: unknown[] }

/** Evaluate the route's real equality predicates, rather than returning one row
 * for every table and silently accepting missing tenant/identity constraints. */
function fixtureDb() {
  const rows = new Map<any, Row[]>()
  const queries: Query[] = []
  const dialect = new PgDialect()
  const db = {
    select: () => ({ from: (table: any) => {
      let predicate: any
      let joinedMembers = false
      const chain: any = {
        leftJoin: (target: any, condition: any) => {
          if (table !== sessions || target !== members) throw new Error('Unexpected fixture join')
          const join = dialect.sqlToQuery(condition).sql
          if (!join.includes('"members"."organization_id" = "sessions"."active_organization_id"') || !join.includes('"members"."user_id" = "sessions"."user_id"')) throw new Error('Session membership join lost its identity binding')
          joinedMembers = true
          return chain
        },
        where: (value: any) => { predicate = value; return chain },
        limit: () => chain,
        then: (resolve: any, reject: any) => {
          try {
            const compiled = dialect.sqlToQuery(predicate)
            const query = { table: getTableName(table), ...compiled }
            queries.push(query)
            const equality = /"([^"]+)"\."([^"]+)"\s*=\s*\$(\d+)/g
            const greater = /"([^"]+)"\."([^"]+)"\s*>\s*\$(\d+)/g
            const terms = Array.from(compiled.sql.matchAll(equality))
            const comparisons = Array.from(compiled.sql.matchAll(greater))
            const unsupported = compiled.sql.replace(equality, '').replace(greater, '').replace(/[()\s]/g, '').replace(/and/g, '')
            if (!terms.length || unsupported) throw new Error('Unsupported fixture predicate: ' + compiled.sql)
            const columns = Object.entries(getTableColumns(table)).map(([property, column]) => [column.name, property])
            const properties = new Map(columns)
            const result = (rows.get(table) ?? []).filter(row => terms.every(([, tableName, columnName, parameter]) => {
              if (tableName !== getTableName(table) || !properties.has(columnName)) throw new Error('Unexpected fixture column')
              return row[properties.get(columnName)!] === compiled.params[Number(parameter) - 1]
            }) && comparisons.every(([, tableName, columnName, parameter]) => tableName === getTableName(table) && new Date(row[properties.get(columnName)!]).getTime() > new Date(compiled.params[Number(parameter) - 1] as string).getTime())).map(row => joinedMembers ? { ...row, role: (rows.get(members) ?? []).find(member => member.organizationId === row.activeOrganizationId && member.userId === row.userId)?.role } : row)
            return Promise.resolve(result).then(resolve, reject)
          } catch (error) { return Promise.reject(error).then(resolve, reject) }
        },
      }
      return chain
    } }),
    // Auth's lastUsedAt write has no bearing on access decisions.
    update: () => ({ set: () => ({ where: () => Promise.resolve([]) }) }),
  }
  return { db, rows, queries }
}

async function setup(options: { auth?: 'api' | 'session' | 'none'; role?: string; self?: boolean } = {}) {
  const fixture = fixtureDb()
  const runtime = createMockRuntime()
  runtime.db = fixture.db as any
  runtime.config.publicUrl = 'https://platform.weavz.test/base'
  runtime.config.computerControlWorkerUrl = 'https://computer.internal'
  runtime.config.computerControlWorkerSecret = 'fixture-worker-secret'
  const workerFetch = vi.fn(async (_request: Request) => new Response('upstream response', { status: 200, headers: { 'x-fixture-worker': 'yes', 'Content-Security-Policy': "default-src 'none'; script-src 'nonce-fixture'; style-src 'nonce-fixture'; connect-src 'self'; img-src data:; frame-ancestors *", 'X-Frame-Options': 'DENY' } }))
  runtime.config.computerControlWorkerBinding = { fetch: workerFetch }
  const key = { id: 'fixture-api-key', orgId: VALID_ORG, keyHash: await hashApiKeyForStorage(API_KEY), permissions: { scope: 'workspace', workspaceIds: [WORKSPACE_ID] }, expiresAt: null }
  const session = { id: SESSION_ID, orgId: VALID_ORG, workspaceId: WORKSPACE_ID, workspaceIntegrationId: INTEGRATION_ID, endUserId: END_USER_ID, metadata: { backend: 'cloud', reservation: { usageRecordId: 'fixture', periodStart: new Date().toISOString(), seconds: 600, reservedAt: Date.now() } }, status: 'active', expiresAt: new Date(Date.now() + 600_000) }
  const endUser = { id: END_USER_ID, orgId: VALID_ORG, workspaceId: WORKSPACE_ID, externalId: 'customer-42', authUserId: options.self ? USER_ID : 'another-signed-in-user' }
  fixture.rows.set(apiKeys, [key])
  fixture.rows.set(computerSessions, [session])
  fixture.rows.set(workspaces, [{ id: WORKSPACE_ID, orgId: VALID_ORG }])
  fixture.rows.set(endUsers, [endUser])
  fixture.rows.set(sessions, [{ id: 'fresh-session', userId: USER_ID, activeOrganizationId: VALID_ORG, expiresAt: new Date(Date.now() + 60_000) }])
  fixture.rows.set(members, [{ organizationId: VALID_ORG, userId: USER_ID, role: options.role ?? 'member' }])
  const auth = { api: { getSession: vi.fn(async () => ({ user: { id: USER_ID }, session: { id: 'fresh-session', activeOrganizationId: OTHER_ORG } })) } } as unknown as Auth
  const kind = options.auth ?? 'api'
  const app = createTestApp(runtime, kind === 'session' ? { auth } : {})
  const headers: Record<string, string> = kind === 'api' ? { Authorization: 'Bearer ' + API_KEY } : kind === 'session' ? { Origin: 'https://platform.weavz.test' } : {}
  const requestAccess = (body: unknown = { workspaceId: WORKSPACE_ID, endUserId: 'customer-42', role: 'control' }, extraHeaders: Record<string, string> = {}) => app.request(ACCESS_PATH, {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers, ...extraHeaders }, body: JSON.stringify(body),
  })
  const requestEvent = (body: unknown, authorization = 'Bearer fixture-worker-secret') => app.request(EVENT_PATH, {
    method: 'POST', headers: { 'content-type': 'application/json', Authorization: authorization }, body: JSON.stringify(body),
  })
  return { ...fixture, runtime, app, auth, key, session, endUser, workerFetch, requestAccess, requestEvent }
}

beforeEach(() => {
  vi.clearAllMocks()
  mint.mockResolvedValue({ sessionId: SESSION_ID, role: 'control', viewerUrl: 'https://platform.weavz.test/viewer#token=hcc_fixture', expiresAt: '2027-01-01T00:00:00.000Z' })
  checkpoint.mockResolvedValue({ saved: true } as any)
  settle.mockResolvedValue({ settled: true } as any)
})

describe('hosted computer access HTTP authorization', () => {
  it('requires authentication and denies internal service keys before granting human access', async () => {
    const fixture = await setup({ auth: 'none' })
    expect((await fixture.requestAccess()).status).toBe(401)
    const denied = await fixture.requestAccess(undefined, { 'X-Service-Key': 'test-service-key-12345', 'X-Org-ID': VALID_ORG })
    expect(denied.status).toBe(403)
    expect((await denied.json()).code).toBe('COMPUTER_ACCESS_DENIED')
    expect(mint).not.toHaveBeenCalled()
    expect(fixture.queries).toHaveLength(0)
  })

  it('denies a valid MCP protocol bearer token before human capability issuance', async () => {
    const fixture = await setup({ auth: 'none' })
    const token = 'mcp_fixture'
    fixture.rows.set(mcpServers, [{ id: 'fixture-mcp-server', orgId: VALID_ORG, authMode: 'bearer', bearerTokenHash: await hashApiKeyForStorage(token), endUserId: END_USER_ID }])
    const response = await fixture.requestAccess(undefined, { Authorization: 'Bearer ' + token })
    expect(response.status).toBe(403)
    expect((await response.json()).code).toBe('AUTH_SCOPE_DENIED')
    expect(fixture.queries.map(query => query.table)).toEqual(['mcp_servers'])
    expect(mint).not.toHaveBeenCalled()
  })

  it('resolves scoped API-key external identity to internal scope and the configured public origin', async () => {
    const fixture = await setup()
    const response = await fixture.requestAccess({ workspaceId: WORKSPACE_ID, endUserId: 'customer-42', role: 'watch', ttlSeconds: 45 }, { Origin: 'https://attacker.example' })
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(mint).toHaveBeenCalledExactlyOnceWith(fixture.runtime, SESSION_ID, {
      scope: { orgId: VALID_ORG, workspaceId: WORKSPACE_ID, workspaceIntegrationId: INTEGRATION_ID, endUserId: END_USER_ID },
      role: 'watch', ttlSeconds: 45, actorId: 'api-key:fixture-api-key', origin: 'https://platform.weavz.test',
    })
    expect(fixture.queries.find(query => query.table === 'api_keys')?.params).toEqual([await hashApiKeyForStorage(API_KEY)])
    expect(JSON.stringify(await response.json())).not.toContain('fixture-worker-secret')
  })

  it('rejects a workspace outside key scope before looking up its computer session', async () => {
    const fixture = await setup()
    const response = await fixture.requestAccess({ workspaceId: OTHER_WORKSPACE, endUserId: 'customer-42', role: 'control' })
    expect(response.status).toBe(403)
    expect((await response.json()).code).toBe('SCOPE_DENIED')
    expect(fixture.queries.map(query => query.table)).toEqual(['api_keys'])
    expect(mint).not.toHaveBeenCalled()
  })

  it.each([
    { workspaceId: WORKSPACE_ID, role: 'control' },
    { endUserId: 'customer-42', role: 'watch' },
  ])('requires both explicit customer API-key scope values: %j', async body => {
    const fixture = await setup()
    expect((await fixture.requestAccess(body)).status).toBe(400)
    expect(mint).not.toHaveBeenCalled()
  })

  it.each(['foreign workspace', 'foreign session', 'foreign end user', 'wrong external identity', 'internal UUID as external identity', 'local session', 'unscoped session'])('denies %s despite a valid key', async reason => {
    const fixture = await setup()
    let externalId = 'customer-42'
    if (reason === 'foreign workspace') fixture.rows.set(workspaces, [{ id: WORKSPACE_ID, orgId: OTHER_ORG }])
    if (reason === 'foreign session') fixture.session.orgId = OTHER_ORG
    if (reason === 'foreign end user') fixture.endUser.orgId = OTHER_ORG
    if (reason === 'wrong external identity') externalId = 'another-customer'
    if (reason === 'internal UUID as external identity') externalId = END_USER_ID
    if (reason === 'local session') fixture.session.metadata.backend = 'local'
    if (reason === 'unscoped session') fixture.session.workspaceIntegrationId = null as any
    expect((await fixture.requestAccess({ workspaceId: WORKSPACE_ID, endUserId: externalId, role: 'control' })).status).toBe(404)
    expect(mint).not.toHaveBeenCalled()
  })

  it('keeps both organization and workspace in session/end-user lookups', async () => {
    const fixture = await setup()
    expect((await fixture.requestAccess()).status).toBe(200)
    expect(fixture.queries.find(query => query.table === 'computer_sessions')?.params).toEqual([SESSION_ID, VALID_ORG])
    expect(fixture.queries.find(query => query.table === 'end_users')?.params).toEqual([END_USER_ID, VALID_ORG, WORKSPACE_ID])
  })

  it.each(['owner', 'admin', 'member, admin'])('allows freshly verified dashboard %s despite stale cookie organization', async role => {
    const fixture = await setup({ auth: 'session', role })
    const response = await fixture.requestAccess({ role: 'control' })
    expect(response.status).toBe(200)
    expect(mint.mock.calls[0][2]).toMatchObject({ scope: { orgId: VALID_ORG }, actorId: 'user:' + USER_ID })
    expect(fixture.queries.find(query => query.table === 'sessions')?.params.slice(0, 2)).toEqual(['fresh-session', USER_ID])
    expect(fixture.queries.find(query => query.table === 'members')?.params).toEqual([VALID_ORG, USER_ID])
  })

  it('denies a cross-origin simple POST before issuing a cookie-authenticated capability', async () => {
    const fixture = await setup({ auth: 'session', role: 'owner' })
    const response = await fixture.app.request(ACCESS_PATH, {
      method: 'POST',
      headers: { Origin: 'https://attacker.example', 'content-type': 'text/plain', Cookie: 'better-auth.session_token=fixture' },
      body: JSON.stringify({ role: 'control' }),
    })
    expect(response.status).toBe(403)
    expect(mint).not.toHaveBeenCalled()
  })

  it('allows a deliberate capability request from the configured dashboard origin', async () => {
    const fixture = await setup({ auth: 'session', role: 'owner' })
    fixture.runtime.config.dashboardUrl = 'https://dashboard.weavz.test'
    const response = await fixture.requestAccess({ role: 'control' }, { Origin: 'https://dashboard.weavz.test', 'X-Requested-With': 'XMLHttpRequest' })
    expect(response.status).toBe(200)
    expect(mint).toHaveBeenCalledOnce()
  })

  it('denies a cookie-authenticated mutation with neither Origin nor the explicit request header', async () => {
    const fixture = await setup({ auth: 'session', role: 'owner' })
    const response = await fixture.app.request(ACCESS_PATH, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ role: 'control' }),
    })
    expect(response.status).toBe(403)
    expect(mint).not.toHaveBeenCalled()
  })

  it('allows the deliberate request-header convention when a dashboard request has no Origin', async () => {
    const fixture = await setup({ auth: 'session', role: 'owner' })
    const response = await fixture.app.request(ACCESS_PATH, {
      method: 'POST', headers: { 'content-type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify({ role: 'control' }),
    })
    expect(response.status).toBe(200)
    expect(mint).toHaveBeenCalledOnce()
  })

  it('rejects a foreign Origin even when the request also supplies the deliberate request header', async () => {
    const fixture = await setup({ auth: 'session', role: 'owner' })
    const response = await fixture.requestAccess({ role: 'control' }, { Origin: 'https://attacker.example', 'X-Requested-With': 'XMLHttpRequest' })
    expect(response.status).toBe(403)
    expect(mint).not.toHaveBeenCalled()
  })

  it('allows a regular member only their own linked end user, and rechecks the link on every request', async () => {
    const fixture = await setup({ auth: 'session', self: true })
    expect((await fixture.requestAccess({ role: 'watch' })).status).toBe(200)
    fixture.endUser.authUserId = 'different-person'
    expect((await fixture.requestAccess({ role: 'control' })).status).toBe(403)
    expect(mint).toHaveBeenCalledTimes(1)
  })

  it('rechecks membership and administrator role instead of retaining access after removal or downgrade', async () => {
    const fixture = await setup({ auth: 'session', role: 'admin' })
    expect((await fixture.requestAccess({ role: 'control' })).status).toBe(200)
    fixture.rows.set(members, [{ organizationId: VALID_ORG, userId: USER_ID, role: 'member' }])
    expect((await fixture.requestAccess({ role: 'control' })).status).toBe(403)
    fixture.rows.set(members, [])
    fixture.endUser.authUserId = USER_ID
    expect((await fixture.requestAccess({ role: 'control' })).status).toBe(403)
    expect(mint).toHaveBeenCalledTimes(1)
  })

  it('uses a changed database active organization on the next request', async () => {
    const fixture = await setup({ auth: 'session', role: 'owner' })
    expect((await fixture.requestAccess({ role: 'watch' })).status).toBe(200)
    fixture.rows.set(sessions, [{ id: 'fresh-session', userId: USER_ID, activeOrganizationId: OTHER_ORG, expiresAt: new Date(Date.now() + 60_000) }])
    fixture.rows.set(members, [{ organizationId: OTHER_ORG, userId: USER_ID, role: 'owner' }])
    expect((await fixture.requestAccess({ role: 'watch' })).status).toBe(404)
    expect(mint).toHaveBeenCalledTimes(1)
  })

  it.each([{ role: 'admin' }, { role: 'watch', ttlSeconds: 301 }, { role: 'watch', origin: 'https://attacker.example' }])('rejects malformed or caller-expanded access capabilities: %j', async body => {
    const fixture = await setup({ auth: 'session', role: 'owner' })
    expect((await fixture.requestAccess(body)).status).toBe(400)
    expect(mint).not.toHaveBeenCalled()
  })

  it('bounds the actual access body even when no content-length is supplied', async () => {
    const fixture = await setup({ auth: 'session', role: 'owner' })
    const response = await fixture.requestAccess({ role: 'watch', extra: 'x'.repeat(5000) })
    expect(response.status).toBe(400)
    expect((await response.json()).code).toBe('INPUT_LIMIT')
    expect(mint).not.toHaveBeenCalled()
    expect(fixture.queries.map(query => query.table)).toEqual(['sessions'])
  })

  it('allows a top-level viewer but removes the global frame denial only after deriving a valid server policy', async () => {
    const fixture = await setup({ auth: 'none' })
    const response = await fixture.app.request('/api/v1/computer-sessions/' + SESSION_ID + '/viewer')
    expect(response.status).toBe(200)
    expect(response.headers.has('x-frame-options')).toBe(false)
    expect(response.headers.has('x-weavz-hosted-viewer')).toBe(false)
    expect(response.headers.get('referrer-policy')).toBe('no-referrer')
    expect(response.headers.get('cache-control')).toBe('no-store')
    const csp = response.headers.get('content-security-policy')!
    expect(csp).toContain("script-src 'nonce-fixture'")
    expect(csp).toContain("connect-src 'self'")
    expect(csp).toContain("frame-ancestors 'self' https://platform.weavz.test")
    expect(csp).not.toContain('frame-ancestors *')
  })

  it.each([{}, { Referer: 'https://wrong.example/path' }, { Origin: 'https://wrong.example' }])('denies missing or foreign iframe parent authority: %j', async headers => {
    const fixture = await setup({ auth: 'none' })
    const response = await fixture.app.request('/api/v1/computer-sessions/' + SESSION_ID + '/viewer?frameOrigin=https://wrong.example', { headers: { 'Sec-Fetch-Dest': 'iframe', ...headers } })
    expect(response.status).toBe(403); expect(response.headers.get('x-frame-options')).toBe('DENY')
    expect(fixture.workerFetch).not.toHaveBeenCalled()
  })

  it('allows only an unexpired stored iframe grant and expires it without changing default navigation', async () => {
    const fixture = await setup({ auth: 'none' })
    const grant = { origin: 'https://customer.example', expiresAt: Date.now() + 30_000 }
    ;(fixture.session.metadata as any).frameGrants = [grant]
    const path = '/api/v1/computer-sessions/' + SESSION_ID + '/viewer'
    const response = await fixture.app.request(path, { headers: { 'Sec-Fetch-Dest': 'iframe', Referer: 'https://customer.example/dashboard' } })
    expect(response.status).toBe(200); expect(response.headers.get('content-security-policy')).toContain('https://customer.example')
    grant.expiresAt = Date.now() - 1
    expect((await fixture.app.request(path, { headers: { 'Sec-Fetch-Dest': 'iframe', Referer: 'https://customer.example/dashboard' } })).status).toBe(403)
    expect((await fixture.app.request(path)).status).toBe(200)
  })

  it('keeps unrecognized or expired sessions and the legacy local runtime under the global frame denial', async () => {
    const fixture = await setup({ auth: 'none' })
    fixture.session.expiresAt = new Date(Date.now() - 1)
    const denied = await fixture.app.request('/api/v1/computer-sessions/' + SESSION_ID + '/viewer')
    expect(denied.status).toBe(404); expect(denied.headers.get('x-frame-options')).toBe('DENY')
    const local = await fixture.app.request('/api/v1/computer-sessions/' + SESSION_ID + '/local-runtime')
    expect(local.status).toBe(200); expect(local.headers.get('x-frame-options')).toBe('DENY')
  })

  it('forwards embedding registration only from the trusted API-key backend', async () => {
    const backend = await setup()
    expect((await backend.requestAccess({ workspaceId: WORKSPACE_ID, endUserId: 'customer-42', role: 'watch', frameOrigin: 'https://customer.example' })).status).toBe(200)
    expect(mint.mock.calls.at(-1)?.[2]).toMatchObject({ frameOrigin: 'https://customer.example' })
    const member = await setup({ auth: 'session', role: 'owner' })
    expect((await member.requestAccess({ role: 'watch', frameOrigin: 'https://customer.example' })).status).toBe(403)
    expect(mint).toHaveBeenCalledTimes(1)
  })
})

describe('hosted computer private worker callbacks', () => {
  it.each(['missing configuration', 'missing credential', 'wrong credential'])('denies %s before parsing or persistence', async reason => {
    const fixture = await setup({ auth: 'none' })
    if (reason === 'missing configuration') fixture.runtime.config.computerControlWorkerSecret = undefined
    const credential = reason === 'missing configuration' ? 'Bearer fixture-worker-secret' : reason === 'wrong credential' ? 'Bearer incorrect' : ''
    const response = await fixture.requestEvent({ sessionId: SESSION_ID, event: 'stopped', stoppedAt: 1 }, credential)
    expect(response.status).toBe(403)
    expect(checkpoint).not.toHaveBeenCalled()
    expect(settle).not.toHaveBeenCalled()
    expect(fixture.queries).toHaveLength(0)
  })

  it.each([
    { sessionId: SESSION_ID, event: 'stopped' },
    { sessionId: SESSION_ID, event: 'checkpoint' },
    { sessionId: SESSION_ID, event: 'stopped', stoppedAt: -1 },
    { sessionId: SESSION_ID, event: 'stopped', stoppedAt: 1, orgId: OTHER_ORG },
  ])('rejects malformed event envelopes before persistence: %j', async body => {
    const fixture = await setup({ auth: 'none' })
    expect((await fixture.requestEvent(body)).status).toBe(400)
    expect(checkpoint).not.toHaveBeenCalled()
    expect(settle).not.toHaveBeenCalled()
  })

  it('rejects invalid JSON and oversized declared bodies before persistence', async () => {
    const fixture = await setup({ auth: 'none' })
    const headers = { Authorization: 'Bearer fixture-worker-secret', 'content-type': 'application/json' }
    expect((await fixture.app.request(EVENT_PATH, { method: 'POST', headers, body: '{' })).status).toBe(400)
    expect((await fixture.app.request(EVENT_PATH, { method: 'POST', headers: { ...headers, 'content-length': String(13 * 1024 * 1024) }, body: '{}' })).status).toBe(400)
    expect(checkpoint).not.toHaveBeenCalled()
    expect(settle).not.toHaveBeenCalled()
  })

  it.each(['checkpoint', 'stopped'])('rejects an authenticated %s callback for a different session', async event => {
    const fixture = await setup({ auth: 'none' })
    const response = await fixture.requestEvent({ sessionId: OTHER_WORKSPACE, event, manifest: { version: 1, files: [] }, stoppedAt: 1, revision: 1 })
    expect(response.status).toBe(403)
    expect((await response.json()).code).toBe('COMPUTER_SCOPE_MISMATCH')
    expect(checkpoint).not.toHaveBeenCalled()
    expect(settle).not.toHaveBeenCalled()
  })

  it('dispatches only validated worker events to the intended persistence operation', async () => {
    const fixture = await setup({ auth: 'none' })
    const manifest = { version: 1, files: [{ path: 'report.txt', base64: 'b2s=' }] }
    const saved = await fixture.requestEvent({ sessionId: SESSION_ID, event: 'checkpoint', manifest, revision: 1 })
    expect(saved.status).toBe(200)
    expect(saved.headers.get('cache-control')).toBe('no-store')
    expect(checkpoint).toHaveBeenCalledExactlyOnceWith(fixture.runtime, SESSION_ID, manifest, 1)
    expect(settle).not.toHaveBeenCalled()
    expect((await fixture.requestEvent({ sessionId: SESSION_ID, event: 'stopped', stoppedAt: 123, persistenceError: 'checkpoint failed' })).status).toBe(200)
    expect(settle).toHaveBeenCalledExactlyOnceWith(fixture.runtime, SESSION_ID, 123, 'checkpoint failed')
    expect(checkpoint).toHaveBeenCalledTimes(1)
  })
})

describe('hosted computer capability data-plane proxies', () => {
  it.each(['br', 'gzip'])('keeps Node HTTP fallback viewer headers aligned with its body when the browser accepts %s', async encoding => {
    const fixture = await setup({ auth: 'none' })
    const html = '<!doctype html><html><title>Synthetic computer viewer</title></html>'
    const observed: Array<{ path: string; encoding: string | undefined }> = []
    const origin = createServer((request, response) => {
      observed.push({ path: request.url!, encoding: request.headers['accept-encoding'] })
      const compress = request.headers['accept-encoding'] !== 'identity'
      const bytes = compress ? encoding === 'br' ? brotliCompressSync(html) : gzipSync(html) : Buffer.from(html)
      response.writeHead(200, { 'content-type': 'text/html', ...(compress ? { 'content-encoding': encoding } : {}), 'content-length': bytes.length })
      response.end(bytes)
    })
    await new Promise<void>(resolve => origin.listen(0, '127.0.0.1', resolve))
    try {
      fixture.runtime.config.computerControlWorkerBinding = undefined
      fixture.runtime.config.computerControlWorkerUrl = `http://127.0.0.1:${(origin.address() as { port: number }).port}`
      const response = await fixture.app.request('/api/v1/computer-sessions/' + SESSION_ID + '/viewer', {
        headers: { 'Accept-Encoding': 'gzip, deflate, br, zstd' },
      })
      expect(response.status).toBe(200)
      expect(await response.text()).toBe(html)
      expect(Number(response.headers.get('content-length'))).toBe(Buffer.byteLength(html))
      expect.soft(response.headers.has('content-encoding')).toBe(false)
      expect.soft(observed).toEqual([{ path: `/hosted-sessions/${SESSION_ID}/viewer`, encoding: 'identity' }])
      expect(fixture.workerFetch).not.toHaveBeenCalled()
    } finally {
      origin.closeAllConnections()
      await new Promise<void>((resolve, reject) => origin.close(error => error ? reject(error) : resolve()))
    }
  })

  it.each(['viewer', 'stream'])('rejects query-string capabilities for %s without forwarding them', async suffix => {
    const fixture = await setup({ auth: 'none' })
    const response = await fixture.app.request('/api/v1/computer-sessions/' + SESSION_ID + '/' + suffix + '?token=hcc_private')
    expect(response.status).toBe(400)
    expect((await response.json()).code).toBe('COMPUTER_TOKEN_IN_QUERY')
    expect(fixture.workerFetch).not.toHaveBeenCalled()
  })

  it.each(['viewer', 'stream'])('forwards %s to the fixed worker path, preserving upgrade headers but adding no shared credential', async suffix => {
    const fixture = await setup({ auth: 'none' })
    const response = await fixture.app.request('/api/v1/computer-sessions/' + SESSION_ID + '/' + suffix + '?unexpected=discard', {
      headers: { Upgrade: 'websocket', Origin: 'https://platform.weavz.test', 'Sec-WebSocket-Protocol': 'weavz.computer.v1', 'Accept-Encoding': 'gzip, deflate, br, zstd' },
    })
    expect(response.status).toBe(200)
    expect(response.headers.get('x-fixture-worker')).toBe('yes')
    expect(await response.text()).toBe('upstream response')
    expect(fixture.workerFetch).toHaveBeenCalledOnce()
    const forwarded = fixture.workerFetch.mock.calls[0][0]
    expect(forwarded.url).toBe('https://computer.internal/hosted-sessions/' + SESSION_ID + '/' + suffix)
    expect(forwarded.headers.get('upgrade')).toBe('websocket')
    expect(forwarded.headers.get('sec-websocket-protocol')).toBe('weavz.computer.v1')
    expect(forwarded.headers.get('origin')).toBe('https://platform.weavz.test')
    expect(forwarded.headers.get('accept-encoding')).toBe(suffix === 'stream' ? 'gzip, deflate, br, zstd' : 'identity')
    expect(forwarded.headers.has('authorization')).toBe(false)
    expect(fixture.queries).toHaveLength(suffix === 'viewer' ? 1 : 0)
    expect(mint).not.toHaveBeenCalled()
  })
})
