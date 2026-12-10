import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  clearIntegrationCache,
  getIntegrationAction,
  getIntegrationMetadata,
  getIntegrationTrigger,
  registerEmbeddedIntegrations,
} from '@weavz/core/integrations'
import { zoom } from '../../../packages/core/src/integrations/zoom'

const originalFetch = globalThis.fetch

function jsonResponse(data: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(data), {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init.headers as Record<string, string> | undefined) },
  })
}

function emptyResponse(init: ResponseInit = {}) {
  return new Response(null, init)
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

async function hmacHex(secret: string, message: string) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message))
  return [...new Uint8Array(signature)].map(byte => byte.toString(16).padStart(2, '0')).join('')
}

describe('Zoom embedded integration', () => {
  beforeAll(() => {
    registerEmbeddedIntegrations({ zoom })
  })

  afterEach(() => {
    clearIntegrationCache()
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
    registerEmbeddedIntegrations({ zoom })
  })

  it('registers expanded source-gated actions and triggers', async () => {
    const metadata = await getIntegrationMetadata('zoom')

    expect(metadata).not.toBeNull()
    expect(metadata!.displayName).toBe('Zoom')
    expect(Object.keys(metadata!.actions)).toEqual([
      'zoom_create_meeting',
      'update_meeting',
      'zoom_create_meeting_registrant',
      'list_meeting_registrants',
      'update_meeting_registrant_status',
      'get_meeting',
      'get_meeting_invitation',
      'list_meetings',
      'delete_meeting',
      'list_users',
      'get_user',
      'list_webinars',
      'create_webinar',
      'get_webinar',
      'update_webinar',
      'delete_webinar',
      'create_webinar_registrant',
      'list_webinar_registrants',
      'list_user_recordings',
      'get_meeting_recordings',
      'get_recording_settings',
      'list_event_subscriptions',
      'create_event_subscription',
      'subscribe_event_subscription',
      'delete_event_subscription',
      'custom_api_call',
    ])
    expect(Object.keys(metadata!.triggers)).toEqual([
      'webhook_event_received',
      'meeting_event_received',
      'recording_event_received',
      'webinar_event_received',
      'new_or_updated_meeting',
      'new_or_updated_recording',
    ])
  })

  it('creates meetings for a specific user with documented settings payload', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return jsonResponse({ id: 123456789, topic: 'Customer Call' })
    }) as typeof fetch

    const action = await getIntegrationAction('zoom', 'zoom_create_meeting')
    const result = await action!.run({
      auth: { access_token: 'zoom-token' },
      propsValue: {
        userId: 'user-1',
        topic: 'Customer Call',
        start_time: '2026-06-08T10:00:00Z',
        duration: 45,
        auto_recording: 'cloud',
        settings: { join_before_host: true },
      },
    })

    expect(result).toEqual({ id: 123456789, topic: 'Customer Call' })
    expect(requestUrl).toBe('https://api.zoom.us/v2/users/user-1/meetings')
    expect(requestInit?.method).toBe('POST')
    expect((requestInit?.headers as Record<string, string>).Authorization).toBe('Bearer zoom-token')
    expect(JSON.parse(String(requestInit?.body))).toEqual({
      topic: 'Customer Call',
      type: 2,
      start_time: '2026-06-08T10:00:00Z',
      duration: 45,
      timezone: 'UTC',
      settings: {
        host_video: true,
        participant_video: false,
        join_before_host: true,
        mute_upon_entry: false,
        auto_recording: 'cloud',
      },
    })
  })

  it('creates Zoom Marketplace event subscriptions with source-visible payload fields', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return jsonResponse({ event_subscription_id: 'sub-1' }, { status: 201 })
    }) as typeof fetch

    const action = await getIntegrationAction('zoom', 'create_event_subscription')
    const result = await action!.run({
      auth: 'marketplace-token',
      propsValue: {
        event_subscription_name: 'Recording events',
        event_webhook_url: 'https://hooks.weavz.test/zoom',
        events: ['recording.completed', 'recording.transcript_completed'],
        subscription_scope: 'account',
        account_id: 'acct-1',
      },
    })

    expect(result).toEqual({ event_subscription_id: 'sub-1' })
    expect(requestUrl).toBe('https://api.zoom.us/v2/marketplace/app/event_subscription')
    expect(JSON.parse(String(requestInit?.body))).toEqual({
      event_subscription_name: 'Recording events',
      event_webhook_url: 'https://hooks.weavz.test/zoom',
      events: ['recording.completed', 'recording.transcript_completed'],
      subscription_scope: 'account',
      account_id: 'acct-1',
    })
  })

  it('returns Zoom endpoint URL validation responses using the webhook secret token', async () => {
    const trigger = await getIntegrationTrigger('zoom', 'webhook_event_received')
    const encryptedToken = await hmacHex('secret-token', 'plain-token')

    await expect(trigger!.run({
      propsValue: { secretToken: 'secret-token' },
      payload: {
        body: {
          event: 'endpoint.url_validation',
          payload: { plainToken: 'plain-token' },
        },
      },
    })).resolves.toEqual([{
      plainToken: 'plain-token',
      encryptedToken,
      _verification: true,
      _dedupe_key: 'zoom:challenge:plain-token',
    }])
  })

  it('verifies and filters Zoom recording webhook events', async () => {
    const body = {
      event: 'recording.completed',
      event_ts: 1780916082000,
      payload: {
        account_id: 'acct-1',
        object: { id: 123456789, uuid: 'meeting-uuid', host_id: 'user-1' },
      },
    }
    const rawBody = JSON.stringify(body)
    const timestamp = '1780916082'
    const signature = `v0=${await hmacHex('secret-token', `v0:${timestamp}:${rawBody}`)}`
    const trigger = await getIntegrationTrigger('zoom', 'recording_event_received')

    await expect(trigger!.run({
      propsValue: { secretToken: 'secret-token', requireValidSignature: true, meetingId: 'other-meeting' },
      payload: { body, rawBody, headers: { 'x-zm-request-timestamp': timestamp, 'x-zm-signature': signature } },
    })).resolves.toEqual([])

    await expect(trigger!.run({
      propsValue: { secretToken: 'secret-token', requireValidSignature: true, meetingId: '123456789' },
      payload: { body, rawBody, headers: { 'x-zm-request-timestamp': timestamp, 'x-zm-signature': signature } },
    })).resolves.toEqual([{
      ...body,
      _dedupe_key: 'recording.completed:1780916082000',
      _signature_header_present: true,
      _signature_verified: true,
    }])
  })

  it('polls new or changed cloud recording files after the initial baseline', async () => {
    const responses = [
      {
        meetings: [{
          id: 123456789,
          uuid: 'meeting-uuid',
          topic: 'Team Sync',
          recording_files: [{ id: 'file-1', recording_type: 'audio_transcript', status: 'processing' }],
        }],
      },
      {
        meetings: [{
          id: 123456789,
          uuid: 'meeting-uuid',
          topic: 'Team Sync',
          recording_files: [
            { id: 'file-1', recording_type: 'audio_transcript', status: 'completed' },
            { id: 'file-2', recording_type: 'shared_screen', status: 'completed' },
          ],
        }],
      },
    ]
    globalThis.fetch = vi.fn(async () => jsonResponse(responses.shift() ?? responses[0])) as typeof fetch
    const { store, contextStore } = storeContext()

    const trigger = await getIntegrationTrigger('zoom', 'new_or_updated_recording')
    await expect(trigger!.run({
      auth: 'zoom-token',
      propsValue: { userId: 'me', from: '2026-06-01', to: '2026-06-08' },
      store: contextStore,
    })).resolves.toEqual([])

    const changed = await trigger!.run({
      auth: 'zoom-token',
      propsValue: { userId: 'me', from: '2026-06-01', to: '2026-06-08' },
      store: contextStore,
    })

    expect(changed).toHaveLength(2)
    expect(changed[0]).toMatchObject({
      id: 'file-1',
      meeting_id: 123456789,
      status: 'completed',
      _change_type: 'updated',
      _dedupe_key: 'zoom:recording:file-1:completed',
    })
    expect(changed[1]).toMatchObject({
      id: 'file-2',
      _change_type: 'created',
      _dedupe_key: 'zoom:recording:file-2:completed',
    })
    expect(store.get('recordingState')).toEqual({
      'file-1': 'completed',
      'file-2': 'completed',
    })
  })

  it('returns success for empty Zoom API responses such as deletes', async () => {
    let requestUrl = ''
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      requestUrl = String(input)
      return emptyResponse({ status: 204 })
    }) as typeof fetch

    const action = await getIntegrationAction('zoom', 'delete_event_subscription')
    await expect(action!.run({
      auth: 'marketplace-token',
      propsValue: { eventSubscriptionId: 'sub-1' },
    })).resolves.toEqual({ success: true })
    expect(requestUrl).toBe('https://api.zoom.us/v2/marketplace/app/event_subscription/sub-1')
  })
})
