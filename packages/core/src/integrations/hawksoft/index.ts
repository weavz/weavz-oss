import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.hawksoft.com/v1'

async function hawksoftRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>): Promise<any> {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`HawkSoft API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const getClientAction = createAction({
  name: 'get_client',
  displayName: 'Get Client',
  description: 'Get a client by ID from HawkSoft',
  requireAuth: true,
  props: {
    clientId: Property.ShortText({ displayName: 'Client ID', required: true }),
  },
  async run(context) {
    const { clientId } = context.propsValue as unknown as { clientId: string }
    return hawksoftRequest(context.auth as unknown as string, `/clients/${clientId}`)
  },
})

const createClientAction = createAction({
  name: 'create_client',
  displayName: 'Create Client',
  description: 'Create a new client in HawkSoft',
  requireAuth: true,
  props: {
    firstName: Property.ShortText({ displayName: 'First Name', required: true }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: true }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    phone: Property.ShortText({ displayName: 'Phone', required: false }),
    address: Property.ShortText({ displayName: 'Address', required: false }),
  },
  async run(context) {
    const { firstName, lastName, email, phone, address } = context.propsValue as unknown as {
      firstName: string; lastName: string; email?: string; phone?: string; address?: string
    }
    const body: Record<string, unknown> = { firstName, lastName }
    if (email) body.email = email
    if (phone) body.phone = phone
    if (address) body.address = address
    return hawksoftRequest(context.auth as unknown as string, '/clients', 'POST', body)
  },
})

const getPoliciesAction = createAction({
  name: 'get_policies',
  displayName: 'Get Policies',
  description: 'List policies for a client in HawkSoft',
  requireAuth: true,
  props: {
    clientId: Property.ShortText({ displayName: 'Client ID', required: true }),
  },
  async run(context) {
    const { clientId } = context.propsValue as unknown as { clientId: string }
    return hawksoftRequest(context.auth as unknown as string, `/clients/${clientId}/policies`)
  },
})

const getClaimsAction = createAction({
  name: 'get_claims',
  displayName: 'Get Claims',
  description: 'List claims from HawkSoft',
  requireAuth: true,
  props: {
    clientId: Property.ShortText({ displayName: 'Client ID', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const { clientId, status, limit } = context.propsValue as unknown as {
      clientId?: string; status?: string; limit?: number
    }
    const params = new URLSearchParams()
    if (clientId) params.set('clientId', clientId)
    if (status) params.set('status', status)
    params.set('limit', String(limit ?? 50))
    const query = params.toString() ? `?${params}` : ''
    return hawksoftRequest(context.auth as unknown as string, `/claims${query}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the HawkSoft API',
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
    return hawksoftRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

// --- Triggers ---

const policyUpdatedTrigger = createTrigger({
  name: 'policy_updated',
  displayName: 'Policy Updated',
  description: 'Triggers when a policy is updated in HawkSoft',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: { id: '123', policyNumber: 'POL-001' },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const lastPoll = (await context.store.get('lastPoll') as string) || new Date(0).toISOString()
    const result = await hawksoftRequest(
      context.auth as unknown as string,
      '/policies?sort=-modifiedDate',
    )
    await context.store.put('lastPoll', new Date().toISOString())
    const policies = Array.isArray(result) ? result : (result.data || [])
    return policies.filter((p: any) => new Date(p.modifiedDate || p.updatedAt) > new Date(lastPoll))
  },
})

const claimFiledTrigger = createTrigger({
  name: 'claim_filed',
  displayName: 'Claim Filed',
  description: 'Triggers when a new claim is filed in HawkSoft',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: { id: '123', claimNumber: 'CLM-001' },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const lastPoll = (await context.store.get('lastPoll') as string) || new Date(0).toISOString()
    const result = await hawksoftRequest(
      context.auth as unknown as string,
      '/claims?sort=-createdDate',
    )
    await context.store.put('lastPoll', new Date().toISOString())
    const claims = Array.isArray(result) ? result : (result.data || [])
    return claims.filter((c: any) => new Date(c.createdDate || c.createdAt) > new Date(lastPoll))
  },
})

// --- Piece ---

export const hawksoft = createPiece({
  displayName: 'HawkSoft',
  description: 'Insurance agency management system for client management, policies, and claims',
  logoUrl: 'https://weavz.io/integrations/hawksoft.svg',
  authors: [],
  categories: [PieceCategory.SALES_AND_CRM],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your HawkSoft API key',
    required: true,
  }),
  actions: [getClientAction, createClientAction, getPoliciesAction, getClaimsAction, customApiCallAction],
  triggers: [policyUpdatedTrigger, claimFiledTrigger],
})
