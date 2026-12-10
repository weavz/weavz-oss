import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { eq, getTableColumns, getTableName, is, sql } from 'drizzle-orm'
import { PgTable } from 'drizzle-orm/pg-core'
import * as schema from '@weavz/core/db'
import { apiKeys, endUsers, mcpOAuthTokens, mcpServers, members, sessions, workspaces } from '@weavz/core/db'
import { hashApiKeyForStorage, type Auth } from '@weavz/core/auth'
import { createCfDb } from '../../../packages/core/src/db/client-cloudflare'
import { hashToken, validateMcpAuth } from '../../src/lib/mcp/protocol'
import { createMockRuntime, createTestApp } from '../helpers'

vi.mock('../../src/lib/billing/limit-warnings', () => ({ enqueueBillingQuotaResultWarning: vi.fn(), enqueueBillingLimitWarning: vi.fn() }))
const source = process.env.WEAVZ_COMPUTER_TEST_DATABASE_URL
const url = source ? new URL(source) : null
if (url && (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.pathname !== '/weavz_computer_fixture')) throw new Error('A disposable local weavz_computer_fixture database is required')
const namespace = `end_user_cap_${crypto.randomUUID().replaceAll('-', '')}`
const admin = url ? createCfDb(url.toString()) : null
if (url) url.searchParams.set('options', `-c search_path=${namespace}`)
const db = url ? createCfDb(url.toString()) : null
const orgId = '11111111-1111-4111-8111-111111111111'
const workspaceId = '22222222-2222-4222-8222-222222222222'
const serverId = '33333333-3333-4333-8333-333333333333'
const ownId = '44444444-4444-4444-8444-444444444444'
const foreignId = '55555555-5555-4555-8555-555555555555'
const customerId = '66666666-6666-4666-8666-666666666666'
const authUserId = 'random-auth-capability-user'
const apiKey = `wvz_${'d'.repeat(64)}`
const csrf = { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }
const tables = [...new Map(Object.values(schema).filter(value => is(value, PgTable)).map(table => [getTableName(table as any), table])).values()]
function ddl(table: any) {
  return `create table "${getTableName(table)}" (${Object.values(getTableColumns(table)).map((column: any) => {
    const type = column.enumValues ? 'text' : column.baseColumn?.enumValues ? 'text[]' : column.getSQLType()
    const fallback = column.name === 'id' ? `${type === 'uuid' ? ' default gen_random_uuid()' : ''} primary key`
      : ['created_at', 'updated_at', 'last_used_at'].includes(column.name) ? ' default now()' : type === 'boolean' ? ' default false' : type === 'integer' ? ' default 0' : ''
    return `"${column.name}" ${type}${fallback}`
  }).join(', ')})`
}
const auth = { api: { getSession: async () => ({ session: { id: 'capability-session' }, user: { id: authUserId } }) } } as unknown as Auth
function fixture(method: 'session' | 'api' | 'service' = 'session') {
  const runtime = createMockRuntime(); runtime.db = db!
  const credentials: Record<string, string> = method === 'api' ? { Authorization: `Bearer ${apiKey}` }
    : method === 'service' ? { 'X-Service-Key': runtime.config.serviceKey!, 'X-Org-ID': orgId } : {}
  return { runtime, app: createTestApp(runtime, method === 'session' ? { auth } : {}), headers: { ...(method === 'session' ? csrf : { 'Content-Type': 'application/json' }), ...credentials } }
}
async function role(value: string) { await db!.update(members).set({ role: value }).where(eq(members.userId, authUserId)) }
async function tokenRequests(targetId: string, externalId: string, method: 'session' | 'api' | 'service' = 'session') {
  const f = fixture(method), responses: Response[] = []
  for (const [path, body] of [
    [`/api/v1/end-users/${targetId}/connect-token`, {}],
    [`/api/v1/mcp/servers/${serverId}/oauth-tokens`, { endUserId: externalId, scopes: ['mcp:tools'] }],
    [`/api/v1/mcp/servers/${serverId}/access-tokens`, { endUserId: externalId, scopes: ['mcp:tools'] }],
  ] as const) responses.push(await f.app.request(path, { method: 'POST', headers: f.headers, body: JSON.stringify(body) }))
  return responses
}
beforeAll(async () => {
  if (!db || !admin) return
  await admin.execute(sql.raw(`create schema "${namespace}"`))
  for (const table of tables) await db.execute(sql.raw(ddl(table)))
})
beforeEach(async () => {
  if (!db) return
  await db.execute(sql.raw(`truncate ${tables.map(table => `"${getTableName(table)}"`).join(',')}`))
  await db.insert(workspaces).values({ id: workspaceId, orgId, name: 'Capability fixture', slug: 'capability-fixture' })
  await db.insert(members).values({ id: 'capability-member', organizationId: orgId, userId: authUserId, role: 'owner' })
  await db.insert(sessions).values({ id: 'capability-session', userId: authUserId, activeOrganizationId: orgId, token: 'synthetic-session', expiresAt: new Date(Date.now() + 120_000) })
  await db.insert(endUsers).values([
    { id: ownId, orgId, workspaceId, externalId: 'own-person', authUserId },
    { id: foreignId, orgId, workspaceId, externalId: 'foreign-person', authUserId: 'another-random-auth-user' },
    { id: customerId, orgId, workspaceId, externalId: 'unlinked-customer' },
  ])
  await db.insert(mcpServers).values({ id: serverId, orgId, workspaceId, name: 'Capability fixture', mode: 'TOOLS', authMode: 'oauth_and_bearer', settings: {} })
  await db.insert(apiKeys).values({ orgId, name: 'Delegated fixture', keyHash: await hashApiKeyForStorage(apiKey), keyPrefix: 'wvz_fixture', permissions: { scope: 'workspace', workspaceIds: [workspaceId] } })
})
afterAll(async () => {
  await db?.$client.end()
  if (admin) { await admin.execute(sql.raw(`drop schema if exists "${namespace}" cascade`)); await admin.$client.end() }
})

