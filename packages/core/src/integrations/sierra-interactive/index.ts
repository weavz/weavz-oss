import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.sierrainteractive.com/v2'

async function sierraRequest(auth: { apiKey: string; siteId: string }, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Sierra-ApiKey': auth.apiKey,
      'Sierra-SiteId': auth.siteId,
      'Content-Type': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Sierra Interactive API error (${response.status}): ${error}`)
  }
  return response.json()
}

const listLeadsAction = createAction({
  name: 'list_leads',
  displayName: 'List Leads',
  description: 'List leads in Sierra Interactive',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    sortBy: Property.ShortText({ displayName: 'Sort By', description: 'Field to sort by (e.g., createdDate, lastActivityDate)', required: false }),
  },
  async run(context) {
    const { page, limit, sortBy } = context.propsValue as unknown as { page?: number; limit?: number; sortBy?: string }
    const auth = context.auth as unknown as { apiKey: string; siteId: string }
    const params = new URLSearchParams()
    params.set('page', String(page ?? 1))
    params.set('limit', String(limit ?? 25))
    if (sortBy) params.set('sortBy', sortBy)
    return sierraRequest(auth, `/leads?${params}`)
  },
})

const createLeadAction = createAction({
  name: 'create_lead',
  displayName: 'Create Lead',
  description: 'Create a new lead in Sierra Interactive',
  requireAuth: true,
  props: {
    firstName: Property.ShortText({ displayName: 'First Name', required: true }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: false }),
    email: Property.ShortText({ displayName: 'Email', required: true }),
    phone: Property.ShortText({ displayName: 'Phone', required: false }),
    source: Property.ShortText({ displayName: 'Source', description: 'Lead source', required: false }),
    leadType: Property.StaticDropdown({
      displayName: 'Lead Type', required: false,
      options: { options: [{ label: 'Buyer', value: 'Buyer' }, { label: 'Seller', value: 'Seller' }, { label: 'Both', value: 'Both' }] },
    }),
    assignTo: Property.ShortText({ displayName: 'Assign To Agent Email', description: 'Email of the agent to assign', required: false }),
  },
  async run(context) {
    const { firstName, lastName, email, phone, source, leadType, assignTo } = context.propsValue as unknown as {
      firstName: string; lastName?: string; email: string; phone?: string; source?: string; leadType?: string; assignTo?: string
    }
    const auth = context.auth as unknown as { apiKey: string; siteId: string }
    const leadData: Record<string, unknown> = { firstName, email }
    if (lastName) leadData.lastName = lastName
    if (phone) leadData.phone = phone
    if (source) leadData.source = source
    if (leadType) leadData.leadType = leadType
    if (assignTo) leadData.assignTo = { email: assignTo }
    return sierraRequest(auth, '/leads', 'POST', leadData)
  },
})

const listPropertiesAction = createAction({
  name: 'list_properties',
  displayName: 'List Properties',
  description: 'List properties or saved searches',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const { page, limit } = context.propsValue as unknown as { page?: number; limit?: number }
    const auth = context.auth as unknown as { apiKey: string; siteId: string }
    const params = new URLSearchParams()
    params.set('page', String(page ?? 1))
    params.set('limit', String(limit ?? 25))
    return sierraRequest(auth, `/properties?${params}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Sierra Interactive API',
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
    const auth = context.auth as unknown as { apiKey: string; siteId: string }
    return sierraRequest(auth, path, method, body ?? undefined)
  },
})

const newLeadTrigger = createTrigger({
  name: 'new_lead',
  displayName: 'New Lead',
  description: 'Triggers when a new lead is registered in Sierra Interactive',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: {},
  async onEnable(context) {
    const auth = context.auth as unknown as { apiKey: string; siteId: string }
    const webhookUrl = context.webhookUrl
    const response = await sierraRequest(auth, '/webhooks', 'POST', {
      url: webhookUrl,
      event: 'lead.created',
    })
    await context.store.put('webhookId', (response as any).id ?? (response as any).data?.id)
  },
  async onDisable(context) {
    const auth = context.auth as unknown as { apiKey: string; siteId: string }
    const webhookId = await context.store.get('webhookId')
    if (webhookId) {
      await sierraRequest(auth, `/webhooks/${webhookId}`, 'DELETE')
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

export const sierraInteractive = createPiece({
  displayName: 'Sierra Interactive',
  description: 'Real estate platform for lead generation, IDX websites, and CRM',
  logoUrl: 'https://weavz.io/integrations/sierra-interactive.svg',
  authors: [],
  categories: [PieceCategory.SALES_AND_CRM],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your Sierra Interactive API credentials',
    required: true,
    props: {
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', description: 'Sierra Interactive API key', required: true }),
      siteId: Property.ShortText({ displayName: 'Site ID', description: 'Your Sierra Interactive site ID', required: true }),
    },
  }),
  actions: [listLeadsAction, createLeadAction, listPropertiesAction, customApiCallAction],
  triggers: [newLeadTrigger],
})
