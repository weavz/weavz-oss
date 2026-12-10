import { describe, it, expect } from 'vitest'
import { ConnectionType } from '@weavz/core/types'
import { addonSubscriptions, usageRecords } from '@weavz/core/db'
import { createMockRuntime, createTestApp } from '../helpers'
import { registerExecution, removeExecution } from '../../src/lib/sandbox/callback-registry'
import { clearIntegrationCache, registerEmbeddedIntegrations } from '@weavz/core/integrations'

function createSequencedDb(selectResults: unknown[][]) {
  let selectIdx = 0
  const chain = (result: unknown[]) => {
    const obj: Record<string, any> = {}
    obj.from = () => obj
    obj.leftJoin = () => obj
    obj.where = () => obj
    obj.limit = () => obj
    obj.offset = () => obj
    obj.orderBy = () => obj
    obj.onConflictDoNothing = () => Promise.resolve(result)
    obj.onConflictDoUpdate = () => Promise.resolve(result)
    obj.returning = () => Promise.resolve(result)
    obj.values = () => obj
    obj.set = () => obj
    obj.then = (resolve: any, reject: any) => Promise.resolve(result).then(resolve, reject)
    return obj
  }

  const db = {
    select: () => {
      const result = selectResults[selectIdx] ?? []
      selectIdx += 1
      return chain(result)
    },
    insert: () => chain([]),
    update: () => chain([]),
    delete: () => chain([]),
    execute: () => Promise.resolve([]),
  } as any

  db.transaction = async (callback: (tx: any) => Promise<any>) => callback(db)
  return db
}

function createCallbackBillingDb(actionExecutions: number, reservationRows: unknown[] = [{ action_executions: actionExecutions + 1 }]) {
  const usageRow = { actionExecutions, codeExecutions: 0, sandboxSeconds: 0 }
  const executeCalls: unknown[] = []
  const chain = (result: unknown[]) => {
    const obj: Record<string, any> = {}
    obj.from = () => obj
    obj.leftJoin = () => obj
    obj.where = () => obj
    obj.limit = () => obj
    obj.offset = () => obj
    obj.orderBy = () => obj
    obj.onConflictDoNothing = () => Promise.resolve(result)
    obj.onConflictDoUpdate = () => Promise.resolve(result)
    obj.returning = () => Promise.resolve(result)
    obj.values = () => obj
    obj.set = () => obj
    obj.then = (resolve: any, reject: any) => Promise.resolve(result).then(resolve, reject)
    return obj
  }

  return {
    executeCalls,
    execute: (query: unknown) => {
      executeCalls.push(query)
      return Promise.resolve(reservationRows)
    },
    select: () => {
      let selectedTable: unknown
      const obj = chain([])
      obj.from = (table: unknown) => {
        selectedTable = table
        return obj
      }
      obj.then = (resolve: any, reject: any) => {
        const result = selectedTable === usageRecords
          ? [usageRow]
          : selectedTable === addonSubscriptions
            ? []
            : []
        return Promise.resolve(result).then(resolve, reject)
      }
      return obj
    },
    insert: () => chain([]),
    update: () => chain([]),
    delete: () => chain([]),
  } as any
}

const crossIsolateServer = {
  id: '550e8400-e29b-41d4-a716-446655440041',
  orgId: '550e8400-e29b-41d4-a716-446655440099',
  workspaceId: '550e8400-e29b-41d4-a716-446655440001',
  name: 'Server',
  description: null,
  mode: 'CODE',
  bearerTokenHash: 'hash',
  createdBy: 'test-user',
  endUserId: null,
  suspended: false,
  suspendedAt: null,
  suspendReason: null,
  createdAt: new Date(),
  updatedAt: new Date(),
} as any

const crossIsolateTool = {
  id: '550e8400-e29b-41d4-a716-446655440042',
  mcpServerId: crossIsolateServer.id,
  integrationName: 'slack',
  integrationAlias: 'slack_alias',
  actionName: 'send_message',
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
} as any

const callbackPartial = {
  id: '550e8400-e29b-41d4-a716-446655440043',
  orgId: crossIsolateServer.orgId,
  workspaceId: crossIsolateServer.workspaceId,
  integrationName: 'callback-partials-test',
  integrationAlias: 'cp',
  actionName: 'echo',
  name: 'callback-locked-method',
  values: { method: 'POST', enforced: 'partial', fromPartial: 'yes' },
  enforcedKeys: ['enforced'],
  isDefault: false,
  createdAt: new Date(),
  updatedAt: new Date(),
} as any

