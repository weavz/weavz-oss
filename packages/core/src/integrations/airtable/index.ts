import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

// ============================================================================
// Airtable — Build flexible databases and apps
// ============================================================================

// --- Auth ---

const airtableAuth = PieceAuth.SecretText({
  displayName: 'Personal Access Token',
  required: true,
  description: 'Your Airtable personal access token from https://airtable.com/create/tokens',
})

// --- Helpers ---

function getToken(context: { auth: unknown }): string {
  return context.auth as string
}

async function airtableRequest(token: string, url: string, method = 'GET', body?: unknown): Promise<any> {
  const res = await fetch(url, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
      'User-Agent': 'Weavz/1.0',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  if (res.status === 204) return { success: true }
  const data = await res.json()
  if (!res.ok) throw new Error(`Airtable API error (${res.status}): ${JSON.stringify(data)}`)
  return data
}

/** Paginate the meta API for listing bases (offset-based) */
async function airtablePaginatedMeta(token: string, path: string, maxItems = 200): Promise<any[]> {
  const results: any[] = []
  let offset: string | undefined
  while (results.length < maxItems) {
    const sep = path.includes('?') ? '&' : '?'
    const url = `https://api.airtable.com/v0/meta${path}${offset ? `${sep}offset=${offset}` : ''}`
    const data = await airtableRequest(token, url)
    results.push(...(data.bases || []))
    offset = data.offset
    if (!offset) break
  }
  return results.slice(0, maxItems)
}

/** Paginate records (offset-based) */
async function airtablePaginatedRecords(token: string, baseId: string, tableId: string, params: Record<string, string> = {}, maxRecords = 100): Promise<any[]> {
  const results: any[] = []
  let offset: string | undefined
  while (results.length < maxRecords) {
    const searchParams = new URLSearchParams({ ...params, pageSize: String(Math.min(100, maxRecords - results.length)) })
    if (offset) searchParams.set('offset', offset)
    const url = `https://api.airtable.com/v0/${baseId}/${encodeURIComponent(tableId)}?${searchParams}`
    const data = await airtableRequest(token, url)
    results.push(...(data.records || []))
    offset = data.offset
    if (!offset) break
  }
  return results.slice(0, maxRecords)
}

// --- Shared Dropdowns ---

const baseDropdown = Property.Dropdown({
  displayName: 'Base',
  required: true,
  refreshers: [],
  async options({ auth }: any) {
    const token = auth as string
    if (!token) return { disabled: true, placeholder: 'Connect Airtable first', options: [] }

    const bases = await airtablePaginatedMeta(token, '/bases', 200)
    return {
      disabled: false,
      options: bases.map((b: any) => ({ label: b.name, value: b.id })),
    }
  },
} as any)

const tableDropdown = Property.Dropdown({
  displayName: 'Table',
  required: true,
  refreshers: ['base'],
  async options({ auth }: any, ctx: any) {
    const token = auth as string
    const baseId = ctx?.input?.base as string
    if (!token || !baseId) return { disabled: true, placeholder: 'Select base first', options: [] }

    const data = await airtableRequest(token, `https://api.airtable.com/v0/meta/bases/${baseId}/tables`)
    const tables = data.tables || []
    return {
      disabled: false,
      options: tables.map((t: any) => ({ label: t.name, value: t.id })),
    }
  },
} as any)

const viewDropdown = Property.Dropdown({
  displayName: 'View',
  required: false,
  refreshers: ['base', 'table'],
  async options({ auth }: any, ctx: any) {
    const token = auth as string
    const baseId = ctx?.input?.base as string
    const tableId = ctx?.input?.table as string
    if (!token || !baseId || !tableId) return { disabled: true, placeholder: 'Select base and table first', options: [] }

    const data = await airtableRequest(token, `https://api.airtable.com/v0/meta/bases/${baseId}/tables`)
    const table = (data.tables || []).find((t: any) => t.id === tableId)
    const views = table?.views || []
    return {
      disabled: false,
      options: views.map((v: any) => ({ label: v.name, value: v.id })),
    }
  },
} as any)

const fieldDropdown = Property.Dropdown({
  displayName: 'Field',
  required: false,
  refreshers: ['base', 'table'],
  async options({ auth }: any, ctx: any) {
    const token = auth as string
    const baseId = ctx?.input?.base as string
    const tableId = ctx?.input?.table as string
    if (!token || !baseId || !tableId) return { disabled: true, placeholder: 'Select base and table first', options: [] }

    const data = await airtableRequest(token, `https://api.airtable.com/v0/meta/bases/${baseId}/tables`)
    const table = (data.tables || []).find((t: any) => t.id === tableId)
    const fields = table?.fields || []
    return {
      disabled: false,
      options: fields.map((f: any) => ({ label: f.name, value: f.id })),
    }
  },
} as any)

// ============================================================================
// Actions — Records (6)
// ============================================================================

const createRecordAction = createAction({
  name: 'create_record',
  displayName: 'Create Record',
  description: 'Create a new record in an Airtable table',
  requireAuth: true,
  props: {
    base: baseDropdown,
    table: tableDropdown,
    fields: Property.Json({ displayName: 'Fields', description: 'JSON object mapping field names to values, e.g. {"Name": "John", "Email": "john@example.com"}', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { base, table, fields } = context.propsValue as any
    const parsedFields = typeof fields === 'string' ? JSON.parse(fields) : fields
    return airtableRequest(token, `https://api.airtable.com/v0/${base}/${encodeURIComponent(table)}`, 'POST', { fields: parsedFields })
  },
})

const findRecordAction = createAction({
  name: 'find_record',
  displayName: 'Find Record',
  description: 'Find records using an Airtable formula',
  requireAuth: true,
  props: {
    base: baseDropdown,
    table: tableDropdown,
    filter_by_formula: Property.ShortText({ displayName: 'Filter by Formula', description: 'Airtable formula to filter records, e.g. {Email}="john@example.com"', required: true }),
    max_records: Property.Number({ displayName: 'Max Records', required: false, defaultValue: 100 }),
    sort: Property.Json({ displayName: 'Sort', description: 'Sort array, e.g. [{"field": "Name", "direction": "asc"}]', required: false }),
  },
  async run(context) {
    const token = getToken(context)
    const { base, table, filter_by_formula, max_records, sort } = context.propsValue as any
    const params: Record<string, string> = { filterByFormula: filter_by_formula }
    if (sort) {
      const sortArr = typeof sort === 'string' ? JSON.parse(sort) : sort
      if (Array.isArray(sortArr)) {
        sortArr.forEach((s: any, i: number) => {
          params[`sort[${i}][field]`] = s.field
          if (s.direction) params[`sort[${i}][direction]`] = s.direction
        })
      }
    }
    const records = await airtablePaginatedRecords(token, base, table, params, max_records ?? 100)
    return { records }
  },
})

const getRecordAction = createAction({
  name: 'get_record',
  displayName: 'Get Record',
  description: 'Get a specific record by ID',
  requireAuth: true,
  props: {
    base: baseDropdown,
    table: tableDropdown,
    record_id: Property.ShortText({ displayName: 'Record ID', description: 'Airtable record ID, e.g. rec...', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { base, table, record_id } = context.propsValue as any
    return airtableRequest(token, `https://api.airtable.com/v0/${base}/${encodeURIComponent(table)}/${record_id}`)
  },
})

const updateRecordAction = createAction({
  name: 'update_record',
  displayName: 'Update Record',
  description: 'Update an existing record',
  requireAuth: true,
  props: {
    base: baseDropdown,
    table: tableDropdown,
    record_id: Property.ShortText({ displayName: 'Record ID', required: true }),
    fields: Property.Json({ displayName: 'Fields', description: 'JSON object of fields to update', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { base, table, record_id, fields } = context.propsValue as any
    const parsedFields = typeof fields === 'string' ? JSON.parse(fields) : fields
    return airtableRequest(token, `https://api.airtable.com/v0/${base}/${encodeURIComponent(table)}/${record_id}`, 'PATCH', { fields: parsedFields })
  },
})

const deleteRecordAction = createAction({
  name: 'delete_record',
  displayName: 'Delete Record',
  description: 'Delete a record from a table',
  requireAuth: true,
  props: {
    base: baseDropdown,
    table: tableDropdown,
    record_id: Property.ShortText({ displayName: 'Record ID', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { base, table, record_id } = context.propsValue as any
    return airtableRequest(token, `https://api.airtable.com/v0/${base}/${encodeURIComponent(table)}/${record_id}`, 'DELETE')
  },
})

const listRecordsAction = createAction({
  name: 'list_records',
  displayName: 'List Records',
  description: 'List records from a table with optional filtering and sorting',
  requireAuth: true,
  props: {
    base: baseDropdown,
    table: tableDropdown,
    view: viewDropdown,
    filter_by_formula: Property.ShortText({ displayName: 'Filter by Formula', description: 'Airtable formula to filter records', required: false }),
    max_records: Property.Number({ displayName: 'Max Records', required: false, defaultValue: 100 }),
    sort: Property.Json({ displayName: 'Sort', description: 'Sort array, e.g. [{"field": "Name", "direction": "asc"}]', required: false }),
  },
  async run(context) {
    const token = getToken(context)
    const { base, table, view, filter_by_formula, max_records, sort } = context.propsValue as any
    const params: Record<string, string> = {}
    if (view) params.view = view
    if (filter_by_formula) params.filterByFormula = filter_by_formula
    if (sort) {
      const sortArr = typeof sort === 'string' ? JSON.parse(sort) : sort
      if (Array.isArray(sortArr)) {
        sortArr.forEach((s: any, i: number) => {
          params[`sort[${i}][field]`] = s.field
          if (s.direction) params[`sort[${i}][direction]`] = s.direction
        })
      }
    }
    const records = await airtablePaginatedRecords(token, base, table, params, max_records ?? 100)
    return { records }
  },
})

// ============================================================================
// Actions — Tables (3)
// ============================================================================

const createTableAction = createAction({
  name: 'create_table',
  displayName: 'Create Table',
  description: 'Create a new table in a base',
  requireAuth: true,
  props: {
    base: baseDropdown,
    name: Property.ShortText({ displayName: 'Table Name', required: true }),
    fields: Property.Json({ displayName: 'Fields', description: 'Array of field definitions, e.g. [{"name": "Name", "type": "singleLineText"}, {"name": "Notes", "type": "multilineText"}]', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { base, name, fields } = context.propsValue as any
    const parsedFields = typeof fields === 'string' ? JSON.parse(fields) : fields
    return airtableRequest(token, `https://api.airtable.com/v0/meta/bases/${base}/tables`, 'POST', { name, fields: parsedFields })
  },
})

const findTableAction = createAction({
  name: 'find_table',
  displayName: 'Find Table',
  description: 'Search for a table by name in a base',
  requireAuth: true,
  props: {
    base: baseDropdown,
    table_name: Property.ShortText({ displayName: 'Table Name', description: 'Table name to search for', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { base, table_name } = context.propsValue as any
    const data = await airtableRequest(token, `https://api.airtable.com/v0/meta/bases/${base}/tables`)
    const tables = (data.tables || []).filter((t: any) =>
      t.name.toLowerCase().includes(table_name.toLowerCase()),
    )
    return { tables }
  },
})

const getTableSchemaAction = createAction({
  name: 'get_table_schema',
  displayName: 'Get Table Schema',
  description: 'Get the schema of a table including fields and views',
  requireAuth: true,
  props: {
    base: baseDropdown,
    table: tableDropdown,
  },
  async run(context) {
    const token = getToken(context)
    const { base, table } = context.propsValue as any
    const data = await airtableRequest(token, `https://api.airtable.com/v0/meta/bases/${base}/tables`)
    const tableSchema = (data.tables || []).find((t: any) => t.id === table)
    if (!tableSchema) throw new Error(`Table ${table} not found in base ${base}`)
    return tableSchema
  },
})

// ============================================================================
// Actions — Bases (3)
// ============================================================================

const createBaseAction = createAction({
  name: 'create_base',
  displayName: 'Create Base',
  description: 'Create a new Airtable base in a workspace',
  requireAuth: true,
  props: {
    workspace_id: Property.ShortText({ displayName: 'Airtable Workspace ID', description: 'Airtable workspace ID', required: true }),
    name: Property.ShortText({ displayName: 'Base Name', required: true }),
    tables: Property.Json({ displayName: 'Initial Tables', description: 'Initial tables as JSON array', required: false }),
  },
  async run(context) {
    const token = getToken(context)
    const { workspace_id, name, tables } = context.propsValue as any
    const body: Record<string, unknown> = { name, workspaceId: workspace_id }
    if (tables) {
      body.tables = typeof tables === 'string' ? JSON.parse(tables) : tables
    }
    return airtableRequest(token, 'https://api.airtable.com/v0/meta/bases', 'POST', body)
  },
})

const findBaseAction = createAction({
  name: 'find_base',
  displayName: 'Find Base',
  description: 'Search for a base by name',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Base Name', description: 'Base name to search for', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { name } = context.propsValue as any
    const bases = await airtablePaginatedMeta(token, '/bases', 200)
    const matched = bases.filter((b: any) =>
      b.name.toLowerCase().includes(name.toLowerCase()),
    )
    return { bases: matched }
  },
})

const getBaseSchemaAction = createAction({
  name: 'get_base_schema',
  displayName: 'Get Base Schema',
  description: 'Get the full schema of a base including all tables and fields',
  requireAuth: true,
  props: {
    base: baseDropdown,
  },
  async run(context) {
    const token = getToken(context)
    const { base } = context.propsValue as any
    return airtableRequest(token, `https://api.airtable.com/v0/meta/bases/${base}/tables`)
  },
})

// ============================================================================
// Actions — Comments & Attachments (2)
// ============================================================================

const addCommentAction = createAction({
  name: 'add_comment',
  displayName: 'Add Comment',
  description: 'Add a comment to a record',
  requireAuth: true,
  props: {
    base: baseDropdown,
    table: tableDropdown,
    record_id: Property.ShortText({ displayName: 'Record ID', required: true }),
    text: Property.LongText({ displayName: 'Comment Text', description: 'Comment text', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { base, table, record_id, text } = context.propsValue as any
    return airtableRequest(token, `https://api.airtable.com/v0/${base}/${encodeURIComponent(table)}/${record_id}/comments`, 'POST', { text })
  },
})

const uploadAttachmentAction = createAction({
  name: 'upload_attachment',
  displayName: 'Upload Attachment',
  description: 'Add an attachment to a record by URL',
  requireAuth: true,
  props: {
    base: baseDropdown,
    table: tableDropdown,
    record_id: Property.ShortText({ displayName: 'Record ID', required: true }),
    field_name: Property.ShortText({ displayName: 'Attachment Field Name', description: 'Attachment field name', required: true }),
    url: Property.ShortText({ displayName: 'File URL', description: 'URL of the file to attach', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { base, table, record_id, field_name, url } = context.propsValue as any
    // Get existing attachments to preserve them
    const existing = await airtableRequest(token, `https://api.airtable.com/v0/${base}/${encodeURIComponent(table)}/${record_id}`)
    const existingAttachments = existing.fields?.[field_name] || []
    return airtableRequest(token, `https://api.airtable.com/v0/${base}/${encodeURIComponent(table)}/${record_id}`, 'PATCH', {
      fields: { [field_name]: [...existingAttachments, { url }] },
    })
  },
})

// ============================================================================
// Actions — Escape Hatch (1)
// ============================================================================

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Airtable API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: [
        { label: 'GET', value: 'GET' },
        { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' },
        { label: 'PATCH', value: 'PATCH' },
        { label: 'DELETE', value: 'DELETE' },
      ] },
    }),
    url: Property.ShortText({ displayName: 'URL', description: 'Full Airtable API URL, e.g. https://api.airtable.com/v0/appXXX/TableName', required: true }),
    body: Property.Json({ displayName: 'Request Body', description: 'JSON request body', required: false }),
    query_params: Property.Json({ displayName: 'Query Parameters', description: 'JSON query parameters', required: false }),
  },
  async run(context) {
    const token = getToken(context)
    const { method, url, body, query_params } = context.propsValue as any
    let fullUrl = url as string
    if (query_params) {
      const parsed = typeof query_params === 'string' ? JSON.parse(query_params) : query_params
      const params = new URLSearchParams(parsed)
      fullUrl += (fullUrl.includes('?') ? '&' : '?') + params.toString()
    }
    let parsedBody: unknown
    if (body && method !== 'GET') {
      parsedBody = typeof body === 'string' ? JSON.parse(body) : body
    }
    return airtableRequest(token, fullUrl, method, parsedBody)
  },
})

// ============================================================================
// Triggers (2 — polling)
// ============================================================================

const newRecordTrigger = createTrigger({
  name: 'new_record',
  displayName: 'New Record',
  description: 'Triggers when a new record is created in a table',
  type: TriggerStrategy.POLLING,
  props: {
    base: baseDropdown,
    table: tableDropdown,
  },
  sampleData: {},
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const token = getToken(context)
    const { base, table } = context.propsValue as any
    const lastPoll = (await context.store.get('lastPoll')) as string || new Date(0).toISOString()

    // Fetch recent records sorted by created time descending
    const params = new URLSearchParams({
      maxRecords: '20',
      'sort[0][direction]': 'desc',
    })
    const url = `https://api.airtable.com/v0/${base}/${encodeURIComponent(table)}?${params}`
    const data = await airtableRequest(token, url)
    await context.store.put('lastPoll', new Date().toISOString())

    // Filter to records created after last poll using the createdTime property
    return (data.records || [])
      .filter((r: any) => r.createdTime && new Date(r.createdTime) > new Date(lastPoll))
  },
})

const updatedRecordTrigger = createTrigger({
  name: 'updated_record',
  displayName: 'Updated Record',
  description: 'Triggers when a record is updated in a table',
  type: TriggerStrategy.POLLING,
  props: {
    base: baseDropdown,
    table: tableDropdown,
  },
  sampleData: {},
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const token = getToken(context)
    const { base, table } = context.propsValue as any
    const lastPoll = (await context.store.get('lastPoll')) as string || new Date(0).toISOString()

    // Use LAST_MODIFIED_TIME() formula to filter records modified after last poll
    const formula = `IS_AFTER(LAST_MODIFIED_TIME(), '${lastPoll}')`
    const params = new URLSearchParams({
      maxRecords: '50',
      filterByFormula: formula,
    })
    const url = `https://api.airtable.com/v0/${base}/${encodeURIComponent(table)}?${params}`
    const data = await airtableRequest(token, url)
    await context.store.put('lastPoll', new Date().toISOString())

    return data.records || []
  },
})

// ============================================================================
// Piece Export
// ============================================================================

export const airtable = createPiece({
  displayName: 'Airtable',
  description: 'Build flexible databases and apps with Airtable',
  logoUrl: 'https://weavz.io/integrations/airtable.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY, PieceCategory.DEVELOPER_TOOLS, PieceCategory.CONTENT_AND_FILES],
  auth: airtableAuth,
  actions: [
    createRecordAction,
    findRecordAction,
    getRecordAction,
    updateRecordAction,
    deleteRecordAction,
    listRecordsAction,
    createTableAction,
    findTableAction,
    getTableSchemaAction,
    createBaseAction,
    findBaseAction,
    getBaseSchemaAction,
    addCommentAction,
    uploadAttachmentAction,
    customApiCallAction,
  ],
  triggers: [
    newRecordTrigger,
    updatedRecordTrigger,
  ],
})
