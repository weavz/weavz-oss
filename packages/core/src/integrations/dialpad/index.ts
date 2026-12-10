import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://dialpad.com/api/v2'

type JsonObject = Record<string, unknown>

function objectValue(value: unknown): JsonObject | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : undefined
}

function token(auth: unknown) {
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

function idFromResponse(response: unknown) {
  const root = objectValue(response)
  const nestedWebhook = objectValue(root?.webhook)
  const nestedSubscription = objectValue(root?.subscription)
  return String(root?.id ?? nestedWebhook?.id ?? nestedSubscription?.id ?? '')
}

function stripSensitiveCallFields(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripSensitiveCallFields)
  const object = objectValue(value)
  if (!object) return value
  const next: JsonObject = {}
  for (const [key, item] of Object.entries(object)) {
    if (['recording_url', 'recording_urls', 'transcription_text', 'transcript', 'moments'].includes(key)) continue
    next[key] = stripSensitiveCallFields(item)
  }
  return next
}

async function dialpadRequest(tokenValue: string, path: string, method = 'GET', body?: JsonObject) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${tokenValue}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  if (response.status === 204) return {}
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Dialpad API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

async function createWebhook(tokenValue: string, webhookUrl: string) {
  const response = await dialpadRequest(tokenValue, '/webhooks', 'POST', { hook_url: webhookUrl })
  const webhookId = idFromResponse(response)
  if (!webhookId) throw new Error('Dialpad did not return a webhook ID.')
  return webhookId
}

async function deleteWebhook(tokenValue: string, webhookId: string | null) {
  if (!webhookId) return
  try {
    await dialpadRequest(tokenValue, `/webhooks/${encodeURIComponent(webhookId)}`, 'DELETE')
  } catch {
    // Ignore cleanup errors during trigger disable.
  }
}

const listCallsAction = createAction({
  name: 'list_calls',
  displayName: 'List Calls',
  description: 'List concluded calls in reverse chronological order. Recording/transcript fields are omitted unless explicitly requested.',
  requireAuth: true,
  props: {
    cursor: Property.ShortText({ displayName: 'Cursor', description: 'Pagination cursor.', required: false }),
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum 100.', required: false, defaultValue: 25 }),
    dateStartedAfter: Property.ShortText({ displayName: 'Started After', description: 'Optional ISO date-time lower bound.', required: false }),
    dateStartedBefore: Property.ShortText({ displayName: 'Started Before', description: 'Optional ISO date-time upper bound.', required: false }),
    includeSensitiveCallFields: Property.Checkbox({
      displayName: 'Include Recording/Transcript Fields',
      description: 'Return recording URLs and transcript text if Dialpad includes them.',
      required: false,
      defaultValue: false,
    }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      cursor?: string
      limit?: number
      dateStartedAfter?: string
      dateStartedBefore?: string
      includeSensitiveCallFields?: boolean
    }
    const data = await dialpadRequest(token(context.auth), `/call${toQuery({
      cursor: props.cursor,
      limit: props.limit ?? 25,
      date_started_after: props.dateStartedAfter,
      date_started_before: props.dateStartedBefore,
    })}`)
    return props.includeSensitiveCallFields ? data : stripSensitiveCallFields(data)
  },
})

const getCallAction = createAction({
  name: 'get_call',
  displayName: 'Get Call',
  description: 'Get a concluded call by ID. Recording/transcript fields are omitted unless explicitly requested.',
  requireAuth: true,
  props: {
    callId: Property.ShortText({ displayName: 'Call ID', required: true }),
    includeSensitiveCallFields: Property.Checkbox({
      displayName: 'Include Recording/Transcript Fields',
      description: 'Return recording URLs and transcript text if present.',
      required: false,
      defaultValue: false,
    }),
  },
  async run(context) {
    const { callId, includeSensitiveCallFields } = context.propsValue as unknown as { callId: string; includeSensitiveCallFields?: boolean }
    const data = await dialpadRequest(token(context.auth), `/call/${encodeURIComponent(callId)}`)
    return includeSensitiveCallFields ? data : stripSensitiveCallFields(data)
  },
})

const getCallTranscriptAction = createAction({
  name: 'get_call_transcript',
  displayName: 'Get Call Transcript',
  description: 'Retrieve the Dialpad AI transcript for a call by exact call ID. This action explicitly returns sensitive transcript content.',
  requireAuth: true,
  props: {
    callId: Property.ShortText({ displayName: 'Call ID', required: true }),
  },
  async run(context) {
    const { callId } = context.propsValue as unknown as { callId: string }
    return dialpadRequest(token(context.auth), `/transcripts/${encodeURIComponent(callId)}`)
  },
})

