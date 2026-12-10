import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type MessageMediaAuth = { apiKey: string; apiSecret: string }
type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.messagemedia.com/v1'

function authValue(auth: unknown) {
  return auth as MessageMediaAuth
}

function compact(input: JsonObject) {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined && value !== null && value !== ''))
}

function basic(auth: MessageMediaAuth) {
  return `Basic ${btoa(`${auth.apiKey}:${auth.apiSecret}`)}`
}

async function messageMediaRequest(auth: MessageMediaAuth, path: string, method = 'GET', body?: JsonObject) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      Authorization: basic(auth),
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`MessageMedia API error (${response.status}): ${text || response.statusText}`)
  return data
}

const sendMessageAction = createAction({
  name: 'send_message',
  displayName: 'Send Message',
  description: 'Send one SMS or MMS message via Sinch MessageMedia.',
  requireAuth: true,
  props: {
    destinationNumber: Property.ShortText({ displayName: 'Destination Number', required: true }),
    content: Property.LongText({ displayName: 'Content', required: true }),
    sourceNumber: Property.ShortText({ displayName: 'Source Number', required: false }),
    deliveryReport: Property.Checkbox({ displayName: 'Delivery Report', required: false, defaultValue: true }),
    callbackUrl: Property.ShortText({ displayName: 'Callback URL', description: 'Optional callback URL for delivery reports and replies.', required: false }),
    metadata: Property.Json({ displayName: 'Metadata', description: 'Optional metadata object.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { destinationNumber: string; content: string; sourceNumber?: string; deliveryReport?: boolean; callbackUrl?: string; metadata?: JsonObject }
    return messageMediaRequest(authValue(context.auth), '/messages', 'POST', {
      messages: [compact({
        destination_number: props.destinationNumber,
        content: props.content,
        source_number: props.sourceNumber,
        delivery_report: props.deliveryReport ?? true,
        callback_url: props.callbackUrl,
        metadata: props.metadata,
      })],
    })
  },
})

const getMessageAction = createAction({
  name: 'get_message',
  displayName: 'Get Message',
  description: 'Retrieve a MessageMedia message by ID.',
  requireAuth: true,
  props: {
    messageId: Property.ShortText({ displayName: 'Message ID', required: true }),
  },
  async run(context) {
    const { messageId } = context.propsValue as unknown as { messageId: string }
    return messageMediaRequest(authValue(context.auth), `/messages/${encodeURIComponent(messageId)}`)
  },
})

const listWebhooksAction = createAction({
  name: 'list_webhooks',
  displayName: 'List Webhooks',
  description: 'List MessageMedia webhook subscriptions.',
  requireAuth: true,
  props: {},
  async run(context) {
    return messageMediaRequest(authValue(context.auth), '/webhooks')
  },
})

const createWebhookAction = createAction({
  name: 'create_webhook',
  displayName: 'Create Webhook',
  description: 'Create a MessageMedia webhook subscription for delivery reports or replies.',
  requireAuth: true,
  props: {
    url: Property.ShortText({ displayName: 'Webhook URL', required: true }),
    events: Property.Array({ displayName: 'Events', description: 'Event names to subscribe to.', required: true }),
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: false,
      defaultValue: 'POST',
      options: { options: [{ label: 'POST', value: 'POST' }, { label: 'GET', value: 'GET' }] },
    }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { url: string; events: unknown[]; method?: string }
    const events = Array.isArray(props.events) ? props.events.map(String).filter(Boolean) : []
    if (events.length === 0) throw new Error('At least one event is required.')
    return messageMediaRequest(authValue(context.auth), '/webhooks', 'POST', { url: props.url, events, method: props.method ?? 'POST' })
  },
})

const deleteWebhookAction = createAction({
  name: 'delete_webhook',
  displayName: 'Delete Webhook',
  description: 'Delete a MessageMedia webhook subscription by ID. Requires confirmation.',
  requireAuth: true,
  props: {
    webhookId: Property.ShortText({ displayName: 'Webhook ID', required: true }),
    confirm: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the webhook ID.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { webhookId: string; confirm: string }
    const expected = `DELETE ${props.webhookId}`
    if (props.confirm !== expected) throw new Error(`Confirmation must exactly equal "${expected}"`)
    return messageMediaRequest(authValue(context.auth), `/webhooks/${encodeURIComponent(props.webhookId)}`, 'DELETE')
  },
})

const webhookTrigger = createTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: 'Receive MessageMedia delivery report or reply webhooks. Signature verification is not performed by this trigger.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    eventType: Property.ShortText({ displayName: 'Event Type Filter', required: false }),
  },
  sampleData: { message_id: 'message-id', status: 'delivered', event_type: 'delivery_report' },
  async onEnable(context) {
    await context.store.put('messageMediaWebhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('messageMediaWebhookUrl')
  },
  async run(context) {
    const props = context.propsValue as unknown as { eventType?: string }
    const body = ((context.payload as { body?: unknown }).body ?? context.payload) as JsonObject
    if (props.eventType && String(body.event_type ?? body.type ?? '') !== props.eventType) return []
    return [body]
  },
})

export const messagemedia = createPiece({
  displayName: 'Sinch MessageMedia',
  description: 'MessageMedia SMS/MMS messaging, reports, replies, and webhook management.',
  logoUrl: 'https://weavz.io/integrations/messagemedia.svg',
  authors: [],
  categories: [PieceCategory.COMMUNICATION],
  auth: PieceAuth.CustomAuth({
    displayName: 'MessageMedia Credentials',
    description: 'REST API key and secret using Basic authentication.',
    required: true,
    props: {
      apiKey: Property.ShortText({ displayName: 'API Key', required: true }),
      apiSecret: PieceAuth.SecretText({ displayName: 'API Secret', required: true }),
    },
  }),
  actions: [sendMessageAction, getMessageAction, listWebhooksAction, createWebhookAction, deleteWebhookAction],
  triggers: [webhookTrigger],
})
