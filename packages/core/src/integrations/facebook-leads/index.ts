import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://graph.facebook.com/v19.0'

async function fbRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const sep = path.includes('?') ? '&' : '?'
  const url = `${BASE_URL}${path}${sep}access_token=${token}`
  const response = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data: any = await response.json()
  if (!response.ok) throw new Error(`Facebook API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const listFormsAction = createAction({
  name: 'list_forms',
  displayName: 'List Lead Forms',
  description: 'List lead generation forms for a Facebook page',
  requireAuth: true,
  props: {
    pageId: Property.ShortText({ displayName: 'Page ID', required: true }),
  },
  async run(context) {
    const { pageId } = context.propsValue as unknown as { pageId: string }
    return fbRequest((context.auth as any).access_token, `/${pageId}/leadgen_forms`)
  },
})

const getLeadsAction = createAction({
  name: 'get_leads',
  displayName: 'Get Leads',
  description: 'Get leads from a lead generation form',
  requireAuth: true,
  props: {
    formId: Property.ShortText({ displayName: 'Form ID', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const { formId, limit } = context.propsValue as unknown as { formId: string; limit?: number }
    return fbRequest((context.auth as any).access_token, `/${formId}/leads?limit=${limit ?? 25}`)
  },
})

const getLeadDetailAction = createAction({
  name: 'get_lead_detail',
  displayName: 'Get Lead Detail',
  description: 'Get detailed information for a specific lead',
  requireAuth: true,
  props: {
    leadId: Property.ShortText({ displayName: 'Lead ID', required: true }),
  },
  async run(context) {
    const { leadId } = context.propsValue as unknown as { leadId: string }
    return fbRequest((context.auth as any).access_token, `/${leadId}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Facebook Graph API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [
        { label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' },
        { label: 'DELETE', value: 'DELETE' },
      ]},
    }),
    path: Property.ShortText({ displayName: 'Path', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
    queryParams: Property.Object({ displayName: 'Query Parameters', required: false }),
  },
  async run(context) {
    const { method, path, body, queryParams } = context.propsValue as unknown as {
      method: string; path: string; body?: Record<string, unknown>; queryParams?: Record<string, string>
    }
    const params = queryParams && Object.keys(queryParams).length > 0 ? '?' + new URLSearchParams(queryParams).toString() : ''
    return fbRequest((context.auth as any).access_token, `${path}${params}`, method, body ?? undefined)
  },
})

// --- Triggers ---

const newLeadTrigger = createTrigger({
  name: 'new_lead',
  displayName: 'New Lead',
  description: 'Triggers when a new lead is submitted through a lead generation form',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    pageId: Property.ShortText({ displayName: 'Page ID', required: true }),
  },
  sampleData: {
    entry: [{
      id: '123456789',
      time: 1704067200,
      changes: [{
        field: 'leadgen',
        value: {
          form_id: '987654321',
          leadgen_id: '111222333',
          page_id: '123456789',
          created_time: 1704067200,
        },
      }],
    }],
  },
  async onEnable(context) {
    const { pageId } = context.propsValue as unknown as { pageId: string }
    const token = (context.auth as any).access_token
    // Subscribe the page to leadgen webhooks
    const res = await fbRequest(token, `/${pageId}/subscribed_apps`, 'POST', {
      subscribed_fields: ['leadgen'],
    })
    await context.store.put('pageId', pageId)
    await context.store.put('webhookUrl', context.webhookUrl)
    return res
  },
  async onDisable(context) {
    const pageId = (await context.store.get('pageId')) as string | null
    if (pageId) {
      try {
        const token = (context.auth as any).access_token
        await fbRequest(token, `/${pageId}/subscribed_apps`, 'DELETE')
      } catch { /* ignore cleanup errors */ }
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

// --- Piece ---

export const facebookLeads = createPiece({
  displayName: 'Facebook Leads',
  description: 'Manage and retrieve leads from Facebook lead generation forms',
  logoUrl: 'https://weavz.io/integrations/facebook-leads.svg',
  authors: [],
  categories: [PieceCategory.MARKETING],
  auth: PieceAuth.OAuth2({
    displayName: 'Facebook OAuth2',
    required: true,
    authUrl: 'https://www.facebook.com/v19.0/dialog/oauth',
    tokenUrl: 'https://graph.facebook.com/v19.0/oauth/access_token',
    scope: ['pages_manage_ads', 'leads_retrieval', 'pages_show_list', 'pages_read_engagement', 'pages_manage_metadata', 'business_management'],
  }),
  actions: [
    listFormsAction,
    getLeadsAction,
    getLeadDetailAction,
    customApiCallAction,
  ],
  triggers: [
    newLeadTrigger,
  ],
})
