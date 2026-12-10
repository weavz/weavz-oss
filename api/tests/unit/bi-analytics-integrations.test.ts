import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  clearIntegrationCache,
  getIntegrationAction,
  getIntegrationMetadata,
  getIntegrationTrigger,
  registerEmbeddedIntegrations,
} from '@weavz/core/integrations'
import { apacheSuperset } from '../../../packages/core/src/integrations/apache-superset'
import { looker } from '../../../packages/core/src/integrations/looker'
import { microsoftPowerBi } from '../../../packages/core/src/integrations/microsoft-power-bi'
import { mode } from '../../../packages/core/src/integrations/mode'
import { tableau } from '../../../packages/core/src/integrations/tableau'

const originalFetch = globalThis.fetch

function jsonResponse(data: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(data), {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init.headers as Record<string, string> | undefined) },
  })
}

function textResponse(data: string, contentType = 'text/plain', init: ResponseInit = {}) {
  return new Response(data, {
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
      put: async (key: string, value: unknown) => { store.set(key, value) },
      delete: async (key: string) => { store.delete(key) },
    },
  }
}

function registerBiIntegrations() {
  registerEmbeddedIntegrations({
    'apache-superset': apacheSuperset,
    looker,
    'microsoft-power-bi': microsoftPowerBi,
    mode,
    tableau,
  })
}

