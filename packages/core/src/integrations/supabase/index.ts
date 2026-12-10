import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { resolveFileInput } from '../file-inputs'

type SupabaseConnection = {
  url: string
  apiKey: string
  managementAccessToken?: string
  projectRef?: string
}

type SupabaseAuthValue = SupabaseConnection | { props?: SupabaseConnection }

type ColumnInfo = {
  column_name: string
  data_type?: string
  is_nullable?: string
  column_default?: unknown
  format?: string | null
  description?: string | null
}

type RequestResult = {
  data: unknown
  count?: number
  status: number
  headers: Record<string, string>
  text: string
}

const MANAGEMENT_BASE_URL = 'https://api.supabase.com'

const markdown = `
## Supabase Connection Setup

### 1. Get Your Project URL
- Go to your [Supabase Dashboard](https://supabase.com/dashboard)
- Select your project
- Go to **Settings** -> **API**
- Copy the **Project URL** (format: \`https://your-project-ref.supabase.co\`)

### 2. Get Your API Key
Choose the appropriate key based on your use case:

**For Actions (Database Operations):**
- Use **Service Role Key** (secret) for server-side operations
- Has full access to bypass Row Level Security (RLS)

**For Triggers (Webhooks):**
- Use **Anonymous Key** (public) if your webhooks don't need elevated permissions
- Use **Service Role Key** for elevated permissions

**Security Note:** Keep your Service Role Key secret - it bypasses all RLS policies.

Find your keys in **Settings** -> **API** -> **Project API keys**

### 3. Optional Management API Token
- For organization/project management actions, create a Supabase Personal Access Token from your account settings.
- These actions call the Supabase Management API and require account-level permissions.
`

export const supabaseAuth = PieceAuth.CustomAuth({
  required: true,
  description: markdown,
  props: {
    url: Property.ShortText({
      displayName: 'Project URL',
      description: 'Your Supabase project URL (e.g., https://your-project-ref.supabase.co)',
      required: true,
    }),
    apiKey: PieceAuth.SecretText({
      displayName: 'API Key',
      description: 'Service Role Key (for actions) or Anonymous Key (for basic triggers)',
      required: true,
    }),
    managementAccessToken: PieceAuth.SecretText({
      displayName: 'Management API Access Token',
      description: 'Optional Supabase Personal Access Token for organization and project management actions',
      required: false,
    }),
    projectRef: Property.ShortText({
      displayName: 'Project Ref',
      description: 'Optional project ref for Management API actions. Inferred from *.supabase.co URLs when omitted.',
      required: false,
    }),
  },
  validate: async ({ auth }) => {
    try {
      const { url, apiKey } = auth as SupabaseConnection
      const parsedUrl = new URL(url)
      if (!parsedUrl.hostname.endsWith('.supabase.co')) {
        return {
          valid: false,
          error: 'URL must be a valid Supabase project URL (e.g., https://your-project-ref.supabase.co)',
        }
      }
      if (parsedUrl.protocol !== 'https:') {
        return { valid: false, error: 'URL must use HTTPS protocol' }
      }
      if (!apiKey.startsWith('eyJ') && !apiKey.startsWith('sbp_')) {
        return {
          valid: false,
          error: 'Invalid API key format. Use either the Service Role Key or Anonymous Key from your Supabase project settings',
        }
      }
      const response = await fetch(`${baseUrl({ url, apiKey })}/rest/v1/`, {
        method: 'GET',
        headers: authHeaders({ url, apiKey }, { Accept: 'application/json' }),
      })
      if ((response.status >= 200 && response.status < 300) || response.status === 401 || response.status === 403) {
        return { valid: true }
      }
      return {
        valid: false,
        error: `HTTP ${response.status}: ${await response.text()}. Please verify your URL and API key.`,
      }
    } catch (error) {
      return {
        valid: false,
        error: `Failed to connect to Supabase: ${error instanceof Error ? error.message : 'Unknown error'}. Please check your URL and API key.`,
      }
    }
  },
})

function getAuth(auth: unknown): SupabaseConnection {
  const value = auth && typeof auth === 'object' && 'props' in auth
    ? (auth as { props?: SupabaseConnection }).props
    : auth as SupabaseConnection | undefined
  if (!value?.url || !value.apiKey) throw new Error('Supabase URL and API key are required.')
  return value
}

function baseUrl(auth: SupabaseConnection): string {
  return auth.url.replace(/\/+$/, '')
}

function inferredProjectRef(auth: SupabaseConnection): string {
  if (auth.projectRef) return auth.projectRef
  const hostname = new URL(baseUrl(auth)).hostname
  if (hostname.endsWith('.supabase.co')) return hostname.split('.')[0]
  throw new Error('Project ref is required for this Supabase action.')
}

function managementToken(auth: SupabaseConnection): string {
  if (!auth.managementAccessToken) throw new Error('Supabase Management API access token is required for this action.')
  return auth.managementAccessToken
}

function authHeaders(auth: SupabaseConnection, extra?: Record<string, string>): Record<string, string> {
  return {
    ...extra,
    apikey: auth.apiKey,
    Authorization: `Bearer ${auth.apiKey}`,
  }
}

function appendQuery(path: string, queryParams?: Record<string, unknown>): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(queryParams ?? {})) {
    if (value === undefined || value === null || value === '') continue
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item !== undefined && item !== null && item !== '') params.append(key, String(item))
      }
    } else {
      params.set(key, String(value))
    }
  }
  const query = params.toString()
  if (!query) return path
  return `${path}${path.includes('?') ? '&' : '?'}${query}`
}

function encodePath(path: string): string {
  return path.split('/').filter(part => part.length > 0).map(encodeURIComponent).join('/')
}

function tableUrl(auth: SupabaseConnection, tableName: string, params?: URLSearchParams): string {
  if (!tableName || tableName.includes('/')) throw new Error('A valid Supabase table name is required.')
  const query = params?.toString()
  return `${baseUrl(auth)}/rest/v1/${encodeURIComponent(tableName)}${query ? `?${query}` : ''}`
}

function addPrefer(base: string[], enabled: boolean, value: string) {
  if (enabled) base.push(value)
}

function parseJsonValue(value: unknown, fallback: unknown): unknown {
  if (value === undefined || value === null || value === '') return fallback
  if (typeof value !== 'string') return value
  const trimmed = value.trim()
  if (!trimmed) return fallback
  try {
    return JSON.parse(trimmed)
  } catch {
    return value
  }
}

function parseResponseCount(response: Response): number | undefined {
  const range = response.headers.get('content-range')
  const match = range?.match(/\/(\d+|\*)$/)
  if (!match || match[1] === '*') return undefined
  return Number.parseInt(match[1], 10)
}

async function request(auth: SupabaseConnection, url: string, init: RequestInit): Promise<RequestResult> {
  const response = await fetch(url, {
    ...init,
    headers: authHeaders(auth, init.headers as Record<string, string> | undefined),
  })
  const text = await response.text()
  const contentType = response.headers.get('content-type') ?? ''
  let data: unknown = null
  if (text) {
    if (contentType.includes('application/json')) {
      try {
        data = JSON.parse(text)
      } catch {
        data = text
      }
    } else {
      data = text
    }
  }
  if (!response.ok) {
    throw new Error(formatSupabaseError(response.status, data, text))
  }
  return {
    data,
    count: parseResponseCount(response),
    status: response.status,
    headers: Object.fromEntries(response.headers.entries()),
    text,
  }
}

