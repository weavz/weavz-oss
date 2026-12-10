import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://beds24.com/api/v2'

type Beds24Auth = string

async function beds24Request(auth: Beds24Auth, path: string, method = 'GET', body?: unknown) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      token: auth,
      'Content-Type': 'application/json',
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok) throw new Error(`Beds24 API error (${response.status}): ${JSON.stringify(data)}`)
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

const listProperties = createAction({
  name: 'list_properties',
  displayName: 'List Properties',
  description: 'List Beds24 properties visible to the authenticated account.',
  requireAuth: true,
  props: {
    id: Property.ShortText({ displayName: 'Property ID', required: false }),
  },
  async run(context) {
    const { id } = context.propsValue as { id?: string }
    return beds24Request(context.auth as unknown as Beds24Auth, `/properties${query({ id })}`)
  },
})

const upsertProperties = createAction({
  name: 'create_or_update_properties',
  displayName: 'Create or Update Properties',
  description: 'Create or update properties using the Beds24 properties request body.',
  requireAuth: true,
  props: {
    properties: Property.Json({ displayName: 'Properties', description: 'Beds24 properties payload.', required: true }),
  },
  async run(context) {
    const { properties } = context.propsValue as { properties: unknown }
    return beds24Request(context.auth as unknown as Beds24Auth, '/properties', 'POST', properties)
  },
})

const deleteProperties = createAction({
  name: 'delete_properties',
  displayName: 'Delete Properties',
  description: 'Delete Beds24 properties using the provider delete payload.',
  requireAuth: true,
  props: {
    properties: Property.Json({ displayName: 'Properties', description: 'Beds24 property delete payload.', required: true }),
  },
  async run(context) {
    const { properties } = context.propsValue as { properties: unknown }
    return beds24Request(context.auth as unknown as Beds24Auth, '/properties', 'DELETE', properties)
  },
})

const listBookings = createAction({
  name: 'list_bookings',
  displayName: 'List Bookings',
  description: 'List bookings with optional date, property, and room filters.',
  requireAuth: true,
  props: {
    propertyId: Property.ShortText({ displayName: 'Property ID', required: false }),
    roomId: Property.ShortText({ displayName: 'Room ID', required: false }),
    arrivalFrom: Property.ShortText({ displayName: 'Arrival From', description: 'YYYY-MM-DD.', required: false }),
    arrivalTo: Property.ShortText({ displayName: 'Arrival To', description: 'YYYY-MM-DD.', required: false }),
    modifiedSince: Property.ShortText({ displayName: 'Modified Since', description: 'ISO timestamp supported by Beds24.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, string | undefined>
    return beds24Request(context.auth as unknown as Beds24Auth, `/bookings${query(props)}`)
  },
})

const upsertBookings = createAction({
  name: 'create_or_update_bookings',
  displayName: 'Create or Update Bookings',
  description: 'Create or update bookings using the Beds24 bookings request body.',
  requireAuth: true,
  props: {
    bookings: Property.Json({ displayName: 'Bookings', description: 'Beds24 bookings payload.', required: true }),
  },
  async run(context) {
    const { bookings } = context.propsValue as { bookings: unknown }
    return beds24Request(context.auth as unknown as Beds24Auth, '/bookings', 'POST', bookings)
  },
})

const deleteBookings = createAction({
  name: 'delete_bookings',
  displayName: 'Delete Bookings',
  description: 'Delete bookings using the Beds24 booking delete payload.',
  requireAuth: true,
  props: {
    bookings: Property.Json({ displayName: 'Bookings', description: 'Beds24 booking delete payload.', required: true }),
  },
  async run(context) {
    const { bookings } = context.propsValue as { bookings: unknown }
    return beds24Request(context.auth as unknown as Beds24Auth, '/bookings', 'DELETE', bookings)
  },
})

const listMessages = createAction({
  name: 'list_booking_messages',
  displayName: 'List Booking Messages',
  description: 'List Beds24 guest messages for bookings.',
  requireAuth: true,
  props: {
    bookingId: Property.ShortText({ displayName: 'Booking ID', required: false }),
    modifiedSince: Property.ShortText({ displayName: 'Modified Since', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, string | undefined>
    return beds24Request(context.auth as unknown as Beds24Auth, `/bookings/messages${query(props)}`)
  },
})

const sendMessage = createAction({
  name: 'send_booking_message',
  displayName: 'Send Booking Message',
  description: 'Send a booking message using the Beds24 message payload.',
  requireAuth: true,
  props: {
    message: Property.Json({ displayName: 'Message', description: 'Beds24 booking message payload.', required: true }),
  },
  async run(context) {
    const { message } = context.propsValue as { message: unknown }
    return beds24Request(context.auth as unknown as Beds24Auth, '/bookings/messages', 'POST', message)
  },
})

const listInvoices = createAction({
  name: 'list_booking_invoices',
  displayName: 'List Booking Invoices',
  description: 'List invoices for bookings.',
  requireAuth: true,
  props: {
    bookingId: Property.ShortText({ displayName: 'Booking ID', required: false }),
  },
  async run(context) {
    const { bookingId } = context.propsValue as { bookingId?: string }
    return beds24Request(context.auth as unknown as Beds24Auth, `/bookings/invoices${query({ bookingId })}`)
  },
})

const createStripeCheckout = createAction({
  name: 'create_stripe_checkout',
  displayName: 'Create Stripe Checkout',
  description: 'Create a Stripe checkout session for a Beds24 booking.',
  requireAuth: true,
  props: {
    checkout: Property.Json({ displayName: 'Checkout', description: 'Beds24 Stripe checkout payload.', required: true }),
  },
  async run(context) {
    const { checkout } = context.propsValue as { checkout: unknown }
    return beds24Request(context.auth as unknown as Beds24Auth, '/bookings/stripeCheckout', 'POST', checkout)
  },
})

function manualTrigger(name: string, displayName: string, sampleData: unknown) {
  return createTrigger({
    name,
    displayName,
    description: 'Receives a Beds24 webhook payload after the webhook URL is configured in Beds24.',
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

export const beds24 = createPiece({
  displayName: 'Beds24',
  description: 'Property management, booking, messaging, and payment operations for Beds24.',
  auth: PieceAuth.SecretText({
    displayName: 'Beds24 API Token',
    description: 'Create a Beds24 API v2 token and paste it here.',
    required: true,
  }),
  minimumSupportedRelease: '0.30.0',
  logoUrl: 'https://www.beds24.com/favicon.ico',
  categories: [PieceCategory.COMMERCE],
  authors: ['weavz'],
  actions: [
    listProperties,
    upsertProperties,
    deleteProperties,
    listBookings,
    upsertBookings,
    deleteBookings,
    listMessages,
    sendMessage,
    listInvoices,
    createStripeCheckout,
  ],
  triggers: [
    manualTrigger('booking_created_or_updated', 'Booking Created or Updated', { bookingId: '123456', status: 'confirmed' }),
    manualTrigger('booking_canceled', 'Booking Canceled', { bookingId: '123456', status: 'cancelled' }),
  ],
})
