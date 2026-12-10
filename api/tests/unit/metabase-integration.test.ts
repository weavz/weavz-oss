import { readFileSync } from 'node:fs'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  clearIntegrationCache,
  getIntegrationAction,
  getIntegrationMetadata,
  getIntegrationTrigger,
  registerEmbeddedIntegrations,
} from '@weavz/core/integrations'
import registryJson from '../../../packages/core/src/integrations/integration-registry.json'
import { metabase } from '../../../packages/core/src/integrations/metabase'

const originalFetch = globalThis.fetch

const auth = {
  baseUrl: 'https://metabase.example.com',
  apiKey: 'mb-key',
  embeddingKey: 'embed-key',
}

function jsonResponse(data: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(data), {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init.headers as Record<string, string> | undefined) },
  })
}

function bytesResponse(bytes: number[], contentType = 'text/csv', init: ResponseInit = {}) {
  return new Response(new Uint8Array(bytes), {
    ...init,
    headers: { 'Content-Type': contentType, ...(init.headers as Record<string, string> | undefined) },
  })
}

function storeContext() {
  const store = new Map<string, unknown>()
  return {
    store,
    contextStore: {
      get: async (key: string) => store.get(key),
      put: async (key: string, value: unknown) => { store.set(key, value); return value },
      delete: async (key: string) => { const value = store.get(key); store.delete(key); return value },
    },
  }
}

