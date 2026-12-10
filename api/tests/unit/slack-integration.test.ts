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
import { slack } from '../../../packages/core/src/integrations/slack'

const originalFetch = globalThis.fetch

function slackResponse(data: Record<string, unknown>, init: ResponseInit = {}) {
  return new Response(JSON.stringify({ ok: true, ...data }), {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init.headers as Record<string, string> | undefined) },
  })
}

describe('Slack embedded integration', () => {
  beforeAll(() => {
    registerEmbeddedIntegrations({ slack })
  })

  afterEach(() => {
    clearIntegrationCache()
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
    registerEmbeddedIntegrations({ slack })
  })

  it('registers modern Slack messaging, canvas, bookmark, usergroup, and instant event coverage', async () => {
    const metadata = await getIntegrationMetadata('slack')

    expect(metadata).not.toBeNull()
    expect(metadata!.displayName).toBe('Slack')
    expect(metadata!.auth?.type).toContain('OAUTH2')
    expect(Object.keys(metadata!.actions)).toEqual(expect.arrayContaining([
      'schedule_message',
      'list_scheduled_messages',
      'delete_scheduled_message',
      'get_message_permalink',
      'send_ephemeral_message',
      'create_canvas',
      'create_channel_canvas',
      'edit_canvas',
      'delete_canvas',
      'list_canvases',
      'list_bookmarks',
      'add_bookmark',
      'edit_bookmark',
      'remove_bookmark',
      'create_usergroup',
      'update_usergroup',
      'update_usergroup_users',
      'enable_usergroup',
      'disable_usergroup',
    ]))
    expect(Object.keys(metadata!.triggers)).toEqual(expect.arrayContaining([
      'instant_new_message',
      'instant_file_shared',
    ]))

    const registry = registryJson as Record<string, { tier: string; packageName: string }>
    expect(registry.slack).toMatchObject({ tier: 'embedded', packageName: './slack/index' })
  })

  it('keeps the embedded source compatible with Cloudflare Workers', () => {
    const source = readFileSync(new URL('../../../packages/core/src/integrations/slack/index.ts', import.meta.url), 'utf8')
    expect(source).not.toMatch(/from ['"]node:/)
    expect(source).not.toMatch(/\bBuffer\b/)
    expect(source).not.toMatch(/\brequire\(/)
  })

  it('uses official Slack Web API methods for scheduled, ephemeral, and permalink message workflows', async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ url: String(input), init })
      return slackResponse({ scheduled_message_id: 'Q123', permalink: 'https://slack.test/p/1' })
    }) as typeof fetch

    await expect((await getIntegrationAction('slack', 'schedule_message'))!.run({
      auth: { access_token: 'xoxb-token' },
      propsValue: { channel: 'C1', text: 'Deploy at 9', post_at: 1780912800, blocks: [{ type: 'section', text: { type: 'mrkdwn', text: 'Deploy' } }] },
    } as any)).resolves.toMatchObject({ scheduled_message_id: 'Q123' })

    await expect((await getIntegrationAction('slack', 'list_scheduled_messages'))!.run({
      auth: { props: { access_token: 'xoxb-token' } },
      propsValue: { channel: 'C1', limit: 10 },
    } as any)).resolves.toMatchObject({ ok: true })

    await expect((await getIntegrationAction('slack', 'delete_scheduled_message'))!.run({
      auth: { secret_text: 'xoxb-token' },
      propsValue: { channel: 'C1', scheduled_message_id: 'Q123' },
    } as any)).resolves.toMatchObject({ ok: true })

    await expect((await getIntegrationAction('slack', 'get_message_permalink'))!.run({
      auth: 'xoxb-token',
      propsValue: { channel: 'C1', timestamp: '1710000000.000100' },
    } as any)).resolves.toMatchObject({ permalink: 'https://slack.test/p/1' })

    await expect((await getIntegrationAction('slack', 'send_ephemeral_message'))!.run({
      auth: 'xoxb-token',
      propsValue: { channel: 'C1', user: 'U1', text: 'Only you can see this', thread_ts: '1710000000.000100' },
    } as any)).resolves.toMatchObject({ ok: true })

    expect(requests.map(request => `${request.init?.method ?? 'GET'} ${new URL(request.url).pathname}`)).toEqual([
      'POST /api/chat.scheduleMessage',
      'POST /api/chat.scheduledMessages.list',
      'POST /api/chat.deleteScheduledMessage',
      'POST /api/chat.getPermalink',
      'POST /api/chat.postEphemeral',
    ])
    expect(JSON.parse(String(requests[0].init?.body))).toEqual({
      channel: 'C1',
      text: 'Deploy at 9',
      post_at: 1780912800,
      blocks: [{ type: 'section', text: { type: 'mrkdwn', text: 'Deploy' } }],
    })
    expect(JSON.parse(String(requests[4].init?.body))).toEqual({
      channel: 'C1',
      user: 'U1',
      text: 'Only you can see this',
      thread_ts: '1710000000.000100',
    })
  })

  it('uses current Slack canvas and bookmark API methods', async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ url: String(input), init })
      return slackResponse({ canvas_id: 'F123', bookmark: { id: 'Bk1' } })
    }) as typeof fetch

    await expect((await getIntegrationAction('slack', 'create_channel_canvas'))!.run({
      auth: 'xoxb-token',
      propsValue: { channel: 'C1', title: 'Incident Runbook', markdown: '# Runbook' },
    } as any)).resolves.toMatchObject({ canvas_id: 'F123' })

    await expect((await getIntegrationAction('slack', 'edit_canvas'))!.run({
      auth: 'xoxb-token',
      propsValue: { canvas_id: 'F123', operation: 'insert_at_end', markdown: '## Timeline' },
    } as any)).resolves.toMatchObject({ canvas_id: 'F123' })

    await expect((await getIntegrationAction('slack', 'add_bookmark'))!.run({
      auth: 'xoxb-token',
      propsValue: { channel: 'C1', title: 'Runbook', link: 'https://example.com/runbook', emoji: ':book:' },
    } as any)).resolves.toMatchObject({ bookmark: { id: 'Bk1' } })

    await expect((await getIntegrationAction('slack', 'list_bookmarks'))!.run({
      auth: 'xoxb-token',
      propsValue: { channel: 'C1' },
    } as any)).resolves.toMatchObject({ ok: true })

    expect(requests.map(request => `${request.init?.method ?? 'GET'} ${new URL(request.url).pathname}`)).toEqual([
      'POST /api/conversations.canvases.create',
      'POST /api/canvases.edit',
      'POST /api/bookmarks.add',
      'POST /api/bookmarks.list',
    ])
    expect(JSON.parse(String(requests[0].init?.body))).toEqual({
      channel_id: 'C1',
      title: 'Incident Runbook',
      document_content: { type: 'markdown', markdown: '# Runbook' },
    })
    expect(JSON.parse(String(requests[1].init?.body))).toEqual({
      canvas_id: 'F123',
      changes: [{ operation: 'insert_at_end', document_content: { type: 'markdown', markdown: '## Timeline' } }],
    })
    expect(JSON.parse(String(requests[2].init?.body))).toEqual({
      channel_id: 'C1',
      title: 'Runbook',
      type: 'link',
      link: 'https://example.com/runbook',
      emoji: ':book:',
    })
  })

  it('manages Slack usergroups beyond read-only listing', async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ url: String(input), init })
      return slackResponse({ usergroup: { id: 'S1' } })
    }) as typeof fetch

    await expect((await getIntegrationAction('slack', 'create_usergroup'))!.run({
      auth: 'xoxb-token',
      propsValue: { name: 'Incident Commanders', handle: 'incident-commanders', description: 'On-call incident leaders', channels: 'C1,C2' },
    } as any)).resolves.toMatchObject({ usergroup: { id: 'S1' } })

    await expect((await getIntegrationAction('slack', 'update_usergroup_users'))!.run({
      auth: 'xoxb-token',
      propsValue: { usergroup: 'S1', users: 'U1,U2', include_count: true },
    } as any)).resolves.toMatchObject({ usergroup: { id: 'S1' } })

    await expect((await getIntegrationAction('slack', 'disable_usergroup'))!.run({
      auth: 'xoxb-token',
      propsValue: { usergroup: 'S1' },
    } as any)).resolves.toMatchObject({ usergroup: { id: 'S1' } })

    expect(requests.map(request => `${request.init?.method ?? 'GET'} ${new URL(request.url).pathname}`)).toEqual([
      'POST /api/usergroups.create',
      'POST /api/usergroups.users.update',
      'POST /api/usergroups.disable',
    ])
    expect(JSON.parse(String(requests[1].init?.body))).toEqual({ usergroup: 'S1', users: 'U1,U2', include_count: true })
  })

  it('registers typed Slack Events API listeners and returns event payloads', async () => {
    const trigger = await getIntegrationTrigger('slack', 'instant_new_message')
    const created: unknown[] = []
    const context = {
      auth: { data: { team_id: 'T1' } },
      propsValue: {},
      payload: { body: { event: { type: 'message', channel_type: 'channel', channel: 'C1', text: 'hello' } } },
      app: { createListeners: async (input: unknown) => { created.push(input) } },
    }

    await trigger!.onEnable?.(context as any)
    await expect(trigger!.run(context as any)).resolves.toEqual([
      { type: 'message', channel_type: 'channel', channel: 'C1', text: 'hello' },
    ])
    expect(created).toEqual([{ events: ['message.channels', 'message.groups', 'message.im', 'message.mpim'], identifierValue: 'T1' }])
  })

  it('retries safe read-style Slack methods on rate limits', async () => {
    globalThis.fetch = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: false, error: 'ratelimited' }), { status: 429, headers: { 'Retry-After': '0', 'Content-Type': 'application/json' } }))
      .mockResolvedValueOnce(slackResponse({ channels: [] })) as typeof fetch

    await expect((await getIntegrationAction('slack', 'list_channels'))!.run({
      auth: 'xoxb-token',
      propsValue: { limit: 10 },
    } as any)).resolves.toEqual([])
    expect(globalThis.fetch).toHaveBeenCalledTimes(2)
  })
})
