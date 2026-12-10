import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  clearIntegrationCache,
  getIntegrationAction,
  getIntegrationMetadata,
  getIntegrationTrigger,
  registerEmbeddedIntegrations,
} from '@weavz/core/integrations'
import { postman } from '../../../packages/core/src/integrations/postman'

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

describe('Postman embedded integration', () => {
  beforeAll(() => {
    registerEmbeddedIntegrations({ postman })
  })

  afterEach(() => {
    clearIntegrationCache()
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
    registerEmbeddedIntegrations({ postman })
  })

  it('registers source-gated action and trigger coverage', async () => {
    const metadata = await getIntegrationMetadata('postman')

    expect(metadata).not.toBeNull()
    expect(metadata!.displayName).toBe('Postman')
    expect(Object.keys(metadata!.actions)).toEqual([
      'get_authenticated_user',
      'list_workspaces',
      'get_workspace',
      'create_workspace',
      'list_collections',
      'get_collection',
      'create_collection',
      'update_collection',
      'delete_collection',
      'list_environments',
      'get_environment',
      'create_environment',
      'update_environment',
      'delete_environment',
      'list_monitors',
      'get_monitor',
      'run_monitor',
      'list_apis',
      'get_api',
      'list_api_versions',
      'list_mock_servers',
      'get_mock_server',
      'create_collection_webhook',
      'custom_api_call',
    ])
    expect(Object.keys(metadata!.triggers)).toEqual([
      'collection_changed',
      'monitor_run_completed',
      'collection_backup_webhook',
      'monitor_result_webhook',
    ])
  })

  it('creates a collection in the requested workspace using the Postman API key header', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return jsonResponse({ collection: { id: 'col_1', uid: '123-col_1', name: 'Regression' } })
    }) as typeof fetch

    const action = await getIntegrationAction('postman', 'create_collection')
    const result = await action!.run({
      auth: { apiKey: 'pm-key', region: 'eu' },
      propsValue: {
        workspaceId: 'workspace_123',
        name: 'Regression',
        description: 'CI smoke tests',
        items: [{ name: 'Health', request: { method: 'GET', url: 'https://api.example.com/health' } }],
      },
    })

    const url = new URL(requestUrl)
    expect(result).toEqual({ collection: { id: 'col_1', uid: '123-col_1', name: 'Regression' } })
    expect(url.origin + url.pathname).toBe('https://api.eu.postman.com/collections')
    expect(url.searchParams.get('workspace')).toBe('workspace_123')
    expect(requestInit?.method).toBe('POST')
    expect((requestInit?.headers as Record<string, string>)['X-API-Key']).toBe('pm-key')
    expect(JSON.parse(String(requestInit?.body))).toEqual({
      collection: {
        info: {
          name: 'Regression',
          description: 'CI smoke tests',
          schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
        },
        item: [{ name: 'Health', request: { method: 'GET', url: 'https://api.example.com/health' } }],
      },
    })
  })

  it('runs monitors with async=true when requested', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return jsonResponse({ run: { status: 'queued' } }, { status: 202 })
    }) as typeof fetch

    const action = await getIntegrationAction('postman', 'run_monitor')
    const result = await action!.run({
      auth: 'pm-key',
      propsValue: {
        monitorUid: 'monitor_123',
        asyncRun: true,
      },
    })

    const url = new URL(requestUrl)
    expect(result).toEqual({ run: { status: 'queued' } })
    expect(url.origin + url.pathname).toBe('https://api.getpostman.com/monitors/monitor_123/run')
    expect(url.searchParams.get('async')).toBe('true')
    expect(requestInit?.method).toBe('POST')
    expect((requestInit?.headers as Record<string, string>)['X-API-Key']).toBe('pm-key')
  })

  it('polls collection changes only after the initial baseline', async () => {
    const responses = [
      { collections: [{ uid: '123-col', name: 'Regression', updatedAt: '2026-06-08T10:00:00Z' }] },
      { collections: [{ uid: '123-col', name: 'Regression', updatedAt: '2026-06-08T10:05:00Z' }] },
    ]
    globalThis.fetch = vi.fn(async () => jsonResponse(responses.shift() ?? responses[0])) as typeof fetch
    const { store, contextStore } = storeContext()

    const trigger = await getIntegrationTrigger('postman', 'collection_changed')
    await expect(trigger!.run({
      auth: 'pm-key',
      propsValue: { workspaceId: 'workspace_123' },
      store: contextStore,
    })).resolves.toEqual([])

    const changed = await trigger!.run({
      auth: 'pm-key',
      propsValue: { workspaceId: 'workspace_123' },
      store: contextStore,
    })

    expect(changed).toHaveLength(1)
    expect(changed[0]).toMatchObject({
      uid: '123-col',
      name: 'Regression',
      updatedAt: '2026-06-08T10:05:00Z',
      _dedupe_key: '123-col:2026-06-08T10:05:00Z',
      _change_type: 'updated',
    })
    expect(store.get('collectionState')).toEqual({ '123-col': '2026-06-08T10:05:00Z' })
  })

  it('polls monitor latest-run changes after baseline', async () => {
    const responses = [
      { monitor: { uid: '123-monitor', name: 'Production', lastRun: { finishedAt: '2026-06-08T10:00:00Z', status: 'failed' } } },
      { monitor: { uid: '123-monitor', name: 'Production', lastRun: { finishedAt: '2026-06-08T10:05:00Z', status: 'success' } } },
    ]
    globalThis.fetch = vi.fn(async () => jsonResponse(responses.shift() ?? responses[0])) as typeof fetch
    const { contextStore } = storeContext()

    const trigger = await getIntegrationTrigger('postman', 'monitor_run_completed')
    await expect(trigger!.run({
      auth: { apiKey: 'pm-key' },
      propsValue: { monitorUid: '123-monitor' },
      store: contextStore,
    })).resolves.toEqual([])

    const changed = await trigger!.run({
      auth: { apiKey: 'pm-key' },
      propsValue: { monitorUid: '123-monitor' },
      store: contextStore,
    })

    expect(changed).toHaveLength(1)
    expect(changed[0]).toMatchObject({
      uid: '123-monitor',
      name: 'Production',
      lastRun: { finishedAt: '2026-06-08T10:05:00Z', status: 'success' },
      _dedupe_key: '123-monitor:2026-06-08T10:05:00Z',
    })
  })

  it('filters monitor result webhooks by monitor UID', async () => {
    const trigger = await getIntegrationTrigger('postman', 'monitor_result_webhook')

    await expect(trigger!.run({
      propsValue: { monitorUid: 'monitor_1' },
      payload: { body: { monitor_uid: 'monitor_2', collection_name: 'Other' } },
    })).resolves.toEqual([])

    await expect(trigger!.run({
      propsValue: { monitorUid: 'monitor_1' },
      payload: { body: { monitor_uid: 'monitor_1', collection_name: 'Production', finishedAt: '2026-06-08T10:00:00Z' } },
    })).resolves.toEqual([{
      monitor_uid: 'monitor_1',
      collection_name: 'Production',
      finishedAt: '2026-06-08T10:00:00Z',
      _dedupe_key: 'monitor_result:monitor_1:2026-06-08T10:00:00Z',
    }])
  })
})
