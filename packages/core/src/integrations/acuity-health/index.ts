import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://api.acuityhealth.com/v1'

async function acuityHealthRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Acuity Health API error (${response.status}): ${error}`)
  }
  return response.json()
}

const listPatientsAction = createAction({
  name: 'list_patients',
  displayName: 'List Patients',
  description: 'List all patients in your Acuity Health account',
  requireAuth: true,
  props: {
    search: Property.ShortText({ displayName: 'Search', description: 'Search by name or identifier', required: false }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: {
        options: [
          { label: 'Active', value: 'active' },
          { label: 'Inactive', value: 'inactive' },
          { label: 'All', value: 'all' },
        ],
      },
    }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { search, status, limit, offset } = context.propsValue as unknown as {
      search?: string; status?: string; limit?: number; offset?: number
    }
    const params = new URLSearchParams()
    params.set('limit', String(limit ?? 25))
    params.set('offset', String(offset ?? 0))
    if (search) params.set('search', search)
    if (status) params.set('status', status)
    return acuityHealthRequest(context.auth as unknown as string, `/patients?${params}`)
  },
})

const createPatientAction = createAction({
  name: 'create_patient',
  displayName: 'Create Patient',
  description: 'Create a new patient record in Acuity Health',
  requireAuth: true,
  props: {
    firstName: Property.ShortText({ displayName: 'First Name', required: true }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: true }),
    dateOfBirth: Property.ShortText({ displayName: 'Date of Birth', description: 'Format: YYYY-MM-DD', required: false }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    phone: Property.ShortText({ displayName: 'Phone', required: false }),
    gender: Property.StaticDropdown({
      displayName: 'Gender',
      required: false,
      options: {
        options: [
          { label: 'Male', value: 'male' },
          { label: 'Female', value: 'female' },
          { label: 'Other', value: 'other' },
          { label: 'Prefer not to say', value: 'prefer_not_to_say' },
        ],
      },
    }),
    address: Property.LongText({ displayName: 'Address', required: false }),
  },
  async run(context) {
    const { firstName, lastName, dateOfBirth, email, phone, gender, address } = context.propsValue as unknown as {
      firstName: string; lastName: string; dateOfBirth?: string; email?: string; phone?: string; gender?: string; address?: string
    }
    const patientData: Record<string, unknown> = {
      first_name: firstName,
      last_name: lastName,
    }
    if (dateOfBirth) patientData.date_of_birth = dateOfBirth
    if (email) patientData.email = email
    if (phone) patientData.phone = phone
    if (gender) patientData.gender = gender
    if (address) patientData.address = address
    return acuityHealthRequest(context.auth as unknown as string, '/patients', 'POST', patientData)
  },
})

const listEncountersAction = createAction({
  name: 'list_encounters',
  displayName: 'List Encounters',
  description: 'List clinical encounters in Acuity Health',
  requireAuth: true,
  props: {
    patientId: Property.ShortText({ displayName: 'Patient ID', description: 'Filter by patient', required: false }),
    startDate: Property.ShortText({ displayName: 'Start Date', description: 'Filter from date (YYYY-MM-DD)', required: false }),
    endDate: Property.ShortText({ displayName: 'End Date', description: 'Filter until date (YYYY-MM-DD)', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { patientId, startDate, endDate, limit, offset } = context.propsValue as unknown as {
      patientId?: string; startDate?: string; endDate?: string; limit?: number; offset?: number
    }
    const params = new URLSearchParams()
    params.set('limit', String(limit ?? 25))
    params.set('offset', String(offset ?? 0))
    if (patientId) params.set('patient_id', patientId)
    if (startDate) params.set('start_date', startDate)
    if (endDate) params.set('end_date', endDate)
    return acuityHealthRequest(context.auth as unknown as string, `/encounters?${params}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Acuity Health API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      options: {
        options: [
          { label: 'GET', value: 'GET' },
          { label: 'POST', value: 'POST' },
          { label: 'PUT', value: 'PUT' },
          { label: 'PATCH', value: 'PATCH' },
          { label: 'DELETE', value: 'DELETE' },
        ],
      },
    }),
    path: Property.ShortText({ displayName: 'Path', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return acuityHealthRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

export const acuityHealth = createPiece({
  displayName: 'Acuity Health',
  description: 'Healthcare platform for patient management and clinical encounter tracking',
  logoUrl: 'https://weavz.io/integrations/acuity-health.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Acuity Health API key',
    required: true,
  }),
  actions: [listPatientsAction, createPatientAction, listEncountersAction, customApiCallAction],
  triggers: [],
})
