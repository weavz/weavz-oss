import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type EventzillaAuth = { apiKey: string }

const BASE_URL = 'https://publicapi.eventzilla.net/api/v2'

function query(params: Record<string, string | number | boolean | undefined>) {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') search.set(key, String(value))
  }
  const text = search.toString()
  return text ? `?${text}` : ''
}

async function eventzillaRequest(auth: EventzillaAuth, path: string, method = 'GET', body?: unknown) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'x-api-key': auth.apiKey,
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok) throw new Error(`Eventzilla API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

function requireConfirmation(value: unknown, label: string) {
  if (value !== true) throw new Error(`${label} requires explicit confirmation.`)
}

const listEvents = createAction({
  name: 'list_events',
  displayName: 'List Events',
  description: 'List Eventzilla events with optional status and category filters.',
  requireAuth: true,
  props: {
    status: Property.ShortText({ displayName: 'Status', required: false }),
    category: Property.ShortText({ displayName: 'Category', required: false }),
    page: Property.Number({ displayName: 'Page', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { status?: string; category?: string; page?: number }
    return eventzillaRequest(context.auth as unknown as EventzillaAuth, `/event/${query(props)}`)
  },
})

const getEvent = createAction({
  name: 'get_event',
  displayName: 'Get Event',
  description: 'Get an Eventzilla event by ID.',
  requireAuth: true,
  props: { eventId: Property.ShortText({ displayName: 'Event ID', required: true }) },
  async run(context) {
    const { eventId } = context.propsValue as { eventId: string }
    return eventzillaRequest(context.auth as unknown as EventzillaAuth, `/event/${encodeURIComponent(eventId)}`)
  },
})

const createEvent = createAction({
  name: 'create_event',
  displayName: 'Create Event',
  description: 'Create an Eventzilla event using the documented event payload.',
  requireAuth: true,
  props: {
    event: Property.Json({ displayName: 'Event Payload', required: true }),
    confirmCreate: Property.Checkbox({ displayName: 'Confirm Create', required: true, defaultValue: false }),
  },
  async run(context) {
    const { event, confirmCreate } = context.propsValue as { event: unknown; confirmCreate: boolean }
    requireConfirmation(confirmCreate, 'Creating an Eventzilla event')
    return eventzillaRequest(context.auth as unknown as EventzillaAuth, '/event/', 'POST', event)
  },
})

const listAttendees = createAction({
  name: 'list_attendees',
  displayName: 'List Attendees',
  description: 'List Eventzilla attendees for an event.',
  requireAuth: true,
  props: {
    eventId: Property.ShortText({ displayName: 'Event ID', required: true }),
    page: Property.Number({ displayName: 'Page', required: false }),
  },
  async run(context) {
    const { eventId, page } = context.propsValue as { eventId: string; page?: number }
    return eventzillaRequest(context.auth as unknown as EventzillaAuth, `/attendee/${query({ event_id: eventId, page })}`)
  },
})

const getTransaction = createAction({
  name: 'get_transaction',
  displayName: 'Get Transaction',
  description: 'Get Eventzilla transaction details by checkout or transaction reference.',
  requireAuth: true,
  props: { transactionId: Property.ShortText({ displayName: 'Transaction or Checkout ID', required: true }) },
  async run(context) {
    const { transactionId } = context.propsValue as { transactionId: string }
    return eventzillaRequest(context.auth as unknown as EventzillaAuth, `/transaction/${encodeURIComponent(transactionId)}`)
  },
})

const createCheckout = createAction({
  name: 'create_checkout',
  displayName: 'Create Checkout',
  description: 'Create an Eventzilla checkout/registration using the documented checkout payload.',
  requireAuth: true,
  props: {
    checkout: Property.Json({ displayName: 'Checkout Payload', required: true }),
    confirmCreate: Property.Checkbox({ displayName: 'Confirm Create', required: true, defaultValue: false }),
  },
  async run(context) {
    const { checkout, confirmCreate } = context.propsValue as { checkout: unknown; confirmCreate: boolean }
    requireConfirmation(confirmCreate, 'Creating an Eventzilla checkout')
    return eventzillaRequest(context.auth as unknown as EventzillaAuth, '/checkout/', 'POST', checkout)
  },
})

const createCheckIn = createAction({
  name: 'create_check_in',
  displayName: 'Create Check-In',
  description: 'Create an Eventzilla check-in record for an attendee.',
  requireAuth: true,
  props: {
    checkIn: Property.Json({ displayName: 'Check-In Payload', required: true }),
    confirmCheckIn: Property.Checkbox({ displayName: 'Confirm Check-In', required: true, defaultValue: false }),
  },
  async run(context) {
    const { checkIn, confirmCheckIn } = context.propsValue as { checkIn: unknown; confirmCheckIn: boolean }
    requireConfirmation(confirmCheckIn, 'Creating an Eventzilla check-in')
    return eventzillaRequest(context.auth as unknown as EventzillaAuth, '/checkin/', 'POST', checkIn)
  },
})

function manualTrigger(name: string, displayName: string, sampleData: unknown) {
  return createTrigger({
    name,
    displayName,
    description: 'Receives an Eventzilla webhook payload after the webhook URL is configured in Eventzilla.',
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

export const eventzilla = createPiece({
  displayName: 'Eventzilla',
  description: 'Manage Eventzilla events, attendees, registrations, transactions, check-ins, and webhook events.',
  auth: PieceAuth.CustomAuth({
    required: true,
    props: {
      apiKey: PieceAuth.SecretText({ displayName: 'x-api-key', required: true }),
    },
  }),
  minimumSupportedRelease: '0.30.0',
  logoUrl: 'https://www.eventzilla.net/favicon.ico',
  categories: [PieceCategory.COMMERCE],
  authors: ['weavz'],
  actions: [listEvents, getEvent, createEvent, listAttendees, getTransaction, createCheckout, createCheckIn],
  triggers: [
    manualTrigger('attendee_created', 'Attendee Created', { event_id: 123, attendee_id: 456 }),
    manualTrigger('transaction_created', 'Transaction Created', { transaction_ref: 'EZ-123', checkout_id: 456 }),
  ],
})
