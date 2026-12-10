import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

async function propertywareRequest(auth: { apiKey: string; subdomain: string }, path: string, method = 'GET', body?: Record<string, unknown>) {
  const baseUrl = `https://${auth.subdomain}.propertyware.com/pw/api/rest/v1`
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${auth.apiKey}`,
      'Content-Type': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Propertyware API error (${response.status}): ${error}`)
  }
  return response.json()
}

const listUnitsAction = createAction({
  name: 'list_units',
  displayName: 'List Units',
  description: 'List all units in Propertyware',
  requireAuth: true,
  props: {
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    lastUpdatedFrom: Property.ShortText({ displayName: 'Last Updated From', description: 'ISO 8601 date to filter units updated after this date', required: false }),
  },
  async run(context) {
    const { offset, limit, lastUpdatedFrom } = context.propsValue as unknown as { offset?: number; limit?: number; lastUpdatedFrom?: string }
    const auth = context.auth as unknown as { apiKey: string; subdomain: string }
    const params = new URLSearchParams()
    params.set('offset', String(offset ?? 0))
    params.set('limit', String(limit ?? 25))
    if (lastUpdatedFrom) params.set('lastUpdatedAtFrom', lastUpdatedFrom)
    return propertywareRequest(auth, `/units?${params}`)
  },
})

const listTenantsAction = createAction({
  name: 'list_tenants',
  displayName: 'List Tenants',
  description: 'List all tenants in Propertyware',
  requireAuth: true,
  props: {
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    includeDeactivated: Property.Checkbox({ displayName: 'Include Deactivated', required: false, defaultValue: false }),
  },
  async run(context) {
    const { offset, limit, includeDeactivated } = context.propsValue as unknown as { offset?: number; limit?: number; includeDeactivated?: boolean }
    const auth = context.auth as unknown as { apiKey: string; subdomain: string }
    const params = new URLSearchParams()
    params.set('offset', String(offset ?? 0))
    params.set('limit', String(limit ?? 25))
    if (includeDeactivated) params.set('includeDeactivated', 'true')
    return propertywareRequest(auth, `/tenants?${params}`)
  },
})

const listWorkOrdersAction = createAction({
  name: 'list_work_orders',
  displayName: 'List Work Orders',
  description: 'List all work orders in Propertyware',
  requireAuth: true,
  props: {
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    status: Property.ShortText({ displayName: 'Status', description: 'Filter by status (e.g., Open, Closed)', required: false }),
    lastUpdatedFrom: Property.ShortText({ displayName: 'Last Updated From', description: 'ISO 8601 date to filter work orders updated after this date', required: false }),
  },
  async run(context) {
    const { offset, limit, status, lastUpdatedFrom } = context.propsValue as unknown as { offset?: number; limit?: number; status?: string; lastUpdatedFrom?: string }
    const auth = context.auth as unknown as { apiKey: string; subdomain: string }
    const params = new URLSearchParams()
    params.set('offset', String(offset ?? 0))
    params.set('limit', String(limit ?? 25))
    if (status) params.set('status', status)
    if (lastUpdatedFrom) params.set('lastUpdatedAtFrom', lastUpdatedFrom)
    return propertywareRequest(auth, `/workorders?${params}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Propertyware API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    const auth = context.auth as unknown as { apiKey: string; subdomain: string }
    return propertywareRequest(auth, path, method, body ?? undefined)
  },
})

const newWorkOrderTrigger = createTrigger({
  name: 'new_work_order',
  displayName: 'New Work Order',
  description: 'Triggers when a new work order is created in Propertyware',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: {
    id: 1001,
    description: 'Fix leaking faucet',
    status: 'Open',
    priority: 'Normal',
    unitId: 500,
    createdDate: '2025-01-15T10:00:00Z',
  },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const auth = context.auth as unknown as { apiKey: string; subdomain: string }
    const lastPoll = (await context.store.get<string>('lastPoll')) ?? new Date(0).toISOString()
    const now = new Date().toISOString()
    const params = new URLSearchParams()
    params.set('lastUpdatedAtFrom', lastPoll)
    params.set('limit', '100')
    const result = await propertywareRequest(auth, `/workorders?${params}`) as unknown[]
    await context.store.put('lastPoll', now)
    return Array.isArray(result) ? result : []
  },
})

export const propertyware = createPiece({
  displayName: 'Propertyware',
  description: 'Property management software for single-family and low-density housing',
  logoUrl: 'https://weavz.io/integrations/propertyware.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your Propertyware API credentials',
    required: true,
    props: {
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', description: 'Propertyware API key', required: true }),
      subdomain: Property.ShortText({ displayName: 'Subdomain', description: 'Your Propertyware subdomain (e.g., mycompany from mycompany.propertyware.com)', required: true }),
    },
  }),
  actions: [listUnitsAction, listTenantsAction, listWorkOrdersAction, customApiCallAction],
  triggers: [newWorkOrderTrigger],
})
