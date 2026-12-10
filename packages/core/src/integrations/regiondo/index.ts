import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type RegiondoAuth = {
  publicKey: string
  secretKey: string
  environment?: 'production' | 'sandbox'
}

function baseUrl(auth: RegiondoAuth) {
  return auth.environment === 'production' ? 'https://api.regiondo.com' : 'https://sandbox-api.regiondo.com'
}

function query(params: Record<string, string | number | boolean | undefined>) {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') search.set(key, String(value))
  }
  const text = search.toString()
  return text ? `?${text}` : ''
}

function bytesToHex(bytes: Uint8Array) {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

async function signature(secretKey: string, time: string, method: string, pathWithQuery: string, bodyText: string) {
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', encoder.encode(secretKey), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const signed = await crypto.subtle.sign('HMAC', key, encoder.encode(`${time}${method.toUpperCase()}${pathWithQuery}${bodyText}`))
  return bytesToHex(new Uint8Array(signed))
}

async function regiondoRequest(auth: RegiondoAuth, pathWithQuery: string, method = 'GET', body?: unknown) {
  const bodyText = body !== undefined && method !== 'GET' ? JSON.stringify(body) : ''
  const time = String(Math.floor(Date.now() / 1000))
  const hash = await signature(auth.secretKey, time, method, pathWithQuery, bodyText)
  const response = await fetch(`${baseUrl(auth)}${pathWithQuery}`, {
    method,
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-API-ID': auth.publicKey,
      'X-API-TIME': time,
      'X-API-HASH': hash,
    },
    ...(bodyText ? { body: bodyText } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok) throw new Error(`Regiondo API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

function requireConfirmation(value: unknown, label: string) {
  if (value !== true) throw new Error(`${label} requires explicit confirmation.`)
}

const listProducts = createAction({
  name: 'list_products',
  displayName: 'List Products',
  description: 'List Regiondo catalog products/offers.',
  requireAuth: true,
  props: {
    categoryId: Property.ShortText({ displayName: 'Category ID', required: false }),
    locale: Property.ShortText({ displayName: 'Store Locale', required: false }),
  },
  async run(context) {
    const { categoryId, locale } = context.propsValue as { categoryId?: string; locale?: string }
    return regiondoRequest(context.auth as unknown as RegiondoAuth, `/product/catalog${query({ category_id: categoryId, store_locale: locale })}`)
  },
})

const getProduct = createAction({
  name: 'get_product',
  displayName: 'Get Product',
  description: 'Get a Regiondo product/offer by product ID.',
  requireAuth: true,
  props: { productId: Property.ShortText({ displayName: 'Product ID', required: true }) },
  async run(context) {
    const { productId } = context.propsValue as { productId: string }
    return regiondoRequest(context.auth as unknown as RegiondoAuth, `/product/${encodeURIComponent(productId)}`)
  },
})

const getAvailability = createAction({
  name: 'get_availability',
  displayName: 'Get Availability',
  description: 'Get Regiondo availability for a product and date range.',
  requireAuth: true,
  props: {
    productId: Property.ShortText({ displayName: 'Product ID', required: true }),
    dateFrom: Property.ShortText({ displayName: 'Date From', required: true }),
    dateTo: Property.ShortText({ displayName: 'Date To', required: true }),
  },
  async run(context) {
    const { productId, dateFrom, dateTo } = context.propsValue as { productId: string; dateFrom: string; dateTo: string }
    return regiondoRequest(context.auth as unknown as RegiondoAuth, `/availability${query({ product_id: productId, date_from: dateFrom, date_to: dateTo })}`)
  },
})

const reserveCheckout = createAction({
  name: 'reserve_checkout',
  displayName: 'Reserve Checkout',
  description: 'Create or update a Regiondo checkout reservation with a reservation payload.',
  requireAuth: true,
  props: {
    reservation: Property.Json({ displayName: 'Reservation Payload', required: true }),
    confirmReserve: Property.Checkbox({ displayName: 'Confirm Reserve', required: true, defaultValue: false }),
  },
  async run(context) {
    const { reservation, confirmReserve } = context.propsValue as { reservation: unknown; confirmReserve: boolean }
    requireConfirmation(confirmReserve, 'Creating a Regiondo reservation')
    return regiondoRequest(context.auth as unknown as RegiondoAuth, '/checkout/reservation', 'POST', reservation)
  },
})

const purchaseCheckout = createAction({
  name: 'purchase_checkout',
  displayName: 'Purchase Checkout',
  description: 'Place a Regiondo booking/purchase and generate ticket codes.',
  requireAuth: true,
  props: {
    purchase: Property.Json({ displayName: 'Purchase Payload', required: true }),
    syncTicketsProcessing: Property.Checkbox({ displayName: 'Sync Tickets Processing', required: false, defaultValue: false }),
    sendTicketsToCustomer: Property.Checkbox({ displayName: 'Send Tickets to Customer', required: false, defaultValue: true }),
    confirmPurchase: Property.Checkbox({ displayName: 'Confirm Purchase', required: true, defaultValue: false }),
  },
  async run(context) {
    const { purchase, syncTicketsProcessing, sendTicketsToCustomer, confirmPurchase } = context.propsValue as { purchase: unknown; syncTicketsProcessing?: boolean; sendTicketsToCustomer?: boolean; confirmPurchase: boolean }
    requireConfirmation(confirmPurchase, 'Placing a Regiondo purchase')
    return regiondoRequest(context.auth as unknown as RegiondoAuth, `/checkout/purchase${query({ sync_tickets_processing: syncTicketsProcessing, send_tickets_to_customer: sendTicketsToCustomer })}`, 'POST', purchase)
  },
})

const listBookings = createAction({
  name: 'list_bookings',
  displayName: 'List Bookings',
  description: 'List Regiondo operator bookings, including optional voucher/redeem booking types.',
  requireAuth: true,
  props: {
    dateFrom: Property.ShortText({ displayName: 'Date From', required: false }),
    dateTo: Property.ShortText({ displayName: 'Date To', required: false }),
    type: Property.ShortText({ displayName: 'Types', description: 'Comma-separated booking, voucher, redeem, offline_reservation.', required: false, defaultValue: 'booking' }),
  },
  async run(context) {
    const props = context.propsValue as { dateFrom?: string; dateTo?: string; type?: string }
    return regiondoRequest(context.auth as unknown as RegiondoAuth, `/operator/bookings${query({ date_from: props.dateFrom, date_to: props.dateTo, type: props.type })}`)
  },
})

const getBooking = createAction({
  name: 'get_booking',
  displayName: 'Get Booking',
  description: 'Get a Regiondo booking/order by order number.',
  requireAuth: true,
  props: { orderNumber: Property.ShortText({ displayName: 'Order Number', required: true }) },
  async run(context) {
    const { orderNumber } = context.propsValue as { orderNumber: string }
    return regiondoRequest(context.auth as unknown as RegiondoAuth, `/operator/bookings/${encodeURIComponent(orderNumber)}`)
  },
})

const cancelBooking = createAction({
  name: 'cancel_booking',
  displayName: 'Cancel Booking',
  description: 'Cancel a Regiondo booking/order using the documented cancellation payload.',
  requireAuth: true,
  props: {
    orderNumber: Property.ShortText({ displayName: 'Order Number', required: true }),
    cancellation: Property.Json({ displayName: 'Cancellation Payload', required: false }),
    confirmCancel: Property.Checkbox({ displayName: 'Confirm Cancel', required: true, defaultValue: false }),
  },
  async run(context) {
    const { orderNumber, cancellation, confirmCancel } = context.propsValue as { orderNumber: string; cancellation?: unknown; confirmCancel: boolean }
    requireConfirmation(confirmCancel, 'Canceling a Regiondo booking')
    return regiondoRequest(context.auth as unknown as RegiondoAuth, `/operator/bookings/${encodeURIComponent(orderNumber)}/cancel`, 'POST', cancellation ?? {})
  },
})

function manualTrigger(name: string, displayName: string, sampleData: unknown) {
  return createTrigger({
    name,
    displayName,
    description: 'Receives a Regiondo callback payload after the callback URL is configured in Regiondo Pro.',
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

export const regiondo = createPiece({
  displayName: 'Regiondo',
  description: 'Manage Regiondo catalog, availability, reservations, purchases, bookings, cancellations, and callbacks.',
  auth: PieceAuth.CustomAuth({
    required: true,
    props: {
      publicKey: PieceAuth.SecretText({ displayName: 'Public API Key', required: true }),
      secretKey: PieceAuth.SecretText({ displayName: 'Secret API Key', required: true }),
      environment: Property.StaticDropdown({
        displayName: 'Environment',
        required: true,
        defaultValue: 'sandbox',
        options: { options: [{ label: 'Sandbox', value: 'sandbox' }, { label: 'Production', value: 'production' }] },
      }),
    },
  }),
  minimumSupportedRelease: '0.30.0',
  logoUrl: 'https://www.regiondo.com/favicon.ico',
  categories: [PieceCategory.COMMERCE],
  authors: ['weavz'],
  actions: [listProducts, getProduct, getAvailability, reserveCheckout, purchaseCheckout, listBookings, getBooking, cancelBooking],
  triggers: [
    manualTrigger('booking_updated', 'Booking Updated', { updated_items_details: {}, full_purchase_data: {} }),
    manualTrigger('ticket_canceled', 'Ticket Canceled', { update_type: 'ticket_canceled', full_purchase_data: {} }),
  ],
})
