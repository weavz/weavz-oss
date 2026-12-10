import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://server.smartlead.ai/api/v1'

async function smartleadRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const separator = path.includes('?') ? '&' : '?'
  const url = `${BASE_URL}${path}${separator}api_key=${token}`
  const response = await fetch(url, {
    method,
    headers: {
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`SmartLead API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const createCampaignAction = createAction({
  name: 'create_campaign',
  displayName: 'Create Campaign',
  description: 'Create a new email campaign',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Campaign Name', required: true }),
  },
  async run(context) {
    const { name } = context.propsValue as unknown as { name: string }
    return smartleadRequest(context.auth as unknown as string, '/campaigns/create', 'POST', { name })
  },
})

const listCampaignsAction = createAction({
  name: 'list_campaigns',
  displayName: 'List Campaigns',
  description: 'List all campaigns',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const { limit } = context.propsValue as unknown as { limit?: number }
    const params = limit ? `?limit=${limit}` : ''
    return smartleadRequest(context.auth as unknown as string, `/campaigns${params}`)
  },
})

const addLeadsAction = createAction({
  name: 'add_leads',
  displayName: 'Add Leads',
  description: 'Add leads to a campaign',
  requireAuth: true,
  props: {
    campaignId: Property.ShortText({ displayName: 'Campaign ID', required: true }),
    lead_list: Property.Json({
      displayName: 'Lead List',
      description: 'JSON array of leads, each with email, first_name, last_name',
      required: true,
    }),
  },
  async run(context) {
    const { campaignId, lead_list } = context.propsValue as unknown as { campaignId: string; lead_list: unknown }
    return smartleadRequest(context.auth as unknown as string, `/campaigns/${campaignId}/leads`, 'POST', {
      lead_list,
    })
  },
})

const getAnalyticsAction = createAction({
  name: 'get_analytics',
  displayName: 'Get Campaign Analytics',
  description: 'Get analytics for a specific campaign',
  requireAuth: true,
  props: {
    campaignId: Property.ShortText({ displayName: 'Campaign ID', required: true }),
  },
  async run(context) {
    const { campaignId } = context.propsValue as unknown as { campaignId: string }
    return smartleadRequest(context.auth as unknown as string, `/campaigns/${campaignId}/analytics`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the SmartLead API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /campaigns)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return smartleadRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

// --- Triggers ---

const leadRepliedTrigger = createTrigger({
  name: 'lead_replied',
  displayName: 'Lead Replied',
  description: 'Triggers when a lead replies to an email',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: {},
  async onEnable(context) {
    const res = await smartleadRequest(context.auth as unknown as string, '/webhooks', 'POST', {
      event: 'LEAD_REPLY',
      url: context.webhookUrl,
    })
    await context.store.put('webhookId', (res as { id: string }).id)
  },
  async onDisable(context) {
    const webhookId = (await context.store.get('webhookId')) as string | null
    if (webhookId) {
      try { await smartleadRequest(context.auth as unknown as string, `/webhooks/${webhookId}`, 'DELETE') } catch {}
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

const emailSentTrigger = createTrigger({
  name: 'email_sent',
  displayName: 'Email Sent',
  description: 'Triggers when an email is sent from a campaign',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: {
    event: 'EMAIL_SENT',
    campaign_id: 'camp_123',
    lead: { email: 'lead@example.com' },
    sent_at: '2025-01-01T00:00:00.000Z',
  },
  async onEnable(context) {
    const res = await smartleadRequest(context.auth as unknown as string, '/webhooks', 'POST', {
      event: 'EMAIL_SENT',
      url: context.webhookUrl,
    })
    await context.store.put('webhookId', (res as { id: string }).id)
  },
  async onDisable(context) {
    const webhookId = (await context.store.get('webhookId')) as string | null
    if (webhookId) {
      try { await smartleadRequest(context.auth as unknown as string, `/webhooks/${webhookId}`, 'DELETE') } catch {}
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

export const smartlead = createPiece({
  displayName: 'SmartLead',
  description: 'AI-powered cold email outreach and lead generation platform',
  logoUrl: 'https://weavz.io/integrations/smartlead.svg',
  authors: [],
  categories: [PieceCategory.MARKETING],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your SmartLead API key',
    required: true,
  }),
  actions: [createCampaignAction, listCampaignsAction, addLeadsAction, getAnalyticsAction, customApiCallAction],
  triggers: [leadRepliedTrigger, emailSentTrigger],
})
