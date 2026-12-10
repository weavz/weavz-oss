import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type CheckfrontAuth = {
  accountSlug: string
  domain: 'checkfront.com' | 'bookingplatform.app'
  apiKey: string
  apiSecret: string
}

function baseUrl(auth: CheckfrontAuth) {
  const slug = auth.accountSlug.trim().toLowerCase()
  if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(slug)) {
    throw new Error('Checkfront account slug must contain only lowercase letters, numbers, and hyphens.')
  }
  return `https://${slug}.${auth.domain}/api/3.0`
}

function authHeader(auth: CheckfrontAuth) {
  return `Basic ${btoa(`${auth.apiKey}:${auth.apiSecret}`)}`
}

async function checkfrontRequest(auth: CheckfrontAuth, path: string, method = 'GET', body?: unknown) {
  const response = await fetch(`${baseUrl(auth)}${path}`, {
    method,
    headers: {
      Authorization: authHeader(auth),
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok) throw new Error(`Checkfront API error (${response.status}): ${JSON.stringify(data)}`)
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

const getAccount = createAction({
  name: 'get_account',
  displayName: 'Get Account',
  description: 'Get Checkfront account information.',
  requireAuth: true,
  props: {},
  async run(context) {
    return checkfrontRequest(context.auth as unknown as CheckfrontAuth, '/')
  },
})

const listItems = createAction({
  name: 'list_items',
  displayName: 'List Items',
  description: 'List bookable items.',
  requireAuth: true,
  props: {
    categoryId: Property.ShortText({ displayName: 'Category ID', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
  },
  async run(context) {
    const { categoryId, status } = context.propsValue as { categoryId?: string; status?: string }
    return checkfrontRequest(context.auth as unknown as CheckfrontAuth, `/item${query({ category_id: categoryId, status })}`)
  },
})

const getItem = createAction({
  name: 'get_item',
  displayName: 'Get Item',
  description: 'Get a Checkfront item by ID.',
  requireAuth: true,
  props: {
    itemId: Property.ShortText({ displayName: 'Item ID', required: true }),
  },
  async run(context) {
    const { itemId } = context.propsValue as { itemId: string }
    return checkfrontRequest(context.auth as unknown as CheckfrontAuth, `/item/${encodeURIComponent(itemId)}`)
  },
})

const listCategories = createAction({
  name: 'list_categories',
  displayName: 'List Categories',
  description: 'List Checkfront categories.',
  requireAuth: true,
  props: {},
  async run(context) {
    return checkfrontRequest(context.auth as unknown as CheckfrontAuth, '/category')
  },
})

const listEvents = createAction({
  name: 'list_events',
  displayName: 'List Events',
  description: 'List inventory events and availability.',
  requireAuth: true,
  props: {
    startDate: Property.ShortText({ displayName: 'Start Date', description: 'YYYY-MM-DD.', required: false }),
    endDate: Property.ShortText({ displayName: 'End Date', description: 'YYYY-MM-DD.', required: false }),
    itemId: Property.ShortText({ displayName: 'Item ID', required: false }),
  },
  async run(context) {
    const { startDate, endDate, itemId } = context.propsValue as { startDate?: string; endDate?: string; itemId?: string }
    return checkfrontRequest(context.auth as unknown as CheckfrontAuth, `/event${query({ start_date: startDate, end_date: endDate, item_id: itemId })}`)
  },
})

const listBookings = createAction({
  name: 'list_bookings',
  displayName: 'List Bookings',
  description: 'List bookings.',
  requireAuth: true,
  props: {
    status: Property.ShortText({ displayName: 'Status', required: false }),
    startDate: Property.ShortText({ displayName: 'Start Date', required: false }),
    endDate: Property.ShortText({ displayName: 'End Date', required: false }),
  },
  async run(context) {
    const { status, startDate, endDate } = context.propsValue as { status?: string; startDate?: string; endDate?: string }
    return checkfrontRequest(context.auth as unknown as CheckfrontAuth, `/booking${query({ status, start_date: startDate, end_date: endDate })}`)
  },
})

const getBooking = createAction({
  name: 'get_booking',
  displayName: 'Get Booking',
  description: 'Get a booking by ID or code.',
  requireAuth: true,
  props: {
    bookingId: Property.ShortText({ displayName: 'Booking ID or Code', required: true }),
  },
  async run(context) {
    const { bookingId } = context.propsValue as { bookingId: string }
    return checkfrontRequest(context.auth as unknown as CheckfrontAuth, `/booking/${encodeURIComponent(bookingId)}`)
  },
})

const createBooking = createAction({
  name: 'create_booking',
  displayName: 'Create Booking',
  description: 'Create a booking using the Checkfront booking payload.',
  requireAuth: true,
  props: {
    booking: Property.Json({ displayName: 'Booking', description: 'Checkfront booking payload.', required: true }),
  },
  async run(context) {
    const { booking } = context.propsValue as { booking: unknown }
    return checkfrontRequest(context.auth as unknown as CheckfrontAuth, '/booking', 'POST', booking)
  },
})

const updateBookingStatus = createAction({
  name: 'update_booking_status',
  displayName: 'Update Booking Status',
  description: 'Update a booking status, such as pending, paid, cancelled, or void.',
  requireAuth: true,
  props: {
    bookingId: Property.ShortText({ displayName: 'Booking ID or Code', required: true }),
    statusId: Property.ShortText({ displayName: 'Status ID', required: true }),
    note: Property.LongText({ displayName: 'Note', required: false }),
  },
  async run(context) {
    const { bookingId, statusId, note } = context.propsValue as { bookingId: string; statusId: string; note?: string }
    return checkfrontRequest(context.auth as unknown as CheckfrontAuth, `/booking/${encodeURIComponent(bookingId)}/status`, 'POST', {
      status_id: statusId,
      ...(note ? { note } : {}),
    })
  },
})

const listCustomers = createAction({
  name: 'list_customers',
  displayName: 'List Customers',
  description: 'List Checkfront customers.',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email', required: false }),
  },
  async run(context) {
    const { email } = context.propsValue as { email?: string }
    return checkfrontRequest(context.auth as unknown as CheckfrontAuth, `/customer${query({ email })}`)
  },
})

function manualTrigger(name: string, displayName: string, sampleData: unknown) {
  return createTrigger({
    name,
    displayName,
    description: 'Receives a Checkfront notification webhook payload after the webhook URL is configured in Checkfront.',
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

export const checkfront = createPiece({
  displayName: 'Checkfront',
  description: 'Booking, item, inventory, customer, and notification operations for Checkfront.',
  auth: PieceAuth.CustomAuth({
    required: true,
    props: {
      accountSlug: Property.ShortText({ displayName: 'Account Slug', description: 'The subdomain before checkfront.com or bookingplatform.app.', required: true }),
      domain: Property.StaticDropdown({
        displayName: 'Domain',
        required: true,
        defaultValue: 'checkfront.com',
        options: {
          options: [
            { label: 'checkfront.com', value: 'checkfront.com' },
            { label: 'bookingplatform.app', value: 'bookingplatform.app' },
          ],
        },
      }),
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
      apiSecret: PieceAuth.SecretText({ displayName: 'API Secret', required: true }),
    },
  }),
  minimumSupportedRelease: '0.30.0',
  logoUrl: 'https://www.checkfront.com/favicon.ico',
  categories: [PieceCategory.COMMERCE],
  authors: ['weavz'],
  actions: [getAccount, listItems, getItem, listCategories, listEvents, listBookings, getBooking, createBooking, updateBookingStatus, listCustomers],
  triggers: [
    manualTrigger('booking_modified', 'Booking Modified', { booking_id: 'ABC123', status: 'PAID' }),
    manualTrigger('item_updated', 'Item Updated', { item_id: '42' }),
    manualTrigger('payment_or_refund', 'Payment or Refund', { booking_id: 'ABC123', transaction_id: 'txn_123' }),
  ],
})
