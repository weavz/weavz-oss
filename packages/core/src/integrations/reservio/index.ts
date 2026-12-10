import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.reservio.com/v2'

function withQuery(path: string, params: Record<string, string | number | boolean | undefined>): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') query.set(key, String(value))
  }
  const qs = query.toString()
  return qs ? `${path}?${qs}` : path
}

async function reservioRequest(auth: unknown, path: string, method = 'GET', body?: JsonObject): Promise<unknown> {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${secretTextValue(auth, 'Reservio bearer token')}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Reservio API error (${response.status}): ${text || response.statusText}`)
  return data
}

const businessIdProp = Property.ShortText({ displayName: 'Business ID', required: false })

function collectionAction(name: string, displayName: string, description: string, path: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      businessId: businessIdProp,
      page: Property.Number({ displayName: 'Page', required: false }),
      limit: Property.Number({ displayName: 'Limit', required: false }),
    },
    async run(context) {
      const props = context.propsValue as { businessId?: string; page?: number; limit?: number }
      return reservioRequest(context.auth, withQuery(path, { businessId: props.businessId, page: props.page, limit: props.limit }))
    },
  })
}

const listBusinessesAction = collectionAction('list_businesses', 'List Businesses', 'List Reservio businesses accessible by the token.', '/businesses')
const listServicesAction = collectionAction('list_services', 'List Services', 'List Reservio services for a business.', '/services')
const listResourcesAction = collectionAction('list_resources', 'List Resources', 'List Reservio resources such as staff or rooms.', '/resources')

const listAvailabilityAction = createAction({
  name: 'list_booking_slots',
  displayName: 'List Booking Slots',
  description: 'List available Reservio booking slots for a service, resource, and date range.',
  requireAuth: true,
  props: {
    businessId: businessIdProp,
    serviceId: Property.ShortText({ displayName: 'Service ID', required: true }),
    resourceId: Property.ShortText({ displayName: 'Resource ID', required: false }),
    from: Property.ShortText({ displayName: 'From Date', description: 'YYYY-MM-DD.', required: true }),
    to: Property.ShortText({ displayName: 'To Date', description: 'YYYY-MM-DD.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { businessId?: string; serviceId: string; resourceId?: string; from: string; to: string }
    return reservioRequest(context.auth, withQuery('/booking-slots', {
      businessId: props.businessId,
      serviceId: props.serviceId,
      resourceId: props.resourceId,
      from: props.from,
      to: props.to,
    }))
  },
})

const listBookingsAction = createAction({
  name: 'list_bookings',
  displayName: 'List Bookings',
  description: 'List Reservio bookings with narrow date and business filters.',
  requireAuth: true,
  props: {
    businessId: businessIdProp,
    from: Property.ShortText({ displayName: 'From Date', required: true }),
    to: Property.ShortText({ displayName: 'To Date', required: true }),
    resourceId: Property.ShortText({ displayName: 'Resource ID', required: false }),
    serviceId: Property.ShortText({ displayName: 'Service ID', required: false }),
    page: Property.Number({ displayName: 'Page', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const props = context.propsValue as { businessId?: string; from: string; to: string; resourceId?: string; serviceId?: string; page?: number; limit?: number }
    return reservioRequest(context.auth, withQuery('/bookings', props))
  },
})

const createBookingAction = createAction({
  name: 'create_booking',
  displayName: 'Create Booking',
  description: 'Create a Reservio booking using the provider booking payload.',
  requireAuth: true,
  props: {
    booking: Property.Json({ displayName: 'Booking Body', description: 'Reservio booking create payload from API v2 docs.', required: true }),
  },
  async run(context) {
    const { booking } = context.propsValue as { booking: JsonObject }
    return reservioRequest(context.auth, '/bookings', 'POST', booking)
  },
})

const cancelBookingAction = createAction({
  name: 'cancel_booking',
  displayName: 'Cancel Booking',
  description: 'Cancel or delete a Reservio booking by ID.',
  requireAuth: true,
  props: {
    bookingId: Property.ShortText({ displayName: 'Booking ID', required: true }),
  },
  async run(context) {
    const { bookingId } = context.propsValue as { bookingId: string }
    return reservioRequest(context.auth, `/bookings/${encodeURIComponent(bookingId)}`, 'DELETE')
  },
})

function extractItems(result: unknown): JsonObject[] {
  if (!result || typeof result !== 'object' || Array.isArray(result)) return Array.isArray(result) ? result as JsonObject[] : []
  for (const key of ['data', 'items', 'bookings', 'events']) {
    const value = (result as JsonObject)[key]
    if (Array.isArray(value)) return value.filter((item): item is JsonObject => !!item && typeof item === 'object' && !Array.isArray(item))
  }
  return []
}

const newBookingTrigger = createTrigger({
  name: 'new_booking',
  displayName: 'New Booking',
  description: 'Polls Reservio bookings from the previous run forward and returns new or changed booking records.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    businessId: businessIdProp,
  },
  sampleData: { id: 'booking-id', startsAt: '2026-06-22T10:00:00Z' },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const { businessId } = context.propsValue as { businessId?: string }
    const lastPoll = (await context.store.get('lastPoll') as string | null) || new Date().toISOString()
    const now = new Date().toISOString()
    const result = await reservioRequest(context.auth, withQuery('/bookings', { businessId, from: lastPoll, to: now, limit: 100 }))
    await context.store.put('lastPoll', now)
    return extractItems(result)
  },
})

export const reservio = createPiece({
  displayName: 'Reservio',
  description: 'Booking and scheduling API v2 for businesses, services, resources, availability, and bookings.',
  logoUrl: 'https://weavz.io/integrations/reservio.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: PieceAuth.SecretText({
    displayName: 'Reservio Bearer Token',
    description: 'Bearer token issued for Reservio API v2 access.',
    required: true,
  }),
  actions: [listBusinessesAction, listServicesAction, listResourcesAction, listAvailabilityAction, listBookingsAction, createBookingAction, cancelBookingAction],
  triggers: [newBookingTrigger],
})
