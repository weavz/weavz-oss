import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

// ============================================================================
// OpenTable — Restaurant reservation and management platform
// ============================================================================

const BASE_URL = 'https://platform.opentable.com/sync/v2'

async function opentableRequest(apiKey: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json() as any
  if (!response.ok) throw new Error(`OpenTable API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const listReservationsAction = createAction({
  name: 'list_reservations',
  displayName: 'List Reservations',
  description: 'List reservations for a restaurant',
  requireAuth: true,
  props: {
    restaurantId: Property.ShortText({ displayName: 'Restaurant ID', description: 'The restaurant ID', required: true }),
    startDate: Property.ShortText({ displayName: 'Start Date', description: 'Start date (YYYY-MM-DD)', required: false }),
    endDate: Property.ShortText({ displayName: 'End Date', description: 'End date (YYYY-MM-DD)', required: false }),
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum number of results', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const { restaurantId, startDate, endDate, limit } = context.propsValue as any
    const token = context.auth as unknown as string
    const params = new URLSearchParams({ restaurantId })
    if (startDate) params.set('startDate', startDate)
    if (endDate) params.set('endDate', endDate)
    if (limit) params.set('limit', String(limit))
    return opentableRequest(token, `/reservations?${params}`)
  },
})

const getAvailabilityAction = createAction({
  name: 'get_availability',
  displayName: 'Get Availability',
  description: 'Check availability for a restaurant',
  requireAuth: true,
  props: {
    restaurantId: Property.ShortText({ displayName: 'Restaurant ID', description: 'The restaurant ID', required: true }),
    date: Property.ShortText({ displayName: 'Date', description: 'Date to check (YYYY-MM-DD)', required: true }),
    partySize: Property.Number({ displayName: 'Party Size', description: 'Number of guests', required: true }),
    time: Property.ShortText({ displayName: 'Time', description: 'Time to check (HH:mm)', required: false }),
  },
  async run(context) {
    const { restaurantId, date, partySize, time } = context.propsValue as any
    const token = context.auth as unknown as string
    const params = new URLSearchParams({ restaurantId, date, partySize: String(partySize) })
    if (time) params.set('time', time)
    return opentableRequest(token, `/availability?${params}`)
  },
})

const listRestaurantsAction = createAction({
  name: 'list_restaurants',
  displayName: 'List Restaurants',
  description: 'List all restaurants in your account',
  requireAuth: true,
  props: {},
  async run(context) {
    const token = context.auth as unknown as string
    return opentableRequest(token, '/restaurants')
  },
})

const getGuestAction = createAction({
  name: 'get_guest',
  displayName: 'Get Guest',
  description: 'Get guest details by ID',
  requireAuth: true,
  props: {
    guestId: Property.ShortText({ displayName: 'Guest ID', required: true }),
  },
  async run(context) {
    const { guestId } = context.propsValue as any
    const token = context.auth as unknown as string
    return opentableRequest(token, `/guests/${guestId}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the OpenTable API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as any
    const token = context.auth as unknown as string
    return opentableRequest(token, path, method, body ?? undefined)
  },
})

// --- Triggers ---

const newReservationTrigger = createTrigger({
  name: 'new_reservation',
  displayName: 'New Reservation',
  description: 'Triggers when a new reservation is created',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    restaurantId: Property.ShortText({ displayName: 'Restaurant ID', description: 'The restaurant ID to monitor', required: true }),
  },
  sampleData: { id: 'res-123', restaurantId: 'rst-456', partySize: 4, status: 'confirmed' },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {},
  async run(context) {
    const token = context.auth as unknown as string
    const { restaurantId } = context.propsValue as any
    const lastPoll = (await context.store.get('lastPoll')) as string | null
    const params = new URLSearchParams({ restaurantId, sort: 'created_desc' })
    if (lastPoll) params.set('startDate', lastPoll)
    const result = await opentableRequest(token, `/reservations?${params}`)
    await context.store.put('lastPoll', new Date().toISOString())
    return Array.isArray(result) ? result : result.data || result.reservations || []
  },
})

const reservationCancelledTrigger = createTrigger({
  name: 'reservation_cancelled',
  displayName: 'Reservation Cancelled',
  description: 'Triggers when a reservation is cancelled',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    restaurantId: Property.ShortText({ displayName: 'Restaurant ID', description: 'The restaurant ID to monitor', required: true }),
  },
  sampleData: { id: 'res-123', restaurantId: 'rst-456', status: 'cancelled' },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {},
  async run(context) {
    const token = context.auth as unknown as string
    const { restaurantId } = context.propsValue as any
    const lastPoll = (await context.store.get('lastPoll')) as string | null
    const params = new URLSearchParams({ restaurantId, status: 'cancelled' })
    if (lastPoll) params.set('startDate', lastPoll)
    const result = await opentableRequest(token, `/reservations?${params}`)
    await context.store.put('lastPoll', new Date().toISOString())
    return Array.isArray(result) ? result : result.data || result.reservations || []
  },
})

// --- Piece Definition ---

export const opentable = createPiece({
  displayName: 'OpenTable',
  description: 'Restaurant reservation and management platform',
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your OpenTable API key',
    required: true,
  }),
  minimumSupportedRelease: '0.0.1',
  logoUrl: '',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  actions: [listReservationsAction, getAvailabilityAction, listRestaurantsAction, getGuestAction, customApiCallAction],
  triggers: [newReservationTrigger, reservationCancelledTrigger],
})
