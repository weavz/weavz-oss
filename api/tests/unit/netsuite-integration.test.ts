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
import { netsuite } from '../../../packages/core/src/integrations/netsuite'

const originalFetch = globalThis.fetch

const auth = {
  props: {
    accountId: '1234567_SB1',
    accessToken: 'netsuite-token',
  },
}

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
      put: async (key: string, value: unknown) => { store.set(key, value); return value },
      delete: async (key: string) => { const value = store.get(key); store.delete(key); return value },
    },
  }
}

describe('NetSuite embedded integration', () => {
  beforeAll(() => {
    registerEmbeddedIntegrations({ netsuite })
  })

  afterEach(() => {
    clearIntegrationCache()
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
    registerEmbeddedIntegrations({ netsuite })
  })

  it('registers source-gated NetSuite REST, SuiteQL, dataset, and trigger coverage', async () => {
    const metadata = await getIntegrationMetadata('netsuite')

    expect(metadata).not.toBeNull()
    expect(metadata!.displayName).toBe('NetSuite')
    expect(metadata!.auth?.type).toBe('CUSTOM_AUTH')
    expect(Object.keys(metadata!.actions)).toEqual([
      'test_connection',
      'get_metadata_catalog',
      'list_records',
      'get_record',
      'create_record',
      'update_record',
      'replace_record',
      'upsert_record_by_external_id',
      'delete_record',
      'transform_record',
      'execute_record_action',
      'run_suiteql',
      'list_datasets',
      'execute_dataset',
      'get_customer',
      'create_customer',
      'update_customer',
      'get_vendor',
      'create_vendor',
      'get_sales_order',
      'create_sales_order',
      'get_invoice',
      'create_invoice',
      'get_purchase_order',
      'create_purchase_order',
      'get_inventory_item',
      'create_journal_entry',
      'custom_api_call',
    ])
    expect(Object.keys(metadata!.triggers)).toEqual([
      'suiteql_rows_changed',
      'record_rows_changed',
      'restlet_webhook_received',
    ])

    const registry = registryJson as Record<string, { tier: string; packageName: string }>
    expect(registry.netsuite).toMatchObject({ tier: 'embedded', packageName: './netsuite/index' })
  })

  it('keeps the embedded source compatible with Cloudflare Workers', () => {
    const source = readFileSync(new URL('../../../packages/core/src/integrations/netsuite/index.ts', import.meta.url), 'utf8')
    expect(source).not.toMatch(/from ['"]node:/)
    expect(source).not.toMatch(/\bBuffer\b/)
    expect(source).not.toMatch(/\brequire\(/)
    expect(source).not.toContain('@activepieces/piece-netsuite')
  })

  it('uses account-specific SuiteTalk REST domains and official record paths', async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ url: String(input), init })
      return jsonResponse({ ok: true })
    }) as typeof fetch

    await expect((await getIntegrationAction('netsuite', 'test_connection'))!.run({
      auth,
      propsValue: {},
    })).resolves.toEqual({ ok: true })

    await expect((await getIntegrationAction('netsuite', 'list_records'))!.run({
      auth,
      propsValue: { recordType: 'customer', q: 'email IS_NOT_EMPTY', limit: 50, offset: 0 },
    })).resolves.toEqual({ ok: true })

    await expect((await getIntegrationAction('netsuite', 'upsert_record_by_external_id'))!.run({
      auth,
      propsValue: { recordType: 'customer', externalId: 'crm-123', record: { companyName: 'Acme' } },
    })).resolves.toEqual({ ok: true })

    await expect((await getIntegrationAction('netsuite', 'delete_record'))!.run({
      auth,
      propsValue: { recordType: 'customer', recordId: '123' },
    })).resolves.toEqual({ ok: true })

    expect(requests.map(request => `${request.init?.method ?? 'GET'} ${new URL(request.url).host}${new URL(request.url).pathname}`)).toEqual([
      'GET 1234567-sb1.suitetalk.api.netsuite.com/services/rest/system/v1/serverTime',
      'GET 1234567-sb1.suitetalk.api.netsuite.com/services/rest/record/v1/customer',
      'PUT 1234567-sb1.suitetalk.api.netsuite.com/services/rest/record/v1/customer/eid%3Acrm-123',
      'DELETE 1234567-sb1.suitetalk.api.netsuite.com/services/rest/record/v1/customer/123',
    ])
    expect(new URL(requests[1].url).searchParams.get('q')).toBe('email IS_NOT_EMPTY')
    expect(new URL(requests[1].url).searchParams.get('limit')).toBe('50')
    expect(new Headers(requests[0].init?.headers).get('authorization')).toBe('Bearer netsuite-token')
    expect(JSON.parse(String(requests[2].init?.body))).toEqual({ companyName: 'Acme' })
  })

  it('runs metadata, SuiteQL, datasets, transforms, actions, and typed wrappers', async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ url: String(input), init })
      return jsonResponse({ ok: true, items: [] })
    }) as typeof fetch

    await expect((await getIntegrationAction('netsuite', 'get_metadata_catalog'))!.run({
      auth,
      propsValue: { select: 'customer,salesOrder', responseFormat: 'swagger' },
    })).resolves.toMatchObject({ ok: true })

    await expect((await getIntegrationAction('netsuite', 'run_suiteql'))!.run({
      auth,
      propsValue: { query: 'SELECT id FROM customer ORDER BY id', limit: 10, offset: 0 },
    })).resolves.toMatchObject({ ok: true })

    await expect((await getIntegrationAction('netsuite', 'execute_dataset'))!.run({
      auth,
      propsValue: { datasetId: 'custdataset_sales', limit: 25, offset: 0 },
    })).resolves.toMatchObject({ ok: true })

    await expect((await getIntegrationAction('netsuite', 'transform_record'))!.run({
      auth,
      propsValue: { sourceRecordType: 'salesOrder', sourceRecordId: '101', targetRecordType: 'invoice', record: { memo: 'Ship complete' } },
    })).resolves.toMatchObject({ ok: true })

    await expect((await getIntegrationAction('netsuite', 'execute_record_action'))!.run({
      auth,
      propsValue: { recordType: 'salesOrder', recordId: '101', actionName: 'approve', body: { memo: 'Approved' } },
    })).resolves.toMatchObject({ ok: true })

    await expect((await getIntegrationAction('netsuite', 'create_sales_order'))!.run({
      auth,
      propsValue: { record: { entity: { id: '123' }, item: { items: [] } } },
    })).resolves.toMatchObject({ ok: true })

    expect(requests.map(request => `${request.init?.method ?? 'GET'} ${new URL(request.url).pathname}`)).toEqual([
      'GET /services/rest/record/v1/metadata-catalog',
      'POST /services/rest/query/v1/suiteql',
      'GET /services/rest/query/v1/dataset/custdataset_sales/result',
      'POST /services/rest/record/v1/salesOrder/101/!transform/invoice',
      'POST /services/rest/record/v1/salesOrder/101/@approve',
      'POST /services/rest/record/v1/salesOrder',
    ])
    expect(new Headers(requests[0].init?.headers).get('accept')).toBe('application/swagger+json')
    expect(new Headers(requests[1].init?.headers).get('prefer')).toBe('transient')
    expect(JSON.parse(String(requests[1].init?.body))).toEqual({ q: 'SELECT id FROM customer ORDER BY id' })
    await expect((await getIntegrationAction('netsuite', 'run_suiteql'))!.run({
      auth,
      propsValue: { query: 'SELECT id FROM customer', offset: 100, requireOrderByForPaging: true },
    })).rejects.toThrow('ORDER BY')
  })

  it('polls SuiteQL rows after an initial baseline', async () => {
    const responses = [
      jsonResponse({ items: [{ id: '123', lastmodifieddate: '2026-06-08T10:00:00Z' }] }),
      jsonResponse({ items: [{ id: '123', lastmodifieddate: '2026-06-08T10:05:00Z' }] }),
    ]
    globalThis.fetch = vi.fn(async () => responses.shift() ?? jsonResponse({ items: [] })) as typeof fetch

    const trigger = await getIntegrationTrigger('netsuite', 'suiteql_rows_changed')
    const { contextStore } = storeContext()
    const context = {
      auth,
      propsValue: {
        query: 'SELECT id, lastmodifieddate FROM customer ORDER BY lastmodifieddate, id',
        idField: 'id',
        markerField: 'lastmodifieddate',
        limit: 100,
      },
      store: contextStore,
    }

    await expect(trigger!.run(context as any)).resolves.toEqual([])
    await expect(trigger!.run(context as any)).resolves.toEqual([
      {
        id: '123',
        lastmodifieddate: '2026-06-08T10:05:00Z',
        _dedupe_key: 'netsuite:suiteqlRows:123:2026-06-08T10:05:00Z',
      },
    ])
  })

  it('receives customer-deployed SuiteScript/RESTlet webhooks with optional shared-secret checking', async () => {
    const trigger = await getIntegrationTrigger('netsuite', 'restlet_webhook_received')
    const context = {
      propsValue: {
        eventType: 'afterSubmit',
        sharedSecret: 'suite-secret',
        requireSharedSecret: true,
      },
      payload: {
        headers: { 'x-weavz-secret': 'suite-secret' },
        body: {
          eventType: 'afterSubmit',
          recordType: 'customer',
          id: '123',
          lastModifiedDate: '2026-06-08T10:00:00Z',
        },
      },
      store: storeContext().contextStore,
      webhookUrl: 'https://hooks.weavz.test/netsuite',
    }

    await expect(trigger!.run({ ...context, payload: { body: context.payload.body } } as any)).resolves.toEqual([])
    await expect(trigger!.run(context as any)).resolves.toEqual([
      {
        eventType: 'afterSubmit',
        recordType: 'customer',
        id: '123',
        lastModifiedDate: '2026-06-08T10:00:00Z',
        _dedupe_key: 'netsuite:webhook:customer:123:2026-06-08T10:00:00Z',
        _shared_secret_verified: true,
      },
    ])
  })
})
