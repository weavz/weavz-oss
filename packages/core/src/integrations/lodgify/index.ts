import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.lodgify.com'

type LodgifyWebhookEvent = 'booking_new_status_booked' | 'booking_change_status_booked' | 'booking_new_status_open' | 'booking_change_status_declined' | 'message_received'

function normalizePath(path: string) {
  const trimmed = path.trim()
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || /^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
    throw new Error('Lodgify API path must be a relative path starting with /')
  }
  return trimmed
}

async function lodgifyRequest(token: string, path: string, method = 'GET', body?: unknown) {
  const response = await fetch(`${BASE_URL}${normalizePath(path)}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok) throw new Error(`Lodgify API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  return data
}

function appendPaging(params: URLSearchParams, page?: number, size?: number) {
  if (page) params.set('page', String(page))
  if (size) params.set('size', String(size))
}

const listPropertiesAction = createAction({
  name: 'list_properties',
  displayName: 'List Properties',
  description: 'List Lodgify properties.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    size: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const { page, size } = context.propsValue as { page?: number; size?: number }
    const params = new URLSearchParams()
    appendPaging(params, page, size)
    return lodgifyRequest(context.auth as unknown as string, `/v2/properties?${params}`)
  },
})

const getPropertyAction = createAction({
  name: 'get_property',
  displayName: 'Get Property',
  description: 'Get Lodgify property details by ID.',
  requireAuth: true,
  props: {
    propertyId: Property.ShortText({ displayName: 'Property ID', required: true }),
  },
  async run(context) {
    const { propertyId } = context.propsValue as { propertyId: string }
    return lodgifyRequest(context.auth as unknown as string, `/v2/properties/${encodeURIComponent(propertyId)}`)
  },
})

const listBookingsAction = createAction({
  name: 'list_bookings',
  displayName: 'List Bookings',
  description: 'List Lodgify bookings and enquiries with optional filters.',
  requireAuth: true,
  props: {
    status: Property.ShortText({ displayName: 'Status', required: false }),
    propertyId: Property.ShortText({ displayName: 'Property ID', required: false }),
    from: Property.ShortText({ displayName: 'From Date', description: 'YYYY-MM-DD', required: false }),
    to: Property.ShortText({ displayName: 'To Date', description: 'YYYY-MM-DD', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    size: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const { status, propertyId, from, to, page, size } = context.propsValue as {
      status?: string; propertyId?: string; from?: string; to?: string; page?: number; size?: number
    }
    const params = new URLSearchParams()
    if (status) params.set('status', status)
    if (propertyId) params.set('propertyId', propertyId)
    if (from) params.set('from', from)
    if (to) params.set('to', to)
    appendPaging(params, page, size)
    return lodgifyRequest(context.auth as unknown as string, `/v2/reservations/bookings?${params}`)
  },
})

const getBookingAction = createAction({
  name: 'get_booking',
  displayName: 'Get Booking',
  description: 'Get a Lodgify booking by ID.',
  requireAuth: true,
  props: {
    bookingId: Property.ShortText({ displayName: 'Booking ID', required: true }),
  },
  async run(context) {
    const { bookingId } = context.propsValue as { bookingId: string }
    return lodgifyRequest(context.auth as unknown as string, `/v2/reservations/bookings/${encodeURIComponent(bookingId)}`)
  },
})

const createBookingAction = createAction({
  name: 'create_booking',
  displayName: 'Create Booking',
  description: 'Create a Lodgify booking using the provider booking request body.',
  requireAuth: true,
  props: {
    booking: Property.Json({ displayName: 'Booking', description: 'Lodgify booking creation request body.', required: true }),
  },
  async run(context) {
    const { booking } = context.propsValue as { booking: unknown }
    return lodgifyRequest(context.auth as unknown as string, '/v1/reservation/booking', 'POST', booking)
  },
})

const updateBookingAction = createAction({
  name: 'update_booking',
  displayName: 'Update Booking',
  description: 'Update a Lodgify booking by ID using the provider booking request body.',
  requireAuth: true,
  props: {
    bookingId: Property.ShortText({ displayName: 'Booking ID', required: true }),
    booking: Property.Json({ displayName: 'Booking Update', description: 'Lodgify booking update request body.', required: true }),
  },
  async run(context) {
    const { bookingId, booking } = context.propsValue as { bookingId: string; booking: unknown }
    return lodgifyRequest(context.auth as unknown as string, `/v1/reservation/booking/${encodeURIComponent(bookingId)}`, 'PUT', booking)
  },
})

const moveBookingToTrashAction = createAction({
  name: 'move_booking_to_trash',
  displayName: 'Move Booking To Trash',
  description: 'Move a Lodgify booking to trash. This follows Lodgify delete semantics and does not permanently purge the booking.',
  requireAuth: true,
  props: {
    bookingId: Property.ShortText({ displayName: 'Booking ID', required: true }),
  },
  async run(context) {
    const { bookingId } = context.propsValue as { bookingId: string }
    return lodgifyRequest(context.auth as unknown as string, `/v1/reservation/booking/${encodeURIComponent(bookingId)}`, 'DELETE')
  },
})

function lodgifyBookingLifecycleAction(name: string, displayName: string, description: string, endpoint: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      bookingId: Property.ShortText({ displayName: 'Booking ID', required: true }),
      payload: Property.Json({ displayName: 'Request Body', description: 'Optional Lodgify request body for this lifecycle operation.', required: false }),
    },
    async run(context) {
      const { bookingId, payload } = context.propsValue as { bookingId: string; payload?: unknown }
      return lodgifyRequest(context.auth as unknown as string, `/v1/reservation/booking/${encodeURIComponent(bookingId)}/${endpoint}`, 'PUT', payload)
    },
  })
}

