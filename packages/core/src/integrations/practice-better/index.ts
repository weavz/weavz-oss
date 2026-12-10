import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.practicebetter.io/v1'

async function practiceBetterRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json() as any
  if (!response.ok) throw new Error(`Practice Better API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const getClientAction = createAction({
  name: 'get_client',
  displayName: 'Get Client',
  description: 'Get a client by ID',
  requireAuth: true,
  props: {
    clientId: Property.ShortText({ displayName: 'Client ID', required: true }),
  },
  async run(context) {
    const { clientId } = context.propsValue as unknown as { clientId: string }
    const token = context.auth as unknown as string
    return practiceBetterRequest(token, `/clients/${clientId}`)
  },
})

const createClientAction = createAction({
  name: 'create_client',
  displayName: 'Create Client',
  description: 'Create a new client in Practice Better',
  requireAuth: true,
  props: {
    firstName: Property.ShortText({ displayName: 'First Name', required: true }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: true }),
    email: Property.ShortText({ displayName: 'Email', required: true }),
    phone: Property.ShortText({ displayName: 'Phone', required: false }),
  },
  async run(context) {
    const { firstName, lastName, email, phone } = context.propsValue as unknown as {
      firstName: string; lastName: string; email: string; phone?: string
    }
    const token = context.auth as unknown as string
    const body: Record<string, unknown> = { firstName, lastName, email }
    if (phone) body.phone = phone
    return practiceBetterRequest(token, '/clients', 'POST', body)
  },
})

const getAppointmentsAction = createAction({
  name: 'get_appointments',
  displayName: 'Get Appointments',
  description: 'List appointments with optional filtering',
  requireAuth: true,
  props: {
    startDate: Property.ShortText({ displayName: 'Start Date', description: 'ISO datetime or YYYY-MM-DD', required: false }),
    endDate: Property.ShortText({ displayName: 'End Date', description: 'ISO datetime or YYYY-MM-DD', required: false }),
    status: Property.ShortText({ displayName: 'Status', description: 'Filter by status', required: false }),
  },
  async run(context) {
    const { startDate, endDate, status } = context.propsValue as unknown as {
      startDate?: string; endDate?: string; status?: string
    }
    const token = context.auth as unknown as string
    const params = new URLSearchParams()
    if (startDate) params.set('startDate', startDate)
    if (endDate) params.set('endDate', endDate)
    if (status) params.set('status', status)
    const query = params.toString() ? `?${params}` : ''
    return practiceBetterRequest(token, `/appointments${query}`)
  },
})

const getInvoicesAction = createAction({
  name: 'get_invoices',
  displayName: 'Get Invoices',
  description: 'List invoices with optional filtering',
  requireAuth: true,
  props: {
    clientId: Property.ShortText({ displayName: 'Client ID', required: false }),
    status: Property.ShortText({ displayName: 'Status', description: 'Filter by status', required: false }),
  },
  async run(context) {
    const { clientId, status } = context.propsValue as unknown as { clientId?: string; status?: string }
    const token = context.auth as unknown as string
    const params = new URLSearchParams()
    if (clientId) params.set('clientId', clientId)
    if (status) params.set('status', status)
    const query = params.toString() ? `?${params}` : ''
    return practiceBetterRequest(token, `/invoices${query}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Practice Better API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true, defaultValue: 'GET',
      options: { options: [
        { label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' },
        { label: 'DELETE', value: 'DELETE' },
      ]},
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /clients)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    const token = context.auth as unknown as string
    return practiceBetterRequest(token, path, method, body ?? undefined)
  },
})

// --- Triggers ---

const appointmentCreatedTrigger = createTrigger({
  name: 'appointment_created',
  displayName: 'Appointment Created',
  description: 'Triggers when a new appointment is created in Practice Better',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: { id: '123', client_id: '456', date: '2025-01-15' },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const lastPoll = (await context.store.get('lastPoll') as string) || new Date(0).toISOString()
    const token = context.auth as unknown as string
    const result = await practiceBetterRequest(token, '/appointments?sort=-created_at')
    await context.store.put('lastPoll', new Date().toISOString())
    const appointments = Array.isArray(result) ? result : (result.data || result.results || [])
    return appointments.filter((a: any) => new Date(a.created_at || a.createdAt) > new Date(lastPoll))
  },
})

const clientCreatedTrigger = createTrigger({
  name: 'client_created',
  displayName: 'Client Created',
  description: 'Triggers when a new client is created in Practice Better',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: {},
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const lastPoll = (await context.store.get('lastPoll') as string) || new Date(0).toISOString()
    const token = context.auth as unknown as string
    const result = await practiceBetterRequest(token, '/clients?sort=-created_at')
    await context.store.put('lastPoll', new Date().toISOString())
    const clients = Array.isArray(result) ? result : (result.data || result.results || [])
    return clients.filter((c: any) => new Date(c.created_at || c.createdAt) > new Date(lastPoll))
  },
})

// --- Piece ---

export const practiceBetter = createPiece({
  displayName: 'Practice Better',
  description: 'Practice management platform for health and wellness practitioners',
  logoUrl: 'https://weavz.io/integrations/practice-better.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Practice Better API key',
    required: true,
  }),
  actions: [getClientAction, createClientAction, getAppointmentsAction, getInvoicesAction, customApiCallAction],
  triggers: [appointmentCreatedTrigger, clientCreatedTrigger],
})
