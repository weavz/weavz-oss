import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type DaySmartVetAuth = { domain: string; apiKey: string; bearerToken: string; xApiKey: string }
type JsonObject = Record<string, unknown>

const auth = PieceAuth.CustomAuth({
  displayName: 'DaySmart Vet API Credentials',
  description: 'Use the DaySmart Vet API domain, path API key, bearer token, and x-api-key issued for the clinic API.',
  required: true,
  props: {
    domain: Property.ShortText({ displayName: 'Domain', description: 'API host, for example sandbox.vettersoftware.com.', required: true }),
    apiKey: PieceAuth.SecretText({ displayName: 'Path API Key', required: true }),
    bearerToken: PieceAuth.SecretText({ displayName: 'Bearer Token', required: true }),
    xApiKey: PieceAuth.SecretText({ displayName: 'x-api-key', required: true }),
  },
})

function getAuth(authInput: unknown): DaySmartVetAuth {
  const props = customAuthProps<DaySmartVetAuth>(authInput, 'DaySmart Vet authentication')
  const host = props.domain.trim().replace(/^https?:\/\//, '').replace(/\/+$/, '')
  if (!host) throw new Error('DaySmart Vet domain is required.')
  return { ...props, domain: host }
}

function parseJson(value: unknown, label: string): JsonObject {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  if (typeof value === 'string' && value.trim()) {
    const parsed = JSON.parse(value) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as JsonObject
  }
  throw new Error(`${label} must be a JSON object.`)
}

function qs(params: Record<string, unknown>) {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== '') search.set(key, String(value))
  const out = search.toString()
  return out ? `?${out}` : ''
}

async function request(authInput: unknown, path: string, method = 'GET', body?: JsonObject) {
  const value = getAuth(authInput)
  const response = await fetch(`https://${value.domain}/api/1.0.0/${encodeURIComponent(value.apiKey)}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${value.bearerToken}`,
      'x-api-key': value.xApiKey,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok) throw new Error(`DaySmart Vet API error (${response.status}): ${text || response.statusText}`)
  return data
}

const listAppointments = createAction({
  name: 'list_appointments',
  displayName: 'List Appointments',
  description: 'List DaySmart Vet appointment census records for a date/update window.',
  requireAuth: true,
  props: {
    start: Property.ShortText({ displayName: 'Start', description: 'ISO 8601 timestamp.', required: false }),
    end: Property.ShortText({ displayName: 'End', description: 'ISO 8601 timestamp.', required: false }),
    updateAt: Property.ShortText({ displayName: 'Updated At', description: 'ISO 8601 timestamp.', required: false }),
    timezone: Property.ShortText({ displayName: 'Timezone', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 20 }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return request(context.auth, `/census${qs({ ...props, perPage: Math.min(200, Number(props.perPage ?? 20)) })}`)
  },
})

const updateAppointmentStatus = createAction({
  name: 'update_appointment_status',
  displayName: 'Update Appointment Status',
  description: 'Update a DaySmart Vet appointment status, including cancellation or no-show reason where required.',
  requireAuth: true,
  props: {
    appointmentId: Property.ShortText({ displayName: 'Appointment ID', required: true }),
    status: Property.Number({ displayName: 'Status', required: true }),
    date: Property.ShortText({ displayName: 'Confirmation Date', required: false }),
    reason: Property.Number({ displayName: 'Cancellation Reason', required: false }),
    updateBy: Property.ShortText({ displayName: 'Updated By Staff ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return request(context.auth, `/appointments/${encodeURIComponent(String(props.appointmentId))}`, 'PUT', parseJson({
      status: props.status,
      date: props.date,
      reason: props.reason,
      updateBy: props.updateBy,
    }, 'Appointment Status'))
  },
})

function jsonPost(name: string, display: string, path: string) {
  return createAction({
    name,
    displayName: display,
    description: `${display} using a DaySmart Vet documented JSON request body.`,
    requireAuth: true,
    props: { body: Property.Json({ displayName: 'Body', required: true }) },
    async run(context) {
      return request(context.auth, path, 'POST', parseJson((context.propsValue as { body: unknown }).body, 'Body'))
    },
  })
}

export const daysmartVet = createPiece({
  displayName: 'DaySmart Vet',
  description: 'DaySmart Vet practice operations API for appointment census and clinic workflow updates.',
  auth,
  minimumSupportedRelease: '0.36.1',
  logoUrl: 'https://cdn.activepieces.com/pieces/daysmart-vet.png',
  categories: [PieceCategory.PRODUCTIVITY],
  authors: ['weavz'],
  actions: [
    listAppointments,
    updateAppointmentStatus,
    jsonPost('create_client', 'Create Client', '/clients'),
    jsonPost('create_patient', 'Create Patient', '/patients'),
    jsonPost('create_appointment', 'Create Appointment', '/appointments'),
  ],
  triggers: [],
})
