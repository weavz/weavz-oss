import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { Hono } from 'hono'
import { eq, getTableColumns, getTableName, sql } from 'drizzle-orm'
import { activityLog, apiKeys, connections, connectSessions, endUsers, members, mcpConnectorProfiles, mcpServers, mcpServerTools, organizations, sessions, workspaceIntegrations, workspaces } from '@weavz/core/db'
import { hashApiKeyForStorage, type Auth } from '@weavz/core/auth'
import { createCfDb } from '../../../packages/core/src/db/client-cloudflare'
import { createMockRuntime } from '../helpers'
import personalRoute from '../../src/routes/personal'
import workspaceRoute from '../../src/routes/workspaces'
import activityRoute from '../../src/routes/activity'
import type { AppBindings } from '../../src/routes/_helpers'

vi.mock('@weavz/core/integrations', () => {
  const auth = (name: string) => name === 'storage' ? { key: 'none', type: 'NONE' } : { key: 'api_key', type: 'SECRET_TEXT' }
  const options = (name: string) => name === 'multi-auth-fixture' ? [auth(name), { key: 'alternate', type: 'SECRET_TEXT' }] : name === 'mixed-auth-fixture' ? [{ key: 'none', type: 'NONE' }, auth(name)] : [auth(name)]
  return {
    getIntegrationMetadata: vi.fn(async (name: string) => name === 'missing-app' ? null : { name, displayName: `Fixture ${name}`, auth: auth(name), authOptions: options(name), actions: { send_message: {} } }),
    getIntegrationAuthOptions: vi.fn(async (name: string) => options(name)),
    getIntegrationAuthConfig: vi.fn(async (name: string, key?: string) => options(name).find(option => !key || option.key === key)),
    getIntegrationRetirement: vi.fn((name: string) => name === 'retired-app' ? { reason: 'Fixture retired app' } : null),
  }
})
vi.mock('@weavz/core/billing', async original => ({ ...await original<any>(), checkResourceQuota: vi.fn(async () => ({ allowed: true, current: 0, limit: Infinity, plan: 'free' })) }))
vi.mock('@weavz/core/observability', async original => ({ ...await original<any>(), logActivity: vi.fn(async () => {}) }))
vi.mock('../../src/lib/billing/limit-warnings', () => ({ enqueueBillingQuotaResultWarning: vi.fn() }))

