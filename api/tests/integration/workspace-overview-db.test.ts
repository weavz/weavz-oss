import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { Hono } from 'hono'
import { eq, getTableColumns, getTableName, sql } from 'drizzle-orm'
import { apiKeys, connections, inputPartials, members, mcpOAuthTokens, mcpServers, sessions, triggerSources, workspaceIntegrations, workspaces } from '@weavz/core/db'
import { hashApiKeyForStorage, type Auth } from '@weavz/core/auth'
import { createCfDb } from '../../../packages/core/src/db/client-cloudflare'
import { createMockRuntime, createTestApp } from '../helpers'
import adminRoute from '../../src/routes/admin'
import type { AppBindings } from '../../src/routes/_helpers'

// Explicit opt-in, disposable LOCAL PostgreSQL only. Never use a hosted/dev DB.
const url = process.env.WEAVZ_OVERVIEW_TEST_DATABASE_URL ? new URL(process.env.WEAVZ_OVERVIEW_TEST_DATABASE_URL) : null
if (url && (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.pathname !== '/weavz_overview_fixture')) throw new Error('Requires local weavz_overview_fixture database')
const namespace = `overview_fixture_${crypto.randomUUID().replaceAll('-', '')}`
const admin = url ? createCfDb(url.toString()) : null
if (url) url.searchParams.set('options', `-c search_path=${namespace}`)
const db = url ? createCfDb(url.toString()) : null
const orgId = '11111111-1111-4111-8111-111111111111', foreignOrgId = '22222222-2222-4222-8222-222222222222'
const workspaceId = '33333333-3333-4333-8333-333333333333', secondWorkspaceId = '44444444-4444-4444-8444-444444444444', foreignWorkspaceId = '55555555-5555-4555-8555-555555555555'
const userId = 'random-auth-user-text'
const path = '/api/v1/organizations/workspace-overview'
const tables = [apiKeys, connections, inputPartials, members, mcpOAuthTokens, mcpServers, sessions, triggerSources, workspaceIntegrations, workspaces]
const zero = { connections: 0, integrations: 0, needsConnection: 0, mcpServers: 0, triggers: 0, partials: 0 }
function ddl(table: any) {
  return `create table "${getTableName(table)}" (${Object.values(getTableColumns(table)).map((column: any) => {
    const type = column.enumValues ? 'text' : column.getSQLType()
    const fallback = column.name === 'id' && type === 'uuid' ? ' default gen_random_uuid()' : ['created_at', 'updated_at'].includes(column.name) ? ' default now()' : ''
    return `"${column.name}" ${type}${fallback}`
  }).join(', ')})`
}
beforeAll(async () => { if (!db || !admin) return; await admin.execute(sql.raw(`create schema "${namespace}"`)); for (const table of tables) await db.execute(sql.raw(ddl(table))) })
afterAll(async () => { await db?.$client.end(); if (admin) { await admin.execute(sql.raw(`drop schema if exists "${namespace}" cascade`)); await admin.$client.end() } })
beforeEach(async () => {
  if (!db) return
  await db.execute(sql.raw(`truncate ${tables.map(table => `"${getTableName(table)}"`).join(',')}`))
  await db.insert(sessions).values({ id: 'session-fixture', userId, activeOrganizationId: orgId, token: 'fixture-only-cookie', expiresAt: new Date(Date.now() + 60_000) })
  await db.insert(members).values({ id: 'member-fixture', organizationId: orgId, userId, role: 'member' })
  await db.insert(workspaces).values([{ id: workspaceId, orgId, name: 'Workspace A', slug: 'workspace-a' }, { id: secondWorkspaceId, orgId, name: 'Workspace B', slug: 'workspace-b' }, { id: foreignWorkspaceId, orgId: foreignOrgId, name: 'Private foreign workspace', slug: 'foreign-workspace' }])
})
function fixture() {
  const runtime = createMockRuntime(); runtime.db = db!
  const auth = { api: { getSession: async ({ headers }: { headers: Headers }) => headers.get('Cookie') === 'session=fixture' ? { session: { id: 'session-fixture', activeOrganizationId: foreignOrgId }, user: { id: userId } } : null } } as unknown as Auth
  const app = new Hono<AppBindings>()
  app.use('*', async (c, next) => { c.set('runtime', runtime); c.set('auth', auth); await next() }); app.route('/', adminRoute)
  const request = (headers: Record<string, string> = {}, suffix = '') => app.request(`${path}${suffix}`, { headers: { Cookie: 'session=fixture', ...headers } })
  return { request, runtime, auth }
}
async function connection(overrides: Record<string, unknown> = {}) {
  const [row] = await db!.insert(connections).values({ orgId, workspaceId, integrationName: 'fixture-app', authMethodKey: 'api_key', scope: 'WORKSPACE', externalId: crypto.randomUUID(), displayName: 'Private credential name', type: 'SECRET_TEXT', status: 'ACTIVE', suspended: false, value: { secret_text: 'fixture-secret-must-never-leak' }, ...overrides } as any).returning()
  return row
}
async function alias(overrides: Record<string, unknown> = {}) {
  return db!.insert(workspaceIntegrations).values({ workspaceId, integrationName: 'fixture-app', alias: `app_${crypto.randomUUID().replaceAll('-', '')}`, authMethodKey: 'api_key', connectionStrategy: 'fixed', ...overrides } as any)
}
async function body() { const response = await fixture().request(); expect(response.status).toBe(200); return await response.json() as { summaries: Record<string, typeof zero> } }
async function observedRequest() {
  const queries: string[] = [], pool = db!.$client, original = pool.query
  pool.query = function(...args: any[]) { queries.push(typeof args[0] === 'string' ? args[0] : args[0]?.text || ''); return (original as any).apply(this, args) } as any
  try { return { response: await fixture().request(), queries } } finally { pool.query = original }
}

