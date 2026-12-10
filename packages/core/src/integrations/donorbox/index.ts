import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://donorbox.org/api/v1'

async function donorboxRequest(auth: { username: string; password: string }, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': 'Basic ' + btoa(auth.username + ':' + auth.password),
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`Donorbox API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const getCampaignsAction = createAction({
  name: 'get_campaigns',
  displayName: 'Get Campaigns',
  description: 'List campaigns in Donorbox',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false }),
    per_page: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const { page, per_page } = context.propsValue as unknown as { page?: number; per_page?: number }
    const auth = context.auth as unknown as { username: string; password: string }
    const params = new URLSearchParams()
    if (page !== undefined) params.set('page', String(page))
    params.set('per_page', String(per_page ?? 50))
    const query = params.toString() ? `?${params}` : ''
    return donorboxRequest(auth, `/campaigns${query}`)
  },
})

const getDonationsAction = createAction({
  name: 'get_donations',
  displayName: 'Get Donations',
  description: 'List donations in Donorbox',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false }),
    per_page: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 50 }),
    date_from: Property.ShortText({ displayName: 'Date From', description: 'Filter donations from this date (YYYY-MM-DD)', required: false }),
    date_to: Property.ShortText({ displayName: 'Date To', description: 'Filter donations until this date (YYYY-MM-DD)', required: false }),
  },
  async run(context) {
    const { page, per_page, date_from, date_to } = context.propsValue as unknown as {
      page?: number; per_page?: number; date_from?: string; date_to?: string
    }
    const auth = context.auth as unknown as { username: string; password: string }
    const params = new URLSearchParams()
    if (page !== undefined) params.set('page', String(page))
    params.set('per_page', String(per_page ?? 50))
    if (date_from) params.set('date_from', date_from)
    if (date_to) params.set('date_to', date_to)
    const query = params.toString() ? `?${params}` : ''
    return donorboxRequest(auth, `/donations${query}`)
  },
})

const getDonorsAction = createAction({
  name: 'get_donors',
  displayName: 'Get Donors',
  description: 'List donors in Donorbox',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false }),
    per_page: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const { page, per_page } = context.propsValue as unknown as { page?: number; per_page?: number }
    const auth = context.auth as unknown as { username: string; password: string }
    const params = new URLSearchParams()
    if (page !== undefined) params.set('page', String(page))
    params.set('per_page', String(per_page ?? 50))
    const query = params.toString() ? `?${params}` : ''
    return donorboxRequest(auth, `/donors${query}`)
  },
})

const getPlansAction = createAction({
  name: 'get_plans',
  displayName: 'Get Plans',
  description: 'List recurring donation plans in Donorbox',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false }),
    per_page: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const { page, per_page } = context.propsValue as unknown as { page?: number; per_page?: number }
    const auth = context.auth as unknown as { username: string; password: string }
    const params = new URLSearchParams()
    if (page !== undefined) params.set('page', String(page))
    params.set('per_page', String(per_page ?? 50))
    const query = params.toString() ? `?${params}` : ''
    return donorboxRequest(auth, `/plans${query}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Donorbox API',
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
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /donations)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    const auth = context.auth as unknown as { username: string; password: string }
    return donorboxRequest(auth, path, method, body ?? undefined)
  },
})

// --- Triggers ---

const donationReceivedTrigger = createTrigger({
  name: 'donation_received',
  displayName: 'Donation Received',
  description: 'Triggers when a new donation is received in Donorbox',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: { id: 123, amount: '50.00', donor: { name: 'John Doe' } },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const auth = context.auth as unknown as { username: string; password: string }
    const lastPoll = (await context.store.get('lastPoll') as string) || new Date(0).toISOString()
    const result = await donorboxRequest(auth, '/donations?order=desc')
    await context.store.put('lastPoll', new Date().toISOString())
    const donations = Array.isArray(result) ? result : []
    return donations.filter((d: any) => new Date(d.created_at || d.donation_date) > new Date(lastPoll))
  },
})

// --- Piece ---

export const donorbox = createPiece({
  displayName: 'Donorbox',
  description: 'Online fundraising platform for nonprofits with recurring donations and campaigns',
  logoUrl: 'https://weavz.io/integrations/donorbox.svg',
  authors: [],
  categories: [PieceCategory.SALES_AND_CRM],
  auth: PieceAuth.BasicAuth({
    displayName: 'Donorbox Authentication',
    description: 'Use your Donorbox account email and API key',
    required: true,
    username: {
      displayName: 'Email',
      description: 'Your Donorbox account email',
    },
    password: {
      displayName: 'API Key',
      description: 'Your Donorbox API key',
    },
  }),
  actions: [getCampaignsAction, getDonationsAction, getDonorsAction, getPlansAction, customApiCallAction],
  triggers: [donationReceivedTrigger],
})
