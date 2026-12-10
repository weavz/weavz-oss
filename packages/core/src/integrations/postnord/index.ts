import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type PostNordAuth = {
  apiKey: string
  customerNumber?: string
}

const BASE_URL = 'https://api2.postnord.com'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function jsonObject(value: unknown, label: string): JsonObject | undefined {
  if (!hasValue(value)) return undefined
  if (typeof value === 'string') {
    const parsed = JSON.parse(value)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as JsonObject
    throw new Error(`${label} must be a JSON object.`)
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  throw new Error(`${label} must be a JSON object.`)
}

function compact(values: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => hasValue(value)))
}

function auth(authInput: unknown): PostNordAuth {
  const props = customAuthProps<PostNordAuth>(authInput, 'PostNord authentication')
  if (!props.apiKey) throw new Error('PostNord API key is required.')
  return props
}

function appendQuery(path: string, query: JsonObject = {}): string {
  const connectionQuery = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (hasValue(value)) connectionQuery.set(key, String(value))
  }
  const suffix = connectionQuery.toString()
  return suffix ? `${path}?${suffix}` : path
}

async function parseResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: true, status: response.status }
  try {
    return JSON.parse(text) as unknown
  } catch {
    return { body: text }
  }
}

async function postnordRequest(authInput: unknown, path: string, options: { method?: string; query?: JsonObject; body?: JsonObject } = {}) {
  const credentials = auth(authInput)
  const response = await fetch(`${BASE_URL}${appendQuery(path, { apikey: credentials.apiKey, ...options.query })}`, {
    method: options.method || 'GET',
    headers: {
      Accept: 'application/json',
      ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  })
  const data = await parseResponse(response)
  if (!response.ok) throw new Error(`PostNord API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  return data
}

const trackShipmentAction = createAction({
  name: 'track_shipment',
  displayName: 'Track Shipment',
  description: 'Track PostNord shipments by shipment ID, item ID, or customer reference.',
  requireAuth: true,
  props: {
    identifier: Property.ShortText({ displayName: 'Identifier', description: 'Shipment ID, item ID, or reference.', required: true }),
    locale: Property.ShortText({ displayName: 'Locale', required: false, defaultValue: 'en' }),
  },
  async run(context) {
    const props = context.propsValue as { identifier: string; locale?: string }
    return postnordRequest(context.auth, '/rest/shipment/v5/trackandtrace/findByIdentifier.json', {
      query: { id: props.identifier, locale: props.locale || 'en' },
    })
  },
})

const trackByCustomerReferenceAction = createAction({
  name: 'track_by_customer_reference',
  displayName: 'Track By Customer Reference',
  description: 'Track PostNord shipments by customer number and sender reference.',
  requireAuth: true,
  props: {
    customerNumber: Property.ShortText({ displayName: 'Customer Number', required: false }),
    reference: Property.ShortText({ displayName: 'Reference', required: true }),
    locale: Property.ShortText({ displayName: 'Locale', required: false, defaultValue: 'en' }),
  },
  async run(context) {
    const props = context.propsValue as { customerNumber?: string; reference: string; locale?: string }
    const credentials = auth(context.auth)
    return postnordRequest(context.auth, '/rest/shipment/v5/trackandtrace/findByReference.json', {
      query: { customerNumber: props.customerNumber || credentials.customerNumber, reference: props.reference, locale: props.locale || 'en' },
    })
  },
})

const createBookingAction = createAction({
  name: 'create_booking',
  displayName: 'Create Booking',
  description: 'Create a PostNord transport booking/EDI instruction and return labels or shipment documents when requested.',
  requireAuth: true,
  props: {
    booking: Property.Json({ displayName: 'Booking Body', description: 'PostNord Booking API request body.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { booking: unknown }
    return postnordRequest(context.auth, '/rest/shipment/v3/edi', { method: 'POST', body: jsonObject(props.booking, 'Booking Body') })
  },
})

const validateBookingAction = createAction({
  name: 'validate_booking',
  displayName: 'Validate Booking',
  description: 'Validate a PostNord booking payload before submitting a transport order.',
  requireAuth: true,
  props: {
    booking: Property.Json({ displayName: 'Booking Body', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { booking: unknown }
    return postnordRequest(context.auth, '/rest/shipment/v3/edi/validate', { method: 'POST', body: jsonObject(props.booking, 'Booking Body') })
  },
})

const findServicePointsAction = createAction({
  name: 'find_service_points',
  displayName: 'Find Service Points',
  description: 'Find nearby PostNord service points for pickup and delivery options.',
  requireAuth: true,
  props: {
    countryCode: Property.ShortText({ displayName: 'Country Code', required: true }),
    postalCode: Property.ShortText({ displayName: 'Postal Code', required: true }),
    city: Property.ShortText({ displayName: 'City', required: false }),
    streetName: Property.ShortText({ displayName: 'Street Name', required: false }),
    streetNumber: Property.ShortText({ displayName: 'Street Number', required: false }),
    numberOfServicePoints: Property.Number({ displayName: 'Number Of Service Points', required: false, defaultValue: 10 }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return postnordRequest(context.auth, '/rest/businesslocation/v5/servicepoints/nearest/byaddress.json', {
      query: compact({
        countryCode: props.countryCode,
        postalCode: props.postalCode,
        city: props.city,
        streetName: props.streetName,
        streetNumber: props.streetNumber,
        numberOfServicePoints: props.numberOfServicePoints,
      }),
    })
  },
})

const bookPickupAction = createAction({
  name: 'book_pickup',
  displayName: 'Book Pickup',
  description: 'Book a PostNord pickup using the pickup booking API payload.',
  requireAuth: true,
  props: {
    pickup: Property.Json({ displayName: 'Pickup Body', description: 'PostNord pickup booking request body.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { pickup: unknown }
    return postnordRequest(context.auth, '/rest/shipment/v1/pickup/booking', { method: 'POST', body: jsonObject(props.pickup, 'Pickup Body') })
  },
})

const parcelPulseWebhookTrigger = createTrigger({
  name: 'parcel_pulse_notification',
  displayName: 'Parcel Pulse Notification',
  description: 'Receive PostNord Parcel Pulse shipment notifications. Configure the callback URL in PostNord with the provider-side signing secret.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: { shipmentId: '1234567890', status: 'EN_ROUTE', eventTime: '2026-01-15T10:30:00Z' },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    return [context.payload.body]
  },
})

export const postnord = createPiece({
  displayName: 'PostNord',
  description: 'Nordic carrier APIs for shipment tracking, bookings, labels, pickup booking, service point lookup, and Parcel Pulse notifications.',
  logoUrl: 'https://weavz.io/integrations/postnord.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'PostNord API Key',
    description: 'Use a PostNord Developer Portal API key and optional default customer number.',
    required: true,
    props: {
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
      customerNumber: Property.ShortText({ displayName: 'Default Customer Number', required: false }),
    },
  }),
  actions: [
    trackShipmentAction,
    trackByCustomerReferenceAction,
    createBookingAction,
    validateBookingAction,
    findServicePointsAction,
    bookPickupAction,
  ],
  triggers: [parcelPulseWebhookTrigger],
})
