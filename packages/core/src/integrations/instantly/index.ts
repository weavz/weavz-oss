import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.instantly.ai/api/v2'

async function instantlyRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`Instantly API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const createCampaignAction = createAction({
  name: 'create_campaign',
  displayName: 'Create Campaign',
  description: 'Create a new email outreach campaign',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Campaign Name', required: true }),
    from_email: Property.ShortText({ displayName: 'From Email', description: 'Sender email address', required: true }),
  },
  async run(context) {
    const { name, from_email } = context.propsValue as unknown as { name: string; from_email: string }
    return instantlyRequest(context.auth as unknown as string, '/campaigns', 'POST', { name, from_email })
  },
})

const listCampaignsAction = createAction({
  name: 'list_campaigns',
  displayName: 'List Campaigns',
  description: 'List all campaigns',
  requireAuth: true,
  props: {},
  async run(context) {
    return instantlyRequest(context.auth as unknown as string, '/campaigns')
  },
})

const addLeadsAction = createAction({
  name: 'add_leads',
  displayName: 'Add Leads',
  description: 'Add leads to a campaign',
  requireAuth: true,
  props: {
    campaign_id: Property.ShortText({ displayName: 'Campaign ID', required: true }),
    leads: Property.Json({
      displayName: 'Leads',
      description: 'JSON array of leads, each with email, first_name, last_name',
      required: true,
    }),
  },
  async run(context) {
    const { campaign_id, leads } = context.propsValue as unknown as { campaign_id: string; leads: unknown }
    return instantlyRequest(context.auth as unknown as string, '/leads', 'POST', {
      campaign_id,
      leads,
    })
  },
})

const listLeadsAction = createAction({
  name: 'list_leads',
  displayName: 'List Leads',
  description: 'List leads in a campaign',
  requireAuth: true,
  props: {
    campaign_id: Property.ShortText({ displayName: 'Campaign ID', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const { campaign_id, limit } = context.propsValue as unknown as { campaign_id: string; limit?: number }
    const params = new URLSearchParams({ campaign_id })
    if (limit) params.set('limit', String(limit))
    return instantlyRequest(context.auth as unknown as string, `/leads?${params}`)
  },
})

const getAnalyticsAction = createAction({
  name: 'get_analytics',
  displayName: 'Get Campaign Analytics',
  description: 'Get analytics for a specific campaign',
  requireAuth: true,
  props: {
    campaign_id: Property.ShortText({ displayName: 'Campaign ID', required: true }),
  },
  async run(context) {
    const { campaign_id } = context.propsValue as unknown as { campaign_id: string }
    return instantlyRequest(context.auth as unknown as string, `/analytics/campaigns/${campaign_id}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Instantly API',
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
    return instantlyRequest(context.auth as unknown as string, path, method, body ?? undefined)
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
    const res = await instantlyRequest(context.auth as unknown as string, '/webhooks', 'POST', {
      event: 'lead_replied',
      url: context.webhookUrl,
    })
    await context.store.put('webhookId', (res as { id: string }).id)
  },
  async onDisable(context) {
    const webhookId = (await context.store.get('webhookId')) as string | null
    if (webhookId) {
      try { await instantlyRequest(context.auth as unknown as string, `/webhooks/${webhookId}`, 'DELETE') } catch {}
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

const emailBouncedTrigger = createTrigger({
  name: 'email_bounced',
  displayName: 'Email Bounced',
  description: 'Triggers when an email bounces',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: {
    event: 'email_bounced',
    campaign_id: 'camp_123',
    lead: { email: 'bounced@example.com' },
    bounce_type: 'hard',
  },
  async onEnable(context) {
    const res = await instantlyRequest(context.auth as unknown as string, '/webhooks', 'POST', {
      event: 'email_bounced',
      url: context.webhookUrl,
    })
    await context.store.put('webhookId', (res as { id: string }).id)
  },
  async onDisable(context) {
    const webhookId = (await context.store.get('webhookId')) as string | null
    if (webhookId) {
      try { await instantlyRequest(context.auth as unknown as string, `/webhooks/${webhookId}`, 'DELETE') } catch {}
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

export const instantly = createPiece({
  displayName: 'Instantly',
  description: 'Email outreach and cold email automation platform',
  logoUrl: 'https://weavz.io/integrations/instantly.svg',
  authors: [],
  categories: [PieceCategory.MARKETING],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Instantly API key',
    required: true,
  }),
  actions: [createCampaignAction, listCampaignsAction, addLeadsAction, listLeadsAction, getAnalyticsAction, customApiCallAction],
  triggers: [leadRepliedTrigger, emailBouncedTrigger],
})
