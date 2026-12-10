import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.hubapi.com'
const MAX_SEARCH_LIMIT = 200
const ASSOCIATIONS_API_VERSION = '2026-03'

type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

const CRM_OBJECT_OPTIONS = [
  { label: 'Contacts', value: 'contacts' },
  { label: 'Companies', value: 'companies' },
  { label: 'Deals', value: 'deals' },
  { label: 'Tickets', value: 'tickets' },
]

const ASSOCIATION_CATEGORY_OPTIONS = [
  { label: 'HubSpot Defined', value: 'HUBSPOT_DEFINED' },
  { label: 'User Defined', value: 'USER_DEFINED' },
  { label: 'Integrator Defined', value: 'INTEGRATOR_DEFINED' },
]

const OBJECT_TYPE_ALIASES: Record<string, string> = {
  contact: 'contacts',
  contacts: 'contacts',
  company: 'companies',
  companies: 'companies',
  deal: 'deals',
  deals: 'deals',
  ticket: 'tickets',
  tickets: 'tickets',
  product: 'products',
  products: 'products',
  line_item: 'line_items',
  line_items: 'line_items',
  lineitem: 'line_items',
  lineitems: 'line_items',
  task: 'tasks',
  tasks: 'tasks',
}

const ASSOCIATION_OBJECT_TYPE_ALIASES: Record<string, string> = {
  contact: 'contact',
  contacts: 'contact',
  company: 'company',
  companies: 'company',
  deal: 'deal',
  deals: 'deal',
  ticket: 'ticket',
  tickets: 'ticket',
  product: 'product',
  products: 'product',
  line_item: 'line_item',
  line_items: 'line_item',
  lineitem: 'line_item',
  lineitems: 'line_item',
}

function getAccessToken(auth: unknown): string {
  const token = (auth as { access_token?: string } | undefined)?.access_token
  if (!token) throw new Error('HubSpot connection is missing an access token')
  return token
}

function normalizeObjectType(objectType: unknown): string {
  const value = String(objectType || '').trim()
  if (!value) throw new Error('Object type is required')
  return OBJECT_TYPE_ALIASES[value.toLowerCase()] || value
}

function normalizeAssociationObjectType(objectType: unknown): string {
  const value = String(objectType || '').trim()
  if (!value) throw new Error('Object type is required')
  return ASSOCIATION_OBJECT_TYPE_ALIASES[value.toLowerCase()] || value
}

function splitCommaList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String).map((item) => item.trim()).filter(Boolean)
  if (typeof value !== 'string') return []
  return value.split(',').map((item) => item.trim()).filter(Boolean)
}

function appendRepeatedParams(params: URLSearchParams, key: string, value: unknown) {
  for (const item of splitCommaList(value)) params.append(key, item)
}

function parseJsonLike(value: unknown, label: string): unknown {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value === 'string') {
    try {
      return JSON.parse(value)
    } catch {
      throw new Error(`${label} must be valid JSON`)
    }
  }
  return value
}

function coerceProperties(properties: unknown): Record<string, unknown> {
  const parsed = parseJsonLike(properties, 'Properties')
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Properties must be a JSON object')
  }
  return parsed as Record<string, unknown>
}

function buildPath(path: string, params?: URLSearchParams): string {
  const query = params?.toString()
  return query ? `${path}?${query}` : path
}

