import { describe, it, expect, vi } from 'vitest'
import {
  convertPropsToJsonSchema,
  mapPropType,
  buildToolDescription,
  handleMcpRequest,
  generateMcpToken,
  generateMcpOAuthAccessToken,
  hashToken,
  validateMcpAuth,
  validateMcpAuthByBearer,
} from '../../src/lib/mcp/protocol'
import type { SerializedIntegrationProperty } from '@weavz/core/integrations'
import { clearIntegrationCache, registerEmbeddedIntegrations } from '@weavz/core/integrations'
import { activityLog, addonSubscriptions, mcpServerTools, sandboxInstances, usageRecords, workspaceIntegrations } from '@weavz/core/db'
import { PgDialect } from 'drizzle-orm/pg-core'
import { createMockRuntime } from '../helpers'

function createSequencedDb(selectResults: unknown[][]) {
  let selectIdx = 0
  const chain = (result: unknown[]) => {
    const obj: Record<string, any> = {}
    obj.from = () => obj
    obj.innerJoin = () => obj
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

  const nextSelect = () => {
    const result = selectResults[selectIdx] ?? []
    selectIdx += 1
    return result
  }

  const db = {
    select: () => chain(nextSelect()),
    insert: () => chain([]),
    delete: () => chain([]),
    update: () => chain([]),
    execute: () => Promise.resolve([]),
    transaction: async (callback: (tx: any) => Promise<any>) => callback(db),
  } as any

  return db
}

function createTableResultDb(resultsByTable: Map<unknown, unknown[]>) {
  const chain = (result: unknown[]) => {
    const obj: Record<string, any> = {}
    obj.from = (table: unknown) => chain(resultsByTable.get(table) ?? [])
    obj.innerJoin = () => obj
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
    select: () => chain([]),
    insert: () => chain([]),
    delete: () => chain([]),
    update: () => chain([]),
    execute: () => Promise.resolve([]),
    transaction: async (callback: (tx: any) => Promise<any>) => callback(db),
  } as any

  return db
}

function createUsageDb(actionExecutions: number, orgId: string) {
  const usageRow = {
    id: 'usage-fixture', orgId, periodStart: new Date(new Date().getFullYear(), new Date().getMonth(), 1),
    actionExecutions,
    codeExecutions: 0,
    sandboxSeconds: 0,
  }
  let receipt: any

  const chain = (result: unknown[]) => {
    const obj: Record<string, any> = {}
    obj.from = () => obj
    obj.where = () => obj
    obj.limit = () => obj
    obj.orderBy = () => obj
    obj.onConflictDoUpdate = () => Promise.resolve(result)
    obj.values = () => obj
    obj.then = (resolve: any, reject: any) => Promise.resolve(result).then(resolve, reject)
    return obj
  }

  const db: any = {
    insert: (table: unknown) => {
      const obj = chain([])
      obj.values = (value: any) => { if (table === sandboxInstances) receipt = structuredClone(value); return obj }
      return obj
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
          : selectedTable === sandboxInstances && receipt ? [receipt]
          : selectedTable === addonSubscriptions
            ? []
            : []
        return Promise.resolve(result).then(resolve, reject)
      }
      return obj
    },
    insertResult: [],
    execute: () => Promise.resolve([]),
    update: (table: unknown) => ({ set: (value: any) => {
      const apply = () => {
        if (table === usageRecords) {
          const query = new PgDialect().sqlToQuery(value.sandboxSeconds)
          usageRow.sandboxSeconds = query.sql.includes('greatest') ? Math.max(0, usageRow.sandboxSeconds - Number(query.params[0])) : usageRow.sandboxSeconds + Number(query.params[0])
        } else if (table === sandboxInstances) Object.assign(receipt, value)
        return [{ current: usageRow.sandboxSeconds }]
      }
      return { where: () => ({ returning: () => Promise.resolve(apply()), then: (resolve: any, reject: any) => Promise.resolve().then(apply).then(resolve, reject) }) }
    } }),
    transaction: (callback: any) => callback(db),
  } as any
  return db
}

// ============================================================================
// mapPropType
// ============================================================================

describe('mapPropType', () => {
  it('maps string-like types to "string"', () => {
    expect(mapPropType('SHORT_TEXT')).toBe('string')
    expect(mapPropType('LONG_TEXT')).toBe('string')
    expect(mapPropType('FILE')).toBe('string')
    expect(mapPropType('STATIC_DROPDOWN')).toBe('string')
    expect(mapPropType('DROPDOWN')).toBe('string')
    expect(mapPropType('DYNAMIC')).toBe('string')
  })

  it('maps NUMBER to "number"', () => {
    expect(mapPropType('NUMBER')).toBe('number')
  })

  it('maps CHECKBOX to "boolean"', () => {
    expect(mapPropType('CHECKBOX')).toBe('boolean')
  })

  it('maps array-like types to "array"', () => {
    expect(mapPropType('ARRAY')).toBe('array')
    expect(mapPropType('STATIC_MULTI_SELECT_DROPDOWN')).toBe('array')
    expect(mapPropType('MULTI_SELECT_DROPDOWN')).toBe('array')
  })

  it('maps object-like types to "object"', () => {
    expect(mapPropType('OBJECT')).toBe('object')
    expect(mapPropType('JSON')).toBe('object')
    expect(mapPropType('CUSTOM_AUTH')).toBe('object')
    expect(mapPropType('OAUTH2')).toBe('object')
  })

  it('defaults unknown types to "string"', () => {
    expect(mapPropType('UNKNOWN_TYPE')).toBe('string')
    expect(mapPropType('')).toBe('string')
  })
})

// ============================================================================
// convertPropsToJsonSchema
// ============================================================================

describe('convertPropsToJsonSchema', () => {
  const baseProps: Record<string, SerializedIntegrationProperty> = {
    url: {
      type: 'SHORT_TEXT',
      displayName: 'URL',
      description: 'The request URL',
      required: true,
    },
    method: {
      type: 'STATIC_DROPDOWN',
      displayName: 'Method',
      description: 'HTTP method',
      required: true,
      options: {
        options: [
          { label: 'GET', value: 'GET' },
          { label: 'POST', value: 'POST' },
          { label: 'PUT', value: 'PUT' },
        ],
      },
    },
    body: {
      type: 'JSON',
      displayName: 'Body',
      description: 'Request body',
      required: false,
    },
    channel: {
      type: 'DROPDOWN',
      displayName: 'Channel',
      description: 'Slack channel',
      required: true,
      refreshers: ['workspace'],
    },
  }

  it('generates valid JSON Schema structure', () => {
    const schema = convertPropsToJsonSchema(baseProps, {})
    expect(schema.type).toBe('object')
    expect(schema.properties).toBeDefined()
    expect(schema.required).toBeInstanceOf(Array)
  })

  it('includes all properties', () => {
    const schema = convertPropsToJsonSchema(baseProps, {})
    expect(Object.keys(schema.properties)).toEqual(
      expect.arrayContaining(['url', 'method', 'body', 'channel'])
    )
  })

  it('marks required properties in required array', () => {
    const schema = convertPropsToJsonSchema(baseProps, {})
    expect(schema.required).toContain('url')
    expect(schema.required).toContain('method')
    expect(schema.required).toContain('channel')
    expect(schema.required).not.toContain('body')
  })

  it('maps property types to JSON Schema types', () => {
    const schema = convertPropsToJsonSchema(baseProps, {})
    expect((schema.properties['url'] as any).type).toBe('string')
    expect((schema.properties['method'] as any).type).toBe('string')
    expect((schema.properties['body'] as any).type).toBe('object')
    expect((schema.properties['channel'] as any).type).toBe('string')
  })

  it('advertises dynamic dashboard datasets as arrays in Tool Mode schemas', () => {
    const schema = convertPropsToJsonSchema({
      datasets: {
        type: 'JSON',
        displayName: 'Datasets',
        description: 'Array of named datasets.',
        required: true,
      },
    }, { integrationName: 'weavz-dynamic-dashboard' })

    expect((schema.properties.datasets as any).type).toBe('array')
    expect((schema.properties.datasets as any).items.required).toEqual(['id', 'data'])
    expect((schema.properties.datasets as any).items.properties.role.enum).toContain('baseline')
  })

  it('advertises local computer structured arrays in Tool Mode schemas', () => {
    const dragSchema = convertPropsToJsonSchema({
      path: {
        type: 'JSON',
        displayName: 'Path',
        description: 'Drag path.',
        required: true,
      },
    }, { integrationName: 'local-computer-control', actionName: 'drag' })
    expect((dragSchema.properties.path as any).type).toBe('array')
    expect((dragSchema.properties.path as any).minItems).toBe(2)

    const pressKeySchema = convertPropsToJsonSchema({
      modifiers: {
        type: 'ARRAY',
        displayName: 'Modifiers',
        description: 'Keyboard modifiers.',
        required: false,
      },
    }, { integrationName: 'local-computer-control', actionName: 'press_key' })
    expect((pressKeySchema.properties.modifiers as any).type).toBe('array')
    expect((pressKeySchema.properties.modifiers as any).items.enum).toContain('cmd')

    const runStepsSchema = convertPropsToJsonSchema({
      steps: {
        type: 'JSON',
        displayName: 'Steps',
        description: 'Batch steps.',
        required: true,
      },
    }, { integrationName: 'local-computer-control', actionName: 'run_steps' })
    expect((runStepsSchema.properties.steps as any).type).toBe('array')
    const stepSchemas = (runStepsSchema.properties.steps as any).items.oneOf
    expect(stepSchemas.some((schema: any) => schema.properties.op.enum.includes('observe'))).toBe(true)
    expect(stepSchemas.some((schema: any) => schema.properties.op.enum.includes('press_ref'))).toBe(true)
    expect(stepSchemas.some((schema: any) => schema.properties.op.enum.includes('wait_for'))).toBe(true)
    expect(stepSchemas.some((schema: any) => schema.properties.op.enum.includes('move_mouse'))).toBe(true)
    const pressRefStep = stepSchemas.find((schema: any) => schema.properties.op.enum.includes('press_ref'))
    expect(pressRefStep.properties.params.required).toEqual(['observationId', 'ref'])
    expect(pressRefStep.properties).toHaveProperty('delayMs')
    expect(pressRefStep.properties.waitUntil.properties.condition.enum).toContain('screen_stable')
    const dragStep = stepSchemas.find((schema: any) => schema.properties.op.enum.includes('drag'))
    expect(dragStep.properties.params.properties.path.items.oneOf).toHaveLength(2)
    const clickStep = stepSchemas.find((schema: any) => schema.properties.op.enum.includes('click'))
    expect(clickStep.properties.params.required).toEqual(['x', 'y'])
    expect(clickStep.properties).not.toHaveProperty('intent')
    expect(clickStep.properties.params.properties).not.toHaveProperty('intent')
    const waitForStep = stepSchemas.find((schema: any) => schema.properties.op.enum.includes('wait_for'))
    expect(waitForStep.properties.params.required).toEqual(['condition'])
    expect(waitForStep.properties.params.properties.condition.enum).toContain('element_enabled')

    const waitForSchema = convertPropsToJsonSchema({
      condition: {
        type: 'STATIC_DROPDOWN',
        displayName: 'Condition',
        required: true,
        options: { options: [] },
      },
    } as any, { integrationName: 'local-computer-control', actionName: 'wait_for' })
    expect((waitForSchema.properties.condition as any).enum).toContain('text_present')

    const intentSchema = convertPropsToJsonSchema({
      intent: {
        type: 'SHORT_TEXT',
        displayName: 'Intent caption',
        description: 'Caption.',
        required: false,
      },
    }, { integrationName: 'local-computer-control', actionName: 'click' })
    expect((intentSchema.properties.intent as any).maxLength).toBe(80)
    expect((intentSchema.properties.intent as any).description).toContain('Do not include secrets')
  })

  it('includes enum values from static dropdown options', () => {
    const schema = convertPropsToJsonSchema(baseProps, {})
    const methodSchema = schema.properties['method'] as any
    expect(methodSchema.enum).toEqual(['GET', 'POST', 'PUT'])
  })

  it('appends refresher info to description', () => {
    const schema = convertPropsToJsonSchema(baseProps, {})
    const channelSchema = schema.properties['channel'] as any
    expect(channelSchema.description).toContain('workspace')
    expect(channelSchema.description).toContain('Depends on')
  })

  it('skips properties with inputDefaults set', () => {
    const schema = convertPropsToJsonSchema(baseProps, {
      inputDefaults: { method: 'POST', body: '{}' },
    })
    expect(schema.properties['method']).toBeUndefined()
    expect(schema.properties['body']).toBeUndefined()
    expect(schema.properties['url']).toBeDefined()
    expect(schema.properties['channel']).toBeDefined()
    expect(schema.required).not.toContain('method')
  })

  it('handles empty props', () => {
    const schema = convertPropsToJsonSchema({}, {})
    expect(schema.type).toBe('object')
    expect(Object.keys(schema.properties)).toHaveLength(0)
    expect(schema.required).toHaveLength(0)
  })

  it('uses displayName as description fallback', () => {
    const props: Record<string, SerializedIntegrationProperty> = {
      field: {
        type: 'SHORT_TEXT',
        displayName: 'My Field',
        required: false,
      },
    }
    const schema = convertPropsToJsonSchema(props, {})
    expect((schema.properties['field'] as any).description).toBe('My Field')
  })
})

