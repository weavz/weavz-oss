import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

// ============================================================================
// Cloudbeds — Hospitality management platform for hotels and properties
// ============================================================================

const BASE_URL = 'https://hotels.cloudbeds.com/api/v1.2'

async function cloudbedsRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data: any = await response.json()
  if (!response.ok) throw new Error(`Cloudbeds API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const listReservationsAction = createAction({
  name: 'list_reservations',
  displayName: 'List Reservations',
  description: 'List reservations for a property',
  requireAuth: true,
  props: {
    propertyID: Property.ShortText({ displayName: 'Property ID', description: 'The property ID', required: true }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      description: 'Filter by reservation status',
      required: false,
      options: {
        options: [
          { label: 'Confirmed', value: 'confirmed' },
          { label: 'Checked In', value: 'checked_in' },
          { label: 'Checked Out', value: 'checked_out' },
          { label: 'Cancelled', value: 'cancelled' },
        ],
      },
    }),
    dateFrom: Property.ShortText({ displayName: 'Date From', description: 'Start date (YYYY-MM-DD)', required: false }),
    dateTo: Property.ShortText({ displayName: 'Date To', description: 'End date (YYYY-MM-DD)', required: false }),
  },
  async run(context) {
    const { propertyID, status, dateFrom, dateTo } = context.propsValue as any
    const token = (context.auth as any).access_token
    const params = new URLSearchParams({ propertyID })
    if (status) params.set('status', status)
    if (dateFrom) params.set('dateFrom', dateFrom)
    if (dateTo) params.set('dateTo', dateTo)
    return cloudbedsRequest(token, `/getReservations?${params}`)
  },
})

const getReservationAction = createAction({
  name: 'get_reservation',
  displayName: 'Get Reservation',
  description: 'Get reservation details by ID',
  requireAuth: true,
  props: {
    reservationID: Property.ShortText({ displayName: 'Reservation ID', description: 'The reservation ID', required: true }),
  },
  async run(context) {
    const { reservationID } = context.propsValue as any
    const token = (context.auth as any).access_token
    return cloudbedsRequest(token, `/getReservation?reservationID=${reservationID}`)
  },
})

const listRoomsAction = createAction({
  name: 'list_rooms',
  displayName: 'List Rooms',
  description: 'List rooms for a property',
  requireAuth: true,
  props: {
    propertyID: Property.ShortText({ displayName: 'Property ID', description: 'The property ID', required: true }),
  },
  async run(context) {
    const { propertyID } = context.propsValue as any
    const token = (context.auth as any).access_token
    return cloudbedsRequest(token, `/getRooms?propertyID=${propertyID}`)
  },
})

const getGuestAction = createAction({
  name: 'get_guest',
  displayName: 'Get Guest',
  description: 'Get guest details by ID',
  requireAuth: true,
  props: {
    guestID: Property.ShortText({ displayName: 'Guest ID', description: 'The guest ID', required: true }),
  },
  async run(context) {
    const { guestID } = context.propsValue as any
    const token = (context.auth as any).access_token
    return cloudbedsRequest(token, `/getGuest?guestID=${guestID}`)
  },
})

const getRateAction = createAction({
  name: 'get_rate',
  displayName: 'Get Rates',
  description: 'Get rates for a room type in a property',
  requireAuth: true,
  props: {
    propertyID: Property.ShortText({ displayName: 'Property ID', description: 'The property ID', required: true }),
    roomTypeID: Property.ShortText({ displayName: 'Room Type ID', description: 'The room type ID', required: true }),
  },
  async run(context) {
    const { propertyID, roomTypeID } = context.propsValue as any
    const token = (context.auth as any).access_token
    const params = new URLSearchParams({ propertyID, roomTypeID })
    return cloudbedsRequest(token, `/getRates?${params}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Cloudbeds API',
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
    const token = (context.auth as any).access_token
    return cloudbedsRequest(token, path, method, body ?? undefined)
  },
})

// --- Triggers ---

const newReservationTrigger = createTrigger({
  name: 'new_reservation',
  displayName: 'New Reservation',
  description: 'Triggers when a new reservation is created',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: { reservationID: '12345', propertyID: '678', status: 'confirmed' },
  async onEnable(context) {
    const token = (context.auth as any).access_token
    const res = await cloudbedsRequest(token, '/postWebhook', 'POST', {
      url: context.webhookUrl,
      events: ['reservation/created'],
    })
    await context.store.put('webhookId', res.id || res.data?.id)
  },
  async onDisable(context) {
    const token = (context.auth as any).access_token
    const id = await context.store.get('webhookId')
    if (id) await cloudbedsRequest(token, `/deleteWebhook?webhookID=${id}`, 'DELETE')
  },
  async run(context) {
    return [context.payload.body]
  },
})

const checkInTrigger = createTrigger({
  name: 'check_in',
  displayName: 'Check In',
  description: 'Triggers when a guest checks in',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: { reservationID: '12345', propertyID: '678', status: 'checked_in' },
  async onEnable(context) {
    const token = (context.auth as any).access_token
    const res = await cloudbedsRequest(token, '/postWebhook', 'POST', {
      url: context.webhookUrl,
      events: ['reservation/checked_in'],
    })
    await context.store.put('webhookId', res.id || res.data?.id)
  },
  async onDisable(context) {
    const token = (context.auth as any).access_token
    const id = await context.store.get('webhookId')
    if (id) await cloudbedsRequest(token, `/deleteWebhook?webhookID=${id}`, 'DELETE')
  },
  async run(context) {
    return [context.payload.body]
  },
})

// --- Piece Definition ---

export const cloudbeds = createPiece({
  displayName: 'Cloudbeds',
  description: 'Hospitality management platform for hotels and properties',
  auth: PieceAuth.OAuth2({
    displayName: 'Authentication',
    required: true,
    authUrl: 'https://hotels.cloudbeds.com/api/v1.2/oauth',
    tokenUrl: 'https://hotels.cloudbeds.com/api/v1.2/access_token',
    scope: [],
  }),
  minimumSupportedRelease: '0.0.1',
  logoUrl: '',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  actions: [listReservationsAction, getReservationAction, listRoomsAction, getGuestAction, getRateAction, customApiCallAction],
  triggers: [newReservationTrigger, checkInTrigger],
})
