import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://api.personio.de/v1'

async function getPersonioToken(clientId: string, clientSecret: string): Promise<string> {
  const response = await fetch(`${BASE_URL}/auth`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_id: clientId, client_secret: clientSecret }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Personio auth error (${response.status}): ${error}`)
  }
  const data = await response.json() as { success: boolean; data: { token: string } }
  return data.data.token
}

async function personioRequest(auth: { clientId: string; clientSecret: string }, path: string) {
  const token = await getPersonioToken(auth.clientId, auth.clientSecret)
  const response = await fetch(`${BASE_URL}${path}`, {
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Personio API error (${response.status}): ${error}`)
  }
  return response.json()
}

const listEmployeesAction = createAction({
  name: 'list_employees',
  displayName: 'List Employees',
  description: 'List all employees',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { limit, offset } = context.propsValue as unknown as { limit?: number; offset?: number }
    const auth = context.auth as unknown as { clientId: string; clientSecret: string }
    return personioRequest(auth, `/company/employees?limit=${limit ?? 50}&offset=${offset ?? 0}`)
  },
})

const getEmployeeAction = createAction({
  name: 'get_employee',
  displayName: 'Get Employee',
  description: 'Get a specific employee by ID',
  requireAuth: true,
  props: {
    employeeId: Property.ShortText({ displayName: 'Employee ID', required: true }),
  },
  async run(context) {
    const { employeeId } = context.propsValue as unknown as { employeeId: string }
    const auth = context.auth as unknown as { clientId: string; clientSecret: string }
    return personioRequest(auth, `/company/employees/${employeeId}`)
  },
})

const listAbsencesAction = createAction({
  name: 'list_absences',
  displayName: 'List Absences',
  description: 'List all absence records',
  requireAuth: true,
  props: {
    startDate: Property.ShortText({ displayName: 'Start Date', description: 'ISO date (YYYY-MM-DD)', required: false }),
    endDate: Property.ShortText({ displayName: 'End Date', description: 'ISO date (YYYY-MM-DD)', required: false }),
  },
  async run(context) {
    const { startDate, endDate } = context.propsValue as unknown as { startDate?: string; endDate?: string }
    const auth = context.auth as unknown as { clientId: string; clientSecret: string }
    const params = new URLSearchParams()
    if (startDate) params.set('start_date', startDate)
    if (endDate) params.set('end_date', endDate)
    const query = params.toString() ? `?${params}` : ''
    return personioRequest(auth, `/company/time-offs${query}`)
  },
})

const listAttendancesAction = createAction({
  name: 'list_attendances',
  displayName: 'List Attendances',
  description: 'List attendance records',
  requireAuth: true,
  props: {
    startDate: Property.ShortText({ displayName: 'Start Date', description: 'ISO date (YYYY-MM-DD)', required: true }),
    endDate: Property.ShortText({ displayName: 'End Date', description: 'ISO date (YYYY-MM-DD)', required: true }),
  },
  async run(context) {
    const { startDate, endDate } = context.propsValue as unknown as { startDate: string; endDate: string }
    const auth = context.auth as unknown as { clientId: string; clientSecret: string }
    return personioRequest(auth, `/company/attendances?start_date=${startDate}&end_date=${endDate}`)
  },
})

export const personio = createPiece({
  displayName: 'Personio',
  description: 'All-in-one HR software for small and medium-sized companies',
  logoUrl: 'https://cdn.activepieces.com/pieces/personio.png',
  authors: [],
  categories: [PieceCategory.HUMAN_RESOURCES],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your Personio API credentials',
    required: true,
    props: {
      clientId: Property.ShortText({ displayName: 'Client ID', required: true }),
      clientSecret: PieceAuth.SecretText({ displayName: 'Client Secret', description: 'Your Personio API client secret', required: true }),
    },
  }),
  actions: [listEmployeesAction, getEmployeeAction, listAbsencesAction, listAttendancesAction],
  triggers: [],
})
