import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type ClickHouseAuth = {
  queryEndpointUrl?: string
  username?: string
  password?: string
  defaultDatabase?: string
  cloudApiKeyId?: string
  cloudApiKeySecret?: string
}

type ClickHouseRequestOptions = {
  database?: string
  format?: ClickHouseFormat
  queryId?: string
  settings?: JsonObject
  params?: JsonObject
}

type ClickHouseFormat = 'JSON' | 'JSONEachRow' | 'CSV' | 'TabSeparated' | 'PrettyCompact'

const CLICKHOUSE_CLOUD_API_URL = 'https://api.clickhouse.cloud/v1'
const CUSTOM_API_METHODS = ['GET', 'POST', 'PATCH', 'DELETE'] as const
const FORMAT_OPTIONS: Array<{ label: string; value: ClickHouseFormat }> = [
  { label: 'JSON', value: 'JSON' },
  { label: 'JSONEachRow', value: 'JSONEachRow' },
  { label: 'CSV', value: 'CSV' },
  { label: 'TabSeparated', value: 'TabSeparated' },
  { label: 'PrettyCompact', value: 'PrettyCompact' },
]
const READ_ONLY_SQL_STARTERS = new Set(['DESC', 'DESCRIBE', 'EXPLAIN', 'SELECT', 'SHOW', 'WITH'])
const MUTATING_SQL_KEYWORDS = [
  'ALTER',
  'ATTACH',
  'BACKUP',
  'CREATE',
  'DELETE',
  'DETACH',
  'DROP',
  'GRANT',
  'INSERT',
  'KILL',
  'OPTIMIZE',
  'RENAME',
  'RESTORE',
  'REVOKE',
  'SET',
  'SYSTEM',
  'TRUNCATE',
  'UPDATE',
] as const
const PRIVATE_IPV4_RANGES = [
  /^0\./,
  /^10\./,
  /^127\./,
  /^169\.254\./,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
  /^192\.168\./,
]

function isRecord(value: unknown): value is JsonObject {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function normalizePublicHttpsOrigin(value: unknown, label: string, example: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`${label} is required.`)
  }
  try {
    const url = new URL(value.trim())
    if (url.protocol !== 'https:') {
      throw new Error(`${label} must start with https://.`)
    }
    if (url.username || url.password || url.search || url.hash) {
      throw new Error(`${label} must not include credentials, query parameters, or fragments.`)
    }
    const pathname = url.pathname.replace(/\/+$/, '')
    if (pathname && pathname !== '') {
      throw new Error(`${label} must include only the host and optional port, with no path.`)
    }
    const hostname = url.hostname.toLowerCase()
    if (hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local')) {
      throw new Error(`${label} must use a public host, not a local host.`)
    }
    if (hostname === '::1' || hostname.startsWith('[')) {
      throw new Error(`${label} must use a public host, not a local IPv6 address.`)
    }
    if (PRIVATE_IPV4_RANGES.some(range => range.test(hostname))) {
      throw new Error(`${label} must use a public host, not a private or local IPv4 address.`)
    }
    return url.origin
  } catch (error) {
    if (error instanceof Error && error.message.startsWith(label)) throw error
    throw new Error(`${label} must be a valid URL, for example ${example}.`)
  }
}

function clickHouseAuth(auth: unknown): ClickHouseAuth {
  return customAuthProps<ClickHouseAuth>(auth, 'ClickHouse authentication')
}

function queryAuth(authInput: unknown): Required<Pick<ClickHouseAuth, 'queryEndpointUrl' | 'username' | 'password'>> & Pick<ClickHouseAuth, 'defaultDatabase'> {
  const auth = clickHouseAuth(authInput)
  if (typeof auth.username !== 'string' || !auth.username.trim()) {
    throw new Error('ClickHouse username is required.')
  }
  if (typeof auth.password !== 'string' || !auth.password.trim()) {
    throw new Error('ClickHouse password is required.')
  }
  return {
    queryEndpointUrl: normalizePublicHttpsOrigin(auth.queryEndpointUrl, 'ClickHouse HTTPS endpoint', 'https://abc.us-east-1.aws.clickhouse.cloud:8443'),
    username: auth.username.trim(),
    password: auth.password.trim(),
    defaultDatabase: typeof auth.defaultDatabase === 'string' && auth.defaultDatabase.trim() ? auth.defaultDatabase.trim() : undefined,
  }
}