async function managementRequest(auth: SupabaseConnection, path: string, init: RequestInit = {}, queryParams?: Record<string, unknown>): Promise<RequestResult> {
  const response = await fetch(`${MANAGEMENT_BASE_URL}${appendQuery(path, queryParams)}`, {
    ...init,
    headers: {
      Accept: 'application/json',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers as Record<string, string> | undefined),
      Authorization: `Bearer ${managementToken(auth)}`,
    },
  })
  const text = await response.text()
  let data: unknown = null
  if (text) {
    try {
      data = JSON.parse(text)
    } catch {
      data = text
    }
  }
  if (!response.ok) throw new Error(`Supabase Management API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  return {
    data,
    status: response.status,
    headers: Object.fromEntries(response.headers.entries()),
    text,
  }
}

function formatSupabaseError(status: number, data: unknown, text: string): string {
  const error = data && typeof data === 'object' ? data as { code?: string; message?: string } : {}
  let message = error.message || text || 'Unknown error occurred'
  if (error.code === '23505') message = `Duplicate value: ${message}`
  if (error.code === '23503') message = `Foreign key constraint violation: ${message}`
  if (error.code === '23502') message = `Required field missing: ${message}`
  if (error.code === '42703') message = `Column does not exist: ${message}`
  if (error.code === '42P01') message = `Table does not exist: ${message}`
  return `Supabase API error (${status}): ${message}`
}

async function openApiSpec(auth: SupabaseConnection): Promise<Record<string, any>> {
  const response = await request(auth, `${baseUrl(auth)}/rest/v1/`, {
    method: 'GET',
    headers: { Accept: 'application/openapi+json' },
  })
  return response.data as Record<string, any>
}

async function rpc<T>(auth: SupabaseConnection, name: string, body: Record<string, unknown>): Promise<T> {
  const response = await request(auth, `${baseUrl(auth)}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body),
  })
  return response.data as T
}

function definitions(spec: Record<string, any>): Record<string, any> {
  return spec.definitions ?? spec.components?.schemas ?? {}
}

async function listTableNames(auth: SupabaseConnection): Promise<string[]> {
  try {
    const tables = await rpc<Array<string | { table_name?: string; name?: string }>>(auth, 'get_public_tables', {})
    if (Array.isArray(tables) && tables.length > 0) {
      return tables
        .map(table => typeof table === 'string' ? table : table.table_name ?? table.name)
        .filter((name): name is string => Boolean(name))
        .sort()
    }
  } catch {
    // Fall back to PostgREST OpenAPI discovery below.
  }

  const spec = await openApiSpec(auth)
  const paths = spec.paths ?? {}
  const fromPaths = Object.keys(paths)
    .filter(path => path.startsWith('/') && !path.includes('{') && path !== '/rpc')
    .map(path => path.slice(1))
    .filter(name => name && !name.includes('/'))
  if (fromPaths.length > 0) return fromPaths.sort()
  return Object.keys(definitions(spec)).sort()
}

async function listColumns(auth: SupabaseConnection, tableName: string): Promise<ColumnInfo[]> {
  try {
    const columns = await rpc<ColumnInfo[]>(auth, 'get_table_columns', { p_table_name: tableName })
    if (Array.isArray(columns) && columns.length > 0) return columns
  } catch {
    // Fall back to OpenAPI below.
  }

  const spec = await openApiSpec(auth)
  const tableDefinition = definitions(spec)[tableName]
  if (!tableDefinition?.properties) return []
  const required = new Set<string>(tableDefinition.required ?? [])
  return Object.entries(tableDefinition.properties).map(([columnName, rawDefinition]) => {
    const columnDef = rawDefinition as { type?: string; format?: string; default?: unknown; description?: string }
    let dataType = columnDef.type || 'text'
    if (columnDef.type === 'array') dataType = 'array'
    if (columnDef.format === 'date-time' || columnDef.format === 'timestamp') dataType = 'timestamp'
    if (columnDef.format === 'date') dataType = 'date'
    if (columnDef.format === 'uuid') dataType = 'uuid'
    if (columnDef.format === 'bigint') dataType = 'bigint'
    return {
      column_name: columnName,
      data_type: dataType,
      format: columnDef.format,
      description: columnDef.description,
      is_nullable: required.has(columnName) ? 'NO' : 'YES',
      column_default: columnDef.default ?? null,
    }
  })
}

function sortedColumnOptions(columns: ColumnInfo[]) {
  return columns
    .map(column => ({
      label: `${column.column_name} (${column.data_type ?? 'unknown'})`,
      value: column.column_name,
    }))
    .sort((a, b) => {
      if (a.value === 'id') return -1
      if (b.value === 'id') return 1
      if (a.value.includes('_id') && !b.value.includes('_id')) return -1
      if (b.value.includes('_id') && !a.value.includes('_id')) return 1
      if (a.value === 'email') return -1
      if (b.value === 'email') return 1
      return a.value.localeCompare(b.value)
    })
}

const tableNameProp = Property.Dropdown({
  auth: supabaseAuth,
  displayName: 'Table Name',
  description: 'Select a table from your database',
  required: true,
  refreshers: [],
  options: async ({ auth }) => {
    if (!auth) return { disabled: true, options: [], placeholder: 'Please connect your Supabase account first.' }
    try {
      const tables = await listTableNames(getAuth(auth))
      if (tables.length === 0) return { disabled: true, options: [], placeholder: 'No tables found in your database.' }
      return { disabled: false, options: tables.map(name => ({ label: name, value: name })) }
    } catch {
      return { disabled: true, options: [], placeholder: 'Error loading tables. Please check your connection and permissions.' }
    }
  },
})

const filterColumnProp = Property.Dropdown({
  auth: supabaseAuth,
  displayName: 'Filter Column',
  description: 'Select the column to filter on',
  required: true,
  refreshers: ['table_name'],
  options: async ({ auth, table_name }) => {
    if (!auth || !table_name) return { disabled: true, options: [], placeholder: 'Please select a table first' }
    try {
      return { disabled: false, options: sortedColumnOptions(await listColumns(getAuth(auth), String(table_name))) }
    } catch {
      return { disabled: true, options: [], placeholder: 'Error loading columns' }
    }
  },
})

function dynamicRowProps(mode: 'insert' | 'update' | 'upsert') {
  return Property.DynamicProperties({
    auth: supabaseAuth,
    displayName: mode === 'update' ? 'Update Data' : 'Row Data',
    description: mode === 'upsert'
      ? 'Enter data for the row (conflict detection handled separately)'
      : mode === 'update'
        ? 'Select which columns to update (auto-generated fields excluded)'
        : 'Enter the data for each column',
    required: true,
    refreshers: mode === 'upsert' ? ['table_name', 'on_conflict'] : ['table_name'],
    props: async ({ auth, table_name, on_conflict }) => {
      const properties: Record<string, any> = {}
      if (!auth || !table_name) return properties
      try {
        const columns = await listColumns(getAuth(auth), String(table_name))
        for (const column of columns) {
          if (!column.data_type) continue
          if (mode === 'update' && isAutoColumn(column)) continue
          if (mode === 'upsert' && column.column_name === on_conflict) continue
          properties[column.column_name] = propForColumn(column, mode)
        }
        if (mode === 'upsert' && on_conflict) {
          properties._info = Property.MarkDown({
            value: `Note: The "${on_conflict}" field is used for conflict detection and should not be included in the row data unless you want to update it.`,
          })
        }
        return properties
      } catch {
        return {
          error: Property.MarkDown({ value: `Error loading columns for table "${table_name}". Please check your connection and permissions.` }),
        }
      }
    },
  })
}

function isAutoColumn(column: ColumnInfo): boolean {
  return column.column_name === 'id'
    || column.column_name.includes('created_at')
    || column.column_name.includes('updated_at')
    || (column.data_type === 'uuid' && column.column_name.endsWith('_id'))
}

function propForColumn(column: ColumnInfo, mode: 'insert' | 'update' | 'upsert') {
  const dataType = String(column.data_type ?? 'text').toLowerCase()
  const required = false
  const description = `Type: ${column.data_type ?? 'text'}${mode === 'update' ? ' - Update this field' : ''}`
  if (['integer', 'bigint', 'smallint', 'numeric', 'decimal', 'real', 'double precision', 'number'].includes(dataType)) {
    return Property.Number({ displayName: column.column_name, description, required })
  }
  if (dataType === 'boolean') {
    return Property.Checkbox({ displayName: column.column_name, description, required })
  }
  if (['date', 'timestamp', 'timestamp with time zone', 'timestamp without time zone'].includes(dataType)) {
    if (mode === 'insert' && (column.column_name.includes('created_at') || column.column_name.includes('updated_at'))) {
      return Property.ShortText({ displayName: `${column.column_name} (auto-generated)`, description: `${description} - Leave empty for auto-generation`, required })
    }
    return Property.DateTime({ displayName: column.column_name, description, required })
  }
  if (['json', 'jsonb', 'object'].includes(dataType)) {
    return Property.Json({ displayName: column.column_name, description, required })
  }
  if (['array', '_text', 'text[]'].includes(dataType)) {
    return Property.Array({ displayName: column.column_name, description: `${description} - Enter each item separately`, required })
  }
  if (mode === 'insert' && (dataType === 'uuid' || column.column_name.toLowerCase().includes('id'))) {
    return Property.ShortText({ displayName: `${column.column_name} (auto-generated)`, description: `${description} - Leave empty for auto-generation`, required })
  }
  if (column.column_name.toLowerCase().includes('email')) {
    return Property.ShortText({ displayName: column.column_name, description: `${description} - Enter email address`, required })
  }
  return mode === 'upsert'
    ? Property.LongText({ displayName: column.column_name, description, required })
    : Property.LongText({ displayName: column.column_name, description, required })
}

