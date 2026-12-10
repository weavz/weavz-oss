import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

// ============================================================================
// Eventbrite — Event management and ticketing platform
// ============================================================================

const BASE_URL = 'https://www.eventbriteapi.com/v3'

async function eventbriteRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data: any = await response.json()
  if (!response.ok) throw new Error(`Eventbrite API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

function toQuery(params: Record<string, string | number | boolean | undefined>) {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') query.set(key, String(value))
  }
  const text = query.toString()
  return text ? `?${text}` : ''
}

function requireConfirmation(value: unknown, action: string) {
  if (value !== true) throw new Error(`${action} requires explicit confirmation.`)
}

const paginationProps = {
  page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
}

// --- Actions ---

const listOrganizationsAction = createAction({
  name: 'list_organizations',
  displayName: 'List Organizations',
  description: 'List Eventbrite organizations available to the authenticated account.',
  requireAuth: true,
  props: {},
  async run(context) {
    const token = (context.auth as any).access_token
    return eventbriteRequest(token, '/users/me/organizations')
  },
})

const createEventAction = createAction({
  name: 'create_event',
  displayName: 'Create Event',
  description: 'Create a new event in Eventbrite',
  requireAuth: true,
  props: {
    organizationId: Property.ShortText({ displayName: 'Organization ID', required: true }),
    name: Property.ShortText({ displayName: 'Event Name', required: true }),
    start_utc: Property.ShortText({ displayName: 'Start Time (UTC)', description: 'ISO 8601 format (e.g. 2024-06-15T10:00:00Z)', required: true }),
    end_utc: Property.ShortText({ displayName: 'End Time (UTC)', description: 'ISO 8601 format', required: true }),
    timezone: Property.ShortText({ displayName: 'Timezone', required: true, defaultValue: 'America/New_York' }),
    currency: Property.ShortText({ displayName: 'Currency', required: false, defaultValue: 'USD' }),
    online_event: Property.Checkbox({ displayName: 'Online Event', required: false, defaultValue: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    confirmCreate: Property.Checkbox({ displayName: 'Confirm Create', required: true, defaultValue: false }),
  },
  async run(context) {
    const { organizationId, name, start_utc, end_utc, timezone, currency, online_event, description, confirmCreate } = context.propsValue as any
    requireConfirmation(confirmCreate, 'Creating an Eventbrite event')
    const token = (context.auth as any).access_token
    const event: Record<string, unknown> = {
      name: { html: name },
      start: { utc: start_utc, timezone },
      end: { utc: end_utc, timezone },
      currency: currency || 'USD',
      online_event: online_event || false,
    }
    if (description) event.description = { html: description }
    return eventbriteRequest(token, `/organizations/${organizationId}/events`, 'POST', { event })
  },
})

const listEventsAction = createAction({
  name: 'list_events',
  displayName: 'List Events',
  description: 'List events for an organization',
  requireAuth: true,
  props: {
    organizationId: Property.ShortText({ displayName: 'Organization ID', required: true }),
    status: Property.StaticDropdown({
      displayName: 'Status', required: false,
      options: { options: [
        { label: 'All', value: 'all' },
        { label: 'Draft', value: 'draft' },
        { label: 'Live', value: 'live' },
        { label: 'Started', value: 'started' },
        { label: 'Ended', value: 'ended' },
      ]},
    }),
    ...paginationProps,
  },
  async run(context) {
    const { organizationId, status, page, pageSize } = context.propsValue as any
    const token = (context.auth as any).access_token
    return eventbriteRequest(token, `/organizations/${organizationId}/events${toQuery({ status, page: page ?? 1, page_size: pageSize ?? 50 })}`)
  },
})

const getEventAction = createAction({
  name: 'get_event',
  displayName: 'Get Event',
  description: 'Get details of a specific event',
  requireAuth: true,
  props: {
    eventId: Property.ShortText({ displayName: 'Event ID', required: true }),
  },
  async run(context) {
    const { eventId } = context.propsValue as any
    const token = (context.auth as any).access_token
    return eventbriteRequest(token, `/events/${eventId}`)
  },
})

const updateEventAction = createAction({
  name: 'update_event',
  displayName: 'Update Event',
  description: 'Update selected Eventbrite event fields by exact event ID.',
  requireAuth: true,
  props: {
    eventId: Property.ShortText({ displayName: 'Event ID', required: true }),
    eventFields: Property.Json({ displayName: 'Event Fields', description: 'Fields for the Eventbrite event object.', required: true }),
    confirmUpdate: Property.Checkbox({ displayName: 'Confirm Update', required: true, defaultValue: false }),
  },
  async run(context) {
    const { eventId, eventFields, confirmUpdate } = context.propsValue as any
    requireConfirmation(confirmUpdate, 'Updating an Eventbrite event')
    const token = (context.auth as any).access_token
    return eventbriteRequest(token, `/events/${eventId}`, 'POST', { event: eventFields })
  },
})

const cancelEventAction = createAction({
  name: 'cancel_event',
  displayName: 'Cancel Event',
  description: 'Cancel an Eventbrite event by exact event ID. Requires confirmation.',
  requireAuth: true,
  props: {
    eventId: Property.ShortText({ displayName: 'Event ID', required: true }),
    confirmCancel: Property.Checkbox({ displayName: 'Confirm Cancel', required: true, defaultValue: false }),
  },
  async run(context) {
    const { eventId, confirmCancel } = context.propsValue as any
    requireConfirmation(confirmCancel, 'Canceling an Eventbrite event')
    const token = (context.auth as any).access_token
    return eventbriteRequest(token, `/events/${eventId}/cancel`, 'POST', {})
  },
})

const listAttendeesAction = createAction({
  name: 'list_attendees',
  displayName: 'List Attendees',
  description: 'List attendees for an event',
  requireAuth: true,
  props: {
    eventId: Property.ShortText({ displayName: 'Event ID', required: true }),
    ...paginationProps,
  },
  async run(context) {
    const { eventId, page, pageSize } = context.propsValue as any
    const token = (context.auth as any).access_token
    return eventbriteRequest(token, `/events/${eventId}/attendees${toQuery({ page: page ?? 1, page_size: pageSize ?? 50 })}`)
  },
})

const listOrdersAction = createAction({
  name: 'list_orders',
  displayName: 'List Orders',
  description: 'List orders for an Eventbrite event.',
  requireAuth: true,
  props: {
    eventId: Property.ShortText({ displayName: 'Event ID', required: true }),
    ...paginationProps,
  },
  async run(context) {
    const { eventId, page, pageSize } = context.propsValue as any
    const token = (context.auth as any).access_token
    return eventbriteRequest(token, `/events/${eventId}/orders${toQuery({ page: page ?? 1, page_size: pageSize ?? 50 })}`)
  },
})

const createTicketClassAction = createAction({
  name: 'create_ticket_class',
  displayName: 'Create Ticket Class',
  description: 'Create a new ticket class for an event',
  requireAuth: true,
  props: {
    eventId: Property.ShortText({ displayName: 'Event ID', required: true }),
    name: Property.ShortText({ displayName: 'Ticket Name', required: true }),
    quantity_total: Property.Number({ displayName: 'Total Quantity', required: true }),
    cost: Property.ShortText({ displayName: 'Cost', description: 'Format: USD,1000 (for $10.00). Leave empty for free tickets.', required: false }),
    free: Property.Checkbox({ displayName: 'Free Ticket', required: false, defaultValue: false }),
    confirmCreate: Property.Checkbox({ displayName: 'Confirm Create', required: true, defaultValue: false }),
  },
  async run(context) {
    const { eventId, name, quantity_total, cost, free, confirmCreate } = context.propsValue as any
    requireConfirmation(confirmCreate, 'Creating an Eventbrite ticket class')
    const token = (context.auth as any).access_token
    const ticketClass: Record<string, unknown> = { name, quantity_total }
    if (free) {
      ticketClass.free = true
    } else if (cost) {
      const [currency, amount] = cost.split(',')
      ticketClass.cost = `${currency},${amount}`
    }
    return eventbriteRequest(token, `/events/${eventId}/ticket_classes`, 'POST', { ticket_class: ticketClass })
  },
})

const getOrderAction = createAction({
  name: 'get_order',
  displayName: 'Get Order',
  description: 'Get details of a specific order',
  requireAuth: true,
  props: {
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
  },
  async run(context) {
    const { orderId } = context.propsValue as any
    const token = (context.auth as any).access_token
    return eventbriteRequest(token, `/orders/${orderId}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Eventbrite API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true, defaultValue: 'GET',
      options: { options: [
        { label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' },
        { label: 'DELETE', value: 'DELETE' },
      ]},
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /events/12345)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
    queryParams: Property.Object({ displayName: 'Query Parameters', required: false }),
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Non-GET Call', description: 'Required for POST, PUT, PATCH, and DELETE custom calls.', required: false, defaultValue: false }),
  },
  async run(context) {
    const { method, path, body, queryParams, confirmMutation } = context.propsValue as any
    if (!String(path).startsWith('/')) throw new Error('Path must start with /.')
    if (method !== 'GET') requireConfirmation(confirmMutation, `Custom ${method} Eventbrite API call`)
    const token = (context.auth as any).access_token
    const params = queryParams ? '?' + new URLSearchParams(queryParams).toString() : ''
    return eventbriteRequest(token, `${path}${params}`, method, body ?? undefined)
  },
})

