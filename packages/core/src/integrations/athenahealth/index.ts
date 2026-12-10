import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type AthenaAuth = { clientId: string; clientSecret: string; practiceId: string }

const TOKEN_URL = 'https://api.preview.platform.athenahealth.com/oauth2/v1/token'

async function getAthenaToken(auth: AthenaAuth): Promise<string> {
  const credentials = btoa(`${auth.clientId}:${auth.clientSecret}`)
  const response = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: {
      'Authorization': `Basic ${credentials}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials',
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Athenahealth auth error (${response.status}): ${error}`)
  }
  const data = await response.json() as { access_token: string }
  return data.access_token
}

async function athenaRequest(auth: AthenaAuth, path: string, method = 'GET', body?: Record<string, unknown>) {
  const token = await getAthenaToken(auth)
  const baseUrl = `https://api.preview.platform.athenahealth.com/v1/${auth.practiceId}`
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Athenahealth API error (${response.status}): ${error}`)
  }
  return response.json()
}

const listPatientsAction = createAction({
  name: 'list_patients',
  displayName: 'List Patients',
  description: 'Search for patients in Athenahealth',
  requireAuth: true,
  props: {
    firstName: Property.ShortText({ displayName: 'First Name', required: false }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: false }),
    departmentId: Property.ShortText({ displayName: 'Department ID', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const auth = context.auth as unknown as AthenaAuth
    const { firstName, lastName, departmentId, limit, offset } = context.propsValue as unknown as {
      firstName?: string; lastName?: string; departmentId?: string; limit?: number; offset?: number
    }
    const params = new URLSearchParams()
    if (firstName) params.set('firstname', firstName)
    if (lastName) params.set('lastname', lastName)
    if (departmentId) params.set('departmentid', departmentId)
    params.set('limit', String(limit ?? 25))
    params.set('offset', String(offset ?? 0))
    return athenaRequest(auth, `/patients?${params}`)
  },
})

const getPatientAction = createAction({
  name: 'get_patient',
  displayName: 'Get Patient',
  description: 'Get a specific patient by ID',
  requireAuth: true,
  props: {
    patientId: Property.ShortText({ displayName: 'Patient ID', required: true }),
  },
  async run(context) {
    const auth = context.auth as unknown as AthenaAuth
    const { patientId } = context.propsValue as unknown as { patientId: string }
    return athenaRequest(auth, `/patients/${patientId}`)
  },
})

const listAppointmentsAction = createAction({
  name: 'list_appointments',
  displayName: 'List Appointments',
  description: 'List booked appointments',
  requireAuth: true,
  props: {
    departmentId: Property.ShortText({
      displayName: 'Department ID',
      description: 'Filter by department',
      required: true,
    }),
    startDate: Property.ShortText({
      displayName: 'Start Date',
      description: 'Start date in MM/DD/YYYY format',
      required: false,
    }),
    endDate: Property.ShortText({
      displayName: 'End Date',
      description: 'End date in MM/DD/YYYY format',
      required: false,
    }),
    providerId: Property.ShortText({ displayName: 'Provider ID', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const auth = context.auth as unknown as AthenaAuth
    const { departmentId, startDate, endDate, providerId, limit } = context.propsValue as unknown as {
      departmentId: string; startDate?: string; endDate?: string; providerId?: string; limit?: number
    }
    const params = new URLSearchParams()
    params.set('departmentid', departmentId)
    if (startDate) params.set('startdate', startDate)
    if (endDate) params.set('enddate', endDate)
    if (providerId) params.set('providerid', providerId)
    params.set('limit', String(limit ?? 25))
    return athenaRequest(auth, `/appointments/booked?${params}`)
  },
})

const listProvidersAction = createAction({
  name: 'list_providers',
  displayName: 'List Providers',
  description: 'List providers in the practice',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const auth = context.auth as unknown as AthenaAuth
    const { limit, offset } = context.propsValue as unknown as { limit?: number; offset?: number }
    return athenaRequest(auth, `/providers?limit=${limit ?? 25}&offset=${offset ?? 0}`)
  },
})

const listDepartmentsAction = createAction({
  name: 'list_departments',
  displayName: 'List Departments',
  description: 'List departments in the practice',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const auth = context.auth as unknown as AthenaAuth
    const { limit, offset } = context.propsValue as unknown as { limit?: number; offset?: number }
    return athenaRequest(auth, `/departments?limit=${limit ?? 25}&offset=${offset ?? 0}`)
  },
})

export const athenahealth = createPiece({
  displayName: 'Athenahealth',
  description: 'Cloud-based healthcare platform for clinical, financial, and administrative operations',
  logoUrl: 'https://cdn.activepieces.com/pieces/athenahealth.png',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your Athenahealth API credentials',
    required: true,
    props: {
      clientId: Property.ShortText({
        displayName: 'Client ID',
        description: 'Your Athenahealth API client ID',
        required: true,
      }),
      clientSecret: PieceAuth.SecretText({
        displayName: 'Client Secret',
        description: 'Your Athenahealth API client secret',
        required: true,
      }),
      practiceId: Property.ShortText({
        displayName: 'Practice ID',
        description: 'Your Athenahealth practice ID',
        required: true,
      }),
    },
  }),
  actions: [listPatientsAction, getPatientAction, listAppointmentsAction, listProvidersAction, listDepartmentsAction],
  triggers: [],
})
