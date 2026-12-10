import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type BandwidthAuth = { accountId: string; username: string; password: string }
type JsonObject = Record<string, unknown>

function authValue(auth: unknown) {
  return auth as BandwidthAuth
}

function baseUrl(auth: BandwidthAuth) {
  return `https://messaging.bandwidth.com/api/v2/users/${encodeURIComponent(auth.accountId)}`
}

function basic(auth: BandwidthAuth) {
  return `Basic ${btoa(`${auth.username}:${auth.password}`)}`
}

function compact(input: JsonObject) {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined && value !== null && value !== ''))
}

async function bandwidthRequest(auth: BandwidthAuth, path: string, method = 'GET', body?: JsonObject) {
  const response = await fetch(`${baseUrl(auth)}${path}`, {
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
  if (!response.ok) throw new Error(`Bandwidth Messaging API error (${response.status}): ${text || response.statusText}`)
  return data
}

const sendMessageAction = createAction({
  name: 'send_message',
  displayName: 'Send Message',
  description: 'Send an SMS or MMS message through Bandwidth Messaging.',
  requireAuth: true,
  props: {
    applicationId: Property.ShortText({ displayName: 'Application ID', required: true }),
    from: Property.ShortText({ displayName: 'From', description: 'Bandwidth phone number.', required: true }),
    to: Property.Array({ displayName: 'To', description: 'Recipient phone numbers.', required: true }),
    text: Property.LongText({ displayName: 'Text', required: false }),
    media: Property.Array({ displayName: 'Media URLs', description: 'Optional MMS media URLs. Supplying media is an explicit opt-in.', required: false }),
    tag: Property.ShortText({ displayName: 'Tag', description: 'Optional customer reference.', required: false }),
    priority: Property.StaticDropdown({
      displayName: 'Priority',
      required: false,
      options: { options: [{ label: 'Default', value: '' }, { label: 'High', value: 'high' }] },
    }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { applicationId: string; from: string; to: unknown[]; text?: string; media?: unknown[]; tag?: string; priority?: string }
    const recipients = Array.isArray(props.to) ? props.to.map(String).filter(Boolean) : []
    if (recipients.length === 0) throw new Error('At least one recipient is required.')
    const media = Array.isArray(props.media) ? props.media.map(String).filter(Boolean) : undefined
    return bandwidthRequest(authValue(context.auth), '/messages', 'POST', compact({
      applicationId: props.applicationId,
      from: props.from,
      to: recipients,
      text: props.text,
      media,
      tag: props.tag,
      priority: props.priority,
    }))
  },
})

const getMessageAction = createAction({
  name: 'get_message',
  displayName: 'Get Message',
  description: 'Retrieve a Bandwidth message by ID.',
  requireAuth: true,
  props: {
    messageId: Property.ShortText({ displayName: 'Message ID', required: true }),
  },
  async run(context) {
    const { messageId } = context.propsValue as unknown as { messageId: string }
    return bandwidthRequest(authValue(context.auth), `/messages/${encodeURIComponent(messageId)}`)
  },
})

const webhookTrigger = createTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: 'Receive Bandwidth inbound message and status callbacks from a messaging application. Signature verification is not performed by this trigger.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    type: Property.ShortText({ displayName: 'Type Filter', description: 'Optional exact callback type.', required: false }),
    includeMedia: Property.Checkbox({ displayName: 'Include Media URLs', description: 'Return media URLs if Bandwidth includes them.', required: false, defaultValue: false }),
  },
  sampleData: [{ type: 'message-received', message: { id: 'message-id', from: '+15551234567', text: 'Hello' } }],
  async onEnable(context) {
    await context.store.put('bandwidthWebhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('bandwidthWebhookUrl')
  },
  async run(context) {
    const props = context.propsValue as unknown as { type?: string; includeMedia?: boolean }
    const body = ((context.payload as { body?: unknown }).body ?? context.payload) as unknown
    const events = Array.isArray(body) ? body : [body]
    return events
      .filter((event) => {
        if (!props.type || !event || typeof event !== 'object') return true
        return String((event as JsonObject).type ?? '') === props.type
      })
      .map((event) => {
        if (props.includeMedia || !event || typeof event !== 'object') return event
        const copy = { ...(event as JsonObject) }
        const message = copy.message
        if (message && typeof message === 'object' && !Array.isArray(message)) delete (message as JsonObject).media
        return copy
      })
  },
})

export const bandwidth = createPiece({
  displayName: 'Bandwidth Messaging',
  description: 'Bandwidth Messaging API for SMS/MMS sends and application callbacks.',
  logoUrl: 'https://weavz.io/integrations/bandwidth.svg',
  authors: [],
  categories: [PieceCategory.COMMUNICATION],
  auth: PieceAuth.CustomAuth({
    displayName: 'Bandwidth Credentials',
    description: 'Bandwidth account ID and API user credentials.',
    required: true,
    props: {
      accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
      username: Property.ShortText({ displayName: 'API Username', required: true }),
      password: PieceAuth.SecretText({ displayName: 'API Password', required: true }),
    },
  }),
  actions: [sendMessageAction, getMessageAction],
  triggers: [webhookTrigger],
})
