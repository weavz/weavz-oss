import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  clearIntegrationCache,
  getIntegrationAction,
  getIntegrationMetadata,
  getIntegrationTrigger,
  registerEmbeddedIntegrations,
} from '@weavz/core/integrations'
import { tldv } from '../../../packages/core/src/integrations/tldv'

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

describe('tl;dv embedded integration', () => {
  beforeAll(() => {
    registerEmbeddedIntegrations({ tldv })
  })

  afterEach(() => {
    clearIntegrationCache()
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
    registerEmbeddedIntegrations({ tldv })
  })

  it('registers source-gated action and trigger coverage', async () => {
    const metadata = await getIntegrationMetadata('tldv')

    expect(metadata).not.toBeNull()
    expect(metadata!.displayName).toBe('tl;dv')
    expect(Object.keys(metadata!.actions)).toEqual([
      'health_check',
      'import_meeting',
      'list_meetings',
      'get_meeting',
      'get_recording_download_url',
      'get_transcript',
      'get_notes',
      'get_highlights',
      'custom_api_call',
    ])
    expect(Object.keys(metadata!.triggers)).toEqual([
      'new_meeting',
      'transcript_ready_polling',
      'webhook_event_received',
      'meeting_ready',
      'transcript_ready',
    ])
  })

  it('lists meetings with x-api-key auth, pagination, meeting type, and extra query params', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return jsonResponse({
        page: 1,
        pages: 1,
        total: 1,
        pageSize: 25,
        results: [{ id: 'meeting-1', name: 'Team Sync', happenedAt: '2026-06-08T10:00:00Z' }],
      })
    }) as typeof fetch

    const action = await getIntegrationAction('tldv', 'list_meetings')
    const result = await action!.run({
      auth: { apiKey: 'tldv-key', apiBaseUrl: 'https://pasta.test' },
      propsValue: {
        page: 1,
        pageSize: 25,
        meetingType: 'internal',
        queryParams: { organizerEmail: 'alex@example.com' },
      },
    })

    const url = new URL(requestUrl)
    expect(result).toEqual({
      page: 1,
      pages: 1,
      total: 1,
      pageSize: 25,
      results: [{ id: 'meeting-1', name: 'Team Sync', happenedAt: '2026-06-08T10:00:00Z' }],
    })
    expect(url.origin + url.pathname).toBe('https://pasta.test/v1alpha1/meetings')
    expect(url.searchParams.get('page')).toBe('1')
    expect(url.searchParams.get('pageSize')).toBe('25')
    expect(url.searchParams.get('meetingType')).toBe('internal')
    expect(url.searchParams.get('organizerEmail')).toBe('alex@example.com')
    expect((requestInit?.headers as Record<string, string>)['x-api-key']).toBe('tldv-key')
  })

  it('imports meetings using the raw JSON payload accepted by tl;dv', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return jsonResponse({ success: true, jobId: 'job-1', message: 'queued' })
    }) as typeof fetch

    const action = await getIntegrationAction('tldv', 'import_meeting')
    const result = await action!.run({
      auth: 'tldv-key',
      propsValue: {
        payload: { url: 'https://cdn.example.com/meeting.mp4', name: 'Customer Call' },
      },
    })

    expect(result).toEqual({ success: true, jobId: 'job-1', message: 'queued' })
    expect(requestUrl).toBe('https://pasta.tldv.io/v1alpha1/meetings/import')
    expect(requestInit?.method).toBe('POST')
    expect(JSON.parse(String(requestInit?.body))).toEqual({ url: 'https://cdn.example.com/meeting.mp4', name: 'Customer Call' })
  })

  it('returns recording redirect locations without downloading the recording', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return new Response(null, {
        status: 302,
        headers: { Location: 'https://signed.example.com/recording.mp4' },
      })
    }) as typeof fetch

    const action = await getIntegrationAction('tldv', 'get_recording_download_url')
    const result = await action!.run({
      auth: 'tldv-key',
      propsValue: { meetingId: 'meeting-1' },
    })

    expect(requestUrl).toBe('https://pasta.tldv.io/v1alpha1/meetings/meeting-1/download')
    expect(requestInit?.redirect).toBe('manual')
    expect(result).toEqual({
      downloadUrl: 'https://signed.example.com/recording.mp4',
      status: 302,
      expiresInHours: 6,
    })
  })

  it('polls new meetings only after the initial baseline', async () => {
    const responses = [
      { results: [{ id: 'meeting-1', name: 'Team Sync', happenedAt: '2026-06-08T10:00:00Z' }] },
      {
        results: [
          { id: 'meeting-1', name: 'Team Sync', happenedAt: '2026-06-08T10:00:00Z' },
          { id: 'meeting-2', name: 'Customer Call', happenedAt: '2026-06-08T12:00:00Z' },
        ],
      },
    ]
    globalThis.fetch = vi.fn(async () => jsonResponse(responses.shift() ?? responses[0])) as typeof fetch
    const { store, contextStore } = storeContext()

    const trigger = await getIntegrationTrigger('tldv', 'new_meeting')
    await expect(trigger!.run({
      auth: 'tldv-key',
      propsValue: { pageSize: 30 },
      store: contextStore,
    })).resolves.toEqual([])

    const changed = await trigger!.run({
      auth: 'tldv-key',
      propsValue: { pageSize: 30 },
      store: contextStore,
    })

    expect(changed).toHaveLength(1)
    expect(changed[0]).toMatchObject({
      id: 'meeting-2',
      _change_type: 'created',
      _dedupe_key: 'meeting:meeting-2:2026-06-08T12:00:00Z',
    })
    expect(store.get('meetingState')).toEqual({
      'meeting-1': '2026-06-08T10:00:00Z',
      'meeting-2': '2026-06-08T12:00:00Z',
    })
  })

  it('filters tl;dv webhook events by event and organizer', async () => {
    const trigger = await getIntegrationTrigger('tldv', 'meeting_ready')

    await expect(trigger!.run({
      propsValue: { organizerEmail: 'alex@example.com' },
      payload: {
        body: {
          id: 'webhook-1',
          event: 'TranscriptReady',
          executedAt: '2026-06-08T12:01:00Z',
          data: { id: 'transcript-1', meetingId: 'meeting-1' },
        },
      },
    })).resolves.toEqual([])

    await expect(trigger!.run({
      propsValue: { organizerEmail: 'alex@example.com' },
      payload: {
        body: {
          id: 'webhook-2',
          event: 'MeetingReady',
          executedAt: '2026-06-08T12:00:00Z',
          data: {
            id: 'meeting-1',
            organizer: { email: 'alex@example.com' },
          },
        },
      },
    })).resolves.toEqual([{
      id: 'webhook-2',
      event: 'MeetingReady',
      executedAt: '2026-06-08T12:00:00Z',
      data: {
        id: 'meeting-1',
        organizer: { email: 'alex@example.com' },
      },
      _dedupe_key: 'MeetingReady:webhook-2:2026-06-08T12:00:00Z',
    }])
  })
})
