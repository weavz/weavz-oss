import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  clearIntegrationCache,
  getIntegrationAction,
  getIntegrationMetadata,
  getIntegrationTrigger,
  registerEmbeddedIntegrations,
} from '@weavz/core/integrations'
import { quicknode } from '../../../packages/core/src/integrations/quicknode'

const originalFetch = globalThis.fetch

function jsonResponse(data: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(data), {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init.headers as Record<string, string> | undefined) },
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

async function quicknodeSignature(secret: string, nonce: string, timestamp: string, rawBody: string) {
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(`${nonce}${timestamp}${rawBody}`))
  return Array.from(new Uint8Array(signature)).map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

describe('QuickNode embedded integration', () => {
  beforeAll(() => {
    registerEmbeddedIntegrations({ quicknode })
  })

  afterEach(() => {
    clearIntegrationCache()
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
    registerEmbeddedIntegrations({ quicknode })
  })

  it('registers source-gated action and trigger coverage', async () => {
    const metadata = await getIntegrationMetadata('quicknode')

    expect(metadata).not.toBeNull()
    expect(metadata!.displayName).toBe('QuickNode')
    expect(Object.keys(metadata!.actions)).toEqual(expect.arrayContaining([
      'list_endpoints',
      'create_endpoint',
      'get_endpoint_metrics',
      'list_streams',
      'create_stream',
      'test_stream_filter',
      'list_webhooks',
      'create_webhook_from_template',
      'list_values',
      'create_list',
      'call_rpc_endpoint',
      'evm_get_balance',
      'solana_get_slot',
      'get_sql_schema',
      'execute_sql_query',
      'pin_ipfs_cid',
      'upload_ipfs_object',
      'custom_api_call',
    ]))
    expect(Object.keys(metadata!.triggers)).toEqual([
      'endpoint_changed',
      'stream_status_changed',
      'webhook_status_changed',
      'quicknode_webhook_event_received',
      'stream_event_received',
    ])
  })

  it('lists endpoints with x-api-key auth and pagination parameters', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return jsonResponse({ data: [{ id: 'endpoint-1', label: 'Base mainnet' }], pagination: { total: 1 } })
    }) as typeof fetch

    const action = await getIntegrationAction('quicknode', 'list_endpoints')
    const result = await action!.run({
      auth: { apiKey: 'qn-key', apiBaseUrl: 'https://api.quicknode.test' },
      propsValue: {
        limit: 10,
        offset: 20,
        search: 'base',
        queryParams: { statuses: 'active' },
      },
    })

    const url = new URL(requestUrl)
    expect(result).toEqual({ data: [{ id: 'endpoint-1', label: 'Base mainnet' }], pagination: { total: 1 } })
    expect(url.origin + url.pathname).toBe('https://api.quicknode.test/v0/endpoints')
    expect(url.searchParams.get('limit')).toBe('10')
    expect(url.searchParams.get('offset')).toBe('20')
    expect(url.searchParams.get('search')).toBe('base')
    expect(url.searchParams.get('statuses')).toBe('active')
    expect((requestInit?.headers as Record<string, string>)['x-api-key']).toBe('qn-key')
  })

  it('creates streams using the official JSON payload shape', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return jsonResponse({ id: 'stream-1', status: 'active' })
    }) as typeof fetch

    const action = await getIntegrationAction('quicknode', 'create_stream')
    await action!.run({
      auth: 'qn-key',
      propsValue: {
        body: {
          name: 'Blocks',
          network: 'ethereum-mainnet',
          dataset: 'block',
          destination: 'webhook',
          destination_attributes: { url: 'https://hooks.example.com/qn' },
        },
      },
    })

    expect(requestUrl).toBe('https://api.quicknode.com/streams/rest/v1/streams')
    expect(requestInit?.method).toBe('POST')
    expect(JSON.parse(String(requestInit?.body))).toMatchObject({
      name: 'Blocks',
      network: 'ethereum-mainnet',
      destination_attributes: { url: 'https://hooks.example.com/qn' },
    })
  })

  it('calls generic and helper blockchain RPC endpoints without account API auth', async () => {
    const requests: Array<{ url: string; body: unknown; headers: Record<string, string> }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({
        url: String(input),
        body: JSON.parse(String(init?.body)),
        headers: init?.headers as Record<string, string>,
      })
      return jsonResponse({ jsonrpc: '2.0', id: 'weavz', result: '0x1' })
    }) as typeof fetch

    const generic = await getIntegrationAction('quicknode', 'call_rpc_endpoint')
    const evmBalance = await getIntegrationAction('quicknode', 'evm_get_balance')
    await generic!.run({
      propsValue: {
        endpointUrl: 'https://node.quiknode.pro/token/',
        method: 'eth_blockNumber',
        params: [],
      },
    })
    await evmBalance!.run({
      propsValue: {
        endpointUrl: 'https://node.quiknode.pro/token/',
        address: '0x0000000000000000000000000000000000000000',
        block: 'latest',
      },
    })

    expect(requests[0].body).toEqual({ jsonrpc: '2.0', id: 'weavz', method: 'eth_blockNumber', params: [] })
    expect(requests[1].body).toEqual({
      jsonrpc: '2.0',
      id: 'weavz',
      method: 'eth_getBalance',
      params: ['0x0000000000000000000000000000000000000000', 'latest'],
    })
    expect(requests[0].headers['x-api-key']).toBeUndefined()
  })

  it('executes SQL Explorer queries and pins IPFS CIDs through REST APIs', async () => {
    const requests: Array<{ url: string; method?: string; body?: unknown; headers: Record<string, string> }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({
        url: String(input),
        method: init?.method,
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
        headers: init?.headers as Record<string, string>,
      })
      return jsonResponse({ ok: true })
    }) as typeof fetch

    const query = await getIntegrationAction('quicknode', 'execute_sql_query')
    const pin = await getIntegrationAction('quicknode', 'pin_ipfs_cid')
    await query!.run({
      auth: 'qn-key',
      propsValue: { clusterId: 'hyperliquid-core-mainnet', query: 'SELECT 1 LIMIT 1' },
    })
    await pin!.run({
      auth: 'qn-key',
      propsValue: { cid: 'bafy123', name: 'artifact', origins: ['/ip4/127.0.0.1/tcp/4001'] },
    })

    expect(requests[0]).toMatchObject({
      url: 'https://api.quicknode.com/sql/rest/v1/query',
      method: 'POST',
      body: { clusterId: 'hyperliquid-core-mainnet', query: 'SELECT 1 LIMIT 1' },
    })
    expect(requests[1]).toMatchObject({
      url: 'https://api.quicknode.com/v1/pinning',
      method: 'POST',
      body: { cid: 'bafy123', name: 'artifact', origins: ['/ip4/127.0.0.1/tcp/4001'] },
    })
    expect(requests[1].headers['x-api-key']).toBe('qn-key')
  })

  it('auto-registers and deletes template-based QuickNode webhooks', async () => {
    const requests: Array<{ url: string; method?: string; body?: unknown }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({
        url: String(input),
        method: init?.method,
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      })
      return jsonResponse({ id: 'webhook-1' })
    }) as typeof fetch
    const { store, contextStore } = storeContext()

    const trigger = await getIntegrationTrigger('quicknode', 'quicknode_webhook_event_received')
    await trigger!.onEnable!({
      auth: 'qn-key',
      propsValue: {
        templateId: 'evm-wallet',
        name: 'Wallet activity',
        network: 'ethereum-mainnet',
        templateArgs: { wallets: ['0x0000000000000000000000000000000000000000'] },
        securityToken: 'secret',
      },
      webhookUrl: 'https://weavz.example.com/webhooks/qn',
      store: contextStore,
    })
    await trigger!.onDisable!({ auth: 'qn-key', propsValue: {}, store: contextStore })

    expect(store.get('quicknodeWebhookId')).toBeUndefined()
    expect(requests[0]).toMatchObject({
      url: 'https://api.quicknode.com/webhooks/rest/v1/webhooks/template/evm-wallet',
      method: 'POST',
      body: {
        name: 'Wallet activity',
        network: 'ethereum-mainnet',
        destination_attributes: {
          url: 'https://weavz.example.com/webhooks/qn',
          security_token: 'secret',
        },
        templateArgs: { wallets: ['0x0000000000000000000000000000000000000000'] },
      },
    })
    expect(requests[1]).toMatchObject({
      url: 'https://api.quicknode.com/webhooks/rest/v1/webhooks/webhook-1',
      method: 'DELETE',
    })
  })

  it('verifies QuickNode stream webhook HMAC signatures', async () => {
    const trigger = await getIntegrationTrigger('quicknode', 'stream_event_received')
    const rawBody = JSON.stringify({ data: [{ blockNumber: '17811625' }] })
    const signature = await quicknodeSignature('secret-token', 'nonce-1', '1780920000', rawBody)

    const result = await trigger!.run({
      propsValue: { securityToken: 'secret-token' },
      payload: {
        rawBody,
        body: { data: [{ blockNumber: '17811625' }] },
        headers: {
          'X-QN-Nonce': 'nonce-1',
          'X-QN-Timestamp': '1780920000',
          'X-QN-Signature': signature,
        },
      },
    })

    expect(result).toHaveLength(1)
    expect(result[0]).toMatchObject({
      data: [{ blockNumber: '17811625' }],
      _dedupe_key: `quicknode-stream:${signature}:1780920000`,
    })

    await expect(trigger!.run({
      propsValue: { securityToken: 'secret-token' },
      payload: {
        rawBody,
        body: { data: [{ blockNumber: '17811625' }] },
        headers: {
          'X-QN-Nonce': 'nonce-1',
          'X-QN-Timestamp': '1780920000',
          'X-QN-Signature': 'bad',
        },
      },
    })).rejects.toThrow('Invalid QuickNode webhook signature.')
  })

  it('polls stream status changes only after the initial baseline', async () => {
    const responses = [
      { data: [{ id: 'stream-1', name: 'Blocks', status: 'active', updated_at: '2026-06-08T10:00:00Z' }] },
      {
        data: [
          { id: 'stream-1', name: 'Blocks', status: 'paused', updated_at: '2026-06-08T10:05:00Z' },
          { id: 'stream-2', name: 'Receipts', status: 'active', updated_at: '2026-06-08T10:10:00Z' },
        ],
      },
    ]
    globalThis.fetch = vi.fn(async () => jsonResponse(responses.shift() ?? responses[0])) as typeof fetch
    const { store, contextStore } = storeContext()

    const trigger = await getIntegrationTrigger('quicknode', 'stream_status_changed')
    await expect(trigger!.run({
      auth: 'qn-key',
      propsValue: { limit: 10 },
      store: contextStore,
    })).resolves.toEqual([])

    const changed = await trigger!.run({
      auth: 'qn-key',
      propsValue: { limit: 10 },
      store: contextStore,
    })

    expect(changed).toHaveLength(2)
    expect(changed[0]).toMatchObject({
      id: 'stream-1',
      status: 'paused',
      _change_type: 'updated',
      _dedupe_key: 'quicknode:streamState:stream-1:2026-06-08T10:05:00Z:paused:Blocks',
    })
    expect(changed[1]).toMatchObject({
      id: 'stream-2',
      _change_type: 'created',
    })
    expect(store.get('streamState')).toEqual({
      'stream-1': '2026-06-08T10:05:00Z:paused:Blocks',
      'stream-2': '2026-06-08T10:10:00Z:active:Receipts',
    })
  })
})
