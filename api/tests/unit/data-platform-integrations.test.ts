import { readFileSync } from 'node:fs'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  clearIntegrationCache,
  getIntegrationAction,
  getIntegrationMetadata,
  getIntegrationTrigger,
  registerEmbeddedIntegrations,
} from '@weavz/core/integrations'
import { confluentCloud } from '../../../packages/core/src/integrations/confluent-cloud'
import { databricks } from '../../../packages/core/src/integrations/databricks'
import { dbtCloud } from '../../../packages/core/src/integrations/dbt-cloud'
import { elasticsearch } from '../../../packages/core/src/integrations/elasticsearch'
import { opensearch } from '../../../packages/core/src/integrations/opensearch'
import { redpanda } from '../../../packages/core/src/integrations/redpanda'

const originalFetch = globalThis.fetch

const embeddedDataPlatformIntegrations = {
  'confluent-cloud': confluentCloud,
  databricks,
  'dbt-cloud': dbtCloud,
  elasticsearch,
  opensearch,
  redpanda,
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
    get: async (key: string) => store.get(key),
    put: async (key: string, value: unknown) => { store.set(key, value); return value },
    delete: async (key: string) => { const value = store.get(key); store.delete(key); return value },
  }
}

function expectInitialsFallback(logoUrl: string | undefined) {
  expect(logoUrl).toBe('')
}

