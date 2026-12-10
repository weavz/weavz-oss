import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

type PusherAuth = {
  appId: string
  key: string
  secret: string
  cluster?: string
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

function toStringArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((entry) => String(entry ?? '').trim()).filter(Boolean)
  if (typeof value === 'string') return value.split(',').map((entry) => entry.trim()).filter(Boolean)
  return []
}

const MD5_S = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
  5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
  6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
]

const MD5_K = Array.from({ length: 64 }, (_, index) => Math.floor(Math.abs(Math.sin(index + 1)) * 2 ** 32) | 0)

function add32(...values: number[]): number {
  return values.reduce((sum, value) => (sum + value) | 0, 0)
}

function leftRotate(value: number, shift: number): number {
  return (value << shift) | (value >>> (32 - shift))
}

function md5Hex(value: string): string {
  const input = new TextEncoder().encode(value)
  const bitLength = input.length * 8
  const paddedLength = (((input.length + 8) >> 6) + 1) * 64
  const bytes = new Uint8Array(paddedLength)
  bytes.set(input)
  bytes[input.length] = 0x80
  const view = new DataView(bytes.buffer)
  view.setUint32(paddedLength - 8, bitLength >>> 0, true)
  view.setUint32(paddedLength - 4, Math.floor(bitLength / 2 ** 32), true)

  let a0 = 0x67452301
  let b0 = 0xefcdab89 | 0
  let c0 = 0x98badcfe | 0
  let d0 = 0x10325476

  for (let offset = 0; offset < paddedLength; offset += 64) {
    const words = Array.from({ length: 16 }, (_, index) => view.getUint32(offset + index * 4, true) | 0)
    let a = a0
    let b = b0
    let c = c0
    let d = d0

    for (let i = 0; i < 64; i += 1) {
      let f: number
      let g: number
      if (i < 16) {
        f = (b & c) | (~b & d)
        g = i
      } else if (i < 32) {
        f = (d & b) | (~d & c)
        g = (5 * i + 1) % 16
      } else if (i < 48) {
        f = b ^ c ^ d
        g = (3 * i + 5) % 16
      } else {
        f = c ^ (b | ~d)
        g = (7 * i) % 16
      }
      const nextD = d
      d = c
      c = b
      b = add32(b, leftRotate(add32(a, f, MD5_K[i], words[g]), MD5_S[i]))
      a = nextD
    }

    a0 = add32(a0, a)
    b0 = add32(b0, b)
    c0 = add32(c0, c)
    d0 = add32(d0, d)
  }

  return [a0, b0, c0, d0]
    .flatMap((word) => [word & 0xff, (word >>> 8) & 0xff, (word >>> 16) & 0xff, (word >>> 24) & 0xff])
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
}

async function hmacSha256Hex(secret: string, value: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(value))
  return Array.from(new Uint8Array(signature)).map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

function authProps(auth: unknown): PusherAuth {
  const value = auth as Partial<PusherAuth>
  const appId = String(value.appId ?? '').trim()
  const key = String(value.key ?? '').trim()
  const secret = String(value.secret ?? '').trim()
  if (!appId || !key || !secret) throw new Error('Pusher Channels app ID, key, and secret are required.')
  return { appId, key, secret, cluster: String(value.cluster ?? 'mt1').trim() || 'mt1' }
}

