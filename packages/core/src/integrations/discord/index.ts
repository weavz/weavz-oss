import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const API_BASE = 'https://discord.com/api/v10'

type DiscordAuth = string | { secret_text?: string; access_token?: string; token?: string }

function getBotToken(auth: unknown): string {
  if (typeof auth === 'string') return auth
  const value = auth as Exclude<DiscordAuth, string> | undefined
  const token = value?.secret_text || value?.access_token || value?.token
  if (!token) throw new Error('Discord bot token is required')
  return token
}

function normalizeJsonArray(value: unknown): unknown[] {
  if (!value) return []
  if (Array.isArray(value)) return value
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return []
    const parsed = JSON.parse(trimmed)
    if (!Array.isArray(parsed)) throw new Error('Expected a JSON array')
    return parsed
  }
  throw new Error('Expected a JSON array')
}

function normalizeObject(value: unknown): Record<string, unknown> | undefined {
  if (!value) return undefined
  if (typeof value === 'string') return JSON.parse(value) as Record<string, unknown>
  if (typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  throw new Error('Expected a JSON object')
}

function appendQuery(path: string, query?: Record<string, unknown>): string {
  if (!query || Object.keys(query).length === 0) return path
  const url = path.startsWith('http') ? new URL(path) : new URL(`https://discord.com${path}`)
  for (const [key, raw] of Object.entries(query)) {
    if (raw === undefined || raw === null || raw === '') continue
    if (Array.isArray(raw)) {
      for (const value of raw) url.searchParams.append(key, String(value))
    } else {
      url.searchParams.set(key, String(raw))
    }
  }
  return path.startsWith('http') ? url.toString() : `${url.pathname}${url.search}`
}

async function discordRequest(
  token: string,
  path: string,
  options: { method?: string; body?: unknown; headers?: Record<string, string>; query?: Record<string, unknown> } = {}
): Promise<any> {
  const method = options.method || 'GET'
  const url = path.startsWith('http') ? path : `${API_BASE}${appendQuery(path, options.query)}`
  const response = await fetch(url, {
    method,
    headers: {
      Authorization: `Bot ${token}`,
      ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers,
    },
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  })

  if (response.status === 204) return { success: true, status: response.status }

  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok) {
    const message = data?.message || text || response.statusText
    throw new Error(`Discord API error (${response.status}): ${message}`)
  }
  return data
}

async function fetchGuilds(token: string): Promise<Array<{ id: string; name: string }>> {
  return discordRequest(token, '/users/@me/guilds')
}

async function fetchGuildChannels(token: string, guildId: string): Promise<any[]> {
  return discordRequest(token, `/guilds/${guildId}/channels`)
}

async function fetchGuildRoles(token: string, guildId: string): Promise<any[]> {
  return discordRequest(token, `/guilds/${guildId}/roles`)
}

async function fetchGuildMembers(token: string, guildId: string, limit = 100, query?: string): Promise<any[]> {
  const safeLimit = Math.min(Math.max(Number(limit) || 100, 1), 1000)
  if (query) {
    return discordRequest(token, `/guilds/${guildId}/members/search`, { query: { query, limit: safeLimit } })
  }
  return discordRequest(token, `/guilds/${guildId}/members`, { query: { limit: safeLimit } })
}

const discordAuth = PieceAuth.SecretText({
  displayName: 'Bot Token',
  description: 'Discord bot token from the Discord Developer Portal.',
  required: true,
})

const guildDropdown = Property.Dropdown({
  displayName: 'Guild',
  description: 'Discord server.',
  required: true,
  refreshers: [],
  async options({ auth }: any) {
    if (!auth) return { disabled: true, placeholder: 'Connect Discord first', options: [] }
    const token = getBotToken(auth)
    const guilds = await fetchGuilds(token)
    return {
      disabled: false,
      options: guilds.map(guild => ({ label: guild.name, value: guild.id })),
    }
  },
} as any) as any