async function readResponseBody(response: Response): Promise<unknown> {
  if (response.status === 204) return { success: true }
  const text = await response.text()
  if (!text) return { success: true }
  const contentType = response.headers.get('content-type') || ''
  if (contentType.includes('application/json')) return JSON.parse(text)
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

async function hubspotFetch(token: string, url: string, method: HttpMethod = 'GET', body?: unknown, headers?: Record<string, unknown>): Promise<any> {
  const safeHeaders: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/json',
    'Content-Type': 'application/json',
  }

  for (const [key, value] of Object.entries(headers || {})) {
    const normalized = key.toLowerCase()
    if (['authorization', 'cookie', 'host', 'content-length'].includes(normalized)) continue
    if (value !== undefined && value !== null) safeHeaders[key] = String(value)
  }

  const response = await fetch(url, {
    method,
    headers: safeHeaders,
    ...(body !== undefined && method !== 'GET' ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
  })
  const data = await readResponseBody(response)
  if (!response.ok) throw new Error(`HubSpot API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  return data
}

async function hubspotRequest(token: string, path: string, method: HttpMethod = 'GET', body?: unknown, headers?: Record<string, unknown>): Promise<any> {
  return hubspotFetch(token, `${BASE_URL}${path}`, method, body, headers)
}

function normalizeCustomApiUrl(input: string): string {
  const raw = input.trim()
  if (!raw) throw new Error('URL is required')
  if (raw.startsWith('/')) return `${BASE_URL}${raw}`
  if (!raw.includes('://')) return `${BASE_URL}/${raw}`

  const url = new URL(raw)
  if (url.protocol !== 'https:' || url.hostname !== 'api.hubapi.com') {
    throw new Error('Custom API calls must use a HubSpot API path or https://api.hubapi.com URL')
  }
  return url.toString()
}

function buildObjectQuery(props: Record<string, unknown>): URLSearchParams {
  const params = new URLSearchParams()
  appendRepeatedParams(params, 'properties', props.properties)
  appendRepeatedParams(params, 'propertiesWithHistory', props.propertiesWithHistory)
  appendRepeatedParams(params, 'associations', props.associations)
  if (props.idProperty) params.set('idProperty', String(props.idProperty))
  if (props.after) params.set('after', String(props.after))
  if (props.limit) params.set('limit', String(props.limit))
  if (props.archived !== undefined && props.archived !== '') params.set('archived', String(props.archived))
  return params
}

// --- Shared Dropdowns ---

const objectTypeDropdown = Property.StaticDropdown({
  displayName: 'Object Type',
  required: true,
  options: { options: CRM_OBJECT_OPTIONS },
})

const associationCategoryDropdown = Property.StaticDropdown({
  displayName: 'Association Category',
  required: false,
  defaultValue: 'HUBSPOT_DEFINED',
  options: { options: ASSOCIATION_CATEGORY_OPTIONS },
})

const pipelineDropdown = Property.Dropdown({
  displayName: 'Pipeline',
  required: false,
  refreshers: [],
  async options({ auth }: any) {
    const token = auth?.access_token
    if (!token) return { disabled: true, placeholder: 'Connect HubSpot first', options: [] }
    const data = await hubspotRequest(token, '/crm/v3/pipelines/deals')
    return {
      disabled: false,
      options: (data.results || []).map((p: any) => ({ label: p.label, value: p.id })),
    }
  },
} as any)

const dealStageDropdown = Property.Dropdown({
  displayName: 'Deal Stage',
  required: false,
  refreshers: ['pipeline_dropdown'],
  async options({ auth }: any, ctx: any) {
    const token = auth?.access_token
    const pipelineId = ctx?.input?.pipeline_dropdown as string
    if (!token) return { disabled: true, placeholder: 'Connect HubSpot first', options: [] }
    if (!pipelineId) return { disabled: true, placeholder: 'Select a pipeline first', options: [] }
    const pipeline = await hubspotRequest(token, `/crm/v3/pipelines/deals/${pipelineId}`)
    return {
      disabled: false,
      options: (pipeline.stages || []).map((s: any) => ({ label: s.label, value: s.id })),
    }
  },
} as any)

// --- Generic CRM Object Actions ---

const listCrmObjectsAction = createAction({
  name: 'list_crm_objects',
  displayName: 'List CRM Objects',
  description: 'List CRM records for a standard or custom object type',
  requireAuth: true,
  props: {
    objectType: Property.ShortText({ displayName: 'Object Type', description: 'Examples: contacts, companies, deals, tickets, products, line_items, or a custom object type ID', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 10 }),
    after: Property.ShortText({ displayName: 'After (Cursor)', required: false }),
    properties: Property.ShortText({ displayName: 'Properties', description: 'Comma-separated property names to include', required: false }),
    associations: Property.ShortText({ displayName: 'Associations', description: 'Comma-separated object types to include associations for', required: false }),
    archived: Property.Checkbox({ displayName: 'Archived', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    const objectType = normalizeObjectType(props.objectType)
    const params = buildObjectQuery(props)
    return hubspotRequest(getAccessToken(context.auth), buildPath(`/crm/v3/objects/${objectType}`, params))
  },
})

const getCrmObjectAction = createAction({
  name: 'get_crm_object',
  displayName: 'Get CRM Object',
  description: 'Get a CRM record by object type and ID',
  requireAuth: true,
  props: {
    objectType: Property.ShortText({ displayName: 'Object Type', description: 'Examples: contacts, companies, deals, tickets, products, line_items, or a custom object type ID', required: true }),
    objectId: Property.ShortText({ displayName: 'Object ID', required: true }),
    idProperty: Property.ShortText({ displayName: 'ID Property', description: 'Optional unique property name, such as email for contacts', required: false }),
    properties: Property.ShortText({ displayName: 'Properties', description: 'Comma-separated property names to include', required: false }),
    propertiesWithHistory: Property.ShortText({ displayName: 'Properties With History', description: 'Comma-separated property names with history', required: false }),
    associations: Property.ShortText({ displayName: 'Associations', description: 'Comma-separated object types to include associations for', required: false }),
    archived: Property.Checkbox({ displayName: 'Archived', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    const objectType = normalizeObjectType(props.objectType)
    const params = buildObjectQuery(props)
    return hubspotRequest(getAccessToken(context.auth), buildPath(`/crm/v3/objects/${objectType}/${props.objectId}`, params))
  },
})

const createCrmObjectAction = createAction({
  name: 'create_crm_object',
  displayName: 'Create CRM Object',
  description: 'Create a CRM record for a standard or custom object type',
  requireAuth: true,
  props: {
    objectType: Property.ShortText({ displayName: 'Object Type', description: 'Examples: contacts, companies, deals, tickets, products, line_items, or a custom object type ID', required: true }),
    properties: Property.Object({ displayName: 'Properties', required: true }),
    associations: Property.Json({ displayName: 'Associations', description: 'Optional HubSpot associations array for create requests', required: false }),
  },
  async run(context) {
    const { objectType, properties, associations } = context.propsValue as Record<string, unknown>
    const body: Record<string, unknown> = { properties: coerceProperties(properties) }
    const parsedAssociations = parseJsonLike(associations, 'Associations')
    if (parsedAssociations) body.associations = parsedAssociations
    return hubspotRequest(getAccessToken(context.auth), `/crm/v3/objects/${normalizeObjectType(objectType)}`, 'POST', body)
  },
})

const updateCrmObjectAction = createAction({
  name: 'update_crm_object',
  displayName: 'Update CRM Object',
  description: 'Update a CRM record for a standard or custom object type',
  requireAuth: true,
  props: {
    objectType: Property.ShortText({ displayName: 'Object Type', description: 'Examples: contacts, companies, deals, tickets, products, line_items, or a custom object type ID', required: true }),
    objectId: Property.ShortText({ displayName: 'Object ID', required: true }),
    idProperty: Property.ShortText({ displayName: 'ID Property', description: 'Optional unique property name, such as email for contacts', required: false }),
    properties: Property.Object({ displayName: 'Properties', description: 'Properties to update', required: true }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    const params = new URLSearchParams()
    if (props.idProperty) params.set('idProperty', String(props.idProperty))
    return hubspotRequest(
      getAccessToken(context.auth),
      buildPath(`/crm/v3/objects/${normalizeObjectType(props.objectType)}/${props.objectId}`, params),
      'PATCH',
      { properties: coerceProperties(props.properties) },
    )
  },
})

// --- Standard CRM Actions ---

const listContactsAction = createAction({
  name: 'list_contacts',
  displayName: 'List Contacts',
  description: 'List contacts in your HubSpot CRM',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 10 }),
    after: Property.ShortText({ displayName: 'After (Cursor)', required: false }),
    properties: Property.ShortText({ displayName: 'Properties', description: 'Comma-separated property names to include', required: false }),
    associations: Property.ShortText({ displayName: 'Associations', description: 'Comma-separated object types to include associations for', required: false }),
  },
  async run(context) {
    const params = buildObjectQuery(context.propsValue as Record<string, unknown>)
    return hubspotRequest(getAccessToken(context.auth), buildPath('/crm/v3/objects/contacts', params))
  },
})

const getContactAction = createAction({
  name: 'get_contact',
  displayName: 'Get Contact',
  description: 'Get a contact by ID or another unique property',
  requireAuth: true,
  props: {
    contactId: Property.ShortText({ displayName: 'Contact ID', required: true }),
    idProperty: Property.ShortText({ displayName: 'ID Property', description: 'Optional unique property name, such as email', required: false }),
    properties: Property.ShortText({ displayName: 'Properties', description: 'Comma-separated property names', required: false }),
    associations: Property.ShortText({ displayName: 'Associations', description: 'Comma-separated object types to include associations for', required: false }),
  },
  async run(context) {
    const { contactId } = context.propsValue as any
    const params = buildObjectQuery(context.propsValue as Record<string, unknown>)
    return hubspotRequest(getAccessToken(context.auth), buildPath(`/crm/v3/objects/contacts/${contactId}`, params))
  },
})

const createContactAction = createAction({
  name: 'create_contact',
  displayName: 'Create Contact',
  description: 'Create a new contact in HubSpot',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email', required: true }),
    firstName: Property.ShortText({ displayName: 'First Name', required: false }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: false }),
    phone: Property.ShortText({ displayName: 'Phone', required: false }),
    company: Property.ShortText({ displayName: 'Company', required: false }),
    additionalProperties: Property.Object({ displayName: 'Additional Properties', required: false }),
    associations: Property.Json({ displayName: 'Associations', description: 'Optional HubSpot associations array for create requests', required: false }),
  },
  async run(context) {
    const { email, firstName, lastName, phone, company, additionalProperties, associations } = context.propsValue as any
    const properties: Record<string, unknown> = { email }
    if (firstName) properties.firstname = firstName
    if (lastName) properties.lastname = lastName
    if (phone) properties.phone = phone
    if (company) properties.company = company
    if (additionalProperties) Object.assign(properties, additionalProperties)
    const body: Record<string, unknown> = { properties }
    const parsedAssociations = parseJsonLike(associations, 'Associations')
    if (parsedAssociations) body.associations = parsedAssociations
    return hubspotRequest(getAccessToken(context.auth), '/crm/v3/objects/contacts', 'POST', body)
  },
})

const updateContactAction = createAction({
  name: 'update_contact',
  displayName: 'Update Contact',
  description: 'Update an existing contact',
  requireAuth: true,
  props: {
    contactId: Property.ShortText({ displayName: 'Contact ID', required: true }),
    idProperty: Property.ShortText({ displayName: 'ID Property', description: 'Optional unique property name, such as email', required: false }),
    properties: Property.Object({ displayName: 'Properties', description: 'Properties to update', required: true }),
  },
  async run(context) {
    const { contactId, properties, idProperty } = context.propsValue as any
    const params = new URLSearchParams()
    if (idProperty) params.set('idProperty', idProperty)
    return hubspotRequest(getAccessToken(context.auth), buildPath(`/crm/v3/objects/contacts/${contactId}`, params), 'PATCH', { properties: coerceProperties(properties) })
  },
})

const listCompaniesAction = createAction({
  name: 'list_companies',
  displayName: 'List Companies',
  description: 'List companies in your HubSpot CRM',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 10 }),
    after: Property.ShortText({ displayName: 'After (Cursor)', required: false }),
    properties: Property.ShortText({ displayName: 'Properties', description: 'Comma-separated property names to include', required: false }),
    associations: Property.ShortText({ displayName: 'Associations', description: 'Comma-separated object types to include associations for', required: false }),
  },
  async run(context) {
    const params = buildObjectQuery(context.propsValue as Record<string, unknown>)
    return hubspotRequest(getAccessToken(context.auth), buildPath('/crm/v3/objects/companies', params))
  },
})

const getCompanyAction = createAction({
  name: 'get_company',
  displayName: 'Get Company',
  description: 'Get a company by ID or another unique property',
  requireAuth: true,
  props: {
    companyId: Property.ShortText({ displayName: 'Company ID', required: true }),
    idProperty: Property.ShortText({ displayName: 'ID Property', description: 'Optional unique property name, such as domain', required: false }),
    properties: Property.ShortText({ displayName: 'Properties', description: 'Comma-separated property names', required: false }),
    associations: Property.ShortText({ displayName: 'Associations', description: 'Comma-separated object types to include associations for', required: false }),
  },
  async run(context) {
    const { companyId } = context.propsValue as any
    const params = buildObjectQuery(context.propsValue as Record<string, unknown>)
    return hubspotRequest(getAccessToken(context.auth), buildPath(`/crm/v3/objects/companies/${companyId}`, params))
  },
})

const createCompanyAction = createAction({
  name: 'create_company',
  displayName: 'Create Company',
  description: 'Create a new company in HubSpot',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Company Name', required: true }),
    domain: Property.ShortText({ displayName: 'Domain', required: false }),
    industry: Property.ShortText({ displayName: 'Industry', required: false }),
    additionalProperties: Property.Object({ displayName: 'Additional Properties', required: false }),
    associations: Property.Json({ displayName: 'Associations', description: 'Optional HubSpot associations array for create requests', required: false }),
  },
  async run(context) {
    const { name, domain, industry, additionalProperties, associations } = context.propsValue as any
    const properties: Record<string, unknown> = { name }
    if (domain) properties.domain = domain
    if (industry) properties.industry = industry
    if (additionalProperties) Object.assign(properties, additionalProperties)
    const body: Record<string, unknown> = { properties }
    const parsedAssociations = parseJsonLike(associations, 'Associations')
    if (parsedAssociations) body.associations = parsedAssociations
    return hubspotRequest(getAccessToken(context.auth), '/crm/v3/objects/companies', 'POST', body)
  },
})

const updateCompanyAction = createAction({
  name: 'update_company',
  displayName: 'Update Company',
  description: 'Update an existing company',
  requireAuth: true,
  props: {
    companyId: Property.ShortText({ displayName: 'Company ID', required: true }),
    idProperty: Property.ShortText({ displayName: 'ID Property', description: 'Optional unique property name, such as domain', required: false }),
    properties: Property.Object({ displayName: 'Properties', description: 'Properties to update', required: true }),
  },
  async run(context) {
    const { companyId, properties, idProperty } = context.propsValue as any
    const params = new URLSearchParams()
    if (idProperty) params.set('idProperty', idProperty)
    return hubspotRequest(getAccessToken(context.auth), buildPath(`/crm/v3/objects/companies/${companyId}`, params), 'PATCH', { properties: coerceProperties(properties) })
  },
})

const listDealsAction = createAction({
  name: 'list_deals',
  displayName: 'List Deals',
  description: 'List deals in your HubSpot CRM',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 10 }),
    after: Property.ShortText({ displayName: 'After (Cursor)', required: false }),
    properties: Property.ShortText({ displayName: 'Properties', description: 'Comma-separated property names to include', required: false }),
    associations: Property.ShortText({ displayName: 'Associations', description: 'Comma-separated object types to include associations for', required: false }),
  },
  async run(context) {
    const params = buildObjectQuery(context.propsValue as Record<string, unknown>)
    return hubspotRequest(getAccessToken(context.auth), buildPath('/crm/v3/objects/deals', params))
  },
})

const getDealAction = createAction({
  name: 'get_deal',
  displayName: 'Get Deal',
  description: 'Get a deal by ID',
  requireAuth: true,
  props: {
    dealId: Property.ShortText({ displayName: 'Deal ID', required: true }),
    idProperty: Property.ShortText({ displayName: 'ID Property', required: false }),
    properties: Property.ShortText({ displayName: 'Properties', description: 'Comma-separated property names', required: false }),
    associations: Property.ShortText({ displayName: 'Associations', description: 'Comma-separated object types to include associations for', required: false }),
  },
  async run(context) {
    const { dealId } = context.propsValue as any
    const params = buildObjectQuery(context.propsValue as Record<string, unknown>)
    return hubspotRequest(getAccessToken(context.auth), buildPath(`/crm/v3/objects/deals/${dealId}`, params))
  },
})

const createDealAction = createAction({
  name: 'create_deal',
  displayName: 'Create Deal',
  description: 'Create a new deal in HubSpot',
  requireAuth: true,
  props: {
    dealName: Property.ShortText({ displayName: 'Deal Name', required: true }),
    pipeline_dropdown: pipelineDropdown,
    pipeline: Property.ShortText({ displayName: 'Pipeline (ID)', description: 'Pipeline ID used if dropdown is empty', required: false }),
    deal_stage_dropdown: dealStageDropdown,
    dealStage: Property.ShortText({ displayName: 'Deal Stage (ID)', description: 'Stage ID used if dropdown is empty', required: false }),
    amount: Property.ShortText({ displayName: 'Amount', required: false }),
    closeDate: Property.ShortText({ displayName: 'Close Date', description: 'YYYY-MM-DD or ISO datetime', required: false }),
    additionalProperties: Property.Object({ displayName: 'Additional Properties', required: false }),
    associations: Property.Json({ displayName: 'Associations', description: 'Optional HubSpot associations array for create requests', required: false }),
  },
  async run(context) {
    const { dealName, pipeline_dropdown, pipeline, deal_stage_dropdown, dealStage, amount, closeDate, additionalProperties, associations } = context.propsValue as any
    const properties: Record<string, unknown> = { dealname: dealName }
    const pipelineId = pipeline_dropdown || pipeline
    const stageId = deal_stage_dropdown || dealStage
    if (pipelineId) properties.pipeline = pipelineId
    if (stageId) properties.dealstage = stageId
    if (amount) properties.amount = amount
    if (closeDate) properties.closedate = closeDate
    if (additionalProperties) Object.assign(properties, additionalProperties)
    const body: Record<string, unknown> = { properties }
    const parsedAssociations = parseJsonLike(associations, 'Associations')
    if (parsedAssociations) body.associations = parsedAssociations
    return hubspotRequest(getAccessToken(context.auth), '/crm/v3/objects/deals', 'POST', body)
  },
})

const updateDealAction = createAction({
  name: 'update_deal',
  displayName: 'Update Deal',
  description: 'Update an existing deal',
  requireAuth: true,
  props: {
    dealId: Property.ShortText({ displayName: 'Deal ID', required: true }),
    idProperty: Property.ShortText({ displayName: 'ID Property', required: false }),
    pipeline_dropdown: pipelineDropdown,
    pipeline: Property.ShortText({ displayName: 'Pipeline (ID)', description: 'Pipeline ID used if dropdown is empty', required: false }),
    deal_stage_dropdown: dealStageDropdown,
    dealStage: Property.ShortText({ displayName: 'Deal Stage (ID)', description: 'Stage ID used if dropdown is empty', required: false }),
    properties: Property.Object({ displayName: 'Additional Properties', description: 'Other properties to update', required: false }),
  },
  async run(context) {
    const { dealId, idProperty, pipeline_dropdown, pipeline, deal_stage_dropdown, dealStage, properties: extraProps } = context.propsValue as any
    const properties: Record<string, unknown> = { ...(extraProps || {}) }
    const pipelineId = pipeline_dropdown || pipeline
    const stageId = deal_stage_dropdown || dealStage
    if (pipelineId) properties.pipeline = pipelineId
    if (stageId) properties.dealstage = stageId
    const params = new URLSearchParams()
    if (idProperty) params.set('idProperty', idProperty)
    return hubspotRequest(getAccessToken(context.auth), buildPath(`/crm/v3/objects/deals/${dealId}`, params), 'PATCH', { properties })
  },
})

const listTicketsAction = createAction({
  name: 'list_tickets',
  displayName: 'List Tickets',
  description: 'List tickets in your HubSpot CRM',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 10 }),
    after: Property.ShortText({ displayName: 'After (Cursor)', required: false }),
    properties: Property.ShortText({ displayName: 'Properties', description: 'Comma-separated property names to include', required: false }),
    associations: Property.ShortText({ displayName: 'Associations', description: 'Comma-separated object types to include associations for', required: false }),
  },
  async run(context) {
    const params = buildObjectQuery(context.propsValue as Record<string, unknown>)
    return hubspotRequest(getAccessToken(context.auth), buildPath('/crm/v3/objects/tickets', params))
  },
})

const getTicketAction = createAction({
  name: 'get_ticket',
  displayName: 'Get Ticket',
  description: 'Get a ticket by ID',
  requireAuth: true,
  props: {
    ticketId: Property.ShortText({ displayName: 'Ticket ID', required: true }),
    idProperty: Property.ShortText({ displayName: 'ID Property', required: false }),
    properties: Property.ShortText({ displayName: 'Properties', description: 'Comma-separated property names', required: false }),
    associations: Property.ShortText({ displayName: 'Associations', description: 'Comma-separated object types to include associations for', required: false }),
  },
  async run(context) {
    const { ticketId } = context.propsValue as any
    const params = buildObjectQuery(context.propsValue as Record<string, unknown>)
    return hubspotRequest(getAccessToken(context.auth), buildPath(`/crm/v3/objects/tickets/${ticketId}`, params))
  },
})

const createTicketAction = createAction({
  name: 'create_ticket',
  displayName: 'Create Ticket',
  description: 'Create a new ticket in HubSpot',
  requireAuth: true,
  props: {
    subject: Property.ShortText({ displayName: 'Subject', required: true }),
    content: Property.LongText({ displayName: 'Content', required: false }),
    pipeline: Property.ShortText({ displayName: 'Pipeline ID', description: 'HubSpot hs_pipeline value', required: false }),
    pipelineStage: Property.ShortText({ displayName: 'Pipeline Stage ID', description: 'HubSpot hs_pipeline_stage value', required: false }),
    priority: Property.ShortText({ displayName: 'Priority', required: false }),
    additionalProperties: Property.Object({ displayName: 'Additional Properties', required: false }),
    associations: Property.Json({ displayName: 'Associations', description: 'Optional HubSpot associations array for create requests', required: false }),
  },
  async run(context) {
    const { subject, content, pipeline, pipelineStage, priority, additionalProperties, associations } = context.propsValue as any
    const properties: Record<string, unknown> = { subject }
    if (content) properties.content = content
    if (pipeline) properties.hs_pipeline = pipeline
    if (pipelineStage) properties.hs_pipeline_stage = pipelineStage
    if (priority) properties.hs_ticket_priority = priority
    if (additionalProperties) Object.assign(properties, additionalProperties)
    const body: Record<string, unknown> = { properties }
    const parsedAssociations = parseJsonLike(associations, 'Associations')
    if (parsedAssociations) body.associations = parsedAssociations
    return hubspotRequest(getAccessToken(context.auth), '/crm/v3/objects/tickets', 'POST', body)
  },
})

const updateTicketAction = createAction({
  name: 'update_ticket',
  displayName: 'Update Ticket',
  description: 'Update an existing ticket',
  requireAuth: true,
  props: {
    ticketId: Property.ShortText({ displayName: 'Ticket ID', required: true }),
    idProperty: Property.ShortText({ displayName: 'ID Property', required: false }),
    properties: Property.Object({ displayName: 'Properties', description: 'Properties to update', required: true }),
  },
  async run(context) {
    const { ticketId, idProperty, properties } = context.propsValue as any
    const params = new URLSearchParams()
    if (idProperty) params.set('idProperty', idProperty)
    return hubspotRequest(getAccessToken(context.auth), buildPath(`/crm/v3/objects/tickets/${ticketId}`, params), 'PATCH', { properties: coerceProperties(properties) })
  },
})

const searchCrmAction = createAction({
  name: 'search_crm',
  displayName: 'Search CRM',
  description: 'Search CRM objects using HubSpot filters',
  requireAuth: true,
  props: {
    objectType: objectTypeDropdown,
    query: Property.ShortText({ displayName: 'Search Query', required: false }),
    filterGroups: Property.Json({ displayName: 'Filter Groups', description: 'HubSpot filter groups JSON', required: false }),
    sorts: Property.Json({ displayName: 'Sorts', description: 'Optional HubSpot sorts array, for example ["-createdate"]', required: false }),
    properties: Property.ShortText({ displayName: 'Properties', description: 'Comma-separated property names to return', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 10 }),
    after: Property.ShortText({ displayName: 'After (Cursor)', required: false }),
  },
  async run(context) {
    const { objectType, query, filterGroups, sorts, properties, limit, after } = context.propsValue as any
    const safeLimit = Math.min(Number(limit || 10), MAX_SEARCH_LIMIT)
    const body: Record<string, unknown> = { limit: safeLimit }
    if (after) body.after = after
    if (query) body.query = query
    const parsedFilterGroups = parseJsonLike(filterGroups, 'Filter Groups')
    if (parsedFilterGroups) body.filterGroups = parsedFilterGroups
    const parsedSorts = parseJsonLike(sorts, 'Sorts')
    if (parsedSorts) body.sorts = parsedSorts
    const selectedProperties = splitCommaList(properties)
    if (selectedProperties.length > 0) body.properties = selectedProperties
    return hubspotRequest(getAccessToken(context.auth), `/crm/v3/objects/${normalizeObjectType(objectType)}/search`, 'POST', body)
  },
})

const searchCrmObjectsAction = createAction({
  name: 'search_crm_objects',
  displayName: 'Search CRM Objects',
  description: 'Search standard or custom CRM objects using HubSpot filters',
  requireAuth: true,
  props: {
    objectType: Property.ShortText({ displayName: 'Object Type', description: 'Examples: contacts, companies, deals, tickets, products, line_items, or a custom object type ID', required: true }),
    query: Property.ShortText({ displayName: 'Search Query', required: false }),
    filterGroups: Property.Json({ displayName: 'Filter Groups', description: 'HubSpot filter groups JSON', required: false }),
    sorts: Property.Json({ displayName: 'Sorts', description: 'Optional HubSpot sorts array, for example ["-createdate"]', required: false }),
    properties: Property.ShortText({ displayName: 'Properties', description: 'Comma-separated property names to return', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 10 }),
    after: Property.ShortText({ displayName: 'After (Cursor)', required: false }),
  },
  async run(context) {
    const { objectType, query, filterGroups, sorts, properties, limit, after } = context.propsValue as any
    const body: Record<string, unknown> = { limit: Math.min(Number(limit || 10), MAX_SEARCH_LIMIT) }
    if (after) body.after = after
    if (query) body.query = query
    const parsedFilterGroups = parseJsonLike(filterGroups, 'Filter Groups')
    if (parsedFilterGroups) body.filterGroups = parsedFilterGroups
    const parsedSorts = parseJsonLike(sorts, 'Sorts')
    if (parsedSorts) body.sorts = parsedSorts
    const selectedProperties = splitCommaList(properties)
    if (selectedProperties.length > 0) body.properties = selectedProperties
    return hubspotRequest(getAccessToken(context.auth), `/crm/v3/objects/${normalizeObjectType(objectType)}/search`, 'POST', body)
  },
})

const listPropertiesAction = createAction({
  name: 'list_properties',
  displayName: 'List Properties',
  description: 'List properties for a CRM object type',
  requireAuth: true,
  props: {
    objectType: Property.ShortText({ displayName: 'Object Type', description: 'Examples: contacts, companies, deals, tickets, products, line_items, or a custom object type ID', required: true }),
    archived: Property.Checkbox({ displayName: 'Archived', required: false, defaultValue: false }),
  },
  async run(context) {
    const { objectType, archived } = context.propsValue as any
    const params = new URLSearchParams()
    if (archived !== undefined) params.set('archived', String(archived))
    return hubspotRequest(getAccessToken(context.auth), buildPath(`/crm/v3/properties/${normalizeObjectType(objectType)}`, params))
  },
})

// --- Association Actions ---

const listAssociationLabelsAction = createAction({
  name: 'list_association_labels',
  displayName: 'List Association Labels',
  description: 'List available HubSpot association labels between two object types',
  requireAuth: true,
  props: {
    fromObjectType: Property.ShortText({ displayName: 'From Object Type', required: true }),
    toObjectType: Property.ShortText({ displayName: 'To Object Type', required: true }),
  },
  async run(context) {
    const { fromObjectType, toObjectType } = context.propsValue as any
    return hubspotRequest(
      getAccessToken(context.auth),
      `/crm/associations/${ASSOCIATIONS_API_VERSION}/${normalizeAssociationObjectType(fromObjectType)}/${normalizeAssociationObjectType(toObjectType)}/labels`,
    )
  },
})

const listAssociationsAction = createAction({
  name: 'list_associations',
  displayName: 'List Associations',
  description: 'List records associated with a CRM object',
  requireAuth: true,
  props: {
    fromObjectType: Property.ShortText({ displayName: 'From Object Type', required: true }),
    fromObjectId: Property.ShortText({ displayName: 'From Object ID', required: true }),
    toObjectType: Property.ShortText({ displayName: 'To Object Type', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    after: Property.ShortText({ displayName: 'After (Cursor)', required: false }),
  },
  async run(context) {
    const { fromObjectType, fromObjectId, toObjectType, limit, after } = context.propsValue as any
    const params = new URLSearchParams()
    if (limit) params.set('limit', String(limit))
    if (after) params.set('after', after)
    return hubspotRequest(
      getAccessToken(context.auth),
      buildPath(
        `/crm/objects/${ASSOCIATIONS_API_VERSION}/${normalizeAssociationObjectType(fromObjectType)}/${fromObjectId}/associations/${normalizeAssociationObjectType(toObjectType)}`,
        params,
      ),
    )
  },
})

const createAssociationAction = createAction({
  name: 'create_association',
  displayName: 'Create Association',
  description: 'Associate two CRM records. Without a type ID, HubSpot creates the default association.',
  requireAuth: true,
  props: {
    fromObjectType: Property.ShortText({ displayName: 'From Object Type', required: true }),
    fromObjectId: Property.ShortText({ displayName: 'From Object ID', required: true }),
    toObjectType: Property.ShortText({ displayName: 'To Object Type', required: true }),
    toObjectId: Property.ShortText({ displayName: 'To Object ID', required: true }),
    associationTypeId: Property.Number({ displayName: 'Association Type ID', description: 'Optional label type ID from List Association Labels', required: false }),
    associationCategory: associationCategoryDropdown,
  },
  async run(context) {
    const { fromObjectType, fromObjectId, toObjectType, toObjectId, associationTypeId, associationCategory } = context.propsValue as any
    const fromType = normalizeAssociationObjectType(fromObjectType)
    const toType = normalizeAssociationObjectType(toObjectType)
    if (!associationTypeId) {
      return hubspotRequest(getAccessToken(context.auth), `/crm/objects/${ASSOCIATIONS_API_VERSION}/${fromType}/${fromObjectId}/associations/default/${toType}/${toObjectId}`, 'PUT')
    }
    return hubspotRequest(
      getAccessToken(context.auth),
      `/crm/objects/${ASSOCIATIONS_API_VERSION}/${fromType}/${fromObjectId}/associations/${toType}/${toObjectId}`,
      'PUT',
      [{ associationCategory: associationCategory || 'HUBSPOT_DEFINED', associationTypeId: Number(associationTypeId) }],
    )
  },
})

const removeAssociationAction = createAction({
  name: 'remove_association',
  displayName: 'Remove Association',
  description: 'Remove all associations between two CRM records',
  requireAuth: true,
  props: {
    fromObjectType: Property.ShortText({ displayName: 'From Object Type', required: true }),
    fromObjectId: Property.ShortText({ displayName: 'From Object ID', required: true }),
    toObjectType: Property.ShortText({ displayName: 'To Object Type', required: true }),
    toObjectId: Property.ShortText({ displayName: 'To Object ID', required: true }),
  },
  async run(context) {
    const { fromObjectType, fromObjectId, toObjectType, toObjectId } = context.propsValue as any
    return hubspotRequest(
      getAccessToken(context.auth),
      `/crm/objects/${ASSOCIATIONS_API_VERSION}/${normalizeAssociationObjectType(fromObjectType)}/${fromObjectId}/associations/${normalizeAssociationObjectType(toObjectType)}/${toObjectId}`,
      'DELETE',
    )
  },
})

const createEngagementAction = createAction({
  name: 'create_engagement',
  displayName: 'Create Engagement',
  description: 'Create a legacy note, email, call, meeting, or task engagement',
  requireAuth: true,
  props: {
    type: Property.StaticDropdown({
      displayName: 'Engagement Type', required: true,
      options: { options: [
        { label: 'Note', value: 'NOTE' },
        { label: 'Email', value: 'EMAIL' },
        { label: 'Call', value: 'CALL' },
        { label: 'Meeting', value: 'MEETING' },
        { label: 'Task', value: 'TASK' },
      ]},
    }),
    contactId: Property.ShortText({ displayName: 'Associated Contact ID', required: false }),
    companyId: Property.ShortText({ displayName: 'Associated Company ID', required: false }),
    dealId: Property.ShortText({ displayName: 'Associated Deal ID', required: false }),
    body: Property.LongText({ displayName: 'Body / Notes', required: false }),
    subject: Property.ShortText({ displayName: 'Subject', required: false }),
    timestamp: Property.ShortText({ displayName: 'Timestamp (ms)', description: 'Epoch milliseconds', required: false }),
  },
  async run(context) {
    const { type, contactId, companyId, dealId, body: engBody, subject, timestamp } = context.propsValue as any
    const engagement: Record<string, unknown> = {
      type,
      timestamp: timestamp ? Number(timestamp) : Date.now(),
    }
    const metadata: Record<string, unknown> = {}
    if (engBody) metadata.body = engBody
    if (subject) metadata.subject = subject
    const associations: Record<string, unknown> = {}
    if (contactId) associations.contactIds = [Number(contactId)]
    if (companyId) associations.companyIds = [Number(companyId)]
    if (dealId) associations.dealIds = [Number(dealId)]
    return hubspotRequest(getAccessToken(context.auth), '/engagements/v1/engagements', 'POST', { engagement, metadata, associations })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the HubSpot API',
  requireAuth: true,
  props: {
    url: Property.ShortText({ displayName: 'URL or Path', description: 'Use a HubSpot API path like /crm/v3/objects/contacts or an https://api.hubapi.com URL', required: true }),
    method: Property.StaticDropdown({
      displayName: 'Method', required: true, defaultValue: 'GET',
      options: { options: [
        { label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' },
        { label: 'DELETE', value: 'DELETE' },
      ]},
    }),
    headers: Property.Object({ displayName: 'Headers', description: 'Authorization, Cookie, Host, and Content-Length are ignored', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { url, method, headers, body } = context.propsValue as any
    return hubspotFetch(
      getAccessToken(context.auth),
      normalizeCustomApiUrl(url),
      method,
      parseJsonLike(body, 'Body'),
      headers as Record<string, unknown> | undefined,
    )
  },
})

// --- Triggers ---

function createCrmPollingTrigger(config: {
  name: string
  displayName: string
  description: string
  objectType: string
  timestampProperty: string
  sampleData: Record<string, unknown>
}) {
  return createTrigger({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    props: {
      properties: Property.ShortText({ displayName: 'Properties', description: 'Comma-separated property names to return', required: false }),
    },
    type: TriggerStrategy.POLLING,
    sampleData: config.sampleData,
    async onEnable(context) {
      await context.store.put('lastPollEpochMs', String(Date.now()))
    },
    async onDisable() {},
    async run(context) {
      const token = getAccessToken(context.auth)
      const stored = await context.store.get('lastPollEpochMs')
      const lastPollEpochMs = Number(stored || 0)
      const nextPollEpochMs = Date.now()
      const selectedProperties = splitCommaList((context.propsValue as any).properties)
      const properties = Array.from(new Set([config.timestampProperty, 'createdate', 'hs_object_id', ...selectedProperties]))
      const body = {
        filterGroups: [{ filters: [{ propertyName: config.timestampProperty, operator: 'GT', value: String(lastPollEpochMs) }] }],
        sorts: [`-${config.timestampProperty}`],
        properties,
        limit: 100,
      }
      const result = await hubspotRequest(token, `/crm/v3/objects/${config.objectType}/search`, 'POST', body)
      await context.store.put('lastPollEpochMs', String(nextPollEpochMs))
      return (result.results || []).map((item: Record<string, unknown>) => ({ ...item, _triggerEvent: config.name })).reverse()
    },
  })
}

const newContactTrigger = createCrmPollingTrigger({
  name: 'new_contact',
  displayName: 'New Contact',
  description: 'Triggers when a new contact is created in HubSpot',
  objectType: 'contacts',
  timestampProperty: 'createdate',
  sampleData: {},
})

const contactUpdatedTrigger = createCrmPollingTrigger({
  name: 'contact_updated',
  displayName: 'Contact Updated',
  description: 'Triggers when a contact is updated in HubSpot',
  objectType: 'contacts',
  timestampProperty: 'lastmodifieddate',
  sampleData: { id: '123', properties: { email: 'test@example.com', lastmodifieddate: '2024-01-01T00:00:00.000Z' } },
})

const newCompanyTrigger = createCrmPollingTrigger({
  name: 'new_company',
  displayName: 'New Company',
  description: 'Triggers when a new company is created in HubSpot',
  objectType: 'companies',
  timestampProperty: 'createdate',
  sampleData: { id: '234', properties: { name: 'Example Company', domain: 'example.com', createdate: '2024-01-01T00:00:00.000Z' } },
})

const companyUpdatedTrigger = createCrmPollingTrigger({
  name: 'company_updated',
  displayName: 'Company Updated',
  description: 'Triggers when a company is updated in HubSpot',
  objectType: 'companies',
  timestampProperty: 'hs_lastmodifieddate',
  sampleData: { id: '234', properties: { name: 'Example Company', hs_lastmodifieddate: '2024-01-01T00:00:00.000Z' } },
})

const newDealTrigger = createCrmPollingTrigger({
  name: 'new_deal',
  displayName: 'New Deal',
  description: 'Triggers when a new deal is created in HubSpot',
  objectType: 'deals',
  timestampProperty: 'createdate',
  sampleData: { id: '456', properties: { dealname: 'New Deal', createdate: '2024-01-01T00:00:00.000Z' } },
})

const dealUpdatedTrigger = createCrmPollingTrigger({
  name: 'deal_updated',
  displayName: 'Deal Updated',
  description: 'Triggers when a deal is updated in HubSpot',
  objectType: 'deals',
  timestampProperty: 'hs_lastmodifieddate',
  sampleData: { id: '456', properties: { dealname: 'Updated Deal', hs_lastmodifieddate: '2024-01-01T00:00:00.000Z' } },
})

const newTicketTrigger = createCrmPollingTrigger({
  name: 'new_ticket',
  displayName: 'New Ticket',
  description: 'Triggers when a new ticket is created in HubSpot',
  objectType: 'tickets',
  timestampProperty: 'createdate',
  sampleData: { id: '789', properties: { subject: 'New Ticket', createdate: '2024-01-01T00:00:00.000Z' } },
})

const ticketUpdatedTrigger = createCrmPollingTrigger({
  name: 'ticket_updated',
  displayName: 'Ticket Updated',
  description: 'Triggers when a ticket is updated in HubSpot',
  objectType: 'tickets',
  timestampProperty: 'hs_lastmodifieddate',
  sampleData: { id: '789', properties: { subject: 'Updated Ticket', hs_lastmodifieddate: '2024-01-01T00:00:00.000Z' } },
})

// --- Piece ---

export const hubspot = createPiece({
  displayName: 'HubSpot',
  description: 'CRM platform for marketing, sales, and customer service',
  logoUrl: 'https://weavz.io/integrations/hubspot.svg',
  authors: [],
  categories: [PieceCategory.SALES_AND_CRM],
  auth: PieceAuth.OAuth2({
    displayName: 'HubSpot OAuth2',
    required: true,
    authUrl: 'https://app.hubspot.com/oauth/authorize',
    tokenUrl: 'https://api.hubapi.com/oauth/v1/token',
    scope: [
      'crm.objects.contacts.read',
      'crm.objects.contacts.write',
      'crm.objects.companies.read',
      'crm.objects.companies.write',
      'crm.objects.deals.read',
      'crm.objects.deals.write',
      'crm.objects.custom.read',
      'crm.objects.custom.write',
      'crm.objects.owners.read',
      'crm.schemas.contacts.read',
      'crm.schemas.companies.read',
      'crm.schemas.deals.read',
      'crm.schemas.custom.read',
      'tickets',
    ],
  }),
  actions: [
    listCrmObjectsAction, getCrmObjectAction, createCrmObjectAction, updateCrmObjectAction, searchCrmObjectsAction,
    listContactsAction, getContactAction, createContactAction, updateContactAction,
    listCompaniesAction, getCompanyAction, createCompanyAction, updateCompanyAction,
    listDealsAction, getDealAction, createDealAction, updateDealAction,
    listTicketsAction, getTicketAction, createTicketAction, updateTicketAction,
    searchCrmAction, listPropertiesAction,
    listAssociationLabelsAction, listAssociationsAction, createAssociationAction, removeAssociationAction,
    createEngagementAction, customApiCallAction,
  ],
  triggers: [
    newContactTrigger, contactUpdatedTrigger,
    newCompanyTrigger, companyUpdatedTrigger,
    newDealTrigger, dealUpdatedTrigger,
    newTicketTrigger, ticketUpdatedTrigger,
  ],
})
