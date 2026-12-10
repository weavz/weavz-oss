import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type ZendeskAuth = {
  subdomain: string
  email: string
  apiToken: string
}

function normalizeSubdomain(subdomain: string): string {
  return subdomain
    .trim()
    .replace(/^https?:\/\//, '')
    .replace(/\.zendesk\.com\/?$/, '')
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

async function zendeskRequest(auth: ZendeskAuth, path: string, init: RequestInit = {}): Promise<unknown> {
  const subdomain = normalizeSubdomain(auth.subdomain)
  const response = await fetch(`https://${subdomain}.zendesk.com/api/v2${path}`, {
    ...init,
    headers: {
      Authorization: `Basic ${btoa(`${auth.email}/token:${auth.apiToken}`)}`,
      'Content-Type': 'application/json',
      ...(init.headers ?? {}),
    },
  })

  const text = await response.text()
  const body = text ? JSON.parse(text) : null
  if (!response.ok) {
    throw new Error(`Zendesk API error (${response.status}): ${text || response.statusText}`)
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
  await context.store.put('lastStartTime', String(Math.floor((Date.now() - 60_000) / 1000)))
}

async function pollIncrementalTickets(context: any) {
  const rawStartTime = Number((await context.store.get('lastStartTime')) || Math.floor((Date.now() - 60_000) / 1000))
  const startTime = Number.isFinite(rawStartTime) && rawStartTime > 0 ? Math.trunc(rawStartTime) : Math.floor((Date.now() - 60_000) / 1000)
  const params = new URLSearchParams({ start_time: String(startTime) })
  const result = await zendeskRequest(
    customAuthProps<ZendeskAuth>(context.auth, 'Zendesk authentication'),
    `/incremental/tickets.json?${params}`,
  )
  const body = result && typeof result === 'object' ? result as Record<string, unknown> : {}
  const tickets = Array.isArray(body.tickets) ? body.tickets as Array<Record<string, unknown>> : []
  const sorted = tickets
    .filter((ticket) => recordTime(ticket, 'updated_at') > startTime * 1000)
    .sort((a, b) => recordTime(a, 'updated_at') - recordTime(b, 'updated_at'))
  const endTime = typeof body.end_time === 'number' && Number.isFinite(body.end_time)
    ? Math.trunc(body.end_time)
    : Math.floor(Date.now() / 1000)
  await context.store.put('lastStartTime', String(endTime))
  return sorted
}

const statusOptions = [
  { label: 'New', value: 'new' },
  { label: 'Open', value: 'open' },
  { label: 'Pending', value: 'pending' },
  { label: 'Hold', value: 'hold' },
  { label: 'Solved', value: 'solved' },
  { label: 'Closed', value: 'closed' },
]

const priorityOptions = [
  { label: 'Urgent', value: 'urgent' },
  { label: 'High', value: 'high' },
  { label: 'Normal', value: 'normal' },
  { label: 'Low', value: 'low' },
]

const listTicketsAction = createAction({
  name: 'list_tickets',
  displayName: 'List Tickets',
  description: 'List a bounded cursor page of Zendesk tickets. Ticket comments are not included.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum tickets to return, capped at 100.', required: false, defaultValue: 30 }),
    after_cursor: Property.ShortText({ displayName: 'After Cursor', description: 'Cursor from links.next/meta.after_cursor.', required: false }),
  },
  async run(context) {
    const { limit, after_cursor } = context.propsValue as any
    const params = new URLSearchParams()
    params.set('page[size]', String(boundedNumber(limit, 30, 1, 100)))
    if (after_cursor) params.set('page[after]', String(after_cursor))
    return zendeskRequest(customAuthProps<ZendeskAuth>(context.auth, 'Zendesk authentication'), `/tickets.json?${params}`)
  },
})

