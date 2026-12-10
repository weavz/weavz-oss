import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.kvcore.com/v2'

async function kvcoreRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`kvCORE API error (${response.status}): ${error}`)
  }
  return response.json()
}

function compactObject(input: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => {
    if (value === undefined || value === null || value === '') return false
    if (Array.isArray(value) && value.length === 0) return false
    return true
  }))
}

const listLeadsAction = createAction({
  name: 'list_leads',
  displayName: 'List Leads',
  description: 'List leads with optional filtering',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 25 }),
    query: Property.ShortText({ displayName: 'Search Query', description: 'Search leads by name, email, or phone', required: false }),
  },
  async run(context) {
    const { page, perPage, query } = context.propsValue as unknown as { page?: number; perPage?: number; query?: string }
    const params = new URLSearchParams()
    params.set('page', String(page ?? 1))
    params.set('per_page', String(perPage ?? 25))
    if (query) params.set('query', query)
    return kvcoreRequest(context.auth as unknown as string, `/leads?${params}`)
  },
})

const getLeadAction = createAction({
  name: 'get_lead',
  displayName: 'Get Lead',
  description: 'Get a specific lead by ID',
  requireAuth: true,
  props: {
    leadId: Property.ShortText({ displayName: 'Lead ID', required: true }),
  },
  async run(context) {
    const { leadId } = context.propsValue as unknown as { leadId: string }
    return kvcoreRequest(context.auth as unknown as string, `/leads/${leadId}`)
  },
})

const createLeadAction = createAction({
  name: 'create_lead',
  displayName: 'Create Lead',
  description: 'Create a new lead in kvCORE',
  requireAuth: true,
  props: {
    firstName: Property.ShortText({ displayName: 'First Name', required: true }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: false }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    phone: Property.ShortText({ displayName: 'Phone', required: false }),
    source: Property.ShortText({ displayName: 'Source', description: 'Lead source (e.g., Website, Zillow)', required: false }),
    tags: Property.ShortText({ displayName: 'Tags', description: 'Comma-separated tags', required: false }),
  },
  async run(context) {
    const { firstName, lastName, email, phone, source, tags } = context.propsValue as unknown as {
      firstName: string; lastName?: string; email?: string; phone?: string; source?: string; tags?: string
    }
    const leadData: Record<string, unknown> = { first_name: firstName }
    if (lastName) leadData.last_name = lastName
    if (email) leadData.email = email
    if (phone) leadData.phone = phone
    if (source) leadData.source = source
    if (tags) leadData.tags = tags.split(',').map(t => t.trim())
    return kvcoreRequest(context.auth as unknown as string, '/leads', 'POST', leadData)
  },
})

const updateLeadAction = createAction({
  name: 'update_lead',
  displayName: 'Update Lead',
  description: 'Update a kvCORE lead by ID.',
  requireAuth: true,
  props: {
    leadId: Property.ShortText({ displayName: 'Lead ID', required: true }),
    body: Property.Json({ displayName: 'Body', description: 'kvCORE lead fields to update.', required: true }),
  },
  async run(context) {
    const { leadId, body } = context.propsValue as unknown as { leadId: string; body: Record<string, unknown> }
    return kvcoreRequest(context.auth as unknown as string, `/leads/${encodeURIComponent(leadId)}`, 'PATCH', body)
  },
})

const deleteLeadAction = createAction({
  name: 'delete_lead',
  displayName: 'Delete Lead',
  description: 'Delete a kvCORE lead by ID.',
  requireAuth: true,
  props: {
    leadId: Property.ShortText({ displayName: 'Lead ID', required: true }),
  },
  async run(context) {
    const { leadId } = context.propsValue as unknown as { leadId: string }
    return kvcoreRequest(context.auth as unknown as string, `/leads/${encodeURIComponent(leadId)}`, 'DELETE')
  },
})

