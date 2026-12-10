import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

type DatabricksAuth = {
  workspaceUrl: string
  token: string
}

type DatabricksRequestOptions = {
  method?: string
  query?: JsonObject
  body?: unknown
  responseType?: 'json' | 'arrayBuffer'
}

const CUSTOM_API_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const
const MAX_INLINE_RESULT_BYTES = 25 * 1024 * 1024
const READ_ONLY_SQL_STARTERS = new Set(['DESC', 'DESCRIBE', 'EXPLAIN', 'LIST', 'SELECT', 'SHOW', 'VALUES', 'WITH'])
const MUTATING_SQL_KEYWORDS = [
  'ALTER',
  'ANALYZE',
  'CALL',
  'CACHE',
  'CLEAR',
  'CLONE',
  'COMMENT',
  'CONVERT',
  'COPY',
  'CREATE',
  'DELETE',
  'DROP',
  'EXECUTE',
  'EXPORT',
  'FSCK',
  'GENERATE',
  'GRANT',
  'IMPORT',
  'INSERT',
  'LOAD',
  'MERGE',
  'MSCK',
  'OPTIMIZE',
  'PUT',
  'REFRESH',
  'REMOVE',
  'REPAIR',
  'REPLACE',
  'RESTORE',
  'REVOKE',
  'SET',
  'SYNC',
  'TRUNCATE',
  'UNCACHE',
  'UPDATE',
  'USE',
  'VACUUM',
] as const

const PRIVATE_IPV4_RANGES = [
  /^10\./,
  /^127\./,
  /^169\.254\./,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
  /^192\.168\./,
  /^0\./,
]

function isRecord(value: unknown): value is JsonObject {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function authProps(auth: unknown): JsonObject {
  if (isRecord(auth) && isRecord(auth.props)) return auth.props
  return isRecord(auth) ? auth : {}
}

function normalizeWorkspaceUrl(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error('Databricks workspace URL is required.')
  }
  try {
    const url = new URL(value.trim())
    if (url.protocol !== 'https:') {
      throw new Error('Databricks workspace URL must start with https://.')
    }
    if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
      throw new Error('Databricks workspace URL must include only the workspace host, with no path, credentials, query parameters, or fragments.')
    }
    const hostname = url.hostname.toLowerCase()
    if (hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local')) {
      throw new Error('Databricks workspace URL must use a public workspace host, not a local host.')
    }
    if (hostname.startsWith('[') || hostname === '::1') {
      throw new Error('Databricks workspace URL must use a public workspace host, not a local IPv6 address.')
    }
    if (PRIVATE_IPV4_RANGES.some(range => range.test(hostname))) {
      throw new Error('Databricks workspace URL must use a public workspace host, not a private or local IPv4 address.')
    }
    return url.origin
  } catch (error) {
    if (error instanceof Error && error.message.includes('Databricks workspace URL')) throw error
    throw new Error('Databricks workspace URL must be a valid URL, for example https://dbc-123.cloud.databricks.com.')
  }
}

