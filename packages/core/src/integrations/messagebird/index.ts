import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

const REST_BASE_URL = 'https://rest.messagebird.com'
const CONVERSATIONS_BASE_URL = 'https://conversations.messagebird.com/v1'

function token(auth: unknown) {
  return String(auth ?? '').trim()
}

function compact(input: JsonObject) {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined && value !== null && value !== ''))
}

function query(params: Record<string, string | number | undefined>) {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') search.set(key, String(value))
  }
  const text = search.toString()
  return text ? `?${text}` : ''
}

async function messagebirdRequest(auth: unknown, baseUrl: string, path: string, method = 'GET', body?: JsonObject) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      Authorization: `AccessKey ${token(auth)}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`MessageBird API error (${response.status}): ${text || response.statusText}`)
  return data
}

const sendSmsAction = createAction({
  name: 'send_sms',
  displayName: 'Send SMS',
  description: 'Send an SMS through the MessageBird SMS API.',
  requireAuth: true,
  props: {
    originator: Property.ShortText({ displayName: 'Originator', description: 'Sender name or number.', required: true }),
    recipients: Property.Array({ displayName: 'Recipients', description: 'Recipient phone numbers. MessageBird allows multiple recipients per request.', required: true }),
    body: Property.LongText({ displayName: 'Message Body', required: true }),
    reference: Property.ShortText({ displayName: 'Reference', description: 'Optional customer reference.', required: false }),
    reportUrl: Property.ShortText({ displayName: 'Report URL', description: 'Optional delivery report callback URL.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { originator: string; recipients: unknown[]; body: string; reference?: string; reportUrl?: string }
    const recipients = Array.isArray(props.recipients) ? props.recipients.map(String).filter(Boolean) : []
    if (recipients.length === 0) throw new Error('At least one recipient is required.')
    return messagebirdRequest(context.auth, REST_BASE_URL, '/messages', 'POST', compact({
      originator: props.originator,
      recipients,
      body: props.body,
      reference: props.reference,
      reportUrl: props.reportUrl,
    }))
  },
})

const getMessageAction = createAction({
  name: 'get_message',
  displayName: 'Get Message',
  description: 'Retrieve one MessageBird SMS message by ID.',
  requireAuth: true,
  props: {
    messageId: Property.ShortText({ displayName: 'Message ID', required: true }),
  },
  async run(context) {
    const { messageId } = context.propsValue as unknown as { messageId: string }
    return messagebirdRequest(context.auth, REST_BASE_URL, `/messages/${encodeURIComponent(messageId)}`)
  },
})

const listMessagesAction = createAction({
  name: 'list_messages',
  displayName: 'List Messages',
  description: 'List a bounded page of MessageBird SMS messages.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { limit?: number; offset?: number }
    return messagebirdRequest(context.auth, REST_BASE_URL, `/messages${query({ limit: props.limit ?? 25, offset: props.offset ?? 0 })}`)
  },
})

const sendConversationMessageAction = createAction({
  name: 'send_conversation_message',
  displayName: 'Send Conversation Message',
  description: 'Send a text message into an existing MessageBird Conversations conversation.',
  requireAuth: true,
  props: {
    conversationId: Property.ShortText({ displayName: 'Conversation ID', required: true }),
    channelId: Property.ShortText({ displayName: 'Channel ID', required: true }),
    text: Property.LongText({ displayName: 'Text', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { conversationId: string; channelId: string; text: string }
    return messagebirdRequest(context.auth, CONVERSATIONS_BASE_URL, `/conversations/${encodeURIComponent(props.conversationId)}/messages`, 'POST', {
      channelId: props.channelId,
      type: 'text',
      content: { text: props.text },
    })
  },
})

const webhookTrigger = createTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: 'Receive MessageBird SMS or Conversations webhooks. Configure this URL in MessageBird/Bird; signature verification is not performed by this trigger.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    type: Property.ShortText({ displayName: 'Type Filter', description: 'Optional exact type/event filter.', required: false }),
  },
  sampleData: { id: 'message-id', conversationId: 'conversation-id', type: 'message.created' },
  async onEnable(context) {
    await context.store.put('messagebirdWebhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('messagebirdWebhookUrl')
  },
  async run(context) {
    const props = context.propsValue as unknown as { type?: string }
    const body = ((context.payload as { body?: unknown }).body ?? context.payload) as JsonObject
    const type = String(body.type ?? body.event ?? '')
    if (props.type && type !== props.type) return []
    return [body]
  },
})

export const messagebird = createPiece({
  displayName: 'MessageBird / Bird',
  description: 'MessageBird and Bird messaging APIs for SMS, conversations, and webhooks.',
  logoUrl: 'https://weavz.io/integrations/messagebird.svg',
  authors: [],
  categories: [PieceCategory.COMMUNICATION],
  auth: PieceAuth.SecretText({
    displayName: 'Access Key',
    description: 'MessageBird/Bird API access key.',
    required: true,
  }),
  actions: [sendSmsAction, getMessageAction, listMessagesAction, sendConversationMessageAction],
  triggers: [webhookTrigger],
})
