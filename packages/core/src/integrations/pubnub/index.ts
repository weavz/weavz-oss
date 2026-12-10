import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

type PubNubAuth = {
  publishKey: string
  subscribeKey: string
  uuid?: string
  authKey?: string
}

const PUBNUB_BASE = 'https://ps.pndsn.com'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function compact(input: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => hasValue(value)))
}

function encodeSegment(value: unknown): string {
  return encodeURIComponent(String(value ?? ''))
}

function authProps(auth: unknown): PubNubAuth {
  const value = auth as Partial<PubNubAuth>
  const publishKey = String(value.publishKey ?? '').trim()
  const subscribeKey = String(value.subscribeKey ?? '').trim()
  if (!publishKey || !subscribeKey) throw new Error('PubNub publish and subscribe keys are required.')
  return {
    publishKey,
    subscribeKey,
    uuid: String(value.uuid ?? 'weavz-server').trim() || 'weavz-server',
    authKey: String(value.authKey ?? '').trim() || undefined,
  }
}

function appendQuery(url: URL, query: JsonObject = {}): void {
  for (const [key, value] of Object.entries(query)) {
    if (hasValue(value)) url.searchParams.set(key, String(value))
  }
}

async function pubnubRequest(auth: unknown, path: string, options: { method?: string; query?: JsonObject; body?: unknown } = {}) {
  const credentials = authProps(auth)
  const url = new URL(`${PUBNUB_BASE}${path}`)
  appendQuery(url, compact({ uuid: credentials.uuid, auth: credentials.authKey, ...options.query }))
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (options.body !== undefined) headers['Content-Type'] = 'application/json'
  const response = await fetch(url.toString(), {
    method: options.method || 'GET',
    headers,
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : { success: true }
  if (!response.ok) throw new Error(`PubNub API error (${response.status}): ${text || response.statusText}`)
  return data
}

const publishMessageAction = createAction({
  name: 'publish_message',
  displayName: 'Publish Message',
  description: 'Publish a JSON message to a PubNub channel.',
  requireAuth: true,
  props: {
    channel: Property.ShortText({ displayName: 'Channel', required: true }),
    message: Property.Json({ displayName: 'Message', required: true }),
    store: Property.Checkbox({ displayName: 'Store In History', required: false, defaultValue: true }),
    meta: Property.Json({ displayName: 'Meta', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const credentials = authProps(context.auth)
    const payload = encodeURIComponent(JSON.stringify(props.message))
    return pubnubRequest(context.auth, `/publish/${encodeSegment(credentials.publishKey)}/${encodeSegment(credentials.subscribeKey)}/0/${encodeSegment(props.channel)}/0/${payload}`, {
      query: compact({ store: props.store === false ? '0' : undefined, meta: props.meta ? JSON.stringify(props.meta) : undefined }),
    })
  },
})

const signalAction = createAction({
  name: 'send_signal',
  displayName: 'Send Signal',
  description: 'Send a lightweight PubNub signal to a channel.',
  requireAuth: true,
  props: {
    channel: Property.ShortText({ displayName: 'Channel', required: true }),
    message: Property.Json({ displayName: 'Signal Payload', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const credentials = authProps(context.auth)
    const payload = encodeURIComponent(JSON.stringify(props.message))
    return pubnubRequest(context.auth, `/signal/${encodeSegment(credentials.publishKey)}/${encodeSegment(credentials.subscribeKey)}/0/${encodeSegment(props.channel)}/0/${payload}`)
  },
})

const fetchMessagesAction = createAction({
  name: 'fetch_messages',
  displayName: 'Fetch Messages',
  description: 'Fetch recent PubNub messages for one channel.',
  requireAuth: true,
  props: {
    channel: Property.ShortText({ displayName: 'Channel', required: true }),
    count: Property.Number({ displayName: 'Count', required: false, defaultValue: 25 }),
    start: Property.ShortText({ displayName: 'Start Timetoken', required: false }),
    end: Property.ShortText({ displayName: 'End Timetoken', required: false }),
    includeMeta: Property.Checkbox({ displayName: 'Include Meta', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const credentials = authProps(context.auth)
    return pubnubRequest(context.auth, `/v3/history/sub-key/${encodeSegment(credentials.subscribeKey)}/channel/${encodeSegment(props.channel)}`, {
      query: compact({ max: props.count ?? 25, start: props.start, end: props.end, include_meta: props.includeMeta ? 'true' : undefined }),
    })
  },
})

const listUserMetadataAction = createAction({
  name: 'list_user_metadata',
  displayName: 'List User Metadata',
  description: 'List PubNub App Context UUID metadata.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    pageNext: Property.ShortText({ displayName: 'Next Page Token', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const credentials = authProps(context.auth)
    return pubnubRequest(context.auth, `/v2/objects/${encodeSegment(credentials.subscribeKey)}/uuids`, {
      query: compact({ limit: props.limit ?? 100, 'page.next': props.pageNext }),
    })
  },
})

const setUserMetadataAction = createAction({
  name: 'set_user_metadata',
  displayName: 'Set User Metadata',
  description: 'Create or replace PubNub App Context metadata for one UUID.',
  requireAuth: true,
  props: {
    uuid: Property.ShortText({ displayName: 'UUID', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    externalId: Property.ShortText({ displayName: 'External ID', required: false }),
    profileUrl: Property.ShortText({ displayName: 'Profile URL', required: false }),
    custom: Property.Json({ displayName: 'Custom', description: 'Scalar custom fields only.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const credentials = authProps(context.auth)
    return pubnubRequest(context.auth, `/v2/objects/${encodeSegment(credentials.subscribeKey)}/uuids/${encodeSegment(props.uuid)}`, {
      method: 'PATCH',
      body: compact({ name: props.name, email: props.email, externalId: props.externalId, profileUrl: props.profileUrl, custom: props.custom }),
    })
  },
})

const setChannelMetadataAction = createAction({
  name: 'set_channel_metadata',
  displayName: 'Set Channel Metadata',
  description: 'Create or replace PubNub App Context metadata for one channel.',
  requireAuth: true,
  props: {
    channel: Property.ShortText({ displayName: 'Channel', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    custom: Property.Json({ displayName: 'Custom', description: 'Scalar custom fields only.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const credentials = authProps(context.auth)
    return pubnubRequest(context.auth, `/v2/objects/${encodeSegment(credentials.subscribeKey)}/channels/${encodeSegment(props.channel)}`, {
      method: 'PATCH',
      body: compact({ name: props.name, description: props.description, custom: props.custom }),
    })
  },
})

const removeChannelMetadataAction = createAction({
  name: 'remove_channel_metadata',
  displayName: 'Remove Channel Metadata',
  description: 'Delete PubNub App Context metadata for one channel.',
  requireAuth: true,
  props: {
    channel: Property.ShortText({ displayName: 'Channel', required: true }),
    confirm: Property.Checkbox({ displayName: 'Confirm Metadata Deletion', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { channel: string; confirm?: boolean }
    if (props.confirm !== true) throw new Error('Confirm deletion before removing channel metadata.')
    const credentials = authProps(context.auth)
    return pubnubRequest(context.auth, `/v2/objects/${encodeSegment(credentials.subscribeKey)}/channels/${encodeSegment(props.channel)}`, { method: 'DELETE' })
  },
})

const webhookEventReceivedTrigger = createTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: 'Receive PubNub event/webhook payloads from a configured sink. This trigger does not sign or verify requests.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    type: Property.ShortText({ displayName: 'Type Filter', required: false }),
  },
  sampleData: { event: 'message', channel: 'room-1', message: { text: 'hello' } },
  async onEnable(context) { await context.store.put('pubnubWebhookUrl', context.webhookUrl) },
  async onDisable(context) { await context.store.delete('pubnubWebhookUrl') },
  async run(context) {
    const props = context.propsValue as { type?: string }
    const body = ((context.payload as { body?: unknown }).body ?? context.payload) as JsonObject
    const type = String(body.type ?? body.event ?? '')
    if (props.type && type !== props.type) return []
    return [body]
  },
})

export const pubnub = createPiece({
  displayName: 'PubNub',
  description: 'PubNub publish, signals, message history, App Context metadata, and event webhooks.',
  logoUrl: 'https://weavz.io/integrations/pubnub.svg',
  authors: [],
  categories: [PieceCategory.COMMUNICATION],
  auth: PieceAuth.CustomAuth({
    displayName: 'PubNub Keyset',
    description: 'Publish key, subscribe key, optional UUID, and optional Access Manager auth key.',
    required: true,
    props: {
      publishKey: PieceAuth.SecretText({ displayName: 'Publish Key', required: true }),
      subscribeKey: PieceAuth.SecretText({ displayName: 'Subscribe Key', required: true }),
      uuid: Property.ShortText({ displayName: 'UUID', required: false, defaultValue: 'weavz-server' }),
      authKey: PieceAuth.SecretText({ displayName: 'Auth Key Or Token', required: false }),
    },
  }),
  actions: [publishMessageAction, signalAction, fetchMessagesAction, listUserMetadataAction, setUserMetadataAction, setChannelMetadataAction, removeChannelMetadataAction],
  triggers: [webhookEventReceivedTrigger],
})