function cloudAuth(authInput: unknown): { keyId: string; keySecret: string } {
  const auth = clickHouseAuth(authInput)
  if (typeof auth.cloudApiKeyId !== 'string' || !auth.cloudApiKeyId.trim()) {
    throw new Error('ClickHouse Cloud API key ID is required for Cloud API actions.')
  }
  if (typeof auth.cloudApiKeySecret !== 'string' || !auth.cloudApiKeySecret.trim()) {
    throw new Error('ClickHouse Cloud API key secret is required for Cloud API actions.')
  }
  return {
    keyId: auth.cloudApiKeyId.trim(),
    keySecret: auth.cloudApiKeySecret.trim(),
  }
}

function basicAuth(username: string, password: string): string {
  return `Basic ${btoa(`${username}:${password}`)}`
}

function appendQuery(url: URL, query?: JsonObject): void {
  for (const [key, value] of Object.entries(query ?? {})) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      for (const item of value) {
        if (hasValue(item)) url.searchParams.append(key, String(item))
      }
      continue
    }
    if (typeof value === 'object') {
      url.searchParams.set(key, JSON.stringify(value))
      continue
    }
    url.searchParams.set(key, String(value))
  }
}

function parseJsonObject(value: unknown, fieldName: string): JsonObject {
  if (value === undefined || value === null || value === '') return {}
  const parsed = typeof value === 'string' ? JSON.parse(value) : value
  if (!isRecord(parsed)) {
    throw new Error(`${fieldName} must be a JSON object.`)
  }
  return parsed
}

function clampInteger(value: unknown, fallback: number, min: number, max: number): number {
  const numeric = Number(value ?? fallback)
  if (!Number.isFinite(numeric)) return fallback
  return Math.max(min, Math.min(max, Math.trunc(numeric)))
}

function stripSqlCommentsAndWhitespace(sql: string): string {
  return sql
    .replace(/^\s*--.*$/gm, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .trim()
}

function firstSqlKeyword(sql: string): string {
  const normalized = stripSqlCommentsAndWhitespace(sql).replace(/^;+/, '').trim()
  return normalized.match(/^([a-z_]+)/i)?.[1]?.toUpperCase() ?? ''
}

function assertReadOnlySql(sql: string, allowMutating: boolean): void {
  if (allowMutating) return
  const starter = firstSqlKeyword(sql)
  if (!READ_ONLY_SQL_STARTERS.has(starter)) {
    throw new Error('Only read-only ClickHouse SQL is allowed unless "Allow Mutating Query" is enabled.')
  }
  const mutatingPattern = new RegExp(`\\b(${MUTATING_SQL_KEYWORDS.join('|')})\\b`, 'i')
  if (mutatingPattern.test(stripSqlCommentsAndWhitespace(sql))) {
    throw new Error('The SQL contains a mutating ClickHouse keyword. Enable "Allow Mutating Query" only when this is intentional.')
  }
}

function appendFormat(sql: string, format: ClickHouseFormat): string {
  const trimmed = sql.trim().replace(/;+$/, '')
  if (/\bFORMAT\s+[a-z0-9_]+\s*$/i.test(trimmed)) return trimmed
  return `${trimmed} FORMAT ${format}`
}

function singleQuoted(value: string): string {
  return `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`
}

function quoteIdentifier(value: string, label: string): string {
  const trimmed = value.trim()
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(trimmed)) {
    throw new Error(`${label} must contain only letters, numbers, and underscores, and must start with a letter or underscore.`)
  }
  return `\`${trimmed}\``
}

async function readResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: true, status: response.status }
  const contentType = response.headers.get('content-type') ?? ''
  if (contentType.includes('json') || contentType.includes('+json')) {
    try {
      return JSON.parse(text)
    } catch {
      return text
    }
  }
  return text
}

function parseClickHousePayload(format: ClickHouseFormat, payload: unknown): unknown {
  if (typeof payload !== 'string') return payload
  if (format === 'JSON') {
    try {
      return JSON.parse(payload)
    } catch {
      return payload
    }
  }
  if (format === 'JSONEachRow') {
    return payload
      .split('\n')
      .map(line => line.trim())
      .filter(Boolean)
      .map(line => JSON.parse(line))
  }
  return { text: payload }
}

