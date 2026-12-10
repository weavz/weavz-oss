import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  clearIntegrationCache,
  getIntegrationAction,
  getIntegrationMetadata,
  getIntegrationTrigger,
  registerEmbeddedIntegrations,
} from '@weavz/core/integrations'
import { euler } from '../../../packages/core/src/integrations/euler'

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

describe('EULER embedded integration', () => {
  beforeAll(() => {
    registerEmbeddedIntegrations({ euler })
  })

  afterEach(() => {
    clearIntegrationCache()
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
    registerEmbeddedIntegrations({ euler })
  })

  it('registers official MCP tool wrappers, generic MCP utilities, manifest, and polling triggers', async () => {
    const metadata = await getIntegrationMetadata('euler')

    expect(metadata).not.toBeNull()
    expect(metadata!.displayName).toBe('EULER')
    expect(Object.keys(metadata!.actions)).toEqual([
      'list_accounts',
      'partners',
      'partner_directory_search',
      'partner_artifacts',
      'referrals',
      'submit_referral',
      'get_search_deals',
      'list_partner_contacts',
      'create_partner_contact',
      'invite_partners_to_portal',
      'company_invoices',
      'charges_lookup',
      'flow_lifecycle',
      'flow_details',
      'partner_flow_details',
      'partner_flow_progress',
      'flow_steps',
      'flow_attachable_resources',
      'flow_assignment',
      'flow_assignment_candidates',
      'incentives_summary',
      'content_search',
      'euler_help',
      'content_list',
      'commissions',
      'performance',
      'influenced_sourced_deals',
      'submit_feedback',
      'communications',
      'communications_manage',
      'si_service_projects',
      'si_manage_service_project',
      'initialize_mcp_session',
      'list_mcp_tools',
      'search_mcp_tools',
      'call_mcp_tool',
      'custom_mcp_request',
      'get_connector_manifest',
    ])
    expect(Object.keys(metadata!.triggers)).toEqual([
      'partner_changed',
      'referral_changed',
      'partner_artifact_changed',
      'content_changed',
    ])
  })

  it('calls official MCP tools with bearer auth and unwraps SSE text payloads', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return sseResponse({
        jsonrpc: '2.0',
        id: 1,
        result: {
          content: [{ type: 'text', text: JSON.stringify({ accounts: [{ id: 'acct_1', type: 'partner' }] }) }],
        },
      })
    }) as typeof fetch

    const action = await getIntegrationAction('euler', 'list_accounts')
    const result = await action!.run({
      auth: { accessToken: 'euler-token', mcpUrl: 'https://mcp.euler.test/mcp' },
      propsValue: {},
    })

    expect(result).toEqual({ accounts: [{ id: 'acct_1', type: 'partner' }] })
    expect(requestUrl).toBe('https://mcp.euler.test/mcp')
    expect((requestInit?.headers as Record<string, string>).Authorization).toBe('Bearer euler-token')
    expect(JSON.parse(String(requestInit?.body))).toEqual({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'list_accounts', arguments: {} },
    })
  })

  it('maps wrapper properties to official EULER MCP argument names', async () => {
    const requests: unknown[] = []
    globalThis.fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      requests.push(JSON.parse(String(init?.body)))
      return jsonResponse({ result: { ok: true } })
    }) as typeof fetch

    const partners = await getIntegrationAction('euler', 'partners')
    await partners!.run({
      auth: 'euler-token',
      propsValue: { action: 'list', filter_name: 'acme', page: 1, limit: 20 },
    })

    const referrals = await getIntegrationAction('euler', 'referrals')
    await referrals!.run({
      auth: 'euler-token',
      propsValue: { action: 'search', os_referral_type: 'deal_registration', filter_status: 'Approved' },
    })

    expect(requests).toEqual([
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: 'partners',
          arguments: { action: 'list', filter_name: 'acme', page: 1, limit: 20 },
        },
      },
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: 'referrals',
          arguments: { action: 'search', filter_status: 'Approved', os_referral_type: 'deal_registration' },
        },
      },
    ])
  })

  it('requires explicit confirmation for destructive EULER MCP writes', async () => {
    globalThis.fetch = vi.fn(async () => jsonResponse({ result: { ok: true } })) as typeof fetch

    const action = await getIntegrationAction('euler', 'flow_assignment')
    await expect(action!.run({
      auth: 'euler-token',
      propsValue: { action: 'unassign', flow_id: 'flow_1', entity_key: 'all' },
    })).rejects.toThrow('confirmDestructiveAction=true')

    await action!.run({
      auth: 'euler-token',
      propsValue: { action: 'unassign', flow_id: 'flow_1', entity_key: 'all', confirmDestructiveAction: true },
    })

    expect(globalThis.fetch).toHaveBeenCalledTimes(1)
  })

  it('requires the official communications confirm flag before sending a broadcast', async () => {
    globalThis.fetch = vi.fn(async () => jsonResponse({ result: { sent: true } })) as typeof fetch

    const action = await getIntegrationAction('euler', 'communications_manage')
    await expect(action!.run({
      auth: 'euler-token',
      propsValue: {
        action: 'send_broadcast',
        audience_id: 'aud_1',
        template_id: 'tmpl_1',
        subject: 'Partner update',
        confirmDestructiveAction: true,
      },
    })).rejects.toThrow('confirm=true')

    await action!.run({
      auth: 'euler-token',
      propsValue: {
        action: 'send_broadcast',
        audience_id: 'aud_1',
        template_id: 'tmpl_1',
        subject: 'Partner update',
        confirm: true,
        confirmDestructiveAction: true,
      },
    })

    expect(globalThis.fetch).toHaveBeenCalledTimes(1)
  })

  it('searches tools and fetches the official connector manifest', async () => {
    const requests: string[] = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push(String(input))
      if (String(input).includes('/docs.json')) {
        return jsonResponse({ server: { title: 'EULER' }, tools: [{ name: 'list_accounts' }] })
      }
      expect(JSON.parse(String(init?.body))).toMatchObject({ method: 'tools/list' })
      return jsonResponse({ result: { tools: [
        { name: 'partners', title: 'Query Partners', description: 'Partner list and summary' },
        { name: 'euler_help', title: 'Help', description: 'Search support docs' },
      ] } })
    }) as typeof fetch

    const search = await getIntegrationAction('euler', 'search_mcp_tools')
    await expect(search!.run({ auth: 'euler-token', propsValue: { query: 'partner' } })).resolves.toEqual({
      tools: [{ name: 'partners', title: 'Query Partners', description: 'Partner list and summary' }],
    })

    const manifest = await getIntegrationAction('euler', 'get_connector_manifest')
    await expect(manifest!.run({
      auth: { accessToken: 'euler-token', manifestUrl: 'https://mcp.euler.test/public/docs.json' },
      propsValue: {},
    })).resolves.toEqual({ server: { title: 'EULER' }, tools: [{ name: 'list_accounts' }] })

    expect(requests).toEqual([
      'https://mcp.eulerapp.com/mcp',
      'https://mcp.euler.test/public/docs.json',
    ])
  })

  it('polls partner artifacts only after the initial baseline', async () => {
    const responses = [
      { result: { content: [{ type: 'text', text: JSON.stringify({ deals: [{ deal_id: 'deal_1', stage: 'Open', amount: 1000 }] }) }] } },
      { result: { content: [{ type: 'text', text: JSON.stringify({ deals: [
        { deal_id: 'deal_1', stage: 'Closed Won', amount: 1000 },
        { deal_id: 'deal_2', stage: 'Open', amount: 2500 },
      ] }) }] } },
    ]
    globalThis.fetch = vi.fn(async () => jsonResponse(responses.shift() ?? responses[0])) as typeof fetch
    const { store, contextStore } = storeContext()

    const trigger = await getIntegrationTrigger('euler', 'partner_artifact_changed')
    await expect(trigger!.run({
      auth: 'euler-token',
      propsValue: { action: 'deals', partner_id: 'partner_1' },
      store: contextStore,
    })).resolves.toEqual([])

    const changed = await trigger!.run({
      auth: 'euler-token',
      propsValue: { action: 'deals', partner_id: 'partner_1' },
      store: contextStore,
    })

    expect(changed).toHaveLength(2)
    expect(changed[0]).toMatchObject({
      deal_id: 'deal_1',
      stage: 'Closed Won',
      _change_type: 'updated',
      _dedupe_key: 'euler:partner_artifact_changedState:deal_1:Closed Won',
    })
    expect(changed[1]).toMatchObject({
      deal_id: 'deal_2',
      _change_type: 'created',
    })
    expect(store.get('partner_artifact_changedState')).toEqual({
      deal_1: 'Closed Won',
      deal_2: 'Open',
    })
  })
})