const searchTicketsAction = createAction({
  name: 'search_tickets',
  displayName: 'Search Tickets',
  description: 'Search Zendesk tickets. The type:ticket filter is always enforced.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Search Query', description: 'Optional Zendesk search syntax to combine with type:ticket.', required: false }),
    status: Property.StaticDropdown({ displayName: 'Status', required: false, options: { options: statusOptions } }),
    priority: Property.StaticDropdown({ displayName: 'Priority', required: false, options: { options: priorityOptions } }),
    requester_email: Property.ShortText({ displayName: 'Requester Email', required: false }),
    tag: Property.ShortText({ displayName: 'Tag', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum tickets to return, capped at 100.', required: false, defaultValue: 30 }),
  },
  async run(context) {
    const { query, status, priority, requester_email, tag, page, limit } = context.propsValue as any
    const filters = ['type:ticket']
    if (query) filters.push(String(query))
    if (status) filters.push(`status:${status}`)
    if (priority) filters.push(`priority:${priority}`)
    if (requester_email) filters.push(`requester:${requester_email}`)
    if (tag) filters.push(`tags:${tag}`)

    const params = new URLSearchParams()
    params.set('query', filters.join(' '))
    params.set('page', String(boundedNumber(page, 1, 1, 10)))
    params.set('per_page', String(boundedNumber(limit, 30, 1, 100)))
    return zendeskRequest(customAuthProps<ZendeskAuth>(context.auth, 'Zendesk authentication'), `/search.json?${params}`)
  },
})

const getTicketAction = createAction({
  name: 'get_ticket',
  displayName: 'Get Ticket',
  description: 'Get a Zendesk ticket by ID. Comments are opt-in to avoid unnecessary transcript retrieval.',
  requireAuth: true,
  props: {
    ticket_id: Property.Number({ displayName: 'Ticket ID', required: true }),
    include_comments: Property.Checkbox({ displayName: 'Include Comments', description: 'Opt in to retrieve ticket comments.', required: false, defaultValue: false }),
    comments_limit: Property.Number({ displayName: 'Comments Limit', required: false, defaultValue: 30 }),
  },
  async run(context) {
    const { ticket_id, include_comments, comments_limit } = context.propsValue as any
    const ticket = await zendeskRequest(customAuthProps<ZendeskAuth>(context.auth, 'Zendesk authentication'), `/tickets/${ticket_id}.json`)
    if (!include_comments) return ticket

    const params = new URLSearchParams()
    params.set('per_page', String(boundedNumber(comments_limit, 30, 1, 100)))
    const comments = await zendeskRequest(customAuthProps<ZendeskAuth>(context.auth, 'Zendesk authentication'), `/tickets/${ticket_id}/comments.json?${params}`)
    return { ticket, comments }
  },
})

const createTicketAction = createAction({
  name: 'create_ticket',
  displayName: 'Create Ticket',
  description: 'Create a Zendesk support ticket with one public requester comment.',
  requireAuth: true,
  props: {
    subject: Property.ShortText({ displayName: 'Subject', required: true }),
    comment_body: Property.LongText({ displayName: 'Comment Body', required: true }),
    requester_email: Property.ShortText({ displayName: 'Requester Email', required: false }),
    requester_name: Property.ShortText({ displayName: 'Requester Name', required: false }),
    status: Property.StaticDropdown({ displayName: 'Status', required: false, defaultValue: 'open', options: { options: statusOptions } }),
    priority: Property.StaticDropdown({ displayName: 'Priority', required: false, options: { options: priorityOptions } }),
    tags: Property.Array({ displayName: 'Tags', required: false }),
  },
  async run(context) {
    const { subject, comment_body, requester_email, requester_name, status, priority, tags } = context.propsValue as any
    return zendeskRequest(customAuthProps<ZendeskAuth>(context.auth, 'Zendesk authentication'), '/tickets.json', {
      method: 'POST',
      body: JSON.stringify({
        ticket: compactObject({
          subject,
          comment: { body: comment_body, public: true },
          requester: requester_email ? compactObject({ email: requester_email, name: requester_name }) : undefined,
          status: status ?? 'open',
          priority,
          tags: arrayValue(tags),
        }),
      }),
    })
  },
})

const addTicketCommentAction = createAction({
  name: 'add_ticket_comment',
  displayName: 'Add Ticket Comment',
  description: 'Add a public reply or private note to a Zendesk ticket.',
  requireAuth: true,
  props: {
    ticket_id: Property.Number({ displayName: 'Ticket ID', required: true }),
    body: Property.LongText({ displayName: 'Comment Body', required: true }),
    public_reply: Property.Checkbox({ displayName: 'Public Reply', description: 'Turn off to create an internal note.', required: false, defaultValue: true }),
    status: Property.StaticDropdown({ displayName: 'Status', required: false, options: { options: statusOptions } }),
  },
  async run(context) {
    const { ticket_id, body, public_reply, status } = context.propsValue as any
    return zendeskRequest(customAuthProps<ZendeskAuth>(context.auth, 'Zendesk authentication'), `/tickets/${ticket_id}.json`, {
      method: 'PUT',
      body: JSON.stringify({
        ticket: compactObject({
          comment: { body, public: public_reply !== false },
          status,
        }),
      }),
    })
  },
})

