import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://public-api.luma.com'

function apiKey(auth: unknown) {
  return auth as string
}

function query(params: Record<string, string | number | boolean | undefined>) {
  const search = new URLSearchParams()
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== '') search.set(key, String(value))
  })
  const text = search.toString()
  return text ? `?${text}` : ''
}

function requireConfirm(value: unknown, action: string) {
  if (value !== true) throw new Error(`${action} requires explicit confirmation.`)
}

async function lumaRequest(key: string, path: string, method = 'GET', body?: JsonObject) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'x-luma-api-key': key,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  if (!response.ok) {
    const text = await response.text()
    throw new Error(`Luma API error (${response.status}): ${text}`)
  }
  if (response.status === 204) return {}
  return response.json()
}

const paginationProps = {
  cursor: Property.ShortText({ displayName: 'Cursor', description: 'Pagination cursor returned by Luma.', required: false }),
  limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
}

const getCalendarAction = createAction({
  name: 'get_calendar',
  displayName: 'Get Calendar',
  description: 'Get the calendar associated with the API key.',
  requireAuth: true,
  props: {},
  async run(context) {
    return lumaRequest(apiKey(context.auth), '/v1/calendars/get')
  },
})

const listCalendarEventsAction = createAction({
  name: 'list_calendar_events',
  displayName: 'List Calendar Events',
  description: 'List events managed by the API key calendar, with optional view-access events included.',
  requireAuth: true,
  props: {
    access: Property.StaticDropdown({
      displayName: 'Access',
      required: false,
      defaultValue: 'manage',
      options: { options: [
        { label: 'Managed Events', value: 'manage' },
        { label: 'Managed and Viewable Events', value: 'manage,view' },
      ] },
    }),
    ...paginationProps,
  },
  async run(context) {
    const props = context.propsValue as { access?: string; cursor?: string; limit?: number }
    return lumaRequest(apiKey(context.auth), `/v1/calendars/events/list${query({ access: props.access ?? 'manage', cursor: props.cursor, limit: props.limit ?? 50 })}`)
  },
})

