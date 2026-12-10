import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

const BASE_URL = 'https://api.close.com/api/v1'

type CloseMethod = 'GET' | 'POST' | 'PUT'

async function closeRequest(apiKey: string, path: string, method: CloseMethod = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Basic ${btoa(`${apiKey}:`)}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })

  const text = await response.text()
  const data = text ? JSON.parse(text) : { success: true }
  if (!response.ok) throw new Error(`Close API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

function appendPagination(params: URLSearchParams, limit?: number, skip?: number) {
  params.set('_limit', String(Math.min(limit ?? 25, 100)))
  params.set('_skip', String(skip ?? 0))
}

function compact(input: Record<string, unknown>): Record<string, unknown> {
  const body: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined || value === null || value === '') continue
    body[key] = value
  }
  return body
}

const listLeadsAction = createAction({
  name: 'list_leads',
  displayName: 'List Leads',
  description: 'List Close leads using offset pagination and optional query filtering.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query', description: 'Optional Close query string.', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    skip: Property.Number({ displayName: 'Skip', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { query, limit, skip } = context.propsValue as unknown as { query?: string; limit?: number; skip?: number }
    const params = new URLSearchParams()
    appendPagination(params, limit, skip)
    if (query) params.set('query', query)
    return closeRequest(secretTextValue(context.auth, 'Close API key'), `/lead/?${params}`)
  },
})

const getLeadAction = createAction({
  name: 'get_lead',
  displayName: 'Get Lead',
  description: 'Get one Close lead by ID.',
  requireAuth: true,
  props: {
    lead_id: Property.ShortText({ displayName: 'Lead ID', required: true }),
  },
  async run(context) {
    const { lead_id } = context.propsValue as unknown as { lead_id: string }
    return closeRequest(secretTextValue(context.auth, 'Close API key'), `/lead/${encodeURIComponent(lead_id)}/`)
  },
})

const createLeadAction = createAction({
  name: 'create_lead',
  displayName: 'Create Lead',
  description: 'Create a Close lead with optional contact data.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    url: Property.ShortText({ displayName: 'Website URL', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    status_id: Property.ShortText({ displayName: 'Status ID', required: false }),
    contacts: Property.Json({ displayName: 'Contacts', description: 'Optional Close contacts array.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as Record<string, unknown>
    return closeRequest(secretTextValue(context.auth, 'Close API key'), '/lead/', 'POST', compact(props))
  },
})

const updateLeadAction = createAction({
  name: 'update_lead',
  displayName: 'Update Lead',
  description: 'Update selected fields on a Close lead.',
  requireAuth: true,
  props: {
    lead_id: Property.ShortText({ displayName: 'Lead ID', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    url: Property.ShortText({ displayName: 'Website URL', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    status_id: Property.ShortText({ displayName: 'Status ID', required: false }),
  },
  async run(context) {
    const { lead_id, ...updates } = context.propsValue as unknown as Record<string, unknown> & { lead_id: string }
    return closeRequest(secretTextValue(context.auth, 'Close API key'), `/lead/${encodeURIComponent(lead_id)}/`, 'PUT', compact(updates))
  },
})

const listContactsAction = createAction({
  name: 'list_contacts',
  displayName: 'List Contacts',
  description: 'List Close contacts, optionally filtered by lead ID or query.',
  requireAuth: true,
  props: {
    lead_id: Property.ShortText({ displayName: 'Lead ID', required: false }),
    query: Property.ShortText({ displayName: 'Query', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    skip: Property.Number({ displayName: 'Skip', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { lead_id, query, limit, skip } = context.propsValue as unknown as {
      lead_id?: string
      query?: string
      limit?: number
      skip?: number
    }
    const params = new URLSearchParams()
    appendPagination(params, limit, skip)
    if (lead_id) params.set('lead_id', lead_id)
    if (query) params.set('query', query)
    return closeRequest(secretTextValue(context.auth, 'Close API key'), `/contact/?${params}`)
  },
})

const createContactAction = createAction({
  name: 'create_contact',
  displayName: 'Create Contact',
  description: 'Create a Close contact under an existing lead.',
  requireAuth: true,
  props: {
    lead_id: Property.ShortText({ displayName: 'Lead ID', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    phone: Property.ShortText({ displayName: 'Phone', required: false }),
  },
  async run(context) {
    const { lead_id, name, title, email, phone } = context.propsValue as unknown as {
      lead_id: string
      name: string
      title?: string
      email?: string
      phone?: string
    }
    return closeRequest(secretTextValue(context.auth, 'Close API key'), '/contact/', 'POST', compact({
      lead_id,
      name,
      title,
      emails: email ? [{ email, type: 'office' }] : undefined,
      phones: phone ? [{ phone, type: 'office' }] : undefined,
    }))
  },
})

const listOpportunitiesAction = createAction({
  name: 'list_opportunities',
  displayName: 'List Opportunities',
  description: 'List Close opportunities, optionally filtered by lead ID.',
  requireAuth: true,
  props: {
    lead_id: Property.ShortText({ displayName: 'Lead ID', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    skip: Property.Number({ displayName: 'Skip', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { lead_id, limit, skip } = context.propsValue as unknown as { lead_id?: string; limit?: number; skip?: number }
    const params = new URLSearchParams()
    appendPagination(params, limit, skip)
    if (lead_id) params.set('lead_id', lead_id)
    return closeRequest(secretTextValue(context.auth, 'Close API key'), `/opportunity/?${params}`)
  },
})

const createOpportunityAction = createAction({
  name: 'create_opportunity',
  displayName: 'Create Opportunity',
  description: 'Create a Close opportunity for a lead.',
  requireAuth: true,
  props: {
    lead_id: Property.ShortText({ displayName: 'Lead ID', required: true }),
    status_id: Property.ShortText({ displayName: 'Status ID', required: true }),
    value: Property.Number({ displayName: 'Value', description: 'Opportunity value in cents.', required: false }),
    note: Property.LongText({ displayName: 'Note', required: false }),
    confidence: Property.Number({ displayName: 'Confidence', description: '0-100 confidence percentage.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as Record<string, unknown>
    return closeRequest(secretTextValue(context.auth, 'Close API key'), '/opportunity/', 'POST', compact(props))
  },
})

export const close = createPiece({
  displayName: 'Close',
  description: 'Sales CRM leads, contacts, opportunities, and pipeline workflows',
  logoUrl: 'https://weavz.io/integrations/close.svg',
  authors: [],
  categories: [PieceCategory.SALES_AND_CRM],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Close API key. Requests use HTTP Basic auth with the API key as the username.',
    required: true,
  }),
  actions: [
    listLeadsAction,
    getLeadAction,
    createLeadAction,
    updateLeadAction,
    listContactsAction,
    createContactAction,
    listOpportunitiesAction,
    createOpportunityAction,
  ],
  triggers: [],
})
