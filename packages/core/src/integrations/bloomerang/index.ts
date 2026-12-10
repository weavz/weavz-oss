import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.bloomerang.co/v2'

async function bloomerangRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'X-API-KEY': token,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data: any = await response.json()
  if (!response.ok) throw new Error(`Bloomerang API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const getConstituentAction = createAction({
  name: 'get_constituent',
  displayName: 'Get Constituent',
  description: 'Get a constituent by ID',
  requireAuth: true,
  props: {
    constituentId: Property.Number({ displayName: 'Constituent ID', required: true }),
  },
  async run(context) {
    const { constituentId } = context.propsValue as unknown as { constituentId: number }
    return bloomerangRequest(context.auth as unknown as string, `/constituents/${constituentId}`)
  },
})

const createConstituentAction = createAction({
  name: 'create_constituent',
  displayName: 'Create Constituent',
  description: 'Create a new constituent (donor) in Bloomerang',
  requireAuth: true,
  props: {
    type: Property.StaticDropdown({
      displayName: 'Type', required: true,
      options: { options: [
        { label: 'Individual', value: 'Individual' },
        { label: 'Organization', value: 'Organization' },
      ]},
    }),
    firstName: Property.ShortText({ displayName: 'First Name', required: false }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: false }),
    primaryEmail: Property.ShortText({ displayName: 'Primary Email', required: false }),
    primaryPhone: Property.ShortText({ displayName: 'Primary Phone', required: false }),
  },
  async run(context) {
    const { type, firstName, lastName, primaryEmail, primaryPhone } = context.propsValue as unknown as {
      type: string; firstName?: string; lastName?: string; primaryEmail?: string; primaryPhone?: string
    }
    const body: Record<string, unknown> = { Type: type }
    if (firstName) body.FirstName = firstName
    if (lastName) body.LastName = lastName
    if (primaryEmail) body.PrimaryEmail = { Value: primaryEmail }
    if (primaryPhone) body.PrimaryPhone = { Number: primaryPhone }
    return bloomerangRequest(context.auth as unknown as string, '/constituents', 'POST', body)
  },
})

const getDonationAction = createAction({
  name: 'get_donation',
  displayName: 'Get Donation',
  description: 'Get a donation transaction by ID',
  requireAuth: true,
  props: {
    transactionId: Property.Number({ displayName: 'Transaction ID', required: true }),
  },
  async run(context) {
    const { transactionId } = context.propsValue as unknown as { transactionId: number }
    return bloomerangRequest(context.auth as unknown as string, `/transactions/${transactionId}`)
  },
})

const createDonationAction = createAction({
  name: 'create_donation',
  displayName: 'Create Donation',
  description: 'Record a new donation transaction in Bloomerang',
  requireAuth: true,
  props: {
    constituentId: Property.Number({ displayName: 'Constituent ID', required: true }),
    amount: Property.Number({ displayName: 'Amount', required: true }),
    date: Property.ShortText({ displayName: 'Date', description: 'YYYY-MM-DD', required: true }),
    fundId: Property.Number({ displayName: 'Fund ID', required: false }),
    method: Property.StaticDropdown({
      displayName: 'Payment Method', required: false, defaultValue: 'Cash',
      options: { options: [
        { label: 'Cash', value: 'Cash' },
        { label: 'Check', value: 'Check' },
        { label: 'Credit Card', value: 'CreditCard' },
        { label: 'EFT', value: 'EFT' },
        { label: 'Other', value: 'Other' },
      ]},
    }),
  },
  async run(context) {
    const { constituentId, amount, date, fundId, method } = context.propsValue as unknown as {
      constituentId: number; amount: number; date: string; fundId?: number; method?: string
    }
    const body: Record<string, unknown> = {
      AccountId: constituentId,
      Amount: amount,
      Date: date,
      Method: method || 'Cash',
    }
    if (fundId) body.Fund = { Id: fundId }
    return bloomerangRequest(context.auth as unknown as string, '/transactions', 'POST', body)
  },
})

const getCampaignsAction = createAction({
  name: 'get_campaigns',
  displayName: 'Get Campaigns',
  description: 'List campaigns in Bloomerang',
  requireAuth: true,
  props: {
    skip: Property.Number({ displayName: 'Skip', required: false }),
    take: Property.Number({ displayName: 'Take', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const { skip, take } = context.propsValue as unknown as { skip?: number; take?: number }
    const params = new URLSearchParams()
    if (skip !== undefined) params.set('skip', String(skip))
    params.set('take', String(take ?? 50))
    const query = params.toString() ? `?${params}` : ''
    return bloomerangRequest(context.auth as unknown as string, `/campaigns${query}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Bloomerang API',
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
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /constituents)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return bloomerangRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

// --- Triggers ---

const donationReceivedTrigger = createTrigger({
  name: 'donation_received',
  displayName: 'Donation Received',
  description: 'Triggers when a new donation is recorded in Bloomerang',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: { Id: 123, Amount: 50.00, Date: '2025-01-15' },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const lastPoll = (await context.store.get('lastPoll') as string) || new Date(0).toISOString()
    const result = await bloomerangRequest(
      context.auth as unknown as string,
      '/transactions?orderBy=Date&orderDirection=Desc',
    )
    await context.store.put('lastPoll', new Date().toISOString())
    const transactions = Array.isArray(result) ? result : (result.Results || [])
    return transactions.filter((t: any) => new Date(t.Date || t.CreatedDate) > new Date(lastPoll))
  },
})

const constituentCreatedTrigger = createTrigger({
  name: 'constituent_created',
  displayName: 'Constituent Created',
  description: 'Triggers when a new constituent is created in Bloomerang',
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
    const result = await bloomerangRequest(
      context.auth as unknown as string,
      '/constituents?orderBy=CreatedDate&orderDirection=Desc',
    )
    await context.store.put('lastPoll', new Date().toISOString())
    const constituents = Array.isArray(result) ? result : (result.Results || [])
    return constituents.filter((c: any) => new Date(c.CreatedDate) > new Date(lastPoll))
  },
})

// --- Piece ---

export const bloomerang = createPiece({
  displayName: 'Bloomerang',
  description: 'Donor management and fundraising CRM for nonprofits',
  logoUrl: 'https://weavz.io/integrations/bloomerang.svg',
  authors: [],
  categories: [PieceCategory.SALES_AND_CRM],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Bloomerang API key',
    required: true,
  }),
  actions: [
    getConstituentAction, createConstituentAction, getDonationAction,
    createDonationAction, getCampaignsAction, customApiCallAction,
  ],
  triggers: [donationReceivedTrigger, constituentCreatedTrigger],
})
