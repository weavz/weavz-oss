import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  clearIntegrationCache,
  getIntegrationAction,
  getIntegrationMetadata,
  getIntegrationTrigger,
  registerEmbeddedIntegrations,
} from '@weavz/core/integrations'
import { microsoftLearn } from '../../../packages/core/src/integrations/microsoft-learn'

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

describe('Microsoft Learn embedded integration', () => {
  beforeAll(() => {
    registerEmbeddedIntegrations({ 'microsoft-learn': microsoftLearn })
  })

  afterEach(() => {
    clearIntegrationCache()
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
    registerEmbeddedIntegrations({ 'microsoft-learn': microsoftLearn })
  })

  it('registers source-gated action and polling trigger coverage', async () => {
    const metadata = await getIntegrationMetadata('microsoft-learn')

    expect(metadata).not.toBeNull()
    expect(metadata!.displayName).toBe('Microsoft Learn')
    expect(Object.keys(metadata!.actions)).toEqual([
      'list_mcp_tools',
      'search_docs',
      'fetch_docs_page',
      'search_code_samples',
      'list_catalog_items',
      'list_courses',
      'get_course',
      'list_learning_paths',
      'get_learning_path',
      'list_modules',
      'get_module',
      'get_unit',
      'list_certifications',
      'get_certification',
      'list_exams',
      'get_exam',
      'list_applied_skills',
      'get_applied_skill',
      'custom_api_call',
    ])
    expect(Object.keys(metadata!.triggers)).toEqual([
      'new_catalog_item',
      'catalog_item_updated',
      'new_or_updated_catalog_item',
    ])
  })

  it('searches docs through the official Microsoft Learn MCP endpoint and parses SSE tool output', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return sseResponse({
        result: {
          content: [{
            type: 'text',
            text: JSON.stringify({
              results: [{
                title: 'Azure Functions hosting options',
                contentUrl: 'https://learn.microsoft.com/azure/azure-functions/functions-scale',
              }],
            }),
          }],
        },
        id: 1,
        jsonrpc: '2.0',
      })
    }) as typeof fetch

    const action = await getIntegrationAction('microsoft-learn', 'search_docs')
    const result = await action!.run({
      auth: { mcpUrl: 'https://learn.microsoft.com/api/mcp' },
      propsValue: { query: 'Azure Functions timeout' },
    })

    expect(requestUrl).toBe('https://learn.microsoft.com/api/mcp')
    expect((requestInit?.headers as Record<string, string>).Accept).toBe('application/json, text/event-stream')
    expect(JSON.parse(String(requestInit?.body))).toEqual({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'microsoft_docs_search',
        arguments: { query: 'Azure Functions timeout' },
      },
    })
    expect(result).toEqual({
      results: [{
        title: 'Azure Functions hosting options',
        contentUrl: 'https://learn.microsoft.com/azure/azure-functions/functions-scale',
      }],
    })
  })

  it('lists modules with bearer auth, current api-version, filters, and page size', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return jsonResponse({
        value: [{ id: 'learn.wwl.fundamentals-generative-ai', title: 'Introduction to generative AI and agents' }],
        nextLink: 'https://learn.microsoft.com/api/v1/modules?api-version=2023-11-01-preview&skiptoken=next',
      })
    }) as typeof fetch

    const action = await getIntegrationAction('microsoft-learn', 'list_modules')
    const result = await action!.run({
      auth: { accessToken: 'learn-token', apiBaseUrl: 'https://learn.test/api/v1' },
      propsValue: {
        locale: 'en-us',
        levels: ['beginner'],
        roles: ['developer', 'ai-engineer'],
        products: ['azure-ai-foundry'],
        subjects: ['artificial-intelligence'],
        maxPageSize: 5,
      },
    })

    const url = new URL(requestUrl)
    expect(result).toEqual({
      value: [{ id: 'learn.wwl.fundamentals-generative-ai', title: 'Introduction to generative AI and agents' }],
      nextLink: 'https://learn.microsoft.com/api/v1/modules?api-version=2023-11-01-preview&skiptoken=next',
    })
    expect(url.origin + url.pathname).toBe('https://learn.test/api/v1/modules')
    expect(url.searchParams.get('api-version')).toBe('2023-11-01-preview')
    expect(url.searchParams.get('locale')).toBe('en-us')
    expect(url.searchParams.get('levels')).toBe('beginner')
    expect(url.searchParams.get('roles')).toBe('developer,ai-engineer')
    expect(url.searchParams.get('products')).toBe('azure-ai-foundry')
    expect(url.searchParams.get('subjects')).toBe('artificial-intelligence')
    expect(url.searchParams.get('maxpagesize')).toBe('5')
    expect((requestInit?.headers as Record<string, string>).Authorization).toBe('Bearer learn-token')
  })

  it('gets units from the /units endpoint', async () => {
    let requestUrl = ''
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      requestUrl = String(input)
      return jsonResponse({ id: 'learn.wwl.fundamentals-generative-ai.agents', title: 'AI agents' })
    }) as typeof fetch

    const action = await getIntegrationAction('microsoft-learn', 'get_unit')
    const result = await action!.run({
      auth: 'learn-token',
      propsValue: {
        id: 'learn.wwl.fundamentals-generative-ai.agents',
        locale: 'en-us',
      },
    })

    const url = new URL(requestUrl)
    expect(result).toEqual({ id: 'learn.wwl.fundamentals-generative-ai.agents', title: 'AI agents' })
    expect(url.origin + url.pathname).toBe('https://learn.microsoft.com/api/v1/units/learn.wwl.fundamentals-generative-ai.agents')
    expect(url.searchParams.get('api-version')).toBe('2023-11-01-preview')
    expect(url.searchParams.get('locale')).toBe('en-us')
  })

  it('polls catalog changes only after the initial baseline', async () => {
    const responses = [
      { value: [{ id: 'module-1', title: 'Intro', updatedAt: '2026-06-01T00:00:00Z' }] },
      {
        value: [
          { id: 'module-1', title: 'Intro', updatedAt: '2026-06-08T00:00:00Z' },
          { id: 'module-2', title: 'Advanced', updatedAt: '2026-06-08T01:00:00Z' },
        ],
      },
    ]
    globalThis.fetch = vi.fn(async () => jsonResponse(responses.shift() ?? responses[0])) as typeof fetch
    const { store, contextStore } = storeContext()

    const trigger = await getIntegrationTrigger('microsoft-learn', 'new_or_updated_catalog_item')
    await expect(trigger!.run({
      auth: 'learn-token',
      propsValue: { contentType: 'modules', maxPageSize: 30 },
      store: contextStore,
    })).resolves.toEqual([])

    const changed = await trigger!.run({
      auth: 'learn-token',
      propsValue: { contentType: 'modules', maxPageSize: 30 },
      store: contextStore,
    })

    expect(changed).toHaveLength(2)
    expect(changed[0]).toMatchObject({
      id: 'module-1',
      _change_type: 'updated',
      _dedupe_key: 'modules:module-1:2026-06-08T00:00:00Z',
    })
    expect(changed[1]).toMatchObject({
      id: 'module-2',
      _change_type: 'created',
      _dedupe_key: 'modules:module-2:2026-06-08T01:00:00Z',
    })
    expect(store.get('catalogState')).toEqual({
      'module-1': '2026-06-08T00:00:00Z',
      'module-2': '2026-06-08T01:00:00Z',
    })
  })
})