async function clickHouseQuery(authInput: unknown, sql: string, options: ClickHouseRequestOptions = {}): Promise<unknown> {
  const auth = queryAuth(authInput)
  const format = options.format ?? 'JSON'
  const url = new URL('/', auth.queryEndpointUrl)
  const database = options.database || auth.defaultDatabase
  if (database) url.searchParams.set('database', database)
  if (options.queryId) url.searchParams.set('query_id', options.queryId)
  for (const [key, value] of Object.entries(options.params ?? {})) {
    if (hasValue(value)) url.searchParams.set(`param_${key}`, String(value))
  }
  appendQuery(url, options.settings)

  const response = await fetch(url.toString(), {
    method: 'POST',
    headers: {
      Accept: format === 'JSON' || format === 'JSONEachRow' ? 'application/json' : 'text/plain',
      'Content-Type': 'text/plain; charset=utf-8',
      'X-ClickHouse-User': auth.username,
      'X-ClickHouse-Key': auth.password,
    },
    body: appendFormat(sql, format),
  })
  const payload = await readResponse(response)
  if (!response.ok) {
    throw new Error(`ClickHouse query error (${response.status}): ${typeof payload === 'string' ? payload : JSON.stringify(payload)}`)
  }
  return parseClickHousePayload(format, payload)
}

function cloudApiUrl(path: string, query?: JsonObject): URL {
  const normalized = path.startsWith('/') ? path : `/${path}`
  if (!normalized.startsWith('/v1/') && normalized !== '/v1') {
    throw new Error('ClickHouse Cloud API path must start with /v1/.')
  }
  if (/%(?:2e|2f|5c)/i.test(normalized)) {
    throw new Error('ClickHouse Cloud API path must not contain encoded dot, slash, or backslash characters.')
  }
  const url = new URL(`https://api.clickhouse.cloud${normalized}`)
  if (url.origin !== 'https://api.clickhouse.cloud' || !url.pathname.startsWith('/v1')) {
    throw new Error('ClickHouse Cloud API path escaped the /v1 boundary.')
  }
  appendQuery(url, query)
  return url
}

async function clickHouseCloudRequest(authInput: unknown, path: string, options: { method?: string; body?: unknown; query?: JsonObject } = {}): Promise<unknown> {
  const auth = cloudAuth(authInput)
  const method = (options.method ?? 'GET').toUpperCase()
  const hasBody = options.body !== undefined && method !== 'GET' && method !== 'HEAD'
  const response = await fetch(cloudApiUrl(path, options.query).toString(), {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: basicAuth(auth.keyId, auth.keySecret),
      ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(hasBody ? { body: JSON.stringify(options.body) } : {}),
  })
  const payload = await readResponse(response)
  if (!response.ok) {
    throw new Error(`ClickHouse Cloud API error (${response.status}): ${typeof payload === 'string' ? payload : JSON.stringify(payload)}`)
  }
  return payload
}

const executeQueryAction = createAction({
  name: 'execute_query',
  displayName: 'Execute Query',
  description: 'Run a ClickHouse SQL query over the HTTPS interface.',
  requireAuth: true,
  props: {
    query: Property.LongText({ displayName: 'Query', required: true }),
    database: Property.ShortText({ displayName: 'Database', description: 'Overrides the default database from the connection.', required: false }),
    format: Property.StaticDropdown({
      displayName: 'Response Format',
      required: false,
      defaultValue: 'JSON',
      options: { options: FORMAT_OPTIONS },
    }),
    settings: Property.Json({ displayName: 'Settings', description: 'Optional ClickHouse HTTP settings as a JSON object.', required: false }),
    params: Property.Json({ displayName: 'Query Parameters', description: 'Named parameters used as {name:Type} in SQL.', required: false }),
    queryId: Property.ShortText({ displayName: 'Query ID', description: 'Optional query_id for tracking or cancellation.', required: false }),
    allowMutatingQuery: Property.Checkbox({
      displayName: 'Allow Mutating Query',
      description: 'Required for INSERT, ALTER, DROP, KILL, and other non-read-only SQL.',
      required: false,
      defaultValue: false,
    }),
  },
  async run(context) {
    const props = context.propsValue as {
      query: string
      database?: string
      format?: ClickHouseFormat
      settings?: unknown
      params?: unknown
      queryId?: string
      allowMutatingQuery?: boolean
    }
    assertReadOnlySql(props.query, Boolean(props.allowMutatingQuery))
    return clickHouseQuery(context.auth, props.query, {
      database: props.database,
      format: props.format ?? 'JSON',
      settings: parseJsonObject(props.settings, 'Settings'),
      params: parseJsonObject(props.params, 'Query Parameters'),
      queryId: props.queryId,
    })
  },
})

