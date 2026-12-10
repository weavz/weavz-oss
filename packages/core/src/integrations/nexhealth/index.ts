import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type QueryValue = string | number | boolean | Array<string | number | boolean> | undefined | null

const BASE_URL = 'https://nexhealth.info'
const NEXHEALTH_VERSION = 'v20240412'

function appendQuery(url: string, query?: Record<string, QueryValue>): string {
  if (!query) return url
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item !== undefined && item !== null && item !== '') params.append(key, String(item))
      }
    } else {
      params.set(key, String(value))
    }
  }
  const queryString = params.toString()
  return queryString ? `${url}?${queryString}` : url
}

function cleanObject(value: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(value).filter(([, entry]) => entry !== undefined && entry !== null && entry !== ''),
  )
}

function objectValue(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : undefined
}

function arrayValues(value: unknown): Array<string | number> | undefined {
  if (!Array.isArray(value)) return undefined
  return value.filter((item): item is string | number => typeof item === 'string' || typeof item === 'number')
}

function boundedNumber(value: number | undefined, fallback: number, max: number): number {
  return Math.max(1, Math.min(max, Number(value ?? fallback)))
}

function requireAnyField(fields: Record<string, unknown>, message: string) {
  if (!Object.values(fields).some((value) => value !== undefined && value !== null && value !== '')) {
    throw new Error(message)
  }
}

async function parseJsonResponse(response: Response) {
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok) {
    throw new Error(`NexHealth API error (${response.status}): ${text || response.statusText}`)
  }
  return data
}

async function getNexhealthBearerToken(apiKey: string): Promise<string> {
  const response = await fetch(`${BASE_URL}/authenticates`, {
    method: 'POST',
    headers: {
      Authorization: apiKey.replace(/^Bearer\s+/i, '').trim(),
      Accept: 'application/json',
      'Nex-Api-Version': NEXHEALTH_VERSION,
    },
  })
  const data = await parseJsonResponse(response)
  const token = stringValue(data?.data?.token) ?? stringValue(data?.token) ?? stringValue(data?.access_token)
  if (!token) throw new Error('NexHealth authentication response did not include a bearer token.')
  return token
}

async function nexhealthRequest(
  apiKey: string,
  path: string,
  options: {
    method?: string
    query?: Record<string, QueryValue>
    body?: Record<string, unknown>
  } = {},
) {
  const token = await getNexhealthBearerToken(apiKey)
  const method = options.method ?? 'GET'
  const response = await fetch(appendQuery(`${BASE_URL}${path}`, options.query), {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.Nexhealth+json;version=2',
      'Content-Type': 'application/json',
      'Nex-Api-Version': NEXHEALTH_VERSION,
    },
    ...(options.body && method !== 'GET' ? { body: JSON.stringify(cleanObject(options.body)) } : {}),
  })
  return parseJsonResponse(response)
}