describe('BI and analytics embedded integrations', () => {
  beforeAll(() => {
    registerBiIntegrations()
  })

  afterEach(() => {
    clearIntegrationCache()
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
    registerBiIntegrations()
  })

  it('registers scoped BI coverage without raw API passthrough actions', async () => {
    const expected: Record<string, { actions: string[]; triggers: string[] }> = {
      'apache-superset': {
        actions: [
          'validate_connection',
          'list_dashboards',
          'get_dashboard',
          'list_dashboard_datasets',
          'list_datasets',
          'get_dataset',
          'create_dataset',
          'update_dataset',
          'refresh_dataset',
          'list_charts',
          'get_chart',
          'run_sqllab_query',
        ],
        triggers: ['dashboard_created_or_updated', 'dataset_created_or_updated'],
      },
      looker: {
        actions: [
          'validate_connection',
          'search_content',
          'search_dashboards',
          'get_dashboard',
          'create_dashboard',
          'update_dashboard',
          'search_looks',
          'get_look',
          'run_saved_query',
          'run_inline_query',
          'create_dashboard_render_task',
          'get_render_task',
          'get_render_task_results',
          'run_scheduled_plan_once',
        ],
        triggers: ['dashboard_created_or_updated'],
      },
      'microsoft-power-bi': {
        actions: [
          'validate_connection',
          'list_workspaces',
          'list_dashboards',
          'get_dashboard',
          'list_reports',
          'get_report',
          'list_datasets',
          'get_dataset',
          'refresh_dataset',
          'get_refresh_history',
          'create_report_export',
          'get_report_export',
        ],
        triggers: ['dataset_refresh_status_changed'],
      },
      mode: {
        actions: [
          'validate_connection',
          'list_reports_for_space',
          'get_report',
          'update_report',
          'list_report_runs',
          'run_report',
          'list_queries',
          'get_query',
          'create_query',
          'update_query',
          'list_query_runs',
          'export_query_run_results',
          'get_dataset',
          'list_reports_for_dataset',
        ],
        triggers: ['report_created_or_updated'],
      },
      tableau: {
        actions: [
          'validate_connection',
          'list_workbooks',
          'get_workbook',
          'list_views',
          'get_view',
          'list_datasources',
          'get_datasource',
          'refresh_datasource',
          'refresh_workbook',
          'export_view_data',
          'export_view_pdf',
          'list_webhooks',
          'create_webhook',
        ],
        triggers: ['workbook_created_or_updated', 'datasource_created_or_updated'],
      },
    }

    for (const [name, shape] of Object.entries(expected)) {
      const metadata = await getIntegrationMetadata(name)
      expect(metadata).not.toBeNull()
      expect(Object.keys(metadata!.actions)).toEqual(shape.actions)
      expect(Object.keys(metadata!.triggers)).toEqual(shape.triggers)
      expect(Object.keys(metadata!.actions)).not.toContain('custom_api_call')
    }
  })

  it('uses Power BI v1.0 workspace paths and requires confirmation for dataset refreshes', async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ url: String(input), init })
      return jsonResponse({ value: [] }, { status: init?.method === 'POST' ? 202 : 200 })
    }) as typeof fetch

    await expect((await getIntegrationAction('microsoft-power-bi', 'list_reports'))!.run({
      auth: { access_token: 'power-bi-token' },
      propsValue: { workspaceId: 'group-1' },
    } as any)).resolves.toEqual({ value: [] })

    await expect((await getIntegrationAction('microsoft-power-bi', 'refresh_dataset'))!.run({
      auth: { props: { access_token: 'power-bi-token' } },
      propsValue: { workspaceId: 'group-1', datasetId: 'dataset-1', notifyOption: 'MailOnFailure' },
    } as any)).rejects.toThrow('Confirm Dataset Refresh')

    await expect((await getIntegrationAction('microsoft-power-bi', 'refresh_dataset'))!.run({
      auth: { props: { access_token: 'power-bi-token' } },
      propsValue: { workspaceId: 'group-1', datasetId: 'dataset-1', notifyOption: 'MailOnFailure', confirmRefresh: true },
    } as any)).resolves.toMatchObject({ value: [] })

    expect(requests.map(request => `${request.init?.method ?? 'GET'} ${new URL(request.url).pathname}`)).toEqual([
      'GET /v1.0/myorg/groups/group-1/reports',
      'POST /v1.0/myorg/groups/group-1/datasets/dataset-1/refreshes',
    ])
    expect(JSON.parse(String(requests[1].init?.body))).toEqual({ notifyOption: 'MailOnFailure' })
  })

  it('signs in to Tableau with PAT credentials before listing workbooks', async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ url: String(input), init })
      if (String(input).endsWith('/auth/signin')) {
        return jsonResponse({ credentials: { token: 'tableau-session', site: { id: 'site-1' }, user: { id: 'user-1' } } })
      }
      return jsonResponse({ workbooks: { workbook: [{ id: 'workbook-1', name: 'Executive' }] } })
    }) as typeof fetch

    await expect((await getIntegrationAction('tableau', 'list_workbooks'))!.run({
      auth: {
        props: {
          serverUrl: 'https://prod-useast-a.online.tableau.com',
          siteContentUrl: 'sales',
          personalAccessTokenName: 'weavz',
          personalAccessTokenSecret: 'secret',
          apiVersion: '3.29',
        },
      },
      propsValue: { pageSize: 5, pageNumber: 1 },
    } as any)).resolves.toEqual({ workbooks: { workbook: [{ id: 'workbook-1', name: 'Executive' }] } })

    expect(requests.map(request => `${request.init?.method ?? 'GET'} ${new URL(request.url).pathname}`)).toEqual([
      'POST /api/3.29/auth/signin',
      'GET /api/3.29/sites/site-1/workbooks',
    ])
    expect(new URL(requests[1].url).searchParams.get('pageSize')).toBe('5')
    expect(new Headers(requests[1].init?.headers).get('x-tableau-auth')).toBe('tableau-session')
  })

  it('exchanges Looker API key credentials and searches dashboards through API 4.0', async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ url: String(input), init })
      if (String(input).endsWith('/api/4.0/login')) return jsonResponse({ access_token: 'looker-token' })
      return jsonResponse([{ id: 'dash-1', title: 'Executive Dashboard' }])
    }) as typeof fetch

    await expect((await getIntegrationAction('looker', 'search_dashboards'))!.run({
      auth: { props: { baseUrl: 'https://company.cloud.looker.com', keyId: 'key-id', keySecret: 'key-secret' } },
      propsValue: { title: 'Executive', limit: 10, sorts: 'updated_at desc' },
    } as any)).resolves.toEqual([{ id: 'dash-1', title: 'Executive Dashboard' }])

    expect(requests.map(request => `${request.init?.method ?? 'GET'} ${new URL(request.url).pathname}`)).toEqual([
      'POST /api/4.0/login',
      'GET /api/4.0/dashboards/search',
    ])
    expect(String(requests[0].init?.body)).toContain(`${['client', 'id'].join('_')}=key-id`)
    expect(new Headers(requests[1].init?.headers).get('authorization')).toBe('Bearer looker-token')
    expect(new URL(requests[1].url).searchParams.get('title')).toBe('Executive')
  })

  it('uses Mode Basic auth for report runs and exports query run results', async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ url: String(input), init })
      return String(input).endsWith('.csv') ? textResponse('col\n1', 'text/csv') : jsonResponse({ token: 'run-1' })
    }) as typeof fetch

    const auth = { props: { baseUrl: 'https://app.mode.com', account: 'workspace', apiToken: 'token', apiSecret: 'secret' } }
    await expect((await getIntegrationAction('mode', 'run_report'))!.run({
      auth,
      propsValue: { reportToken: 'report-1', parameters: { region: 'emea' } },
    } as any)).resolves.toEqual({ token: 'run-1' })

    await expect((await getIntegrationAction('mode', 'export_query_run_results'))!.run({
      auth,
      propsValue: { reportToken: 'report-1', runToken: 'run-1', queryRunToken: 'query-run-1', format: 'csv' },
    } as any)).resolves.toEqual({ body: 'col\n1', mimeType: 'text/csv' })

    expect(requests.map(request => `${request.init?.method ?? 'GET'} ${new URL(request.url).pathname}`)).toEqual([
      'POST /api/workspace/reports/report-1/runs',
      'GET /api/workspace/reports/report-1/runs/run-1/query_runs/query-run-1/results/content.csv',
    ])
    expect(new Headers(requests[0].init?.headers).get('authorization')).toBe(`Basic ${btoa('token:secret')}`)
  })

  it('keeps Superset SQL Lab execution read-only and sends bearer/CSRF headers', async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ url: String(input), init })
      return jsonResponse({ result: { data: [{ count: 1 }] } })
    }) as typeof fetch

    const action = await getIntegrationAction('apache-superset', 'run_sqllab_query')
    const auth = { props: { baseUrl: 'https://superset.example.com', accessToken: 'superset-token', csrfToken: 'csrf-token' } }

    await expect(action!.run({
      auth,
      propsValue: { databaseId: 3, sql: 'DELETE FROM orders', limit: 10 },
    } as any)).rejects.toThrow('read-only')

    await expect(action!.run({
      auth,
      propsValue: { databaseId: 3, sql: 'select count(*) from orders', limit: 10 },
    } as any)).resolves.toEqual({ result: { data: [{ count: 1 }] } })

    expect(requests.map(request => `${request.init?.method ?? 'GET'} ${new URL(request.url).pathname}`)).toEqual([
      'POST /api/v1/sqllab/execute/',
    ])
    const headers = new Headers(requests[0].init?.headers)
    expect(headers.get('authorization')).toBe('Bearer superset-token')
    expect(headers.get('x-csrftoken')).toBe('csrf-token')
  })

  it('emits Power BI dataset refresh status changes after the polling baseline', async () => {
    const responses = [
      jsonResponse({ value: [{ requestId: 'refresh-1', status: 'Unknown', startTime: '2026-06-21T10:00:00Z' }] }),
      jsonResponse({ value: [{ requestId: 'refresh-1', status: 'Failed', startTime: '2026-06-21T10:00:00Z' }] }),
    ]
    globalThis.fetch = vi.fn(async () => responses.shift() ?? jsonResponse({ value: [] })) as typeof fetch
    const trigger = await getIntegrationTrigger('microsoft-power-bi', 'dataset_refresh_status_changed')
    const { contextStore } = storeContext()

    const context = {
      auth: 'power-bi-token',
      propsValue: { workspaceId: 'group-1', datasetId: 'dataset-1', statuses: ['Failed'], top: 5 },
      store: contextStore,
    }

    await expect(trigger!.run(context as any)).resolves.toEqual([])
    await expect(trigger!.run(context as any)).resolves.toEqual([
      {
        requestId: 'refresh-1',
        status: 'Failed',
        startTime: '2026-06-21T10:00:00Z',
        _dedupe_key: 'power-bi:dataset-refresh:refresh-1:Failed',
      },
    ])
  })
})