describe('Metabase embedded integration', () => {
  beforeAll(() => {
    registerEmbeddedIntegrations({ metabase })
  })

  afterEach(() => {
    clearIntegrationCache()
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
    registerEmbeddedIntegrations({ metabase })
  })

  it('registers expanded Metabase action and trigger coverage', async () => {
    const metadata = await getIntegrationMetadata('metabase')

    expect(metadata).not.toBeNull()
    expect(metadata!.displayName).toBe('Metabase')
    expect(metadata!.auth?.type).toBe('CUSTOM_AUTH')
    expect(Object.keys(metadata!.actions)).toEqual([
      'list_cards',
      'get_card',
      'create_card',
      'update_card',
      'delete_card',
      'query_card',
      'export_card',
      'list_dashboards',
      'get_dashboard',
      'create_dashboard',
      'update_dashboard',
      'delete_dashboard',
      'list_collections',
      'get_collection',
      'create_collection',
      'update_collection',
      'delete_collection',
      'search_items',
      'execute_dataset_query',
      'execute_native_query',
      'export_dataset_query',
      'list_users',
      'get_user',
      'create_user',
      'update_user',
      'list_permission_groups',
      'create_permission_group',
      'list_channels',
      'create_channel',
      'update_channel',
      'test_channel',
      'list_notifications',
      'get_notification',
      'create_notification',
      'update_notification',
      'send_notification',
      'list_alerts',
      'get_alert',
      'list_pulses',
      'get_pulse',
      'create_pulse',
      'update_pulse',
      'test_pulse',
      'getQuestion',
      'getQuestionPngPreview',
      'getDashboardQuestions',
      'embedQuestion',
      'getEmbedUrl',
      'custom_api_call',
    ])
    expect(Object.keys(metadata!.triggers)).toEqual([
      'alert_webhook_received',
      'card_updated',
      'dashboard_updated',
    ])

    const registry = registryJson as Record<string, { tier: string; packageName: string }>
    expect(registry.metabase).toMatchObject({ tier: 'embedded', packageName: './metabase/index' })
  })

  it('keeps the embedded source compatible with Cloudflare Workers', () => {
    const source = readFileSync(new URL('../../../packages/core/src/integrations/metabase/index.ts', import.meta.url), 'utf8')
    expect(source).not.toMatch(/from ['"]node:/)
    expect(source).not.toMatch(/\bBuffer\b/)
    expect(source).not.toMatch(/\brequire\(/)
  })

  it('creates cards, dashboards, collections, and webhook channels through official API paths', async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ url: String(input), init })
      return jsonResponse({ ok: true, id: 1 })
    }) as typeof fetch

    await expect((await getIntegrationAction('metabase', 'create_card'))!.run({
      auth,
      propsValue: { card: { name: 'Revenue', dataset_query: { type: 'native' } } },
    })).resolves.toEqual({ ok: true, id: 1 })

    await expect((await getIntegrationAction('metabase', 'update_dashboard'))!.run({
      auth: { props: auth },
      propsValue: { dashboardId: '5', dashboard: { name: 'Exec' } },
    })).resolves.toEqual({ ok: true, id: 1 })

    await expect((await getIntegrationAction('metabase', 'create_collection'))!.run({
      auth,
      propsValue: { collection: { name: 'Finance' } },
    })).resolves.toEqual({ ok: true, id: 1 })

    await expect((await getIntegrationAction('metabase', 'create_channel'))!.run({
      auth,
      propsValue: { channel: { name: 'Weavz Webhook', type: 'webhook', details: { url: 'https://hooks.weavz.test/metabase' } } },
    })).resolves.toEqual({ ok: true, id: 1 })

    expect(requests.map(request => `${request.init?.method} ${new URL(request.url).pathname}`)).toEqual([
      'POST /api/card',
      'PUT /api/dashboard/5',
      'POST /api/collection',
      'POST /api/channel',
    ])
    expect(new Headers(requests[0].init?.headers).get('x-api-key')).toBe('mb-key')
    expect(JSON.parse(String(requests[3].init?.body))).toEqual({
      name: 'Weavz Webhook',
      type: 'webhook',
      details: { url: 'https://hooks.weavz.test/metabase' },
    })
  })

  it('runs native dataset queries and exports card results to the file service', async () => {
    const writes: Array<{ fileName: string; data: Uint8Array }> = []
    const requests: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ url: String(input), init })
      const path = new URL(String(input)).pathname
      if (path.endsWith('/api/card/42/query/csv')) return bytesResponse([1, 2, 3], 'text/csv')
      return jsonResponse({ data: { rows: [[1]] } })
    }) as typeof fetch

    await expect((await getIntegrationAction('metabase', 'execute_native_query'))!.run({
      auth,
      propsValue: {
        databaseId: 7,
        sql: 'select 1',
        parameters: [],
      },
    })).resolves.toEqual({ data: { rows: [[1]] } })

    await expect((await getIntegrationAction('metabase', 'export_card'))!.run({
      auth,
      propsValue: { cardId: '42', exportFormat: 'csv', parameters: [] },
      files: {
        write: async ({ fileName, data }: { fileName: string; data: Uint8Array }) => {
          writes.push({ fileName, data })
          return 'https://weavz.test/files/metabase-card-42.csv'
        },
      },
    } as any)).resolves.toEqual({ file: 'https://weavz.test/files/metabase-card-42.csv', sizeBytes: 3, exportFormat: 'csv' })

    expect(requests.map(request => `${request.init?.method} ${new URL(request.url).pathname}`)).toEqual([
      'POST /api/dataset/native',
      'POST /api/card/42/query/csv',
    ])
    expect(JSON.parse(String(requests[0].init?.body))).toEqual({
      database: 7,
      query: 'select 1',
    })
    expect(writes[0].fileName).toBe('metabase-card-42.csv')
    expect([...writes[0].data]).toEqual([1, 2, 3])
  })

  it('handles users, permission groups, notifications, alerts, and pulses', async () => {
    const requests: string[] = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push(`${init?.method ?? 'GET'} ${new URL(String(input)).pathname}`)
      return jsonResponse({ ok: true })
    }) as typeof fetch

    await (await getIntegrationAction('metabase', 'list_users'))!.run({ auth, propsValue: {} })
    await (await getIntegrationAction('metabase', 'create_permission_group'))!.run({ auth, propsValue: { group: { name: 'Finance' } } })
    await (await getIntegrationAction('metabase', 'send_notification'))!.run({ auth, propsValue: { notificationId: '9', payload: {} } })
    await (await getIntegrationAction('metabase', 'get_alert'))!.run({ auth, propsValue: { alertId: '3' } })
    await (await getIntegrationAction('metabase', 'test_pulse'))!.run({ auth, propsValue: { pulse: { name: 'Daily KPI' } } })

    expect(requests).toEqual([
      'GET /api/user',
      'POST /api/permissions/group',
      'POST /api/notification/9/send',
      'GET /api/alert/3',
      'POST /api/pulse/test',
    ])
  })

  it('receives alert webhooks with optional shared-secret filtering', async () => {
    const trigger = await getIntegrationTrigger('metabase', 'alert_webhook_received')
    const body = { alert_id: 1, card_id: 42, alert_name: 'Revenue crossed goal', sent_at: '2026-06-08T10:00:00Z' }

    await expect(trigger!.run({
      propsValue: { sharedSecret: 'secret', requireSharedSecret: true },
      payload: { body, query: { secret: 'wrong' } },
    })).resolves.toEqual([])

    await expect(trigger!.run({
      propsValue: { sharedSecret: 'secret', requireSharedSecret: true, cardId: '42' },
      payload: { body, query: { secret: 'secret' } },
    })).resolves.toEqual([{
      ...body,
      _dedupe_key: 'metabase:alert:1:2026-06-08T10:00:00Z',
      _shared_secret_verified: true,
    }])
  })

  it('polls cards and dashboards only after the initial baseline', async () => {
    const responses = [
      [{ id: 42, name: 'Revenue', updated_at: '2026-06-08T09:00:00Z' }],
      [{ id: 42, name: 'Revenue v2', updated_at: '2026-06-08T11:00:00Z' }],
      [{ id: 5, name: 'Exec', updated_at: '2026-06-08T09:00:00Z' }],
      [{ id: 5, name: 'Exec v2', updated_at: '2026-06-08T12:00:00Z' }],
    ]
    globalThis.fetch = vi.fn(async () => jsonResponse(responses.shift() ?? [])) as typeof fetch

    const cardStore = storeContext()
    const cardTrigger = await getIntegrationTrigger('metabase', 'card_updated')
    await expect(cardTrigger!.run({ auth, propsValue: {}, store: cardStore.contextStore })).resolves.toEqual([])
    await expect(cardTrigger!.run({ auth, propsValue: {}, store: cardStore.contextStore })).resolves.toEqual([{
      id: 42,
      name: 'Revenue v2',
      updated_at: '2026-06-08T11:00:00Z',
      _dedupe_key: 'metabase:card:42:2026-06-08T11:00:00Z',
    }])

    const dashboardStore = storeContext()
    const dashboardTrigger = await getIntegrationTrigger('metabase', 'dashboard_updated')
    await expect(dashboardTrigger!.run({ auth, propsValue: {}, store: dashboardStore.contextStore })).resolves.toEqual([])
    await expect(dashboardTrigger!.run({ auth, propsValue: {}, store: dashboardStore.contextStore })).resolves.toEqual([{
      id: 5,
      name: 'Exec v2',
      updated_at: '2026-06-08T12:00:00Z',
      _dedupe_key: 'metabase:dashboard:5:2026-06-08T12:00:00Z',
    }])
  })
})