const listContactsAction = createAction({
  name: 'list_contacts',
  displayName: 'List Contacts',
  description: 'List Dialpad contacts.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    cursor: Property.ShortText({ displayName: 'Cursor', description: 'Pagination cursor.', required: false }),
    ownerId: Property.ShortText({ displayName: 'Owner ID', description: 'Optional owner/user ID for local contacts.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { limit?: number; cursor?: string; ownerId?: string }
    return dialpadRequest(token(context.auth), `/contacts${toQuery({ limit: props.limit ?? 25, cursor: props.cursor, owner_id: props.ownerId })}`)
  },
})

const sendSmsAction = createAction({
  name: 'send_sms',
  displayName: 'Send SMS',
  description: 'Send an SMS message via Dialpad.',
  requireAuth: true,
  props: {
    to_number: Property.ShortText({ displayName: 'To Number', description: 'Recipient phone number.', required: true }),
    text: Property.LongText({ displayName: 'Message', description: 'SMS message text.', required: true }),
    from_number: Property.ShortText({ displayName: 'From Number', description: 'Sender phone number.', required: false }),
    user_id: Property.ShortText({ displayName: 'User ID', description: 'Optional Dialpad user ID to send as.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { to_number: string; text: string; from_number?: string; user_id?: string }
    return dialpadRequest(token(context.auth), '/sms', 'POST', {
      to_number: props.to_number,
      text: props.text,
      ...(props.from_number && { from_number: props.from_number }),
      ...(props.user_id && { user_id: props.user_id }),
    })
  },
})

const listUsersAction = createAction({
  name: 'list_users',
  displayName: 'List Users',
  description: 'List Dialpad users with optional filters.',
  requireAuth: true,
  props: {
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum 100.', required: false, defaultValue: 25 }),
    email: Property.ShortText({ displayName: 'Email', description: 'Filter by email.', required: false }),
    number: Property.ShortText({ displayName: 'Number', description: 'Filter by phone number.', required: false }),
    state: Property.StaticDropdown({
      displayName: 'State',
      required: false,
      options: { options: [{ label: 'Active', value: 'active' }, { label: 'Suspended', value: 'suspended' }, { label: 'Deleted', value: 'deleted' }] },
    }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { cursor?: string; limit?: number; email?: string; number?: string; state?: string }
    return dialpadRequest(token(context.auth), `/users${toQuery({
      cursor: props.cursor,
      limit: props.limit ?? 25,
      email: props.email,
      number: props.number,
      state: props.state,
    })}`)
  },
})

const getUserAction = createAction({
  name: 'get_user',
  displayName: 'Get User',
  description: 'Get a specific Dialpad user by ID.',
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'User ID', required: true }),
  },
  async run(context) {
    const { userId } = context.propsValue as unknown as { userId: string }
    return dialpadRequest(token(context.auth), `/users/${encodeURIComponent(userId)}`)
  },
})

const listWebhooksAction = createAction({
  name: 'list_webhooks',
  displayName: 'List Webhooks',
  description: 'List Dialpad webhooks configured for the company.',
  requireAuth: true,
  props: {
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
  },
  async run(context) {
    const { cursor } = context.propsValue as unknown as { cursor?: string }
    return dialpadRequest(token(context.auth), `/webhooks${toQuery({ cursor })}`)
  },
})

const newCallTrigger = createTrigger({
  name: 'new_call',
  displayName: 'New Call Event',
  description: 'Triggers when Dialpad sends a call event for the selected call states.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    callStates: Property.Json({
      displayName: 'Call States',
      description: 'Optional array of Dialpad call states. Omit to receive all default call events.',
      required: false,
    }),
    targetType: Property.ShortText({ displayName: 'Target Type', description: 'Optional Dialpad target type such as user, office, department, or call_center.', required: false }),
    targetId: Property.ShortText({ displayName: 'Target ID', description: 'Optional target ID matching Target Type.', required: false }),
    includeSensitiveCallFields: Property.Checkbox({
      displayName: 'Include Recording/Transcript Fields',
      description: 'Return recording URLs or transcript text if Dialpad includes them in event payloads.',
      required: false,
      defaultValue: false,
    }),
  },
  sampleData: { call_id: '123', state: 'hangup', direction: 'inbound', caller: '+15551234567' },
  async onEnable(context) {
    const authToken = token(context.auth)
    const props = context.propsValue as unknown as { callStates?: unknown; targetType?: string; targetId?: string }
    const webhookId = await createWebhook(authToken, context.webhookUrl)
    const subscription = await dialpadRequest(authToken, '/subscriptions/call', 'POST', {
      webhook_id: webhookId,
      ...(Array.isArray(props.callStates) && props.callStates.length > 0 && { call_states: props.callStates }),
      ...(props.targetType && { target_type: props.targetType }),
      ...(props.targetId && { target_id: props.targetId }),
    })
    await context.store.put('dialpadCallWebhookId', webhookId)
    await context.store.put('dialpadCallSubscriptionId', idFromResponse(subscription))
  },
  async onDisable(context) {
    const authToken = token(context.auth)
    const subscriptionId = (await context.store.get('dialpadCallSubscriptionId')) as string | null
    const webhookId = (await context.store.get('dialpadCallWebhookId')) as string | null
    if (subscriptionId) {
      try {
        await dialpadRequest(authToken, `/subscriptions/call/${encodeURIComponent(subscriptionId)}`, 'DELETE')
      } catch {
        // Ignore cleanup errors during trigger disable.
      }
    }
    await deleteWebhook(authToken, webhookId)
    await context.store.delete('dialpadCallSubscriptionId')
    await context.store.delete('dialpadCallWebhookId')
  },
  async run(context) {
    const props = context.propsValue as unknown as { includeSensitiveCallFields?: boolean }
    const body = objectValue(context.payload.body) ?? objectValue(context.payload) ?? {}
    return [props.includeSensitiveCallFields ? body : stripSensitiveCallFields(body)]
  },
})

