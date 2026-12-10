import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type AcuityBasicAuth = {
  username: string
  password: string
}
type AcuityOAuthAuth = {
  access_token: string
}
type AcuityAuth =
  | { kind: 'basic'; username: string; password: string }
  | { kind: 'oauth2'; accessToken: string }

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://acuityscheduling.com/api/v1'

function encodeSegment(value: string | number): string {
  return encodeURIComponent(String(value))
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function appendQuery(path: string, query: JsonObject = {}): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      for (const item of value) {
        if (hasValue(item)) params.append(key, String(item))
      }
      continue
    }
    params.set(key, String(value))
  }
  const qs = params.toString()
  return qs ? `${path}?${qs}` : path
}

function getAuth(context: { auth: unknown }): AcuityAuth {
  const auth = context.auth as AcuityOAuthAuth | AcuityBasicAuth | { props?: AcuityBasicAuth } | undefined
  if (auth && typeof auth === 'object' && 'access_token' in auth && typeof auth.access_token === 'string' && auth.access_token.trim()) {
    return { kind: 'oauth2', accessToken: auth.access_token.trim() }
  }

  const basic = customAuthProps<AcuityBasicAuth>(context.auth, 'Acuity Scheduling authentication')
  return { kind: 'basic', username: basic.username, password: basic.password }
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

async function acuityRequest(auth: AcuityAuth, path: string, method = 'GET', body?: unknown) {
  const authorization = auth.kind === 'oauth2'
    ? `Bearer ${auth.accessToken}`
    : `Basic ${btoa(`${auth.username}:${auth.password}`)}`
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      Authorization: authorization,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await readResponse(response)
  if (!response.ok) {
    throw new Error(`Acuity Scheduling API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  return data
}

const listAppointmentTypesAction = createAction({
  name: 'list_appointment_types',
  displayName: 'List Appointment Types',
  description: 'List appointment types available in Acuity Scheduling.',
  requireAuth: true,
  props: {},
  async run(context) {
    return acuityRequest(getAuth(context), '/appointment-types')
  },
})

const listCalendarsAction = createAction({
  name: 'list_calendars',
  displayName: 'List Calendars',
  description: 'List Acuity calendars.',
  requireAuth: true,
  props: {},
  async run(context) {
    return acuityRequest(getAuth(context), '/calendars')
  },
})

const listAvailabilityDatesAction = createAction({
  name: 'list_availability_dates',
  displayName: 'List Availability Dates',
  description: 'Return dates with availability for a month and appointment type.',
  requireAuth: true,
  props: {
    month: Property.ShortText({ displayName: 'Month', description: 'Month to check, for example 2026-06.', required: true }),
    appointmentTypeId: Property.Number({ displayName: 'Appointment Type ID', required: true }),
    calendarId: Property.Number({ displayName: 'Calendar ID', required: false }),
    timezone: Property.ShortText({ displayName: 'Timezone', description: 'Long timezone ID, for example America/New_York.', required: false }),
  },
  async run(context) {
    const { month, appointmentTypeId, calendarId, timezone } = context.propsValue as unknown as {
      month: string
      appointmentTypeId: number
      calendarId?: number
      timezone?: string
    }
    return acuityRequest(getAuth(context), appendQuery('/availability/dates', {
      month,
      appointmentTypeID: appointmentTypeId,
      calendarID: calendarId,
      timezone,
    }))
  },
})

const listAvailabilityTimesAction = createAction({
  name: 'list_availability_times',
  displayName: 'List Availability Times',
  description: 'Return available time slots for a date and appointment type.',
  requireAuth: true,
  props: {
    date: Property.ShortText({ displayName: 'Date', description: 'Date to check, for example 2026-06-20.', required: true }),
    appointmentTypeId: Property.Number({ displayName: 'Appointment Type ID', required: true }),
    calendarId: Property.Number({ displayName: 'Calendar ID', required: false }),
    timezone: Property.ShortText({ displayName: 'Timezone', description: 'Long timezone ID, for example America/New_York.', required: false }),
  },
  async run(context) {
    const { date, appointmentTypeId, calendarId, timezone } = context.propsValue as unknown as {
      date: string
      appointmentTypeId: number
      calendarId?: number
      timezone?: string
    }
    return acuityRequest(getAuth(context), appendQuery('/availability/times', {
      date,
      appointmentTypeID: appointmentTypeId,
      calendarID: calendarId,
      timezone,
    }))
  },
})

const listAppointmentsAction = createAction({
  name: 'list_appointments',
  displayName: 'List Appointments',
  description: 'List appointments with optional date, calendar, appointment type, and email filters.',
  requireAuth: true,
  props: {
    max: Property.Number({ displayName: 'Max', description: 'Maximum number of appointments to return.', required: false, defaultValue: 100 }),
    minDate: Property.ShortText({ displayName: 'Min Date', description: 'Only include appointments on or after this date.', required: false }),
    maxDate: Property.ShortText({ displayName: 'Max Date', description: 'Only include appointments on or before this date.', required: false }),
    calendarId: Property.Number({ displayName: 'Calendar ID', required: false }),
    appointmentTypeId: Property.Number({ displayName: 'Appointment Type ID', required: false }),
    email: Property.ShortText({ displayName: 'Client Email', required: false }),
    direction: Property.StaticDropdown({
      displayName: 'Direction',
      required: false,
      options: { options: [
        { label: 'Ascending', value: 'ASC' },
        { label: 'Descending', value: 'DESC' },
      ] },
    }),
    excludeForms: Property.Checkbox({ displayName: 'Exclude Intake Forms', required: false, defaultValue: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      max?: number
      minDate?: string
      maxDate?: string
      calendarId?: number
      appointmentTypeId?: number
      email?: string
      direction?: string
      excludeForms?: boolean
    }
    return acuityRequest(getAuth(context), appendQuery('/appointments', {
      max: props.max ?? 100,
      minDate: props.minDate,
      maxDate: props.maxDate,
      calendarID: props.calendarId,
      appointmentTypeID: props.appointmentTypeId,
      email: props.email,
      direction: props.direction,
      excludeForms: props.excludeForms ?? true,
    }))
  },
})

const getAppointmentAction = createAction({
  name: 'get_appointment',
  displayName: 'Get Appointment',
  description: 'Get a single appointment by ID.',
  requireAuth: true,
  props: {
    appointmentId: Property.Number({ displayName: 'Appointment ID', required: true }),
    pastFormAnswers: Property.Checkbox({
      displayName: 'Include Past Form Answers',
      description: 'Include previous intake form answers from this appointment.',
      required: false,
      defaultValue: false,
    }),
  },
  async run(context) {
    const { appointmentId, pastFormAnswers } = context.propsValue as unknown as { appointmentId: number; pastFormAnswers?: boolean }
    return acuityRequest(getAuth(context), appendQuery(`/appointments/${encodeSegment(appointmentId)}`, {
      pastFormAnswers: pastFormAnswers ?? false,
    }))
  },
})

const createAppointmentAction = createAction({
  name: 'create_appointment',
  displayName: 'Create Appointment',
  description: 'Book an Acuity appointment using an available datetime, appointment type, and required client details.',
  requireAuth: true,
  props: {
    datetime: Property.ShortText({
      displayName: 'Datetime',
      description: 'Date and time from Acuity availability, for example 2026-06-20T14:00:00-0700.',
      required: true,
    }),
    appointmentTypeId: Property.Number({ displayName: 'Appointment Type ID', required: true }),
    calendarId: Property.Number({ displayName: 'Calendar ID', required: false }),
    firstName: Property.ShortText({ displayName: 'First Name', required: true }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: true }),
    email: Property.ShortText({ displayName: 'Email', required: true }),
    phone: Property.ShortText({ displayName: 'Phone', required: false }),
    timezone: Property.ShortText({ displayName: 'Timezone', required: false }),
    fields: Property.Json({
      displayName: 'Intake Form Fields',
      description: 'Optional array of Acuity intake field objects, for example [{"id":4,"value":"1600 Pennsylvania Avenue"}].',
      required: false,
    }),
    notes: Property.LongText({ displayName: 'Admin Notes', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      datetime: string
      appointmentTypeId: number
      calendarId?: number
      firstName: string
      lastName: string
      email: string
      phone?: string
      timezone?: string
      fields?: unknown
      notes?: string
    }
    const body: JsonObject = {
      datetime: props.datetime,
      appointmentTypeID: props.appointmentTypeId,
      firstName: props.firstName,
      lastName: props.lastName,
      email: props.email,
    }
    if (hasValue(props.calendarId)) body.calendarID = props.calendarId
    if (hasValue(props.phone)) body.phone = props.phone
    if (hasValue(props.timezone)) body.timezone = props.timezone
    if (props.fields !== undefined) body.fields = props.fields
    if (hasValue(props.notes)) body.notes = props.notes
    return acuityRequest(getAuth(context), '/appointments', 'POST', body)
  },
})

const acuityOAuth = PieceAuth.OAuth2({
  displayName: 'Acuity OAuth2',
  description: 'Connect Acuity Scheduling with OAuth2.',
  required: true,
  authUrl: 'https://acuityscheduling.com/oauth2/authorize',
  tokenUrl: 'https://acuityscheduling.com/oauth2/token',
  scope: ['api-v1'],
})

const acuityBasicAuth = PieceAuth.BasicAuth({
  displayName: 'Acuity User ID and API Key',
  description: 'Use your Acuity numeric User ID as the username and API key as the password.',
  required: true,
  username: {
    displayName: 'User ID',
    description: 'Your numeric Acuity User ID.',
  },
  password: {
    displayName: 'API Key',
    description: 'Your Acuity Scheduling API key.',
  },
})

export const acuityScheduling = createPiece({
  displayName: 'Acuity Scheduling',
  description: 'Manage Acuity Scheduling appointment types, availability, calendars, and bookings.',
  logoUrl: 'https://weavz.io/integrations/acuity-scheduling.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: [acuityOAuth, acuityBasicAuth],
  actions: [
    listAppointmentTypesAction,
    listCalendarsAction,
    listAvailabilityDatesAction,
    listAvailabilityTimesAction,
    listAppointmentsAction,
    getAppointmentAction,
    createAppointmentAction,
  ],
  triggers: [],
})