function cleanObject(value: unknown): Record<string, unknown> {
  const parsed = parseJsonValue(value, {})
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
  const result: Record<string, unknown> = {}
  for (const [key, entry] of Object.entries(parsed as Record<string, unknown>)) {
    if (key.startsWith('_')) continue
    if (entry === undefined || entry === null || entry === '') continue
    result[key] = entry
  }
  return result
}

function filterParams(props: Record<string, any>): URLSearchParams {
  const params = new URLSearchParams()
  const column = String(props.filter_column ?? '')
  const type = String(props.filter_type ?? 'eq')
  if (!column) throw new Error('Filter column is required.')
  if (type === 'eq') params.set(column, filterExpression('eq', props.filter_value))
  else if (type === 'neq') params.set(column, filterExpression('neq', props.filter_value))
  else if (type === 'in') params.set(column, filterExpression('in', props.filter_values))
  else if (type === 'gt') params.set(column, filterExpression('gt', props.filter_value))
  else if (type === 'gte') params.set(column, filterExpression('gte', props.filter_value))
  else if (type === 'lt') params.set(column, filterExpression('lt', props.filter_value))
  else if (type === 'lte') params.set(column, filterExpression('lte', props.filter_value))
  else if (type === 'is_null') params.set(column, 'is.null')
  else if (type === 'is_not_null') params.set(column, 'not.is.null')
  else if (type === 'like') params.set(column, filterExpression('like', props.filter_value))
  else if (type === 'ilike') params.set(column, filterExpression('ilike', props.filter_value))
  else throw new Error(`Unsupported filter type: ${type}`)
  return params
}

function filterExpression(operator: string, rawValue: unknown): string {
  if (operator === 'in') {
    const values = Array.isArray(rawValue) ? rawValue : String(rawValue ?? '').split(',').map(value => value.trim()).filter(Boolean)
    if (values.length === 0) throw new Error('Filter values are required for "in" filter type')
    return `in.(${values.map(value => String(value)).join(',')})`
  }
  if (rawValue === undefined || rawValue === null || rawValue === '') {
    throw new Error(`Filter value is required for ${operator}`)
  }
  return `${operator}.${String(rawValue)}`
}

function applySearchFilters(params: URLSearchParams, filters: unknown) {
  if (!Array.isArray(filters)) return
  for (const rawFilter of filters) {
    const filter = rawFilter as { field?: string; operator?: string; value?: unknown }
    if (!filter.field || !filter.operator) throw new Error('Filter must have both field and operator specified')
    if (!/^[a-zA-Z0-9_.\->"]+$/.test(filter.field)) {
      throw new Error(`Invalid field name: ${filter.field}. Only alphanumeric characters, underscores, dots, and arrows are allowed.`)
    }
    const operator = filter.operator
    if (operator === 'contains') params.set(filter.field, `cs.${formatStructuredFilterValue(filter.value)}`)
    else if (operator === 'containedBy') params.set(filter.field, `cd.${formatStructuredFilterValue(filter.value)}`)
    else if (operator === 'is') params.set(filter.field, `is.${String(filter.value)}`)
    else params.set(filter.field, filterExpression(operator, filter.value))
  }
}

function formatStructuredFilterValue(value: unknown): string {
  const parsed = parseJsonValue(value, value)
  return typeof parsed === 'string' ? parsed : JSON.stringify(parsed)
}

function countFrom(result: RequestResult): number | undefined {
  return result.count
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return btoa(binary)
}

async function fileData(file: unknown): Promise<{ bytes: Uint8Array; mimeType: string }> {
  const resolved = await resolveFileInput(file)
  return { bytes: resolved.bytes, mimeType: resolved.mimeType }
}

const createRow = createAction({
  name: 'create_row',
  displayName: 'Create Row',
  description: 'Create a new row in a table',
  auth: supabaseAuth,
  props: {
    table_name: tableNameProp,
    row_data: dynamicRowProps('insert'),
    return_row: Property.Checkbox({
      displayName: 'Return Created Row',
      description: 'Whether to return the created row',
      required: false,
      defaultValue: true,
    }),
  },
  async run({ auth, propsValue }) {
    const connection = getAuth(auth)
    const prefer = ['missing=default']
    addPrefer(prefer, Boolean(propsValue.return_row), 'return=representation')
    const result = await request(connection, tableUrl(connection, String(propsValue.table_name)), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', Prefer: prefer.join(',') },
      body: JSON.stringify(cleanObject(propsValue.row_data)),
    })
    return propsValue.return_row ? result.data : null
  },
})

const updateRow = createAction({
  name: 'update_row',
  displayName: 'Update Row',
  description: 'Update rows in a table based on filter criteria',
  auth: supabaseAuth,
  props: {
    table_name: tableNameProp,
    filter_type: Property.StaticDropdown({
      displayName: 'Filter Type',
      description: 'How to identify rows to update',
      required: true,
      defaultValue: 'eq',
      options: { options: [
        { label: 'Column equals value', value: 'eq' },
        { label: 'Column is in list of values', value: 'in' },
        { label: 'Column is greater than value', value: 'gt' },
      ] },
    }),
    filter_column: filterColumnProp,
    filter_value: Property.ShortText({ displayName: 'Filter Value', description: 'The value to match against (not used for "in list" filter)', required: false }),
    filter_values: Property.Array({ displayName: 'Filter Values', description: 'List of values for "in list" filter type', required: false }),
    update_data: dynamicRowProps('update'),
    count_updated: Property.Checkbox({ displayName: 'Count Updated Rows', description: 'Whether to count the number of updated rows', required: false, defaultValue: false }),
    return_updated: Property.Checkbox({ displayName: 'Return Updated Rows', description: 'Whether to return the updated rows data', required: false, defaultValue: false }),
  },
  async run({ auth, propsValue }) {
    const connection = getAuth(auth)
    const params = filterParams(propsValue)
    const prefer: string[] = []
    addPrefer(prefer, Boolean(propsValue.count_updated), 'count=exact')
    addPrefer(prefer, Boolean(propsValue.return_updated), 'return=representation')
    const result = await request(connection, tableUrl(connection, String(propsValue.table_name), params), {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...(prefer.length ? { Prefer: prefer.join(',') } : {}) },
      body: JSON.stringify(cleanObject(propsValue.update_data)),
    })
    return {
      success: true,
      updated_rows: propsValue.return_updated ? result.data : undefined,
      ...(propsValue.count_updated ? { updated_count: countFrom(result) } : {}),
    }
  },
})

const upsertRow = createAction({
  name: 'upsert_row',
  displayName: 'Upsert Row',
  description: 'Insert or update a row in a table',
  auth: supabaseAuth,
  props: {
    table_name: tableNameProp,
    on_conflict: Property.Dropdown({
      auth: supabaseAuth,
      displayName: 'Conflict Column',
      description: 'Select the unique column to determine duplicates (required for upsert to work)',
      required: true,
      refreshers: ['table_name'],
      options: async ({ auth, table_name }) => {
        if (!auth || !table_name) return { disabled: true, options: [], placeholder: 'Please select a table first' }
        try {
          return { disabled: false, options: sortedColumnOptions(await listColumns(getAuth(auth), String(table_name))) }
        } catch {
          return { disabled: true, options: [], placeholder: 'Error loading columns' }
        }
      },
    }),
    row_data: dynamicRowProps('upsert'),
    count_upserted: Property.Checkbox({ displayName: 'Count Upserted Rows', description: 'Whether to count the number of upserted rows', required: false, defaultValue: false }),
    return_upserted: Property.Checkbox({ displayName: 'Return Upserted Rows', description: 'Whether to return the upserted rows data', required: false, defaultValue: false }),
  },
  async run({ auth, propsValue }) {
    const connection = getAuth(auth)
    const params = new URLSearchParams()
    params.set('on_conflict', String(propsValue.on_conflict))
    const prefer = ['resolution=merge-duplicates', 'missing=default']
    addPrefer(prefer, Boolean(propsValue.count_upserted), 'count=exact')
    addPrefer(prefer, Boolean(propsValue.return_upserted), 'return=representation')
    const result = await request(connection, tableUrl(connection, String(propsValue.table_name), params), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', Prefer: prefer.join(',') },
      body: JSON.stringify(cleanObject(propsValue.row_data)),
    })
    return {
      success: true,
      upserted_rows: propsValue.return_upserted ? result.data : undefined,
      ...(propsValue.count_upserted ? { upserted_count: countFrom(result) } : {}),
    }
  },
})

