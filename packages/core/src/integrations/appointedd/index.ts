import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.appointedd.com/v1'

function compactObject(input: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined && value !== ''))
}

async function appointeddRequest(auth: unknown, path: string, method = 'GET', body?: JsonObject): Promise<unknown> {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'X-API-KEY': secretTextValue(auth, 'Appointedd API key'),
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify({ data: body }) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Appointedd API error (${response.status}): ${text || response.statusText}`)
  return data
}

function withQuery(path: string, params: Record<string, string | number | boolean | undefined>): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') query.set(key, String(value))
  }
  const qs = query.toString()
  return qs ? `${path}?${qs}` : path
}

const listResourcesAction = createAction({
  name: 'list_resources',
  displayName: 'List Resources',
  description: 'List Appointedd resources such as staff, rooms, or equipment.',
  requireAuth: true,
  props: { page: Property.Number({ displayName: 'Page', required: false }), limit: Property.Number({ displayName: 'Limit', required: false }) },
  async run(context) {
    const props = context.propsValue as { page?: number; limit?: number }
    return appointeddRequest(context.auth, withQuery('/resources', props))
  },
})

const listServicesAction = createAction({
  name: 'list_services',
  displayName: 'List Services',
  description: 'List Appointedd services that can be booked.',
  requireAuth: true,
  props: { page: Property.Number({ displayName: 'Page', required: false }), limit: Property.Number({ displayName: 'Limit', required: false }) },
  async run(context) {
    const props = context.propsValue as { page?: number; limit?: number }
    return appointeddRequest(context.auth, withQuery('/services', props))
  },
})

const searchAvailabilityAction = createAction({
  name: 'search_availability',
  displayName: 'Search Availability',
  description: 'Find available intervals for a service and one or more resources.',
  requireAuth: true,
  props: {
    serviceId: Property.ShortText({ displayName: 'Service ID', required: true }),
    resourceIds: Property.Array({ displayName: 'Resource IDs', required: true }),
    start: Property.ShortText({ displayName: 'Range Start', description: 'ISO timestamp.', required: true }),
    end: Property.ShortText({ displayName: 'Range End', description: 'ISO timestamp.', required: true }),
    increment: Property.Number({ displayName: 'Increment Minutes', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { serviceId: string; resourceIds: string[]; start: string; end: string; increment?: number }
    return appointeddRequest(context.auth, '/availability/intervals/search', 'POST', compactObject({
      service_id: props.serviceId,
      resource_ids: props.resourceIds,
      ranges: [{ start: props.start, end: props.end }],
      increment: props.increment,
    }))
  },
})

const createAvailabilitySlotAction = createAction({
  name: 'create_availability_slot',
  displayName: 'Create Availability Slot',
  description: 'Reserve a single-use Appointedd availability slot before creating a booking.',
  requireAuth: true,
  props: {
    serviceId: Property.ShortText({ displayName: 'Service ID', required: true }),
    resourceId: Property.ShortText({ displayName: 'Resource ID', required: true }),
    start: Property.ShortText({ displayName: 'Start Time', description: 'ISO timestamp returned by availability search.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { serviceId: string; resourceId: string; start: string }
    return appointeddRequest(context.auth, '/availability/slots', 'POST', {
      service_id: props.serviceId,
      resource_id: props.resourceId,
      start: props.start,
    })
  },
})

const createBookingAction = createAction({
  name: 'create_booking',
  displayName: 'Create Booking',
  description: 'Convert an Appointedd availability slot into a booking with customer details.',
  requireAuth: true,
  props: {
    slotId: Property.ShortText({ displayName: 'Slot ID', required: true }),
    firstName: Property.ShortText({ displayName: 'First Name', required: false }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: false }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    mobile: Property.ShortText({ displayName: 'Mobile', required: false }),
    bookingData: Property.Json({ displayName: 'Additional Booking Data', description: 'Optional Appointedd booking data object, such as questions or custom CRM fields.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { slotId: string; firstName?: string; lastName?: string; email?: string; mobile?: string; bookingData?: JsonObject }
    return appointeddRequest(context.auth, '/bookings', 'POST', {
      slot_id: props.slotId,
      data: compactObject({
        ...(props.bookingData ?? {}),
        customer: {
          profile: compactObject({
            firstname: props.firstName,
            lastname: props.lastName,
            email: props.email,
            mobile: props.mobile,
          }),
        },
      }),
    })
  },
})

const getBookingAction = createAction({
  name: 'get_booking',
  displayName: 'Get Booking',
  description: 'Retrieve one Appointedd booking by ID.',
  requireAuth: true,
  props: { bookingId: Property.ShortText({ displayName: 'Booking ID', required: true }) },
  async run(context) {
    const { bookingId } = context.propsValue as { bookingId: string }
    return appointeddRequest(context.auth, `/bookings/${encodeURIComponent(bookingId)}`)
  },
})

function webhookTrigger(name: string, displayName: string, description: string, sampleData: JsonObject) {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.WEBHOOK,
    requireAuth: false,
    props: {},
    sampleData,
    async onEnable() {},
    async onDisable() {},
    async run(context) {
      return [context.payload.body]
    },
  })
}

const bookingCreatedTrigger = webhookTrigger('booking_created', 'Booking Created', 'Receives an Appointedd booking_created webhook. Configure the Weavz webhook URL in Appointedd.', { event_type: 'booking_created', event_data: { booking: { id: 'booking-id' } } })
const bookingUpdatedTrigger = webhookTrigger('booking_updated', 'Booking Updated', 'Receives an Appointedd booking_updated webhook. Configure the Weavz webhook URL in Appointedd.', { event_type: 'booking_updated', event_data: { booking: { id: 'booking-id' } } })
const bookingCancelledTrigger = webhookTrigger('booking_cancelled', 'Booking Cancelled', 'Receives an Appointedd booking_cancelled webhook. Configure the Weavz webhook URL in Appointedd.', { event_type: 'booking_cancelled', event_data: { booking: { id: 'booking-id' } } })

export const appointedd = createPiece({
  displayName: 'Appointedd',
  description: 'Appointment scheduling API for resources, services, availability, bookings, and booking webhooks.',
  logoUrl: 'https://weavz.io/integrations/appointedd.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: PieceAuth.SecretText({
    displayName: 'Appointedd API Key',
    description: 'API key from Appointedd developer tools. Requests send it as X-API-KEY.',
    required: true,
  }),
  actions: [listResourcesAction, listServicesAction, searchAvailabilityAction, createAvailabilitySlotAction, createBookingAction, getBookingAction],
  triggers: [bookingCreatedTrigger, bookingUpdatedTrigger, bookingCancelledTrigger],
})
