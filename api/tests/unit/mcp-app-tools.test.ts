import { describe, expect, it } from 'vitest'
import type { McpServer } from '@weavz/core/db'
import { approvalRequests, connections, connectSessions, endUsers, members, mcpServers, mcpServerTools, workspaceIntegrations, workspaces } from '@weavz/core/db'
import { getTableColumns } from 'drizzle-orm'
import { PgDialect } from 'drizzle-orm/pg-core'
import { getMcpAppTools, handleMcpAppToolCall, loadConnectorState } from '../../src/lib/mcp/app-tools'
import { workspaceIntegrationUserConnectionExternalId } from '@weavz/core/connections'
import { createMockCache } from '../helpers'

function createSequentialDb(selectResults: unknown[][], authority: { authUserId?: string | null; role?: string | null } = { authUserId: 'fixture-user', role: 'owner' }) {
  const insertValues: unknown[] = []
  const deleteCalls: unknown[] = []
  let selectIndex = 0

  const selectChain = () => {
    let result: unknown[] = []
    const obj: Record<string, any> = {}
    obj.from = (table: unknown) => {
      result = table === endUsers ? (authority.authUserId ? [{ authUserId: authority.authUserId }] : [])
        : table === members ? (authority.role ? [{ role: authority.role }] : [])
          : selectResults[selectIndex++] ?? []
      return obj
    }
    obj.where = () => obj
    obj.orderBy = () => obj
    obj.limit = () => obj
    obj.then = (resolve: any, reject: any) => Promise.resolve(result).then(resolve, reject)
    return obj
  }

  const writeChain = () => {
    const obj: Record<string, any> = {}
    obj.values = (value: unknown) => {
      insertValues.push(value)
      return obj
    }
    obj.set = () => obj
    obj.where = (value: unknown) => {
      deleteCalls.push(value)
      return obj
    }
    obj.returning = () => {
      const latest = insertValues.at(-1)
      const value = Array.isArray(latest) ? latest[0] : latest
      return Promise.resolve([{ id: '550e8400-e29b-41d4-a716-446655440101', ...(value as Record<string, unknown>) }])
    }
    obj.onConflictDoNothing = () => Promise.resolve([])
    obj.then = (resolve: any, reject: any) => Promise.resolve([]).then(resolve, reject)
    return obj
  }

  return {
    db: {
      select: () => selectChain(),
      insert: () => writeChain(),
      delete: () => writeChain(),
      update: () => writeChain(),
    } as any,
    insertValues,
    deleteCalls,
  }
}

function runtime() {
  return {
    cache: createMockCache(),
    config: {
      publicUrl: 'https://dev-platform.weavz.test',
      dashboardUrl: 'https://dev-dashboard.weavz.test',
      encryptionKey: '12345678901234567890123456789012',
    },
  } as any
}

function connectorServer(): McpServer {
  return {
    id: '550e8400-e29b-41d4-a716-446655440201',
    orgId: 'org_1',
    workspaceId: '550e8400-e29b-41d4-a716-446655440202',
    endUserId: '550e8400-e29b-41d4-a716-446655440203',
    name: 'Weavz Agent MCP',
    description: null,
    mode: 'CODE',
    authMode: 'oauth',
    bearerTokenHash: null,
    oauthClientId: null,
    oauthResource: null,
    publicResourcePath: null,
    enabled: true,
    settings: { connector: { provider: 'claude' } },
    createdAt: new Date(),
    updatedAt: new Date(),
  } as McpServer
}