const callbackTool = {
  id: '550e8400-e29b-41d4-a716-446655440044',
  mcpServerId: crossIsolateServer.id,
  integrationName: 'callback-partials-test',
  integrationAlias: 'cp',
  actionName: 'echo',
  toolType: 'ACTION',
  connectionId: null,
  sourceWorkspaceIntegrationId: null,
  inputDefaults: { method: 'GET', enforced: 'default' },
  displayName: null,
  description: null,
  partialIds: [callbackPartial.id],
  sortOrder: 0,
  createdAt: new Date(),
  updatedAt: new Date(),
} as any

function registerCallbackPartialsIntegration() {
  registerEmbeddedIntegrations({
    'callback-partials-test': {
      metadata: () => ({
        displayName: 'Callback Partials Test',
        description: '',
        logoUrl: '',
        actions: {
          echo: {
            name: 'echo',
            displayName: 'Echo',
            description: 'Echo input',
            requireAuth: false,
            props: {
              method: {
                type: 'SHORT_TEXT',
                displayName: 'Method',
                required: true,
              },
              enforced: {
                type: 'SHORT_TEXT',
                displayName: 'Enforced',
                required: true,
              },
              fromPartial: {
                type: 'SHORT_TEXT',
                displayName: 'From partial',
                required: true,
              },
              runtimeOnly: {
                type: 'SHORT_TEXT',
                displayName: 'Runtime only',
                required: false,
              },
              choice: {
                type: 'DROPDOWN',
                displayName: 'Choice',
                required: false,
              },
            },
          },
        },
        triggers: {},
      }),
      getAction: (name: string) => name === 'echo'
        ? {
            requireAuth: false,
            props: {
              choice: {
                type: 'DROPDOWN',
                displayName: 'Choice',
                required: false,
                options: async (input: Record<string, unknown>) => ({
                  options: [{
                    label: `${input.fromPartial}:${input.runtimeOnly}`,
                    value: input.enforced,
                  }],
                }),
              },
            },
            run: async (context: any) => context.propsValue,
          }
        : null,
      getTrigger: () => null,
    },
  })
  clearIntegrationCache()
}

function registerCallbackAuthOptionsIntegration() {
  registerEmbeddedIntegrations({
    'callback-auth-options-test': {
      metadata: () => ({
        displayName: 'Callback Auth Options Test',
        description: '',
        logoUrl: '',
        actions: {},
        triggers: {},
      }),
      getAction: (name: string) => name === 'select'
        ? {
            requireAuth: true,
            props: {
              account: {
                type: 'DROPDOWN',
                displayName: 'Account',
                required: true,
                options: async (input: Record<string, unknown>) => ({
                  options: [{ label: 'auth', value: input.auth }],
                }),
              },
            },
            run: async (context: any) => context.propsValue,
          }
        : null,
      getTrigger: () => null,
    },
  })
  clearIntegrationCache()
}

function registerCallbackOAuthFailureIntegration() {
  registerEmbeddedIntegrations({
    'callback-oauth-failure-test': {
      metadata: () => ({
        displayName: 'Callback OAuth Failure Test',
        description: '',
        logoUrl: '',
        auth: { type: 'OAUTH2', displayName: 'OAuth', required: true },
        actions: {
          fail_auth: {
            name: 'fail_auth',
            displayName: 'Fail Auth',
            description: 'Fails with an OAuth token error.',
            requireAuth: true,
            props: {},
          },
        },
        triggers: {},
      }),
      getAction: (name: string) => name === 'fail_auth'
        ? {
            requireAuth: true,
            props: {},
            run: async () => {
              throw new Error('Invalid token')
            },
          }
        : null,
      getTrigger: () => null,
    },
  })
  clearIntegrationCache()
}

function registerCallbackRuntimeIntegration() {
  registerEmbeddedIntegrations({
    'callback-runtime-test': {
      metadata: () => ({
        displayName: 'Callback Runtime Test',
        description: '',
        logoUrl: '',
        actions: {},
        triggers: {},
      }),
      getAction: (name: string) => name === 'echo_runtime'
        ? {
            requireAuth: false,
            props: {},
            run: async (context: any) => ({
              apiUrl: context.server.apiUrl,
              value: context.propsValue.value,
            }),
          }
        : null,
      getTrigger: () => null,
    },
  })
  clearIntegrationCache()
}

