import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BIGQUERY_BASE_URL = 'https://bigquery.googleapis.com/bigquery/v2'
const BIGQUERY_HOST = 'bigquery.googleapis.com'

type GoogleAuthValue = string | {
  access_token?: string
  accessToken?: string
  props?: GoogleAuthValue
}

type RequestOptions = {
  method?: string
  body?: unknown
  query?: Record<string, unknown>
  headers?: Record<string, unknown>
}

type BigQueryField = {
  name?: string
  type?: string
  mode?: string
  fields?: BigQueryField[]
}

type BigQuerySchema = {
  fields?: BigQueryField[]
}

type BigQueryRowsResponse = {
  rows?: Array<{ f?: Array<{ v?: unknown }> }>
  schema?: BigQuerySchema
  [key: string]: unknown
}

function getAccessToken(auth: unknown): string {
  const value = ((auth as { props?: GoogleAuthValue } | undefined)?.props ?? auth) as GoogleAuthValue | undefined
  if (typeof value === 'string') return value
  const token = value?.access_token ?? value?.accessToken
  if (!token) throw new Error('A Google BigQuery OAuth access token is required.')
  return token
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

function parseJsonProp(value: unknown, name: string): unknown {
  if (typeof value !== 'string') return value
  if (!value.trim()) return undefined
  try {
    return JSON.parse(value)
  } catch {
    throw new Error(`${name} must be valid JSON.`)
  }
}

function googleErrorMessage(payload: unknown): string | undefined {
  if (!payload || typeof payload !== 'object' || !('error' in payload)) return undefined
  const error = (payload as { error?: { message?: string; errors?: Array<{ reason?: string; message?: string }> } | string }).error
  if (typeof error === 'string') return error
  const details = error?.errors?.map(entry => [entry.reason, entry.message].filter(Boolean).join(': ')).filter(Boolean)
  return [error?.message, ...(details ?? [])].filter(Boolean).join(' | ') || undefined
}

function appendQuery(url: string, query?: Record<string, unknown>): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined || value === null || value === '') continue
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item !== undefined && item !== null && item !== '') params.append(key, String(item))
      }
      continue
    }
    params.set(key, String(value))
  }
  const qs = params.toString()
  if (!qs) return url
  return `${url}${url.includes('?') ? '&' : '?'}${qs}`
}

function apiUrl(path: string, query?: Record<string, unknown>): string {
  const fullPath = path.startsWith('/') ? path : `/${path}`
  return appendQuery(`${BIGQUERY_BASE_URL}${fullPath}`, query)
}

function encodePathPart(value: unknown, name: string): string {
  if (value === undefined || value === null || value === '') throw new Error(`${name} is required.`)
  return encodeURIComponent(String(value))
}

function compact(value: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {}
  for (const [key, entry] of Object.entries(value)) {
    if (entry === undefined || entry === null || entry === '') continue
    result[key] = entry
  }
  return result
}

function clampNumber(value: unknown, fallback: number, min: number, max: number): number {
  const numeric = Number(value ?? fallback)
  if (!Number.isFinite(numeric)) return fallback
  return Math.max(min, Math.min(max, Math.trunc(numeric)))
}

function validatePositiveIntegerString(value: string | undefined, name: string): string | undefined {
  if (value === undefined || value === '') return undefined
  if (!/^[1-9]\d*$/.test(value)) throw new Error(`${name} must be a positive integer string.`)
  return value
}

