import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type ClickSendAuth = { username: string; apiKey: string }
type JsonObject = Record<string, unknown>

const BASE_URL = 'https://rest.clicksend.com/v3'

function authValue(auth: unknown) {
  return auth as ClickSendAuth
}

function basic(auth: ClickSendAuth) {
  return `Basic ${btoa(`${auth.username}:${auth.apiKey}`)}`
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

async function clicksendRequest(auth: ClickSendAuth, path: string, method = 'GET', body?: JsonObject) {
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
  if (!response.ok) throw new Error(`ClickSend API error (${response.status}): ${text || response.statusText}`)
  return data
}

const sendSmsAction = createAction({
  name: 'send_sms',
  displayName: 'Send SMS',
  description: 'Send one SMS message through ClickSend.',
  requireAuth: true,
  props: {
    to: Property.ShortText({ displayName: 'To', description: 'Recipient phone number in international format.', required: true }),
    body: Property.LongText({ displayName: 'Message Body', required: true }),
    from: Property.ShortText({ displayName: 'From', description: 'Approved sender ID or number.', required: false }),
    source: Property.ShortText({ displayName: 'Source', description: 'Optional source label for reporting.', required: false }),
    customString: Property.ShortText({ displayName: 'Custom String', description: 'Optional customer reference returned in reports.', required: false }),
    schedule: Property.Number({ displayName: 'Schedule Timestamp', description: 'Optional Unix timestamp to schedule delivery.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { to: string; body: string; from?: string; source?: string; customString?: string; schedule?: number }
    return clicksendRequest(authValue(context.auth), '/sms/send', 'POST', {
      messages: [compact({
        to: props.to,
        body: props.body,
        from: props.from,
        source: props.source,
        custom_string: props.customString,
        schedule: props.schedule,
      })],
    })
  },
})

const sendMmsAction = createAction({
  name: 'send_mms',
  displayName: 'Send MMS',
  description: 'Send one MMS message. Supplying media is an explicit opt-in.',
  requireAuth: true,
  props: {
    to: Property.ShortText({ displayName: 'To', required: true }),
    body: Property.LongText({ displayName: 'Message Body', required: false }),
    mediaUrl: Property.ShortText({ displayName: 'Media URL', description: 'Public media URL to include.', required: true }),
    subject: Property.ShortText({ displayName: 'Subject', required: false }),
    from: Property.ShortText({ displayName: 'From', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { to: string; body?: string; mediaUrl: string; subject?: string; from?: string }
    return clicksendRequest(authValue(context.auth), '/mms/send', 'POST', {
      messages: [compact({ to: props.to, body: props.body, media_url: props.mediaUrl, subject: props.subject, from: props.from })],
    })
  },
})

const listSmsHistoryAction = createAction({
  name: 'list_sms_history',
  displayName: 'List SMS History',
  description: 'List a bounded page of SMS history. Message bodies are included by ClickSend; use narrow filters.',
  requireAuth: true,
  props: {
    dateFrom: Property.Number({ displayName: 'Date From', description: 'Unix timestamp lower bound.', required: false }),
    dateTo: Property.Number({ displayName: 'Date To', description: 'Unix timestamp upper bound.', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { dateFrom?: number; dateTo?: number; page?: number; limit?: number }
    return clicksendRequest(authValue(context.auth), `/sms/history${query({
      date_from: props.dateFrom,
      date_to: props.dateTo,
      page: props.page ?? 1,
      limit: props.limit ?? 25,
    })}`)
  },
})

const createContactAction = createAction({
  name: 'create_contact',
  displayName: 'Create Contact',
  description: 'Create a ClickSend contact in an existing contact list.',
  requireAuth: true,
  props: {
    listId: Property.Number({ displayName: 'List ID', required: true }),
    phoneNumber: Property.ShortText({ displayName: 'Phone Number', required: true }),
    firstName: Property.ShortText({ displayName: 'First Name', required: false }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: false }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { listId: number; phoneNumber: string; firstName?: string; lastName?: string; email?: string }
    return clicksendRequest(authValue(context.auth), `/lists/${props.listId}/contacts`, 'POST', compact({
      phone_number: props.phoneNumber,
      first_name: props.firstName,
      last_name: props.lastName,
      email: props.email,
    }))
  },
})

const deleteContactAction = createAction({
  name: 'delete_contact',
  displayName: 'Delete Contact',
  description: 'Delete a ClickSend contact by exact list and contact ID. Requires confirmation.',
  requireAuth: true,
  props: {
    listId: Property.Number({ displayName: 'List ID', required: true }),
    contactId: Property.Number({ displayName: 'Contact ID', required: true }),
    confirm: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the contact ID, for example DELETE 123.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { listId: number; contactId: number; confirm: string }
    const expected = `DELETE ${props.contactId}`
    if (props.confirm !== expected) throw new Error(`Confirmation must exactly equal "${expected}"`)
    return clicksendRequest(authValue(context.auth), `/lists/${props.listId}/contacts/${props.contactId}`, 'DELETE')
  },
})

const webhookTrigger = createTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: 'Receive ClickSend inbound SMS, delivery-report, or opt-out webhooks. Configure this URL in ClickSend; signature verification is not performed by this trigger.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    eventType: Property.ShortText({ displayName: 'Event Type Filter', description: 'Optional exact event/type filter if ClickSend includes one.', required: false }),
  },
  sampleData: { message_id: 'message-id', from: '+15551234567', to: '+15557654321', body: 'Hello' },
  async onEnable(context) {
    await context.store.put('clicksendWebhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('clicksendWebhookUrl')
  },
  async run(context) {
    const props = context.propsValue as unknown as { eventType?: string }
    const body = ((context.payload as { body?: unknown }).body ?? context.payload) as JsonObject
    const event = String(body.event ?? body.type ?? '')
    if (props.eventType && event !== props.eventType) return []
    return [body]
  },
})

export const clicksend = createPiece({
  displayName: 'ClickSend',
  description: 'Business SMS, MMS, contact, and webhook messaging platform.',
  logoUrl: 'https://weavz.io/integrations/clicksend.svg',
  authors: [],
  categories: [PieceCategory.COMMUNICATION],
  auth: PieceAuth.CustomAuth({
    displayName: 'ClickSend Credentials',
    description: 'ClickSend Basic auth credentials: API username and API key.',
    required: true,
    props: {
      username: Property.ShortText({ displayName: 'API Username', required: true }),
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
    },
  }),
  actions: [sendSmsAction, sendMmsAction, listSmsHistoryAction, createContactAction, deleteContactAction],
  triggers: [webhookTrigger],
})