function mockExecutionToken() {
  const runtime = createMockRuntime()
  const token = registerExecution({
    mcpServer: {
      id: '550e8400-e29b-41d4-a716-446655440021',
      orgId: '550e8400-e29b-41d4-a716-446655440099',
      workspaceId: '550e8400-e29b-41d4-a716-446655440001',
      name: 'Server',
      description: null,
      mode: 'CODE',
      bearerTokenHash: 'hash',
      createdBy: 'test-user',
      endUserId: null,
      suspended: false,
      suspendedAt: null,
      suspendReason: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    } as any,
    serverTools: [{
      id: '550e8400-e29b-41d4-a716-446655440022',
      mcpServerId: '550e8400-e29b-41d4-a716-446655440021',
      integrationName: 'slack',
      integrationAlias: 'slack_alias',
      actionName: 'send_message',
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
    }] as any,
    authCache: new Map(),
    createdAt: Date.now(),
  })

  return { token, runtime }
}

describe('Sandbox callback integrity checks', () => {
  it('rejects integration/alias mismatch for action execution', async () => {
    const { token, runtime } = mockExecutionToken()
    const app = createTestApp(runtime)

    const res = await app.request('/api/internal/sandbox/callback', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        integration: 'gmail',
        action: 'send_message',
        alias: 'slack_alias',
        input: {},
      }),
    })

    expect(res.status).toBe(400)
    const json = await res.json() as any
    expect(json.error).toContain('Integration/alias mismatch')

    removeExecution(token)
  })

  it('rejects integration/alias mismatch for options lookups', async () => {
    const { token, runtime } = mockExecutionToken()
    const app = createTestApp(runtime)

    const res = await app.request('/api/internal/sandbox/callback', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        type: 'options',
        integration: 'gmail',
        action: 'send_message',
        propName: 'channel',
        alias: 'slack_alias',
      }),
    })

    expect(res.status).toBe(400)
    const json = await res.json() as any
    expect(json.error).toContain('Integration/alias mismatch')

    removeExecution(token)
  })

  it('resolves aliased options lookups when alias is omitted and match is unique', async () => {
    const runtime = createMockRuntime()
    const token = registerExecution({
      mcpServer: {
        id: '550e8400-e29b-41d4-a716-446655440031',
        orgId: '550e8400-e29b-41d4-a716-446655440099',
        workspaceId: '550e8400-e29b-41d4-a716-446655440001',
        name: 'Server',
        description: null,
        mode: 'CODE',
        bearerTokenHash: 'hash',
        createdBy: 'test-user',
        endUserId: null,
        suspended: false,
        suspendedAt: null,
        suspendReason: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      } as any,
      serverTools: [{
        id: '550e8400-e29b-41d4-a716-446655440032',
        mcpServerId: '550e8400-e29b-41d4-a716-446655440031',
        integrationName: 'slack',
        integrationAlias: 'slack_alias',
        actionName: 'does_not_exist',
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
      }] as any,
      authCache: new Map(),
      createdAt: Date.now(),
    })

    const app = createTestApp(runtime)
    const res = await app.request('/api/internal/sandbox/callback', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        type: 'options',
        integration: 'slack',
        action: 'does_not_exist',
        propName: 'channel',
      }),
    })

    expect(res.status).toBe(404)
    const json = await res.json() as any
    expect(json.error).toContain('Action not found')
    expect(json.error).not.toContain('Tool not found')

    removeExecution(token)
  })

  it('keeps alias/integration checks when reconstructing callbacks from shared cache', async () => {
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([[crossIsolateServer], [crossIsolateTool]])
    const token = 'cross-isolate-token'
    await runtime.cache.set(`sandbox-cb:${token}`, JSON.stringify({ mcpServerId: crossIsolateServer.id }), 300)

    const app = createTestApp(runtime)
    const res = await app.request('/api/internal/sandbox/callback', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        integration: 'gmail',
        action: 'send_message',
        alias: 'slack_alias',
        input: {},
      }),
    })

    expect(res.status).toBe(400)
    const json = await res.json() as any
    expect(json.error).toContain('Integration/alias mismatch')
  })

  it('uses the current request runtime for same-isolate sandbox callbacks', async () => {
    registerCallbackRuntimeIntegration()
    const callbackRuntime = createMockRuntime()
    callbackRuntime.config = { ...callbackRuntime.config, publicUrl: 'https://callback-runtime.weavz.test' }
    const token = registerExecution({
      mcpServer: { ...crossIsolateServer, workspaceId: null },
      serverTools: [{
        ...callbackTool,
        id: '550e8400-e29b-41d4-a716-446655440046',
        integrationName: 'callback-runtime-test',
        integrationAlias: 'crt',
        actionName: 'echo_runtime',
        inputDefaults: null,
        partialIds: null,
      }] as any,
      authCache: new Map([['default:crt', null]]),
      createdAt: Date.now(),
    })

    try {
      const app = createTestApp(callbackRuntime)
      const res = await app.request('/api/internal/sandbox/callback', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          integration: 'callback-runtime-test',
          action: 'echo_runtime',
          alias: 'crt',
          input: { value: 'ok' },
        }),
      })

      const json = await res.json() as any
      expect(res.status, JSON.stringify(json)).toBe(200)
      expect(json.result).toEqual({
        apiUrl: 'https://callback-runtime.weavz.test',
        value: 'ok',
      })
    } finally {
      removeExecution(token)
      clearIntegrationCache()
    }
  })

  it('returns auth recovery failures as action errors instead of sandbox 500s', async () => {
    registerCallbackOAuthFailureIntegration()
    const runtime = createMockRuntime()
    const workspaceIntegration = {
      id: '550e8400-e29b-41d4-a716-446655440050',
      workspaceId: crossIsolateServer.workspaceId,
      integrationName: 'callback-oauth-failure-test',
      alias: 'oauthfail',
      connectionStrategy: 'per_user',
      connectionId: null,
    }
    runtime.db = createSequencedDb(Array.from({ length: 6 }, () => [workspaceIntegration]))

    const token = registerExecution({
      mcpServer: {
        ...crossIsolateServer,
        endUserId: '550e8400-e29b-41d4-a716-446655440051',
      },
      serverTools: [{
        ...callbackTool,
        id: '550e8400-e29b-41d4-a716-446655440052',
        integrationName: 'callback-oauth-failure-test',
        integrationAlias: 'oauthfail',
        actionName: 'fail_auth',
        sourceWorkspaceIntegrationId: workspaceIntegration.id,
        inputDefaults: null,
        partialIds: null,
      }] as any,
      authCache: new Map([[
        workspaceIntegration.id,
        {
          id: 'conn_1',
          value: {
            type: ConnectionType.OAUTH2,
            access_token: 'expired-token',
          },
        },
      ]]),
      createdAt: Date.now(),
    })

    try {
      const app = createTestApp(runtime)
      const res = await app.request('/api/internal/sandbox/callback', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          integration: 'callback-oauth-failure-test',
          action: 'fail_auth',
          alias: 'oauthfail',
          input: {},
        }),
      })

      const json = await res.json() as any
      expect(res.status, JSON.stringify(json)).toBe(400)
      expect(json.error).toContain('Connect portal:')
      expect(json.error).toContain('/connect/portal?token=eut_')
    } finally {
      removeExecution(token)
      clearIntegrationCache()
    }
  })

  it('returns action input validation errors as callback 400s', async () => {
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([[]])
    const token = registerExecution({
      mcpServer: crossIsolateServer,
      serverTools: [
        {
          ...callbackTool,
          id: '550e8400-e29b-41d4-a716-446655440053',
          integrationName: 'hash-encode',
          integrationAlias: 'hash',
          actionName: 'hash',
          inputDefaults: null,
          partialIds: null,
        },
        {
          ...callbackTool,
          id: '550e8400-e29b-41d4-a716-446655440054',
          integrationName: 'datetime',
          integrationAlias: 'datetime',
          actionName: 'parse_date',
          inputDefaults: null,
          partialIds: null,
        },
      ] as any,
      authCache: new Map([['default:hash', null], ['default:datetime', null]]),
      createdAt: Date.now(),
    })

    try {
      const app = createTestApp(runtime)
      const res = await app.request('/api/internal/sandbox/callback', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          integration: 'hash-encode',
          action: 'hash',
          alias: 'hash',
          input: { text: 'hello', algorithm: 'SHA-256' },
        }),
      })

      const json = await res.json() as any
      expect(res.status, JSON.stringify(json)).toBe(400)
      expect(json.error).toContain('Invalid input for hash.hash')
      expect(json.error).toContain('invalid value "SHA-256" for "algorithm"')
      expect(json.error).toContain('Allowed: "sha256", "sha1"')

      const dateRes = await app.request('/api/internal/sandbox/callback', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          integration: 'datetime',
          action: 'parse_date',
          alias: 'datetime',
          input: { date: '2026-05-18' },
        }),
      })

      const dateJson = await dateRes.json() as any
      expect(dateRes.status, JSON.stringify(dateJson)).toBe(400)
      expect(dateJson.error).toContain('Invalid input for datetime.parse_date')
      expect(dateJson.error).toContain('unknown key "date"')
      expect(dateJson.error).toContain('missing required key "dateString"')
    } finally {
      removeExecution(token)
    }
  })

  it('meters each sandbox action callback as an action execution', async () => {
    registerCallbackRuntimeIntegration()
    const runtime = createMockRuntime()
    runtime.config = { ...runtime.config, publicUrl: 'https://callback-runtime.weavz.test', stripeSecretKey: 'sk_test_dummy' }
    const db = createCallbackBillingDb(0)
    runtime.db = db
    await runtime.cache.set(`plan:${crossIsolateServer.orgId}`, 'free', 60)

    const token = registerExecution({
      mcpServer: { ...crossIsolateServer, workspaceId: null },
      serverTools: [{
        ...callbackTool,
        id: '550e8400-e29b-41d4-a716-446655440047',
        integrationName: 'callback-runtime-test',
        integrationAlias: 'crt',
        actionName: 'echo_runtime',
        inputDefaults: null,
        partialIds: null,
      }] as any,
      authCache: new Map([['default:crt', null]]),
      createdAt: Date.now(),
    })

    try {
      const app = createTestApp(runtime)
      const res = await app.request('/api/internal/sandbox/callback', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          integration: 'callback-runtime-test',
          action: 'echo_runtime',
          alias: 'crt',
          input: { value: 'bill-me' },
        }),
      })

      const json = await res.json() as any
      expect(res.status, JSON.stringify(json)).toBe(200)
      expect(json.result).toEqual({
        apiUrl: 'https://callback-runtime.weavz.test',
        value: 'bill-me',
      })
      expect(db.executeCalls).toHaveLength(1)
    } finally {
      removeExecution(token)
      clearIntegrationCache()
    }
  })

  it('applies explicit partials and enforced values for CF sandbox action callbacks', async () => {
    registerCallbackPartialsIntegration()
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([[callbackPartial]])
    const token = registerExecution({
      mcpServer: crossIsolateServer,
      serverTools: [callbackTool],
      authCache: new Map([['default:cp', null]]),
      createdAt: Date.now(),
    })

    try {
      const app = createTestApp(runtime)
      const res = await app.request('/api/internal/sandbox/callback', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          integration: 'callback-partials-test',
          action: 'echo',
          alias: 'cp',
          input: { method: 'PATCH', enforced: 'runtime', runtimeOnly: 'ok' },
        }),
      })

      expect(res.status).toBe(200)
      const json = await res.json() as any
      expect(json.result).toMatchObject({
        method: 'PATCH',
        enforced: 'partial',
        fromPartial: 'yes',
        runtimeOnly: 'ok',
      })
    } finally {
      removeExecution(token)
      clearIntegrationCache()
    }
  })

  it('applies partials to CF sandbox options callbacks', async () => {
    registerCallbackPartialsIntegration()
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([[callbackPartial]])
    const token = registerExecution({
      mcpServer: crossIsolateServer,
      serverTools: [callbackTool],
      authCache: new Map([['default:cp', null]]),
      createdAt: Date.now(),
    })

    try {
      const app = createTestApp(runtime)
      const res = await app.request('/api/internal/sandbox/callback', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          type: 'options',
          integration: 'callback-partials-test',
          action: 'echo',
          propName: 'choice',
          alias: 'cp',
          context: { enforced: 'runtime', runtimeOnly: 'ok' },
        }),
      })

      expect(res.status).toBe(200)
      const json = await res.json() as any
      expect(json.result.options).toEqual([{ label: 'yes:ok', value: 'partial' }])
    } finally {
      removeExecution(token)
      clearIntegrationCache()
    }
  })

  it('serves schema and validation probes from CF sandbox callbacks without action execution', async () => {
    registerCallbackPartialsIntegration()
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([[callbackPartial], [callbackPartial], [callbackPartial]])
    const token = registerExecution({
      mcpServer: crossIsolateServer,
      serverTools: [callbackTool],
      authCache: new Map([['default:cp', null]]),
      createdAt: Date.now(),
    })

    try {
      const app = createTestApp(runtime)
      const schemaRes = await app.request('/api/internal/sandbox/callback', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          type: 'schema',
          integration: 'callback-partials-test',
          action: 'echo',
          alias: 'cp',
        }),
      })

      expect(schemaRes.status).toBe(200)
      const schemaJson = await schemaRes.json() as any
      expect(schemaJson.result.hiddenKeys).toEqual(['enforced', 'fromPartial', 'method'])
      expect(Object.keys(schemaJson.result.inputSchema.properties)).toEqual(['runtimeOnly', 'choice'])
      expect(schemaJson.result.instructions.join(' ')).toContain('weavz.$validate')

      const validateRes = await app.request('/api/internal/sandbox/callback', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          type: 'validate',
          integration: 'callback-partials-test',
          action: 'echo',
          alias: 'cp',
          input: { runtimeOnly: 'ok', unexpected: true },
        }),
      })

      expect(validateRes.status).toBe(200)
      const validateJson = await validateRes.json() as any
      expect(validateJson.result.valid).toBe(false)
      expect(validateJson.result.error).toContain('unknown key "unexpected"')
      expect(validateJson.result.checkedInputKeys).toContain('method')
      expect(validateJson.result.checkedInputKeys).toContain('fromPartial')
    } finally {
      removeExecution(token)
      clearIntegrationCache()
    }
  })

  it('scopes OAuth auth before invoking CF sandbox options callbacks', async () => {
    registerCallbackAuthOptionsIntegration()
    const runtime = createMockRuntime()
    const authOptionsTool = {
      ...callbackTool,
      id: '550e8400-e29b-41d4-a716-446655440045',
      integrationName: 'callback-auth-options-test',
      integrationAlias: 'cao',
      actionName: 'select',
      inputDefaults: null,
      partialIds: null,
    } as any
    const token = registerExecution({
      mcpServer: crossIsolateServer,
      serverTools: [authOptionsTool],
      authCache: new Map([[
        'default:cao',
        {
          id: 'conn_1',
          value: {
            type: ConnectionType.OAUTH2,
            access_token: 'access-token',
            refresh_token: 'refresh-token',
            client_secret: 'client-secret',
            data: {
              keep: 'data-ok',
              client_secret: 'nested-secret',
              nested: { client_id: 'nested-client-id', region: 'us' },
            },
            props: {
              keep: 'props-ok',
              client_id: 'props-client-id',
              nested: { client_secret: 'props-client-secret', baseUrl: 'https://api.example.com' },
            },
          },
        },
      ]]),
      createdAt: Date.now(),
    })

    try {
      const app = createTestApp(runtime)
      const res = await app.request('/api/internal/sandbox/callback', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          type: 'options',
          integration: 'callback-auth-options-test',
          action: 'select',
          propName: 'account',
          alias: 'cao',
        }),
      })

      expect(res.status).toBe(200)
      const json = await res.json() as any
      const scopedAuth = json.result.options[0].value
      expect(scopedAuth).toEqual({
        type: ConnectionType.OAUTH2,
        access_token: 'access-token',
        data: { keep: 'data-ok', nested: { region: 'us' } },
        props: { keep: 'props-ok', nested: { baseUrl: 'https://api.example.com' } },
      })
      expect(JSON.stringify(scopedAuth)).not.toContain('refresh-token')
      expect(JSON.stringify(scopedAuth)).not.toContain('client-secret')
      expect(JSON.stringify(scopedAuth)).not.toContain('client-id')
    } finally {
      removeExecution(token)
      clearIntegrationCache()
    }
  })

  it('rejects malformed shared-cache callback state', async () => {
    const runtime = createMockRuntime()
    await runtime.cache.set('sandbox-cb:malformed-token', 'not-json', 300)

    const app = createTestApp(runtime)
    const res = await app.request('/api/internal/sandbox/callback', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer malformed-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        integration: 'slack',
        action: 'send_message',
        alias: 'slack_alias',
        input: {},
      }),
    })

    expect(res.status).toBe(401)
    const json = await res.json() as any
    expect(json.error).toContain('Invalid or expired callback token')
  })

  it('rejects callbacks reconstructed for suspended MCP servers', async () => {
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([[{ ...crossIsolateServer, suspendedAt: new Date() }]])
    const token = 'suspended-cross-isolate-token'
    await runtime.cache.set(`sandbox-cb:${token}`, JSON.stringify({ mcpServerId: crossIsolateServer.id }), 300)

    const app = createTestApp(runtime)
    const res = await app.request('/api/internal/sandbox/callback', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        integration: 'slack',
        action: 'send_message',
        alias: 'slack_alias',
        input: {},
      }),
    })

    expect(res.status).toBe(403)
    const json = await res.json() as any
    expect(json.error).toContain('MCP server suspended')
  })
})
