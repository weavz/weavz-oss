import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { eq, getTableColumns, getTableName, is, sql } from 'drizzle-orm'
import { PgTable } from 'drizzle-orm/pg-core'
import { createAction, createPiece, PieceAuth } from '@activepieces/pieces-framework'
import * as schema from '@weavz/core/db'
import { apiKeys, connections, endUsers, kvEntries, mcpServers, mcpServerTools, members, sessions, workspaceIntegrations, workspaces } from '@weavz/core/db'
import { hashApiKeyForStorage, type Auth } from '@weavz/core/auth'
import { encryptObject } from '@weavz/core/crypto'
import { registerEmbeddedIntegrations } from '@weavz/core/integrations'
import { kvStore } from '../../../packages/core/src/integrations/kv-store'
import { storage } from '../../../packages/core/src/integrations/storage'
import { createCfDb } from '../../../packages/core/src/db/client-cloudflare'
import { createMockRuntime, createTestApp } from '../helpers'

const source = process.env.WEAVZ_COMPUTER_TEST_DATABASE_URL
const url = source ? new URL(source) : null
if (url && (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.pathname !== '/weavz_computer_fixture')) throw new Error('A disposable local weavz_computer_fixture database is required')
const namespace = `session_execution_${crypto.randomUUID().replaceAll('-', '')}`
const admin = url ? createCfDb(url.toString()) : null
if (url) url.searchParams.set('options', `${url.searchParams.get('options') ?? ''} -c search_path=${namespace}`.trim())
const db = url ? createCfDb(url.toString()) : null
const orgId = '11111111-1111-4111-8111-111111111111'
const workspaceId = '22222222-2222-4222-8222-222222222222'
const ownId = '33333333-3333-4333-8333-333333333333'
const victimId = '44444444-4444-4444-8444-444444444444'
const serverId = '55555555-5555-4555-8555-555555555555'
const ownServerId = '77777777-7777-4777-8777-777777777777'
const sharedServerId = '88888888-8888-4888-8888-888888888888'
const aliasId = '66666666-6666-4666-8666-666666666666'
const key = `wvz_${'b'.repeat(64)}`
const authUserId = 'signed-in-random-auth-user'
const auth = { api: { getSession: async () => ({ session: { id: 'execution-session' }, user: { id: authUserId } }) } } as unknown as Auth
const executed: unknown[] = []

function ddl(table: any) {
  const columns = Object.values(getTableColumns(table)).map((column: any) => {
    const type = column.enumValues ? 'text' : column.baseColumn?.enumValues ? 'text[]' : column.getSQLType()
    const fallback = column.name === 'id' && type === 'uuid' ? ' default gen_random_uuid()'
      : ['created_at', 'updated_at', 'last_active_at', 'last_used_at'].includes(column.name) ? ' default now()'
        : type === 'boolean' ? ' default false' : type === 'integer' ? ' default 0' : ''
    return `"${column.name}" ${type}${fallback}`
  })
  return `create table "${getTableName(table)}" (${columns.join(', ')})`
}

