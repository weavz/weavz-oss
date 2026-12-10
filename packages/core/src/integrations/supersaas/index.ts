import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://www.supersaas.com/api'

function compactObject(input: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined && value !== ''))
}

function withQuery(path: string, params: Record<string, string | number | boolean | undefined>): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') query.set(key, String(value))
  }
  const qs = query.toString()
  return qs ? `${path}?${qs}` : path
}

async function supersaasRequest(auth: unknown, path: string, method = 'GET', body?: JsonObject): Promise<unknown> {
  const separator = path.includes('?') ? '&' : '?'
  const response = await fetch(`${BASE_URL}${path}${separator}api_key=${encodeURIComponent(secretTextValue(auth, 'SuperSaaS API key'))}`, {
    method,
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`SuperSaaS API error (${response.status}): ${text || response.statusText}`)
  return data
}

const scheduleIdProp = Property.ShortText({ displayName: 'Schedule ID', description: 'Numeric schedule ID from the SuperSaaS Configure Overview URL.', required: true })

const listBookingsAction = createAction({
  name: 'list_bookings',
  displayName: 'List Bookings',
  description: 'List SuperSaaS bookings or capacity slots for a schedule within a date range.',
  requireAuth: true,
  props: {
    scheduleId: scheduleIdProp,
    from: Property.ShortText({ displayName: 'From', description: 'YYYY-MM-DD or YYYY-MM-DD HH:MM:SS.', required: false }),
    to: Property.ShortText({ displayName: 'To', description: 'YYYY-MM-DD or YYYY-MM-DD HH:MM:SS.', required: false }),
    user: Property.ShortText({ displayName: 'User ID, Name, or Foreign Key', required: false }),
    resourceId: Property.ShortText({ displayName: 'Resource ID', required: false }),
    serviceId: Property.ShortText({ displayName: 'Service ID', required: false }),
    slot: Property.Checkbox({ displayName: 'Include Slot Bookings', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    offset: Property.Number({ displayName: 'Offset', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { scheduleId: string; from?: string; to?: string; user?: string; resourceId?: string; serviceId?: string; slot?: boolean; limit?: number; offset?: number }
    return supersaasRequest(context.auth, withQuery('/bookings.json', {
      schedule_id: props.scheduleId,
      from: props.from,
      to: props.to,
      user: props.user,
      resource_id: props.resourceId,
      service_id: props.serviceId,
      slot: props.slot,
      limit: props.limit,
      offset: props.offset,
    }))
  },
})

const getBookingAction = createAction({
  name: 'get_booking',
  displayName: 'Get Booking',
  description: 'Retrieve one SuperSaaS booking by ID.',
  requireAuth: true,
  props: {
    scheduleId: scheduleIdProp,
    bookingId: Property.ShortText({ displayName: 'Booking ID', required: true }),
  },
  async run(context) {
    const { scheduleId, bookingId } = context.propsValue as { scheduleId: string; bookingId: string }
    return supersaasRequest(context.auth, withQuery(`/bookings/${encodeURIComponent(bookingId)}.json`, { schedule_id: scheduleId }))
  },
})

const createBookingAction = createAction({
  name: 'create_booking',
  displayName: 'Create Booking',
  description: 'Create a SuperSaaS booking for a resource/service schedule or a capacity slot.',
  requireAuth: true,
  props: {
    scheduleId: scheduleIdProp,
    start: Property.ShortText({ displayName: 'Start', description: 'Local schedule time, YYYY-MM-DD HH:MM:SS.', required: false }),
    finish: Property.ShortText({ displayName: 'Finish', description: 'Local schedule time, required for resource schedules.', required: false }),
    slotId: Property.ShortText({ displayName: 'Slot ID', description: 'Required for capacity schedules.', required: false }),
    resourceId: Property.ShortText({ displayName: 'Resource ID', required: false }),
    serviceId: Property.ShortText({ displayName: 'Service ID', required: false }),
    fullName: Property.ShortText({ displayName: 'Full Name', required: true }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    phone: Property.ShortText({ displayName: 'Phone', required: false }),
    mobile: Property.ShortText({ displayName: 'Mobile', required: false }),
    customFields: Property.Json({ displayName: 'Custom Booking Fields', description: 'Optional SuperSaaS booking fields such as field_1, field_2, or super_field.', required: false }),
    triggerWebhook: Property.Checkbox({ displayName: 'Trigger SuperSaaS Webhooks', required: false, defaultValue: true }),
  },
  async run(context) {
    const props = context.propsValue as { scheduleId: string; start?: string; finish?: string; slotId?: string; resourceId?: string; serviceId?: string; fullName: string; email?: string; phone?: string; mobile?: string; customFields?: JsonObject; triggerWebhook?: boolean }
    return supersaasRequest(context.auth, withQuery('/bookings.json', { schedule_id: props.scheduleId, webhook: props.triggerWebhook === false ? undefined : true }), 'POST', {
      booking: compactObject({
        start: props.start,
        finish: props.finish,
        slot_id: props.slotId,
        resource_id: props.resourceId,
        service_id: props.serviceId,
        full_name: props.fullName,
        email: props.email,
        phone: props.phone,
        mobile: props.mobile,
        ...(props.customFields ?? {}),
      }),
    })
  },
})

const updateBookingAction = createAction({
  name: 'update_booking',
  displayName: 'Update Booking',
  description: 'Update selected SuperSaaS booking fields.',
  requireAuth: true,
  props: {
    scheduleId: scheduleIdProp,
    bookingId: Property.ShortText({ displayName: 'Booking ID', required: true }),
    booking: Property.Json({ displayName: 'Booking Fields', description: 'SuperSaaS booking object fields to update.', required: true }),
    triggerWebhook: Property.Checkbox({ displayName: 'Trigger SuperSaaS Webhooks', required: false, defaultValue: true }),
  },
  async run(context) {
    const props = context.propsValue as { scheduleId: string; bookingId: string; booking: JsonObject; triggerWebhook?: boolean }
    return supersaasRequest(context.auth, withQuery(`/bookings/${encodeURIComponent(props.bookingId)}.json`, { schedule_id: props.scheduleId, webhook: props.triggerWebhook === false ? undefined : true }), 'PUT', { booking: props.booking })
  },
})

const deleteBookingAction = createAction({
  name: 'delete_booking',
  displayName: 'Delete Booking',
  description: 'Delete a SuperSaaS booking by ID.',
  requireAuth: true,
  props: {
    scheduleId: scheduleIdProp,
    bookingId: Property.ShortText({ displayName: 'Booking ID', required: true }),
    triggerWebhook: Property.Checkbox({ displayName: 'Trigger SuperSaaS Webhooks', required: false, defaultValue: true }),
  },
  async run(context) {
    const props = context.propsValue as { scheduleId: string; bookingId: string; triggerWebhook?: boolean }
    return supersaasRequest(context.auth, withQuery(`/bookings/${encodeURIComponent(props.bookingId)}.json`, { schedule_id: props.scheduleId, webhook: props.triggerWebhook === false ? undefined : true }), 'DELETE')
  },
})

const bookingWebhookTrigger = createTrigger({
  name: 'booking_webhook_received',
  displayName: 'Booking Webhook Received',
  description: 'Receives a SuperSaaS schedule webhook for booking create, update, or delete events. Configure the Weavz webhook URL in SuperSaaS.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {},
  sampleData: { id: 'booking-id', event: 'created', schedule_id: '12345' },
  async onEnable() {},
  async onDisable() {},
  async run(context) {
    return [context.payload.body]
  },
})

export const supersaas = createPiece({
  displayName: 'SuperSaaS',
  description: 'Appointment API for service, resource, and capacity schedule bookings.',
  logoUrl: 'https://weavz.io/integrations/supersaas.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: PieceAuth.SecretText({
    displayName: 'SuperSaaS API Key',
    description: 'SuperSaaS account API key.',
    required: true,
  }),
  actions: [listBookingsAction, getBookingAction, createBookingAction, updateBookingAction, deleteBookingAction],
  triggers: [bookingWebhookTrigger],
})
