import { mkdtemp, mkdir, readFile, copyFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import { serve } from '@hono/node-server'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { PoolClient } from 'pg'
import { eq, sql } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { createCfDb } from '../../../packages/core/src/db/client-cloudflare'
import { connections, connectSessions, endUsers, kvEntries, mcpConnectorProfiles, mcpOAuthTokens, mcpOAuthClients, mcpServers, mcpServerTools, workspaceIntegrations, members, organizations, sessions, users, workspaces } from '@weavz/core/db'
import type { Auth } from '@weavz/core/auth'
import { createMockRuntime, createTestApp } from '../helpers'
import { ensureWorkspaceMcpServer } from '../../src/lib/mcp/workspace-server'
import { ensureMcpConnectorProfileForWorkspace } from '../../src/lib/mcp/connector-profile'
import { syncAllWorkspaceIntegrationsToServer } from '../../src/lib/workspace-sync'
import { provisionMcpWorkspaces } from '../../../scripts/mcp-workspaces-rollout.mts'
import { hashToken, validateMcpAuth } from '../../src/lib/mcp/protocol'

const source = process.env.WEAVZ_MCP_WORKSPACES_TEST_DATABASE_URL
const url = source ? new URL(source) : null
if (url && (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.pathname !== '/weavz_mcp_fixture')) throw new Error('A disposable loopback weavz_mcp_fixture database is required')
const name = `wvz_mcp_${crypto.randomUUID().replaceAll('-', '')}`
const admin = url ? createCfDb(url.toString()) : null
if (url) { url.pathname = '/' + name; url.searchParams.delete('options') }
const db = url ? createCfDb(url.toString()) : null
// Pool.end() removes idle clients before their sockets finish closing. Await
// their actual end events before dropping the owned fixture database.
const fixtureClients = new Set<PoolClient>()
db?.$client.on('connect', client => {
  fixtureClients.add(client)
  client.once('end', () => fixtureClients.delete(client))
})
const runtime = createMockRuntime()
if (db) runtime.db = db
const orgId = 'mcp-fixture-org'
const userId = 'mcp-fixture-owner'
const otherUserId = 'mcp-fixture-member'
const legacyWorkspace = '10000000-0000-4000-8000-000000000001'
const legacyPrimary = '20000000-0000-4000-8000-000000000001'
const legacySecondary = '20000000-0000-4000-8000-000000000002'
const legacyUser = '30000000-0000-4000-8000-000000000001'
const folder = fileURLToPath(new URL('../../drizzle/', import.meta.url))
let baselineFolder: string | undefined
let beforeLegacy: unknown
let created = false
const auth = { api: { getSession: async () => ({ session: { id: 'mcp-fixture-session', activeOrganizationId: orgId }, user: { id: userId, name: 'Owner' } }) } } as unknown as Auth
async function rows(query: Parameters<NonNullable<typeof db>['execute']>[0]): Promise<any[]> {
  const value = await db!.execute(query)
  return Array.isArray(value) ? value : value.rows
}
const request = (path: string, method = 'GET', body?: unknown) => createTestApp(runtime, { auth }).request(path, {
  method, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
})

beforeAll(async () => {
  if (!admin || !db) return
  await admin.execute(sql.raw(`create database "${name}"`)); created = true
  baselineFolder = await mkdtemp(join(tmpdir(), 'weavz-mcp-baseline-'))
  await mkdir(join(baselineFolder, 'meta'))
  const journal = JSON.parse(await readFile(join(folder, 'meta/_journal.json'), 'utf8'))
  const baseline = { ...journal, entries: journal.entries.filter((entry: any) => entry.idx < 45) }
  await writeFile(join(baselineFolder, 'meta/_journal.json'), JSON.stringify(baseline))
  for (const entry of baseline.entries) await copyFile(join(folder, entry.tag + '.sql'), join(baselineFolder, entry.tag + '.sql'))
  await migrate(db, { migrationsFolder: baselineFolder })
  await db.insert(organizations).values({ id: orgId, name: 'Synthetic team', slug: 'mcp-fixture' })
  await db.insert(users).values([{ id: userId, name: 'Owner', email: 'owner@example.test' }, { id: otherUserId, name: 'Member', email: 'member@example.test' }])
  await db.insert(members).values([{ id: 'mcp-owner-member', organizationId: orgId, userId, role: 'owner' }, { id: 'mcp-other-member', organizationId: orgId, userId: otherUserId, role: 'member' }])
  await db.insert(sessions).values({ id: 'mcp-fixture-session', userId, token: 'synthetic-session', expiresAt: new Date(Date.now() + 3600_000), activeOrganizationId: orgId })
  await db.insert(workspaces).values({ id: legacyWorkspace, orgId, name: 'Legacy workspace', slug: 'legacy-workspace' })
  await db.insert(endUsers).values({ id: legacyUser, orgId, workspaceId: legacyWorkspace, externalId: 'legacy-person', authUserId: userId })
  await db.execute(sql`insert into mcp_servers(id,org_id,workspace_id,name,mode,auth_mode,end_user_access,created_by,end_user_id,settings)
    values (${legacySecondary},${orgId},${legacyWorkspace},'Legacy tools','TOOLS','bearer','restricted',${userId},${legacyUser},'{"mcpApp":{"enabled":false}}'),
    (${legacyPrimary},${orgId},${legacyWorkspace},'Legacy connector','CODE','oauth','restricted',${userId},${legacyUser},'{"connector":{"enabled":true},"codeMode":{"approvalWaitSeconds":17}}')`)
  beforeLegacy = await rows(sql`select to_jsonb(s) as record from mcp_servers s order by id`)
  await migrate(db, { migrationsFolder: folder })
}, 60_000)

afterAll(async () => {
  const closed = [...fixtureClients].map(client => new Promise<void>(resolve => { client.once('end', resolve) }))
  await db?.$client.end()
  await Promise.all(closed)
  if (admin) {
    if (created) await admin.execute(sql.raw(`drop database if exists "${name}"`))
    await admin.$client.end()
  }
  if (baselineFolder) await rm(baselineFolder, { recursive: true, force: true })
})

describe.skipIf(!db)('MCP Workspaces on migrated PostgreSQL and HTTP', () => {
  it('adopts one endpoint without rewriting any legacy configuration or principal', async () => {
    expect(await rows(sql`select to_jsonb(s) - 'is_canonical' - 'allow_workspace_members' - 'legacy_setup_available' as record from mcp_servers s order by id`)).toEqual(beforeLegacy)
    const servers = await db!.select().from(mcpServers).where(eq(mcpServers.workspaceId, legacyWorkspace))
    expect(servers.filter(server => server.isCanonical).map(server => server.id)).toEqual([legacyPrimary])
    expect(servers.every(server => !server.allowWorkspaceMembers)).toBe(true)
    await migrate(db!, { migrationsFolder: folder })
    expect((await db!.select().from(mcpServers)).length).toBe(2)
  })
  it('switches the canonical tool interface without replacing the server or its access configuration', async () => {
    const createdResponse = await request('/api/v1/workspaces', 'POST', { name: 'Mode selector fixture' })
    expect(createdResponse.status).toBe(201)
    const { workspace } = await createdResponse.json() as any
    const serverId = workspace.mcpServer.id
    const [before] = await db!.select().from(mcpServers).where(eq(mcpServers.id, serverId))
    for (const mode of ['TOOLS', 'CODE']) {
      const changed = await request(`/api/v1/mcp/servers/${serverId}`, 'PATCH', { mode })
      expect(changed.status, await changed.clone().text()).toBe(200)
      const { server } = await changed.json() as any
      expect(server).toMatchObject({ id: serverId, workspaceId: workspace.id, mode, authMode: 'oauth', isCanonical: true })
      expect(server.mcpEndpoint).toBe(workspace.mcpServer.mcpEndpoint)
      const [after] = await db!.select().from(mcpServers).where(eq(mcpServers.id, serverId))
      for (const field of ['orgId', 'workspaceId', 'createdBy', 'endUserId', 'authMode', 'bearerTokenHash', 'allowWorkspaceMembers', 'endUserAccess', 'settings'] as const) {
        expect(after[field], field).toEqual(before[field])
      }
    }
    expect((await request(`/api/v1/mcp/servers/${serverId}`, 'PATCH', { mode: 'UNKNOWN' })).status).toBe(400)
    const persisted = await request(`/api/v1/mcp/servers/${serverId}`)
    expect((await persisted.json() as any).server.mode).toBe('CODE')
    expect((await db!.select().from(mcpServers).where(eq(mcpServers.workspaceId, workspace.id)))).toHaveLength(1)
  })
  it('creates its endpoint from a name alone, reuses legacy POST and only cascades explicit workspace deletion', async () => {
    const response = await request('/api/v1/workspaces', 'POST', { name: 'New MCP Workspace' })
    expect(response.status, await response.clone().text()).toBe(201)
    const { workspace } = await response.json() as any
    expect(workspace.slug).toMatch(/^new-mcp-workspace-[a-f0-9]{8}$/)
    expect(workspace.mcpServer).toMatchObject({ mode: 'TOOLS', authMode: 'oauth', endUserAccess: 'restricted', allowWorkspaceMembers: true })
    expect(workspace.mcpServer.mcpEndpoint).toBe(`http://localhost:3000/mcp/srv_${workspace.mcpServer.id}`)
    expect((await request(`/api/v1/workspaces/${workspace.id}`, 'PATCH', { name: 'Renamed MCP Workspace' })).status).toBe(200)
    expect((await db!.select().from(mcpServers).where(eq(mcpServers.id, workspace.mcpServer.id)))[0].name).toBe('Renamed MCP Workspace')
    const duplicate = await request('/api/v1/mcp/servers', 'POST', { name: 'Old SDK name', workspaceId: workspace.id })
    expect(duplicate.status, await duplicate.clone().text()).toBe(201)
    const configured = await duplicate.json() as any
    expect(configured.server.id).toBe(workspace.mcpServer.id)
    expect(configured.server.mode).toBe('TOOLS')
    expect(configured.server).not.toHaveProperty('legacySetupAvailable')
    expect((await request(`/api/v1/workspaces/${workspace.id}`, 'PATCH', { name: 'New workspace name' })).status).toBe(200)
    expect((await db!.select().from(mcpServers).where(eq(mcpServers.id, workspace.mcpServer.id)))[0].name).toBe('Old SDK name')
    const reused = await request('/api/v1/mcp/servers', 'POST', { name: 'Old SDK name', workspaceId: workspace.id, mode: 'TOOLS' })
    expect(reused.status).toBe(200)
    const mismatch = await request('/api/v1/mcp/servers', 'POST', { name: 'Old SDK name', workspaceId: workspace.id, mode: 'CODE' })
    expect(mismatch.status).toBe(409)
    expect((await mismatch.json() as any).code).toBe('MCP_WORKSPACE_ALREADY_CONFIGURED')
    expect(await db!.select().from(mcpServers).where(eq(mcpServers.workspaceId, workspace.id))).toHaveLength(1)
    expect((await request(`/api/v1/mcp/servers/${workspace.mcpServer.id}`, 'DELETE')).status).toBe(409)
    expect((await request(`/api/v1/workspaces/${workspace.id}`, 'DELETE')).status).toBe(200)
    expect(await db!.select().from(mcpServers).where(eq(mcpServers.workspaceId, workspace.id))).toHaveLength(0)
  })
  it('discovers and executes an account-free tool on a new default endpoint', async () => {
    const response = await request('/api/v1/workspaces', 'POST', { name: 'Tool mode first use' })
    expect(response.status, await response.clone().text()).toBe(201)
    const { workspace } = await response.json() as any
    expect(workspace.mcpServer.mode).toBe('TOOLS')
    const [identity] = await db!.insert(endUsers).values({ orgId, workspaceId: workspace.id, externalId: 'tool-mode-user', authUserId: userId }).returning()
    await db!.insert(workspaceIntegrations).values({ workspaceId: workspace.id, integrationName: 'kv-store', alias: 'private_state', connectionStrategy: 'per_user', enabledActions: ['get'], settings: { persistence: { scope: 'end_user' } } })
    await syncAllWorkspaceIntegrationsToServer(db!, workspace.id, workspace.mcpServer.id)
    const token = 'mcpo_synthetic_tool_mode_first_use'
    await db!.insert(mcpOAuthTokens).values({ orgId, workspaceId: workspace.id, mcpServerId: workspace.mcpServer.id, endUserId: identity.id, tokenHash: await hashToken(token), tokenPrefix: 'mcpo_synthetic', expiresAt: new Date(Date.now() + 60_000), scopes: ['mcp:tools'] })
    const app = createTestApp(runtime, { auth })
    const rpc = (method: string, params: unknown) => app.request(`/mcp/srv_${workspace.mcpServer.id}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    })
    const list = await rpc('tools/list', {})
    expect(list.status, await list.clone().text()).toBe(200)
    const discovery = await list.json() as any
    expect(discovery.result.tools.map((tool: any) => tool.name)).toContain('private_state__get')
    expect(discovery.result.tools.map((tool: any) => tool.name)).not.toContain('weavz_execute')
    const call = await rpc('tools/call', { name: 'private_state__get', arguments: { key: 'first-use-fixture' } })
    expect(call.status, await call.clone().text()).toBe(200)
    const result = await call.json() as any
    expect(result.error).toBeUndefined()
    expect(result.result.isError, JSON.stringify(result)).not.toBe(true)
  })

  it('serializes concurrent provisioning and isolates multiple people and providers on one endpoint', async () => {
    const [workspace] = await db!.insert(workspaces).values({ orgId, name: 'Concurrent workspace', slug: 'concurrent-workspace' }).returning()
    const endpoints = await Promise.all(Array.from({ length: 8 }, () => db!.transaction(tx => ensureWorkspaceMcpServer(tx, { orgId, workspaceId: workspace.id }))))
    expect(new Set(endpoints.map(endpoint => endpoint.id)).size).toBe(1)
    const bundles = await Promise.all([
      ensureMcpConnectorProfileForWorkspace(runtime, { provider: 'claude', authUserId: userId, workspaceId: workspace.id }),
      ensureMcpConnectorProfileForWorkspace(runtime, { provider: 'chatgpt', authUserId: otherUserId, workspaceId: workspace.id }),
      ensureMcpConnectorProfileForWorkspace(runtime, { provider: 'cursor', authUserId: userId, workspaceId: workspace.id }),
    ])
    expect(new Set(bundles.map(bundle => bundle.server.id)).size).toBe(1)
    expect(bundles[0].endUser.id).not.toBe(bundles[1].endUser.id)
    expect(bundles[0].endUser.id).toBe(bundles[2].endUser.id)
    expect(bundles.every(bundle => bundle.server.endUserId === null)).toBe(true)
    expect((await db!.select().from(mcpServers).where(eq(mcpServers.id, endpoints[0].id)))[0].legacySetupAvailable).toBe(false)
    const [beforeRetry] = await db!.select().from(mcpServers).where(eq(mcpServers.id, endpoints[0].id))
    const retry = await request('/api/v1/mcp/servers', 'POST', { name: 'Retry', workspaceId: workspace.id, mode: 'TOOLS' })
    expect(retry.status).toBe(200)
    expect((await db!.select().from(mcpServers).where(eq(mcpServers.id, endpoints[0].id)))[0]).toEqual(beforeRetry)
    const overwrite = await request('/api/v1/mcp/servers', 'POST', { name: 'Overwrite', workspaceId: workspace.id, mode: 'CODE' })
    expect(overwrite.status).toBe(409)
    expect(await db!.select().from(mcpConnectorProfiles).where(eq(mcpConnectorProfiles.workspaceId, workspace.id))).toHaveLength(3)
    for (const [index, bundle] of bundles.entries()) {
      const token = `mcpo_synthetic_workspace_${index}`
      await db!.insert(mcpOAuthTokens).values({ orgId, workspaceId: workspace.id, mcpServerId: bundle.server.id, endUserId: bundle.endUser.id, tokenHash: await hashToken(token), tokenPrefix: 'mcpo_synthetic', expiresAt: new Date(Date.now() + 60_000) })
      const validated = await validateMcpAuth(db!, bundle.server.id, token)
      expect(validated?.server.endUserId).toBe(bundle.endUser.id)
      expect(validated?.endUserId).toBe(bundle.endUser.id)
      expect(await validateMcpAuth(db!, legacyPrimary, token)).toBeNull()
    }
  })
  it('does not expand restricted legacy access, cross tenants or cascade endpoint deletion from an identity', async () => {
    await expect(ensureMcpConnectorProfileForWorkspace(runtime, { provider: 'chatgpt', authUserId: otherUserId, workspaceId: legacyWorkspace })).rejects.toThrow('requires a pre-added end user')
    await expect(db!.transaction(tx => ensureWorkspaceMcpServer(tx, { orgId: 'foreign-org', workspaceId: legacyWorkspace }))).rejects.toThrow('not found')
    await expect(db!.delete(mcpServers).where(eq(mcpServers.id, legacyPrimary))).rejects.toThrow()
    await expect(db!.delete(endUsers).where(eq(endUsers.id, legacyUser))).rejects.toThrow()
    expect((await db!.select().from(mcpServers).where(eq(mcpServers.id, legacyPrimary)))[0].endUserId).toBe(legacyUser)
  })
  it('allows only one initial legacy configuration under concurrent HTTP requests', async () => {
    const [workspace] = await db!.insert(workspaces).values({ orgId, name: 'Legacy race', slug: 'legacy-race' }).returning()
    const primary = await db!.transaction(tx => ensureWorkspaceMcpServer(tx, { orgId, workspaceId: workspace.id }))
    const attempts = await Promise.all([
      request('/api/v1/mcp/servers', 'POST', { name: 'Tools request', workspaceId: workspace.id, mode: 'TOOLS' }),
      request('/api/v1/mcp/servers', 'POST', { name: 'Code request', workspaceId: workspace.id, mode: 'CODE' }),
    ])
    expect(attempts.map(response => response.status).sort()).toEqual([201, 409])
    const endpoints = await db!.select().from(mcpServers).where(eq(mcpServers.workspaceId, workspace.id))
    expect(endpoints).toHaveLength(1)
    expect(endpoints[0]).toMatchObject({ id: primary.id, isCanonical: true, legacySetupAvailable: false })
  })

  it.each(['POST', 'PATCH', 'DELETE'])('closes initial legacy setup before a manual tool %s', async method => {
    const { workspace } = await (await request('/api/v1/workspaces', 'POST', { name: `Manual tool ${method}` })).json() as any
    const serverId = workspace.mcpServer.id
    const [tool] = method === 'POST' ? [] : await db!.insert(mcpServerTools).values({ mcpServerId: serverId, integrationName: 'kv-store', integrationAlias: 'private_state', actionName: 'get' }).returning()
    const path = `/api/v1/mcp/servers/${serverId}/tools${tool ? '/' + tool.id : ''}`
    const body = method === 'POST' ? { integrationName: 'kv-store', integrationAlias: 'private_state', actionName: 'get' } : method === 'PATCH' ? { description: 'Deliberately configured tool' } : undefined
    const changed = await request(path, method, body)
    expect(changed.status, await changed.clone().text()).toBe(method === 'POST' ? 201 : 200)
    expect((await db!.select().from(mcpServers).where(eq(mcpServers.id, serverId)))[0].legacySetupAvailable).toBe(false)
    const [beforeRetry] = await db!.select().from(mcpServers).where(eq(mcpServers.id, serverId))
    const retry = await request('/api/v1/mcp/servers', 'POST', { name: 'Legacy retry', workspaceId: workspace.id, mode: 'TOOLS' })
    expect(retry.status).toBe(200)
    expect((await db!.select().from(mcpServers).where(eq(mcpServers.id, serverId)))[0]).toEqual(beforeRetry)
    const overwrite = await request('/api/v1/mcp/servers', 'POST', { name: 'Legacy attempt', workspaceId: workspace.id, mode: 'CODE' })
    expect(overwrite.status).toBe(409)
    expect((await db!.select().from(mcpServers).where(eq(mcpServers.id, serverId)))[0].mode).toBe('TOOLS')
  })

  it('takes an account-free builder app through delegated customer testing and activity', async () => {
    const created = await request('/api/v1/workspaces', 'POST', { name: 'Builder first-use fixture' })
    expect(created.status, await created.clone().text()).toBe(201)
    const { workspace } = await created.json() as any
    const configured = await request(`/api/v1/workspaces/${workspace.id}/integrations`, 'POST', {
      integrationName: 'kv-store', alias: 'customer_state', connectionStrategy: 'per_user', enabledActions: ['get'],
      settings: { persistence: { scope: 'end_user' } },
    })
    expect(configured.status, await configured.clone().text()).toBe(201)
    const { integration } = await configured.json() as any
    expect(integration).toMatchObject({ alias: 'customer_state', integrationName: 'kv-store', connectionStrategy: 'per_user' })
    const customerResponse = await request('/api/v1/end-users', 'POST', { workspaceId: workspace.id, externalId: 'builder-fixture-customer', displayName: 'Fixture customer' })
    expect(customerResponse.status, await customerResponse.clone().text()).toBe(201)
    const { endUser: customer } = await customerResponse.json() as any
    const otherResponse = await request('/api/v1/end-users', 'POST', { workspaceId: workspace.id, externalId: 'builder-other-customer', displayName: 'Other fixture customer' })
    expect(otherResponse.status, await otherResponse.clone().text()).toBe(201)
    const { endUser: otherCustomer } = await otherResponse.json() as any
    await db!.insert(kvEntries).values([
      { orgId, contextId: `user:${workspace.id}:${customer.id}`, key: 'fixture-read', value: 'selected-customer-state' },
      { orgId, contextId: `user:${workspace.id}:${otherCustomer.id}`, key: 'fixture-read', value: 'other-customer-state' },
    ])
    expect(await db!.select().from(connections).where(eq(connections.workspaceId, workspace.id))).toHaveLength(0)
    expect(await db!.select().from(connectSessions).where(eq(connectSessions.workspaceId, workspace.id))).toHaveLength(0)
    const keyResponse = await request('/api/v1/api-keys', 'POST', { name: 'Builder test key', permissions: { scope: 'workspace', workspaceIds: [workspace.id] } })
    expect(keyResponse.status, await keyResponse.clone().text()).toBe(201)
    const { plainKey } = await keyResponse.json() as any
    const action = { workspaceId: workspace.id, integrationName: 'kv-store', integrationAlias: 'customer_state', actionName: 'get', endUserId: 'builder-fixture-customer', input: { key: 'fixture-read' } }
    const forbidden = await request('/api/v1/actions/execute', 'POST', action)
    expect(forbidden.status).toBe(403)
    const pending: Promise<unknown>[] = []
    const previousExecutionCtx = runtime.executionCtx
    runtime.executionCtx = { waitUntil: (promise: Promise<unknown>) => { pending.push(promise) } } as any
    const requestId = crypto.randomUUID()
    try {
      const backend = createTestApp(runtime)
      const response = await backend.request('/api/v1/actions/execute', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${plainKey}`, 'X-Request-ID': requestId }, body: JSON.stringify(action) })
      expect(response.status, await response.clone().text()).toBe(200)
      const result = JSON.stringify(await response.json())
      expect(result).toContain('selected-customer-state')
      expect(result).not.toContain('other-customer-state')
      await Promise.all(pending)
      const activity = await (await request(`/api/v1/activity?workspaceId=${workspace.id}&requestId=${requestId}`)).json() as any
      expect(activity.events).toEqual([expect.objectContaining({ workspaceId: workspace.id, actionName: 'get', status: 'success' })])
    } finally {
      runtime.executionCtx = previousExecutionCtx
    }
  })

  it('completes direct workspace OAuth for members, binds a real token and denies outsiders', async () => {
    const [workspace] = await db!.insert(workspaces).values({ orgId, name: 'OAuth workspace', slug: 'oauth-workspace' }).returning()
    const server = await db!.transaction(tx => ensureWorkspaceMcpServer(tx, { orgId, workspaceId: workspace.id }))
    await db!.update(mcpServers).set({ mode: 'CODE' }).where(eq(mcpServers.id, server.id))
    const redirectUri = 'http://127.0.0.1:9578/callback'
    const resource = `http://localhost:3000/mcp/srv_${server.id}`
    await db!.insert(mcpOAuthClients).values({ clientId: 'fixture-client', clientName: 'Synthetic MCP client', redirectUris: [redirectUri], grantTypes: ['authorization_code', 'refresh_token'], responseTypes: ['code'], scopes: ['mcp:tools', 'mcp:code'] })
    const verifier = 'fixture-verifier-abcdefghijklmnopqrstuvwxyz-0123456789'
    const challenge = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))))).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
    const params = new URLSearchParams({ response_type: 'code', client_id: 'fixture-client', redirect_uri: redirectUri, resource, code_challenge: challenge, code_challenge_method: 'S256', scope: 'mcp:tools mcp:code', state: 'synthetic-state' })
    const app = createTestApp(runtime, { auth })
    async function consent(currentApp: ReturnType<typeof createTestApp>, decision = 'approve', options: { tamperToken?: boolean; changeReturn?: (url: URL) => void; omitState?: boolean } = {}) {
      const requestParams = new URLSearchParams(params)
      if (options.omitState) requestParams.delete('state')
      const page = await currentApp.request(`/oauth/authorize?${requestParams}`)
      expect(page.status, await page.clone().text()).toBe(200)
      const html = await page.text()
      const field = (name: string) => html.match(new RegExp(`name="${name}" value="([^\"]+)"`))![1].replaceAll('&amp;', '&').replaceAll('&#39;', "'").replaceAll('&quot;', '"')
      const returnUrl = new URL(field('return_url'))
      options.changeReturn?.(returnUrl)
      return currentApp.request('/oauth/authorize', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ return_url: returnUrl.toString(), consent_token: options.tamperToken ? 'invalid-consent' : field('consent_token'), decision }) })
    }
    const forgedDenial = await consent(app, 'deny', { tamperToken: true })
    expect(forgedDenial.status).toBe(400)
    expect(forgedDenial.headers.get('location')).toBeNull()
    const alteredState = await consent(app, 'deny', { changeReturn: url => url.searchParams.set('state', 'changed-state') })
    expect(alteredState.status).toBe(400)
    expect(alteredState.headers.get('location')).toBeNull()
    const alteredRedirect = await consent(app, 'deny', { changeReturn: url => url.searchParams.set('redirect_uri', 'http://127.0.0.1:9579/other') })
    expect(alteredRedirect.status).toBe(400)
    expect(alteredRedirect.headers.get('location')).toBeNull()
    const withoutState = await consent(app, 'deny', { omitState: true })
    expect(withoutState.status).toBe(302)
    expect(new URL(withoutState.headers.get('location')!).searchParams.has('state')).toBe(false)
    const rejected = await consent(app, 'deny')
    expect(rejected.status).toBe(302)
    const denial = new URL(rejected.headers.get('location')!)
    expect(denial.origin + denial.pathname).toBe(redirectUri)
    expect(denial.searchParams.get('error')).toBe('access_denied')
    expect(denial.searchParams.get('state')).toBe('synthetic-state')
    expect(denial.searchParams.has('code')).toBe(false)
    const approved = await consent(app)
    expect(approved.status, await approved.clone().text()).toBe(302)
    const callback = new URL(approved.headers.get('location')!)
    expect(callback.searchParams.get('state')).toBe('synthetic-state')
    const exchange = await app.request('/oauth/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', client_id: 'fixture-client', redirect_uri: redirectUri, resource, code: callback.searchParams.get('code')!, code_verifier: verifier }) })
    expect(exchange.status, await exchange.clone().text()).toBe(200)
    const token = await exchange.json() as any
    const validated = await validateMcpAuth(db!, server.id, token.access_token)
    expect(validated?.server.workspaceId).toBe(workspace.id)
    const [identity] = await db!.select().from(endUsers).where(eq(endUsers.id, validated!.endUserId!))
    expect(identity.authUserId).toBe(userId)
    const protocol = await app.request(`/mcp/srv_${server.id}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${token.access_token}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    })
    expect(protocol.status, await protocol.clone().text()).toBe(200)
    const discovery = await protocol.json() as any
    expect(discovery.result.tools.map((tool: any) => tool.name)).toContain('weavz_search')
    expect(discovery.result.tools.map((tool: any) => tool.name)).toContain('weavz_execute')

    // Optional installed-client check: the only credential is the synthetic token
    // minted above and all client state is confined to a temporary directory.
    if (process.env.WEAVZ_OPENCODE_BIN) {
      const clientDir = await mkdtemp(join(tmpdir(), 'weavz-opencode-fixture-'))
      const methods: string[] = []
      const paths: string[] = []
      let clientAuthorizationUrl = ''
      let clientAuthorization = ''
      let discoveredTools: string[] = []
      const httpServer = serve({ hostname: '127.0.0.1', port: 0, fetch: async req => {
        paths.push(`${req.method} ${new URL(req.url).pathname}`)
        if (req.method === 'GET' && new URL(req.url).pathname === '/oauth/authorize') clientAuthorizationUrl = req.url
        const message = req.method === 'POST' ? await req.clone().json().catch(() => null) as any : null
        if (message?.method) methods.push(message.method)
        if (message?.method === 'tools/list') clientAuthorization = req.headers.get('authorization') ?? ''
        const response = await app.fetch(req)
        if (message?.method === 'tools/list' && response.ok) {
          const payload = await response.clone().json().catch(() => null) as any
          discoveredTools = payload?.result?.tools?.map((tool: any) => tool.name) ?? []
        }
        return response
      } })
      try {
        if (!httpServer.listening) await new Promise<void>(resolve => httpServer.once('listening', resolve))
        const address = httpServer.address()
        if (!address || typeof address === 'string') throw new Error('Fixture server did not bind a local port')
        for (const subdir of ['project', 'config', 'data', 'cache', 'state']) await mkdir(join(clientDir, subdir))
        await writeFile(join(clientDir, 'project', 'opencode.json'), JSON.stringify({ mcp: { weavz_fixture: { type: 'remote', url: `http://127.0.0.1:${address.port}/mcp/srv_${server.id}`, enabled: true, headers: { Authorization: `Bearer ${token.access_token}` } } } }), { mode: 0o600 })
        const { stdout } = await promisify(execFile)(process.env.WEAVZ_OPENCODE_BIN, ['mcp', 'list', '--pure'], {
          cwd: join(clientDir, 'project'), timeout: 20_000,
          env: { PATH: '/usr/bin:/bin:/opt/homebrew/bin', XDG_CONFIG_HOME: join(clientDir, 'config'), XDG_DATA_HOME: join(clientDir, 'data'), XDG_CACHE_HOME: join(clientDir, 'cache'), XDG_STATE_HOME: join(clientDir, 'state'), OPENCODE_DISABLE_AUTOUPDATE: '1', OPENCODE_DISABLE_MODELS_FETCH: '1' },
        })
        expect(stdout).toMatch(/weavz_fixture.*connected/)
        expect(methods).toContain('initialize')
        expect(methods).toContain('tools/list')
        expect(discoveredTools).toEqual(expect.arrayContaining(['weavz_search', 'weavz_execute']))

        if (process.env.WEAVZ_OPENCODE_OAUTH_TEST === '1') {
          const localOrigin = `http://127.0.0.1:${address.port}`
          const originalPublicUrl = runtime.config.publicUrl
          runtime.config.publicUrl = localOrigin
          const existingTokenIds = new Set((await db!.select({ id: mcpOAuthTokens.id }).from(mcpOAuthTokens)).map(row => row.id))
          const added = await request('/api/v1/personal/apps/connect', 'POST', { workspaceId: workspace.id, integrationName: 'kv-store', connectionStrategy: 'per_user' })
          expect(added.status, await added.clone().text()).toBe(200)
          const addedBody = await added.json() as any
          expect(addedBody).toMatchObject({ ready: true, app: { alias: 'kv-store' } })
          const listedApps = await (await request(`/api/v1/personal/apps?workspaceId=${workspace.id}&tab=connected`)).json() as any
          expect(listedApps.apps).toEqual(expect.arrayContaining([expect.objectContaining({ integrationName: 'kv-store', requiresConnection: false, connected: true })]))
          expect(await db!.select().from(connections).where(eq(connections.workspaceId, workspace.id))).toHaveLength(0)
          expect(await db!.select().from(connectSessions).where(eq(connectSessions.workspaceId, workspace.id))).toHaveLength(0)
          const firstSuccessPath = `/api/v1/personal/first-success?workspaceId=${workspace.id}`
          expect(await (await request(firstSuccessPath)).json()).toEqual({ verified: false })
          await writeFile(join(clientDir, 'project', 'opencode.json'), JSON.stringify({ mcp: { weavz_fixture: { type: 'remote', url: `${localOrigin}/mcp/weavz`, enabled: true } } }), { mode: 0o600 })
          const clientEnv = { PATH: '/usr/bin:/bin:/opt/homebrew/bin', XDG_CONFIG_HOME: join(clientDir, 'config'), XDG_DATA_HOME: join(clientDir, 'data'), XDG_CACHE_HOME: join(clientDir, 'cache'), XDG_STATE_HOME: join(clientDir, 'state'), OPENCODE_DISABLE_AUTOUPDATE: '1', OPENCODE_DISABLE_MODELS_FETCH: '1' }
          async function authorizeClient(decision: 'approve' | 'deny') {
            clientAuthorizationUrl = ''
            const child = spawn(process.env.WEAVZ_OPENCODE_BIN!, ['mcp', 'auth', 'weavz_fixture', '--pure'], { cwd: join(clientDir, 'project'), env: clientEnv, stdio: ['ignore', 'pipe', 'pipe'] })
            child.stdout.resume()
            child.stderr.resume()
            const exited = new Promise<number | null>((resolve, reject) => { child.once('error', reject); child.once('exit', resolve) })
            try {
              for (let attempt = 0; attempt < 150 && !clientAuthorizationUrl; attempt++) {
                if (child.exitCode !== null) throw new Error('OpenCode OAuth exited before opening authorization')
                await new Promise(resolve => setTimeout(resolve, 100))
              }
              if (!clientAuthorizationUrl) throw new Error(`OpenCode OAuth did not request local authorization. Paths: ${paths.join(', ')}`)
              const chooser = await fetch(clientAuthorizationUrl)
              expect(chooser.status).toBe(200)
              const chooserHtml = await chooser.text()
              expect(chooserHtml).toContain('Choose a workspace')
              expect(chooserHtml).toContain('OAuth workspace')
              expect(chooserHtml).toContain('Legacy workspace')
              const selected = new URL(clientAuthorizationUrl)
              selected.searchParams.set('workspace_id', workspace.id)
              const page = await fetch(selected)
              expect(page.status).toBe(200)
              const html = await page.text()
              const consentField = (name: string) => html.match(new RegExp(`name="${name}" value="([^\"]+)"`))![1].replaceAll('&amp;', '&').replaceAll('&#39;', "'").replaceAll('&quot;', '"')
              const approved = await fetch(`${localOrigin}/oauth/authorize`, { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ return_url: consentField('return_url'), consent_token: consentField('consent_token'), decision }) })
              expect(approved.status).toBe(302)
              const callback = new URL(approved.headers.get('location')!)
              expect(['localhost', '127.0.0.1', '[::1]']).toContain(callback.hostname)
              if (decision === 'deny') expect(callback.searchParams.get('error')).toBe('access_denied')
              await fetch(callback)
              const exitStatus = await Promise.race([exited, new Promise(resolve => setTimeout(() => resolve('timeout'), 15_000))])
              expect(exitStatus).not.toBe('timeout')
              if (decision === 'approve') expect(exitStatus).toBe(0)
            } finally { child.kill() }
          }
          try {
            await authorizeClient('deny')
            const afterDenial = (await db!.select({ id: mcpOAuthTokens.id }).from(mcpOAuthTokens)).filter(row => !existingTokenIds.has(row.id))
            expect(afterDenial).toHaveLength(0)
            expect(await (await request(firstSuccessPath)).json()).toEqual({ verified: false })
            const deniedList = await promisify(execFile)(process.env.WEAVZ_OPENCODE_BIN, ['mcp', 'list', '--pure'], { cwd: join(clientDir, 'project'), timeout: 20_000, env: clientEnv })
            expect(deniedList.stdout).not.toMatch(/✓.*weavz_fixture.*connected/)
            await authorizeClient('approve')
            expect(paths).toContain('POST /oauth/register')
            expect(paths).toContain('POST /oauth/token')
            const newTokens = (await db!.select({ id: mcpOAuthTokens.id, workspaceId: mcpOAuthTokens.workspaceId, endUserId: mcpOAuthTokens.endUserId }).from(mcpOAuthTokens)).filter(row => !existingTokenIds.has(row.id))
            expect(newTokens.length).toBeGreaterThan(0)
            expect(newTokens.every(row => row.workspaceId === workspace.id && row.endUserId === identity.id)).toBe(true)
            methods.length = 0
            discoveredTools = []
            clientAuthorization = ''
            const listed = await promisify(execFile)(process.env.WEAVZ_OPENCODE_BIN, ['mcp', 'list', '--pure'], { cwd: join(clientDir, 'project'), timeout: 20_000, env: clientEnv })
            expect(listed.stdout).toMatch(/weavz_fixture.*connected/)
            expect(methods).toContain('tools/list')
            expect(discoveredTools).toEqual(expect.arrayContaining(['weavz_search', 'weavz_execute']))
            expect(Boolean(clientAuthorization)).toBe(true)
            const pending: Promise<unknown>[] = []
            const previousExecutionCtx = runtime.executionCtx
            runtime.executionCtx = { waitUntil: (promise: Promise<unknown>) => { pending.push(promise) } } as any
            try {
              // Replay the fixture client's in-memory credential, without printing it,
              // for a read-only action against account-free synthetic data.
              const response = await app.request('/mcp/weavz', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: clientAuthorization }, body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'weavz_execute', arguments: { code: 'return await weavz.kv_store.get({ key: "first-use-fixture" });' } } }) })
              expect(response.status).toBe(200)
              const result = await response.json() as any
              expect(result.error).toBeUndefined()
              expect(result.result.isError).not.toBe(true)
              await Promise.all(pending)
            } finally {
              runtime.executionCtx = previousExecutionCtx
            }
            const success = await (await request(firstSuccessPath)).json() as any
            expect(success).toMatchObject({ verified: true, eventId: expect.any(String) })
            const activity = await (await request(`/api/v1/activity?eventId=${success.eventId}`)).json() as any
            expect(activity.events).toEqual([expect.objectContaining({ id: success.eventId, workspaceId: workspace.id, type: 'mcp.code_executed', status: 'success' })])
          } finally {
            runtime.config.publicUrl = originalPublicUrl
          }
        }
      } finally {
        httpServer.closeAllConnections()
        await new Promise<void>((resolve, reject) => httpServer.close(error => error ? reject(error) : resolve()))
        await rm(clientDir, { recursive: true, force: true })
      }
    }

    expect((await db!.select().from(mcpServers).where(eq(mcpServers.id, server.id)))[0]).toMatchObject({ endUserId: null, legacySetupAvailable: false })
    await db!.insert(users).values({ id: 'oauth-outsider', name: 'Outside', email: 'outside@example.test' })
    const outsiderAuth = { api: { getSession: async () => ({ session: { id: 'outside-session' }, user: { id: 'oauth-outsider', name: 'Outside' } }) } } as unknown as Auth
    const denied = await consent(createTestApp(runtime, { auth: outsiderAuth }))
    expect(denied.status).toBe(403)
    expect(await db!.select().from(endUsers).where(eq(endUsers.authUserId, 'oauth-outsider'))).toHaveLength(0)
  }, 60_000)

  it('rehearses the idempotent rollout backfill without broadening tool access or erasing presets', async () => {
    const [workspace] = await db!.insert(workspaces).values({ orgId, name: 'Backfill workspace', slug: 'backfill-workspace' }).returning()
    await db!.insert(workspaceIntegrations).values({ workspaceId: workspace.id, integrationName: 'storage', alias: 'files', connectionStrategy: 'per_user', enabledActions: ['read_file'] })
    const [legacyTool] = await db!.insert(mcpServerTools).values({ mcpServerId: legacyPrimary, integrationName: 'storage', integrationAlias: 'legacy_files', actionName: 'read_file', inputDefaults: { path: 'retained.txt' }, partialIds: ['retained-preset'] }).returning()
    const beforeTokens = await db!.select().from(mcpOAuthTokens)
    await provisionMcpWorkspaces(db!)
    await provisionMcpWorkspaces(db!)
    const endpoints = await db!.select().from(mcpServers).where(eq(mcpServers.workspaceId, workspace.id))
    expect(endpoints).toHaveLength(1)
    expect(endpoints[0]).toMatchObject({ isCanonical: true, endUserId: null, allowWorkspaceMembers: true })
    const tools = await db!.select().from(mcpServerTools).where(eq(mcpServerTools.mcpServerId, endpoints[0].id))
    expect(tools.map(tool => tool.actionName)).toEqual(['read_file'])
    expect((await db!.select().from(mcpServerTools).where(eq(mcpServerTools.id, legacyTool.id)))[0]).toEqual(legacyTool)
    expect(await db!.select().from(mcpOAuthTokens)).toEqual(beforeTokens)
  })

  it('allows a member to use their own scoped token while denying endpoint changes and impersonation', async () => {
    const [workspace] = await db!.select().from(workspaces).where(eq(workspaces.slug, 'concurrent-workspace'))
    const [server] = await db!.select().from(mcpServers).where(eq(mcpServers.workspaceId, workspace.id))
    const identities = await db!.select().from(endUsers).where(eq(endUsers.workspaceId, workspace.id))
    const own = identities.find(identity => identity.authUserId === otherUserId)!
    const someoneElse = identities.find(identity => identity.authUserId === userId)!
    await db!.insert(sessions).values({ id: 'member-session', userId: otherUserId, token: 'synthetic-member-session', expiresAt: new Date(Date.now() + 60_000), activeOrganizationId: orgId })
    const memberAuth = { api: { getSession: async () => ({ session: { id: 'member-session' }, user: { id: otherUserId, name: 'Member' } }) } } as unknown as Auth
    const app = createTestApp(runtime, { auth: memberAuth })
    const headers = { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }
    expect((await app.request(`/api/v1/workspaces/${workspace.id}`)).status).toBe(200)
    const edit = await app.request(`/api/v1/mcp/servers/${server.id}`, { method: 'PATCH', headers, body: JSON.stringify({ endUserAccess: 'open' }) })
    expect(edit.status).toBe(403)
    expect((await edit.json() as any).code).toBe('ORG_MANAGER_REQUIRED')
    const ownToken = await app.request(`/api/v1/workspaces/${workspace.id}/access-tokens`, { method: 'POST', headers, body: JSON.stringify({ endUserId: own.externalId, scopes: ['mcp:tools'] }) })
    expect(ownToken.status, await ownToken.clone().text()).toBe(201)
    const token = await ownToken.json() as any
    expect((await validateMcpAuth(db!, server.id, token.accessToken))?.endUserId).toBe(own.id)
    const impersonation = await app.request(`/api/v1/workspaces/${workspace.id}/access-tokens`, { method: 'POST', headers, body: JSON.stringify({ endUserId: someoneElse.externalId }) })
    expect(impersonation.status).toBe(403)
    expect((await db!.select().from(mcpServers).where(eq(mcpServers.id, server.id)))[0].endUserAccess).toBe('restricted')
  })

  it('executes private KV calls for two people through one MCP endpoint without sharing state', async () => {
    const [workspace] = await db!.select().from(workspaces).where(eq(workspaces.slug, 'concurrent-workspace'))
    const [server] = await db!.select().from(mcpServers).where(eq(mcpServers.workspaceId, workspace.id))
    await db!.update(mcpServers).set({ mode: 'CODE' }).where(eq(mcpServers.id, server.id))
    await db!.insert(workspaceIntegrations).values({ workspaceId: workspace.id, integrationName: 'kv-store', alias: 'private_state', connectionStrategy: 'per_user', enabledActions: ['put', 'get'], settings: { persistence: { scope: 'end_user' } } })
    await syncAllWorkspaceIntegrationsToServer(db!, workspace.id, server.id)
    const identities = await db!.select().from(endUsers).where(eq(endUsers.workspaceId, workspace.id))
    const keyResponse = await request('/api/v1/api-keys', 'POST', { name: 'Scoped backend fixture', permissions: { scope: 'workspace', workspaceIds: [workspace.id] } })
    expect(keyResponse.status, await keyResponse.clone().text()).toBe(201)
    const { plainKey } = await keyResponse.json() as any
    const backend = createTestApp(runtime)
    const tokens: string[] = []
    for (const identity of identities) {
      const response = await backend.request(`/api/v1/workspaces/${workspace.id}/access-tokens`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${plainKey}` }, body: JSON.stringify({ endUserId: identity.externalId, scopes: ['mcp:tools', 'mcp:code'] }) })
      expect(response.status, await response.clone().text()).toBe(201)
      tokens.push((await response.json() as any).accessToken)
    }
    expect(tokens).toHaveLength(2)
    const crossWorkspace = await backend.request(`/api/v1/workspaces/${legacyWorkspace}/access-tokens`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${plainKey}` }, body: JSON.stringify({ endUserId: identities[0].externalId }) })
    expect(crossWorkspace.status).toBe(403)
    const internalId = await backend.request(`/api/v1/workspaces/${workspace.id}/access-tokens`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${plainKey}` }, body: JSON.stringify({ endUserId: identities[0].id }) })
    expect(internalId.status).toBe(404)

    const app = createTestApp(runtime, { auth })
    async function run(token: string, code: string) {
      const response = await app.request(`/mcp/srv_${server.id}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'weavz_execute', arguments: { code } } }) })
      expect(response.status, await response.clone().text()).toBe(200)
      const result = await response.json() as any
      expect(result.error).toBeUndefined()
      expect(result.result.isError, JSON.stringify(result)).not.toBe(true)
      return JSON.stringify(result.result)
    }
    const firstSuccessPath = `/api/v1/personal/first-success?workspaceId=${workspace.id}`
    expect(await (await request(firstSuccessPath)).json()).toEqual({ verified: false })
    const ownerIndex = identities.findIndex(identity => identity.authUserId === userId)
    expect(ownerIndex).toBeGreaterThanOrEqual(0)
    const pending: Promise<unknown>[] = []
    const previousExecutionCtx = runtime.executionCtx
    runtime.executionCtx = { waitUntil: (promise: Promise<unknown>) => { pending.push(promise) } } as any
    try {
      await run(tokens[ownerIndex], 'return "no integration action";')
      await Promise.all(pending)
      expect(await (await request(firstSuccessPath)).json()).toEqual({ verified: false })
      await run(tokens[ownerIndex], 'return await weavz.private_state.get({ key: "first-use-fixture" });')
      await Promise.all(pending)
    } finally {
      runtime.executionCtx = previousExecutionCtx
    }
    const firstSuccess = await (await request(firstSuccessPath)).json() as any
    expect(firstSuccess).toMatchObject({ verified: true, eventId: expect.any(String) })
    const activity = await (await request(`/api/v1/activity?eventId=${firstSuccess.eventId}`)).json() as any
    expect(activity.events).toEqual([expect.objectContaining({ id: firstSuccess.eventId, workspaceId: workspace.id, type: 'mcp.code_executed', status: 'success' })])
    await run(tokens[0], 'await weavz.private_state.put({ key: "same", value: "private-a" }); return "written-a";')
    const absent = await run(tokens[1], 'return await weavz.private_state.get({ key: "same" });')
    expect(absent).not.toContain('private-a')
    await run(tokens[1], 'await weavz.private_state.put({ key: "same", value: "private-b" }); return "written-b";')
    const ownA = await run(tokens[0], 'return await weavz.private_state.get({ key: "same" });')
    const ownB = await run(tokens[1], 'return await weavz.private_state.get({ key: "same" });')
    expect(ownA).toContain('private-a'); expect(ownA).not.toContain('private-b')
    expect(ownB).toContain('private-b'); expect(ownB).not.toContain('private-a')
  })

  it('issues bearer access for the canonical workspace endpoint and rejects invalid or suspended requests', async () => {
    const response = await request('/api/v1/workspaces', 'POST', { name: 'Bearer workspace' })
    const { workspace } = await response.json() as any
    const [identity] = await db!.insert(endUsers).values({ orgId, workspaceId: workspace.id, externalId: 'external-bearer-user', authUserId: userId }).returning()
    await db!.update(mcpServers).set({ authMode: 'bearer' }).where(eq(mcpServers.id, workspace.mcpServer.id))
    const path = `/api/v1/workspaces/${workspace.id}/access-tokens`
    const tokenResponse = await request(path, 'POST', { endUserId: identity.externalId, expiresIn: 300 })
    expect(tokenResponse.status, await tokenResponse.clone().text()).toBe(201)
    const access = await tokenResponse.json() as any
    expect(access).toMatchObject({ accessToken: access.bearerToken, mcpEndpoint: workspace.mcpServer.mcpEndpoint, token: { authMethod: 'bearer', tokenType: 'mcp_bearer', endUserId: identity.externalId } })
    expect((await validateMcpAuth(db!, workspace.mcpServer.id, access.accessToken))?.endUserId).toBe(identity.id)
    expect((await request(path, 'POST', { endUserId: identity.externalId, expiresIn: 1 })).status).toBe(400)
    expect((await request(path, 'POST', { endUserId: identity.externalId, scopes: ['arbitrary'] })).status).toBe(400)
    await db!.update(mcpServers).set({ suspended: true, suspendedAt: new Date() }).where(eq(mcpServers.id, workspace.mcpServer.id))
    expect((await request(path, 'POST', { endUserId: identity.externalId })).status).toBe(403)
    await db!.update(mcpServers).set({ suspended: false, suspendedAt: null }).where(eq(mcpServers.id, workspace.mcpServer.id))
    await db!.update(workspaces).set({ suspended: true }).where(eq(workspaces.id, workspace.id))
    expect((await request(path, 'POST', { endUserId: identity.externalId })).status).toBe(403)
  })

  it('removes owned KV namespaces on explicit workspace deletion without touching another workspace or tenant', async () => {
    const { workspace } = await (await request('/api/v1/workspaces', 'POST', { name: 'KV deletion scope' })).json() as any
    const otherOrg = 'kv-delete-foreign-org'
    await db!.insert(organizations).values({ id: otherOrg, name: 'Foreign synthetic org', slug: otherOrg })
    const contexts = [`workspace:${workspace.id}`, `user:${workspace.id}:synthetic-person`, `ext:${workspace.id}:synthetic-key`]
    const entries = await db!.insert(kvEntries).values([
      ...contexts.map(contextId => ({ orgId, contextId, key: 'same', value: 'owned' })),
      { orgId, contextId: `workspace:${legacyWorkspace}`, key: 'same', value: 'other-workspace' },
      { orgId, contextId: `user:${workspace.id}-different:person`, key: 'same', value: 'similar-prefix' },
      { orgId: otherOrg, contextId: contexts[0], key: 'same', value: 'foreign-tenant' },
    ]).returning()
    expect((await request(`/api/v1/workspaces/${workspace.id}`, 'DELETE')).status).toBe(200)
    const remaining = await db!.select().from(kvEntries)
    expect(remaining.filter(row => entries.slice(0, 3).some(entry => entry.id === row.id))).toHaveLength(0)
    expect(remaining.filter(row => entries.slice(3).some(entry => entry.id === row.id))).toHaveLength(3)
  })

  it('does not reactivate a suspended workspace when provisioning its missing endpoint', async () => {
    const [workspace] = await db!.insert(workspaces).values({ orgId, name: 'Suspended workspace', slug: 'suspended-workspace', suspended: true, suspendReason: 'fixture_suspension' }).returning()
    const server = await db!.transaction(tx => ensureWorkspaceMcpServer(tx, { orgId, workspaceId: workspace.id }))
    expect(server).toMatchObject({ suspended: true, suspendReason: 'fixture_suspension' })
    expect(server.suspendedAt).toBeInstanceOf(Date)
    expect((await db!.select().from(workspaces).where(eq(workspaces.id, workspace.id)))[0].suspended).toBe(true)
  })

  it('permits explicit organization deletion to cascade its MCP Workspace', async () => {
    const orgId = 'cascade-fixture-org'
    await db!.insert(organizations).values({ id: orgId, name: 'Disposable org', slug: 'cascade-fixture-org' })
    const [workspace] = await db!.insert(workspaces).values({ orgId, name: 'Disposable workspace', slug: 'disposable' }).returning()
    await db!.transaction(tx => ensureWorkspaceMcpServer(tx, { orgId, workspaceId: workspace.id }))
    await db!.delete(organizations).where(eq(organizations.id, orgId))
    expect(await db!.select().from(workspaces).where(eq(workspaces.orgId, orgId))).toHaveLength(0)
    expect(await db!.select().from(mcpServers).where(eq(mcpServers.orgId, orgId))).toHaveLength(0)
  })

})