async function pusherRequest(auth: unknown, path: string, options: { method?: string; query?: JsonObject; body?: JsonObject } = {}) {
  const credentials = authProps(auth)
  const method = options.method || 'GET'
  const bodyText = options.body !== undefined ? JSON.stringify(options.body) : ''
  const params = new URLSearchParams()
  params.set('auth_key', credentials.key)
  params.set('auth_timestamp', String(Math.floor(Date.now() / 1000)))
  params.set('auth_version', '1.0')
  if (bodyText) params.set('body_md5', md5Hex(bodyText))
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (hasValue(value)) params.set(key, String(value))
  }
  const sorted = new URLSearchParams([...params.entries()].sort(([a], [b]) => a.localeCompare(b)))
  const stringToSign = `${method}\n${path}\n${sorted.toString()}`
  sorted.set('auth_signature', await hmacSha256Hex(credentials.secret, stringToSign))
  const url = `https://api-${credentials.cluster}.pusher.com${path}?${sorted.toString()}`
  const response = await fetch(url, {
    method,
    headers: { Accept: 'application/json', ...(bodyText ? { 'Content-Type': 'application/json' } : {}) },
    ...(bodyText ? { body: bodyText } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : { success: true }
  if (!response.ok) throw new Error(`Pusher Channels API error (${response.status}): ${text || response.statusText}`)
  return data
}

function appPath(auth: unknown, suffix: string): string {
  return `/apps/${encodeSegment(authProps(auth).appId)}${suffix}`
}

const triggerEventAction = createAction({
  name: 'trigger_event',
  displayName: 'Trigger Event',
  description: 'Trigger a Pusher Channels event on one or more channels.',
  requireAuth: true,
  props: {
    channels: Property.Array({ displayName: 'Channels', description: 'One or more channel names.', required: true }),
    eventName: Property.ShortText({ displayName: 'Event Name', required: true }),
    data: Property.Json({ displayName: 'Data', required: true }),
    socketId: Property.ShortText({ displayName: 'Exclude Socket ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const channels = toStringArray(props.channels)
    if (channels.length === 0) throw new Error('At least one channel is required.')
    return pusherRequest(context.auth, appPath(context.auth, '/events'), {
      method: 'POST',
      body: compact({ channels, name: props.eventName, data: props.data, socket_id: props.socketId }),
    })
  },
})

const triggerBatchEventsAction = createAction({
  name: 'trigger_batch_events',
  displayName: 'Trigger Batch Events',
  description: 'Trigger multiple Pusher Channels events in one request.',
  requireAuth: true,
  props: {
    batch: Property.Json({ displayName: 'Batch', description: 'Array of event objects with channel, name, data, and optional socket_id.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { batch?: unknown }
    if (!Array.isArray(props.batch) || props.batch.length === 0) throw new Error('Batch must be a non-empty JSON array.')
    return pusherRequest(context.auth, appPath(context.auth, '/batch_events'), { method: 'POST', body: { batch: props.batch } })
  },
})

const listChannelsAction = createAction({
  name: 'list_channels',
  displayName: 'List Channels',
  description: 'List active channels for the configured Pusher app.',
  requireAuth: true,
  props: {
    filterByPrefix: Property.ShortText({ displayName: 'Filter By Prefix', required: false }),
    info: Property.ShortText({ displayName: 'Info Fields', description: 'Comma-separated info fields such as user_count.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return pusherRequest(context.auth, appPath(context.auth, '/channels'), {
      query: compact({ filter_by_prefix: props.filterByPrefix, info: props.info }),
    })
  },
})

const getChannelAction = createAction({
  name: 'get_channel',
  displayName: 'Get Channel',
  description: 'Get occupancy details for one Pusher channel.',
  requireAuth: true,
  props: {
    channel: Property.ShortText({ displayName: 'Channel', required: true }),
    info: Property.ShortText({ displayName: 'Info Fields', description: 'Comma-separated fields such as user_count,subscription_count.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return pusherRequest(context.auth, appPath(context.auth, `/channels/${encodeSegment(props.channel)}`), { query: compact({ info: props.info }) })
  },
})

const listUsersAction = createAction({
  name: 'list_channel_users',
  displayName: 'List Channel Users',
  description: 'List users currently subscribed to a presence channel.',
  requireAuth: true,
  props: {
    channel: Property.ShortText({ displayName: 'Presence Channel', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return pusherRequest(context.auth, appPath(context.auth, `/channels/${encodeSegment(props.channel)}/users`))
  },
})

const terminateUserConnectionsAction = createAction({
  name: 'terminate_user_connections',
  displayName: 'Terminate User Connections',
  description: 'Terminate all active Pusher Channels connections for one authenticated user.',
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'User ID', required: true }),
    confirm: Property.Checkbox({ displayName: 'Confirm Termination', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { userId: string; confirm?: boolean }
    if (props.confirm !== true) throw new Error('Confirm termination before disconnecting a user.')
    return pusherRequest(context.auth, appPath(context.auth, `/users/${encodeSegment(props.userId)}/terminate_connections`), { method: 'POST', body: {} })
  },
})

const webhookEventReceivedTrigger = createTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: 'Receive Pusher Channels webhook payloads. Configure this URL in Pusher; this trigger does not verify webhook signatures.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    eventName: Property.ShortText({ displayName: 'Event Name Filter', required: false }),
  },
  sampleData: { time_ms: 1700000000000, events: [{ name: 'channel_occupied', channel: 'presence-room' }] },
  async onEnable(context) { await context.store.put('pusherChannelsWebhookUrl', context.webhookUrl) },
  async onDisable(context) { await context.store.delete('pusherChannelsWebhookUrl') },
  async run(context) {
    const props = context.propsValue as { eventName?: string }
    const body = ((context.payload as { body?: unknown }).body ?? context.payload) as JsonObject
    const events = Array.isArray(body.events) ? body.events as JsonObject[] : [body]
    return props.eventName ? events.filter((event) => event.name === props.eventName) : events
  },
})

export const pusherChannels = createPiece({
  displayName: 'Pusher Channels',
  description: 'Realtime event broadcasting, presence inspection, and webhook events for Pusher Channels.',
  logoUrl: 'https://weavz.io/integrations/pusher-channels.svg',
  authors: [],
  categories: [PieceCategory.COMMUNICATION],
  auth: PieceAuth.CustomAuth({
    displayName: 'Pusher Channels App Credentials',
    description: 'App ID, key, secret, and cluster from a Pusher Channels app.',
    required: true,
    props: {
      appId: Property.ShortText({ displayName: 'App ID', required: true }),
      key: PieceAuth.SecretText({ displayName: 'Key', required: true }),
      secret: PieceAuth.SecretText({ displayName: 'Secret', required: true }),
      cluster: Property.ShortText({ displayName: 'Cluster', description: 'For example mt1, eu, ap1, us2.', required: false, defaultValue: 'mt1' }),
    },
  }),
  actions: [triggerEventAction, triggerBatchEventsAction, listChannelsAction, getChannelAction, listUsersAction, terminateUserConnectionsAction],
  triggers: [webhookEventReceivedTrigger],
})
