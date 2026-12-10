import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { and, eq, getTableColumns, getTableName, is, sql } from 'drizzle-orm'
import { PgTable } from 'drizzle-orm/pg-core'
import * as schema from '@weavz/core/db'
import { apiKeys, connections, endUsers, inputPartials, mcpOAuthTokens, mcpServers, mcpServerTools, organizations, usageRecords, workspaceIntegrations, workspaces } from '@weavz/core/db'
import { hashApiKeyForStorage } from '@weavz/core/auth'
import { encryptObject } from '@weavz/core/crypto'
import { clearIntegrationCache, registerEmbeddedIntegrations } from '@weavz/core/integrations'
import { figma } from '../../../packages/core/src/integrations/figma'
import { createCfDb } from '../../../packages/core/src/db/client-cloudflare'
import { syncWorkspaceIntegrationToServers } from '../../src/lib/workspace-sync'
import { hashToken } from '../../src/lib/mcp/protocol'
import { createMockRuntime, createTestApp } from '../helpers'
import { outlineResponse, selectedNodesResponse } from '../fixtures/figma-design-context'

const source = process.env.WEAVZ_COMPUTER_TEST_DATABASE_URL
const url = source ? new URL(source) : null
if (url && (!['postgres:', 'postgresql:'].includes(url.protocol) || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.pathname !== '/weavz_computer_fixture')) {
  throw new Error('A disposable local weavz_computer_fixture database is required')
}
const namespace = `figma_mcp_${crypto.randomUUID().replaceAll('-', '')}`
const admin = url ? createCfDb(url.toString()) : null
if (url) url.searchParams.set('options', `${url.searchParams.get('options') ?? ''} -c search_path=${namespace}`.trim())
const db = url ? createCfDb(url.toString()) : null

const orgId = crypto.randomUUID()
const workspaceId = crypto.randomUUID()
const endUserId = crypto.randomUUID()
const toolsServerId = crypto.randomUUID()
const codeServerId = crypto.randomUUID()
const allowlistServerId = crypto.randomUUID()
const connectionId = crypto.randomUUID()
const workspaceIntegrationId = crypto.randomUUID()
const partialId = crypto.randomUUID()
const apiKey = `wvz_${'f'.repeat(64)}`
const toolsToken = 'mcpo_figma_tools_fixture_token'
const codeToken = 'mcpo_figma_code_fixture_token'
const encryptionKey = '12345678901234567890123456789012'
const forbidNetwork = () => vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('Unexpected outbound request in the isolated Figma fixture') }))
const backgroundWork: Promise<unknown>[] = []
async function settleBackgroundWork() {
  const errors: unknown[] = []
  while (backgroundWork.length) {
    for (const result of await Promise.allSettled(backgroundWork.splice(0))) {
      if (result.status === 'rejected') errors.push(result.reason)
    }
  }
  if (errors.length) throw new AggregateError(errors, 'Figma fixture background work failed')
}
async function recordedActions() {
  await settleBackgroundWork()
  const rows = await db!.select().from(usageRecords).where(eq(usageRecords.orgId, orgId))
  return rows.reduce((total, row) => total + row.actionExecutions, 0)
}

function ddl(table: any) {
  const columns = Object.values(getTableColumns(table)).map((column: any) => {
    const type = column.enumValues ? 'text' : column.baseColumn?.enumValues ? 'text[]' : column.getSQLType()
    const fallback = column.name === 'id' ? `${type === 'uuid' ? ' default gen_random_uuid()' : ''} primary key`
      : ['created_at', 'updated_at', 'last_active_at', 'last_used_at'].includes(column.name) ? ' default now()'
        : type === 'boolean' ? ' default false' : type === 'integer' ? ' default 0' : ''
    return `"${column.name}" ${type}${fallback}`
  })
  return `create table "${getTableName(table)}" (${columns.join(', ')})`
}

function runtime() {
  const value = createMockRuntime()
  value.db = db!
  value.config.encryptionKey = encryptionKey
  value.config.publicUrl = 'https://weavz.test'
  value.executionCtx = {
    waitUntil(promise) { backgroundWork.push(Promise.resolve(promise)) },
    passThroughOnException() {},
    props: {},
  }
  return value
}

