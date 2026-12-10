import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { Hono } from 'hono'
import { eq, getTableColumns, getTableName, sql } from 'drizzle-orm'
import { createConnectSession, hashConnectToken } from '@weavz/core/connections'
import { apiKeys, connections, connectSessions, endUsers, members, mcpConnectorProfiles, mcpServers, mcpServerTools, sessions, workspaceIntegrations, workspaces } from '@weavz/core/db'
import { hashApiKeyForStorage } from '@weavz/core/auth'
import { createCfDb } from '../../../packages/core/src/db/client-cloudflare'
import { encryptObject, decryptObject } from '@weavz/core/crypto'
import { createMockRuntime, createMockAuthSession } from '../helpers'
import { findAuthenticatedWorkspaceEndUser, ensureAuthenticatedWorkspaceEndUser } from '../../src/lib/end-users/authenticated'
import { ensureExternalEndUser } from '../../src/lib/end-users/ensure-external'
import connectRoute from '../../src/routes/connect'
import connectionRoute from '../../src/routes/connections'
import type { AppBindings } from '../../src/routes/_helpers'

const mode = vi.hoisted(() => ({ oauth: false, endUserLimit: Infinity }))
vi.mock('@weavz/core/integrations', () => {
  const auth = () => mode.oauth ? { key: 'oauth2', type: 'OAUTH2', oauth2: {} } : { key: 'api_key', type: 'SECRET_TEXT' }
  return { getIntegrationAuthOptions: vi.fn(async () => [auth()]), getIntegrationAuthConfig: vi.fn(async () => auth()), getIntegrationAuthProps: vi.fn(async () => ({})),
    getIntegrationMetadata: vi.fn(async () => ({ displayName: 'Fixture app', actions: { send_message: {} } })) }
})
vi.mock('@weavz/core/connections', async original => ({ ...await original<any>(),
  generateAuthorizationUrl: vi.fn(async () => ({ state: `state-${crypto.randomUUID()}`, authorizationUrl: 'https://provider.example/authorize' })),
  claimOAuth2Token: vi.fn(async () => ({ access_token: 'fixture-oauth-secret' })),
}))
vi.mock('@weavz/core/billing', async original => ({ ...await original<any>(), checkResourceQuota: vi.fn(async (db: any, _cache: any, orgId: string, metric: string) => {
  if (metric !== 'endUsers') return { allowed: true, current: 0, limit: Infinity, plan: 'free' }
  const [row] = await db.select({ total: sql<number>`count(*)::int` }).from(endUsers).where(eq(endUsers.orgId, orgId))
  return { allowed: row.total < mode.endUserLimit, current: row.total, limit: mode.endUserLimit, plan: 'free' }
}) }))
vi.mock('@weavz/core/observability', async original => ({ ...await original<any>(), logActivity: vi.fn(async () => {}) }))
vi.mock('../../src/lib/connect/oauth-app-policy', () => ({ resolveOAuthAppIdForConnect: vi.fn(async () => ({})), getOAuthAppPolicy: vi.fn() }))
vi.mock('../../src/lib/billing/limit-warnings', () => ({ enqueueBillingQuotaResultWarning: vi.fn() }))

