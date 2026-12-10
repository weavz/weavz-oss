import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

const endpoints = {
  production: 'https://api.vetspire.com/graphql',
  staging: 'https://api.staging.vetspire.com/graphql',
  sandbox: 'https://api.sandbox.vetspire.com/graphql',
} as const

function endpointFor(environment?: string): string {
  if (environment === 'staging') return endpoints.staging
  if (environment === 'sandbox') return endpoints.sandbox
  return endpoints.production
}

function parseJsonObject(value: unknown, fieldName: string): JsonObject {
  if (value === undefined || value === null || value === '') return {}
  if (typeof value === 'string') {
    const parsed = JSON.parse(value)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as JsonObject
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  throw new Error(`${fieldName} must be a JSON object.`)
}

async function vetspireGraphql(apiKey: string, environment: string | undefined, query: string, variables?: JsonObject) {
  const response = await fetch(endpointFor(environment), {
    method: 'POST',
    headers: {
      Authorization: apiKey.trim(),
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ query, variables: variables ?? {} }),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok || Array.isArray(data.errors)) {
    throw new Error(`Vetspire GraphQL error (${response.status}): ${text || response.statusText}`)
  }
  return data
}

function getAuth(auth: unknown): string {
  if (typeof auth === 'string' && auth.trim()) return auth.trim()
  if (auth && typeof auth === 'object' && 'secret_text' in auth && typeof (auth as { secret_text?: unknown }).secret_text === 'string') {
    return String((auth as { secret_text: string }).secret_text).trim()
  }
  throw new Error('Vetspire API key is required.')
}

function extractRecords(result: unknown, key: string): JsonObject[] {
  if (!result || typeof result !== 'object') return []
  const data = (result as { data?: JsonObject }).data
  const value = data?.[key]
  return Array.isArray(value) ? value as JsonObject[] : []
}

function recordTimestamp(record: JsonObject): number {
  for (const key of ['updatedAt', 'insertedAt', 'createdAt', 'date', 'startTime']) {
    const value = record[key]
    if (typeof value === 'string' || typeof value === 'number') {
      const time = new Date(value).getTime()
      if (!Number.isNaN(time)) return time
    }
  }
  return 0
}

const environmentProp = Property.StaticDropdown({
  displayName: 'Environment',
  required: false,
  defaultValue: 'production',
  options: {
    options: [
      { label: 'Production', value: 'production' },
      { label: 'Staging', value: 'staging' },
      { label: 'Sandbox', value: 'sandbox' },
    ],
  },
})

const orgFields = 'id name'
const clientFields = 'id name givenName familyName email billingEmail isActive primaryLocationId insertedAt updatedAt'
const patientFields = 'id name species breed sex dateOfBirth clientId isActive insertedAt updatedAt'
const appointmentFields = 'id status date startTime endTime clientId patientId providerId locationId insertedAt updatedAt'

const getOrganizationAction = createAction({
  name: 'get_organization',
  displayName: 'Get Organization',
  description: 'Verify the Vetspire API key and return basic organization information.',
  requireAuth: true,
  props: { environment: environmentProp },
  async run(context) {
    const { environment } = context.propsValue as unknown as { environment?: string }
    return vetspireGraphql(getAuth(context.auth), environment, `query GetOrganization { org { ${orgFields} } }`)
  },
})

const listClientsAction = createAction({
  name: 'list_clients',
  displayName: 'List Clients',
  description: 'List Vetspire clients using the documented getClients query and narrow default fields.',
  requireAuth: true,
  props: {
    environment: environmentProp,
    active: Property.Checkbox({ displayName: 'Active Only', required: false, defaultValue: true }),
    limit: Property.Number({ displayName: 'Limit', required: true, defaultValue: 50 }),
    includePatients: Property.Checkbox({ displayName: 'Include Patient IDs/Names', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { environment?: string; active?: boolean; limit?: number; includePatients?: boolean }
    return vetspireGraphql(getAuth(context.auth), props.environment, `query ListClients($active: Boolean, $limit: Int!) {
      getClients(active: $active, limit: $limit) {
        ${clientFields}
        ${props.includePatients ? 'patients { id name }' : ''}
      }
    }`, {
      active: props.active ?? true,
      limit: Math.max(1, Math.min(100, Number(props.limit ?? 50))),
    })
  },
})

const getClientAction = createAction({
  name: 'get_client',
  displayName: 'Get Client',
  description: 'Get a Vetspire client by ID through the documented GraphQL API.',
  requireAuth: true,
  props: {
    environment: environmentProp,
    clientId: Property.ShortText({ displayName: 'Client ID', required: true }),
    includePatients: Property.Checkbox({ displayName: 'Include Patient IDs/Names', required: false, defaultValue: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { environment?: string; clientId: string; includePatients?: boolean }
    return vetspireGraphql(getAuth(context.auth), props.environment, `query GetClient($id: ID!) {
      getClient(id: $id) {
        ${clientFields}
        ${props.includePatients ? 'patients { id name }' : ''}
      }
    }`, { id: props.clientId })
  },
})

const listPatientsAction = createAction({
  name: 'list_patients',
  displayName: 'List Patients',
  description: 'List Vetspire patients with bounded pagination and narrow default fields.',
  requireAuth: true,
  props: {
    environment: environmentProp,
    active: Property.Checkbox({ displayName: 'Active Only', required: false, defaultValue: true }),
    limit: Property.Number({ displayName: 'Limit', required: true, defaultValue: 50 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { environment?: string; active?: boolean; limit?: number }
    return vetspireGraphql(getAuth(context.auth), props.environment, `query ListPatients($active: Boolean, $limit: Int!) {
      getPatients(active: $active, limit: $limit) { ${patientFields} }
    }`, {
      active: props.active ?? true,
      limit: Math.max(1, Math.min(100, Number(props.limit ?? 50))),
    })
  },
})

const getPatientAction = createAction({
  name: 'get_patient',
  displayName: 'Get Patient',
  description: 'Get a Vetspire patient by ID through the documented GraphQL API.',
  requireAuth: true,
  props: {
    environment: environmentProp,
    patientId: Property.ShortText({ displayName: 'Patient ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { environment?: string; patientId: string }
    return vetspireGraphql(getAuth(context.auth), props.environment, `query GetPatient($id: ID!) {
      getPatient(id: $id) { ${patientFields} }
    }`, { id: props.patientId })
  },
})

const listAppointmentsAction = createAction({
  name: 'list_appointments',
  displayName: 'List Appointments',
  description: 'List Vetspire appointments in a date window with narrow default fields.',
  requireAuth: true,
  props: {
    environment: environmentProp,
    startDate: Property.ShortText({ displayName: 'Start Date', description: 'YYYY-MM-DD.', required: true }),
    endDate: Property.ShortText({ displayName: 'End Date', description: 'YYYY-MM-DD.', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: true, defaultValue: 50 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { environment?: string; startDate: string; endDate: string; limit?: number }
    return vetspireGraphql(getAuth(context.auth), props.environment, `query ListAppointments($startDate: Date!, $endDate: Date!, $limit: Int!) {
      getAppointments(startDate: $startDate, endDate: $endDate, limit: $limit) { ${appointmentFields} }
    }`, {
      startDate: props.startDate,
      endDate: props.endDate,
      limit: Math.max(1, Math.min(100, Number(props.limit ?? 50))),
    })
  },
})

const getAppointmentAction = createAction({
  name: 'get_appointment',
  displayName: 'Get Appointment',
  description: 'Get a Vetspire appointment by ID through the documented GraphQL API.',
  requireAuth: true,
  props: {
    environment: environmentProp,
    appointmentId: Property.ShortText({ displayName: 'Appointment ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { environment?: string; appointmentId: string }
    return vetspireGraphql(getAuth(context.auth), props.environment, `query GetAppointment($id: ID!) {
      getAppointment(id: $id) { ${appointmentFields} }
    }`, { id: props.appointmentId })
  },
})

const createOrUpdateClientAction = createAction({
  name: 'create_or_update_client',
  displayName: 'Create or Update Client',
  description: 'Run Vetspire client create/update mutation with a typed ClientInput body.',
  requireAuth: true,
  props: {
    environment: environmentProp,
    input: Property.Json({ displayName: 'ClientInput', description: 'Vetspire ClientInput body from the official schema.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { environment?: string; input: unknown }
    return vetspireGraphql(getAuth(context.auth), props.environment, `mutation CreateOrUpdateClient($input: ClientInput!) {
      createOrUpdateClient(input: $input) { ${clientFields} }
    }`, { input: parseJsonObject(props.input, 'ClientInput') })
  },
})

const createOrUpdatePatientAction = createAction({
  name: 'create_or_update_patient',
  displayName: 'Create or Update Patient',
  description: 'Run Vetspire patient create/update mutation with a typed PatientInput body.',
  requireAuth: true,
  props: {
    environment: environmentProp,
    input: Property.Json({ displayName: 'PatientInput', description: 'Vetspire PatientInput body from the official schema.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { environment?: string; input: unknown }
    return vetspireGraphql(getAuth(context.auth), props.environment, `mutation CreateOrUpdatePatient($input: PatientInput!) {
      createOrUpdatePatient(input: $input) { ${patientFields} }
    }`, { input: parseJsonObject(props.input, 'PatientInput') })
  },
})

const clientsCreatedOrUpdatedTrigger = createTrigger({
  name: 'clients_created_or_updated',
  displayName: 'Clients Created or Updated',
  description: 'Poll Vetspire clients and emit records changed after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: { environment: environmentProp },
  sampleData: { id: '1', name: 'Jane Patel', updatedAt: '2026-06-22T09:00:00Z' },
  async onEnable(context) {
    await context.store.put('vetspire:clients:lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('vetspire:clients:lastPoll')
  },
  async run(context) {
    const props = context.propsValue as unknown as { environment?: string }
    const lastPoll = (await context.store.get('vetspire:clients:lastPoll') as string) || new Date().toISOString()
    const result = await vetspireGraphql(getAuth(context.auth), props.environment, `query ListClients($active: Boolean, $limit: Int!) {
      getClients(active: $active, limit: $limit) { ${clientFields} }
    }`, { active: true, limit: 100 })
    await context.store.put('vetspire:clients:lastPoll', new Date().toISOString())
    const since = new Date(lastPoll).getTime()
    return extractRecords(result, 'getClients').filter(record => recordTimestamp(record) > since)
  },
})

export const vetspire = createPiece({
  displayName: 'Vetspire',
  description: 'GraphQL veterinary practice management API for clients, patients, appointments, billing, and clinical workflows.',
  logoUrl: 'https://weavz.io/integrations/vetspire.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.SecretText({
    displayName: 'Vetspire API Key',
    description: 'Vetspire API key generated from More > Admin > Integrations > API Keys.',
    required: true,
  }),
  actions: [
    getOrganizationAction,
    listClientsAction,
    getClientAction,
    listPatientsAction,
    getPatientAction,
    listAppointmentsAction,
    getAppointmentAction,
    createOrUpdateClientAction,
    createOrUpdatePatientAction,
  ],
  triggers: [clientsCreatedOrUpdatedTrigger],
})
