import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api2.frontapp.com'

function boundedNumber(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, Math.trunc(parsed)))
}

function compactObject(input: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(input).filter(([, value]) => value !== undefined && value !== null && value !== ''),
  )
}

function stringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const items = value.map((item) => String(item).trim()).filter(Boolean)
  return items.length > 0 ? items : undefined
}

function jsonObject(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  return value as Record<string, unknown>
}

async function frontRequest(auth: unknown, path: string, init: RequestInit = {}): Promise<unknown> {
  const token = String(auth ?? '').trim()
  if (!token) throw new Error('Front API token is required')
  const response = await fetch(`${BASE_URL}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
      ...(init.headers ?? {}),
    },
  })
  const text = await response.text()
  const body = text ? JSON.parse(text) : null
  if (!response.ok) {
    throw new Error(`Front API error (${response.status}): ${text || response.statusText}`)
  }
  return body ?? { status: response.status }
}

function pageParams(limit: unknown, pageToken: unknown): URLSearchParams {
  const params = new URLSearchParams()
  params.set('limit', String(boundedNumber(limit, 25, 1, 100)))
  if (pageToken) params.set('page_token', String(pageToken))
  return params
}

function resultItems(value: unknown): Array<Record<string, unknown>> {
  if (!value || typeof value !== 'object') return []
  const body = value as Record<string, unknown>
  const results = body._results
  return Array.isArray(results) ? results as Array<Record<string, unknown>> : []
}

function eventTime(event: Record<string, unknown>): number {
  const raw = event.created_at
  if (typeof raw === 'number') return raw
  if (typeof raw === 'string') {
    const parsed = Number(raw)
    if (Number.isFinite(parsed)) return parsed
    const date = new Date(raw).getTime()
    if (Number.isFinite(date)) return Math.floor(date / 1000)
  }
  return 0
}

async function pollEvents(context: any, allowedTypes?: string[]) {
  const lastSeen = Number((await context.store.get('lastEventCreatedAt')) ?? Math.floor(Date.now() / 1000))
  const params = new URLSearchParams({ limit: '50' })
  const response = await frontRequest(context.auth, `/events?${params}`)
  const events = resultItems(response)
    .filter((event) => eventTime(event) > lastSeen)
    .filter((event) => !allowedTypes?.length || allowedTypes.includes(String(event.type ?? '')))
    .sort((a, b) => eventTime(a) - eventTime(b))
  const newest = events.reduce((max, event) => Math.max(max, eventTime(event)), lastSeen)
  await context.store.put('lastEventCreatedAt', newest || Math.floor(Date.now() / 1000))
  return events
}

const listConversationsAction = createAction({
  name: 'list_conversations',
  displayName: 'List Conversations',
  description: 'List a bounded page of Front conversations.',
  requireAuth: true,
  props: {
    q: Property.ShortText({ displayName: 'Query', description: 'Optional Front conversation filter query.', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    page_token: Property.ShortText({ displayName: 'Page Token', required: false }),
  },
  async run(context) {
    const { q, limit, page_token } = context.propsValue as any
    const params = pageParams(limit, page_token)
    if (q) params.set('q', String(q))
    return frontRequest(context.auth, `/conversations?${params}`)
  },
})

const searchConversationsAction = createAction({
  name: 'search_conversations',
  displayName: 'Search Conversations',
  description: 'Search Front conversations using Front search syntax.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Search Query', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    page_token: Property.ShortText({ displayName: 'Page Token', required: false }),
  },
  async run(context) {
    const { query, limit, page_token } = context.propsValue as any
    const params = pageParams(limit, page_token)
    return frontRequest(context.auth, `/conversations/search/${encodeURIComponent(String(query))}?${params}`)
  },
})

const getConversationAction = createAction({
  name: 'get_conversation',
  displayName: 'Get Conversation',
  description: 'Fetch one Front conversation by ID.',
  requireAuth: true,
  props: {
    conversation_id: Property.ShortText({ displayName: 'Conversation ID', required: true }),
  },
  async run(context) {
    const { conversation_id } = context.propsValue as any
    return frontRequest(context.auth, `/conversations/${encodeURIComponent(String(conversation_id))}`)
  },
})

const listConversationMessagesAction = createAction({
  name: 'list_conversation_messages',
  displayName: 'List Conversation Messages',
  description: 'List messages in a Front conversation.',
  requireAuth: true,
  props: {
    conversation_id: Property.ShortText({ displayName: 'Conversation ID', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    page_token: Property.ShortText({ displayName: 'Page Token', required: false }),
  },
  async run(context) {
    const { conversation_id, limit, page_token } = context.propsValue as any
    const params = pageParams(limit, page_token)
    return frontRequest(context.auth, `/conversations/${encodeURIComponent(String(conversation_id))}/messages?${params}`)
  },
})

const listConversationCommentsAction = createAction({
  name: 'list_conversation_comments',
  displayName: 'List Conversation Comments',
  description: 'List internal comments in a Front conversation.',
  requireAuth: true,
  props: {
    conversation_id: Property.ShortText({ displayName: 'Conversation ID', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    page_token: Property.ShortText({ displayName: 'Page Token', required: false }),
  },
  async run(context) {
    const { conversation_id, limit, page_token } = context.propsValue as any
    const params = pageParams(limit, page_token)
    return frontRequest(context.auth, `/conversations/${encodeURIComponent(String(conversation_id))}/comments?${params}`)
  },
})

const sendReplyAction = createAction({
  name: 'send_reply',
  displayName: 'Send Reply',
  description: 'Reply to a Front conversation.',
  requireAuth: true,
  props: {
    conversation_id: Property.ShortText({ displayName: 'Conversation ID', required: true }),
    body: Property.LongText({ displayName: 'Body', required: true }),
    to: Property.Array({ displayName: 'To', description: 'Recipient handles. Leave empty to use Front defaults when allowed.', required: false }),
    cc: Property.Array({ displayName: 'CC', required: false }),
    bcc: Property.Array({ displayName: 'BCC', required: false }),
    author_id: Property.ShortText({ displayName: 'Author ID', required: false }),
  },
  async run(context) {
    const { conversation_id, body, to, cc, bcc, author_id } = context.propsValue as any
    return frontRequest(context.auth, `/conversations/${encodeURIComponent(String(conversation_id))}/messages`, {
      method: 'POST',
      body: JSON.stringify(compactObject({
        body,
        to: stringArray(to),
        cc: stringArray(cc),
        bcc: stringArray(bcc),
        author_id,
      })),
    })
  },
})

const addCommentAction = createAction({
  name: 'add_comment',
  displayName: 'Add Comment',
  description: 'Add an internal comment to a Front conversation.',
  requireAuth: true,
  props: {
    conversation_id: Property.ShortText({ displayName: 'Conversation ID', required: true }),
    body: Property.LongText({ displayName: 'Comment Body', required: true }),
    author_id: Property.ShortText({ displayName: 'Author ID', required: false }),
  },
  async run(context) {
    const { conversation_id, body, author_id } = context.propsValue as any
    return frontRequest(context.auth, `/conversations/${encodeURIComponent(String(conversation_id))}/comments`, {
      method: 'POST',
      body: JSON.stringify(compactObject({ body, author_id })),
    })
  },
})

const updateConversationAction = createAction({
  name: 'update_conversation',
  displayName: 'Update Conversation',
  description: 'Update Front conversation status, inbox, tags, or custom fields.',
  requireAuth: true,
  props: {
    conversation_id: Property.ShortText({ displayName: 'Conversation ID', required: true }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: { options: [
        { label: 'Open', value: 'open' },
        { label: 'Archived', value: 'archived' },
        { label: 'Deleted/Trash', value: 'deleted' },
        { label: 'Spam', value: 'spam' },
      ] },
    }),
    inbox_id: Property.ShortText({ displayName: 'Inbox ID', required: false }),
    status_id: Property.ShortText({ displayName: 'Ticket Status ID', required: false }),
    tag_ids: Property.Array({ displayName: 'Tag IDs', description: 'Replaces the full tag set when supplied.', required: false }),
    custom_fields: Property.Json({ displayName: 'Custom Fields', description: 'Object of Front custom field names to values. Front replaces the custom field set when supplied.', required: false }),
  },
  async run(context) {
    const { conversation_id, status, inbox_id, status_id, tag_ids, custom_fields } = context.propsValue as any
    return frontRequest(context.auth, `/conversations/${encodeURIComponent(String(conversation_id))}`, {
      method: 'PATCH',
      body: JSON.stringify(compactObject({
        status,
        inbox_id,
        status_id,
        tag_ids: stringArray(tag_ids),
        custom_fields: jsonObject(custom_fields),
      })),
    })
  },
})

const deleteConversationAction = createAction({
  name: 'delete_conversation',
  displayName: 'Delete Conversation',
  description: 'Permanently delete a Front conversation that is already in the trash.',
  requireAuth: true,
  props: {
    conversation_id: Property.ShortText({ displayName: 'Conversation ID', required: true }),
    confirm: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the conversation ID, for example: DELETE cnv_123.', required: true }),
  },
  async run(context) {
    const { conversation_id, confirm } = context.propsValue as any
    const expected = `DELETE ${conversation_id}`
    if (confirm !== expected) throw new Error(`Confirmation must exactly equal "${expected}"`)
    await frontRequest(context.auth, `/conversations/${encodeURIComponent(String(conversation_id))}`, { method: 'DELETE' })
    return { success: true, deleted: conversation_id }
  },
})

const listContactsAction = createAction({
  name: 'list_contacts',
  displayName: 'List Contacts',
  description: 'List Front contacts.',
  requireAuth: true,
  props: {
    q: Property.ShortText({ displayName: 'Query', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    page_token: Property.ShortText({ displayName: 'Page Token', required: false }),
  },
  async run(context) {
    const { q, limit, page_token } = context.propsValue as any
    const params = pageParams(limit, page_token)
    if (q) params.set('q', String(q))
    return frontRequest(context.auth, `/contacts?${params}`)
  },
})

const createContactAction = createAction({
  name: 'create_contact',
  displayName: 'Create Contact',
  description: 'Create a Front contact with one reachable handle.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    handle: Property.ShortText({ displayName: 'Handle', description: 'Email, phone, or other contact handle.', required: true }),
    source: Property.StaticDropdown({
      displayName: 'Handle Source',
      required: true,
      defaultValue: 'email',
      options: { options: [
        { label: 'Email', value: 'email' },
        { label: 'Phone', value: 'phone' },
        { label: 'Front Chat', value: 'front_chat' },
        { label: 'Custom', value: 'custom' },
      ] },
    }),
    list_names: Property.Array({ displayName: 'Contact List Names', required: false }),
    custom_fields: Property.Json({ displayName: 'Custom Fields', required: false }),
  },
  async run(context) {
    const { name, description, handle, source, list_names, custom_fields } = context.propsValue as any
    return frontRequest(context.auth, '/contacts', {
      method: 'POST',
      body: JSON.stringify(compactObject({
        name,
        description,
        handles: [{ handle, source }],
        list_names: stringArray(list_names),
        custom_fields: jsonObject(custom_fields),
      })),
    })
  },
})

const eventTypesProp = Property.Array({
  displayName: 'Event Types',
  description: 'Optional Front event type filters, such as inbound_received, outbound_sent, new_comment_added, conversation_archived.',
  required: false,
})

const newEventTrigger = createTrigger({
  name: 'new_event',
  displayName: 'New Event',
  description: 'Triggers for new Front events after polling is enabled.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: { event_types: eventTypesProp },
  sampleData: {
    id: 'evt_123',
    type: 'inbound_received',
    created_at: 1760000000,
    emitted_at: 1760000000,
  },
  async onEnable(context) {
    await context.store.put('lastEventCreatedAt', Math.floor(Date.now() / 1000))
  },
  async onDisable() {},
  async run(context) {
    const { event_types } = context.propsValue as any
    return pollEvents(context, stringArray(event_types))
  },
})

export const front = createPiece({
  displayName: 'Front',
  description: 'Front inbox, conversation, message, contact, and support operations',
  logoUrl: 'https://weavz.io/integrations/front.svg',
  authors: [],
  categories: [PieceCategory.CUSTOMER_SUPPORT, PieceCategory.COMMUNICATION],
  auth: PieceAuth.SecretText({
    displayName: 'Front API Token',
    description: 'Front API token with the scopes required by the actions you enable.',
    required: true,
  }),
  actions: [
    listConversationsAction,
    searchConversationsAction,
    getConversationAction,
    listConversationMessagesAction,
    listConversationCommentsAction,
    sendReplyAction,
    addCommentAction,
    updateConversationAction,
    deleteConversationAction,
    listContactsAction,
    createContactAction,
  ],
  triggers: [newEventTrigger],
})