const newSmsTrigger = createTrigger({
  name: 'new_sms',
  displayName: 'New SMS Event',
  description: 'Triggers when Dialpad sends an SMS event for the selected direction.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    direction: Property.StaticDropdown({
      displayName: 'Direction',
      required: false,
      defaultValue: 'all',
      options: { options: [{ label: 'All', value: 'all' }, { label: 'Inbound', value: 'inbound' }, { label: 'Outbound', value: 'outbound' }] },
    }),
    targetType: Property.ShortText({ displayName: 'Target Type', description: 'Optional Dialpad target type such as user, office, department, or call_center.', required: false }),
    targetId: Property.ShortText({ displayName: 'Target ID', required: false }),
  },
  sampleData: { message_id: '123', direction: 'inbound', from: '+15551234567', text: 'Hello' },
  async onEnable(context) {
    const authToken = token(context.auth)
    const props = context.propsValue as unknown as { direction?: string; targetType?: string; targetId?: string }
    const webhookId = await createWebhook(authToken, context.webhookUrl)
    const subscription = await dialpadRequest(authToken, '/subscriptions/sms', 'POST', {
      webhook_id: webhookId,
      direction: props.direction || 'all',
      ...(props.targetType && { target_type: props.targetType }),
      ...(props.targetId && { target_id: props.targetId }),
    })
    await context.store.put('dialpadSmsWebhookId', webhookId)
    await context.store.put('dialpadSmsSubscriptionId', idFromResponse(subscription))
  },
  async onDisable(context) {
    const authToken = token(context.auth)
    const subscriptionId = (await context.store.get('dialpadSmsSubscriptionId')) as string | null
    const webhookId = (await context.store.get('dialpadSmsWebhookId')) as string | null
    if (subscriptionId) {
      try {
        await dialpadRequest(authToken, `/subscriptions/sms/${encodeURIComponent(subscriptionId)}`, 'DELETE')
      } catch {
        // Ignore cleanup errors during trigger disable.
      }
    }
    await deleteWebhook(authToken, webhookId)
    await context.store.delete('dialpadSmsSubscriptionId')
    await context.store.delete('dialpadSmsWebhookId')
  },
  async run(context) {
    return [objectValue(context.payload.body) ?? objectValue(context.payload) ?? {}]
  },
})

export const dialpad = createPiece({
  displayName: 'Dialpad',
  description: 'AI-powered cloud communications platform for calls, SMS, users, contacts, transcripts, and webhooks.',
  logoUrl: 'https://weavz.io/integrations/dialpad.svg',
  authors: [],
  categories: [PieceCategory.COMMUNICATION],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Dialpad API key.',
    required: true,
  }),
  actions: [
    listCallsAction,
    getCallAction,
    getCallTranscriptAction,
    listContactsAction,
    sendSmsAction,
    listUsersAction,
    getUserAction,
    listWebhooksAction,
  ],
  triggers: [newCallTrigger, newSmsTrigger],
})