function databricksAuth(auth: unknown): DatabricksAuth {
  const props = authProps(auth)
  const token = props.token ?? props.accessToken ?? props.access_token ?? props.secret_text
  if (typeof token !== 'string' || !token.trim()) {
    throw new Error('Databricks personal access token is required.')
  }
  return {
    workspaceUrl: normalizeWorkspaceUrl(props.workspaceUrl),
    token: token.trim(),
  }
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

function databricksUrl(auth: DatabricksAuth, path: string, query?: JsonObject): URL {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`
  if (!normalizedPath.startsWith('/api/')) {
    throw new Error('Databricks API paths must start with /api/.')
  }
  if (/%(?:2e|2f|5c)/i.test(normalizedPath)) {
    throw new Error('Databricks API paths must not contain encoded dot, slash, or backslash characters.')
  }
  const url = new URL(`${auth.workspaceUrl}${normalizedPath}`)
  if (!url.pathname.startsWith('/api/')) {
    throw new Error('Databricks API path escaped the /api/ boundary after URL normalization.')
  }
  appendQuery(url, query)
  return url
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

function databricksErrorMessage(payload: unknown, fallback: string): string {
  if (!isRecord(payload)) return fallback
  const message = payload.message ?? payload.error ?? payload.errorMessage
  const code = payload.error_code ?? payload.errorCode
  return [code, message].filter(value => typeof value === 'string' && value).join(': ') || fallback
}

async function readJsonResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: true, status: response.status }
  const contentType = response.headers.get('content-type') ?? ''
  if (contentType.includes('json') || contentType.includes('+json')) return parseJson(text)
  return text
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunkSize = 0x8000
  for (let index = 0; index < bytes.length; index += chunkSize) {
    const chunk = bytes.subarray(index, index + chunkSize)
    for (let offset = 0; offset < chunk.length; offset += 1) {
      binary += String.fromCharCode(chunk[offset])
    }
  }
  return btoa(binary)
}

function filenameFromDisposition(value: string | null): string | undefined {
  if (!value) return undefined
  const utf8 = /filename\*=UTF-8''([^;]+)/i.exec(value)
  if (utf8?.[1]) return decodeURIComponent(utf8[1].trim().replace(/^"|"$/g, ''))
  const basic = /filename=([^;]+)/i.exec(value)
  return basic?.[1]?.trim().replace(/^"|"$/g, '') || undefined
}

async function databricksRequest(authInput: unknown, path: string, options: DatabricksRequestOptions = {}): Promise<unknown> {
  const auth = databricksAuth(authInput)
  const method = (options.method ?? 'GET').toUpperCase()
  const hasRequestBody = options.body !== undefined && method !== 'GET' && method !== 'HEAD'
  const response = await fetch(databricksUrl(auth, path, options.query).toString(), {
    method,
    headers: {
      Authorization: `Bearer ${auth.token}`,
      Accept: options.responseType === 'arrayBuffer' ? '*/*' : 'application/json',
      ...(hasRequestBody ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(hasRequestBody ? { body: JSON.stringify(options.body) } : {}),
  })

  if (options.responseType === 'arrayBuffer') {
    if (!response.ok) {
      const payload = await readJsonResponse(response)
      throw new Error(`Databricks API error (${response.status}): ${databricksErrorMessage(payload, String(payload || response.statusText))}`)
    }
    const bytes = new Uint8Array(await response.arrayBuffer())
    return {
      contentBase64: bytesToBase64(bytes),
      contentType: response.headers.get('content-type') ?? 'application/octet-stream',
      fileName: filenameFromDisposition(response.headers.get('content-disposition')),
      sizeBytes: bytes.length,
    }
  }

  const payload = await readJsonResponse(response)
  if (!response.ok) {
    throw new Error(`Databricks API error (${response.status}): ${databricksErrorMessage(payload, String(payload || response.statusText))}`)
  }
  return payload
}

function compact(value: JsonObject): JsonObject {
  const result: JsonObject = {}
  for (const [key, entry] of Object.entries(value)) {
    if (!hasValue(entry)) continue
    if (Array.isArray(entry) && entry.length === 0) continue
    if (isRecord(entry) && Object.keys(entry).length === 0) continue
    result[key] = entry
  }
  return result
}

function encodePathPart(value: unknown, name: string): string {
  if (!hasValue(value)) throw new Error(`${name} is required.`)
  const segment = String(value).trim()
  if (segment === '.' || segment === '..' || /[\/\\?#\0]/.test(segment)) {
    throw new Error(`${name} must be a single path segment without slash, backslash, query, fragment, or dot-segment values.`)
  }
  return encodeURIComponent(segment)
}

function clampInteger(value: unknown, fallback: number, min: number, max: number): number {
  const numeric = Number(value ?? fallback)
  if (!Number.isFinite(numeric)) return fallback
  return Math.max(min, Math.min(max, Math.trunc(numeric)))
}

function parseJsonProp(value: unknown, name: string): unknown {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value !== 'string') return value
  try {
    return JSON.parse(value)
  } catch {
    throw new Error(`${name} must be valid JSON.`)
  }
}

function parseObjectProp(value: unknown, name: string): JsonObject | undefined {
  const parsed = parseJsonProp(value, name)
  if (parsed === undefined) return undefined
  if (!isRecord(parsed)) throw new Error(`${name} must be a JSON object.`)
  return parsed
}

function parseArrayProp(value: unknown, name: string): unknown[] | undefined {
  const parsed = parseJsonProp(value, name)
  if (parsed === undefined) return undefined
  if (!Array.isArray(parsed)) throw new Error(`${name} must be a JSON array.`)
  return parsed
}

function databricksRows(value: unknown): unknown[] {
  if (Array.isArray(value)) return value
  if (isRecord(value)) {
    for (const key of ['runs', 'jobs', 'items', 'data']) {
      const rows = value[key]
      if (Array.isArray(rows)) return rows
    }
  }
  return []
}

function databricksRunId(value: unknown): string | undefined {
  if (!isRecord(value)) return undefined
  const id = value.run_id ?? value.runId ?? value.id
  return hasValue(id) ? String(id) : undefined
}

function databricksRunSignature(value: unknown): string {
  if (!isRecord(value)) return JSON.stringify(value)
  const state = isRecord(value.state) ? value.state : {}
  const status = isRecord(value.status) ? value.status : {}
  return JSON.stringify({
    runId: value.run_id ?? value.runId ?? value.id,
    jobId: value.job_id ?? value.jobId,
    lifeCycleState: state.life_cycle_state ?? status.state,
    resultState: state.result_state ?? status.termination_details,
    stateMessage: state.state_message ?? status.message,
    startTime: value.start_time ?? value.startTime,
    endTime: value.end_time ?? value.endTime,
  })
}

function normalizeWorkspacePath(value: unknown, name = 'Workspace path'): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${name} is required.`)
  const path = value.trim()
  if (!path.startsWith('/')) throw new Error(`${name} must start with /.`)
  if (path.includes('\0')) throw new Error(`${name} must not include null bytes.`)
  return path
}

function stripSqlCommentsAndStrings(sql: string): string {
  let output = ''
  let index = 0
  let quote: "'" | '"' | '`' | undefined
  while (index < sql.length) {
    const char = sql[index]
    const next = sql[index + 1]
    if (quote) {
      if (char === quote) {
        if (next === quote) {
          index += 2
          continue
        }
        quote = undefined
      }
      output += ' '
      index += 1
      continue
    }
    if (char === '-' && next === '-') {
      while (index < sql.length && sql[index] !== '\n') index += 1
      output += ' '
      continue
    }
    if (char === '/' && next === '*') {
      index += 2
      while (index < sql.length && !(sql[index] === '*' && sql[index + 1] === '/')) index += 1
      index += 2
      output += ' '
      continue
    }
    if (char === '\'' || char === '"' || char === '`') {
      quote = char
      output += ' '
      index += 1
      continue
    }
    output += char
    index += 1
  }
  return output
}

function assertReadOnlySql(statement: string, allowNonReadOnlySql?: boolean): void {
  if (allowNonReadOnlySql) return
  const normalized = stripSqlCommentsAndStrings(statement).trim().replace(/;+$/, '').toUpperCase()
  if (!normalized) throw new Error('SQL statement is required.')
  if (normalized.includes(';')) {
    throw new Error('Multiple SQL statements are blocked by default. Enable Allow Non-Read-Only SQL only when you intentionally need this.')
  }
  const firstKeyword = /^\s*([A-Z]+)/.exec(normalized)?.[1]
  if (!firstKeyword || !READ_ONLY_SQL_STARTERS.has(firstKeyword)) {
    throw new Error('Only read-only SQL is allowed by default. Enable Allow Non-Read-Only SQL for DDL, DML, admin, or procedural statements.')
  }
  if (['DESC', 'DESCRIBE', 'EXPLAIN', 'LIST', 'SHOW', 'VALUES'].includes(firstKeyword)) return
  for (const keyword of MUTATING_SQL_KEYWORDS) {
    if (new RegExp(`\\b${keyword}\\b`).test(normalized)) {
      throw new Error(`SQL keyword ${keyword} is blocked by the default read-only guard. Enable Allow Non-Read-Only SQL only when intentional.`)
    }
  }
}

