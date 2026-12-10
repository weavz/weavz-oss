import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.classy.org/2.0'

async function classyRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`Classy API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const getCampaignAction = createAction({
  name: 'get_campaign',
  displayName: 'Get Campaign',
  description: 'Get a campaign by ID',
  requireAuth: true,
  props: {
    campaignId: Property.Number({ displayName: 'Campaign ID', required: true }),
  },
  async run(context) {
    const { campaignId } = context.propsValue as unknown as { campaignId: number }
    const token = (context.auth as any).access_token
    return classyRequest(token, `/campaigns/${campaignId}`)
  },
})

const createCampaignAction = createAction({
  name: 'create_campaign',
  displayName: 'Create Campaign',
  description: 'Create a new fundraising campaign in Classy',
  requireAuth: true,
  props: {
    organizationId: Property.Number({ displayName: 'Organization ID', required: true }),
    name: Property.ShortText({ displayName: 'Campaign Name', required: true }),
    type: Property.StaticDropdown({
      displayName: 'Campaign Type', required: true,
      options: { options: [
        { label: 'Crowdfunding', value: 'crowdfunding' },
        { label: 'Peer to Peer', value: 'peer_to_peer' },
        { label: 'Ticketed', value: 'ticketed' },
        { label: 'Registration', value: 'registration' },
        { label: 'Donation', value: 'donation' },
      ]},
    }),
    goal: Property.Number({ displayName: 'Goal Amount', required: false }),
  },
  async run(context) {
    const { organizationId, name, type, goal } = context.propsValue as unknown as {
      organizationId: number; name: string; type: string; goal?: number
    }
    const token = (context.auth as any).access_token
    const body: Record<string, unknown> = { name, type }
    if (goal !== undefined) body.goal = goal
    return classyRequest(token, `/organizations/${organizationId}/campaigns`, 'POST', body)
  },
})

const getDonationsAction = createAction({
  name: 'get_donations',
  displayName: 'Get Donations',
  description: 'List donation transactions for a campaign',
  requireAuth: true,
  props: {
    campaignId: Property.Number({ displayName: 'Campaign ID', required: true }),
    page: Property.Number({ displayName: 'Page', required: false }),
    per_page: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 20 }),
  },
  async run(context) {
    const { campaignId, page, per_page } = context.propsValue as unknown as {
      campaignId: number; page?: number; per_page?: number
    }
    const token = (context.auth as any).access_token
    const params = new URLSearchParams()
    if (page !== undefined) params.set('page', String(page))
    params.set('per_page', String(per_page ?? 20))
    const query = params.toString() ? `?${params}` : ''
    return classyRequest(token, `/campaigns/${campaignId}/transactions${query}`)
  },
})

const getSupportersAction = createAction({
  name: 'get_supporters',
  displayName: 'Get Supporters',
  description: 'List supporters for a campaign',
  requireAuth: true,
  props: {
    campaignId: Property.Number({ displayName: 'Campaign ID', required: true }),
    page: Property.Number({ displayName: 'Page', required: false }),
  },
  async run(context) {
    const { campaignId, page } = context.propsValue as unknown as { campaignId: number; page?: number }
    const token = (context.auth as any).access_token
    const params = new URLSearchParams()
    if (page !== undefined) params.set('page', String(page))
    const query = params.toString() ? `?${params}` : ''
    return classyRequest(token, `/campaigns/${campaignId}/supporters${query}`)
  },
})

const getFundraisingPagesAction = createAction({
  name: 'get_fundraising_pages',
  displayName: 'Get Fundraising Pages',
  description: 'List fundraising pages for a campaign',
  requireAuth: true,
  props: {
    campaignId: Property.Number({ displayName: 'Campaign ID', required: true }),
  },
  async run(context) {
    const { campaignId } = context.propsValue as unknown as { campaignId: number }
    const token = (context.auth as any).access_token
    return classyRequest(token, `/campaigns/${campaignId}/fundraising-pages`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Classy API',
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
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /campaigns/123)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    const token = (context.auth as any).access_token
    return classyRequest(token, path, method, body ?? undefined)
  },
})

// --- Triggers ---

const donationReceivedTrigger = createTrigger({
  name: 'donation_received',
  displayName: 'Donation Received',
  description: 'Triggers when a new donation is received via Classy',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: { id: 123, amount: 50.00 },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    return [context.payload.body]
  },
})

const supporterRegisteredTrigger = createTrigger({
  name: 'supporter_registered',
  displayName: 'Supporter Registered',
  description: 'Triggers when a new supporter registers via Classy',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: {},
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    return [context.payload.body]
  },
})

// --- Piece ---

export const classy = createPiece({
  displayName: 'Classy',
  description: 'Online fundraising platform for nonprofit organizations',
  logoUrl: 'https://weavz.io/integrations/classy.svg',
  authors: [],
  categories: [PieceCategory.SALES_AND_CRM],
  auth: PieceAuth.OAuth2({
    displayName: 'Classy OAuth2',
    required: true,
    authUrl: 'https://www.classy.org/oauth2/auth',
    tokenUrl: 'https://api.classy.org/oauth2/auth',
    scope: [],
  }),
  actions: [
    getCampaignAction, createCampaignAction, getDonationsAction,
    getSupportersAction, getFundraisingPagesAction, customApiCallAction,
  ],
  triggers: [donationReceivedTrigger, supporterRegisteredTrigger],
})