const deleteRows = createAction({
  name: 'delete_rows',
  displayName: 'Delete Rows',
  description: 'Remove rows matching filter criteria from a table',
  auth: supabaseAuth,
  props: {
    table_name: tableNameProp,
    filter_type: Property.StaticDropdown({
      displayName: 'Filter Type',
      description: 'How to filter rows for deletion',
      required: true,
      defaultValue: 'in',
      options: { options: [
        { label: 'Column equals value', value: 'eq' },
        { label: 'Column not equals value', value: 'neq' },
        { label: 'Column is in list', value: 'in' },
        { label: 'Column is greater than', value: 'gt' },
        { label: 'Column is greater than or equal', value: 'gte' },
        { label: 'Column is less than', value: 'lt' },
        { label: 'Column is less than or equal', value: 'lte' },
        { label: 'Column is null', value: 'is_null' },
        { label: 'Column is not null', value: 'is_not_null' },
        { label: 'Column matches pattern (LIKE)', value: 'like' },
        { label: 'Column matches pattern (case-insensitive)', value: 'ilike' },
      ] },
    }),
    filter_column: filterColumnProp,
    filter_value: Property.ShortText({ displayName: 'Filter Value', description: 'The value to match against (not used for null checks)', required: false }),
    filter_values: Property.Array({ displayName: 'Filter Values', description: 'List of values for "in" filter type', required: false }),
    count_deleted: Property.Checkbox({ displayName: 'Count Deleted Rows', description: 'Whether to count the number of deleted rows', required: false, defaultValue: false }),
    return_deleted: Property.Checkbox({ displayName: 'Return Deleted Rows', description: 'Whether to return the deleted rows data', required: false, defaultValue: false }),
  },
  async run({ auth, propsValue }) {
    const connection = getAuth(auth)
    const params = filterParams(propsValue)
    const prefer: string[] = []
    addPrefer(prefer, Boolean(propsValue.count_deleted), 'count=exact')
    addPrefer(prefer, Boolean(propsValue.return_deleted), 'return=representation')
    const result = await request(connection, tableUrl(connection, String(propsValue.table_name), params), {
      method: 'DELETE',
      headers: { Accept: 'application/json', ...(prefer.length ? { Prefer: prefer.join(',') } : {}) },
    })
    return {
      success: true,
      deleted_rows: propsValue.return_deleted ? result.data : undefined,
      ...(propsValue.count_deleted ? { deleted_count: countFrom(result) } : {}),
    }
  },
})

const searchRows = createAction({
  name: 'search_rows',
  displayName: 'Search Rows',
  description: 'Search for rows in a table with filters and pagination',
  auth: supabaseAuth,
  props: {
    table_name: tableNameProp,
    columns: Property.ShortText({ displayName: 'Columns', description: 'Columns to return (comma-separated). Leave empty to return all columns.', required: false }),
    filters: Property.Array({
      displayName: 'Filters',
      description: 'List of filters to apply',
      required: false,
      properties: {
        field: Property.ShortText({ displayName: 'Field', description: 'Field name to filter on (use -> for JSON fields, e.g. address->postcode)', required: true }),
        operator: Property.StaticDropdown({
          displayName: 'Operator',
          description: 'Comparison operator',
          required: true,
          options: { options: [
            { label: 'Equals', value: 'eq' },
            { label: 'Not Equals', value: 'neq' },
            { label: 'Greater Than', value: 'gt' },
            { label: 'Greater Than or Equal', value: 'gte' },
            { label: 'Less Than', value: 'lt' },
            { label: 'Less Than or Equal', value: 'lte' },
            { label: 'Like', value: 'like' },
            { label: 'ILike (Case Insensitive)', value: 'ilike' },
            { label: 'Is', value: 'is' },
            { label: 'In', value: 'in' },
            { label: 'Contains', value: 'contains' },
            { label: 'Contained By', value: 'containedBy' },
          ] },
        }),
        value: Property.ShortText({ displayName: 'Value', description: 'Value to compare against', required: true }),
      },
    }),
    page: Property.Number({ displayName: 'Page', description: 'Page number for pagination (starts from 1)', required: false, defaultValue: 1 }),
    pageSize: Property.Number({ displayName: 'Page Size', description: 'Number of records per page (max 1000)', required: false, defaultValue: 20 }),
    countOption: Property.StaticDropdown({
      displayName: 'Count Algorithm',
      description: 'Algorithm to use for counting rows',
      required: false,
      options: { options: [
        { label: 'Exact', value: 'exact' },
        { label: 'Planned', value: 'planned' },
        { label: 'Estimated', value: 'estimated' },
      ] },
    }),
  },
  async run({ auth, propsValue }) {
    const connection = getAuth(auth)
    const currentPage = Math.max(1, Number(propsValue.page || 1))
    const currentPageSize = Math.min(1000, Math.max(1, Number(propsValue.pageSize || 20)))
    const columns = propsValue.columns ? String(propsValue.columns) : '*'
    if (propsValue.columns && !/^[a-zA-Z0-9_,.\s\->"*]+$/.test(String(propsValue.columns))) {
      throw new Error('Invalid column specification. Only alphanumeric characters, underscores, commas, dots, arrows, quotes, and asterisks are allowed.')
    }
    const from = (currentPage - 1) * currentPageSize
    const to = from + currentPageSize - 1
    const params = new URLSearchParams()
    params.set('select', columns)
    applySearchFilters(params, propsValue.filters)
    params.set('limit', String(currentPageSize))
    params.set('offset', String(from))
    const prefer = propsValue.countOption ? `count=${propsValue.countOption}` : undefined
    const result = await request(connection, tableUrl(connection, String(propsValue.table_name), params), {
      method: 'GET',
      headers: { Accept: 'application/json', ...(prefer ? { Prefer: prefer } : {}) },
    })
    const rows = Array.isArray(result.data) ? result.data : []
    const count = result.count ?? rows.length
    return {
      data: rows,
      count,
      page: currentPage,
      pageSize: currentPageSize,
      total_pages: count ? Math.ceil(count / currentPageSize) : 0,
      range: { from, to, returned: rows.length },
    }
  },
})

const listTables = createAction({
  name: 'list_tables',
  displayName: 'List Tables',
  description: 'Returns a list of all public tables and views in the database',
  auth: supabaseAuth,
  props: {},
  async run({ auth }) {
    const tables = await listTableNames(getAuth(auth))
    return tables.map(name => ({ name }))
  },
})

const getTableSchema = createAction({
  name: 'get_table_schema',
  displayName: 'Get Table Schema',
  description: 'Returns the column definitions for a specific table',
  auth: supabaseAuth,
  props: {
    table_name: tableNameProp,
  },
  async run({ auth, propsValue }) {
    return (await listColumns(getAuth(auth), String(propsValue.table_name))).map(column => ({
      column_name: column.column_name,
      data_type: column.data_type ?? 'unknown',
      format: column.format ?? null,
      description: column.description ?? null,
    }))
  },
})

const uploadFile = createAction({
  auth: supabaseAuth,
  name: 'upload-file',
  displayName: 'Upload File',
  description: 'Upload a file to Supabase Storage',
  props: {
    filePath: Property.ShortText({ displayName: 'File path', required: true }),
    bucket: Property.ShortText({ displayName: 'Bucket', required: true }),
    file: Property.File({ displayName: 'Base64 or URL', required: true }),
  },
  async run({ auth, propsValue }) {
    const connection = getAuth(auth)
    const { bytes, mimeType } = await fileData(propsValue.file)
    const path = String(propsValue.filePath ?? '').replace(/^\/+/, '')
    const bucket = String(propsValue.bucket ?? '')
    if (!bucket || !path) throw new Error('Bucket and file path are required.')
    await request(connection, `${baseUrl(connection)}/storage/v1/object/${encodeURIComponent(bucket)}/${path.split('/').map(encodeURIComponent).join('/')}`, {
      method: 'POST',
      headers: {
        'Content-Type': mimeType,
        'cache-control': 'max-age=3600',
        'x-upsert': 'false',
      },
      body: new Blob([bytes], { type: mimeType }),
    })
    return {
      publicUrl: `${baseUrl(connection)}/storage/v1/object/public/${encodeURIComponent(bucket)}/${path.split('/').map(encodeURIComponent).join('/')}`,
    }
  },
})

const listStorageBuckets = createAction({
  auth: supabaseAuth,
  name: 'list_storage_buckets',
  displayName: 'List Storage Buckets',
  description: 'List Supabase Storage buckets in the connected project',
  props: {},
  async run({ auth }) {
    const connection = getAuth(auth)
    return (await request(connection, `${baseUrl(connection)}/storage/v1/bucket`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    })).data
  },
})

