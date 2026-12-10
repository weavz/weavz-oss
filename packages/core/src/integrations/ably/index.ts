import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

const ABLY_REST_BASE = 'https://rest.ably.io'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function compact(input: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => hasValue(value)))
}

function encodeSegment(value: unknown): string {
  return encodeURIComponent(String(value ?? ''))
}

function appendQuery(url: URL, query: JsonObject = {}): void {
  for (const [key, value] of Object.entries(query)) {
    if (hasValue(value)) url.searchParams.set(key, String(value))
  }
}

function parseJson(value: unknown, label: string): unknown {
  if (!hasValue(value)) return undefined
  if (typeof value !== 'string') return value
  try {
    return JSON.parse(value)
  } catch {
    throw new Error(`${label} must be valid JSON.`)
  }
}

async function ablyRequest(auth: unknown, path: string, options: { method?: string; query?: JsonObject; body?: unknown } = {}) {
  const url = new URL(`${ABLY_REST_BASE}${path}`)
  appendQuery(url, options.query)
  const headers: Record<string, string> = {
    Authorization: `Basic ${btoa(String(auth ?? '').trim())}`,
    Accept: 'application/json',
  }
  if (options.body !== undefined) headers['Content-Type'] = 'application/json'
  const response = await fetch(url.toString(), {
    method: options.method || 'GET',
    headers,
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : { success: true }
  if (!response.ok) throw new Error(`Ably API error (${response.status}): ${text || response.statusText}`)
  return data
}

const publishMessageAction = createAction({
  name: 'publish_message',
  displayName: 'Publish Message',
  description: 'Publish a named message to an Ably channel through the REST API.',
  requireAuth: true,
  props: {
    channel: Property.ShortText({ displayName: 'Channel', required: true }),
    name: Property.ShortText({ displayName: 'Event Name', required: false }),
    data: Property.Json({ displayName: 'Data', description: 'JSON message payload.', required: true }),
    publisherIdentifier: Property.ShortText({
      displayName: 'Publisher Identifier',
      description: 'Optional Ably message publisher identifier sent as the provider clientId field.',
      required: false,
    }),
    id: Property.ShortText({ displayName: 'Message ID', description: 'Optional idempotent message ID.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return ablyRequest(context.auth, `/channels/${encodeSegment(props.channel)}/messages`, {
      method: 'POST',
      body: compact({ name: props.name, data: props.data, clientId: props.publisherIdentifier, id: props.id }),
    })
  },
})

const getChannelHistoryAction = createAction({
  name: 'get_channel_history',
  displayName: 'Get Channel History',
  description: 'Retrieve a bounded page of persisted messages for an Ably channel.',
  requireAuth: true,
  props: {
    channel: Property.ShortText({ displayName: 'Channel', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    direction: Property.StaticDropdown({
      displayName: 'Direction',
      required: false,
      defaultValue: 'backwards',
      options: { options: [{ label: 'Backwards', value: 'backwards' }, { label: 'Forwards', value: 'forwards' }] },
    }),
    start: Property.ShortText({ displayName: 'Start Timestamp', description: 'Optional millisecond timestamp or ISO-compatible value supported by Ably.', required: false }),
    end: Property.ShortText({ displayName: 'End Timestamp', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return ablyRequest(context.auth, `/channels/${encodeSegment(props.channel)}/messages`, {
      query: compact({ limit: props.limit ?? 50, direction: props.direction, start: props.start, end: props.end }),
    })
  },
})

const getPresenceAction = createAction({
  name: 'get_presence',
  displayName: 'Get Presence',
  description: 'List current presence members for an Ably channel.',
  requireAuth: true,
  props: {
    channel: Property.ShortText({ displayName: 'Channel', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return ablyRequest(context.auth, `/channels/${encodeSegment(props.channel)}/presence`, { query: { limit: props.limit ?? 100 } })
  },
})

const listChannelsAction = createAction({
  name: 'list_channels',
  displayName: 'List Channels',
  description: 'List active Ably channels for the app.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    prefix: Property.ShortText({ displayName: 'Prefix Filter', required: false }),
    by: Property.StaticDropdown({
      displayName: 'Order By',
      required: false,
      options: { options: [{ label: 'Value', value: 'value' }, { label: 'ID', value: 'id' }] },
    }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return ablyRequest(context.auth, '/channels', { query: compact({ limit: props.limit ?? 100, prefix: props.prefix, by: props.by }) })
  },
})

const createTokenRequestAction = createAction({
  name: 'create_token_request',
  displayName: 'Create Token Request',
  description: 'Create an Ably TokenRequest for a client to exchange with Ably.',
  requireAuth: true,
  props: {
    tokenClientIdentifier: Property.ShortText({
      displayName: 'Token Client Identifier',
      description: 'Optional Ably token client identifier sent as the provider clientId field.',
      required: false,
    }),
    ttl: Property.Number({ displayName: 'TTL Milliseconds', required: false }),
    capability: Property.LongText({ displayName: 'Capability JSON', description: 'Optional Ably capability object as JSON.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return ablyRequest(context.auth, '/keys/self/requestToken', {
      method: 'POST',
      body: compact({ clientId: props.tokenClientIdentifier, ttl: props.ttl, capability: parseJson(props.capability, 'Capability') }),
    })
  },
})

const webhookEventReceivedTrigger = createTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: 'Receive Ably webhook payloads. Configure this URL in Ably; this trigger does not verify webhook signatures.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    eventType: Property.ShortText({ displayName: 'Event Type Filter', required: false }),
  },
  sampleData: { source: 'channel.message', appId: 'app-id', channel: 'room-1', messages: [{ name: 'new_message' }] },
  async onEnable(context) { await context.store.put('ablyWebhookUrl', context.webhookUrl) },
  async onDisable(context) { await context.store.delete('ablyWebhookUrl') },
  async run(context) {
    const props = context.propsValue as { eventType?: string }
    const body = ((context.payload as { body?: unknown }).body ?? context.payload) as JsonObject
    const eventType = String(body.source ?? body.type ?? body.event ?? '')
    if (props.eventType && eventType !== props.eventType) return []
    return [body]
  },
})

export const ably = createPiece({
  displayName: 'Ably',
  description: 'Realtime pub/sub messaging, presence, history, and Ably webhook events.',
  logoUrl: 'https://weavz.io/integrations/ably.svg',
  authors: [],
  categories: [PieceCategory.COMMUNICATION],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Full Ably API key in keyName:keySecret format for Basic authentication.',
    required: true,
  }),
  actions: [publishMessageAction, getChannelHistoryAction, getPresenceAction, listChannelsAction, createTokenRequestAction],
  triggers: [webhookEventReceivedTrigger],
})
