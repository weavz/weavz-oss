import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  clearIntegrationCache,
  getIntegrationAction,
  getIntegrationMetadata,
  getIntegrationTrigger,
  registerEmbeddedIntegrations,
} from '@weavz/core/integrations'
import { alma } from '../../../packages/core/src/integrations/alma'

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

describe('Alma embedded integration', () => {
  beforeAll(() => {
    registerEmbeddedIntegrations({ alma })
  })

  afterEach(() => {
    clearIntegrationCache()
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
    registerEmbeddedIntegrations({ alma })
  })

  it('registers source-gated MCP utility actions and a generic polling trigger', async () => {
    const metadata = await getIntegrationMetadata('alma')

    expect(metadata).not.toBeNull()
    expect(metadata!.displayName).toBe('Alma')
    expect(Object.keys(metadata!.actions)).toEqual([
      'get_mcp_setup_info',
      'get_oauth_metadata',
      'initialize_mcp_session',
      'list_mcp_tools',
      'search_mcp_tools',
      'call_mcp_tool',
      'custom_mcp_request',
    ])
    expect(Object.keys(metadata!.triggers)).toEqual(['mcp_tool_result_changed'])
  })

  it('returns public MCP setup info without inventing private tool schemas', async () => {
    const action = await getIntegrationAction('alma', 'get_mcp_setup_info')
    const result = await action!.run({ propsValue: {} })

    expect(result).toMatchObject({
      mcpUrl: 'https://mcp.alma.food',
      scope: 'alma:read',
      posture: 'read_only',
      sourceNote: expect.stringContaining('does not publish public MCP tool schemas'),
    })
    expect((result as { capabilities: unknown[] }).capabilities).toHaveLength(5)
  })

  it('fetches OAuth protected-resource and authorization-server metadata', async () => {
    const requests: string[] = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      requests.push(String(input))
      if (String(input).endsWith('oauth-protected-resource')) {
        return jsonResponse({ resource: 'https://mcp.alma.food/', bearer_methods_supported: ['header'] })
      }
      return jsonResponse({ issuer: 'https://mcp.alma.food/', scopes_supported: ['alma:read'] })
    }) as typeof fetch

    const action = await getIntegrationAction('alma', 'get_oauth_metadata')
    const result = await action!.run({
      propsValue: { metadataBaseUrl: 'https://mcp.alma.test' },
    })

    expect(result).toEqual({
      protectedResource: { resource: 'https://mcp.alma.food/', bearer_methods_supported: ['header'] },
      authorizationServer: { issuer: 'https://mcp.alma.food/', scopes_supported: ['alma:read'] },
    })
    expect(requests).toEqual([
      'https://mcp.alma.test/.well-known/oauth-protected-resource',
      'https://mcp.alma.test/.well-known/oauth-authorization-server',
    ])
  })

  it('lists Alma MCP tools with bearer auth and root MCP URL', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return jsonResponse({ result: { tools: [{ name: 'get_meals', description: 'Read meal data' }] } })
    }) as typeof fetch

    const action = await getIntegrationAction('alma', 'list_mcp_tools')
    const result = await action!.run({
      auth: { accessToken: 'alma-token', mcpUrl: 'https://mcp.alma.test' },
      propsValue: {},
    })

    expect(result).toEqual({ tools: [{ name: 'get_meals', description: 'Read meal data' }] })
    expect(requestUrl).toBe('https://mcp.alma.test')
    expect((requestInit?.headers as Record<string, string>).Authorization).toBe('Bearer alma-token')
    expect(JSON.parse(String(requestInit?.body))).toEqual({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/list',
      params: {},
    })
  })

  it('calls token-visible tools and unwraps SSE text payloads', async () => {
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      requestInit = init
      return sseResponse({
        jsonrpc: '2.0',
        id: 1,
        result: {
          content: [{ type: 'text', text: JSON.stringify({ meals: [{ meal_id: 'meal_1', calories: 640 }] }) }],
        },
      })
    }) as typeof fetch

    const action = await getIntegrationAction('alma', 'call_mcp_tool')
    const result = await action!.run({
      auth: 'alma-token',
      propsValue: { toolName: 'get_meals', arguments: { start_date: '2026-06-01' } },
    })

    expect(result).toEqual({ meals: [{ meal_id: 'meal_1', calories: 640 }] })
    expect(JSON.parse(String(requestInit?.body))).toEqual({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'get_meals',
        arguments: { start_date: '2026-06-01' },
      },
    })
  })

  it('searches token-visible MCP tools', async () => {
    globalThis.fetch = vi.fn(async () => jsonResponse({ result: { tools: [
      { name: 'get_meals', title: 'Get Meals', description: 'Read meal data' },
      { name: 'get_weight_history', title: 'Weight History', description: 'Read weight trend' },
    ] } })) as typeof fetch

    const action = await getIntegrationAction('alma', 'search_mcp_tools')
    await expect(action!.run({
      auth: 'alma-token',
      propsValue: { query: 'meal' },
    })).resolves.toEqual({
      tools: [{ name: 'get_meals', title: 'Get Meals', description: 'Read meal data' }],
    })
  })

  it('polls generic tool results only after the initial baseline', async () => {
    const responses = [
      { result: { content: [{ type: 'text', text: JSON.stringify({ meals: [{ meal_id: 'meal_1', date: '2026-06-08', calories: 640 }] }) }] } },
      { result: { content: [{ type: 'text', text: JSON.stringify({ meals: [
        { meal_id: 'meal_1', date: '2026-06-08', calories: 700 },
        { meal_id: 'meal_2', date: '2026-06-09', calories: 520 },
      ] }) }] } },
    ]
    globalThis.fetch = vi.fn(async () => jsonResponse(responses.shift() ?? responses[0])) as typeof fetch
    const { store, contextStore } = storeContext()

    const trigger = await getIntegrationTrigger('alma', 'mcp_tool_result_changed')
    await expect(trigger!.run({
      auth: 'alma-token',
      propsValue: { toolName: 'get_meals', arguments: { start_date: '2026-06-08' } },
      store: contextStore,
    })).resolves.toEqual([])

    const changed = await trigger!.run({
      auth: 'alma-token',
      propsValue: { toolName: 'get_meals', arguments: { start_date: '2026-06-08' } },
      store: contextStore,
    })

    expect(changed).toHaveLength(2)
    expect(changed[0]).toMatchObject({
      meal_id: 'meal_1',
      calories: 700,
      _change_type: 'updated',
      _dedupe_key: 'alma:mcpToolResultState:get_meals:meal_1:2026-06-08:700',
    })
    expect(changed[1]).toMatchObject({
      meal_id: 'meal_2',
      _change_type: 'created',
    })
    expect(store.get('mcpToolResultState:get_meals')).toEqual({
      meal_1: '2026-06-08:700',
      meal_2: '2026-06-09:520',
    })
  })
})
