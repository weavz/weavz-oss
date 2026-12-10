import { afterEach, describe, expect, it, vi } from 'vitest'
import { approvalPolicies, connections, mcpServers, mcpServerTools } from '@weavz/core/db'
import { createMockRuntime, createTestApp } from '../helpers'
import { registerExecution, removeExecution } from '../../src/lib/sandbox/callback-registry'
import { clearIntegrationCache, registerEmbeddedIntegrations } from '@weavz/core/integrations'

const connectionMocks = vi.hoisted(() => ({
  resolveConnection: vi.fn(),
  resolveWorkspaceIntegrationConnection: vi.fn(),
}))

vi.mock('@weavz/core/connections', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@weavz/core/connections')>()
  return {
    ...actual,
    resolveConnection: connectionMocks.resolveConnection,
    resolveWorkspaceIntegrationConnection: connectionMocks.resolveWorkspaceIntegrationConnection,
  }
})

const serverId = '550e8400-e29b-41d4-a716-446655440201'
const orgId = '550e8400-e29b-41d4-a716-446655440202'
const endUserId = '550e8400-e29b-41d4-a716-446655440203'

function makeServer(overrides: Record<string, unknown> = {}) {
  return {
    id: serverId,
    orgId,
    workspaceId: null,
    name: 'Lazy auth fixture',
    description: null,
    mode: 'CODE',
    bearerTokenHash: 'unused-test-hash',
    createdBy: 'test-user',
    endUserId,
    suspended: false,
    suspendedAt: null,
    suspendReason: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  } as any
}

function makeTool(overrides: Record<string, unknown> = {}) {
  return {
    id: '550e8400-e29b-41d4-a716-446655440204',
    mcpServerId: serverId,
    integrationName: 'lazy-auth-callback-test',
    integrationAlias: 'primary',
    actionName: 'inspect',
    toolType: 'ACTION',
    connectionId: null,
    sourceWorkspaceIntegrationId: null,
    inputDefaults: null,
    displayName: null,
    description: null,
    partialIds: null,
    sortOrder: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  } as any
}

function createTableDb(rowsByTable: Map<unknown, unknown[]>) {
  const selectedTables: unknown[] = []
  const chain = (table?: unknown) => {
    const query: Record<string, any> = {}
    query.from = (selectedTable: unknown) => {
      selectedTables.push(selectedTable)
      return chain(selectedTable)
    }
    query.where = () => query
    query.limit = () => query
    query.orderBy = () => query
    query.offset = () => query
    query.leftJoin = () => query
    query.returning = () => Promise.resolve([])
    query.values = () => query
    query.set = () => query
    query.onConflictDoNothing = () => Promise.resolve([])
    query.onConflictDoUpdate = () => Promise.resolve([])
    query.then = (resolve: any, reject: any) => Promise.resolve(rowsByTable.get(table) || []).then(resolve, reject)
    return query
  }

  const db = {
    selectedTables,
    select: () => chain(),
    insert: () => chain(),
    update: () => chain(),
    delete: () => chain(),
    execute: async () => [],
    transaction: async (callback: (tx: any) => Promise<unknown>) => callback(db),
  } as any
  return db
}

function registerTestIntegration(actionRun = vi.fn(async () => ({ ran: true }))) {
  const options = vi.fn(async (input: Record<string, any>) => ({
    options: [{ label: 'auth-state', value: input.auth?.secret_text === 'fixture-secret' }],
  }))
  registerEmbeddedIntegrations({
    'lazy-auth-callback-test': {
      metadata: () => ({
        displayName: 'Lazy Auth Callback Test',
        description: '',
        logoUrl: '',
        auth: { type: 'CUSTOM_AUTH', displayName: 'Fixture auth', required: true },
        actions: {
          inspect: {
            name: 'inspect',
            displayName: 'Inspect fixture auth',
            description: 'Local test action.',
            requireAuth: true,
            props: {
              account: {
                type: 'DROPDOWN',
                displayName: 'Account',
                required: false,
              },
            },
          },
          use_default: {
            name: 'use_default',
            displayName: 'Use tool default',
            description: 'Local test action for approval context.',
            requireAuth: false,
            props: {
              count: {
                type: 'NUMBER',
                displayName: 'Count',
                required: true,
                defaultValue: 1,
              },
            },
          },
        },
        triggers: {},
      }),
      getAction: (name: string) => name === 'inspect'
        ? { requireAuth: true, props: { account: { type: 'DROPDOWN', options } }, run: actionRun }
        : name === 'use_default'
          ? { requireAuth: false, props: { count: { type: 'NUMBER', defaultValue: 1 } }, run: actionRun }
          : null,
      getTrigger: () => null,
    },
  })
  clearIntegrationCache()
  return { options, actionRun }
}

