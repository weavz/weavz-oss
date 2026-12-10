import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

function getBaseUrl(subdomain: string): string {
  return `https://${subdomain}.namely.com/api/v1`
}

function getAuth(context: { auth: unknown }): { accessToken: string; subdomain: string } {
  return context.auth as any
}

async function namelyRequest(auth: { accessToken: string; subdomain: string }, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${getBaseUrl(auth.subdomain)}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${auth.accessToken}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`Namely API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const listEmployeesAction = createAction({
  name: 'list_employees',
  displayName: 'List Employees',
  description: 'List employee profiles in Namely',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const { limit, page } = context.propsValue as unknown as { limit?: number; page?: number }
    const params = new URLSearchParams()
    if (limit) params.set('limit', String(limit))
    if (page) params.set('page', String(page))
    const query = params.toString() ? `?${params}` : ''
    return namelyRequest(getAuth(context), `/profiles${query}`)
  },
})

const getEmployeeAction = createAction({
  name: 'get_employee',
  displayName: 'Get Employee',
  description: 'Get a specific employee profile by ID',
  requireAuth: true,
  props: {
    profileId: Property.ShortText({ displayName: 'Profile ID', required: true }),
  },
  async run(context) {
    const { profileId } = context.propsValue as unknown as { profileId: string }
    return namelyRequest(getAuth(context), `/profiles/${profileId}`)
  },
})

const createTimeOffAction = createAction({
  name: 'create_time_off',
  displayName: 'Create Time Off Request',
  description: 'Create a new time off request in Namely',
  requireAuth: true,
  props: {
    profileId: Property.ShortText({ displayName: 'Profile ID', required: true }),
    start_date: Property.ShortText({ displayName: 'Start Date', description: 'ISO date (e.g. 2025-12-25)', required: true }),
    end_date: Property.ShortText({ displayName: 'End Date', description: 'ISO date (e.g. 2025-12-31)', required: true }),
    time_off_type_id: Property.ShortText({ displayName: 'Time Off Type ID', required: true }),
  },
  async run(context) {
    const { profileId, start_date, end_date, time_off_type_id } = context.propsValue as unknown as {
      profileId: string; start_date: string; end_date: string; time_off_type_id: string
    }
    return namelyRequest(getAuth(context), '/time_off_requests', 'POST', {
      profileId,
      start_date,
      end_date,
      time_off_type_id,
    })
  },
})

const getDepartmentsAction = createAction({
  name: 'get_departments',
  displayName: 'Get Departments',
  description: 'List all departments in Namely',
  requireAuth: true,
  props: {},
  async run(context) {
    return namelyRequest(getAuth(context), '/groups?type=department')
  },
})

const getReportsAction = createAction({
  name: 'get_reports',
  displayName: 'Get Reports',
  description: 'List reports available in Namely',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const { limit } = context.propsValue as unknown as { limit?: number }
    const params = new URLSearchParams()
    if (limit) params.set('limit', String(limit))
    const query = params.toString() ? `?${params}` : ''
    return namelyRequest(getAuth(context), `/reports${query}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Namely API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /profiles)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return namelyRequest(getAuth(context), path, method, body ?? undefined)
  },
})

// --- Triggers ---

const employeeCreatedTrigger = createTrigger({
  name: 'employee_created',
  displayName: 'Employee Created',
  description: 'Triggers when a new employee is created in Namely',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: {},
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const lastPoll = (await context.store.get<string>('lastPoll')) ?? new Date(0).toISOString()
    const now = new Date().toISOString()
    const result = await namelyRequest(
      getAuth(context),
      '/profiles?sort=-created_at&limit=100',
    ) as { profiles?: Array<{ created_at: string; [key: string]: unknown }> }
    const employees = (result.profiles ?? []).filter(e => e.created_at > lastPoll)
    await context.store.put('lastPoll', now)
    return employees
  },
})

const timeOffRequestedTrigger = createTrigger({
  name: 'time_off_requested',
  displayName: 'Time Off Requested',
  description: 'Triggers when a new time off request is created in Namely',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: {
    id: 'to_456',
    profileId: 'prof_123',
    start_date: '2025-12-25',
    end_date: '2025-12-31',
    status: 'pending',
    created_at: '2025-01-15T10:00:00Z',
  },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const lastPoll = (await context.store.get<string>('lastPoll')) ?? new Date(0).toISOString()
    const now = new Date().toISOString()
    const result = await namelyRequest(
      getAuth(context),
      '/time_off_requests?sort=-created_at&limit=100',
    ) as { time_off_requests?: Array<{ created_at: string; [key: string]: unknown }> }
    const requests = (result.time_off_requests ?? []).filter(r => r.created_at > lastPoll)
    await context.store.put('lastPoll', now)
    return requests
  },
})

export const namely = createPiece({
  displayName: 'Namely',
  description: 'HR platform for mid-size companies',
  logoUrl: 'https://weavz.io/integrations/namely.svg',
  authors: [],
  categories: [PieceCategory.HUMAN_RESOURCES],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your Namely access token and subdomain',
    required: true,
    props: {
      accessToken: Property.ShortText({ displayName: 'Access Token', required: true }),
      subdomain: Property.ShortText({ displayName: 'Subdomain', description: 'e.g. yourcompany (from yourcompany.namely.com)', required: true }),
    },
  }),
  actions: [listEmployeesAction, getEmployeeAction, createTimeOffAction, getDepartmentsAction, getReportsAction, customApiCallAction],
  triggers: [employeeCreatedTrigger, timeOffRequestedTrigger],
})
