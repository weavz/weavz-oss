import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>
const BASE_URL = 'https://tms.govdelivery.com'

function compactObject(input: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined && value !== null && value !== ''))
}

function boundedNumber(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, Math.trunc(parsed)))
}

async function tmsRequest(auth: unknown, path: string, options: { method?: string; query?: JsonObject; body?: JsonObject } = {}) {
  const url = new URL(`${BASE_URL}${path}`)
  for (const [key, value] of Object.entries(compactObject(options.query || {}))) url.searchParams.set(key, String(value))
  const response = await fetch(url.toString(), {
    method: options.method || 'GET',
    headers: { 'X-AUTH-TOKEN': secretTextValue(auth, 'GovDelivery TMS authentication token'), ...(options.body ? { 'Content-Type': 'application/json' } : {}) },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok) throw new Error(`GovDelivery TMS API error (${response.status}): ${text || response.statusText}`)
  return data
}

function listAction(name: string, displayName: string, description: string, path: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
      page: Property.Number({ displayName: 'Page', required: false }),
      sortBy: Property.ShortText({ displayName: 'Sort By', required: false }),
      sortOrder: Property.StaticDropdown({ displayName: 'Sort Order', required: false, options: { options: [{ label: 'Descending', value: 'DESC' }, { label: 'Ascending', value: 'ASC' }] } }),
    },
    async run(context) {
      const { pageSize, page, sortBy, sortOrder } = context.propsValue as JsonObject
      return tmsRequest(context.auth, path, { query: compactObject({ page_size: boundedNumber(pageSize, 50, 1, 100), page, sort_by: sortBy, sort_order: sortOrder }) })
    },
  })
}

const listEmailMessagesAction = listAction('list_email_messages', 'List Email Messages', 'List GovDelivery TMS email messages.', '/messages/email')
const listSmsMessagesAction = listAction('list_sms_messages', 'List SMS Messages', 'List GovDelivery TMS SMS messages.', '/messages/sms')
const listWebhooksAction = listAction('list_webhooks', 'List Webhooks', 'List GovDelivery TMS webhooks.', '/webhooks')