const updateTicketAction = createAction({
  name: 'update_ticket',
  displayName: 'Update Ticket',
  description: 'Update safe Zendesk ticket fields. Tags replace the ticket tag list when supplied.',
  requireAuth: true,
  props: {
    ticket_id: Property.Number({ displayName: 'Ticket ID', required: true }),
    status: Property.StaticDropdown({ displayName: 'Status', required: false, options: { options: statusOptions } }),
    priority: Property.StaticDropdown({ displayName: 'Priority', required: false, options: { options: priorityOptions } }),
    subject: Property.ShortText({ displayName: 'Subject', required: false }),
    tags: Property.Array({ displayName: 'Tags', description: 'Optional replacement tag list.', required: false }),
  },
  async run(context) {
    const { ticket_id, status, priority, subject, tags } = context.propsValue as any
    const ticket = compactObject({
      status,
      priority,
      subject,
      tags: arrayValue(tags),
    })
    if (Object.keys(ticket).length === 0) throw new Error('Provide at least one ticket field to update.')
    return zendeskRequest(customAuthProps<ZendeskAuth>(context.auth, 'Zendesk authentication'), `/tickets/${ticket_id}.json`, {
      method: 'PUT',
      body: JSON.stringify({ ticket }),
    })
  },
})

const searchUsersAction = createAction({
  name: 'search_users',
  displayName: 'Search Users',
  description: 'Search Zendesk users by email, role, or a narrow query. The type:user filter is enforced.',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email', required: false }),
    role: Property.StaticDropdown({
      displayName: 'Role',
      required: false,
      options: { options: [
        { label: 'End User', value: 'end-user' },
        { label: 'Agent', value: 'agent' },
        { label: 'Admin', value: 'admin' },
      ] },
    }),
    query: Property.ShortText({ displayName: 'Additional Query', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 30 }),
  },
  async run(context) {
    const { email, role, query, page, limit } = context.propsValue as any
    const filters = ['type:user']
    if (email) filters.push(`email:${email}`)
    if (role) filters.push(`role:${role}`)
    if (query) filters.push(String(query))
    const params = new URLSearchParams()
    params.set('query', filters.join(' '))
    params.set('page', String(boundedNumber(page, 1, 1, 10)))
    params.set('per_page', String(boundedNumber(limit, 30, 1, 100)))
    return zendeskRequest(customAuthProps<ZendeskAuth>(context.auth, 'Zendesk authentication'), `/search.json?${params}`)
  },
})

const ticketUpdatedTrigger = createTrigger({
  name: 'ticket_updated',
  displayName: 'Ticket Updated',
  description: 'Triggers when a Zendesk ticket is created or updated after polling is enabled.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: {
    id: 12345,
    subject: 'Example ticket',
    status: 'open',
    updated_at: '2026-01-15T10:30:00Z',
  },
  async onEnable(context) {
    await enablePolling(context)
  },
  async onDisable() {},
  async run(context) {
    return pollIncrementalTickets(context)
  },
})

export const zendesk = createPiece({
  displayName: 'Zendesk',
  description: 'Zendesk Support ticket, comment, status, and user lookup workflows',
  logoUrl: 'https://weavz.io/integrations/zendesk.svg',
  authors: [],
  categories: [PieceCategory.CUSTOMER_SUPPORT],
  auth: PieceAuth.CustomAuth({
    displayName: 'Zendesk API Token',
    description: 'Use a Zendesk API token with an agent email. The subdomain is the value before .zendesk.com.',
    required: true,
    props: {
      subdomain: Property.ShortText({ displayName: 'Subdomain', description: 'For acme.zendesk.com, enter acme.', required: true }),
      email: Property.ShortText({ displayName: 'Agent Email', required: true }),
      apiToken: PieceAuth.SecretText({ displayName: 'API Token', required: true }),
    },
  }),
  actions: [
    listTicketsAction,
    searchTicketsAction,
    getTicketAction,
    createTicketAction,
    addTicketCommentAction,
    updateTicketAction,
    searchUsersAction,
  ],
  triggers: [ticketUpdatedTrigger],
})
