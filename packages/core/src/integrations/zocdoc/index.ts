import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthPropsWithLegacySecret } from '../auth-helpers'

type JsonObject = Record<string, unknown>
type QueryValue = string | number | boolean | Array<string | number | boolean> | undefined | null

type ZocdocAuth = {
  accessToken: string
  environment?: 'sandbox' | 'production'
}

const BASE_URLS = {
  sandbox: 'https://api-developer-sandbox.zocdoc.com',
  production: 'https://api-developer.zocdoc.com',
}

function authValue(auth: unknown): ZocdocAuth {
  return customAuthPropsWithLegacySecret<ZocdocAuth>(
    auth,
    accessToken => ({ accessToken, environment: 'production' }),
    'Zocdoc bearer token',
  )
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function compact(value: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => hasValue(entry)))
}

function appendQuery(path: string, query?: Record<string, QueryValue>): string {
  if (!query) return path
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      const values = value.filter(hasValue).map(String)
      if (values.length) params.set(key, values.join(','))
    } else {
      params.set(key, String(value))
    }
  }
  const text = params.toString()
  return text ? `${path}?${text}` : path
}

function parseJsonObject(value: unknown, label: string): JsonObject | undefined {
  if (!hasValue(value)) return undefined
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  if (typeof value !== 'string') throw new Error(`${label} must be a JSON object.`)
  const parsed = JSON.parse(value) as unknown
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${label} must be a JSON object.`)
  }
  return parsed as JsonObject
}

function csv(value: unknown): string[] | undefined {
  if (!hasValue(value)) return undefined
  return String(value).split(/[\n,]/).map(item => item.trim()).filter(Boolean)
}

function baseUrl(auth: ZocdocAuth): string {
  return BASE_URLS[auth.environment ?? 'production']
}

async function zocdocRequest(
  authInput: unknown,
  path: string,
  options: { method?: string; query?: Record<string, QueryValue>; body?: JsonObject } = {},
) {
  const auth = authValue(authInput)
  const method = options.method ?? 'GET'
  const response = await fetch(`${baseUrl(auth)}${appendQuery(path, options.query)}`, {
    method,
    headers: {
      Authorization: `Bearer ${auth.accessToken}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    ...(options.body && method !== 'GET' ? { body: JSON.stringify(options.body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok) {
    throw new Error(`Zocdoc API error (${response.status}): ${text || response.statusText}`)
  }
  return data
}

const listReferenceNpisAction = createAction({
  name: 'list_reference_npis',
  displayName: 'List Reference NPIs',
  description: 'List active provider NPIs in the Zocdoc developer directory.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 0 }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { page?: number; pageSize?: number }
    return zocdocRequest(context.auth, '/v1/reference/npi', {
      query: { page: props.page ?? 0, page_size: props.pageSize ?? 100 },
    })
  },
})

const listProvidersAction = createAction({
  name: 'list_providers',
  displayName: 'List Providers',
  description: 'Get provider details for up to 50 NPIs, optionally filtered by insurance and location.',
  requireAuth: true,
  props: {
    npis: Property.LongText({ displayName: 'NPIs', description: 'Comma- or newline-separated provider NPIs.', required: true }),
    insurancePlanId: Property.ShortText({ displayName: 'Insurance Plan ID', required: false }),
    latitude: Property.Number({ displayName: 'Latitude', required: false }),
    longitude: Property.Number({ displayName: 'Longitude', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { npis: string; insurancePlanId?: string; latitude?: number; longitude?: number }
    return zocdocRequest(context.auth, '/v1/providers', {
      query: {
        npis: csv(props.npis),
        insurance_plan_id: props.insurancePlanId,
        latitude: props.latitude,
        longitude: props.longitude,
      },
    })
  },
})

const searchProviderLocationsAction = createAction({
  name: 'search_provider_locations',
  displayName: 'Search Provider Locations',
  description: 'Search Zocdoc provider locations by ZIP and specialty or visit reason.',
  requireAuth: true,
  props: {
    zipCode: Property.ShortText({ displayName: 'ZIP Code', required: true }),
    specialtyId: Property.ShortText({ displayName: 'Specialty ID', required: false }),
    visitReasonId: Property.ShortText({ displayName: 'Visit Reason ID', required: false }),
    insurancePlanId: Property.ShortText({ displayName: 'Insurance Plan ID', required: false }),
    visitType: Property.StaticDropdown({
      displayName: 'Visit Type',
      required: false,
      options: { options: [
        { label: 'All', value: 'all' },
        { label: 'In Person', value: 'in_person' },
        { label: 'Video Visit', value: 'video_visit' },
      ] },
    }),
    maxDistanceToPatientMi: Property.Number({ displayName: 'Max Distance To Patient Miles', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 0 }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      zipCode: string
      specialtyId?: string
      visitReasonId?: string
      insurancePlanId?: string
      visitType?: string
      maxDistanceToPatientMi?: number
      page?: number
      pageSize?: number
    }
    return zocdocRequest(context.auth, '/v1/provider_locations', {
      query: {
        zip_code: props.zipCode,
        specialty_id: props.specialtyId,
        visit_reason_id: props.visitReasonId,
        insurance_plan_id: props.insurancePlanId,
        visit_type: props.visitType,
        max_distance_to_patient_mi: props.maxDistanceToPatientMi,
        page: props.page ?? 0,
        page_size: props.pageSize ?? 25,
      },
    })
  },
})

const getProviderLocationAction = createAction({
  name: 'get_provider_location',
  displayName: 'Get Provider Location',
  description: 'Get one Zocdoc provider-location by provider_location_id.',
  requireAuth: true,
  props: {
    providerLocationId: Property.ShortText({ displayName: 'Provider Location ID', required: true }),
    insurancePlanId: Property.ShortText({ displayName: 'Insurance Plan ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { providerLocationId: string; insurancePlanId?: string }
    return zocdocRequest(context.auth, `/v1/provider_locations/${encodeURIComponent(props.providerLocationId)}`, {
      query: { insurance_plan_id: props.insurancePlanId },
    })
  },
})

const listAvailabilityAction = createAction({
  name: 'list_availability',
  displayName: 'List Availability',
  description: 'Retrieve Zocdoc availability for one or more provider-location IDs.',
  requireAuth: true,
  props: {
    providerLocationIds: Property.LongText({ displayName: 'Provider Location IDs', description: 'Comma- or newline-separated provider_location_id values.', required: true }),
    visitReasonId: Property.ShortText({ displayName: 'Visit Reason ID', required: true }),
    patientType: Property.StaticDropdown({
      displayName: 'Patient Type',
      required: true,
      options: { options: [{ label: 'New', value: 'new' }, { label: 'Existing', value: 'existing' }] },
    }),
    startDate: Property.ShortText({ displayName: 'Start Date In Provider Local Time', description: 'YYYY-MM-DD.', required: false }),
    endDate: Property.ShortText({ displayName: 'End Date In Provider Local Time', description: 'YYYY-MM-DD. Must be 30 days or less after start.', required: false }),
    publishedContext: Property.ShortText({ displayName: 'Published Context', required: false }),
    insurancePlanId: Property.ShortText({ displayName: 'Insurance Plan ID', required: false }),
    insuranceCarrierId: Property.ShortText({ displayName: 'Insurance Carrier ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      providerLocationIds: string
      visitReasonId: string
      patientType: string
      startDate?: string
      endDate?: string
      publishedContext?: string
      insurancePlanId?: string
      insuranceCarrierId?: string
    }
    return zocdocRequest(context.auth, '/v1/provider_locations/availability', {
      query: {
        provider_location_ids: csv(props.providerLocationIds),
        visit_reason_id: props.visitReasonId,
        patient_type: props.patientType,
        start_date_in_provider_local_time: props.startDate,
        end_date_in_provider_local_time: props.endDate,
        published_context: props.publishedContext,
        insurance_plan_id: props.insurancePlanId,
        insurance_carrier_id: props.insuranceCarrierId,
      },
    })
  },
})

const bookAppointmentAction = createAction({
  name: 'book_appointment',
  displayName: 'Book Appointment',
  description: 'Book a Zocdoc appointment using an exact availability start_time and patient payload.',
  requireAuth: true,
  props: {
    startTime: Property.ShortText({ displayName: 'Start Time', description: 'ISO-8601 with timezone offset from availability.', required: true }),
    visitReasonId: Property.ShortText({ displayName: 'Visit Reason ID', required: true }),
    providerLocationId: Property.ShortText({ displayName: 'Provider Location ID', required: true }),
    patient: Property.Json({ displayName: 'Patient', description: 'Zocdoc Patient object with required demographics/address and optional insurance.', required: true }),
    patientType: Property.StaticDropdown({
      displayName: 'Patient Type',
      required: true,
      options: { options: [{ label: 'New', value: 'new' }, { label: 'Existing', value: 'existing' }] },
    }),
    notes: Property.ShortText({ displayName: 'Notes', description: 'Patient notes, maximum 100 characters per Zocdoc docs.', required: false }),
    additionalData: Property.Json({ displayName: 'Additional Appointment Data', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      startTime: string
      visitReasonId: string
      providerLocationId: string
      patient: unknown
      patientType: string
      notes?: string
      additionalData?: unknown
    }
    return zocdocRequest(context.auth, '/v1/appointments', {
      method: 'POST',
      body: {
        appointment_type: 'providers',
        data: {
          ...(parseJsonObject(props.additionalData, 'Additional Appointment Data') ?? {}),
          start_time: props.startTime,
          visit_reason_id: props.visitReasonId,
          provider_location_id: props.providerLocationId,
          patient: parseJsonObject(props.patient, 'Patient'),
          patient_type: props.patientType,
          notes: props.notes,
        },
      },
    })
  },
})

const rescheduleAppointmentAction = createAction({
  name: 'reschedule_appointment',
  displayName: 'Reschedule Appointment',
  description: 'Request a Zocdoc appointment reschedule with an exact appointment ID and new start time.',
  requireAuth: true,
  props: {
    appointmentId: Property.ShortText({ displayName: 'Appointment ID', required: true }),
    startTime: Property.ShortText({ displayName: 'Start Time', description: 'ISO-8601 date-time.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { appointmentId: string; startTime: string }
    return zocdocRequest(context.auth, '/v1/appointments/reschedule', {
      method: 'POST',
      body: { appointment_id: props.appointmentId, start_time: props.startTime },
    })
  },
})

const cancelAppointmentAction = createAction({
  name: 'cancel_appointment',
  displayName: 'Cancel Appointment',
  description: 'Cancel a Zocdoc appointment by exact appointment ID.',
  requireAuth: true,
  props: {
    appointmentId: Property.ShortText({ displayName: 'Appointment ID', required: true }),
    cancellationReasonType: Property.ShortText({ displayName: 'Cancellation Reason Type', required: false }),
    cancellationReason: Property.ShortText({ displayName: 'Cancellation Reason', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { appointmentId: string; cancellationReasonType?: string; cancellationReason?: string }
    return zocdocRequest(context.auth, '/v1/appointments/cancel', {
      method: 'POST',
      body: compact({
        appointment_id: props.appointmentId,
        cancellation_reason_type: props.cancellationReasonType,
        cancellation_reason: props.cancellationReason,
      }),
    })
  },
})

const appointmentWebhookReceivedTrigger = createTrigger({
  name: 'appointment_webhook_received',
  displayName: 'Appointment Webhook Received',
  description: 'Receive Zocdoc appointment webhook payloads configured by Zocdoc. Signature verification is not claimed without raw-body access.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {},
  sampleData: {
    event_type: 'appointment_updated',
    data: {
      data_type: 'appointment_data',
      appointment_data: {
        appointment_id: '62g4ar44-1yv9-0931-dl3t-e9c2174kks09',
        appointment_update_type: 'updated',
      },
    },
  },
  async onEnable(context) {
    await context.store.put('zocdocWebhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('zocdocWebhookUrl')
  },
  async run(context) {
    const headers = (context.payload as { headers?: Record<string, string> }).headers ?? {}
    return [{
      ...(context.payload.body as JsonObject),
      _zocdoc_signature_present: Boolean(headers['webhook-signature'] || headers['Webhook-Signature']),
      _zocdoc_signature_verified: false,
    }]
  },
})

export const zocdoc = createPiece({
  displayName: 'Zocdoc',
  description: 'Healthcare appointment booking APIs for provider search, availability, booking, rescheduling, cancellation, and appointment webhooks.',
  logoUrl: 'https://weavz.io/integrations/zocdoc.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.CustomAuth({
    displayName: 'Zocdoc Bearer Token',
    description: 'Short-lived Zocdoc OAuth bearer token. Native client-credentials token exchange is tracked as a Weavz auth gap because Zocdoc requires an audience token-body field.',
    required: true,
    props: {
      accessToken: PieceAuth.SecretText({
        displayName: 'Access Token',
        description: 'Bearer token from Zocdoc OAuth.',
        required: true,
      }),
      environment: Property.StaticDropdown({
        displayName: 'Environment',
        required: true,
        defaultValue: 'production',
        options: { options: [{ label: 'Production', value: 'production' }, { label: 'Sandbox', value: 'sandbox' }] },
      }),
    },
  }),
  actions: [
    listReferenceNpisAction,
    listProvidersAction,
    searchProviderLocationsAction,
    getProviderLocationAction,
    listAvailabilityAction,
    bookAppointmentAction,
    rescheduleAppointmentAction,
    cancelAppointmentAction,
  ],
  triggers: [appointmentWebhookReceivedTrigger],
})