const pingAction = createAction({
  name: 'ping',
  displayName: 'Ping',
  description: 'Check the ClickHouse HTTPS endpoint health.',
  requireAuth: true,
  props: {},
  async run(context) {
    const auth = queryAuth(context.auth)
    const response = await fetch(new URL('/ping', auth.queryEndpointUrl).toString(), {
      method: 'GET',
      headers: {
        'X-ClickHouse-User': auth.username,
        'X-ClickHouse-Key': auth.password,
      },
    })
    const text = await response.text()
    if (!response.ok) throw new Error(`ClickHouse ping error (${response.status}): ${text || response.statusText}`)
    return { ok: text.trim() === 'Ok.' || response.ok, response: text }
  },
})

const listDatabasesAction = createAction({
  name: 'list_databases',
  displayName: 'List Databases',
  description: 'List ClickHouse databases visible to the authenticated user.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const { limit } = context.propsValue as { limit?: number }
    return clickHouseQuery(
      context.auth,
      'SELECT name, engine, comment FROM system.databases ORDER BY name LIMIT {limit:UInt32}',
      {
        format: 'JSON',
        params: { limit: clampInteger(limit, 100, 1, 1000) },
      },
    )
  },
})

const listTablesAction = createAction({
  name: 'list_tables',
  displayName: 'List Tables',
  description: 'List tables in a ClickHouse database.',
  requireAuth: true,
  props: {
    database: Property.ShortText({ displayName: 'Database', required: true }),
    tableNamePattern: Property.ShortText({
      displayName: 'Table Name Pattern',
      description: 'Optional SQL LIKE pattern, for example events_%.',
      required: false,
    }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const { database, tableNamePattern, limit } = context.propsValue as { database: string; tableNamePattern?: string; limit?: number }
    const where = tableNamePattern
      ? 'database = {database:String} AND name LIKE {tableNamePattern:String}'
      : 'database = {database:String}'
    return clickHouseQuery(
      context.auth,
      `SELECT database, name, engine, total_rows, total_bytes, metadata_modification_time FROM system.tables WHERE ${where} ORDER BY name LIMIT {limit:UInt32}`,
      {
        format: 'JSON',
        params: {
          database,
          tableNamePattern,
          limit: clampInteger(limit, 100, 1, 1000),
        },
      },
    )
  },
})

const describeTableAction = createAction({
  name: 'describe_table',
  displayName: 'Describe Table',
  description: 'List columns and types for a ClickHouse table.',
  requireAuth: true,
  props: {
    database: Property.ShortText({ displayName: 'Database', required: true }),
    table: Property.ShortText({ displayName: 'Table', required: true }),
  },
  async run(context) {
    const { database, table } = context.propsValue as { database: string; table: string }
    return clickHouseQuery(
      context.auth,
      'SELECT position, name, type, default_kind, default_expression, comment FROM system.columns WHERE database = {database:String} AND table = {table:String} ORDER BY position',
      {
        format: 'JSON',
        params: { database, table },
      },
    )
  },
})

const showCreateTableAction = createAction({
  name: 'show_create_table',
  displayName: 'Show Create Table',
  description: 'Return the CREATE TABLE statement for a ClickHouse table.',
  requireAuth: true,
  props: {
    database: Property.ShortText({ displayName: 'Database', required: true }),
    table: Property.ShortText({ displayName: 'Table', required: true }),
  },
  async run(context) {
    const { database, table } = context.propsValue as { database: string; table: string }
    return clickHouseQuery(
      context.auth,
      `SHOW CREATE TABLE ${quoteIdentifier(database, 'Database')}.${quoteIdentifier(table, 'Table')}`,
      { format: 'JSON' },
    )
  },
})

const killQueryAction = createAction({
  name: 'kill_query',
  displayName: 'Kill Query',
  description: 'Cancel a running ClickHouse query by query_id.',
  requireAuth: true,
  props: {
    queryId: Property.ShortText({ displayName: 'Query ID', required: true }),
    database: Property.ShortText({ displayName: 'Database', description: 'Optional database context.', required: false }),
    sync: Property.Checkbox({ displayName: 'Wait for Cancellation', required: false, defaultValue: true }),
    confirmKill: Property.Checkbox({
      displayName: 'Confirm Kill',
      description: 'Must be enabled to cancel a running query.',
      required: true,
      defaultValue: false,
    }),
  },
  async run(context) {
    const { queryId, database, sync, confirmKill } = context.propsValue as {
      queryId: string
      database?: string
      sync?: boolean
      confirmKill?: boolean
    }
    if (!confirmKill) throw new Error('Enable "Confirm Kill" to cancel the query.')
    return clickHouseQuery(
      context.auth,
      `KILL QUERY WHERE query_id = ${singleQuoted(queryId)} ${sync === false ? 'ASYNC' : 'SYNC'}`,
      { database, format: 'JSON' },
    )
  },
})

const cloudApiCallAction = createAction({
  name: 'cloud_api_call',
  displayName: 'Cloud API Call',
  description: 'Call the ClickHouse Cloud Management API with the optional Cloud API key fields from the connection.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: CUSTOM_API_METHODS.map(method => ({ label: method, value: method })) },
    }),
    path: Property.ShortText({
      displayName: 'Path',
      description: 'ClickHouse Cloud API path beginning with /v1/.',
      required: true,
      defaultValue: '/v1/organizations',
    }),
    query: Property.Json({ displayName: 'Query Parameters', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
    confirmDelete: Property.Checkbox({
      displayName: 'Confirm DELETE',
      description: 'Required when Method is DELETE.',
      required: false,
      defaultValue: false,
    }),
  },
  async run(context) {
    const { method, path, query, body, confirmDelete } = context.propsValue as {
      method: string
      path: string
      query?: unknown
      body?: unknown
      confirmDelete?: boolean
    }
    if (method === 'DELETE' && !confirmDelete) {
      throw new Error('Enable "Confirm DELETE" before sending a DELETE request.')
    }
    return clickHouseCloudRequest(context.auth, path, {
      method,
      query: parseJsonObject(query, 'Query Parameters'),
      body: method === 'GET' ? undefined : parseJsonObject(body, 'Body'),
    })
  },
})

