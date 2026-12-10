import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://tidycal.com/api'

async function tidycalRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
      'Accept': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`TidyCal API error (${response.status}): ${error}`)
  }
  return response.json()
}

const listBookingsAction = createAction({
  name: 'list_bookings',
  displayName: 'List Bookings',
  description: 'List all bookings for the authenticated user',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    upcoming: Property.StaticDropdown({
      displayName: 'Filter',
      required: false,
      options: {
        options: [
          { label: 'All', value: '' },
          { label: 'Upcoming', value: 'upcoming' },
          { label: 'Past', value: 'past' },
        ],
      },
    }),
  },
  async run(context) {
    const { page, upcoming } = context.propsValue as unknown as { page?: number; upcoming?: string }
    const params = new URLSearchParams()
    if (page) params.set('page', String(page))
    if (upcoming) params.set('filter', upcoming)
    return tidycalRequest(context.auth as unknown as string, `/bookings?${params}`)
  },
})

const getBookingAction = createAction({
  name: 'get_booking',
  displayName: 'Get Booking',
  description: 'Get details of a specific booking by ID',
  requireAuth: true,
  props: {
    bookingId: Property.ShortText({ displayName: 'Booking ID', required: true }),
  },
  async run(context) {
    const { bookingId } = context.propsValue as unknown as { bookingId: string }
    return tidycalRequest(context.auth as unknown as string, `/bookings/${bookingId}`)
  },
})

const listBookingTypesAction = createAction({
  name: 'list_booking_types',
  displayName: 'List Booking Types',
  description: 'List all booking types for the authenticated user',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const { page } = context.propsValue as unknown as { page?: number }
    const params = new URLSearchParams()
    if (page) params.set('page', String(page))
    return tidycalRequest(context.auth as unknown as string, `/booking-types?${params}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the TidyCal API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      options: {
        options: [
          { label: 'GET', value: 'GET' },
          { label: 'POST', value: 'POST' },
          { label: 'PUT', value: 'PUT' },
          { label: 'PATCH', value: 'PATCH' },
          { label: 'DELETE', value: 'DELETE' },
        ],
      },
    }),
    path: Property.ShortText({ displayName: 'Path', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return tidycalRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

const newBookingTrigger = createTrigger({
  name: 'new_booking',
  displayName: 'New Booking',
  description: 'Triggers when a new booking is created',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: {
    id: 123,
    booking_type_id: 456,
    starts_at: '2024-06-01T10:00:00Z',
    ends_at: '2024-06-01T10:30:00Z',
    contact: { name: 'John Doe', email: 'john@example.com', timezone: 'America/New_York' },
    status: 'confirmed',
    created_at: '2024-05-28T12:00:00Z',
  },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(_context) { /* no cleanup needed */ },
  async run(context) {
    const lastPoll = (await context.store.get('lastPoll')) as string | null
    const params = new URLSearchParams()
    if (lastPoll) params.set('filter', 'upcoming')
    const data = await tidycalRequest(context.auth as unknown as string, `/bookings?${params}`) as { data?: unknown[]; bookings?: unknown[] } | unknown[]
    await context.store.put('lastPoll', new Date().toISOString())

    let bookings: unknown[] = []
    if (Array.isArray(data)) {
      bookings = data
    } else if (Array.isArray((data as { data?: unknown[] }).data)) {
      bookings = (data as { data: unknown[] }).data
    } else if (Array.isArray((data as { bookings?: unknown[] }).bookings)) {
      bookings = (data as { bookings: unknown[] }).bookings
    }

    if (!lastPoll) return bookings

    return bookings.filter((b) => {
      const booking = b as { created_at?: string }
      return booking.created_at && booking.created_at > lastPoll
    })
  },
})

export const tidycal = createPiece({
  displayName: 'TidyCal',
  description: 'Simple scheduling and booking platform for appointments and meetings',
  logoUrl: 'https://weavz.io/integrations/tidycal.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your TidyCal Personal Access Token. Generate one at https://tidycal.com/integrations/oauth',
    required: true,
  }),
  actions: [listBookingsAction, getBookingAction, listBookingTypesAction, customApiCallAction],
  triggers: [newBookingTrigger],
})
