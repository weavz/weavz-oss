import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const SHEETS_BASE = 'https://sheets.googleapis.com/v4'
const DRIVE_BASE = 'https://www.googleapis.com/drive/v3'
const SHEETS_MIME_TYPE = 'application/vnd.google-apps.spreadsheet'
const DEFAULT_READ_RANGE = 'A:ZZZ'

type SheetProperties = {
  sheetId: number
  title: string
  index?: number
  sheetType?: string
  gridProperties?: {
    rowCount?: number
    columnCount?: number
  }
}

type RowResult = {
  rowNumber: number
  values: unknown[]
  columns?: Record<string, unknown>
}

function getToken(context: { auth: unknown }): string {
  const token = (context.auth as { access_token?: string } | undefined)?.access_token
  if (!token) throw new Error('Google Sheets connection is missing an access token')
  return token
}

async function readJsonResponse(response: Response, serviceName: string) {
  const text = await response.text()
  let data: unknown = {}
  if (text) {
    try {
      data = JSON.parse(text)
    } catch {
      data = text
    }
  }
  if (!response.ok) throw new Error(`${serviceName} API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

function normalizeGoogleApiUrl(input: string): string {
  const raw = input.trim()
  if (!raw) throw new Error('URL is required')
  if (!raw.includes('://')) {
    if (raw.startsWith('/drive/v3/')) return `https://www.googleapis.com${raw}`
    if (raw.startsWith('/v4/')) return `https://sheets.googleapis.com${raw}`
    const path = raw.startsWith('/') ? raw : `/${raw}`
    return `${SHEETS_BASE}${path}`
  }

  const url = new URL(raw)
  const allowedHosts = new Set(['sheets.googleapis.com', 'www.googleapis.com'])
  if (url.protocol !== 'https:' || !allowedHosts.has(url.hostname)) {
    throw new Error('Custom API calls must use a Google Sheets API path or a Google API URL on sheets.googleapis.com or www.googleapis.com')
  }
  return url.toString()
}

function buildCustomHeaders(headers: unknown): Record<string, string> {
  const safeHeaders: Record<string, string> = {
    Authorization: '',
    'Content-Type': 'application/json',
  }
  if (!headers || typeof headers !== 'object' || Array.isArray(headers)) return safeHeaders

  for (const [key, value] of Object.entries(headers as Record<string, unknown>)) {
    const normalized = key.toLowerCase()
    if (['authorization', 'cookie', 'host', 'content-length'].includes(normalized)) continue
    if (value !== undefined && value !== null) safeHeaders[key] = String(value)
  }
  return safeHeaders
}

async function sheetsRequest(token: string, path: string, method = 'GET', body?: unknown) {
  const response = await fetch(`${SHEETS_BASE}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  return readJsonResponse(response, 'Google Sheets')
}

async function driveRequest(token: string, path: string, method = 'GET', body?: unknown) {
  const response = await fetch(`${DRIVE_BASE}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  return readJsonResponse(response, 'Google Drive')
}

function escapeDriveQueryValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")
}

function clampPageSize(value: unknown, defaultValue: number, maxValue: number): number {
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed <= 0) return defaultValue
  return Math.min(Math.floor(parsed), maxValue)
}

function normalizeRows(values: unknown): unknown[][] {
  return Array.isArray(values) ? values.map(row => Array.isArray(row) ? row : [row]) : []
}

function columnLabel(index: number): string {
  let label = ''
  let n = index + 1
  while (n > 0) {
    const remainder = (n - 1) % 26
    label = String.fromCharCode(65 + remainder) + label
    n = Math.floor((n - 1) / 26)
  }
  return label
}

function columnIndex(label: string): number {
  const normalized = label.trim().toUpperCase()
  if (!/^[A-Z]+$/.test(normalized)) throw new Error(`Invalid column label: ${label}`)
  let index = 0
  for (const char of normalized) {
    index = index * 26 + char.charCodeAt(0) - 64
  }
  return index - 1
}

function rowToColumns(row: unknown[], headers?: string[]): Record<string, unknown> {
  const result: Record<string, unknown> = {}
  const length = Math.max(row.length, headers?.length ?? 0)
  for (let i = 0; i < length; i++) {
    const fallback = columnLabel(i)
    const header = headers?.[i]?.trim()
    result[header || fallback] = row[i] ?? ''
  }
  return result
}

function mapRows(values: unknown[][], startRow: number, headers?: string[]): RowResult[] {
  return values.map((row, index) => ({
    rowNumber: startRow + index,
    values: row,
    ...(headers ? { columns: rowToColumns(row, headers) } : {}),
  }))
}

function rowValuesInput(values: unknown): unknown[] {
  if (!Array.isArray(values)) return [values]
  if (Array.isArray(values[0])) throw new Error('Use Append Rows or Write Range for multiple rows. Row Values must be a single array.')
  return values
}

