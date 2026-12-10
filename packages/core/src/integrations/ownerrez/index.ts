import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.ownerrez.com/v2'

type OwnerRezAuth =
  | string
  | { access_token?: string; email?: string; personalAccessToken?: string }

const ownerRezOAuth = PieceAuth.OAuth2({
  displayName: 'OwnerRez OAuth2',
  description: 'Connect OwnerRez with an OAuth app. OwnerRez webhooks are only available for OAuth-authenticated apps.',
  authUrl: 'https://app.ownerrez.com/oauth/authorize',
  tokenUrl: 'https://api.ownerrez.com/oauth/access_token',
  scope: [],
  required: true,
} as any)
;(ownerRezOAuth as any).authorizationMethod = 'HEADER'

const ownerRezPersonalToken = PieceAuth.CustomAuth({
  displayName: 'OwnerRez Personal Access Token',
  description: 'Use only for private/self-use OwnerRez API access. Partner and customer-facing deployments should use OAuth.',
  required: true,
  props: {
    email: Property.ShortText({ displayName: 'OwnerRez Email', required: true }),
    personalAccessToken: PieceAuth.SecretText({ displayName: 'Personal Access Token', description: 'Token that starts with pt_.', required: true }),
  },
})

function normalizePath(path: string) {
  const trimmed = path.trim()
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || /^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
    throw new Error('OwnerRez API path must be a relative path starting with /')
  }
  return trimmed
}

function basicAuth(username: string, password: string) {
  if (typeof btoa !== 'function') throw new Error('Basic auth encoder is unavailable in this runtime')
  return btoa(`${username}:${password}`)
}

function getHeaders(auth: OwnerRezAuth) {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'User-Agent': 'Weavz OwnerRez Integration',
  }
  if (typeof auth === 'string') {
    headers.Authorization = `bearer ${auth}`
    return headers
  }
  if (auth.access_token) {
    headers.Authorization = `bearer ${auth.access_token}`
    return headers
  }
  if (auth.email && auth.personalAccessToken) {
    headers.Authorization = `Basic ${basicAuth(auth.email, auth.personalAccessToken)}`
    return headers
  }
  throw new Error('OwnerRez connection is missing OAuth access token or personal access token credentials')
}

