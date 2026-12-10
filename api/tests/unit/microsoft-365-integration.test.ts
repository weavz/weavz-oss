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
import { microsoft365 } from '../../../packages/core/src/integrations/microsoft-365'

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
      put: async (key: string, value: unknown) => { store.set(key, value); return value },
      delete: async (key: string) => { const value = store.get(key); store.delete(key); return value },
    },
  }
}

describe('Microsoft 365 embedded aggregate integration', () => {
  beforeAll(() => {
    registerEmbeddedIntegrations({ 'microsoft-365': microsoft365 })
  })

  afterEach(() => {
    clearIntegrationCache()
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
    registerEmbeddedIntegrations({ 'microsoft-365': microsoft365 })
  })

  it('registers aggregate Microsoft Graph coverage for core Microsoft 365 surfaces', async () => {
    const metadata = await getIntegrationMetadata('microsoft-365')

    expect(metadata).not.toBeNull()
    expect(metadata!.displayName).toBe('Microsoft 365')
    expect(metadata!.auth?.type).toContain('OAUTH2')
    expect(Object.keys(metadata!.actions)).toEqual([
      'get_me',
      'list_users',
      'get_user',
      'list_groups',
      'list_messages',
      'get_message',
      'send_mail',
      'list_calendar_events',
      'create_calendar_event',
      'list_contacts',
      'get_contact',
      'create_contact',
      'list_drive_items',
      'get_drive_item',
      'upload_drive_text_file',
      'drive_delta',
      'list_sites',
      'list_site_drives',
      'list_teams',
      'list_team_channels',
      'send_channel_message',
      'list_chats',
      'send_chat_message',
      'list_planner_plans',
      'list_planner_tasks',
      'create_planner_task',
      'list_todo_lists',
      'list_todo_tasks',
      'create_todo_task',
      'list_onenote_notebooks',
      'list_workbook_worksheets',
      'get_workbook_range',
      'list_subscriptions',
      'create_subscription',
      'update_subscription',
      'delete_subscription',
      'get_next_page',
      'custom_api_call',
    ])
    expect(Object.keys(metadata!.triggers)).toEqual([
      'graph_webhook_received',
      'mail_messages_changed',
      'calendar_events_changed',
      'drive_items_changed',
      'team_channel_messages_changed',
    ])

    const registry = registryJson as Record<string, { tier: string; packageName: string }>
    expect(registry['microsoft-365']).toMatchObject({ tier: 'embedded', packageName: './microsoft-365/index' })
  })

  it('keeps the embedded source compatible with Cloudflare Workers', () => {
    const source = readFileSync(new URL('../../../packages/core/src/integrations/microsoft-365/index.ts', import.meta.url), 'utf8')
    expect(source).not.toMatch(/from ['"]node:/)
    expect(source).not.toMatch(/\bBuffer\b/)
    expect(source).not.toMatch(/\brequire\(/)
  })

  it('uses official Microsoft Graph paths and OData query parameters', async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ url: String(input), init })
      return jsonResponse({ ok: true, value: [] })
    }) as typeof fetch

    await expect((await getIntegrationAction('microsoft-365', 'list_messages'))!.run({
      auth: { access_token: 'graph-token' },
      propsValue: { folderId: 'inbox', top: 10, filter: 'isRead eq false', select: 'id,subject,receivedDateTime' },
    } as any)).resolves.toMatchObject({ ok: true })

    await expect((await getIntegrationAction('microsoft-365', 'list_drive_items'))!.run({
      auth: { props: { access_token: 'graph-token' } },
      propsValue: { path: '/Shared Documents', top: 5 },
    } as any)).resolves.toMatchObject({ ok: true })

    await expect((await getIntegrationAction('microsoft-365', 'list_contacts'))!.run({
      auth: { props: { secret_text: 'graph-token' } },
      propsValue: { top: 7, select: 'id,displayName,emailAddresses' },
    } as any)).resolves.toMatchObject({ ok: true })

    await expect((await getIntegrationAction('microsoft-365', 'get_next_page'))!.run({
      auth: 'graph-token',
      propsValue: { nextLink: 'https://graph.microsoft.com/v1.0/me/messages?$skiptoken=abc' },
    } as any)).resolves.toMatchObject({ ok: true })

    await expect((await getIntegrationAction('microsoft-365', 'custom_api_call'))!.run({
      auth: { secret_text: 'graph-token' },
      propsValue: { path: '/v1.0/me', method: 'GET', queryParams: { '$select': 'id,displayName' } },
    } as any)).resolves.toMatchObject({ ok: true })

    expect(requests.map(request => `${request.init?.method ?? 'GET'} ${new URL(request.url).pathname}`)).toEqual([
      'GET /v1.0/me/mailFolders/inbox/messages',
      'GET /v1.0/me/drive/root:/Shared%20Documents:/children',
      'GET /v1.0/me/contacts',
      'GET /v1.0/me/messages',
      'GET /v1.0/me',
    ])
    const messagesUrl = new URL(requests[0].url)
    expect(messagesUrl.searchParams.get('$top')).toBe('10')
    expect(messagesUrl.searchParams.get('$filter')).toBe('isRead eq false')
    expect(messagesUrl.searchParams.get('$select')).toBe('id,subject,receivedDateTime')
    expect(new Headers(requests[0].init?.headers).get('authorization')).toBe('Bearer graph-token')
    expect(new URL(requests[1].url).searchParams.get('$top')).toBe('5')
    expect(new URL(requests[2].url).searchParams.get('$top')).toBe('7')
    expect(new URL(requests[2].url).searchParams.get('$select')).toBe('id,displayName,emailAddresses')
    expect(new URL(requests[3].url).searchParams.get('$skiptoken')).toBe('abc')
    expect(new URL(requests[4].url).searchParams.get('$select')).toBe('id,displayName')
  })

  it('sends Outlook mail, creates contacts, uploads OneDrive text files, sends Teams messages, and manages subscriptions', async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ url: String(input), init })
      return jsonResponse({ ok: true, id: 'sub-1' })
    }) as typeof fetch

    await expect((await getIntegrationAction('microsoft-365', 'send_mail'))!.run({
      auth: 'graph-token',
      propsValue: { to: 'ada@example.com, grace@example.com', cc: 'ops@example.com', subject: 'Launch', body: 'Ship it', contentType: 'Text' },
    } as any)).resolves.toMatchObject({ ok: true })

    await expect((await getIntegrationAction('microsoft-365', 'create_contact'))!.run({
      auth: 'graph-token',
      propsValue: { givenName: 'Ada', surname: 'Lovelace', email: 'ada@example.com', businessPhones: '555-0100, 555-0101', companyName: 'Analytical Engines' },
    } as any)).resolves.toMatchObject({ ok: true })

    await expect((await getIntegrationAction('microsoft-365', 'upload_drive_text_file'))!.run({
      auth: 'graph-token',
      propsValue: { parentPath: '/Docs', fileName: 'note.txt', content: 'hello', contentType: 'text/plain' },
    } as any)).resolves.toMatchObject({ ok: true })

    await expect((await getIntegrationAction('microsoft-365', 'send_channel_message'))!.run({
      auth: 'graph-token',
      propsValue: { teamId: 'team-1', channelId: 'channel-1', message: '<p>Ready</p>', contentType: 'html' },
    } as any)).resolves.toMatchObject({ ok: true })

    await expect((await getIntegrationAction('microsoft-365', 'create_subscription'))!.run({
      auth: 'graph-token',
      propsValue: {
        changeType: 'created,updated',
        notificationUrl: 'https://hooks.weavz.test/graph',
        resource: '/me/mailFolders/inbox/messages',
        expirationDateTime: '2026-06-09T00:00:00Z',
        clientState: 'state-1',
        lifecycleNotificationUrl: 'https://hooks.weavz.test/graph/lifecycle',
      },
    } as any)).resolves.toMatchObject({ id: 'sub-1' })

    expect(requests.map(request => `${request.init?.method ?? 'GET'} ${new URL(request.url).pathname}`)).toEqual([
      'POST /v1.0/me/sendMail',
      'POST /v1.0/me/contacts',
      'PUT /v1.0/me/drive/root:/Docs/note.txt:/content',
      'POST /v1.0/teams/team-1/channels/channel-1/messages',
      'POST /v1.0/subscriptions',
    ])
    expect(JSON.parse(String(requests[0].init?.body))).toEqual({
      message: {
        subject: 'Launch',
        body: { contentType: 'Text', content: 'Ship it' },
        toRecipients: [
          { emailAddress: { address: 'ada@example.com' } },
          { emailAddress: { address: 'grace@example.com' } },
        ],
        ccRecipients: [{ emailAddress: { address: 'ops@example.com' } }],
      },
      saveToSentItems: true,
    })
    expect(JSON.parse(String(requests[1].init?.body))).toEqual({
      givenName: 'Ada',
      surname: 'Lovelace',
      emailAddresses: [{ address: 'ada@example.com' }],
      businessPhones: ['555-0100', '555-0101'],
      companyName: 'Analytical Engines',
    })
    expect(new Headers(requests[2].init?.headers).get('content-type')).toBe('text/plain')
    expect(requests[2].init?.body).toBe('hello')
    expect(JSON.parse(String(requests[3].init?.body))).toEqual({
      body: { contentType: 'html', content: '<p>Ready</p>' },
    })
    expect(JSON.parse(String(requests[4].init?.body))).toEqual({
      changeType: 'created,updated',
      notificationUrl: 'https://hooks.weavz.test/graph',
      resource: '/me/mailFolders/inbox/messages',
      expirationDateTime: '2026-06-09T00:00:00Z',
      clientState: 'state-1',
      lifecycleNotificationUrl: 'https://hooks.weavz.test/graph/lifecycle',
    })
  })

  it('retries idempotent Graph calls when Microsoft Graph returns retryable rate-limit errors', async () => {
    globalThis.fetch = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ error: { message: 'rate limited' } }, { status: 429, headers: { 'Retry-After': '0' } }))
      .mockResolvedValueOnce(jsonResponse({ id: 'user-1' })) as typeof fetch

    await expect((await getIntegrationAction('microsoft-365', 'get_me'))!.run({
      auth: 'graph-token',
      propsValue: {},
    } as any)).resolves.toEqual({ id: 'user-1' })
    expect(globalThis.fetch).toHaveBeenCalledTimes(2)
  })

  it('receives Microsoft Graph webhook notifications with client-state and change-type filtering', async () => {
    const trigger = await getIntegrationTrigger('microsoft-365', 'graph_webhook_received')
    const context = {
      propsValue: { clientState: 'state-1', changeTypes: ['created'] },
      payload: {
        body: {
          value: [
            {
              subscriptionId: 'sub-1',
              clientState: 'state-1',
              changeType: 'created',
              resource: 'me/messages/AAMk',
              sequenceNumber: 42,
              resourceData: { id: 'AAMk', '@odata.etag': 'etag-1' },
            },
            {
              subscriptionId: 'sub-1',
              clientState: 'state-1',
              changeType: 'deleted',
              resource: 'me/messages/old',
            },
          ],
        },
      },
      store: storeContext().contextStore,
      webhookUrl: 'https://hooks.weavz.test/graph',
    }

    await expect(trigger!.run(context as any)).resolves.toEqual([
      {
        subscriptionId: 'sub-1',
        clientState: 'state-1',
        changeType: 'created',
        resource: 'me/messages/AAMk',
        sequenceNumber: 42,
        resourceData: { id: 'AAMk', '@odata.etag': 'etag-1' },
        _dedupe_key: 'graph:sub-1:created:me/messages/AAMk:etag-1',
      },
    ])
    await expect(trigger!.run({ ...context, propsValue: { clientState: 'other', changeTypes: ['created'] } } as any)).resolves.toEqual([])
  })

  it('polls Microsoft Graph collections after an initial baseline', async () => {
    const responses = [
      jsonResponse({ value: [{ id: 'msg-1', receivedDateTime: '2026-06-08T10:00:00Z', subject: 'First' }] }),
      jsonResponse({ value: [
        { id: 'msg-1', receivedDateTime: '2026-06-08T10:10:00Z', subject: 'Updated' },
        { id: 'msg-2', receivedDateTime: '2026-06-08T10:11:00Z', subject: 'New baseline only' },
      ] }),
    ]
    const requests: string[] = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      requests.push(String(input))
      return responses.shift() ?? jsonResponse({ value: [] })
    }) as typeof fetch

    const trigger = await getIntegrationTrigger('microsoft-365', 'mail_messages_changed')
    const context = { auth: 'graph-token', propsValue: { top: 2 }, store: storeContext().contextStore }

    await expect(trigger!.run(context as any)).resolves.toEqual([])
    await expect(trigger!.run(context as any)).resolves.toEqual([
      {
        id: 'msg-1',
        receivedDateTime: '2026-06-08T10:10:00Z',
        subject: 'Updated',
        _dedupe_key: 'graph:mailMessages:msg-1:2026-06-08T10:10:00Z',
      },
    ])
    expect(new URL(requests[0]).pathname).toBe('/v1.0/me/messages')
    expect(new URL(requests[0]).searchParams.get('$top')).toBe('2')
  })
})
