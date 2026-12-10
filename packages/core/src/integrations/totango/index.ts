import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.totango.com/api/v1'

async function totangoRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'app-token': token,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`Totango API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const searchAccountsAction = createAction({
  name: 'search_accounts',
  displayName: 'Search Accounts',
  description: 'Search for accounts in Totango',
  requireAuth: true,
  props: {
    query: Property.Json({ displayName: 'Query', description: 'Search query object', required: true }),
    count: Property.Number({ displayName: 'Count', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const { query, count } = context.propsValue as unknown as {
      query: Record<string, unknown>; count?: number
    }
    return totangoRequest(context.auth as unknown as string, '/search/accounts', 'POST', {
      query,
      count: count ?? 25,
    })
  },
})

const createTouchpointAction = createAction({
  name: 'create_touchpoint',
  displayName: 'Create Touchpoint',
  description: 'Create a touchpoint for an account in Totango',
  requireAuth: true,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
    content: Property.LongText({ displayName: 'Content', required: true }),
    subject: Property.ShortText({ displayName: 'Subject', required: true }),
    type: Property.StaticDropdown({
      displayName: 'Type', required: true,
      options: { options: [{ label: 'Call', value: 'call' }, { label: 'Email', value: 'email' }, { label: 'Meeting', value: 'meeting' }, { label: 'Other', value: 'other' }] },
    }),
  },
  async run(context) {
    const { accountId, content, subject, type } = context.propsValue as unknown as {
      accountId: string; content: string; subject: string; type: string
    }
    return totangoRequest(context.auth as unknown as string, '/touchpoints', 'POST', {
      accountId,
      content,
      subject,
      type,
    })
  },
})

const listSegmentsAction = createAction({
  name: 'list_segments',
  displayName: 'List Segments',
  description: 'List all segments in Totango',
  requireAuth: true,
  props: {},
  async run(context) {
    return totangoRequest(context.auth as unknown as string, '/segments')
  },
})

const getHealthAction = createAction({
  name: 'get_health',
  displayName: 'Get Account Health',
  description: 'Get the health status of an account in Totango',
  requireAuth: true,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
  },
  async run(context) {
    const { accountId } = context.propsValue as unknown as { accountId: string }
    return totangoRequest(context.auth as unknown as string, `/accounts/${accountId}/health`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Totango API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /accounts)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return totangoRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

// --- Triggers ---

const healthChangedTrigger = createTrigger({
  name: 'health_changed',
  displayName: 'Health Score Changed',
  description: 'Triggers when account health scores change in Totango',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: {
    id: 'acct_123',
    name: 'Acme Corp',
    health: 'green',
    previousHealth: 'yellow',
    lastUpdated: '2025-01-15T10:00:00Z',
  },
  async onEnable(context) {
    await context.store.put('healthMap', JSON.stringify({}))
  },
  async onDisable(context) {
    await context.store.delete('healthMap')
  },
  async run(context) {
    const healthMap = JSON.parse(
      (await context.store.get<string>('healthMap')) ?? '{}',
    ) as Record<string, string>
    const result = await totangoRequest(
      context.auth as unknown as string,
      '/search/accounts',
      'POST',
      { query: {}, count: 100 },
    ) as { accounts?: Array<{ id: string; health?: string; [key: string]: unknown }> }
    const accounts = result.accounts ?? []
    const changed: Array<Record<string, unknown>> = []
    const newHealthMap: Record<string, string> = {}
    for (const account of accounts) {
      const currentHealth = account.health ?? 'unknown'
      newHealthMap[account.id] = currentHealth
      const previousHealth = healthMap[account.id]
      if (previousHealth && previousHealth !== currentHealth) {
        changed.push({ ...account, previousHealth })
      }
    }
    await context.store.put('healthMap', JSON.stringify(newHealthMap))
    return changed
  },
})

export const totango = createPiece({
  displayName: 'Totango',
  description: 'Customer success platform for managing customer health and engagement',
  logoUrl: 'https://weavz.io/integrations/totango.svg',
  authors: [],
  categories: [PieceCategory.SALES_AND_CRM],
  auth: PieceAuth.SecretText({
    displayName: 'API Token',
    description: 'Your Totango app-token',
    required: true,
  }),
  actions: [searchAccountsAction, createTouchpointAction, listSegmentsAction, getHealthAction, customApiCallAction],
  triggers: [healthChangedTrigger],
})