async function ownerRezRequest(auth: OwnerRezAuth, path: string, method = 'GET', body?: unknown) {
  const response = await fetch(`${BASE_URL}${normalizePath(path)}`, {
    method,
    headers: getHeaders(auth),
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok) throw new Error(`OwnerRez API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  return data
}

function appendPaging(params: URLSearchParams, page?: number, pageSize?: number) {
  if (page) params.set('page', String(page))
  if (pageSize) params.set('page_size', String(pageSize))
}

const listPropertiesAction = createAction({
  name: 'list_properties',
  displayName: 'List Properties',
  description: 'List OwnerRez vacation rental properties.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const { page, pageSize } = context.propsValue as { page?: number; pageSize?: number }
    const params = new URLSearchParams()
    appendPaging(params, page, pageSize)
    return ownerRezRequest(context.auth as OwnerRezAuth, `/properties?${params}`)
  },
})

const getPropertyAction = createAction({
  name: 'get_property',
  displayName: 'Get Property',
  description: 'Get an OwnerRez property by ID.',
  requireAuth: true,
  props: {
    propertyId: Property.ShortText({ displayName: 'Property ID', required: true }),
  },
  async run(context) {
    const { propertyId } = context.propsValue as { propertyId: string }
    return ownerRezRequest(context.auth as OwnerRezAuth, `/properties/${encodeURIComponent(propertyId)}`)
  },
})

const listBookingsAction = createAction({
  name: 'list_bookings',
  displayName: 'List Bookings',
  description: 'List OwnerRez bookings and blocks with optional date/status filters.',
  requireAuth: true,
  props: {
    propertyId: Property.ShortText({ displayName: 'Property ID', required: false }),
    arrivalFrom: Property.ShortText({ displayName: 'Arrival From', description: 'YYYY-MM-DD', required: false }),
    arrivalTo: Property.ShortText({ displayName: 'Arrival To', description: 'YYYY-MM-DD', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const { propertyId, arrivalFrom, arrivalTo, status, page, pageSize } = context.propsValue as {
      propertyId?: string; arrivalFrom?: string; arrivalTo?: string; status?: string; page?: number; pageSize?: number
    }
    const params = new URLSearchParams()
    if (propertyId) params.set('property_id', propertyId)
    if (arrivalFrom) params.set('arrival_from', arrivalFrom)
    if (arrivalTo) params.set('arrival_to', arrivalTo)
    if (status) params.set('status', status)
    appendPaging(params, page, pageSize)
    return ownerRezRequest(context.auth as OwnerRezAuth, `/bookings?${params}`)
  },
})

const getBookingAction = createAction({
  name: 'get_booking',
  displayName: 'Get Booking',
  description: 'Get an OwnerRez booking by ID.',
  requireAuth: true,
  props: {
    bookingId: Property.ShortText({ displayName: 'Booking ID', required: true }),
  },
  async run(context) {
    const { bookingId } = context.propsValue as { bookingId: string }
    return ownerRezRequest(context.auth as OwnerRezAuth, `/bookings/${encodeURIComponent(bookingId)}`)
  },
})

const listGuestsAction = createAction({
  name: 'list_guests',
  displayName: 'List Guests',
  description: 'List OwnerRez guest records.',
  requireAuth: true,
  props: {
    search: Property.ShortText({ displayName: 'Search', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const { search, page, pageSize } = context.propsValue as { search?: string; page?: number; pageSize?: number }
    const params = new URLSearchParams()
    if (search) params.set('q', search)
    appendPaging(params, page, pageSize)
    return ownerRezRequest(context.auth as OwnerRezAuth, `/guests?${params}`)
  },
})

const getGuestAction = createAction({
  name: 'get_guest',
  displayName: 'Get Guest',
  description: 'Get an OwnerRez guest by ID.',
  requireAuth: true,
  props: {
    guestId: Property.ShortText({ displayName: 'Guest ID', required: true }),
  },
  async run(context) {
    const { guestId } = context.propsValue as { guestId: string }
    return ownerRezRequest(context.auth as OwnerRezAuth, `/guests/${encodeURIComponent(guestId)}`)
  },
})

const listPaymentsAction = createAction({
  name: 'list_payments',
  displayName: 'List Payments',
  description: 'List OwnerRez payments or payment transactions.',
  requireAuth: true,
  props: {
    bookingId: Property.ShortText({ displayName: 'Booking ID', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const { bookingId, page, pageSize } = context.propsValue as { bookingId?: string; page?: number; pageSize?: number }
    const params = new URLSearchParams()
    if (bookingId) params.set('booking_id', bookingId)
    appendPaging(params, page, pageSize)
    return ownerRezRequest(context.auth as OwnerRezAuth, `/payments?${params}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a bounded custom call to the OwnerRez v2 API.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      options: { options: [
        { label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' },
        { label: 'DELETE', value: 'DELETE' },
      ] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'Relative v2 path, for example /bookings.', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as { method: string; path: string; body?: unknown }
    return ownerRezRequest(context.auth as OwnerRezAuth, path, method, body)
  },
})

function ownerRezWebhookTrigger(name: string, displayName: string, description: string, entityType: string, actions: string[], categories?: string[]) {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.WEBHOOK,
    requireAuth: false,
    props: {},
    sampleData: { id: 'e4b52a3b-3bb4-4f53-9dd3-4a5554af3a65', action: actions[0], entity_type: entityType, entity_id: 12345 },
    async onEnable() {},
    async onDisable() {},
    async run(context) {
      const payload = context.payload.body as Record<string, unknown>
      if (payload.entity_type !== entityType || !actions.includes(String(payload.action))) return []
      if (categories?.length) {
        const payloadCategories = Array.isArray(payload.categories) ? payload.categories.map(String) : []
        if (!payloadCategories.some(category => categories.includes(category.trim()))) return []
      }
      return [payload]
    },
  })
}

const bookingCreatedTrigger = ownerRezWebhookTrigger('booking_created', 'Booking Created', 'Receives OwnerRez webhook payloads when a booking entity is created.', 'booking', ['entity_create', 'entity_insert'])
const bookingUpdatedTrigger = ownerRezWebhookTrigger('booking_updated', 'Booking Updated or Canceled', 'Receives OwnerRez webhook payloads when a booking changes, including cancellations.', 'booking', ['entity_update'])
const paymentReceivedTrigger = ownerRezWebhookTrigger('payment_received', 'Payment Received', 'Receives OwnerRez booking webhook payloads when payment or transaction categories change.', 'booking', ['entity_update'], ['payment', 'transaction', 'financial'])
const guestUpdatedTrigger = ownerRezWebhookTrigger('guest_updated', 'Guest Created or Updated', 'Receives OwnerRez webhook payloads when guest records are created or updated.', 'guest', ['entity_create', 'entity_insert', 'entity_update'])
const propertyUpdatedTrigger = ownerRezWebhookTrigger('property_updated', 'Property Updated', 'Receives OwnerRez webhook payloads when property records change.', 'property', ['entity_update'])

export const ownerrez = createPiece({
  displayName: 'OwnerRez',
  description: 'Vacation rental channel management, CRM, property management, accounting, and guest messaging.',
  logoUrl: 'https://weavz.io/integrations/ownerrez.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: [ownerRezOAuth, ownerRezPersonalToken],
  actions: [listPropertiesAction, getPropertyAction, listBookingsAction, getBookingAction, listGuestsAction, getGuestAction, listPaymentsAction, customApiCallAction],
  triggers: [bookingCreatedTrigger, bookingUpdatedTrigger, paymentReceivedTrigger, guestUpdatedTrigger, propertyUpdatedTrigger],
})
