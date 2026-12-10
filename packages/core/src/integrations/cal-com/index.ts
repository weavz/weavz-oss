import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.cal.com/v2'
const DEFAULT_API_VERSION = '2024-09-04'
const BOOKING_API_VERSION = '2026-02-25'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function appendQuery(path: string, query: JsonObject = {}): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (!hasValue(value)) continue
    params.set(key, String(value))
  }
  const qs = params.toString()
  return qs ? `${path}?${qs}` : path
}

async function readResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return {}
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

async function calRequest(token: string, path: string, method = 'GET', body?: unknown, apiVersion = DEFAULT_API_VERSION) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'cal-api-version': apiVersion,
      'Content-Type': 'application/json',
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await readResponse(response)
  if (!response.ok) throw new Error(`Cal.com API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  return data
}

const listEventTypesAction = createAction({
  name: 'list_event_types',
  displayName: 'List Event Types',
  description: 'List Cal.com event types, optionally filtered by owner username, slug, organization, or creation order.',
  requireAuth: true,
  props: {
    username: Property.ShortText({ displayName: 'Username', required: false }),
    eventSlug: Property.ShortText({ displayName: 'Event Slug', description: 'If provided, Username is also required by Cal.com.', required: false }),
    usernames: Property.ShortText({ displayName: 'Usernames', description: 'Comma-separated usernames for dynamic event types.', required: false }),
    orgSlug: Property.ShortText({ displayName: 'Organization Slug', required: false }),
    orgId: Property.Number({ displayName: 'Organization ID', required: false }),
    sortCreatedAt: Property.StaticDropdown({
      displayName: 'Sort Created At',
      required: false,
      options: { options: [
        { label: 'Oldest first', value: 'asc' },
        { label: 'Newest first', value: 'desc' },
      ] },
    }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      username?: string
      eventSlug?: string
      usernames?: string
      orgSlug?: string
      orgId?: number
      sortCreatedAt?: string
    }
    return calRequest(secretTextValue(context.auth, 'Cal.com API key'), appendQuery('/event-types', props))
  },
})

const getEventTypeAction = createAction({
  name: 'get_event_type',
  displayName: 'Get Event Type',
  description: 'Get a Cal.com event type by numeric ID.',
  requireAuth: true,
  props: {
    eventTypeId: Property.Number({ displayName: 'Event Type ID', required: true }),
  },
  async run(context) {
    const { eventTypeId } = context.propsValue as unknown as { eventTypeId: number }
    return calRequest(secretTextValue(context.auth, 'Cal.com API key'), `/event-types/${eventTypeId}`)
  },
})

const listAvailableSlotsAction = createAction({
  name: 'list_available_slots',
  displayName: 'List Available Slots',
  description: 'Get available Cal.com slots for an event type or dynamic event over a date range.',
  requireAuth: true,
  props: {
    start: Property.ShortText({ displayName: 'Start', description: 'UTC ISO date or datetime, for example 2026-06-20.', required: true }),
    end: Property.ShortText({ displayName: 'End', description: 'UTC ISO date or datetime, for example 2026-06-21.', required: true }),
    eventTypeId: Property.Number({ displayName: 'Event Type ID', required: false }),
    eventTypeSlug: Property.ShortText({ displayName: 'Event Type Slug', required: false }),
    username: Property.ShortText({ displayName: 'Username', required: false }),
    usernames: Property.ShortText({ displayName: 'Usernames', description: 'Comma-separated usernames for dynamic availability.', required: false }),
    teamSlug: Property.ShortText({ displayName: 'Team Slug', required: false }),
    organizationSlug: Property.ShortText({ displayName: 'Organization Slug', required: false }),
    timeZone: Property.ShortText({ displayName: 'Timezone', description: 'Timezone for returned slots. Defaults to UTC.', required: false }),
    duration: Property.Number({ displayName: 'Duration Minutes', required: false }),
    format: Property.StaticDropdown({
      displayName: 'Format',
      required: false,
      options: { options: [
        { label: 'Start time only', value: 'time' },
        { label: 'Start and end range', value: 'range' },
      ] },
    }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      start: string
      end: string
      eventTypeId?: number
      eventTypeSlug?: string
      username?: string
      usernames?: string
      teamSlug?: string
      organizationSlug?: string
      timeZone?: string
      duration?: number
      format?: string
    }
    if (!props.eventTypeId && !props.eventTypeSlug && !props.usernames) {
      throw new Error('Provide eventTypeId, eventTypeSlug, or usernames to list Cal.com slots.')
    }
    return calRequest(secretTextValue(context.auth, 'Cal.com API key'), appendQuery('/slots', props))
  },
})

const listBookingsAction = createAction({
  name: 'list_bookings',
  displayName: 'List Bookings',
  description: 'List Cal.com bookings with optional status, attendee, and event type filters.',
  requireAuth: true,
  props: {
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: { options: [
        { label: 'Upcoming', value: 'upcoming' },
        { label: 'Recurring', value: 'recurring' },
        { label: 'Past', value: 'past' },
        { label: 'Cancelled', value: 'cancelled' },
        { label: 'Unconfirmed', value: 'unconfirmed' },
      ] },
    }),
    attendeeEmail: Property.ShortText({ displayName: 'Attendee Email', required: false }),
    attendeeName: Property.ShortText({ displayName: 'Attendee Name', required: false }),
    bookingUid: Property.ShortText({ displayName: 'Booking UID', required: false }),
    eventTypeId: Property.ShortText({ displayName: 'Event Type ID', required: false }),
    eventTypeIds: Property.ShortText({ displayName: 'Event Type IDs', description: 'Comma-separated event type IDs.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      status?: string
      attendeeEmail?: string
      attendeeName?: string
      bookingUid?: string
      eventTypeId?: string
      eventTypeIds?: string
    }
    return calRequest(secretTextValue(context.auth, 'Cal.com API key'), appendQuery('/bookings', props))
  },
})

const getBookingAction = createAction({
  name: 'get_booking',
  displayName: 'Get Booking',
  description: 'Get a Cal.com booking by UID.',
  requireAuth: true,
  props: {
    bookingUid: Property.ShortText({ displayName: 'Booking UID', required: true }),
  },
  async run(context) {
    const { bookingUid } = context.propsValue as unknown as { bookingUid: string }
    return calRequest(secretTextValue(context.auth, 'Cal.com API key'), `/bookings/${encodeURIComponent(bookingUid)}`)
  },
})

const createBookingAction = createAction({
  name: 'create_booking',
  displayName: 'Create Booking',
  description: 'Create a Cal.com booking for a regular, recurring, or instant event type.',
  requireAuth: true,
  props: {
    eventTypeId: Property.Number({ displayName: 'Event Type ID', required: true }),
    start: Property.ShortText({ displayName: 'Start', description: 'UTC ISO datetime from an available slot.', required: true }),
    attendeeName: Property.ShortText({ displayName: 'Attendee Name', required: true }),
    attendeeEmail: Property.ShortText({ displayName: 'Attendee Email', required: true }),
    attendeeTimeZone: Property.ShortText({ displayName: 'Attendee Timezone', required: false, defaultValue: 'UTC' }),
    attendeeLanguage: Property.ShortText({ displayName: 'Attendee Language', required: false, defaultValue: 'en' }),
    metadata: Property.Json({ displayName: 'Metadata', required: false }),
    responses: Property.Json({
      displayName: 'Additional Responses',
      description: 'Additional Cal.com booking field responses keyed by field slug.',
      required: false,
    }),
    guests: Property.Json({ displayName: 'Guest Emails', description: 'Optional array of guest email strings.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      eventTypeId: number
      start: string
      attendeeName: string
      attendeeEmail: string
      attendeeTimeZone?: string
      attendeeLanguage?: string
      metadata?: JsonObject
      responses?: JsonObject
      guests?: string[]
    }
    const body: JsonObject = {
      eventTypeId: props.eventTypeId,
      start: props.start,
      attendee: {
        name: props.attendeeName,
        email: props.attendeeEmail,
        timeZone: props.attendeeTimeZone || 'UTC',
        language: props.attendeeLanguage || 'en',
      },
    }
    if (props.metadata) body.metadata = props.metadata
    if (props.responses) body.bookingFieldsResponses = props.responses
    if (Array.isArray(props.guests) && props.guests.length > 0) body.guests = props.guests
    return calRequest(secretTextValue(context.auth, 'Cal.com API key'), '/bookings', 'POST', body, BOOKING_API_VERSION)
  },
})

export const calCom = createPiece({
  displayName: 'Cal.com',
  description: 'Open-source scheduling platform for event types, availability, and bookings.',
  logoUrl: 'https://weavz.io/integrations/cal-com.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Cal.com API key from Settings > Security. API keys use the Authorization bearer header.',
    required: true,
  }),
  actions: [
    listEventTypesAction,
    getEventTypeAction,
    listAvailableSlotsAction,
    listBookingsAction,
    getBookingAction,
    createBookingAction,
  ],
  triggers: [],
})