const bookBookingAction = lodgifyBookingLifecycleAction('book_booking', 'Book Booking', 'Mark a Lodgify booking as booked.', 'book')
const declineBookingAction = lodgifyBookingLifecycleAction('decline_booking', 'Decline Booking', 'Decline a Lodgify booking.', 'decline')
const setBookingTentativeAction = lodgifyBookingLifecycleAction('set_booking_tentative', 'Set Booking Tentative', 'Set a Lodgify booking to tentative status.', 'tentative')
const reopenBookingAction = lodgifyBookingLifecycleAction('reopen_booking', 'Reopen Booking', 'Reopen a Lodgify booking.', 'reopen')
const restoreBookingAction = lodgifyBookingLifecycleAction('restore_booking', 'Restore Booking', 'Recover a Lodgify booking from trash.', 'recover')

const requestBookingPaymentAction = createAction({
  name: 'request_booking_payment',
  displayName: 'Request Booking Payment',
  description: 'Ask Lodgify to email the guest requesting payment for a booking.',
  requireAuth: true,
  props: {
    bookingId: Property.ShortText({ displayName: 'Booking ID', required: true }),
    paymentRequest: Property.Json({ displayName: 'Payment Request', description: 'Lodgify payment request body, including amount details required by the API.', required: true }),
  },
  async run(context) {
    const { bookingId, paymentRequest } = context.propsValue as { bookingId: string; paymentRequest: unknown }
    return lodgifyRequest(context.auth as unknown as string, `/v1/reservation/booking/${encodeURIComponent(bookingId)}/request-payment`, 'PUT', paymentRequest)
  },
})

const listAvailabilityAction = createAction({
  name: 'list_availability',
  displayName: 'List Availability',
  description: 'Retrieve Lodgify availability for all properties or one property.',
  requireAuth: true,
  props: {
    propertyId: Property.ShortText({ displayName: 'Property ID', required: false }),
    startDate: Property.ShortText({ displayName: 'Start Date', description: 'YYYY-MM-DD', required: true }),
    endDate: Property.ShortText({ displayName: 'End Date', description: 'YYYY-MM-DD', required: true }),
  },
  async run(context) {
    const { propertyId, startDate, endDate } = context.propsValue as { propertyId?: string; startDate: string; endDate: string }
    const params = new URLSearchParams({ from: startDate, to: endDate })
    const path = propertyId ? `/v1/availability/${encodeURIComponent(propertyId)}` : '/v1/availability'
    return lodgifyRequest(context.auth as unknown as string, `${path}?${params}`)
  },
})

const getRatesAction = createAction({
  name: 'get_nightly_rates',
  displayName: 'Get Nightly Rates',
  description: 'Retrieve Lodgify nightly rates calendar for a property and room type.',
  requireAuth: true,
  props: {
    propertyId: Property.ShortText({ displayName: 'Property ID', required: true }),
    roomTypeId: Property.ShortText({ displayName: 'Room Type ID', required: true }),
    startDate: Property.ShortText({ displayName: 'Start Date', description: 'YYYY-MM-DD', required: true }),
    endDate: Property.ShortText({ displayName: 'End Date', description: 'YYYY-MM-DD', required: true }),
  },
  async run(context) {
    const { propertyId, roomTypeId, startDate, endDate } = context.propsValue as { propertyId: string; roomTypeId: string; startDate: string; endDate: string }
    const params = new URLSearchParams({ from: startDate, to: endDate })
    return lodgifyRequest(context.auth as unknown as string, `/v2/rates/calendar/${encodeURIComponent(propertyId)}/${encodeURIComponent(roomTypeId)}?${params}`)
  },
})

