import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.unbounce.com'

async function unbounceRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`Unbounce API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const listPagesAction = createAction({
  name: 'list_pages',
  displayName: 'List Pages',
  description: 'List all landing pages',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    offset: Property.Number({ displayName: 'Offset', required: false }),
  },
  async run(context) {
    const { limit, offset } = context.propsValue as unknown as { limit?: number; offset?: number }
    const params = new URLSearchParams()
    if (limit) params.set('limit', String(limit))
    if (offset) params.set('offset', String(offset))
    const query = params.toString()
    return unbounceRequest(context.auth as unknown as string, `/pages${query ? `?${query}` : ''}`)
  },
})

const getLeadsAction = createAction({
  name: 'get_leads',
  displayName: 'Get Leads',
  description: 'Get leads for a specific landing page',
  requireAuth: true,
  props: {
    pageId: Property.ShortText({ displayName: 'Page ID', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const { pageId, limit } = context.propsValue as unknown as { pageId: string; limit?: number }
    return unbounceRequest(context.auth as unknown as string, `/pages/${pageId}/leads?limit=${limit ?? 25}`)
  },
})

const listDomainsAction = createAction({
  name: 'list_domains',
  displayName: 'List Domains',
  description: 'List all domains in your Unbounce account',
  requireAuth: true,
  props: {},
  async run(context) {
    return unbounceRequest(context.auth as unknown as string, '/domains')
  },
})

const getPageStatsAction = createAction({
  name: 'get_page_stats',
  displayName: 'Get Page Stats',
  description: 'Get statistics for a specific landing page',
  requireAuth: true,
  props: {
    pageId: Property.ShortText({ displayName: 'Page ID', required: true }),
  },
  async run(context) {
    const { pageId } = context.propsValue as unknown as { pageId: string }
    return unbounceRequest(context.auth as unknown as string, `/pages/${pageId}/stats`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Unbounce API',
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
    return unbounceRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

// --- Triggers ---

const newLeadTrigger = createTrigger({
  name: 'new_lead',
  displayName: 'New Lead',
  description: 'Triggers when a new lead is captured on a landing page',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: {
    event: 'lead.created',
    page_id: 'page_123',
    lead: { email: 'lead@example.com', name: 'Jane Doe' },
    created_at: '2025-01-15T10:00:00.000Z',
  },
  async onEnable(context) {
    const res = await unbounceRequest(context.auth as unknown as string, '/webhooks', 'POST', {
      url: context.webhookUrl,
      event: 'lead.created',
    })
    await context.store.put('webhookId', (res as { id: string }).id)
  },
  async onDisable(context) {
    const webhookId = (await context.store.get('webhookId')) as string | null
    if (webhookId) {
      try { await unbounceRequest(context.auth as unknown as string, `/webhooks/${webhookId}`, 'DELETE') } catch {}
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

export const unbounce = createPiece({
  displayName: 'Unbounce',
  description: 'Landing page builder and conversion optimization platform',
  logoUrl: 'https://weavz.io/integrations/unbounce.svg',
  authors: [],
  categories: [PieceCategory.MARKETING],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Unbounce API key',
    required: true,
  }),
  actions: [listPagesAction, getLeadsAction, listDomainsAction, getPageStatsAction, customApiCallAction],
  triggers: [newLeadTrigger],
})
