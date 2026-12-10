import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  clearIntegrationCache,
  getIntegrationAction,
  getIntegrationMetadata,
  getIntegrationTrigger,
  registerEmbeddedIntegrations,
} from '@weavz/core/integrations'
import { swaggerhub } from '../../../packages/core/src/integrations/swaggerhub'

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

describe('SwaggerHub embedded integration', () => {
  beforeAll(() => {
    registerEmbeddedIntegrations({ swaggerhub })
  })

  afterEach(() => {
    clearIntegrationCache()
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
    registerEmbeddedIntegrations({ swaggerhub })
  })

  it('registers source-gated action and trigger coverage', async () => {
    const metadata = await getIntegrationMetadata('swaggerhub')

    expect(metadata).not.toBeNull()
    expect(metadata!.displayName).toBe('SwaggerHub')
    expect(Object.keys(metadata!.actions)).toEqual([
      'search_specs',
      'search_apis',
      'search_domains',
      'list_owner_apis',
      'list_owner_domains',
      'list_api_versions',
      'list_domain_versions',
      'get_api_definition',
      'get_domain_definition',
      'save_api_definition',
      'save_domain_definition',
      'delete_api',
      'delete_api_version',
      'clone_api_version',
      'fork_api_version',
      'delete_domain',
      'delete_domain_version',
      'clone_domain_version',
      'fork_domain_version',
      'get_api_default_version',
      'set_api_default_version',
      'get_api_lifecycle',
      'set_api_lifecycle',
      'get_api_visibility',
      'set_api_visibility',
      'get_domain_default_version',
      'set_domain_default_version',
      'get_domain_lifecycle',
      'set_domain_lifecycle',
      'get_domain_visibility',
      'set_domain_visibility',
      'get_standardization_errors',
      'list_api_comments',
      'add_api_comment',
      'update_api_comment',
      'delete_api_comment',
      'set_api_comment_status',
      'add_api_comment_reply',
      'batch_update_api_comments',
      'list_domain_comments',
      'add_domain_comment',
      'update_domain_comment',
      'delete_domain_comment',
      'set_domain_comment_status',
      'add_domain_comment_reply',
      'batch_update_domain_comments',
      'list_integrations',
      'create_integration',
      'get_integration',
      'update_integration',
      'patch_integration',
      'delete_integration',
      'execute_integration',
      'list_projects',
      'create_project',
      'get_project',
      'update_project',
      'delete_project',
      'add_spec_to_project',
      'custom_api_call',
    ])
    expect(Object.keys(metadata!.triggers)).toEqual([
      'spec_changed',
      'webhook_event_received',
    ])
  })

  it('searches APIs with authorization, state, pagination, sorting, and query params', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return jsonResponse({ totalCount: 1, apis: [{ name: 'Registry API' }] })
    }) as typeof fetch

    const action = await getIntegrationAction('swaggerhub', 'search_apis')
    const result = await action!.run({
      auth: { apiKey: 'swaggerhub-key', apiBaseUrl: 'https://swaggerhub.test' },
      propsValue: {
        query: 'registry',
        state: 'PUBLISHED',
        page: 2,
        limit: 50,
        sort: 'UPDATED',
        order: 'DESC',
      },
    })

    const url = new URL(requestUrl)
    expect(result).toEqual({ totalCount: 1, apis: [{ name: 'Registry API' }] })
    expect(url.origin + url.pathname).toBe('https://swaggerhub.test/apis')
    expect(url.searchParams.get('query')).toBe('registry')
    expect(url.searchParams.get('state')).toBe('PUBLISHED')
    expect(url.searchParams.get('page')).toBe('2')
    expect(url.searchParams.get('limit')).toBe('50')
    expect(url.searchParams.get('sort')).toBe('UPDATED')
    expect(url.searchParams.get('order')).toBe('DESC')
    expect((requestInit?.headers as Record<string, string>).Authorization).toBe('swaggerhub-key')
  })

  it('saves API definitions as raw YAML or JSON strings with official query parameters', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return jsonResponse({ name: 'payments', version: '1.0.0' }, { status: 201 })
    }) as typeof fetch

    const definition = 'openapi: 3.0.0\ninfo:\n  title: Payments\n  version: 1.0.0\npaths: {}\n'
    const action = await getIntegrationAction('swaggerhub', 'save_api_definition')
    const result = await action!.run({
      auth: 'swaggerhub-key',
      propsValue: {
        owner: 'acme',
        name: 'payments',
        version: '1.0.0',
        isPrivate: true,
        force: true,
        definitionFormat: 'application/yaml',
        definition,
      },
    })

    const url = new URL(requestUrl)
    expect(result).toEqual({ name: 'payments', version: '1.0.0' })
    expect(url.origin + url.pathname).toBe('https://api.swaggerhub.com/apis/acme/payments')
    expect(url.searchParams.get('version')).toBe('1.0.0')
    expect(url.searchParams.get('isPrivate')).toBe('true')
    expect(url.searchParams.get('force')).toBe('true')
    expect((requestInit?.headers as Record<string, string>)['Content-Type']).toBe('application/yaml')
    expect(String(requestInit?.body)).toBe(definition)
  })

  it('creates API integrations including webhook-style payloads', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return jsonResponse({ id: 'integration-1', name: 'Weavz webhook' }, { status: 201 })
    }) as typeof fetch

    const action = await getIntegrationAction('swaggerhub', 'create_integration')
    const result = await action!.run({
      auth: 'swaggerhub-key',
      propsValue: {
        owner: 'acme',
        api: 'payments',
        version: '1.0.0',
        body: {
          name: 'Weavz webhook',
          type: 'WEBHOOK',
          config: { url: 'https://hooks.weavz.dev/swaggerhub' },
        },
      },
    })

    expect(result).toEqual({ id: 'integration-1', name: 'Weavz webhook' })
    expect(requestUrl).toBe('https://api.swaggerhub.com/apis/acme/payments/1.0.0/integrations')
    expect(requestInit?.method).toBe('POST')
    expect(JSON.parse(String(requestInit?.body))).toEqual({
      name: 'Weavz webhook',
      type: 'WEBHOOK',
      config: { url: 'https://hooks.weavz.dev/swaggerhub' },
    })
  })

  it('polls spec changes only after the initial baseline', async () => {
    const responses = [
      {
        apis: [{
          name: 'Registry API',
          properties: [
            { type: 'X-Owner', value: 'swagger-hub' },
            { type: 'X-Name', value: 'registry-api' },
            { type: 'X-Version', value: '1.2.0' },
            { type: 'X-Modified', value: '2026-01-05T15:06:20Z' },
          ],
        }],
      },
      {
        apis: [
          {
            name: 'Registry API',
            properties: [
              { type: 'X-Owner', value: 'swagger-hub' },
              { type: 'X-Name', value: 'registry-api' },
              { type: 'X-Version', value: '1.3.0' },
              { type: 'X-Modified', value: '2026-04-03T12:55:09Z' },
            ],
          },
        ],
      },
    ]
    globalThis.fetch = vi.fn(async () => jsonResponse(responses.shift() ?? responses[0])) as typeof fetch
    const { store, contextStore } = storeContext()

    const trigger = await getIntegrationTrigger('swaggerhub', 'spec_changed')
    await expect(trigger!.run({
      auth: 'swaggerhub-key',
      propsValue: { kind: 'api', limit: 25 },
      store: contextStore,
    })).resolves.toEqual([])

    const changed = await trigger!.run({
      auth: 'swaggerhub-key',
      propsValue: { kind: 'api', limit: 25 },
      store: contextStore,
    })

    expect(changed).toHaveLength(1)
    expect(changed[0]).toMatchObject({
      name: 'Registry API',
      _change_type: 'created',
      _dedupe_key: 'swaggerhub:swagger-hub/registry-api/1.3.0:2026-04-03T12:55:09Z',
    })
    expect(store.get('specState')).toEqual({
      'swagger-hub/registry-api/1.2.0': '2026-01-05T15:06:20Z',
      'swagger-hub/registry-api/1.3.0': '2026-04-03T12:55:09Z',
    })
  })

  it('filters SwaggerHub webhook receiver events by API identity', async () => {
    const trigger = await getIntegrationTrigger('swaggerhub', 'webhook_event_received')

    await expect(trigger!.run({
      propsValue: { owner: 'acme', api: 'payments', version: '1.0.0' },
      payload: { body: { event: 'API_SAVED', owner: 'acme', api: 'orders', version: '1.0.0' } },
    })).resolves.toEqual([])

    await expect(trigger!.run({
      propsValue: { owner: 'acme', api: 'payments', version: '1.0.0' },
      payload: { body: { event: 'API_PUBLISHED', owner: 'acme', api: 'payments', version: '1.0.0', timestamp: '2026-06-08T10:00:00Z' } },
    })).resolves.toEqual([{
      event: 'API_PUBLISHED',
      owner: 'acme',
      api: 'payments',
      version: '1.0.0',
      timestamp: '2026-06-08T10:00:00Z',
      _dedupe_key: 'API_PUBLISHED:acme:payments:1.0.0:2026-06-08T10:00:00Z',
    }])
  })
})