function rowsValuesInput(values: unknown): unknown[][] {
  if (!Array.isArray(values)) return [[values]]
  if (values.length === 0) return []
  return Array.isArray(values[0]) ? values as unknown[][] : [values]
}

function a1SheetName(sheetName: string): string {
  return `'${sheetName.replace(/'/g, "''")}'`
}

function effectiveRange(sheetName: string | undefined, range: string): string {
  return sheetName && !range.includes('!') ? `${a1SheetName(sheetName)}!${range}` : range
}

function sheetRange(sheetName: string, range?: string): string {
  if (!range) return a1SheetName(sheetName)
  return range.includes('!') ? range : `${a1SheetName(sheetName)}!${range}`
}

function searchMatches(cellValue: unknown, searchValue: string, matchMode: string, caseSensitive: boolean): boolean {
  const source = String(cellValue ?? '')
  const target = String(searchValue ?? '')
  const left = caseSensitive ? source : source.toLowerCase()
  const right = caseSensitive ? target : target.toLowerCase()
  if (matchMode === 'exact') return left === right
  if (matchMode === 'starts_with') return left.startsWith(right)
  if (matchMode === 'ends_with') return left.endsWith(right)
  return left.includes(right)
}

async function getSpreadsheetId(props: Record<string, unknown>): Promise<string> {
  const ssId = (props.spreadsheet_dropdown || props.spreadsheetId) as string | undefined
  if (!ssId) throw new Error('Spreadsheet ID is required')
  return ssId
}

async function listSheets(token: string, spreadsheetId: string): Promise<SheetProperties[]> {
  const data = await sheetsRequest(token, `/spreadsheets/${spreadsheetId}?fields=sheets.properties`) as { sheets?: { properties: SheetProperties }[] }
  return (data.sheets ?? []).map(sheet => sheet.properties).filter(sheet => Boolean(sheet?.title))
}

async function getSheet(token: string, spreadsheetId: string, sheetName?: string): Promise<SheetProperties> {
  const sheets = await listSheets(token, spreadsheetId)
  if (sheetName) {
    const sheet = sheets.find(item => item.title === sheetName || String(item.sheetId) === sheetName)
    if (sheet) return sheet
    throw new Error(`Sheet "${sheetName}" was not found in spreadsheet ${spreadsheetId}`)
  }
  const firstSheet = sheets[0]
  if (!firstSheet) throw new Error(`Spreadsheet ${spreadsheetId} does not contain any sheets`)
  return firstSheet
}

async function getHeaderValues(token: string, spreadsheetId: string, sheetName: string, headerRow: number): Promise<string[]> {
  const data = await sheetsRequest(token, `/spreadsheets/${spreadsheetId}/values/${encodeURIComponent(`${a1SheetName(sheetName)}!${headerRow}:${headerRow}`)}?majorDimension=ROWS`) as { values?: unknown[][] }
  return normalizeRows(data.values)[0]?.map(value => String(value ?? '')) ?? []
}

async function getRows(token: string, spreadsheetId: string, sheetName: string, range: string, startRow: number, headerRow?: number): Promise<RowResult[]> {
  const params = new URLSearchParams({ majorDimension: 'ROWS' })
  const data = await sheetsRequest(token, `/spreadsheets/${spreadsheetId}/values/${encodeURIComponent(sheetRange(sheetName, range))}?${params}`) as { values?: unknown[][] }
  const rows = normalizeRows(data.values)
  const headers = headerRow ? await getHeaderValues(token, spreadsheetId, sheetName, headerRow) : undefined
  return mapRows(rows, startRow, headers)
}

async function getAllRows(token: string, spreadsheetId: string, sheetName: string, headerRow?: number): Promise<RowResult[]> {
  return getRows(token, spreadsheetId, sheetName, DEFAULT_READ_RANGE, 1, headerRow)
}

async function deleteRow(token: string, spreadsheetId: string, sheetId: number, rowNumber: number) {
  if (!Number.isInteger(rowNumber) || rowNumber < 1) throw new Error('Row number must be a positive integer')
  return sheetsRequest(token, `/spreadsheets/${spreadsheetId}:batchUpdate`, 'POST', {
    requests: [
      {
        deleteDimension: {
          range: {
            sheetId,
            dimension: 'ROWS',
            startIndex: rowNumber - 1,
            endIndex: rowNumber,
          },
        },
      },
    ],
  })
}

// --- Shared Dropdowns ---

