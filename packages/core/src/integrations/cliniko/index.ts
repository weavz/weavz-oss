import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type ClinikoAuth = {
  apiKey: string
  userAgentContact?: string
}

type QueryValue = string | number | boolean | Array<string | number | boolean> | undefined | null

const DEFAULT_USER_AGENT = 'Weavz (support@weavz.io)'

function resolveShard(apiKey: string): string {
  const suffix = apiKey.trim().split('-').pop()
  return suffix && /^[a-z]{2}\d+$/i.test(suffix) ? suffix.toLowerCase() : 'au1'
}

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

function arrayStrings(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const values = value
    .filter((item): item is string | number => typeof item === 'string' || typeof item === 'number')
    .map(String)
  return values.length ? values : undefined
}

function requireAnyFilter(filters: Record<string, unknown>, message: string) {
  if (!Object.values(filters).some((value) => value !== undefined && value !== null && value !== '')) {
    throw new Error(message)
  }
}

function paginationQuery(props: { page?: number; perPage?: number }): Record<string, QueryValue> {
  return {
    page: props.page ?? 1,
    per_page: Math.max(1, Math.min(100, Number(props.perPage ?? 50))),
  }
}

async function clinikoRequest(
  auth: ClinikoAuth,
  path: string,
  options: {
    method?: string
    query?: Record<string, QueryValue>
    body?: Record<string, unknown>
  } = {},
) {
  const method = options.method ?? 'GET'
  const apiKey = auth.apiKey.trim()
  const url = appendQuery(`https://api.${resolveShard(apiKey)}.cliniko.com/v1${path}`, options.query)
  const response = await fetch(url, {
    method,
    headers: {
      Authorization: `Basic ${btoa(`${apiKey}:`)}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'User-Agent': auth.userAgentContact?.trim() || DEFAULT_USER_AGENT,
    },
    ...(options.body && method !== 'GET' ? { body: JSON.stringify(cleanObject(options.body)) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok) {
    throw new Error(`Cliniko API error (${response.status}): ${text || response.statusText}`)
  }
  return data
}

function patientFilters(props: {
  firstName?: string
  lastName?: string
  email?: string
  dateOfBirth?: string
  updatedSince?: string
}): string[] {
  return [
    props.firstName ? `first_name:~${props.firstName}` : undefined,
    props.lastName ? `last_name:~${props.lastName}` : undefined,
    props.email ? `email:=${props.email}` : undefined,
    props.dateOfBirth ? `date_of_birth:=${props.dateOfBirth}` : undefined,
    props.updatedSince ? `updated_at:>${props.updatedSince}` : undefined,
  ].filter(Boolean) as string[]
}

function appointmentFilters(props: {
  startsAfter?: string
  startsBefore?: string
  updatedSince?: string
  patientId?: string
  practitionerId?: string
  businessId?: string
  appointmentTypeId?: string
}): string[] {
  return [
    props.startsAfter ? `starts_at:>${props.startsAfter}` : undefined,
    props.startsBefore ? `starts_at:<${props.startsBefore}` : undefined,
    props.updatedSince ? `updated_at:>${props.updatedSince}` : undefined,
    props.patientId ? `patient_id:=${props.patientId}` : undefined,
    props.practitionerId ? `practitioner_id:=${props.practitionerId}` : undefined,
    props.businessId ? `business_id:=${props.businessId}` : undefined,
    props.appointmentTypeId ? `appointment_type_id:=${props.appointmentTypeId}` : undefined,
  ].filter(Boolean) as string[]
}

const listPatientsAction = createAction({
  name: 'list_patients',
  displayName: 'List Patients',
  description: 'List Cliniko patients with an identity or updated-at filter.',
  requireAuth: true,
  props: {
    firstName: Property.ShortText({ displayName: 'First Name Contains', required: false }),
    lastName: Property.ShortText({ displayName: 'Last Name Contains', required: false }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    dateOfBirth: Property.ShortText({ displayName: 'Date of Birth', description: 'YYYY-MM-DD.', required: false }),
    updatedSince: Property.ShortText({ displayName: 'Updated Since', description: 'ISO 8601 date-time.', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      firstName?: string
      lastName?: string
      email?: string
      dateOfBirth?: string
      updatedSince?: string
      page?: number
      perPage?: number
    }
    const filters = patientFilters(props)
    requireAnyFilter({ filters: filters.length }, 'Provide at least one patient filter.')
    return clinikoRequest(context.auth as unknown as ClinikoAuth, '/patients', {
      query: { ...paginationQuery(props), 'q[]': filters },
    })
  },
})

const getPatientAction = createAction({
  name: 'get_patient',
  displayName: 'Get Patient',
  description: 'Get one Cliniko patient by ID.',
  requireAuth: true,
  props: {
    patientId: Property.ShortText({ displayName: 'Patient ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { patientId: string }
    return clinikoRequest(context.auth as unknown as ClinikoAuth, `/patients/${props.patientId}`)
  },
})

const createPatientAction = createAction({
  name: 'create_patient',
  displayName: 'Create Patient',
  description: 'Create a minimal Cliniko patient record.',
  requireAuth: true,
  props: {
    firstName: Property.ShortText({ displayName: 'First Name', required: true }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: true }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    dateOfBirth: Property.ShortText({ displayName: 'Date of Birth', description: 'YYYY-MM-DD.', required: false }),
    mobilePhone: Property.ShortText({ displayName: 'Mobile Phone', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      firstName: string
      lastName: string
      email?: string
      dateOfBirth?: string
      mobilePhone?: string
    }
    return clinikoRequest(context.auth as unknown as ClinikoAuth, '/patients', {
      method: 'POST',
      body: {
        first_name: props.firstName,
        last_name: props.lastName,
        email: props.email,
        date_of_birth: props.dateOfBirth,
        patient_phone_numbers: props.mobilePhone ? [{ phone_type: 'Mobile', number: props.mobilePhone }] : undefined,
      },
    })
  },
})

const updatePatientAction = createAction({
  name: 'update_patient',
  displayName: 'Update Patient',
  description: 'Update documented Cliniko patient demographic/contact fields.',
  requireAuth: true,
  props: {
    patientId: Property.ShortText({ displayName: 'Patient ID', required: true }),
    firstName: Property.ShortText({ displayName: 'First Name', required: false }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: false }),
    preferredFirstName: Property.ShortText({ displayName: 'Preferred First Name', required: false }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    dateOfBirth: Property.ShortText({ displayName: 'Date of Birth', description: 'YYYY-MM-DD.', required: false }),
    mobilePhone: Property.ShortText({ displayName: 'Mobile Phone', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      patientId: string
      firstName?: string
      lastName?: string
      preferredFirstName?: string
      email?: string
      dateOfBirth?: string
      mobilePhone?: string
    }
    const body = cleanObject({
      first_name: props.firstName,
      last_name: props.lastName,
      preferred_first_name: props.preferredFirstName,
      email: props.email,
      date_of_birth: props.dateOfBirth,
      patient_phone_numbers: props.mobilePhone ? [{ phone_type: 'Mobile', number: props.mobilePhone }] : undefined,
    })
    requireAnyFilter(body, 'Provide at least one patient field to update.')
    return clinikoRequest(context.auth as unknown as ClinikoAuth, `/patients/${props.patientId}`, {
      method: 'PATCH',
      body,
    })
  },
})

const archivePatientAction = createAction({
  name: 'archive_patient',
  displayName: 'Archive Patient',
  description: 'Archive a Cliniko patient by ID.',
  requireAuth: true,
  props: {
    patientId: Property.ShortText({ displayName: 'Patient ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { patientId: string }
    return clinikoRequest(context.auth as unknown as ClinikoAuth, `/patients/${props.patientId}`, { method: 'DELETE' })
  },
})

const listIndividualAppointmentsAction = createAction({
  name: 'list_individual_appointments',
  displayName: 'List Individual Appointments',
  description: 'List Cliniko individual appointments with date, identity, or updated-at filters.',
  requireAuth: true,
  props: {
    startsAfter: Property.ShortText({ displayName: 'Starts After', description: 'ISO 8601 date-time.', required: false }),
    startsBefore: Property.ShortText({ displayName: 'Starts Before', description: 'ISO 8601 date-time.', required: false }),
    updatedSince: Property.ShortText({ displayName: 'Updated Since', description: 'ISO 8601 date-time.', required: false }),
    patientId: Property.ShortText({ displayName: 'Patient ID', required: false }),
    practitionerId: Property.ShortText({ displayName: 'Practitioner ID', required: false }),
    businessId: Property.ShortText({ displayName: 'Business ID', required: false }),
    appointmentTypeId: Property.ShortText({ displayName: 'Appointment Type ID', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      startsAfter?: string
      startsBefore?: string
      updatedSince?: string
      patientId?: string
      practitionerId?: string
      businessId?: string
      appointmentTypeId?: string
      page?: number
      perPage?: number
    }
    const filters = appointmentFilters(props)
    requireAnyFilter({ filters: filters.length }, 'Provide at least one appointment filter.')
    return clinikoRequest(context.auth as unknown as ClinikoAuth, '/individual_appointments', {
      query: { ...paginationQuery(props), 'q[]': filters },
    })
  },
})

const getIndividualAppointmentAction = createAction({
  name: 'get_individual_appointment',
  displayName: 'Get Individual Appointment',
  description: 'Get one Cliniko individual appointment by ID.',
  requireAuth: true,
  props: {
    appointmentId: Property.ShortText({ displayName: 'Appointment ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { appointmentId: string }
    return clinikoRequest(context.auth as unknown as ClinikoAuth, `/individual_appointments/${props.appointmentId}`)
  },
})

const createIndividualAppointmentAction = createAction({
  name: 'create_individual_appointment',
  displayName: 'Create Individual Appointment',
  description: 'Create a Cliniko individual appointment without clinical note content.',
  requireAuth: true,
  props: {
    patientId: Property.ShortText({ displayName: 'Patient ID', required: true }),
    practitionerId: Property.ShortText({ displayName: 'Practitioner ID', required: true }),
    businessId: Property.ShortText({ displayName: 'Business ID', required: true }),
    appointmentTypeId: Property.ShortText({ displayName: 'Appointment Type ID', required: true }),
    startsAt: Property.ShortText({ displayName: 'Starts At', description: 'ISO 8601 date-time.', required: true }),
    endsAt: Property.ShortText({ displayName: 'Ends At', description: 'Optional ISO 8601 date-time.', required: false }),
    patientCaseId: Property.ShortText({ displayName: 'Patient Case ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      patientId: string
      practitionerId: string
      businessId: string
      appointmentTypeId: string
      startsAt: string
      endsAt?: string
      patientCaseId?: string
    }
    return clinikoRequest(context.auth as unknown as ClinikoAuth, '/individual_appointments', {
      method: 'POST',
      body: {
        patient_id: props.patientId,
        practitioner_id: props.practitionerId,
        business_id: props.businessId,
        appointment_type_id: props.appointmentTypeId,
        starts_at: props.startsAt,
        ends_at: props.endsAt,
        patient_case_id: props.patientCaseId,
      },
    })
  },
})

const updateIndividualAppointmentAction = createAction({
  name: 'update_individual_appointment',
  displayName: 'Update Individual Appointment',
  description: 'Update documented Cliniko individual appointment scheduling fields.',
  requireAuth: true,
  props: {
    appointmentId: Property.ShortText({ displayName: 'Appointment ID', required: true }),
    patientId: Property.ShortText({ displayName: 'Patient ID', required: false }),
    practitionerId: Property.ShortText({ displayName: 'Practitioner ID', required: false }),
    businessId: Property.ShortText({ displayName: 'Business ID', required: false }),
    appointmentTypeId: Property.ShortText({ displayName: 'Appointment Type ID', required: false }),
    startsAt: Property.ShortText({ displayName: 'Starts At', description: 'ISO 8601 date-time.', required: false }),
    endsAt: Property.ShortText({ displayName: 'Ends At', description: 'ISO 8601 date-time.', required: false }),
    patientCaseId: Property.ShortText({ displayName: 'Patient Case ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      appointmentId: string
      patientId?: string
      practitionerId?: string
      businessId?: string
      appointmentTypeId?: string
      startsAt?: string
      endsAt?: string
      patientCaseId?: string
    }
    const body = cleanObject({
      patient_id: props.patientId,
      practitioner_id: props.practitionerId,
      business_id: props.businessId,
      appointment_type_id: props.appointmentTypeId,
      starts_at: props.startsAt,
      ends_at: props.endsAt,
      patient_case_id: props.patientCaseId,
    })
    requireAnyFilter(body, 'Provide at least one appointment field to update.')
    return clinikoRequest(context.auth as unknown as ClinikoAuth, `/individual_appointments/${props.appointmentId}`, {
      method: 'PATCH',
      body,
    })
  },
})

const archiveIndividualAppointmentAction = createAction({
  name: 'archive_individual_appointment',
  displayName: 'Archive Individual Appointment',
  description: 'Archive a Cliniko individual appointment by ID.',
  requireAuth: true,
  props: {
    appointmentId: Property.ShortText({ displayName: 'Appointment ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { appointmentId: string }
    return clinikoRequest(context.auth as unknown as ClinikoAuth, `/individual_appointments/${props.appointmentId}`, { method: 'DELETE' })
  },
})

const cancelIndividualAppointmentAction = createAction({
  name: 'cancel_individual_appointment',
  displayName: 'Cancel Individual Appointment',
  description: 'Cancel a Cliniko individual appointment with a standard cancellation reason.',
  requireAuth: true,
  props: {
    appointmentId: Property.ShortText({ displayName: 'Appointment ID', required: true }),
    cancellationReason: Property.StaticDropdown({
      displayName: 'Cancellation Reason',
      required: true,
      options: {
        options: [
          { label: 'Feeling Better', value: 10 },
          { label: 'Condition Worse', value: 20 },
          { label: 'Sick', value: 30 },
          { label: 'Away', value: 40 },
          { label: 'Other', value: 50 },
          { label: 'Work', value: 60 },
        ],
      },
    }),
    applyToRepeats: Property.Checkbox({ displayName: 'Apply To Repeats', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      appointmentId: string
      cancellationReason: number
      applyToRepeats?: boolean
    }
    return clinikoRequest(context.auth as unknown as ClinikoAuth, `/individual_appointments/${props.appointmentId}/cancel`, {
      method: 'PATCH',
      body: {
        cancellation_reason: props.cancellationReason,
        apply_to_repeats: props.applyToRepeats ?? false,
      },
    })
  },
})

const getBusinessAction = createAction({
  name: 'get_business',
  displayName: 'Get Business',
  description: 'Get one Cliniko business by ID.',
  requireAuth: true,
  props: {
    businessId: Property.ShortText({ displayName: 'Business ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { businessId: string }
    return clinikoRequest(context.auth as unknown as ClinikoAuth, `/businesses/${props.businessId}`)
  },
})

const listBusinessesAction = createAction({
  name: 'list_businesses',
  displayName: 'List Businesses',
  description: 'List Cliniko businesses.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { page?: number; perPage?: number }
    return clinikoRequest(context.auth as unknown as ClinikoAuth, '/businesses', { query: paginationQuery(props) })
  },
})

const createBusinessAction = createAction({
  name: 'create_business',
  displayName: 'Create Business',
  description: 'Create a Cliniko business/location configuration.',
  requireAuth: true,
  props: {
    businessName: Property.ShortText({ displayName: 'Business Name', required: true }),
    displayName: Property.ShortText({ displayName: 'Display Name', required: false }),
    emailReplyTo: Property.ShortText({ displayName: 'Reply-To Email', required: false }),
    contactInformation: Property.LongText({ displayName: 'Contact Information', required: false }),
    address1: Property.ShortText({ displayName: 'Address 1', required: false }),
    address2: Property.ShortText({ displayName: 'Address 2', required: false }),
    city: Property.ShortText({ displayName: 'City', required: false }),
    state: Property.ShortText({ displayName: 'State', required: false }),
    postCode: Property.ShortText({ displayName: 'Post Code', required: false }),
    countryCode: Property.ShortText({ displayName: 'Country Code', description: 'ISO 3166-1 country code.', required: false }),
    timeZoneIdentifier: Property.ShortText({ displayName: 'Time Zone Identifier', required: false }),
    showInOnlineBookings: Property.Checkbox({ displayName: 'Show In Online Bookings', required: false }),
    appointmentTypeIds: Property.Array({ displayName: 'Appointment Type IDs', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      businessName: string
      displayName?: string
      emailReplyTo?: string
      contactInformation?: string
      address1?: string
      address2?: string
      city?: string
      state?: string
      postCode?: string
      countryCode?: string
      timeZoneIdentifier?: string
      showInOnlineBookings?: boolean
      appointmentTypeIds?: unknown
    }
    return clinikoRequest(context.auth as unknown as ClinikoAuth, '/businesses', {
      method: 'POST',
      body: {
        business_name: props.businessName,
        display_name: props.displayName,
        email_reply_to: props.emailReplyTo,
        contact_information: props.contactInformation,
        address_1: props.address1,
        address_2: props.address2,
        city: props.city,
        state: props.state,
        post_code: props.postCode,
        country_code: props.countryCode,
        time_zone_identifier: props.timeZoneIdentifier,
        show_in_online_bookings: props.showInOnlineBookings,
        appointment_type_ids: arrayStrings(props.appointmentTypeIds),
      },
    })
  },
})

const updateBusinessAction = createAction({
  name: 'update_business',
  displayName: 'Update Business',
  description: 'Update documented Cliniko business/location fields.',
  requireAuth: true,
  props: {
    businessId: Property.ShortText({ displayName: 'Business ID', required: true }),
    businessName: Property.ShortText({ displayName: 'Business Name', required: false }),
    displayName: Property.ShortText({ displayName: 'Display Name', required: false }),
    emailReplyTo: Property.ShortText({ displayName: 'Reply-To Email', required: false }),
    contactInformation: Property.LongText({ displayName: 'Contact Information', required: false }),
    address1: Property.ShortText({ displayName: 'Address 1', required: false }),
    city: Property.ShortText({ displayName: 'City', required: false }),
    state: Property.ShortText({ displayName: 'State', required: false }),
    postCode: Property.ShortText({ displayName: 'Post Code', required: false }),
    showInOnlineBookings: Property.Checkbox({ displayName: 'Show In Online Bookings', required: false }),
    appointmentTypeIds: Property.Array({ displayName: 'Appointment Type IDs', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      businessId: string
      businessName?: string
      displayName?: string
      emailReplyTo?: string
      contactInformation?: string
      address1?: string
      city?: string
      state?: string
      postCode?: string
      showInOnlineBookings?: boolean
      appointmentTypeIds?: unknown
    }
    const body = cleanObject({
      business_name: props.businessName,
      display_name: props.displayName,
      email_reply_to: props.emailReplyTo,
      contact_information: props.contactInformation,
      address_1: props.address1,
      city: props.city,
      state: props.state,
      post_code: props.postCode,
      show_in_online_bookings: props.showInOnlineBookings,
      appointment_type_ids: arrayStrings(props.appointmentTypeIds),
    })
    requireAnyFilter(body, 'Provide at least one business field to update.')
    return clinikoRequest(context.auth as unknown as ClinikoAuth, `/businesses/${props.businessId}`, {
      method: 'PATCH',
      body,
    })
  },
})

const archiveBusinessAction = createAction({
  name: 'archive_business',
  displayName: 'Archive Business',
  description: 'Archive a Cliniko business by ID.',
  requireAuth: true,
  props: {
    businessId: Property.ShortText({ displayName: 'Business ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { businessId: string }
    return clinikoRequest(context.auth as unknown as ClinikoAuth, `/businesses/${props.businessId}`, { method: 'DELETE' })
  },
})

const listPractitionersAction = createAction({
  name: 'list_practitioners',
  displayName: 'List Practitioners',
  description: 'List Cliniko practitioners.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { page?: number; perPage?: number }
    return clinikoRequest(context.auth as unknown as ClinikoAuth, '/practitioners', { query: paginationQuery(props) })
  },
})

const getAppointmentTypeAction = createAction({
  name: 'get_appointment_type',
  displayName: 'Get Appointment Type',
  description: 'Get one Cliniko appointment type by ID.',
  requireAuth: true,
  props: {
    appointmentTypeId: Property.ShortText({ displayName: 'Appointment Type ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { appointmentTypeId: string }
    return clinikoRequest(context.auth as unknown as ClinikoAuth, `/appointment_types/${props.appointmentTypeId}`)
  },
})

const listAppointmentTypesAction = createAction({
  name: 'list_appointment_types',
  displayName: 'List Appointment Types',
  description: 'List Cliniko appointment types.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { page?: number; perPage?: number }
    return clinikoRequest(context.auth as unknown as ClinikoAuth, '/appointment_types', { query: paginationQuery(props) })
  },
})

const createAppointmentTypeAction = createAction({
  name: 'create_appointment_type',
  displayName: 'Create Appointment Type',
  description: 'Create a Cliniko appointment type.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    durationInMinutes: Property.Number({ displayName: 'Duration In Minutes', required: true }),
    color: Property.ShortText({ displayName: 'Color', description: 'Hex color such as #00A6A6.', required: false }),
    category: Property.ShortText({ displayName: 'Category', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    showInOnlineBookings: Property.Checkbox({ displayName: 'Show In Online Bookings', required: false }),
    telehealthEnabled: Property.Checkbox({ displayName: 'Telehealth Enabled', required: false }),
    businessIds: Property.Array({ displayName: 'Business IDs', required: false }),
    practitionerIds: Property.Array({ displayName: 'Practitioner IDs', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      name: string
      durationInMinutes: number
      color?: string
      category?: string
      description?: string
      showInOnlineBookings?: boolean
      telehealthEnabled?: boolean
      businessIds?: unknown
      practitionerIds?: unknown
    }
    return clinikoRequest(context.auth as unknown as ClinikoAuth, '/appointment_types', {
      method: 'POST',
      body: {
        name: props.name,
        duration_in_minutes: props.durationInMinutes,
        color: props.color,
        category: props.category,
        description: props.description,
        show_in_online_bookings: props.showInOnlineBookings,
        telehealth_enabled: props.telehealthEnabled,
        business_ids: arrayStrings(props.businessIds),
        practitioner_ids: arrayStrings(props.practitionerIds),
      },
    })
  },
})

const updateAppointmentTypeAction = createAction({
  name: 'update_appointment_type',
  displayName: 'Update Appointment Type',
  description: 'Update documented Cliniko appointment type fields.',
  requireAuth: true,
  props: {
    appointmentTypeId: Property.ShortText({ displayName: 'Appointment Type ID', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    durationInMinutes: Property.Number({ displayName: 'Duration In Minutes', required: false }),
    color: Property.ShortText({ displayName: 'Color', description: 'Hex color such as #00A6A6.', required: false }),
    category: Property.ShortText({ displayName: 'Category', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    showInOnlineBookings: Property.Checkbox({ displayName: 'Show In Online Bookings', required: false }),
    telehealthEnabled: Property.Checkbox({ displayName: 'Telehealth Enabled', required: false }),
    businessIds: Property.Array({ displayName: 'Business IDs', required: false }),
    practitionerIds: Property.Array({ displayName: 'Practitioner IDs', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      appointmentTypeId: string
      name?: string
      durationInMinutes?: number
      color?: string
      category?: string
      description?: string
      showInOnlineBookings?: boolean
      telehealthEnabled?: boolean
      businessIds?: unknown
      practitionerIds?: unknown
    }
    const body = cleanObject({
      name: props.name,
      duration_in_minutes: props.durationInMinutes,
      color: props.color,
      category: props.category,
      description: props.description,
      show_in_online_bookings: props.showInOnlineBookings,
      telehealth_enabled: props.telehealthEnabled,
      business_ids: arrayStrings(props.businessIds),
      practitioner_ids: arrayStrings(props.practitionerIds),
    })
    requireAnyFilter(body, 'Provide at least one appointment type field to update.')
    return clinikoRequest(context.auth as unknown as ClinikoAuth, `/appointment_types/${props.appointmentTypeId}`, {
      method: 'PATCH',
      body,
    })
  },
})

const archiveAppointmentTypeAction = createAction({
  name: 'archive_appointment_type',
  displayName: 'Archive Appointment Type',
  description: 'Archive a Cliniko appointment type by ID.',
  requireAuth: true,
  props: {
    appointmentTypeId: Property.ShortText({ displayName: 'Appointment Type ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { appointmentTypeId: string }
    return clinikoRequest(context.auth as unknown as ClinikoAuth, `/appointment_types/${props.appointmentTypeId}`, { method: 'DELETE' })
  },
})

const listAvailableTimesAction = createAction({
  name: 'list_available_times',
  displayName: 'List Available Times',
  description: 'Find Cliniko available appointment start times for a practitioner, business, and appointment type.',
  requireAuth: true,
  props: {
    businessId: Property.ShortText({ displayName: 'Business ID', required: true }),
    practitionerId: Property.ShortText({ displayName: 'Practitioner ID', required: true }),
    appointmentTypeId: Property.ShortText({ displayName: 'Appointment Type ID', required: true }),
    from: Property.ShortText({ displayName: 'From Date', description: 'YYYY-MM-DD.', required: true }),
    to: Property.ShortText({ displayName: 'To Date', description: 'YYYY-MM-DD, no more than seven days after From Date.', required: true }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      businessId: string
      practitionerId: string
      appointmentTypeId: string
      from: string
      to: string
      page?: number
      perPage?: number
    }
    return clinikoRequest(
      context.auth as unknown as ClinikoAuth,
      `/businesses/${props.businessId}/practitioners/${props.practitionerId}/appointment_types/${props.appointmentTypeId}/available_times`,
      { query: { from: props.from, to: props.to, ...paginationQuery(props) } },
    )
  },
})

function triggerItems(result: unknown, collectionKey: string): Record<string, unknown>[] {
  if (result && typeof result === 'object' && Array.isArray((result as Record<string, unknown>)[collectionKey])) {
    return (result as Record<string, unknown>)[collectionKey] as Record<string, unknown>[]
  }
  return []
}

const newOrUpdatedPatientTrigger = createTrigger({
  name: 'new_or_updated_patient',
  displayName: 'New or Updated Patient',
  description: 'Poll Cliniko patients whose updated_at changed after the last run.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 50 }),
  },
  sampleData: {},
  async onEnable(context) {
    await context.store.put('clinikoPatientLastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('clinikoPatientLastPoll')
  },
  async run(context) {
    const props = context.propsValue as unknown as { perPage?: number }
    const lastPoll = await context.store.get('clinikoPatientLastPoll') as string | undefined
    const since = lastPoll || new Date(0).toISOString()
    const now = new Date().toISOString()
    const result = await clinikoRequest(context.auth as unknown as ClinikoAuth, '/patients', {
      query: { ...paginationQuery({ page: 1, perPage: props.perPage }), 'q[]': [`updated_at:>${since}`] },
    })
    await context.store.put('clinikoPatientLastPoll', now)
    return triggerItems(result, 'patients').map((item) => ({ ...item, _triggerEvent: 'cliniko-patient-updated' }))
  },
})

const newOrUpdatedIndividualAppointmentTrigger = createTrigger({
  name: 'new_or_updated_individual_appointment',
  displayName: 'New or Updated Individual Appointment',
  description: 'Poll Cliniko individual appointments whose updated_at changed after the last run.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 50 }),
  },
  sampleData: { id: '1', patient_id: '2', starts_at: '2026-01-01T12:00:00Z', updated_at: '2026-01-01T12:30:00Z' },
  async onEnable(context) {
    await context.store.put('clinikoAppointmentLastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('clinikoAppointmentLastPoll')
  },
  async run(context) {
    const props = context.propsValue as unknown as { perPage?: number }
    const lastPoll = await context.store.get('clinikoAppointmentLastPoll') as string | undefined
    const since = lastPoll || new Date(0).toISOString()
    const now = new Date().toISOString()
    const result = await clinikoRequest(context.auth as unknown as ClinikoAuth, '/individual_appointments', {
      query: { ...paginationQuery({ page: 1, perPage: props.perPage }), 'q[]': [`updated_at:>${since}`] },
    })
    await context.store.put('clinikoAppointmentLastPoll', now)
    return triggerItems(result, 'individual_appointments').map((item) => ({ ...item, _triggerEvent: 'cliniko-individual-appointment-updated' }))
  },
})

export const cliniko = createPiece({
  displayName: 'Cliniko',
  description: 'Clinic practice management API for patients, practitioners, appointments, and availability.',
  logoUrl: 'https://weavz.io/integrations/cliniko.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.CustomAuth({
    displayName: 'Cliniko API Key',
    description: 'Use a Cliniko API key. The API shard is detected from the key suffix, defaulting to au1 when no suffix is present.',
    required: true,
    props: {
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
      userAgentContact: Property.ShortText({
        displayName: 'User Agent Contact',
        description: 'Cliniko asks apps to include vendor and contact details in User-Agent.',
        required: false,
        defaultValue: DEFAULT_USER_AGENT,
      }),
    },
  }),
  actions: [
    listPatientsAction,
    getPatientAction,
    createPatientAction,
    updatePatientAction,
    archivePatientAction,
    listIndividualAppointmentsAction,
    getIndividualAppointmentAction,
    createIndividualAppointmentAction,
    updateIndividualAppointmentAction,
    archiveIndividualAppointmentAction,
    cancelIndividualAppointmentAction,
    getBusinessAction,
    listBusinessesAction,
    createBusinessAction,
    updateBusinessAction,
    archiveBusinessAction,
    listPractitionersAction,
    getAppointmentTypeAction,
    listAppointmentTypesAction,
    createAppointmentTypeAction,
    updateAppointmentTypeAction,
    archiveAppointmentTypeAction,
    listAvailableTimesAction,
  ],
  triggers: [newOrUpdatedPatientTrigger, newOrUpdatedIndividualAppointmentTrigger],
})
