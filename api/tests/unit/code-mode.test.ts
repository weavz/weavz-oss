import { describe, it, expect, vi } from 'vitest'
import { getCodeModeTools, handleCodeModeToolCall } from '../../src/lib/mcp/code-mode'
import { signalApprovalStatusChange } from '../../src/lib/approvals/status-signal'
import { createMockRuntime } from '../helpers'
import { clearIntegrationCache, registerEmbeddedIntegrations } from '@weavz/core/integrations'

const mockCodeServer = {
  id: '550e8400-e29b-41d4-a716-446655440201',
  orgId: '550e8400-e29b-41d4-a716-446655440099',
  workspaceId: '550e8400-e29b-41d4-a716-446655440001',
  name: 'Code Server',
  description: null,
  mode: 'CODE',
  authMode: 'oauth',
  endUserAccess: 'restricted',
  settings: {},
  bearerTokenHash: 'hash',
  createdBy: 'test-user',
  endUserId: null,
  suspended: false,
  suspendedAt: null,
  suspendReason: null,
  createdAt: new Date(),
  updatedAt: new Date(),
} as any

function drizzleTableName(table: unknown): string | undefined {
  if (!table || typeof table !== 'object') return undefined
  const nameSymbol = Object.getOwnPropertySymbols(table).find(symbol => symbol.description === 'drizzle:Name')
  return nameSymbol ? String((table as Record<symbol, unknown>)[nameSymbol]) : undefined
}

type TableResult = unknown[] | (() => unknown[])

function resolveTableResult(value: TableResult | undefined): unknown[] | undefined {
  return typeof value === 'function' ? value() : value
}

function createSequencedDb(selectResults: unknown[][], tableResults: Record<string, TableResult> = {}) {
  let selectIdx = 0
  const chain = (result: unknown[]) => {
    const obj: Record<string, any> = {}
    obj.from = (table: unknown) => {
      const tableName = drizzleTableName(table)
      const tableResult = tableName ? resolveTableResult(tableResults[tableName]) : undefined
      if (tableResult) obj.__result = tableResult
      return obj
    }
    obj.where = () => obj
    obj.limit = () => obj
    obj.offset = () => obj
    obj.orderBy = () => obj
    obj.onConflictDoNothing = () => Promise.resolve(obj.__result ?? result)
    obj.onConflictDoUpdate = () => Promise.resolve(obj.__result ?? result)
    obj.returning = () => Promise.resolve(obj.__result ?? result)
    obj.values = () => obj
    obj.set = () => obj
    obj.then = (resolve: any, reject: any) => Promise.resolve(obj.__result ?? result).then(resolve, reject)
    return obj
  }

  const db = {
    select: () => {
      const result = selectResults[selectIdx] ?? []
      selectIdx += 1
      return chain(result)
    },
    insert: (table?: unknown) => {
      const obj = chain([])
      const tableName = drizzleTableName(table)
      const tableResult = tableName ? resolveTableResult(tableResults[tableName]) : undefined
      if (tableResult) obj.__result = tableResult
      return obj
    },
    update: (table?: unknown) => {
      const obj = chain([])
      const tableName = drizzleTableName(table)
      const tableResult = tableName ? resolveTableResult(tableResults[tableName]) : undefined
      if (tableResult) obj.__result = tableResult
      return obj
    },
    delete: () => chain([]),
    execute: () => Promise.resolve([]),
    transaction: async (callback: (tx: any) => Promise<any>) => callback(db),
  } as any

  return db
}

const codePartialsTool = {
  id: '550e8400-e29b-41d4-a716-446655440202',
  mcpServerId: mockCodeServer.id,
  integrationName: 'code-partials-test',
  integrationAlias: 'code-partials-test',
  actionName: 'echo',
  toolType: 'ACTION',
  connectionId: null,
  sourceWorkspaceIntegrationId: null,
  inputDefaults: { method: 'GET', enforced: 'default' },
  displayName: null,
  description: null,
  partialIds: ['550e8400-e29b-41d4-a716-446655440203'],
  sortOrder: 0,
  createdAt: new Date(),
  updatedAt: new Date(),
} as any

const workspaceStorageTools = [
  {
    id: '550e8400-e29b-41d4-a716-446655440205',
    mcpServerId: mockCodeServer.id,
    integrationName: 'storage',
    integrationAlias: 'storage',
    actionName: 'write_file',
    toolType: 'ACTION',
    connectionId: null,
    sourceWorkspaceIntegrationId: '550e8400-e29b-41d4-a716-446655440211',
    inputDefaults: null,
    displayName: null,
    description: null,
    partialIds: null,
    sortOrder: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
  },
  {
    id: '550e8400-e29b-41d4-a716-446655440206',
    mcpServerId: mockCodeServer.id,
    integrationName: 'storage',
    integrationAlias: 'storage',
    actionName: 'read_file',
    toolType: 'ACTION',
    connectionId: null,
    sourceWorkspaceIntegrationId: '550e8400-e29b-41d4-a716-446655440211',
    inputDefaults: null,
    displayName: null,
    description: null,
    partialIds: null,
    sortOrder: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
  },
] as any[]

const storageAndKvWorkspaceTools = [
  ...workspaceStorageTools,
  {
    id: '550e8400-e29b-41d4-a716-446655440207',
    mcpServerId: mockCodeServer.id,
    integrationName: 'storage',
    integrationAlias: 'storage',
    actionName: 'list_files',
    toolType: 'ACTION',
    connectionId: null,
    sourceWorkspaceIntegrationId: '550e8400-e29b-41d4-a716-446655440211',
    inputDefaults: null,
    displayName: null,
    description: null,
    partialIds: null,
    sortOrder: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
  },
  {
    id: '550e8400-e29b-41d4-a716-446655440208',
    mcpServerId: mockCodeServer.id,
    integrationName: 'kv-store',
    integrationAlias: 'kv-store',
    actionName: 'put',
    toolType: 'ACTION',
    connectionId: null,
    sourceWorkspaceIntegrationId: '550e8400-e29b-41d4-a716-446655440212',
    inputDefaults: null,
    displayName: null,
    description: null,
    partialIds: null,
    sortOrder: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
  },
  {
    id: '550e8400-e29b-41d4-a716-446655440209',
    mcpServerId: mockCodeServer.id,
    integrationName: 'kv-store',
    integrationAlias: 'kv-store',
    actionName: 'get',
    toolType: 'ACTION',
    connectionId: null,
    sourceWorkspaceIntegrationId: '550e8400-e29b-41d4-a716-446655440212',
    inputDefaults: null,
    displayName: null,
    description: null,
    partialIds: null,
    sortOrder: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
  },
] as any[]

const codePartial = {
  id: '550e8400-e29b-41d4-a716-446655440203',
  orgId: mockCodeServer.orgId,
  workspaceId: mockCodeServer.workspaceId,
  integrationName: 'code-partials-test',
  integrationAlias: 'code-partials-test',
  actionName: 'echo',
  name: 'locked-method',
  values: { method: 'POST', enforced: 'partial', fromPartial: 'yes' },
  enforcedKeys: ['enforced'],
  isDefault: false,
  createdAt: new Date(),
  updatedAt: new Date(),
} as any

function registerCodePartialsTestIntegration() {
  registerEmbeddedIntegrations({
    'code-partials-test': {
      metadata: () => ({
        displayName: 'Code Partials Test',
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
          other: {
            name: 'other',
            displayName: 'Other',
            description: 'Other input',
            requireAuth: false,
            props: {
              value: {
                type: 'SHORT_TEXT',
                displayName: 'Value',
                required: false,
              },
            },
          },
        },
        triggers: {},
      }),
      getAction: (name: string) => {
        if (name === 'other') {
          return {
            requireAuth: false,
            props: {
              value: {
                type: 'SHORT_TEXT',
                displayName: 'Value',
                required: false,
              },
            },
            run: async (context: any) => ({ other: context.propsValue }),
          }
        }
        return name === 'echo'
          ? {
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
          : null
      },
      getTrigger: () => null,
    },
  })
  clearIntegrationCache()
}

