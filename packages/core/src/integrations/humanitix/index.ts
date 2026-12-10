import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type HumanitixAuth = { apiKey: string }

const BASE_URL = 'https://api.humanitix.com'

function query(params: Record<string, string | number | boolean | undefined>) {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') search.set(key, String(value))
  }
  const text = search.toString()
  return text ? `?${text}` : ''
}

async function humanitixRequest(auth: HumanitixAuth, path: string, method = 'GET', body?: unknown) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'x-api-key': auth.apiKey,
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok) throw new Error(`Humanitix API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

function requireConfirmation(value: unknown, label: string) {
  if (value !== true) throw new Error(`${label} requires explicit confirmation.`)
}

const listEvents = createAction({
  name: 'list_events',
  displayName: 'List Events',
  description: 'List Humanitix events using the public API.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
    inFutureOnly: Property.Checkbox({ displayName: 'In Future Only', required: false, defaultValue: true }),
    since: Property.ShortText({ displayName: 'Since', description: 'ISO timestamp for incremental sync.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { page?: number; pageSize?: number; inFutureOnly?: boolean; since?: string }
    return humanitixRequest(context.auth as unknown as HumanitixAuth, `/v1/events${query({ page: props.page, pageSize: props.pageSize, inFutureOnly: props.inFutureOnly, since: props.since })}`)
  },
})

const getEvent = createAction({
  name: 'get_event',
  displayName: 'Get Event',
  description: 'Get a Humanitix event by ID.',
  requireAuth: true,
  props: { eventId: Property.ShortText({ displayName: 'Event ID', required: true }) },
  async run(context) {
    const { eventId } = context.propsValue as { eventId: string }
    return humanitixRequest(context.auth as unknown as HumanitixAuth, `/v1/events/${encodeURIComponent(eventId)}`)
  },
})

const updateEvent = createAction({
  name: 'update_event',
  displayName: 'Update Event',
  description: 'Patch a Humanitix event. Requires Humanitix permission for write-enabled API keys.',
  requireAuth: true,
  props: {
    eventId: Property.ShortText({ displayName: 'Event ID', required: true }),
    eventFields: Property.Json({ displayName: 'Event Fields', required: true }),
    confirmUpdate: Property.Checkbox({ displayName: 'Confirm Update', required: true, defaultValue: false }),
  },
  async run(context) {
    const { eventId, eventFields, confirmUpdate } = context.propsValue as { eventId: string; eventFields: unknown; confirmUpdate: boolean }
    requireConfirmation(confirmUpdate, 'Updating a Humanitix event')
    return humanitixRequest(context.auth as unknown as HumanitixAuth, `/v1/events/${encodeURIComponent(eventId)}`, 'PATCH', eventFields)
  },
})

const listOrders = createAction({
  name: 'list_orders',
  displayName: 'List Event Orders',
  description: 'List Humanitix orders for an event.',
  requireAuth: true,
  props: {
    eventId: Property.ShortText({ displayName: 'Event ID', required: true }),
    page: Property.Number({ displayName: 'Page', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    since: Property.ShortText({ displayName: 'Since', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { eventId: string; page?: number; pageSize?: number; status?: string; since?: string }
    return humanitixRequest(context.auth as unknown as HumanitixAuth, `/v1/events/${encodeURIComponent(props.eventId)}/orders${query({ page: props.page, pageSize: props.pageSize, status: props.status, since: props.since })}`)
  },
})

const getOrder = createAction({
  name: 'get_order',
  displayName: 'Get Event Order',
  description: 'Get a Humanitix event order by ID.',
  requireAuth: true,
  props: {
    eventId: Property.ShortText({ displayName: 'Event ID', required: true }),
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
  },
  async run(context) {
    const { eventId, orderId } = context.propsValue as { eventId: string; orderId: string }
    return humanitixRequest(context.auth as unknown as HumanitixAuth, `/v1/events/${encodeURIComponent(eventId)}/orders/${encodeURIComponent(orderId)}`)
  },
})

const listTickets = createAction({
  name: 'list_tickets',
  displayName: 'List Event Tickets',
  description: 'List Humanitix tickets for an event.',
  requireAuth: true,
  props: {
    eventId: Property.ShortText({ displayName: 'Event ID', required: true }),
    page: Property.Number({ displayName: 'Page', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
    since: Property.ShortText({ displayName: 'Since', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { eventId: string; page?: number; pageSize?: number; since?: string }
    return humanitixRequest(context.auth as unknown as HumanitixAuth, `/v1/events/${encodeURIComponent(props.eventId)}/tickets${query({ page: props.page, pageSize: props.pageSize, since: props.since })}`)
  },
})

const getTicket = createAction({
  name: 'get_ticket',
  displayName: 'Get Event Ticket',
  description: 'Get a Humanitix event ticket by ID.',
  requireAuth: true,
  props: {
    eventId: Property.ShortText({ displayName: 'Event ID', required: true }),
    ticketId: Property.ShortText({ displayName: 'Ticket ID', required: true }),
  },
  async run(context) {
    const { eventId, ticketId } = context.propsValue as { eventId: string; ticketId: string }
    return humanitixRequest(context.auth as unknown as HumanitixAuth, `/v1/events/${encodeURIComponent(eventId)}/tickets/${encodeURIComponent(ticketId)}`)
  },
})

const checkInTicket = createAction({
  name: 'check_in_ticket',
  displayName: 'Check In Ticket',
  description: 'Check in a Humanitix ticket by event and ticket ID.',
  requireAuth: true,
  props: {
    eventId: Property.ShortText({ displayName: 'Event ID', required: true }),
    ticketId: Property.ShortText({ displayName: 'Ticket ID', required: true }),
    payload: Property.Json({ displayName: 'Check-In Payload', required: false }),
    confirmCheckIn: Property.Checkbox({ displayName: 'Confirm Check-In', required: true, defaultValue: false }),
  },
  async run(context) {
    const { eventId, ticketId, payload, confirmCheckIn } = context.propsValue as { eventId: string; ticketId: string; payload?: unknown; confirmCheckIn: boolean }
    requireConfirmation(confirmCheckIn, 'Checking in a Humanitix ticket')
    return humanitixRequest(context.auth as unknown as HumanitixAuth, `/v1/events/${encodeURIComponent(eventId)}/tickets/${encodeURIComponent(ticketId)}/check-in`, 'POST', payload ?? {})
  },
})

const checkOutTicket = createAction({
  name: 'check_out_ticket',
  displayName: 'Check Out Ticket',
  description: 'Check out a Humanitix ticket by event and ticket ID.',
  requireAuth: true,
  props: {
    eventId: Property.ShortText({ displayName: 'Event ID', required: true }),
    ticketId: Property.ShortText({ displayName: 'Ticket ID', required: true }),
    payload: Property.Json({ displayName: 'Check-Out Payload', required: false }),
    confirmCheckOut: Property.Checkbox({ displayName: 'Confirm Check-Out', required: true, defaultValue: false }),
  },
  async run(context) {
    const { eventId, ticketId, payload, confirmCheckOut } = context.propsValue as { eventId: string; ticketId: string; payload?: unknown; confirmCheckOut: boolean }
    requireConfirmation(confirmCheckOut, 'Checking out a Humanitix ticket')
    return humanitixRequest(context.auth as unknown as HumanitixAuth, `/v1/events/${encodeURIComponent(eventId)}/tickets/${encodeURIComponent(ticketId)}/check-out`, 'POST', payload ?? {})
  },
})

const transferTicket = createAction({
  name: 'transfer_ticket',
  displayName: 'Transfer Ticket',
  description: 'Transfer a Humanitix ticket using the documented transfer payload.',
  requireAuth: true,
  props: {
    eventId: Property.ShortText({ displayName: 'Event ID', required: true }),
    ticketId: Property.ShortText({ displayName: 'Ticket ID', required: true }),
    transfer: Property.Json({ displayName: 'Transfer Payload', required: true }),
    confirmTransfer: Property.Checkbox({ displayName: 'Confirm Transfer', required: true, defaultValue: false }),
  },
  async run(context) {
    const { eventId, ticketId, transfer, confirmTransfer } = context.propsValue as { eventId: string; ticketId: string; transfer: unknown; confirmTransfer: boolean }
    requireConfirmation(confirmTransfer, 'Transferring a Humanitix ticket')
    return humanitixRequest(context.auth as unknown as HumanitixAuth, `/v1/events/${encodeURIComponent(eventId)}/tickets/${encodeURIComponent(ticketId)}/transfer`, 'POST', transfer)
  },
})

const listTags = createAction({
  name: 'list_tags',
  displayName: 'List Tags',
  description: 'List Humanitix tags.',
  requireAuth: true,
  props: {},
  async run(context) {
    return humanitixRequest(context.auth as unknown as HumanitixAuth, '/v1/tags')
  },
})

function manualTrigger(name: string, displayName: string, sampleData: unknown) {
  return createTrigger({
    name,
    displayName,
    description: 'Receives a Humanitix webhook payload after the webhook URL is configured in Humanitix or an automation partner.',
    type: TriggerStrategy.WEBHOOK,
    requireAuth: true,
    props: {},
    sampleData,
    async onEnable() {},
    async onDisable() {},
    async run(context) {
      return [context.payload.body]
    },
  })
}

export const humanitix = createPiece({
  displayName: 'Humanitix',
  description: 'Manage Humanitix event, order, ticket, check-in, transfer, tag, and webhook workflows.',
  auth: PieceAuth.CustomAuth({
    required: true,
    props: {
      apiKey: PieceAuth.SecretText({ displayName: 'Public API Key', required: true }),
    },
  }),
  minimumSupportedRelease: '0.30.0',
  logoUrl: 'https://humanitix.com/favicon.ico',
  categories: [PieceCategory.COMMERCE],
  authors: ['weavz'],
  actions: [listEvents, getEvent, updateEvent, listOrders, getOrder, listTickets, getTicket, checkInTicket, checkOutTicket, transferTicket, listTags],
  triggers: [
    manualTrigger('order_created', 'Order Created', { eventId: 'evt_123', orderId: 'ord_123' }),
    manualTrigger('ticket_checked_in', 'Ticket Checked In', { eventId: 'evt_123', ticketId: 'tkt_123' }),
  ],
})
