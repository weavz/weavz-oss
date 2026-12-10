import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.mintlify.com/v1'

async function mintlifyRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`Mintlify API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const updateDocsAction = createAction({
  name: 'update_docs',
  displayName: 'Deploy Docs',
  description: 'Trigger a new documentation deployment',
  requireAuth: true,
  props: {},
  async run(context) {
    return mintlifyRequest(context.auth as unknown as string, '/deploy', 'POST')
  },
})

const listPagesAction = createAction({
  name: 'list_pages',
  displayName: 'List Pages',
  description: 'List all documentation pages',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const { limit } = context.propsValue as unknown as { limit?: number }
    const params = limit ? `?limit=${limit}` : ''
    return mintlifyRequest(context.auth as unknown as string, `/pages${params}`)
  },
})

const getAnalyticsAction = createAction({
  name: 'get_analytics',
  displayName: 'Get Analytics',
  description: 'Get documentation analytics',
  requireAuth: true,
  props: {
    startDate: Property.ShortText({ displayName: 'Start Date', description: 'ISO date (e.g. 2025-01-01)', required: false }),
    endDate: Property.ShortText({ displayName: 'End Date', description: 'ISO date (e.g. 2025-01-31)', required: false }),
  },
  async run(context) {
    const { startDate, endDate } = context.propsValue as unknown as { startDate?: string; endDate?: string }
    const params = new URLSearchParams()
    if (startDate) params.set('startDate', startDate)
    if (endDate) params.set('endDate', endDate)
    const query = params.toString()
    return mintlifyRequest(context.auth as unknown as string, `/analytics${query ? `?${query}` : ''}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Mintlify API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /pages)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return mintlifyRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

// --- Triggers ---

const deploymentCompletedTrigger = createTrigger({
  name: 'deployment_completed',
  displayName: 'Deployment Completed',
  description: 'Triggers when a documentation deployment is completed',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: {
    event: 'deployment.completed',
    deployment: { id: 'deploy_123', status: 'completed', url: 'https://docs.example.com' },
    completed_at: '2025-01-15T10:00:00.000Z',
  },
  async onEnable(context) {
    const res = await mintlifyRequest(context.auth as unknown as string, '/webhooks', 'POST', {
      url: context.webhookUrl,
      events: ['deployment.completed'],
    })
    await context.store.put('webhookId', (res as { id: string }).id)
  },
  async onDisable(context) {
    const webhookId = (await context.store.get('webhookId')) as string | null
    if (webhookId) {
      try { await mintlifyRequest(context.auth as unknown as string, `/webhooks/${webhookId}`, 'DELETE') } catch {}
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

export const mintlify = createPiece({
  displayName: 'Mintlify',
  description: 'Modern documentation platform with beautiful defaults',
  logoUrl: 'https://weavz.io/integrations/mintlify.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Mintlify API key',
    required: true,
  }),
  actions: [updateDocsAction, listPagesAction, getAnalyticsAction, customApiCallAction],
  triggers: [deploymentCompletedTrigger],
})
