import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { oauthAccessToken } from '../auth-helpers'

type HelpScoutAuth = {
  access_token: string
}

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

function arrayValue(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const items = value.map((item) => String(item).trim()).filter(Boolean)
  return items.length > 0 ? items : undefined
}

function optionalNumber(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : undefined
}

async function helpScoutRequest(auth: unknown, path: string, init: RequestInit = {}): Promise<unknown> {
  const accessToken = oauthAccessToken(auth, 'Help Scout OAuth access token')
  const response = await fetch(`https://api.helpscout.net/v2${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      ...(init.headers ?? {}),
    },
  })

  const text = await response.text()
  const body = text ? JSON.parse(text) : null
  if (!response.ok) {
    throw new Error(`Help Scout API error (${response.status}): ${text || response.statusText}`)
  }

  if (response.status === 201 || response.status === 204) {
    return {
      status: response.status,
      id: response.headers.get('Resource-ID') ?? undefined,
      location: response.headers.get('Location') ?? undefined,
      webLocation: response.headers.get('Web-Location') ?? undefined,
      body,
    }
  }
  return body
}

function extractConversations(value: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(value)) return value as Array<Record<string, unknown>>
  if (!value || typeof value !== 'object') return []
  const body = value as Record<string, unknown>
  const embedded = body._embedded
  if (embedded && typeof embedded === 'object' && Array.isArray((embedded as Record<string, unknown>).conversations)) {
    return (embedded as Record<string, unknown>).conversations as Array<Record<string, unknown>>
  }
  if (Array.isArray(body.items)) return body.items as Array<Record<string, unknown>>
  return []
}

function recordTime(value: unknown, field: string): number {
  if (!value || typeof value !== 'object') return 0
  const raw = (value as Record<string, unknown>)[field]
  const parsed = typeof raw === 'string' ? new Date(raw).getTime() : NaN
  return Number.isFinite(parsed) ? parsed : 0
}

async function enablePolling(context: { store: { put(key: string, value: unknown): Promise<unknown> } }) {
  await context.store.put('lastPollIso', new Date().toISOString())
}

async function pollModifiedConversations(context: any) {
  const lastPollIso = (await context.store.get('lastPollIso')) as string | null
  const nextPollIso = new Date().toISOString()
  if (!lastPollIso) {
    await context.store.put('lastPollIso', nextPollIso)
    return []
  }
  const params = new URLSearchParams({
    modifiedSince: lastPollIso,
    status: 'all',
    sortField: 'modifiedAt',
    sortOrder: 'asc',
    page: '1',
  })
  const result = await helpScoutRequest(context.auth, `/conversations?${params}`)
  const conversations = extractConversations(result)
  const sorted = conversations
    .filter((conversation) => recordTime(conversation, 'modifiedAt') > new Date(lastPollIso).getTime())
    .sort((a, b) => recordTime(a, 'modifiedAt') - recordTime(b, 'modifiedAt'))
  const newest = sorted.reduce((max, conversation) => Math.max(max, recordTime(conversation, 'modifiedAt')), new Date(nextPollIso).getTime())
  await context.store.put('lastPollIso', new Date(newest).toISOString())
  return sorted
}

const conversationStatusOptions = [
  { label: 'Active', value: 'active' },
  { label: 'Open', value: 'open' },
  { label: 'Pending', value: 'pending' },
  { label: 'Closed', value: 'closed' },
  { label: 'Spam', value: 'spam' },
  { label: 'All', value: 'all' },
]

const listConversationsAction = createAction({
  name: 'list_conversations',
  displayName: 'List Conversations',
  description: 'List a bounded Help Scout conversation page. Threads are omitted unless explicitly embedded.',
  requireAuth: true,
  props: {
    status: Property.StaticDropdown({ displayName: 'Status', required: false, defaultValue: 'active', options: { options: conversationStatusOptions } }),
    mailbox_id: Property.Number({ displayName: 'Mailbox ID', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    modified_since: Property.ShortText({ displayName: 'Modified Since', description: 'Optional ISO timestamp.', required: false }),
    query: Property.ShortText({ displayName: 'Query', description: 'Optional Help Scout conversation query.', required: false }),
    include_threads: Property.Checkbox({
      displayName: 'Embed Threads',
      description: 'Opt in to embed thread snippets. For full Beacon chat bodies, use List Threads.',
      required: false,
      defaultValue: false,
    }),
    sort_field: Property.StaticDropdown({
      displayName: 'Sort Field',
      required: false,
      defaultValue: 'createdAt',
      options: { options: [
        { label: 'Created At', value: 'createdAt' },
        { label: 'Modified At', value: 'modifiedAt' },
        { label: 'Customer Email', value: 'customerEmail' },
        { label: 'Customer Name', value: 'customerName' },
        { label: 'Status', value: 'status' },
        { label: 'Subject', value: 'subject' },
      ] },
    }),
    sort_order: Property.StaticDropdown({
      displayName: 'Sort Order',
      required: false,
      defaultValue: 'desc',
      options: { options: [
        { label: 'Descending', value: 'desc' },
        { label: 'Ascending', value: 'asc' },
      ] },
    }),
  },
  async run(context) {
    const { status, mailbox_id, page, modified_since, query, include_threads, sort_field, sort_order } = context.propsValue as any
    const params = new URLSearchParams()
    params.set('page', String(boundedNumber(page, 1, 1, 1000)))
    if (status) params.set('status', String(status))
    if (mailbox_id) params.set('mailbox', String(mailbox_id))
    if (modified_since) params.set('modifiedSince', String(modified_since))
    if (query) params.set('query', String(query))
    if (include_threads) params.set('embed', 'threads')
    if (sort_field) params.set('sortField', String(sort_field))
    if (sort_order) params.set('sortOrder', String(sort_order))
    return helpScoutRequest(context.auth, `/conversations?${params}`)
  },
})

const getConversationAction = createAction({
  name: 'get_conversation',
  displayName: 'Get Conversation',
  description: 'Get one Help Scout conversation. Threads are opt-in.',
  requireAuth: true,
  props: {
    conversation_id: Property.Number({ displayName: 'Conversation ID', required: true }),
    include_threads: Property.Checkbox({
      displayName: 'Embed Threads',
      description: 'Opt in to include embedded thread data.',
      required: false,
      defaultValue: false,
    }),
  },
  async run(context) {
    const { conversation_id, include_threads } = context.propsValue as any
    const params = new URLSearchParams()
    if (include_threads) params.set('embed', 'threads')
    const query = params.toString()
    return helpScoutRequest(context.auth, `/conversations/${conversation_id}${query ? `?${query}` : ''}`)
  },
})

const listThreadsAction = createAction({
  name: 'list_threads',
  displayName: 'List Threads',
  description: 'List message threads for one Help Scout conversation. Use only when thread bodies are needed.',
  requireAuth: true,
  props: {
    conversation_id: Property.Number({ displayName: 'Conversation ID', required: true }),
  },
  async run(context) {
    const { conversation_id } = context.propsValue as any
    return helpScoutRequest(context.auth, `/conversations/${conversation_id}/threads`)
  },
})

const createConversationAction = createAction({
  name: 'create_conversation',
  displayName: 'Create Conversation',
  description: 'Create a new Help Scout email conversation with one customer thread.',
  requireAuth: true,
  props: {
    mailbox_id: Property.Number({ displayName: 'Mailbox ID', required: true }),
    subject: Property.ShortText({ displayName: 'Subject', required: true }),
    customer_email: Property.ShortText({ displayName: 'Customer Email', required: true }),
    customer_first_name: Property.ShortText({ displayName: 'Customer First Name', required: false }),
    customer_last_name: Property.ShortText({ displayName: 'Customer Last Name', required: false }),
    body: Property.LongText({ displayName: 'Message Body', required: true }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      defaultValue: 'active',
      options: { options: [
        { label: 'Active', value: 'active' },
        { label: 'Pending', value: 'pending' },
        { label: 'Closed', value: 'closed' },
      ] },
    }),
    assign_to: Property.Number({ displayName: 'Assign To User ID', required: false }),
    tags: Property.Array({ displayName: 'Tags', description: 'Optional unique tags.', required: false }),
  },
  async run(context) {
    const { mailbox_id, subject, customer_email, customer_first_name, customer_last_name, body, status, assign_to, tags } = context.propsValue as any
    const customer = compactObject({
      email: customer_email,
      firstName: customer_first_name,
      lastName: customer_last_name,
    })
    return helpScoutRequest(context.auth, '/conversations', {
      method: 'POST',
      body: JSON.stringify(compactObject({
        type: 'email',
        mailboxId: Number(mailbox_id),
        subject,
        customer,
        status: status ?? 'active',
        assignTo: optionalNumber(assign_to),
        tags: arrayValue(tags),
        threads: [{
          type: 'customer',
          customer: { email: customer_email },
          text: body,
        }],
      })),
    })
  },
})

const sendReplyAction = createAction({
  name: 'send_reply',
  displayName: 'Send Reply',
  description: 'Send a reply in an existing Help Scout conversation.',
  requireAuth: true,
  props: {
    conversation_id: Property.Number({ displayName: 'Conversation ID', required: true }),
    customer_email: Property.ShortText({ displayName: 'Customer Email', description: 'Customer email associated with the reply thread.', required: true }),
    text: Property.LongText({ displayName: 'Reply Text', required: true }),
    draft: Property.Checkbox({ displayName: 'Create Draft', required: false, defaultValue: false }),
    status: Property.StaticDropdown({
      displayName: 'Conversation Status',
      required: false,
      options: { options: [
        { label: 'Active', value: 'active' },
        { label: 'Pending', value: 'pending' },
        { label: 'Closed', value: 'closed' },
        { label: 'Spam', value: 'spam' },
      ] },
    }),
  },
  async run(context) {
    const { conversation_id, customer_email, text, draft, status } = context.propsValue as any
    return helpScoutRequest(context.auth, `/conversations/${conversation_id}/reply`, {
      method: 'POST',
      body: JSON.stringify(compactObject({
        text,
        customer: { email: customer_email },
        draft: draft === true,
        status,
      })),
    })
  },
})

const addNoteAction = createAction({
  name: 'add_note',
  displayName: 'Add Note',
  description: 'Add an internal note to a Help Scout conversation.',
  requireAuth: true,
  props: {
    conversation_id: Property.Number({ displayName: 'Conversation ID', required: true }),
    text: Property.LongText({ displayName: 'Note Text', required: true }),
    user_id: Property.Number({ displayName: 'User ID', required: false }),
  },
  async run(context) {
    const { conversation_id, text, user_id } = context.propsValue as any
    return helpScoutRequest(context.auth, `/conversations/${conversation_id}/notes`, {
      method: 'POST',
      body: JSON.stringify(compactObject({
        text,
        user: optionalNumber(user_id),
      })),
    })
  },
})

const updateConversationStatusAction = createAction({
  name: 'update_conversation_status',
  displayName: 'Update Conversation Status',
  description: 'Update the status and optional assignment for a Help Scout conversation.',
  requireAuth: true,
  props: {
    conversation_id: Property.Number({ displayName: 'Conversation ID', required: true }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: true,
      options: { options: [
        { label: 'Active', value: 'active' },
        { label: 'Pending', value: 'pending' },
        { label: 'Closed', value: 'closed' },
        { label: 'Spam', value: 'spam' },
      ] },
    }),
    assign_to: Property.Number({ displayName: 'Assign To User ID', required: false }),
  },
  async run(context) {
    const { conversation_id, status, assign_to } = context.propsValue as any
    const updates = []
    updates.push(await helpScoutRequest(context.auth, `/conversations/${conversation_id}`, {
      method: 'PATCH',
      body: JSON.stringify({ op: 'replace', path: '/status', value: status }),
    }))
    const assignee = optionalNumber(assign_to)
    if (assignee !== undefined) {
      updates.push(await helpScoutRequest(context.auth, `/conversations/${conversation_id}`, {
        method: 'PATCH',
        body: JSON.stringify({ op: 'replace', path: '/assignTo', value: assignee }),
      }))
    }
    return { updates }
  },
})

const deleteConversationAction = createAction({
  name: 'delete_conversation',
  displayName: 'Delete Conversation',
  description: 'Delete a Help Scout conversation by exact conversation ID.',
  requireAuth: true,
  props: {
    conversation_id: Property.Number({ displayName: 'Conversation ID', required: true }),
    confirm: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the conversation ID, for example: DELETE 12345.', required: true }),
  },
  async run(context) {
    const { conversation_id, confirm } = context.propsValue as any
    const expected = `DELETE ${conversation_id}`
    if (confirm !== expected) throw new Error(`Confirmation must exactly equal "${expected}"`)
    await helpScoutRequest(context.auth, `/conversations/${conversation_id}`, { method: 'DELETE' })
    return { success: true, deleted: conversation_id }
  },
})

const listCustomersAction = createAction({
  name: 'list_customers',
  displayName: 'List Customers',
  description: 'List a bounded page of Help Scout customers with optional filters.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    mailbox_id: Property.Number({ displayName: 'Mailbox ID', required: false }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    first_name: Property.ShortText({ displayName: 'First Name', required: false }),
    last_name: Property.ShortText({ displayName: 'Last Name', required: false }),
  },
  async run(context) {
    const { page, mailbox_id, email, first_name, last_name } = context.propsValue as any
    const params = new URLSearchParams()
    params.set('page', String(boundedNumber(page, 1, 1, 1000)))
    if (mailbox_id) params.set('mailbox', String(mailbox_id))
    if (email) params.set('email', String(email))
    if (first_name) params.set('firstName', String(first_name))
    if (last_name) params.set('lastName', String(last_name))
    return helpScoutRequest(context.auth, `/customers?${params}`)
  },
})

const conversationUpdatedTrigger = createTrigger({
  name: 'conversation_updated',
  displayName: 'Conversation Updated',
  description: 'Triggers when a Help Scout conversation is created or modified after polling is enabled.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: {
    id: 1234,
    number: 42,
    subject: 'Example conversation',
    status: 'active',
    modifiedAt: '2026-01-15T10:30:00Z',
  },
  async onEnable(context) {
    await enablePolling(context)
  },
  async onDisable() {},
  async run(context) {
    return pollModifiedConversations(context)
  },
})

export const helpScout = createPiece({
  displayName: 'Help Scout',
  description: 'Help Scout Inbox conversations, replies, notes, customers, and support workflows',
  logoUrl: 'https://weavz.io/integrations/help-scout.svg',
  authors: [],
  categories: [PieceCategory.CUSTOMER_SUPPORT],
  auth: PieceAuth.OAuth2({
    displayName: 'Help Scout OAuth2',
    authUrl: 'https://secure.helpscout.net/authentication/authorizeClientApplication',
    tokenUrl: 'https://api.helpscout.net/v2/oauth2/token',
    required: true,
    scope: [],
  }),
  actions: [
    listConversationsAction,
    getConversationAction,
    listThreadsAction,
    createConversationAction,
    sendReplyAction,
    addNoteAction,
    updateConversationStatusAction,
    deleteConversationAction,
    listCustomersAction,
  ],
  triggers: [conversationUpdatedTrigger],
})
