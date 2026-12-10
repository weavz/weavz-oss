import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type TicketTailorAuth = { apiKey: string }

const BASE_URL = 'https://api.tickettailor.com'

function authHeader(auth: TicketTailorAuth) {
  return `Basic ${btoa(auth.apiKey)}`
}

function query(params: Record<string, string | number | boolean | undefined>) {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') search.set(key, String(value))
  }
  const text = search.toString()
  return text ? `?${text}` : ''
}

async function ticketTailorRequest(auth: TicketTailorAuth, path: string, method = 'GET', body?: unknown) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Authorization: authHeader(auth),
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok) throw new Error(`Ticket Tailor API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

function requireConfirmation(value: unknown, label: string) {
  if (value !== true) throw new Error(`${label} requires explicit confirmation.`)
}

const listEvents = createAction({
  name: 'list_events',
  displayName: 'List Events',
  description: 'List Ticket Tailor events for the connected box office.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    startingAfter: Property.ShortText({ displayName: 'Starting After', required: false }),
    endingBefore: Property.ShortText({ displayName: 'Ending Before', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { limit?: number; startingAfter?: string; endingBefore?: string }
    return ticketTailorRequest(context.auth as unknown as TicketTailorAuth, `/v1/events${query({ limit: props.limit, starting_after: props.startingAfter, ending_before: props.endingBefore })}`)
  },
})

const getEvent = createAction({
  name: 'get_event',
  displayName: 'Get Event',
  description: 'Get a Ticket Tailor event by ID.',
  requireAuth: true,
  props: { eventId: Property.ShortText({ displayName: 'Event ID', required: true }) },
  async run(context) {
    const { eventId } = context.propsValue as { eventId: string }
    return ticketTailorRequest(context.auth as unknown as TicketTailorAuth, `/v1/events/${encodeURIComponent(eventId)}`)
  },
})

const listOrders = createAction({
  name: 'list_orders',
  displayName: 'List Orders',
  description: 'List Ticket Tailor orders with optional event and date filters.',
  requireAuth: true,
  props: {
    eventId: Property.ShortText({ displayName: 'Event ID', required: false }),
    email: Property.ShortText({ displayName: 'Buyer Email', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const props = context.propsValue as { eventId?: string; email?: string; limit?: number }
    return ticketTailorRequest(context.auth as unknown as TicketTailorAuth, `/v1/orders${query({ event_id: props.eventId, email: props.email, limit: props.limit })}`)
  },
})

const getOrder = createAction({
  name: 'get_order',
  displayName: 'Get Order',
  description: 'Get a Ticket Tailor order by ID.',
  requireAuth: true,
  props: { orderId: Property.ShortText({ displayName: 'Order ID', required: true }) },
  async run(context) {
    const { orderId } = context.propsValue as { orderId: string }
    return ticketTailorRequest(context.auth as unknown as TicketTailorAuth, `/v1/orders/${encodeURIComponent(orderId)}`)
  },
})

const listIssuedTickets = createAction({
  name: 'list_issued_tickets',
  displayName: 'List Issued Tickets',
  description: 'List issued tickets with optional event or order filters.',
  requireAuth: true,
  props: {
    eventId: Property.ShortText({ displayName: 'Event ID', required: false }),
    orderId: Property.ShortText({ displayName: 'Order ID', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const props = context.propsValue as { eventId?: string; orderId?: string; limit?: number }
    return ticketTailorRequest(context.auth as unknown as TicketTailorAuth, `/v1/issued_tickets${query({ event_id: props.eventId, order_id: props.orderId, limit: props.limit })}`)
  },
})

const checkInIssuedTicket = createAction({
  name: 'check_in_issued_ticket',
  displayName: 'Check In Issued Ticket',
  description: 'Mark a Ticket Tailor issued ticket as checked in.',
  requireAuth: true,
  props: {
    issuedTicketId: Property.ShortText({ displayName: 'Issued Ticket ID', required: true }),
    confirmCheckIn: Property.Checkbox({ displayName: 'Confirm Check-In', required: true, defaultValue: false }),
  },
  async run(context) {
    const { issuedTicketId, confirmCheckIn } = context.propsValue as { issuedTicketId: string; confirmCheckIn: boolean }
    requireConfirmation(confirmCheckIn, 'Checking in a Ticket Tailor issued ticket')
    return ticketTailorRequest(context.auth as unknown as TicketTailorAuth, `/v1/issued_tickets/${encodeURIComponent(issuedTicketId)}/check_in`, 'POST', {})
  },
})

const createVoucherCode = createAction({
  name: 'create_voucher_code',
  displayName: 'Create Voucher Code',
  description: 'Create a Ticket Tailor voucher code using the documented voucher payload.',
  requireAuth: true,
  props: {
    voucherCode: Property.Json({ displayName: 'Voucher Code Payload', required: true }),
    confirmCreate: Property.Checkbox({ displayName: 'Confirm Create', required: true, defaultValue: false }),
  },
  async run(context) {
    const { voucherCode, confirmCreate } = context.propsValue as { voucherCode: unknown; confirmCreate: boolean }
    requireConfirmation(confirmCreate, 'Creating a Ticket Tailor voucher code')
    return ticketTailorRequest(context.auth as unknown as TicketTailorAuth, '/v1/voucher_codes', 'POST', voucherCode)
  },
})

function manualTrigger(name: string, displayName: string, sampleData: unknown) {
  return createTrigger({
    name,
    displayName,
    description: 'Receives a Ticket Tailor webhook payload after the webhook URL is configured in Ticket Tailor.',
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

export const ticketTailor = createPiece({
  displayName: 'Ticket Tailor',
  description: 'Manage Ticket Tailor events, orders, issued tickets, voucher codes, check-ins, and webhook events.',
  auth: PieceAuth.CustomAuth({
    required: true,
    props: {
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
    },
  }),
  minimumSupportedRelease: '0.30.0',
  logoUrl: 'https://www.tickettailor.com/favicon.ico',
  categories: [PieceCategory.COMMERCE],
  authors: ['weavz'],
  actions: [listEvents, getEvent, listOrders, getOrder, listIssuedTickets, checkInIssuedTicket, createVoucherCode],
  triggers: [
    manualTrigger('order_created', 'Order Created', { type: 'ORDER.CREATED', order_id: 'ord_123' }),
    manualTrigger('order_updated', 'Order Updated', { type: 'ORDER.UPDATED', order_id: 'ord_123' }),
    manualTrigger('ticket_checked_in', 'Ticket Checked In', { type: 'ISSUED_TICKET.CHECKED_IN', issued_ticket_id: 'it_123' }),
  ],
})
