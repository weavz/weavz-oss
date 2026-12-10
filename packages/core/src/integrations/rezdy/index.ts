import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type RezdyAuth = {
  apiKey: string
  environment?: 'production' | 'staging'
}

function baseUrl(auth: RezdyAuth) {
  return auth.environment === 'staging' ? 'https://api.rezdy-staging.com/v1' : 'https://api.rezdy.com/v1'
}

async function rezdyRequest(auth: RezdyAuth, path: string, method = 'GET', body?: unknown) {
  const separator = path.includes('?') ? '&' : '?'
  const response = await fetch(`${baseUrl(auth)}${path}${separator}apiKey=${encodeURIComponent(auth.apiKey)}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok) throw new Error(`Rezdy API error (${response.status}): ${JSON.stringify(data)}`)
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

const searchMarketplaceProducts = createAction({
  name: 'search_marketplace_products',
  displayName: 'Search Marketplace Products',
  description: 'Search Rezdy marketplace products.',
  requireAuth: true,
  props: {
    search: Property.ShortText({ displayName: 'Search', required: false }),
    country: Property.ShortText({ displayName: 'Country', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, string | number | undefined>
    return rezdyRequest(context.auth as unknown as RezdyAuth, `/products/marketplace${query(props)}`)
  },
})

const getProduct = createAction({
  name: 'get_product',
  displayName: 'Get Product',
  description: 'Get a Rezdy product by product code.',
  requireAuth: true,
  props: {
    productCode: Property.ShortText({ displayName: 'Product Code', required: true }),
  },
  async run(context) {
    const { productCode } = context.propsValue as { productCode: string }
    return rezdyRequest(context.auth as unknown as RezdyAuth, `/products/${encodeURIComponent(productCode)}`)
  },
})

const getProductPickups = createAction({
  name: 'get_product_pickups',
  displayName: 'Get Product Pickups',
  description: 'Get pickup locations for a Rezdy product.',
  requireAuth: true,
  props: {
    productCode: Property.ShortText({ displayName: 'Product Code', required: true }),
  },
  async run(context) {
    const { productCode } = context.propsValue as { productCode: string }
    return rezdyRequest(context.auth as unknown as RezdyAuth, `/products/${encodeURIComponent(productCode)}/pickups`)
  },
})

const searchAvailability = createAction({
  name: 'search_availability',
  displayName: 'Search Availability',
  description: 'Search product availability.',
  requireAuth: true,
  props: {
    productCode: Property.ShortText({ displayName: 'Product Code', required: false }),
    startTimeLocal: Property.ShortText({ displayName: 'Start Time Local', required: false }),
    endTimeLocal: Property.ShortText({ displayName: 'End Time Local', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, string | number | undefined>
    return rezdyRequest(context.auth as unknown as RezdyAuth, `/availability${query(props)}`)
  },
})

const searchBookings = createAction({
  name: 'search_bookings',
  displayName: 'Search Bookings',
  description: 'Search Rezdy bookings and orders.',
  requireAuth: true,
  props: {
    orderNumber: Property.ShortText({ displayName: 'Order Number', required: false }),
    productCode: Property.ShortText({ displayName: 'Product Code', required: false }),
    dateFrom: Property.ShortText({ displayName: 'Date From', required: false }),
    dateTo: Property.ShortText({ displayName: 'Date To', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, string | number | undefined>
    return rezdyRequest(context.auth as unknown as RezdyAuth, `/bookings${query(props)}`)
  },
})

const getBooking = createAction({
  name: 'get_booking',
  displayName: 'Get Booking',
  description: 'Get a booking by order number.',
  requireAuth: true,
  props: {
    orderNumber: Property.ShortText({ displayName: 'Order Number', required: true }),
  },
  async run(context) {
    const { orderNumber } = context.propsValue as { orderNumber: string }
    return rezdyRequest(context.auth as unknown as RezdyAuth, `/bookings/${encodeURIComponent(orderNumber)}`)
  },
})

const quoteBooking = createAction({
  name: 'quote_booking',
  displayName: 'Quote Booking',
  description: 'Quote a booking before creation.',
  requireAuth: true,
  props: {
    booking: Property.Json({ displayName: 'Booking', description: 'Rezdy booking quote payload.', required: true }),
  },
  async run(context) {
    const { booking } = context.propsValue as { booking: unknown }
    return rezdyRequest(context.auth as unknown as RezdyAuth, '/bookings/quote', 'POST', booking)
  },
})

const createBooking = createAction({
  name: 'create_booking',
  displayName: 'Create Booking',
  description: 'Create a Rezdy booking.',
  requireAuth: true,
  props: {
    booking: Property.Json({ displayName: 'Booking', description: 'Rezdy booking creation payload.', required: true }),
  },
  async run(context) {
    const { booking } = context.propsValue as { booking: unknown }
    return rezdyRequest(context.auth as unknown as RezdyAuth, '/bookings', 'POST', booking)
  },
})

const updateBooking = createAction({
  name: 'update_booking',
  displayName: 'Update Booking',
  description: 'Update a Rezdy booking.',
  requireAuth: true,
  props: {
    orderNumber: Property.ShortText({ displayName: 'Order Number', required: true }),
    booking: Property.Json({ displayName: 'Booking Update', required: true }),
  },
  async run(context) {
    const { orderNumber, booking } = context.propsValue as { orderNumber: string; booking: unknown }
    return rezdyRequest(context.auth as unknown as RezdyAuth, `/bookings/${encodeURIComponent(orderNumber)}`, 'PUT', booking)
  },
})

const cancelBooking = createAction({
  name: 'cancel_booking',
  displayName: 'Cancel Booking',
  description: 'Cancel a Rezdy booking.',
  requireAuth: true,
  props: {
    orderNumber: Property.ShortText({ displayName: 'Order Number', required: true }),
    reason: Property.LongText({ displayName: 'Reason', required: false }),
  },
  async run(context) {
    const { orderNumber, reason } = context.propsValue as { orderNumber: string; reason?: string }
    return rezdyRequest(context.auth as unknown as RezdyAuth, `/bookings/${encodeURIComponent(orderNumber)}/cancel`, 'POST', reason ? { reason } : {})
  },
})

function manualTrigger(name: string, displayName: string, sampleData: unknown) {
  return createTrigger({
    name,
    displayName,
    description: 'Receives a Rezdy webhook payload after the webhook URL is configured in Rezdy.',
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

export const rezdy = createPiece({
  displayName: 'Rezdy',
  description: 'Tours, activities, availability, booking, and webhook operations for Rezdy.',
  auth: PieceAuth.CustomAuth({
    required: true,
    props: {
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
      environment: Property.StaticDropdown({
        displayName: 'Environment',
        required: true,
        defaultValue: 'production',
        options: {
          options: [
            { label: 'Production', value: 'production' },
            { label: 'Staging', value: 'staging' },
          ],
        },
      }),
    },
  }),
  minimumSupportedRelease: '0.30.0',
  logoUrl: 'https://www.rezdy.com/favicon.ico',
  categories: [PieceCategory.COMMERCE],
  authors: ['weavz'],
  actions: [searchMarketplaceProducts, getProduct, getProductPickups, searchAvailability, searchBookings, getBooking, quoteBooking, createBooking, updateBooking, cancelBooking],
  triggers: [
    manualTrigger('new_order', 'New Order', { orderNumber: 'R12345', status: 'CONFIRMED' }),
    manualTrigger('updated_order', 'Updated Order', { orderNumber: 'R12345', status: 'UPDATED' }),
    manualTrigger('canceled_order', 'Canceled Order', { orderNumber: 'R12345', status: 'CANCELLED' }),
  ],
})