const spreadsheetDropdown = Property.Dropdown({
  displayName: 'Spreadsheet',
  required: false,
  refreshOnSearch: true,
  refreshers: [],
  async options({ auth }: any, ctx: any) {
    const token = auth?.access_token
    if (!token) return { disabled: true, placeholder: 'Connect Google account first', options: [] }

    const searchValue = ctx?.searchValue
    const queryParts = [`mimeType='${SHEETS_MIME_TYPE}'`, 'trashed = false']
    if (searchValue && searchValue.length >= 2) {
      queryParts.push(`name contains '${escapeDriveQueryValue(searchValue)}'`)
    }

    const params = new URLSearchParams({
      q: queryParts.join(' and '),
      fields: 'files(id,name)',
      pageSize: '30',
      orderBy: 'modifiedTime desc',
      supportsAllDrives: 'true',
      includeItemsFromAllDrives: 'true',
    })
    const data = await driveRequest(token, `/files?${params}`)
    return {
      disabled: false,
      options: ((data as any).files || []).map((f: any) => ({ label: f.name, value: f.id })),
    }
  },
} as any)

const sheetDropdown = Property.Dropdown({
  displayName: 'Sheet',
  required: false,
  refreshers: ['spreadsheet_dropdown', 'spreadsheetId'],
  async options({ auth }: any, ctx: any) {
    const token = auth?.access_token
    const ssId = (ctx?.input?.spreadsheet_dropdown || ctx?.input?.spreadsheetId) as string | undefined
    if (!token || !ssId) return { disabled: true, placeholder: 'Select a spreadsheet first', options: [] }

    const sheets = await listSheets(token, ssId)
    return {
      disabled: false,
      options: sheets.map(sheet => ({ label: sheet.title, value: sheet.title })),
    }
  },
} as any)

const valueInputOptionProp = Property.StaticDropdown({
  displayName: 'Value Input Option',
  required: false,
  defaultValue: 'USER_ENTERED',
  options: { options: [
    { label: 'User Entered', value: 'USER_ENTERED' },
    { label: 'Raw', value: 'RAW' },
  ] },
})

const headerRowProp = Property.Number({
  displayName: 'Header Row',
  description: 'Optional row number to use as column names in the output.',
  required: false,
  defaultValue: 1,
})

