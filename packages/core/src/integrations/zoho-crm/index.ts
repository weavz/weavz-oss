import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

// ============================================================================
// Zoho CRM — Customer relationship management platform
// ============================================================================

const BASE_URL = 'https://www.zohoapis.com/crm/v5'

async function zohoRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Zoho-oauthtoken ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json() as any
  if (!response.ok) throw new Error(`Zoho CRM API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

const moduleProp = Property.StaticDropdown({
  displayName: 'Module',
  required: true,
  options: { options: [
    { label: 'Leads', value: 'Leads' },
    { label: 'Contacts', value: 'Contacts' },
    { label: 'Accounts', value: 'Accounts' },
    { label: 'Deals', value: 'Deals' },
    { label: 'Tasks', value: 'Tasks' },
  ]},
})

// --- Actions ---

const createRecordAction = createAction({
  name: 'create_record',
  displayName: 'Create Record',
  description: 'Create a new record in a Zoho CRM module',
  requireAuth: true,
  props: {
    module: moduleProp,
    data: Property.Json({ displayName: 'Record Data', description: 'Record fields as JSON object', required: true }),
  },
  async run(context) {
    const { module: mod, data } = context.propsValue as any
    const token = (context.auth as any).access_token
    return zohoRequest(token, `/${mod}`, 'POST', { data: [data] })
  },
})

const updateRecordAction = createAction({
  name: 'update_record',
  displayName: 'Update Record',
  description: 'Update an existing record in a Zoho CRM module',
  requireAuth: true,
  props: {
    module: moduleProp,
    recordId: Property.ShortText({ displayName: 'Record ID', required: true }),
    data: Property.Json({ displayName: 'Record Data', description: 'Fields to update as JSON object', required: true }),
  },
  async run(context) {
    const { module: mod, recordId, data } = context.propsValue as any
    return zohoRequest((context.auth as any).access_token, `/${mod}/${recordId}`, 'PUT', { data: [data] })
  },
})

const searchRecordsAction = createAction({
  name: 'search_records',
  displayName: 'Search Records',
  description: 'Search records in a module using criteria',
  requireAuth: true,
  props: {
    module: moduleProp,
    criteria: Property.ShortText({ displayName: 'Criteria', description: 'Search criteria, e.g. (Last_Name:equals:Smith)', required: true }),
    per_page: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 20 }),
  },
  async run(context) {
    const { module: mod, criteria, per_page } = context.propsValue as any
    const token = (context.auth as any).access_token
    const params = new URLSearchParams({ criteria })
    if (per_page) params.set('per_page', String(per_page))
    return zohoRequest(token, `/${mod}/search?${params}`)
  },
})

const listRecordsAction = createAction({
  name: 'list_records',
  displayName: 'List Records',
  description: 'List records in a module',
  requireAuth: true,
  props: {
    module: moduleProp,
    per_page: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 20 }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    fields: Property.ShortText({ displayName: 'Fields', description: 'Comma-separated field API names to return', required: false }),
  },
  async run(context) {
    const { module: mod, per_page, page, fields } = context.propsValue as any
    const token = (context.auth as any).access_token
    const params = new URLSearchParams()
    if (per_page) params.set('per_page', String(per_page))
    if (page) params.set('page', String(page))
    if (fields) params.set('fields', fields)
    return zohoRequest(token, `/${mod}?${params}`)
  },
})

const getRecordAction = createAction({
  name: 'get_record',
  displayName: 'Get Record',
  description: 'Get a single record by ID',
  requireAuth: true,
  props: {
    module: moduleProp,
    recordId: Property.ShortText({ displayName: 'Record ID', required: true }),
  },
  async run(context) {
    const { module: mod, recordId } = context.propsValue as any
    const token = (context.auth as any).access_token
    return zohoRequest(token, `/${mod}/${recordId}`)
  },
})

const deleteRecordAction = createAction({
  name: 'delete_record',
  displayName: 'Delete Record',
  description: 'Delete a record by ID',
  requireAuth: true,
  props: {
    module: moduleProp,
    recordId: Property.ShortText({ displayName: 'Record ID', required: true }),
  },
  async run(context) {
    const { module: mod, recordId } = context.propsValue as any
    const token = (context.auth as any).access_token
    return zohoRequest(token, `/${mod}/${recordId}`, 'DELETE')
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Zoho CRM API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true, defaultValue: 'GET',
      options: { options: [
        { label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' },
        { label: 'DELETE', value: 'DELETE' },
      ]},
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /Leads)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
    queryParams: Property.Object({ displayName: 'Query Parameters', required: false }),
  },
  async run(context) {
    const { method, path, body, queryParams } = context.propsValue as any
    const token = (context.auth as any).access_token
    const params = queryParams ? '?' + new URLSearchParams(queryParams).toString() : ''
    return zohoRequest(token, `${path}${params}`, method, body ?? undefined)
  },
})

// --- Triggers ---

const newRecordTrigger = createTrigger({
  name: 'new_record',
  displayName: 'New Record',
  description: 'Triggers when a new record is created in a module',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    module: moduleProp,
  },
  sampleData: {},
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const token = (context.auth as any).access_token
    const { module: mod } = context.propsValue as any
    const lastPoll = (await context.store.get('lastPoll') as string) || new Date(0).toISOString()

    const params = new URLSearchParams({
      sort_order: 'desc',
      sort_by: 'Created_Time',
      per_page: '100',
    })

    const result = await zohoRequest(token, `/${mod}?${params}`)
    await context.store.put('lastPoll', new Date().toISOString())

    const records = result.data || []
    const cutoff = new Date(lastPoll).getTime()
    return records
      .filter((r: any) => new Date(r.Created_Time).getTime() > cutoff)
      .map((r: Record<string, unknown>) => ({ ...r, _triggerEvent: 'new_record' }))
  },
})

const recordUpdatedTrigger = createTrigger({
  name: 'record_updated',
  displayName: 'Record Updated',
  description: 'Triggers when a record is updated in a module',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    module: moduleProp,
  },
  sampleData: {},
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const token = (context.auth as any).access_token
    const { module: mod } = context.propsValue as any
    const lastPoll = (await context.store.get('lastPoll') as string) || new Date(0).toISOString()

    const params = new URLSearchParams({
      sort_order: 'desc',
      sort_by: 'Modified_Time',
      per_page: '100',
    })

    const result = await zohoRequest(token, `/${mod}?${params}`)
    await context.store.put('lastPoll', new Date().toISOString())

    const records = result.data || []
    const cutoff = new Date(lastPoll).getTime()
    return records
      .filter((r: any) => new Date(r.Modified_Time).getTime() > cutoff)
      .map((r: Record<string, unknown>) => ({ ...r, _triggerEvent: 'record_updated' }))
  },
})

// --- Piece ---

export const zohoCrm = createPiece({
  displayName: 'Zoho CRM',
  description: 'Customer relationship management platform for sales, marketing, and support',
  logoUrl: 'https://weavz.io/integrations/zoho-crm.svg',
  authors: [],
  categories: [PieceCategory.SALES_AND_CRM],
  auth: PieceAuth.OAuth2({
    displayName: 'Zoho CRM OAuth2',
    required: true,
    authUrl: 'https://accounts.zoho.com/oauth/v2/auth',
    tokenUrl: 'https://accounts.zoho.com/oauth/v2/token',
    scope: ['ZohoCRM.modules.ALL', 'ZohoCRM.settings.ALL'],
  }),
  actions: [
    createRecordAction, updateRecordAction, searchRecordsAction,
    listRecordsAction, getRecordAction, deleteRecordAction,
    customApiCallAction,
  ],
  triggers: [newRecordTrigger, recordUpdatedTrigger],
})
