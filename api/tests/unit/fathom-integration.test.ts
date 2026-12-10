import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  clearIntegrationCache,
  getIntegrationAction,
  getIntegrationMetadata,
  getIntegrationTrigger,
  registerEmbeddedIntegrations,
} from '@weavz/core/integrations'
import { fathom } from '../../../packages/core/src/integrations/fathom'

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

describe('Fathom embedded integration', () => {
  beforeAll(() => {
    registerEmbeddedIntegrations({ fathom })
  })

  afterEach(() => {
    clearIntegrationCache()
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
    registerEmbeddedIntegrations({ fathom })
  })

  it('registers meeting actions and webhook triggers', async () => {
    const metadata = await getIntegrationMetadata('fathom')

    expect(metadata).not.toBeNull()
    expect(metadata!.displayName).toBe('Fathom')
    expect(Object.keys(metadata!.actions)).toEqual([
      'validate_connection',
      'list_meetings',
      'find_meetings',
      'get_recording_summary',
      'get_recording_transcript',
      'list_meeting_types',
      'list_teams',
      'list_team_members',
    ])
    expect(Object.keys(metadata!.triggers)).toEqual([
      'webhook_event_received',
      'new_meeting_content_ready',
    ])
  })

  it('lists meetings with official filters, array parameters, and X-Api-Key auth', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return jsonResponse({ items: [{ recording_id: 123, title: 'QBR' }], next_cursor: 'cursor_2', limit: 10 })
    }) as typeof fetch

    const action = await getIntegrationAction('fathom', 'list_meetings')
    const result = await action!.run({
      auth: { apiKey: 'fathom_test' },
      propsValue: {
        calendarInviteeDomains: ['acme.com', 'client.com'],
        calendarInviteeDomainsType: 'one_or_more_external',
        createdAfter: '2026-01-01T00:00:00Z',
        createdBefore: '2026-02-01T00:00:00Z',
        cursor: 'cursor_1',
        includeActionItems: true,
        includeCrmMatches: true,
        includeHighlights: true,
        includeSummary: true,
        includeTranscript: true,
        meetingType: 'Quarterly Business Review',
        recordedBy: ['owner@acme.com'],
        teams: ['Sales'],
      },
    })

    const url = new URL(requestUrl)
    expect(result).toEqual({ items: [{ recording_id: 123, title: 'QBR' }], next_cursor: 'cursor_2', limit: 10 })
    expect(url.origin).toBe('https://api.fathom.ai')
    expect(url.pathname).toBe('/external/v1/meetings')
    expect(url.searchParams.getAll('calendar_invitees_domains[]')).toEqual(['acme.com', 'client.com'])
    expect(url.searchParams.get('calendar_invitees_domains_type')).toBe('one_or_more_external')
    expect(url.searchParams.get('created_after')).toBe('2026-01-01T00:00:00Z')
    expect(url.searchParams.get('created_before')).toBe('2026-02-01T00:00:00Z')
    expect(url.searchParams.get('cursor')).toBe('cursor_1')
    expect(url.searchParams.get('include_action_items')).toBe('true')
    expect(url.searchParams.get('include_crm_matches')).toBe('true')
    expect(url.searchParams.get('include_highlights')).toBe('true')
    expect(url.searchParams.get('include_summary')).toBe('true')
    expect(url.searchParams.get('include_transcript')).toBe('true')
    expect(url.searchParams.get('meeting_type')).toBe('Quarterly Business Review')
    expect(url.searchParams.getAll('recorded_by[]')).toEqual(['owner@acme.com'])
    expect(url.searchParams.getAll('teams[]')).toEqual(['Sales'])
    expect(requestInit?.method).toBe('GET')
    expect((requestInit?.headers as Record<string, string>)['X-Api-Key']).toBe('fathom_test')
    expect((requestInit?.headers as Record<string, string>).Authorization).toBeUndefined()
  })

  it('requires a filter for find_meetings and uses the meetings endpoint', async () => {
    let requestUrl = ''
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      requestUrl = String(input)
      return jsonResponse({ items: [] })
    }) as typeof fetch

    const action = await getIntegrationAction('fathom', 'find_meetings')
    await expect(action!.run({
      auth: { apiKey: 'fathom_test' },
      propsValue: {},
    })).rejects.toThrow('At least one filter is required to find meetings.')

    await action!.run({
      auth: { apiKey: 'fathom_test' },
      propsValue: { meetingType: 'Discovery', includeSummary: true },
    })

    const url = new URL(requestUrl)
    expect(url.pathname).toBe('/external/v1/meetings')
    expect(url.searchParams.get('meeting_type')).toBe('Discovery')
    expect(url.searchParams.get('include_summary')).toBe('true')
  })

  it('gets recording summary and transcript directly without destination_url callbacks', async () => {
    const requests: string[] = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      requests.push(String(input))
      if (String(input).includes('/summary')) return jsonResponse({ summary: { markdown_formatted: '## Summary' } })
      return jsonResponse({ transcript: [{ text: 'Hello', timestamp: '00:00:01' }] })
    }) as typeof fetch

    const summaryAction = await getIntegrationAction('fathom', 'get_recording_summary')
    const transcriptAction = await getIntegrationAction('fathom', 'get_recording_transcript')

    await expect(summaryAction!.run({
      auth: { apiKey: 'fathom_test' },
      propsValue: { recordingId: 123 },
    })).resolves.toEqual({ summary: { markdown_formatted: '## Summary' } })

    await expect(transcriptAction!.run({
      auth: { apiKey: 'fathom_test' },
      propsValue: { recordingId: 123 },
    })).resolves.toEqual({ transcript: [{ text: 'Hello', timestamp: '00:00:01' }] })

    expect(requests).toEqual([
      'https://api.fathom.ai/external/v1/recordings/123/summary',
      'https://api.fathom.ai/external/v1/recordings/123/transcript',
    ])
    expect(requests.join('&')).not.toContain('destination_url')
  })

  it('auto-registers and removes Fathom webhooks using the trigger webhook URL', async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ url: String(input), init })
      if (init?.method === 'POST') {
        return jsonResponse({
          id: 'hook_123',
          secret: 'whsec_test',
          url: 'https://weavz.test/hooks/fathom',
          include_transcript: true,
          include_summary: true,
          include_action_items: true,
          include_crm_matches: false,
        }, { status: 201 })
      }
      return new Response(null, { status: 204 })
    }) as typeof fetch

    const { store, contextStore } = storeContext()
    const trigger = await getIntegrationTrigger('fathom', 'new_meeting_content_ready')

    await trigger!.onEnable!({
      auth: { apiKey: 'fathom_test' },
      store: contextStore,
      webhookUrl: 'https://weavz.test/hooks/fathom',
      propsValue: {
        triggeredFor: ['my_recordings', 'shared_team_recordings'],
        includeSummary: true,
        includeTranscript: true,
        includeActionItems: true,
        includeCrmMatches: false,
      },
    } as any)

    const createBody = JSON.parse(String(requests[0].init?.body)) as Record<string, unknown>
    expect(requests[0].url).toBe('https://api.fathom.ai/external/v1/webhooks')
    expect((requests[0].init?.headers as Record<string, string>)['X-Api-Key']).toBe('fathom_test')
    expect(createBody).toEqual({
      destination_url: 'https://weavz.test/hooks/fathom',
      triggered_for: ['my_recordings', 'shared_team_recordings'],
      include_action_items: true,
      include_crm_matches: false,
      include_summary: true,
      include_transcript: true,
    })
    expect(createBody).not.toHaveProperty('client_id')
    expect(createBody).not.toHaveProperty('client_secret')
    expect(store.get('webhookId')).toBe('hook_123')
    expect(store.has('webhookSecret')).toBe(false)

    await trigger!.onDisable!({
      auth: { apiKey: 'fathom_test' },
      store: contextStore,
      propsValue: {},
    } as any)

    expect(requests[1].url).toBe('https://api.fathom.ai/external/v1/webhooks/hook_123')
    expect(requests[1].init?.method).toBe('DELETE')
    expect(store.has('webhookId')).toBe(false)
  })

  it('filters webhook payloads and adds stable dedupe keys', async () => {
    const trigger = await getIntegrationTrigger('fathom', 'webhook_event_received')

    const accepted = await trigger!.run({
      propsValue: { recordedByEmail: 'owner@acme.com', meetingType: 'Discovery' },
      payload: {
        body: {
          recording_id: 123,
          meeting_type: 'Discovery',
          recorded_by: { email: 'owner@acme.com' },
          created_at: '2026-06-19T10:00:00Z',
          title: 'Discovery call',
        },
      },
    } as any)

    expect(accepted).toEqual([{
      recording_id: 123,
      meeting_type: 'Discovery',
      recorded_by: { email: 'owner@acme.com' },
      created_at: '2026-06-19T10:00:00Z',
      title: 'Discovery call',
      _dedupe_key: 'fathom:newMeeting:123:2026-06-19T10:00:00Z',
    }])

    const rejected = await trigger!.run({
      propsValue: { meetingType: 'QBR' },
      payload: { body: { recording_id: 123, meeting_type: 'Discovery' } },
    } as any)

    expect(rejected).toEqual([])
  })

  it('surfaces Fathom API errors with provider details', async () => {
    globalThis.fetch = vi.fn(async () => jsonResponse({ message: 'Invalid API key' }, { status: 401 })) as typeof fetch

    const action = await getIntegrationAction('fathom', 'list_teams')
    await expect(action!.run({
      auth: { apiKey: 'bad' },
      propsValue: {},
    })).rejects.toThrow('Fathom API error (401): Invalid API key')
  })
})