// --- Triggers ---

const newAttendeeTrigger = createTrigger({
  name: 'new_attendee',
  displayName: 'New Attendee',
  description: 'Triggers when a new attendee registers for an event',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    eventId: Property.ShortText({ displayName: 'Event ID', required: true }),
  },
  sampleData: { config: { action: 'attendee.created' }, api_url: 'https://www.eventbriteapi.com/v3/attendees/12345' },
  async onEnable(context) {
    const token = (context.auth as any).access_token
    const { eventId } = context.propsValue as any
    const res = await eventbriteRequest(token, '/webhooks', 'POST', {
      endpoint_url: context.webhookUrl,
      actions: 'attendee.created',
      event_id: eventId,
    })
    await context.store.put('webhookId', res.id)
  },
  async onDisable(context) {
    const token = (context.auth as any).access_token
    const id = await context.store.get('webhookId')
    if (id) await eventbriteRequest(token, `/webhooks/${id}`, 'DELETE')
  },
  async run(context) {
    return [context.payload.body]
  },
})

const orderPlacedTrigger = createTrigger({
  name: 'order_placed',
  displayName: 'Order Placed',
  description: 'Triggers when a new order is placed for an event',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    eventId: Property.ShortText({ displayName: 'Event ID', required: true }),
  },
  sampleData: { config: { action: 'order.placed' }, api_url: 'https://www.eventbriteapi.com/v3/orders/12345' },
  async onEnable(context) {
    const token = (context.auth as any).access_token
    const { eventId } = context.propsValue as any
    const res = await eventbriteRequest(token, '/webhooks', 'POST', {
      endpoint_url: context.webhookUrl,
      actions: 'order.placed',
      event_id: eventId,
    })
    await context.store.put('webhookId', res.id)
  },
  async onDisable(context) {
    const token = (context.auth as any).access_token
    const id = await context.store.get('webhookId')
    if (id) await eventbriteRequest(token, `/webhooks/${id}`, 'DELETE')
  },
  async run(context) {
    return [context.payload.body]
  },
})

