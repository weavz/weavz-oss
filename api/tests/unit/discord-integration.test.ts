import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  clearIntegrationCache,
  getIntegrationAction,
  getIntegrationMetadata,
  getIntegrationTrigger,
  registerEmbeddedIntegrations,
} from '@weavz/core/integrations'
import { discord } from '../../../packages/core/src/integrations/discord'

const originalFetch = globalThis.fetch

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

describe('Discord embedded integration', () => {
  beforeEach(() => {
    registerEmbeddedIntegrations({ discord })
  })

  afterEach(() => {
    clearIntegrationCache()
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
  })

  it('exposes the supported custom action and trigger surface', async () => {
    const metadata = await getIntegrationMetadata('discord')
    expect(metadata).not.toBeNull()
    expect(metadata!.packageName).toBeUndefined()
    expect(Object.keys(metadata!.actions)).toEqual([
      'send_channel_message',
      'send_webhook_message',
      'find_channel',
      'create_channel',
      'rename_channel',
      'delete_channel',
      'list_guild_members',
      'add_role_to_member',
      'remove_role_from_member',
      'ban_member',
      'unban_member',
      'create_role',
      'delete_role',
      'custom_api_call',
    ])
    expect(Object.keys(metadata!.actions)).not.toContain('request_approval_message')
    expect(Object.keys(metadata!.triggers)).toEqual(['new_message', 'new_member'])
    expect(metadata!.auth?.type).toBe('SECRET_TEXT')
  })

  it('resolves channel, role, and member dropdowns through Discord APIs', async () => {
    const calls: string[] = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      calls.push(url)
      if (url.endsWith('/guilds/g_1/channels')) {
        return jsonResponse([{ id: 'c_1', name: 'general', type: 0 }])
      }
      if (url.endsWith('/guilds/g_1/roles')) {
        return jsonResponse([{ id: 'r_1', name: 'Support' }])
      }
      if (url.includes('/guilds/g_1/members/search')) {
        return jsonResponse([{ user: { id: 'u_1', username: 'alex' }, nick: 'Alex' }])
      }
      return jsonResponse([])
    }) as typeof fetch

    const send = await getIntegrationAction('discord', 'send_channel_message')
    const channel = send!.props.channel_id as { options: (ctx: unknown, extra?: unknown) => Promise<any> }
    const channelOptions = await channel.options({ auth: { secret_text: 'bot' }, guild_id: 'g_1' })
    expect(channelOptions.options).toEqual([{ label: '#general', value: 'c_1' }])

    const addRole = await getIntegrationAction('discord', 'add_role_to_member')
    const role = addRole!.props.role_id as { options: (ctx: unknown) => Promise<any> }
    const roleOptions = await role.options({ auth: { secret_text: 'bot' }, guild_id: 'g_1' })
    expect(roleOptions.options).toEqual([{ label: 'Support', value: 'r_1' }])

    const member = addRole!.props.member_id as { options: (ctx: unknown, extra?: unknown) => Promise<any> }
    const memberOptions = await member.options({ auth: { secret_text: 'bot' }, guild_id: 'g_1' }, { searchValue: 'alex' })
    expect(memberOptions.options).toEqual([{ label: 'Alex', value: 'u_1' }])
    expect(calls).toEqual([
      'https://discord.com/api/v10/guilds/g_1/channels',
      'https://discord.com/api/v10/guilds/g_1/roles',
      'https://discord.com/api/v10/guilds/g_1/members/search?query=alex&limit=100',
    ])
  })

  it('sends channel messages with bot auth', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return jsonResponse({ id: 'm_1', content: 'Hello' })
    }) as typeof fetch

    const action = await getIntegrationAction('discord', 'send_channel_message')
    const result = await action!.run({
      auth: { secret_text: 'bot-token' },
      propsValue: {
        channel_id: 'c_1',
        content: 'Hello',
        embeds: [{ title: 'Status' }],
      },
    })

    expect(result).toEqual({ id: 'm_1', content: 'Hello' })
    expect(requestUrl).toBe('https://discord.com/api/v10/channels/c_1/messages')
    expect(requestInit?.method).toBe('POST')
    expect((requestInit?.headers as Record<string, string>).Authorization).toBe('Bot bot-token')
    expect(JSON.parse(String(requestInit?.body))).toEqual({
      content: 'Hello',
      embeds: [{ title: 'Status' }],
    })
  })

  it('polls only new Discord channel messages', async () => {
    globalThis.fetch = vi.fn()
      .mockResolvedValueOnce(jsonResponse([{ id: '10', content: 'old' }]))
      .mockResolvedValueOnce(jsonResponse([
        { id: '12', content: 'newer' },
        { id: '11', content: 'new' },
        { id: '10', content: 'old' },
      ])) as typeof fetch

    const store = new Map<string, string>()
    const trigger = await getIntegrationTrigger('discord', 'new_message')
    const context = {
      auth: { secret_text: 'bot-token' },
      propsValue: { channel_id: 'c_1', limit: 50 },
      store: {
        get: async (key: string) => store.get(key),
        put: async (key: string, value: string) => { store.set(key, value) },
        delete: async (key: string) => { store.delete(key) },
      },
    }

    await trigger!.onEnable(context)
    const events = await trigger!.run(context)
    expect(events).toEqual([
      { id: '11', content: 'new' },
      { id: '12', content: 'newer' },
    ])
  })
})