const getStorageBucket = createAction({
  auth: supabaseAuth,
  name: 'get_storage_bucket',
  displayName: 'Get Storage Bucket',
  description: 'Get details for a Supabase Storage bucket',
  props: {
    bucket: Property.ShortText({ displayName: 'Bucket', required: true }),
  },
  async run({ auth, propsValue }) {
    const connection = getAuth(auth)
    return (await request(connection, `${baseUrl(connection)}/storage/v1/bucket/${encodeURIComponent(String(propsValue.bucket))}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    })).data
  },
})

const createStorageBucket = createAction({
  auth: supabaseAuth,
  name: 'create_storage_bucket',
  displayName: 'Create Storage Bucket',
  description: 'Create a Supabase Storage bucket with optional public access and upload restrictions',
  props: {
    name: Property.ShortText({ displayName: 'Bucket Name', required: true }),
    public: Property.Checkbox({ displayName: 'Public', required: false, defaultValue: false }),
    file_size_limit: Property.Number({ displayName: 'File Size Limit', description: 'Maximum object size in bytes', required: false }),
    allowed_mime_types: Property.Array({ displayName: 'Allowed MIME Types', description: 'Examples: image/png, image/jpeg', required: false }),
  },
  async run({ auth, propsValue }) {
    const connection = getAuth(auth)
    return (await request(connection, `${baseUrl(connection)}/storage/v1/bucket`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(cleanObject({
        name: propsValue.name,
        public: Boolean(propsValue.public),
        file_size_limit: propsValue.file_size_limit,
        allowed_mime_types: propsValue.allowed_mime_types,
      })),
    })).data
  },
})

const updateStorageBucket = createAction({
  auth: supabaseAuth,
  name: 'update_storage_bucket',
  displayName: 'Update Storage Bucket',
  description: 'Update Supabase Storage bucket access and upload restrictions',
  props: {
    bucket: Property.ShortText({ displayName: 'Bucket', required: true }),
    public: Property.Checkbox({ displayName: 'Public', required: false }),
    file_size_limit: Property.Number({ displayName: 'File Size Limit', description: 'Maximum object size in bytes', required: false }),
    allowed_mime_types: Property.Array({ displayName: 'Allowed MIME Types', required: false }),
  },
  async run({ auth, propsValue }) {
    const connection = getAuth(auth)
    return (await request(connection, `${baseUrl(connection)}/storage/v1/bucket/${encodeURIComponent(String(propsValue.bucket))}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(cleanObject({
        public: propsValue.public,
        file_size_limit: propsValue.file_size_limit,
        allowed_mime_types: propsValue.allowed_mime_types,
      })),
    })).data
  },
})

const deleteStorageBucket = createAction({
  auth: supabaseAuth,
  name: 'delete_storage_bucket',
  displayName: 'Delete Storage Bucket',
  description: 'Delete an empty Supabase Storage bucket',
  props: {
    bucket: Property.ShortText({ displayName: 'Bucket', required: true }),
  },
  async run({ auth, propsValue }) {
    const connection = getAuth(auth)
    return (await request(connection, `${baseUrl(connection)}/storage/v1/bucket/${encodeURIComponent(String(propsValue.bucket))}`, {
      method: 'DELETE',
      headers: { Accept: 'application/json' },
    })).data
  },
})

const emptyStorageBucket = createAction({
  auth: supabaseAuth,
  name: 'empty_storage_bucket',
  displayName: 'Empty Storage Bucket',
  description: 'Delete all files in a Supabase Storage bucket',
  props: {
    bucket: Property.ShortText({ displayName: 'Bucket', required: true }),
  },
  async run({ auth, propsValue }) {
    const connection = getAuth(auth)
    return (await request(connection, `${baseUrl(connection)}/storage/v1/bucket/${encodeURIComponent(String(propsValue.bucket))}/empty`, {
      method: 'POST',
      headers: { Accept: 'application/json' },
    })).data
  },
})

const listStorageFiles = createAction({
  auth: supabaseAuth,
  name: 'list_storage_files',
  displayName: 'List Storage Files',
  description: 'List or search files in a Supabase Storage bucket folder',
  props: {
    bucket: Property.ShortText({ displayName: 'Bucket', required: true }),
    prefix: Property.ShortText({ displayName: 'Folder Prefix', description: 'Folder path to list, such as public/', required: false }),
    search: Property.ShortText({ displayName: 'Search', description: 'Optional file-name search term', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
    sort_column: Property.StaticDropdown({
      displayName: 'Sort Column',
      required: false,
      defaultValue: 'name',
      options: { options: [
        { label: 'Name', value: 'name' },
        { label: 'Created At', value: 'created_at' },
        { label: 'Updated At', value: 'updated_at' },
      ] },
    }),
    sort_order: Property.StaticDropdown({
      displayName: 'Sort Order',
      required: false,
      defaultValue: 'asc',
      options: { options: [{ label: 'Ascending', value: 'asc' }, { label: 'Descending', value: 'desc' }] },
    }),
  },
  async run({ auth, propsValue }) {
    const connection = getAuth(auth)
    return (await request(connection, `${baseUrl(connection)}/storage/v1/object/list/${encodeURIComponent(String(propsValue.bucket))}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(cleanObject({
        prefix: propsValue.prefix,
        search: propsValue.search,
        limit: propsValue.limit ?? 100,
        offset: propsValue.offset ?? 0,
        sortBy: {
          column: propsValue.sort_column ?? 'name',
          order: propsValue.sort_order ?? 'asc',
        },
      })),
    })).data
  },
})

const deleteStorageFiles = createAction({
  auth: supabaseAuth,
  name: 'delete_storage_files',
  displayName: 'Delete Storage Files',
  description: 'Delete one or more files from a Supabase Storage bucket',
  props: {
    bucket: Property.ShortText({ displayName: 'Bucket', required: true }),
    prefixes: Property.Array({ displayName: 'File Paths', description: 'Paths relative to the bucket', required: true }),
  },
  async run({ auth, propsValue }) {
    const connection = getAuth(auth)
    return (await request(connection, `${baseUrl(connection)}/storage/v1/object/${encodeURIComponent(String(propsValue.bucket))}`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ prefixes: propsValue.prefixes }),
    })).data
  },
})

const createSignedUrl = createAction({
  auth: supabaseAuth,
  name: 'create_signed_url',
  displayName: 'Create Signed URL',
  description: 'Create a temporary signed URL for a private Storage object',
  props: {
    bucket: Property.ShortText({ displayName: 'Bucket', required: true }),
    path: Property.ShortText({ displayName: 'File Path', description: 'Path relative to the bucket', required: true }),
    expiresIn: Property.Number({ displayName: 'Expires In Seconds', required: true, defaultValue: 3600 }),
  },
  async run({ auth, propsValue }) {
    const connection = getAuth(auth)
    return (await request(connection, `${baseUrl(connection)}/storage/v1/object/sign/${encodeURIComponent(String(propsValue.bucket))}/${encodePath(String(propsValue.path))}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ expiresIn: Number(propsValue.expiresIn) }),
    })).data
  },
})