async function postJson(app: ReturnType<typeof createTestApp>, path: string, body: unknown, token = apiKey) {
  return app.request(path, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

async function mcp(app: ReturnType<typeof createTestApp>, serverId: string, token: string, method: string, params?: unknown) {
  const response = await postJson(app, `/mcp/srv_${serverId}`, {
    jsonrpc: '2.0', id: crypto.randomUUID(), method, ...(params ? { params } : {}),
  }, token)
  expect(response.status, await response.clone().text()).toBe(200)
  return await response.json() as any
}

async function addTool(app: ReturnType<typeof createTestApp>, serverId: string, actionName: string) {
  const response = await postJson(app, `/api/v1/mcp/servers/${serverId}/tools`, {
    integrationName: 'figma', integrationAlias: 'figma_design', actionName, connectionId,
  })
  expect(response.status, await response.clone().text()).toBe(201)
  return await response.json() as any
}

async function stubFigmaFetch(expectedPath: string, responseBody: unknown) {
  const calls: Array<{ url: string; method: string; authorization: string | null }> = []
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = input instanceof Request ? input : null
    const requestUrl = request?.url ?? String(input)
    const headers = new Headers(init?.headers ?? request?.headers)
    calls.push({ url: requestUrl, method: init?.method ?? request?.method ?? 'GET', authorization: headers.get('Authorization') })
    return new Response(JSON.stringify(responseBody), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }))
  return {
    assertCalled() {
      expect(calls).toHaveLength(1)
      expect(new URL(calls[0].url).origin).toBe('https://api.figma.com')
      expect(new URL(calls[0].url).pathname).toBe(expectedPath)
      expect(calls[0].method).toBe('GET')
      expect(calls[0].authorization).toBe('Bearer synthetic-figma-access-token')
    },
    calls,
  }
}

beforeAll(async () => {
  if (!db || !admin) return
  forbidNetwork()
  registerEmbeddedIntegrations({ figma })
  await admin.execute(sql.raw(`create schema "${namespace}"`))
  const tables = [...new Map(Object.values(schema)
    .filter(value => is(value, PgTable))
    .map(table => [getTableName(table as any), table])).values()]
  for (const table of tables) await db.execute(sql.raw(ddl(table)))
  await db.execute(sql.raw('create unique index mcp_server_tools_server_alias_action_idx on mcp_server_tools (mcp_server_id, integration_alias, action_name)'))
  await db.execute(sql.raw('create unique index usage_records_org_period_idx on usage_records (org_id, period_start)'))

  await db.insert(organizations).values({ id: orgId, name: 'Figma MCP fixture', slug: `figma-${orgId.slice(0, 8)}` })
  await db.insert(workspaces).values({ id: workspaceId, orgId, name: 'Figma MCP fixture', slug: `figma-${workspaceId.slice(0, 8)}` })
  await db.insert(endUsers).values({ id: endUserId, orgId, workspaceId, externalId: 'figma-mcp-fixture-user' })
  await db.insert(apiKeys).values({
    orgId, name: 'Figma MCP integration fixture', keyHash: await hashApiKeyForStorage(apiKey),
    keyPrefix: apiKey.slice(0, 12), permissions: { scope: 'workspace', workspaceIds: [workspaceId] },
  })
  await db.insert(connections).values({
    id: connectionId, orgId, workspaceId, endUserId: null, scope: 'WORKSPACE', externalId: 'figma-fixture-connection',
    displayName: 'Synthetic Figma connection', integrationName: 'figma', authMethodKey: 'oauth2', type: 'OAUTH2',
    status: 'ACTIVE', value: await encryptObject({ access_token: 'synthetic-figma-access-token' }, encryptionKey),
  })
  await db.insert(mcpServers).values([
    { id: toolsServerId, orgId, workspaceId, endUserId, name: 'Figma TOOLS fixture', mode: 'TOOLS', authMode: 'oauth', createdBy: 'fixture', settings: {} },
    { id: codeServerId, orgId, workspaceId, endUserId, name: 'Figma CODE fixture', mode: 'CODE', authMode: 'oauth', createdBy: 'fixture', settings: {} },
    { id: allowlistServerId, orgId, workspaceId, endUserId, name: 'Figma allowlist fixture', mode: 'TOOLS', authMode: 'oauth', createdBy: 'fixture', settings: {} },
  ])
  for (const [token, mcpServerId] of [[toolsToken, toolsServerId], [codeToken, codeServerId]] as const) {
    await db.insert(mcpOAuthTokens).values({
      orgId, workspaceId, mcpServerId, endUserId, tokenHash: await hashToken(token), tokenPrefix: token.slice(0, 12),
      scopes: ['mcp:tools'], expiresAt: new Date(Date.now() + 60 * 60_000),
    })
  }
})