function normalizeCustomApiPath(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error('Custom API path is required.')
  const path = value.trim()
  if (/^https?:\/\//i.test(path) || path.startsWith('//')) {
    throw new Error('Custom API path must be a relative Databricks path, not a full URL.')
  }
  if (!path.startsWith('/api/')) {
    throw new Error('Custom API path must start with /api/.')
  }
  if (path.includes('\\') || path.includes('?') || path.includes('#')) {
    throw new Error('Custom API path must not include backslashes, query strings, or fragments. Use Query Parameters instead.')
  }
  if (path.includes('%')) {
    throw new Error('Custom API path must not include percent-encoded characters. Pass plain path segments and use Query Parameters separately.')
  }
  if (path.split('/').includes('..')) {
    throw new Error('Custom API path must not include .. path segments.')
  }
  return path
}

async function validateDatabricksConnection(auth: unknown): Promise<unknown> {
  return databricksRequest(auth, '/api/2.0/workspace/get-status', {
    query: { path: '/' },
  })
}

function pageSizeProperty(defaultValue = 50, max = 1000) {
  return Property.Number({
    displayName: 'Page Size',
    description: `Maximum number of records to request, clamped to ${max}.`,
    required: false,
    defaultValue,
  })
}

function pageTokenProperty() {
  return Property.ShortText({
    displayName: 'Page Token',
    description: 'Pagination token returned by a previous Databricks response.',
    required: false,
  })
}

const databricksAuthProperty = PieceAuth.CustomAuth({
  displayName: 'Databricks Credentials',
  description: 'Use a Databricks workspace URL and personal access token. OAuth is intentionally not used by this integration.',
  required: true,
  props: {
    workspaceUrl: Property.ShortText({
      displayName: 'Workspace URL',
      description: 'Your Databricks workspace host, for example https://dbc-123.cloud.databricks.com or https://adb-123.azuredatabricks.net.',
      required: true,
    }),
    token: PieceAuth.SecretText({
      displayName: 'Personal Access Token',
      description: 'Databricks token with the workspace, SQL, Jobs, or Unity Catalog permissions needed by enabled actions.',
      required: true,
    }),
  },
  validate: async ({ auth }) => {
    try {
      await validateDatabricksConnection(auth)
      return { valid: true }
    } catch (error) {
      return {
        valid: false,
        error: `Failed to validate Databricks credentials with the Workspace API 2.0: ${error instanceof Error ? error.message : 'Unknown error'}`,
      }
    }
  },
})

const validateConnectionAction = createAction({
  name: 'validate_connection',
  displayName: 'Validate Connection',
  description: 'Validate credentials with a low-impact Databricks Workspace API 2.0 get-status request on the workspace root.',
  requireAuth: true,
  props: {},
  async run(context) {
    return validateDatabricksConnection(context.auth)
  },
})

const executeSqlStatementAction = createAction({
  name: 'execute_sql_statement',
  displayName: 'Execute SQL Statement',
  description: 'Execute a Databricks SQL Statement Execution API 2.0 request against a SQL warehouse. SQL is read-only by default so agents do not mutate data unless explicitly allowed.',
  requireAuth: true,
  props: {
    warehouseId: Property.ShortText({ displayName: 'SQL Warehouse ID', required: true }),
    statement: Property.LongText({
      displayName: 'SQL Statement',
      description: 'Read-only SQL such as SELECT, WITH, SHOW, DESCRIBE, EXPLAIN, LIST, or VALUES is allowed by default.',
      required: true,
    }),
    catalog: Property.ShortText({ displayName: 'Catalog', required: false }),
    schema: Property.ShortText({ displayName: 'Schema', required: false }),
    parameters: Property.Json({
      displayName: 'Statement Parameters',
      description: 'Optional Databricks statement parameters JSON array.',
      required: false,
    }),
    rowLimit: Property.Number({ displayName: 'Row Limit', description: 'Maximum inline rows to return.', required: false, defaultValue: 1000 }),
    byteLimit: Property.Number({
      displayName: 'Byte Limit',
      description: 'Optional result byte limit for inline results, clamped to Databricks 25 MiB maximum.',
      required: false,
    }),
    waitTimeout: Property.StaticDropdown({
      displayName: 'Wait Timeout',
      description: 'How long Databricks should wait before returning a pending statement response.',
      required: false,
      defaultValue: '10s',
      options: {
        options: [
          { label: 'No Wait (0s)', value: '0s' },
          { label: '5 seconds', value: '5s' },
          { label: '10 seconds', value: '10s' },
          { label: '30 seconds', value: '30s' },
          { label: '50 seconds', value: '50s' },
        ],
      },
    }),
    onWaitTimeout: Property.StaticDropdown({
      displayName: 'On Wait Timeout',
      required: false,
      defaultValue: 'CONTINUE',
      options: {
        options: [
          { label: 'Continue Running', value: 'CONTINUE' },
          { label: 'Cancel Statement', value: 'CANCEL' },
        ],
      },
    }),
    disposition: Property.StaticDropdown({
      displayName: 'Result Disposition',
      required: false,
      defaultValue: 'INLINE',
      options: {
        options: [
          { label: 'Inline', value: 'INLINE' },
          { label: 'External Links', value: 'EXTERNAL_LINKS' },
        ],
      },
    }),
    format: Property.StaticDropdown({
      displayName: 'Result Format',
      required: false,
      defaultValue: 'JSON_ARRAY',
      options: {
        options: [
          { label: 'JSON Array', value: 'JSON_ARRAY' },
          { label: 'CSV', value: 'CSV' },
          { label: 'Arrow Stream', value: 'ARROW_STREAM' },
        ],
      },
    }),
    allowNonReadOnlySql: Property.Checkbox({
      displayName: 'Allow Non-Read-Only SQL',
      description: 'Required for DDL, DML, admin, multi-statement, or procedural SQL. Leave off for normal agent read queries.',
      required: false,
      defaultValue: false,
    }),
  },
  async run(context) {
    const props = context.propsValue as {
      warehouseId: string
      statement: string
      catalog?: string
      schema?: string
      parameters?: unknown
      rowLimit?: number
      byteLimit?: number
      waitTimeout?: string
      onWaitTimeout?: string
      disposition?: string
      format?: string
      allowNonReadOnlySql?: boolean
    }
    assertReadOnlySql(props.statement, props.allowNonReadOnlySql)
    const parameters = parseArrayProp(props.parameters, 'Statement Parameters')
    const disposition = props.disposition || 'INLINE'
    const format = props.format || 'JSON_ARRAY'
    if (disposition === 'INLINE' && format !== 'JSON_ARRAY') {
      throw new Error('Databricks INLINE results only support JSON_ARRAY format. Use EXTERNAL_LINKS for CSV or ARROW_STREAM.')
    }
    return databricksRequest(context.auth, '/api/2.0/sql/statements', {
      method: 'POST',
      body: compact({
        warehouse_id: props.warehouseId,
        statement: props.statement,
        catalog: props.catalog,
        schema: props.schema,
        parameters,
        row_limit: clampInteger(props.rowLimit, 1000, 1, 100000),
        byte_limit: props.byteLimit === undefined ? undefined : clampInteger(props.byteLimit, 1024, 1024, MAX_INLINE_RESULT_BYTES),
        wait_timeout: props.waitTimeout || '10s',
        on_wait_timeout: props.onWaitTimeout || 'CONTINUE',
        disposition,
        format,
      }),
    })
  },
})