// These tests never use a hosted/dev tenant database. A disposable LOCAL fixture
// and an explicit opt-in are required. Provider metadata is fixture-only.
const url = process.env.WEAVZ_PERSONAL_TEST_DATABASE_URL ? new URL(process.env.WEAVZ_PERSONAL_TEST_DATABASE_URL) : null
if (url && (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.pathname !== '/weavz_personal_fixture')) throw new Error('Requires local weavz_personal_fixture database')
const namespace = `personal_fixture_${crypto.randomUUID().replaceAll('-', '')}`
const admin = url ? createCfDb(url.toString()) : null
if (url) url.searchParams.set('options', `-c search_path=${namespace}`)
const db = url ? createCfDb(url.toString()) : null
const orgId = '11111111-1111-4111-8111-111111111111', otherOrgId = '22222222-2222-4222-8222-222222222222'
const workspaceId = '33333333-3333-4333-8333-333333333333', otherWorkspaceId = '44444444-4444-4444-8444-444444444444'
const personalAliasId = '55555555-5555-4555-8555-555555555555', teamAliasId = '66666666-6666-4666-8666-666666666666'
const ownId = '77777777-7777-4777-8777-777777777777', otherId = '88888888-8888-4888-8888-888888888888'
const ownConnectionId = '99999999-9999-4999-8999-999999999999', foreignConnectionId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const teamConnectionId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const userId = 'auth-user-random-text', otherUserId = 'another-auth-user'
const tables = [activityLog, apiKeys, connections, connectSessions, endUsers, members, mcpConnectorProfiles, mcpServers, mcpServerTools, organizations, sessions, workspaceIntegrations, workspaces]
function ddl(table: any) {
  return `create table "${getTableName(table)}" (${Object.values(getTableColumns(table)).map((column: any) => {
    const type = column.enumValues ? 'text' : column.getSQLType()
    const fallback = column.name === 'id' && type === 'uuid' ? ' default gen_random_uuid()' : ['created_at', 'updated_at'].includes(column.name) ? ' default now()' : ''
    return `"${column.name}" ${type}${fallback}`
  }).join(', ')})`
}
beforeAll(async () => {
  if (!db || !admin) return
  await admin.execute(sql.raw(`create schema "${namespace}"`))
  for (const table of tables) await db.execute(sql.raw(ddl(table)))
  await db.execute(sql.raw('create unique index workspace_alias_fixture on workspace_integrations(workspace_id,alias)'))
  await db.execute(sql.raw('create unique index owned_identity_fixture on end_users(org_id,workspace_id,auth_user_id)'))
  await db.execute(sql.raw('create unique index external_identity_fixture on end_users(org_id,workspace_id,external_id)'))
  await db.execute(sql.raw('create unique index tool_alias_fixture on mcp_server_tools(mcp_server_id,integration_alias,action_name)'))
})
afterAll(async () => { await db?.$client.end(); if (admin) { await admin.execute(sql.raw(`drop schema if exists "${namespace}" cascade`)); await admin.$client.end() } })
async function clear() { await db!.execute(sql.raw(`truncate ${tables.map(table => `"${getTableName(table)}"`).join(',')}`)) }
async function addSession(activeOrganizationId: string | null = orgId, overrides: Record<string, unknown> = {}) {
  await db!.insert(sessions).values({ id: 'session-fixture', userId, activeOrganizationId, token: 'fixture-cookie', expiresAt: new Date(Date.now() + 60_000), ...overrides } as any)
}
beforeEach(async () => {
  vi.clearAllMocks(); if (!db) return
  await clear(); await addSession()
  await db.insert(organizations).values([{ id: orgId, name: 'Fixture org', slug: 'fixture' }, { id: otherOrgId, name: 'Other org', slug: 'other' }])
  await db.insert(members).values({ id: 'fixture-member', userId, organizationId: orgId, role: 'member' })
  await db.insert(workspaces).values([{ id: workspaceId, orgId, name: 'Fixture workspace', slug: 'fixture' }, { id: otherWorkspaceId, orgId: otherOrgId, name: 'Other workspace', slug: 'other' }])
  await db.insert(endUsers).values([{ id: ownId, orgId, workspaceId, authUserId: userId, externalId: 'self-external' }, { id: otherId, orgId, workspaceId, authUserId: otherUserId, externalId: 'foreign-external' }])
  await db.insert(workspaceIntegrations).values([
    { id: personalAliasId, workspaceId, integrationName: 'fixture-app', alias: 'personal_app', displayName: 'Personal app', authMethodKey: 'api_key', connectionStrategy: 'per_user', settings: {}, enabledActions: ['send_message'], sortOrder: 0 },
    { id: teamAliasId, workspaceId, integrationName: 'team-app', alias: 'team_app', displayName: 'Team app', authMethodKey: 'api_key', connectionStrategy: 'fixed', connectionId: teamConnectionId, settings: {}, sortOrder: 1 },
  ])
  await db.insert(connections).values([
    { id: ownConnectionId, orgId, workspaceId, endUserId: ownId, scope: 'USER', externalId: `eu:${ownId}:wi:${personalAliasId}`, displayName: 'My connected account', integrationName: 'fixture-app', authMethodKey: 'api_key', type: 'SECRET_TEXT', status: 'ACTIVE', value: { secret_text: 'own-secret-must-not-leak' } },
    { id: foreignConnectionId, orgId, workspaceId, endUserId: otherId, scope: 'USER', externalId: `eu:${otherId}:wi:${personalAliasId}`, displayName: 'OTHER MEMBER PRIVATE ACCOUNT', integrationName: 'fixture-app', authMethodKey: 'api_key', type: 'SECRET_TEXT', status: 'ACTIVE', value: { secret_text: 'foreign-secret-must-not-leak' } },
    { id: teamConnectionId, orgId, workspaceId, endUserId: null, scope: 'WORKSPACE', externalId: `wi:${teamAliasId}`, displayName: 'Shared team account', integrationName: 'team-app', authMethodKey: 'api_key', type: 'SECRET_TEXT', status: 'ACTIVE', value: { secret_text: 'team-secret-must-not-leak' } },
  ])
})
function fixture(actor = { userId, sessionId: 'session-fixture', cookie: 'session=fixture' }) {
  const runtime = createMockRuntime(); runtime.db = db!; runtime.config.publicUrl = 'https://api.example.com'; runtime.config.dashboardUrl = 'https://dashboard.example.com'
  const auth = { api: { getSession: async ({ headers }: { headers: Headers }) => headers.get('Cookie') === actor.cookie ? { session: { id: actor.sessionId, activeOrganizationId: 'stale-cookie-org' }, user: { id: actor.userId, name: 'Fixture' } } : null } } as unknown as Auth
  const app = new Hono<AppBindings>()
  app.use('*', async (c, next) => { c.set('runtime', runtime); c.set('auth', auth); await next() })
  app.route('/', personalRoute); app.route('/', workspaceRoute); app.route('/', activityRoute)
  const request = (path: string, body?: unknown, extra: Record<string, string> = {}, method?: string) => app.request(path, { method: method || (body === undefined ? 'GET' : 'POST'), headers: { 'Content-Type': 'application/json', Cookie: actor.cookie, Origin: runtime.config.dashboardUrl!, ...extra }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  return { app, request, runtime }
}
const appsPath = `/api/v1/personal/apps?workspaceId=${workspaceId}`
const connectPath = '/api/v1/personal/apps/connect', setupPath = '/api/v1/personal/setup'
const connectBody = { workspaceId, workspaceIntegrationId: personalAliasId }
async function manager(role = 'owner') { await db!.update(members).set({ role }).where(eq(members.userId, userId)) }
async function snapshot() { return Promise.all([db!.select().from(organizations), db!.select().from(members), db!.select().from(workspaces), db!.select().from(workspaceIntegrations), db!.select().from(endUsers), db!.select().from(connectSessions)]) }

describe.skipIf(!db)('personal first success attribution', () => {
  const path = `/api/v1/personal/first-success?workspaceId=${workspaceId}`
  it('excludes other users, dashboard tests, failures, and historical events without identity', async () => {
    const events = [
      { type: 'mcp.tool_called', status: 'success', metadata: { endUserId: otherId, mcpAuthMethod: 'oauth' } },
      { type: 'mcp.tool_called', status: 'success', metadata: { endUserId: ownId, mcpAuthMethod: 'dashboard' } },
      { type: 'mcp.tool_called', status: 'error', metadata: { endUserId: ownId, mcpAuthMethod: 'oauth' } },
      { type: 'mcp.tool_called', status: 'success', metadata: { mcpAuthMethod: 'oauth' } },
      { type: 'mcp.code_executed', status: 'success', metadata: { endUserId: ownId, mcpAuthMethod: 'oauth', actionsExecuted: [{ status: 'error' }] } },
      { type: 'mcp.tool_called', status: 'success', integrationName: null, actionName: null, metadata: { endUserId: ownId, mcpAuthMethod: 'oauth' } },
    ]
    await db!.insert(activityLog).values(events.map(event => ({ orgId, workspaceId, integrationName: 'fixture-app', actionName: 'read_item', ...event })) as any)
    const response = await fixture().request(path)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ verified: false })
    expect((await fixture().request(`/api/v1/personal/first-success?workspaceId=${otherWorkspaceId}`)).status).toBe(404)
    const [foreign] = await db!.insert(activityLog).values({ orgId: otherOrgId, workspaceId: otherWorkspaceId, type: 'mcp.tool_called', status: 'success', integrationName: 'fixture-app', actionName: 'read_item', metadata: { endUserId: ownId, mcpAuthMethod: 'oauth' } }).returning()
    expect((await (await fixture().request(`/api/v1/activity?eventId=${foreign.id}`)).json() as any).events).toEqual([])
  })
  it.each([
    { type: 'mcp.tool_called', integrationName: 'fixture-app', actionName: 'read_item', metadata: { endUserId: ownId, mcpAuthMethod: 'oauth' } },
    { type: 'mcp.code_executed', integrationName: null, actionName: null, metadata: { endUserId: ownId, mcpAuthMethod: 'bearer', actionsExecuted: [{ status: 'success' }] } },
  ])('recognizes an authorized successful action', async event => {
    const [created] = await db!.insert(activityLog).values({ ...event, orgId, workspaceId, status: 'success' } as any).returning()
    expect(await (await fixture().request(path)).json()).toEqual({ verified: true, eventId: created.id })
    const activity = await (await fixture().request(`/api/v1/activity?eventId=${created.id}`)).json() as any
    expect(activity.events).toHaveLength(1)
    expect(activity.events[0].id).toBe(created.id)
    expect((await fixture().request('/api/v1/activity?eventId=invalid')).status).toBe(400)
    await db!.insert(activityLog).values({ orgId, workspaceId, type: 'action.executed', status: 'success', metadata: { requestId: 'test-request-123' } })
    const byRequest = await (await fixture().request('/api/v1/activity?requestId=test-request-123')).json() as any
    expect(byRequest.events).toHaveLength(1)
    expect(byRequest.events[0].metadata.requestId).toBe('test-request-123')
    expect((await fixture().request('/api/v1/activity?requestId=bad')).status).toBe(400)
  })
})

