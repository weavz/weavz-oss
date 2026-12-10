import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { oauthAccessToken } from '../auth-helpers'

type JsonObject = Record<string, unknown>
type HttpMethod = 'GET' | 'POST' | 'PATCH' | 'DELETE'
type QueryValue = string | number | boolean | undefined | null

const BASE_URL = 'https://developer.digitail.io/api/v1'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function parseJsonObject(value: unknown, fieldName: string): JsonObject {
  if (!hasValue(value)) return {}
  if (typeof value === 'string') {
    const parsed = JSON.parse(value)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as JsonObject
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  throw new Error(`${fieldName} must be a JSON object.`)
}

function appendQuery(path: string, query?: Record<string, QueryValue>): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) {
    if (hasValue(value)) params.set(key, String(value))
  }
  const queryString = params.toString()
  return queryString ? `${path}?${queryString}` : path
}

function compact(values: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => hasValue(value)))
}

async function digitailRequest(auth: unknown, path: string, method: HttpMethod = 'GET', body?: JsonObject) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${oauthAccessToken(auth, 'Digitail OAuth access token')}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Digitail API error (${response.status}): ${text || response.statusText}`)
  return data
}

function extractRecords(result: unknown): JsonObject[] {
  if (Array.isArray(result)) return result as JsonObject[]
  if (!result || typeof result !== 'object') return []
  const record = result as JsonObject
  return Array.isArray(record.data) ? record.data as JsonObject[] : []
}

function recordTimestamp(record: JsonObject): number {
  for (const key of ['updated at', 'updated_at', 'created at', 'created_at', 'datetime start utc', 'datetime']) {
    const value = record[key]
    if (typeof value === 'string' || typeof value === 'number') {
      const time = new Date(String(value).replace(' ', 'T')).getTime()
      if (!Number.isNaN(time)) return time
    }
  }
  return 0
}

const getMeAction = createAction({
  name: 'get_logged_in_vet',
  displayName: 'Get Logged-In Vet',
  description: 'Get the Digitail vet profile and current clinic for the connected OAuth user.',
  requireAuth: true,
  props: {},
  async run(context) {
    return digitailRequest(context.auth, '/auth/me')
  },
})

const listPetsAction = createAction({
  name: 'list_pets',
  displayName: 'List Pets',
  description: 'List Digitail pets with bounded pagination and optional documented filters.',
  requireAuth: true,
  props: {
    clinicId: Property.Number({ displayName: 'Clinic ID', required: false }),
    query: Property.ShortText({ displayName: 'Search Query', required: false }),
    date: Property.ShortText({ displayName: 'Date Filter', description: 'Provider-supported date filter when enabled for this endpoint.', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { clinicId?: number; query?: string; date?: string; page?: number }
    return digitailRequest(context.auth, appendQuery('/pets', {
      'filter[clinic id]': props.clinicId,
      'filter[query]': props.query,
      'filter[date]': props.date,
      page: Math.max(1, Number(props.page ?? 1)),
    }))
  },
})

const getPetAction = createAction({
  name: 'get_pet',
  displayName: 'Get Pet',
  description: 'Retrieve one Digitail pet by ID.',
  requireAuth: true,
  props: {
    petId: Property.Number({ displayName: 'Pet ID', required: true }),
  },
  async run(context) {
    const { petId } = context.propsValue as unknown as { petId: number }
    return digitailRequest(context.auth, `/pets/${petId}`)
  },
})

const updatePetAction = createAction({
  name: 'update_pet',
  displayName: 'Update Pet',
  description: 'Update a Digitail pet by exact ID using documented pet fields.',
  requireAuth: true,
  props: {
    petId: Property.Number({ displayName: 'Pet ID', required: true }),
    body: Property.Json({ displayName: 'Pet Update Body', required: true }),
  },
  async run(context) {
    const { petId, body } = context.propsValue as unknown as { petId: number; body: unknown }
    return digitailRequest(context.auth, `/pets/${petId}`, 'PATCH', parseJsonObject(body, 'Pet Update Body'))
  },
})

const listPetParentsAction = createAction({
  name: 'list_pet_parents',
  displayName: 'List Pet Parents',
  description: 'List Digitail pet parents with bounded pagination and optional query/clinic filters.',
  requireAuth: true,
  props: {
    clinicId: Property.Number({ displayName: 'Clinic ID', required: false }),
    query: Property.ShortText({ displayName: 'Search Query', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { clinicId?: number; query?: string; page?: number }
    return digitailRequest(context.auth, appendQuery('/pet-parents', {
      'filter[clinic id]': props.clinicId,
      'filter[query]': props.query,
      page: Math.max(1, Number(props.page ?? 1)),
    }))
  },
})

const getPetParentAction = createAction({
  name: 'get_pet_parent',
  displayName: 'Get Pet Parent',
  description: 'Retrieve one Digitail pet parent/client by ID.',
  requireAuth: true,
  props: {
    petParentId: Property.Number({ displayName: 'Pet Parent ID', required: true }),
  },
  async run(context) {
    const { petParentId } = context.propsValue as unknown as { petParentId: number }
    return digitailRequest(context.auth, `/pet-parents/${petParentId}`)
  },
})

const createPetParentAction = createAction({
  name: 'create_pet_parent',
  displayName: 'Create Pet Parent',
  description: 'Create a Digitail pet parent/client.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'First Name', required: true }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: true }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    phone: Property.ShortText({ displayName: 'Phone', required: false }),
    additionalFields: Property.Json({ displayName: 'Additional Pet Parent Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      name: string
      lastName: string
      email?: string
      phone?: string
      additionalFields?: unknown
    }
    return digitailRequest(context.auth, '/pet-parents', 'POST', {
      name: props.name,
      'last name': props.lastName,
      email: props.email,
      phone: props.phone,
      ...parseJsonObject(props.additionalFields, 'Additional Pet Parent Fields'),
    })
  },
})

const updatePetParentAction = createAction({
  name: 'update_pet_parent',
  displayName: 'Update Pet Parent',
  description: 'Update a Digitail pet parent/client by exact ID.',
  requireAuth: true,
  props: {
    petParentId: Property.Number({ displayName: 'Pet Parent ID', required: true }),
    body: Property.Json({ displayName: 'Pet Parent Update Body', required: true }),
  },
  async run(context) {
    const { petParentId, body } = context.propsValue as unknown as { petParentId: number; body: unknown }
    return digitailRequest(context.auth, `/pet-parents/${petParentId}`, 'PATCH', parseJsonObject(body, 'Pet Parent Update Body'))
  },
})

const listAppointmentsAction = createAction({
  name: 'list_appointments',
  displayName: 'List Appointments',
  description: 'List Digitail appointments with optional clinic, date, pet, status, and pagination filters.',
  requireAuth: true,
  props: {
    clinicId: Property.Number({ displayName: 'Clinic ID', required: false }),
    petId: Property.Number({ displayName: 'Pet ID', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    date: Property.ShortText({ displayName: 'Date Filter', description: 'Date filter accepted by Digitail for appointment searches.', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { clinicId?: number; petId?: number; status?: string; date?: string; page?: number }
    return digitailRequest(context.auth, appendQuery('/appointments', {
      'filter[clinic id]': props.clinicId,
      'filter[pet id]': props.petId,
      'filter[status]': props.status,
      'filter[date]': props.date,
      page: Math.max(1, Number(props.page ?? 1)),
    }))
  },
})

const getAppointmentAction = createAction({
  name: 'get_appointment',
  displayName: 'Get Appointment',
  description: 'Retrieve one Digitail appointment by ID.',
  requireAuth: true,
  props: {
    appointmentId: Property.Number({ displayName: 'Appointment ID', required: true }),
  },
  async run(context) {
    const { appointmentId } = context.propsValue as unknown as { appointmentId: number }
    return digitailRequest(context.auth, `/appointments/${appointmentId}`)
  },
})

const createAppointmentAction = createAction({
  name: 'create_appointment',
  displayName: 'Create Appointment',
  description: 'Create a Digitail appointment using the documented appointment request body.',
  requireAuth: true,
  props: {
    petId: Property.Number({ displayName: 'Pet ID', required: true }),
    clinicId: Property.Number({ displayName: 'Clinic ID', required: true }),
    vetId: Property.Number({ displayName: 'Vet ID', required: false }),
    datetimeStartUtc: Property.ShortText({ displayName: 'Start Date-Time UTC', description: 'ISO 8601 date-time.', required: true }),
    datetimeEndUtc: Property.ShortText({ displayName: 'End Date-Time UTC', description: 'ISO 8601 date-time.', required: false }),
    visitTypeId: Property.Number({ displayName: 'Visit Type ID', required: false }),
    observations: Property.LongText({ displayName: 'Observations', required: false }),
    additionalFields: Property.Json({ displayName: 'Additional Appointment Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      petId: number
      clinicId: number
      vetId?: number
      datetimeStartUtc: string
      datetimeEndUtc?: string
      visitTypeId?: number
      observations?: string
      additionalFields?: unknown
    }
    return digitailRequest(context.auth, '/appointments', 'POST', compact({
      'pet id': props.petId,
      'clinic id': props.clinicId,
      'vet id': props.vetId,
      'datetime start utc': props.datetimeStartUtc,
      'datetime end utc': props.datetimeEndUtc,
      'visit type id': props.visitTypeId,
      observations: props.observations,
      ...parseJsonObject(props.additionalFields, 'Additional Appointment Fields'),
    }))
  },
})

const updateAppointmentAction = createAction({
  name: 'update_appointment',
  displayName: 'Update Appointment',
  description: 'Update a Digitail appointment by exact ID.',
  requireAuth: true,
  props: {
    appointmentId: Property.Number({ displayName: 'Appointment ID', required: true }),
    body: Property.Json({ displayName: 'Appointment Update Body', required: true }),
  },
  async run(context) {
    const { appointmentId, body } = context.propsValue as unknown as { appointmentId: number; body: unknown }
    return digitailRequest(context.auth, `/appointments/${appointmentId}`, 'PATCH', parseJsonObject(body, 'Appointment Update Body'))
  },
})

const listPetPrescriptionsAction = createAction({
  name: 'list_pet_prescriptions',
  displayName: 'List Pet Prescriptions',
  description: 'List prescriptions for a Digitail pet.',
  requireAuth: true,
  props: {
    petId: Property.Number({ displayName: 'Pet ID', required: true }),
    clinicId: Property.Number({ displayName: 'Clinic ID', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { petId: number; clinicId?: number; status?: string; page?: number }
    return digitailRequest(context.auth, appendQuery(`/pets/${props.petId}/prescriptions`, {
      'filter[clinic id]': props.clinicId,
      'filter[status]': props.status,
      page: Math.max(1, Number(props.page ?? 1)),
    }))
  },
})

const createPrescriptionRefillAction = createAction({
  name: 'create_prescription_refill',
  displayName: 'Create Prescription Refill',
  description: 'Create a refill record for a Digitail prescription.',
  requireAuth: true,
  props: {
    prescriptionId: Property.Number({ displayName: 'Prescription ID', required: true }),
    recordId: Property.Number({ displayName: 'Record ID', required: true }),
    vetId: Property.Number({ displayName: 'Vet ID', required: true }),
    refilledAt: Property.ShortText({ displayName: 'Refilled At', description: 'Date or date-time accepted by Digitail.', required: true }),
    internalNotes: Property.LongText({ displayName: 'Internal Notes', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      prescriptionId: number
      recordId: number
      vetId: number
      refilledAt: string
      internalNotes?: string
    }
    return digitailRequest(context.auth, `/prescriptions/${props.prescriptionId}/refills`, 'POST', compact({
      'record id': props.recordId,
      'vet id': props.vetId,
      'refilled at': props.refilledAt,
      'internal notes': props.internalNotes,
    }))
  },
})

const appointmentsCreatedOrUpdatedTrigger = createTrigger({
  name: 'appointments_created_or_updated',
  displayName: 'Appointments Created or Updated',
  description: 'Poll Digitail appointments and emit records changed after the initial baseline. Digitail does not provide webhooks.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    clinicId: Property.Number({ displayName: 'Clinic ID', required: false }),
    date: Property.ShortText({ displayName: 'Date Filter', required: false }),
  },
  sampleData: { id: 1, 'datetime start utc': '2026-06-22T09:00:00.000000Z', 'updated at': '2026-06-22 09:15:00' },
  async onEnable(context) {
    await context.store.put('digitail:appointments:lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('digitail:appointments:lastPoll')
  },
  async run(context) {
    const lastPoll = (await context.store.get('digitail:appointments:lastPoll') as string) || new Date().toISOString()
    const props = context.propsValue as unknown as { clinicId?: number; date?: string }
    const result = await digitailRequest(context.auth, appendQuery('/appointments', {
      'filter[clinic id]': props.clinicId,
      'filter[date]': props.date,
      page: 1,
    }))
    await context.store.put('digitail:appointments:lastPoll', new Date().toISOString())
    const since = new Date(lastPoll).getTime()
    return extractRecords(result).filter(record => recordTimestamp(record) > since)
  },
})

export const digitail = createPiece({
  displayName: 'Digitail',
  description: 'Veterinary practice management API for clinics, pets, pet parents, appointments, prescriptions, and clinic communication.',
  logoUrl: 'https://weavz.io/integrations/digitail.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.OAuth2({
    displayName: 'Digitail OAuth',
    description: 'Connect Digitail with OAuth 2.0 authorization code + PKCE. API access must be approved by Digitail.',
    required: true,
    authUrl: 'https://vet.digitail.io/oauth/authorize',
    tokenUrl: 'https://vet.digitail.io/oauth/token',
    scope: [],
    pkce: true,
  }),
  actions: [
    getMeAction,
    listPetsAction,
    getPetAction,
    updatePetAction,
    listPetParentsAction,
    getPetParentAction,
    createPetParentAction,
    updatePetParentAction,
    listAppointmentsAction,
    getAppointmentAction,
    createAppointmentAction,
    updateAppointmentAction,
    listPetPrescriptionsAction,
    createPrescriptionRefillAction,
  ],
  triggers: [appointmentsCreatedOrUpdatedTrigger],
})