const sendEmailMessageAction = createAction({
  name: 'send_email_message',
  displayName: 'Send Email Message',
  description: 'Create and send a GovDelivery TMS email message to explicit recipients.',
  requireAuth: true,
  props: {
    subject: Property.ShortText({ displayName: 'Subject', required: true }),
    body: Property.LongText({ displayName: 'Body', required: true }),
    fromAddressId: Property.ShortText({ displayName: 'From Address ID', required: false }),
    messageTypeCode: Property.ShortText({ displayName: 'Message Type Code', required: false }),
    recipients: Property.Json({ displayName: 'Recipients', description: 'Array of recipient objects accepted by TMS.', required: true }),
    defaults: Property.Json({ displayName: 'Default Macros', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return tmsRequest(context.auth, '/messages/email', { method: 'POST', body: compactObject({ subject: props.subject, body: props.body, from_address_id: props.fromAddressId, message_type_code: props.messageTypeCode, recipients: props.recipients, macros: props.defaults }) })
  },
})

const sendSmsMessageAction = createAction({
  name: 'send_sms_message',
  displayName: 'Send SMS Message',
  description: 'Create and send a GovDelivery TMS SMS message to explicit recipients.',
  requireAuth: true,
  props: {
    body: Property.LongText({ displayName: 'Body', required: true }),
    messageTypeCode: Property.ShortText({ displayName: 'Message Type Code', required: false }),
    recipients: Property.Json({ displayName: 'Recipients', description: 'Array of recipient objects accepted by TMS.', required: true }),
    defaults: Property.Json({ displayName: 'Default Macros', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return tmsRequest(context.auth, '/messages/sms', { method: 'POST', body: compactObject({ body: props.body, message_type_code: props.messageTypeCode, recipients: props.recipients, macros: props.defaults }) })
  },
})

const getMessageRecipientsAction = createAction({
  name: 'get_message_recipients',
  displayName: 'Get Message Recipients',
  description: 'List recipients for an email or SMS message, optionally filtered by delivery state.',
  requireAuth: true,
  props: {
    channel: Property.StaticDropdown({ displayName: 'Channel', required: true, options: { options: [{ label: 'Email', value: 'email' }, { label: 'SMS', value: 'sms' }] } }),
    messageId: Property.ShortText({ displayName: 'Message ID', required: true }),
    state: Property.StaticDropdown({ displayName: 'State', required: false, options: { options: [{ label: 'All', value: '' }, { label: 'Failed', value: 'failed' }, { label: 'Sent', value: 'sent' }] } }),
  },
  async run(context) {
    const { channel, messageId, state } = context.propsValue as { channel: string; messageId: string; state?: string }
    const suffix = state ? `/${state}` : ''
    return tmsRequest(context.auth, `/messages/${channel}/${encodeURIComponent(messageId)}/recipients${suffix}`)
  },
})

const upsertWebhookAction = createAction({
  name: 'upsert_webhook',
  displayName: 'Create Or Update Webhook',
  description: 'Create a new GovDelivery TMS webhook or update an existing webhook by ID.',
  requireAuth: true,
  props: {
    webhookId: Property.ShortText({ displayName: 'Webhook ID', description: 'Leave blank to create a new webhook.', required: false }),
    url: Property.ShortText({ displayName: 'Webhook URL', required: true }),
    eventType: Property.ShortText({ displayName: 'Event Type', description: 'Delivery event type such as failed or sent.', required: true }),
  },
  async run(context) {
    const { webhookId, url, eventType } = context.propsValue as { webhookId?: string; url: string; eventType: string }
    return tmsRequest(context.auth, webhookId ? `/webhooks/${encodeURIComponent(webhookId)}` : '/webhooks', { method: webhookId ? 'PUT' : 'POST', body: { url, event_type: eventType } })
  },
})

const deleteWebhookAction = createAction({
  name: 'delete_webhook',
  displayName: 'Delete Webhook',
  description: 'Delete a GovDelivery TMS webhook by ID.',
  requireAuth: true,
  props: { webhookId: Property.ShortText({ displayName: 'Webhook ID', required: true }) },
  async run(context) {
    const { webhookId } = context.propsValue as { webhookId: string }
    return tmsRequest(context.auth, `/webhooks/${encodeURIComponent(webhookId)}`, { method: 'DELETE' })
  },
})

const listTemplatesAction = createAction({
  name: 'list_templates',
  displayName: 'List Templates',
  description: 'List GovDelivery TMS email or SMS templates.',
  requireAuth: true,
  props: { channel: Property.StaticDropdown({ displayName: 'Channel', required: true, options: { options: [{ label: 'Email', value: 'email' }, { label: 'SMS', value: 'sms' }] } }) },
  async run(context) {
    const { channel } = context.propsValue as { channel: string }
    return tmsRequest(context.auth, `/templates/${channel}`)
  },
})

const deliveryWebhookTrigger = createTrigger({
  name: 'delivery_webhook',
  displayName: 'Delivery Webhook',
  description: 'Receives a GovDelivery TMS webhook delivery. Create the webhook in TMS with this trigger URL.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {},
  sampleData: {},
  async onEnable(context) { await context.store.put('govdelivery:webhookUrl', context.webhookUrl) },
  async onDisable(context) { await context.store.delete('govdelivery:webhookUrl') },
  async run(context) { return [context.payload.body] },
})

export const granicusGovdelivery = createPiece({
  displayName: 'Granicus govDelivery TMS',
  description: 'Send and track transactional public-sector email and SMS messages with GovDelivery TMS.',
  logoUrl: 'https://weavz.io/integrations/granicus-govdelivery.svg',
  authors: [],
  categories: [PieceCategory.COMMUNICATION, PieceCategory.MARKETING],
  auth: PieceAuth.SecretText({ displayName: 'Authentication Token', description: 'GovDelivery TMS X-AUTH-TOKEN value.', required: true }),
  actions: [listEmailMessagesAction, listSmsMessagesAction, sendEmailMessageAction, sendSmsMessageAction, getMessageRecipientsAction, listWebhooksAction, upsertWebhookAction, deleteWebhookAction, listTemplatesAction],
  triggers: [deliveryWebhookTrigger],
})
