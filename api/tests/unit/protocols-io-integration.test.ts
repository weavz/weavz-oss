import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  clearIntegrationCache,
  getIntegrationAction,
  getIntegrationMetadata,
  getIntegrationTrigger,
  registerEmbeddedIntegrations,
} from '@weavz/core/integrations'
import { protocolsIo } from '../../../packages/core/src/integrations/protocols-io'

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

describe('protocols.io embedded integration', () => {
  beforeAll(() => {
    registerEmbeddedIntegrations({ 'protocols-io': protocolsIo })
  })

  afterEach(() => {
    clearIntegrationCache()
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
    registerEmbeddedIntegrations({ 'protocols-io': protocolsIo })
  })

  it('registers source-gated action and polling trigger coverage', async () => {
    const metadata = await getIntegrationMetadata('protocols-io')

    expect(metadata).not.toBeNull()
    expect(metadata!.displayName).toBe('protocols.io')
    expect(Object.keys(metadata!.actions)).toEqual(expect.arrayContaining([
      'list_protocols',
      'get_protocol',
      'get_protocol_steps',
      'list_workspace_protocols',
      'publish_protocol',
      'upsert_protocol_steps',
      'list_publications',
      'list_protocol_comments',
      'list_records',
      'list_workspaces',
      'list_conversations',
      'search_workspace_items',
      'prepare_file_upload',
      'initiate_content_export',
      'custom_api_call',
    ]))
    expect(Object.keys(metadata!.triggers)).toEqual([
      'new_publication',
      'protocol_updated',
      'record_updated',
      'notification_received',
      'new_conversation',
    ])
  })

  it('lists protocols with bearer auth and documented pagination parameters', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return jsonResponse({
        items: [{ id: 1, uri: 'sample-protocol', title: 'Sample Protocol' }],
        pagination: { total: 1 },
      })
    }) as typeof fetch

    const action = await getIntegrationAction('protocols-io', 'list_protocols')
    const result = await action!.run({
      auth: { accessToken: 'pio-token', apiBaseUrl: 'https://protocols.test' },
      propsValue: {
        page_size: 25,
        page_id: 2,
        queryParams: { key: 'lysis', peer_reviewed: 1 },
      },
    })

    const url = new URL(requestUrl)
    expect(result).toEqual({
      items: [{ id: 1, uri: 'sample-protocol', title: 'Sample Protocol' }],
      pagination: { total: 1 },
    })
    expect(url.origin + url.pathname).toBe('https://protocols.test/api/v3/protocols')
    expect(url.searchParams.get('page_size')).toBe('25')
    expect(url.searchParams.get('page_id')).toBe('2')
    expect(url.searchParams.get('key')).toBe('lysis')
    expect(url.searchParams.get('peer_reviewed')).toBe('1')
    expect((requestInit?.headers as Record<string, string>).Authorization).toBe('Bearer pio-token')
  })

  it('gets protocol details and steps through v4 endpoints', async () => {
    const requests: string[] = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      requests.push(String(input))
      return jsonResponse({ payload: { id: 1, title: 'Sample Protocol' } })
    }) as typeof fetch

    const getProtocol = await getIntegrationAction('protocols-io', 'get_protocol')
    const getSteps = await getIntegrationAction('protocols-io', 'get_protocol_steps')
    await getProtocol!.run({ auth: 'pio-token', propsValue: { id: 'sample-protocol', queryParams: { content_format: 'json' } } })
    await getSteps!.run({ auth: 'pio-token', propsValue: { id: 'sample-protocol' } })

    expect(requests[0]).toBe('https://www.protocols.io/api/v4/protocols/sample-protocol?content_format=json')
    expect(requests[1]).toBe('https://www.protocols.io/api/v4/protocols/sample-protocol/steps')
  })

  it('submits documented form bodies for profile and comment writes', async () => {
    const requests: Array<{ url: string; method?: string; headers: Record<string, string>; body: string }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({
        url: String(input),
        method: init?.method,
        headers: init?.headers as Record<string, string>,
        body: String(init?.body),
      })
      return jsonResponse({ status_code: 0 })
    }) as typeof fetch

    const updateProfile = await getIntegrationAction('protocols-io', 'update_profile')
    const addComment = await getIntegrationAction('protocols-io', 'add_protocol_comment')
    await updateProfile!.run({
      auth: 'pio-token',
      propsValue: { firstName: 'Ada', lastName: 'Lovelace', body: { affiliation: 'Analytical Engine Lab' } },
    })
    await addComment!.run({
      auth: 'pio-token',
      propsValue: { protocolUri: 'sample-protocol', text: 'Looks reproducible.' },
    })

    expect(requests[0]).toMatchObject({
      url: 'https://www.protocols.io/api/v3/session/profile',
      method: 'PUT',
    })
    expect(requests[0].headers['Content-Type']).toBe('application/x-www-form-urlencoded')
    expect(new URLSearchParams(requests[0].body).get('first_name')).toBe('Ada')
    expect(new URLSearchParams(requests[0].body).get('affiliation')).toBe('Analytical Engine Lab')
    expect(requests[1].url).toBe('https://www.protocols.io/api/v3/protocols/sample-protocol/comments')
    expect(new URLSearchParams(requests[1].body).get('text')).toBe('Looks reproducible.')
  })

  it('uses organization subdomains for content exports', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return jsonResponse({ guid: 'export-1', status: 'queued' })
    }) as typeof fetch

    const action = await getIntegrationAction('protocols-io', 'initiate_content_export')
    await action!.run({
      auth: 'pio-token',
      propsValue: {
        organizationUri: 'acme-labs',
        subdomain: 'acme',
        body: { format: 'csv' },
      },
    })

    expect(requestUrl).toBe('https://acme.protocols.io/api/v4/organizations/acme-labs/content/exports')
    expect(requestInit?.method).toBe('POST')
    expect(JSON.parse(String(requestInit?.body))).toEqual({ format: 'csv' })
  })

  it('polls protocol updates only after the initial baseline', async () => {
    const responses = [
      { items: [{ uri: 'sample-protocol', title: 'Sample Protocol', changed_on: 1780920000 }] },
      {
        items: [
          { uri: 'sample-protocol', title: 'Sample Protocol', changed_on: 1780920300 },
          { uri: 'new-protocol', title: 'New Protocol', changed_on: 1780920400 },
        ],
      },
    ]
    globalThis.fetch = vi.fn(async () => jsonResponse(responses.shift() ?? responses[0])) as typeof fetch
    const { store, contextStore } = storeContext()

    const trigger = await getIntegrationTrigger('protocols-io', 'protocol_updated')
    await expect(trigger!.run({
      auth: 'pio-token',
      propsValue: { workspaceUri: 'acme-labs', page_size: 10 },
      store: contextStore,
    })).resolves.toEqual([])

    const changed = await trigger!.run({
      auth: 'pio-token',
      propsValue: { workspaceUri: 'acme-labs', page_size: 10 },
      store: contextStore,
    })

    expect(changed).toHaveLength(2)
    expect(changed[0]).toMatchObject({
      uri: 'sample-protocol',
      _change_type: 'updated',
      _dedupe_key: 'protocols-io:protocolState:sample-protocol:1780920300:Sample Protocol',
    })
    expect(changed[1]).toMatchObject({
      uri: 'new-protocol',
      _change_type: 'created',
    })
    expect(store.get('protocolState')).toEqual({
      'sample-protocol': '1780920300:Sample Protocol',
      'new-protocol': '1780920400:New Protocol',
    })
  })

  it('returns a public PDF URL without spending PDF rate limit', async () => {
    const action = await getIntegrationAction('protocols-io', 'get_protocol_pdf_url')
    const result = await action!.run({ propsValue: { id: 'sample-protocol' } })

    expect(result).toEqual({ url: 'https://www.protocols.io/view/sample-protocol.pdf' })
  })
})