const eventPublishedTrigger = createTrigger({
  name: 'event_published',
  displayName: 'Event Published',
  description: 'Triggers when an event is published',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    eventId: Property.ShortText({ displayName: 'Event ID', required: true }),
  },
  sampleData: { config: { action: 'event.published' }, api_url: 'https://www.eventbriteapi.com/v3/events/12345' },
  async onEnable(context) {
    const token = (context.auth as any).access_token
    const { eventId } = context.propsValue as any
    const res = await eventbriteRequest(token, '/webhooks', 'POST', {
      endpoint_url: context.webhookUrl,
      actions: 'event.published',
      event_id: eventId,
    })
    await context.store.put('webhookId', res.id)
  },
  async onDisable(context) {
    const token = (context.auth as any).access_token
    const id = await context.store.get('webhookId')
    if (id) await eventbriteRequest(token, `/webhooks/${id}`, 'DELETE')
  },
  async run(context) {
    return [context.payload.body]
  },
})

// --- Piece ---

export const eventbrite = createPiece({
  displayName: 'Eventbrite',
  description: 'Event management and ticketing platform',
  logoUrl: 'https://weavz.io/integrations/eventbrite.svg',
  authors: [],
  categories: [PieceCategory.MARKETING],
  auth: PieceAuth.OAuth2({
    displayName: 'Eventbrite OAuth2',
    required: true,
    authUrl: 'https://www.eventbrite.com/oauth/authorize',
    tokenUrl: 'https://www.eventbrite.com/oauth/token',
    scope: [],
  }),
  actions: [
    listOrganizationsAction, createEventAction, listEventsAction, getEventAction, updateEventAction, cancelEventAction,
    listAttendeesAction, listOrdersAction, createTicketClassAction, getOrderAction,
    customApiCallAction,
  ],
  triggers: [newAttendeeTrigger, orderPlacedTrigger, eventPublishedTrigger],
})