const createQuoteAction = createAction({
  name: 'create_quote',
  displayName: 'Create Quote',
  description: 'Calculate a Lodgify quote for a property and stay request.',
  requireAuth: true,
  props: {
    propertyId: Property.ShortText({ displayName: 'Property ID', required: true }),
    payload: Property.Json({ displayName: 'Quote Request', description: 'Quote request body from Lodgify quote API.', required: true }),
  },
  async run(context) {
    const { propertyId, payload } = context.propsValue as { propertyId: string; payload: unknown }
    return lodgifyRequest(context.auth as unknown as string, `/v2/quote/${encodeURIComponent(propertyId)}`, 'POST', payload)
  },
})

const sendBookingMessageAction = createAction({
  name: 'send_booking_message',
  displayName: 'Send Booking Message',
  description: 'Add one or more messages to a Lodgify booking.',
  requireAuth: true,
  props: {
    bookingId: Property.ShortText({ displayName: 'Booking ID', required: true }),
    messages: Property.Json({ displayName: 'Messages', description: 'Array/body accepted by Lodgify booking messages endpoint.', required: true }),
  },
  async run(context) {
    const { bookingId, messages } = context.propsValue as { bookingId: string; messages: unknown }
    return lodgifyRequest(context.auth as unknown as string, `/v1/reservation/booking/${encodeURIComponent(bookingId)}/messages`, 'POST', messages)
  },
})

const getPaymentLinkAction = createAction({
  name: 'get_payment_link',
  displayName: 'Get Payment Link',
  description: 'Retrieve the next Lodgify payment link for a booking.',
  requireAuth: true,
  props: {
    bookingId: Property.ShortText({ displayName: 'Booking ID', required: true }),
  },
  async run(context) {
    const { bookingId } = context.propsValue as { bookingId: string }
    return lodgifyRequest(context.auth as unknown as string, `/v2/reservations/bookings/${encodeURIComponent(bookingId)}/payment-link`)
  },
})

function lodgifyWebhookTrigger(name: string, displayName: string, description: string, event: LodgifyWebhookEvent) {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.WEBHOOK,
    requireAuth: true,
    props: {},
    sampleData: { event, booking_id: 12345, property_id: 67890 },
    async onEnable(context) {
      const result = await lodgifyRequest(context.auth as unknown as string, '/webhooks/v1/subscribe', 'POST', {
        target_url: context.webhookUrl,
        event,
      })
      const subscriptionId = (result as { id?: unknown; subscription_id?: unknown }).id ?? (result as { subscription_id?: unknown }).subscription_id
      if (subscriptionId) await context.store.put('subscriptionId', subscriptionId)
    },
    async onDisable(context) {
      const subscriptionId = await context.store.get('subscriptionId')
      if (subscriptionId) {
        await lodgifyRequest(context.auth as unknown as string, '/webhooks/v1/unsubscribe', 'DELETE', { id: subscriptionId })
      }
      await context.store.delete('subscriptionId')
    },
    async run(context) {
      return [context.payload.body]
    },
  })
}

const bookingCreatedTrigger = lodgifyWebhookTrigger('booking_created', 'Booking Created', 'Triggers when Lodgify sends a new booked reservation webhook.', 'booking_new_status_booked')
const bookingUpdatedTrigger = lodgifyWebhookTrigger('booking_updated', 'Booking Updated', 'Triggers when Lodgify sends a booked reservation change webhook.', 'booking_change_status_booked')
const bookingDeclinedTrigger = lodgifyWebhookTrigger('booking_declined', 'Booking Declined', 'Triggers when Lodgify sends a declined booking webhook.', 'booking_change_status_declined')
const messageReceivedTrigger = lodgifyWebhookTrigger('message_received', 'Message Received', 'Triggers when Lodgify sends a guest message webhook.', 'message_received')

export const lodgify = createPiece({
  displayName: 'Lodgify',
  description: 'Vacation rental software for properties, bookings, availability, rates, guest messages, and payment links.',
  logoUrl: 'https://weavz.io/integrations/lodgify.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Lodgify API key sent as a bearer token.',
    required: true,
  }),
  actions: [
    listPropertiesAction,
    getPropertyAction,
    listBookingsAction,
    getBookingAction,
    createBookingAction,
    updateBookingAction,
    moveBookingToTrashAction,
    bookBookingAction,
    declineBookingAction,
    setBookingTentativeAction,
    reopenBookingAction,
    restoreBookingAction,
    requestBookingPaymentAction,
    listAvailabilityAction,
    getRatesAction,
    createQuoteAction,
    sendBookingMessageAction,
    getPaymentLinkAction,
  ],
  triggers: [bookingCreatedTrigger, bookingUpdatedTrigger, bookingDeclinedTrigger, messageReceivedTrigger],
})
