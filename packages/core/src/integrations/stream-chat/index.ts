import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

type StreamChatAuth = {
  apiKey: string
  apiSecret: string
  location?: 'global' | 'us-east' | 'eu-west' | 'singapore'
}

const STREAM_BASES: Record<string, string> = {
  global: 'https://chat.stream-io-api.com',
  'us-east': 'https://chat-us-east-1.stream-io-api.com',
  'eu-west': 'https://chat-eu-west.stream-io-api.com',
  singapore: 'https://chat-singapore.stream-io-api.com',
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function compact(input: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => hasValue(value)))
}

function encodeSegment(value: unknown): string {
  return encodeURIComponent(String(value ?? ''))
}

function parseJsonObject(value: unknown, label: string): JsonObject | undefined {
  if (!hasValue(value)) return undefined
  if (typeof value !== 'string') {
    if (value && typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
    throw new Error(`${label} must be a JSON object.`)
  }
  try {
    const parsed = JSON.parse(value) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as JsonObject
  } catch {
    throw new Error(`${label} must be valid JSON.`)
  }
  throw new Error(`${label} must be a JSON object.`)
}

function authProps(auth: unknown): StreamChatAuth {
  const value = auth as Partial<StreamChatAuth>
  const apiKey = String(value.apiKey ?? '').trim()
  const apiSecret = String(value.apiSecret ?? '').trim()
  if (!apiKey || !apiSecret) throw new Error('Stream Chat API key and API secret are required.')
  return { apiKey, apiSecret, location: value.location || 'global' }
}

function base64Url(input: string | Uint8Array): string {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

async function serverToken(secret: string): Promise<string> {
  const header = base64Url(JSON.stringify({ typ: 'JWT', alg: 'HS256' }))
  const payload = base64Url(JSON.stringify({ server: true, iat: Math.floor(Date.now() / 1000) }))
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${header}.${payload}`))
  return `${header}.${payload}.${base64Url(new Uint8Array(signature))}`
}

async function streamRequest(auth: unknown, path: string, options: { method?: string; query?: JsonObject; body?: JsonObject } = {}) {
  const credentials = authProps(auth)
  const url = new URL(`${STREAM_BASES[credentials.location || 'global']}${path}`)
  url.searchParams.set('api_key', credentials.apiKey)
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (hasValue(value)) url.searchParams.set(key, String(value))
  }
  const bodyText = options.body !== undefined ? JSON.stringify(options.body) : undefined
  const response = await fetch(url.toString(), {
    method: options.method || 'GET',
    headers: {
      Accept: 'application/json',
      'Stream-Auth-Type': 'jwt',
      Authorization: await serverToken(credentials.apiSecret),
      ...(bodyText ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(bodyText ? { body: bodyText } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : { success: true }
  if (!response.ok) throw new Error(`Stream Chat API error (${response.status}): ${text || response.statusText}`)
  return data
}

const upsertUsersAction = createAction({
  name: 'upsert_users',
  displayName: 'Upsert Users',
  description: 'Create or update one or more Stream Chat users.',
  requireAuth: true,
  props: {
    users: Property.Json({ displayName: 'Users', description: 'Object keyed by user ID, each value including at least id.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { users?: unknown }
    if (!props.users || typeof props.users !== 'object' || Array.isArray(props.users)) throw new Error('Users must be a JSON object keyed by user ID.')
    return streamRequest(context.auth, '/users', { method: 'POST', body: { users: props.users } })
  },
})

const createOrUpdateChannelAction = createAction({
  name: 'create_or_update_channel',
  displayName: 'Create Or Update Channel',
  description: 'Create or update a Stream Chat channel with channel data and members.',
  requireAuth: true,
  props: {
    type: Property.ShortText({ displayName: 'Channel Type', required: true, defaultValue: 'messaging' }),
    id: Property.ShortText({ displayName: 'Channel ID', required: true }),
    createdById: Property.ShortText({ displayName: 'Created By User ID', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    image: Property.ShortText({ displayName: 'Image URL', required: false }),
    members: Property.Array({ displayName: 'Members', description: 'User IDs to add as channel members.', required: false }),
    extraData: Property.Json({ displayName: 'Extra Channel Data', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const members = Array.isArray(props.members) ? props.members.map(String).filter(Boolean) : undefined
    return streamRequest(context.auth, `/channels/${encodeSegment(props.type)}/${encodeSegment(props.id)}/query`, {
      method: 'POST',
      body: {
        state: true,
        watch: false,
        data: compact({ created_by_id: props.createdById, name: props.name, image: props.image, members, ...parseJsonObject(props.extraData, 'Extra Channel Data') }),
      },
    })
  },
})

const sendMessageAction = createAction({
  name: 'send_message',
  displayName: 'Send Message',
  description: 'Send a message to a Stream Chat channel.',
  requireAuth: true,
  props: {
    type: Property.ShortText({ displayName: 'Channel Type', required: true, defaultValue: 'messaging' }),
    id: Property.ShortText({ displayName: 'Channel ID', required: true }),
    userId: Property.ShortText({ displayName: 'Sender User ID', required: true }),
    text: Property.LongText({ displayName: 'Text', required: true }),
    attachments: Property.Json({ displayName: 'Attachments', description: 'Optional message attachments array.', required: false }),
    extraMessageData: Property.Json({ displayName: 'Extra Message Data', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return streamRequest(context.auth, `/channels/${encodeSegment(props.type)}/${encodeSegment(props.id)}/message`, {
      method: 'POST',
      body: {
        message: compact({ user_id: props.userId, text: props.text, attachments: props.attachments, ...parseJsonObject(props.extraMessageData, 'Extra Message Data') }),
      },
    })
  },
})

const getMessagesAction = createAction({
  name: 'get_messages',
  displayName: 'Get Messages',
  description: 'Retrieve recent messages for a Stream Chat channel.',
  requireAuth: true,
  props: {
    type: Property.ShortText({ displayName: 'Channel Type', required: true, defaultValue: 'messaging' }),
    id: Property.ShortText({ displayName: 'Channel ID', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    idLt: Property.ShortText({ displayName: 'Message ID Less Than', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return streamRequest(context.auth, `/channels/${encodeSegment(props.type)}/${encodeSegment(props.id)}/messages`, {
      query: compact({ limit: props.limit ?? 25, id_lt: props.idLt }),
    })
  },
})

const deleteMessageAction = createAction({
  name: 'delete_message',
  displayName: 'Delete Message',
  description: 'Delete one Stream Chat message by ID.',
  requireAuth: true,
  props: {
    messageId: Property.ShortText({ displayName: 'Message ID', required: true }),
    hardDelete: Property.Checkbox({ displayName: 'Hard Delete', required: false, defaultValue: false }),
    confirm: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { confirm?: boolean }
    if (props.confirm !== true) throw new Error('Confirm deletion before deleting a message.')
    return streamRequest(context.auth, `/messages/${encodeSegment(props.messageId)}`, {
      method: 'DELETE',
      query: compact({ hard: props.hardDelete ? 'true' : undefined }),
    })
  },
})

const banUserAction = createAction({
  name: 'ban_user',
  displayName: 'Ban User',
  description: 'Ban a Stream Chat user globally or in a specific channel.',
  requireAuth: true,
  props: {
    targetUserId: Property.ShortText({ displayName: 'Target User ID', required: true }),
    bannedById: Property.ShortText({ displayName: 'Banned By User ID', required: true }),
    reason: Property.LongText({ displayName: 'Reason', required: false }),
    channelType: Property.ShortText({ displayName: 'Channel Type', required: false }),
    channelId: Property.ShortText({ displayName: 'Channel ID', required: false }),
    timeoutMinutes: Property.Number({ displayName: 'Timeout Minutes', required: false }),
    confirm: Property.Checkbox({ displayName: 'Confirm Ban', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { confirm?: boolean }
    if (props.confirm !== true) throw new Error('Confirm ban before banning a user.')
    return streamRequest(context.auth, '/moderation/ban', {
      method: 'POST',
      body: compact({
        target_user_id: props.targetUserId,
        banned_by_id: props.bannedById,
        reason: props.reason,
        type: props.channelType,
        id: props.channelId,
        timeout: props.timeoutMinutes,
      }),
    })
  },
})

const webhookEventReceivedTrigger = createTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: 'Receive Stream Chat webhook payloads. Configure this URL in Stream; this trigger does not verify webhook signatures.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    type: Property.ShortText({ displayName: 'Type Filter', description: 'For example message.new or channel.updated.', required: false }),
  },
  sampleData: { type: 'message.new', channel_id: 'general', message: { text: 'hello' } },
  async onEnable(context) { await context.store.put('streamChatWebhookUrl', context.webhookUrl) },
  async onDisable(context) { await context.store.delete('streamChatWebhookUrl') },
  async run(context) {
    const props = context.propsValue as { type?: string }
    const body = ((context.payload as { body?: unknown }).body ?? context.payload) as JsonObject
    if (props.type && body.type !== props.type) return []
    return [body]
  },
})

export const streamChat = createPiece({
  displayName: 'Stream Chat',
  description: 'Stream Chat users, channels, messages, moderation, and webhook events.',
  logoUrl: 'https://weavz.io/integrations/stream-chat.svg',
  authors: [],
  categories: [PieceCategory.COMMUNICATION],
  auth: PieceAuth.CustomAuth({
    displayName: 'Stream Chat Credentials',
    description: 'Stream Chat API key and API secret for server-side JWT authentication.',
    required: true,
    props: {
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
      apiSecret: PieceAuth.SecretText({ displayName: 'API Secret', required: true }),
      location: Property.StaticDropdown({
        displayName: 'API Location',
        required: false,
        defaultValue: 'global',
        options: {
          options: [
            { label: 'Global', value: 'global' },
            { label: 'US East', value: 'us-east' },
            { label: 'EU West', value: 'eu-west' },
            { label: 'Singapore', value: 'singapore' },
          ],
        },
      }),
    },
  }),
  actions: [upsertUsersAction, createOrUpdateChannelAction, sendMessageAction, getMessagesAction, deleteMessageAction, banUserAction],
  triggers: [webhookEventReceivedTrigger],
})