describe.skipIf(!db)('end-user capability ownership at actual HTTP and PostgreSQL boundaries', () => {
  it.each(['owner', 'admin', 'member'])('blocks %s from issuing portal/MCP access as another auth-linked person', async current => {
    await role(current)
    expect((await tokenRequests(foreignId, 'foreign-person')).map(response => response.status)).toEqual([403, 403, 403])
    expect(await db!.select().from(mcpOAuthTokens)).toHaveLength(0)
    expect((await db!.select().from(endUsers).where(eq(endUsers.id, foreignId)))[0].connectTokenHash).toBeNull()
    const f = fixture()
    const invite = await f.app.request(`/api/v1/end-users/${foreignId}/invite`, { method: 'POST', headers: f.headers, body: JSON.stringify({ email: 'synthetic-recipient@example.test' }) })
    expect(invite.status).toBe(403)
  })
  it('preserves own personal capability minting for a member', async () => {
    await role('member')
    const responses = await tokenRequests(ownId, 'own-person')
    expect(responses.map(response => response.status)).toEqual([200, 201, 201])
    for (const response of responses.slice(1)) {
      const body = await response.json() as any
      expect((await validateMcpAuth(db!, serverId, body.accessToken))?.endUserId).toBe(ownId)
    }
  })
  it.each(['owner', 'member, admin'])('preserves explicit unlinked-customer delegation for a fresh %s', async current => {
    await role(current)
    expect((await tokenRequests(customerId, 'unlinked-customer')).map(response => response.status)).toEqual([200, 201, 201])
    await role('member')
    expect((await tokenRequests(customerId, 'unlinked-customer')).map(response => response.status)).toEqual([403, 403, 403])
  })
  it.each(['api', 'service'] as const)('preserves %s trusted-backend delegation to auth-linked users', async method => {
    const responses = await tokenRequests(foreignId, 'foreign-person', method)
    expect(responses.map(response => response.status)).toEqual([200, 201, 201])
    for (const response of responses.slice(1)) expect((await validateMcpAuth(db!, serverId, (await response.json() as any).accessToken))?.endUserId).toBe(foreignId)
  })
  it('requires fresh manager authority for end-user management while preserving backend provisioning', async () => {
    const f = fixture()
    await role('member')
    const request = (path: string, method: string, body?: unknown) => f.app.request(path, { method, headers: f.headers, ...(body ? { body: JSON.stringify(body) } : {}) })
    expect((await request('/api/v1/end-users', 'POST', { workspaceId, externalId: 'manufactured-invitation' })).status).toBe(403)
    expect((await request(`/api/v1/end-users/${ownId}`, 'PATCH', { metadata: { source: 'api' } })).status).toBe(403)
    expect((await request(`/api/v1/end-users/${ownId}`, 'DELETE')).status).toBe(403)
    await role('member, admin')
    expect((await request('/api/v1/end-users', 'POST', { workspaceId, externalId: 'authorized-invitation' })).status).toBe(201)
    expect((await request(`/api/v1/end-users/${customerId}`, 'PATCH', { displayName: 'Managed customer' })).status).toBe(200)
    expect((await request(`/api/v1/end-users/${customerId}`, 'DELETE')).status).toBe(200)
    for (const method of ['api', 'service'] as const) {
      const backend = fixture(method)
      expect((await backend.app.request('/api/v1/end-users', { method: 'POST', headers: backend.headers, body: JSON.stringify({ workspaceId, externalId: `backend-${method}` }) })).status).toBe(201)
    }
  })
  it('requires same-origin session intent for owned capabilities and manager writes', async () => {
    const f = fixture()
    for (const headers of [{ 'Content-Type': 'application/json' }, { ...f.headers, Origin: 'https://foreign.example' }]) {
      expect((await f.app.request(`/api/v1/end-users/${ownId}/connect-token`, { method: 'POST', headers, body: '{}' })).status).toBe(403)
      expect((await f.app.request('/api/v1/end-users', { method: 'POST', headers, body: JSON.stringify({ workspaceId, externalId: 'csrf-attempt' }) })).status).toBe(403)
    }
    expect((await f.app.request(`/api/v1/end-users/${ownId}/connect-token`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: f.runtime.config.publicUrl }, body: '{}' })).status).toBe(200)
  })
  it('uses the current membership rather than a cached session role', async () => {
    const f = fixture()
    const request = () => f.app.request('/api/v1/end-users', { method: 'POST', headers: f.headers, body: JSON.stringify({ workspaceId, externalId: 'fresh-role-probe' }) })
    await role('member')
    expect((await request()).status).toBe(403)
    await role('member, admin')
    expect((await request()).status).toBe(201)
    await db!.delete(members).where(eq(members.userId, authUserId))
    expect((await tokenRequests(ownId, 'own-person')).map(response => response.status)).toEqual([403, 403, 403])
  })
  it.each(['deleted', 'expired', 'different-user'])('rejects a %s database session despite a cached authenticated cookie', async condition => {
    if (condition === 'deleted') await db!.delete(sessions).where(eq(sessions.id, 'capability-session'))
    if (condition === 'expired') await db!.update(sessions).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(sessions.id, 'capability-session'))
    if (condition === 'different-user') await db!.update(sessions).set({ userId: 'different-auth-user' }).where(eq(sessions.id, 'capability-session'))
    expect((await tokenRequests(ownId, 'own-person')).map(response => response.status)).toEqual([401, 401, 401])
    expect(await db!.select().from(mcpOAuthTokens)).toHaveLength(0)
    expect((await db!.select().from(endUsers).where(eq(endUsers.id, ownId)))[0].connectTokenHash).toBeNull()
  })
  it.each(['create', 'retarget', 'regenerate'])('rejects a foreign-person static MCP capability through %s', async operation => {
    const f = fixture()
    let path = '/api/v1/mcp/servers', method = 'POST', body: unknown = { name: 'Foreign-person attempt', workspaceId, endUserId: 'foreign-person', authMode: 'bearer' }
    if (operation === 'retarget') { path += `/${serverId}`; method = 'PATCH'; body = { endUserId: 'foreign-person', authMode: 'bearer' } }
    if (operation === 'regenerate') { await db!.update(mcpServers).set({ endUserId: foreignId }).where(eq(mcpServers.id, serverId)); path += `/${serverId}/regenerate-token`; body = {} }
    expect((await f.app.request(path, { method, headers: f.headers, body: JSON.stringify(body) })).status).toBe(403)
  })
  it('does not take over a foreign-person static server by retargeting it to the caller', async () => {
    const prior = 'mcp_synthetic_foreign_static'
    await db!.update(mcpServers).set({ endUserId: foreignId, bearerTokenHash: await hashToken(prior) }).where(eq(mcpServers.id, serverId))
    const f = fixture()
    const response = await f.app.request(`/api/v1/mcp/servers/${serverId}`, { method: 'PATCH', headers: f.headers, body: JSON.stringify({ endUserId: 'own-person' }) })
    expect(response.status).toBe(403)
    expect((await validateMcpAuth(db!, serverId, prior))?.endUserId).toBe(foreignId)
  })
  it('replaces a prior static token when a manager deliberately changes an unlinked server to their own identity', async () => {
    const prior = 'mcp_synthetic_customer_static'
    await db!.update(mcpServers).set({ endUserId: customerId, bearerTokenHash: await hashToken(prior) }).where(eq(mcpServers.id, serverId))
    const f = fixture()
    const response = await f.app.request(`/api/v1/mcp/servers/${serverId}`, { method: 'PATCH', headers: f.headers, body: JSON.stringify({ endUserId: 'own-person' }) })
    expect(response.status).toBe(200)
    expect(await validateMcpAuth(db!, serverId, prior)).toBeNull()
    expect((await validateMcpAuth(db!, serverId, (await response.json() as any).bearerToken))?.endUserId).toBe(ownId)
  })
})
