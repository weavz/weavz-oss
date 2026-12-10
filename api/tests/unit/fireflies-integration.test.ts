import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  clearIntegrationCache,
  getIntegrationAction,
  getIntegrationMetadata,
  getIntegrationTrigger,
  registerEmbeddedIntegrations,
} from '@weavz/core/integrations'
import { fireflies } from '../../../packages/core/src/integrations/fireflies'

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

describe('Fireflies.ai embedded integration', () => {
  beforeAll(() => {
    registerEmbeddedIntegrations({ fireflies })
  })

  afterEach(() => {
    clearIntegrationCache()
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
    registerEmbeddedIntegrations({ fireflies })
  })

  it('registers conservative read actions and event triggers', async () => {
    const metadata = await getIntegrationMetadata('fireflies')

    expect(metadata).not.toBeNull()
    expect(metadata!.displayName).toBe('Fireflies.ai')
    expect(Object.keys(metadata!.actions)).toEqual([
      'validate_connection',
      'list_users',
      'list_transcripts',
      'search_transcripts',
      'get_transcript',
      'get_active_meetings',
    ])
    expect(Object.keys(metadata!.triggers)).toEqual([
      'webhook_event_received',
      'meeting_transcribed',
      'meeting_summarized',
      'bot_joined_meeting',
      'new_transcript',
    ])
  })

  it('lists transcripts through the fixed GraphQL endpoint with current filters and privacy-first fields', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return jsonResponse({ data: { transcripts: [{ id: 'tr_1', title: 'Weekly sync' }] } })
    }) as typeof fetch

    const action = await getIntegrationAction('fireflies', 'list_transcripts')
    const result = await action!.run({
      auth: { apiKey: 'ff_test' },
      propsValue: {
        keyword: 'renewal',
        scope: 'all',
        fromDate: '2026-01-01T00:00:00.000Z',
        toDate: '2026-01-31T00:00:00.000Z',
        limit: 99,
        skip: 2,
        userId: 'usr_1',
        mine: true,
        organizers: ['alex@example.com'],
        participants: ['sam@example.com'],
        channelId: 'chn_1',
      },
    })

    const body = JSON.parse(String(requestInit?.body)) as { query: string; variables: Record<string, unknown> }

    expect(result).toEqual({ transcripts: [{ id: 'tr_1', title: 'Weekly sync' }] })
    expect(requestUrl).toBe('https://api.fireflies.ai/graphql')
    expect(requestInit?.method).toBe('POST')
    expect((requestInit?.headers as Record<string, string>).Authorization).toBe('Bearer ff_test')
    expect((requestInit?.headers as Record<string, string>)['Content-Type']).toBe('application/json')
    expect((requestInit?.headers as Record<string, string>).Accept).toBe('application/json')
    expect(body.variables).toMatchObject({
      keyword: 'renewal',
      scope: 'ALL',
      fromDate: '2026-01-01T00:00:00.000Z',
      toDate: '2026-01-31T00:00:00.000Z',
      limit: 50,
      skip: 2,
      userId: 'usr_1',
      mine: true,
      organizers: ['alex@example.com'],
      participants: ['sam@example.com'],
      channelId: 'chn_1',
    })
    for (const forbidden of ['sentences', 'raw_text', 'meeting_attendees', 'analytics', 'audio_url', 'video_url', 'apps_preview']) {
      expect(body.query).not.toContain(forbidden)
    }
    for (const deprecatedFilter of ['title:', 'date:', 'organizer_email:', 'participant_email:']) {
      expect(body.query).not.toContain(deprecatedFilter)
    }
  })

  it('expands get transcript fields only through explicit checkboxes', async () => {
    const queries: string[] = []
    globalThis.fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { query: string }
      queries.push(body.query)
      return jsonResponse({ data: { transcript: { id: 'tr_1', title: 'Weekly sync' } } })
    }) as typeof fetch

    const action = await getIntegrationAction('fireflies', 'get_transcript')
    await action!.run({
      auth: 'ff_test',
      propsValue: { transcriptId: 'tr_1' },
    })
    await action!.run({
      auth: 'ff_test',
      propsValue: {
        transcriptId: 'tr_1',
        includeSentences: true,
        includeSpeakers: true,
        includeParticipants: true,
        includeMeetingAttendees: true,
        includeAnalytics: true,
        includeMediaUrls: true,
      },
    })

    expect(queries[0]).not.toContain('sentences')
    expect(queries[0]).not.toContain('meeting_attendees')
    expect(queries[0]).not.toContain('analytics')
    expect(queries[0]).not.toContain('audio_url')
    expect(queries[0]).not.toContain('apps_preview')

    expect(queries[1]).toContain('sentences')
    expect(queries[1]).toContain('speakers')
    expect(queries[1]).toContain('participants')
    expect(queries[1]).toContain('meeting_attendees')
    expect(queries[1]).toContain('analytics')
    expect(queries[1]).toContain('audio_url video_url')
    expect(queries[1]).not.toContain('raw_text')
    expect(queries[1]).not.toContain('workspace_users')
    expect(queries[1]).not.toContain('apps_preview')
  })

  it('queries active meetings with documented active and paused state values', async () => {
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      requestInit = init
      return jsonResponse({ data: { active_meetings: [{ id: 'mtg_1', state: 'active' }] } })
    }) as typeof fetch

    const action = await getIntegrationAction('fireflies', 'get_active_meetings')
    const result = await action!.run({
      auth: 'ff_test',
      propsValue: { email: 'alex@example.com', states: ['active', 'paused'] },
    })

    const body = JSON.parse(String(requestInit?.body)) as { variables: Record<string, unknown> }
    expect(result).toEqual({ active_meetings: [{ id: 'mtg_1', state: 'active' }] })
    expect(body.variables).toEqual({
      email: 'alex@example.com',
      states: ['active', 'paused'],
    })
  })

  it('filters Fireflies webhook events and builds stable dedupe keys for V2 and legacy V1 payloads', async () => {
    const trigger = await getIntegrationTrigger('fireflies', 'meeting_transcribed')

    await expect(trigger!.run({
      propsValue: {},
      payload: { body: { event: 'meeting.summarized', timestamp: 1710876543210, meeting_id: 'mtg_1' } },
    })).resolves.toEqual([])

    await expect(trigger!.run({
      propsValue: {},
      payload: {
        body: {
          event: 'meeting.transcribed',
          timestamp: 1710876543210,
          meeting_id: 'mtg_1',
          client_reference_id: 'client_1',
        },
      },
    })).resolves.toEqual([{
      event: 'meeting.transcribed',
      timestamp: 1710876543210,
      meeting_id: 'mtg_1',
      client_reference_id: 'client_1',
      _dedupe_key: 'meeting.transcribed:mtg_1:1710876543210',
    }])

    await expect(trigger!.run({
      propsValue: {},
      payload: {
        body: {
          eventType: 'Transcription completed',
          meetingId: 'legacy_1',
          clientReferenceId: 'client_legacy',
        },
      },
    })).resolves.toEqual([{
      eventType: 'Transcription completed',
      meetingId: 'legacy_1',
      clientReferenceId: 'client_legacy',
      _dedupe_key: 'Transcription completed:legacy_1:client_legacy',
    }])
  })

  it('polls new transcripts with a capped one-request baseline and seen-id state', async () => {
    const requests: Array<{ query: string; variables: Record<string, unknown> }> = []
    const responses = [
      { data: { transcripts: [{ id: 'tr_1', title: 'First', dateString: '2026-01-01T10:00:00.000Z' }] } },
      { data: { transcripts: [
        { id: 'tr_1', title: 'First', dateString: '2026-01-01T10:00:00.000Z' },
        { id: 'tr_2', title: 'Second', dateString: '2026-01-02T10:00:00.000Z' },
      ] } },
    ]
    globalThis.fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      requests.push(JSON.parse(String(init?.body)) as { query: string; variables: Record<string, unknown> })
      return jsonResponse(responses.shift() ?? { data: { transcripts: [] } })
    }) as typeof fetch

    const { store, contextStore } = storeContext()
    const trigger = await getIntegrationTrigger('fireflies', 'new_transcript')
    const context = {
      auth: 'ff_test',
      propsValue: { keyword: 'customer', scope: 'sentences', limit: 99 },
      store: contextStore,
    }

    await expect(trigger!.run(context)).resolves.toEqual([])
    await expect(trigger!.run(context)).resolves.toEqual([{
      id: 'tr_2',
      title: 'Second',
      dateString: '2026-01-02T10:00:00.000Z',
      _dedupe_key: 'fireflies-transcript:tr_2:2026-01-02T10:00:00.000Z',
    }])
    expect(requests[0].variables).toMatchObject({
      keyword: 'customer',
      scope: 'SENTENCES',
      limit: 50,
    })
    expect(requests).toHaveLength(2)
    expect(store.get('firefliesTranscriptSeenState')).toEqual({
      tr_1: '2026-01-01T10:00:00.000Z',
      tr_2: '2026-01-02T10:00:00.000Z',
    })
  })
})
