import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.telnyx.com/v2'

type JsonObject = Record<string, unknown>

function objectValue(value: unknown): JsonObject | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : undefined
}

function apiKey(auth: unknown) {
  return auth as string
}

function toQuery(params: Record<string, string | number | boolean | undefined>) {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') query.set(key, String(value))
  }
  const text = query.toString()
  return text ? `?${text}` : ''
}

function stripSensitiveUrls(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripSensitiveUrls)
  const object = objectValue(value)
  if (!object) return value
  const next: JsonObject = {}
  for (const [key, item] of Object.entries(object)) {
    if (['media_url', 'media_urls', 'recording_url', 'recording_urls', 'download_url', 'audio_url'].includes(key)) continue
    next[key] = stripSensitiveUrls(item)
  }
  return next
}

async function telnyxRequest(apiKeyValue: string, path: string, method = 'GET', body?: JsonObject) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${apiKeyValue}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Telnyx API error (${response.status}): ${error}`)
  }
  if (response.status === 204) return {}
  return response.json()
}

const sendMessageAction = createAction({
  name: 'send_message',
  displayName: 'Send Message',
  description: 'Send an SMS or MMS message with a phone number, short code, number pool, or alphanumeric sender.',
  requireAuth: true,
  props: {
    from: Property.ShortText({ displayName: 'From', description: 'Sending phone number or sender ID.', required: true }),
    to: Property.ShortText({ displayName: 'To', description: 'Recipient phone number in E.164 format.', required: true }),
    text: Property.LongText({ displayName: 'Message Text', required: true }),
    messagingProfileId: Property.ShortText({ displayName: 'Messaging Profile ID', description: 'Optional messaging profile ID to use.', required: false }),
    subject: Property.ShortText({ displayName: 'Subject', description: 'Optional MMS subject.', required: false }),
    mediaUrls: Property.Json({ displayName: 'Media URLs', description: 'Optional array of media URLs for MMS. Supplying media is an explicit opt-in.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      from: string
      to: string
      text: string
      messagingProfileId?: string
      subject?: string
      mediaUrls?: unknown
    }
    if (props.mediaUrls !== undefined && !Array.isArray(props.mediaUrls)) throw new Error('Media URLs must be a JSON array of URL strings.')
    return telnyxRequest(apiKey(context.auth), '/messages', 'POST', {
      from: props.from,
      to: props.to,
      text: props.text,
      ...(props.messagingProfileId && { messaging_profile_id: props.messagingProfileId }),
      ...(props.subject && { subject: props.subject }),
      ...(Array.isArray(props.mediaUrls) && props.mediaUrls.length > 0 && { media_urls: props.mediaUrls }),
    })
  },
})

const getMessageAction = createAction({
  name: 'get_message',
  displayName: 'Get Message',
  description: 'Retrieve a Telnyx message by ID. Media URLs are omitted unless explicitly requested.',
  requireAuth: true,
  props: {
    messageId: Property.ShortText({ displayName: 'Message ID', required: true }),
    includeMediaUrls: Property.Checkbox({ displayName: 'Include Media URLs', description: 'Return message media URLs if Telnyx includes them.', required: false, defaultValue: false }),
  },
  async run(context) {
    const { messageId, includeMediaUrls } = context.propsValue as unknown as { messageId: string; includeMediaUrls?: boolean }
    const data = await telnyxRequest(apiKey(context.auth), `/messages/${encodeURIComponent(messageId)}`)
    return includeMediaUrls ? data : stripSensitiveUrls(data)
  },
})

const searchDetailRecordsAction = createAction({
  name: 'search_detail_records',
  displayName: 'Search Detail Records',
  description: 'Search Telnyx detail records, commonly used for delivered message records. Requires a record type filter.',
  requireAuth: true,
  props: {
    recordType: Property.StaticDropdown({
      displayName: 'Record Type',
      required: true,
      defaultValue: 'message',
      options: { options: [{ label: 'Message', value: 'message' }, { label: 'Call', value: 'call' }] },
    }),
    status: Property.ShortText({ displayName: 'Status', description: 'Optional status filter, e.g. delivered.', required: false }),
    createdAtGte: Property.ShortText({ displayName: 'Created At GTE', description: 'Optional ISO date-time lower bound.', required: false }),
    createdAtLte: Property.ShortText({ displayName: 'Created At LTE', description: 'Optional ISO date-time upper bound.', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 20 }),
    pageNumber: Property.Number({ displayName: 'Page Number', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      recordType: string
      status?: string
      createdAtGte?: string
      createdAtLte?: string
      pageSize?: number
      pageNumber?: number
    }
    return telnyxRequest(apiKey(context.auth), `/detail_records${toQuery({
      'filter[record_type]': props.recordType,
      'filter[status]': props.status,
      'filter[created_at][gte]': props.createdAtGte,
      'filter[created_at][lte]': props.createdAtLte,
      'page[size]': props.pageSize ?? 20,
      'page[number]': props.pageNumber ?? 1,
      sort: '-created_at',
    })}`)
  },
})

const listMessagingProfilesAction = createAction({
  name: 'list_messaging_profiles',
  displayName: 'List Messaging Profiles',
  description: 'List messaging profiles in your Telnyx account.',
  requireAuth: true,
  props: {
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 20 }),
    pageNumber: Property.Number({ displayName: 'Page Number', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const { pageSize, pageNumber } = context.propsValue as unknown as { pageSize?: number; pageNumber?: number }
    return telnyxRequest(apiKey(context.auth), `/messaging_profiles${toQuery({ 'page[size]': pageSize ?? 20, 'page[number]': pageNumber ?? 1 })}`)
  },
})

const listPhoneNumbersAction = createAction({
  name: 'list_phone_numbers',
  displayName: 'List Phone Numbers',
  description: 'List phone numbers in your Telnyx account.',
  requireAuth: true,
  props: {
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 20 }),
    pageNumber: Property.Number({ displayName: 'Page Number', required: false, defaultValue: 1 }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: { options: [{ label: 'Active', value: 'active' }, { label: 'Purchase Pending', value: 'purchase-pending' }, { label: 'Port Pending', value: 'port-pending' }, { label: 'Deleted', value: 'deleted' }] },
    }),
  },
  async run(context) {
    const { pageSize, pageNumber, status } = context.propsValue as unknown as { pageSize?: number; pageNumber?: number; status?: string }
    return telnyxRequest(apiKey(context.auth), `/phone_numbers${toQuery({
      'page[size]': pageSize ?? 20,
      'page[number]': pageNumber ?? 1,
      'filter[status]': status,
    })}`)
  },
})

const listCallControlApplicationsAction = createAction({
  name: 'list_call_control_applications',
  displayName: 'List Call Control Applications',
  description: 'List Telnyx call control applications and their webhook configuration.',
  requireAuth: true,
  props: {
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 20 }),
    pageNumber: Property.Number({ displayName: 'Page Number', required: false, defaultValue: 1 }),
    active: Property.Checkbox({ displayName: 'Active Only', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { pageSize?: number; pageNumber?: number; active?: boolean }
    return telnyxRequest(apiKey(context.auth), `/call_control_applications${toQuery({
      'page[size]': props.pageSize ?? 20,
      'page[number]': props.pageNumber ?? 1,
      'filter[active]': props.active === true ? true : undefined,
    })}`)
  },
})

const getCallControlApplicationAction = createAction({
  name: 'get_call_control_application',
  displayName: 'Get Call Control Application',
  description: 'Retrieve a Telnyx call control application by exact ID.',
  requireAuth: true,
  props: {
    applicationId: Property.ShortText({ displayName: 'Application ID', required: true }),
  },
  async run(context) {
    const { applicationId } = context.propsValue as unknown as { applicationId: string }
    return telnyxRequest(apiKey(context.auth), `/call_control_applications/${encodeURIComponent(applicationId)}`)
  },
})

const createCallAction = createAction({
  name: 'create_call',
  displayName: 'Create Call',
  description: 'Dial a phone number or SIP URI through a Telnyx connection.',
  requireAuth: true,
  props: {
    connectionId: Property.ShortText({ displayName: 'Connection ID', description: 'The connection ID to use for the call.', required: true }),
    to: Property.ShortText({ displayName: 'To', description: 'Phone number or SIP URI to dial.', required: true }),
    from: Property.ShortText({ displayName: 'From', description: 'Caller ID phone number in E.164 format.', required: true }),
    webhookUrl: Property.ShortText({ displayName: 'Webhook URL', description: 'Optional command webhook URL override.', required: false }),
    clientState: Property.ShortText({ displayName: 'Client State', description: 'Optional opaque state returned in webhooks.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { connectionId: string; to: string; from: string; webhookUrl?: string; clientState?: string }
    return telnyxRequest(apiKey(context.auth), '/calls', 'POST', {
      connection_id: props.connectionId,
      to: props.to,
      from: props.from,
      ...(props.webhookUrl && { webhook_url: props.webhookUrl }),
      ...(props.clientState && { client_state: props.clientState }),
    })
  },
})

const webhookEventReceivedTrigger = createTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: 'Receive Telnyx webhooks from a messaging profile or call control application. Configure this webhook URL in Telnyx; signature verification is not performed by this trigger.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    eventTypes: Property.Json({ displayName: 'Event Types', description: 'Optional array of exact event_type values to allow.', required: false }),
    includeSensitiveUrls: Property.Checkbox({ displayName: 'Include Sensitive URLs', description: 'Return media or recording URLs present in webhook payloads.', required: false, defaultValue: false }),
  },
  sampleData: { data: { event_type: 'message.received', id: 'event-id', payload: { id: 'message-id', from: '+15551234567' } } },
  async onEnable(context) {
    await context.store.put('telnyxWebhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('telnyxWebhookUrl')
  },
  async run(context) {
    const props = context.propsValue as unknown as { eventTypes?: unknown; includeSensitiveUrls?: boolean }
    const payload = objectValue(context.payload.body) ?? objectValue(context.payload) ?? {}
    const eventType = String(objectValue(payload.data)?.event_type ?? payload.event_type ?? '')
    if (Array.isArray(props.eventTypes) && props.eventTypes.length > 0 && !props.eventTypes.includes(eventType)) return []
    return [props.includeSensitiveUrls ? payload : stripSensitiveUrls(payload)]
  },
})

export const telnyx = createPiece({
  displayName: 'Telnyx',
  description: 'Cloud communications platform for SMS, MMS, voice, phone numbers, and call-control webhooks.',
  logoUrl: 'https://weavz.io/integrations/telnyx.svg',
  authors: [],
  categories: [PieceCategory.COMMUNICATION],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Telnyx API key (v2).',
    required: true,
  }),
  actions: [
    sendMessageAction,
    getMessageAction,
    searchDetailRecordsAction,
    listMessagingProfilesAction,
    listPhoneNumbersAction,
    listCallControlApplicationsAction,
    getCallControlApplicationAction,
    createCallAction,
  ],
  triggers: [webhookEventReceivedTrigger],
})
