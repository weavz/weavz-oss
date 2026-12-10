import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type FreshdeskAuth = {
  domain: string
  apiKey: string
}

function normalizeDomain(domain: string): string {
  return domain
    .trim()
    .replace(/^https?:\/\//, '')
    .replace(/\.freshdesk\.com\/?$/, '')
    .replace(/\/.*$/, '')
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

async function freshdeskRequest(auth: FreshdeskAuth, path: string, init: RequestInit = {}): Promise<unknown> {
  const domain = normalizeDomain(auth.domain)
  const response = await fetch(`https://${domain}.freshdesk.com/api/v2${path}`, {
    ...init,
    headers: {
      Authorization: `Basic ${btoa(`${auth.apiKey}:X`)}`,
      'Content-Type': 'application/json',
      ...(init.headers ?? {}),
    },
  })

  const text = await response.text()
  const body = text ? JSON.parse(text) : null
  if (!response.ok) {
    throw new Error(`Freshdesk API error (${response.status}): ${text || response.statusText}`)
  }
  return body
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

async function pollUpdatedTickets(context: any) {
  const lastPollIso = (await context.store.get('lastPollIso')) as string | null
  const nextPollIso = new Date().toISOString()
  if (!lastPollIso) {
    await context.store.put('lastPollIso', nextPollIso)
    return []
  }
  const params = new URLSearchParams()
  params.set('per_page', '100')
  params.set('updated_since', lastPollIso)
  params.set('order_by', 'updated_at')
  params.set('order_type', 'asc')
  const result = await freshdeskRequest(customAuthProps<FreshdeskAuth>(context.auth, 'Freshdesk authentication'), `/tickets?${params}`)
  const tickets = Array.isArray(result) ? result : []
  const sorted = tickets
    .filter((ticket) => recordTime(ticket, 'updated_at') > new Date(lastPollIso).getTime())
    .sort((a, b) => recordTime(a, 'updated_at') - recordTime(b, 'updated_at'))
  const newest = sorted.reduce((max, ticket) => Math.max(max, recordTime(ticket, 'updated_at')), new Date(nextPollIso).getTime())
  await context.store.put('lastPollIso', new Date(newest).toISOString())
  return sorted
}

const statusOptions = [
  { label: 'Open', value: 2 },
  { label: 'Pending', value: 3 },
  { label: 'Resolved', value: 4 },
  { label: 'Closed', value: 5 },
]

const priorityOptions = [
  { label: 'Low', value: 1 },
  { label: 'Medium', value: 2 },
  { label: 'High', value: 3 },
  { label: 'Urgent', value: 4 },
]

const listTicketsAction = createAction({
  name: 'list_tickets',
  displayName: 'List Tickets',
  description: 'List a bounded page of Freshdesk tickets. Conversation bodies are omitted unless explicitly requested.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum tickets to return, capped at 100.', required: false, defaultValue: 30 }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    updated_since: Property.ShortText({ displayName: 'Updated Since', description: 'Optional ISO timestamp for recently modified tickets.', required: false }),
  },
  async run(context) {
    const { limit, page, updated_since } = context.propsValue as any
    const params = new URLSearchParams()
    params.set('per_page', String(boundedNumber(limit, 30, 1, 100)))
    params.set('page', String(boundedNumber(page, 1, 1, 300)))
    if (updated_since) params.set('updated_since', String(updated_since))
    return freshdeskRequest(customAuthProps<FreshdeskAuth>(context.auth, 'Freshdesk authentication'), `/tickets?${params}`)
  },
})

const searchTicketsAction = createAction({
  name: 'search_tickets',
  displayName: 'Search Tickets',
  description: 'Search Freshdesk tickets with Freshdesk ticket-search syntax and an explicit page limit.',
  requireAuth: true,
  props: {
    query: Property.ShortText({
      displayName: 'Ticket Query',
      description: 'Freshdesk ticket search query, for example status:2 AND priority:1.',
      required: true,
    }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const { query, page } = context.propsValue as any
    const trimmed = String(query ?? '').trim()
    if (!trimmed) throw new Error('Ticket Query is required.')
    const params = new URLSearchParams()
    params.set('query', trimmed.startsWith('"') ? trimmed : `"${trimmed}"`)
    params.set('page', String(boundedNumber(page, 1, 1, 10)))
    return freshdeskRequest(customAuthProps<FreshdeskAuth>(context.auth, 'Freshdesk authentication'), `/search/tickets?${params}`)
  },
})

const getTicketAction = createAction({
  name: 'get_ticket',
  displayName: 'Get Ticket',
  description: 'Get one Freshdesk ticket by ID. Conversation bodies are opt-in.',
  requireAuth: true,
  props: {
    ticket_id: Property.Number({ displayName: 'Ticket ID', required: true }),
    include_conversations: Property.Checkbox({
      displayName: 'Include Conversations',
      description: 'Opt in to include ticket conversation bodies.',
      required: false,
      defaultValue: false,
    }),
  },
  async run(context) {
    const { ticket_id, include_conversations } = context.propsValue as any
    const params = new URLSearchParams()
    if (include_conversations) params.set('include', 'conversations')
    const query = params.toString()
    return freshdeskRequest(customAuthProps<FreshdeskAuth>(context.auth, 'Freshdesk authentication'), `/tickets/${ticket_id}${query ? `?${query}` : ''}`)
  },
})

const createTicketAction = createAction({
  name: 'create_ticket',
  displayName: 'Create Ticket',
  description: 'Create a Freshdesk support ticket with a requester email, subject, and description.',
  requireAuth: true,
  props: {
    subject: Property.ShortText({ displayName: 'Subject', required: true }),
    description: Property.LongText({ displayName: 'Description', description: 'Ticket description. Freshdesk accepts HTML or plain text.', required: true }),
    requester_email: Property.ShortText({ displayName: 'Requester Email', required: true }),
    status: Property.StaticDropdown({ displayName: 'Status', required: false, defaultValue: 2, options: { options: statusOptions } }),
    priority: Property.StaticDropdown({ displayName: 'Priority', required: false, defaultValue: 1, options: { options: priorityOptions } }),
    tags: Property.Array({ displayName: 'Tags', description: 'Optional Freshdesk tags to add to the ticket.', required: false }),
  },
  async run(context) {
    const { subject, description, requester_email, status, priority, tags } = context.propsValue as any
    return freshdeskRequest(customAuthProps<FreshdeskAuth>(context.auth, 'Freshdesk authentication'), '/tickets', {
      method: 'POST',
      body: JSON.stringify(compactObject({
        subject,
        description,
        email: requester_email,
        status: Number(status ?? 2),
        priority: Number(priority ?? 1),
        tags: arrayValue(tags),
      })),
    })
  },
})

const replyToTicketAction = createAction({
  name: 'reply_to_ticket',
  displayName: 'Reply To Ticket',
  description: 'Add a public reply to an existing Freshdesk ticket.',
  requireAuth: true,
  props: {
    ticket_id: Property.Number({ displayName: 'Ticket ID', required: true }),
    body: Property.LongText({ displayName: 'Reply Body', description: 'Reply body. Freshdesk accepts HTML or plain text.', required: true }),
  },
  async run(context) {
    const { ticket_id, body } = context.propsValue as any
    return freshdeskRequest(customAuthProps<FreshdeskAuth>(context.auth, 'Freshdesk authentication'), `/tickets/${ticket_id}/reply`, {
      method: 'POST',
      body: JSON.stringify({ body }),
    })
  },
})

const addNoteAction = createAction({
  name: 'add_note',
  displayName: 'Add Note',
  description: 'Add a private or public note to a Freshdesk ticket.',
  requireAuth: true,
  props: {
    ticket_id: Property.Number({ displayName: 'Ticket ID', required: true }),
    body: Property.LongText({ displayName: 'Note Body', description: 'Note body. Freshdesk accepts HTML or plain text.', required: true }),
    private_note: Property.Checkbox({ displayName: 'Private Note', required: false, defaultValue: true }),
  },
  async run(context) {
    const { ticket_id, body, private_note } = context.propsValue as any
    return freshdeskRequest(customAuthProps<FreshdeskAuth>(context.auth, 'Freshdesk authentication'), `/tickets/${ticket_id}/notes`, {
      method: 'POST',
      body: JSON.stringify({ body, private: private_note !== false }),
    })
  },
})

const updateTicketAction = createAction({
  name: 'update_ticket',
  displayName: 'Update Ticket',
  description: 'Update safe Freshdesk ticket fields such as status, priority, tags, and assignment IDs.',
  requireAuth: true,
  props: {
    ticket_id: Property.Number({ displayName: 'Ticket ID', required: true }),
    status: Property.StaticDropdown({ displayName: 'Status', required: false, options: { options: statusOptions } }),
    priority: Property.StaticDropdown({ displayName: 'Priority', required: false, options: { options: priorityOptions } }),
    responder_id: Property.Number({ displayName: 'Responder ID', required: false }),
    group_id: Property.Number({ displayName: 'Group ID', required: false }),
    tags: Property.Array({ displayName: 'Tags', description: 'Optional replacement tag list.', required: false }),
  },
  async run(context) {
    const { ticket_id, status, priority, responder_id, group_id, tags } = context.propsValue as any
    const body = compactObject({
      status: status ? Number(status) : undefined,
      priority: priority ? Number(priority) : undefined,
      responder_id: responder_id ? Number(responder_id) : undefined,
      group_id: group_id ? Number(group_id) : undefined,
      tags: arrayValue(tags),
    })
    if (Object.keys(body).length === 0) throw new Error('Provide at least one ticket field to update.')
    return freshdeskRequest(customAuthProps<FreshdeskAuth>(context.auth, 'Freshdesk authentication'), `/tickets/${ticket_id}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    })
  },
})

const listContactsAction = createAction({
  name: 'list_contacts',
  displayName: 'List Contacts',
  description: 'List a bounded page of Freshdesk contacts with optional least-data filters.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum contacts to return, capped at 100.', required: false, defaultValue: 30 }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    updated_since: Property.ShortText({ displayName: 'Updated Since', description: 'Optional ISO timestamp.', required: false }),
  },
  async run(context) {
    const { limit, page, email, updated_since } = context.propsValue as any
    const params = new URLSearchParams()
    params.set('per_page', String(boundedNumber(limit, 30, 1, 100)))
    params.set('page', String(boundedNumber(page, 1, 1, 300)))
    if (email) params.set('email', String(email))
    if (updated_since) params.set('updated_since', String(updated_since))
    return freshdeskRequest(customAuthProps<FreshdeskAuth>(context.auth, 'Freshdesk authentication'), `/contacts?${params}`)
  },
})

const ticketUpdatedTrigger = createTrigger({
  name: 'ticket_updated',
  displayName: 'Ticket Updated',
  description: 'Triggers when a Freshdesk ticket is created or updated after polling is enabled.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: {
    id: 101,
    subject: 'Example ticket',
    status: 2,
    priority: 1,
    updated_at: '2026-01-15T10:30:00Z',
  },
  async onEnable(context) {
    await enablePolling(context)
  },
  async onDisable() {},
  async run(context) {
    return pollUpdatedTickets(context)
  },
})

export const freshdesk = createPiece({
  displayName: 'Freshdesk',
  description: 'Customer support ticketing and helpdesk workflows',
  logoUrl: 'https://weavz.io/integrations/freshdesk.svg',
  authors: [],
  categories: [PieceCategory.CUSTOMER_SUPPORT],
  auth: PieceAuth.CustomAuth({
    displayName: 'Freshdesk API Key',
    description: 'Use a Freshdesk API key from an agent profile. The domain is your Freshdesk subdomain, for example acme from acme.freshdesk.com.',
    required: true,
    props: {
      domain: Property.ShortText({ displayName: 'Freshdesk Subdomain', description: 'Subdomain only, for example acme from acme.freshdesk.com.', required: true }),
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
    },
  }),
  actions: [
    listTicketsAction,
    searchTicketsAction,
    getTicketAction,
    createTicketAction,
    replyToTicketAction,
    addNoteAction,
    updateTicketAction,
    listContactsAction,
  ],
  triggers: [ticketUpdatedTrigger],
})
