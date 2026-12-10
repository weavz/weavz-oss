import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  clearIntegrationCache,
  getIntegrationAction,
  getIntegrationMetadata,
  getIntegrationTrigger,
  registerEmbeddedIntegrations,
} from '@weavz/core/integrations'
import { strava } from '../../../packages/core/src/integrations/strava'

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

describe('Strava embedded integration', () => {
  beforeAll(() => {
    registerEmbeddedIntegrations({ strava })
  })

  afterEach(() => {
    clearIntegrationCache()
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
    registerEmbeddedIntegrations({ strava })
  })

  it('registers source-gated action and trigger coverage', async () => {
    const metadata = await getIntegrationMetadata('strava')

    expect(metadata).not.toBeNull()
    expect(metadata!.displayName).toBe('Strava')
    expect(Object.keys(metadata!.actions)).toEqual([
      'get_authenticated_athlete',
      'get_athlete_stats',
      'get_athlete_zones',
      'list_activities',
      'get_activity',
      'create_activity',
      'update_activity',
      'delete_activity',
      'list_activity_comments',
      'list_activity_kudoers',
      'list_activity_laps',
      'get_activity_zones',
      'get_activity_streams',
      'list_athlete_clubs',
      'get_club',
      'list_club_activities',
      'get_gear',
      'list_routes',
      'get_route',
      'export_route_gpx',
      'export_route_tcx',
      'explore_segments',
      'get_segment',
      'list_starred_segments',
      'star_segment',
      'list_segment_efforts',
      'get_segment_effort',
      'upload_activity',
      'get_upload',
      'list_push_subscriptions',
      'create_push_subscription',
      'delete_push_subscription',
      'custom_api_call',
    ])
    expect(Object.keys(metadata!.triggers)).toEqual([
      'new_activity',
      'activity_updated',
      'new_or_updated_activity',
      'push_event_received',
      'activity_push_event_received',
      'athlete_push_event_received',
    ])
  })

  it('lists athlete activities with bearer auth, time filters, and pagination', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return jsonResponse([{ id: 123, name: 'Morning Run' }])
    }) as typeof fetch

    const action = await getIntegrationAction('strava', 'list_activities')
    const result = await action!.run({
      auth: { accessToken: 'strava-token' },
      propsValue: {
        beforeEpoch: 1781000000,
        afterEpoch: 1780900000,
        page: 2,
        perPage: 50,
      },
    })

    const url = new URL(requestUrl)
    expect(result).toEqual([{ id: 123, name: 'Morning Run' }])
    expect(url.origin + url.pathname).toBe('https://www.strava.com/api/v3/athlete/activities')
    expect(url.searchParams.get('before')).toBe('1781000000')
    expect(url.searchParams.get('after')).toBe('1780900000')
    expect(url.searchParams.get('page')).toBe('2')
    expect(url.searchParams.get('per_page')).toBe('50')
    expect(requestInit?.method).toBe('GET')
    expect((requestInit?.headers as Record<string, string>).Authorization).toBe('Bearer strava-token')
  })

  it('creates manual activities with Strava field names', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return jsonResponse({ id: 456, name: 'Lunch Ride' }, { status: 201 })
    }) as typeof fetch

    const action = await getIntegrationAction('strava', 'create_activity')
    const result = await action!.run({
      auth: 'strava-token',
      propsValue: {
        name: 'Lunch Ride',
        type: 'Ride',
        startDateLocal: '2026-06-08T12:00:00Z',
        elapsedTime: 3600,
        distance: 25000,
        trainer: false,
        commute: true,
      },
    })

    expect(result).toEqual({ id: 456, name: 'Lunch Ride' })
    expect(requestUrl).toBe('https://www.strava.com/api/v3/activities')
    expect(requestInit?.method).toBe('POST')
    expect(JSON.parse(String(requestInit?.body))).toEqual({
      name: 'Lunch Ride',
      type: 'Ride',
      start_date_local: '2026-06-08T12:00:00Z',
      elapsed_time: 3600,
      distance: 25000,
      trainer: false,
      commute: true,
    })
  })

  it('creates push subscriptions with app credentials as form fields and no bearer header', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return jsonResponse({ id: 999, callback_url: 'https://hooks.weavz.dev/strava' }, { status: 201 })
    }) as typeof fetch

    const action = await getIntegrationAction('strava', 'create_push_subscription')
    const result = await action!.run({
      auth: { accessToken: 'strava-token', clientId: 'client-1', clientSecret: 'secret-1', verifyToken: 'verify-1' },
      propsValue: {
        callbackUrl: 'https://hooks.weavz.dev/strava',
      },
    })

    expect(result).toEqual({ id: 999, callback_url: 'https://hooks.weavz.dev/strava' })
    expect(requestUrl).toBe('https://www.strava.com/api/v3/push_subscriptions')
    expect(requestInit?.method).toBe('POST')
    expect((requestInit?.headers as Record<string, string>).Authorization).toBeUndefined()
    expect((requestInit?.headers as Record<string, string>)['Content-Type']).toBe('application/x-www-form-urlencoded')
    expect(String(requestInit?.body)).toBe('client_id=client-1&client_secret=secret-1&callback_url=https%3A%2F%2Fhooks.weavz.dev%2Fstrava&verify_token=verify-1')
  })

  it('polls activity changes only after the initial baseline', async () => {
    const responses = [
      [{ id: 123, name: 'Morning Run', start_date: '2026-06-08T06:00:00Z' }],
      [
        { id: 123, name: 'Morning Run', start_date: '2026-06-08T06:10:00Z' },
        { id: 456, name: 'Lunch Ride', start_date: '2026-06-08T12:00:00Z' },
      ],
    ]
    globalThis.fetch = vi.fn(async () => jsonResponse(responses.shift() ?? responses[0])) as typeof fetch
    const { store, contextStore } = storeContext()

    const trigger = await getIntegrationTrigger('strava', 'new_or_updated_activity')
    await expect(trigger!.run({
      auth: 'strava-token',
      propsValue: { perPage: 30 },
      store: contextStore,
    })).resolves.toEqual([])

    const changed = await trigger!.run({
      auth: 'strava-token',
      propsValue: { perPage: 30 },
      store: contextStore,
    })

    expect(changed).toHaveLength(2)
    expect(changed[0]).toMatchObject({
      id: 123,
      _change_type: 'updated',
      _dedupe_key: 'activity:123:2026-06-08T06:10:00Z',
    })
    expect(changed[1]).toMatchObject({
      id: 456,
      _change_type: 'created',
      _dedupe_key: 'activity:456:2026-06-08T12:00:00Z',
    })
    expect(store.get('activityState')).toEqual({
      '123': '2026-06-08T06:10:00Z',
      '456': '2026-06-08T12:00:00Z',
    })
  })

  it('handles Strava webhook challenge and filters activity push events', async () => {
    const trigger = await getIntegrationTrigger('strava', 'activity_push_event_received')

    await expect(trigger!.run({
      propsValue: { verifyToken: 'expected-token' },
      payload: { queryParams: { 'hub.challenge': 'challenge-1', 'hub.verify_token': 'expected-token' } },
    })).resolves.toEqual([{
      'hub.challenge': 'challenge-1',
      _verification: true,
      _dedupe_key: 'strava:challenge:challenge-1',
    }])

    await expect(trigger!.run({
      propsValue: { aspectTypes: ['create'], ownerId: '111111' },
      payload: {
        body: {
          object_type: 'activity',
          object_id: 123,
          aspect_type: 'update',
          owner_id: 111111,
          event_time: 1780916082,
        },
      },
    })).resolves.toEqual([])

    await expect(trigger!.run({
      propsValue: { aspectTypes: ['create'], ownerId: '111111' },
      payload: {
        body: {
          object_type: 'activity',
          object_id: 123,
          aspect_type: 'create',
          owner_id: 111111,
          event_time: 1780916082,
        },
      },
    })).resolves.toEqual([{
      object_type: 'activity',
      object_id: 123,
      aspect_type: 'create',
      owner_id: 111111,
      event_time: 1780916082,
      _dedupe_key: 'activity:create:123:111111:1780916082',
    }])
  })
})
