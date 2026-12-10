import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

// ============================================================================
// Coda — Build docs and applications with Coda
// ============================================================================

// --- Auth ---

const codaAuth = PieceAuth.SecretText({
  displayName: 'API Key',
  required: true,
  description: 'Your Coda API key from https://coda.io/account',
})

// --- Helpers ---

function getToken(context: { auth: unknown }): string {
  return context.auth as string
}

async function codaRequest(token: string, path: string, method = 'GET', body?: unknown): Promise<any> {
  const response = await fetch(`https://coda.io/apis/v1${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  if (response.status === 204) return { success: true }
  const data = await response.json()
  if (!response.ok) throw new Error(`Coda API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

async function codaPaginatedFetch(token: string, path: string, maxItems = 200): Promise<any[]> {
  const MAX_PAGES = 2
  const PER_PAGE = 100
  const results: any[] = []
  let pageToken: string | undefined

  for (let page = 0; page < MAX_PAGES; page++) {
    const sep = path.includes('?') ? '&' : '?'
    const pageParam = pageToken ? `${sep}limit=${PER_PAGE}&pageToken=${pageToken}` : `${sep}limit=${PER_PAGE}`
    const data = await codaRequest(token, `${path}${pageParam}`)
    const items = Array.isArray(data.items) ? data.items : []
    results.push(...items)
    if (results.length >= maxItems || !data.nextPageToken) break
    pageToken = data.nextPageToken
  }

  return results.slice(0, maxItems)
}

// --- Shared Dropdowns ---

const docDropdown = Property.Dropdown({
  displayName: 'Document',
  required: true,
  refreshOnSearch: true,
  refreshers: [],
  async options({ auth }: any, ctx: any) {
    const token = auth as string
    if (!token) return { disabled: true, placeholder: 'Connect Coda first', options: [] }

    const searchValue = ctx?.searchValue

    if (searchValue && searchValue.length >= 1) {
      const data = await codaRequest(token, `/docs?query=${encodeURIComponent(searchValue)}&limit=30`)
      return {
        disabled: false,
        options: (data.items || []).map((doc: any) => ({ label: doc.name, value: doc.id })),
      }
    }

    const data = await codaRequest(token, '/docs?limit=30')
    return {
      disabled: false,
      options: (data.items || []).map((doc: any) => ({ label: doc.name, value: doc.id })),
    }
  },
} as any)

const tableDropdown = Property.Dropdown({
  displayName: 'Table',
  required: true,
  refreshers: ['doc'],
  async options({ auth }: any, ctx: any) {
    const token = auth as string
    const docId = ctx?.input?.doc as string
    if (!token || !docId) return { disabled: true, placeholder: 'Select document first', options: [] }

    const data = await codaRequest(token, `/docs/${docId}/tables?limit=100`)
    return {
      disabled: false,
      options: (data.items || []).map((t: any) => ({ label: t.name, value: t.id })),
    }
  },
} as any)

const columnDropdown = Property.Dropdown({
  displayName: 'Column',
  required: true,
  refreshers: ['doc', 'table'],
  async options({ auth }: any, ctx: any) {
    const token = auth as string
    const docId = ctx?.input?.doc as string
    const tableId = ctx?.input?.table as string
    if (!token || !docId || !tableId) return { disabled: true, placeholder: 'Select document and table first', options: [] }

    const data = await codaRequest(token, `/docs/${docId}/tables/${tableId}/columns?limit=100`)
    return {
      disabled: false,
      options: (data.items || []).map((col: any) => ({ label: col.name, value: col.id })),
    }
  },
} as any)

// ============================================================================
// Actions — Rows (5)
// ============================================================================

const createRowAction = createAction({
  name: 'create_row',
  displayName: 'Create Row',
  description: 'Create a new row in a Coda table',
  requireAuth: true,
  props: {
    doc: docDropdown,
    table: tableDropdown,
    cells: Property.Json({
      displayName: 'Cells',
      description: 'JSON object mapping column ID or name to value, e.g. {"Name": "John", "Email": "john@example.com"}',
      required: true,
    }),
  },
  async run(context) {
    const token = getToken(context)
    const { doc, table, cells } = context.propsValue as any
    const cellsArray = Object.entries(cells).map(([column, value]) => ({ column, value }))
    return codaRequest(token, `/docs/${doc}/tables/${table}/rows`, 'POST', {
      rows: [{ cells: cellsArray }],
    })
  },
})

const updateRowAction = createAction({
  name: 'update_row',
  displayName: 'Update Row',
  description: 'Update an existing row in a Coda table',
  requireAuth: true,
  props: {
    doc: docDropdown,
    table: tableDropdown,
    row_id: Property.ShortText({ displayName: 'Row ID', description: 'Row ID or name', required: true }),
    cells: Property.Json({
      displayName: 'Cells',
      description: 'JSON object mapping column ID or name to value, e.g. {"Name": "John", "Email": "john@example.com"}',
      required: true,
    }),
  },
  async run(context) {
    const token = getToken(context)
    const { doc, table, row_id, cells } = context.propsValue as any
    const cellsArray = Object.entries(cells).map(([column, value]) => ({ column, value }))
    return codaRequest(token, `/docs/${doc}/tables/${table}/rows/${row_id}`, 'PUT', {
      row: { cells: cellsArray },
    })
  },
})

const upsertRowAction = createAction({
  name: 'upsert_row',
  displayName: 'Upsert Row',
  description: 'Create or update a row based on key columns',
  requireAuth: true,
  props: {
    doc: docDropdown,
    table: tableDropdown,
    key_columns: Property.Json({
      displayName: 'Key Columns',
      description: 'Array of column IDs/names to match on, e.g. ["Email"]',
      required: true,
    }),
    cells: Property.Json({
      displayName: 'Cells',
      description: 'JSON object mapping column ID or name to value, e.g. {"Name": "John", "Email": "john@example.com"}',
      required: true,
    }),
  },
  async run(context) {
    const token = getToken(context)
    const { doc, table, key_columns, cells } = context.propsValue as any
    const cellsArray = Object.entries(cells).map(([column, value]) => ({ column, value }))
    return codaRequest(token, `/docs/${doc}/tables/${table}/rows`, 'POST', {
      rows: [{ cells: cellsArray }],
      keyColumns: key_columns,
    })
  },
})

const findRowAction = createAction({
  name: 'find_row',
  displayName: 'Find Row',
  description: 'Find rows in a table matching a query',
  requireAuth: true,
  props: {
    doc: docDropdown,
    table: tableDropdown,
    query: Property.ShortText({
      displayName: 'Query',
      description: 'Formula filter or search text, e.g. Name="John"',
      required: true,
    }),
  },
  async run(context) {
    const token = getToken(context)
    const { doc, table, query } = context.propsValue as any
    const data = await codaRequest(token, `/docs/${doc}/tables/${table}/rows?query=${encodeURIComponent(query)}&limit=100`)
    return data.items
  },
})

const getRowAction = createAction({
  name: 'get_row',
  displayName: 'Get Row',
  description: 'Get a specific row from a table',
  requireAuth: true,
  props: {
    doc: docDropdown,
    table: tableDropdown,
    row_id: Property.ShortText({ displayName: 'Row ID', description: 'Row ID or name', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { doc, table, row_id } = context.propsValue as any
    return codaRequest(token, `/docs/${doc}/tables/${table}/rows/${row_id}`)
  },
})

// ============================================================================
// Actions — Tables (2)
// ============================================================================

const listTablesAction = createAction({
  name: 'list_tables',
  displayName: 'List Tables',
  description: 'List all tables in a Coda document',
  requireAuth: true,
  props: {
    doc: docDropdown,
  },
  async run(context) {
    const token = getToken(context)
    const { doc } = context.propsValue as any
    const data = await codaRequest(token, `/docs/${doc}/tables?limit=100`)
    return data.items
  },
})

const getTableAction = createAction({
  name: 'get_table',
  displayName: 'Get Table',
  description: 'Get information about a specific table',
  requireAuth: true,
  props: {
    doc: docDropdown,
    table_id: Property.ShortText({ displayName: 'Table ID', description: 'Table ID', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { doc, table_id } = context.propsValue as any
    return codaRequest(token, `/docs/${doc}/tables/${table_id}`)
  },
})

// ============================================================================
// Actions — Delete (1)
// ============================================================================

const deleteRowAction = createAction({
  name: 'delete_row',
  displayName: 'Delete Row',
  description: 'Delete a row from a Coda table',
  requireAuth: true,
  props: {
    doc: docDropdown,
    table: tableDropdown,
    row_id: Property.ShortText({ displayName: 'Row ID', description: 'Row ID or name', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { doc, table, row_id } = context.propsValue as any
    return codaRequest(token, `/docs/${doc}/tables/${table}/rows/${row_id}`, 'DELETE')
  },
})

// ============================================================================
// Actions — Escape Hatch (1)
// ============================================================================

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Coda API',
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
    path: Property.ShortText({
      displayName: 'API Path',
      description: 'API path relative to https://coda.io/apis/v1, e.g. /docs/abc123/tables',
      required: true,
    }),
    body: Property.Json({
      displayName: 'Request Body',
      description: 'JSON request body',
      required: false,
    }),
    query_params: Property.Object({
      displayName: 'Query Parameters',
      description: 'Query parameters as key-value pairs',
      required: false,
    }),
  },
  async run(context) {
    const token = getToken(context)
    const { method, path, body, query_params } = context.propsValue as any
    let fullPath = path as string
    if (query_params && typeof query_params === 'object' && Object.keys(query_params).length > 0) {
      const params = new URLSearchParams(query_params)
      fullPath += (fullPath.includes('?') ? '&' : '?') + params.toString()
    }
    return codaRequest(token, fullPath, method, method !== 'GET' ? body : undefined)
  },
})

// ============================================================================
// Triggers (1 — polling)
// ============================================================================

const newRowTrigger = createTrigger({
  name: 'new_row',
  displayName: 'New Row',
  description: 'Triggers when a new row is added to a table',
  type: TriggerStrategy.POLLING,
  props: {
    doc: docDropdown,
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
    const { doc, table } = context.propsValue as any
    const lastPoll = (await context.store.get('lastPoll')) as string || new Date(0).toISOString()

    const data = await codaRequest(token, `/docs/${doc}/tables/${table}/rows?sortBy=createdAt&direction=desc&limit=20`)
    await context.store.put('lastPoll', new Date().toISOString())

    return (Array.isArray(data.items) ? data.items : [])
      .filter((row: any) => row.createdAt && new Date(row.createdAt) > new Date(lastPoll))
  },
})

// ============================================================================
// Piece Export
// ============================================================================

export const coda = createPiece({
  displayName: 'Coda',
  description: 'Build docs and applications with Coda',
  logoUrl: 'https://weavz.io/integrations/coda.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY, PieceCategory.CONTENT_AND_FILES],
  auth: codaAuth,
  actions: [
    createRowAction,
    updateRowAction,
    upsertRowAction,
    findRowAction,
    getRowAction,
    listTablesAction,
    getTableAction,
    deleteRowAction,
    customApiCallAction,
  ],
  triggers: [
    newRowTrigger,
  ],
})