const getSqlStatementAction = createAction({
  name: 'get_sql_statement',
  displayName: 'Get SQL Statement',
  description: 'Get status, manifest, and the first result chunk for a Databricks SQL Statement Execution API 2.0 statement.',
  requireAuth: true,
  props: {
    statementId: Property.ShortText({ displayName: 'Statement ID', required: true }),
  },
  async run(context) {
    const { statementId } = context.propsValue as { statementId: string }
    return databricksRequest(context.auth, `/api/2.0/sql/statements/${encodePathPart(statementId, 'Statement ID')}`)
  },
})

const getSqlResultChunkAction = createAction({
  name: 'get_sql_result_chunk',
  displayName: 'Get SQL Result Chunk',
  description: 'Fetch a specific result chunk from a completed Databricks SQL Statement Execution API 2.0 statement.',
  requireAuth: true,
  props: {
    statementId: Property.ShortText({ displayName: 'Statement ID', required: true }),
    chunkIndex: Property.Number({ displayName: 'Chunk Index', required: true, defaultValue: 0 }),
  },
  async run(context) {
    const { statementId, chunkIndex } = context.propsValue as { statementId: string; chunkIndex: number }
    return databricksRequest(
      context.auth,
      `/api/2.0/sql/statements/${encodePathPart(statementId, 'Statement ID')}/result/chunks/${clampInteger(chunkIndex, 0, 0, Number.MAX_SAFE_INTEGER)}`,
    )
  },
})

const cancelSqlStatementAction = createAction({
  name: 'cancel_sql_statement',
  displayName: 'Cancel SQL Statement',
  description: 'Cancel a running Databricks SQL Statement Execution API 2.0 statement and poll get_sql_statement for the terminal state.',
  requireAuth: true,
  props: {
    statementId: Property.ShortText({ displayName: 'Statement ID', required: true }),
  },
  async run(context) {
    const { statementId } = context.propsValue as { statementId: string }
    return databricksRequest(context.auth, `/api/2.0/sql/statements/${encodePathPart(statementId, 'Statement ID')}/cancel`, {
      method: 'POST',
    })
  },
})

const listJobsAction = createAction({
  name: 'list_jobs',
  displayName: 'List Jobs',
  description: 'List Databricks Jobs API 2.2 jobs visible to the token, with pagination fields preserved for agents.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name Filter', description: 'Optional job name filter.', required: false }),
    pageSize: pageSizeProperty(25, 100),
    pageToken: pageTokenProperty(),
    expandTasks: Property.Checkbox({ displayName: 'Expand Tasks', description: 'Include task arrays when Databricks returns them.', required: false, defaultValue: false }),
  },
  async run(context) {
    const { name, pageSize, pageToken, expandTasks } = context.propsValue as {
      name?: string
      pageSize?: number
      pageToken?: string
      expandTasks?: boolean
    }
    return databricksRequest(context.auth, '/api/2.2/jobs/list', {
      query: compact({
        name,
        limit: clampInteger(pageSize, 25, 1, 100),
        page_token: pageToken,
        expand_tasks: Boolean(expandTasks),
      }),
    })
  },
})

const getJobAction = createAction({
  name: 'get_job',
  displayName: 'Get Job',
  description: 'Get a single Databricks Jobs API 2.2 job definition by job_id.',
  requireAuth: true,
  props: {
    jobId: Property.ShortText({ displayName: 'Job ID', required: true }),
    pageToken: pageTokenProperty(),
  },
  async run(context) {
    const { jobId, pageToken } = context.propsValue as { jobId: string; pageToken?: string }
    return databricksRequest(context.auth, '/api/2.2/jobs/get', {
      query: compact({
        job_id: jobId,
        page_token: pageToken,
      }),
    })
  },
})