const listPatientsAction = createAction({
  name: 'list_patients',
  displayName: 'List Patients',
  description: 'List NexHealth patients for a location with an identity or updated-since filter.',
  requireAuth: true,
  props: {
    subdomain: Property.ShortText({ displayName: 'Subdomain', required: true }),
    locationId: Property.Number({ displayName: 'Location ID', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    phoneNumber: Property.ShortText({ displayName: 'Phone Number', required: false }),
    dateOfBirth: Property.ShortText({ displayName: 'Date of Birth', description: 'YYYY-MM-DD.', required: false }),
    foreignId: Property.ShortText({ displayName: 'Foreign ID', description: 'Patient ID from the health record system.', required: false }),
    updatedSince: Property.ShortText({ displayName: 'Updated Since', description: 'ISO 8601 date-time.', required: false }),
    inactive: Property.Checkbox({ displayName: 'Include Inactive', required: false, defaultValue: false }),
    newPatient: Property.Checkbox({ displayName: 'New Patients Only', required: false }),
    nonPatient: Property.Checkbox({ displayName: 'Non-Patients Only', required: false }),
    formsSyncable: Property.Checkbox({ displayName: 'Forms Syncable Only', required: false }),
    locationStrict: Property.Checkbox({ displayName: 'Location Strict', required: false, defaultValue: false }),
    include: Property.Array({ displayName: 'Include Resources', description: 'Optional response includes, for example appointments.', required: false }),
    sort: Property.StaticDropdown({
      displayName: 'Sort',
      required: false,
      defaultValue: 'name',
      options: { options: [
        { label: 'Name Ascending', value: 'name' },
        { label: 'Name Descending', value: '-name' },
        { label: 'Created At Ascending', value: 'created_at' },
        { label: 'Created At Descending', value: '-created_at' },
      ] },
    }),
    appointmentDateStart: Property.ShortText({ displayName: 'Appointment Date Start', description: 'YYYY-MM-DD.', required: false }),
    appointmentDateEnd: Property.ShortText({ displayName: 'Appointment Date End', description: 'YYYY-MM-DD.', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      subdomain: string
      locationId: number
      name?: string
      email?: string
      phoneNumber?: string
      dateOfBirth?: string
      foreignId?: string
      updatedSince?: string
      inactive?: boolean
      newPatient?: boolean
      nonPatient?: boolean
      formsSyncable?: boolean
      locationStrict?: boolean
      include?: unknown
      sort?: string
      appointmentDateStart?: string
      appointmentDateEnd?: string
      page?: number
      perPage?: number
    }
    requireAnyField(
      {
        name: props.name,
        email: props.email,
        phoneNumber: props.phoneNumber,
        dateOfBirth: props.dateOfBirth,
        foreignId: props.foreignId,
        updatedSince: props.updatedSince,
        appointmentDateStart: props.appointmentDateStart,
        appointmentDateEnd: props.appointmentDateEnd,
      },
      'Provide at least one patient identity or Updated Since filter.',
    )
    return nexhealthRequest(context.auth as unknown as string, '/patients', {
      query: {
        subdomain: props.subdomain,
        location_id: props.locationId,
        name: props.name,
        email: props.email,
        phone_number: props.phoneNumber,
        date_of_birth: props.dateOfBirth,
        foreign_id: props.foreignId,
        updated_since: props.updatedSince,
        inactive: props.inactive || undefined,
        new_patient: props.newPatient || undefined,
        non_patient: props.nonPatient || undefined,
        forms_syncable: props.formsSyncable || undefined,
        location_strict: props.locationStrict || undefined,
        'include[]': arrayValues(props.include),
        sort: props.sort,
        appointment_date_start: props.appointmentDateStart,
        appointment_date_end: props.appointmentDateEnd,
        page: props.page ?? 1,
        per_page: boundedNumber(props.perPage, 50, 300),
      },
    })
  },
})

const getPatientAction = createAction({
  name: 'get_patient',
  displayName: 'Get Patient',
  description: 'Get a NexHealth patient by ID.',
  requireAuth: true,
  props: {
    subdomain: Property.ShortText({ displayName: 'Subdomain', required: true }),
    patientId: Property.Number({ displayName: 'Patient ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { subdomain: string; patientId: number }
    return nexhealthRequest(context.auth as unknown as string, `/patients/${props.patientId}`, {
      query: { subdomain: props.subdomain },
    })
  },
})

const createPatientAction = createAction({
  name: 'create_patient',
  displayName: 'Create Patient',
  description: 'Create a NexHealth patient using the documented minimal demographics payload.',
  requireAuth: true,
  props: {
    subdomain: Property.ShortText({ displayName: 'Subdomain', required: true }),
    locationId: Property.Number({ displayName: 'Location ID', required: true }),
    providerId: Property.Number({ displayName: 'Provider ID', required: true }),
    firstName: Property.ShortText({ displayName: 'First Name', required: true }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: true }),
    email: Property.ShortText({ displayName: 'Email', required: true }),
    dateOfBirth: Property.ShortText({ displayName: 'Date of Birth', description: 'YYYY-MM-DD.', required: true }),
    phoneNumber: Property.ShortText({ displayName: 'Phone Number', required: true }),
    returnExistingIfMatch: Property.Checkbox({ displayName: 'Return Existing If Match', required: false, defaultValue: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      subdomain: string
      locationId: number
      providerId: number
      firstName: string
      lastName: string
      email: string
      dateOfBirth: string
      phoneNumber: string
      returnExistingIfMatch?: boolean
    }
    return nexhealthRequest(context.auth as unknown as string, '/patients', {
      method: 'POST',
      query: { subdomain: props.subdomain, location_id: props.locationId },
      body: {
        provider: { provider_id: props.providerId },
        patient: {
          first_name: props.firstName,
          last_name: props.lastName,
          email: props.email,
          bio: {
            date_of_birth: props.dateOfBirth,
            phone_number: props.phoneNumber,
          },
        },
        return_existing_if_match: props.returnExistingIfMatch ?? true,
      },
    })
  },
})

const listInstitutionsAction = createAction({
  name: 'list_institutions',
  displayName: 'List Institutions',
  description: 'List NexHealth institutions available to the API key.',
  requireAuth: true,
  props: {},
  async run(context) {
    return nexhealthRequest(context.auth as unknown as string, '/institutions')
  },
})

const listLocationsAction = createAction({
  name: 'list_locations',
  displayName: 'List Locations',
  description: 'List NexHealth locations.',
  requireAuth: true,
  props: {
    subdomain: Property.ShortText({ displayName: 'Subdomain', required: false }),
    inactive: Property.Checkbox({ displayName: 'Include Inactive', required: false }),
    foreignId: Property.ShortText({ displayName: 'Foreign ID', required: false }),
    filterBySubscriptionFeature: Property.StaticDropdown({
      displayName: 'Subscription Feature',
      required: false,
      options: { options: [
        { label: 'Messaging', value: 'messaging' },
        { label: 'Campaigns', value: 'campaigns' },
        { label: 'Reviews', value: 'reviews' },
        { label: 'Recalls', value: 'recalls' },
        { label: 'Reminders', value: 'reminders' },
        { label: 'Online Booking', value: 'online_booking' },
        { label: 'Waitlist', value: 'waitlist' },
        { label: 'Forms', value: 'forms' },
        { label: 'Payments', value: 'payments' },
        { label: 'Ledger Sync', value: 'ledger_sync' },
        { label: 'Enterprise', value: 'enterprise' },
        { label: 'Insurance Verification', value: 'insurance_verification' },
      ] },
    }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      subdomain?: string
      inactive?: boolean
      foreignId?: string
      filterBySubscriptionFeature?: string
    }
    return nexhealthRequest(context.auth as unknown as string, '/locations', {
      query: {
        subdomain: props.subdomain,
        inactive: props.inactive || undefined,
        foreign_id: props.foreignId,
        filter_by_subscription_feature: props.filterBySubscriptionFeature,
      },
    })
  },
})

const listProvidersAction = createAction({
  name: 'list_providers',
  displayName: 'List Providers',
  description: 'List NexHealth providers.',
  requireAuth: true,
  props: {
    subdomain: Property.ShortText({ displayName: 'Subdomain', required: true }),
    locationId: Property.Number({ displayName: 'Location ID', required: false }),
    updatedSince: Property.ShortText({ displayName: 'Updated Since', description: 'ISO 8601 date-time.', required: false }),
    requestable: Property.Checkbox({ displayName: 'Requestable Only', required: false }),
    startCursor: Property.ShortText({ displayName: 'Start Cursor', required: false }),
    endCursor: Property.ShortText({ displayName: 'End Cursor', required: false }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      subdomain: string
      locationId?: number
      updatedSince?: string
      requestable?: boolean
      startCursor?: string
      endCursor?: string
      perPage?: number
    }
    return nexhealthRequest(context.auth as unknown as string, '/providers', {
      query: {
        subdomain: props.subdomain,
        location_id: props.locationId,
        updated_since: props.updatedSince,
        requestable: props.requestable || undefined,
        start_cursor: props.startCursor,
        end_cursor: props.endCursor,
        per_page: Math.max(1, Math.min(100, Number(props.perPage ?? 50))),
      },
    })
  },
})

const listAppointmentTypesAction = createAction({
  name: 'list_appointment_types',
  displayName: 'List Appointment Types',
  description: 'List NexHealth appointment types.',
  requireAuth: true,
  props: {
    subdomain: Property.ShortText({ displayName: 'Subdomain', required: true }),
    locationId: Property.Number({ displayName: 'Location ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { subdomain: string; locationId?: number }
    return nexhealthRequest(context.auth as unknown as string, '/appointment_types', {
      query: { subdomain: props.subdomain, location_id: props.locationId },
    })
  },
})

const listAppointmentsAction = createAction({
  name: 'list_appointments',
  displayName: 'List Appointments',
  description: 'List NexHealth appointments for a bounded date range.',
  requireAuth: true,
  props: {
    subdomain: Property.ShortText({ displayName: 'Subdomain', required: true }),
    start: Property.ShortText({ displayName: 'Start', description: 'ISO 8601 date-time or date.', required: true }),
    end: Property.ShortText({ displayName: 'End', description: 'ISO 8601 date-time or date.', required: true }),
    locationId: Property.Number({ displayName: 'Location ID', required: false }),
    timezone: Property.ShortText({ displayName: 'Timezone', required: false }),
    updatedSince: Property.ShortText({ displayName: 'Updated Since', description: 'ISO 8601 date-time.', required: false }),
    appointmentTypeId: Property.Number({ displayName: 'Appointment Type ID', required: false }),
    patientIds: Property.Array({ displayName: 'Patient IDs', required: false }),
    providerIds: Property.Array({ displayName: 'Provider IDs', required: false }),
    operatoryIds: Property.Array({ displayName: 'Operatory IDs', required: false }),
    startCursor: Property.ShortText({ displayName: 'Start Cursor', required: false }),
    endCursor: Property.ShortText({ displayName: 'End Cursor', required: false }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      subdomain: string
      start: string
      end: string
      locationId?: number
      timezone?: string
      updatedSince?: string
      appointmentTypeId?: number
      patientIds?: unknown
      providerIds?: unknown
      operatoryIds?: unknown
      startCursor?: string
      endCursor?: string
      perPage?: number
    }
    return nexhealthRequest(context.auth as unknown as string, '/appointments', {
      query: {
        subdomain: props.subdomain,
        start: props.start,
        end: props.end,
        location_id: props.locationId,
        timezone: props.timezone,
        updated_since: props.updatedSince,
        appointment_type_id: props.appointmentTypeId,
        'patient_ids[]': arrayValues(props.patientIds),
        'provider_ids[]': arrayValues(props.providerIds),
        'operatory_ids[]': arrayValues(props.operatoryIds),
        start_cursor: props.startCursor,
        end_cursor: props.endCursor,
        per_page: Math.max(1, Math.min(100, Number(props.perPage ?? 50))),
      },
    })
  },
})

const viewAvailableSlotsAction = createAction({
  name: 'view_available_slots',
  displayName: 'View Available Slots',
  description: 'Find NexHealth booking slots for locations, providers, and appointment types.',
  requireAuth: true,
  props: {
    subdomain: Property.ShortText({ displayName: 'Subdomain', required: true }),
    startDate: Property.ShortText({ displayName: 'Start Date', description: 'YYYY-MM-DD.', required: true }),
    days: Property.Number({ displayName: 'Days', required: true }),
    locationIds: Property.Array({ displayName: 'Location IDs', required: true }),
    providerIds: Property.Array({ displayName: 'Provider IDs', required: false }),
    operatoryIds: Property.Array({ displayName: 'Operatory IDs', required: false }),
    appointmentTypeId: Property.Number({ displayName: 'Appointment Type ID', required: false }),
    workingHourLabelId: Property.Number({ displayName: 'Working Hour Label ID', required: false }),
    workingHourSource: Property.StaticDropdown({
      displayName: 'Working Hour Source',
      required: false,
      options: { options: [
        { label: 'Manual', value: 'manual' },
        { label: 'Synced', value: 'synced' },
      ] },
    }),
    slotLength: Property.Number({ displayName: 'Slot Length Minutes', required: false }),
    slotInterval: Property.Number({ displayName: 'Slot Interval Minutes', required: false }),
    overlappingOperatorySlots: Property.Checkbox({ displayName: 'Allow Overlapping Operatory Slots', required: false, defaultValue: false }),
    appointmentsPerTimeslot: Property.Number({ displayName: 'Appointments Per Timeslot', description: 'Supported range is 1 to 5.', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      subdomain: string
      startDate: string
      days: number
      locationIds?: unknown
      providerIds?: unknown
      operatoryIds?: unknown
      appointmentTypeId?: number
      workingHourLabelId?: number
      workingHourSource?: string
      slotLength?: number
      slotInterval?: number
      overlappingOperatorySlots?: boolean
      appointmentsPerTimeslot?: number
    }
    const locationIds = arrayValues(props.locationIds)
    if (!locationIds?.length) throw new Error('Provide at least one Location ID.')
    return nexhealthRequest(context.auth as unknown as string, '/available_slots', {
      query: {
        subdomain: props.subdomain,
        start_date: props.startDate,
        days: props.days,
        appointment_type_id: props.appointmentTypeId,
        working_hour_label_id: props.workingHourLabelId,
        working_hour_source: props.workingHourSource,
        slot_length: props.slotLength,
        slot_interval: props.slotInterval,
        overlapping_operatory_slots: props.overlappingOperatorySlots || undefined,
        appointments_per_timeslot: boundedNumber(props.appointmentsPerTimeslot, 1, 5),
        'lids[]': locationIds,
        'pids[]': arrayValues(props.providerIds),
        'operatory_ids[]': arrayValues(props.operatoryIds),
      },
    })
  },
})

const createAppointmentAction = createAction({
  name: 'create_appointment',
  displayName: 'Create Appointment',
  description: 'Create a NexHealth appointment without EHR note text.',
  requireAuth: true,
  props: {
    subdomain: Property.ShortText({ displayName: 'Subdomain', required: true }),
    locationId: Property.Number({ displayName: 'Location ID', required: true }),
    patientId: Property.Number({ displayName: 'Patient ID', required: true }),
    providerId: Property.Number({ displayName: 'Provider ID', required: true }),
    startTime: Property.ShortText({ displayName: 'Start Time', description: 'ISO 8601 date-time.', required: true }),
    endTime: Property.ShortText({ displayName: 'End Time', description: 'ISO 8601 date-time.', required: false }),
    operatoryId: Property.Number({ displayName: 'Operatory ID', required: false }),
    appointmentTypeId: Property.Number({ displayName: 'Appointment Type ID', required: false }),
    notifyPatient: Property.Checkbox({ displayName: 'Notify Patient', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      subdomain: string
      locationId: number
      patientId: number
      providerId: number
      startTime: string
      endTime?: string
      operatoryId?: number
      appointmentTypeId?: number
      notifyPatient?: boolean
    }
    return nexhealthRequest(context.auth as unknown as string, '/appointments', {
      method: 'POST',
      query: { subdomain: props.subdomain, location_id: props.locationId, notify_patient: props.notifyPatient || undefined },
      body: {
        appt: {
          patient_id: props.patientId,
          provider_id: props.providerId,
          start_time: props.startTime,
          end_time: props.endTime,
          operatory_id: props.operatoryId,
          appointment_type_id: props.appointmentTypeId,
        },
      },
    })
  },
})

const updateAppointmentAction = createAction({
  name: 'update_appointment',
  displayName: 'Update Appointment',
  description: 'Update bounded NexHealth appointment scheduling fields.',
  requireAuth: true,
  props: {
    subdomain: Property.ShortText({ displayName: 'Subdomain', required: true }),
    appointmentId: Property.Number({ displayName: 'Appointment ID', required: true }),
    confirmed: Property.StaticDropdown({
      displayName: 'Confirmed',
      required: false,
      options: { options: [{ label: 'Confirmed', value: 'true' }, { label: 'Not Confirmed', value: 'false' }] },
    }),
    cancelled: Property.StaticDropdown({
      displayName: 'Cancelled',
      required: false,
      options: { options: [{ label: 'Cancelled', value: 'true' }, { label: 'Not Cancelled', value: 'false' }] },
    }),
    checkinAt: Property.ShortText({ displayName: 'Check-in At', description: 'ISO 8601 date-time.', required: false }),
    startTime: Property.ShortText({ displayName: 'Start Time', description: 'ISO 8601 date-time.', required: false }),
    endTime: Property.ShortText({ displayName: 'End Time', description: 'ISO 8601 date-time.', required: false }),
    operatoryId: Property.Number({ displayName: 'Operatory ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      subdomain: string
      appointmentId: number
      confirmed?: string
      cancelled?: string
      checkinAt?: string
      startTime?: string
      endTime?: string
      operatoryId?: number
    }
    requireAnyField(
      {
        confirmed: props.confirmed,
        cancelled: props.cancelled,
        checkinAt: props.checkinAt,
        startTime: props.startTime,
        endTime: props.endTime,
        operatoryId: props.operatoryId,
      },
      'Provide at least one appointment field to update.',
    )
    return nexhealthRequest(context.auth as unknown as string, `/appointments/${props.appointmentId}`, {
      method: 'PATCH',
      query: { subdomain: props.subdomain },
      body: {
        appt: {
          confirmed: props.confirmed === undefined ? undefined : props.confirmed === 'true',
          cancelled: props.cancelled === undefined ? undefined : props.cancelled === 'true',
          checkin_at: props.checkinAt,
          start_time: props.startTime,
          end_time: props.endTime,
          operatory_id: props.operatoryId,
        },
      },
    })
  },
})

const cancelAppointmentAction = createAction({
  name: 'cancel_appointment',
  displayName: 'Cancel Appointment',
  description: 'Cancel a NexHealth appointment by setting the documented cancelled field.',
  requireAuth: true,
  props: {
    subdomain: Property.ShortText({ displayName: 'Subdomain', required: true }),
    appointmentId: Property.Number({ displayName: 'Appointment ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { subdomain: string; appointmentId: number }
    return nexhealthRequest(context.auth as unknown as string, `/appointments/${props.appointmentId}`, {
      method: 'PATCH',
      query: { subdomain: props.subdomain },
      body: { appt: { cancelled: true } },
    })
  },
})

function headerValue(headers: unknown, name: string): string | undefined {
  const map = objectValue(headers)
  if (!map) return undefined
  const match = Object.entries(map).find(([key]) => key.toLowerCase() === name.toLowerCase())
  return match ? String(match[1]) : undefined
}

function rawPayloadString(payload: unknown): string | undefined {
  const value = objectValue(payload)
  if (!value) return undefined
  if (typeof value.rawBody === 'string') return value.rawBody
  if (typeof value.body === 'string') return value.body
  return undefined
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes).map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

function utf8Base64(value: string): string {
  return bytesToBase64(new TextEncoder().encode(value))
}

function safeEqual(a: string, b: string): boolean {
  const left = a.trim()
  const right = b.trim()
  if (left.length !== right.length) return false
  let result = 0
  for (let i = 0; i < left.length; i += 1) {
    result |= left.charCodeAt(i) ^ right.charCodeAt(i)
  }
  return result === 0
}

async function hmacSha256(secret: string, message: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message)))
}

async function verifyNexhealthSignature(payload: unknown, secretKey: string): Promise<boolean | undefined> {
  const payloadObject = objectValue(payload)
  const timestamp = headerValue(payloadObject?.headers, 'timestamp')
  const signature = headerValue(payloadObject?.headers, 'signature')?.replace(/^sha256=/i, '')
  const rawBody = rawPayloadString(payload)
  if (!timestamp || !signature || !rawBody) return undefined
  const digest = await hmacSha256(secretKey, `${timestamp}.${utf8Base64(rawBody)}`)
  return safeEqual(signature.toLowerCase(), bytesToHex(digest)) || safeEqual(signature, bytesToBase64(digest))
}

function webhookBodyWithMetadata(
  payload: unknown,
  metadata: Record<string, unknown>,
): Record<string, unknown> {
  const body = objectValue(objectValue(payload)?.body)
  return body ? { ...body, ...metadata } : { body: objectValue(payload)?.body, ...metadata }
}

function webhookId(result: unknown): string | undefined {
  const data = objectValue(objectValue(result)?.data) ?? objectValue(result)
  const id = data?.id ?? data?.webhook_endpoint_id ?? data?.webhook_subscription_id
  return id === undefined || id === null ? undefined : String(id)
}

function endpointSecret(result: unknown): string | undefined {
  const data = objectValue(objectValue(result)?.data) ?? objectValue(result)
  return stringValue(data?.secret_key) ?? stringValue(data?.secretKey)
}

function nexhealthWebhookTrigger(
  name: string,
  displayName: string,
  resourceType: string,
  event: string,
  sampleData: Record<string, unknown>,
) {
  return createTrigger({
    name,
    displayName,
    description: `Receive NexHealth ${event} webhooks using a managed endpoint and subscription.`,
    type: TriggerStrategy.WEBHOOK,
    requireAuth: true,
    props: {
      subdomain: Property.ShortText({ displayName: 'Subdomain', required: true }),
      requireValidSignature: Property.Checkbox({
        displayName: 'Require Valid Signature',
        description: 'Uses the endpoint secret returned by NexHealth. Disable only if your trigger runtime does not expose the raw body.',
        required: false,
        defaultValue: true,
      }),
    },
    sampleData,
    async onEnable(context) {
      const props = context.propsValue as unknown as { subdomain: string }
      const apiKey = context.auth as unknown as string
      const endpoint = await nexhealthRequest(apiKey, '/webhook_endpoints', {
        method: 'POST',
        body: { target_url: context.webhookUrl, active: true },
      })
      const endpointId = webhookId(endpoint)
      if (!endpointId) throw new Error('NexHealth did not return a webhook endpoint id.')
      const subscription = await nexhealthRequest(apiKey, `/webhook_endpoints/${endpointId}/webhook_subscriptions`, {
        method: 'POST',
        query: { subdomain: props.subdomain },
        body: { resource_type: resourceType, event, active: true },
      })
      const subscriptionId = webhookId(subscription)
      await context.store.put('nexhealthEndpointId', endpointId)
      if (subscriptionId) await context.store.put('nexhealthSubscriptionId', subscriptionId)
      const secretKey = endpointSecret(endpoint)
      if (secretKey) await context.store.put('nexhealthEndpointSecret', secretKey)
    },
    async onDisable(context) {
      const props = context.propsValue as unknown as { subdomain: string }
      const apiKey = context.auth as unknown as string
      const endpointId = await context.store.get('nexhealthEndpointId') as string | undefined
      const subscriptionId = await context.store.get('nexhealthSubscriptionId') as string | undefined
      if (endpointId && subscriptionId) {
        try {
          await nexhealthRequest(apiKey, `/webhook_endpoints/${endpointId}/webhook_subscriptions/${subscriptionId}`, {
            method: 'DELETE',
            query: { subdomain: props.subdomain },
          })
        } catch {
          // A missing subscription should not prevent local trigger cleanup.
        }
      }
      if (endpointId) {
        try {
          await nexhealthRequest(apiKey, `/webhook_endpoints/${endpointId}`, { method: 'DELETE' })
        } catch {
          // A missing endpoint should not prevent local trigger cleanup.
        }
      }
      await context.store.delete('nexhealthEndpointId')
      await context.store.delete('nexhealthSubscriptionId')
      await context.store.delete('nexhealthEndpointSecret')
    },
    async run(context) {
      const props = context.propsValue as unknown as { requireValidSignature?: boolean }
      const secretKey = await context.store.get('nexhealthEndpointSecret') as string | undefined
      const verified = secretKey ? await verifyNexhealthSignature(context.payload, secretKey) : undefined
      if ((props.requireValidSignature ?? true) && verified !== true) {
        throw new Error('NexHealth webhook signature could not be verified.')
      }
      return [webhookBodyWithMetadata(context.payload, {
        _nexhealth_event: event,
        _signature_verified: verified === true,
        _signature_header_present: Boolean(headerValue((context.payload as { headers?: unknown }).headers, 'signature')),
      })]
    },
  })
}

const appointmentCreatedTrigger = nexhealthWebhookTrigger(
  'appointment_created',
  'Appointment Created',
  'Appointment',
  'appointment_created',
  { id: 123, patient_id: 456, start_time: '2026-01-01T12:00:00Z' },
)

const appointmentUpdatedTrigger = nexhealthWebhookTrigger(
  'appointment_updated',
  'Appointment Updated',
  'Appointment',
  'appointment_updated',
  { id: 123, patient_id: 456, start_time: '2026-01-01T12:00:00Z' },
)

const appointmentInsertionTrigger = nexhealthWebhookTrigger(
  'appointment_insertion',
  'Appointment Insertion Result',
  'Appointment',
  'appointment_insertion',
  { event_name: 'appointment_insertion.complete', data: { appointment: { id: 123, patient_id: 456 } } },
)

const patientCreatedTrigger = nexhealthWebhookTrigger(
  'patient_created',
  'Patient Created',
  'Patient',
  'patient_created',
  { id: 456, first_name: 'Jane', last_name: 'Smith' },
)

const patientUpdatedTrigger = nexhealthWebhookTrigger(
  'patient_updated',
  'Patient Updated',
  'Patient',
  'patient_updated',
  { id: 456, first_name: 'Jane', last_name: 'Smith' },
)

const formRequestCompletedTrigger = nexhealthWebhookTrigger(
  'form_request_completed',
  'Form Request Completed',
  'FormRequest',
  'form_request_completed',
  { id: 789, patient_id: 456, completed_at: '2026-01-01T12:00:00Z' },
)

const paymentCreatedTrigger = nexhealthWebhookTrigger(
  'payment_created',
  'Payment Created',
  'Payment',
  'payment_created',
  { event_name: 'payment_created', data: { payment: { id: 113, patient_id: 3, payment_amount: { amount: '-125.00', currency: 'USD' } } } },
)

const paymentUpdatedTrigger = nexhealthWebhookTrigger(
  'payment_updated',
  'Payment Updated',
  'Payment',
  'payment_updated',
  { event_name: 'payment_updated', data: { payment: { id: 113, patient_id: 3, payment_amount: { amount: '-125.00', currency: 'USD' } } } },
)

const messageCreatedTrigger = nexhealthWebhookTrigger(
  'message_created',
  'Message Created',
  'Message',
  'message_created',
  { event_name: 'message_created', data: { message: { id: '12345', content: 'What time do you close?' } } },
)

const messageUpdatedTrigger = nexhealthWebhookTrigger(
  'message_updated',
  'Message Updated',
  'Message',
  'message_updated',
  { event_name: 'message_updated', data: { message: { id: '12345', delivery_status: 'delivered' } } },
)

const syncStatusReadChangedTrigger = nexhealthWebhookTrigger(
  'sync_status_read_changed',
  'Sync Read Status Recovered',
  'SyncStatus',
  'sync_status_read_change',
  { event_name: 'sync_status_read_change', data: { sync_status: { read_status: 'green' } } },
)

const syncStatusWriteChangedTrigger = nexhealthWebhookTrigger(
  'sync_status_write_changed',
  'Sync Write Status Recovered',
  'SyncStatus',
  'sync_status_write_change',
  { event_name: 'sync_status_write_change', data: { sync_status: { write_status: 'green' } } },
)

export const nexhealth = createPiece({
  displayName: 'NexHealth',
  description: 'Patient experience platform for healthcare and dental practices.',
  logoUrl: 'https://weavz.io/integrations/nexhealth.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'NexHealth API key used to create short-lived bearer tokens with POST /authenticates.',
    required: true,
  }),
  actions: [
    listPatientsAction,
    getPatientAction,
    createPatientAction,
    listInstitutionsAction,
    listLocationsAction,
    listProvidersAction,
    listAppointmentTypesAction,
    viewAvailableSlotsAction,
    listAppointmentsAction,
    createAppointmentAction,
    updateAppointmentAction,
    cancelAppointmentAction,
  ],
  triggers: [
    appointmentCreatedTrigger,
    appointmentUpdatedTrigger,
    appointmentInsertionTrigger,
    patientCreatedTrigger,
    patientUpdatedTrigger,
    formRequestCompletedTrigger,
    paymentCreatedTrigger,
    paymentUpdatedTrigger,
    messageCreatedTrigger,
    messageUpdatedTrigger,
    syncStatusReadChangedTrigger,
    syncStatusWriteChangedTrigger,
  ],
})