function stripLeadingSqlComments(sql: string): string {
  return sql
    .replace(/^\s*--.*(?:\n|$)/gm, '')
    .replace(/^\s*\/\*[\s\S]*?\*\//, '')
    .trim()
}

function looksLikeMutatingSql(sql: string): boolean {
  const normalized = stripLeadingSqlComments(sql).toUpperCase()
  return /\b(ALTER|CALL|CREATE|DELETE|DROP|EXPORT|GRANT|IMPORT|INSERT|LOAD|MERGE|REVOKE|TRUNCATE|UPDATE)\b/.test(normalized)
}

async function bigqueryRequest(auth: unknown, path: string, options: RequestOptions = {}) {
  const response = await fetch(apiUrl(path, options.query), {
    method: options.method ?? 'GET',
    headers: {
      Authorization: `Bearer ${getAccessToken(auth)}`,
      ...(options.body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...safeCustomHeaders(options.headers),
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  })

  const text = await response.text()
  const payload = text ? parseJson(text) : {}
  if (!response.ok) {
    const message = googleErrorMessage(payload) || text || response.statusText
    throw new Error(`Google BigQuery API error (${response.status}): ${message}`)
  }
  return payload
}

function normalizeCell(value: unknown, field?: BigQueryField): unknown {
  if (value === undefined || value === null) return null
  const type = field?.type?.toUpperCase()
  const mode = field?.mode?.toUpperCase()

  if (mode === 'REPEATED') {
    const repeated = Array.isArray(value) ? value : [value]
    return repeated.map(entry => {
      const cellValue = entry && typeof entry === 'object' && 'v' in entry ? (entry as { v?: unknown }).v : entry
      return normalizeCell(cellValue, { ...field, mode: undefined })
    })
  }

  if ((type === 'RECORD' || type === 'STRUCT') && field?.fields) {
    if (value && typeof value === 'object' && 'f' in value) {
      return flattenRow(value as { f?: Array<{ v?: unknown }> }, field.fields)
    }
    if (typeof value === 'object') return value
  }

  return value
}

function flattenRow(row: { f?: Array<{ v?: unknown }> }, fields?: BigQueryField[]): Record<string, unknown> {
  const result: Record<string, unknown> = {}
  const values = row.f ?? []
  for (let index = 0; index < values.length; index += 1) {
    const field = fields?.[index]
    const key = field?.name || `field_${index + 1}`
    result[key] = normalizeCell(values[index]?.v, field)
  }
  return result
}

function normalizeRowsResponse(response: unknown, schemaOverride?: BigQuerySchema) {
  if (!response || typeof response !== 'object') return response
  const typed = response as BigQueryRowsResponse
  const schema = schemaOverride ?? typed.schema
  if (!schema?.fields || !typed.rows) return response
  return {
    ...typed,
    rows: typed.rows.map(row => flattenRow(row, schema.fields)),
  }
}

function safeCustomHeaders(headers?: Record<string, unknown>): Record<string, string> {
  const blocked = new Set(['authorization', 'cookie', 'host', 'content-length'])
  const result: Record<string, string> = {}
  for (const [key, value] of Object.entries(headers ?? {})) {
    if (value === undefined || value === null || value === '') continue
    if (blocked.has(key.toLowerCase())) continue
    result[key] = String(value)
  }
  return result
}

function normalizeCustomBigQueryUrl(pathOrUrl: string, query?: Record<string, unknown>): string {
  const raw = String(pathOrUrl || '').trim()
  if (!raw) throw new Error('Path or URL is required.')

  let url: URL
  if (/^https?:\/\//i.test(raw)) {
    url = new URL(raw)
    if (url.protocol !== 'https:' || url.hostname !== BIGQUERY_HOST) {
      throw new Error('Custom API calls are restricted to https://bigquery.googleapis.com.')
    }
    if (url.pathname !== '/bigquery/v2' && !url.pathname.startsWith('/bigquery/v2/')) {
      throw new Error('Custom API calls must target BigQuery REST v2 paths under /bigquery/v2.')
    }
  } else {
    const path = raw.replace(/^\/?bigquery\/v2\/?/, '')
    url = new URL(apiUrl(path.startsWith('/') ? path : `/${path}`))
  }

  const mergedQuery = appendQuery(url.toString(), query)
  return mergedQuery
}

function ensureJsonArray(value: unknown, name: string): unknown[] {
  const parsed = parseJsonProp(value, name)
  if (!Array.isArray(parsed)) throw new Error(`${name} must be a JSON array.`)
  return parsed
}

const googleBigqueryAuth = PieceAuth.OAuth2({
  displayName: 'Google BigQuery Account',
  description: 'Connect a Google account with access to BigQuery projects, datasets, tables, jobs, and table data.',
  required: true,
  authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
  tokenUrl: 'https://oauth2.googleapis.com/token',
  scope: ['https://www.googleapis.com/auth/bigquery'],
  prompt: 'consent',
  extra: { access_type: 'offline' },
})

const projectIdProperty = Property.Dropdown({
  displayName: 'Project',
  description: 'Google Cloud project available to this BigQuery account.',
  required: true,
  auth: googleBigqueryAuth,
  refreshers: [],
  options: async ({ auth }) => {
    if (!auth) return { disabled: true, options: [], placeholder: 'Please connect your Google BigQuery account first' }
    try {
      const response = await bigqueryRequest(auth, '/projects', { query: { maxResults: 1000 } }) as {
        projects?: Array<{ friendlyName?: string; id?: string; projectReference?: { projectId?: string } }>
      }
      return {
        disabled: false,
        options: (response.projects ?? []).map(project => {
          const projectId = project.projectReference?.projectId ?? project.id ?? ''
          return {
            label: `${project.friendlyName || projectId} (${projectId})`,
            value: projectId,
          }
        }).filter(option => option.value),
      }
    } catch {
      return { disabled: true, options: [], placeholder: 'Failed to load BigQuery projects. Check IAM permissions.' }
    }
  },
})

const datasetIdProperty = Property.Dropdown({
  displayName: 'Dataset',
  required: true,
  auth: googleBigqueryAuth,
  refreshers: ['projectId'],
  options: async ({ auth, projectId }) => {
    if (!auth || !projectId) {
      return {
        disabled: true,
        options: [],
        placeholder: projectId ? 'Please connect your Google BigQuery account first' : 'Select a project first',
      }
    }
    try {
      const response = await bigqueryRequest(auth, `/projects/${encodePathPart(projectId, 'Project')}/datasets`, {
        query: { maxResults: 1000 },
      }) as { datasets?: Array<{ friendlyName?: string; datasetReference?: { datasetId?: string } }> }
      return {
        disabled: false,
        options: (response.datasets ?? []).map(dataset => {
          const datasetId = dataset.datasetReference?.datasetId ?? ''
          return {
            label: dataset.friendlyName ? `${dataset.friendlyName} (${datasetId})` : datasetId,
            value: datasetId,
          }
        }).filter(option => option.value),
      }
    } catch {
      return { disabled: true, options: [], placeholder: 'Failed to load datasets' }
    }
  },
})

const tableIdProperty = Property.Dropdown({
  displayName: 'Table',
  required: true,
  auth: googleBigqueryAuth,
  refreshers: ['projectId', 'datasetId'],
  options: async ({ auth, projectId, datasetId }) => {
    if (!auth || !projectId || !datasetId) {
      return {
        disabled: true,
        options: [],
        placeholder: datasetId ? 'Please connect your Google BigQuery account first' : 'Select a dataset first',
      }
    }
    try {
      const response = await bigqueryRequest(
        auth,
        `/projects/${encodePathPart(projectId, 'Project')}/datasets/${encodePathPart(datasetId, 'Dataset')}/tables`,
        { query: { maxResults: 1000 } },
      ) as { tables?: Array<{ friendlyName?: string; type?: string; tableReference?: { tableId?: string } }> }
      return {
        disabled: false,
        options: (response.tables ?? []).map(table => {
          const tableId = table.tableReference?.tableId ?? ''
          const suffix = table.type ? ` - ${table.type}` : ''
          return {
            label: table.friendlyName ? `${table.friendlyName} (${tableId})${suffix}` : `${tableId}${suffix}`,
            value: tableId,
          }
        }).filter(option => option.value),
      }
    } catch {
      return { disabled: true, options: [], placeholder: 'Failed to load tables' }
    }
  },
})

const pageSizeProperty = (defaultValue: number, max: number) => Property.Number({
  displayName: 'Max Results',
  description: `Maximum number of results to return. Capped at ${max}.`,
  required: false,
  defaultValue,
})

const listProjectsAction = createAction({
  name: 'list_projects',
  displayName: 'List Projects',
  description: 'List BigQuery projects available to the connected Google account.',
  auth: googleBigqueryAuth,
  props: {
    maxResults: pageSizeProperty(100, 1000),
    pageToken: Property.ShortText({ displayName: 'Page Token', required: false }),
  },
  async run(context) {
    const { maxResults, pageToken } = context.propsValue as { maxResults?: number; pageToken?: string }
    return bigqueryRequest(context.auth, '/projects', {
      query: compact({
        maxResults: clampNumber(maxResults, 100, 1, 1000),
        pageToken,
      }),
    })
  },
})

const listDatasetsAction = createAction({
  name: 'list_datasets',
  displayName: 'List Datasets',
  description: 'List datasets in a BigQuery project.',
  auth: googleBigqueryAuth,
  props: {
    projectId: projectIdProperty,
    all: Property.Checkbox({ displayName: 'Include Hidden Datasets', required: false, defaultValue: false }),
    maxResults: pageSizeProperty(100, 1000),
    pageToken: Property.ShortText({ displayName: 'Page Token', required: false }),
  },
  async run(context) {
    const { projectId, all, maxResults, pageToken } = context.propsValue as {
      projectId: string
      all?: boolean
      maxResults?: number
      pageToken?: string
    }
    return bigqueryRequest(context.auth, `/projects/${encodePathPart(projectId, 'Project')}/datasets`, {
      query: compact({
        all,
        maxResults: clampNumber(maxResults, 100, 1, 1000),
        pageToken,
      }),
    })
  },
})

const getDatasetAction = createAction({
  name: 'get_dataset',
  displayName: 'Get Dataset',
  description: 'Get metadata for a BigQuery dataset.',
  auth: googleBigqueryAuth,
  props: {
    projectId: projectIdProperty,
    datasetId: datasetIdProperty,
  },
  async run(context) {
    const { projectId, datasetId } = context.propsValue as { projectId: string; datasetId: string }
    return bigqueryRequest(
      context.auth,
      `/projects/${encodePathPart(projectId, 'Project')}/datasets/${encodePathPart(datasetId, 'Dataset')}`,
    )
  },
})

const listTablesAction = createAction({
  name: 'list_tables',
  displayName: 'List Tables',
  description: 'List tables, views, and external tables in a BigQuery dataset.',
  auth: googleBigqueryAuth,
  props: {
    projectId: projectIdProperty,
    datasetId: datasetIdProperty,
    maxResults: pageSizeProperty(100, 1000),
    pageToken: Property.ShortText({ displayName: 'Page Token', required: false }),
  },
  async run(context) {
    const { projectId, datasetId, maxResults, pageToken } = context.propsValue as {
      projectId: string
      datasetId: string
      maxResults?: number
      pageToken?: string
    }
    return bigqueryRequest(
      context.auth,
      `/projects/${encodePathPart(projectId, 'Project')}/datasets/${encodePathPart(datasetId, 'Dataset')}/tables`,
      {
        query: compact({
          maxResults: clampNumber(maxResults, 100, 1, 1000),
          pageToken,
        }),
      },
    )
  },
})

const getTableAction = createAction({
  name: 'get_table',
  displayName: 'Get Table',
  description: 'Get BigQuery table metadata and schema.',
  auth: googleBigqueryAuth,
  props: {
    projectId: projectIdProperty,
    datasetId: datasetIdProperty,
    tableId: tableIdProperty,
    selectedFields: Property.ShortText({
      displayName: 'Selected Fields',
      description: 'Optional comma-separated table metadata fields to return.',
      required: false,
    }),
    view: Property.StaticDropdown({
      displayName: 'Metadata View',
      required: false,
      options: {
        options: [
          { label: 'Default', value: '' },
          { label: 'Basic', value: 'BASIC' },
          { label: 'Storage Stats', value: 'STORAGE_STATS' },
          { label: 'Full', value: 'FULL' },
        ],
      },
    }),
  },
  async run(context) {
    const { projectId, datasetId, tableId, selectedFields, view } = context.propsValue as {
      projectId: string
      datasetId: string
      tableId: string
      selectedFields?: string
      view?: string
    }
    return bigqueryRequest(
      context.auth,
      `/projects/${encodePathPart(projectId, 'Project')}/datasets/${encodePathPart(datasetId, 'Dataset')}/tables/${encodePathPart(tableId, 'Table')}`,
      { query: compact({ selectedFields, view }) },
    )
  },
})

const listTableRowsAction = createAction({
  name: 'list_table_rows',
  displayName: 'List Table Rows',
  description: 'List table rows with a capped page size and flattened BigQuery row objects.',
  auth: googleBigqueryAuth,
  props: {
    projectId: projectIdProperty,
    datasetId: datasetIdProperty,
    tableId: tableIdProperty,
    selectedFields: Property.ShortText({ displayName: 'Selected Fields', description: 'Optional comma-separated columns to return.', required: false }),
    startIndex: Property.ShortText({ displayName: 'Start Index', description: 'Zero-based row offset.', required: false }),
    pageToken: Property.ShortText({ displayName: 'Page Token', required: false }),
    maxResults: pageSizeProperty(100, 1000),
  },
  async run(context) {
    const { projectId, datasetId, tableId, selectedFields, startIndex, pageToken, maxResults } = context.propsValue as {
      projectId: string
      datasetId: string
      tableId: string
      selectedFields?: string
      startIndex?: string
      pageToken?: string
      maxResults?: number
    }
    const tablePath = `/projects/${encodePathPart(projectId, 'Project')}/datasets/${encodePathPart(datasetId, 'Dataset')}/tables/${encodePathPart(tableId, 'Table')}`
    const table = await bigqueryRequest(context.auth, tablePath, {
      query: compact({ selectedFields, view: 'BASIC' }),
    }) as { schema?: BigQuerySchema }
    const response = await bigqueryRequest(context.auth, `${tablePath}/data`, {
      query: compact({
        selectedFields,
        startIndex,
        pageToken,
        maxResults: clampNumber(maxResults, 100, 1, 1000),
      }),
    })
    return normalizeRowsResponse(response, table.schema)
  },
})

const runQueryAction = createAction({
  name: 'run_query',
  displayName: 'Run Query',
  description: 'Run a BigQuery SQL query and return flattened rows, schema, job metadata, and pagination cursors.',
  auth: googleBigqueryAuth,
  props: {
    projectId: projectIdProperty,
    query: Property.LongText({ displayName: 'SQL Query', description: 'GoogleSQL query to run.', required: true }),
    location: Property.ShortText({ displayName: 'Location', description: 'Optional job location, for example US, EU, or us-central1.', required: false }),
    maxResults: pageSizeProperty(100, 1000),
    timeoutMs: Property.Number({ displayName: 'Timeout (ms)', description: 'How long BigQuery should wait for query completion before returning jobComplete=false.', required: false, defaultValue: 10000 }),
    maximumBytesBilled: Property.ShortText({ displayName: 'Maximum Bytes Billed', description: 'Optional cost guard, expressed as an integer string.', required: false }),
    useLegacySql: Property.Checkbox({ displayName: 'Use Legacy SQL', required: false, defaultValue: false }),
    dryRun: Property.Checkbox({ displayName: 'Dry Run', description: 'Validate and estimate bytes without running the query.', required: false, defaultValue: false }),
    confirmMutationOrDdl: Property.Checkbox({
      displayName: 'Confirm Mutating or Admin SQL',
      description: 'Required when the SQL appears to insert, update, delete, create, drop, alter, call, load, export, or otherwise mutate BigQuery state.',
      required: false,
      defaultValue: false,
    }),
    parameterMode: Property.StaticDropdown({
      displayName: 'Parameter Mode',
      required: false,
      options: {
        options: [
          { label: 'Not Set', value: '' },
          { label: 'Named', value: 'NAMED' },
          { label: 'Positioned', value: 'POSITIONAL' },
        ],
      },
    }),
    queryParameters: Property.Json({
      displayName: 'Query Parameters',
      description: 'Optional BigQuery queryParameters JSON array.',
      required: false,
    }),
  },
  async run(context) {
    const props = context.propsValue as {
      projectId: string
      query: string
      location?: string
      maxResults?: number
      timeoutMs?: number
      maximumBytesBilled?: string
      useLegacySql?: boolean
      dryRun?: boolean
      confirmMutationOrDdl?: boolean
      parameterMode?: string
      queryParameters?: unknown
    }
    const maximumBytesBilled = validatePositiveIntegerString(props.maximumBytesBilled, 'Maximum Bytes Billed')
    if (!props.dryRun && !maximumBytesBilled) {
      throw new Error('Maximum Bytes Billed is required for non-dry-run queries. Set a positive byte limit or enable Dry Run first.')
    }
    if (!props.dryRun && looksLikeMutatingSql(props.query) && !props.confirmMutationOrDdl) {
      throw new Error('Enable Confirm Mutating or Admin SQL to run SQL that appears to mutate BigQuery state.')
    }
    const queryParameters = parseJsonProp(props.queryParameters, 'Query Parameters')
    if (queryParameters !== undefined && !Array.isArray(queryParameters)) {
      throw new Error('Query Parameters must be a JSON array.')
    }
    const response = await bigqueryRequest(context.auth, `/projects/${encodePathPart(props.projectId, 'Project')}/queries`, {
      method: 'POST',
      body: compact({
        query: props.query,
        location: props.location,
        maxResults: clampNumber(props.maxResults, 100, 1, 1000),
        timeoutMs: clampNumber(props.timeoutMs, 10000, 1, 200000),
        maximumBytesBilled,
        useLegacySql: Boolean(props.useLegacySql),
        dryRun: Boolean(props.dryRun),
        parameterMode: props.parameterMode,
        queryParameters,
      }),
    })
    return normalizeRowsResponse(response)
  },
})

const getQueryResultsAction = createAction({
  name: 'get_query_results',
  displayName: 'Get Query Results',
  description: 'Fetch or paginate rows for a completed or running BigQuery query job.',
  auth: googleBigqueryAuth,
  props: {
    projectId: projectIdProperty,
    jobId: Property.ShortText({ displayName: 'Job ID', required: true }),
    location: Property.ShortText({ displayName: 'Location', description: 'Required for single-region jobs outside US/EU.', required: false }),
    startIndex: Property.ShortText({ displayName: 'Start Index', required: false }),
    pageToken: Property.ShortText({ displayName: 'Page Token', required: false }),
    maxResults: pageSizeProperty(100, 1000),
    timeoutMs: Property.Number({ displayName: 'Timeout (ms)', required: false, defaultValue: 10000 }),
  },
  async run(context) {
    const { projectId, jobId, location, startIndex, pageToken, maxResults, timeoutMs } = context.propsValue as {
      projectId: string
      jobId: string
      location?: string
      startIndex?: string
      pageToken?: string
      maxResults?: number
      timeoutMs?: number
    }
    const response = await bigqueryRequest(context.auth, `/projects/${encodePathPart(projectId, 'Project')}/queries/${encodePathPart(jobId, 'Job')}`, {
      query: compact({
        location,
        startIndex,
        pageToken,
        maxResults: clampNumber(maxResults, 100, 1, 1000),
        timeoutMs: clampNumber(timeoutMs, 10000, 1, 200000),
      }),
    })
    return normalizeRowsResponse(response)
  },
})

const listJobsAction = createAction({
  name: 'list_jobs',
  displayName: 'List Jobs',
  description: 'List BigQuery jobs in a project for operational inspection and pagination.',
  auth: googleBigqueryAuth,
  props: {
    projectId: projectIdProperty,
    allUsers: Property.Checkbox({ displayName: 'All Users', description: 'List jobs from all users when permissions allow it.', required: false, defaultValue: false }),
    stateFilter: Property.StaticDropdown({
      displayName: 'State Filter',
      required: false,
      options: {
        options: [
          { label: 'Any State', value: '' },
          { label: 'Pending', value: 'PENDING' },
          { label: 'Running', value: 'RUNNING' },
          { label: 'Done', value: 'DONE' },
        ],
      },
    }),
    projection: Property.StaticDropdown({
      displayName: 'Projection',
      required: false,
      defaultValue: 'minimal',
      options: {
        options: [
          { label: 'Minimal', value: 'minimal' },
          { label: 'Full', value: 'full' },
        ],
      },
    }),
    minCreationTime: Property.ShortText({ displayName: 'Min Creation Time (ms)', description: 'Epoch milliseconds lower bound.', required: false }),
    maxCreationTime: Property.ShortText({ displayName: 'Max Creation Time (ms)', description: 'Epoch milliseconds upper bound.', required: false }),
    parentJobId: Property.ShortText({ displayName: 'Parent Job ID', required: false }),
    maxResults: pageSizeProperty(50, 1000),
    pageToken: Property.ShortText({ displayName: 'Page Token', required: false }),
  },
  async run(context) {
    const props = context.propsValue as {
      projectId: string
      allUsers?: boolean
      stateFilter?: string
      projection?: string
      minCreationTime?: string
      maxCreationTime?: string
      parentJobId?: string
      maxResults?: number
      pageToken?: string
    }
    return bigqueryRequest(context.auth, `/projects/${encodePathPart(props.projectId, 'Project')}/jobs`, {
      query: compact({
        allUsers: Boolean(props.allUsers),
        stateFilter: props.stateFilter,
        projection: props.projection || 'minimal',
        minCreationTime: props.minCreationTime,
        maxCreationTime: props.maxCreationTime,
        parentJobId: props.parentJobId,
        maxResults: clampNumber(props.maxResults, 50, 1, 1000),
        pageToken: props.pageToken,
      }),
    })
  },
})

const getJobAction = createAction({
  name: 'get_job',
  displayName: 'Get Job',
  description: 'Get metadata, status, statistics, and errors for a BigQuery job.',
  auth: googleBigqueryAuth,
  props: {
    projectId: projectIdProperty,
    jobId: Property.ShortText({ displayName: 'Job ID', required: true }),
    location: Property.ShortText({ displayName: 'Location', required: false }),
  },
  async run(context) {
    const { projectId, jobId, location } = context.propsValue as { projectId: string; jobId: string; location?: string }
    return bigqueryRequest(context.auth, `/projects/${encodePathPart(projectId, 'Project')}/jobs/${encodePathPart(jobId, 'Job')}`, {
      query: compact({ location }),
    })
  },
})

const cancelJobAction = createAction({
  name: 'cancel_job',
  displayName: 'Cancel Job',
  description: 'Request cancellation of a BigQuery job. BigQuery may still charge for work already performed.',
  auth: googleBigqueryAuth,
  props: {
    projectId: projectIdProperty,
    jobId: Property.ShortText({ displayName: 'Job ID', required: true }),
    location: Property.ShortText({ displayName: 'Location', required: false }),
    confirmCancel: Property.Checkbox({
      displayName: 'Confirm Cancellation',
      description: 'Required because cancelled BigQuery jobs may still incur costs.',
      required: true,
      defaultValue: false,
    }),
  },
  async run(context) {
    const { projectId, jobId, location, confirmCancel } = context.propsValue as {
      projectId: string
      jobId: string
      location?: string
      confirmCancel?: boolean
    }
    if (!confirmCancel) throw new Error('Enable Confirm Cancellation to cancel this BigQuery job.')
    return bigqueryRequest(context.auth, `/projects/${encodePathPart(projectId, 'Project')}/jobs/${encodePathPart(jobId, 'Job')}/cancel`, {
      method: 'POST',
      query: compact({ location }),
    })
  },
})

const insertRowsAction = createAction({
  name: 'insert_rows',
  displayName: 'Insert Rows',
  description: 'Stream up to 500 JSON rows into a BigQuery table with insertAll and return row-level insert errors.',
  auth: googleBigqueryAuth,
  props: {
    projectId: projectIdProperty,
    datasetId: datasetIdProperty,
    tableId: tableIdProperty,
    rows: Property.Json({ displayName: 'Rows', description: 'JSON array of row objects to stream into the table.', required: true }),
    insertIdField: Property.ShortText({
      displayName: 'Insert ID Field',
      description: 'Optional row property to use as BigQuery insertId for deduplication.',
      required: false,
    }),
    skipInvalidRows: Property.Checkbox({ displayName: 'Skip Invalid Rows', required: false, defaultValue: false }),
    ignoreUnknownValues: Property.Checkbox({ displayName: 'Ignore Unknown Values', required: false, defaultValue: false }),
    templateSuffix: Property.ShortText({ displayName: 'Template Suffix', required: false }),
    traceId: Property.ShortText({ displayName: 'Trace ID', required: false }),
  },
  async run(context) {
    const { projectId, datasetId, tableId, rows, insertIdField, skipInvalidRows, ignoreUnknownValues, templateSuffix, traceId } = context.propsValue as {
      projectId: string
      datasetId: string
      tableId: string
      rows: unknown
      insertIdField?: string
      skipInvalidRows?: boolean
      ignoreUnknownValues?: boolean
      templateSuffix?: string
      traceId?: string
    }
    const parsedRows = ensureJsonArray(rows, 'Rows')
    if (parsedRows.length === 0) throw new Error('Rows must contain at least one row object.')
    if (parsedRows.length > 500) throw new Error('Rows is capped at 500 per insert request.')
    const requestRows = parsedRows.map((row, index) => {
      if (!row || typeof row !== 'object' || Array.isArray(row)) {
        throw new Error(`Rows[${index}] must be a JSON object.`)
      }
      const objectRow = row as Record<string, unknown>
      return compact({
        json: objectRow,
        insertId: insertIdField && objectRow[insertIdField] !== undefined ? String(objectRow[insertIdField]) : undefined,
      })
    })
    return bigqueryRequest(
      context.auth,
      `/projects/${encodePathPart(projectId, 'Project')}/datasets/${encodePathPart(datasetId, 'Dataset')}/tables/${encodePathPart(tableId, 'Table')}/insertAll`,
      {
        method: 'POST',
        body: compact({
          skipInvalidRows: Boolean(skipInvalidRows),
          ignoreUnknownValues: Boolean(ignoreUnknownValues),
          templateSuffix,
          traceId,
          rows: requestRows,
        }),
      },
    )
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Call a Google BigQuery REST API v2 path on bigquery.googleapis.com.',
  auth: googleBigqueryAuth,
  props: {
    pathOrUrl: Property.ShortText({
      displayName: 'Path or URL',
      description: 'Relative path like /projects, /projects/{projectId}/datasets, or a https://bigquery.googleapis.com/bigquery/v2 URL.',
      required: true,
    }),
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: {
        options: [
          { label: 'GET', value: 'GET' },
          { label: 'POST', value: 'POST' },
          { label: 'PUT', value: 'PUT' },
          { label: 'PATCH', value: 'PATCH' },
          { label: 'DELETE', value: 'DELETE' },
        ],
      },
    }),
    queryParams: Property.Json({ displayName: 'Query Parameters', required: false }),
    headers: Property.Object({ displayName: 'Headers', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
    confirmWrite: Property.Checkbox({
      displayName: 'Confirm Write Request',
      description: 'Required for POST, PUT, PATCH, and DELETE custom API calls because BigQuery REST v2 includes destructive endpoints.',
      required: false,
      defaultValue: false,
    }),
  },
  async run(context) {
    const { pathOrUrl, method, queryParams, headers, body, confirmWrite } = context.propsValue as {
      pathOrUrl: string
      method: string
      queryParams?: unknown
      headers?: Record<string, unknown>
      body?: unknown
      confirmWrite?: boolean
    }
    if (method !== 'GET' && !confirmWrite) {
      throw new Error('Enable Confirm Write Request to send non-GET BigQuery custom API calls.')
    }
    const parsedQuery = parseJsonProp(queryParams, 'Query Parameters') as Record<string, unknown> | undefined
    if (parsedQuery !== undefined && (typeof parsedQuery !== 'object' || Array.isArray(parsedQuery))) {
      throw new Error('Query Parameters must be a JSON object.')
    }
    const parsedBody = parseJsonProp(body, 'Body')
    const response = await fetch(normalizeCustomBigQueryUrl(pathOrUrl, parsedQuery), {
      method,
      headers: {
        Authorization: `Bearer ${getAccessToken(context.auth)}`,
        ...safeCustomHeaders(headers),
        ...(parsedBody === undefined || method === 'GET' ? {} : { 'Content-Type': 'application/json' }),
      },
      body: parsedBody === undefined || method === 'GET' ? undefined : JSON.stringify(parsedBody),
    })
    const text = await response.text()
    const payload = text ? parseJson(text) : {}
    if (!response.ok) {
      const message = googleErrorMessage(payload) || text || response.statusText
      throw new Error(`Google BigQuery API error (${response.status}): ${message}`)
    }
    return payload
  },
})

export const googleBigquery = createPiece({
  displayName: 'Google BigQuery',
  description: 'Query, inspect, and write Google BigQuery projects, datasets, tables, jobs, and rows.',
  logoUrl: 'https://weavz.io/integrations/google-bigquery.svg',
  authors: [],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE, PieceCategory.DEVELOPER_TOOLS],
  auth: googleBigqueryAuth,
  actions: [
    listProjectsAction,
    listDatasetsAction,
    getDatasetAction,
    listTablesAction,
    getTableAction,
    listTableRowsAction,
    runQueryAction,
    getQueryResultsAction,
    listJobsAction,
    getJobAction,
    cancelJobAction,
    insertRowsAction,
    customApiCallAction,
  ],
  triggers: [],
})