afterEach(() => { if (db) forbidNetwork() })

afterAll(async () => {
  const errors: unknown[] = []
  // Attempt every cleanup even when a background task or an earlier close
  // fails. Keep the schema drop after the request pool has been drained.
  for (const cleanup of [
    settleBackgroundWork,
    async () => { await db?.$client.end() },
    async () => { if (admin) await admin.execute(sql.raw(`drop schema if exists "${namespace}" cascade`)) },
    async () => { await admin?.$client.end() },
    () => clearIntegrationCache(),
    () => vi.unstubAllGlobals(),
  ]) {
    try { await cleanup() } catch (error) { errors.push(error) }
  }
  if (errors.length) throw new AggregateError(errors, 'Figma fixture cleanup failed')
})

describe.skipIf(!db)('Figma actions through configured MCP servers', () => {
  it('adds both actions to an existing TOOLS server without replacing its snapshot, then executes the node helper', async () => {
    const beforeUsage = await recordedActions()
    const rt = runtime()
    const app = createTestApp(rt)
    await db!.insert(workspaceIntegrations).values({
      id: workspaceIntegrationId, workspaceId, integrationName: 'figma', alias: 'figma_design',
      connectionStrategy: 'fixed', connectionId, enabledActions: null, settings: {},
    })
    await db!.insert(inputPartials).values({
      id: partialId, orgId, workspaceId, workspaceIntegrationId, integrationName: 'figma', integrationAlias: 'figma_design',
      actionName: 'get_file_metadata', name: 'Fixture file', values: { fileKey: 'preserved-file-key' }, enforcedKeys: ['fileKey'],
    })
    const [beforeExisting] = await db!.insert(mcpServerTools).values({
      mcpServerId: toolsServerId, integrationName: 'figma', integrationAlias: 'figma_design', actionName: 'get_file_metadata',
      connectionId, sourceWorkspaceIntegrationId: workspaceIntegrationId, displayName: 'Existing metadata tool',
      description: 'Existing configured snapshot', inputDefaults: { fileKey: 'default-file-key' }, partialIds: [partialId], sortOrder: 7,
    }).returning()

    await addTool(app, toolsServerId, 'get_file_outline')
    await addTool(app, toolsServerId, 'get_node_design_context')
    const stored = await db!.select().from(mcpServerTools).where(eq(mcpServerTools.mcpServerId, toolsServerId))
    const existing = stored.find(tool => tool.actionName === 'get_file_metadata')
    expect(existing).toEqual(beforeExisting)
    expect(existing).toMatchObject({
      integrationAlias: 'figma_design', connectionId, sourceWorkspaceIntegrationId: workspaceIntegrationId,
      inputDefaults: { fileKey: 'default-file-key' }, partialIds: [partialId], sortOrder: 7,
    })
    expect(stored.filter(tool => ['get_file_outline', 'get_node_design_context'].includes(tool.actionName)).map(tool => tool.actionName).sort())
      .toEqual(['get_file_outline', 'get_node_design_context'])
    expect(stored.filter(tool => ['get_file_outline', 'get_node_design_context'].includes(tool.actionName)).every(tool => tool.sourceWorkspaceIntegrationId === null)).toBe(true)

    const listed = await mcp(app, toolsServerId, toolsToken, 'tools/list')
    const names = listed.result.tools.map((tool: any) => tool.name)
    expect(names).toContain('figma_design__get_file_outline')
    expect(names).toContain('figma_design__get_node_design_context')

    const fetchStub = await stubFigmaFetch('/v1/files/file-1/nodes', selectedNodesResponse(['12:34']))
    const called = await mcp(app, toolsServerId, toolsToken, 'tools/call', {
      name: 'figma_design__get_node_design_context', arguments: { fileKey: 'file-1', nodeIds: '12:34' },
    })
    expect(called.error, JSON.stringify(called)).toBeUndefined()
    expect(called.result.isError, JSON.stringify(called)).not.toBe(true)
    fetchStub.assertCalled()
    expect(JSON.stringify(called.result)).toContain('Primary Button')
    expect(JSON.stringify(called.result)).toContain('components')
    expect(await recordedActions()).toBe(beforeUsage + 1)
  })

  it('adds and calls a Figma action from a CODE server through its stable meta-tool', async () => {
    const beforeUsage = await recordedActions()
    const rt = runtime()
    const app = createTestApp(rt)
    await addTool(app, codeServerId, 'get_file_outline')
    const stored = await db!.select().from(mcpServerTools).where(and(
      eq(mcpServerTools.mcpServerId, codeServerId), eq(mcpServerTools.actionName, 'get_file_outline'),
    ))
    expect(stored).toHaveLength(1)
    expect(stored[0]).toMatchObject({ integrationAlias: 'figma_design', connectionId, sourceWorkspaceIntegrationId: null })

    const listed = await mcp(app, codeServerId, codeToken, 'tools/list')
    expect(listed.result.tools.map((tool: any) => tool.name)).toContain('weavz_call_action')
    expect(listed.result.tools.map((tool: any) => tool.name)).not.toContain('figma_design__get_file_outline')

    const fetchStub = await stubFigmaFetch('/v1/files/file-1', outlineResponse())
    const called = await mcp(app, codeServerId, codeToken, 'tools/call', {
      name: 'weavz_call_action', arguments: { id: 'figma_design.get_file_outline', input: { fileKey: 'file-1' } },
    })
    expect(called.error, JSON.stringify(called)).toBeUndefined()
    expect(called.result.isError, JSON.stringify(called)).not.toBe(true)
    fetchStub.assertCalled()
    expect(JSON.stringify(called.result)).toContain('Components')
    expect(JSON.stringify(called.result)).toContain('Primary Button')
    expect(await recordedActions()).toBe(beforeUsage + 1)
  })

  it('applies a workspace action allowlist to fresh sync and REST execution', async () => {
    const beforeUsage = await recordedActions()
    const rt = runtime()
    const app = createTestApp(rt)
    const allowlistAliasId = crypto.randomUUID()
    await db!.insert(workspaceIntegrations).values({
      id: allowlistAliasId, workspaceId, integrationName: 'figma', alias: 'figma_outline_only',
      connectionStrategy: 'fixed', connectionId, enabledActions: ['get_file_outline'], settings: {},
    })
    await syncWorkspaceIntegrationToServers(db!, (await db!.select().from(workspaceIntegrations).where(eq(workspaceIntegrations.id, allowlistAliasId)))[0], [allowlistServerId])
    const synced = await db!.select().from(mcpServerTools).where(eq(mcpServerTools.mcpServerId, allowlistServerId))
    expect(synced.map(tool => tool.actionName)).toEqual(['get_file_outline'])

    const allowedFetch = await stubFigmaFetch('/v1/files/file-1', outlineResponse())
    const allowed = await postJson(app, '/api/v1/actions/execute', {
      integrationName: 'figma', actionName: 'get_file_outline', workspaceId,
      integrationAlias: 'figma_outline_only', input: { fileKey: 'file-1' },
    })
    const allowedBody = await allowed.json() as any
    expect(allowed.status, JSON.stringify(allowedBody)).toBe(200)
    expect(allowedBody.success, JSON.stringify(allowedBody)).toBe(true)
    expect(JSON.stringify(allowedBody.output)).toContain('Primary Button')
    allowedFetch.assertCalled()
    await settleBackgroundWork()
    forbidNetwork()

    const response = await postJson(app, '/api/v1/actions/execute', {
      integrationName: 'figma', actionName: 'get_node_design_context', workspaceId,
      integrationAlias: 'figma_outline_only', input: { fileKey: 'file-1', nodeIds: '12:34' },
    })
    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ code: 'ACTION_NOT_ALLOWED' })
    expect(globalThis.fetch).not.toHaveBeenCalled()
    expect(await recordedActions()).toBe(beforeUsage + 1)
  })
})