function scopedFixture(options: { role?: string; linked?: boolean; strategy?: string } = {}) {
  const server = connectorServer()
  const integration = { id: '550e8400-e29b-41d4-a716-446655440101', workspaceId: server.workspaceId, integrationName: 'digital-ocean', alias: 'my_cloud', authMethodKey: 'api_key', connectionStrategy: options.strategy ?? 'per_user', connectionId: null, enabledActions: null, settings: {}, sortOrder: 0 }
  const data = new Map<any, any[]>([
    [workspaces, [{ id: server.workspaceId, orgId: server.orgId, name: 'Fixture workspace' }]],
    [workspaceIntegrations, [integration]],
    [endUsers, [{ id: server.endUserId, workspaceId: server.workspaceId, orgId: server.orgId, authUserId: options.linked === false ? null : 'signed-in-fixture-user' }]],
    [members, [{ organizationId: server.orgId, userId: 'signed-in-fixture-user', role: options.role ?? 'owner' }]],
    [connections, []], [connectSessions, []], [mcpServers, []], [mcpServerTools, []], [approvalRequests, []],
  ])
  const mutations: Array<{ table: any; action: string; value?: any }> = []
  const predicates: Array<{ table: any; sql: string; params: unknown[] }> = []
  const dialect = new PgDialect()
  const matches = (table: any, row: any, condition: any) => {
    if (!condition) return true
    const compiled = dialect.sqlToQuery(condition)
    const fields = Object.fromEntries(Object.entries(getTableColumns(table)).map(([key, column]: any) => [column.name, key]))
    for (const match of compiled.sql.matchAll(/"([^"]+)"\."([^"]+)"\s*=\s*\$(\d+)/g)) {
      const joinedWorkspace = table === workspaceIntegrations && match[1] === 'workspaces'
        ? data.get(workspaces)!.find(workspace => workspace.id === row.workspaceId) : null
      const value = joinedWorkspace
        ? joinedWorkspace[Object.entries(getTableColumns(workspaces)).find(([, column]) => column.name === match[2])?.[0] ?? '']
        : row[fields[match[2]]]
      if (value !== compiled.params[Number(match[3]) - 1]) return false
    }
    for (const match of compiled.sql.matchAll(/"[^"]+"\."([^"]+)"\s+is null/g)) if (row[fields[match[1]]] != null) return false
    for (const match of compiled.sql.matchAll(/"[^"]+"\."([^"]+)"\s+in\s*\(([^)]+)\)/g)) if (![...match[2].matchAll(/\$(\d+)/g)].some(m => row[fields[match[1]]] === compiled.params[Number(m[1]) - 1])) return false
    return true
  }
  const query = (action: string, selection?: any, selectedTable?: any) => {
    let table = selectedTable, condition: any, values: any, limit = Infinity
    const project = (row: any) => !selection ? structuredClone(row) : Object.fromEntries(Object.entries(selection).map(([key, column]: any) => [key, column?.name ? row[Object.entries(getTableColumns(table)).find(([, field]: any) => field.name === column.name)![0]] : data.get(table)!.length]))
    const execute = async () => {
      if (!data.has(table)) data.set(table, [])
      if (action === 'insert') {
        const inserted = (Array.isArray(values) ? values : [values]).map(value => ({ id: crypto.randomUUID(), createdAt: new Date(), ...value }))
        data.get(table)!.push(...inserted); return inserted.map(project)
      }
      const selected = data.get(table)!.filter(row => matches(table, row, condition)).slice(0, limit)
      if (action === 'delete') data.set(table, data.get(table)!.filter(row => !selected.includes(row)))
      if (action === 'update') for (const row of selected) Object.assign(row, values)
      return selected.map(project)
    }
    const chain: any = {
      from(value: any) { table = value; return chain }, where(value: any) { condition = value; predicates.push({ table, ...dialect.sqlToQuery(value) }); return chain },
      innerJoin() { return chain }, orderBy() { return chain }, limit(value: number) { limit = value; return chain },
      values(value: any) { values = value; mutations.push({ table, action, value }); return chain }, set(value: any) { values = value; mutations.push({ table, action, value }); return chain },
      onConflictDoNothing() { return chain }, returning(value?: any) { selection = value; return execute() }, then(resolve: any, reject: any) { return execute().then(resolve, reject) },
    }
    if (action === 'delete') mutations.push({ table, action })
    return chain
  }
  const db = { select: (selection: any) => query('select', selection), insert: (table: any) => query('insert', undefined, table), update: (table: any) => query('update', undefined, table), delete: (table: any) => query('delete', undefined, table) } as any
  const testRuntime = runtime(); testRuntime.db = db
  const call = (name: string, args: Record<string, unknown>) => handleMcpAppToolCall(db, testRuntime, server, name, args)
  return { server, integration, data, db, runtime: testRuntime, mutations, predicates, call }
}

describe('weavz_app connector integration management', () => {
  it('blocks retired integrations in focused and cached legacy add controls without writes', async () => {
    for (const toolName of ['weavz_add_integration', 'weavz_app']) {
      const { db, insertValues, deleteCalls } = createSequentialDb([])
      const result = await handleMcpAppToolCall(db, runtime(), connectorServer(), toolName, {
        action: 'add_integration', integrationName: 'data-transformer',
      })
      expect(result.isError).toBe(true)
      expect(result.structuredContent?.error).toMatchObject({ code: 'INTEGRATION_RETIRED', replacement: 'advanced-code' })
      expect(insertValues).toEqual([])
      expect(deleteCalls).toEqual([])
    }
  })

  it('does not mark a workspace integration connected by a different auth method', async () => {
    const server = connectorServer()
    const workspaceIntegration = {
      id: '550e8400-e29b-41d4-a716-446655440101',
      workspaceId: server.workspaceId,
      integrationName: 'digital-ocean',
      alias: 'do_api',
      authMethodKey: 'api_key',
      oauthAppMode: null,
      oauthAppId: null,
      connectionStrategy: 'per_user',
      connectionId: null,
      displayName: 'DigitalOcean API',
      enabledActions: null,
      settings: {},
      sortOrder: 0,
      createdAt: new Date(),
      updatedAt: new Date(),
    }
    const { db } = createSequentialDb([
      [{ id: server.workspaceId, name: 'Demo workspace', slug: 'demo' }],
      [workspaceIntegration],
      [{
        id: '550e8400-e29b-41d4-a716-446655440301',
        orgId: server.orgId,
        workspaceId: server.workspaceId,
        endUserId: server.endUserId,
        scope: 'USER',
        integrationName: 'digital-ocean',
        authMethodKey: 'oauth2',
        externalId: workspaceIntegrationUserConnectionExternalId({
          endUserId: server.endUserId!,
          workspaceIntegrationId: workspaceIntegration.id,
        }),
      }],
      [{ total: 0 }],
      [{ total: 0 }],
    ])

    const state = await loadConnectorState(db, runtime(), server)

    expect(state.connectedCount).toBe(0)
    expect(state.integrations).toEqual([expect.objectContaining({
      alias: 'do_api',
      authType: 'SECRET_TEXT',
      connected: false,
    })])
  })

  it('finds apps from conversational add requests and synonyms', async () => {
    const { db } = createSequentialDb([
      [],
      [],
      [{ id: '550e8400-e29b-41d4-a716-446655440202', name: 'Demo workspace', slug: 'demo' }],
      [],
      [],
      [{ total: 0 }],
      [{ total: 0 }],
    ])

    const result = await handleMcpAppToolCall(db, runtime(), connectorServer(), 'weavz_app', {
      action: 'search_integrations',
      query: 'please add files app',
    })

    expect(result.isError).toBeUndefined()
    expect(result.structuredContent?.searchResults).toEqual(expect.arrayContaining([
      expect.objectContaining({ integrationName: 'storage' }),
    ]))
  })

  it('adds stateful built-ins with end-user scoped persistence and syncs tools under the alias', async () => {
    const workspaceIntegration = {
      id: '550e8400-e29b-41d4-a716-446655440101',
      workspaceId: '550e8400-e29b-41d4-a716-446655440202',
      integrationName: 'storage',
      alias: 'demo_files',
      connectionStrategy: 'fixed',
      connectionId: null,
      displayName: null,
      enabledActions: null,
      settings: { persistence: { scope: 'end_user' } },
      sortOrder: 0,
      createdAt: new Date(),
      updatedAt: new Date(),
    }
    const { db, insertValues } = createSequentialDb([
      [],
      [{ id: '550e8400-e29b-41d4-a716-446655440202', name: 'Demo workspace', slug: 'demo' }],
      [workspaceIntegration],
      [],
      [{ total: 5 }],
      [{ total: 0 }],
    ])

    const result = await handleMcpAppToolCall(db, runtime(), connectorServer(), 'weavz_app', {
      action: 'add_integration',
      integrationName: 'storage',
      alias: 'demo_files',
    })

    expect(result.isError).toBeUndefined()
    expect(result.structuredContent).toMatchObject({
      added: true,
      alias: 'demo_files',
      integrationName: 'storage',
      workspaceIntegrationId: '550e8400-e29b-41d4-a716-446655440101',
    })
    expect(result.structuredContent?.integrations).toEqual(expect.arrayContaining([
      expect.objectContaining({
        alias: 'demo_files',
        integrationName: 'storage',
        removable: true,
      }),
    ]))
    expect(insertValues[0]).toMatchObject({
      workspaceId: '550e8400-e29b-41d4-a716-446655440202',
      integrationName: 'storage',
      alias: 'demo_files',
      connectionStrategy: 'fixed',
      connectionId: null,
      settings: { persistence: { scope: 'end_user' } },
    })
    expect(insertValues[1]).toEqual(expect.arrayContaining([
      expect.objectContaining({
        mcpServerId: '550e8400-e29b-41d4-a716-446655440201',
        integrationName: 'storage',
        integrationAlias: 'demo_files',
        sourceWorkspaceIntegrationId: '550e8400-e29b-41d4-a716-446655440101',
      }),
    ]))
  })

  it('refreshes existing connector tools so old aliases pick up newly added actions', async () => {
    const workspaceIntegration = {
      id: '550e8400-e29b-41d4-a716-446655440101',
      workspaceId: '550e8400-e29b-41d4-a716-446655440202',
      integrationName: 'local-computer-control',
      alias: 'computer',
      connectionStrategy: 'fixed',
      connectionId: null,
      displayName: 'Local Computer Control',
      enabledActions: null,
      settings: null,
      sortOrder: 0,
      createdAt: new Date(),
      updatedAt: new Date(),
    }
    const { db, insertValues, deleteCalls } = createSequentialDb([
      [workspaceIntegration],
      [{ id: '550e8400-e29b-41d4-a716-446655440202', name: 'Demo workspace', slug: 'demo' }],
      [workspaceIntegration],
      [],
      [{ total: 25 }],
      [{ total: 0 }],
    ])

    const result = await handleMcpAppToolCall(db, runtime(), connectorServer(), 'weavz_app', {
      action: 'refresh',
    })

    expect(result.isError).toBeUndefined()
    expect(result.structuredContent?.integrations).toEqual(expect.arrayContaining([
      expect.objectContaining({
        alias: 'computer',
        integrationName: 'local-computer-control',
      }),
    ]))
    expect(deleteCalls).toHaveLength(1)
    expect(insertValues[0]).toEqual(expect.arrayContaining([
      expect.objectContaining({ integrationAlias: 'computer', actionName: 'observe' }),
      expect.objectContaining({ integrationAlias: 'computer', actionName: 'list_targets' }),
      expect.objectContaining({ integrationAlias: 'computer', actionName: 'press_ref' }),
      expect.objectContaining({ integrationAlias: 'computer', actionName: 'wait_for' }),
    ]))
  })

  it('returns dashboard actions when static bearer blocks per-user connector integrations', async () => {
    const bearerServerId = '550e8400-e29b-41d4-a716-446655440301'
    const { db, insertValues } = createSequentialDb([
      [],
      [],
      [{
        id: '550e8400-e29b-41d4-a716-446655440302',
        displayName: 'Weavz managed OAuth',
        clientId: 'google-client',
        orgId: null,
      }],
      [{
        id: bearerServerId,
        name: 'Production MCP',
        authMode: 'oauth_and_bearer',
      }],
    ])

    const testRuntime = runtime()
    testRuntime.db = db
    const result = await handleMcpAppToolCall(db, testRuntime, connectorServer(), 'weavz_app', {
      action: 'add_integration',
      integrationName: 'gmail',
      alias: 'gmail',
    })

    expect(result.isError).toBe(true)
    expect(result.content[0].text).toContain('Static bearer is enabled on Production MCP')
    expect(result.structuredContent?.error).toMatchObject({
      code: 'MCP_BEARER_BLOCKS_PER_USER',
      title: 'Static bearer blocks per-user credentials',
    })
    expect(result.structuredContent?.links).toEqual(expect.arrayContaining([
      expect.objectContaining({
        label: 'Open Production MCP settings',
        url: `https://dev-dashboard.weavz.test/mcp-servers/${bearerServerId}`,
      }),
      expect.objectContaining({
        label: 'Read docs',
        url: 'https://weavz.io/docs/guides/weavz-mcp-app#troubleshooting',
      }),
    ]))
    expect(insertValues).toHaveLength(0)
  })

  it('removes preconfigured built-in aliases from the connector workspace after confirmation', async () => {
    const workspaceIntegration = {
      id: '550e8400-e29b-41d4-a716-446655440101',
      workspaceId: '550e8400-e29b-41d4-a716-446655440202',
      integrationName: 'kv-store',
      alias: 'kv',
      connectionStrategy: 'fixed',
      connectionId: null,
      displayName: 'State KV',
      enabledActions: null,
      settings: { persistence: { scope: 'end_user' } },
      sortOrder: 0,
      createdAt: new Date(),
      updatedAt: new Date(),
    }
    const { db, deleteCalls } = createSequentialDb([
      [workspaceIntegration],
      [{ id: '550e8400-e29b-41d4-a716-446655440202', name: 'Demo workspace', slug: 'demo' }],
      [],
      [],
      [{ total: 0 }],
      [{ total: 0 }],
    ])

    const result = await handleMcpAppToolCall(db, runtime(), connectorServer(), 'weavz_app', {
      action: 'remove_integration',
      workspaceIntegrationId: '550e8400-e29b-41d4-a716-446655440101',
      confirm: true,
    })

    expect(result.isError).toBeUndefined()
    expect(result.structuredContent).toMatchObject({
      removed: true,
      alias: 'kv',
      workspaceIntegrationId: '550e8400-e29b-41d4-a716-446655440101',
    })
    expect(result.structuredContent?.integrations).toEqual([])
    expect(deleteCalls).toHaveLength(1)
  })
})


describe('focused connector app tools', () => {
  it('separates read operations from mutations and keeps the mixed legacy alias out of discovery', () => {
    const tools = getMcpAppTools()
    expect(tools.map(tool => tool.name)).not.toContain('weavz_app')
    expect(tools.filter(tool => tool.annotations.readOnlyHint).map(tool => tool.name)).toEqual([
      'weavz_open_app', 'weavz_search_integrations', 'weavz_open_dashboard',
    ])
    for (const tool of tools) {
      expect(tool.title).toBeTruthy()
      expect(tool.annotations.destructiveHint).toBe(!tool.annotations.readOnlyHint)
      expect(tool.inputSchema.properties).not.toHaveProperty('action')
      expect(tool.securitySchemes).toEqual([{ type: 'oauth2', scopes: ['mcp:tools'] }])
    }
  })

  it('cannot turn a read-only tool into a mutation through an extra action argument', async () => {
    const db = { select: () => { throw new Error('Unexpected database access') }, delete: () => { throw new Error('Unexpected deletion') } } as any
    const result = await handleMcpAppToolCall(db, runtime(), connectorServer(), 'weavz_open_app', { action: 'remove_integration', confirm: true })
    expect(result.isError).toBe(true)
    expect(result.content[0].text).toContain('does not support a different app action')
  })

  it('keeps legacy confirmations and focused removal confirmations enforced', async () => {
    for (const name of ['weavz_app', 'weavz_remove_integration']) {
      const result = await handleMcpAppToolCall({} as any, runtime(), connectorServer(), name, name === 'weavz_app' ? { action: 'remove_integration' } : {})
      expect(result.structuredContent?.needsConfirmation).toBe(true)
      expect(result.content[0].text).toContain('Confirmation required')
    }
  })

  it('returns useful dashboard links without UI or state changes', async () => {
    const result = await handleMcpAppToolCall({} as any, runtime(), connectorServer(), 'weavz_open_dashboard', {})
    expect(result.content[0].text).toContain('https://dev-dashboard.weavz.test/mcp-servers/')
    expect(result.structuredContent?.workspaceUrl).toContain(connectorServer().workspaceId)
  })
})

describe('explicit personal and team connector access', () => {
  it('defaults to the exact connector user and never accepts a model-supplied alternate user or scope', async () => {
    const f = scopedFixture({ role: 'member' })
    const result = await f.call('weavz_connect_integration', { workspaceIntegrationId: f.integration.id, endUserId: 'someone-else', scope: 'WORKSPACE' })
    expect(result.isError).toBeUndefined()
    expect(f.data.get(connectSessions)).toEqual([expect.objectContaining({
      orgId: f.server.orgId, workspaceId: f.server.workspaceId, workspaceIntegrationId: f.integration.id,
      scope: 'USER', endUserId: f.server.endUserId,
      externalId: workspaceIntegrationUserConnectionExternalId({ endUserId: f.server.endUserId!, workspaceIntegrationId: f.integration.id }),
    })])
    expect(result.structuredContent?.connectionStrategy).toBe('per_user')
    expect(JSON.stringify(result)).not.toContain('someone-else')
  })

  it('requires explicit team choice and fresh manager authority, omitting end-user scope on the team connect session', async () => {
    const f = scopedFixture({ strategy: 'fixed' })
    expect((await f.call('weavz_connect_integration', { workspaceIntegrationId: f.integration.id })).isError).toBe(true)
    const result = await f.call('weavz_connect_integration', { workspaceIntegrationId: f.integration.id, connectionStrategy: 'fixed' })
    expect(result.isError).toBeUndefined()
    expect(f.data.get(connectSessions)).toEqual([expect.objectContaining({ scope: 'WORKSPACE', workspaceId: f.server.workspaceId, externalId: `wi:${f.integration.id}`, endUserId: undefined })])
    f.data.get(members)![0].role = 'member'
    expect((await f.call('weavz_connect_integration', { workspaceIntegrationId: f.integration.id, connectionStrategy: 'fixed', role: 'owner' })).structuredContent?.error).toMatchObject({ code: 'WORKSPACE_MANAGER_REQUIRED' })
    expect(f.data.get(connectSessions)).toHaveLength(1)
    expect(f.integration.connectionStrategy).toBe('fixed')
  })

  it.each([{ role: 'member' }, { linked: false }])('denies team and alias configuration for an unprivileged actor: %j', async options => {
    const f = scopedFixture({ ...options, strategy: 'fixed' })
    for (const [name, args] of [
      ['weavz_connect_integration', { workspaceIntegrationId: f.integration.id, connectionStrategy: 'fixed' }],
      ['weavz_add_integration', { integrationName: 'digital-ocean', alias: 'team_cloud', connectionStrategy: 'fixed', authMethodKey: 'api_key', enabledActions: [] }],
      ['weavz_remove_integration', { workspaceIntegrationId: f.integration.id, confirm: true }],
    ] as const) expect((await f.call(name, args)).structuredContent?.error).toMatchObject({ code: 'WORKSPACE_MANAGER_REQUIRED' })
    expect(f.mutations).toEqual([])
    expect((await loadConnectorState(f.db, f.runtime, f.server)).canManageShared).toBe(false)
  })

  it('resolves manager authority from the exact end-user link and current organization membership', async () => {
    const f = scopedFixture()
    expect((await loadConnectorState(f.db, f.runtime, f.server)).canManageShared).toBe(true)
    const actorQuery = f.predicates.find(q => q.table === endUsers)!
    expect(actorQuery.params).toEqual([f.server.endUserId, f.server.orgId, f.server.workspaceId])
    const roleQuery = f.predicates.find(q => q.table === members)!
    expect(roleQuery.params).toEqual([f.server.orgId, 'signed-in-fixture-user'])
    f.data.get(endUsers)![0].workspaceId = 'different-workspace'
    expect((await loadConnectorState(f.db, f.runtime, f.server)).canManageShared).toBe(false)
    expect((await f.call('weavz_add_integration', { integrationName: 'digital-ocean', alias: 'new_alias', authMethodKey: 'api_key' })).isError).toBe(true)
    expect(f.mutations).toEqual([])
  })

  it('never rewrites an existing alias strategy and rejects conflicting selectors', async () => {
    const f = scopedFixture()
    expect((await f.call('weavz_connect_integration', { workspaceIntegrationId: f.integration.id, connectionStrategy: 'fixed' })).isError).toBe(true)
    expect((await f.call('weavz_connect_integration', { workspaceIntegrationId: f.integration.id, integrationAlias: 'wrong_alias' })).isError).toBe(true)
    expect(f.mutations).toEqual([])
    expect(f.integration.connectionStrategy).toBe('per_user')
  })

  it('never turns a fixed alias backed by a personal credential into a shared credential', async () => {
    const f = scopedFixture({ strategy: 'fixed' }); f.integration.connectionId = 'personal-credential' as any
    f.data.get(connections)!.push({ id: 'personal-credential', orgId: f.server.orgId, workspaceId: f.server.workspaceId, integrationName: 'digital-ocean', authMethodKey: 'api_key', scope: 'USER', endUserId: 'different-user', externalId: 'private-account' })
    const result = await f.call('weavz_connect_integration', { workspaceIntegrationId: f.integration.id, connectionStrategy: 'fixed' })
    expect(result.structuredContent?.managedInDashboard).toBe(true)
    expect(f.data.get(connectSessions)).toEqual([])
    expect(f.mutations).toEqual([])
    expect(JSON.stringify(result)).not.toContain('private-account')
  })

  it('adds a separate team alias and never changes or reuses another user’s personal credential', async () => {
    const f = scopedFixture()
    const result = await f.call('weavz_add_integration', { integrationName: 'digital-ocean', alias: 'team_cloud', authMethodKey: 'api_key', connectionStrategy: 'fixed' })
    expect(result.isError).toBeUndefined()
    expect(f.data.get(workspaceIntegrations)).toHaveLength(2)
    expect(f.data.get(workspaceIntegrations)![0].connectionStrategy).toBe('per_user')
    expect(f.data.get(workspaceIntegrations)![1]).toMatchObject({ alias: 'team_cloud', connectionStrategy: 'fixed', connectionId: null })
    expect(f.data.get(connectSessions)![0]).toMatchObject({ scope: 'WORKSPACE', endUserId: undefined })
  })

  it('reports real team readiness without exposing or allowing a member to reconnect its credentials', async () => {
    const f = scopedFixture({ strategy: 'fixed', role: 'member' })
    f.integration.connectionId = 'team-connection' as any
    let state = await loadConnectorState(f.db, f.runtime, f.server)
    expect(state.integrations[0]).toMatchObject({ connected: false, actionable: false, removable: false })
    f.data.get(connections)!.push({ id: 'team-connection', orgId: f.server.orgId, workspaceId: f.server.workspaceId, endUserId: null, scope: 'WORKSPACE', integrationName: 'digital-ocean', authMethodKey: 'api_key', status: 'ACTIVE', externalId: `wi:${f.integration.id}`, value: 'never-return-this-credential' })
    state = await loadConnectorState(f.db, f.runtime, f.server)
    expect(state.integrations[0]).toMatchObject({ connected: true, actionable: false, removable: false })
    expect(JSON.stringify(state)).not.toContain('never-return-this-credential')
    f.data.get(connections)![0].suspended = true
    expect((await loadConnectorState(f.db, f.runtime, f.server)).integrations[0].connected).toBe(false)
    f.data.get(connections)![0].suspended = false
    f.data.get(connections)![0].scope = 'USER'
    expect((await loadConnectorState(f.db, f.runtime, f.server)).integrations[0].connected).toBe(false)
    f.data.get(connections)![0].scope = 'WORKSPACE'
    f.data.get(connections)![0].status = 'ERROR'
    expect((await loadConnectorState(f.db, f.runtime, f.server)).integrations[0].connected).toBe(false)
  })

  it('disconnects only the exact personal identity and leaves other users’ credentials untouched', async () => {
    const f = scopedFixture({ role: 'member' })
    const externalId = workspaceIntegrationUserConnectionExternalId({ endUserId: f.server.endUserId!, workspaceIntegrationId: f.integration.id })
    const base = { orgId: f.server.orgId, workspaceId: f.server.workspaceId, scope: 'USER', integrationName: 'digital-ocean', authMethodKey: 'api_key', externalId }
    f.data.get(connections)!.push({ ...base, id: 'mine', endUserId: f.server.endUserId }, { ...base, id: 'other', endUserId: 'other-user' })
    const result = await f.call('weavz_disconnect_integration', { workspaceIntegrationId: f.integration.id, confirm: true })
    expect(result.isError).toBeUndefined()
    expect(f.data.get(connections)).toEqual([expect.objectContaining({ id: 'other' })])
    expect(f.predicates.filter(q => q.table === connections).some(q => q.params.includes(f.server.endUserId))).toBe(true)
  })

  it('unlinks a team alias without deleting a credential that another alias can still use', async () => {
    const f = scopedFixture({ strategy: 'fixed' }); f.integration.connectionId = 'shared' as any
    f.data.get(connections)!.push({ id: 'shared', orgId: f.server.orgId, workspaceId: f.server.workspaceId, endUserId: null, integrationName: 'digital-ocean', scope: 'WORKSPACE', status: 'ACTIVE' })
    const result = await f.call('weavz_disconnect_integration', { workspaceIntegrationId: f.integration.id, connectionStrategy: 'fixed', confirm: true })
    expect(result.isError).toBeUndefined(); expect(f.integration.connectionId).toBeNull()
    expect(f.data.get(connections)).toHaveLength(1)
  })

  it('does not claim a team disconnect when a concurrent reconnect changed its binding', async () => {
    const f = scopedFixture({ strategy: 'fixed' }); f.integration.connectionId = 'old' as any
    f.db.update = () => ({ set: () => ({ where: () => ({ returning: async () => [] }) }) })
    const result = await f.call('weavz_disconnect_integration', { workspaceIntegrationId: f.integration.id, connectionStrategy: 'fixed', confirm: true })
    expect(result.isError).toBe(true); expect(result.content[0].text).toContain('changed')
    expect(f.integration.connectionId).toBe('old')
  })
})