const runJobNowAction = createAction({
  name: 'run_job_now',
  displayName: 'Run Job Now',
  description: 'Trigger an existing Databricks job with Jobs API 2.2 run-now and return the run_id. Requires explicit confirmation so agents do not start compute accidentally.',
  requireAuth: true,
  props: {
    jobId: Property.ShortText({ displayName: 'Job ID', required: true }),
    confirmRun: Property.Checkbox({
      displayName: 'Confirm Job Run',
      description: 'Required to intentionally start a Databricks job run.',
      required: true,
      defaultValue: false,
    }),
    idempotencyToken: Property.ShortText({
      displayName: 'Idempotency Token',
      description: 'Optional token to prevent duplicate runs across retries.',
      required: false,
    }),
    jobParameters: Property.Object({ displayName: 'Job Parameters', description: 'Key/value parameters for jobs using task parameter pushdown.', required: false }),
    onlyTaskKeys: Property.Json({
      displayName: 'Only Task Keys',
      description: 'Optional JSON array of task keys to run. Leave blank to run all tasks in the job.',
      required: false,
    }),
    performanceTarget: Property.StaticDropdown({
      displayName: 'Performance Target',
      description: 'Optional serverless performance mode for this run.',
      required: false,
      options: {
        options: [
          { label: 'Standard', value: 'STANDARD' },
          { label: 'Performance Optimized', value: 'PERFORMANCE_OPTIMIZED' },
        ],
      },
    }),
    pipelineParams: Property.Object({ displayName: 'Pipeline Parameters', required: false }),
    queueEnabled: Property.Checkbox({
      displayName: 'Enable Queue',
      description: 'Optional run queue setting. Leave blank to use the job default.',
      required: false,
    }),
  },
  async run(context) {
    const props = context.propsValue as {
      jobId: string
      confirmRun?: boolean
      idempotencyToken?: string
      jobParameters?: unknown
      onlyTaskKeys?: unknown
      performanceTarget?: string
      pipelineParams?: unknown
      queueEnabled?: boolean
    }
    if (!props.confirmRun) throw new Error('Confirm Job Run is required before starting a Databricks job.')
    return databricksRequest(context.auth, '/api/2.2/jobs/run-now', {
      method: 'POST',
      body: compact({
        job_id: props.jobId,
        idempotency_token: props.idempotencyToken,
        job_parameters: parseObjectProp(props.jobParameters, 'Job Parameters'),
        only: parseArrayProp(props.onlyTaskKeys, 'Only Task Keys'),
        performance_target: props.performanceTarget,
        pipeline_params: parseObjectProp(props.pipelineParams, 'Pipeline Parameters'),
        queue: props.queueEnabled === undefined ? undefined : { enabled: Boolean(props.queueEnabled) },
      }),
    })
  },
})

const cancelJobRunAction = createAction({
  name: 'cancel_job_run',
  displayName: 'Cancel Job Run',
  description: 'Cancel a Databricks Jobs API 2.2 job run or task run. Requires explicit confirmation because cancellation changes run state.',
  requireAuth: true,
  props: {
    runId: Property.ShortText({ displayName: 'Run ID', required: true }),
    confirmCancel: Property.Checkbox({
      displayName: 'Confirm Cancellation',
      description: 'Required to intentionally cancel a Databricks run.',
      required: true,
      defaultValue: false,
    }),
  },
  async run(context) {
    const { runId, confirmCancel } = context.propsValue as { runId: string; confirmCancel?: boolean }
    if (!confirmCancel) throw new Error('Confirm Cancellation is required before canceling a Databricks run.')
    return databricksRequest(context.auth, '/api/2.2/jobs/runs/cancel', {
      method: 'POST',
      body: { run_id: runId },
    })
  },
})

const listJobRunsAction = createAction({
  name: 'list_job_runs',
  displayName: 'List Job Runs',
  description: 'List Databricks Jobs API 2.2 runs in descending start-time order for monitoring and pagination.',
  requireAuth: true,
  props: {
    jobId: Property.ShortText({ displayName: 'Job ID', required: false }),
    activeOnly: Property.Checkbox({ displayName: 'Active Only', required: false, defaultValue: false }),
    completedOnly: Property.Checkbox({ displayName: 'Completed Only', required: false, defaultValue: false }),
    runType: Property.StaticDropdown({
      displayName: 'Run Type',
      required: false,
      options: {
        options: [
          { label: 'Any', value: '' },
          { label: 'Job Run', value: 'JOB_RUN' },
          { label: 'Submit Run', value: 'SUBMIT_RUN' },
          { label: 'Workflow Run', value: 'WORKFLOW_RUN' },
        ],
      },
    }),
    startTimeFromMs: Property.ShortText({ displayName: 'Start Time From (ms)', description: 'Unix epoch milliseconds.', required: false }),
    startTimeToMs: Property.ShortText({ displayName: 'Start Time To (ms)', description: 'Unix epoch milliseconds.', required: false }),
    pageSize: pageSizeProperty(25, 100),
    pageToken: pageTokenProperty(),
    expandTasks: Property.Checkbox({ displayName: 'Expand Tasks', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as {
      jobId?: string
      activeOnly?: boolean
      completedOnly?: boolean
      runType?: string
      startTimeFromMs?: string
      startTimeToMs?: string
      pageSize?: number
      pageToken?: string
      expandTasks?: boolean
    }
    if (props.activeOnly && props.completedOnly) throw new Error('Active Only and Completed Only cannot both be enabled.')
    return databricksRequest(context.auth, '/api/2.2/jobs/runs/list', {
      query: compact({
        job_id: props.jobId,
        active_only: Boolean(props.activeOnly),
        completed_only: Boolean(props.completedOnly),
        run_type: props.runType,
        start_time_from: props.startTimeFromMs,
        start_time_to: props.startTimeToMs,
        limit: clampInteger(props.pageSize, 25, 1, 100),
        page_token: props.pageToken,
        expand_tasks: Boolean(props.expandTasks),
      }),
    })
  },
})

const getJobRunAction = createAction({
  name: 'get_job_run',
  displayName: 'Get Job Run',
  description: 'Get Databricks Jobs API 2.2 run metadata for a job run or task run.',
  requireAuth: true,
  props: {
    runId: Property.ShortText({ displayName: 'Run ID', required: true }),
    includeHistory: Property.Checkbox({ displayName: 'Include History', required: false, defaultValue: false }),
    pageToken: pageTokenProperty(),
  },
  async run(context) {
    const { runId, includeHistory, pageToken } = context.propsValue as { runId: string; includeHistory?: boolean; pageToken?: string }
    return databricksRequest(context.auth, '/api/2.2/jobs/runs/get', {
      query: compact({
        run_id: runId,
        include_history: Boolean(includeHistory),
        page_token: pageToken,
      }),
    })
  },
})

const getJobRunOutputAction = createAction({
  name: 'get_job_run_output',
  displayName: 'Get Job Run Output',
  description: 'Retrieve output and metadata for a single Databricks Jobs API 2.2 task run. Databricks returns only the first 5 MB of notebook output and logs.',
  requireAuth: true,
  props: {
    runId: Property.ShortText({ displayName: 'Run ID', required: true }),
  },
  async run(context) {
    const { runId } = context.propsValue as { runId: string }
    return databricksRequest(context.auth, '/api/2.2/jobs/runs/get-output', {
      query: { run_id: runId },
    })
  },
})

const listCatalogsAction = createAction({
  name: 'list_catalogs',
  displayName: 'List Catalogs',
  description: 'List Unity Catalog catalogs using Databricks Unity Catalog API 2.1.',
  requireAuth: true,
  props: {
    pageSize: pageSizeProperty(50, 1000),
    pageToken: pageTokenProperty(),
    includeBrowse: Property.Checkbox({ displayName: 'Include Browse', description: 'Ask Databricks to include objects visible through browse permissions when supported.', required: false, defaultValue: false }),
  },
  async run(context) {
    const { pageSize, pageToken, includeBrowse } = context.propsValue as { pageSize?: number; pageToken?: string; includeBrowse?: boolean }
    return databricksRequest(context.auth, '/api/2.1/unity-catalog/catalogs', {
      query: compact({
        max_results: clampInteger(pageSize, 50, 1, 1000),
        page_token: pageToken,
        include_browse: Boolean(includeBrowse),
      }),
    })
  },
})

const getCatalogAction = createAction({
  name: 'get_catalog',
  displayName: 'Get Catalog',
  description: 'Get one Unity Catalog catalog by name using Databricks Unity Catalog API 2.1.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Catalog Name', required: true }),
    includeBrowse: Property.Checkbox({ displayName: 'Include Browse', description: 'Include objects visible through browse permissions when supported.', required: false, defaultValue: false }),
  },
  async run(context) {
    const { name, includeBrowse } = context.propsValue as { name: string; includeBrowse?: boolean }
    return databricksRequest(context.auth, `/api/2.1/unity-catalog/catalogs/${encodePathPart(name, 'Catalog Name')}`, {
      query: { include_browse: Boolean(includeBrowse) },
    })
  },
})

