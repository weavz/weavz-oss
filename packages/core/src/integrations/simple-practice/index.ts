import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.simplepractice.com/v1'

async function spRequest(accessToken: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`SimplePractice API error (${response.status}): ${error}`)
  }
  return response.json()
}

const listClientsAction = createAction({
  name: 'list_clients',
  displayName: 'List Clients',
  description: 'List all clients in your SimplePractice account',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 25 }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: {
        options: [
          { label: 'Active', value: 'active' },
          { label: 'Archived', value: 'archived' },
          { label: 'All', value: 'all' },
        ],
      },
    }),
  },
  async run(context) {
    const accessToken = (context.auth as unknown as { access_token: string }).access_token
    const { page, perPage, status } = context.propsValue as unknown as { page?: number; perPage?: number; status?: string }
    const params = new URLSearchParams()
    params.set('page', String(page ?? 1))
    params.set('per_page', String(perPage ?? 25))
    if (status) params.set('status', status)
    return spRequest(accessToken, `/clients?${params}`)
  },
})

const getClientAction = createAction({
  name: 'get_client',
  displayName: 'Get Client',
  description: 'Get details of a specific client by ID',
  requireAuth: true,
  props: {
    clientId: Property.ShortText({ displayName: 'Client ID', required: true }),
  },
  async run(context) {
    const accessToken = (context.auth as unknown as { access_token: string }).access_token
    const { clientId } = context.propsValue as unknown as { clientId: string }
    return spRequest(accessToken, `/clients/${clientId}`)
  },
})

const listAppointmentsAction = createAction({
  name: 'list_appointments',
  displayName: 'List Appointments',
  description: 'List appointments in your SimplePractice account',
  requireAuth: true,
  props: {
    clientId: Property.ShortText({ displayName: 'Client ID', description: 'Filter by client', required: false }),
    startDate: Property.ShortText({ displayName: 'Start Date', description: 'Filter from date (YYYY-MM-DD)', required: false }),
    endDate: Property.ShortText({ displayName: 'End Date', description: 'Filter until date (YYYY-MM-DD)', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const accessToken = (context.auth as unknown as { access_token: string }).access_token
    const { clientId, startDate, endDate, page, perPage } = context.propsValue as unknown as {
      clientId?: string; startDate?: string; endDate?: string; page?: number; perPage?: number
    }
    const params = new URLSearchParams()
    params.set('page', String(page ?? 1))
    params.set('per_page', String(perPage ?? 25))
    if (clientId) params.set('client_id', clientId)
    if (startDate) params.set('start_date', startDate)
    if (endDate) params.set('end_date', endDate)
    return spRequest(accessToken, `/appointments?${params}`)
  },
})

const createAppointmentAction = createAction({
  name: 'create_appointment',
  displayName: 'Create Appointment',
  description: 'Create a new appointment in SimplePractice',
  requireAuth: true,
  props: {
    clientId: Property.ShortText({ displayName: 'Client ID', required: true }),
    startDate: Property.ShortText({ displayName: 'Start Date/Time', description: 'ISO 8601 format (e.g. 2025-01-15T10:00:00Z)', required: true }),
    endDate: Property.ShortText({ displayName: 'End Date/Time', description: 'ISO 8601 format (e.g. 2025-01-15T11:00:00Z)', required: true }),
    appointmentType: Property.ShortText({ displayName: 'Appointment Type', description: 'Type of appointment', required: false }),
    notes: Property.LongText({ displayName: 'Notes', required: false }),
  },
  async run(context) {
    const accessToken = (context.auth as unknown as { access_token: string }).access_token
    const { clientId, startDate, endDate, appointmentType, notes } = context.propsValue as unknown as {
      clientId: string; startDate: string; endDate: string; appointmentType?: string; notes?: string
    }
    const apptData: Record<string, unknown> = {
      appointment: {
        client_id: clientId,
        start_date: startDate,
        end_date: endDate,
        ...(appointmentType && { appointment_type: appointmentType }),
        ...(notes && { notes }),
      },
    }
    return spRequest(accessToken, '/appointments', 'POST', apptData)
  },
})

const newAppointmentTrigger = createTrigger({
  name: 'new_appointment',
  displayName: 'New Appointment',
  description: 'Triggers when a new appointment is created in SimplePractice',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: {
    id: 12345,
    client_id: 67890,
    start_date: '2025-01-15T10:00:00Z',
    end_date: '2025-01-15T11:00:00Z',
    status: 'confirmed',
    appointment_type: 'Initial Consultation',
  },
  async onEnable(context) {
    const accessToken = (context.auth as unknown as { access_token: string }).access_token
    const result = await spRequest(accessToken, '/webhooks', 'POST', {
      webhook: {
        url: context.webhookUrl,
        event: 'appointment.created',
      },
    })
    const webhookData = result as { webhook?: { id?: string }; id?: string }
    await context.store.put('webhookId', webhookData.webhook?.id ?? webhookData.id ?? '')
  },
  async onDisable(context) {
    const accessToken = (context.auth as unknown as { access_token: string }).access_token
    const webhookId = (await context.store.get('webhookId')) as string | null
    if (webhookId) {
      await spRequest(accessToken, `/webhooks/${webhookId}`, 'DELETE')
    }
  },
  async run(context) {
    return [context.payload.body as Record<string, unknown>]
  },
})

export const simplePractice = createPiece({
  displayName: 'SimplePractice',
  description: 'Practice management software for health and wellness professionals',
  logoUrl: 'https://weavz.io/integrations/simple-practice.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.OAuth2({
    displayName: 'Authentication',
    description: 'Connect your SimplePractice account',
    required: true,
    authUrl: 'https://auth.simplepractice.com/oauth/authorize',
    tokenUrl: 'https://auth.simplepractice.com/oauth/token',
    scope: [],
  }),
  actions: [listClientsAction, getClientAction, listAppointmentsAction, createAppointmentAction],
  triggers: [newAppointmentTrigger],
})
