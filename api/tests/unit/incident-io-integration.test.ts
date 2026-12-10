import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  clearIntegrationCache,
  getIntegrationAction,
  getIntegrationMetadata,
  getIntegrationTrigger,
  registerEmbeddedIntegrations,
} from '@weavz/core/integrations'
import { incidentIo } from '../../../packages/core/src/integrations/incident-io'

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

describe('incident.io embedded integration', () => {
  beforeAll(() => {
    registerEmbeddedIntegrations({ 'incident-io': incidentIo })
  })

  afterEach(() => {
    clearIntegrationCache()
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
    registerEmbeddedIntegrations({ 'incident-io': incidentIo })
  })

  it('registers focused incident operations and webhook triggers', async () => {
    const metadata = await getIntegrationMetadata('incident-io')

    expect(metadata).not.toBeNull()
    expect(metadata!.displayName).toBe('incident.io')
    expect(Object.keys(metadata!.actions)).toEqual([
      'validate_connection',
      'list_incidents',
      'search_incidents',
      'get_incident',
      'list_severities',
      'list_incident_statuses',
      'list_incident_types',
      'list_users',
      'create_incident',
      'edit_incident',
      'list_incident_updates',
      'list_actions',
      'get_action',
      'list_follow_ups',
      'get_follow_up',
    ])
    expect(Object.keys(metadata!.triggers)).toEqual([
      'webhook_event_received',
      'incident_created',
      'incident_updated',
      'incident_status_updated',
    ])
  })

  it('lists incidents with current V2 filters, bearer auth, and capped pagination', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return jsonResponse({ incidents: [{ id: 'inc_1' }], pagination_meta: { after: 'inc_1' } })
    }) as typeof fetch

    const action = await getIntegrationAction('incident-io', 'list_incidents')
    const result = await action!.run({
      auth: { apiKey: 'inc_test' },
      propsValue: {
        pageSize: 999,
        after: 'inc_0',
        sortBy: 'created_at_oldest_first',
        filterMode: 'any',
        statusId: 'status_1',
        statusOperator: 'not_in',
        statusCategory: 'live',
        severityId: 'sev_1',
        severityOperator: 'gte',
        incidentTypeId: 'type_1',
        incidentTypeOperator: 'one_of',
        mode: 'test',
        createdAtGte: '2026-01-01',
        updatedAtDateRange: '2026-01-01~2026-01-31',
      },
    })

    const url = new URL(requestUrl)
    expect(result).toEqual({ incidents: [{ id: 'inc_1' }], pagination_meta: { after: 'inc_1' } })
    expect(url.origin).toBe('https://api.incident.io')
    expect(url.pathname).toBe('/v2/incidents')
    expect(url.searchParams.get('page_size')).toBe('250')
    expect(url.searchParams.get('after')).toBe('inc_0')
    expect(url.searchParams.get('sort_by')).toBe('created_at_oldest_first')
    expect(url.searchParams.get('filter_mode')).toBe('any')
    expect(url.searchParams.get('status[not_in]')).toBe('status_1')
    expect(url.searchParams.get('status_category[one_of]')).toBe('live')
    expect(url.searchParams.get('severity[gte]')).toBe('sev_1')
    expect(url.searchParams.get('incident_type[one_of]')).toBe('type_1')
    expect(url.searchParams.get('mode[one_of]')).toBe('test')
    expect(url.searchParams.get('created_at[gte]')).toBe('2026-01-01')
    expect(url.searchParams.get('updated_at[date_range]')).toBe('2026-01-01~2026-01-31')
    expect(requestInit?.method).toBe('GET')
    expect((requestInit?.headers as Record<string, string>).Authorization).toBe('Bearer inc_test')
    expect((requestInit?.headers as Record<string, string>).Accept).toBe('application/json')
    expect((requestInit?.headers as Record<string, string>)['Content-Type']).toBeUndefined()
  })

  it('creates incidents with official required fields and optional operational fields', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return jsonResponse({ incident: { id: 'inc_1', reference: 'INC-1' } })
    }) as typeof fetch

    const action = await getIntegrationAction('incident-io', 'create_incident')
    const result = await action!.run({
      auth: { apiKey: 'inc_test' },
      propsValue: {
        idempotencyKey: 'alert-uuid',
        visibility: 'public',
        summary: 'Checkout errors increased.',
        mode: 'standard',
        severityId: 'sev_1',
        incidentTypeId: 'type_1',
        incidentStatusId: 'status_1',
        customFieldEntries: [{ custom_field_id: 'cf_1', values: [{ value_text: 'payments' }] }],
        retrospectiveIncidentOptions: { external_id: 123 },
      },
    })

    const body = JSON.parse(String(requestInit?.body)) as Record<string, unknown>
    expect(result).toEqual({ incident: { id: 'inc_1', reference: 'INC-1' } })
    expect(requestUrl).toBe('https://api.incident.io/v2/incidents')
    expect(requestInit?.method).toBe('POST')
    expect((requestInit?.headers as Record<string, string>)['Content-Type']).toBe('application/json')
    expect(body).toEqual({
      idempotency_key: 'alert-uuid',
      visibility: 'public',
      summary: 'Checkout errors increased.',
      mode: 'standard',
      severity_id: 'sev_1',
      incident_type_id: 'type_1',
      incident_status_id: 'status_1',
      custom_field_entries: [{ custom_field_id: 'cf_1', values: [{ value_text: 'payments' }] }],
      retrospective_incident_options: { external_id: 123 },
    })
    expect(body).not.toHaveProperty('client_id')
    expect(body).not.toHaveProperty('client_secret')
  })

  it('edits only provided incident fields and validates empty edits', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return jsonResponse({ incident: { id: 'inc/1', summary: 'Mitigated' } })
    }) as typeof fetch

    const action = await getIntegrationAction('incident-io', 'edit_incident')
    await expect(action!.run({
      auth: { apiKey: 'inc_test' },
      propsValue: { incidentId: 'inc/1' },
    })).rejects.toThrow('At least one incident field must be provided.')

    const result = await action!.run({
      auth: { apiKey: 'inc_test' },
      propsValue: {
        incidentId: 'inc/1',
        summary: 'Mitigated',
        severityId: 'sev_2',
      },
    })

    const body = JSON.parse(String(requestInit?.body)) as Record<string, unknown>
    expect(result).toEqual({ incident: { id: 'inc/1', summary: 'Mitigated' } })
    expect(requestUrl).toBe('https://api.incident.io/v2/incidents/inc%2F1/actions/edit')
    expect(requestInit?.method).toBe('POST')
    expect(body).toEqual({
      incident: {
        summary: 'Mitigated',
        severity_id: 'sev_2',
      },
      notify_incident_channel: false,
    })
  })

  it('surfaces incident.io API errors with provider messages', async () => {
    globalThis.fetch = vi.fn(async () => jsonResponse({
      errors: [
        { code: 'invalid_request', message: 'Visibility is required' },
      ],
    }, { status: 400 })) as typeof fetch

    const action = await getIntegrationAction('incident-io', 'create_incident')
    await expect(action!.run({
      auth: { apiKey: 'inc_test' },
      propsValue: { idempotencyKey: 'dup', visibility: 'public' },
    })).rejects.toThrow('incident.io API error (400): Visibility is required')
  })

  it('filters incident webhook events and adds stable dedupe keys', async () => {
    const { store, contextStore } = storeContext()
    const trigger = await getIntegrationTrigger('incident-io', 'incident_created')

    await trigger!.onEnable!({
      store: contextStore,
      webhookUrl: 'https://weavz.test/hooks/incident',
      propsValue: {},
    } as any)

    expect(store.get('webhookUrl')).toBe('https://weavz.test/hooks/incident')

    const accepted = await trigger!.run({
      payload: {
        body: {
          event_type: 'private_incident.incident_created_v2',
          'private_incident.incident_created_v2': { id: 'inc_1' },
        },
      },
      propsValue: { resourceId: 'inc_1' },
    } as any)

    const rejected = await trigger!.run({
      payload: {
        body: {
          event_type: 'public_incident.incident_updated_v2',
          'public_incident.incident_updated_v2': { id: 'inc_1' },
        },
      },
      propsValue: { resourceId: 'inc_1' },
    } as any)

    expect(accepted).toEqual([{
      event_type: 'private_incident.incident_created_v2',
      'private_incident.incident_created_v2': { id: 'inc_1' },
      _dedupe_key: 'private_incident.incident_created_v2:inc_1',
    }])
    expect(rejected).toEqual([])

    await trigger!.onDisable!({ store: contextStore, propsValue: {} } as any)
    expect(store.has('webhookUrl')).toBe(false)
  })

  it('filters status-updated webhooks by the nested incident ID shape', async () => {
    const trigger = await getIntegrationTrigger('incident-io', 'incident_status_updated')

    const accepted = await trigger!.run({
      payload: {
        body: {
          event_type: 'public_incident.incident_status_updated_v2',
          'public_incident.incident_status_updated_v2': {
            incident: { id: 'inc_2', reference: 'INC-2' },
            incident_status: { id: 'status_closed', category: 'closed' },
          },
        },
      },
      propsValue: { resourceId: 'inc_2' },
    } as any)

    const rejected = await trigger!.run({
      payload: {
        body: {
          event_type: 'public_incident.incident_status_updated_v2',
          'public_incident.incident_status_updated_v2': {
            incident: { id: 'inc_3', reference: 'INC-3' },
            incident_status: { id: 'status_closed', category: 'closed' },
          },
        },
      },
      propsValue: { resourceId: 'inc_2' },
    } as any)

    expect(accepted).toEqual([{
      event_type: 'public_incident.incident_status_updated_v2',
      'public_incident.incident_status_updated_v2': {
        incident: { id: 'inc_2', reference: 'INC-2' },
        incident_status: { id: 'status_closed', category: 'closed' },
      },
      _dedupe_key: 'public_incident.incident_status_updated_v2:inc_2',
    }])
    expect(rejected).toEqual([])
  })
})
