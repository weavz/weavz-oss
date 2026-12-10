import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

// ============================================================================
// WellnessLiving — Business management software for fitness and wellness
// ============================================================================

const BASE_URL = 'https://us.wellnessliving.com/api'

async function wellnessLivingRequest(apiKey: string, businessId: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const url = new URL(`${BASE_URL}${path}`)
  if (method === 'GET') url.searchParams.set('k_business', businessId)
  const response = await fetch(url.toString(), {
    method,
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify({ ...body, k_business: businessId }) } : {}),
  })
  const data = await response.json() as any
  if (!response.ok) throw new Error(`WellnessLiving API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const listClassesAction = createAction({
  name: 'list_classes',
  displayName: 'List Classes',
  description: 'List classes within a date range',
  requireAuth: true,
  props: {
    date_from: Property.ShortText({ displayName: 'Date From', description: 'Start date (YYYY-MM-DD)', required: false }),
    date_to: Property.ShortText({ displayName: 'Date To', description: 'End date (YYYY-MM-DD)', required: false }),
  },
  async run(context) {
    const { apiKey, businessId } = context.auth as any
    const { date_from, date_to } = context.propsValue as any
    const params = new URLSearchParams()
    if (date_from) params.set('date_from', date_from)
    if (date_to) params.set('date_to', date_to)
    const query = params.toString() ? `?${params}` : ''
    return wellnessLivingRequest(apiKey, businessId, `/classes${query}`)
  },
})

const getScheduleAction = createAction({
  name: 'get_schedule',
  displayName: 'Get Schedule',
  description: 'Get the schedule for a specific date',
  requireAuth: true,
  props: {
    date: Property.ShortText({ displayName: 'Date', description: 'Date (YYYY-MM-DD)', required: true }),
  },
  async run(context) {
    const { apiKey, businessId } = context.auth as any
    const { date } = context.propsValue as any
    return wellnessLivingRequest(apiKey, businessId, `/schedule?date=${date}`)
  },
})

const listClientsAction = createAction({
  name: 'list_clients',
  displayName: 'List Clients',
  description: 'Search and list clients',
  requireAuth: true,
  props: {
    search: Property.ShortText({ displayName: 'Search', description: 'Search by name, email, or phone', required: false }),
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum number of results', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const { apiKey, businessId } = context.auth as any
    const { search, limit } = context.propsValue as any
    const params = new URLSearchParams()
    if (search) params.set('search', search)
    if (limit) params.set('limit', String(limit))
    const query = params.toString() ? `?${params}` : ''
    return wellnessLivingRequest(apiKey, businessId, `/clients${query}`)
  },
})

const bookAppointmentAction = createAction({
  name: 'book_appointment',
  displayName: 'Book Appointment',
  description: 'Book an appointment for a client',
  requireAuth: true,
  props: {
    clientId: Property.ShortText({ displayName: 'Client ID', description: 'The client ID', required: true }),
    serviceId: Property.ShortText({ displayName: 'Service ID', description: 'The service ID', required: true }),
    staffId: Property.ShortText({ displayName: 'Staff ID', description: 'The staff member ID', required: true }),
    datetime: Property.ShortText({ displayName: 'Date & Time', description: 'Appointment date and time (ISO format)', required: true }),
  },
  async run(context) {
    const { apiKey, businessId } = context.auth as any
    const { clientId, serviceId, staffId, datetime } = context.propsValue as any
    return wellnessLivingRequest(apiKey, businessId, '/appointments', 'POST', {
      clientId,
      serviceId,
      staffId,
      datetime,
    })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the WellnessLiving API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { apiKey, businessId } = context.auth as any
    const { method, path, body } = context.propsValue as any
    return wellnessLivingRequest(apiKey, businessId, path, method, body ?? undefined)
  },
})

// --- Triggers ---

const newBookingTrigger = createTrigger({
  name: 'new_booking',
  displayName: 'New Booking',
  description: 'Triggers when a new appointment is booked',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: { id: '123', clientId: '456', serviceId: '789', datetime: '2024-01-01T10:00:00Z', status: 'confirmed' },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {},
  async run(context) {
    const { apiKey, businessId } = context.auth as any
    const lastPoll = (await context.store.get('lastPoll')) as string | null
    const params = new URLSearchParams({ sort: 'created_desc' })
    if (lastPoll) params.set('created_since', lastPoll)
    const result = await wellnessLivingRequest(apiKey, businessId, `/appointments?${params}`)
    await context.store.put('lastPoll', new Date().toISOString())
    return Array.isArray(result) ? result : result.data || result.appointments || []
  },
})

const visitCompletedTrigger = createTrigger({
  name: 'visit_completed',
  displayName: 'Visit Completed',
  description: 'Triggers when a visit is marked as completed',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: { id: '123', clientId: '456', status: 'completed', completedAt: '2024-01-01T11:00:00Z' },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {},
  async run(context) {
    const { apiKey, businessId } = context.auth as any
    const lastPoll = (await context.store.get('lastPoll')) as string | null
    const params = new URLSearchParams({ status: 'completed' })
    if (lastPoll) params.set('completed_since', lastPoll)
    const result = await wellnessLivingRequest(apiKey, businessId, `/visits?${params}`)
    await context.store.put('lastPoll', new Date().toISOString())
    return Array.isArray(result) ? result : result.data || result.visits || []
  },
})

// --- Piece Definition ---

export const wellnessliving = createPiece({
  displayName: 'WellnessLiving',
  description: 'Business management software for fitness and wellness',
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    required: true,
    props: {
      apiKey: Property.ShortText({ displayName: 'API Key', required: true }),
      businessId: Property.ShortText({ displayName: 'Business ID', required: true }),
    },
  }),
  minimumSupportedRelease: '0.0.1',
  logoUrl: '',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  actions: [listClassesAction, getScheduleAction, listClientsAction, bookAppointmentAction, customApiCallAction],
  triggers: [newBookingTrigger, visitCompletedTrigger],
})