export const clickhouse = createPiece({
  displayName: 'ClickHouse',
  description: 'Run ClickHouse queries and manage ClickHouse Cloud resources.',
  logoUrl: 'https://weavz.io/integrations/clickhouse.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.CustomAuth({
    displayName: 'ClickHouse Authentication',
    description: 'HTTPS query credentials, with optional ClickHouse Cloud Management API key fields.',
    required: true,
    props: {
      queryEndpointUrl: Property.ShortText({
        displayName: 'HTTPS Endpoint URL',
        description: 'ClickHouse HTTPS endpoint origin, for example https://abc.us-east-1.aws.clickhouse.cloud:8443.',
        required: true,
      }),
      username: Property.ShortText({ displayName: 'Username', required: true }),
      password: PieceAuth.SecretText({ displayName: 'Password', required: true }),
      defaultDatabase: Property.ShortText({ displayName: 'Default Database', required: false }),
      cloudApiKeyId: Property.ShortText({
        displayName: 'Cloud API Key ID',
        description: 'Optional ClickHouse Cloud Management API key ID.',
        required: false,
      }),
      cloudApiKeySecret: PieceAuth.SecretText({
        displayName: 'Cloud API Key Secret',
        description: 'Optional ClickHouse Cloud Management API key secret.',
        required: false,
      }),
    },
  }),
  actions: [
    pingAction,
    executeQueryAction,
    listDatabasesAction,
    listTablesAction,
    describeTableAction,
    showCreateTableAction,
    killQueryAction,
    cloudApiCallAction,
  ],
  triggers: [],
})
