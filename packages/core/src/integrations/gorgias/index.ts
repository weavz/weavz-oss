import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type GorgiasAuth = {
  domain: string
  email: string
  apiKey: string
}

function normalizeDomain(domain: string): string {
  return domain
    .trim()
    .replace(/^https?:\/\//, '')
    .replace(/\.gorgias\.com\/?$/, '')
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

async function gorgiasRequest(auth: GorgiasAuth, path: string, init: RequestInit = {}): Promise<unknown> {
  const domain = normalizeDomain(auth.domain)
  const response = await fetch(`https://${domain}.gorgias.com/api${path}`, {
    ...init,
    headers: {
      Authorization: `Basic ${btoa(`${auth.email}:${auth.apiKey}`)}`,
      'Content-Type': 'application/json',
      ...(init.headers ?? {}),
    },
  })

  const text = await response.text()
  const body = text ? JSON.parse(text) : null
  if (!response.ok) {
    throw new Error(`Gorgias API error (${response.status}): ${text || response.statusText}`)
  }
  return body
}

const orderOptions = [
  { label: 'Created (Newest)', value: 'created_datetime:desc' },
  { label: 'Created (Oldest)', value: 'created_datetime:asc' },
  { label: 'Updated (Newest)', value: 'updated_datetime:desc' },
  { label: 'Updated (Oldest)', value: 'updated_datetime:asc' },
]

const priorityOptions = [
  { label: 'Critical', value: 'critical' },
  { label: 'High', value: 'high' },
  { label: 'Normal', value: 'normal' },
  { label: 'Low', value: 'low' },
]

const listTicketsAction = createAction({
  name: 'list_tickets',
  displayName: 'List Tickets',
  description: 'List a bounded cursor page of Gorgias tickets. Trashed tickets are excluded by default.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum tickets to return, capped at 100.', required: false, defaultValue: 30 }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    order_by: Property.StaticDropdown({ displayName: 'Order By', required: false, defaultValue: 'created_datetime:desc', options: { options: orderOptions } }),
    customer_id: Property.Number({ displayName: 'Customer ID', required: false }),
    external_id: Property.ShortText({ displayName: 'External ID', required: false }),
    include_trashed: Property.Checkbox({ displayName: 'Include Trashed Tickets', required: false, defaultValue: false }),
  },
  async run(context) {
    const { limit, cursor, order_by, customer_id, external_id, include_trashed } = context.propsValue as any
    const params = new URLSearchParams()
    params.set('limit', String(boundedNumber(limit, 30, 1, 100)))
    params.set('trashed', include_trashed ? 'true' : 'false')
    if (cursor) params.set('cursor', String(cursor))
    if (order_by) params.set('order_by', String(order_by))
    if (customer_id) params.set('customer_id', String(customer_id))
    if (external_id) params.set('external_id', String(external_id))
    return gorgiasRequest(customAuthProps<GorgiasAuth>(context.auth, 'Gorgias authentication'), `/tickets?${params}`)
  },
})

const getTicketAction = createAction({
  name: 'get_ticket',
  displayName: 'Get Ticket',
  description: 'Get one Gorgias ticket by ID.',
  requireAuth: true,
  props: {
    ticket_id: Property.Number({ displayName: 'Ticket ID', required: true }),
  },
  async run(context) {
    const { ticket_id } = context.propsValue as any
    return gorgiasRequest(customAuthProps<GorgiasAuth>(context.auth, 'Gorgias authentication'), `/tickets/${ticket_id}`)
  },
})

const createTicketAction = createAction({
  name: 'create_ticket',
  displayName: 'Create Ticket',
  description: 'Create a Gorgias support ticket from one customer message.',
  requireAuth: true,
  props: {
    subject: Property.ShortText({ displayName: 'Subject', required: false }),
    customer_email: Property.ShortText({ displayName: 'Customer Email', required: true }),
    message_body: Property.LongText({ displayName: 'Message Body', description: 'Plain-text first message body.', required: true }),
    priority: Property.StaticDropdown({ displayName: 'Priority', required: false, defaultValue: 'normal', options: { options: priorityOptions } }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      defaultValue: 'open',
      options: { options: [
        { label: 'Open', value: 'open' },
        { label: 'Closed', value: 'closed' },
      ] },
    }),
    external_id: Property.ShortText({ displayName: 'External ID', required: false }),
  },
  async run(context) {
    const { subject, customer_email, message_body, priority, status, external_id } = context.propsValue as any
    return gorgiasRequest(customAuthProps<GorgiasAuth>(context.auth, 'Gorgias authentication'), '/tickets', {
      method: 'POST',
      body: JSON.stringify(compactObject({
        subject,
        priority: priority ?? 'normal',
        status: status ?? 'open',
        external_id,
        customer: { email: customer_email },
        messages: [{
          channel: 'email',
          from_agent: false,
          via: 'api',
          public: true,
          body_text: message_body,
          source: { type: 'email', to: [{ address: customer_email }] },
        }],
      })),
    })
  },
})