async function callCallback(token: string, runtime: ReturnType<typeof createMockRuntime>, body: Record<string, unknown>) {
  const app = createTestApp(runtime)
  return app.request('/api/internal/sandbox/callback', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function registerContext(server: any, tools: any[], authCache = new Map<string, unknown>()) {
  return registerExecution({
    mcpServer: server,
    serverTools: tools,
    authCache,
    source: 'mcp_code',
    mcpAuthMethod: 'oauth',
    codeRunCode: 'return true',
    createdAt: Date.now(),
  })
}

afterEach(() => {
  clearIntegrationCache()
  connectionMocks.resolveConnection.mockReset()
  connectionMocks.resolveWorkspaceIntegrationConnection.mockReset()
})

describe('CF Code Mode lazy auth callbacks', () => {
  it('preserves an explicitly unscoped callback when the stored endpoint default identity changes', async () => {
    registerTestIntegration()
    const runtime = createMockRuntime()
    const requested = makeTool()
    runtime.db = createTableDb(new Map([
      [mcpServers, [makeServer({ endUserId })]],
      [mcpServerTools, [requested]],
      [connections, []],
    ]))
    const token = 'cached-null-principal-fixture'
    await runtime.cache.set(`sandbox-cb:${token}`, JSON.stringify({ mcpServerId: serverId, endUserId: null }), 300)
    connectionMocks.resolveConnection.mockResolvedValue(null)
    const response = await callCallback(token, runtime, { type: 'options', integration: requested.integrationName, action: requested.actionName, alias: requested.integrationAlias, propName: 'account' })
    expect(response.status).toBe(200)
    expect(connectionMocks.resolveConnection).toHaveBeenCalledWith(
      expect.anything(), expect.any(String), expect.objectContaining({ orgId, endUserId: null }), expect.anything(),
    )
  })

  it('resolves auth only for the requested tool and preserves direct end-user connection scope', async () => {
    const { options } = registerTestIntegration()
    const connectionId = '550e8400-e29b-41d4-a716-446655440205'
    const directConnection = {
      id: connectionId,
      orgId,
      workspaceId: null,
      endUserId,
      externalId: 'fixture-user-connection',
      integrationName: 'lazy-auth-callback-test',
      authMethodKey: 'fixture-secret-auth',
      type: 'SECRET_TEXT',
      status: 'ACTIVE',
      value: { type: 'SECRET_TEXT', secret_text: 'fixture-secret' },
    }
    const runtime = createMockRuntime()
    runtime.db = createTableDb(new Map([[connections, [directConnection]]]))
    connectionMocks.resolveConnection.mockResolvedValue(directConnection)

    const requested = makeTool({ connectionId })
    const unused = makeTool({
      id: '550e8400-e29b-41d4-a716-446655440206',
      integrationAlias: 'unused',
      connectionId: '550e8400-e29b-41d4-a716-446655440207',
    })
    const token = registerContext(makeServer(), [requested, unused])
    try {
      const response = await callCallback(token, runtime, {
        type: 'options',
        integration: requested.integrationName,
        action: requested.actionName,
        alias: requested.integrationAlias,
        propName: 'account',
      })
      expect(response.status).toBe(200)
      expect(await response.json()).toMatchObject({ result: { options: [{ value: true }] } })
      expect(options).toHaveBeenCalledTimes(1)
      expect(connectionMocks.resolveConnection).toHaveBeenCalledTimes(1)
      expect(connectionMocks.resolveConnection).toHaveBeenCalledWith(
        expect.anything(),
        expect.any(String),
        {
          integrationName: requested.integrationName,
          externalId: directConnection.externalId,
          authMethodKey: directConnection.authMethodKey,
          orgId,
          workspaceId: null,
          endUserId,
        },
        expect.anything(),
      )
    } finally {
      removeExecution(token)
    }
  })

  it('does not reuse stale auth when the explicitly referenced connection has disappeared', async () => {
    registerTestIntegration()
    const missingConnectionId = '550e8400-e29b-41d4-a716-446655440208'
    const runtime = createMockRuntime()
    runtime.db = createTableDb(new Map([[connections, []]]))
    connectionMocks.resolveConnection.mockRejectedValue(new Error('No fixture connection found'))
    const tool = makeTool({ connectionId: missingConnectionId })
    const token = registerContext(makeServer(), [tool])

    try {
      const response = await callCallback(token, runtime, {
        type: 'options',
        integration: tool.integrationName,
        action: tool.actionName,
        alias: tool.integrationAlias,
        propName: 'account',
      })
      expect(response.status).toBe(200)
      expect(await response.json()).toMatchObject({ result: { options: [{ value: false }] } })
      expect(connectionMocks.resolveConnection).toHaveBeenCalledTimes(1)
      expect(connectionMocks.resolveConnection).toHaveBeenCalledWith(
        expect.anything(),
        expect.any(String),
        expect.objectContaining({ integrationName: tool.integrationName, endUserId }),
        expect.anything(),
      )
    } finally {
      removeExecution(token)
    }
  })

  it('rejects alias/integration mismatches before resolving any auth', async () => {
    registerTestIntegration()
    const runtime = createMockRuntime()
    const tool = makeTool({ connectionId: '550e8400-e29b-41d4-a716-446655440209' })
    const token = registerContext(makeServer(), [tool])
    try {
      const response = await callCallback(token, runtime, {
        type: 'options',
        integration: 'different-integration',
        action: tool.actionName,
        alias: tool.integrationAlias,
        propName: 'account',
      })
      expect(response.status).toBe(400)
      expect(await response.json()).toMatchObject({ error: 'Integration/alias mismatch' })
      expect(connectionMocks.resolveConnection).not.toHaveBeenCalled()
    } finally {
      removeExecution(token)
    }
  })

  it('keeps input defaults in the action policy context and blocks before running the action', async () => {
    const { actionRun } = registerTestIntegration()
    const policy = {
      id: '550e8400-e29b-41d4-a716-446655440210',
      orgId,
      workspaceId: null,
      name: 'Block fixture count',
      enabled: true,
      priority: 1,
      sources: ['mcp_code'],
      mcpServerIds: [serverId],
      workspaceIntegrationIds: [],
      integrationAliases: ['primary'],
      integrationNames: ['lazy-auth-callback-test'],
      actionNames: ['use_default'],
      connectionStrategies: [],
      endUserMode: 'any',
      decision: 'block',
      riskMode: 'rules',
      rules: { amountThresholds: [{ path: 'count', gte: 5 }] },
      approvers: [],
      timeoutSeconds: 3600,
      defaultOnTimeout: 'reject',
      reuseWindowSeconds: null,
      approvalAccessMode: 'dashboard_and_hosted_link',
    }
    const runtime = createMockRuntime()
    connectionMocks.resolveConnection.mockRejectedValue(new Error('No fixture connection found'))
    const tool = makeTool({ actionName: 'use_default', inputDefaults: { count: 10 } })
    const token = registerContext(makeServer({ endUserId: null }), [tool])
    runtime.db = createTableDb(new Map([
      [connections, []],
      [approvalPolicies, [policy]],
    ]))

    try {
      const response = await callCallback(token, runtime, {
        integration: tool.integrationName,
        action: tool.actionName,
        alias: tool.integrationAlias,
        input: {},
      })
      expect(response.status).toBe(409)
      expect(await response.text()).toContain('Blocked by approval policy: Block fixture count')
      expect(actionRun).not.toHaveBeenCalled()
    } finally {
      removeExecution(token)
    }
  })
})