const listSpreadsheetsAction = createAction({
  name: 'list_spreadsheets',
  displayName: 'List Spreadsheets',
  description: 'List Google Sheets spreadsheets in Drive',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Search Query', description: 'Optional spreadsheet name search.', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 20 }),
    pageToken: Property.ShortText({ displayName: 'Page Token', required: false }),
    includeSharedDrives: Property.Checkbox({ displayName: 'Include Shared Drives', required: false, defaultValue: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { query, pageSize, pageToken, includeSharedDrives } = context.propsValue as unknown as {
      query?: string
      pageSize?: number
      pageToken?: string
      includeSharedDrives?: boolean
    }
    const queryParts = [`mimeType='${SHEETS_MIME_TYPE}'`, 'trashed = false']
    if (query) queryParts.push(`name contains '${escapeDriveQueryValue(query)}'`)
    const params = new URLSearchParams({
      q: queryParts.join(' and '),
      fields: 'nextPageToken,files(id,name,createdTime,modifiedTime,webViewLink,owners(displayName,emailAddress))',
      pageSize: String(clampPageSize(pageSize, 20, 100)),
      orderBy: 'modifiedTime desc',
      supportsAllDrives: 'true',
      includeItemsFromAllDrives: includeSharedDrives === false ? 'false' : 'true',
    })
    if (pageToken) params.set('pageToken', pageToken)
    return driveRequest(token, `/files?${params}`)
  },
})

const getSpreadsheetAction = createAction({
  name: 'get_spreadsheet',
  displayName: 'Get Spreadsheet',
  description: 'Get metadata for a specific spreadsheet',
  requireAuth: true,
  props: {
    spreadsheet_dropdown: spreadsheetDropdown,
    spreadsheetId: Property.ShortText({ displayName: 'Spreadsheet ID', required: false }),
  },
  async run(context) {
    const token = getToken(context)
    const ssId = await getSpreadsheetId(context.propsValue as Record<string, unknown>)
    return sheetsRequest(token, `/spreadsheets/${ssId}?fields=spreadsheetId,spreadsheetUrl,properties,sheets.properties`)
  },
})

const listSheetsAction = createAction({
  name: 'list_sheets',
  displayName: 'List Sheets',
  description: 'List worksheets in a spreadsheet',
  requireAuth: true,
  props: {
    spreadsheet_dropdown: spreadsheetDropdown,
    spreadsheetId: Property.ShortText({ displayName: 'Spreadsheet ID', required: false }),
  },
  async run(context) {
    const token = getToken(context)
    const ssId = await getSpreadsheetId(context.propsValue as Record<string, unknown>)
    return { sheets: await listSheets(token, ssId) }
  },
})

const getSheetAction = createAction({
  name: 'get_sheet',
  displayName: 'Get Sheet',
  description: 'Get metadata for a worksheet',
  requireAuth: true,
  props: {
    spreadsheet_dropdown: spreadsheetDropdown,
    spreadsheetId: Property.ShortText({ displayName: 'Spreadsheet ID', required: false }),
    sheet_dropdown: sheetDropdown,
    sheetName: Property.ShortText({ displayName: 'Sheet Name or ID', required: false }),
  },
  async run(context) {
    const token = getToken(context)
    const { sheet_dropdown, sheetName } = context.propsValue as any
    const ssId = await getSpreadsheetId(context.propsValue as Record<string, unknown>)
    return getSheet(token, ssId, sheet_dropdown || sheetName)
  },
})

const readRangeAction = createAction({
  name: 'read_range',
  displayName: 'Read Range',
  description: 'Read values from a specified range in a spreadsheet',
  requireAuth: true,
  props: {
    spreadsheet_dropdown: spreadsheetDropdown,
    spreadsheetId: Property.ShortText({ displayName: 'Spreadsheet ID', required: false }),
    sheet_dropdown: sheetDropdown,
    range: Property.ShortText({ displayName: 'Range', description: 'A1 notation (e.g., A1:D10 or Sheet1!A1:D10)', required: true }),
    majorDimension: Property.StaticDropdown({
      displayName: 'Major Dimension',
      required: false,
      defaultValue: 'ROWS',
      options: { options: [
        { label: 'Rows', value: 'ROWS' },
        { label: 'Columns', value: 'COLUMNS' },
      ] },
    }),
    valueRenderOption: Property.StaticDropdown({
      displayName: 'Value Render Option',
      required: false,
      defaultValue: 'FORMATTED_VALUE',
      options: { options: [
        { label: 'Formatted Value', value: 'FORMATTED_VALUE' },
        { label: 'Unformatted Value', value: 'UNFORMATTED_VALUE' },
        { label: 'Formula', value: 'FORMULA' },
      ] },
    }),
  },
  async run(context) {
    const token = getToken(context)
    const { sheet_dropdown, range, majorDimension, valueRenderOption } = context.propsValue as any
    const ssId = await getSpreadsheetId(context.propsValue as Record<string, unknown>)
    const params = new URLSearchParams()
    if (majorDimension) params.set('majorDimension', majorDimension)
    if (valueRenderOption) params.set('valueRenderOption', valueRenderOption)
    return sheetsRequest(token, `/spreadsheets/${ssId}/values/${encodeURIComponent(effectiveRange(sheet_dropdown, range))}?${params}`)
  },
})

const listRowsAction = createAction({
  name: 'list_rows',
  displayName: 'List Rows',
  description: 'List rows from a sheet with optional header mapping',
  requireAuth: true,
  props: {
    spreadsheet_dropdown: spreadsheetDropdown,
    spreadsheetId: Property.ShortText({ displayName: 'Spreadsheet ID', required: false }),
    sheet_dropdown: sheetDropdown,
    sheetName: Property.ShortText({ displayName: 'Sheet Name', required: false }),
    startRow: Property.Number({ displayName: 'Start Row', required: false, defaultValue: 1 }),
    rowCount: Property.Number({ displayName: 'Row Count', required: false, defaultValue: 100 }),
    headerRow: headerRowProp,
  },
  async run(context) {
    const token = getToken(context)
    const { sheet_dropdown, sheetName, startRow, rowCount, headerRow } = context.propsValue as any
    const ssId = await getSpreadsheetId(context.propsValue as Record<string, unknown>)
    const sheet = await getSheet(token, ssId, sheet_dropdown || sheetName)
    const safeStart = clampPageSize(startRow, 1, 1000000)
    const safeCount = clampPageSize(rowCount, 100, 1000)
    const endRow = safeStart + safeCount - 1
    const rows = await getRows(token, ssId, sheet.title, `A${safeStart}:ZZZ${endRow}`, safeStart, headerRow)
    return { rows }
  },
})

const getRowAction = createAction({
  name: 'get_row',
  displayName: 'Get Row',
  description: 'Get a single row from a sheet',
  requireAuth: true,
  props: {
    spreadsheet_dropdown: spreadsheetDropdown,
    spreadsheetId: Property.ShortText({ displayName: 'Spreadsheet ID', required: false }),
    sheet_dropdown: sheetDropdown,
    sheetName: Property.ShortText({ displayName: 'Sheet Name', required: false }),
    rowNumber: Property.Number({ displayName: 'Row Number', required: true }),
    headerRow: headerRowProp,
  },
  async run(context) {
    const token = getToken(context)
    const { sheet_dropdown, sheetName, rowNumber, headerRow } = context.propsValue as any
    const ssId = await getSpreadsheetId(context.propsValue as Record<string, unknown>)
    if (!Number.isInteger(rowNumber) || rowNumber < 1) throw new Error('Row number must be a positive integer')
    const sheet = await getSheet(token, ssId, sheet_dropdown || sheetName)
    const rows = await getRows(token, ssId, sheet.title, `A${rowNumber}:ZZZ${rowNumber}`, rowNumber, headerRow)
    return rows[0] ?? { rowNumber, values: [], columns: headerRow ? rowToColumns([], await getHeaderValues(token, ssId, sheet.title, headerRow)) : undefined }
  },
})

const writeRangeAction = createAction({
  name: 'write_range',
  displayName: 'Write Range',
  description: 'Write values to a specified range in a spreadsheet',
  requireAuth: true,
  props: {
    spreadsheet_dropdown: spreadsheetDropdown,
    spreadsheetId: Property.ShortText({ displayName: 'Spreadsheet ID', required: false }),
    sheet_dropdown: sheetDropdown,
    range: Property.ShortText({ displayName: 'Range', description: 'A1 notation (e.g., A1:D10 or Sheet1!A1:D10)', required: true }),
    values: Property.Json({ displayName: 'Values', description: 'A 2D array of values (e.g., [["a","b"],["c","d"]])', required: true }),
    valueInputOption: valueInputOptionProp,
  },
  async run(context) {
    const token = getToken(context)
    const { sheet_dropdown, range, values, valueInputOption } = context.propsValue as any
    const ssId = await getSpreadsheetId(context.propsValue as Record<string, unknown>)
    const finalRange = effectiveRange(sheet_dropdown, range)
    const params = new URLSearchParams({ valueInputOption: valueInputOption || 'USER_ENTERED' })
    return sheetsRequest(token, `/spreadsheets/${ssId}/values/${encodeURIComponent(finalRange)}?${params}`, 'PUT', {
      range: finalRange,
      majorDimension: 'ROWS',
      values: rowsValuesInput(values),
    })
  },
})

const appendRowAction = createAction({
  name: 'append_row',
  displayName: 'Append Row',
  description: 'Append a row of values to the end of a sheet',
  requireAuth: true,
  props: {
    spreadsheet_dropdown: spreadsheetDropdown,
    spreadsheetId: Property.ShortText({ displayName: 'Spreadsheet ID', required: false }),
    sheet_dropdown: sheetDropdown,
    sheetName: Property.ShortText({ displayName: 'Sheet Name', required: false }),
    values: Property.Json({ displayName: 'Row Values', description: 'An array of values (e.g., ["a","b","c"])', required: true }),
    valueInputOption: valueInputOptionProp,
  },
  async run(context) {
    const token = getToken(context)
    const { sheet_dropdown, sheetName, values, valueInputOption } = context.propsValue as any
    const ssId = await getSpreadsheetId(context.propsValue as Record<string, unknown>)
    const sheet = await getSheet(token, ssId, sheet_dropdown || sheetName)
    const params = new URLSearchParams({
      valueInputOption: valueInputOption || 'USER_ENTERED',
      insertDataOption: 'INSERT_ROWS',
    })
    const range = `${a1SheetName(sheet.title)}!A:A`
    return sheetsRequest(token, `/spreadsheets/${ssId}/values/${encodeURIComponent(range)}:append?${params}`, 'POST', {
      range,
      majorDimension: 'ROWS',
      values: [rowValuesInput(values)],
    })
  },
})

const appendRowsAction = createAction({
  name: 'append_rows',
  displayName: 'Append Rows',
  description: 'Append multiple rows of values to the end of a sheet',
  requireAuth: true,
  props: {
    spreadsheet_dropdown: spreadsheetDropdown,
    spreadsheetId: Property.ShortText({ displayName: 'Spreadsheet ID', required: false }),
    sheet_dropdown: sheetDropdown,
    sheetName: Property.ShortText({ displayName: 'Sheet Name', required: false }),
    values: Property.Json({ displayName: 'Rows', description: 'A 2D array of row values (e.g., [["a"],["b"]])', required: true }),
    valueInputOption: valueInputOptionProp,
  },
  async run(context) {
    const token = getToken(context)
    const { sheet_dropdown, sheetName, values, valueInputOption } = context.propsValue as any
    const ssId = await getSpreadsheetId(context.propsValue as Record<string, unknown>)
    const sheet = await getSheet(token, ssId, sheet_dropdown || sheetName)
    const params = new URLSearchParams({
      valueInputOption: valueInputOption || 'USER_ENTERED',
      insertDataOption: 'INSERT_ROWS',
    })
    const range = `${a1SheetName(sheet.title)}!A:A`
    return sheetsRequest(token, `/spreadsheets/${ssId}/values/${encodeURIComponent(range)}:append?${params}`, 'POST', {
      range,
      majorDimension: 'ROWS',
      values: rowsValuesInput(values),
    })
  },
})

const updateRowAction = createAction({
  name: 'update_row',
  displayName: 'Update Row',
  description: 'Update all values in a specific row',
  requireAuth: true,
  props: {
    spreadsheet_dropdown: spreadsheetDropdown,
    spreadsheetId: Property.ShortText({ displayName: 'Spreadsheet ID', required: false }),
    sheet_dropdown: sheetDropdown,
    sheetName: Property.ShortText({ displayName: 'Sheet Name', required: false }),
    rowNumber: Property.Number({ displayName: 'Row Number', required: true }),
    values: Property.Json({ displayName: 'Row Values', description: 'An array of values for the row.', required: true }),
    valueInputOption: valueInputOptionProp,
  },
  async run(context) {
    const token = getToken(context)
    const { sheet_dropdown, sheetName, rowNumber, values, valueInputOption } = context.propsValue as any
    const ssId = await getSpreadsheetId(context.propsValue as Record<string, unknown>)
    if (!Number.isInteger(rowNumber) || rowNumber < 1) throw new Error('Row number must be a positive integer')
    const sheet = await getSheet(token, ssId, sheet_dropdown || sheetName)
    const range = `${a1SheetName(sheet.title)}!A${rowNumber}:ZZZ${rowNumber}`
    const params = new URLSearchParams({ valueInputOption: valueInputOption || 'USER_ENTERED' })
    return sheetsRequest(token, `/spreadsheets/${ssId}/values/${encodeURIComponent(range)}?${params}`, 'PUT', {
      range,
      majorDimension: 'ROWS',
      values: [rowValuesInput(values)],
    })
  },
})

const findRowsAction = createAction({
  name: 'find_rows',
  displayName: 'Find Rows',
  description: 'Find rows by matching a value in one column',
  requireAuth: true,
  props: {
    spreadsheet_dropdown: spreadsheetDropdown,
    spreadsheetId: Property.ShortText({ displayName: 'Spreadsheet ID', required: false }),
    sheet_dropdown: sheetDropdown,
    sheetName: Property.ShortText({ displayName: 'Sheet Name', required: false }),
    column: Property.ShortText({ displayName: 'Column', description: 'Column label or zero-based column index. Examples: A, B, 0, 1.', required: true, defaultValue: 'A' }),
    searchValue: Property.ShortText({ displayName: 'Search Value', required: true }),
    matchMode: Property.StaticDropdown({
      displayName: 'Match Mode',
      required: false,
      defaultValue: 'contains',
      options: { options: [
        { label: 'Contains', value: 'contains' },
        { label: 'Exact', value: 'exact' },
        { label: 'Starts With', value: 'starts_with' },
        { label: 'Ends With', value: 'ends_with' },
      ] },
    }),
    caseSensitive: Property.Checkbox({ displayName: 'Case Sensitive', required: false, defaultValue: false }),
    startRow: Property.Number({ displayName: 'Start Row', required: false, defaultValue: 1 }),
    maxRows: Property.Number({ displayName: 'Maximum Rows to Search', required: false, defaultValue: 1000 }),
    limit: Property.Number({ displayName: 'Maximum Matches', required: false, defaultValue: 10 }),
    headerRow: headerRowProp,
  },
  async run(context) {
    const token = getToken(context)
    const { sheet_dropdown, sheetName, column, searchValue, matchMode, caseSensitive, startRow, maxRows, limit, headerRow } = context.propsValue as any
    const ssId = await getSpreadsheetId(context.propsValue as Record<string, unknown>)
    const sheet = await getSheet(token, ssId, sheet_dropdown || sheetName)
    const safeStart = clampPageSize(startRow, 1, 1000000)
    const safeMaxRows = clampPageSize(maxRows, 1000, 5000)
    const safeLimit = clampPageSize(limit, 10, 500)
    const colIndex = /^\d+$/.test(String(column)) ? Number(column) : columnIndex(String(column))
    const rows = await getRows(token, ssId, sheet.title, `A${safeStart}:ZZZ${safeStart + safeMaxRows - 1}`, safeStart, headerRow)
    const matches: RowResult[] = []
    for (const row of rows) {
      if (searchMatches(row.values[colIndex], searchValue, matchMode || 'contains', Boolean(caseSensitive))) {
        matches.push(row)
        if (matches.length >= safeLimit) break
      }
    }
    return { rows: matches }
  },
})

const clearRangeAction = createAction({
  name: 'clear_range',
  displayName: 'Clear Range',
  description: 'Clear values from a specified range in a spreadsheet',
  requireAuth: true,
  props: {
    spreadsheet_dropdown: spreadsheetDropdown,
    spreadsheetId: Property.ShortText({ displayName: 'Spreadsheet ID', required: false }),
    sheet_dropdown: sheetDropdown,
    range: Property.ShortText({ displayName: 'Range', description: 'A1 notation (e.g., A1:D10 or Sheet1!A1:D10)', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { sheet_dropdown, range } = context.propsValue as any
    const ssId = await getSpreadsheetId(context.propsValue as Record<string, unknown>)
    return sheetsRequest(token, `/spreadsheets/${ssId}/values/${encodeURIComponent(effectiveRange(sheet_dropdown, range))}:clear`, 'POST', {})
  },
})

const clearRowAction = createAction({
  name: 'clear_row',
  displayName: 'Clear Row',
  description: 'Clear values in a row without deleting the row',
  requireAuth: true,
  props: {
    spreadsheet_dropdown: spreadsheetDropdown,
    spreadsheetId: Property.ShortText({ displayName: 'Spreadsheet ID', required: false }),
    sheet_dropdown: sheetDropdown,
    sheetName: Property.ShortText({ displayName: 'Sheet Name', required: false }),
    rowNumber: Property.Number({ displayName: 'Row Number', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { sheet_dropdown, sheetName, rowNumber } = context.propsValue as any
    const ssId = await getSpreadsheetId(context.propsValue as Record<string, unknown>)
    if (!Number.isInteger(rowNumber) || rowNumber < 1) throw new Error('Row number must be a positive integer')
    const sheet = await getSheet(token, ssId, sheet_dropdown || sheetName)
    const range = `${a1SheetName(sheet.title)}!A${rowNumber}:ZZZ${rowNumber}`
    return sheetsRequest(token, `/spreadsheets/${ssId}/values/${encodeURIComponent(range)}:clear`, 'POST', {})
  },
})

const deleteRowAction = createAction({
  name: 'delete_row',
  displayName: 'Delete Row',
  description: 'Delete a row from a sheet and shift following rows up',
  requireAuth: true,
  props: {
    spreadsheet_dropdown: spreadsheetDropdown,
    spreadsheetId: Property.ShortText({ displayName: 'Spreadsheet ID', required: false }),
    sheet_dropdown: sheetDropdown,
    sheetName: Property.ShortText({ displayName: 'Sheet Name', required: false }),
    rowNumber: Property.Number({ displayName: 'Row Number', required: true }),
    confirmDelete: Property.Checkbox({
      displayName: 'Confirm Delete',
      description: 'Required because deleting a row shifts following rows up.',
      required: true,
      defaultValue: false,
    }),
  },
  async run(context) {
    const token = getToken(context)
    const { sheet_dropdown, sheetName, rowNumber, confirmDelete } = context.propsValue as any
    if (!confirmDelete) throw new Error('Confirm Delete must be checked to delete a row')
    const ssId = await getSpreadsheetId(context.propsValue as Record<string, unknown>)
    const sheet = await getSheet(token, ssId, sheet_dropdown || sheetName)
    return deleteRow(token, ssId, sheet.sheetId, rowNumber)
  },
})

const createSpreadsheetAction = createAction({
  name: 'create_spreadsheet',
  displayName: 'Create Spreadsheet',
  description: 'Create a new Google Sheets spreadsheet',
  requireAuth: true,
  props: {
    title: Property.ShortText({ displayName: 'Title', required: true }),
    sheetTitles: Property.ShortText({ displayName: 'Sheet Names', description: 'Comma-separated list of sheet names (optional)', required: false }),
  },
  async run(context) {
    const token = getToken(context)
    const { title, sheetTitles } = context.propsValue as unknown as { title: string; sheetTitles?: string }
    const sheets = sheetTitles
      ? sheetTitles.split(',').map(s => s.trim()).filter(Boolean).map(s => ({ properties: { title: s } }))
      : undefined
    return sheetsRequest(token, '/spreadsheets', 'POST', {
      properties: { title },
      ...(sheets ? { sheets } : {}),
    })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Google Sheets API',
  requireAuth: true,
  props: {
    url: Property.ShortText({ displayName: 'URL', required: true }),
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
    headers: Property.Object({ displayName: 'Headers', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { url, method, headers, body } = context.propsValue as any
    const token = getToken(context)
    const safeHeaders = buildCustomHeaders(headers)
    safeHeaders.Authorization = `Bearer ${token}`
    const response = await fetch(normalizeGoogleApiUrl(url), {
      method,
      headers: safeHeaders,
      ...(body !== undefined && method !== 'GET' ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
    })
    return readJsonResponse(response, 'API')
  },
})

const newRowTrigger = createTrigger({
  name: 'new_row',
  displayName: 'New Row',
  description: 'Triggers when a new row is added to a spreadsheet',
  props: {
    spreadsheet_dropdown: spreadsheetDropdown,
    spreadsheetId: Property.ShortText({ displayName: 'Spreadsheet ID', required: false }),
    sheet_dropdown: sheetDropdown,
    sheetName: Property.ShortText({ displayName: 'Sheet Name', description: 'Name of the sheet to monitor (e.g., Sheet1)', required: false }),
    headerRow: headerRowProp,
  },
  type: TriggerStrategy.POLLING,
  sampleData: { rowNumber: 2, values: ['value1', 'value2', 'value3'], columns: { Name: 'value1', Status: 'value2' } },
  async onEnable(context) {
    const token = getToken(context)
    const { sheet_dropdown, sheetName } = context.propsValue as any
    const ssId = await getSpreadsheetId(context.propsValue as Record<string, unknown>)
    const sheet = await getSheet(token, ssId, sheet_dropdown || sheetName)
    const rows = await getAllRows(token, ssId, sheet.title)
    await context.store.put('lastRowCount', String(rows.length))
  },
  async onDisable(_context) {
    // no cleanup needed
  },
  async run(context) {
    const token = getToken(context)
    const { sheet_dropdown, sheetName, headerRow } = context.propsValue as any
    const ssId = await getSpreadsheetId(context.propsValue as Record<string, unknown>)
    const sheet = await getSheet(token, ssId, sheet_dropdown || sheetName)
    const lastRowCount = parseInt((await context.store.get('lastRowCount') as string) || '0', 10)
    const allRows = await getAllRows(token, ssId, sheet.title, headerRow)
    const newRows = allRows.filter(row => row.rowNumber > lastRowCount)
    await context.store.put('lastRowCount', String(allRows.length))
    return newRows
  },
})

const rowUpdatedTrigger = createTrigger({
  name: 'row_updated',
  displayName: 'Row Updated',
  description: 'Triggers when any row is updated in a spreadsheet (compares full sheet snapshot)',
  props: {
    spreadsheet_dropdown: spreadsheetDropdown,
    spreadsheetId: Property.ShortText({ displayName: 'Spreadsheet ID', required: false }),
    sheet_dropdown: sheetDropdown,
    sheetName: Property.ShortText({ displayName: 'Sheet Name', required: false }),
    headerRow: headerRowProp,
  },
  type: TriggerStrategy.POLLING,
  sampleData: { rowNumber: 2, values: ['value1', 'value2'], columns: { Name: 'value1', Status: 'value2' }, type: 'updated' },
  async onEnable(context) {
    const token = getToken(context)
    const { sheet_dropdown, sheetName } = context.propsValue as any
    const ssId = await getSpreadsheetId(context.propsValue as Record<string, unknown>)
    const sheet = await getSheet(token, ssId, sheet_dropdown || sheetName)
    const rows = await getAllRows(token, ssId, sheet.title)
    await context.store.put('lastSnapshot', JSON.stringify(rows.map(row => row.values)))
  },
  async onDisable(_context) {
    // no cleanup needed
  },
  async run(context) {
    const token = getToken(context)
    const { sheet_dropdown, sheetName, headerRow } = context.propsValue as any
    const ssId = await getSpreadsheetId(context.propsValue as Record<string, unknown>)
    const sheet = await getSheet(token, ssId, sheet_dropdown || sheetName)
    const lastSnapshot = JSON.parse((await context.store.get('lastSnapshot') as string) || '[]') as unknown[][]
    const currentRows = await getAllRows(token, ssId, sheet.title, headerRow)
    const currentValues = currentRows.map(row => row.values)
    const changes: Array<RowResult & { type: string }> = []
    const maxLen = Math.max(lastSnapshot.length, currentValues.length)
    for (let i = 0; i < maxLen; i++) {
      const prev = JSON.stringify(lastSnapshot[i] ?? [])
      const curr = JSON.stringify(currentValues[i] ?? [])
      if (prev !== curr) {
        const currentRow = currentRows[i] ?? { rowNumber: i + 1, values: [] }
        changes.push({
          ...currentRow,
          type: i >= lastSnapshot.length ? 'new' : currentValues[i]?.length ? 'updated' : 'cleared_or_deleted',
        })
      }
    }
    await context.store.put('lastSnapshot', JSON.stringify(currentValues))
    return changes
  },
})

export const googleSheets = createPiece({
  displayName: 'Google Sheets',
  description: 'Create, read, and modify spreadsheets with Google Sheets',
  logoUrl: 'https://weavz.io/integrations/google-sheets.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.OAuth2({
    displayName: 'Google Account',
    required: true,
    authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    scope: [
      'https://www.googleapis.com/auth/spreadsheets',
      'https://www.googleapis.com/auth/drive.readonly',
    ],
    prompt: 'consent',
    extra: { access_type: 'offline' },
  }),
  actions: [
    listSpreadsheetsAction,
    getSpreadsheetAction,
    listSheetsAction,
    getSheetAction,
    readRangeAction,
    listRowsAction,
    getRowAction,
    writeRangeAction,
    appendRowAction,
    appendRowsAction,
    updateRowAction,
    findRowsAction,
    clearRangeAction,
    clearRowAction,
    deleteRowAction,
    createSpreadsheetAction,
    customApiCallAction,
  ],
  triggers: [newRowTrigger, rowUpdatedTrigger],
})
