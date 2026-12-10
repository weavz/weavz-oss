import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type BokunAuth = {
  accessKey: string
  secretKey: string
  environment?: 'production' | 'test'
}

function baseUrl(auth: BokunAuth) {
  return auth.environment === 'test' ? 'https://api.bokuntest.com' : 'https://api.bokun.io'
}

function bytesToBase64(bytes: Uint8Array) {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

async function sign(auth: BokunAuth, method: string, path: string, date: string) {
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', encoder.encode(auth.secretKey), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign'])
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(`${date}${auth.accessKey}${method.toUpperCase()}${path}`))
  return bytesToBase64(new Uint8Array(signature))
}

async function bokunRequest(auth: BokunAuth, path: string, method = 'GET', body?: unknown) {
  const date = new Date().toISOString()
  const signature = await sign(auth, method, path, date)
  const response = await fetch(`${baseUrl(auth)}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'X-Bokun-Date': date,
      'X-Bokun-AccessKey': auth.accessKey,
      'X-Bokun-Signature': signature,
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok) throw new Error(`Bókun API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

function query(params: Record<string, string | number | undefined>) {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') search.set(key, String(value))
  }
  const value = search.toString()
  return value ? `?${value}` : ''
}

const searchActivities = createAction({
  name: 'search_activities',
  displayName: 'Search Activities',
  description: 'Search Bókun activities.',
  requireAuth: true,
  props: {
    text: Property.ShortText({ displayName: 'Search Text', required: false }),
    page: Property.Number({ displayName: 'Page', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, string | number | undefined>
    return bokunRequest(context.auth as unknown as BokunAuth, `/activity.json/search${query(props)}`)
  },
})

const getActivity = createAction({
  name: 'get_activity',
  displayName: 'Get Activity',
  description: 'Get a Bókun activity by ID.',
  requireAuth: true,
  props: {
    activityId: Property.ShortText({ displayName: 'Activity ID', required: true }),
  },
  async run(context) {
    const { activityId } = context.propsValue as { activityId: string }
    return bokunRequest(context.auth as unknown as BokunAuth, `/activity.json/${encodeURIComponent(activityId)}`)
  },
})

const getActivityAvailabilities = createAction({
  name: 'get_activity_availabilities',
  displayName: 'Get Activity Availabilities',
  description: 'Get availability for an activity.',
  requireAuth: true,
  props: {
    activityId: Property.ShortText({ displayName: 'Activity ID', required: true }),
    startDate: Property.ShortText({ displayName: 'Start Date', description: 'YYYY-MM-DD.', required: true }),
    endDate: Property.ShortText({ displayName: 'End Date', description: 'YYYY-MM-DD.', required: true }),
  },
  async run(context) {
    const { activityId, startDate, endDate } = context.propsValue as { activityId: string; startDate: string; endDate: string }
    return bokunRequest(context.auth as unknown as BokunAuth, `/activity.json/${encodeURIComponent(activityId)}/availabilities${query({ start: startDate, end: endDate })}`)
  },
})

const addActivityToCart = createAction({
  name: 'add_activity_to_cart',
  displayName: 'Add Activity to Cart',
  description: 'Add an activity booking request to a Bókun cart.',
  requireAuth: true,
  props: {
    cartId: Property.ShortText({ displayName: 'Cart ID', required: true }),
    booking: Property.Json({ displayName: 'Booking', description: 'Bókun activity booking payload.', required: true }),
  },
  async run(context) {
    const { cartId, booking } = context.propsValue as { cartId: string; booking: unknown }
    return bokunRequest(context.auth as unknown as BokunAuth, `/booking.json/cart/${encodeURIComponent(cartId)}/activity`, 'POST', booking)
  },
})

const getCart = createAction({
  name: 'get_cart',
  displayName: 'Get Cart',
  description: 'Get a Bókun booking cart.',
  requireAuth: true,
  props: {
    cartId: Property.ShortText({ displayName: 'Cart ID', required: true }),
  },
  async run(context) {
    const { cartId } = context.propsValue as { cartId: string }
    return bokunRequest(context.auth as unknown as BokunAuth, `/booking.json/cart/${encodeURIComponent(cartId)}`)
  },
})

const submitCheckout = createAction({
  name: 'submit_checkout',
  displayName: 'Submit Checkout',
  description: 'Submit a Bókun checkout payload.',
  requireAuth: true,
  props: {
    checkout: Property.Json({ displayName: 'Checkout', description: 'Bókun checkout payload.', required: true }),
  },
  async run(context) {
    const { checkout } = context.propsValue as { checkout: unknown }
    return bokunRequest(context.auth as unknown as BokunAuth, '/booking.json/checkout', 'POST', checkout)
  },
})

const reserveActivityBooking = createAction({
  name: 'reserve_activity_booking',
  displayName: 'Reserve Activity Booking',
  description: 'Reserve an activity booking.',
  requireAuth: true,
  props: {
    booking: Property.Json({ displayName: 'Booking', description: 'Bókun reservation payload.', required: true }),
  },
  async run(context) {
    const { booking } = context.propsValue as { booking: unknown }
    return bokunRequest(context.auth as unknown as BokunAuth, '/booking.json/activity/reserve', 'POST', booking)
  },
})

const confirmActivityBooking = createAction({
  name: 'confirm_activity_booking',
  displayName: 'Confirm Activity Booking',
  description: 'Confirm a reserved activity booking.',
  requireAuth: true,
  props: {
    confirmation: Property.Json({ displayName: 'Confirmation', description: 'Bókun confirmation payload.', required: true }),
  },
  async run(context) {
    const { confirmation } = context.propsValue as { confirmation: unknown }
    return bokunRequest(context.auth as unknown as BokunAuth, '/booking.json/activity/confirm', 'POST', confirmation)
  },
})

const getBooking = createAction({
  name: 'get_booking',
  displayName: 'Get Booking',
  description: 'Get a Bókun booking by ID.',
  requireAuth: true,
  props: {
    bookingId: Property.ShortText({ displayName: 'Booking ID', required: true }),
  },
  async run(context) {
    const { bookingId } = context.propsValue as { bookingId: string }
    return bokunRequest(context.auth as unknown as BokunAuth, `/booking.json/${encodeURIComponent(bookingId)}`)
  },
})

const cancelBooking = createAction({
  name: 'cancel_booking',
  displayName: 'Cancel Booking',
  description: 'Cancel a Bókun booking.',
  requireAuth: true,
  props: {
    bookingId: Property.ShortText({ displayName: 'Booking ID', required: true }),
    cancellation: Property.Json({ displayName: 'Cancellation', description: 'Optional cancellation payload.', required: false }),
  },
  async run(context) {
    const { bookingId, cancellation } = context.propsValue as { bookingId: string; cancellation?: unknown }
    return bokunRequest(context.auth as unknown as BokunAuth, `/booking.json/${encodeURIComponent(bookingId)}/cancel`, 'POST', cancellation ?? {})
  },
})

const setActivityBookingCustomerStatus = createAction({
  name: 'set_activity_booking_customer_status',
  displayName: 'Set Activity Booking Customer Status',
  description: 'Set the customer status on an activity booking.',
  requireAuth: true,
  props: {
    bookingId: Property.ShortText({ displayName: 'Booking ID', required: true }),
    status: Property.ShortText({ displayName: 'Status', required: true }),
  },
  async run(context) {
    const { bookingId, status } = context.propsValue as { bookingId: string; status: string }
    return bokunRequest(context.auth as unknown as BokunAuth, `/booking.json/activity/${encodeURIComponent(bookingId)}/customer-status/${encodeURIComponent(status)}`, 'POST', {})
  },
})

function manualTrigger(name: string, displayName: string, sampleData: unknown) {
  return createTrigger({
    name,
    displayName,
    description: 'Receives a Bókun webhook payload after the webhook URL is configured in Bókun.',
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

export const bokun = createPiece({
  displayName: 'Bókun',
  description: 'Activity, availability, cart, checkout, booking, and webhook operations for Bókun.',
  auth: PieceAuth.CustomAuth({
    required: true,
    props: {
      accessKey: PieceAuth.SecretText({ displayName: 'Access Key', required: true }),
      secretKey: PieceAuth.SecretText({ displayName: 'Secret Key', required: true }),
      environment: Property.StaticDropdown({
        displayName: 'Environment',
        required: true,
        defaultValue: 'production',
        options: {
          options: [
            { label: 'Production', value: 'production' },
            { label: 'Test', value: 'test' },
          ],
        },
      }),
    },
  }),
  minimumSupportedRelease: '0.30.0',
  logoUrl: 'https://www.bokun.io/favicon.ico',
  categories: [PieceCategory.COMMERCE],
  authors: ['weavz'],
  actions: [
    searchActivities,
    getActivity,
    getActivityAvailabilities,
    addActivityToCart,
    getCart,
    submitCheckout,
    reserveActivityBooking,
    confirmActivityBooking,
    getBooking,
    cancelBooking,
    setActivityBookingCustomerStatus,
  ],
  triggers: [
    manualTrigger('booking_confirmed', 'Booking Confirmed', { bookingId: '123456', status: 'CONFIRMED' }),
    manualTrigger('booking_canceled', 'Booking Canceled', { bookingId: '123456', status: 'CANCELLED' }),
    manualTrigger('booking_updated', 'Booking Updated', { bookingId: '123456', status: 'UPDATED' }),
  ],
})