const listSchemasAction = createAction({
  name: 'list_schemas',
  displayName: 'List Schemas',
  description: 'List schemas under a Unity Catalog catalog using Databricks Unity Catalog API 2.1.',
  requireAuth: true,
  props: {
    catalogName: Property.ShortText({ displayName: 'Catalog Name', required: true }),
    pageSize: pageSizeProperty(50, 1000),
    pageToken: pageTokenProperty(),
    includeBrowse: Property.Checkbox({ displayName: 'Include Browse', required: false, defaultValue: false }),
  },
  async run(context) {
    const { catalogName, pageSize, pageToken, includeBrowse } = context.propsValue as {
      catalogName: string
      pageSize?: number
      pageToken?: string
      includeBrowse?: boolean
    }
    return databricksRequest(context.auth, '/api/2.1/unity-catalog/schemas', {
      query: compact({
        catalog_name: catalogName,
        max_results: clampInteger(pageSize, 50, 1, 1000),
        page_token: pageToken,
        include_browse: Boolean(includeBrowse),
      }),
    })
  },
})

const getSchemaAction = createAction({
  name: 'get_schema',
  displayName: 'Get Schema',
  description: 'Get a Unity Catalog schema by full name, for example main.default.',
  requireAuth: true,
  props: {
    fullName: Property.ShortText({ displayName: 'Full Schema Name', description: 'catalog.schema', required: true }),
    includeBrowse: Property.Checkbox({ displayName: 'Include Browse', description: 'Include objects visible through browse permissions when supported.', required: false, defaultValue: false }),
  },
  async run(context) {
    const { fullName, includeBrowse } = context.propsValue as { fullName: string; includeBrowse?: boolean }
    return databricksRequest(context.auth, `/api/2.1/unity-catalog/schemas/${encodePathPart(fullName, 'Full Schema Name')}`, {
      query: { include_browse: Boolean(includeBrowse) },
    })
  },
})

