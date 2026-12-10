import { createPiece, PieceAuth, createAction, createTrigger, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://graph.microsoft.com/v1.0'

async function graphRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>): Promise<any> {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  if (method === 'DELETE' && response.status === 204) return { success: true }
  const data = await response.json()
  if (!response.ok) throw new Error(`Microsoft Graph API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const listWorksheetsAction = createAction({
  name: 'list_worksheets',
  displayName: 'List Worksheets',
  description: 'List all worksheets in a workbook',
  requireAuth: true,
  props: {
    itemId: Property.ShortText({ displayName: 'Workbook Item ID', description: 'OneDrive item ID of the workbook', required: true }),
  },
  async run(context) {
    const { itemId } = context.propsValue as any
    return graphRequest((context.auth as any).access_token, `/me/drive/items/${itemId}/workbook/worksheets`)
  },
})

const readRangeAction = createAction({
  name: 'read_range',
  displayName: 'Read Range',
  description: 'Read values from a range in a worksheet',
  requireAuth: true,
  props: {
    itemId: Property.ShortText({ displayName: 'Workbook Item ID', required: true }),
    worksheetName: Property.ShortText({ displayName: 'Worksheet Name', required: true }),
    range: Property.ShortText({ displayName: 'Range', description: 'e.g. A1:D10', required: true }),
  },
  async run(context) {
    const { itemId, worksheetName, range } = context.propsValue as any
    return graphRequest(
      (context.auth as any).access_token,
      `/me/drive/items/${itemId}/workbook/worksheets/${encodeURIComponent(worksheetName)}/range(address='${encodeURIComponent(range)}')`
    )
  },
})

const writeRangeAction = createAction({
  name: 'write_range',
  displayName: 'Write Range',
  description: 'Write values to a range in a worksheet',
  requireAuth: true,
  props: {
    itemId: Property.ShortText({ displayName: 'Workbook Item ID', required: true }),
    worksheetName: Property.ShortText({ displayName: 'Worksheet Name', required: true }),
    range: Property.ShortText({ displayName: 'Range', description: 'e.g. A1:D1', required: true }),
    values: Property.Json({ displayName: 'Values', description: 'A 2D array of values, e.g. [["a","b"],["c","d"]]', required: true }),
  },
  async run(context) {
    const { itemId, worksheetName, range, values } = context.propsValue as any
    return graphRequest(
      (context.auth as any).access_token,
      `/me/drive/items/${itemId}/workbook/worksheets/${encodeURIComponent(worksheetName)}/range(address='${encodeURIComponent(range)}')`,
      'PATCH',
      { values }
    )
  },
})

const addRowAction = createAction({
  name: 'add_row',
  displayName: 'Add Row',
  description: 'Add a row of values to a table in a worksheet',
  requireAuth: true,
  props: {
    itemId: Property.ShortText({ displayName: 'Workbook Item ID', required: true }),
    worksheetName: Property.ShortText({ displayName: 'Worksheet Name', required: true }),
    tableName: Property.ShortText({ displayName: 'Table Name', required: true }),
    values: Property.Json({ displayName: 'Row Values', description: 'Array of values for each column, e.g. ["John", "Doe", 30]', required: true }),
  },
  async run(context) {
    const { itemId, worksheetName, tableName, values } = context.propsValue as any
    return graphRequest(
      (context.auth as any).access_token,
      `/me/drive/items/${itemId}/workbook/worksheets/${encodeURIComponent(worksheetName)}/tables/${encodeURIComponent(tableName)}/rows/add`,
      'POST',
      { values: [values] }
    )
  },
})

const createWorkbookAction = createAction({
  name: 'create_workbook',
  displayName: 'Create Workbook',
  description: 'Create a new empty Excel workbook in OneDrive',
  requireAuth: true,
  props: {
    fileName: Property.ShortText({ displayName: 'File Name', description: 'e.g. report.xlsx', required: true }),
    parentPath: Property.ShortText({ displayName: 'Parent Path', description: 'Folder path in OneDrive, e.g. /Documents', required: false }),
  },
  async run(context) {
    const { fileName, parentPath } = context.propsValue as any
    const token = (context.auth as any).access_token
    const path = parentPath ? `/me/drive/root:${parentPath}/${fileName}:/content` : `/me/drive/root:/${fileName}:/content`
    const response = await fetch(`${BASE_URL}${path}`, {
      method: 'PUT',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      },
      body: new ArrayBuffer(0),
    })
    const data = await response.json()
    if (!response.ok) throw new Error(`Microsoft Graph API error (${response.status}): ${JSON.stringify(data)}`)
    return data
  },
})

const getTableAction = createAction({
  name: 'get_table',
  displayName: 'Get Table',
  description: 'Get details of a table in a worksheet',
  requireAuth: true,
  props: {
    itemId: Property.ShortText({ displayName: 'Workbook Item ID', required: true }),
    worksheetName: Property.ShortText({ displayName: 'Worksheet Name', required: true }),
    tableName: Property.ShortText({ displayName: 'Table Name', required: true }),
  },
  async run(context) {
    const { itemId, worksheetName, tableName } = context.propsValue as any
    return graphRequest(
      (context.auth as any).access_token,
      `/me/drive/items/${itemId}/workbook/worksheets/${encodeURIComponent(worksheetName)}/tables/${encodeURIComponent(tableName)}`
    )
  },
})

const listTablesAction = createAction({
  name: 'list_tables',
  displayName: 'List Tables',
  description: 'List all tables in a worksheet',
  requireAuth: true,
  props: {
    itemId: Property.ShortText({ displayName: 'Workbook Item ID', required: true }),
    worksheetName: Property.ShortText({ displayName: 'Worksheet Name', required: true }),
  },
  async run(context) {
    const { itemId, worksheetName } = context.propsValue as any
    return graphRequest(
      (context.auth as any).access_token,
      `/me/drive/items/${itemId}/workbook/worksheets/${encodeURIComponent(worksheetName)}/tables`
    )
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Microsoft Graph API',
  requireAuth: true,
  props: {
    url: Property.ShortText({ displayName: 'URL', required: true }),
    method: Property.StaticDropdown({
      displayName: 'Method', required: true, defaultValue: 'GET',
      options: { options: [
        { label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' },
        { label: 'DELETE', value: 'DELETE' },
      ]},
    }),
    headers: Property.Object({ displayName: 'Headers', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { url, method, headers, body } = context.propsValue as any
    const token = (context.auth as any).access_token
    const response = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...headers },
      ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
    })
    const data = await response.json()
    if (!response.ok) throw new Error(`API error (${response.status}): ${JSON.stringify(data)}`)
    return data
  },
})

// --- Triggers ---

const newRowTrigger = createTrigger({
  name: 'new_row',
  displayName: 'New Row',
  description: 'Triggers when a new row is added to a worksheet',
  props: {
    itemId: Property.ShortText({ displayName: 'Workbook Item ID', required: true }),
    worksheetName: Property.ShortText({ displayName: 'Worksheet Name', required: true }),
  },
  type: TriggerStrategy.POLLING,
  sampleData: { rowIndex: 5, values: [['John', 'Doe', 'john@example.com']] },
  async onEnable(context) {
    const token = (context.auth as any).access_token
    const { itemId, worksheetName } = context.propsValue as any
    const result = await graphRequest(
      token,
      `/me/drive/items/${itemId}/workbook/worksheets/${encodeURIComponent(worksheetName)}/usedRange`
    )
    const rowCount = result.values ? result.values.length : 0
    await context.store.put('lastPoll', JSON.stringify({ lastRowCount: rowCount }))
  },
  async onDisable() {},
  async run(context) {
    const token = (context.auth as any).access_token
    const { itemId, worksheetName } = context.propsValue as any
    const stored = await context.store.get('lastPoll')
    const { lastRowCount } = stored ? JSON.parse(stored as string) : { lastRowCount: 0 }
    const result = await graphRequest(
      token,
      `/me/drive/items/${itemId}/workbook/worksheets/${encodeURIComponent(worksheetName)}/usedRange`
    )
    const allValues = result.values || []
    const currentRowCount = allValues.length
    const newRows: Record<string, unknown>[] = []
    if (currentRowCount > lastRowCount) {
      for (let i = lastRowCount; i < currentRowCount; i++) {
        newRows.push({ rowIndex: i, values: [allValues[i]], _triggerEvent: 'new_row' })
      }
    }
    await context.store.put('lastPoll', JSON.stringify({ lastRowCount: currentRowCount }))
    return newRows
  },
})

// --- Piece ---

export const microsoftExcel365 = createPiece({
  displayName: 'Microsoft Excel 365',
  description: 'Spreadsheet and data management in Microsoft 365',
  logoUrl: 'https://weavz.io/integrations/microsoft-excel-365.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.OAuth2({
    displayName: 'Microsoft Excel 365 OAuth2',
    required: true,
    authUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
    tokenUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
    scope: ['Files.ReadWrite.All', 'User.Read'],
  }),
  actions: [
    listWorksheetsAction, readRangeAction, writeRangeAction, addRowAction,
    createWorkbookAction, getTableAction, listTablesAction,
    customApiCallAction,
  ],
  triggers: [newRowTrigger],
})
