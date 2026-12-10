import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://tithelyapi.com/api/v1'

async function tithelyRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json() as any
  if (!response.ok) throw new Error(`Tithe.ly API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const listDonationsAction = createAction({
  name: 'list_donations',
  displayName: 'List Donations',
  description: 'List donations from Tithe.ly',
  requireAuth: true,
  props: {
    start_date: Property.ShortText({ displayName: 'Start Date', description: 'YYYY-MM-DD', required: false }),
    end_date: Property.ShortText({ displayName: 'End Date', description: 'YYYY-MM-DD', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const { start_date, end_date, limit } = context.propsValue as unknown as {
      start_date?: string; end_date?: string; limit?: number
    }
    const params = new URLSearchParams()
    if (start_date) params.set('start_date', start_date)
    if (end_date) params.set('end_date', end_date)
    params.set('limit', String(limit ?? 50))
    const query = params.toString() ? `?${params}` : ''
    return tithelyRequest(context.auth as unknown as string, `/giving/donations${query}`)
  },
})

const getDonorsAction = createAction({
  name: 'get_donors',
  displayName: 'Get Donors',
  description: 'List donors from Tithe.ly',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const { limit } = context.propsValue as unknown as { limit?: number }
    return tithelyRequest(context.auth as unknown as string, `/giving/donors?limit=${limit ?? 50}`)
  },
})

const getCampaignsAction = createAction({
  name: 'get_campaigns',
  displayName: 'Get Campaigns',
  description: 'List giving campaigns from Tithe.ly',
  requireAuth: true,
  props: {},
  async run(context) {
    return tithelyRequest(context.auth as unknown as string, '/giving/campaigns')
  },
})

const getGivingReportAction = createAction({
  name: 'get_giving_report',
  displayName: 'Get Giving Report',
  description: 'Get a giving report for a date range from Tithe.ly',
  requireAuth: true,
  props: {
    start_date: Property.ShortText({ displayName: 'Start Date', description: 'YYYY-MM-DD', required: true }),
    end_date: Property.ShortText({ displayName: 'End Date', description: 'YYYY-MM-DD', required: true }),
  },
  async run(context) {
    const { start_date, end_date } = context.propsValue as unknown as { start_date: string; end_date: string }
    return tithelyRequest(context.auth as unknown as string, `/giving/reports?start_date=${start_date}&end_date=${end_date}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Tithe.ly API',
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
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /giving/donations)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return tithelyRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

// --- Triggers ---

const donationReceivedTrigger = createTrigger({
  name: 'donation_received',
  displayName: 'Donation Received',
  description: 'Triggers when a new donation is received in Tithe.ly',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: { id: '123', amount: 50.00, donor_name: 'John Doe' },
  async onEnable(context) {
    const token = context.auth as unknown as string
    const result = await tithelyRequest(token, '/webhooks', 'POST', {
      url: context.webhookUrl,
      events: ['donation.created'],
    })
    await context.store.put('webhookId', result.id)
  },
  async onDisable(context) {
    const webhookId = await context.store.get('webhookId') as string
    if (webhookId) {
      const token = context.auth as unknown as string
      await tithelyRequest(token, `/webhooks/${webhookId}`, 'DELETE')
      await context.store.delete('webhookId')
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

// --- Piece ---

export const tithely = createPiece({
  displayName: 'Tithe.ly',
  description: 'Online giving and church management platform',
  logoUrl: 'https://weavz.io/integrations/tithe-ly.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Tithe.ly API key',
    required: true,
  }),
  actions: [listDonationsAction, getDonorsAction, getCampaignsAction, getGivingReportAction, customApiCallAction],
  triggers: [donationReceivedTrigger],
})