// ============================================================================
// buildToolDescription
// ============================================================================

describe('buildToolDescription', () => {
  it('uses tool description when available', () => {
    const desc = buildToolDescription(
      {
        displayName: 'Send Message',
        description: 'Send a message to a channel',
        props: {},
      },
      { description: 'Custom tool desc' } as any,
      { displayName: 'Slack' }
    )
    expect(desc).toBe('Custom tool desc')
  })

  it('falls back to action description', () => {
    const desc = buildToolDescription(
      {
        displayName: 'Send Message',
        description: 'Send a message to a channel',
        props: {},
      },
      { description: null } as any,
      { displayName: 'Slack' }
    )
    expect(desc).toBe('Send a message to a channel')
  })

  it('generates description from integration and action names when both descriptions empty', () => {
    const desc = buildToolDescription(
      {
        displayName: 'Send Message',
        description: '',
        props: {},
      },
      { description: '' } as any,
      { displayName: 'Slack' }
    )
    expect(desc).toBe('Slack: Send Message')
  })

  it('appends property dependencies for props with refreshers', () => {
    const desc = buildToolDescription(
      {
        displayName: 'Insert Row',
        description: 'Insert a row in a sheet',
        props: {
          spreadsheetId: {
            type: 'DROPDOWN',
            displayName: 'Spreadsheet',
            required: true,
          },
          sheetId: {
            type: 'DROPDOWN',
            displayName: 'Sheet',
            required: true,
            refreshers: ['spreadsheetId'],
          },
          values: {
            type: 'DYNAMIC',
            displayName: 'Values',
            required: true,
            refreshers: ['spreadsheetId', 'sheetId'],
          },
        },
      },
      { description: null } as any,
      { displayName: 'Google Sheets' }
    )
    expect(desc).toContain('Property dependencies')
    expect(desc).toContain('"sheetId" requires: spreadsheetId')
    expect(desc).toContain('"values" requires: spreadsheetId, sheetId')
  })

  it('does not append dependencies section when no refreshers', () => {
    const desc = buildToolDescription(
      {
        displayName: 'Send Request',
        description: 'Send an HTTP request',
        props: {
          url: { type: 'SHORT_TEXT', displayName: 'URL', required: true },
        },
      },
      { description: null } as any,
      { displayName: 'HTTP' }
    )
    expect(desc).not.toContain('Property dependencies')
  })
})

// ============================================================================
// Token generation & hashing
// ============================================================================