const createSignedUploadUrl = createAction({
  auth: supabaseAuth,
  name: 'create_signed_upload_url',
  displayName: 'Create Signed Upload URL',
  description: 'Create a temporary signed URL for uploading to a Storage object path',
  props: {
    bucket: Property.ShortText({ displayName: 'Bucket', required: true }),
    path: Property.ShortText({ displayName: 'File Path', description: 'Path relative to the bucket', required: true }),
    expiresIn: Property.Number({ displayName: 'Expires In Seconds', required: false, defaultValue: 600 }),
  },
  async run({ auth, propsValue }) {
    const connection = getAuth(auth)
    return (await request(connection, `${baseUrl(connection)}/storage/v1/object/upload/sign/${encodeURIComponent(String(propsValue.bucket))}/${encodePath(String(propsValue.path))}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ expiresIn: Number(propsValue.expiresIn ?? 600) }),
    })).data
  },
})

const getPublicUrl = createAction({
  auth: supabaseAuth,
  name: 'get_public_url',
  displayName: 'Get Public Storage URL',
  description: 'Build the public URL for a file in a public Supabase Storage bucket',
  props: {
    bucket: Property.ShortText({ displayName: 'Bucket', required: true }),
    path: Property.ShortText({ displayName: 'File Path', description: 'Path relative to the bucket', required: true }),
  },
  async run({ auth, propsValue }) {
    const connection = getAuth(auth)
    return {
      publicUrl: `${baseUrl(connection)}/storage/v1/object/public/${encodeURIComponent(String(propsValue.bucket))}/${encodePath(String(propsValue.path))}`,
    }
  },
})

const invokeEdgeFunction = createAction({
  auth: supabaseAuth,
  name: 'invoke_edge_function',
  displayName: 'Invoke Edge Function',
  description: 'Invoke a Supabase Edge Function using the connected project credentials',
  props: {
    functionName: Property.ShortText({ displayName: 'Function Name', required: true }),
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'POST',
      options: { options: [
        { label: 'GET', value: 'GET' },
        { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' },
        { label: 'PATCH', value: 'PATCH' },
        { label: 'DELETE', value: 'DELETE' },
      ] },
    }),
    headers: Property.Object({ displayName: 'Headers', description: 'Additional headers. Authorization is injected automatically.', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run({ auth, propsValue }) {
    const connection = getAuth(auth)
    const headers = { ...((propsValue.headers as Record<string, string> | undefined) ?? {}) }
    const method = String(propsValue.method ?? 'POST')
    const hasBody = propsValue.body !== undefined && method !== 'GET'
    if (hasBody) headers['Content-Type'] = headers['Content-Type'] ?? 'application/json'
    return (await request(connection, `${baseUrl(connection)}/functions/v1/${encodePath(String(propsValue.functionName))}`, {
      method,
      headers: { ...headers, Accept: headers.Accept ?? 'application/json' },
      ...(hasBody ? { body: JSON.stringify(propsValue.body) } : {}),
    })).data
  },
})

const listAuthUsers = createAction({
  auth: supabaseAuth,
  name: 'list_auth_users',
  displayName: 'List Auth Users',
  description: 'List Supabase Auth users via the admin API. Requires a service role key.',
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    per_page: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 50 }),
  },
  async run({ auth, propsValue }) {
    const connection = getAuth(auth)
    return (await request(connection, `${baseUrl(connection)}${appendQuery('/auth/v1/admin/users', {
      page: propsValue.page ?? 1,
      per_page: propsValue.per_page ?? 50,
    })}`, { method: 'GET', headers: { Accept: 'application/json' } })).data
  },
})

const getAuthUser = createAction({
  auth: supabaseAuth,
  name: 'get_auth_user',
  displayName: 'Get Auth User',
  description: 'Get a Supabase Auth user by ID via the admin API',
  props: {
    userId: Property.ShortText({ displayName: 'User ID', required: true }),
  },
  async run({ auth, propsValue }) {
    const connection = getAuth(auth)
    return (await request(connection, `${baseUrl(connection)}/auth/v1/admin/users/${encodeURIComponent(String(propsValue.userId))}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    })).data
  },
})

const createAuthUser = createAction({
  auth: supabaseAuth,
  name: 'create_auth_user',
  displayName: 'Create Auth User',
  description: 'Create a Supabase Auth user via the admin API. Requires a service role key.',
  props: {
    email: Property.ShortText({ displayName: 'Email', required: false }),
    phone: Property.ShortText({ displayName: 'Phone', required: false }),
    password: Property.ShortText({ displayName: 'Password', required: false }),
    email_confirm: Property.Checkbox({ displayName: 'Confirm Email', required: false, defaultValue: false }),
    phone_confirm: Property.Checkbox({ displayName: 'Confirm Phone', required: false, defaultValue: false }),
    user_metadata: Property.Json({ displayName: 'User Metadata', required: false }),
    app_metadata: Property.Json({ displayName: 'App Metadata', required: false }),
  },
  async run({ auth, propsValue }) {
    const connection = getAuth(auth)
    if (!propsValue.email && !propsValue.phone) throw new Error('Email or phone is required to create a Supabase Auth user.')
    return (await request(connection, `${baseUrl(connection)}/auth/v1/admin/users`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(cleanObject({
        email: propsValue.email,
        phone: propsValue.phone,
        password: propsValue.password,
        email_confirm: propsValue.email_confirm,
        phone_confirm: propsValue.phone_confirm,
        user_metadata: propsValue.user_metadata,
        app_metadata: propsValue.app_metadata,
      })),
    })).data
  },
})

const inviteAuthUser = createAction({
  auth: supabaseAuth,
  name: 'invite_auth_user',
  displayName: 'Invite Auth User',
  description: 'Invite a Supabase Auth user by email via the admin API',
  props: {
    email: Property.ShortText({ displayName: 'Email', required: true }),
    data: Property.Json({ displayName: 'User Metadata', required: false }),
    redirect_to: Property.ShortText({ displayName: 'Redirect URL', required: false }),
  },
  async run({ auth, propsValue }) {
    const connection = getAuth(auth)
    return (await request(connection, `${baseUrl(connection)}/auth/v1/invite`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(cleanObject({
        email: propsValue.email,
        data: propsValue.data,
        redirect_to: propsValue.redirect_to,
      })),
    })).data
  },
})

const listOrganizations = createAction({
  auth: supabaseAuth,
  name: 'list_organizations',
  displayName: 'List Organizations',
  description: 'List Supabase organizations available to the Management API token',
  props: {},
  async run({ auth }) {
    return (await managementRequest(getAuth(auth), '/v1/organizations', { method: 'GET' })).data
  },
})

const listProjects = createAction({
  auth: supabaseAuth,
  name: 'list_projects',
  displayName: 'List Projects',
  description: 'List Supabase projects available to the Management API token',
  props: {
    organization_slug: Property.ShortText({ displayName: 'Organization Slug', description: 'Optional organization slug for organization-scoped project listing', required: false }),
    offset: Property.Number({ displayName: 'Offset', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false }),
  },
  async run({ auth, propsValue }) {
    const connection = getAuth(auth)
    const organizationSlug = propsValue.organization_slug ? String(propsValue.organization_slug) : ''
    const path = organizationSlug ? `/v1/organizations/${encodeURIComponent(organizationSlug)}/projects` : '/v1/projects'
    return (await managementRequest(connection, path, { method: 'GET' }, {
      offset: propsValue.offset,
      limit: propsValue.limit,
    })).data
  },
})

const getProject = createAction({
  auth: supabaseAuth,
  name: 'get_project',
  displayName: 'Get Project',
  description: 'Get Supabase project details from the Management API',
  props: {
    projectRef: Property.ShortText({ displayName: 'Project Ref', description: 'Defaults to the connected project ref', required: false }),
  },
  async run({ auth, propsValue }) {
    const connection = getAuth(auth)
    const projectRef = propsValue.projectRef ? String(propsValue.projectRef) : inferredProjectRef(connection)
    return (await managementRequest(connection, `/v1/projects/${encodeURIComponent(projectRef)}`, { method: 'GET' })).data
  },
})