beforeAll(async () => {
  if (!db || !admin) return
  await admin.execute(sql.raw(`create schema "${namespace}"`))
  const tables = [...new Map(Object.values(schema).filter(value => is(value, PgTable)).map(table => [getTableName(table as any), table])).values()]
  for (const table of tables) await db.execute(sql.raw(ddl(table)))
  await db.execute(sql.raw('create unique index usage_period_fixture on usage_records (org_id,period_start)'))
  const probe = createPiece({ displayName: 'Identity fixture', auth: PieceAuth.SecretText({ displayName: 'Fixture token', required: true }), authors: [], logoUrl: '', actions: [createAction({
    name: 'inspect', displayName: 'Inspect fixture identity', requireAuth: true, props: {},
    async run(context) { executed.push(context.auth); return { credential: context.auth } },
  }), createAction({
    name: 'fail_read', displayName: 'Fail fixture read', requireAuth: true, props: {},
    async run() { throw new Error('Synthetic read failure') },
  })], triggers: [] })
  registerEmbeddedIntegrations({ 'identity-fixture': probe, 'kv-store': kvStore, storage })
  await db.insert(workspaces).values({ id: workspaceId, orgId, name: 'Execution fixture', slug: 'execution-fixture' })
  await db.insert(endUsers).values([
    { id: ownId, orgId, workspaceId, authUserId, externalId: 'own-external' },
    { id: victimId, orgId, workspaceId, authUserId: 'another-auth-user', externalId: 'other-external' },
  ])
  await db.insert(workspaceIntegrations).values([
    { id: aliasId, workspaceId, integrationName: 'identity-fixture', alias: 'personal_probe', connectionStrategy: 'per_user', settings: {} },
    { workspaceId, integrationName: 'kv-store', alias: 'personal_state', connectionStrategy: 'per_user', settings: { persistence: { scope: 'end_user' } } },
    { workspaceId, integrationName: 'storage', alias: 'personal_files', connectionStrategy: 'per_user', settings: { persistence: { scope: 'end_user' } } },
  ])
  const runtime = createMockRuntime()
  for (const [id, externalId, marker] of [[ownId, 'own-credential', 'own-fixture-account'], [victimId, 'victim-credential', 'victim-fixture-account']]) {
    await db.insert(connections).values({ orgId, workspaceId, endUserId: id, externalId, scope: 'USER', integrationName: 'identity-fixture', displayName: marker, type: 'SECRET_TEXT', status: 'ACTIVE', value: await encryptObject({ type: 'SECRET_TEXT', secret_text: marker }, runtime.config.encryptionKey) })
    await db.insert(kvEntries).values({ orgId, contextId: `user:${workspaceId}:${id}`, key: 'private-note', value: marker })
  }
  await db.insert(sessions).values({ id: 'execution-session', userId: authUserId, activeOrganizationId: orgId, token: 'synthetic-cookie', expiresAt: new Date(Date.now() + 120_000) })
  await db.insert(members).values({ id: 'execution-membership', userId: authUserId, organizationId: orgId, role: 'owner' })
  await db.insert(apiKeys).values({ orgId, name: 'Delegated fixture', keyHash: await hashApiKeyForStorage(key), keyPrefix: 'wvz_fixture', permissions: { scope: 'workspace', workspaceIds: [workspaceId] } })
  await db.insert(mcpServers).values([
    { id: serverId, orgId, workspaceId, endUserId: victimId, name: 'Other user MCP', mode: 'CODE', authMode: 'oauth', settings: {} },
    { id: ownServerId, orgId, workspaceId, endUserId: ownId, name: 'Own MCP', mode: 'CODE', authMode: 'oauth', settings: {} },
    { id: sharedServerId, orgId, workspaceId, endUserId: null, name: 'Shared MCP', mode: 'CODE', authMode: 'oauth', settings: {} },
  ])
  for (const mcpServerId of [serverId, ownServerId, sharedServerId]) await db.insert(mcpServerTools).values({ mcpServerId, integrationName: 'identity-fixture', integrationAlias: 'personal_probe', actionName: 'inspect', toolType: 'ACTION', sourceWorkspaceIntegrationId: aliasId })
})
afterAll(async () => {
  await db?.$client.end()
  if (admin) { await admin.execute(sql.raw(`drop schema if exists "${namespace}" cascade`)); await admin.$client.end() }
})

