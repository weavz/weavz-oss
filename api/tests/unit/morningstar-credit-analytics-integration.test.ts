import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  clearIntegrationCache,
  getIntegrationAction,
  getIntegrationMetadata,
  getIntegrationTrigger,
  registerEmbeddedIntegrations,
} from '@weavz/core/integrations'
import { morningstarCreditAnalytics } from '../../../packages/core/src/integrations/morningstar-credit-analytics'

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

describe('Morningstar Credit Analytics embedded integration', () => {
  beforeAll(() => {
    registerEmbeddedIntegrations({ 'morningstar-credit-analytics': morningstarCreditAnalytics })
  })

  afterEach(() => {
    clearIntegrationCache()
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
    registerEmbeddedIntegrations({ 'morningstar-credit-analytics': morningstarCreditAnalytics })
  })

  it('registers source-gated MCP utility actions and a generic polling trigger', async () => {
    const metadata = await getIntegrationMetadata('morningstar-credit-analytics')

    expect(metadata).not.toBeNull()
    expect(metadata!.displayName).toBe('Morningstar Credit Analytics')
    expect(metadata!.auth?.type).toBe('CUSTOM_AUTH')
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

  it('returns setup info without inventing proprietary credit analytics tool schemas', async () => {
    const action = await getIntegrationAction('morningstar-credit-analytics', 'get_mcp_setup_info')
    const result = await action!.run({ propsValue: {} })

    expect(result).toMatchObject({
      mcpUrlRequired: true,
      generalMorningstarMcpUrl: 'https://mcp.morningstar.com/mcp',
      posture: 'licensed_read_only',
      sourceNote: expect.stringContaining('has not published public MCA MCP tool schemas'),
    })
    expect((result as { publicCapabilities: unknown[] }).publicCapabilities).toContain('CMBS loan performance')
    expect((result as { rejectedAssumptions: unknown[] }).rejectedAssumptions).toContain('No public dedicated MCA MCP endpoint URL was found.')
  })

  it('fetches OAuth metadata from a Morningstar MCP host', async () => {
    const requests: string[] = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      requests.push(String(input))
      if (String(input).endsWith('oauth-protected-resource')) {
        return jsonResponse({ resource: 'https://mcp.morningstar.test/', bearer_methods_supported: ['header'] })
      }
      return jsonResponse({ issuer: 'https://mcp.morningstar.test/', grant_types_supported: ['authorization_code'] })
    }) as typeof fetch

    const action = await getIntegrationAction('morningstar-credit-analytics', 'get_oauth_metadata')
    const result = await action!.run({
      propsValue: { mcpUrl: 'https://mcp.morningstar.test/mcp' },
    })

    expect(result).toEqual({
      protectedResource: { resource: 'https://mcp.morningstar.test/', bearer_methods_supported: ['header'] },
      authorizationServer: { issuer: 'https://mcp.morningstar.test/', grant_types_supported: ['authorization_code'] },
    })
    expect(requests).toEqual([
      'https://mcp.morningstar.test/.well-known/oauth-protected-resource',
      'https://mcp.morningstar.test/.well-known/oauth-authorization-server',
    ])
  })

  it('lists MCP tools with bearer auth and the configured MCP URL', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return jsonResponse({ result: { tools: [{ name: 'search_cmbs_deals', description: 'Search CMBS deals' }] } })
    }) as typeof fetch

    const action = await getIntegrationAction('morningstar-credit-analytics', 'list_mcp_tools')
    const result = await action!.run({
      auth: { accessToken: 'mca-token', mcpUrl: 'https://mca.morningstar.test/mcp' },
      propsValue: {},
    })

    expect(result).toEqual({ tools: [{ name: 'search_cmbs_deals', description: 'Search CMBS deals' }] })
    expect(requestUrl).toBe('https://mca.morningstar.test/mcp')
    expect((requestInit?.headers as Record<string, string>).Authorization).toBe('Bearer mca-token')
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
          content: [{ type: 'text', text: JSON.stringify({ deals: [{ dealId: 'deal_1', status: 'watchlist' }] }) }],
        },
      })
    }) as typeof fetch

    const action = await getIntegrationAction('morningstar-credit-analytics', 'call_mcp_tool')
    const result = await action!.run({
      auth: { accessToken: 'mca-token', mcpUrl: 'https://mca.morningstar.test/mcp' },
      propsValue: { toolName: 'search_cmbs_deals', arguments: { query: 'watchlist' } },
    })

    expect(result).toEqual({ deals: [{ dealId: 'deal_1', status: 'watchlist' }] })
    expect(JSON.parse(String(requestInit?.body))).toEqual({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'search_cmbs_deals',
        arguments: { query: 'watchlist' },
      },
    })
  })

  it('searches token-visible MCP tools', async () => {
    globalThis.fetch = vi.fn(async () => jsonResponse({ result: { tools: [
      { name: 'search_cmbs_deals', title: 'Search CMBS Deals', description: 'Search deal analytics' },
      { name: 'get_tranche', title: 'Get Tranche', description: 'Retrieve tranche analytics' },
    ] } })) as typeof fetch

    const action = await getIntegrationAction('morningstar-credit-analytics', 'search_mcp_tools')
    await expect(action!.run({
      auth: { accessToken: 'mca-token', mcpUrl: 'https://mca.morningstar.test/mcp' },
      propsValue: { query: 'cmbs' },
    })).resolves.toEqual({
      tools: [{ name: 'search_cmbs_deals', title: 'Search CMBS Deals', description: 'Search deal analytics' }],
    })
  })

  it('polls generic MCP tool results only after the initial baseline', async () => {
    const responses = [
      { result: { content: [{ type: 'text', text: JSON.stringify({ deals: [{ dealId: 'deal_1', asOfDate: '2026-06-08', status: 'performing' }] }) }] } },
      { result: { content: [{ type: 'text', text: JSON.stringify({ deals: [
        { dealId: 'deal_1', asOfDate: '2026-06-09', status: 'watchlist' },
        { dealId: 'deal_2', asOfDate: '2026-06-09', status: 'performing' },
      ] }) }] } },
    ]
    globalThis.fetch = vi.fn(async () => jsonResponse(responses.shift() ?? responses[0])) as typeof fetch
    const { store, contextStore } = storeContext()

    const trigger = await getIntegrationTrigger('morningstar-credit-analytics', 'mcp_tool_result_changed')
    const context = {
      auth: { accessToken: 'mca-token', mcpUrl: 'https://mca.morningstar.test/mcp' },
      propsValue: { toolName: 'search_cmbs_deals', arguments: { query: 'all' } },
      store: contextStore,
    }

    await expect(trigger!.run(context)).resolves.toEqual([])
    const changed = await trigger!.run(context)

    expect(changed).toHaveLength(2)
    expect(changed[0]).toMatchObject({
      dealId: 'deal_1',
      status: 'watchlist',
      _change_type: 'updated',
      _dedupe_key: 'morningstar-credit-analytics:mcpToolResultState:search_cmbs_deals:deal_1:2026-06-09:watchlist',
    })
    expect(changed[1]).toMatchObject({
      dealId: 'deal_2',
      _change_type: 'created',
    })
    expect(store.get('mcpToolResultState:search_cmbs_deals')).toEqual({
      deal_1: '2026-06-09:watchlist',
      deal_2: '2026-06-09:performing',
    })
  })
})