function registerCodeSchemaProbeIntegration() {
  const actionProps = {
    mode: {
      type: 'STATIC_DROPDOWN',
      displayName: 'Mode',
      required: true,
      defaultValue: 'simple',
      options: {
        disabled: false,
        options: [
          { label: 'Simple', value: 'simple' },
          { label: 'Advanced', value: 'advanced' },
        ],
      },
    },
    payload: {
      type: 'JSON',
      displayName: 'Payload',
      required: true,
    },
    fields: {
      type: 'DYNAMIC',
      displayName: 'Fields',
      required: true,
      refreshers: ['mode'],
    },
  }

  registerEmbeddedIntegrations({
    'code-schema-probe-test': {
      metadata: () => ({
        displayName: 'Code Schema Probe Test',
        description: '',
        logoUrl: '',
        actions: {
          inspect: {
            name: 'inspect',
            displayName: 'Inspect',
            description: 'Inspects schema inputs',
            requireAuth: false,
            props: actionProps,
          },
        },
        triggers: {},
      }),
      getAction: (name: string) => name === 'inspect'
        ? {
            requireAuth: false,
            props: {
              ...actionProps,
              fields: {
                ...actionProps.fields,
                props: async (propsValue: Record<string, unknown>) => {
                  if (propsValue.mode === 'advanced') {
                    return {
                      schema: {
                        type: 'JSON',
                        displayName: 'JSON Schema',
                        required: true,
                      },
                    }
                  }
                  return {
                    name: {
                      type: 'SHORT_TEXT',
                      displayName: 'Name',
                      required: true,
                    },
                  }
                },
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

function registerCodeFileProbeIntegration() {
  const actionProps = {
    attachments: {
      type: 'ARRAY',
      displayName: 'Attachments',
      required: false,
      properties: {
        file: {
          type: 'FILE',
          displayName: 'File',
          required: true,
        },
        filename: {
          type: 'SHORT_TEXT',
          displayName: 'Filename',
          required: false,
        },
        mimeType: {
          type: 'SHORT_TEXT',
          displayName: 'MIME Type',
          required: false,
        },
      },
    },
  }

  registerEmbeddedIntegrations({
    'code-file-probe-test': {
      metadata: () => ({
        displayName: 'Code File Probe Test',
        description: '',
        logoUrl: '',
        actions: {
          send: {
            name: 'send',
            displayName: 'Send',
            description: 'Sends a file payload',
            requireAuth: false,
            props: actionProps,
          },
        },
        triggers: {},
      }),
      getAction: (name: string) => name === 'send'
        ? {
            requireAuth: false,
            props: actionProps,
            run: async (context: any) => context.propsValue,
          }
        : null,
      getTrigger: () => null,
    },
  })
  clearIntegrationCache()
}

// ============================================================================
// getCodeModeTools — meta-tool schema contract
// ============================================================================

describe('getCodeModeTools', () => {
  const tools = getCodeModeTools()

  it('returns exactly 7 meta-tools', () => {
    expect(tools).toHaveLength(7)
  })

  it('returns the stable Code Mode tool list', () => {
    const names = tools.map(t => t.name)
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

  it('all tools have descriptions', () => {
    for (const tool of tools) {
      expect(tool.description).toBeTruthy()
      expect(typeof tool.description).toBe('string')
    }
  })

  it('all tools have valid JSON Schema input schemas', () => {
    for (const tool of tools) {
      expect(tool.inputSchema.type).toBe('object')
      expect(tool.inputSchema.properties).toBeDefined()
      expect(tool.inputSchema.oneOf).toBeUndefined()
      expect(tool.inputSchema.anyOf).toBeUndefined()
      expect(tool.inputSchema.allOf).toBeUndefined()
    }
  })

  it('all tools expose output schemas for connector clients', () => {
    for (const tool of tools) {
      expect(tool.outputSchema).toBeDefined()
      expect(tool.outputSchema.type).toBe('object')
    }
  })

  it('weavz_search has optional query parameter', () => {
    const search = tools.find(t => t.name === 'weavz_search')!
    const props = search.inputSchema.properties as Record<string, any>
    expect(props.query).toBeDefined()
    expect(props.query.type).toBe('string')
    expect(props.query.description).toContain('aliases')
    expect(search.outputSchema.properties as Record<string, any>).toHaveProperty('integrations')
    expect(search.inputSchema.required).toEqual([])
  })

  it('weavz_read_api accepts single or batched alias reads without schema unions', () => {
    const readApi = tools.find(t => t.name === 'weavz_read_api')!
    const props = readApi.inputSchema.properties as Record<string, any>
    expect(props.alias).toBeDefined()
    expect(props.alias.type).toBe('string')
    expect(props.aliases).toBeDefined()
    expect(props.aliases.type).toBe('array')
    expect(props.integration).toBeUndefined()
    expect(props.integrations).toBeUndefined()
    expect(props.action).toBeDefined()
    expect(props.action.type).toBe('string')
    expect(props.actions).toBeDefined()
    expect(props.actions.type).toBe('array')
    expect(props.detail).toBeDefined()
    expect(readApi.inputSchema.required).toEqual([])
    expect(readApi.description).toContain('batched call')
    expect(readApi.description).toContain('aliases')
    expect(readApi.description).not.toContain('legacy')
    expect(readApi.description).not.toContain('integration/integrations')
    expect(readApi.outputSchema.properties as Record<string, any>).toHaveProperty('declarations')
  })

  it('weavz_execute accepts code or approvalId without top-level schema unions', () => {
    const execute = tools.find(t => t.name === 'weavz_execute')!
    const props = execute.inputSchema.properties as Record<string, any>
    expect(props.code).toBeDefined()
    expect(props.code.type).toBe('string')
    expect(props.approvalId).toBeDefined()
    expect(props.approvalId.type).toBe('string')
    expect(props.waitForApprovalSeconds).toBeDefined()
    expect(props.waitForApprovalSeconds.type).toBe('number')
    expect(props.waitForApprovalSeconds.description).toContain('call the continuation immediately')
    expect(execute.inputSchema.required).toEqual([])
    expect(execute.inputSchema.description).toContain('exactly one')
    expect(execute.description).toContain('Pass exactly one')
    expect(execute.description).toContain('Top-level await and top-level return are supported')
    expect(execute.description).toContain('return data with `return value` or by leaving a final expression')
    expect(execute.description).toContain('weavz.<alias>.<action>()')
    expect(execute.description).toContain('arrays plus `.join("\\n")`')
    expect(execute.description).not.toContain('weavz.slack.send_message')
    expect(execute.description).not.toContain('weavz.storage.write_file')
    expect(props.code.description).toContain('Top-level await and top-level return are supported')
    expect(props.code.description).toContain('avoid fragile nested or escaped backtick templates')
    expect(execute.description).toContain('weavz.$schema')
    expect(execute.description).toContain('weavz.$validate')
    expect(execute.description).not.toContain('Agent Browser')
    expect(execute.description).not.toContain('Local Computer')
    expect(props.code.description).not.toContain('Agent Browser')
    expect(props.code.description).not.toContain('Local Computer')
    expect(execute.outputSchema.properties as Record<string, any>).toHaveProperty('status')
    expect(execute.inputSchema.oneOf).toBeUndefined()
    expect(execute.inputSchema.anyOf).toBeUndefined()
    expect(execute.inputSchema.allOf).toBeUndefined()
  })
})

// ============================================================================
// weavz_execute runtime selection
// ============================================================================

describe('handleCodeModeToolCall execution runtime', () => {
  it('discovers workspace-synced Storage and KV Store tools in CODE search', async () => {
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([storageAndKvWorkspaceTools])

    const result = await handleCodeModeToolCall(
      runtime.db,
      runtime,
      mockCodeServer,
      'weavz_search',
      {},
      5_000
    )

    expect(result.isError).toBeUndefined()
    expect(result.content[0].text).toContain('Found 5 tool(s)')
    expect(result.content[0].text).toContain('weavz_read_api({ aliases:')
    expect(result.content[0].text).toContain('Alias: `storage` | Namespace: `weavz.storage` | App: Filesystem (`storage`)')
    expect(result.content[0].text).toContain('`write_file({ path: string')
    expect(result.content[0].text).toContain('Alias: `kv-store` | Namespace: `weavz.kv_store` | App: State KV (`kv-store`)')
    expect(result.content[0].text).toContain('`put({ key: string')
    expect(result.structuredContent).toMatchObject({
      integrations: [
        { alias: 'storage', namespace: 'weavz.storage', sourceIntegrationName: 'storage' },
        { alias: 'kv-store', namespace: 'weavz.kv_store', sourceIntegrationName: 'kv-store' },
      ],
    })
  })

  it('matches CODE search with multi-word and synonym queries', async () => {
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([
      [
        {
          ...codePartialsTool,
          id: '550e8400-e29b-41d4-a716-446655440231',
          integrationName: 'web-reader',
          integrationAlias: 'web',
          actionName: 'fetch_as_markdown',
          inputDefaults: null,
          partialIds: null,
        },
        {
          ...codePartialsTool,
          id: '550e8400-e29b-41d4-a716-446655440232',
          integrationName: 'storage',
          integrationAlias: 'files',
          actionName: 'get_download_url',
          inputDefaults: null,
          partialIds: null,
        },
      ],
    ])

    const webResult = await handleCodeModeToolCall(runtime.db, runtime, mockCodeServer, 'weavz_search', { query: 'browser scrape page' }, 5_000)
    expect(webResult.isError).toBeUndefined()
    expect(webResult.content[0].text).toContain('Alias: `web`')
    expect(webResult.content[0].text).toContain('fetch_as_markdown')

    runtime.db = createSequencedDb([
      [
        {
          ...codePartialsTool,
          id: '550e8400-e29b-41d4-a716-446655440233',
          integrationName: 'storage',
          integrationAlias: 'files',
          actionName: 'get_download_url',
          inputDefaults: null,
          partialIds: null,
        },
      ],
    ])
    const storageResult = await handleCodeModeToolCall(runtime.db, runtime, mockCodeServer, 'weavz_search', { query: 'storage file' }, 5_000)
    expect(storageResult.content[0].text).toContain('Alias: `files`')
    expect(storageResult.content[0].text).toContain('get_download_url')
  })

  it('discovers Agent Browser aliases for browser queries', async () => {
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([
      [
        {
          ...codePartialsTool,
          id: '550e8400-e29b-41d4-a716-446655440238',
          integrationName: 'agent-browser',
          integrationAlias: 'browser',
          actionName: 'screenshot',
          inputDefaults: null,
          partialIds: null,
        },
        {
          ...codePartialsTool,
          id: '550e8400-e29b-41d4-a716-446655440239',
          integrationName: 'agent-browser-ai',
          integrationAlias: 'browser_ai',
          actionName: 'observe',
          inputDefaults: null,
          partialIds: null,
        },
        {
          ...codePartialsTool,
          id: '550e8400-e29b-41d4-a716-446655440240',
          integrationName: 'agent-browser-stealth',
          integrationAlias: 'stealth_browser',
          actionName: 'request_human',
          inputDefaults: null,
          partialIds: null,
        },
        {
          ...codePartialsTool,
          id: '550e8400-e29b-41d4-a716-446655440241',
          integrationName: 'agent-browser-stealth-ai',
          integrationAlias: 'stealth_browser_ai',
          actionName: 'act',
          inputDefaults: null,
          partialIds: null,
        },
      ],
    ])

    const result = await handleCodeModeToolCall(runtime.db, runtime, mockCodeServer, 'weavz_search', { query: 'browser screenshot navigate stealth ai observe act' }, 5_000)

    expect(result.isError).toBeUndefined()
    expect(result.content[0].text).toContain('Alias: `browser`')
    expect(result.content[0].text).toContain('screenshot')
    expect(result.content[0].text).toContain('Alias: `browser_ai`')
    expect(result.content[0].text).toContain('observe')
    expect(result.content[0].text).toContain('Alias: `stealth_browser`')
    expect(result.content[0].text).toContain('request_human')
    expect(result.content[0].text).toContain('Alias: `stealth_browser_ai`')
    expect(result.content[0].text).toContain('act')
    expect(result.structuredContent?.integrations).toEqual(expect.arrayContaining([
      expect.objectContaining({ alias: 'browser', sourceIntegrationName: 'agent-browser' }),
      expect.objectContaining({ alias: 'browser_ai', sourceIntegrationName: 'agent-browser-ai' }),
      expect.objectContaining({ alias: 'stealth_browser', sourceIntegrationName: 'agent-browser-stealth' }),
      expect.objectContaining({ alias: 'stealth_browser_ai', sourceIntegrationName: 'agent-browser-stealth-ai' }),
    ]))
  })

  it('matches a broad multi-intent CODE search across several aliases', async () => {
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([
      [
        {
          ...codePartialsTool,
          id: '550e8400-e29b-41d4-a716-446655440235',
          integrationName: 'web-reader',
          integrationAlias: 'web',
          actionName: 'fetch_multiple',
          inputDefaults: null,
          partialIds: null,
        },
        {
          ...codePartialsTool,
          id: '550e8400-e29b-41d4-a716-446655440236',
          integrationName: 'deepseek',
          integrationAlias: 'deepseek',
          actionName: 'ask_json',
          inputDefaults: null,
          partialIds: null,
        },
        {
          ...codePartialsTool,
          id: '550e8400-e29b-41d4-a716-446655440237',
          integrationName: 'storage',
          integrationAlias: 'files',
          actionName: 'write_file',
          inputDefaults: null,
          partialIds: null,
        },
        {
          ...codePartialsTool,
          id: '550e8400-e29b-41d4-a716-446655440238',
          integrationName: 'kv-store',
          integrationAlias: 'state',
          actionName: 'put',
          inputDefaults: null,
          partialIds: null,
        },
        {
          ...codePartialsTool,
          id: '550e8400-e29b-41d4-a716-446655440239',
          integrationName: 'slack',
          integrationAlias: 'office_slack',
          actionName: 'send_channel_message',
          inputDefaults: null,
          partialIds: null,
        },
      ],
    ])

    const result = await handleCodeModeToolCall(
      runtime.db,
      runtime,
      mockCodeServer,
      'weavz_search',
      { query: 'fetch url model json storage kv key slack message' },
      5_000
    )

    expect(result.isError).toBeUndefined()
    expect(result.content[0].text).toContain('Alias: `web`')
    expect(result.content[0].text).toContain('Alias: `deepseek`')
    expect(result.content[0].text).toContain('Alias: `files`')
    expect(result.content[0].text).toContain('Alias: `state`')
    expect(result.content[0].text).toContain('Alias: `office_slack`')
    expect(result.structuredContent).toMatchObject({
      integrations: expect.arrayContaining([
        expect.objectContaining({ alias: 'web', sourceIntegrationName: 'web-reader' }),
        expect.objectContaining({ alias: 'deepseek', sourceIntegrationName: 'deepseek' }),
        expect.objectContaining({ alias: 'files', sourceIntegrationName: 'storage' }),
        expect.objectContaining({ alias: 'state', sourceIntegrationName: 'kv-store' }),
        expect.objectContaining({ alias: 'office_slack', sourceIntegrationName: 'slack' }),
      ]),
    })
  })

  it('finds odd aliases by integration name and exposes safe locked destination stubs', async () => {
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([
      [
        {
          ...codePartialsTool,
          id: '550e8400-e29b-41d4-a716-446655440234',
          integrationName: 'slack',
          integrationAlias: 'ping_pong',
          actionName: 'send_channel_message',
          inputDefaults: { channel: 'C123SECRET' },
          partialIds: null,
        },
      ],
    ])

    const result = await handleCodeModeToolCall(runtime.db, runtime, mockCodeServer, 'weavz_search', { query: 'slack' }, 5_000)

    expect(result.isError).toBeUndefined()
    expect(result.content[0].text).toContain('Alias: `ping_pong`')
    expect(result.content[0].text).toContain('App: Slack (`slack`)')
    expect(result.content[0].text).toContain('configured_slack_channel')
    expect(result.content[0].text).not.toContain('C123SECRET')
    expect(result.structuredContent).toMatchObject({
      integrations: [{
        alias: 'ping_pong',
        sourceIntegrationName: 'slack',
        actions: [{
          actionName: 'send_channel_message',
          hiddenKeys: ['channel'],
          destination_type: 'slack_channel',
          destination_stub: 'configured_slack_channel',
          locked_field: 'channel',
        }],
      }],
    })
    expect(JSON.stringify(result.structuredContent)).not.toContain('C123SECRET')
  })

  it('includes compact parameter signatures in CODE search results', async () => {
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([
      [
        {
          ...codePartialsTool,
          id: '550e8400-e29b-41d4-a716-446655440230',
          integrationName: 'hash-encode',
          integrationAlias: 'hash',
          actionName: 'hash',
          inputDefaults: null,
          partialIds: null,
        },
      ],
    ])

    const result = await handleCodeModeToolCall(
      runtime.db,
      runtime,
      mockCodeServer,
      'weavz_search',
      { query: 'hash' },
      5_000
    )

    expect(result.isError).toBeUndefined()
    expect(result.content[0].text).toContain('Found 1 tool(s)')
    expect(result.content[0].text).toContain('`hash({ text: string, algorithm?: "sha256" | "sha1", encoding?: "hex" | "base64" })`')
  })

  it('generates CODE declarations for workspace-synced KV Store tools', async () => {
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([storageAndKvWorkspaceTools])

    const result = await handleCodeModeToolCall(
      runtime.db,
      runtime,
      mockCodeServer,
      'weavz_read_api',
      { alias: 'kv-store' },
      5_000
    )

    expect(result.isError).toBeUndefined()
    expect(result.content[0].text).toContain('namespace kv_store')
    expect(result.content[0].text).toContain('function put')
    expect(result.content[0].text).toContain('function get')
    expect(result.structuredContent).toMatchObject({
      detail: 'full',
      aliases: ['kv-store'],
      actions: [],
      warnings: [],
      declarations: [{
        alias: 'kv-store',
        namespace: 'weavz.kv_store',
        sourceIntegrationName: 'kv-store',
      }],
    })
  })

  it('generates CODE declarations for local computer control observe-act tools', async () => {
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([[
      {
        ...codePartialsTool,
        id: '550e8400-e29b-41d4-a716-446655440260',
        integrationName: 'local-computer-control',
        integrationAlias: 'local_mac',
        actionName: 'ensure_connected',
        inputDefaults: null,
        partialIds: null,
      },
      {
        ...codePartialsTool,
        id: '550e8400-e29b-41d4-a716-446655440261',
        integrationName: 'local-computer-control',
        integrationAlias: 'local_mac',
        actionName: 'observe',
        inputDefaults: null,
        partialIds: null,
      },
      {
        ...codePartialsTool,
        id: '550e8400-e29b-41d4-a716-446655440262',
        integrationName: 'local-computer-control',
        integrationAlias: 'local_mac',
        actionName: 'screenshot',
        inputDefaults: null,
        partialIds: null,
      },
      {
        ...codePartialsTool,
        id: '550e8400-e29b-41d4-a716-446655440263',
        integrationName: 'local-computer-control',
        integrationAlias: 'local_mac',
        actionName: 'drag',
        inputDefaults: null,
        partialIds: null,
      },
      {
        ...codePartialsTool,
        id: '550e8400-e29b-41d4-a716-446655440264',
        integrationName: 'local-computer-control',
        integrationAlias: 'local_mac',
        actionName: 'press_ref',
        inputDefaults: null,
        partialIds: null,
      },
      {
        ...codePartialsTool,
        id: '550e8400-e29b-41d4-a716-446655440265',
        integrationName: 'local-computer-control',
        integrationAlias: 'local_mac',
        actionName: 'wait_for',
        inputDefaults: null,
        partialIds: null,
      },
      {
        ...codePartialsTool,
        id: '550e8400-e29b-41d4-a716-446655440266',
        integrationName: 'local-computer-control',
        integrationAlias: 'local_mac',
        actionName: 'run_steps',
        inputDefaults: null,
        partialIds: null,
      },
    ]])

    const result = await handleCodeModeToolCall(
      runtime.db,
      runtime,
      mockCodeServer,
      'weavz_read_api',
      { alias: 'local_mac' },
      5_000
    )

    expect(result.isError).toBeUndefined()
    expect(result.content[0].text).toContain('type LocalComputerCoordinate')
    expect(result.content[0].text).toContain('type LocalComputerObservation')
    expect(result.content[0].text).toContain('type LocalComputerElement')
    expect(result.content[0].text).toContain('type LocalComputerTarget')
    expect(result.content[0].text).toContain('type LocalComputerWaitCondition')
    expect(result.content[0].text).toContain('type LocalComputerStep')
    expect(result.content[0].text).toContain('function ensure_connected')
    expect(result.content[0].text).toContain('function observe')
    expect(result.content[0].text).toContain('function press_ref')
    expect(result.content[0].text).toContain('function wait_for')
    expect(result.content[0].text).toContain('function drag')
    expect(result.content[0].text).toContain('path: LocalComputerCoordinate[]')
    expect(result.content[0].text).toContain('observationId')
    expect(result.content[0].text).toContain('ref')
    expect(result.content[0].text).toContain('steps: LocalComputerStep[]')
    expect(result.content[0].text).toContain('LocalComputerReadiness')
    expect(result.content[0].text).toContain('nextAction: "proceed" | "grant_permissions"')
    expect(result.content[0].text).toContain('missingPermissions?: string[]')
    expect(result.content[0].text).toContain('intent?: string')
    expect(result.content[0].text).not.toContain('op: "click"; intent')
  })

  it('batches CODE declarations for multiple aliases in one read_api call', async () => {
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([storageAndKvWorkspaceTools])

    const result = await handleCodeModeToolCall(
      runtime.db,
      runtime,
      mockCodeServer,
      'weavz_read_api',
      { aliases: ['storage', 'kv-store'] },
      5_000
    )

    expect(result.isError).toBeUndefined()
    expect(result.content[0].text).toContain('TypeScript declarations for alias storage')
    expect(result.content[0].text).toContain('namespace storage')
    expect(result.content[0].text).toContain('function write_file')
    expect(result.content[0].text).toContain('TypeScript declarations for alias kv-store')
    expect(result.content[0].text).toContain('namespace kv_store')
    expect(result.content[0].text).toContain('function put')
    expect(result.content[0].text.match(/function \$schema/g)).toHaveLength(1)
    expect(result.structuredContent).toMatchObject({
      detail: 'full',
      aliases: ['storage', 'kv-store'],
      actions: [],
      warnings: [],
      declarations: [
        { alias: 'storage', namespace: 'weavz.storage', sourceIntegrationName: 'storage' },
        { alias: 'kv-store', namespace: 'weavz.kv_store', sourceIntegrationName: 'kv-store' },
      ],
    })
  })

  it('can return compact signature-only declarations', async () => {
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([storageAndKvWorkspaceTools])

    const result = await handleCodeModeToolCall(
      runtime.db,
      runtime,
      mockCodeServer,
      'weavz_read_api',
      { aliases: ['storage'], detail: 'signatures' },
      5_000
    )

    expect(result.isError).toBeUndefined()
    expect(result.content[0].text).toContain('function write_file')
    expect(result.content[0].text).not.toContain('File path within the storage scope')
    expect(result.structuredContent).toMatchObject({
      detail: 'signatures',
      aliases: ['storage'],
    })
  })

  it('requires aliases for read_api and rejects catalog app slugs', async () => {
    const runtime = createMockRuntime()
    const tools = [
      [
        {
          ...codePartialsTool,
          id: '550e8400-e29b-41d4-a716-446655440220',
          integrationName: 'hash-encode',
          integrationAlias: 'hash',
          actionName: 'hash',
          inputDefaults: null,
          partialIds: null,
        },
        {
          ...codePartialsTool,
          id: '550e8400-e29b-41d4-a716-446655440221',
          integrationName: 'hash-encode',
          integrationAlias: 'hash',
          actionName: 'decode',
          inputDefaults: null,
          partialIds: null,
        },
        {
          ...codePartialsTool,
          id: '550e8400-e29b-41d4-a716-446655440225',
          integrationName: 'hash-encode',
          integrationAlias: 'hash',
          actionName: 'generate_uuid',
          inputDefaults: null,
          partialIds: null,
        },
      ],
    ]
    runtime.db = createSequencedDb(tools)

    const missingAliasResult = await handleCodeModeToolCall(
      runtime.db,
      runtime,
      mockCodeServer,
      'weavz_read_api',
      { integration: 'hash-encode' },
      5_000
    )

    expect(missingAliasResult.isError).toBe(true)
    expect(missingAliasResult.content[0].text).toContain('Missing required parameter: alias or aliases')

    runtime.db = createSequencedDb(tools)
    const appSlugResult = await handleCodeModeToolCall(
      runtime.db,
      runtime,
      mockCodeServer,
      'weavz_read_api',
      { alias: 'hash-encode' },
      5_000
    )

    expect(appSlugResult.isError).toBe(true)
    expect(appSlugResult.content[0].text).toContain('Alias not found on this MCP server: hash-encode')

    runtime.db = createSequencedDb(tools)
    const result = await handleCodeModeToolCall(
      runtime.db,
      runtime,
      mockCodeServer,
      'weavz_read_api',
      { alias: 'hash' },
      5_000
    )

    expect(result.isError).toBeUndefined()
    expect(result.content[0].text).toContain('TypeScript declarations for alias hash')
    expect(result.content[0].text).toContain('App: Hash & Encode (hash-encode)')
    expect(result.content[0].text).toContain('namespace hash')
    expect(result.content[0].text).toContain('function hash')
    expect(result.content[0].text).toContain('algorithm: "sha256" | "sha1"')
    expect(result.content[0].text).toContain('function decode')
    expect(result.content[0].text).toContain('encoded: string')
    expect(result.content[0].text).toContain('function generate_uuid')
    expect(result.content[0].text).toContain('Promise<{ success: true; uuid: string } | { success: true; uuids: string[]; count: number } | { success: false; error: string }>')
    expect(result.structuredContent).toMatchObject({
      declarations: [{
        alias: 'hash',
        namespace: 'weavz.hash',
        sourceIntegrationName: 'hash-encode',
      }],
    })
  })

  it('can narrow CODE declarations to requested actions', async () => {
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([
      [
        {
          ...codePartialsTool,
          id: '550e8400-e29b-41d4-a716-446655440320',
          integrationName: 'hash-encode',
          integrationAlias: 'hash',
          actionName: 'hash',
          inputDefaults: null,
          partialIds: null,
        },
        {
          ...codePartialsTool,
          id: '550e8400-e29b-41d4-a716-446655440321',
          integrationName: 'hash-encode',
          integrationAlias: 'hash',
          actionName: 'decode',
          inputDefaults: null,
          partialIds: null,
        },
        {
          ...codePartialsTool,
          id: '550e8400-e29b-41d4-a716-446655440322',
          integrationName: 'hash-encode',
          integrationAlias: 'hash',
          actionName: 'generate_uuid',
          inputDefaults: null,
          partialIds: null,
        },
      ],
    ])

    const result = await handleCodeModeToolCall(
      runtime.db,
      runtime,
      mockCodeServer,
      'weavz_read_api',
      { alias: 'hash', actions: ['hash'] },
      5_000
    )

    expect(result.isError).toBeUndefined()
    expect(result.content[0].text).toContain('namespace hash')
    expect(result.content[0].text).toContain('function hash')
    expect(result.content[0].text).not.toContain('function decode')
    expect(result.content[0].text).not.toContain('function generate_uuid')
  })

  it('generates declarations for every alias when the same integration is mounted more than once', async () => {
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([
      [
        {
          ...codePartialsTool,
          id: '550e8400-e29b-41d4-a716-446655440222',
          integrationName: 'hash-encode',
          integrationAlias: 'hash',
          actionName: 'hash',
          inputDefaults: null,
          partialIds: null,
        },
        {
          ...codePartialsTool,
          id: '550e8400-e29b-41d4-a716-446655440223',
          integrationName: 'hash-encode',
          integrationAlias: 'signer',
          actionName: 'hash',
          inputDefaults: null,
          partialIds: null,
        },
        {
          ...codePartialsTool,
          id: '550e8400-e29b-41d4-a716-446655440224',
          integrationName: 'hash-encode',
          integrationAlias: 'signer',
          actionName: 'encode',
          inputDefaults: null,
          partialIds: null,
        },
      ],
    ])

    const result = await handleCodeModeToolCall(
      runtime.db,
      runtime,
      mockCodeServer,
      'weavz_read_api',
      { aliases: ['hash', 'signer'] },
      5_000
    )

    expect(result.isError).toBeUndefined()
    expect(result.content[0].text).toContain('namespace hash')
    expect(result.content[0].text).toContain('namespace signer')
    expect(result.content[0].text).toContain('function hash')
    expect(result.content[0].text).toContain('function encode')
  })

  it('uses workspace integration settings to lock Storage scope for CODE action calls', async () => {
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([workspaceStorageTools], {
      input_partials: [],
      workspace_integrations: [{
        id: '550e8400-e29b-41d4-a716-446655440211',
        workspaceId: mockCodeServer.workspaceId,
        integrationName: 'storage',
        settings: { persistence: { scope: 'workspace' } },
      }],
      connections: [],
      approval_policies: [],
    })

    const result = await handleCodeModeToolCall(
      runtime.db,
      runtime,
      mockCodeServer,
      'weavz_execute',
      {
        code: `await weavz.storage.write_file({
          path: "notes/a.txt",
          content: "hello"
        })
        return await weavz.storage.read_file({
          path: "notes/a.txt"
        })`,
      },
      5_000
    )

    expect(result.isError).toBe(false)
    expect(result.content[0].text).toContain('"content": "hello"')

    const workspaceKey = `storage/${mockCodeServer.orgId}/workspace/${mockCodeServer.workspaceId}/notes/a.txt`
    const externalKey = `storage/${mockCodeServer.orgId}/ext/${mockCodeServer.workspaceId}/leaky/notes/a.txt`
    const workspaceContent = await runtime.storage.get(workspaceKey)
    const externalContent = await runtime.storage.get(externalKey)
    expect(workspaceContent).not.toBeNull()
    expect(new TextDecoder().decode(workspaceContent!)).toBe('hello')
    expect(externalContent).toBeNull()
  })

  it('rejects CODE action calls with unknown or missing input keys before execution', async () => {
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([
      [
        {
          ...codePartialsTool,
          id: '550e8400-e29b-41d4-a716-446655440226',
          integrationName: 'data-transformer',
          integrationAlias: 'transform',
          actionName: 'filter_array',
          inputDefaults: null,
          partialIds: null,
        },
      ],
      [],
    ])

    const result = await handleCodeModeToolCall(
      runtime.db,
      runtime,
      mockCodeServer,
      'weavz_execute',
      {
        code: 'return await weavz.transform.filter_array({ array: [], query: { id: "x" } })',
      },
      5_000
    )

    expect(result.isError).toBe(true)
    expect(result.content[0].text).toContain('Invalid input for transform.filter_array')
    expect(result.content[0].text).toContain('unknown key "query"')
    expect(result.content[0].text).toContain('missing required key "conditions"')
    expect(result.content[0].text).toContain('Expected: array, conditions')
  })

  it('rejects CODE action calls with invalid static dropdown values before execution', async () => {
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([
      [
        {
          ...codePartialsTool,
          id: '550e8400-e29b-41d4-a716-446655440227',
          integrationName: 'hash-encode',
          integrationAlias: 'hash',
          actionName: 'hash',
          inputDefaults: null,
          partialIds: null,
        },
      ],
      [],
    ])

    const result = await handleCodeModeToolCall(
      runtime.db,
      runtime,
      mockCodeServer,
      'weavz_execute',
      {
        code: 'return await weavz.hash.hash({ text: "hello", algorithm: "SHA-256" })',
      },
      5_000
    )

    expect(result.isError).toBe(true)
    expect(result.content[0].text).toContain('Invalid input for hash.hash')
    expect(result.content[0].text).toContain('invalid value "SHA-256" for "algorithm"')
    expect(result.content[0].text).toContain('Allowed: "sha256", "sha1"')
  })

  it('generates concrete return shapes for transformer utility actions', async () => {
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([
      [
        {
          ...codePartialsTool,
          id: '550e8400-e29b-41d4-a716-446655440228',
          integrationName: 'data-transformer',
          integrationAlias: 'transform',
          actionName: 'transform_json',
          inputDefaults: null,
          partialIds: null,
        },
        {
          ...codePartialsTool,
          id: '550e8400-e29b-41d4-a716-446655440229',
          integrationName: 'data-transformer',
          integrationAlias: 'transform',
          actionName: 'filter_array',
          inputDefaults: null,
          partialIds: null,
        },
      ],
    ])

    const result = await handleCodeModeToolCall(
      runtime.db,
      runtime,
      mockCodeServer,
      'weavz_read_api',
      { alias: 'transform' },
      5_000
    )

    expect(result.isError).toBeUndefined()
    expect(result.content[0].text).toContain('namespace transform')
    expect(result.content[0].text).toContain('function transform_json')
    expect(result.content[0].text).toContain('Promise<{ success: true; output: Record<string, unknown> }>')
    expect(result.content[0].text).toContain('function filter_array')
    expect(result.content[0].text).toContain('Promise<{ success: true; filtered: unknown[]; originalCount: number; filteredCount: number }>')
  })

  it('falls back to QuickJS when no sandbox worker is configured', async () => {
    const runtime = createMockRuntime({ selectResult: [] })

    const result = await handleCodeModeToolCall(
      runtime.db,
      runtime,
      mockCodeServer,
      'weavz_execute',
      { code: 'console.log("quickjs fallback"); return { answer: 42 }' },
      5_000
    )

    expect(result.isError).toBe(false)
    expect(result.content[0].text).toContain('"answer": 42')
    expect(result.content[0].text).toContain('quickjs fallback')
  })

  it('returns the captured bare final expression in the MCP response', async () => {
    const runtime = createMockRuntime({ selectResult: [] })

    const result = await handleCodeModeToolCall(
      runtime.db,
      runtime,
      mockCodeServer,
      'weavz_execute',
      { code: 'const n = await Promise.resolve(42)\n({ test: "return-value-visibility", n, items: [1, 2, 3] })' },
      5_000
    )

    expect(result.isError).toBe(false)
    expect(result.content[0].text).toContain('## Result')
    expect(result.content[0].text).toContain('"test": "return-value-visibility"')
    expect(result.content[0].text).toContain('"n": 42')
    expect(result.content[0].text).toContain('"items"')
  })

  it('returns screenshot images without dropping CODE execution metadata', async () => {
    const runtime = createMockRuntime({ selectResult: [] })

    const result = await handleCodeModeToolCall(
      runtime.db,
      runtime,
      mockCodeServer,
      'weavz_execute',
      {
        code: `return {
          mimeType: "image/jpeg",
          width: 1,
          height: 1,
          coordinateSpace: "window",
          originX: 10,
          originY: 20,
          imageContent: "ZmFrZS1qcGVn"
        }`,
      },
      5_000
    )

    expect(result.isError).toBe(false)
    expect(result.content[0]).toMatchObject({
      type: 'image',
      data: 'ZmFrZS1qcGVn',
      mimeType: 'image/jpeg',
    })
    expect(result.content[1].text).toContain('## Result')
    expect(result.structuredContent).toMatchObject({
      status: 'executed',
      output: {
        mimeType: 'image/jpeg',
        width: 1,
        height: 1,
        coordinateSpace: 'window',
        originX: 10,
        originY: 20,
        imageContent: '[base64 image omitted from text; delivered as MCP image content]',
      },
    })
    expect((result.structuredContent as any).timings).toBeTruthy()
  })

  it('formats returned download URLs as structured link presentations', async () => {
    const runtime = createMockRuntime({ selectResult: [] })

    const result = await handleCodeModeToolCall(
      runtime.db,
      runtime,
      mockCodeServer,
      'weavz_execute',
      {
        code: 'return { url: "https://files.example.com/report.csv?signature=abc123", path: "reports/report.csv", expiresInSeconds: 600 }',
      },
      5_000
    )

    expect(result.isError).toBe(false)
    expect(result.structuredContent).toMatchObject({
      view: 'links',
      title: 'Download ready',
      data: { url: 'https://files.example.com/report.csv?signature=abc123', path: 'reports/report.csv', expiresInSeconds: 600 },
      links: [{
        kind: 'download',
        label: 'Download file',
        title: 'reports/report.csv',
        path: 'reports/report.csv',
        expiresInSeconds: 600,
        primary: true,
      }],
    })
    expect(result.content[0].text).toContain('[reports/report.csv]')
    expect(result.content[0].text).toContain('Direct URL: https://files.example.com/report.csv?signature=abc123')
    expect(result.content[0].text).not.toContain('```json')
  })

  it('does not turn ordinary source URL fields into generated-link widgets', async () => {
    const runtime = createMockRuntime({ selectResult: [] })

    const result = await handleCodeModeToolCall(
      runtime.db,
      runtime,
      mockCodeServer,
      'weavz_execute',
      {
        code: `return {
          results: [
            {
              url: "https://www.anthropic.com/engineering/code-execution-with-mcp",
              status: 200,
              content: "article markdown",
              error: null
            }
          ],
          count: 1
        }`,
      },
      5_000
    )

    expect(result.isError).toBe(false)
    expect(result.structuredContent).toMatchObject({
      status: 'executed',
      output: {
        results: [{
          url: 'https://www.anthropic.com/engineering/code-execution-with-mcp',
          status: 200,
          content: 'article markdown',
          error: null,
        }],
        count: 1,
      },
    })
    expect((result.structuredContent as any).view).toBeUndefined()
    expect(result.content[0].text).toContain('## Result')
    expect(result.content[0].text).toContain('"url": "https://www.anthropic.com/engineering/code-execution-with-mcp"')
    expect(result.content[0].text).not.toContain('## Generated links')
  })

  it('reports partial MCP sandbox worker configuration instead of silently falling back', async () => {
    const runtime = createMockRuntime({ selectResult: [] })
    runtime.config = {
      ...runtime.config,
      mcpSandboxWorkerUrl: 'https://mcp-sandbox.example.com',
    }

    await expect(handleCodeModeToolCall(
      runtime.db,
      runtime,
      mockCodeServer,
      'weavz_execute',
      { code: 'return 42' },
      5_000
    )).rejects.toThrow('complete MCP sandbox worker configuration')
  })

  it('rejects generic sandbox worker configuration for CODE mode', async () => {
    const runtime = createMockRuntime({ selectResult: [] })
    runtime.config = {
      ...runtime.config,
      sandboxWorkerUrl: 'https://sandbox.example.com',
      sandboxWorkerSecret: 'sandbox-secret',
    }

    await expect(handleCodeModeToolCall(
      runtime.db,
      runtime,
      mockCodeServer,
      'weavz_execute',
      { code: 'return 42' },
      5_000
    )).rejects.toThrow('dedicated MCP sandbox worker')
  })

  it('uses the MCP sandbox worker path when full CODE sandbox configuration is present', async () => {
    const runtime = createMockRuntime({ selectResult: [] })
    runtime.config = {
      ...runtime.config,
      mcpSandboxWorkerUrl: 'https://mcp-sandbox.example.com',
      mcpSandboxWorkerSecret: 'sandbox-secret',
    }

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify({
        output: { runtime: 'mcp-sandbox' },
        logs: [],
        actionsExecuted: [
          { integration: 'slack', integrationAlias: 'slack', action: 'send_message', duration: 100, success: true },
          { integration: 'agent-browser-ai', integrationAlias: 'browser_ai', action: 'observe', duration: 20, success: true },
          { integration: 'agent-browser-stealth', integrationAlias: 'stealth_browser', action: 'snapshot', duration: 30, success: true },
          { integration: 'agent-browser-stealth-ai', integrationAlias: 'stealth_browser_ai', action: 'act', duration: 40, success: true },
        ],
        durationMs: 25,
        timings: { totalMs: 25, execMs: 20 },
        error: null,
      }), { status: 200, headers: { 'Content-Type': 'application/json' } }))

    try {
      const result = await handleCodeModeToolCall(
        runtime.db,
        runtime,
        mockCodeServer,
        'weavz_execute',
        { code: 'return { runtime: "mcp-sandbox" }' },
        5_000
      )

      expect(result.isError).toBe(false)
      expect(result.content[0].text).toContain('"runtime": "mcp-sandbox"')
      expect(result.structuredContent).toMatchObject({
        timings: {
          totalExecuteMs: expect.any(Number),
          sandboxMs: 25,
          browserActionMs: 90,
          sandboxWorkerTotalMs: 25,
          sandboxWorkerExecMs: 20,
        },
        sandbox: { pooled: false },
      })
      expect(fetchSpy).toHaveBeenCalledTimes(2)
      expect(fetchSpy.mock.calls[0][0]).toBe('https://mcp-sandbox.example.com/api/execute')
      expect(fetchSpy.mock.calls[1][0]).toMatch(/^https:\/\/mcp-sandbox\.example\.com\/api\/sandbox\/weavz-code-/)
    } finally {
      fetchSpy.mockRestore()
    }
  })

  it('returns actionable syntax guidance when sandbox code fails before actions run', async () => {
    const runtime = createMockRuntime({ selectResult: [] })
    runtime.config = {
      ...runtime.config,
      mcpSandboxWorkerUrl: 'https://mcp-sandbox.example.com',
      mcpSandboxWorkerSecret: 'sandbox-secret',
    }

    const syntaxError = `/workspace/weavz-run.js:298
const summaryMd = \`broken
                  ^^^^^^^

SyntaxError: Unexpected end of input
    at wrapSafe (node:internal/modules/cjs/loader:1637:18)
    at Module._compile (node:internal/modules/cjs/loader:1679:20)`

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      if (init?.method === 'DELETE') {
        return new Response(JSON.stringify({ destroyed: true }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      return new Response(JSON.stringify({
        output: null,
        logs: [],
        actionsExecuted: [],
        durationMs: 25,
        error: syntaxError,
      }), { status: 500, headers: { 'Content-Type': 'application/json' } })
    })

    try {
      const result = await handleCodeModeToolCall(
        runtime.db,
        runtime,
        mockCodeServer,
        'weavz_execute',
        { code: 'const summaryMd = `broken' },
        5_000
      )

      expect(result.isError).toBe(true)
      expect(result.structuredContent).toMatchObject({
        status: 'error',
        errorType: 'syntax_error',
        reason: 'The JavaScript snippet failed to parse before any Weavz action ran.',
        noActionsExecuted: true,
      })
      expect(result.content[0].text).toContain('## Suggested fix')
      expect(result.content[0].text).toContain('arrays plus `.join("\\n")`')
      expect(result.content[0].text).toContain('nested or escaped backtick template strings')
    } finally {
      fetchSpy.mockRestore()
    }
  })

  it('prefers the MCP sandbox service binding for CODE mode', async () => {
    const runtime = createMockRuntime({ selectResult: [] })
    const bindingFetch = vi.fn(async (request: Request) => {
      expect(request.headers.get('authorization')).toBe('Bearer sandbox-secret')
      if (request.method === 'DELETE') {
        expect(request.url).toMatch(/^https:\/\/weavz-mcp-sandbox\.internal\/api\/sandbox\/weavz-code-/)
        return new Response(JSON.stringify({ destroyed: true }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }

      expect(request.url).toBe('https://weavz-mcp-sandbox.internal/api/execute')
      return new Response(JSON.stringify({
        output: { runtime: 'mcp-sandbox-binding' },
        logs: [],
        actionsExecuted: [],
        durationMs: 25,
        error: null,
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    })
    runtime.config = {
      ...runtime.config,
      sandboxWorkerSecret: 'sandbox-secret',
      sandboxWorkerBinding: {
        fetch: vi.fn(async () => {
          throw new Error('advanced sandbox should not be used for CODE mode')
        }),
      },
      mcpSandboxWorkerSecret: 'sandbox-secret',
      mcpSandboxWorkerBinding: { fetch: bindingFetch },
    }

    const fetchSpy = vi.spyOn(globalThis, 'fetch')

    try {
      const result = await handleCodeModeToolCall(
        runtime.db,
        runtime,
        mockCodeServer,
        'weavz_execute',
        { code: 'return { runtime: "mcp-sandbox-binding" }' },
        5_000
      )

      expect(result.isError).toBe(false)
      expect(result.content[0].text).toContain('"runtime": "mcp-sandbox-binding"')
      expect(bindingFetch).toHaveBeenCalledTimes(2)
      expect(fetchSpy).not.toHaveBeenCalled()
    } finally {
      fetchSpy.mockRestore()
    }
  })

  it('does not use the generic sandbox service binding for CODE mode', async () => {
    const runtime = createMockRuntime({ selectResult: [] })
    const bindingFetch = vi.fn(async (request: Request) => {
      throw new Error(`generic sandbox should not be used for CODE mode: ${request.url}`)
    })
    runtime.config = {
      ...runtime.config,
      sandboxWorkerSecret: 'sandbox-secret',
      sandboxWorkerBinding: { fetch: bindingFetch },
    }

    await expect(handleCodeModeToolCall(
      runtime.db,
      runtime,
      mockCodeServer,
      'weavz_execute',
      { code: 'return { runtime: "cf-sandbox-binding" }' },
      5_000
    )).rejects.toThrow('dedicated MCP sandbox worker')
    expect(bindingFetch).not.toHaveBeenCalled()
  })

  it('applies explicit partials and enforced values in QuickJS CODE action calls', async () => {
    registerCodePartialsTestIntegration()
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([], {
      mcp_server_tools: [codePartialsTool],
      workspace_integrations: [],
      approval_policies: [],
      connections: [],
      input_partials: [codePartial],
    })

    try {
      const result = await handleCodeModeToolCall(
        runtime.db,
        runtime,
        mockCodeServer,
        'weavz_execute',
        {
          code: 'return await weavz.code_partials_test.echo({ method: "PATCH", enforced: "runtime", runtimeOnly: "ok" })',
        },
        5_000
      )

      expect(result.isError).toBe(false)
      expect(result.content[0].text).toContain('"method": "PATCH"')
      expect(result.content[0].text).toContain('"enforced": "partial"')
      expect(result.content[0].text).toContain('"fromPartial": "yes"')
      expect(result.content[0].text).toContain('"runtimeOnly": "ok"')
    } finally {
      clearIntegrationCache()
    }
  })

  it('returns approval_required as a normal CODE tool result', async () => {
    registerCodePartialsTestIntegration()
    const approvalRequest = {
      id: 'apr_code_mode',
      status: 'pending',
      approvalAccessMode: 'dashboard_and_hosted_link',
      approvalUrl: 'https://dashboard.weavz.io/approvals/apr_code_mode',
      approvalTokenExpiresAt: new Date('2026-05-14T11:00:00.000Z'),
      expiresAt: new Date('2026-05-14T11:00:00.000Z'),
      idempotencyKey: null,
    }
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([], {
      mcp_server_tools: [codePartialsTool],
      connections: [],
      input_partials: [codePartial],
      approval_receipts: [],
      approval_policies: [{
        id: '550e8400-e29b-41d4-a716-446655440301',
        orgId: mockCodeServer.orgId,
        workspaceId: mockCodeServer.workspaceId,
        name: 'Review code calls',
        enabled: true,
        priority: 100,
        sources: ['mcp_code'],
        mcpServerIds: [],
        workspaceIntegrationIds: [],
        integrationAliases: [],
        integrationNames: ['code-partials-test'],
        actionNames: ['echo'],
        connectionStrategies: [],
        endUserMode: 'any',
        decision: 'require_approval',
        riskMode: 'rules',
        rules: {},
        approvers: [{ type: 'org_role', roles: ['admin'] }],
        timeoutSeconds: 3600,
        defaultOnTimeout: 'reject',
        reuseWindowSeconds: null,
        metadata: null,
        createdBy: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      }],
      approval_requests: [approvalRequest],
    })

    try {
      const result = await handleCodeModeToolCall(
        runtime.db,
        runtime,
        { ...mockCodeServer, settings: { connector: { enabled: true, provider: 'claude' } } },
        'weavz_execute',
        { code: 'return await weavz.code_partials_test.echo({ method: "POST", enforced: "runtime" })' },
        5_000
      )

      expect(result.isError).toBe(false)
      const parsed = result.structuredContent as any
      expect(parsed.status).toBe('approval_required')
      expect(parsed.view).toBe('approval_required')
      expect(parsed.approval.id).toBe('apr_code_mode')
      expect(parsed.approval.approvalUrl).toMatch(/^http:\/\/localhost:3000\/approve\/apr_code_mode\?token=apr_link_/)
      expect(parsed.approval.hostedApprovalUrl).toBe(parsed.approval.approvalUrl)
      expect(parsed.approval.dashboardUrl).toBe(approvalRequest.approvalUrl)
      expect(parsed.approval_url).toBe(parsed.approval.approvalUrl)
      expect(parsed.continue_with).toEqual({ approvalId: 'apr_code_mode', waitForApprovalSeconds: 30 })
      expect(parsed.links[0]).toMatchObject({ kind: 'approval', label: 'Review approval', primary: true })
      expect(parsed.fallbackUrl).toBe(parsed.approval.approvalUrl)
      expect(parsed.fallbackText).toContain(parsed.approval.approvalUrl)
      expect(result.content[0].text).toContain('**Review approval:** [Review code calls]')
      expect(result.content[0].text).toContain('Direct approval URL:')
      expect(result.content[0].text).toContain(parsed.approval.approvalUrl)
      expect(result.content[0].text).toContain('This is a Human Gate, not a JavaScript runtime or syntax error')
      expect(result.content[0].text).toContain('top-level `return` and top-level `await` are supported')
      expect(parsed.continuation).toEqual({
        tool: 'weavz_execute',
        arguments: { approvalId: 'apr_code_mode', waitForApprovalSeconds: 30 },
      })
      expect(parsed.message).toContain('Agent next action')
      expect(parsed.message).toContain('do not end your turn')
      expect(parsed.message).toContain('call weavz_execute with {"approvalId":"apr_code_mode","waitForApprovalSeconds":30}')
      expect(parsed.message).toContain('approval_pending')
      expect(result.content[0].text).toContain('**Agent next action:** Do not end your turn')
      expect(result.content[0].text).toContain('Immediately call `weavz_execute({"approvalId":"apr_code_mode","waitForApprovalSeconds":30})`')

      const stored = await runtime.cache.get('mcp-approval-continuation:apr_code_mode')
      expect(stored).toBeTruthy()
      const continuation = JSON.parse(stored!)
      expect(continuation.code).toContain('weavz.code_partials_test.echo')
      expect(continuation.codeHash).toBeTruthy()
      expect(continuation.toolSurfaceHash).toBeTruthy()
      expect(continuation.codeRunApprovalInput.type).toBe('mcp_code_batch_run')
      expect(continuation.codeRunApprovalInput.predictedTools[0].namespace).toBe('weavz.code_partials_test.echo')
      expect(continuation.approval.approvalUrl).toBe(parsed.approval.approvalUrl)
      expect((result as any).__weavzExecutionStatus).toBe('not_executed')
    } finally {
      clearIntegrationCache()
    }
  })

  it('returns actionable structured blocked errors for CODE policy blocks', async () => {
    registerCodePartialsTestIntegration()
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([], {
      mcp_server_tools: [codePartialsTool],
      connections: [],
      input_partials: [codePartial],
      approval_policies: [{
        id: '550e8400-e29b-41d4-a716-446655440302',
        orgId: mockCodeServer.orgId,
        workspaceId: mockCodeServer.workspaceId,
        name: 'Block code echo',
        enabled: true,
        priority: 100,
        sources: ['mcp_code'],
        mcpServerIds: [],
        workspaceIntegrationIds: [],
        integrationAliases: [],
        integrationNames: ['code-partials-test'],
        actionNames: ['echo'],
        connectionStrategies: [],
        endUserMode: 'any',
        decision: 'block',
        riskMode: 'rules',
        rules: {},
        approvers: [],
        timeoutSeconds: 3600,
        defaultOnTimeout: 'reject',
        reuseWindowSeconds: null,
        metadata: null,
        createdBy: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      }],
    })

    try {
      const result = await handleCodeModeToolCall(
        runtime.db,
        runtime,
        mockCodeServer,
        'weavz_execute',
        { code: 'return await weavz.code_partials_test.echo({ method: "POST" })' },
        5_000
      )

      expect(result.isError).toBe(true)
      expect(result.structuredContent).toMatchObject({
        status: 'blocked',
        reason: 'Blocked by approval policy: Block code echo.',
        suggested_fix: expect.stringContaining('Split the Code Mode run'),
        blocked_tool: {
          integrationName: 'code-partials-test',
          integrationAlias: 'code-partials-test',
          actionName: 'echo',
        },
        policy: {
          id: '550e8400-e29b-41d4-a716-446655440302',
          name: 'Block code echo',
        },
      })
      expect(result.content[0].text).toContain('"status": "blocked"')
      expect(result.content[0].text).toContain('"suggested_fix"')
    } finally {
      clearIntegrationCache()
    }
  })

  it('stores a Code Mode approval continuation for broad code-run policies', async () => {
    registerCodePartialsTestIntegration()
    const approvalRequest = {
      id: 'apr_code_run',
      status: 'pending',
      approvalAccessMode: 'dashboard_and_hosted_link',
      approvalUrl: 'https://platform.weavz.io/approvals/apr_code_run',
      approvalTokenExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      idempotencyKey: null,
    }
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([], {
      mcp_server_tools: [codePartialsTool],
      approval_receipts: [],
      approval_policies: [{
        id: '550e8400-e29b-41d4-a716-446655440302',
        orgId: mockCodeServer.orgId,
        workspaceId: mockCodeServer.workspaceId,
        name: 'Review Code Mode runs',
        enabled: true,
        priority: 100,
        sources: ['mcp_code'],
        mcpServerIds: [],
        workspaceIntegrationIds: [],
        integrationAliases: [],
        integrationNames: [],
        actionNames: [],
        connectionStrategies: [],
        endUserMode: 'any',
        decision: 'require_approval',
        riskMode: 'always',
        rules: {},
        approvers: [{ type: 'org_role', roles: ['admin'] }],
        timeoutSeconds: 3600,
        defaultOnTimeout: 'reject',
        reuseWindowSeconds: null,
        metadata: null,
        createdBy: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      }],
      approval_requests: [approvalRequest],
    })

    try {
      const result = await handleCodeModeToolCall(
        runtime.db,
        runtime,
        mockCodeServer,
        'weavz_execute',
        { code: 'return await weavz.code_partials_test.echo({ method: "POST" })' },
        5_000
      )

      expect(result.isError).toBe(false)
      const parsed = result.structuredContent as any
      expect(parsed.status).toBe('approval_required')
      expect(parsed.view).toBe('approval_required')
      expect(parsed.approval.id).toBe('apr_code_run')
      expect(parsed.approval.approvalUrl).toMatch(/^http:\/\/localhost:3000\/approve\/apr_code_run\?token=apr_link_/)
      expect(parsed.approval.hostedApprovalUrl).toBe(parsed.approval.approvalUrl)
      expect(parsed.approval.dashboardUrl).toBe(approvalRequest.approvalUrl)
      expect(parsed.links[0]).toMatchObject({ kind: 'approval', label: 'Review approval', primary: true })
      expect(parsed.continuation).toEqual({
        tool: 'weavz_execute',
        arguments: { approvalId: 'apr_code_run' },
      })
      expect(parsed.message).toContain('Do not pass code again')

      const stored = await runtime.cache.get('mcp-approval-continuation:apr_code_run')
      expect(stored).toBeTruthy()
      const continuation = JSON.parse(stored!)
      expect(continuation.code).toContain('weavz.code_partials_test.echo')
      expect(continuation.codeRunApprovalInput.intentSummary).toContain('code-partials-test')
    } finally {
      clearIntegrationCache()
    }
  })

  it('rejects weavz_execute calls that pass both code and approvalId', async () => {
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([[]])

    const result = await handleCodeModeToolCall(
      runtime.db,
      runtime,
      mockCodeServer,
      'weavz_execute',
      { code: 'return 1', approvalId: 'apr_code_run' },
      5_000
    )

    expect(result.isError).toBe(true)
    expect(result.content[0].text).toContain('Do not pass both')
  })

  it('rejects invalid approval wait overrides before loading continuation state', async () => {
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([], {
      mcp_server_tools: [],
    })

    const result = await handleCodeModeToolCall(
      runtime.db,
      runtime,
      mockCodeServer,
      'weavz_execute',
      { approvalId: 'apr_code_wait', waitForApprovalSeconds: 90 },
      5_000
    )

    expect(result.isError).toBe(true)
    expect(result.content[0].text).toContain('between 0 and 60')
    expect(await runtime.cache.get('mcp-approval-continuation:apr_code_wait')).toBeNull()
  })

  it('returns approval_pending immediately when approval wait is not configured', async () => {
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([], {
      mcp_server_tools: [],
      approval_requests: [{
        id: 'apr_code_pending_now',
        orgId: mockCodeServer.orgId,
        workspaceId: mockCodeServer.workspaceId,
        mcpServerId: mockCodeServer.id,
        status: 'pending',
        policyId: null,
        approvalAccessMode: 'dashboard',
        approvalUrl: 'https://platform.weavz.io/approvals/apr_code_pending_now',
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
        createdAt: new Date(),
        updatedAt: new Date(),
      }],
    })
    await runtime.cache.set('mcp-approval-continuation:apr_code_pending_now', JSON.stringify({
      version: 1,
      kind: 'mcp_code',
      orgId: mockCodeServer.orgId,
      mcpServerId: mockCodeServer.id,
      code: 'return 42',
      timeoutMs: 5_000,
      createdAt: new Date().toISOString(),
    }), 3600)

    const result = await handleCodeModeToolCall(
      runtime.db,
      runtime,
      mockCodeServer,
      'weavz_execute',
      { approvalId: 'apr_code_pending_now' },
      5_000
    )

    expect(result.isError).toBe(false)
    expect((result as any).__weavzExecutionStatus).toBe('not_executed')
    const parsed = JSON.parse(result.content[0].text)
    expect(parsed.status).toBe('approval_pending')
    expect(parsed.continuation.arguments).toEqual({ approvalId: 'apr_code_pending_now' })
    expect(parsed.message).toContain('Do not ask the user to type done')
    expect(parsed.message).toContain('call weavz_execute again')
  })

  it('waits for a pending approval and resumes the stored Code Mode run when the approval changes', async () => {
    const runtime = createMockRuntime()
    let approvalReads = 0
    const pendingApproval = {
      id: 'apr_code_wait_resume',
      orgId: mockCodeServer.orgId,
      workspaceId: mockCodeServer.workspaceId,
      mcpServerId: mockCodeServer.id,
      status: 'pending',
      policyId: null,
      approvalAccessMode: 'dashboard',
      approvalUrl: 'https://platform.weavz.io/approvals/apr_code_wait_resume',
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      createdAt: new Date(),
      updatedAt: new Date(),
    }
    runtime.db = createSequencedDb([], {
      mcp_server_tools: [],
      approval_requests: () => {
        approvalReads += 1
        return [{
          ...pendingApproval,
          status: approvalReads === 1 ? 'pending' : 'approved',
        }]
      },
      approval_policies: [],
      workspace_integrations: [],
      connections: [],
      input_partials: [],
    })
    await runtime.cache.set('mcp-approval-continuation:apr_code_wait_resume', JSON.stringify({
      version: 1,
      kind: 'mcp_code',
      orgId: mockCodeServer.orgId,
      mcpServerId: mockCodeServer.id,
      code: 'return { resumed: true }',
      timeoutMs: 5_000,
      createdAt: new Date().toISOString(),
    }), 3600)

    const result = await handleCodeModeToolCall(
      runtime.db,
      runtime,
      { ...mockCodeServer, settings: { codeMode: { approvalWaitSeconds: 1 } } },
      'weavz_execute',
      { approvalId: 'apr_code_wait_resume' },
      5_000
    )

    expect(approvalReads).toBeGreaterThanOrEqual(2)
    expect(result.isError).toBe(false)
    expect((result as any).__weavzExecutionStatus).toBe('executed')
    expect(result.content[0].text).toContain('"resumed": true')
  })

  it('resumes promptly from the database when approval changes after the wait starts without a cache signal', async () => {
    const runtime = createMockRuntime()
    let approved = false
    const pendingApproval = {
      id: 'apr_code_wait_db_fast',
      orgId: mockCodeServer.orgId,
      workspaceId: mockCodeServer.workspaceId,
      mcpServerId: mockCodeServer.id,
      status: 'pending',
      policyId: null,
      approvalAccessMode: 'dashboard',
      approvalUrl: 'https://platform.weavz.io/approvals/apr_code_wait_db_fast',
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      createdAt: new Date(),
      updatedAt: new Date(),
    }
    runtime.db = createSequencedDb([], {
      mcp_server_tools: [],
      approval_requests: () => [{
        ...pendingApproval,
        status: approved ? 'approved' : 'pending',
      }],
      approval_policies: [],
      workspace_integrations: [],
      connections: [],
      input_partials: [],
    })
    await runtime.cache.set('mcp-approval-continuation:apr_code_wait_db_fast', JSON.stringify({
      version: 1,
      kind: 'mcp_code',
      orgId: mockCodeServer.orgId,
      mcpServerId: mockCodeServer.id,
      code: 'return { resumed: "db-fast" }',
      timeoutMs: 5_000,
      createdAt: new Date().toISOString(),
    }), 3600)

    setTimeout(() => {
      approved = true
    }, 20)

    const startedAt = Date.now()
    const result = await handleCodeModeToolCall(
      runtime.db,
      runtime,
      { ...mockCodeServer, settings: { codeMode: { approvalWaitSeconds: 1 } } },
      'weavz_execute',
      { approvalId: 'apr_code_wait_db_fast' },
      5_000
    )
    const elapsedMs = Date.now() - startedAt

    expect(elapsedMs).toBeLessThan(950)
    expect(result.isError).toBe(false)
    expect((result as any).__weavzExecutionStatus).toBe('executed')
    expect(result.content[0].text).toContain('"resumed": "db-fast"')
  })

  it('wakes a pending approval wait from the status signal before the database poll interval', async () => {
    const runtime = createMockRuntime()
    let approved = false
    const pendingApproval = {
      id: 'apr_code_wait_signal',
      orgId: mockCodeServer.orgId,
      workspaceId: mockCodeServer.workspaceId,
      mcpServerId: mockCodeServer.id,
      status: 'pending',
      policyId: null,
      approvalAccessMode: 'dashboard',
      approvalUrl: 'https://platform.weavz.io/approvals/apr_code_wait_signal',
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      createdAt: new Date(),
      updatedAt: new Date(),
    }
    runtime.db = createSequencedDb([], {
      mcp_server_tools: [],
      approval_requests: () => [{
        ...pendingApproval,
        status: approved ? 'approved' : 'pending',
      }],
      approval_policies: [],
      workspace_integrations: [],
      connections: [],
      input_partials: [],
    })
    await runtime.cache.set('mcp-approval-continuation:apr_code_wait_signal', JSON.stringify({
      version: 1,
      kind: 'mcp_code',
      orgId: mockCodeServer.orgId,
      mcpServerId: mockCodeServer.id,
      code: 'return { resumed: "signal" }',
      timeoutMs: 5_000,
      createdAt: new Date().toISOString(),
    }), 3600)

    setTimeout(() => {
      approved = true
      void signalApprovalStatusChange(runtime, { id: 'apr_code_wait_signal', status: 'approved' })
    }, 20)

    const result = await handleCodeModeToolCall(
      runtime.db,
      runtime,
      { ...mockCodeServer, settings: { codeMode: { approvalWaitSeconds: 1 } } },
      'weavz_execute',
      { approvalId: 'apr_code_wait_signal' },
      5_000
    )

    expect(result.isError).toBe(false)
    expect((result as any).__weavzExecutionStatus).toBe('executed')
    expect(result.content[0].text).toContain('"resumed": "signal"')
  })

  it('fetches an approved Code Mode result through weavz_execute approvalId and bypasses only approved policy gates', async () => {
    registerCodePartialsTestIntegration()
    const runtime = createMockRuntime()
    const approvedPolicyId = '550e8400-e29b-41d4-a716-446655440303'
    runtime.db = createSequencedDb([], {
      mcp_server_tools: [codePartialsTool],
      approval_requests: [{
        id: 'apr_code_resume',
        orgId: mockCodeServer.orgId,
        workspaceId: mockCodeServer.workspaceId,
        mcpServerId: mockCodeServer.id,
        status: 'approved',
        policyId: approvedPolicyId,
        inputPreview: {
          type: 'mcp_code_batch_run',
          codeRunId: 'crun_resume_test',
          approvalRequiredTools: [{
            integrationName: 'code-partials-test',
            integrationAlias: 'code-partials-test',
            actionName: 'echo',
            namespace: 'weavz.code_partials_test.echo',
            matched: true,
            approvalPolicyId: approvedPolicyId,
          }],
          triggeredAction: {
            integrationName: 'code-partials-test',
            integrationAlias: 'code-partials-test',
            actionName: 'echo',
          },
        },
        approvalUrl: 'https://platform.weavz.io/approvals/apr_code_resume',
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
        createdAt: new Date(),
        updatedAt: new Date(),
      }],
      connections: [],
      input_partials: [codePartial],
      approval_receipts: [],
      workspace_integrations: [],
      approval_policies: [{
        id: approvedPolicyId,
        orgId: mockCodeServer.orgId,
        workspaceId: mockCodeServer.workspaceId,
        name: 'Review inner code action',
        enabled: true,
        priority: 100,
        sources: ['mcp_code'],
        mcpServerIds: [],
        workspaceIntegrationIds: [],
        integrationAliases: [],
        integrationNames: ['code-partials-test'],
        actionNames: ['echo'],
        connectionStrategies: [],
        endUserMode: 'any',
        decision: 'require_approval',
        riskMode: 'always',
        rules: {},
        approvers: [{ type: 'org_role', roles: ['admin'] }],
        timeoutSeconds: 3600,
        defaultOnTimeout: 'reject',
        reuseWindowSeconds: null,
        metadata: null,
        createdBy: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      }],
    })
    await runtime.cache.set('mcp-approval-continuation:apr_code_resume', JSON.stringify({
      version: 1,
      kind: 'mcp_code',
      orgId: mockCodeServer.orgId,
      mcpServerId: mockCodeServer.id,
      code: 'return await weavz.code_partials_test.echo({ method: "POST", enforced: "runtime", runtimeOnly: "approved" })',
      timeoutMs: 5_000,
      createdAt: new Date().toISOString(),
    }), 3600)

    try {
      const result = await handleCodeModeToolCall(
        runtime.db,
        runtime,
        mockCodeServer,
        'weavz_execute',
        { approvalId: 'apr_code_resume' },
        5_000
      )

      expect(result.isError).toBe(false)
      expect(result.content[0].text).toContain('"runtimeOnly": "approved"')
      expect(result.content[0].text).not.toContain('approval_required')
      expect((result as any).__weavzExecutionStatus).toBe('executed')
    } finally {
      clearIntegrationCache()
    }
  })

  it('does not return cached approval results before continuation ownership is verified', async () => {
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([], {
      approval_requests: [{
        id: 'apr_wrong_server',
        orgId: mockCodeServer.orgId,
        workspaceId: mockCodeServer.workspaceId,
        mcpServerId: mockCodeServer.id,
        status: 'approved',
        policyId: null,
        approvalUrl: 'https://platform.weavz.io/approvals/apr_wrong_server',
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
        createdAt: new Date(),
        updatedAt: new Date(),
      }],
    })
    await runtime.cache.set('mcp-approval-continuation:apr_wrong_server', JSON.stringify({
      version: 1,
      kind: 'mcp_code',
      orgId: mockCodeServer.orgId,
      mcpServerId: '550e8400-e29b-41d4-a716-446655440999',
      code: 'return { leaked: true }',
      timeoutMs: 5_000,
      createdAt: new Date().toISOString(),
    }), 3600)
    await runtime.cache.set('mcp-approval-result:apr_wrong_server', JSON.stringify({
      content: [{ type: 'text', text: 'cached secret result' }],
      isError: false,
    }), 3600)

    const result = await handleCodeModeToolCall(
      runtime.db,
      runtime,
      mockCodeServer,
      'weavz_execute',
      { approvalId: 'apr_wrong_server' },
      5_000
    )

    expect(result.isError).toBe(true)
    expect(result.content[0].text).toContain('does not belong')
    expect(result.content[0].text).not.toContain('cached secret result')
  })

  it('rejects approved continuations when the MCP tool surface changed', async () => {
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([], {
      mcp_server_tools: [codePartialsTool],
      approval_requests: [{
        id: 'apr_surface_changed',
        orgId: mockCodeServer.orgId,
        workspaceId: mockCodeServer.workspaceId,
        mcpServerId: mockCodeServer.id,
        status: 'approved',
        policyId: null,
        approvalUrl: 'https://platform.weavz.io/approvals/apr_surface_changed',
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
        createdAt: new Date(),
        updatedAt: new Date(),
      }],
    })
    await runtime.cache.set('mcp-approval-continuation:apr_surface_changed', JSON.stringify({
      version: 1,
      kind: 'mcp_code',
      orgId: mockCodeServer.orgId,
      mcpServerId: mockCodeServer.id,
      code: 'return { shouldNotRun: true }',
      toolSurfaceHash: 'old-tool-surface',
      timeoutMs: 5_000,
      createdAt: new Date().toISOString(),
    }), 3600)

    const result = await handleCodeModeToolCall(
      runtime.db,
      runtime,
      mockCodeServer,
      'weavz_execute',
      { approvalId: 'apr_surface_changed' },
      5_000
    )

    expect(result.isError).toBe(true)
    const parsed = JSON.parse(result.content[0].text)
    expect(parsed.status).toBe('tool_surface_changed')
    expect(result.content[0].text).not.toContain('shouldNotRun')
  })

  it('applies partials to QuickJS CODE $options lookups', async () => {
    registerCodePartialsTestIntegration()
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([], {
      mcp_server_tools: [codePartialsTool],
      workspace_integrations: [],
      approval_policies: [],
      connections: [],
      input_partials: [codePartial],
    })

    try {
      const result = await handleCodeModeToolCall(
        runtime.db,
        runtime,
        mockCodeServer,
        'weavz_execute',
        {
          code: 'return await weavz.$options("code-partials-test", "echo", "choice", { enforced: "runtime", runtimeOnly: "ok" })',
        },
        5_000
      )

      expect(result.isError).toBe(false)
      expect(result.content[0].text).toContain('"label": "yes:ok"')
      expect(result.content[0].text).toContain('"value": "partial"')
    } finally {
      clearIntegrationCache()
    }
  })

  it('exposes a metadata-backed $schema probe without action execution', async () => {
    registerCodePartialsTestIntegration()
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([], {
      mcp_server_tools: [codePartialsTool],
      workspace_integrations: [],
      approval_policies: [],
      connections: [],
      input_partials: [codePartial],
    })

    try {
      const result = await handleCodeModeToolCall(
        runtime.db,
        runtime,
        mockCodeServer,
        'weavz_execute',
        {
          code: `const schema = await weavz.$schema("code-partials-test", "echo")
          return {
            hiddenKeys: schema.hiddenKeys,
            enforcedKeys: schema.enforcedKeys,
            required: schema.inputSchema.required,
            propertyKeys: Object.keys(schema.inputSchema.properties),
            instructions: schema.instructions
          }`,
        },
        5_000
      )

      expect(result.isError).toBe(false)
      expect(result.content[0].text).toContain('"hiddenKeys"')
      expect(result.content[0].text).toContain('"method"')
      expect(result.content[0].text).toContain('"enforced"')
      expect(result.content[0].text).toContain('"fromPartial"')
      expect(result.content[0].text).toContain('"propertyKeys"')
      expect(result.content[0].text).toContain('"runtimeOnly"')
      expect(result.content[0].text).toContain('"choice"')
      expect(result.content[0].text).toContain('weavz.$validate')
      expect(result.content[0].text).not.toContain('## Actions Executed')
    } finally {
      clearIntegrationCache()
    }
  })

  it('resolves dynamic $schema metadata and validates merged input without executing the action', async () => {
    registerCodeSchemaProbeIntegration()
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([], {
      mcp_server_tools: [{
        ...codePartialsTool,
        id: '550e8400-e29b-41d4-a716-446655440231',
        integrationName: 'code-schema-probe-test',
        integrationAlias: 'schema-probe',
        actionName: 'inspect',
        inputDefaults: null,
        partialIds: null,
      }],
      workspace_integrations: [],
      approval_policies: [],
      connections: [],
      input_partials: [],
    })

    try {
      const result = await handleCodeModeToolCall(
        runtime.db,
        runtime,
        mockCodeServer,
        'weavz_execute',
        {
          code: `const schema = await weavz.$schema("schema_probe", "inspect", { mode: "advanced" })
          const validation = await weavz.$validate("schema-probe", "inspect", {
            mode: "advanced",
            payload: { ok: true },
            fields: { schema: { type: "object" } }
          })
          const invalid = await weavz.$validate("schema-probe", "inspect", {
            mode: "advanced",
            payload: { ok: true },
            fields: {}
          })
          return {
            required: schema.inputSchema.required,
            modeRequired: schema.inputSchema.properties.mode.required,
            payloadType: schema.inputSchema.properties.payload.type,
            dynamicResolved: schema.inputSchema.properties.fields.dynamic.resolved,
            dynamicKeys: Object.keys(schema.inputSchema.properties.fields.properties || {}),
            valid: validation.valid,
            invalidValid: invalid.valid,
            invalidSchemaIssues: invalid.schemaIssues,
            invalidError: invalid.error,
            checkedInputKeys: validation.checkedInputKeys
          }`,
        },
        5_000
      )

      expect(result.isError).toBe(false)
      expect(result.content[0].text).toContain('"payload"')
      expect(result.content[0].text).toContain('"fields"')
      expect(result.content[0].text).toContain('"modeRequired": false')
      expect(result.content[0].text).toContain('"object"')
      expect(result.content[0].text).toContain('"array"')
      expect(result.content[0].text).toContain('"dynamicResolved": true')
      expect(result.content[0].text).toContain('"schema"')
      expect(result.content[0].text).toContain('"valid": true')
      expect(result.content[0].text).toContain('"invalidValid": false')
      expect(result.content[0].text).toContain('"path": "fields.schema"')
      expect(result.content[0].text).toContain('missing required nested key')
      expect(result.content[0].text).not.toContain('## Actions Executed')
    } finally {
      clearIntegrationCache()
    }
  })

  it('validates inline file objects in nested Code Mode file fields', async () => {
    registerCodeFileProbeIntegration()
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([], {
      mcp_server_tools: [{
        ...codePartialsTool,
        id: '550e8400-e29b-41d4-a716-446655440232',
        integrationName: 'code-file-probe-test',
        integrationAlias: 'file-probe',
        actionName: 'send',
        inputDefaults: null,
        partialIds: null,
      }],
      workspace_integrations: [],
      approval_policies: [],
      connections: [],
      input_partials: [],
    })

    try {
      const result = await handleCodeModeToolCall(
        runtime.db,
        runtime,
        mockCodeServer,
        'weavz_execute',
        {
          code: `const schema = await weavz.$schema("file-probe", "send")
          const validObject = await weavz.$validate("file-probe", "send", {
            attachments: [{ file: { base64: "aGVsbG8=", filename: "hello.txt", mimeType: "text/plain" } }]
          })
          const validString = await weavz.$validate("file-probe", "send", {
            attachments: [{ file: "data:text/plain;base64,aGVsbG8=", filename: "hello.txt" }]
          })
          const invalidObject = await weavz.$validate("file-probe", "send", {
            attachments: [{ file: { filename: "missing-content.txt" } }]
          })
          return {
            fileType: schema.inputSchema.properties.attachments.items.properties.file.type,
            fileKeys: Object.keys(schema.inputSchema.properties.attachments.items.properties.file.properties),
            validObject: validObject.valid,
            validString: validString.valid,
            invalidObject: invalidObject.valid,
            invalidIssues: invalidObject.schemaIssues,
            invalidError: invalidObject.error
          }`,
        },
        5_000
      )

      expect(result.isError).toBe(false)
      expect(result.content[0].text).toContain('"string"')
      expect(result.content[0].text).toContain('"object"')
      expect(result.content[0].text).toContain('"base64"')
      expect(result.content[0].text).toContain('"url"')
      expect(result.content[0].text).toContain('"validObject": true')
      expect(result.content[0].text).toContain('"validString": true')
      expect(result.content[0].text).toContain('"invalidObject": false')
      expect(result.content[0].text).toContain('"missingOneOf"')
      expect(result.content[0].text).toContain('attachments[0].file')
      expect(result.content[0].text).not.toContain('## Actions Executed')
    } finally {
      clearIntegrationCache()
    }
  })

  it('reads saved inputs only for the requested alias and action', async () => {
    registerCodePartialsTestIntegration()
    const runtime = createMockRuntime()
    const unrelated = Array.from({ length: 176 }, (_, index) => ({
      ...codePartialsTool,
      id: `unrelated-${index}`,
      integrationAlias: index % 2 ? 'other_app' : codePartialsTool.integrationAlias,
      actionName: `unused_${index}`,
      partialIds: ['unrelated-partial'],
    }))
    runtime.db = createSequencedDb([
      [...unrelated, codePartialsTool],
      [codePartial],
    ])
    const select = vi.spyOn(runtime.db, 'select')
    try {
      const result = await handleCodeModeToolCall(runtime.db, runtime, mockCodeServer,
        'weavz_read_api', { alias: 'code-partials-test', action: 'echo' }, 5_000)
      expect(result.isError).toBeUndefined()
      expect(result.content[0].text).toContain('function echo')
      expect(result.content[0].text).not.toContain('fromPartial:')
      expect(result.content[0].text).not.toContain('unused_')
      // One catalog read and one explicitly attached Saved inputs read.
      expect(select).toHaveBeenCalledTimes(2)
    } finally {
      clearIntegrationCache()
    }
  })

  it('omits input defaults and partial-covered fields from CODE read_api declarations', async () => {
    registerCodePartialsTestIntegration()
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([
      [codePartialsTool],
      [codePartial],
    ])

    try {
      const result = await handleCodeModeToolCall(
        runtime.db,
        runtime,
        mockCodeServer,
        'weavz_read_api',
        { alias: 'code-partials-test' },
        5_000,
      )

      expect(result.isError).toBeUndefined()
      expect(result.content[0].text).not.toContain('method:')
      expect(result.content[0].text).not.toContain('enforced:')
      expect(result.content[0].text).not.toContain('fromPartial:')
      expect(result.content[0].text).toContain('runtimeOnly?: string')
      expect(result.content[0].text).toContain('choice?: string')
    } finally {
      clearIntegrationCache()
    }
  })

  it('rejects CODE aliases that collide after JavaScript namespace normalization', async () => {
    const runtime = createMockRuntime()
    runtime.db = createSequencedDb([
      [
        { ...codePartialsTool, id: 'tool-a', integrationAlias: 'foo-bar' },
        { ...codePartialsTool, id: 'tool-b', integrationAlias: 'foo_bar' },
      ],
    ])

    await expect(handleCodeModeToolCall(
      runtime.db,
      runtime,
      mockCodeServer,
      'weavz_execute',
      { code: 'return 1' },
      5_000
    )).rejects.toThrow('MCP CODE alias collision')
  })
})