const addMessageAction = createAction({
  name: 'add_message',
  displayName: 'Add Message',
  description: 'Add a public agent reply or private internal note to a Gorgias ticket.',
  requireAuth: true,
  props: {
    ticket_id: Property.Number({ displayName: 'Ticket ID', required: true }),
    body_text: Property.LongText({ displayName: 'Body Text', required: true }),
    message_type: Property.StaticDropdown({
      displayName: 'Message Type',
      required: false,
      defaultValue: 'public_reply',
      options: { options: [
        { label: 'Public Agent Reply', value: 'public_reply' },
        { label: 'Internal Note', value: 'internal_note' },
      ] },
    }),
  },
  async run(context) {
    const { ticket_id, body_text, message_type } = context.propsValue as any
    const isInternalNote = message_type === 'internal_note'
    return gorgiasRequest(customAuthProps<GorgiasAuth>(context.auth, 'Gorgias authentication'), `/tickets/${ticket_id}/messages`, {
      method: 'POST',
      body: JSON.stringify({
        channel: isInternalNote ? 'internal-note' : 'email',
        from_agent: true,
        via: isInternalNote ? 'internal-note' : 'api',
        public: !isInternalNote,
        body_text,
        source: { type: isInternalNote ? 'internal-note' : 'email' },
      }),
    })
  },
})

const updateTicketAction = createAction({
  name: 'update_ticket',
  displayName: 'Update Ticket',
  description: 'Update safe Gorgias ticket fields such as status, priority, subject, or unread state.',
  requireAuth: true,
  props: {
    ticket_id: Property.Number({ displayName: 'Ticket ID', required: true }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: { options: [
        { label: 'Open', value: 'open' },
        { label: 'Closed', value: 'closed' },
      ] },
    }),
    priority: Property.StaticDropdown({ displayName: 'Priority', required: false, options: { options: priorityOptions } }),
    subject: Property.ShortText({ displayName: 'Subject', required: false }),
    is_unread: Property.Checkbox({ displayName: 'Mark Unread', required: false }),
  },
  async run(context) {
    const { ticket_id, status, priority, subject, is_unread } = context.propsValue as any
    const body = compactObject({
      status,
      priority,
      subject,
      is_unread: is_unread === undefined ? undefined : is_unread === true,
    })
    if (Object.keys(body).length === 0) throw new Error('Provide at least one ticket field to update.')
    return gorgiasRequest(customAuthProps<GorgiasAuth>(context.auth, 'Gorgias authentication'), `/tickets/${ticket_id}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    })
  },
})

const listCustomersAction = createAction({
  name: 'list_customers',
  displayName: 'List Customers',
  description: 'List a bounded cursor page of Gorgias customers with optional filters.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum customers to return, capped at 100.', required: false, defaultValue: 30 }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    external_id: Property.ShortText({ displayName: 'External ID', required: false }),
    order_by: Property.StaticDropdown({ displayName: 'Order By', required: false, defaultValue: 'created_datetime:desc', options: { options: orderOptions } }),
  },
  async run(context) {
    const { limit, cursor, email, name, external_id, order_by } = context.propsValue as any
    const params = new URLSearchParams()
    params.set('limit', String(boundedNumber(limit, 30, 1, 100)))
    if (cursor) params.set('cursor', String(cursor))
    if (email) params.set('email', String(email))
    if (name) params.set('name', String(name))
    if (external_id) params.set('external_id', String(external_id))
    if (order_by) params.set('order_by', String(order_by))
    return gorgiasRequest(customAuthProps<GorgiasAuth>(context.auth, 'Gorgias authentication'), `/customers?${params}`)
  },
})

export const gorgias = createPiece({
  displayName: 'Gorgias',
  description: 'Ecommerce helpdesk tickets, messages, customers, and support workflows',
  logoUrl: 'https://weavz.io/integrations/gorgias.svg',
  authors: [],
  categories: [PieceCategory.CUSTOMER_SUPPORT, PieceCategory.COMMERCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'Gorgias REST API Credentials',
    description: 'Use the REST API base subdomain, account email, and API key from Gorgias settings.',
    required: true,
    props: {
      domain: Property.ShortText({ displayName: 'Gorgias Subdomain', description: 'For acme.gorgias.com, enter acme.', required: true }),
      email: Property.ShortText({ displayName: 'Account Email', required: true }),
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
    },
  }),
  actions: [
    listTicketsAction,
    getTicketAction,
    createTicketAction,
    addMessageAction,
    updateTicketAction,
    listCustomersAction,
  ],
  triggers: [],
})