describe.skipIf(!db)('session-only workspace overview in disposable PostgreSQL', () => {
  it('returns every own workspace with numeric zeros, not a foreign workspace or cookie-cached org', async () => {
    expect(await body()).toEqual({ summaries: { [workspaceId]: zero, [secondWorkspaceId]: zero } })
  })
  it('is reachable through the existing complete API app without new route wiring', async () => {
    const f = fixture(), app = createTestApp(f.runtime, { auth: f.auth })
    const response = await app.request(path, { headers: { Cookie: 'session=fixture' } })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ summaries: { [workspaceId]: zero, [secondWorkspaceId]: zero } })
  })
  it('returns no foreign rows when the active organization has no workspaces', async () => {
    await db!.delete(workspaces).where(eq(workspaces.orgId, orgId))
    expect(await body()).toEqual({ summaries: {} })
  })
  it('counts actual scoped resources, excludes suspended list rows, and never serializes private data', async () => {
    const active = await connection(), legacyUser = await connection({ scope: 'USER', endUserId: '66666666-6666-4666-8666-666666666666' }), legacyOrg = await connection({ scope: 'ORGANIZATION', workspaceId: null })
    await connection({ status: 'EXPIRED' }); await connection({ suspendedAt: new Date() })
    await connection({ orgId: foreignOrgId }); await connection({ workspaceId: foreignWorkspaceId })
    await alias({ connectionId: active.id }); await alias({ connectionId: legacyUser.id }); await alias({ connectionId: legacyOrg.id })
    await alias({ connectionStrategy: 'per_user_with_fallback' }); await alias({ connectionStrategy: 'per_user' })
    await db!.insert(mcpServers).values([
      { orgId, workspaceId, name: 'Own server', mode: 'CODE' }, { orgId, workspaceId, name: 'Own tools server', mode: 'TOOLS' },
      { orgId, workspaceId, name: 'Suspended server', mode: 'CODE', suspendedAt: new Date() }, { orgId: foreignOrgId, workspaceId, name: 'Foreign server', mode: 'CODE' },
      { orgId, workspaceId: foreignWorkspaceId, name: 'Wrong workspace server', mode: 'CODE' }, { orgId, workspaceId: null, name: 'Org server', mode: 'CODE' },
    ])
    await db!.insert(triggerSources).values([
      { orgId, triggerType: 'WEBHOOK', integrationName: 'fixture-app', triggerName: 'one', connectionResolve: { workspaceId } },
      { orgId, triggerType: 'POLLING', integrationName: 'fixture-app', triggerName: 'two', connectionResolve: { orgId, workspaceId } },
      { orgId: foreignOrgId, triggerType: 'WEBHOOK', integrationName: 'fixture-app', triggerName: 'foreign', connectionResolve: { workspaceId } },
      { orgId, triggerType: 'WEBHOOK', integrationName: 'fixture-app', triggerName: 'wrong-workspace', connectionResolve: { workspaceId: foreignWorkspaceId } },
      { orgId, triggerType: 'WEBHOOK', integrationName: 'fixture-app', triggerName: 'malformed', connectionResolve: { workspaceId: 'not-a-uuid' } },
      { orgId, triggerType: 'WEBHOOK', integrationName: 'fixture-app', triggerName: 'unscoped', connectionResolve: {} },
    ])
    await db!.insert(inputPartials).values([
      { orgId, workspaceId, integrationName: 'fixture-app', name: 'One', values: { private: 'preset-secret-must-never-leak' } },
      { orgId, workspaceId, integrationName: 'fixture-app', name: 'Two', values: {} },
      { orgId: foreignOrgId, workspaceId, integrationName: 'fixture-app', name: 'Foreign', values: {} },
      { orgId, workspaceId: foreignWorkspaceId, integrationName: 'fixture-app', name: 'Other workspace', values: {} },
    ])
    const response = await fixture().request(), text = await response.text()
    expect(response.status).toBe(200); expect(text).not.toMatch(/fixture-secret|preset-secret|Private credential|Foreign server|bearerToken|externalId|values/)
    expect(JSON.parse(text)).toEqual({ summaries: { [workspaceId]: { connections: 3, integrations: 5, needsConnection: 2, mcpServers: 2, triggers: 2, partials: 2 }, [secondWorkspaceId]: zero } })
  })
  it.each([
    { status: 'ERROR' }, { suspendedAt: new Date() }, { suspended: true }, { orgId: foreignOrgId },
    { workspaceId: foreignWorkspaceId }, { workspaceId: secondWorkspaceId }, { integrationName: 'wrong-app' }, { authMethodKey: 'oauth2' },
    { scope: 'USER', endUserId: '66666666-6666-4666-8666-666666666666' },
    { scope: 'WORKSPACE', endUserId: '66666666-6666-4666-8666-666666666666' },
    { scope: 'ORGANIZATION', workspaceId }, { scope: 'WORKSPACE', workspaceId: null },
  ])('marks an unusable bound credential %j as needing attention', async overrides => {
    const bound = await connection(overrides); await alias({ connectionId: bound.id })
    expect((await body()).summaries[workspaceId]).toMatchObject({ integrations: 1, needsConnection: 1 })
  })
  it.each([
    { scope: 'ORGANIZATION', workspaceId: null }, { scope: 'WORKSPACE' },
  ])('recognizes valid shared bindings including legacy global organization credentials %j', async overrides => {
    const bound = await connection(overrides); await alias({ connectionId: bound.id })
    expect((await body()).summaries[workspaceId]).toMatchObject({ integrations: 1, needsConnection: 0 })
  })
  it('recognizes canonical built-in NONE auth without inventing credential requirements', async () => {
    for (const integrationName of ['storage', 'kv-store', 'advanced-code', 'http']) {
      await alias({ integrationName, authMethodKey: null, connectionId: null })
    }
    expect((await body()).summaries[workspaceId]).toEqual({ ...zero, integrations: 4, needsConnection: 0 })
  })
  it('does not infer no-auth from caller-selected none for unknown or externally authenticated apps', async () => {
    await alias({ integrationName: 'gmail', authMethodKey: 'none' })
    await alias({ integrationName: 'unknown-fixture-app', authMethodKey: 'none' })
    expect((await body()).summaries[workspaceId]).toEqual({ ...zero, integrations: 2, needsConnection: 2 })
  })
  it('counts missing and dangling fixed/fallback references but never requires a fixed per-user binding', async () => {
    await alias(); await alias({ connectionStrategy: 'per_user_with_fallback' }); await alias({ connectionId: crypto.randomUUID() }); await alias({ connectionStrategy: 'per_user' })
    expect((await body()).summaries[workspaceId]).toEqual({ ...zero, integrations: 4, needsConnection: 3 })
  })
  it('returns more than50 workspaces and resources beyond the old first-page limits with constant SQL queries', async () => {
    const small = await observedRequest(); expect(small.response.status).toBe(200)
    const extra = Array.from({ length: 60 }, (_, index) => ({ id: `00000000-0000-4000-8000-${(index + 1).toString(16).padStart(12, '0')}`, orgId, name: `Workspace ${index}`, slug: `workspace-${index}` }))
    await db!.insert(workspaces).values(extra)
    await db!.insert(connections).values(Array.from({ length: 65 }, () => ({ orgId, workspaceId: extra[59].id, integrationName: 'fixture-app', externalId: crypto.randomUUID(), displayName: 'Fixture', type: 'SECRET_TEXT' as const, status: 'ACTIVE' as const, value: {} })))
    const large = await observedRequest(), result = await large.response.json() as any
    expect(large.response.status).toBe(200); expect(Object.keys(result.summaries)).toHaveLength(62)
    expect(result.summaries[extra[59].id]).toEqual({ ...zero, connections: 65 })
    expect(small.queries).toHaveLength(2); expect(large.queries).toHaveLength(2)
    const aggregates = large.queries.filter(query => query.includes('workspace_scope'))
    expect(aggregates).toHaveLength(1)
    expect(aggregates[0]).not.toMatch(/\b(?:c|bound|p|t)\.(?:value|values|callback_headers|bearer_token_hash)\b/)
  })
  it('ignores caller org/workspace/pagination selectors and follows the authoritative active organization', async () => {
    const f = fixture(), response = await f.request({}, `?orgId=${foreignOrgId}&workspaceId=${foreignWorkspaceId}&limit=1`)
    expect((await response.json() as any).summaries).toEqual({ [workspaceId]: zero, [secondWorkspaceId]: zero })
    await db!.insert(members).values({ id: 'foreign-member-fixture', organizationId: foreignOrgId, userId, role: 'member' })
    await db!.update(sessions).set({ activeOrganizationId: foreignOrgId })
    expect((await body()).summaries).toEqual({ [foreignWorkspaceId]: zero })
  })
  it.each([{ expiresAt: new Date(0) }, { userId: 'different-auth-user' }])('rejects expired or misbound sessions %j', async changes => {
    await db!.update(sessions).set(changes)
    const observed = await observedRequest(); expect(observed.response.status).toBe(401); expect(observed.queries.filter(query => query.includes('workspace_scope'))).toHaveLength(0)
  })
  it('rejects a removed organization member before aggregation', async () => {
    await db!.delete(members)
    const observed = await observedRequest(); expect(observed.response.status).toBe(403); expect(observed.queries.filter(query => query.includes('workspace_scope'))).toHaveLength(0)
  })
  it('rejects service and customer API keys even with a valid dashboard cookie', async () => {
    await db!.insert(apiKeys).values({ orgId, name: 'Fixture key', keyHash: await hashApiKeyForStorage('wvz_overview_fixture'), permissions: { scope: 'org' } } as any)
    const f = fixture()
    for (const headers of [{ 'X-Service-Key': f.runtime.config.serviceKey!, 'X-Org-ID': orgId }, { Authorization: 'Bearer wvz_overview_fixture' }]) {
      const response = await f.request(headers); expect(response.status).toBe(403); expect(await response.json()).toMatchObject({ code: 'SESSION_REQUIRED' })
    }
  })
  it('rejects a valid static MCP bearer, OAuth bearer and anonymous requests', async () => {
    const token = 'mcp_overview_fixture', [server] = await db!.insert(mcpServers).values({ orgId, workspaceId, name: 'MCP fixture', mode: 'CODE', authMode: 'bearer', bearerTokenHash: await hashApiKeyForStorage(token) }).returning()
    const oauth = 'mcpo_overview_fixture'
    await db!.insert(mcpOAuthTokens).values({ orgId, workspaceId, mcpServerId: server.id, tokenHash: await hashApiKeyForStorage(oauth), scopes: ['mcp:tools'], expiresAt: new Date(Date.now() + 60_000) } as any)
    const f = fixture()
    expect((await f.request({ Cookie: '', Authorization: `Bearer ${token}` })).status).toBe(403)
    expect((await f.request({ Cookie: '', Authorization: `Bearer ${oauth}` })).status).toBe(401)
    expect((await f.request({ Cookie: '' })).status).toBe(401)
  })
})