const channelDropdown = Property.Dropdown({
  displayName: 'Channel',
  description: 'Discord channel.',
  required: true,
  refreshers: ['guild_id'],
  async options(context: any) {
    const { auth, guild_id } = context
    if (!auth) return { disabled: true, placeholder: 'Connect Discord first', options: [] }
    const token = getBotToken(auth)
    const guilds = guild_id ? [{ id: guild_id, name: '' }] : await fetchGuilds(token)
    const options: Array<{ label: string; value: string }> = []
    for (const guild of guilds) {
      const channels = await fetchGuildChannels(token, guild.id)
      for (const channel of channels) {
        if (![0, 5, 10, 11, 12, 15].includes(Number(channel.type))) continue
        const prefix = guild.name ? `${guild.name} / ` : ''
        options.push({ label: `${prefix}#${channel.name}`, value: channel.id })
      }
    }
    return { disabled: false, options }
  },
} as any) as any

const optionalChannelDropdown = Property.Dropdown({
  displayName: 'Channel',
  description: 'Discord channel.',
  required: false,
  refreshers: ['guild_id'],
  async options(context: any) {
    return channelDropdown.options(context)
  },
} as any) as any

const roleDropdown = Property.Dropdown({
  displayName: 'Role',
  description: 'Discord role.',
  required: true,
  refreshers: ['guild_id'],
  async options({ auth, guild_id }: any) {
    if (!auth) return { disabled: true, placeholder: 'Connect Discord first', options: [] }
    if (!guild_id) return { disabled: true, placeholder: 'Select a guild first', options: [] }
    const roles = await fetchGuildRoles(getBotToken(auth), guild_id)
    return {
      disabled: false,
      options: roles.map(role => ({ label: role.name, value: role.id })),
    }
  },
} as any) as any

const memberDropdown = Property.Dropdown({
  displayName: 'Member',
  description: 'Discord guild member.',
  required: true,
  refreshers: ['guild_id'],
  async options({ auth, guild_id }: any, extra?: { searchValue?: string }) {
    if (!auth) return { disabled: true, placeholder: 'Connect Discord first', options: [] }
    if (!guild_id) return { disabled: true, placeholder: 'Select a guild first', options: [] }
    const members = await fetchGuildMembers(getBotToken(auth), guild_id, 100, extra?.searchValue)
    return {
      disabled: false,
      options: members.map(member => {
        const user = member.user || {}
        const label = member.nick || user.global_name || user.username || user.id
        return { label, value: user.id }
      }),
    }
  },
} as any) as any

const httpMethodDropdown = Property.StaticDropdown({
  displayName: 'Method',
  required: true,
  defaultValue: 'GET',
  options: {
    options: [
      { label: 'GET', value: 'GET' },
      { label: 'POST', value: 'POST' },
      { label: 'PUT', value: 'PUT' },
      { label: 'PATCH', value: 'PATCH' },
      { label: 'DELETE', value: 'DELETE' },
    ],
  },
})

const sendChannelMessageAction = createAction({
  name: 'send_channel_message',
  displayName: 'Send Channel Message',
  description: 'Send a message to a Discord channel.',
  requireAuth: true,
  props: {
    guild_id: guildDropdown,
    channel_id: channelDropdown,
    content: Property.LongText({ displayName: 'Message', required: false }),
    thread_id: Property.ShortText({ displayName: 'Thread ID', required: false }),
    embeds: Property.Json({ displayName: 'Embeds', description: 'Optional Discord embeds as a JSON array.', required: false }),
    file_urls: Property.Json({ displayName: 'File URLs', description: 'Optional JSON array of file URLs or { "url": "...", "name": "..." } objects.', required: false }),
  },
  async run(context) {
    const token = getBotToken(context.auth)
    const { channel_id, content, thread_id, embeds, file_urls } = context.propsValue as any
    const body: Record<string, unknown> = {}
    if (content) body.content = content
    const normalizedEmbeds = normalizeJsonArray(embeds)
    if (normalizedEmbeds.length > 0) body.embeds = normalizedEmbeds

    const files = normalizeJsonArray(file_urls)
    const path = appendQuery(`/channels/${channel_id}/messages`, thread_id ? { thread_id } : undefined)
    if (files.length === 0) {
      return discordRequest(token, path, { method: 'POST', body })
    }

    const form = new FormData()
    form.append('payload_json', JSON.stringify(body))
    for (let index = 0; index < files.length; index++) {
      const item = files[index]
      const url = typeof item === 'string' ? item : (item as any)?.url
      if (!url) throw new Error(`File URL missing at index ${index}`)
      const fileResponse = await fetch(String(url))
      if (!fileResponse.ok) throw new Error(`Failed to fetch file ${url}: ${fileResponse.status}`)
      const blob = await fileResponse.blob()
      const name = typeof item === 'object' && item && (item as any).name
        ? String((item as any).name)
        : String(url).split('/').pop() || `file-${index}`
      form.append(`files[${index}]`, blob, name)
    }

    const response = await fetch(`${API_BASE}${path}`, {
      method: 'POST',
      headers: { Authorization: `Bot ${token}` },
      body: form,
    })
    const data = await response.json() as any
    if (!response.ok) throw new Error(`Discord API error (${response.status}): ${data?.message || response.statusText}`)
    return data
  },
})

