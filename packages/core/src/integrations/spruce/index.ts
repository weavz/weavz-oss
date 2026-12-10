import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>
type QueryValue = string | number | boolean | undefined | null

const BASE_URL = 'https://api.sprucehealth.com/v1'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function appendQuery(path: string, query?: Record<string, QueryValue>): string {
  if (!query) return path
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (hasValue(value)) params.set(key, String(value))
  }
  const text = params.toString()
  return text ? `${path}?${text}` : path
}

function compact(value: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => hasValue(entry)))
}

function jsonObject(value: unknown, label: string): JsonObject | undefined {
  if (!hasValue(value)) return undefined
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  if (typeof value !== 'string') throw new Error(`${label} must be a JSON object.`)
  const parsed = JSON.parse(value) as unknown
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${label} must be a JSON object.`)
  }
  return parsed as JsonObject
}

function jsonArray(value: unknown, label: string): unknown[] | undefined {
  if (!hasValue(value)) return undefined
  if (Array.isArray(value)) return value
  if (typeof value !== 'string') throw new Error(`${label} must be a JSON array.`)
  const parsed = JSON.parse(value) as unknown
  if (!Array.isArray(parsed)) throw new Error(`${label} must be a JSON array.`)
  return parsed
}

function clamp(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = Number(value ?? fallback)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(Math.max(Math.trunc(parsed), min), max)
}

async function spruceRequest(
  auth: unknown,
  path: string,
  options: { method?: string; query?: Record<string, QueryValue>; body?: JsonObject; idempotencyKey?: string } = {},
) {
  const method = options.method ?? 'GET'
  const headers: Record<string, string> = {
    Authorization: `Bearer ${secretTextValue(auth, 'Spruce Health bearer token')}`,
    Accept: 'application/json',
    'Content-Type': 'application/json',
  }
  if (options.idempotencyKey) headers['s-idempotency-key'] = options.idempotencyKey
  const response = await fetch(`${BASE_URL}${appendQuery(path, options.query)}`, {
    method,
    headers,
    ...(options.body && method !== 'GET' ? { body: JSON.stringify(options.body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok) {
    throw new Error(`Spruce Health API error (${response.status}): ${text || response.statusText}`)
  }
  return data
}

const searchContactsAction = createAction({
  name: 'search_contacts',
  displayName: 'Search Contacts',
  description: 'Search Spruce contacts by free text or structured contact filters.',
  requireAuth: true,
  props: {
    freeText: Property.ShortText({ displayName: 'Free Text', required: false }),
    structured: Property.Json({ displayName: 'Structured Search', description: 'Optional Spruce contact structured-search object.', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
    paginationToken: Property.ShortText({ displayName: 'Pagination Token', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { freeText?: string; structured?: unknown; pageSize?: number; paginationToken?: string }
    return spruceRequest(context.auth, '/contacts/search', {
      method: 'POST',
      query: { pageSize: clamp(props.pageSize, 50, 1, 500), paginationToken: props.paginationToken },
      body: compact({ freeText: props.freeText, structured: jsonObject(props.structured, 'Structured Search') }),
    })
  },
})

const getContactAction = createAction({
  name: 'get_contact',
  displayName: 'Get Contact',
  description: 'Get one Spruce contact by contact ID.',
  requireAuth: true,
  props: {
    contactId: Property.ShortText({ displayName: 'Contact ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { contactId: string }
    return spruceRequest(context.auth, `/contacts/${encodeURIComponent(props.contactId)}`)
  },
})

const createContactAction = createAction({
  name: 'create_contact',
  displayName: 'Create Contact',
  description: 'Create a Spruce contact. At least one name or contact field is required by Spruce.',
  requireAuth: true,
  props: {
    category: Property.StaticDropdown({
      displayName: 'Category',
      required: false,
      defaultValue: 'patient',
      options: { options: [{ label: 'Patient', value: 'patient' }, { label: 'Professional', value: 'professional' }] },
    }),
    givenName: Property.ShortText({ displayName: 'Given Name', required: false }),
    familyName: Property.ShortText({ displayName: 'Family Name', required: false }),
    dateOfBirth: Property.ShortText({ displayName: 'Date of Birth', description: 'YYYY-MM-DD.', required: false }),
    gender: Property.StaticDropdown({
      displayName: 'Gender',
      required: false,
      options: { options: [
        { label: 'Unknown', value: 'unknown' },
        { label: 'Male', value: 'male' },
        { label: 'Female', value: 'female' },
        { label: 'Other', value: 'other' },
      ] },
    }),
    emailAddresses: Property.Json({ displayName: 'Email Addresses', description: 'Optional Spruce emailAddresses array.', required: false }),
    phoneNumbers: Property.Json({ displayName: 'Phone Numbers', description: 'Optional Spruce phoneNumbers array.', required: false }),
    tagIds: Property.Json({ displayName: 'Tag IDs', description: 'Optional array of Spruce contact tag IDs.', required: false }),
    additionalFields: Property.Json({ displayName: 'Additional Contact Fields', description: 'Optional documented Spruce Contact fields.', required: false }),
    idempotencyKey: Property.ShortText({ displayName: 'Idempotency Key', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      category?: string
      givenName?: string
      familyName?: string
      dateOfBirth?: string
      gender?: string
      emailAddresses?: unknown
      phoneNumbers?: unknown
      tagIds?: unknown
      additionalFields?: unknown
      idempotencyKey?: string
    }
    return spruceRequest(context.auth, '/contacts', {
      method: 'POST',
      idempotencyKey: props.idempotencyKey,
      body: {
        ...(jsonObject(props.additionalFields, 'Additional Contact Fields') ?? {}),
        category: props.category ?? 'patient',
        givenName: props.givenName,
        familyName: props.familyName,
        dateOfBirth: props.dateOfBirth,
        gender: props.gender,
        emailAddresses: jsonArray(props.emailAddresses, 'Email Addresses'),
        phoneNumbers: jsonArray(props.phoneNumbers, 'Phone Numbers'),
        tagIds: jsonArray(props.tagIds, 'Tag IDs'),
      },
    })
  },
})

const createIntegrationLinkAction = createAction({
  name: 'create_contact_integration_link',
  displayName: 'Create Contact Integration Link',
  description: 'Link a Spruce contact to an external system ID or URL.',
  requireAuth: true,
  props: {
    contactId: Property.ShortText({ displayName: 'Contact ID', required: true }),
    type: Property.StaticDropdown({
      displayName: 'Integration Type',
      required: true,
      options: { options: [
        { label: 'Custom', value: 'custom' },
        { label: 'Elation', value: 'elation' },
        { label: 'Hint', value: 'hint' },
        { label: 'Athena', value: 'athena' },
      ] },
    }),
    externalId: Property.ShortText({ displayName: 'External ID', required: true }),
    url: Property.ShortText({ displayName: 'URL', description: 'Required by Spruce for custom integration links.', required: false }),
    idempotencyKey: Property.ShortText({ displayName: 'Idempotency Key', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { contactId: string; type: string; externalId: string; url?: string; idempotencyKey?: string }
    return spruceRequest(context.auth, `/contacts/${encodeURIComponent(props.contactId)}/integrationlinks`, {
      method: 'POST',
      idempotencyKey: props.idempotencyKey,
      body: compact({ type: props.type, externalId: props.externalId, url: props.url }),
    })
  },
})

const listConversationsAction = createAction({
  name: 'list_conversations',
  displayName: 'List Conversations',
  description: 'List Spruce conversations ordered by creation or last-message time.',
  requireAuth: true,
  props: {
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
    paginationToken: Property.ShortText({ displayName: 'Pagination Token', required: false }),
    orderBy: Property.StaticDropdown({
      displayName: 'Order By',
      required: true,
      defaultValue: 'last_message',
      options: { options: [{ label: 'Last Message', value: 'last_message' }, { label: 'Created', value: 'created' }] },
    }),
    startFrom: Property.ShortText({ displayName: 'Start From', description: 'RFC 3339 timestamp for delta queries.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { pageSize?: number; paginationToken?: string; orderBy?: string; startFrom?: string }
    return spruceRequest(context.auth, '/conversations', {
      query: {
        pageSize: clamp(props.pageSize, 50, 1, 200),
        paginationToken: props.paginationToken,
        orderBy: props.orderBy ?? 'last_message',
        startFrom: props.startFrom,
      },
    })
  },
})

const listConversationItemsAction = createAction({
  name: 'list_conversation_items',
  displayName: 'List Conversation Items',
  description: 'List messages/items in one Spruce conversation.',
  requireAuth: true,
  props: {
    conversationId: Property.ShortText({ displayName: 'Conversation ID', required: true }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
    order: Property.StaticDropdown({
      displayName: 'Order',
      required: false,
      defaultValue: 'newest_first',
      options: { options: [{ label: 'Newest First', value: 'newest_first' }, { label: 'Oldest First', value: 'oldest_first' }] },
    }),
    paginationToken: Property.ShortText({ displayName: 'Pagination Token', required: false }),
    startFrom: Property.ShortText({ displayName: 'Start From', description: 'Created-time lower bound.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { conversationId: string; pageSize?: number; order?: string; paginationToken?: string; startFrom?: string }
    return spruceRequest(context.auth, `/conversations/${encodeURIComponent(props.conversationId)}/items`, {
      query: {
        pageSize: clamp(props.pageSize, 50, 1, 200),
        order: props.order,
        paginationToken: props.paginationToken,
        startFrom: props.startFrom,
      },
    })
  },
})

const createConversationAction = createAction({
  name: 'create_conversation',
  displayName: 'Create Conversation',
  description: 'Create a secure or note conversation using the documented Spruce conversation body.',
  requireAuth: true,
  props: {
    type: Property.StaticDropdown({
      displayName: 'Type',
      required: true,
      options: { options: [{ label: 'Secure', value: 'secure' }, { label: 'Note', value: 'note' }] },
    }),
    secure: Property.Json({ displayName: 'Secure Conversation Body', required: false }),
    note: Property.Json({ displayName: 'Note Conversation Body', required: false }),
    idempotencyKey: Property.ShortText({ displayName: 'Idempotency Key', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { type: string; secure?: unknown; note?: unknown; idempotencyKey?: string }
    return spruceRequest(context.auth, '/conversations', {
      method: 'POST',
      idempotencyKey: props.idempotencyKey,
      body: compact({
        type: props.type,
        secure: jsonObject(props.secure, 'Secure Conversation Body'),
        note: jsonObject(props.note, 'Note Conversation Body'),
      }),
    })
  },
})

const postConversationMessageAction = createAction({
  name: 'post_conversation_message',
  displayName: 'Post Conversation Message',
  description: 'Post a message to a Spruce conversation. Use exact conversation and optional author IDs.',
  requireAuth: true,
  props: {
    conversationId: Property.ShortText({ displayName: 'Conversation ID', required: true }),
    text: Property.LongText({ displayName: 'Text', required: true }),
    author: Property.ShortText({ displayName: 'Author Member/Team/Organization ID', required: false }),
    internal: Property.Checkbox({ displayName: 'Internal Message', required: false, defaultValue: false }),
    stayArchived: Property.Checkbox({ displayName: 'Stay Archived', required: false, defaultValue: false }),
    attachments: Property.Json({ displayName: 'Attachments', description: 'Optional Spruce attachments array, max 5.', required: false }),
    idempotencyKey: Property.ShortText({ displayName: 'Idempotency Key', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      conversationId: string
      text: string
      author?: string
      internal?: boolean
      stayArchived?: boolean
      attachments?: unknown
      idempotencyKey?: string
    }
    return spruceRequest(context.auth, `/conversations/${encodeURIComponent(props.conversationId)}/messages`, {
      method: 'POST',
      idempotencyKey: props.idempotencyKey,
      body: compact({
        author: props.author,
        body: [{ type: 'text', value: props.text }],
        internal: props.internal ?? false,
        stayArchived: props.stayArchived ?? false,
        attachments: jsonArray(props.attachments, 'Attachments'),
      }),
    })
  },
})

const scheduleConversationMessageAction = createAction({
  name: 'schedule_conversation_message',
  displayName: 'Schedule Conversation Message',
  description: 'Schedule a Spruce message to be sent in a conversation at a specific time.',
  requireAuth: true,
  props: {
    conversationId: Property.ShortText({ displayName: 'Conversation ID', required: true }),
    text: Property.LongText({ displayName: 'Text', required: true }),
    sendAt: Property.ShortText({ displayName: 'Send At', description: 'RFC 3339 date-time.', required: true }),
    author: Property.ShortText({ displayName: 'Author Member/Team/Organization ID', required: false }),
    idempotencyKey: Property.ShortText({ displayName: 'Idempotency Key', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { conversationId: string; text: string; sendAt: string; author?: string; idempotencyKey?: string }
    return spruceRequest(context.auth, `/conversations/${encodeURIComponent(props.conversationId)}/scheduledmessages`, {
      method: 'POST',
      idempotencyKey: props.idempotencyKey,
      body: compact({ sendAt: props.sendAt, message: compact({ author: props.author, body: [{ type: 'text', value: props.text }] }) }),
    })
  },
})

const updateConversationAction = createAction({
  name: 'update_conversation',
  displayName: 'Update Conversation',
  description: 'Archive/unarchive, assign, or tag a Spruce conversation.',
  requireAuth: true,
  props: {
    conversationId: Property.ShortText({ displayName: 'Conversation ID', required: true }),
    archived: Property.Checkbox({ displayName: 'Archived', required: false }),
    assignToMemberId: Property.ShortText({ displayName: 'Assign To Member/Team ID', required: false }),
    tagIds: Property.Json({ displayName: 'Tag IDs', description: 'Optional array of Spruce conversation tag IDs.', required: false }),
    idempotencyKey: Property.ShortText({ displayName: 'Idempotency Key', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { conversationId: string; archived?: boolean; assignToMemberId?: string; tagIds?: unknown; idempotencyKey?: string }
    return spruceRequest(context.auth, `/conversations/${encodeURIComponent(props.conversationId)}`, {
      method: 'PATCH',
      idempotencyKey: props.idempotencyKey,
      body: compact({ archived: props.archived, assignToMemberId: props.assignToMemberId, tagIds: jsonArray(props.tagIds, 'Tag IDs') }),
    })
  },
})

const listInternalEndpointsAction = createAction({
  name: 'list_internal_endpoints',
  displayName: 'List Internal Endpoints',
  description: 'List Spruce phone numbers, fax numbers, email addresses, and Spruce Links that can send messages.',
  requireAuth: true,
  props: {},
  async run(context) {
    return spruceRequest(context.auth, '/internalendpoints')
  },
})

const listWebhookEndpointsAction = createAction({
  name: 'list_webhook_endpoints',
  displayName: 'List Webhook Endpoints',
  description: 'List Spruce webhook destination endpoints registered for the organization.',
  requireAuth: true,
  props: {},
  async run(context) {
    return spruceRequest(context.auth, '/webhooks/endpoints')
  },
})

const createWebhookEndpointAction = createAction({
  name: 'create_webhook_endpoint',
  displayName: 'Create Webhook Endpoint',
  description: 'Create a Spruce webhook destination endpoint for organization events.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    url: Property.ShortText({ displayName: 'Webhook URL', required: true }),
    idempotencyKey: Property.ShortText({ displayName: 'Idempotency Key', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { name: string; url: string; idempotencyKey?: string }
    return spruceRequest(context.auth, '/webhooks/endpoints', {
      method: 'POST',
      idempotencyKey: props.idempotencyKey,
      body: { name: props.name, url: props.url },
    })
  },
})

const deleteWebhookEndpointAction = createAction({
  name: 'delete_webhook_endpoint',
  displayName: 'Delete Webhook Endpoint',
  description: 'Delete a Spruce webhook destination endpoint by ID.',
  requireAuth: true,
  props: {
    endpointId: Property.ShortText({ displayName: 'Endpoint ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { endpointId: string }
    return spruceRequest(context.auth, `/webhooks/endpoints/${encodeURIComponent(props.endpointId)}`, { method: 'DELETE' })
  },
})

const webhookEventReceivedTrigger = createTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: 'Receive Spruce webhook events from an endpoint created in Spruce. This trigger does not verify signatures.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {},
  sampleData: {
    eventType: 'conversationItem.created',
    requestID: 'req_123',
    conversationId: 'conv_123',
  },
  async onEnable(context) {
    await context.store.put('spruceWebhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('spruceWebhookUrl')
  },
  async run(context) {
    return [context.payload.body as JsonObject]
  },
})

export const spruce = createPiece({
  displayName: 'Spruce Health',
  description: 'Healthcare communication platform for contacts, conversations, secure messages, and patient communication webhooks.',
  logoUrl: 'https://weavz.io/integrations/spruce.svg',
  authors: [],
  categories: [PieceCategory.COMMUNICATION],
  auth: PieceAuth.SecretText({
    displayName: 'Bearer Token',
    description: 'Spruce Health API bearer token.',
    required: true,
  }),
  actions: [
    searchContactsAction,
    getContactAction,
    createContactAction,
    createIntegrationLinkAction,
    listConversationsAction,
    listConversationItemsAction,
    createConversationAction,
    postConversationMessageAction,
    scheduleConversationMessageAction,
    updateConversationAction,
    listInternalEndpointsAction,
    listWebhookEndpointsAction,
    createWebhookEndpointAction,
    deleteWebhookEndpointAction,
  ],
  triggers: [webhookEventReceivedTrigger],
})