const listPropertiesAction = createAction({
  name: 'list_properties',
  displayName: 'List Properties',
  description: 'List properties in kvCORE',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const { page, perPage } = context.propsValue as unknown as { page?: number; perPage?: number }
    const params = new URLSearchParams()
    params.set('page', String(page ?? 1))
    params.set('per_page', String(perPage ?? 25))
    return kvcoreRequest(context.auth as unknown as string, `/properties?${params}`)
  },
})

const getPropertyAction = createAction({
  name: 'get_property',
  displayName: 'Get Property',
  description: 'Get one kvCORE property by ID.',
  requireAuth: true,
  props: {
    propertyId: Property.ShortText({ displayName: 'Property ID', required: true }),
  },
  async run(context) {
    const { propertyId } = context.propsValue as unknown as { propertyId: string }
    return kvcoreRequest(context.auth as unknown as string, `/properties/${encodeURIComponent(propertyId)}`)
  },
})

const listWebhooksAction = createAction({
  name: 'list_webhooks',
  displayName: 'List Webhooks',
  description: 'List kvCORE webhook subscriptions visible to the API key.',
  requireAuth: true,
  props: {},
  async run(context) {
    return kvcoreRequest(context.auth as unknown as string, '/webhooks')
  },
})

const createWebhookAction = createAction({
  name: 'create_webhook',
  displayName: 'Create Webhook',
  description: 'Create a kvCORE webhook subscription.',
  requireAuth: true,
  props: {
    url: Property.ShortText({ displayName: 'Webhook URL', required: true }),
    event: Property.ShortText({ displayName: 'Event', description: 'Example: lead.created or lead.updated.', required: true }),
    body: Property.Json({ displayName: 'Additional Body', required: false }),
  },
  async run(context) {
    const { url, event, body } = context.propsValue as unknown as { url: string; event: string; body?: Record<string, unknown> }
    return kvcoreRequest(context.auth as unknown as string, '/webhooks', 'POST', compactObject({ ...(body ?? {}), url, event }))
  },
})

const deleteWebhookAction = createAction({
  name: 'delete_webhook',
  displayName: 'Delete Webhook',
  description: 'Delete a kvCORE webhook subscription by ID.',
  requireAuth: true,
  props: {
    webhookId: Property.ShortText({ displayName: 'Webhook ID', required: true }),
  },
  async run(context) {
    const { webhookId } = context.propsValue as unknown as { webhookId: string }
    return kvcoreRequest(context.auth as unknown as string, `/webhooks/${encodeURIComponent(webhookId)}`, 'DELETE')
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the kvCORE API',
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
    return kvcoreRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

const newLeadTrigger = createTrigger({
  name: 'new_lead',
  displayName: 'New Lead',
  description: 'Triggers when a new lead is created in kvCORE',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: {},
  async onEnable(context) {
    const webhookUrl = context.webhookUrl
    const response = await kvcoreRequest(context.auth as unknown as string, '/webhooks', 'POST', {
      url: webhookUrl,
      event: 'lead.created',
    })
    await context.store.put('webhookId', (response as any).id ?? (response as any).data?.id)
  },
  async onDisable(context) {
    const webhookId = await context.store.get('webhookId')
    if (webhookId) {
      await kvcoreRequest(context.auth as unknown as string, `/webhooks/${webhookId}`, 'DELETE')
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

export const kvcore = createPiece({
  displayName: 'kvCORE',
  description: 'Real estate platform for lead generation, IDX websites, and CRM',
  logoUrl: 'https://weavz.io/integrations/kvcore.svg',
  authors: [],
  categories: [PieceCategory.SALES_AND_CRM],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your kvCORE API key (Settings > API)',
    required: true,
  }),
  actions: [
    listLeadsAction,
    getLeadAction,
    createLeadAction,
    updateLeadAction,
    deleteLeadAction,
    listPropertiesAction,
    getPropertyAction,
    listWebhooksAction,
    createWebhookAction,
    deleteWebhookAction,
    customApiCallAction,
  ],
  triggers: [newLeadTrigger],
})