// Explicitly opted-in disposable LOCAL DB only, never a hosted/development tenant.
const url = process.env.WEAVZ_CONNECTION_TEST_DATABASE_URL ? new URL(process.env.WEAVZ_CONNECTION_TEST_DATABASE_URL) : null
if (url && (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.pathname !== '/weavz_connection_fixture')) throw new Error('Requires local weavz_connection_fixture database')
const namespace = `connection_fixture_${crypto.randomUUID().replaceAll('-', '')}`
const admin = url ? createCfDb(url.toString()) : null
if (url) url.searchParams.set('options', `-c search_path=${namespace}`)
const db = url ? createCfDb(url.toString()) : null
const orgId = '77777777-7777-4777-8777-777777777777', userId = 'random_auth_user_text', otherAuthUserId = 'different_auth_user'
const workspaceId = '11111111-1111-4111-8111-111111111111', otherWorkspaceId = '22222222-2222-4222-8222-222222222222'
const aliasId = '33333333-3333-4333-8333-333333333333', ownId = '44444444-4444-4444-8444-444444444444'
const otherId = '55555555-5555-4555-8555-555555555555', serverId = '66666666-6666-4666-8666-666666666666'
const key = '12345678901234567890123456789012'
const tables = [apiKeys, connections, connectSessions, endUsers, members, mcpConnectorProfiles, mcpServers, mcpServerTools, sessions, workspaceIntegrations, workspaces]
function ddl(table: any) {
  return `create table "${getTableName(table)}" (${Object.values(getTableColumns(table)).map((column: any) => {
    const type = column.enumValues ? 'text' : column.getSQLType()
    const value = column.name === 'id' && type === 'uuid' ? ' default gen_random_uuid()' : ['created_at', 'updated_at'].includes(column.name) ? ' default now()' : ''
    return `"${column.name}" ${type}${value}`
  }).join(', ')})`
}
beforeAll(async () => {
  if (!admin || !db) return
  await admin.execute(sql.raw(`create schema "${namespace}"`))
  for (const table of tables) await db.execute(sql.raw(ddl(table)))
  await db.execute(sql.raw("create unique index connection_identity_fixture on connections(org_id,integration_name,external_id,coalesce(auth_method_key,''))"))
  await db.execute(sql.raw('create unique index owned_identity_fixture on end_users(org_id,workspace_id,auth_user_id)'))
  await db.execute(sql.raw('create unique index external_identity_fixture on end_users(org_id,workspace_id,external_id)'))
  await db.execute(sql.raw('create unique index tool_alias_fixture on mcp_server_tools(mcp_server_id,integration_alias,action_name)'))
})
afterAll(async () => { await db?.$client.end(); if (admin) { await admin.execute(sql.raw(`drop schema if exists "${namespace}" cascade`)); await admin.$client.end() } })
beforeEach(async () => {
  mode.oauth = false; mode.endUserLimit = Infinity; vi.clearAllMocks(); if (!db) return
  await db.execute(sql.raw(`truncate ${tables.map(t => `"${getTableName(t)}"`).join(',')}`))
  await db.insert(sessions).values({ id: 'test-session', userId, activeOrganizationId: orgId, token: 'fixture-session', expiresAt: new Date(Date.now() + 60_000) })
  await db.insert(members).values({ id: 'fixture-member', organizationId: orgId, userId, role: 'member' })
  await db.insert(workspaces).values([{ id: workspaceId, orgId, name: 'Fixture', slug: 'fixture' }, { id: otherWorkspaceId, orgId: 'other-org', name: 'Other', slug: 'other' }])
  await db.insert(endUsers).values([{ id: ownId, orgId, workspaceId, authUserId: userId, externalId: 'self-external', email: 'same@example.com' },
    { id: otherId, orgId, workspaceId, authUserId: otherAuthUserId, externalId: `dashboard:${userId}`, email: 'same@example.com' }])
  await db.insert(workspaceIntegrations).values({ id: aliasId, workspaceId, integrationName: 'fixture-app', alias: 'team_app', authMethodKey: 'api_key', connectionStrategy: 'fixed', enabledActions: null, sortOrder: 0 })
  await db.insert(mcpServers).values({ id: serverId, orgId, workspaceId, name: 'Fixture server', mode: 'CODE' })
})
function fixture() {
  const runtime = createMockRuntime(); runtime.db = db!; runtime.config.dashboardUrl = 'https://dashboard.example.com'; runtime.config.publicUrl = 'https://api.example.com'
  const app = new Hono<AppBindings>()
  app.use('*', async (c, next) => { c.set('runtime', runtime); c.set('auth', createMockAuthSession(userId)); await next() })
  app.route('/', connectRoute); app.route('/', connectionRoute)
  const request = (path: string, body?: unknown, method = 'POST', extraHeaders: Record<string, string> = {}) => app.request(path, {
    method, headers: { Origin: runtime.config.dashboardUrl!, 'Content-Type': 'application/json', ...extraHeaders }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  return { app, request, runtime }
}
async function manager() { await db!.update(members).set({ role: 'admin' }).where(eq(members.userId, userId)) }
function connectionBody(overrides: Record<string, unknown> = {}) { return { type: 'SECRET_TEXT', externalId: 'personal-account', displayName: 'Personal', integrationName: 'fixture-app', authMethodKey: 'api_key', workspaceId, endUserId: 'self-external', scope: 'USER', secretText: 'fixture-credential', ...overrides } }
function tokenBody(overrides: Record<string, unknown> = {}) { return { integrationName: 'fixture-app', workspaceIntegrationId: aliasId, authMethodKey: mode.oauth ? 'oauth2' : 'api_key', connectionName: 'Team app', externalId: 'requested-external', workspaceId, scope: 'WORKSPACE', ...overrides } }
async function addConnection(overrides: Record<string, unknown> = {}) {
  const [connection] = await db!.insert(connections).values({ orgId, workspaceId, endUserId: ownId, scope: 'USER', integrationName: 'fixture-app', authMethodKey: 'api_key', externalId: 'personal-account', displayName: 'Personal', type: 'SECRET_TEXT', status: 'ACTIVE', value: await encryptObject({ secret_text: 'old-secret' }, key), ...overrides } as any).returning()
  return connection
}
async function begin(overrides: Record<string, unknown> = {}) {
  const f = fixture(), tokenResponse = await f.request('/api/v1/connect/token', tokenBody(overrides))
  expect(tokenResponse.status, await tokenResponse.clone().text()).toBe(200)
  const token = (await tokenResponse.json() as any).token
  const init = await f.request('/api/v1/connect/init', { token }); expect(init.status).toBe(200)
  const [session] = await db!.select().from(connectSessions).where(eq(connectSessions.tokenHash, hashConnectToken(token)))
  return { ...f, token, session, cookie: init.headers.get('Set-Cookie')?.split(';')[0] }
}
async function rejectUpdates(table: string, run: () => Promise<void>) {
  await db!.execute(sql.raw("create function reject_fixture_write() returns trigger language plpgsql as $$ begin raise exception 'fixture write rejected'; end $$"))
  await db!.execute(sql.raw(`create trigger reject_fixture_write before insert or update on ${table} for each row execute function reject_fixture_write()`))
  try { await run() } finally { await db!.execute(sql.raw(`drop trigger reject_fixture_write on ${table}`)); await db!.execute(sql.raw('drop function reject_fixture_write()')) }
}
async function assertUnbound(status = 'FAILED') {
  expect(await db!.select().from(connections)).toHaveLength(0)
  expect((await db!.select().from(workspaceIntegrations))[0].connectionId).toBeNull()
  expect((await db!.select().from(connectSessions))[0]).toMatchObject({ status, connectionId: null })
}

describe.skipIf(!db)('connection authority through actual HTTP and PostgreSQL', () => {
  it('creates exact auth-linked own USER credentials and returns no secrets', async () => {
    const response = await fixture().request('/api/v1/connections', connectionBody()); expect(response.status).toBe(201)
    expect(await response.text()).not.toContain('fixture-credential')
    const [row] = await db!.select().from(connections); expect(row.endUserId).toBe(ownId)
    expect(await decryptObject(row.value as any, key)).toMatchObject({ secret_text: 'fixture-credential' })
  })
  it.each([{ scope: 'WORKSPACE', endUserId: undefined }, { scope: 'ORGANIZATION', endUserId: undefined }, { endUserId: `dashboard:${userId}` }, { endUserId: 'nonexistent' }])('denies member create bypass %j before writes', async overrides => {
    expect((await fixture().request('/api/v1/connections', connectionBody(overrides))).status).toBe(403)
    expect(await db!.select().from(connections)).toHaveLength(0); expect(await db!.select().from(endUsers)).toHaveLength(2)
  })
  it('denies a different organization workspace even with the same external identity', async () => {
    expect((await fixture().request('/api/v1/connections', connectionBody({ workspaceId: otherWorkspaceId }))).status).toBe(404)
    expect(await db!.select().from(connections)).toHaveLength(0)
  })
  it('uses fresh promotion/demotion and rejects removed members', async () => {
    const f = fixture(); await manager()
    expect((await f.request('/api/v1/connections', connectionBody({ scope: 'WORKSPACE', endUserId: undefined }))).status).toBe(201)
    await db!.update(members).set({ role: 'member' })
    expect((await f.request('/api/v1/connections', connectionBody({ scope: 'WORKSPACE', endUserId: undefined, externalId: 'another' }))).status).toBe(403)
    await db!.delete(members); expect((await f.request('/api/v1/connections', connectionBody())).status).toBe(403)
  })
  it.each(['owner,admin', 'member, admin', 'owner , member'])('recognizes current comma-separated manager role %s', async role => {
    await db!.update(members).set({ role }).where(eq(members.userId, userId))
    const response = await fixture().request('/api/v1/connect/token', tokenBody())
    expect(response.status, await response.clone().text()).toBe(200)
  })
  it.each([{ scope: 'WORKSPACE' }, { scope: 'ORGANIZATION' }, { scope: 'USER', endUserId: `dashboard:${userId}` }])('denies member hosted bypass %j', async overrides => {
    expect((await fixture().request('/api/v1/connect/token', tokenBody(overrides))).status).toBe(403)
    expect(await db!.select().from(connectSessions)).toHaveLength(0)
  })
  it('allows own fallback account without rewriting existing shared fallback', async () => {
    const fallback = await addConnection({ scope: 'WORKSPACE', endUserId: null, externalId: 'fallback' })
    await db!.update(workspaceIntegrations).set({ connectionStrategy: 'per_user_with_fallback', connectionId: fallback.id })
    const f = await begin({ scope: 'USER', endUserId: 'self-external', externalId: 'own-fallback-account' }); expect(f.session.endUserId).toBe(ownId)
    expect((await f.request('/api/v1/connect/complete', { token: f.token, secretText: 'new-personal' })).status).toBe(201)
    expect((await db!.select().from(workspaceIntegrations))[0]).toMatchObject({ connectionId: fallback.id, connectionStrategy: 'per_user_with_fallback' })
  })
  it('denies fixed-alias reconnect/delete even for legacy personal credentials', async () => {
    const own = await addConnection(); await db!.update(workspaceIntegrations).set({ connectionId: own.id }); const f = fixture()
    expect((await f.request('/api/v1/connect/token', tokenBody({ scope: 'USER', endUserId: 'self-external', externalId: own.externalId }))).status).toBe(403)
    expect((await f.request(`/api/v1/connections/${own.id}`, undefined, 'DELETE')).status).toBe(403)
    expect(await db!.select().from(connectSessions)).toHaveLength(0); expect(await db!.select().from(connections)).toHaveLength(1)
  })
  it.each(['other-user', 'shared'])('denies member deletion and refresh of %s', async kind => {
    const row = await addConnection(kind === 'shared' ? { scope: 'WORKSPACE', endUserId: null } : { endUserId: otherId }), f = fixture()
    expect((await f.request(`/api/v1/connections/${row.id}`, undefined, 'DELETE')).status).toBe(403)
    expect((await f.request('/api/v1/oauth/refresh', { externalId: row.externalId })).status).toBe(403)
    expect(await db!.select().from(connections)).toHaveLength(1)
  })
  it('permits member own deletion and manager shared deletion', async () => {
    const own = await addConnection(), f = fixture(); expect((await f.request(`/api/v1/connections/${own.id}`, undefined, 'DELETE')).status).toBe(200)
    const shared = await addConnection({ scope: 'WORKSPACE', endUserId: null }); await manager()
    expect((await f.request(`/api/v1/connections/${shared.id}`, undefined, 'DELETE')).status).toBe(200)
  })
  it('preserves service-key delegation and supplied externalId', async () => {
    const f = fixture(), headers = { 'X-Service-Key': f.runtime.config.serviceKey!, 'X-Org-ID': orgId }
    expect((await f.request('/api/v1/connect/token', tokenBody(), 'POST', headers)).status).toBe(200)
    expect((await db!.select().from(connectSessions))[0].externalId).toBe('requested-external')
    expect((await f.request('/api/v1/connections', connectionBody({ scope: 'WORKSPACE', endUserId: undefined }), 'POST', headers)).status).toBe(201)
  })
  it('preserves workspace-key delegation and rejects a different workspace', async () => {
    await db!.insert(apiKeys).values({ id: '88888888-8888-4888-8888-888888888888', orgId, name: 'Fixture key', keyHash: await hashApiKeyForStorage('wvz_connection_fixture'), permissions: { scope: 'workspace', workspaceIds: [workspaceId] } } as any)
    const f = fixture(), headers = { Authorization: 'Bearer wvz_connection_fixture', Origin: 'https://customer.example.com' }
    expect((await f.request('/api/v1/connect/token', tokenBody(), 'POST', headers)).status).toBe(200)
    expect((await db!.select().from(connectSessions))[0].externalId).toBe('requested-external')
    expect((await f.request('/api/v1/connections', connectionBody({ scope: 'WORKSPACE', endUserId: undefined }), 'POST', headers)).status).toBe(201)
    expect((await f.request('/api/v1/connect/token', tokenBody({ workspaceId: otherWorkspaceId }), 'POST', headers)).status).toBe(403)
  })
  it('rejects cross-origin and missing-CSRF session writes while keeping dashboard custom headers', async () => {
    await manager(); const f = fixture()
    for (const path of ['/api/v1/connections', '/api/v1/connect/token']) {
      const body = path.endsWith('/token') ? tokenBody() : connectionBody()
      expect((await f.request(path, body, 'POST', { Origin: 'https://attacker.example.com' })).status).toBe(403)
      expect((await f.app.request(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).status).toBe(403)
    }
    expect(await db!.select().from(connections)).toHaveLength(0); expect(await db!.select().from(connectSessions)).toHaveLength(0)
    expect((await f.app.request('/api/v1/connect/token', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify(tokenBody()) })).status).toBe(200)
  })
  it('rejects ambiguous refresh rather than authorizing one identity then refreshing another', async () => {
    await addConnection(); await addConnection({ integrationName: 'another-app', endUserId: otherId })
    const response = await fixture().request('/api/v1/oauth/refresh', { externalId: 'personal-account' })
    expect(response.status).toBe(400); expect(await response.json()).toMatchObject({ code: 'AMBIGUOUS_CONNECTION' })
  })
  it('atomically binds fixed completion and MCP tools without strategy changes', async () => {
    await manager(); const f = await begin(); expect(f.session.externalId).toBe(`wi:${aliasId}`)
    expect((await f.request('/api/v1/connect/complete', { token: f.token, secretText: 'team-secret' })).status).toBe(201)
    const [row] = await db!.select().from(connections); expect(row).toMatchObject({ scope: 'WORKSPACE', endUserId: null, externalId: `wi:${aliasId}` })
    expect((await db!.select().from(workspaceIntegrations))[0]).toMatchObject({ connectionId: row.id, connectionStrategy: 'fixed' })
    expect((await db!.select().from(mcpServerTools))[0]).toMatchObject({ connectionId: row.id, integrationAlias: 'team_app' })
    expect((await db!.select().from(connectSessions))[0]).toMatchObject({ status: 'COMPLETED', connectionId: row.id, error: null })
  })
  it('reuses a validated fixed externalId and updates one existing credential', async () => {
    const old = await addConnection({ scope: 'WORKSPACE', endUserId: null, externalId: 'legacy-team-id' }); await db!.update(workspaceIntegrations).set({ connectionId: old.id }); await manager()
    const f = await begin(); expect(f.session.externalId).toBe('legacy-team-id')
    expect((await f.request('/api/v1/connect/complete', { token: f.token, secretText: 'rotated-secret' })).status).toBe(201)
    const rows = await db!.select().from(connections); expect(rows).toHaveLength(1); expect(rows[0].id).toBe(old.id)
    expect(await decryptObject(rows[0].value as any, key)).toMatchObject({ secret_text: 'rotated-secret' })
  })
  it('rejects incompatible fixed references before token mint', async () => {
    const old = await addConnection(); await db!.update(workspaceIntegrations).set({ connectionId: old.id }); await manager()
    expect((await fixture().request('/api/v1/connect/token', tokenBody())).status).toBe(409); expect(await db!.select().from(connectSessions)).toHaveLength(0)
  })
  it('rolls back credentials/alias/completion when MCP synchronization fails', async () => {
    await manager(); const f = await begin()
    await rejectUpdates('mcp_server_tools', async () => { expect((await f.request('/api/v1/connect/complete', { token: f.token, secretText: 'must-rollback' })).status).toBe(500) })
    await assertUnbound()
  })
  it('rolls back an existing credential replacement when fixed binding fails', async () => {
    const old = await addConnection({ scope: 'WORKSPACE', endUserId: null, externalId: 'legacy-team-id' })
    await db!.update(workspaceIntegrations).set({ connectionId: old.id }); await manager(); const f = await begin()
    await rejectUpdates('workspace_integrations', async () => {
      expect((await f.request('/api/v1/connect/complete', { token: f.token, secretText: 'must-rollback' })).status).toBe(500)
    })
    const [row] = await db!.select().from(connections); expect(row.id).toBe(old.id)
    expect(await decryptObject(row.value as any, key)).toMatchObject({ secret_text: 'old-secret' })
    expect((await db!.select().from(workspaceIntegrations))[0].connectionId).toBe(old.id)
    expect((await db!.select().from(connectSessions))[0]).toMatchObject({ status: 'FAILED', connectionId: null })
  })
  it('admits one concurrent credential completion and rejects bearer replay', async () => {
    await manager(); const f = await begin()
    const responses = await Promise.all(['first', 'second'].map(secretText => f.request('/api/v1/connect/complete', { token: f.token, secretText })))
    expect(responses.filter(response => response.status === 201)).toHaveLength(1)
    const [row] = await db!.select().from(connections); expect(await db!.select().from(connections)).toHaveLength(1)
    expect((await db!.select().from(connectSessions))[0]).toMatchObject({ status: 'COMPLETED', connectionId: row.id })
    const before = row.value
    expect((await f.request('/api/v1/connect/complete', { token: f.token, secretText: 'replayed' })).status).toBe(401)
    expect((await db!.select().from(connections))[0].value).toEqual(before)
  })
  it('binds OAuth completion using the exact browser session cookie', async () => {
    mode.oauth = true; await db!.update(workspaceIntegrations).set({ authMethodKey: 'oauth2' }); await manager(); const f = await begin()
    const html = await (await f.app.request(`/api/v1/connect/oauth-callback?state=${f.session.oauthState}&code=fixture-code`, { headers: { Cookie: f.cookie! } })).text(); expect(html).toContain("status: 'success'")
    const [row] = await db!.select().from(connections); expect(row.type).toBe('OAUTH2')
    expect((await db!.select().from(workspaceIntegrations))[0].connectionId).toBe(row.id); expect((await db!.select().from(mcpServerTools))[0].connectionId).toBe(row.id)
  })
  it('rolls back OAuth credentials and completion when binding fails', async () => {
    mode.oauth = true; await db!.update(workspaceIntegrations).set({ authMethodKey: 'oauth2' }); await manager(); const f = await begin()
    await rejectUpdates('workspace_integrations', async () => {
      const html = await (await f.app.request(`/api/v1/connect/oauth-callback?state=${f.session.oauthState}&code=fixture-code`, { headers: { Cookie: f.cookie! } })).text(); expect(html).toContain("status: 'error'")
    }); await assertUnbound()
  })
  it('rejects stale alias auth changes without saving credentials', async () => {
    await manager(); const f = await begin(); await db!.update(workspaceIntegrations).set({ authMethodKey: 'changed-auth' })
    expect((await f.request('/api/v1/connect/complete', { token: f.token, secretText: 'must-rollback' })).status).toBe(500); await assertUnbound()
  })
  it.each(['per_user', 'per_user_with_fallback'])('rejects a new fixed-session strategy change to %s without saving credentials', async connectionStrategy => {
    await manager(); const f = await begin()
    expect(f.session.workspaceIntegrationStrategy).toBe('fixed')
    await db!.update(workspaceIntegrations).set({ connectionStrategy: connectionStrategy as any })
    expect((await f.request('/api/v1/connect/complete', { token: f.token, secretText: 'stale-shared' })).status).toBe(500)
    await assertUnbound()
  })
  it('rejects a personal setup changed to a valid shared alias', async () => {
    await db!.update(workspaceIntegrations).set({ connectionStrategy: 'per_user' })
    const f = await begin({ scope: 'USER', endUserId: 'self-external', externalId: 'own-credential' })
    const shared = await addConnection({ scope: 'WORKSPACE', endUserId: null, externalId: 'current-shared' })
    await db!.update(workspaceIntegrations).set({ connectionStrategy: 'fixed', connectionId: shared.id })
    expect((await f.request('/api/v1/connect/complete', { token: f.token, secretText: 'stale-personal' })).status).toBe(500)
    expect((await db!.select().from(connections)).map(row => row.externalId)).toEqual(['current-shared'])
    expect((await db!.select().from(workspaceIntegrations))[0].connectionId).toBe(shared.id)
  })
  it('rejects a personal auth-method change and a deleted alias snapshot', async () => {
    await db!.update(workspaceIntegrations).set({ connectionStrategy: 'per_user' })
    const f = await begin({ scope: 'USER', endUserId: 'self-external', externalId: 'own-credential' })
    await db!.update(workspaceIntegrations).set({ authMethodKey: 'changed-auth' })
    expect((await f.request('/api/v1/connect/complete', { token: f.token, secretText: 'stale-auth' })).status).toBe(500)
    expect(await db!.select().from(connections)).toHaveLength(0)
    await db!.update(workspaceIntegrations).set({ authMethodKey: 'api_key' })
    const next = await begin({ scope: 'USER', endUserId: 'self-external', externalId: 'other-credential' })
    await db!.update(connectSessions).set({ workspaceIntegrationId: null }).where(eq(connectSessions.id, next.session.id))
    expect((await next.request('/api/v1/connect/complete', { token: next.token, secretText: 'removed-alias' })).status).toBe(500)
    expect(await db!.select().from(connections)).toHaveLength(0)
  })
  it.each([true, false])('preserves explicit shared fallback completion without rebinding it (snapshot=%s)', async snapshot => {
    const prior = await addConnection({ scope: 'WORKSPACE', endUserId: null, externalId: 'fallback-prior' })
    await db!.update(workspaceIntegrations).set({ connectionStrategy: 'per_user_with_fallback', connectionId: prior.id })
    await manager(); const f = await begin({ externalId: 'replacement-fallback' })
    expect(f.session.workspaceIntegrationStrategy).toBe('per_user_with_fallback')
    if (!snapshot) await db!.update(connectSessions).set({ workspaceIntegrationStrategy: null }).where(eq(connectSessions.id, f.session.id))
    expect((await f.request('/api/v1/connect/complete', { token: f.token, secretText: 'new-fallback' })).status).toBe(201)
    expect((await db!.select().from(workspaceIntegrations))[0]).toMatchObject({ connectionStrategy: 'per_user_with_fallback', connectionId: prior.id })
  })
  it.each(['fixed', 'per_user_with_fallback'])('preserves compatible legacy organization completion unbound (%s)', async connectionStrategy => {
    await db!.update(workspaceIntegrations).set({ connectionStrategy: connectionStrategy as any })
    await manager(); const f = await begin({ scope: 'ORGANIZATION', externalId: 'legacy-org-account' })
    await db!.update(connectSessions).set({ workspaceIntegrationStrategy: null }).where(eq(connectSessions.id, f.session.id))
    expect((await f.request('/api/v1/connect/complete', { token: f.token, secretText: 'org-credential' })).status).toBe(201)
    expect((await db!.select().from(workspaceIntegrations))[0].connectionId).toBeNull()
    expect((await db!.select().from(connections))[0].scope).toBe('ORGANIZATION')
  })
  it.each(['per_user', 'per_user_with_fallback'])('preserves compatible legacy personal completion (%s)', async connectionStrategy => {
    await db!.update(workspaceIntegrations).set({ connectionStrategy: connectionStrategy as any })
    const f = await begin({ scope: 'USER', endUserId: 'self-external', externalId: 'legacy-own-account' })
    await db!.update(connectSessions).set({ workspaceIntegrationStrategy: null }).where(eq(connectSessions.id, f.session.id))
    expect((await f.request('/api/v1/connect/complete', { token: f.token, secretText: 'legacy-personal' })).status).toBe(201)
    expect((await db!.select().from(connections))[0]).toMatchObject({ scope: 'USER', endUserId: ownId })
    expect((await db!.select().from(workspaceIntegrations))[0].connectionId).toBeNull()
  })
  it.each([{ orgId: 'other-org' }, { workspaceId: otherWorkspaceId }, { integrationName: 'wrong-app' }, { scope: 'USER', endUserId: ownId }, { scope: 'WORKSPACE', endUserId: ownId }])('rejects an invalid core alias snapshot before issuing a token: %j', async invalid => {
    await expect(createConnectSession(db!, { orgId, workspaceId, workspaceIntegrationId: aliasId, integrationName: 'fixture-app', authMethodKey: 'api_key', scope: 'WORKSPACE', connectionName: 'Fixture', externalId: 'snapshot', publicUrl: 'https://api.example.com', ...invalid })).rejects.toThrow()
    expect(await db!.select().from(connectSessions)).toHaveLength(0)
  })
  it.each(['retarget', 'disconnect'])('rejects fixed alias %s while its original reconnect is outstanding', async change => {
    const original = await addConnection({ scope: 'WORKSPACE', endUserId: null, externalId: 'original-fixed' })
    await db!.update(workspaceIntegrations).set({ connectionId: original.id }); await manager(); const f = await begin()
    expect(f.session.workspaceIntegrationConnectionId).toBe(original.id)
    const replacement = change === 'retarget' ? await addConnection({ scope: 'WORKSPACE', endUserId: null, externalId: 'replacement-fixed' }) : null
    await db!.update(workspaceIntegrations).set({ connectionId: replacement?.id ?? null })
    expect((await f.request('/api/v1/connect/complete', { token: f.token, secretText: 'stale-reconnect' })).status).toBe(500)
    expect((await db!.select().from(workspaceIntegrations))[0].connectionId).toBe(replacement?.id ?? null)
    expect(await decryptObject((await db!.select().from(connections)).find(row => row.id === original.id)!.value as any, key)).toMatchObject({ secret_text: 'old-secret' })
  })
  it.each(['service', 'api_key'])('preserves explicit unchanged fixed-alias replacement by a trusted %s', async kind => {
    const original = await addConnection({ scope: 'WORKSPACE', endUserId: null, externalId: 'original-fixed' })
    await db!.update(workspaceIntegrations).set({ connectionId: original.id })
    const f = fixture()
    if (kind === 'api_key') await db!.insert(apiKeys).values({ id: '88888888-8888-4888-8888-888888888888', orgId, name: 'Fixture key', keyHash: await hashApiKeyForStorage('wvz_connection_fixture'), permissions: { scope: 'workspace', workspaceIds: [workspaceId] } } as any)
    const headers = kind === 'service' ? { 'X-Service-Key': f.runtime.config.serviceKey!, 'X-Org-ID': orgId } : { Authorization: 'Bearer wvz_connection_fixture' }
    const tokenResponse = await f.request('/api/v1/connect/token', tokenBody({ externalId: 'trusted-replacement' }), 'POST', headers)
    expect(tokenResponse.status).toBe(200)
    const { token } = await tokenResponse.json() as any
    expect((await f.request('/api/v1/connect/init', { token })).status).toBe(200)
    expect((await f.request('/api/v1/connect/complete', { token, secretText: 'replacement-secret' })).status).toBe(201)
    const [alias] = await db!.select().from(workspaceIntegrations)
    expect(alias.connectionId).not.toBe(original.id)
    expect((await db!.select().from(connections)).find(row => row.id === alias.connectionId)?.externalId).toBe('trusted-replacement')
  })
  it('rolls back OAuth completion after a shared alias strategy changes', async () => {
    mode.oauth = true; await db!.update(workspaceIntegrations).set({ authMethodKey: 'oauth2' }); await manager(); const f = await begin()
    await db!.update(workspaceIntegrations).set({ connectionStrategy: 'per_user_with_fallback' })
    const html = await (await f.app.request(`/api/v1/connect/oauth-callback?state=${f.session.oauthState}&code=fixture-code`, { headers: { Cookie: f.cookie! } })).text()
    expect(html).toContain("status: 'error'")
    await assertUnbound()
  })
  it.each(['workspace', 'integration'])('rejects a personal setup after its alias %s changes', async change => {
    await db!.update(workspaceIntegrations).set({ connectionStrategy: 'per_user' })
    const f = await begin({ scope: 'USER', endUserId: 'self-external', externalId: 'own-credential' })
    await db!.update(workspaceIntegrations).set(change === 'workspace' ? { workspaceId: otherWorkspaceId } : { integrationName: 'changed-app' })
    expect((await f.request('/api/v1/connect/complete', { token: f.token, secretText: 'stale-alias' })).status).toBe(500)
    await assertUnbound()
  })
})


describe.skipIf(!db)('authenticated personal identities in disposable PostgreSQL', () => {
  const identity = { orgId, workspaceId, authUserId: userId }
  async function profile(endUserId: string) {
    await db!.insert(mcpConnectorProfiles).values({ provider: 'fixture', authUserId: userId, orgId, workspaceId, endUserId, mcpServerId: serverId, resource: 'https://api.example.com/mcp/weavz', metadata: {} })
  }
  it('reuses an exact owned connector profile and validates preferred identity ownership', async () => {
    await profile(ownId)
    expect((await findAuthenticatedWorkspaceEndUser(db!, identity))?.id).toBe(ownId)
    expect((await findAuthenticatedWorkspaceEndUser(db!, { ...identity, preferredEndUserId: ownId }))?.id).toBe(ownId)
    expect(await findAuthenticatedWorkspaceEndUser(db!, { ...identity, preferredEndUserId: otherId })).toBeUndefined()
    expect(await findAuthenticatedWorkspaceEndUser(db!, { ...identity, workspaceId: otherWorkspaceId })).toBeUndefined()
  })
  it('ignores a foreign-user profile, matching email and deceptive external-ID prefix', async () => {
    await profile(otherId)
    expect((await findAuthenticatedWorkspaceEndUser(db!, identity))?.id).toBe(ownId)
    await db!.delete(endUsers).where(eq(endUsers.id, ownId))
    expect(await findAuthenticatedWorkspaceEndUser(db!, identity)).toBeUndefined()
    expect((await db!.select().from(endUsers))[0]).toMatchObject({ email: 'same@example.com', externalId: `dashboard:${userId}`, authUserId: otherAuthUserId })
  })
  it('admits one distinct self identity at the final slot and denies the second', async () => {
    mode.endUserLimit = 3
    const runtime = fixture().runtime
    const results = await Promise.all(['new-auth-a', 'new-auth-b'].map(authUserId => ensureAuthenticatedWorkspaceEndUser(runtime, { ...identity, authUserId })))
    expect(results.filter(result => 'endUser' in result)).toHaveLength(1)
    expect(results.filter(result => 'quota' in result)).toHaveLength(1)
    expect(await db!.select().from(endUsers)).toHaveLength(3)
  })
  it('concurrent retries create one self identity and reuse it at the cap', async () => {
    mode.endUserLimit = 3
    const runtime = fixture().runtime, requested = { ...identity, authUserId: 'same-new-auth' }
    const results = await Promise.all(Array.from({ length: 6 }, () => ensureAuthenticatedWorkspaceEndUser(runtime, requested)))
    expect(results.every(result => 'endUser' in result)).toBe(true)
    const ids = results.map(result => 'endUser' in result ? result.endUser.id : null)
    expect(new Set(ids).size).toBe(1)
    expect(await db!.select().from(endUsers)).toHaveLength(3)
    expect(await ensureAuthenticatedWorkspaceEndUser(runtime, requested)).toMatchObject({ endUser: { id: ids[0], authUserId: requested.authUserId } })
  })
  it('shares final-slot admission with external customer identity creation', async () => {
    mode.endUserLimit = 3
    const runtime = fixture().runtime
    const results = await Promise.all([
      ensureAuthenticatedWorkspaceEndUser(runtime, { ...identity, authUserId: 'new-personal-auth' }),
      ensureExternalEndUser(runtime, { orgId, workspaceId, externalId: 'new-customer-external' }),
    ])
    expect(results.filter(result => 'endUser' in result)).toHaveLength(1)
    expect(results.filter(result => 'quota' in result)).toHaveLength(1)
    expect(await db!.select().from(endUsers)).toHaveLength(3)
  })
})