const customManagementApiCall = createAction({
  auth: supabaseAuth,
  name: 'custom_management_api_call',
  displayName: 'Custom Management API Call',
  description: 'Make a custom call to https://api.supabase.com using the optional Management API token',
  props: {
    path: Property.ShortText({ displayName: 'Path', description: 'Management API path such as /v1/projects', required: true }),
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: [
        { label: 'GET', value: 'GET' },
        { label: 'POST', value: 'POST' },
        { label: 'PATCH', value: 'PATCH' },
        { label: 'PUT', value: 'PUT' },
        { label: 'DELETE', value: 'DELETE' },
      ] },
    }),
    queryParams: Property.Object({ displayName: 'Query Parameters', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run({ auth, propsValue }) {
    const method = String(propsValue.method ?? 'GET')
    const hasBody = propsValue.body !== undefined && method !== 'GET'
    return (await managementRequest(getAuth(auth), String(propsValue.path), {
      method,
      ...(hasBody ? { body: JSON.stringify(propsValue.body) } : {}),
    }, propsValue.queryParams as Record<string, unknown> | undefined)).data
  },
})

const customApiCall = createAction({
  auth: supabaseAuth,
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to a specific endpoint',
  requireAuth: true,
  props: {
    url: Property.ShortText({
      displayName: 'URL or Path',
      description: 'Supabase API path such as /rest/v1/table, or a full URL within the connected Supabase project.',
      required: true,
    }),
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: [
        { label: 'GET', value: 'GET' },
        { label: 'POST', value: 'POST' },
        { label: 'PATCH', value: 'PATCH' },
        { label: 'PUT', value: 'PUT' },
        { label: 'DELETE', value: 'DELETE' },
        { label: 'HEAD', value: 'HEAD' },
      ] },
    }),
    headers: Property.Object({ displayName: 'Headers', description: 'Authorization headers are injected automatically from your connection.', required: false }),
    queryParams: Property.Object({ displayName: 'Query Parameters', required: false }),
    body_type: Property.StaticDropdown({
      displayName: 'Body Type',
      required: false,
      defaultValue: 'none',
      options: { disabled: false, options: [
        { label: 'None', value: 'none' },
        { label: 'JSON', value: 'json' },
        { label: 'Form Data', value: 'form_data' },
        { label: 'Raw', value: 'raw' },
      ] },
    }),
    body: Property.Json({ displayName: 'Body', required: false }),
    response_is_binary: Property.Checkbox({ displayName: 'Response is Binary ?', description: 'Enable for files like PDFs, images, etc.', required: false, defaultValue: false }),
    failsafe: Property.Checkbox({ displayName: 'No Error on Failure', required: false }),
    timeout: Property.Number({ displayName: 'Timeout (in seconds)', required: false }),
    followRedirects: Property.Checkbox({ displayName: 'Follow redirects', required: false, defaultValue: false }),
  },
  async run({ auth, propsValue }) {
    const connection = getAuth(auth)
    const controller = propsValue.timeout ? new AbortController() : undefined
    const timer = propsValue.timeout ? setTimeout(() => controller?.abort(), Number(propsValue.timeout) * 1000) : undefined
    try {
      const headers = { ...((propsValue.headers as Record<string, string> | undefined) ?? {}) }
      const bodyType = String(propsValue.body_type ?? 'none')
      let body: BodyInit | undefined
      if (bodyType === 'json') {
        headers['Content-Type'] = headers['Content-Type'] ?? 'application/json'
        body = JSON.stringify(parseJsonValue(propsValue.body, {}))
      } else if (bodyType === 'raw') {
        body = typeof propsValue.body === 'string' ? propsValue.body : JSON.stringify(propsValue.body ?? '')
      } else if (bodyType === 'form_data') {
        const formData = new FormData()
        const fields = parseJsonValue(propsValue.body, {}) as Record<string, unknown>
        for (const [key, value] of Object.entries(fields ?? {})) {
          if (value !== undefined && value !== null) formData.append(key, String(value))
        }
        body = formData
      }
      const response = await fetch(customUrl(connection, String(propsValue.url), propsValue.queryParams as Record<string, unknown> | undefined), {
        method: String(propsValue.method ?? 'GET'),
        headers: authHeaders(connection, headers),
        body,
        signal: controller?.signal,
        redirect: propsValue.followRedirects ? 'follow' : 'manual',
      })
      const resultHeaders = Object.fromEntries(response.headers.entries())
      const resultBody = propsValue.response_is_binary
        ? bytesToBase64(new Uint8Array(await response.arrayBuffer()))
        : await response.text().then(text => {
          if ((response.headers.get('content-type') ?? '').includes('application/json') && text) {
            try {
              return JSON.parse(text)
            } catch {
              return text
            }
          }
          return text
        })
      if (!response.ok && !propsValue.failsafe) {
        throw new Error(`Supabase API error (${response.status}): ${typeof resultBody === 'string' ? resultBody : JSON.stringify(resultBody)}`)
      }
      return { status: response.status, headers: resultHeaders, body: resultBody }
    } finally {
      if (timer) clearTimeout(timer)
    }
  },
})

function customUrl(auth: SupabaseConnection, pathOrUrl: string, queryParams?: Record<string, unknown>): string {
  const base = new URL(baseUrl(auth))
  const value = pathOrUrl.trim()
  const url = value.startsWith('http://') || value.startsWith('https://')
    ? new URL(value)
    : new URL(value.startsWith('/') ? value : `/${value}`, base)
  if (url.origin !== base.origin) throw new Error('Custom API calls must target the connected Supabase project.')
  for (const [key, rawValue] of Object.entries(queryParams ?? {})) {
    if (rawValue === undefined || rawValue === null || rawValue === '') continue
    if (Array.isArray(rawValue)) {
      for (const item of rawValue) url.searchParams.append(key, String(item))
    } else {
      url.searchParams.set(key, String(rawValue))
    }
  }
  return url.toString()
}

type DatabaseWebhookEvent = 'INSERT' | 'UPDATE' | 'DELETE'

function databaseWebhookInstructions(events: DatabaseWebhookEvent[]): string {
  return `## Setup Instructions

1. Go to your Supabase Dashboard -> Database -> Webhooks.
2. Click "Create a new hook".
3. Configure the webhook:
   - Table: Select the table you want to monitor.
   - Events: Select ${events.join(', ')}.
   - Type: HTTP Request.
   - Method: POST.
   - URL: Copy and paste the webhook URL below.
4. Click "Create webhook".

Webhook URL: \`{{webhookUrl}}\`

Supabase Database Webhooks send a JSON payload with \`type\`, \`table\`, \`schema\`, \`record\`, and \`old_record\`.`
}

function webhookProps(events: DatabaseWebhookEvent[]) {
  return {
    instructions: Property.MarkDown({ value: databaseWebhookInstructions(events) }),
    table_name: tableNameProp,
    schema: Property.ShortText({ displayName: 'Schema', description: 'Database schema (default: public)', required: false, defaultValue: 'public' }),
  }
}

function normalizeDatabaseWebhookPayload(payload: unknown) {
  if (!payload || typeof payload !== 'object') throw new Error('Invalid webhook payload received from Supabase')
  const body = payload as Record<string, any>
  if (!body.type || !body.table) throw new Error('Payload missing required Supabase webhook fields (type, table)')
  return body
}

function databaseWebhookResult(payload: Record<string, any>) {
  const record = payload.record ?? null
  const oldRecord = payload.old_record ?? null
  const eventRecord = record && typeof record === 'object' ? record : oldRecord && typeof oldRecord === 'object' ? oldRecord : {}
  const id = (eventRecord as Record<string, unknown>).id ?? payload.id ?? 'row'
  const changedAt = (eventRecord as Record<string, unknown>).updated_at
    ?? (eventRecord as Record<string, unknown>).created_at
    ?? payload.timestamp
    ?? new Date().toISOString()
  return {
    type: payload.type,
    table: payload.table,
    schema: payload.schema || 'public',
    record,
    old_record: oldRecord,
    _dedupe_key: `${payload.schema || 'public'}:${payload.table}:${payload.type}:${id}:${changedAt}`,
    raw_payload: payload,
  }
}