const lookupEventAction = createAction({
  name: 'lookup_event',
  displayName: 'Lookup Event',
  description: 'Look up whether an event exists on the calendar by URL or slug.',
  requireAuth: true,
  props: {
    eventUrl: Property.ShortText({ displayName: 'Event URL', required: false }),
    eventApiId: Property.ShortText({ displayName: 'Event API ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { eventUrl?: string; eventApiId?: string }
    return lumaRequest(apiKey(context.auth), `/v1/calendars/events/lookup${query({ event_url: props.eventUrl, event_api_id: props.eventApiId })}`)
  },
})

const getEventAction = createAction({
  name: 'get_event',
  displayName: 'Get Event',
  description: 'Get full event details for an event the API key can manage.',
  requireAuth: true,
  props: {
    eventApiId: Property.ShortText({ displayName: 'Event API ID', required: true }),
  },
  async run(context) {
    const { eventApiId } = context.propsValue as { eventApiId: string }
    return lumaRequest(apiKey(context.auth), `/v1/events/get${query({ event_api_id: eventApiId })}`)
  },
})

const createEventAction = createAction({
  name: 'create_event',
  displayName: 'Create Event',
  description: 'Create a Luma event managed by the API key calendar.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    startAt: Property.ShortText({ displayName: 'Start At', description: 'ISO date-time.', required: true }),
    endAt: Property.ShortText({ displayName: 'End At', description: 'ISO date-time.', required: true }),
    timezone: Property.ShortText({ displayName: 'Timezone', required: true, defaultValue: 'America/New_York' }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    visibility: Property.StaticDropdown({
      displayName: 'Visibility',
      required: false,
      defaultValue: 'public',
      options: { options: [{ label: 'Public', value: 'public' }, { label: 'Private', value: 'private' }] },
    }),
    locationType: Property.StaticDropdown({
      displayName: 'Location Type',
      required: false,
      options: { options: [{ label: 'Online', value: 'online' }, { label: 'Physical', value: 'physical' }, { label: 'TBD', value: 'tbd' }] },
    }),
    eventData: Property.Json({ displayName: 'Additional Event Data', description: 'Optional additional Luma create-event fields.', required: false }),
    confirmCreate: Property.Checkbox({ displayName: 'Confirm Create', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { name: string; startAt: string; endAt: string; timezone: string; description?: string; visibility?: string; locationType?: string; eventData?: JsonObject; confirmCreate?: boolean }
    requireConfirm(props.confirmCreate, 'Creating a Luma event')
    return lumaRequest(apiKey(context.auth), '/v1/events/create', 'POST', {
      ...(props.eventData ?? {}),
      name: props.name,
      start_at: props.startAt,
      end_at: props.endAt,
      timezone: props.timezone,
      description: props.description,
      visibility: props.visibility,
      location_type: props.locationType,
    })
  },
})

const updateEventAction = createAction({
  name: 'update_event',
  displayName: 'Update Event',
  description: 'Update selected fields on a Luma event by exact event API ID.',
  requireAuth: true,
  props: {
    eventApiId: Property.ShortText({ displayName: 'Event API ID', required: true }),
    fields: Property.Json({ displayName: 'Fields', description: 'Luma event fields to update.', required: true }),
    confirmUpdate: Property.Checkbox({ displayName: 'Confirm Update', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { eventApiId: string; fields: JsonObject; confirmUpdate?: boolean }
    requireConfirm(props.confirmUpdate, 'Updating a Luma event')
    return lumaRequest(apiKey(context.auth), '/v1/events/update', 'POST', { event_api_id: props.eventApiId, ...props.fields })
  },
})

const listGuestsAction = createAction({
  name: 'list_guests',
  displayName: 'List Guests',
  description: 'List guests for an event. Guest PII is returned according to Luma API access.',
  requireAuth: true,
  props: {
    eventApiId: Property.ShortText({ displayName: 'Event API ID', required: true }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: { options: [
        { label: 'Approved', value: 'approved' },
        { label: 'Pending Approval', value: 'pending_approval' },
        { label: 'Waitlist', value: 'waitlist' },
        { label: 'Declined', value: 'declined' },
      ] },
    }),
    ...paginationProps,
  },
  async run(context) {
    const props = context.propsValue as { eventApiId: string; status?: string; cursor?: string; limit?: number }
    return lumaRequest(apiKey(context.auth), `/v1/events/guests/list${query({ event_api_id: props.eventApiId, status: props.status, cursor: props.cursor, limit: props.limit ?? 50 })}`)
  },
})

const getGuestAction = createAction({
  name: 'get_guest',
  displayName: 'Get Guest',
  description: 'Get detailed guest information by guest ID or email.',
  requireAuth: true,
  props: {
    eventApiId: Property.ShortText({ displayName: 'Event API ID', required: true }),
    guestApiId: Property.ShortText({ displayName: 'Guest API ID', required: false }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { eventApiId: string; guestApiId?: string; email?: string }
    return lumaRequest(apiKey(context.auth), `/v1/events/guests/get${query({ event_api_id: props.eventApiId, guest_api_id: props.guestApiId, email: props.email })}`)
  },
})

const addGuestsAction = createAction({
  name: 'add_guests',
  displayName: 'Add Guests',
  description: 'Add guests to an event. Requires explicit confirmation because guests may be notified.',
  requireAuth: true,
  props: {
    eventApiId: Property.ShortText({ displayName: 'Event API ID', required: true }),
    guests: Property.Json({ displayName: 'Guests', description: 'Array of Luma guest objects.', required: true }),
    approvalStatus: Property.StaticDropdown({
      displayName: 'Approval Status',
      required: false,
      defaultValue: 'approved',
      options: { options: [
        { label: 'Approved', value: 'approved' },
        { label: 'Pending Approval', value: 'pending_approval' },
        { label: 'Waitlist', value: 'waitlist' },
      ] },
    }),
    confirmAdd: Property.Checkbox({ displayName: 'Confirm Add Guests', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { eventApiId: string; guests: unknown; approvalStatus?: string; confirmAdd?: boolean }
    requireConfirm(props.confirmAdd, 'Adding Luma guests')
    return lumaRequest(apiKey(context.auth), '/v1/events/guests/add', 'POST', {
      event_api_id: props.eventApiId,
      guests: props.guests,
      approval_status: props.approvalStatus ?? 'approved',
    })
  },
})

const updateGuestStatusAction = createAction({
  name: 'update_guest_status',
  displayName: 'Update Guest Status',
  description: 'Update a guest approval/status value. Refunds require explicit opt-in.',
  requireAuth: true,
  props: {
    eventApiId: Property.ShortText({ displayName: 'Event API ID', required: true }),
    guestApiId: Property.ShortText({ displayName: 'Guest API ID', required: true }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: true,
      options: { options: [
        { label: 'Approved', value: 'approved' },
        { label: 'Declined', value: 'declined' },
        { label: 'Pending Approval', value: 'pending_approval' },
        { label: 'Waitlist', value: 'waitlist' },
      ] },
    }),
    shouldRefund: Property.Checkbox({ displayName: 'Refund Paid Guest', required: false, defaultValue: false }),
    message: Property.LongText({ displayName: 'Message', required: false }),
    confirmUpdate: Property.Checkbox({ displayName: 'Confirm Update', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { eventApiId: string; guestApiId: string; status: string; shouldRefund?: boolean; message?: string; confirmUpdate?: boolean }
    requireConfirm(props.confirmUpdate, 'Updating a Luma guest status')
    return lumaRequest(apiKey(context.auth), '/v1/events/guests/update-status', 'POST', {
      event_api_id: props.eventApiId,
      guest_api_id: props.guestApiId,
      status: props.status,
      should_refund: props.shouldRefund ?? false,
      message: props.message,
    })
  },
})

const listTicketTypesAction = createAction({
  name: 'list_ticket_types',
  displayName: 'List Ticket Types',
  description: 'List ticket types for an event.',
  requireAuth: true,
  props: {
    eventApiId: Property.ShortText({ displayName: 'Event API ID', required: true }),
  },
  async run(context) {
    const { eventApiId } = context.propsValue as { eventApiId: string }
    return lumaRequest(apiKey(context.auth), `/v1/events/ticket-types/list${query({ event_api_id: eventApiId })}`)
  },
})

const createTicketTypeAction = createAction({
  name: 'create_ticket_type',
  displayName: 'Create Ticket Type',
  description: 'Create a ticket type for a Luma event.',
  requireAuth: true,
  props: {
    eventApiId: Property.ShortText({ displayName: 'Event API ID', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: true }),
    capacity: Property.Number({ displayName: 'Capacity', required: false }),
    priceCents: Property.Number({ displayName: 'Price Cents', description: 'Leave empty for free ticket types.', required: false }),
    ticketData: Property.Json({ displayName: 'Additional Ticket Data', required: false }),
    confirmCreate: Property.Checkbox({ displayName: 'Confirm Create', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { eventApiId: string; name: string; capacity?: number; priceCents?: number; ticketData?: JsonObject; confirmCreate?: boolean }
    requireConfirm(props.confirmCreate, 'Creating a Luma ticket type')
    return lumaRequest(apiKey(context.auth), '/v1/events/ticket-types/create', 'POST', {
      ...(props.ticketData ?? {}),
      event_api_id: props.eventApiId,
      name: props.name,
      capacity: props.capacity,
      price_cents: props.priceCents,
    })
  },
})

const requestEventCancellationAction = createAction({
  name: 'request_event_cancellation',
  displayName: 'Request Event Cancellation',
  description: 'Request Luma cancellation token for a specific event. This does not cancel the event.',
  requireAuth: true,
  props: {
    eventApiId: Property.ShortText({ displayName: 'Event API ID', required: true }),
  },
  async run(context) {
    const { eventApiId } = context.propsValue as { eventApiId: string }
    return lumaRequest(apiKey(context.auth), '/v1/events/cancel/request', 'POST', { event_api_id: eventApiId })
  },
})

const cancelEventAction = createAction({
  name: 'cancel_event',
  displayName: 'Cancel Event',
  description: 'Cancel an event using a Luma cancellation token. This is irreversible and requires confirmation.',
  requireAuth: true,
  props: {
    eventApiId: Property.ShortText({ displayName: 'Event API ID', required: true }),
    cancellationToken: Property.ShortText({ displayName: 'Cancellation Token', required: true }),
    shouldRefund: Property.Checkbox({ displayName: 'Refund Paid Guests', required: false, defaultValue: false }),
    confirmCancel: Property.Checkbox({ displayName: 'Confirm Cancel Event', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { eventApiId: string; cancellationToken: string; shouldRefund?: boolean; confirmCancel?: boolean }
    requireConfirm(props.confirmCancel, 'Canceling a Luma event')
    return lumaRequest(apiKey(context.auth), '/v1/events/cancel', 'POST', {
      event_api_id: props.eventApiId,
      cancellation_token: props.cancellationToken,
      should_refund: props.shouldRefund ?? false,
    })
  },
})

const lumaWebhookTrigger = (name: string, displayName: string, eventType: string) => createTrigger({
  name,
  displayName,
  description: `Receive Luma ${eventType} webhook events.`,
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: { type: eventType, event: { api_id: 'evt_123' } },
  async onEnable(context) {
    const response = await lumaRequest(apiKey(context.auth), '/v2/webhooks/create', 'POST', {
      url: context.webhookUrl,
      event_types: [eventType],
    }) as JsonObject
    await context.store.put('webhookId', response.id ?? response.webhook_id)
  },
  async onDisable(context) {
    const webhookId = await context.store.get('webhookId')
    if (webhookId) {
      await lumaRequest(apiKey(context.auth), '/v1/webhooks/delete', 'POST', { webhook_id: webhookId })
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

const eventCreatedTrigger = lumaWebhookTrigger('event_created', 'Event Created', 'event.created')
const eventUpdatedTrigger = lumaWebhookTrigger('event_updated', 'Event Updated', 'event.updated')
const guestRegisteredTrigger = lumaWebhookTrigger('guest_registered', 'Guest Registered', 'guest.registered')
const ticketRegisteredTrigger = lumaWebhookTrigger('ticket_registered', 'Ticket Registered', 'ticket.registered')

export const luma = createPiece({
  displayName: 'Luma',
  description: 'Manage Luma calendars, events, guests, tickets, and event webhooks.',
  auth: PieceAuth.SecretText({
    displayName: 'Luma API Key',
    description: 'Calendar-scoped Luma API key from Settings > Developer.',
    required: true,
  }),
  minimumSupportedRelease: '0.0.1',
  logoUrl: 'https://weavz.io/integrations/luma.svg',
  authors: [],
  categories: [PieceCategory.MARKETING, PieceCategory.PRODUCTIVITY],
  actions: [
    getCalendarAction,
    listCalendarEventsAction,
    lookupEventAction,
    getEventAction,
    createEventAction,
    updateEventAction,
    listGuestsAction,
    getGuestAction,
    addGuestsAction,
    updateGuestStatusAction,
    listTicketTypesAction,
    createTicketTypeAction,
    requestEventCancellationAction,
    cancelEventAction,
  ],
  triggers: [eventCreatedTrigger, eventUpdatedTrigger, guestRegisteredTrigger, ticketRegisteredTrigger],
})
