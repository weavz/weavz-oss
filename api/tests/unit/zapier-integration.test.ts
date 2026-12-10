import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  clearIntegrationCache,
  getIntegrationAction,
  getIntegrationMetadata,
  getIntegrationTrigger,
  registerEmbeddedIntegrations,
} from '@weavz/core/integrations'
import { zapier } from '../../../packages/core/src/integrations/zapier'

const originalFetch = globalThis.fetch

function jsonResponse(data: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(data), {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init.headers as Record<string, string> | undefined) },
  })
}

function sseResponse(data: unknown) {
  return new Response(`event: message\ndata: ${JSON.stringify(data)}\n\n`, {
    headers: { 'Content-Type': 'text/event-stream' },
  })
}

function storeContext() {
  const store = new Map<string, unknown>()
  return {
    store,
    contextStore: {
      get: async (key: string) => store.get(key),
      put: async (key: string, value: unknown) => { store.set(key, value) },
      delete: async (key: string) => { store.delete(key) },
    },
  }
}

describe('Zapier embedded integration', () => {
  beforeAll(() => {
    registerEmbeddedIntegrations({ zapier })
  })

  afterEach(() => {
    clearIntegrationCache()
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
    registerEmbeddedIntegrations({ zapier })
  })

  it('registers Workflow API, MCP, and webhook receiver coverage', async () => {
    const metadata = await getIntegrationMetadata('zapier')

    expect(metadata).not.toBeNull()
    expect(metadata!.displayName).toBe('Zapier')
    expect(Object.keys(metadata!.actions)).toEqual([
      'list_apps',
      'list_actions',
      'list_authentications',
      'get_input_fields',
      'get_output_fields',
      'get_choices',
      'test_action',
      'create_action_run',
      'retrieve_action_run',
      'custom_api_call',
      'initialize_mcp_session',
      'list_mcp_tools',
      'search_mcp_tools',
      'call_mcp_tool',
      'execute_configured_action',
      'custom_mcp_request',
    ])
    expect(Object.keys(metadata!.triggers)).toEqual([
      'zapier_webhook_received',
      'mcp_callback_received',
    ])
  })

  it('lists Workflow API apps with bearer auth and query pagination', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return jsonResponse({ data: [{ id: 'app-1', title: 'Slack' }], meta: { limit: 5, offset: 10 } })
    }) as typeof fetch

    const action = await getIntegrationAction('zapier', 'list_apps')
    const result = await action!.run({
      auth: {
        accessToken: 'zap-access-token',
        apiBaseUrl: 'https://api.zapier.test/v2',
      },
      propsValue: {
        query: 'slack',
        limit: 5,
        offset: 10,
      },
    })

    expect(result).toEqual({ data: [{ id: 'app-1', title: 'Slack' }], meta: { limit: 5, offset: 10 } })
    expect(requestUrl).toBe('https://api.zapier.test/v2/apps?query=slack&limit=5&offset=10')
    expect(requestInit?.method).toBe('GET')
    expect((requestInit?.headers as Record<string, string>).Authorization).toBe('Bearer zap-access-token')
  })

  it('lists actions and authentications using official Workflow API parameters', async () => {
    const calls: string[] = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      calls.push(String(input))
      return jsonResponse({ data: [] })
    }) as typeof fetch

    const listActions = await getIntegrationAction('zapier', 'list_actions')
    await listActions!.run({
      auth: { accessToken: 'zap-access-token' },
      propsValue: { appId: '83b47c0e-adda-44da-a45d-42565fe521ef', actionType: 'WRITE' },
    })

    const listAuthentications = await getIntegrationAction('zapier', 'list_authentications')
    await listAuthentications!.run({
      auth: { accessToken: 'zap-access-token' },
      propsValue: { appId: '83b47c0e-adda-44da-a45d-42565fe521ef', limit: 20, offset: 40 },
    })

    expect(calls).toEqual([
      'https://api.zapier.com/v2/actions?app=83b47c0e-adda-44da-a45d-42565fe521ef&action_type=WRITE',
      'https://api.zapier.com/v2/authentications?app=83b47c0e-adda-44da-a45d-42565fe521ef&limit=20&offset=40',
    ])
  })

  it('resolves input fields, choices, output fields, and tests actions with shared payload shape', async () => {
    const requests: Array<{ url: string; body: unknown }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ url: String(input), body: JSON.parse(String(init?.body)) })
      return jsonResponse({ data: [{ id: 'field-1' }] })
    }) as typeof fetch

    for (const [actionName, props] of [
      ['get_input_fields', { actionId: 'core:input', authenticationId: 'auth-1', inputs: { spreadsheet: 'Sheet1' } }],
      ['get_choices', { actionId: 'core:choice', inputId: 'spreadsheet', authenticationId: 'auth-1', inputs: { spreadsheet: 'Sheet1' }, page: '2' }],
      ['get_output_fields', { actionId: 'core:output', authenticationId: 'auth-1', inputs: { email: 'ada@example.com' } }],
      ['test_action', { actionId: 'core:test', authenticationId: 'auth-1', inputs: { email: 'ada@example.com' }, limit: 10, offset: 0 }],
    ] as const) {
      const action = await getIntegrationAction('zapier', actionName)
      await action!.run({ auth: { accessToken: 'zap-access-token' }, propsValue: props })
    }

    expect(requests).toEqual([
      {
        url: 'https://api.zapier.com/v2/actions/core%3Ainput/inputs',
        body: { data: { authentication: 'auth-1', inputs: { spreadsheet: 'Sheet1' } } },
      },
      {
        url: 'https://api.zapier.com/v2/actions/core%3Achoice/inputs/spreadsheet/choices?page=2',
        body: { data: { authentication: 'auth-1', inputs: { spreadsheet: 'Sheet1' } } },
      },
      {
        url: 'https://api.zapier.com/v2/actions/core%3Aoutput/outputs',
        body: { data: { authentication: 'auth-1', inputs: { email: 'ada@example.com' } } },
      },
      {
        url: 'https://api.zapier.com/v2/actions/core%3Atest/test',
        body: { data: { authentication: 'auth-1', inputs: { email: 'ada@example.com' }, limit: 10, offset: 0 } },
      },
    ])
  })

  it('creates and retrieves Workflow API action runs', async () => {
    const requests: Array<{ url: string; method?: string; body?: unknown }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({
        url: String(input),
        method: init?.method,
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      })
      return jsonResponse({ data: { type: 'run', id: 'arun_1', status: 'success' } })
    }) as typeof fetch

    const createRun = await getIntegrationAction('zapier', 'create_action_run')
    await createRun!.run({
      auth: { accessToken: 'zap-access-token' },
      propsValue: {
        actionId: 'core:send-email',
        authenticationId: 'auth-1',
        inputs: { email: 'ada@example.com' },
        callbackUrl: 'https://weavz.example.com/zapier/callback',
      },
    })

    const retrieveRun = await getIntegrationAction('zapier', 'retrieve_action_run')
    await retrieveRun!.run({
      auth: { accessToken: 'zap-access-token' },
      propsValue: { actionRunId: 'arun_1' },
    })

    expect(requests).toEqual([
      {
        url: 'https://api.zapier.com/v2/action-runs',
        method: 'POST',
        body: {
          data: {
            action: 'core:send-email',
            authentication: 'auth-1',
            inputs: { email: 'ada@example.com' },
            callback_url: 'https://weavz.example.com/zapier/callback',
          },
        },
      },
      {
        url: 'https://api.zapier.com/v2/action-runs/arun_1',
        method: 'GET',
        body: undefined,
      },
    ])
  })

  it('lists configured MCP tools with optional embedded bearer secret', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return jsonResponse({ result: { tools: [{ name: 'gmail_send_email', description: 'Send an email' }] } })
    }) as typeof fetch

    const action = await getIntegrationAction('zapier', 'list_mcp_tools')
    const result = await action!.run({
      auth: {
        mcpServerUrl: 'https://mcp.zapier.com/mcp/server-secret',
        bearerToken: 'embed-secret',
      },
      propsValue: {},
    })

    expect(result).toEqual({ tools: [{ name: 'gmail_send_email', description: 'Send an email' }] })
    expect(requestUrl).toBe('https://mcp.zapier.com/mcp/server-secret')
    expect((requestInit?.headers as Record<string, string>).Authorization).toBe('Bearer embed-secret')
    expect(JSON.parse(String(requestInit?.body))).toEqual({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/list',
      params: {},
    })
  })

  it('calls configured MCP tools and parses SSE text payloads', async () => {
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      requestInit = init
      return sseResponse({
        jsonrpc: '2.0',
        id: 1,
        result: {
          content: [{ type: 'text', text: JSON.stringify({ sent: true, messageId: 'msg-1' }) }],
        },
      })
    }) as typeof fetch

    const action = await getIntegrationAction('zapier', 'call_mcp_tool')
    const result = await action!.run({
      auth: { mcpServerUrl: 'https://mcp.zapier.com/mcp/server-secret' },
      propsValue: {
        toolName: 'gmail_send_email',
        arguments: { to: 'ada@example.com', subject: 'Hello' },
      },
    })

    expect(result).toEqual({ sent: true, messageId: 'msg-1' })
    expect((requestInit?.headers as Record<string, string>).Authorization).toBeUndefined()
    expect(JSON.parse(String(requestInit?.body))).toEqual({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'gmail_send_email',
        arguments: { to: 'ada@example.com', subject: 'Hello' },
      },
    })
  })

  it('filters configured MCP tools by name, title, and description', async () => {
    globalThis.fetch = vi.fn(async () => jsonResponse({
      result: {
        tools: [
          { name: 'gmail_send_email', title: 'Send Email', description: 'Send Gmail messages' },
          { name: 'slack_send_channel_message', title: 'Send Slack Message', description: 'Post in a channel' },
        ],
      },
    })) as typeof fetch

    const action = await getIntegrationAction('zapier', 'search_mcp_tools')
    const result = await action!.run({
      auth: { mcpServerUrl: 'https://mcp.zapier.com/mcp/server-secret' },
      propsValue: { query: 'slack' },
    })

    expect(result).toEqual({
      tools: [{ name: 'slack_send_channel_message', title: 'Send Slack Message', description: 'Post in a channel' }],
    })
  })

  it('initializes MCP sessions with client metadata', async () => {
    let body: unknown
    globalThis.fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      body = JSON.parse(String(init?.body))
      return jsonResponse({ result: { protocolVersion: '2024-11-05' } })
    }) as typeof fetch

    const action = await getIntegrationAction('zapier', 'initialize_mcp_session')
    await action!.run({
      auth: { mcpServerUrl: 'https://mcp.zapier.com/mcp/server-secret' },
      propsValue: { clientName: 'Weavz Test', clientVersion: '0.1.0' },
    })

    expect(body).toEqual({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: { name: 'Weavz Test', version: '0.1.0' },
      },
    })
  })

  it('receives Zapier webhooks with shared-secret verification and stable dedupe keys', async () => {
    const trigger = await getIntegrationTrigger('zapier', 'zapier_webhook_received')
    const result = await trigger!.run({
      propsValue: { secret: 'shared' },
      payload: {
        headers: { 'x-weavz-zapier-secret': 'shared' },
        body: { id: 'event-1', zap_id: 'zap-1', timestamp: '2026-06-08T10:00:00Z' },
      },
    })

    expect(result).toEqual([{
      id: 'event-1',
      zap_id: 'zap-1',
      timestamp: '2026-06-08T10:00:00Z',
      _dedupe_key: 'zapier-webhook:event-1:2026-06-08T10:00:00Z',
    }])

    await expect(trigger!.run({
      propsValue: { secret: 'shared' },
      payload: {
        headers: { 'x-weavz-zapier-secret': 'wrong' },
        body: { id: 'event-1' },
      },
    })).rejects.toThrow('Invalid Zapier webhook secret.')
  })

  it('stores and clears receiver URLs during trigger lifecycle', async () => {
    const { store, contextStore } = storeContext()
    const trigger = await getIntegrationTrigger('zapier', 'mcp_callback_received')

    await trigger!.onEnable!({ propsValue: {}, webhookUrl: 'https://weavz.example.com/zapier/callback', store: contextStore })
    expect(store.get('callbackUrl')).toBe('https://weavz.example.com/zapier/callback')
    await trigger!.onDisable!({ propsValue: {}, store: contextStore })
    expect(store.get('callbackUrl')).toBeUndefined()
  })
})