const listTablesAction = createAction({
  name: 'list_tables',
  displayName: 'List Tables',
  description: 'List tables and views under a Unity Catalog schema using Databricks Unity Catalog API 2.1.',
  requireAuth: true,
  props: {
    catalogName: Property.ShortText({ displayName: 'Catalog Name', required: true }),
    schemaName: Property.ShortText({ displayName: 'Schema Name', required: true }),
    pageSize: pageSizeProperty(50, 1000),
    pageToken: pageTokenProperty(),
    includeManifestCapabilities: Property.Checkbox({ displayName: 'Include Manifest Capabilities', required: false, defaultValue: false }),
    includeBrowse: Property.Checkbox({ displayName: 'Include Browse', required: false, defaultValue: false }),
    omitColumns: Property.Checkbox({ displayName: 'Omit Columns', description: 'Return lighter table metadata without column arrays when supported.', required: false, defaultValue: false }),
    omitProperties: Property.Checkbox({ displayName: 'Omit Properties', description: 'Return lighter table metadata without properties when supported.', required: false, defaultValue: false }),
    omitUsername: Property.Checkbox({ displayName: 'Omit Username', description: 'Return lighter table metadata without username fields when supported.', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as {
      catalogName: string
      schemaName: string
      pageSize?: number
      pageToken?: string
      includeManifestCapabilities?: boolean
      includeBrowse?: boolean
      omitColumns?: boolean
      omitProperties?: boolean
      omitUsername?: boolean
    }
    return databricksRequest(context.auth, '/api/2.1/unity-catalog/tables', {
      query: compact({
        catalog_name: props.catalogName,
        schema_name: props.schemaName,
        max_results: clampInteger(props.pageSize, 50, 1, 1000),
        page_token: props.pageToken,
        include_manifest_capabilities: Boolean(props.includeManifestCapabilities),
        include_browse: Boolean(props.includeBrowse),
        omit_columns: Boolean(props.omitColumns),
        omit_properties: Boolean(props.omitProperties),
        omit_username: Boolean(props.omitUsername),
      }),
    })
  },
})

const getTableAction = createAction({
  name: 'get_table',
  displayName: 'Get Table',
  description: 'Get a Unity Catalog table or view by full name, for example main.default.orders.',
  requireAuth: true,
  props: {
    fullName: Property.ShortText({ displayName: 'Full Table Name', description: 'catalog.schema.table', required: true }),
    includeDeltaMetadata: Property.Checkbox({ displayName: 'Include Delta Metadata', required: false, defaultValue: false }),
    includeManifestCapabilities: Property.Checkbox({ displayName: 'Include Manifest Capabilities', required: false, defaultValue: false }),
    includeBrowse: Property.Checkbox({ displayName: 'Include Browse', description: 'Include objects visible through browse permissions when supported.', required: false, defaultValue: false }),
  },
  async run(context) {
    const { fullName, includeDeltaMetadata, includeManifestCapabilities, includeBrowse } = context.propsValue as {
      fullName: string
      includeDeltaMetadata?: boolean
      includeManifestCapabilities?: boolean
      includeBrowse?: boolean
    }
    return databricksRequest(context.auth, `/api/2.1/unity-catalog/tables/${encodePathPart(fullName, 'Full Table Name')}`, {
      query: compact({
        include_delta_metadata: Boolean(includeDeltaMetadata),
        include_manifest_capabilities: Boolean(includeManifestCapabilities),
        include_browse: Boolean(includeBrowse),
      }),
    })
  },
})

const listTableSummariesAction = createAction({
  name: 'list_table_summaries',
  displayName: 'List Table Summaries',
  description: 'List compact Unity Catalog table summaries using Databricks Unity Catalog API 2.1.',
  requireAuth: true,
  props: {
    catalogName: Property.ShortText({ displayName: 'Catalog Name', required: true }),
    schemaNamePattern: Property.ShortText({ displayName: 'Schema Name Pattern', required: false }),
    tableNamePattern: Property.ShortText({ displayName: 'Table Name Pattern', required: false }),
    pageSize: pageSizeProperty(50, 1000),
    pageToken: pageTokenProperty(),
    includeManifestCapabilities: Property.Checkbox({ displayName: 'Include Manifest Capabilities', required: false, defaultValue: false }),
  },
  async run(context) {
    const { catalogName, schemaNamePattern, tableNamePattern, pageSize, pageToken, includeManifestCapabilities } = context.propsValue as {
      catalogName: string
      schemaNamePattern?: string
      tableNamePattern?: string
      pageSize?: number
      pageToken?: string
      includeManifestCapabilities?: boolean
    }
    return databricksRequest(context.auth, '/api/2.1/unity-catalog/table-summaries', {
      query: compact({
        catalog_name: catalogName,
        schema_name_pattern: schemaNamePattern,
        table_name_pattern: tableNamePattern,
        max_results: clampInteger(pageSize, 50, 1, 1000),
        page_token: pageToken,
        include_manifest_capabilities: Boolean(includeManifestCapabilities),
      }),
    })
  },
})

const listWorkspaceObjectsAction = createAction({
  name: 'list_workspace_objects',
  displayName: 'List Workspace Objects',
  description: 'List notebooks, directories, repos, and files under a workspace path using Databricks Workspace API 2.0.',
  requireAuth: true,
  props: {
    path: Property.ShortText({ displayName: 'Workspace Path', description: 'Workspace path such as /Users or /Shared.', required: true, defaultValue: '/' }),
    notebooksModifiedAfterMs: Property.ShortText({ displayName: 'Notebooks Modified After (ms)', description: 'Optional Unix epoch milliseconds filter for notebooks.', required: false }),
  },
  async run(context) {
    const { path, notebooksModifiedAfterMs } = context.propsValue as { path: string; notebooksModifiedAfterMs?: string }
    return databricksRequest(context.auth, '/api/2.0/workspace/list', {
      query: compact({
        path: normalizeWorkspacePath(path),
        notebooks_modified_after: notebooksModifiedAfterMs,
      }),
    })
  },
})

const getWorkspaceObjectStatusAction = createAction({
  name: 'get_workspace_object_status',
  displayName: 'Get Workspace Object Status',
  description: 'Get metadata for one workspace object with Databricks Workspace API 2.0 get-status.',
  requireAuth: true,
  props: {
    path: Property.ShortText({ displayName: 'Workspace Path', required: true }),
  },
  async run(context) {
    const { path } = context.propsValue as { path: string }
    return databricksRequest(context.auth, '/api/2.0/workspace/get-status', {
      query: { path: normalizeWorkspacePath(path) },
    })
  },
})

const exportWorkspaceObjectAction = createAction({
  name: 'export_workspace_object',
  displayName: 'Export Workspace Object',
  description: 'Export a Databricks workspace notebook or file with Workspace API 2.0. Direct downloads are returned as base64 content.',
  requireAuth: true,
  props: {
    path: Property.ShortText({ displayName: 'Workspace Path', required: true }),
    format: Property.StaticDropdown({
      displayName: 'Export Format',
      required: false,
      defaultValue: 'SOURCE',
      options: {
        options: [
          { label: 'Source', value: 'SOURCE' },
          { label: 'HTML', value: 'HTML' },
          { label: 'Jupyter', value: 'JUPYTER' },
          { label: 'DBC', value: 'DBC' },
          { label: 'R Markdown', value: 'R_MARKDOWN' },
          { label: 'Raw', value: 'RAW' },
          { label: 'Auto', value: 'AUTO' },
        ],
      },
    }),
    directDownload: Property.Checkbox({
      displayName: 'Direct Download',
      description: 'When enabled, returns base64 file content instead of the normal JSON content response.',
      required: false,
      defaultValue: false,
    }),
  },
  async run(context) {
    const { path, format, directDownload } = context.propsValue as { path: string; format?: string; directDownload?: boolean }
    return databricksRequest(context.auth, '/api/2.0/workspace/export', {
      query: compact({
        path: normalizeWorkspacePath(path),
        format: format || 'SOURCE',
        direct_download: Boolean(directDownload),
      }),
      responseType: directDownload ? 'arrayBuffer' : 'json',
    })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Call a Databricks REST API path on the configured workspace. Only relative /api/... paths are allowed; auth and headers are fixed by the connection.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: {
        options: CUSTOM_API_METHODS.map(method => ({ label: method, value: method })),
      },
    }),
    path: Property.ShortText({
      displayName: 'API Path',
      description: 'Relative Databricks path starting with /api/, for example /api/2.0/clusters/list. Do not include query strings.',
      required: true,
    }),
    queryParams: Property.Object({ displayName: 'Query Parameters', required: false }),
    body: Property.Json({ displayName: 'Request Body', description: 'JSON body for POST, PUT, PATCH, or DELETE requests.', required: false }),
    failsafe: Property.Checkbox({ displayName: 'No Error on Failure', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as {
      method: string
      path: string
      queryParams?: unknown
      body?: unknown
      failsafe?: boolean
    }
    const method = String(props.method || 'GET').toUpperCase()
    if (!CUSTOM_API_METHODS.includes(method as typeof CUSTOM_API_METHODS[number])) {
      throw new Error(`Unsupported Databricks HTTP method: ${method}`)
    }
    try {
      return await databricksRequest(context.auth, normalizeCustomApiPath(props.path), {
        method,
        query: parseObjectProp(props.queryParams, 'Query Parameters'),
        body: parseJsonProp(props.body, 'Request Body'),
      })
    } catch (error) {
      if (props.failsafe) return { error: error instanceof Error ? error.message : String(error) }
      throw error
    }
  },
})

const jobRunStateChangedTrigger = createTrigger({
  name: 'job_run_state_changed',
  displayName: 'Job Run State Changed',
  description: 'Triggers when a Databricks Jobs API run state changes.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    runId: Property.ShortText({ displayName: 'Run ID', required: true }),
    includeHistory: Property.Checkbox({ displayName: 'Include History', required: false, defaultValue: false }),
  },
  sampleData: {
    run_id: 123456789,
    job_id: 987654321,
    state: { life_cycle_state: 'TERMINATED', result_state: 'SUCCESS' },
  },
  async onEnable(context) {
    const { runId, includeHistory } = context.propsValue as { runId: string; includeHistory?: boolean }
    const run = await databricksRequest(context.auth, '/api/2.2/jobs/runs/get', {
      query: compact({
        run_id: runId,
        include_history: Boolean(includeHistory),
      }),
    })
    await context.store.put(`databricks:run:${runId}`, databricksRunSignature(run))
  },
  async onDisable(context) {
    const { runId } = context.propsValue as { runId: string }
    await context.store.delete(`databricks:run:${runId}`)
  },
  async run(context) {
    const { runId, includeHistory } = context.propsValue as { runId: string; includeHistory?: boolean }
    const run = await databricksRequest(context.auth, '/api/2.2/jobs/runs/get', {
      query: compact({
        run_id: runId,
        include_history: Boolean(includeHistory),
      }),
    })
    const key = `databricks:run:${runId}`
    const previous = (await context.store.get(key)) as string | null
    const signature = databricksRunSignature(run)
    if (previous !== signature) {
      await context.store.put(key, signature)
      return [run]
    }
    return []
  },
})

const latestJobRunFinishedTrigger = createTrigger({
  name: 'latest_job_run_finished',
  displayName: 'Latest Job Run Finished',
  description: 'Triggers when a Databricks job has a newly completed run.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    jobId: Property.ShortText({ displayName: 'Job ID', required: true }),
  },
  sampleData: {
    run_id: 123456789,
    job_id: 987654321,
    state: { life_cycle_state: 'TERMINATED', result_state: 'SUCCESS' },
  },
  async onEnable(context) {
    const { jobId } = context.propsValue as { jobId: string }
    const response = await databricksRequest(context.auth, '/api/2.2/jobs/runs/list', {
      query: {
        job_id: jobId,
        completed_only: true,
        limit: 25,
      },
    })
    const latest = databricksRows(response)[0]
    await context.store.put(`databricks:job:${jobId}:latest-finished`, databricksRunId(latest) ?? '')
  },
  async onDisable(context) {
    const { jobId } = context.propsValue as { jobId: string }
    await context.store.delete(`databricks:job:${jobId}:latest-finished`)
  },
  async run(context) {
    const { jobId } = context.propsValue as { jobId: string }
    const response = await databricksRequest(context.auth, '/api/2.2/jobs/runs/list', {
      query: {
        job_id: jobId,
        completed_only: true,
        limit: 25,
      },
    })
    const latest = databricksRows(response)[0]
    const latestId = databricksRunId(latest)
    if (!latestId) return []
    const key = `databricks:job:${jobId}:latest-finished`
    const previous = (await context.store.get(key)) as string | null
    if (previous !== latestId) {
      await context.store.put(key, latestId)
      return [latest]
    }
    return []
  },
})

export const databricks = createPiece({
  displayName: 'Databricks',
  description: 'Databricks workspace integration for SQL Statement Execution API 2.0, Jobs API 2.2, Unity Catalog API 2.1, and Workspace API 2.0.',
  logoUrl: 'https://weavz.io/integrations/databricks.svg',
  authors: [],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE, PieceCategory.DEVELOPER_TOOLS],
  auth: databricksAuthProperty,
  actions: [
    validateConnectionAction,
    executeSqlStatementAction,
    getSqlStatementAction,
    getSqlResultChunkAction,
    cancelSqlStatementAction,
    listJobsAction,
    getJobAction,
    runJobNowAction,
    cancelJobRunAction,
    listJobRunsAction,
    getJobRunAction,
    getJobRunOutputAction,
    listCatalogsAction,
    getCatalogAction,
    listSchemasAction,
    getSchemaAction,
    listTablesAction,
    getTableAction,
    listTableSummariesAction,
    listWorkspaceObjectsAction,
    getWorkspaceObjectStatusAction,
    exportWorkspaceObjectAction,
    customApiCallAction,
  ],
  triggers: [jobRunStateChangedTrigger, latestJobRunFinishedTrigger],
})