describe.skipIf(!db)('Personal apps facade through actual HTTP and PostgreSQL', () => {
  it('does not report a mixed or removed auth method as account-free and ready', async () => {
    await db!.update(workspaceIntegrations).set({ integrationName: 'mixed-auth-fixture', authMethodKey: null }).where(eq(workspaceIntegrations.id, personalAliasId))
    let body = await (await fixture().request(appsPath)).json() as any
    expect(body.apps.find((app: any) => app.workspaceIntegrationId === personalAliasId)).toMatchObject({ available: true, requiresConnection: true, connected: false, connection: null })
    await db!.update(workspaceIntegrations).set({ authMethodKey: 'removed' }).where(eq(workspaceIntegrations.id, personalAliasId))
    body = await (await fixture().request(appsPath)).json() as any
    expect(body.apps.find((app: any) => app.workspaceIntegrationId === personalAliasId)).toMatchObject({ available: false, connected: false, connection: null })
  })
  it('shows own status and shared WORKSPACE metadata without another member or credential secrets', async () => {
    const response = await fixture().request(appsPath); expect(response.status).toBe(200)
    const text = await response.text(); expect(text).not.toMatch(/secret-must-not-leak|OTHER MEMBER PRIVATE ACCOUNT|foreign-external/)
    expect(text).not.toContain(foreignConnectionId); expect(text).not.toContain(otherId)
    const body = JSON.parse(text); expect(body.canManageTeam).toBe(false)
    expect(body.apps).toEqual(expect.arrayContaining([
      expect.objectContaining({ workspaceIntegrationId: personalAliasId, connected: true, shared: false, connection: { id: ownConnectionId, displayName: 'My connected account', status: 'ACTIVE' } }),
      expect.objectContaining({ workspaceIntegrationId: teamAliasId, connected: true, shared: true, connection: { id: teamConnectionId, displayName: 'Shared team account', status: 'ACTIVE' } }),
    ]))
  })
  it('never substitutes another member when the authenticated user has no connection or identity', async () => {
    await db!.delete(connections).where(eq(connections.id, ownConnectionId)); await db!.delete(endUsers).where(eq(endUsers.id, ownId))
    const response = await fixture().request(appsPath), body = await response.json() as any
    expect(body.apps.find((app: any) => app.workspaceIntegrationId === personalAliasId)).toMatchObject({ connected: false, connection: null })
    expect(await db!.select().from(endUsers)).toHaveLength(1)
  })
  it('does not expose foreign USER credentials accidentally referenced by a fixed alias', async () => {
    await db!.update(workspaceIntegrations).set({ connectionId: foreignConnectionId }).where(eq(workspaceIntegrations.id, teamAliasId))
    const body = await (await fixture().request(appsPath)).json() as any
    expect(body.apps.find((app: any) => app.workspaceIntegrationId === teamAliasId)).toMatchObject({ connected: false, connection: null })
  })
  it('excludes suspended and inactive personal credentials from connected status', async () => {
    await db!.update(connections).set({ suspendedAt: new Date() }).where(eq(connections.id, ownConnectionId))
    const body = await (await fixture().request(`${appsPath}&tab=connected`)).json() as any
    expect(body.apps.map((app: any) => app.workspaceIntegrationId)).toEqual([teamAliasId])
  })
  it('prefers the alias-scoped credential over an older generic credential', async () => {
    await db!.update(connections).set({ externalId: 'older-generic-account', status: 'ACTIVE' }).where(eq(connections.id, ownConnectionId))
    const [existing] = await db!.select().from(connections).where(eq(connections.id, ownConnectionId))
    const canonicalId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
    await db!.insert(connections).values({ ...existing, id: canonicalId, externalId: `eu:${ownId}:wi:${personalAliasId}`, displayName: 'Alias account', status: 'EXPIRED' })
    const body = await (await fixture().request(appsPath)).json() as any
    expect(body.apps.find((app: any) => app.workspaceIntegrationId === personalAliasId)).toMatchObject({ connected: false, connectionAmbiguous: false, connection: { id: canonicalId, displayName: 'Alias account', status: 'EXPIRED' } })
  })
  it('does not present an arbitrary fallback credential as connected when several may apply', async () => {
    await db!.update(connections).set({ externalId: 'generic-account-one' }).where(eq(connections.id, ownConnectionId))
    const [existing] = await db!.select().from(connections).where(eq(connections.id, ownConnectionId))
    await db!.insert(connections).values({ ...existing, id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', externalId: 'generic-account-two' })
    const body = await (await fixture().request(appsPath)).json() as any
    expect(body.apps.find((app: any) => app.workspaceIntegrationId === personalAliasId)).toMatchObject({ connected: false, connectionAmbiguous: true, connection: null })
    const connected = await (await fixture().request(`${appsPath}&tab=connected`)).json() as any
    expect(connected.apps.some((app: any) => app.workspaceIntegrationId === personalAliasId)).toBe(false)
  })
  it('treats multiple methods on the same canonical identity as ambiguous when no method is selected', async () => {
    await db!.update(workspaceIntegrations).set({ authMethodKey: null }).where(eq(workspaceIntegrations.id, personalAliasId))
    const [existing] = await db!.select().from(connections).where(eq(connections.id, ownConnectionId))
    await db!.insert(connections).values({ ...existing, id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', authMethodKey: 'other-method' })
    const body = await (await fixture().request(appsPath)).json() as any
    expect(body.apps.find((app: any) => app.workspaceIntegrationId === personalAliasId)).toMatchObject({ connected: false, connectionAmbiguous: true, connection: null })
  })
  it('applies tabs/search/pagination and returns truthful totals', async () => {
    const f = fixture()
    const page = await (await f.request(`${appsPath}&limit=1&offset=0`)).json() as any
    expect(page).toMatchObject({ total: 2, hasMore: true }); expect(page.apps).toHaveLength(1)
    const shared = await (await f.request(`${appsPath}&tab=shared&search=Team`)).json() as any
    expect(shared).toMatchObject({ total: 1, hasMore: false }); expect(shared.apps[0].workspaceIntegrationId).toBe(teamAliasId)
  })
  it.each(['not-a-uuid', ''])('returns400 for malformed workspace %s', async value => {
    expect((await fixture().request(`/api/v1/personal/apps?workspaceId=${value}`)).status).toBe(400)
  })
  it('rejects missing/foreign workspace and removed membership without mutations', async () => {
    const f = fixture(), before = await snapshot()
    expect((await f.request('/api/v1/personal/apps')).status).toBe(400)
    expect((await f.request(`/api/v1/personal/apps?workspaceId=${otherWorkspaceId}`)).status).toBe(404)
    expect(await snapshot()).toEqual(before)
    await db!.delete(members)
    expect((await f.request(appsPath)).status).toBe(403)
  })
  it('rejects API and service actors on the private facade even when a session cookie is also present', async () => {
    await db!.insert(apiKeys).values({ orgId, name: 'Fixture key', keyHash: await hashApiKeyForStorage('wvz_personal_fixture'), permissions: { scope: 'org' } } as any)
    const f = fixture()
    for (const headers of [{ 'X-Service-Key': f.runtime.config.serviceKey!, 'X-Org-ID': orgId }, { Authorization: 'Bearer wvz_personal_fixture' }]) {
      expect((await f.request(appsPath, undefined, headers)).status).toBe(403)
      expect((await f.request(connectPath, connectBody, headers)).status).toBe(403)
    }
    expect(await db!.select().from(connectSessions)).toHaveLength(0)
  })
  it('requires an authenticated browser session', async () => {
    const response = await fixture().request(appsPath, undefined, { Cookie: '' }); expect(response.status).toBe(401)
  })
  it.each(['endUserId', 'authUserId', 'orgId', 'scope', 'externalId', 'enabledActions', 'settings'])('rejects forged %s in connect bodies before writes', async field => {
    const before = await snapshot()
    expect((await fixture().request(connectPath, { ...connectBody, [field]: 'forged' })).status).toBe(400)
    expect(await snapshot()).toEqual(before)
  })
  it('requires same-origin CSRF for member and manager connects', async () => {
    const f = fixture()
    for (const role of ['member', 'owner']) {
      await manager(role)
      expect((await f.request(connectPath, connectBody, { Origin: 'https://attacker.example.com' })).status).toBe(403)
      expect((await f.app.request(connectPath, { method: 'POST', headers: { Cookie: 'session=fixture', 'Content-Type': 'application/json' }, body: JSON.stringify(connectBody) })).status).toBe(403)
    }
    expect(await db!.select().from(connectSessions)).toHaveLength(0)
  })
  it('allows a member to connect only the exact own identity on an existing per_user alias', async () => {
    const before = await db!.select().from(workspaceIntegrations)
    const response = await fixture().request(connectPath, connectBody); expect(response.status).toBe(200)
    const [session] = await db!.select().from(connectSessions)
    expect(session).toMatchObject({ orgId, workspaceId, workspaceIntegrationId: personalAliasId, endUserId: ownId, scope: 'USER', externalId: `eu:${ownId}:wi:${personalAliasId}` })
    expect(await db!.select().from(workspaceIntegrations)).toEqual(before)
  })
  it.each([
    { workspaceId, integrationName: 'new-app' },
    { ...connectBody, connectionStrategy: 'fixed' },
    { workspaceId, workspaceIntegrationId: teamAliasId },
  ])('denies member new/team/config widening %j', async body => {
    const before = await snapshot(); expect((await fixture().request(connectPath, body)).status).toBe(403); expect(await snapshot()).toEqual(before)
  })
  it('keeps advanced fallback configuration intact and explains the developer path', async () => {
    await db!.update(workspaceIntegrations).set({ connectionStrategy: 'per_user_with_fallback' }).where(eq(workspaceIntegrations.id, personalAliasId))
    const before = await snapshot(), response = await fixture().request(connectPath, connectBody)
    expect(response.status).toBe(409); expect(await response.json()).toMatchObject({ code: 'ADVANCED_APP_CONFIGURATION' }); expect(await snapshot()).toEqual(before)
  })
  it('creates a personal alias by default for an owner without reconfiguring existing aliases', async () => {
    await manager(); const before = await db!.select().from(workspaceIntegrations)
    expect((await fixture().request(connectPath, { workspaceId, integrationName: 'new-app' })).status).toBe(200)
    const rows = await db!.select().from(workspaceIntegrations)
    expect(rows.find(row => row.integrationName === 'new-app')).toMatchObject({ connectionStrategy: 'per_user', connectionId: null, authMethodKey: 'api_key' })
    expect(rows.filter(row => row.integrationName !== 'new-app')).toEqual(before)
    expect((await db!.select().from(connectSessions))[0]).toMatchObject({ scope: 'USER', endUserId: ownId })
  })
  it('creates a separate explicit team alias and workspace credential session', async () => {
    await manager(); const before = (await db!.select().from(workspaceIntegrations)).find(row => row.id === personalAliasId)
    expect((await fixture().request(connectPath, { ...connectBody, connectionStrategy: 'fixed' })).status).toBe(200)
    const rows = await db!.select().from(workspaceIntegrations), team = rows.find(row => row.integrationName === 'fixture-app' && row.connectionStrategy === 'fixed')!
    expect(team.id).not.toBe(personalAliasId); expect(rows.find(row => row.id === personalAliasId)).toEqual(before)
    expect((await db!.select().from(connectSessions))[0]).toMatchObject({ scope: 'WORKSPACE', endUserId: null, externalId: `wi:${team.id}`, workspaceIntegrationId: team.id })
  })
  it('honors a fresh combined manager role for a shared hosted connection', async () => {
    await manager('member,admin')
    const response = await fixture().request(connectPath, { workspaceId, integrationName: 'combined-role-app', connectionStrategy: 'fixed' })
    expect(response.status, await response.clone().text()).toBe(200)
    expect((await db!.select().from(connectSessions))[0]).toMatchObject({ scope: 'WORKSPACE', endUserId: null })
  })
  it('reuses a legacy personal alias credential for both status and reconnect', async () => {
    const externalId = `${ownId}_${personalAliasId}`
    await db!.update(connections).set({ externalId }).where(eq(connections.id, ownConnectionId))
    const f = fixture(), body = await (await f.request(appsPath)).json() as any
    expect(body.apps.find((app: any) => app.workspaceIntegrationId === personalAliasId)).toMatchObject({ connected: true, connection: { id: ownConnectionId } })
    expect((await f.request(connectPath, connectBody)).status).toBe(200)
    expect((await db!.select().from(connectSessions))[0]).toMatchObject({ externalId, endUserId: ownId, scope: 'USER' })
  })
  it('carries an explicitly chosen sign-in method into a legacy alias connection session', async () => {
    await db!.update(workspaceIntegrations).set({ integrationName: 'multi-auth-fixture', authMethodKey: null }).where(eq(workspaceIntegrations.id, personalAliasId))
    await db!.delete(connections).where(eq(connections.id, ownConnectionId))
    const f = fixture()
    const missing = await f.request(connectPath, connectBody)
    expect(missing.status).toBe(400)
    expect(await missing.json()).toMatchObject({ code: 'AUTH_METHOD_REQUIRED' })
    const selected = await f.request(connectPath, { ...connectBody, authMethodKey: 'alternate' })
    expect(selected.status, await selected.clone().text()).toBe(200)
    expect((await db!.select().from(connectSessions))[0]).toMatchObject({ workspaceIntegrationId: personalAliasId, authMethodKey: 'alternate', endUserId: ownId, scope: 'USER' })
    const [alias] = await db!.select().from(workspaceIntegrations).where(eq(workspaceIntegrations.id, personalAliasId))
    expect(alias.authMethodKey).toBeNull()
  })
  it('reconnects the displayed canonical credential even when an older legacy credential exists', async () => {
    const legacy = `${ownId}_${personalAliasId}`
    await db!.update(connections).set({ externalId: legacy }).where(eq(connections.id, ownConnectionId))
    const [existing] = await db!.select().from(connections).where(eq(connections.id, ownConnectionId))
    const canonical = `eu:${ownId}:wi:${personalAliasId}`
    await db!.insert(connections).values({ ...existing, id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', externalId: canonical, status: 'EXPIRED' })
    const f = fixture(), body = await (await f.request(appsPath)).json() as any
    expect(body.apps.find((app: any) => app.workspaceIntegrationId === personalAliasId)).toMatchObject({ connection: { id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', status: 'EXPIRED' }, connectionAmbiguous: false })
    expect((await f.request(connectPath, connectBody)).status).toBe(200)
    expect((await db!.select().from(connectSessions))[0]).toMatchObject({ externalId: canonical, endUserId: ownId, scope: 'USER' })
  })
  it('reconnects an unambiguous generic account and rejects multiple fallback accounts', async () => {
    await db!.update(connections).set({ externalId: 'old-generic-account' }).where(eq(connections.id, ownConnectionId))
    const f = fixture()
    expect((await f.request(connectPath, connectBody)).status).toBe(200)
    expect((await db!.select().from(connectSessions))[0]).toMatchObject({ externalId: 'old-generic-account', endUserId: ownId })
    await db!.delete(connectSessions)
    const [existing] = await db!.select().from(connections).where(eq(connections.id, ownConnectionId))
    await db!.insert(connections).values({ ...existing, id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', externalId: 'another-generic-account' })
    const response = await f.request(connectPath, connectBody)
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ code: 'CONNECTION_AMBIGUOUS' })
    expect(await db!.select().from(connectSessions)).toHaveLength(0)
  })
  it('reuses one new team alias under concurrent explicit requests', async () => {
    await manager(); const f = fixture(), body = { workspaceId, integrationName: 'concurrent-app', connectionStrategy: 'fixed' }
    expect((await Promise.all([1, 2, 3].map(() => f.request(connectPath, body)))).map(response => response.status)).toEqual([200, 200, 200])
    expect((await db!.select().from(workspaceIntegrations)).filter(row => row.integrationName === 'concurrent-app')).toHaveLength(1)
  })
  it('does not add missing or retired integrations', async () => {
    await manager(); const before = await snapshot(), f = fixture()
    expect((await f.request(connectPath, { workspaceId, integrationName: 'missing-app' })).status).toBe(404)
    expect((await f.request(connectPath, { workspaceId, integrationName: 'retired-app' })).status).toBe(400)
    expect(await snapshot()).toEqual(before)
  })
  it('does not call missing integration metadata connected', async () => {
    await db!.insert(workspaceIntegrations).values({ workspaceId, integrationName: 'missing-app', alias: 'missing_app', connectionStrategy: 'per_user', settings: {} })
    const body = await (await fixture().request(appsPath)).json() as any
    expect(body.apps.find((app: any) => app.integrationName === 'missing-app')).toMatchObject({ available: false, connected: false })
  })
  it('defaults only a new stateful team clone to shared persistence and preserves the original alias', async () => {
    await manager()
    const settings = { persistence: { scope: 'end_user' }, futureSetting: { keep: true } }
    const [original] = await db!.insert(workspaceIntegrations).values({ workspaceId, integrationName: 'storage', alias: 'my_storage', connectionStrategy: 'per_user', authMethodKey: null, settings }).returning()
    const before = await db!.select().from(workspaceIntegrations)
    const response = await fixture().request(connectPath, { workspaceId, workspaceIntegrationId: original.id, connectionStrategy: 'fixed' })
    expect(response.status, await response.clone().text()).toBe(200)
    const after = await db!.select().from(workspaceIntegrations), team = after.find(row => row.integrationName === 'storage' && row.connectionStrategy === 'fixed')!
    expect(team.settings).toMatchObject({ persistence: { scope: 'workspace' }, futureSetting: { keep: true } })
    expect(after.filter(row => row.id !== team.id)).toEqual(before)
  })
  it('cannot bypass member restrictions through the ordinary workspace integration API', async () => {
    const f = fixture(), path = `/api/v1/workspaces/${workspaceId}/integrations`, before = await snapshot()
    expect((await f.request(path, { integrationName: 'new-app', connectionStrategy: 'per_user' })).status).toBe(403)
    expect((await f.request(`${path}/${personalAliasId}`, { enabledActions: [] }, {}, 'PATCH')).status).toBe(403)
    expect((await f.request(`${path}/${personalAliasId}`, undefined, {}, 'DELETE')).status).toBe(403)
    expect(await snapshot()).toEqual(before)
  })
  it('permits fresh manager configuration and preserves delegated workspace API keys', async () => {
    const f = fixture(), path = `/api/v1/workspaces/${workspaceId}/integrations`
    await manager()
    expect((await f.request(path, { integrationName: 'manager-app', connectionStrategy: 'per_user' })).status).toBe(201)
    await manager('member')
    expect((await f.request(`${path}/${personalAliasId}`, { enabledActions: [] }, {}, 'PATCH')).status).toBe(403)
    await db!.insert(apiKeys).values({ orgId, name: 'Delegated workspace key', keyHash: await hashApiKeyForStorage('wvz_workspace_fixture'), permissions: { scope: 'workspace', workspaceIds: [workspaceId] } } as any)
    const headers = { Authorization: 'Bearer wvz_workspace_fixture', Origin: 'https://customer.example.com' }
    expect((await f.request(path, { integrationName: 'delegated-app', connectionStrategy: 'per_user' }, headers)).status).toBe(201)
    expect((await f.request(`/api/v1/workspaces/${otherWorkspaceId}/integrations`, { integrationName: 'denied-app', connectionStrategy: 'per_user' }, headers)).status).toBe(403)
    expect((await db!.select().from(workspaceIntegrations)).some(row => row.integrationName === 'denied-app')).toBe(false)
  })
  it('applies same-origin CSRF to normal session configuration writes', async () => {
    await manager(); const f = fixture(), path = `/api/v1/workspaces/${workspaceId}/integrations`, headers = { Origin: 'https://attacker.example.com' }, before = await snapshot()
    expect((await f.request(path, { integrationName: 'new-app', connectionStrategy: 'per_user' }, headers)).status).toBe(403)
    expect((await f.request(`${path}/${personalAliasId}`, { enabledActions: [] }, headers, 'PATCH')).status).toBe(403)
    expect((await f.request(`${path}/${personalAliasId}`, undefined, headers, 'DELETE')).status).toBe(403)
    expect(await snapshot()).toEqual(before)
  })
  it('blocks new strict per-user setup in a bearer workspace without changing existing configuration', async () => {
    await db!.insert(mcpServers).values({ orgId, workspaceId, name: 'Bearer fixture', mode: 'CODE', authMode: 'bearer', bearerTokenHash: 'fixture-only-hash' })
    await manager(); const before = await snapshot(), response = await fixture().request(connectPath, { workspaceId, integrationName: 'new-bearer-app' })
    expect(response.status).toBe(409); expect(await response.json()).toMatchObject({ code: 'MCP_BEARER_INCOMPATIBLE' }); expect(await snapshot()).toEqual(before)
  })
  it('keeps existing personal reconnect and explicit shared setup usable in a bearer workspace', async () => {
    await db!.insert(mcpServers).values({ orgId, workspaceId, name: 'Bearer fixture', mode: 'CODE', authMode: 'bearer', bearerTokenHash: 'fixture-only-hash' })
    const f = fixture()
    expect((await f.request(connectPath, connectBody)).status).toBe(200)
    await manager()
    expect((await f.request(connectPath, { workspaceId, integrationName: 'new-bearer-team-app', connectionStrategy: 'fixed' })).status).toBe(200)
    expect((await db!.select().from(connectSessions)).map(session => session.scope).sort()).toEqual(['USER', 'WORKSPACE'])
  })
  it('marks no-auth apps ready without creating a hosted credential session', async () => {
    await manager(); const response = await fixture().request(connectPath, { workspaceId, integrationName: 'storage' })
    expect(response.status).toBe(200); expect(await response.json()).toMatchObject({ ready: true }); expect(await db!.select().from(connectSessions)).toHaveLength(0)
  })
  it('creates a builder no-auth app with per-user routing and no account session', async () => {
    await manager()
    const f = fixture(), path = `/api/v1/workspaces/${workspaceId}/integrations`
    const response = await f.request(path, { integrationName: 'storage', alias: 'customer_files', connectionStrategy: 'per_user' })
    expect(response.status, JSON.stringify(await response.clone().json())).toBe(201)
    const rows = await db!.select().from(workspaceIntegrations)
    const created = rows.find(row => row.alias === 'customer_files')
    expect(created).toMatchObject({ integrationName: 'storage', connectionStrategy: 'per_user', authMethodKey: null, connectionId: null })
    expect(await db!.select().from(connectSessions)).toHaveLength(0)
    const rejected = await f.request(path, { integrationName: 'storage', alias: 'invalid_method', connectionStrategy: 'per_user', authMethodKey: 'none' })
    expect(rejected.status).toBe(400)
    expect(await rejected.json()).toMatchObject({ code: 'AUTH_NOT_SUPPORTED' })
    expect((await db!.select().from(workspaceIntegrations)).some(row => row.alias === 'invalid_method')).toBe(false)
  })
})

describe.skipIf(!db)('personal first-use setup through actual HTTP and PostgreSQL', () => {
  it('reuses the authoritative active org/workspace idempotently and ignores stale cookie organization', async () => {
    // A member can reuse an existing endpoint, but cannot create one for the Project.
    await db!.insert(mcpServers).values({ orgId, workspaceId, name: 'Existing endpoint', isCanonical: true, mode: 'CODE', authMode: 'oauth', createdBy: userId })
    const f = fixture(), before = await snapshot()
    for (const response of await Promise.all([1, 2, 3].map(() => f.request(setupPath, {})))) { expect(response.status).toBe(200); expect(await response.json()).toEqual({ orgId, workspaceId }) }
    const after = await snapshot(); expect(after.slice(0, 5)).toEqual(before.slice(0, 5))
    expect((await db!.select().from(sessions))[0].activeOrganizationId).toBe(orgId)
  })
  it('creates one personal space for concurrent first-use retries', async () => {
    await clear(); await addSession(null); const f = fixture()
    const responses = await Promise.all([1, 2, 3].map(() => f.request(setupPath, {})))
    expect(responses.map(response => response.status)).toEqual([200, 200, 200])
    const bodies = await Promise.all(responses.map(response => response.json() as Promise<any>)); expect(new Set(bodies.map(body => body.workspaceId)).size).toBe(1)
    expect(await db!.select().from(organizations)).toHaveLength(1); expect(await db!.select().from(workspaces)).toHaveLength(1)
    expect((await db!.select().from(members))[0]).toMatchObject({ userId, role: 'owner', organizationId: bodies[0].orgId })
  })
  it('creates one workspace when different managers start the same organization concurrently', async () => {
    await manager()
    await db!.delete(connections); await db!.delete(workspaceIntegrations); await db!.delete(endUsers); await db!.delete(workspaces)
    await db!.insert(members).values({ id: 'second-manager', userId: otherUserId, organizationId: orgId, role: 'admin' })
    await addSession(orgId, { id: 'second-session', userId: otherUserId, token: 'second-cookie' })
    await db!.execute(sql.raw("create function delay_personal_workspace() returns trigger language plpgsql as $$ begin perform pg_sleep(0.15); return new; end $$"))
    await db!.execute(sql.raw('create trigger delay_personal_workspace before insert on workspaces for each row execute function delay_personal_workspace()'))
    try {
      const first = fixture(), second = fixture({ userId: otherUserId, sessionId: 'second-session', cookie: 'session=second' })
      const responses = await Promise.all([first.request(setupPath, {}), second.request(setupPath, {})])
      expect(responses.map(response => response.status)).toEqual([200, 200])
      const bodies = await Promise.all(responses.map(response => response.json() as Promise<any>))
      expect(bodies[0].workspaceId).toBe(bodies[1].workspaceId)
      expect(bodies.map(body => body.orgId)).toEqual([orgId, orgId])
      expect(await db!.select().from(workspaces)).toHaveLength(1)
      expect((await db!.select().from(sessions)).every(session => session.activeOrganizationId === orgId)).toBe(true)
    } finally { await db!.execute(sql.raw('drop trigger delay_personal_workspace on workspaces')); await db!.execute(sql.raw('drop function delay_personal_workspace()')) }
  })
  it.each([{ expiresAt: new Date(0) }, { userId: otherUserId }])('rejects expired or wrong-user DB sessions %j', async changes => {
    await db!.update(sessions).set(changes); const before = await snapshot()
    expect((await fixture().request(setupPath, {})).status).toBe(401); expect(await snapshot()).toEqual(before)
  })
  it('rejects removed membership instead of silently replacing an active organization', async () => {
    await db!.delete(members); const before = await snapshot(), response = await fixture().request(setupPath, {})
    expect(response.status).toBe(403); expect(await response.json()).toMatchObject({ code: 'MEMBERSHIP_REQUIRED' }); expect(await snapshot()).toEqual(before)
  })
  it('requires an organization choice for multiple memberships without active org', async () => {
    await db!.update(sessions).set({ activeOrganizationId: null }); await db!.insert(members).values({ id: 'second-membership', userId, organizationId: otherOrgId, role: 'member' })
    const before = await snapshot(), response = await fixture().request(setupPath, {})
    expect(response.status).toBe(409); expect(await response.json()).toMatchObject({ code: 'CHOOSE_ORGANIZATION' }); expect(await snapshot()).toEqual(before)
  })
  it('requires a fresh manager to create a missing workspace and excludes suspended workspaces', async () => {
    await db!.update(workspaces).set({ suspendedAt: new Date() }).where(eq(workspaces.id, workspaceId)); const f = fixture()
    expect((await f.request(setupPath, {})).status).toBe(403); await manager()
    const response = await f.request(setupPath, {}); expect(response.status).toBe(200)
    const body = await response.json() as any; expect(body.workspaceId).not.toBe(workspaceId); expect(body.orgId).toBe(orgId)
    expect((await db!.select().from(workspaces)).filter(row => row.orgId === orgId)).toHaveLength(2)
  })
  it('rolls back new organization and owner membership when workspace creation fails', async () => {
    await clear(); await addSession(null)
    await db!.execute(sql.raw("create function reject_personal_workspace() returns trigger language plpgsql as $$ begin raise exception 'fixture rejected workspace'; end $$"))
    await db!.execute(sql.raw('create trigger reject_personal_workspace before insert on workspaces for each row execute function reject_personal_workspace()'))
    try {
      expect((await fixture().request(setupPath, {})).status).toBe(500)
      expect(await db!.select().from(organizations)).toHaveLength(0); expect(await db!.select().from(members)).toHaveLength(0); expect(await db!.select().from(workspaces)).toHaveLength(0)
      expect((await db!.select().from(sessions))[0].activeOrganizationId).toBeNull()
    } finally { await db!.execute(sql.raw('drop trigger reject_personal_workspace on workspaces')); await db!.execute(sql.raw('drop function reject_personal_workspace()')) }
  })
  it('requires same-origin CSRF and a browser session; forged setup identity is rejected', async () => {
    const f = fixture(), before = await snapshot()
    expect((await f.request(setupPath, {}, { Origin: 'https://attacker.example.com' })).status).toBe(403)
    expect((await f.request(setupPath, {}, { Cookie: '', 'X-Service-Key': f.runtime.config.serviceKey!, 'X-Org-ID': orgId })).status).toBe(401)
    expect((await f.request(setupPath, { authUserId: otherUserId, orgId: otherOrgId })).status).toBe(400)
    expect(await snapshot()).toEqual(before)
  })
})

describe.skipIf(!db)('personal and team disconnect through actual HTTP and PostgreSQL', () => {
  const disconnectPath = '/api/v1/personal/apps/disconnect'
  const ownBody = { workspaceId, workspaceIntegrationId: personalAliasId, connectionId: ownConnectionId }
  const teamBody = { workspaceId, workspaceIntegrationId: teamAliasId, connectionId: teamConnectionId }
  async function completeSnapshot() { return Promise.all([snapshot(), db!.select().from(connections), db!.select().from(mcpServerTools)]) }
  async function seedTeamTool() {
    const [server] = await db!.insert(mcpServers).values({ orgId, workspaceId, name: 'Team tool fixture', mode: 'CODE' }).returning()
    await db!.insert(mcpServerTools).values({ mcpServerId: server.id, integrationName: 'team-app', integrationAlias: 'team_app', actionName: 'send_message', toolType: 'ACTION', connectionId: teamConnectionId, sourceWorkspaceIntegrationId: teamAliasId })
  }
  async function rejectWrite(table: string, operation: string, run: () => Promise<void>) {
    await db!.execute(sql.raw("create function reject_disconnect_fixture() returns trigger language plpgsql as $$ begin raise exception 'fixture disconnect rejected'; end $$"))
    await db!.execute(sql.raw(`create trigger reject_disconnect_fixture before ${operation} on ${table} for each row execute function reject_disconnect_fixture()`))
    try { await run() } finally { await db!.execute(sql.raw(`drop trigger reject_disconnect_fixture on ${table}`)); await db!.execute(sql.raw('drop function reject_disconnect_fixture()')) }
  }
  it.each(['canonical', 'legacy', 'unambiguous generic'])('lets a member disconnect only their own %s credential and preserves aliases', async variant => {
    if (variant !== 'canonical') await db!.update(connections).set({ externalId: variant === 'legacy' ? `${ownId}_${personalAliasId}` : 'old-generic-account' }).where(eq(connections.id, ownConnectionId))
    const aliases = await db!.select().from(workspaceIntegrations), response = await fixture().request(disconnectPath, ownBody)
    expect(response.status, await response.clone().text()).toBe(200); expect(await response.json()).toMatchObject({ disconnected: true })
    expect((await db!.select().from(connections)).map(row => row.id).sort()).toEqual([foreignConnectionId, teamConnectionId].sort())
    expect(await db!.select().from(workspaceIntegrations)).toEqual(aliases)
  })
  it('does not disconnect a different member or adopt their credential identity', async () => {
    const before = await completeSnapshot(), response = await fixture().request(disconnectPath, { ...ownBody, connectionId: foreignConnectionId })
    expect(response.status).toBe(403); expect(await completeSnapshot()).toEqual(before)
  })
  it('rejects ambiguous generic credentials when the app has multiple aliases', async () => {
    await db!.update(connections).set({ externalId: 'old-generic-account' }).where(eq(connections.id, ownConnectionId))
    await db!.insert(workspaceIntegrations).values({ workspaceId, integrationName: 'fixture-app', alias: 'second_personal_app', connectionStrategy: 'per_user', settings: {} })
    const before = await completeSnapshot()
    expect((await fixture().request(disconnectPath, ownBody)).status).toBe(403); expect(await completeSnapshot()).toEqual(before)
  })
  it('requires manager authority to disconnect shared accounts', async () => {
    const before = await completeSnapshot(), response = await fixture().request(disconnectPath, teamBody)
    expect(response.status).toBe(403); expect(await response.json()).toMatchObject({ code: 'ORG_MANAGER_REQUIRED' }); expect(await completeSnapshot()).toEqual(before)
  })
  it('unlinks a shared alias and its tools atomically while retaining the credential', async () => {
    await manager('member,admin'); await seedTeamTool()
    const credentials = await db!.select().from(connections), response = await fixture().request(disconnectPath, teamBody)
    expect(response.status, await response.clone().text()).toBe(200)
    expect((await db!.select().from(workspaceIntegrations)).find(row => row.id === teamAliasId)).toMatchObject({ connectionId: null, connectionStrategy: 'fixed' })
    expect((await db!.select().from(mcpServerTools))[0]).toMatchObject({ connectionId: null, integrationAlias: 'team_app' })
    expect(await db!.select().from(connections)).toEqual(credentials)
  })
  it('rejects stale shared confirmation and keeps the replacement binding', async () => {
    await manager()
    const [current] = await db!.select().from(connections).where(eq(connections.id, teamConnectionId))
    const replacementId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
    await db!.insert(connections).values({ ...current, id: replacementId, externalId: 'replacement-team-account' })
    await db!.update(workspaceIntegrations).set({ connectionId: replacementId }).where(eq(workspaceIntegrations.id, teamAliasId))
    const before = await completeSnapshot(), response = await fixture().request(disconnectPath, teamBody)
    expect(response.status).toBe(409); expect(await response.json()).toMatchObject({ code: 'CONNECTION_CHANGED' }); expect(await completeSnapshot()).toEqual(before)
  })
  it('rechecks shared confirmation after a concurrent binding writer releases its row lock', async () => {
    await manager()
    const replacementId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
    const [current] = await db!.select().from(connections).where(eq(connections.id, teamConnectionId))
    await db!.insert(connections).values({ ...current, id: replacementId, externalId: 'concurrent-team-account' })
    let release!: () => void, acquired!: () => void
    const latch = new Promise<void>(resolve => { release = resolve }), ready = new Promise<void>(resolve => { acquired = resolve })
    const writer = db!.transaction(async tx => {
      await tx.select().from(workspaceIntegrations).where(eq(workspaceIntegrations.id, teamAliasId)).for('update')
      acquired(); await latch
      await tx.update(workspaceIntegrations).set({ connectionId: replacementId }).where(eq(workspaceIntegrations.id, teamAliasId))
    })
    await ready
    const response = fixture().request(disconnectPath, teamBody)
    try {
      let blocked = false
      for (let attempt = 0; attempt < 100 && !blocked; attempt++) {
        const activity = await db!.execute(sql`select count(*)::int as total from pg_stat_activity where datname=current_database() and pid<>pg_backend_pid() and wait_event_type='Lock' and query like '%workspace_integrations%' and query like '%for update%'`)
        blocked = activity.rows[0]?.total > 0
        if (!blocked) await new Promise(resolve => setTimeout(resolve, 10))
      }
      expect(blocked, 'the HTTP transaction must reach the locked alias before the writer commits').toBe(true)
    } finally { release(); await writer }
    const result = await response
    expect(result.status).toBe(409); expect(await result.json()).toMatchObject({ code: 'CONNECTION_CHANGED' })
    expect((await db!.select().from(workspaceIntegrations)).find(row => row.id === teamAliasId)?.connectionId).toBe(replacementId)
    expect((await db!.select().from(connections)).map(row => row.id)).toContain(teamConnectionId)
  })
  it('rejects stale personal confirmation after a credential replacement', async () => {
    const [current] = await db!.select().from(connections).where(eq(connections.id, ownConnectionId))
    await db!.delete(connections).where(eq(connections.id, ownConnectionId))
    await db!.insert(connections).values({ ...current, id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd' })
    const before = await completeSnapshot(), response = await fixture().request(disconnectPath, ownBody)
    expect(response.status).toBe(409); expect(await response.json()).toMatchObject({ code: 'CONNECTION_CHANGED' }); expect(await completeSnapshot()).toEqual(before)
  })
  it.each(['fixed', 'per_user_with_fallback'] as const)('preserves personal credentials referenced by %s routing', async connectionStrategy => {
    await db!.update(workspaceIntegrations).set({ connectionStrategy, connectionId: ownConnectionId }).where(eq(workspaceIntegrations.id, teamAliasId))
    const before = await completeSnapshot(), response = await fixture().request(disconnectPath, ownBody)
    expect(response.status).toBe(409); expect(await response.json()).toMatchObject({ code: 'ADVANCED_APP_CONFIGURATION' }); expect(await completeSnapshot()).toEqual(before)
  })
  it('preserves advanced fallback aliases and their credentials', async () => {
    await db!.update(workspaceIntegrations).set({ connectionStrategy: 'per_user_with_fallback' }).where(eq(workspaceIntegrations.id, personalAliasId))
    const before = await completeSnapshot(), response = await fixture().request(disconnectPath, ownBody)
    expect(response.status).toBe(409); expect(await response.json()).toMatchObject({ code: 'ADVANCED_APP_CONFIGURATION' }); expect(await completeSnapshot()).toEqual(before)
  })
  it.each(['authUserId', 'endUserId', 'orgId', 'scope'])('rejects forged %s in disconnect input', async field => {
    const before = await completeSnapshot()
    expect((await fixture().request(disconnectPath, { ...ownBody, [field]: 'forged' })).status).toBe(400); expect(await completeSnapshot()).toEqual(before)
  })
  it('requires the expected credential UUID and validates workspace input', async () => {
    const f = fixture(), before = await completeSnapshot()
    expect((await f.request(disconnectPath, { workspaceId, workspaceIntegrationId: personalAliasId })).status).toBe(400)
    expect((await f.request(disconnectPath, { ...ownBody, workspaceId: 'malformed' })).status).toBe(400)
    expect((await f.request(disconnectPath, { ...ownBody, workspaceId: otherWorkspaceId })).status).toBe(404)
    expect(await completeSnapshot()).toEqual(before)
  })
  it('requires same-origin session CSRF and rejects service/API actors', async () => {
    await db!.insert(apiKeys).values({ orgId, name: 'Fixture key', keyHash: await hashApiKeyForStorage('wvz_disconnect_fixture'), permissions: { scope: 'org' } } as any)
    const f = fixture(), before = await completeSnapshot()
    expect((await f.request(disconnectPath, ownBody, { Origin: 'https://attacker.example.com' })).status).toBe(403)
    for (const headers of [{ 'X-Service-Key': f.runtime.config.serviceKey!, 'X-Org-ID': orgId }, { Authorization: 'Bearer wvz_disconnect_fixture' }]) expect((await f.request(disconnectPath, ownBody, headers)).status).toBe(403)
    expect(await completeSnapshot()).toEqual(before)
  })
  it('rolls back shared unlink and tool replacement when MCP synchronization fails', async () => {
    await manager(); await seedTeamTool(); const before = await completeSnapshot()
    await rejectWrite('mcp_server_tools', 'insert', async () => { expect((await fixture().request(disconnectPath, teamBody)).status).toBe(500) })
    expect(await completeSnapshot()).toEqual(before)
  })
  it('rolls back a rejected personal credential deletion', async () => {
    const before = await completeSnapshot()
    await rejectWrite('connections', 'delete', async () => { expect((await fixture().request(disconnectPath, ownBody)).status).toBe(500) })
    expect(await completeSnapshot()).toEqual(before)
  })
})