function createDatabaseWebhookTrigger(config: {
  name: string
  displayName: string
  description: string
  events: DatabaseWebhookEvent[]
  sampleData: Record<string, unknown>
}) {
  return createTrigger({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    auth: supabaseAuth,
    type: TriggerStrategy.WEBHOOK,
    sampleData: config.sampleData,
    props: webhookProps(config.events),
    async onEnable(context) {
      if (!context.webhookUrl) throw new Error('Webhook URL is required for Supabase triggers')
      await context.store.put('webhook_config', {
        table: context.propsValue.table_name,
        schema: context.propsValue.schema || 'public',
        events: config.events,
        webhook_url: context.webhookUrl,
        setup_instructions: 'Manual setup required in Supabase Dashboard or via SQL trigger.',
      })
    },
    async onDisable(context) {
      await context.store.delete('webhook_config')
    },
    async run(context) {
      const payload = normalizeDatabaseWebhookPayload(context.payload.body)
      if (!config.events.includes(payload.type)) return []
      if (String(payload.table) !== String(context.propsValue.table_name)) return []
      if (String(payload.schema || 'public') !== String(context.propsValue.schema || 'public')) return []
      return [databaseWebhookResult(payload)]
    },
  })
}

const newRow = createDatabaseWebhookTrigger({
  name: 'new_row',
  displayName: 'New Row',
  description: 'Fires when a new row is created in a table via Supabase Database Webhooks',
  events: ['INSERT'],
  sampleData: {
    type: 'INSERT',
    table: 'customers',
    schema: 'public',
    record: { id: 1, name: 'John Doe', email: 'john@example.com', created_at: '2026-06-08T10:00:00Z' },
    old_record: null,
  },
})

const updatedRow = createDatabaseWebhookTrigger({
  name: 'updated_row',
  displayName: 'Updated Row',
  description: 'Fires when a row is updated in a table via Supabase Database Webhooks',
  events: ['UPDATE'],
  sampleData: {
    type: 'UPDATE',
    table: 'customers',
    schema: 'public',
    record: { id: 1, name: 'Jane Doe', updated_at: '2026-06-08T10:05:00Z' },
    old_record: { id: 1, name: 'John Doe', updated_at: '2026-06-08T10:00:00Z' },
  },
})

const deletedRow = createDatabaseWebhookTrigger({
  name: 'deleted_row',
  displayName: 'Deleted Row',
  description: 'Fires when a row is deleted from a table via Supabase Database Webhooks',
  events: ['DELETE'],
  sampleData: {
    type: 'DELETE',
    table: 'customers',
    schema: 'public',
    record: null,
    old_record: { id: 1, name: 'Jane Doe' },
  },
})

const changedRow = createDatabaseWebhookTrigger({
  name: 'changed_row',
  displayName: 'Changed Row',
  description: 'Fires for insert, update, or delete database webhook events on a table',
  events: ['INSERT', 'UPDATE', 'DELETE'],
  sampleData: {
    type: 'UPDATE',
    table: 'customers',
    schema: 'public',
    record: { id: 1, name: 'Jane Doe', updated_at: '2026-06-08T10:05:00Z' },
    old_record: { id: 1, name: 'John Doe', updated_at: '2026-06-08T10:00:00Z' },
  },
})

function timestampFromRow(row: Record<string, unknown>, timestampColumn: string): string | null {
  const value = row[timestampColumn]
  if (typeof value === 'string' && !Number.isNaN(new Date(value).getTime())) return value
  if (typeof value === 'number' && Number.isFinite(value)) return new Date(value).toISOString()
  return null
}

function rowDedupeKey(tableName: string, row: Record<string, unknown>, timestampColumn: string) {
  const id = row.id ?? row.uuid ?? row.slug ?? row[timestampColumn] ?? JSON.stringify(row)
  return `${tableName}:${id}:${row[timestampColumn] ?? ''}`
}

const newOrUpdatedRow = createTrigger({
  name: 'new_or_updated_row',
  displayName: 'New or Updated Row',
  description: 'Polls a table timestamp column and triggers for new or updated rows after the initial baseline',
  auth: supabaseAuth,
  type: TriggerStrategy.POLLING,
  sampleData: {
    table: 'customers',
    record: { id: 1, email: 'john@example.com', updated_at: '2026-06-08T10:05:00Z' },
    _dedupe_key: 'customers:1:2026-06-08T10:05:00Z',
  },
  props: {
    table_name: tableNameProp,
    timestamp_column: Property.ShortText({ displayName: 'Timestamp Column', description: 'Column used as the polling cursor, usually updated_at or created_at', required: true, defaultValue: 'updated_at' }),
    columns: Property.ShortText({ displayName: 'Columns', description: 'Columns to return (comma-separated). Leave empty to return all columns.', required: false }),
    filters: Property.Array({
      displayName: 'Filters',
      description: 'Optional PostgREST filters to apply before polling',
      required: false,
      properties: {
        field: Property.ShortText({ displayName: 'Field', required: true }),
        operator: Property.StaticDropdown({
          displayName: 'Operator',
          required: true,
          options: { options: [
            { label: 'Equals', value: 'eq' },
            { label: 'Not Equals', value: 'neq' },
            { label: 'Greater Than', value: 'gt' },
            { label: 'Greater Than or Equal', value: 'gte' },
            { label: 'Less Than', value: 'lt' },
            { label: 'Less Than or Equal', value: 'lte' },
            { label: 'Like', value: 'like' },
            { label: 'ILike', value: 'ilike' },
            { label: 'Is', value: 'is' },
            { label: 'In', value: 'in' },
          ] },
        }),
        value: Property.ShortText({ displayName: 'Value', required: true }),
      },
    }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
  },
  async onEnable(context) {
    await context.store.delete('lastTimestamp')
  },
  async onDisable(context) {
    await context.store.delete('lastTimestamp')
  },
  async run(context) {
    const connection = getAuth(context.auth)
    const tableName = String(context.propsValue.table_name)
    const timestampColumn = String(context.propsValue.timestamp_column || 'updated_at')
    if (!/^[a-zA-Z0-9_]+$/.test(timestampColumn)) throw new Error('Timestamp column must contain only letters, numbers, and underscores.')
    const lastTimestamp = await context.store.get('lastTimestamp') as string | null
    const limit = Math.min(1000, Math.max(1, Number(context.propsValue.limit || 100)))
    const params = new URLSearchParams()
    params.set('select', context.propsValue.columns ? String(context.propsValue.columns) : '*')
    applySearchFilters(params, context.propsValue.filters)
    params.set('order', `${timestampColumn}.${lastTimestamp ? 'asc' : 'desc'}`)
    params.set('limit', lastTimestamp ? String(limit) : '1')
    if (lastTimestamp) params.set(timestampColumn, `gt.${lastTimestamp}`)

    const result = await request(connection, tableUrl(connection, tableName, params), {
      method: 'GET',
      headers: { Accept: 'application/json' },
    })
    const rows = Array.isArray(result.data) ? result.data as Array<Record<string, unknown>> : []
    const timestamps = rows.map(row => timestampFromRow(row, timestampColumn)).filter((value): value is string => Boolean(value))
    if (timestamps.length > 0) {
      const latest = timestamps.reduce((current, candidate) => new Date(candidate) > new Date(current) ? candidate : current, timestamps[0])
      await context.store.put('lastTimestamp', latest)
    }
    if (!lastTimestamp) return []
    return rows.map(row => ({
      table: tableName,
      record: row,
      _dedupe_key: rowDedupeKey(tableName, row, timestampColumn),
    }))
  },
})

export const supabase = createPiece({
  displayName: 'Supabase',
  description: 'The open-source Firebase alternative',
  auth: supabaseAuth,
  minimumSupportedRelease: '0.30.0',
  logoUrl: 'https://cdn.activepieces.com/pieces/supabase.png',
  categories: [PieceCategory.DEVELOPER_TOOLS],
  authors: ['kishanprmr', 'MoShizzle', 'abuaboud', 'fortunamide'],
  actions: [
    uploadFile,
    listStorageBuckets,
    getStorageBucket,
    createStorageBucket,
    updateStorageBucket,
    deleteStorageBucket,
    emptyStorageBucket,
    listStorageFiles,
    deleteStorageFiles,
    createSignedUrl,
    createSignedUploadUrl,
    getPublicUrl,
    invokeEdgeFunction,
    listAuthUsers,
    getAuthUser,
    createAuthUser,
    inviteAuthUser,
    listOrganizations,
    listProjects,
    getProject,
    createRow,
    updateRow,
    upsertRow,
    deleteRows,
    searchRows,
    listTables,
    getTableSchema,
    customManagementApiCall,
    customApiCall,
  ],
  triggers: [newRow, updatedRow, deletedRow, changedRow, newOrUpdatedRow],
})