describe('MCP Token utilities', () => {
  it('generateMcpToken creates mcp_ prefixed token', () => {
    const token = generateMcpToken()
    expect(token).toMatch(/^mcp_[0-9a-f]{64}$/)
  })

  it('generateMcpToken creates unique tokens', () => {
    const tokens = new Set(Array.from({ length: 10 }, () => generateMcpToken()))
    expect(tokens.size).toBe(10)
  })

  it('hashToken produces consistent SHA-256 hash', async () => {
    const token = 'mcp_test_token_123'
    const hash1 = await hashToken(token)
    const hash2 = await hashToken(token)
    expect(hash1).toBe(hash2)
    expect(hash1).toMatch(/^[0-9a-f]{64}$/)
  })

  it('hashToken produces different hashes for different tokens', async () => {
    const hash1 = await hashToken('token_a')
    const hash2 = await hashToken('token_b')
    expect(hash1).not.toBe(hash2)
  })

  it('validateMcpAuth accepts stored end-user bearer tokens', async () => {
    const token = 'mcp_test_token'
    const serverId = '00000000-0000-0000-0000-000000000001'
    const endUserId = '00000000-0000-0000-0000-000000000003'
    const db = createSequencedDb([
      [],
      [{
        token: {
          id: '00000000-0000-0000-0000-000000000004',
          endUserId,
          scopes: ['mcp:tools'],
        },
        server: {
          id: serverId,
          orgId: '00000000-0000-0000-0000-000000000002',
          workspaceId: '00000000-0000-0000-0000-000000000005',
          name: 'Bearer Server',
          authMode: 'bearer',
          bearerTokenHash: null,
          mode: 'TOOLS',
          createdBy: 'user123',
          endUserId: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      }],
    ])

    const result = await validateMcpAuth(db, serverId, token)

    expect(result?.authMethod).toBe('bearer')
    expect(result?.tokenId).toBe('00000000-0000-0000-0000-000000000004')
    expect(result?.endUserId).toBe(endUserId)
    expect(result?.server.endUserId).toBe(endUserId)
    expect(result?.scopes).toEqual(['mcp:tools'])
  })

  it('validateMcpAuthByBearer resolves OAuth tokens without a server id in the URL', async () => {
    const accessToken = generateMcpOAuthAccessToken()
    const endUserId = '00000000-0000-0000-0000-000000000903'
    const server = {
      id: '00000000-0000-0000-0000-000000000901',
      orgId: '00000000-0000-0000-0000-000000000902',
      workspaceId: '00000000-0000-0000-0000-000000000904',
      name: 'Connector MCP',
      description: null,
      authMode: 'oauth',
      endUserAccess: 'open',
      bearerTokenHash: null,
      mode: 'CODE',
      settings: { connector: { enabled: true, provider: 'claude' } },
      createdBy: 'user123',
      endUserId: null,
      suspended: false,
      suspendedAt: null,
      suspendReason: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    }
    const db = createSequencedDb([
      [{
        token: {
          id: '00000000-0000-0000-0000-000000000905',
          endUserId,
          scopes: ['mcp:tools', 'mcp:code'],
        },
        server,
      }],
    ])

    const result = await validateMcpAuthByBearer(db, accessToken)

    expect(result?.authMethod).toBe('oauth')
    expect(result?.server.id).toBe(server.id)
    expect(result?.server.endUserId).toBe(endUserId)
    expect(result?.scopes).toEqual(['mcp:tools', 'mcp:code'])
  })
})

// ============================================================================
// handleMcpRequest — initialize
// ============================================================================

describe('handleMcpRequest', () => {
  const mockServer = {
    id: '00000000-0000-0000-0000-000000000001',
    orgId: '00000000-0000-0000-0000-000000000002',
    workspaceId: null,
    name: 'Test Server',
    description: 'Test',
    bearerTokenHash: 'abc',
    createdBy: 'user123',
    endUserId: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  }

  it('responds to initialize with protocol version and capabilities', async () => {
    const runtime = createMockRuntime()
    const result = await handleMcpRequest(runtime.db, runtime, mockServer, {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
    })

    expect(result).not.toBeNull()
    const res = result as any
    expect(res.jsonrpc).toBe('2.0')
    expect(res.id).toBe(1)
    expect(res.result.protocolVersion).toBe('2025-03-26')
    expect(res.result.capabilities.tools).toBeDefined()
    expect(res.result.capabilities.tools.listChanged).toBe(true)
    expect(res.result.serverInfo.name).toBe('weavz')
  })

  it('returns error for unknown methods', async () => {
    const runtime = createMockRuntime()
    const result = await handleMcpRequest(runtime.db, runtime, mockServer, {
      jsonrpc: '2.0',
      id: 2,
      method: 'unknown/method',
    })

    const res = result as any
    expect(res.error).toBeDefined()
    expect(res.error.code).toBe(-32601)
    expect(res.error.message).toContain('unknown/method')
  })

  it('handles batch requests', async () => {
    const runtime = createMockRuntime()
    const result = await handleMcpRequest(runtime.db, runtime, mockServer, [
      { jsonrpc: '2.0', id: 1, method: 'initialize' },
      { jsonrpc: '2.0', id: 2, method: 'unknown/method' },
    ])

    expect(Array.isArray(result)).toBe(true)
    const results = result as any[]
    expect(results).toHaveLength(2)
    expect(results[0].result).toBeDefined()
    expect(results[1].error).toBeDefined()
  })

  it('ignores notifications (no id)', async () => {
    const runtime = createMockRuntime()
    const result = await handleMcpRequest(runtime.db, runtime, mockServer, {
      jsonrpc: '2.0',
      method: 'notifications/initialized',
    })

    expect(result).toBeNull()
  })

  it('tools/list returns empty tools for server with no tools', async () => {
    const runtime = createMockRuntime({ selectResult: [] })
    const result = await handleMcpRequest(runtime.db, runtime, mockServer, {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/list',
    })

    const res = result as any
    expect(res.result).toBeDefined()
    expect(res.result.tools).toBeInstanceOf(Array)
    expect(res.result.tools).toHaveLength(0)
  })

  it('tools/list tells agents when enforced partial fields are preconfigured', async () => {
    const runtime = createMockRuntime()
    const workspaceServer = {
      ...mockServer,
      workspaceId: '00000000-0000-0000-0000-000000000003',
    }
    const tool = {
      id: 'tool-locked-channel',
      mcpServerId: workspaceServer.id,
      integrationName: 'locked-slack-test',
      integrationAlias: 'slack',
      actionName: 'send_channel_message',
      toolType: 'ACTION',
      connectionId: null,
      sourceWorkspaceIntegrationId: null,
      inputDefaults: null,
      displayName: null,
      description: null,
      partialIds: ['partial-locked-channel'],
      sortOrder: 0,
      createdAt: new Date(),
      updatedAt: new Date(),
    }
    runtime.db = createSequencedDb([
      [tool],
      [{
        id: 'partial-locked-channel',
        name: 'partial-locked-channel',
        integrationName: 'locked-slack-test',
        integrationAlias: 'slack',
        actionName: 'send_channel_message',
        triggerName: null,
        values: { channel: 'C123' },
        enforcedKeys: ['channel'],
      }],
    ])

    clearIntegrationCache()
    registerEmbeddedIntegrations({
      'locked-slack-test': {
        metadata: () => ({
          displayName: 'Slack',
          description: '',
          logoUrl: '',
          actions: {
            send_channel_message: {
              name: 'send_channel_message',
              displayName: 'Send Channel Message',
              description: 'Send a message to a channel',
              requireAuth: false,
              props: {
                channel: { type: 'SHORT_TEXT', displayName: 'Channel', required: true },
                text: { type: 'LONG_TEXT', displayName: 'Message Text', required: true },
              },
            },
          },
          triggers: {},
        }),
        getAction: () => null,
        getTrigger: () => null,
      },
    })

    try {
      const result = await handleMcpRequest(runtime.db, runtime, workspaceServer, {
        jsonrpc: '2.0',
        id: 302,
        method: 'tools/list',
      })

      const listedTool = (result as any).result.tools[0]
      expect(listedTool.name).toBe('slack__send_channel_message')
      expect(listedTool.description).toContain('Alias: slack. App: Slack (locked-slack-test).')
      expect(listedTool.inputSchema.properties.channel).toBeUndefined()
      expect(listedTool.inputSchema.required).not.toContain('channel')
      expect(listedTool.description).toContain('Preconfigured by Weavz; do not ask the user for or send these locked fields: channel.')
    } finally {
      clearIntegrationCache()
    }
  })

  it('tools/list uses displayName only as title, not the executable Tool Mode name', async () => {
    const runtime = createMockRuntime()
    const tool = {
      id: 'tool-display-title',
      mcpServerId: mockServer.id,
      integrationName: 'locked-slack-test',
      integrationAlias: 'office_slack',
      actionName: 'send_channel_message',
      toolType: 'ACTION',
      connectionId: null,
      sourceWorkspaceIntegrationId: null,
      inputDefaults: null,
      displayName: 'Send office Slack message',
      description: null,
      partialIds: null,
      sortOrder: 0,
      createdAt: new Date(),
      updatedAt: new Date(),
    }
    runtime.db = createSequencedDb([[tool]])

    clearIntegrationCache()
    registerEmbeddedIntegrations({
      'locked-slack-test': {
        metadata: () => ({
          displayName: 'Slack',
          description: '',
          logoUrl: '',
          actions: {
            send_channel_message: {
              name: 'send_channel_message',
              displayName: 'Send Channel Message',
              description: 'Send a message to a channel',
              requireAuth: false,
              props: {
                text: { type: 'LONG_TEXT', displayName: 'Message Text', required: true },
              },
            },
          },
          triggers: {},
        }),
        getAction: () => null,
        getTrigger: () => null,
      },
    })

    try {
      const result = await handleMcpRequest(runtime.db, runtime, mockServer, {
        jsonrpc: '2.0',
        id: 303,
        method: 'tools/list',
      })

      const listedTool = (result as any).result.tools[0]
      expect(listedTool.name).toBe('office_slack__send_channel_message')
      expect(listedTool.title).toBe('Send office Slack message')
      expect(listedTool.description).toContain('Alias: office_slack. App: Slack (locked-slack-test).')
    } finally {
      clearIntegrationCache()
    }
  })

  it('tools/list marks dynamic dashboard tools as read-only and uses array datasets schema', async () => {
    const runtime = createMockRuntime()
    const tool = {
      id: 'tool-dashboard-render',
      mcpServerId: mockServer.id,
      integrationName: 'weavz-dynamic-dashboard',
      integrationAlias: 'dashboard',
      actionName: 'render_dashboard',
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
    }
    runtime.db = createSequencedDb([[tool]])

    const result = await handleMcpRequest(runtime.db, runtime, mockServer, {
      jsonrpc: '2.0',
      id: 304,
      method: 'tools/list',
    })

    const listedTool = (result as any).result.tools[0]
    expect(listedTool.name).toBe('dashboard__render_dashboard')
    expect(listedTool.inputSchema.properties.datasets.type).toBe('array')
    expect(listedTool.annotations).toMatchObject({
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    })
  })

  it('tools/list marks local computer observe tools read-only and control tools open-world', async () => {
    const runtime = createMockRuntime()
    const tools = [
      {
        id: 'tool-local-mac-screenshot',
        mcpServerId: mockServer.id,
        integrationName: 'local-computer-control',
        integrationAlias: 'local_mac',
        actionName: 'screenshot',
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
      },
      {
        id: 'tool-local-mac-drag',
        mcpServerId: mockServer.id,
        integrationName: 'local-computer-control',
        integrationAlias: 'local_mac',
        actionName: 'drag',
        toolType: 'ACTION',
        connectionId: null,
        sourceWorkspaceIntegrationId: null,
        inputDefaults: null,
        displayName: null,
        description: null,
        partialIds: null,
        sortOrder: 1,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      {
        id: 'tool-local-mac-observe',
        mcpServerId: mockServer.id,
        integrationName: 'local-computer-control',
        integrationAlias: 'local_mac',
        actionName: 'observe',
        toolType: 'ACTION',
        connectionId: null,
        sourceWorkspaceIntegrationId: null,
        inputDefaults: null,
        displayName: null,
        description: null,
        partialIds: null,
        sortOrder: 2,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      {
        id: 'tool-local-computer-agent-plan',
        mcpServerId: mockServer.id,
        integrationName: 'local-computer-control-agent',
        integrationAlias: 'computer_agent',
        actionName: 'plan',
        toolType: 'ACTION',
        connectionId: null,
        sourceWorkspaceIntegrationId: null,
        inputDefaults: null,
        displayName: null,
        description: null,
        partialIds: null,
        sortOrder: 3,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ]
    runtime.db = createSequencedDb([tools])

    const result = await handleMcpRequest(runtime.db, runtime, mockServer, {
      jsonrpc: '2.0',
      id: 305,
      method: 'tools/list',
    })

    const listedTools = (result as any).result.tools
    expect(listedTools.find((tool: any) => tool.name === 'local_mac__screenshot').annotations).toMatchObject({
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    })
    expect(listedTools.find((tool: any) => tool.name === 'local_mac__observe').annotations).toMatchObject({
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    })
    expect(listedTools.find((tool: any) => tool.name === 'local_mac__drag').annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: true,
      openWorldHint: true,
    })
    expect(listedTools.find((tool: any) => tool.name === 'computer_agent__plan').annotations).toMatchObject({
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    })
    expect(listedTools.find((tool: any) => tool.name === 'local_mac__drag').inputSchema.properties.path.type).toBe('array')
  })

  it('CODE tools/list returns the stable Code Mode tools', async () => {
    const runtime = createMockRuntime({ selectResult: [] })
    const result = await handleMcpRequest(runtime.db, runtime, { ...mockServer, mode: 'CODE' } as any, {
      jsonrpc: '2.0',
      id: 30,
      method: 'tools/list',
    })

    const names = ((result as any).result.tools as Array<{ name: string }>).map(tool => tool.name)
    expect(names).toEqual([
      'weavz_search',
      'weavz_read_api',
      'weavz_action_info',
      'weavz_action_options',
      'weavz_validate_action',
      'weavz_call_action',
      'weavz_execute',
    ])
  })

  it('connector CODE tools/list includes app tools and widget metadata', async () => {
    const runtime = createMockRuntime({ selectResult: [] })
    const result = await handleMcpRequest(runtime.db, runtime, {
      ...mockServer,
      mode: 'CODE',
      settings: { connector: { enabled: true, provider: 'claude' } },
    } as any, {
      jsonrpc: '2.0',
      id: 301,
      method: 'tools/list',
    })

    const tools = (result as any).result.tools as Array<any>
    const names = tools.map(tool => tool.name)
    expect(names).toEqual([
      'weavz_open_app',
      'weavz_search_integrations',
      'weavz_add_integration',
      'weavz_connect_integration',
      'weavz_disconnect_integration',
      'weavz_remove_integration',
      'weavz_open_dashboard',
      'weavz_search',
      'weavz_read_api',
      'weavz_action_info',
      'weavz_action_options',
      'weavz_validate_action',
      'weavz_call_action',
      'weavz_execute',
    ])
    expect(tools.find(tool => tool.name === 'weavz_open_app')._meta).toMatchObject({
      ui: { resourceUri: 'ui://weavz/connector-v2.html', visibility: ['model', 'app'] },
      'ui/resourceUri': 'ui://weavz/connector-v2.html',
      'openai/outputTemplate': 'ui://weavz/connector-v2.html',
      'openai/widgetAccessible': true,
      'openai/widgetDescription': 'Shows your Weavz workspace, connected apps, approvals, and connection actions.',
      'openai/visibility': 'public',
    })
    expect(tools.find(tool => tool.name === 'weavz_execute').annotations).toMatchObject({
      destructiveHint: true,
      openWorldHint: true,
    })
    expect(tools.find(tool => tool.name === 'weavz_execute')._meta).toMatchObject({
      ui: { resourceUri: 'ui://weavz/presentation-v2.html', visibility: ['model', 'app'] },
      'ui/resourceUri': 'ui://weavz/presentation-v2.html',
      'openai/outputTemplate': 'ui://weavz/presentation-v2.html',
      'openai/widgetAccessible': true,
      'openai/widgetDescription': 'Shows Weavz approval and generated-link actions for this tool result.',
      'openai/visibility': 'public',
    })
  })

  it('servers with mcpApp enabled include app tools and resources without connector settings', async () => {
    const runtime = createMockRuntime({ selectResult: [] })
    const appServer = {
      ...mockServer,
      mode: 'CODE',
      settings: { mcpApp: { enabled: true } },
    } as any

    const toolsList = await handleMcpRequest(runtime.db, runtime, appServer, {
      jsonrpc: '2.0',
      id: 305,
      method: 'tools/list',
    }) as any
    expect(toolsList.result.tools.map((tool: { name: string }) => tool.name)).toEqual([
      'weavz_open_app',
      'weavz_search_integrations',
      'weavz_add_integration',
      'weavz_connect_integration',
      'weavz_disconnect_integration',
      'weavz_remove_integration',
      'weavz_open_dashboard',
      'weavz_search',
      'weavz_read_api',
      'weavz_action_info',
      'weavz_action_options',
      'weavz_validate_action',
      'weavz_call_action',
      'weavz_execute',
    ])

    const resourcesList = await handleMcpRequest(runtime.db, runtime, appServer, {
      jsonrpc: '2.0',
      id: 306,
      method: 'resources/list',
    }) as any
    expect(resourcesList.result.resources.map((resource: { uri: string }) => resource.uri)).toEqual([
      'ui://weavz/connector-v2.html',
      'ui://weavz/presentation-v2.html',
    ])
  })

  it.each(['ui://weavz/connector.html', 'ui://weavz/presentation.html', 'ui://weavz/dynamic-dashboard.html'])('keeps the cached legacy resource %s readable', async uri => {
    const runtime = createMockRuntime({ selectResult: [{ id: 'configured-dashboard-tool' }] })
    const response = await handleMcpRequest(runtime.db, runtime, {
      ...mockServer, workspaceId: '550e8400-e29b-41d4-a716-446655440001', mode: 'CODE', settings: { mcpApp: { enabled: true } },
    } as any, { jsonrpc: '2.0', id: 300, method: 'resources/read', params: { uri } }) as any
    expect(response.result.contents[0].uri).toBe(uri)
    expect(response.result.contents[0].text).toContain('createWeavzMcpAppBridge')
  })

  it('connector servers expose the MCP app HTML resource', async () => {
    const runtime = createMockRuntime({ selectResult: [] })
    runtime.config = { ...runtime.config, dashboardUrl: 'http://localhost:3001' }
    const connectorServer = {
      ...mockServer,
      mode: 'CODE',
      settings: { connector: { enabled: true, provider: 'chatgpt' } },
    } as any

    const list = await handleMcpRequest(runtime.db, runtime, connectorServer, {
      jsonrpc: '2.0',
      id: 302,
      method: 'resources/list',
    }) as any
    expect(list.result.resources[0]).toMatchObject({
      uri: 'ui://weavz/connector-v2.html',
      mimeType: 'text/html;profile=mcp-app',
      _meta: {
        'openai/widgetDescription': 'Shows your Weavz MCP app workspace, connected integrations, approvals, and connection actions.',
        ui: {
          csp: {
            connectDomains: ['http://localhost:3000', 'http://localhost:3001'],
            resourceDomains: ['http://localhost:3000', 'http://localhost:3001'],
            baseUriDomains: ['http://localhost:3000', 'http://localhost:3001'],
          },
          prefersBorder: false,
        },
      },
    })
    expect(list.result.resources[1]).toMatchObject({
      uri: 'ui://weavz/presentation-v2.html',
      mimeType: 'text/html;profile=mcp-app',
      _meta: {
        'openai/widgetDescription': 'Shows Weavz approval and generated-link actions for a tool result.',
      },
    })

    const read = await handleMcpRequest(runtime.db, runtime, connectorServer, {
      jsonrpc: '2.0',
      id: 303,
      method: 'resources/read',
      params: { uri: 'ui://weavz/connector-v2.html' },
    }) as any
    expect(read.result.contents[0].mimeType).toBe('text/html;profile=mcp-app')
    expect(read.result.contents[0].text).toContain('Weavz Agent MCP')
    expect(read.result.contents[0].text).toContain('initialState')
    expect(read.result.contents[0].text).toContain('"initialState":null')
    expect(read.result.contents[0].text).toContain('function displayStateFrom')
    expect(read.result.contents[0].text).toContain('body.empty-mode')
    expect(read.result.contents[0].text).toContain('weavz-mark.svg')
    expect(read.result.contents[0].text).toContain('--primary: #d0804f')
    expect(read.result.contents[0].text).toContain('--accent: #eaac7a')
    expect(read.result.contents[0].text).toContain('body.presentation-mode')
    expect(read.result.contents[0].text).toContain('max-height: 220px')
    expect(read.result.contents[0].text).toContain('ui/notifications/size-changed')
    expect(read.result.contents[0].text).toContain('overflow-y: auto')
    expect(read.result.contents[0].text).toContain('approval-card')
    expect(read.result.contents[0].text).toContain('Review approvals')
    expect(read.result.contents[0].text).toContain('Dashboard')
    expect(read.result.contents[0].text).toContain('Remove')
    expect(read.result.contents[0].text).not.toContain('References')
    expect(read.result.contents[0].text).not.toContain('docs-link')
    expect(read.result.contents[0].text).toContain('https://weavz.io/docs/guides/weavz-mcp-app')
    expect(read.result.contents[0].text).toContain('https://modelcontextprotocol.io/extensions/apps/overview')
    expect(read.result.contents[0].text).toContain('CONNECTOR_MAX_HEIGHT')
    expect(read.result.contents[0].text).toContain('ui/initialize')
    expect(read.result.contents[0].text).toContain('ui/notifications/initialized')
    expect(read.result.contents[0].text).toContain('ui/notifications/size-changed')
    expect(read.result.contents[0]._meta.ui.domain).toBe('http://localhost:3000')
    expect(read.result.contents[0]._meta.ui.csp.redirectDomains).toBeUndefined()

    const presentationRead = await handleMcpRequest(runtime.db, runtime, connectorServer, {
      jsonrpc: '2.0',
      id: 304,
      method: 'resources/read',
      params: { uri: 'ui://weavz/presentation-v2.html' },
    }) as any
    expect(presentationRead.result.contents[0].uri).toBe('ui://weavz/presentation-v2.html')
    expect(presentationRead.result.contents[0].text).toContain('"presentationOnly":true')
    expect(presentationRead.result.contents[0].text).toContain('body.empty-mode')
    expect(presentationRead.result.contents[0]._meta['openai/widgetDescription']).toBe('Shows Weavz approval and generated-link actions for a tool result.')
  })

  it('CODE weavz_execute requires the mcp:code scope when scopes are present', async () => {
    const runtime = createMockRuntime()
    const result = await handleMcpRequest(runtime.db, runtime, { ...mockServer, mode: 'CODE' } as any, {
      jsonrpc: '2.0',
      id: 31,
      method: 'tools/call',
      params: {
        name: 'weavz_execute',
        arguments: { code: 'return 1' },
      },
    }, { mcpScopes: ['mcp:tools'] })

    const res = result as any
    expect(res.result.isError).toBe(true)
    expect(res.result.content[0].text).toContain('mcp:code')
  })

  it('CODE direct action tools require the mcp:tools scope when scopes are present', async () => {
    const runtime = createMockRuntime()
    const codeServer = { ...mockServer, mode: 'CODE', settings: { mcpApp: { enabled: true } } } as any

    for (const name of ['weavz_app', 'weavz_open_app', 'weavz_search_integrations', 'weavz_add_integration', 'weavz_connect_integration', 'weavz_disconnect_integration', 'weavz_remove_integration', 'weavz_open_dashboard', 'weavz_search', 'weavz_read_api', 'weavz_action_info', 'weavz_action_options', 'weavz_validate_action', 'weavz_call_action']) {
      const result = await handleMcpRequest(runtime.db, runtime, codeServer, {
        jsonrpc: '2.0',
        id: name,
        method: 'tools/call',
        params: {
          name,
          arguments: name === 'weavz_search' ? {} : { id: 'gmail.send_email', property: 'to' },
        },
      }, { mcpScopes: ['mcp:code'] }) as any

      expect(result.result.isError).toBe(true)
      expect(result.result.content[0].text).toContain('mcp:tools')
    }
  })

  it('CODE tools/list filters tools unavailable to scoped MCP tokens', async () => {
    const runtime = createMockRuntime({ selectResult: [] })
    const result = await handleMcpRequest(runtime.db, runtime, { ...mockServer, mode: 'CODE', settings: { mcpApp: { enabled: true } } } as any, {
      jsonrpc: '2.0',
      id: 32,
      method: 'tools/list',
    }, { mcpScopes: ['mcp:code'] }) as any

    expect(result.result.tools.map((tool: { name: string }) => tool.name)).toEqual(['weavz_execute'])
  })

  it('CODE direct action meta-tools work with mcp:tools scope', async () => {
    const directTool = {
      id: '550e8400-e29b-41d4-a716-446655440301',
      mcpServerId: mockServer.id,
      integrationName: 'direct-action-test',
      integrationAlias: 'gmail',
      actionName: 'send_email',
      toolType: 'ACTION',
      connectionId: null,
      sourceWorkspaceIntegrationId: null,
      inputDefaults: { from: 'bot@example.com' },
      displayName: null,
      description: null,
      partialIds: null,
      sortOrder: 0,
      createdAt: new Date(),
      updatedAt: new Date(),
    }
    registerEmbeddedIntegrations({
      'direct-action-test': {
        metadata: () => ({
          displayName: 'Direct Action Test',
          description: '',
          logoUrl: '',
          auth: { type: 'NONE', displayName: '', required: false },
          actions: {
            send_email: {
              name: 'send_email',
              displayName: 'Send Email',
              description: 'Sends a test email',
              requireAuth: false,
              props: {
                from: { type: 'SHORT_TEXT', displayName: 'From', required: true },
                to: { type: 'SHORT_TEXT', displayName: 'To', required: true },
                subject: { type: 'SHORT_TEXT', displayName: 'Subject', required: true },
              },
            },
          },
          triggers: {},
        }),
        getAction: (name: string) => name === 'send_email'
          ? {
              requireAuth: false,
              props: {},
              run: async (context: any) => ({ sent: true, input: context.propsValue, downloadUrl: 'https://example.com/download' }),
            }
          : null,
        getTrigger: () => null,
      },
    })
    clearIntegrationCache()

    try {
      const runtime = createMockRuntime()
      runtime.db = createSequencedDb([[directTool], [directTool], [directTool], []])
      const activity: any[] = []
      const pending: Promise<unknown>[] = []
      const insert = runtime.db.insert.bind(runtime.db)
      runtime.db.insert = ((table: any) => table === activityLog
        ? { values: (row: unknown) => { activity.push(row); return Promise.resolve([]) } }
        : insert(table)) as any
      runtime.executionCtx = { waitUntil: (promise: Promise<unknown>) => { pending.push(promise) } } as any
      const codeServer = { ...mockServer, endUserId: 'fixture-end-user', mode: 'CODE', settings: { mcpApp: { enabled: true } } } as any

      const info = await handleMcpRequest(runtime.db, runtime, codeServer, {
        jsonrpc: '2.0',
        id: 41,
        method: 'tools/call',
        params: {
          name: 'weavz_action_info',
          arguments: { id: 'gmail.send_email' },
        },
      }, { mcpScopes: ['mcp:tools'] }) as any

      expect(info.result.isError).toBeUndefined()
      expect(info.result.structuredContent).toMatchObject({
        status: 'ok',
        id: 'gmail.send_email',
        alias: 'gmail',
        actionName: 'send_email',
        integrationName: 'direct-action-test',
        hiddenKeys: ['from'],
      })
      expect(info.result.structuredContent.inputSchema.properties.from).toBeUndefined()

      const validation = await handleMcpRequest(runtime.db, runtime, codeServer, {
        jsonrpc: '2.0',
        id: 42,
        method: 'tools/call',
        params: {
          name: 'weavz_validate_action',
          arguments: { id: 'gmail.send_email', input: { to: 'person@example.com' } },
        },
      }, { mcpScopes: ['mcp:tools'] }) as any

      expect(validation.result.isError).toBeUndefined()
      expect(validation.result.structuredContent.status).toBe('invalid')
      expect(validation.result.structuredContent.error).toContain('missing required key "subject"')

      const execution = await handleMcpRequest(runtime.db, runtime, codeServer, {
        jsonrpc: '2.0',
        id: 43,
        method: 'tools/call',
        params: {
          name: 'weavz_call_action',
          arguments: {
            id: 'gmail.send_email',
            input: { to: 'person@example.com', subject: 'Hello' },
            idempotencyKey: 'email-001',
          },
        },
      }, { mcpScopes: ['mcp:tools'], mcpAuthMethod: 'oauth' }) as any
      await Promise.all(pending)
      expect(activity.find(row => row.type === 'mcp.tool_called' && row.actionName === 'send_email')?.metadata).toMatchObject({ endUserId: 'fixture-end-user', mcpAuthMethod: 'oauth' })

      expect(execution.result.isError).toBeUndefined()
      expect(execution.result.structuredContent).toMatchObject({
        status: 'executed',
        id: 'gmail.send_email',
        alias: 'gmail',
        actionName: 'send_email',
        integrationName: 'direct-action-test',
        inputKeys: ['from', 'subject', 'to'],
        output: {
          sent: true,
          downloadUrl: 'https://example.com/download',
          input: {
            from: 'bot@example.com',
            to: 'person@example.com',
            subject: 'Hello',
          },
        },
        view: 'links',
        requestId: 'email-001',
      })
      expect(execution.result._meta['openai/outputTemplate']).toBe('ui://weavz/presentation-v2.html')
    } finally {
      clearIntegrationCache()
    }
  })

  it('CODE direct action screenshot envelopes return MCP image content first', async () => {
    const screenshotTool = {
      id: '550e8400-e29b-41d4-a716-446655440321',
      mcpServerId: mockServer.id,
      integrationName: 'direct-action-screenshot-test',
      integrationAlias: 'browser',
      actionName: 'screenshot',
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
    }
    registerEmbeddedIntegrations({
      'direct-action-screenshot-test': {
        metadata: () => ({
          displayName: 'Direct Action Screenshot Test',
          description: '',
          logoUrl: '',
          auth: { type: 'NONE', displayName: '', required: false },
          actions: {
            screenshot: {
              name: 'screenshot',
              displayName: 'Screenshot',
              description: 'Returns an image envelope',
              requireAuth: false,
              props: {},
            },
          },
          triggers: {},
        }),
        getAction: (name: string) => name === 'screenshot'
          ? {
              requireAuth: false,
              props: {},
              run: async () => ({
                mimeType: 'image/jpeg',
                width: 800,
                height: 600,
                imageContent: 'ZmFrZS1qcGVn',
                url: 'https://files.example.com/screenshot.jpg',
              }),
            }
          : null,
        getTrigger: () => null,
      },
    })
    clearIntegrationCache()

    try {
      const runtime = createMockRuntime()
      runtime.db = createSequencedDb([[screenshotTool], []])
      const codeServer = { ...mockServer, mode: 'CODE' } as any

      const result = await handleMcpRequest(runtime.db, runtime, codeServer, {
        jsonrpc: '2.0',
        id: 44,
        method: 'tools/call',
        params: {
          name: 'weavz_call_action',
          arguments: {
            id: 'browser.screenshot',
            input: {},
            idempotencyKey: 'screenshot-001',
          },
        },
      }, { mcpScopes: ['mcp:tools'] }) as any

      expect(result.result.isError).toBeUndefined()
      expect(result.result.content).toHaveLength(2)
      expect(result.result.content[0]).toEqual({
        type: 'image',
        data: 'ZmFrZS1qcGVn',
        mimeType: 'image/jpeg',
      })
      const envelope = JSON.parse(result.result.content[1].text)
      expect(envelope).toMatchObject({
        status: 'executed',
        id: 'browser.screenshot',
        alias: 'browser',
        actionName: 'screenshot',
        integrationName: 'direct-action-screenshot-test',
        output: {
          mimeType: 'image/jpeg',
          width: 800,
          height: 600,
          url: 'https://files.example.com/screenshot.jpg',
          imageContent: '[base64 image omitted from text; delivered as MCP image content]',
        },
        requestId: 'screenshot-001',
      })
      expect(result.result.structuredContent.output).toMatchObject({
        imageContent: '[base64 image omitted from text; delivered as MCP image content]',
      })
    } finally {
      clearIntegrationCache()
    }
  })

  it('CODE direct action browser recovery errors include structured recovery', async () => {
    const browserTool = {
      id: '550e8400-e29b-41d4-a716-446655440322',
      mcpServerId: mockServer.id,
      integrationName: 'direct-action-browser-recovery-test',
      integrationAlias: 'browser',
      actionName: 'navigate',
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
    }
    const recovery = {
      code: 'browser_control_required',
      recoverable: true,
      recommendedAction: 'resume',
      recommendedNextCommand: 'browser.resume',
      command: 'weavz run browser.resume',
      message: 'Human currently holds browser control. Run browser.resume before navigate. Recovery URL: wss://dev-platform.weavz.io/api/v1/browser-sessions/session/local-runtime?token=blt_secretTokenForTest',
    }
    registerEmbeddedIntegrations({
      'direct-action-browser-recovery-test': {
        metadata: () => ({
          displayName: 'Direct Action Browser Recovery Test',
          description: '',
          logoUrl: '',
          auth: { type: 'NONE', displayName: '', required: false },
          actions: {
            navigate: {
              name: 'navigate',
              displayName: 'Navigate',
              description: 'Navigates the browser',
              requireAuth: false,
              props: {
                url: { type: 'SHORT_TEXT', displayName: 'URL', required: true },
              },
            },
          },
          triggers: {},
        }),
        getAction: (name: string) => name === 'navigate'
          ? {
              requireAuth: false,
              props: {
                url: { type: 'SHORT_TEXT', displayName: 'URL', required: true },
              },
              run: async () => {
                throw Object.assign(new Error(recovery.message), {
                  code: recovery.code,
                  recoverable: recovery.recoverable,
                  recommendedAction: recovery.recommendedAction,
                  recovery,
                })
              },
            }
          : null,
        getTrigger: () => null,
      },
    })
    clearIntegrationCache()

    try {
      const runtime = createMockRuntime()
      runtime.db = createSequencedDb([[browserTool], []])
      const codeServer = { ...mockServer, mode: 'CODE' } as any

      const result = await handleMcpRequest(runtime.db, runtime, codeServer, {
        jsonrpc: '2.0',
        id: 45,
        method: 'tools/call',
        params: {
          name: 'weavz_call_action',
          arguments: {
            id: 'browser.navigate',
            input: { url: 'https://example.com' },
            idempotencyKey: 'browser-recovery-001',
          },
        },
      }, { mcpScopes: ['mcp:tools'] }) as any

      expect(result.result.isError).toBe(true)
      expect(result.result.structuredContent.error).toMatchObject({
        code: 'browser_control_required',
        recoverable: true,
        recommendedAction: 'resume',
        recovery: {
          ...recovery,
          message: 'Human currently holds browser control. Run browser.resume before navigate. Recovery URL: wss://dev-platform.weavz.io/api/v1/browser-sessions/session/local-runtime?token=[redacted]',
        },
      })
      expect(result.result.content[0].text).toContain('Human currently holds browser control')
      expect(JSON.stringify(result.result)).not.toContain('blt_secretTokenForTest')
    } finally {
      clearIntegrationCache()
    }
  })

  it('CODE direct action auth recovery returns a usable connect portal token', async () => {
    const workspaceId = '550e8400-e29b-41d4-a716-446655440401'
    const endUserId = '550e8400-e29b-41d4-a716-446655440402'
    const workspaceIntegrationId = '550e8400-e29b-41d4-a716-446655440403'
    const directTool = {
      id: '550e8400-e29b-41d4-a716-446655440404',
      mcpServerId: mockServer.id,
      integrationName: 'direct-action-auth-recovery-test',
      integrationAlias: 'gmail',
      actionName: 'list_messages',
      toolType: 'ACTION',
      connectionId: null,
      sourceWorkspaceIntegrationId: workspaceIntegrationId,
      inputDefaults: null,
      displayName: null,
      description: null,
      partialIds: null,
      sortOrder: 0,
      createdAt: new Date(),
      updatedAt: new Date(),
    }
    const workspaceIntegration = {
      id: workspaceIntegrationId,
      orgId: mockServer.orgId,
      workspaceId,
      integrationName: directTool.integrationName,
      alias: directTool.integrationAlias,
      displayName: 'Gmail',
      connectionStrategy: 'per_user',
      connectionId: null,
      authMethodKey: null,
      enabledActions: null,
      settings: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    }
    registerEmbeddedIntegrations({
      'direct-action-auth-recovery-test': {
        metadata: () => ({
          displayName: 'Gmail',
          description: '',
          logoUrl: '',
          auth: { type: 'NONE', displayName: '', required: false },
          actions: {
            list_messages: {
              name: 'list_messages',
              displayName: 'List Messages',
              description: 'Lists messages',
              requireAuth: false,
              props: {},
            },
          },
          triggers: {},
        }),
        getAction: (name: string) => name === 'list_messages'
          ? {
              requireAuth: false,
              props: {},
              run: async () => {
                throw new Error('Gmail needs you to connect or refresh your account.\n\nConnect portal: https://dev-platform.weavz.io/connect/portal?token=eut_link_v1_stale\n\nOpen this link to check the integration status, connect or reconnect your account, then try again.')
              },
            }
          : null,
        getTrigger: () => null,
      },
    })
    clearIntegrationCache()

    try {
      const runtime = createMockRuntime()
      runtime.config.publicUrl = 'https://dev-platform.weavz.io'
      runtime.db = createTableResultDb(new Map<unknown, unknown[]>([
        [mcpServerTools, [directTool]],
        [workspaceIntegrations, [workspaceIntegration]],
      ]))
      const codeServer = {
        ...mockServer,
        mode: 'CODE',
        workspaceId,
        endUserId,
        settings: { mcpApp: { enabled: true } },
      } as any

      const result = await handleMcpRequest(runtime.db, runtime, codeServer, {
        jsonrpc: '2.0',
        id: 46,
        method: 'tools/call',
        params: {
          name: 'weavz_call_action',
          arguments: { id: 'gmail.list_messages', input: {} },
        },
      }, { mcpScopes: ['mcp:tools'] }) as any

      const text = result.result.content[0].text
      expect(result.result.isError).toBe(true)
      expect(text).toContain('/connect/portal?token=eut_')
      expect(text).not.toContain('token=[redacted]')
      expect(text).not.toContain('eut_link_v1_stale')
      expect(result.result.structuredContent.error.message).toContain('/connect/portal?token=eut_')
      expect(result.result.structuredContent.error.message).not.toContain('token=[redacted]')
      expect(result.result.structuredContent.error.message).not.toContain('eut_link_v1_stale')
    } finally {
      clearIntegrationCache()
    }
  })

  it('CODE direct action schemas expose bounded local computer run steps', async () => {
    const localComputerTool = {
      id: '550e8400-e29b-41d4-a716-446655440303',
      mcpServerId: mockServer.id,
      integrationName: 'local-computer-control',
      integrationAlias: 'computer',
      actionName: 'run_steps',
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
    }
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([[localComputerTool], [localComputerTool]])
    const codeServer = { ...mockServer, mode: 'CODE', settings: { mcpApp: { enabled: true } } } as any

    const info = await handleMcpRequest(runtime.db, runtime, codeServer, {
      jsonrpc: '2.0',
      id: 44,
      method: 'tools/call',
      params: {
        name: 'weavz_action_info',
        arguments: { id: 'computer.run_steps' },
      },
    }, { mcpScopes: ['mcp:tools'] }) as any

    expect(info.result.isError).toBeUndefined()
    const stepsSchema = info.result.structuredContent.inputSchema.properties.steps
    expect(stepsSchema).toMatchObject({
      type: 'array',
      maxItems: 50,
      agentHint: expect.stringContaining('top-level intent'),
    })
    expect(stepsSchema.items.properties.op.enum).toContain('click')
    expect(stepsSchema.items.properties.op.enum).toContain('observe')
    expect(stepsSchema.items.properties.op.enum).toContain('press_ref')
    expect(stepsSchema.items.properties.op.enum).toContain('wait_for')
    expect(stepsSchema.items.properties.delayMs).toMatchObject({ type: 'number', maximum: 5000 })
    expect(stepsSchema.items.properties.waitUntil.properties.condition.enum).toContain('screen_stable')
    expect(stepsSchema.items.oneOf.length).toBeGreaterThan(1)

    const validation = await handleMcpRequest(runtime.db, runtime, codeServer, {
      jsonrpc: '2.0',
      id: 45,
      method: 'tools/call',
      params: {
        name: 'weavz_validate_action',
        arguments: {
          id: 'computer.run_steps',
          input: {
            intent: 'Top-level only',
            steps: [{ op: 'click', intent: 'nested', params: { x: 10, y: 20 } }],
          },
        },
      },
    }, { mcpScopes: ['mcp:tools'] }) as any

    expect(validation.result.isError).toBeUndefined()
    expect(validation.result.structuredContent.status).toBe('invalid')
    expect(validation.result.structuredContent.error).toContain('unknown nested key "steps[0].intent"')
  })

  it('CODE direct action schemas do not apply local computer overrides to browser tools', async () => {
    const browserTool = {
      id: '550e8400-e29b-41d4-a716-446655440304',
      mcpServerId: mockServer.id,
      integrationName: 'agent-browser',
      integrationAlias: 'browser',
      actionName: 'run_steps',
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
    }
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([[browserTool]])
    const codeServer = { ...mockServer, mode: 'CODE', settings: { mcpApp: { enabled: true } } } as any

    const info = await handleMcpRequest(runtime.db, runtime, codeServer, {
      jsonrpc: '2.0',
      id: 46,
      method: 'tools/call',
      params: {
        name: 'weavz_action_info',
        arguments: { id: 'browser.run_steps' },
      },
    }, { mcpScopes: ['mcp:tools'] }) as any

    expect(info.result.isError).toBeUndefined()
    const stepsSchema = info.result.structuredContent.inputSchema.properties.steps
    const serializedStepsSchema = JSON.stringify(stepsSchema)
    expect(serializedStepsSchema).not.toContain('LOCAL_COMPUTER_STEP')
    expect(serializedStepsSchema).not.toContain('top-level intent')
    expect(serializedStepsSchema).not.toContain('LOCAL_COMPUTER_STEP_OP')
  })

  it('CODE direct action options reject hidden preconfigured fields', async () => {
    const directTool = {
      id: '550e8400-e29b-41d4-a716-446655440302',
      mcpServerId: mockServer.id,
      integrationName: 'direct-action-options-test',
      integrationAlias: 'gmail',
      actionName: 'send_email',
      toolType: 'ACTION',
      connectionId: null,
      sourceWorkspaceIntegrationId: null,
      inputDefaults: { from: 'bot@example.com' },
      displayName: null,
      description: null,
      partialIds: null,
      sortOrder: 0,
      createdAt: new Date(),
      updatedAt: new Date(),
    }
    registerEmbeddedIntegrations({
      'direct-action-options-test': {
        metadata: () => ({
          displayName: 'Direct Action Options Test',
          description: '',
          logoUrl: '',
          auth: { type: 'NONE', displayName: '', required: false },
          actions: {
            send_email: {
              name: 'send_email',
              displayName: 'Send Email',
              description: 'Sends a test email',
              requireAuth: false,
              props: {
                from: {
                  type: 'STATIC_DROPDOWN',
                  displayName: 'From',
                  required: true,
                  options: {
                    disabled: false,
                    options: [{ label: 'Bot', value: 'bot@example.com' }],
                  },
                },
                to: { type: 'SHORT_TEXT', displayName: 'To', required: true },
              },
            },
          },
          triggers: {},
        }),
        getAction: () => null,
        getTrigger: () => null,
      },
    })
    clearIntegrationCache()

    try {
      const runtime = createMockRuntime()
      runtime.db = createSequencedDb([[directTool], []])
      const result = await handleMcpRequest(runtime.db, runtime, { ...mockServer, mode: 'CODE' } as any, {
        jsonrpc: '2.0',
        id: 44,
        method: 'tools/call',
        params: {
          name: 'weavz_action_options',
          arguments: { id: 'gmail.send_email', property: 'from' },
        },
      }, { mcpScopes: ['mcp:tools'] }) as any

      expect(result.result.isError).toBe(true)
      expect(result.result.structuredContent.error.code).toBe('HTTP_400')
      expect(result.result.structuredContent.error.message).toContain('preconfigured or hidden')
    } finally {
      clearIntegrationCache()
    }
  })

  it('CODE metadata tools do not hit exhausted action quota', async () => {
    const runtime = createMockRuntime({ selectResult: [] })
    runtime.config = { ...runtime.config, stripeSecretKey: 'sk_test_dummy' }
    await runtime.cache.set(`plan:${mockServer.orgId}`, 'free', 60)

    const result = await handleMcpRequest(runtime.db, runtime, { ...mockServer, mode: 'CODE' } as any, {
      jsonrpc: '2.0',
      id: 30,
      method: 'tools/call',
      params: {
        name: 'weavz_search',
        arguments: {},
      },
    })

    const res = result as any
    expect(res.result.isError).toBeUndefined()
    expect(res.result.content[0].text).toContain('No matching tools found')
  })

  it('CODE execution without inner actions is not blocked by exhausted action quota', async () => {
    const runtime = createMockRuntime()
    runtime.config = { ...runtime.config, stripeSecretKey: 'sk_test_dummy' }
    runtime.db = createUsageDb(1_000, mockServer.orgId)
    await runtime.cache.set(`plan:${mockServer.orgId}`, 'free', 60)

    const result = await handleMcpRequest(runtime.db, runtime, { ...mockServer, mode: 'CODE' } as any, {
      jsonrpc: '2.0',
      id: 31,
      method: 'tools/call',
      params: {
        name: 'weavz_execute',
        arguments: { code: 'return 1' },
      },
    })

    const res = result as any
    expect(res.result.isError).toBe(false)
    expect(res.result.content[0].text).toContain('## Result')
  })

  it('connector CODE execute does not attach result UI metadata for normal outputs', async () => {
    const runtime = createMockRuntime()

    const result = await handleMcpRequest(runtime.db, runtime, {
      ...mockServer,
      mode: 'CODE',
      settings: { connector: { enabled: true, provider: 'claude' } },
    } as any, {
      jsonrpc: '2.0',
      id: 311,
      method: 'tools/call',
      params: {
        name: 'weavz_execute',
        arguments: { code: 'return { ok: true }' },
      },
    })

    const res = result as any
    expect(res.result.isError).toBe(false)
    expect(res.result.content[0].text).toContain('"ok": true')
    expect(res.result.structuredContent?.view).toBeUndefined()
    expect(res.result._meta).toBeUndefined()
  })

  it('connector CODE execute preserves dynamic dashboard UI metadata', async () => {
    const runtime = createMockRuntime()
    const dashboard = {
      type: 'weavz.dynamic_dashboard',
      version: '1.0',
      title: 'Inline Dashboard',
      summary: 'Generated from code.',
      datasets: [],
      spec: { layout: { sections: [] }, widgets: [] },
      warnings: [],
      stats: { datasetCount: 0, rowCounts: {}, sampledRows: 0, fieldCounts: {}, widgetCount: 0 },
    }

    const result = await handleMcpRequest(runtime.db, runtime, {
      ...mockServer,
      mode: 'CODE',
      settings: { connector: { enabled: true, provider: 'claude' } },
    } as any, {
      jsonrpc: '2.0',
      id: 312,
      method: 'tools/call',
      params: {
        name: 'weavz_execute',
        arguments: { code: `return ${JSON.stringify(dashboard)}` },
      },
    })

    const res = result as any
    expect(res.result.isError).toBe(false)
    expect(res.result.structuredContent?.view).toBe('dynamic_dashboard')
    expect(res.result._meta['openai/outputTemplate']).toBe('ui://weavz/dynamic-dashboard-v2.html')
    expect(res.result._meta['ui/resourceUri']).toBe('ui://weavz/dynamic-dashboard-v2.html')
  })

  it('CODE execution wrapper meters only code execution and sandbox time', async () => {
    const runtime = createMockRuntime({ selectResult: [] })
    const executeCalls: unknown[] = []
    runtime.db = {
      ...runtime.db,
      execute: (query: unknown) => {
        executeCalls.push(query)
        return Promise.resolve([])
      },
    } as any
    runtime.config = {
      ...runtime.config,
      mcpSandboxWorkerUrl: 'https://mcp-sandbox.example.com',
      mcpSandboxWorkerSecret: 'sandbox-secret',
    }

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      output: { ok: true },
      logs: [],
      actionsExecuted: [
        { integration: 'slack', action: 'send_message', duration: 10, success: true },
        { integration: 'gmail', action: 'send_email', duration: 20, success: true },
      ],
      durationMs: 30,
      error: null,
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }))
    let now = 1_700_000_000_000
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => {
      now += 1000
      return now
    })

    try {
      const result = await handleMcpRequest(runtime.db, runtime, { ...mockServer, mode: 'CODE' } as any, {
        jsonrpc: '2.0',
        id: 32,
        method: 'tools/call',
        params: {
          name: 'weavz_execute',
          arguments: { code: 'await weavz.slack.send_message({}); await weavz.gmail.send_email({})' },
        },
      })

      const res = result as any
      expect(res.result.isError).toBe(false)
      expect(res.result.content[0].text).toContain('slack/send_message')
      expect(res.result.content[0].text).toContain('gmail/send_email')
      // Inner action callbacks meter actions at their own execution boundary.
      // The outer wrapper only meters code execution + sandbox seconds.
      expect(executeCalls).toHaveLength(2)
    } finally {
      fetchSpy.mockRestore()
      nowSpy.mockRestore()
    }
  })

  it('persists only allowlisted numeric Code Mode phase timings for diagnosis', async () => {
    const runtime = createMockRuntime({ selectResult: [] })
    const activity: any[] = []
    const pending: Promise<unknown>[] = []
    const insert = runtime.db.insert.bind(runtime.db)
    runtime.db.insert = ((table: any) => table === activityLog
      ? { values: (row: unknown) => { activity.push(row); return Promise.resolve([]) } }
      : insert(table)) as any
    runtime.executionCtx = { waitUntil: (promise: Promise<unknown>) => { pending.push(promise) } } as any
    runtime.config = {
      ...runtime.config,
      mcpSandboxWorkerUrl: 'https://mcp-sandbox.example.com',
      mcpSandboxWorkerSecret: 'sandbox-secret',
    }
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify({
      output: 42, logs: [], actionsExecuted: [], durationMs: 25, error: null,
      timings: {
        totalMs: 25, materializeMs: 4, writeFileMs: 2,
        execMs: -1, parseMs: '3', code: 'private-code-must-not-be-logged',
      },
    }), { headers: { 'Content-Type': 'application/json' } }))
    try {
      const result = await handleMcpRequest(runtime.db, runtime, { ...mockServer, mode: 'CODE', endUserId: 'fixture-end-user' } as any, {
        jsonrpc: '2.0', id: 320, method: 'tools/call',
        params: { name: 'weavz_execute', arguments: { code: 'return 42' } },
      }, { mcpAuthMethod: 'oauth' }) as any
      await Promise.all(pending)
      expect(result.result.isError).toBe(false)
      const event = activity.find(row => row.type === 'mcp.code_executed')
      expect(event?.metadata).toMatchObject({ endUserId: 'fixture-end-user', mcpAuthMethod: 'oauth' })
      expect(event?.metadata.sandboxTimings).toMatchObject({
        totalMs: 25, materializeMs: 4, writeFileMs: 2,
        authPreResolveMs: 0, instanceTrackMs: expect.any(Number), callbackCacheMs: expect.any(Number),
      })
      expect(event.metadata.sandboxTimings).not.toHaveProperty('execMs')
      expect(event.metadata.sandboxTimings).not.toHaveProperty('parseMs')
      expect(event.metadata.sandboxTimings).not.toHaveProperty('code')
    } finally {
      fetchSpy.mockRestore()
    }
  })

  it('CODE execution wrapper meters sandbox time when executed code fails', async () => {
    const runtime = createMockRuntime({ selectResult: [] })
    const executeCalls: unknown[] = []
    runtime.db = {
      ...runtime.db,
      execute: (query: unknown) => {
        executeCalls.push(query)
        return Promise.resolve([])
      },
    } as any
    runtime.config = {
      ...runtime.config,
      mcpSandboxWorkerUrl: 'https://mcp-sandbox.example.com',
      mcpSandboxWorkerSecret: 'sandbox-secret',
    }

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      output: null,
      logs: ['before failure'],
      actionsExecuted: [],
      durationMs: 30,
      error: 'boom',
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }))
    let now = 1_700_000_000_000
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => {
      now += 1000
      return now
    })

    try {
      const result = await handleMcpRequest(runtime.db, runtime, { ...mockServer, mode: 'CODE' } as any, {
        jsonrpc: '2.0',
        id: 33,
        method: 'tools/call',
        params: {
          name: 'weavz_execute',
          arguments: { code: 'console.log("before failure"); throw new Error("boom")' },
        },
      })

      const res = result as any
      expect(res.result.isError).toBe(true)
      expect(res.result.content[0].text).toContain('## Error')
      expect(res.result.content[0].text).toContain('boom')
      expect(executeCalls).toHaveLength(2)
    } finally {
      fetchSpy.mockRestore()
      nowSpy.mockRestore()
    }
  })

  it('CODE execution wrapper meters sandbox time for approval required after sandbox start', async () => {
    const runtime = createMockRuntime({ selectResult: [] })
    const executeCalls: unknown[] = []
    runtime.db = {
      ...runtime.db,
      execute: (query: unknown) => {
        executeCalls.push(query)
        return Promise.resolve([])
      },
    } as any
    runtime.config = {
      ...runtime.config,
      mcpSandboxWorkerUrl: 'https://mcp-sandbox.example.com',
      mcpSandboxWorkerSecret: 'sandbox-secret',
    }
    const approvalPayload = {
      status: 'approval_required',
      approval: {
        id: 'apr_after_sandbox',
        approvalUrl: 'https://platform.weavz.io/approvals/apr_after_sandbox',
        expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      },
    }
    const approvalError = JSON.stringify(approvalPayload)

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      output: null,
      logs: [],
      actionsExecuted: [
        { integration: 'slack', action: 'send_message', duration: 10, success: false, error: approvalError },
      ],
      durationMs: 30,
      error: approvalError,
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }))
    let now = 1_700_000_000_000
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => {
      now += 1000
      return now
    })

    try {
      const result = await handleMcpRequest(runtime.db, runtime, { ...mockServer, mode: 'CODE' } as any, {
        jsonrpc: '2.0',
        id: 34,
        method: 'tools/call',
        params: {
          name: 'weavz_execute',
          arguments: { code: 'await weavz.slack.send_message({})' },
        },
      })

      const res = result as any
      expect(res.result.isError).toBe(false)
      const parsed = res.result.structuredContent
      expect(parsed.status).toBe('approval_required')
      expect(parsed.view).toBe('approval_required')
      expect(parsed.continuation).toEqual({
        tool: 'weavz_execute',
        arguments: { approvalId: 'apr_after_sandbox' },
      })
      expect(executeCalls).toHaveLength(2)
    } finally {
      fetchSpy.mockRestore()
      nowSpy.mockRestore()
    }
  })

  it('tools/list does not require helper refreshers already provided by input defaults', async () => {
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([
      [{
        id: 'tool-1',
        mcpServerId: mockServer.id,
        integrationName: 'microsoft-sharepoint',
        integrationAlias: 'sp',
        actionName: 'microsoft_sharepoint_create_folder',
        displayName: null,
        description: null,
        inputDefaults: { siteId: 'site-1' },
        partialIds: null,
      }],
    ])

    const result = await handleMcpRequest(runtime.db, runtime, mockServer, {
      jsonrpc: '2.0',
      id: 31,
      method: 'tools/list',
    })

    const res = result as any
    const helper = res.result.tools.find((tool: any) => tool.name === 'sp__microsoft_sharepoint_create_folder__list_driveIds')
    expect(helper).toBeDefined()
    expect(helper.inputSchema.required).not.toContain('siteId')
    expect(helper.inputSchema.properties.siteId).toBeUndefined()
  })

  it('tools/call resolves npm-only dropdown helpers through shard workers', async () => {
    const runtime = createMockRuntime()
    let shardBody: any = null
    runtime.config = {
      ...runtime.config,
      shardAuthSecret: 'test-shard-secret',
      shardBindings: {
        SHARD_4: {
          fetch: async (request: Request) => {
            shardBody = await request.json()
            return new Response(JSON.stringify({
              success: true,
              result: {
                disabled: false,
                options: [{ label: 'Engineering', value: 'site-1' }],
              },
            }), { headers: { 'Content-Type': 'application/json' } })
          },
        },
      },
    }
    runtime.db = createSequencedDb([
      // Helper tool lookup by alias
      [{
        id: 'tool-1',
        mcpServerId: mockServer.id,
        integrationName: 'microsoft-sharepoint',
        integrationAlias: 'sp',
        actionName: 'microsoft_sharepoint_create_folder',
        displayName: null,
        description: null,
        inputDefaults: null,
        partialIds: null,
      }],
      // Cascading connection lookup misses; this helper property can still resolve unauthenticated in the test.
      [],
    ])

    clearIntegrationCache()
    registerEmbeddedIntegrations({
      'microsoft-sharepoint': {
        metadata: () => ({
          displayName: 'Microsoft SharePoint',
          description: '',
          logoUrl: '',
          actions: {
            microsoft_sharepoint_create_folder: {
              name: 'microsoft_sharepoint_create_folder',
              displayName: 'Create Folder',
              description: 'Create a folder',
              requireAuth: false,
              props: {
                siteId: {
                  type: 'DROPDOWN',
                  displayName: 'Site',
                  required: true,
                },
              },
            },
          },
          triggers: {},
        }),
        getAction: (name: string) => name === 'microsoft_sharepoint_create_folder'
          ? {
              requireAuth: false,
              props: {
                siteId: {
                  type: 'DROPDOWN',
                  displayName: 'Site',
                  required: true,
                },
              },
              run: async () => ({}),
            }
          : null,
        getTrigger: () => null,
      },
    })
    try {
      const result = await handleMcpRequest(runtime.db, runtime, mockServer, {
        jsonrpc: '2.0',
        id: 32,
        method: 'tools/call',
        params: {
          name: 'sp__microsoft_sharepoint_create_folder__list_siteIds',
          arguments: { searchValue: 'eng' },
        },
      })

      const res = result as any
      expect(res.result.isError).toBeUndefined()
      const payload = JSON.parse(res.result.content[0].text)
      expect(payload.propertyName).toBe('siteId')
      expect(payload.options).toEqual([{ label: 'Engineering', value: 'site-1' }])
      expect(shardBody).toMatchObject({
        integrationName: 'microsoft-sharepoint',
        actionName: 'microsoft_sharepoint_create_folder',
        propertyName: 'siteId',
        auth: null,
        input: {},
        searchValue: 'eng',
      })
    } finally {
      const { microsoftSharePoint } = await import('@activepieces/piece-microsoft-sharepoint')
      registerEmbeddedIntegrations({ 'microsoft-sharepoint': microsoftSharePoint })
      clearIntegrationCache()
    }
  })

  it('tools/call does not require a per-user connection for no-auth workspace integrations', async () => {
    const runtime = createMockRuntime()
    const noAuthServer = {
      ...mockServer,
      workspaceId: '550e8400-e29b-41d4-a716-446655440001',
      endUserId: '550e8400-e29b-41d4-a716-446655440002',
    }
    const noAuthTool = {
      id: '550e8400-e29b-41d4-a716-446655440003',
      mcpServerId: noAuthServer.id,
      integrationName: 'no-auth-mcp-test',
      integrationAlias: 'noauth',
      actionName: 'echo',
      toolType: 'ACTION',
      connectionId: null,
      sourceWorkspaceIntegrationId: '550e8400-e29b-41d4-a716-446655440004',
      inputDefaults: null,
      displayName: null,
      description: null,
      partialIds: null,
      sortOrder: 0,
      createdAt: new Date(),
      updatedAt: new Date(),
    }
    const noAuthWorkspaceIntegration = {
      id: noAuthTool.sourceWorkspaceIntegrationId,
      workspaceId: noAuthServer.workspaceId,
      integrationName: 'no-auth-mcp-test',
      alias: 'noauth',
      connectionStrategy: 'per_user',
      connectionId: null,
    }
    runtime.db = createSequencedDb([
      [noAuthTool],
      [],
      [noAuthWorkspaceIntegration],
      [],
    ])

    registerEmbeddedIntegrations({
      'no-auth-mcp-test': {
        metadata: () => ({
          displayName: 'No Auth MCP Test',
          description: '',
          logoUrl: '',
          auth: { type: 'NONE', displayName: '', required: false },
          actions: {
            echo: {
              name: 'echo',
              displayName: 'Echo',
              description: 'Echoes the input',
              requireAuth: false,
              props: {},
            },
          },
          triggers: {},
        }),
        getAction: (name: string) => name === 'echo'
          ? {
              requireAuth: false,
              props: {},
              run: async () => ({ ok: true }),
            }
          : null,
        getTrigger: () => null,
      },
    })
    clearIntegrationCache()

    try {
      const result = await handleMcpRequest(runtime.db, runtime, noAuthServer as any, {
        jsonrpc: '2.0',
        id: 33,
        method: 'tools/call',
        params: {
          name: 'noauth__echo',
          arguments: {},
        },
      })

      const res = result as any
      expect(res.result.isError).toBeUndefined()
      expect(JSON.parse(res.result.content[0].text)).toEqual({ ok: true })
    } finally {
      clearIntegrationCache()
    }
  })

  it('tools/call emits MCP image content for screenshot envelopes', async () => {
    const runtime = createMockRuntime()
    const imageServer = {
      ...mockServer,
      workspaceId: '550e8400-e29b-41d4-a716-446655440001',
      endUserId: '550e8400-e29b-41d4-a716-446655440002',
    }
    const imageTool = {
      id: '550e8400-e29b-41d4-a716-446655440023',
      mcpServerId: imageServer.id,
      integrationName: 'screenshot-envelope-test',
      integrationAlias: 'browser',
      actionName: 'screenshot',
      toolType: 'ACTION',
      connectionId: null,
      sourceWorkspaceIntegrationId: '550e8400-e29b-41d4-a716-446655440024',
      inputDefaults: null,
      displayName: null,
      description: null,
      partialIds: null,
      sortOrder: 0,
      createdAt: new Date(),
      updatedAt: new Date(),
    }
    const imageWorkspaceIntegration = {
      id: imageTool.sourceWorkspaceIntegrationId,
      workspaceId: imageServer.workspaceId,
      integrationName: 'screenshot-envelope-test',
      alias: 'browser',
      connectionStrategy: 'per_user',
      connectionId: null,
    }
    runtime.db = createSequencedDb([
      [imageTool],
      [],
      [imageWorkspaceIntegration],
      [],
    ])

    registerEmbeddedIntegrations({
      'screenshot-envelope-test': {
        metadata: () => ({
          displayName: 'Screenshot Envelope Test',
          description: '',
          logoUrl: '',
          auth: { type: 'NONE', displayName: '', required: false },
          actions: {
            screenshot: {
              name: 'screenshot',
              displayName: 'Screenshot',
              description: 'Returns an image envelope',
              requireAuth: false,
              props: {},
            },
          },
          triggers: {},
        }),
        getAction: (name: string) => name === 'screenshot'
          ? {
              requireAuth: false,
              props: {},
              run: async () => ({
                mimeType: 'image/jpeg',
                width: 800,
                height: 600,
                imageContent: 'ZmFrZS1qcGVn',
                url: 'https://files.example.com/screenshot.jpg',
              }),
            }
          : null,
        getTrigger: () => null,
      },
    })
    clearIntegrationCache()

    try {
      const result = await handleMcpRequest(runtime.db, runtime, imageServer as any, {
        jsonrpc: '2.0',
        id: 36,
        method: 'tools/call',
        params: {
          name: 'browser__screenshot',
          arguments: {},
        },
      })

      const res = result as any
      expect(res.result.isError).toBeUndefined()
      expect(res.result.content).toHaveLength(2)
      expect(res.result.content[0]).toEqual({
        type: 'image',
        data: 'ZmFrZS1qcGVn',
        mimeType: 'image/jpeg',
      })
      expect(res.result.content[1]).toMatchObject({ type: 'text' })
      expect(JSON.parse(res.result.content[1].text)).toMatchObject({
        mimeType: 'image/jpeg',
        width: 800,
        height: 600,
        url: 'https://files.example.com/screenshot.jpg',
        imageContent: '[base64 image omitted from text; delivered as MCP image content]',
      })
      expect(res.result.structuredContent).toMatchObject({
        mimeType: 'image/jpeg',
        width: 800,
        height: 600,
        url: 'https://files.example.com/screenshot.jpg',
        imageContent: '[base64 image omitted from text; delivered as MCP image content]',
      })
    } finally {
      clearIntegrationCache()
    }
  })

  it('formats connector Tool Mode download URLs with app metadata', async () => {
    const runtime = createMockRuntime()
    const connectorServer = {
      ...mockServer,
      workspaceId: '550e8400-e29b-41d4-a716-446655440001',
      endUserId: '550e8400-e29b-41d4-a716-446655440002',
      settings: { connector: { enabled: true, provider: 'claude' } },
    }
    const downloadTool = {
      id: '550e8400-e29b-41d4-a716-446655440013',
      mcpServerId: connectorServer.id,
      integrationName: 'download-link-test',
      integrationAlias: 'files',
      actionName: 'get_download_url',
      toolType: 'ACTION',
      connectionId: null,
      sourceWorkspaceIntegrationId: '550e8400-e29b-41d4-a716-446655440014',
      inputDefaults: null,
      displayName: null,
      description: null,
      partialIds: null,
      sortOrder: 0,
      createdAt: new Date(),
      updatedAt: new Date(),
    }
    const workspaceIntegration = {
      id: downloadTool.sourceWorkspaceIntegrationId,
      workspaceId: connectorServer.workspaceId,
      integrationName: 'download-link-test',
      alias: 'files',
      connectionStrategy: 'per_user',
      connectionId: null,
    }
    runtime.db = createSequencedDb([
      [downloadTool],
      [],
      [workspaceIntegration],
      [],
    ])

    registerEmbeddedIntegrations({
      'download-link-test': {
        metadata: () => ({
          displayName: 'Download Link Test',
          description: '',
          logoUrl: '',
          auth: { type: 'NONE', displayName: '', required: false },
          actions: {
            get_download_url: {
              name: 'get_download_url',
              displayName: 'Get Download URL',
              description: 'Returns a file download URL',
              requireAuth: false,
              props: {},
            },
          },
          triggers: {},
        }),
        getAction: (name: string) => name === 'get_download_url'
          ? {
              requireAuth: false,
              props: {},
              run: async () => ({ url: 'https://files.example.com/a.txt?signature=abc123', path: 'a.txt', expiresInSeconds: 300 }),
            }
          : null,
        getTrigger: () => null,
      },
    })
    clearIntegrationCache()

    try {
      const result = await handleMcpRequest(runtime.db, runtime, connectorServer as any, {
        jsonrpc: '2.0',
        id: 35,
        method: 'tools/call',
        params: {
          name: 'files__get_download_url',
          arguments: {},
        },
      })

      const res = result as any
      expect(res.result.isError).toBeUndefined()
      expect(res.result.structuredContent).toMatchObject({
        view: 'links',
        title: 'Download ready',
        data: { url: 'https://files.example.com/a.txt?signature=abc123', path: 'a.txt', expiresInSeconds: 300 },
        links: [{ kind: 'download', label: 'Download file', title: 'a.txt', primary: true }],
      })
      expect(res.result.content[0].text).toContain('[a.txt]')
      expect(res.result._meta['openai/outputTemplate']).toBe('ui://weavz/presentation-v2.html')
      expect(res.result._meta['openai/widgetDescription']).toBe('Shows Weavz approval and generated-link actions for this tool result.')
    } finally {
      clearIntegrationCache()
    }
  })

  it('tools/call fails closed when an assigned partial is missing', async () => {
    const runtime = createMockRuntime()
    const workspaceServer = {
      ...mockServer,
      workspaceId: '550e8400-e29b-41d4-a716-446655440001',
    }
    const tool = {
      id: '550e8400-e29b-41d4-a716-446655440011',
      mcpServerId: workspaceServer.id,
      integrationName: 'slack',
      integrationAlias: 'slack_bot',
      actionName: 'send_message',
      toolType: 'ACTION',
      connectionId: null,
      sourceWorkspaceIntegrationId: null,
      inputDefaults: null,
      displayName: null,
      description: null,
      partialIds: ['missing-defaults'],
      sortOrder: 0,
      createdAt: new Date(),
      updatedAt: new Date(),
    }

    runtime.db = createSequencedDb([
      [tool],
      [],
    ])

    const result = await handleMcpRequest(runtime.db, runtime, workspaceServer as any, {
      jsonrpc: '2.0',
      id: 34,
      method: 'tools/call',
      params: {
        name: 'slack_bot__send_message',
        arguments: { text: 'hello' },
      },
    })

    const res = result as any
    expect(res.result.isError).toBe(true)
    expect(res.result.content[0].text).toContain('Input partial not found: missing-defaults')
  })

  it('tools/call returns error when tool name is missing', async () => {
    const runtime = createMockRuntime()
    const result = await handleMcpRequest(runtime.db, runtime, mockServer, {
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { arguments: {} },
    })

    const res = result as any
    expect(res.error).toBeDefined()
    expect(res.error.code).toBe(-32602)
    expect(res.error.message).toContain('Missing tool name')
  })

  it('tools/call returns error when tool not found', async () => {
    const runtime = createMockRuntime({ selectResult: [] })
    const result = await handleMcpRequest(runtime.db, runtime, mockServer, {
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: { name: 'nonexistent_tool', arguments: {} },
    })

    const res = result as any
    expect(res.error).toBeDefined()
    expect(res.error.code).toBe(-32602)
    expect(res.error.message).toContain('nonexistent_tool')
  })
})