const sendWebhookMessageAction = createAction({
  name: 'send_webhook_message',
  displayName: 'Send Webhook Message',
  description: 'Send a message through a Discord webhook URL.',
  requireAuth: false,
  props: {
    webhook_url: Property.ShortText({ displayName: 'Webhook URL', required: true }),
    content: Property.LongText({ displayName: 'Message', required: false }),
    username: Property.ShortText({ displayName: 'Username Override', required: false }),
    avatar_url: Property.ShortText({ displayName: 'Avatar URL Override', required: false }),
    embeds: Property.Json({ displayName: 'Embeds', description: 'Optional Discord embeds as a JSON array.', required: false }),
  },
  async run(context) {
    const { webhook_url, content, username, avatar_url, embeds } = context.propsValue as any
    const body: Record<string, unknown> = {}
    if (content) body.content = content
    if (username) body.username = username
    if (avatar_url) body.avatar_url = avatar_url
    const normalizedEmbeds = normalizeJsonArray(embeds)
    if (normalizedEmbeds.length > 0) body.embeds = normalizedEmbeds
    const response = await fetch(webhook_url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    if (response.status === 204) return { success: true }
    const data = await response.json() as any
    if (!response.ok) throw new Error(`Discord webhook error (${response.status}): ${data?.message || response.statusText}`)
    return data
  },
})

const findChannelAction = createAction({
  name: 'find_channel',
  displayName: 'Find Channel',
  description: 'Find a Discord channel by name in a guild.',
  requireAuth: true,
  props: {
    guild_id: guildDropdown,
    name: Property.ShortText({ displayName: 'Channel Name', required: true }),
    exact_match: Property.Checkbox({ displayName: 'Exact Match', required: false, defaultValue: true }),
  },
  async run(context) {
    const token = getBotToken(context.auth)
    const { guild_id, name, exact_match } = context.propsValue as any
    const needle = String(name).toLowerCase()
    const channels = await fetchGuildChannels(token, guild_id)
    const channel = channels.find(c => {
      const value = String(c.name || '').toLowerCase()
      return exact_match === false ? value.includes(needle) : value === needle
    })
    return { found: !!channel, channel: channel || null }
  },
})

const createChannelAction = createAction({
  name: 'create_channel',
  displayName: 'Create Channel',
  description: 'Create a Discord channel in a guild.',
  requireAuth: true,
  props: {
    guild_id: guildDropdown,
    name: Property.ShortText({ displayName: 'Channel Name', required: true }),
    type: Property.StaticDropdown({
      displayName: 'Channel Type',
      required: false,
      defaultValue: 0,
      options: { options: [
        { label: 'Text', value: 0 },
        { label: 'Voice', value: 2 },
        { label: 'Category', value: 4 },
        { label: 'Announcement', value: 5 },
      ] },
    }),
    topic: Property.ShortText({ displayName: 'Topic', required: false }),
    parent_id: optionalChannelDropdown,
    nsfw: Property.Checkbox({ displayName: 'NSFW', required: false, defaultValue: false }),
    reason: Property.ShortText({ displayName: 'Audit Log Reason', required: false }),
  },
  async run(context) {
    const token = getBotToken(context.auth)
    const { guild_id, name, type, topic, parent_id, nsfw, reason } = context.propsValue as any
    const body: Record<string, unknown> = { name, type: Number(type ?? 0) }
    if (topic) body.topic = topic
    if (parent_id) body.parent_id = parent_id
    if (nsfw !== undefined) body.nsfw = !!nsfw
    return discordRequest(token, `/guilds/${guild_id}/channels`, {
      method: 'POST',
      body,
      headers: reason ? { 'X-Audit-Log-Reason': encodeURIComponent(reason) } : undefined,
    })
  },
})

const renameChannelAction = createAction({
  name: 'rename_channel',
  displayName: 'Rename Channel',
  description: 'Rename a Discord channel.',
  requireAuth: true,
  props: {
    guild_id: guildDropdown,
    channel_id: channelDropdown,
    name: Property.ShortText({ displayName: 'New Channel Name', required: true }),
    topic: Property.ShortText({ displayName: 'Topic', required: false }),
    reason: Property.ShortText({ displayName: 'Audit Log Reason', required: false }),
  },
  async run(context) {
    const token = getBotToken(context.auth)
    const { channel_id, name, topic, reason } = context.propsValue as any
    const body: Record<string, unknown> = { name }
    if (topic) body.topic = topic
    return discordRequest(token, `/channels/${channel_id}`, {
      method: 'PATCH',
      body,
      headers: reason ? { 'X-Audit-Log-Reason': encodeURIComponent(reason) } : undefined,
    })
  },
})

const deleteChannelAction = createAction({
  name: 'delete_channel',
  displayName: 'Delete Channel',
  description: 'Delete a Discord channel.',
  requireAuth: true,
  props: {
    guild_id: guildDropdown,
    channel_id: channelDropdown,
    reason: Property.ShortText({ displayName: 'Audit Log Reason', required: false }),
  },
  async run(context) {
    const token = getBotToken(context.auth)
    const { channel_id, reason } = context.propsValue as any
    return discordRequest(token, `/channels/${channel_id}`, {
      method: 'DELETE',
      headers: reason ? { 'X-Audit-Log-Reason': encodeURIComponent(reason) } : undefined,
    })
  },
})

const listGuildMembersAction = createAction({
  name: 'list_guild_members',
  displayName: 'List Guild Members',
  description: 'List or search guild members.',
  requireAuth: true,
  props: {
    guild_id: guildDropdown,
    query: Property.ShortText({ displayName: 'Search Query', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const token = getBotToken(context.auth)
    const { guild_id, query, limit } = context.propsValue as any
    return fetchGuildMembers(token, guild_id, limit ?? 100, query)
  },
})

const addRoleToMemberAction = createAction({
  name: 'add_role_to_member',
  displayName: 'Add Role To Member',
  description: 'Add a role to a guild member.',
  requireAuth: true,
  props: {
    guild_id: guildDropdown,
    member_id: memberDropdown,
    role_id: roleDropdown,
    reason: Property.ShortText({ displayName: 'Audit Log Reason', required: false }),
  },
  async run(context) {
    const token = getBotToken(context.auth)
    const { guild_id, member_id, role_id, reason } = context.propsValue as any
    return discordRequest(token, `/guilds/${guild_id}/members/${member_id}/roles/${role_id}`, {
      method: 'PUT',
      headers: reason ? { 'X-Audit-Log-Reason': encodeURIComponent(reason) } : undefined,
    })
  },
})

const removeRoleFromMemberAction = createAction({
  name: 'remove_role_from_member',
  displayName: 'Remove Role From Member',
  description: 'Remove a role from a guild member.',
  requireAuth: true,
  props: {
    guild_id: guildDropdown,
    member_id: memberDropdown,
    role_id: roleDropdown,
    reason: Property.ShortText({ displayName: 'Audit Log Reason', required: false }),
  },
  async run(context) {
    const token = getBotToken(context.auth)
    const { guild_id, member_id, role_id, reason } = context.propsValue as any
    return discordRequest(token, `/guilds/${guild_id}/members/${member_id}/roles/${role_id}`, {
      method: 'DELETE',
      headers: reason ? { 'X-Audit-Log-Reason': encodeURIComponent(reason) } : undefined,
    })
  },
})

const banMemberAction = createAction({
  name: 'ban_member',
  displayName: 'Ban Member',
  description: 'Ban a user from a Discord guild.',
  requireAuth: true,
  props: {
    guild_id: guildDropdown,
    user_id: Property.ShortText({ displayName: 'User ID', required: true }),
    delete_message_seconds: Property.Number({ displayName: 'Delete Message Seconds', required: false, defaultValue: 0 }),
    reason: Property.ShortText({ displayName: 'Audit Log Reason', required: false }),
  },
  async run(context) {
    const token = getBotToken(context.auth)
    const { guild_id, user_id, delete_message_seconds, reason } = context.propsValue as any
    return discordRequest(token, `/guilds/${guild_id}/bans/${user_id}`, {
      method: 'PUT',
      body: { delete_message_seconds: Number(delete_message_seconds || 0) },
      headers: reason ? { 'X-Audit-Log-Reason': encodeURIComponent(reason) } : undefined,
    })
  },
})

const unbanMemberAction = createAction({
  name: 'unban_member',
  displayName: 'Unban Member',
  description: 'Remove a guild ban from a Discord user.',
  requireAuth: true,
  props: {
    guild_id: guildDropdown,
    user_id: Property.ShortText({ displayName: 'User ID', required: true }),
    reason: Property.ShortText({ displayName: 'Audit Log Reason', required: false }),
  },
  async run(context) {
    const token = getBotToken(context.auth)
    const { guild_id, user_id, reason } = context.propsValue as any
    return discordRequest(token, `/guilds/${guild_id}/bans/${user_id}`, {
      method: 'DELETE',
      headers: reason ? { 'X-Audit-Log-Reason': encodeURIComponent(reason) } : undefined,
    })
  },
})

const createRoleAction = createAction({
  name: 'create_role',
  displayName: 'Create Role',
  description: 'Create a Discord guild role.',
  requireAuth: true,
  props: {
    guild_id: guildDropdown,
    name: Property.ShortText({ displayName: 'Role Name', required: true }),
    color: Property.Number({ displayName: 'Color', description: 'Decimal RGB color value.', required: false, defaultValue: 0 }),
    hoist: Property.Checkbox({ displayName: 'Display Separately', required: false, defaultValue: false }),
    mentionable: Property.Checkbox({ displayName: 'Mentionable', required: false, defaultValue: false }),
    permissions: Property.ShortText({ displayName: 'Permissions Bitset', required: false }),
    reason: Property.ShortText({ displayName: 'Audit Log Reason', required: false }),
  },
  async run(context) {
    const token = getBotToken(context.auth)
    const { guild_id, name, color, hoist, mentionable, permissions, reason } = context.propsValue as any
    const body: Record<string, unknown> = { name, color: Number(color || 0), hoist: !!hoist, mentionable: !!mentionable }
    if (permissions) body.permissions = String(permissions)
    return discordRequest(token, `/guilds/${guild_id}/roles`, {
      method: 'POST',
      body,
      headers: reason ? { 'X-Audit-Log-Reason': encodeURIComponent(reason) } : undefined,
    })
  },
})

const deleteRoleAction = createAction({
  name: 'delete_role',
  displayName: 'Delete Role',
  description: 'Delete a Discord guild role.',
  requireAuth: true,
  props: {
    guild_id: guildDropdown,
    role_id: roleDropdown,
    reason: Property.ShortText({ displayName: 'Audit Log Reason', required: false }),
  },
  async run(context) {
    const token = getBotToken(context.auth)
    const { guild_id, role_id, reason } = context.propsValue as any
    return discordRequest(token, `/guilds/${guild_id}/roles/${role_id}`, {
      method: 'DELETE',
      headers: reason ? { 'X-Audit-Log-Reason': encodeURIComponent(reason) } : undefined,
    })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom Discord API call with the connected bot token.',
  requireAuth: true,
  props: {
    path: Property.ShortText({ displayName: 'Path Or URL', description: 'Example: /guilds/{guild_id}/channels', required: true }),
    method: httpMethodDropdown,
    headers: Property.Object({ displayName: 'Headers', required: false }),
    query_params: Property.Json({ displayName: 'Query Parameters', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const token = getBotToken(context.auth)
    const { path, method, headers, query_params, body } = context.propsValue as any
    return discordRequest(token, path, {
      method,
      headers: headers as Record<string, string> | undefined,
      query: normalizeObject(query_params),
      body: body === undefined || method === 'GET' ? undefined : body,
    })
  },
})

async function fetchChannelMessages(token: string, channelId: string, limit: number): Promise<any[]> {
  return discordRequest(token, `/channels/${channelId}/messages`, { query: { limit: Math.min(Math.max(limit, 1), 100) } })
}

function snowflakeGreater(left: string, right: string): boolean {
  try {
    return BigInt(left) > BigInt(right)
  } catch {
    return left > right
  }
}

const newMessageTrigger = createTrigger({
  name: 'new_message',
  displayName: 'New Message',
  description: 'Triggers when a new message appears in a Discord channel.',
  type: TriggerStrategy.POLLING,
  props: {
    guild_id: guildDropdown,
    channel_id: channelDropdown,
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  sampleData: { id: '1260000000000000000', content: 'Hello from Discord', author: { username: 'weavz-user' } },
  async onEnable(context) {
    const token = getBotToken(context.auth)
    const { channel_id, limit } = context.propsValue as any
    const messages = await fetchChannelMessages(token, channel_id, Number(limit || 50))
    await context.store.put('state', JSON.stringify({ lastMessageId: messages[0]?.id || null }))
  },
  async onDisable(context) {
    await context.store.delete('state')
  },
  async run(context) {
    const token = getBotToken(context.auth)
    const { channel_id, limit } = context.propsValue as any
    const messages = await fetchChannelMessages(token, channel_id, Number(limit || 50))
    const stored = await context.store.get('state')
    const state = stored ? JSON.parse(String(stored)) as { lastMessageId?: string | null } : {}
    const latestId = messages[0]?.id || state.lastMessageId || null
    if (!state.lastMessageId) {
      await context.store.put('state', JSON.stringify({ lastMessageId: latestId }))
      return []
    }
    const fresh = messages.filter(message => snowflakeGreater(String(message.id), String(state.lastMessageId))).reverse()
    await context.store.put('state', JSON.stringify({ lastMessageId: latestId }))
    return fresh
  },
})

const newMemberTrigger = createTrigger({
  name: 'new_member',
  displayName: 'New Member',
  description: 'Triggers when a new member appears in a Discord guild member poll.',
  type: TriggerStrategy.POLLING,
  props: {
    guild_id: guildDropdown,
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
  },
  sampleData: { user: { id: '1260000000000000000', username: 'new-member' }, joined_at: '2026-01-01T00:00:00.000Z' },
  async onEnable(context) {
    const token = getBotToken(context.auth)
    const { guild_id, limit } = context.propsValue as any
    const members = await fetchGuildMembers(token, guild_id, Number(limit || 100))
    await context.store.put('state', JSON.stringify({ knownIds: members.map(member => member.user?.id).filter(Boolean) }))
  },
  async onDisable(context) {
    await context.store.delete('state')
  },
  async run(context) {
    const token = getBotToken(context.auth)
    const { guild_id, limit } = context.propsValue as any
    const members = await fetchGuildMembers(token, guild_id, Number(limit || 100))
    const stored = await context.store.get('state')
    const state = stored ? JSON.parse(String(stored)) as { knownIds?: string[] } : { knownIds: [] }
    const known = new Set(state.knownIds || [])
    const currentIds = members.map(member => member.user?.id).filter(Boolean)
    const fresh = members.filter(member => member.user?.id && !known.has(member.user.id))
    await context.store.put('state', JSON.stringify({ knownIds: currentIds }))
    return fresh
  },
})

export const discord = createPiece({
  displayName: 'Discord',
  description: 'Send Discord messages and manage guild channels, roles, and members.',
  logoUrl: 'https://weavz.io/integrations/discord.svg',
  authors: [],
  categories: [PieceCategory.COMMUNICATION],
  auth: discordAuth,
  actions: [
    sendChannelMessageAction,
    sendWebhookMessageAction,
    findChannelAction,
    createChannelAction,
    renameChannelAction,
    deleteChannelAction,
    listGuildMembersAction,
    addRoleToMemberAction,
    removeRoleFromMemberAction,
    banMemberAction,
    unbanMemberAction,
    createRoleAction,
    deleteRoleAction,
    customApiCallAction,
  ],
  triggers: [
    newMessageTrigger,
    newMemberTrigger,
  ],
})