describe('Wave 7 data platform integrations', () => {
  beforeAll(() => {
    registerEmbeddedIntegrations(embeddedDataPlatformIntegrations)
  })

  afterEach(() => {
    clearIntegrationCache()
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
    registerEmbeddedIntegrations(embeddedDataPlatformIntegrations)
  })

  it('registers expanded action and polling trigger coverage', async () => {
    const opensearchMetadata = await getIntegrationMetadata('opensearch')
    const redpandaMetadata = await getIntegrationMetadata('redpanda')
    const elasticsearchMetadata = await getIntegrationMetadata('elasticsearch')
    const confluentMetadata = await getIntegrationMetadata('confluent-cloud')
    const databricksMetadata = await getIntegrationMetadata('databricks')
    const dbtCloudMetadata = await getIntegrationMetadata('dbt-cloud')

    expect(Object.keys(opensearchMetadata!.actions)).toEqual(expect.arrayContaining([
      'list_indices',
      'create_index',
      'delete_index',
      'search_documents',
      'index_document',
      'delete_document',
    ]))
    expect(Object.keys(opensearchMetadata!.triggers)).toEqual(['search_results_changed'])
    expectInitialsFallback(opensearchMetadata!.logoUrl)

    expect(Object.keys(redpandaMetadata!.actions)).toEqual(expect.arrayContaining([
      'list_topics',
      'create_topic',
      'delete_topic',
      'list_connectors',
      'create_connector',
      'get_connector_status',
      'restart_connector',
    ]))
    expect(Object.keys(redpandaMetadata!.triggers)).toEqual(['connector_status_changed', 'topic_list_changed'])
    expectInitialsFallback(redpandaMetadata!.logoUrl)

    expect(Object.keys(elasticsearchMetadata!.actions)).toEqual(expect.arrayContaining([
      'search_documents',
      'index_document',
      'update_document',
      'delete_document',
    ]))
    expect(Object.keys(elasticsearchMetadata!.triggers)).toEqual(['search_results_changed'])
    expectInitialsFallback(elasticsearchMetadata!.logoUrl)

    expect(Object.keys(confluentMetadata!.actions)).toEqual(expect.arrayContaining([
      'list_topics',
      'create_topic',
      'delete_topic',
      'list_connectors',
      'create_connector',
      'get_connector_status',
      'delete_connector',
    ]))
    expect(Object.keys(confluentMetadata!.triggers)).toEqual(['kafka_cluster_status_changed', 'connector_status_changed'])

    expect(Object.keys(databricksMetadata!.triggers)).toEqual(['job_run_state_changed', 'latest_job_run_finished'])
    expect(Object.keys(dbtCloudMetadata!.actions)).toEqual(expect.arrayContaining(['list_environments', 'get_environment']))
  })

  it('keeps touched embedded sources compatible with Cloudflare Workers', () => {
    for (const integrationName of ['confluent-cloud', 'databricks', 'dbt-cloud', 'elasticsearch', 'opensearch', 'redpanda']) {
      const source = readFileSync(new URL(`../../../packages/core/src/integrations/${integrationName}/index.ts`, import.meta.url), 'utf8')
      expect(source).not.toMatch(/from ['"]node:/)
      expect(source).not.toMatch(/\bBuffer\b/)
      expect(source).not.toMatch(/\brequire\(/)
      expect(source).not.toMatch(/cdn\.activepieces\.com/)
    }
  })

  it('requires exact confirmation before deleting Redpanda topics', async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ url: String(input), init })
      const url = new URL(String(input))
      if (url.hostname === 'auth.prd.cloud.redpanda.com') return jsonResponse({ access_token: 'rp-token' })
      return jsonResponse({ success: true })
    }) as typeof fetch

    const action = await getIntegrationAction('redpanda', 'delete_topic')
    const auth = {
      access_token: 'rp-token',
      props: {
        dataplaneUrl: 'https://api-abc.use1.cloud.redpanda.com',
      },
    }

    await expect(action!.run({
      auth,
      propsValue: { topicName: 'orders', confirmTopicName: 'wrong' },
    } as any)).rejects.toThrow('Confirm Topic Name must exactly match orders')
    expect(requests).toHaveLength(0)

    await expect(action!.run({
      auth,
      propsValue: { topicName: 'orders', confirmTopicName: 'orders' },
    } as any)).resolves.toEqual({ success: true })

    expect(requests).toHaveLength(1)
    expect(`${requests[0].init?.method} ${new URL(requests[0].url).pathname}`).toBe('DELETE /v1/topics/orders')
    expect(new Headers(requests[0].init?.headers).get('authorization')).toBe('Bearer rp-token')
  })

  it('requires exact confirmation before deleting Elasticsearch documents', async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ url: String(input), init })
      return jsonResponse({ result: 'deleted' })
    }) as typeof fetch

    const action = await getIntegrationAction('elasticsearch', 'delete_document')
    const auth = { props: { baseUrl: 'https://search.example.elastic-cloud.com', apiKey: 'es-key' } }

    await expect(action!.run({
      auth,
      propsValue: { index: 'logs', documentId: 'doc-1', confirmDocumentId: 'doc-2' },
    } as any)).rejects.toThrow('Confirm Document ID must exactly match doc-1')
    expect(requests).toHaveLength(0)

    await expect(action!.run({
      auth,
      propsValue: { index: 'logs', documentId: 'doc-1', confirmDocumentId: 'doc-1' },
    } as any)).resolves.toEqual({ result: 'deleted' })

    expect(`${requests[0].init?.method} ${new URL(requests[0].url).pathname}`).toBe('DELETE /logs/_doc/doc-1')
    expect(new Headers(requests[0].init?.headers).get('authorization')).toBe('ApiKey es-key')
  })

  it('routes Confluent topic actions through the Kafka REST endpoint and credentials', async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ url: String(input), init })
      return jsonResponse({ data: [{ topic_name: 'orders' }] })
    }) as typeof fetch

    const action = await getIntegrationAction('confluent-cloud', 'list_topics')
    await expect(action!.run({
      auth: {
        props: {
          apiKey: 'cloud-key',
          apiSecret: 'cloud-secret',
          kafkaRestEndpoint: 'https://pkc-123.us-central1.gcp.confluent.cloud',
          kafkaApiKey: 'kafka-key',
          kafkaApiSecret: 'kafka-secret',
        },
      },
      propsValue: { clusterId: 'lkc-123', pageSize: 5 },
    } as any)).resolves.toEqual({ data: [{ topic_name: 'orders' }] })

    const url = new URL(requests[0].url)
    expect(url.origin).toBe('https://pkc-123.us-central1.gcp.confluent.cloud')
    expect(url.pathname).toBe('/kafka/v3/clusters/lkc-123/topics')
    expect(url.searchParams.get('page_size')).toBe('5')
    expect(new Headers(requests[0].init?.headers).get('authorization')).toBe(`Basic ${btoa('kafka-key:kafka-secret')}`)
  })

  it('polls Databricks for newly completed job runs', async () => {
    const responses = [
      { runs: [{ run_id: 100, state: { life_cycle_state: 'TERMINATED', result_state: 'SUCCESS' } }] },
      { runs: [{ run_id: 101, state: { life_cycle_state: 'TERMINATED', result_state: 'FAILED' } }] },
    ]
    const requests: string[] = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      requests.push(new URL(String(input)).pathname)
      return jsonResponse(responses.shift() ?? { runs: [] })
    }) as typeof fetch

    const trigger = await getIntegrationTrigger('databricks', 'latest_job_run_finished')
    const context = {
      auth: { props: { workspaceUrl: 'https://dbc-123.cloud.databricks.com', token: 'pat-token' } },
      propsValue: { jobId: '42' },
      store: storeContext(),
    }

    await trigger!.onEnable(context as any)
    await expect(trigger!.run(context as any)).resolves.toEqual([
      { run_id: 101, state: { life_cycle_state: 'TERMINATED', result_state: 'FAILED' } },
    ])
    expect(requests).toEqual(['/api/2.2/jobs/runs/list', '/api/2.2/jobs/runs/list'])
  })
})