describe.skipIf(!db)('session execution identity at the actual HTTP boundary', () => {
  function app(session = true) {
    const runtime = createMockRuntime(); runtime.db = db!
    return { runtime, app: createTestApp(runtime, session ? { auth } : {}) }
  }
  const headers = { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }
  const body = (endUserId?: string) => ({ workspaceId, integrationName: 'identity-fixture', actionName: 'inspect', integrationAlias: 'personal_probe', ...(endUserId ? { endUserId } : {}), input: {} })
  const protocolBody = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'weavz_call_action', arguments: { id: 'personal_probe.inspect', input: {} } } }

  it('rejects another user’s external identity before credential execution, including for an organization owner', async () => {
    const before = executed.length
    const response = await app().app.request('/api/v1/actions/execute', { method: 'POST', headers, body: JSON.stringify(body('other-external')) })
    expect(response.status, JSON.stringify(await response.clone().json())).toBe(403)
    expect(executed).toHaveLength(before)
  })
  it('rejects another user’s persisted state before reading it', async () => {
    const response = await app().app.request('/api/v1/actions/execute', { method: 'POST', headers, body: JSON.stringify({ workspaceId, integrationName: 'kv-store', integrationAlias: 'personal_state', actionName: 'get', endUserId: 'other-external', input: { key: 'private-note' } }) })
    expect(response.status, JSON.stringify(await response.clone().json())).toBe(403)
    expect(JSON.stringify(await response.json())).not.toContain('victim-fixture-account')
  })
  it('reads account-free state for the correct dashboard or delegated identity', async () => {
    const read = (endUserId: string) => ({ workspaceId, integrationName: 'kv-store', integrationAlias: 'personal_state', actionName: 'get', endUserId, input: { key: 'private-note' } })
    const ownResponse = await app().app.request('/api/v1/actions/execute', { method: 'POST', headers, body: JSON.stringify(read('own-external')) })
    expect(ownResponse.status, JSON.stringify(await ownResponse.clone().json())).toBe(200)
    const ownResult = JSON.stringify(await ownResponse.json())
    expect(ownResult).toContain('own-fixture-account')
    expect(ownResult).not.toContain('victim-fixture-account')

    const delegatedResponse = await app(false).app.request('/api/v1/actions/execute', { method: 'POST', headers: { ...headers, Authorization: `Bearer ${key}` }, body: JSON.stringify(read('other-external')) })
    expect(delegatedResponse.status, JSON.stringify(await delegatedResponse.clone().json())).toBe(200)
    const delegatedResult = JSON.stringify(await delegatedResponse.json())
    expect(delegatedResult).toContain('victim-fixture-account')
    expect(delegatedResult).not.toContain('own-fixture-account')
  })
  it('reads account-free files only from the selected end-user scope', async () => {
    const runtime = createMockRuntime(); runtime.db = db!
    await runtime.storage.put(`storage/${orgId}/user/${workspaceId}/${ownId}/fixture.txt`, 'own-fixture-file')
    await runtime.storage.put(`storage/${orgId}/user/${workspaceId}/${victimId}/fixture.txt`, 'customer-fixture-file')
    const body = (endUserId: string) => ({ workspaceId, integrationName: 'storage', integrationAlias: 'personal_files', actionName: 'read_file', endUserId, input: { path: 'fixture.txt' } })
    const ownResponse = await createTestApp(runtime, { auth }).request('/api/v1/actions/execute', { method: 'POST', headers, body: JSON.stringify(body('own-external')) })
    expect(ownResponse.status, JSON.stringify(await ownResponse.clone().json())).toBe(200)
    expect(JSON.stringify(await ownResponse.json())).toContain('own-fixture-file')
    const denied = await createTestApp(runtime, { auth }).request('/api/v1/actions/execute', { method: 'POST', headers, body: JSON.stringify(body('other-external')) })
    expect(denied.status).toBe(403)
    const delegated = await createTestApp(runtime).request('/api/v1/actions/execute', { method: 'POST', headers: { ...headers, Authorization: `Bearer ${key}` }, body: JSON.stringify(body('other-external')) })
    expect(delegated.status, JSON.stringify(await delegated.clone().json())).toBe(200)
    const result = JSON.stringify(await delegated.json())
    expect(result).toContain('customer-fixture-file')
    expect(result).not.toContain('own-fixture-file')
  })
  it.each([undefined, 'own-external'])('uses the exact signed-in identity for own execution (requested=%s)', async requested => {
    const response = await app().app.request('/api/v1/actions/execute', { method: 'POST', headers, body: JSON.stringify(body(requested)) })
    expect(response.status, JSON.stringify(await response.clone().json())).toBe(200)
    expect(JSON.stringify(await response.json())).toContain('own-fixture-account')
  })
  it('correlates a dashboard test result to its recorded activity', async () => {
    const f = app()
    const pending: Promise<unknown>[] = []
    f.runtime.executionCtx = { waitUntil: (promise: Promise<unknown>) => { pending.push(promise) } } as any
    const requestId = 'fixture-testing-request-123'
    const response = await f.app.request('/api/v1/actions/execute', {
      method: 'POST',
      headers: { ...headers, 'X-Source': 'playground', 'X-Request-ID': requestId },
      body: JSON.stringify(body('own-external')),
    })
    expect(response.status, JSON.stringify(await response.clone().json())).toBe(200)
    await Promise.all(pending)
    const logs = await db!.select().from(schema.activityLog).where(eq(schema.activityLog.type, 'action.executed'))
    const event = logs.find(row => (row.metadata as any)?.requestId === requestId)
    expect(event).toMatchObject({ orgId, workspaceId, userId: authUserId, status: 'success' })
    expect(event?.metadata).toMatchObject({ requestId, source: 'playground', endUserId: ownId })
  })
  it('links a failed dashboard action to the matching scoped activity event', async () => {
    const f = app(), pending: Promise<unknown>[] = []
    f.runtime.executionCtx = { waitUntil: (promise: Promise<unknown>) => { pending.push(promise) } } as any
    const requestId = crypto.randomUUID()
    const response = await f.app.request('/api/v1/actions/execute', {
      method: 'POST', headers: { ...headers, 'X-Source': 'playground', 'X-Request-ID': requestId },
      body: JSON.stringify({ ...body('own-external'), actionName: 'fail_read' }),
    })
    expect(response.status).toBeGreaterThanOrEqual(400)
    await Promise.all(pending)
    const activity = await app().app.request(`/api/v1/activity?requestId=${requestId}&workspaceId=${workspaceId}`, { headers })
    expect(activity.status).toBe(200)
    const events = (await activity.json() as any).events
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ orgId, workspaceId, userId: authUserId, type: 'action.executed', actionName: 'fail_read', status: 'error', metadata: { requestId, source: 'playground', endUserId: ownId } })
  })
  it('cannot override its own resolved identity with another user’s connection external ID', async () => {
    const before = executed.length
    const response = await app().app.request('/api/v1/actions/execute', { method: 'POST', headers, body: JSON.stringify({ ...body(), connectionExternalId: 'victim-credential' }) })
    expect(response.status).toBe(400)
    expect(executed).toHaveLength(before)
    expect(JSON.stringify(await response.json())).not.toContain('victim-fixture-account')
  })
  it.each(['api', 'service'])('preserves explicitly delegated %s end-user execution', async method => {
    const f = app(false)
    const credentials = method === 'api' ? { Authorization: `Bearer ${key}` } : { 'X-Service-Key': f.runtime.config.serviceKey!, 'X-Org-ID': orgId }
    const response = await f.app.request('/api/v1/actions/execute', { method: 'POST', headers: { ...headers, ...credentials }, body: JSON.stringify(body('other-external')) })
    expect(response.status, JSON.stringify(await response.clone().json())).toBe(200)
    expect(JSON.stringify(await response.json())).toContain('victim-fixture-account')
  })
  it('correlates an explicitly referenced delegated API action with its scoped activity', async () => {
    const f = app(false), pending: Promise<unknown>[] = []
    f.runtime.executionCtx = { waitUntil: (promise: Promise<unknown>) => { pending.push(promise) } } as any
    const requestId = crypto.randomUUID()
    const response = await f.app.request('/api/v1/actions/execute', {
      method: 'POST', headers: { ...headers, Authorization: `Bearer ${key}`, 'X-Request-ID': requestId },
      body: JSON.stringify(body('other-external')),
    })
    expect(response.status, JSON.stringify(await response.clone().json())).toBe(200)
    await Promise.all(pending)
    const logs = await db!.select().from(schema.activityLog).where(eq(schema.activityLog.type, 'action.executed'))
    const event = logs.find(row => (row.metadata as any)?.requestId === requestId)
    expect(event).toMatchObject({ orgId, workspaceId, status: 'success' })
    expect(event?.metadata).toMatchObject({ requestId, source: 'api', endUserId: victimId })
    const activity = await app().app.request(`/api/v1/activity?requestId=${requestId}`, { headers })
    expect(activity.status).toBe(200)
    expect((await activity.json() as any).events).toEqual(expect.arrayContaining([expect.objectContaining({ id: event!.id })]))
  })
  it('does not copy an arbitrary API request header into activity metadata', async () => {
    const f = app(false), pending: Promise<unknown>[] = []
    f.runtime.executionCtx = { waitUntil: (promise: Promise<unknown>) => { pending.push(promise) } } as any
    const response = await f.app.request('/api/v1/actions/execute', {
      method: 'POST', headers: { ...headers, Authorization: `Bearer ${key}`, 'X-Request-ID': 'fixture-non-uuid-reference' },
      body: JSON.stringify(body('other-external')),
    })
    expect(response.status, JSON.stringify(await response.clone().json())).toBe(200)
    await Promise.all(pending)
    const logs = await db!.select().from(schema.activityLog).where(eq(schema.activityLog.type, 'action.executed'))
    expect(logs.some(row => (row.metadata as any)?.requestId === 'fixture-non-uuid-reference')).toBe(false)
  })
  it.each(['protocol', 'execute-code'])('denies a session proxying another user’s bound MCP server through %s', async path => {
    const payload = path === 'protocol' ? protocolBody : { code: 'return 1' }
    const response = await app().app.request(`/api/v1/mcp/servers/${serverId}/${path}`, { method: 'POST', headers, body: JSON.stringify(payload) })
    expect(response.status, JSON.stringify(await response.clone().json())).toBe(403)
  })
  it.each([ownServerId, sharedServerId])('uses own personal credentials through the dashboard MCP proxy for server %s', async id => {
    const response = await app().app.request(`/api/v1/mcp/servers/${id}/protocol`, { method: 'POST', headers, body: JSON.stringify(protocolBody) })
    expect(response.status).toBe(200)
    const result = await response.json()
    expect(JSON.stringify(result)).toContain('own-fixture-account')
    expect(JSON.stringify(result)).not.toContain('victim-fixture-account')
  })
  it.each(['api', 'service'])('retains intentional %s delegation through a bound MCP server', async method => {
    const f = app(false)
    const credentials = method === 'api' ? { Authorization: `Bearer ${key}` } : { 'X-Service-Key': f.runtime.config.serviceKey!, 'X-Org-ID': orgId }
    const response = await f.app.request(`/api/v1/mcp/servers/${serverId}/protocol`, { method: 'POST', headers: { ...headers, ...credentials }, body: JSON.stringify(protocolBody) })
    expect(response.status).toBe(200)
    expect(JSON.stringify(await response.json())).toContain('victim-fixture-account')
  })
})
