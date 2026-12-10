import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://waba-v2.360dialog.io'

function apiKey(auth: unknown) {
  return String(auth ?? '').trim()
}

function compact(input: JsonObject) {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined && value !== null && value !== ''))
}

async function dialogRequest(auth: unknown, path: string, method = 'GET', body?: JsonObject) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'D360-API-KEY': apiKey(auth),
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`360dialog API error (${response.status}): ${text || response.statusText}`)
  return data
}

const sendTextMessageAction = createAction({
  name: 'send_text_message',
  displayName: 'Send Text Message',
  description: 'Send a WhatsApp text message through 360dialog within the allowed customer-service window.',
  requireAuth: true,
  props: {
    to: Property.ShortText({ displayName: 'To', description: 'WhatsApp recipient phone number.', required: true }),
    body: Property.LongText({ displayName: 'Body', required: true }),
    previewUrl: Property.Checkbox({ displayName: 'Preview URL', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { to: string; body: string; previewUrl?: boolean }
    return dialogRequest(context.auth, '/messages', 'POST', {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: props.to,
      type: 'text',
      text: { body: props.body, preview_url: props.previewUrl === true },
    })
  },
})

const sendTemplateMessageAction = createAction({
  name: 'send_template_message',
  displayName: 'Send Template Message',
  description: 'Send an approved WhatsApp template message through 360dialog.',
  requireAuth: true,
  props: {
    to: Property.ShortText({ displayName: 'To', required: true }),
    templateName: Property.ShortText({ displayName: 'Template Name', required: true }),
    languageCode: Property.ShortText({ displayName: 'Language Code', required: true, defaultValue: 'en_US' }),
    components: Property.Json({ displayName: 'Components', description: 'Optional WhatsApp template components array.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { to: string; templateName: string; languageCode: string; components?: unknown }
    if (props.components !== undefined && !Array.isArray(props.components)) throw new Error('Components must be a JSON array when supplied.')
    return dialogRequest(context.auth, '/messages', 'POST', compact({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: props.to,
      type: 'template',
      template: compact({
        name: props.templateName,
        language: { code: props.languageCode },
        components: props.components,
      }),
    }))
  },
})

const markMessageReadAction = createAction({
  name: 'mark_message_read',
  displayName: 'Mark Message Read',
  description: 'Mark an inbound WhatsApp message as read by exact message ID.',
  requireAuth: true,
  props: {
    messageId: Property.ShortText({ displayName: 'Message ID', required: true }),
  },
  async run(context) {
    const { messageId } = context.propsValue as unknown as { messageId: string }
    return dialogRequest(context.auth, '/messages', 'POST', {
      messaging_product: 'whatsapp',
      status: 'read',
      message_id: messageId,
    })
  },
})

const webhookTrigger = createTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: 'Receive 360dialog WhatsApp messages and status webhook events. Signature verification is not performed by this trigger.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    field: Property.StaticDropdown({
      displayName: 'Field Filter',
      required: false,
      options: { options: [{ label: 'All', value: '' }, { label: 'Messages', value: 'messages' }, { label: 'Statuses', value: 'statuses' }] },
    }),
  },
  sampleData: { entry: [{ changes: [{ field: 'messages', value: { messages: [{ id: 'wamid', text: { body: 'Hello' } }] } }] }] },
  async onEnable(context) {
    await context.store.put('dialog360WebhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('dialog360WebhookUrl')
  },
  async run(context) {
    const props = context.propsValue as unknown as { field?: string }
    const body = ((context.payload as { body?: unknown }).body ?? context.payload) as JsonObject
    if (!props.field) return [body]
    const entries = Array.isArray(body.entry) ? body.entry as JsonObject[] : []
    const changes = entries.flatMap((entry) => Array.isArray(entry.changes) ? entry.changes as JsonObject[] : [])
    return changes.filter((change) => String(change.field ?? '') === props.field)
  },
})

export const dialog360 = createPiece({
  displayName: '360dialog',
  description: '360dialog WhatsApp Business API for messages, templates, read receipts, and webhooks.',
  logoUrl: 'https://weavz.io/integrations/360dialog.svg',
  authors: [],
  categories: [PieceCategory.COMMUNICATION],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: '360dialog API key.',
    required: true,
  }),
  actions: [sendTextMessageAction, sendTemplateMessageAction, markMessageReadAction],
  triggers: [webhookTrigger],
})
