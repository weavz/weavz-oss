import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { normalizePublicHttpsServiceOrigin } from '../url-safety'

type JsonObject = Record<string, unknown>
type SupersetAuth = { baseUrl: string; accessToken: string; csrfToken?: string }

type PollingStore = {
  get(key: string): Promise<unknown>
  put(key: string, value: unknown): Promise<unknown>
  delete(key: string): Promise<unknown>
}

const READ_ONLY_SQL = /^\s*(select|with|show|describe|desc|explain)\b/i

// Official Apache Superset REST API docs checked 2026-06-21:
// https://superset.apache.org/developer-docs/api/
// https://superset.apache.org/user-docs/6.0.0/api/
// API version anchor: Superset REST API /api/v1 in Superset 6.0.0 docs.

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function objectValue(value: unknown): JsonObject | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : undefined
}

function clean(values: JsonObject): JsonObject {
  const result: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value) && value.length === 0) continue
    result[key] = value
  }
  return result
}

function normalizeBaseUrl(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error('Superset base URL is required.')
  return normalizePublicHttpsServiceOrigin(value, 'Superset base URL')
}

function getAuth(auth: unknown): SupersetAuth {
  const raw = objectValue(auth)
  const props = objectValue(raw?.props) ?? raw ?? {}
  const accessToken = String(props.accessToken ?? props.access_token ?? props.secret_text ?? '').trim()
  if (!accessToken) throw new Error('Superset access token is required.')
  const csrfToken = String(props.csrfToken ?? '').trim()
  return { baseUrl: normalizeBaseUrl(props.baseUrl), accessToken, csrfToken: csrfToken || undefined }
}

function encodeSegment(value: unknown, label = 'ID'): string {
  if (!hasValue(value)) throw new Error(`${label} is required.`)
  return encodeURIComponent(String(value))
}

function addQuery(url: URL, query?: JsonObject) {
  for (const [key, value] of Object.entries(query ?? {})) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      for (const item of value) if (hasValue(item)) url.searchParams.append(key, String(item))
    } else if (typeof value === 'object') {
      url.searchParams.set(key, JSON.stringify(value))
    } else {
      url.searchParams.set(key, String(value))
    }
  }
}

async function readResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: true, status: response.status }
  const contentType = response.headers.get('content-type') ?? ''
  if (contentType.includes('json')) {
    try { return JSON.parse(text) } catch { return { body: text } }
  }
  return { body: text, mimeType: contentType.split(';')[0] || 'text/plain' }
}

async function supersetRequest(rawAuth: unknown, path: string, options: { method?: string; query?: JsonObject; body?: unknown } = {}): Promise<unknown> {
  if (!path.startsWith('/') || path.startsWith('//') || /^https?:\/\//i.test(path)) throw new Error('Superset API path must be relative.')
  const auth = getAuth(rawAuth)
  const url = new URL(`${auth.baseUrl}/api/v1${path}`)
  addQuery(url, options.query)
  const method = (options.method ?? 'GET').toUpperCase()
  const hasBody = options.body !== undefined && method !== 'GET' && method !== 'HEAD'
  const mutating = !['GET', 'HEAD', 'OPTIONS'].includes(method)
  const response = await fetch(url.toString(), {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${auth.accessToken}`,
      ...(mutating && auth.csrfToken ? { 'X-CSRFToken': auth.csrfToken } : {}),
      ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(hasBody ? { body: JSON.stringify(options.body) } : {}),
  })
  const payload = await readResponse(response)
  if (!response.ok) {
    const errorPayload = objectValue(payload)
    const message = errorPayload ? String(errorPayload.message ?? errorPayload.error ?? errorPayload.body ?? JSON.stringify(errorPayload)) : String(payload)
    throw new Error(`Superset API error (${response.status}): ${message}`)
  }
  return payload
}

function listRecords(payload: unknown): JsonObject[] {
  const root = objectValue(payload)
  const result = root?.result
  if (Array.isArray(result)) return result.filter(objectValue) as JsonObject[]
  const data = objectValue(result)?.data
  return Array.isArray(data) ? data.filter(objectValue) as JsonObject[] : []
}

function recordKey(record: JsonObject): string {
  return String(record.id ?? record.uuid ?? record.slug ?? record.dashboard_title ?? record.table_name ?? JSON.stringify(record))
}

function recordVersion(record: JsonObject): string {
  return String(record.changed_on_utc ?? record.changed_on ?? record.changed_on_delta_humanized ?? record.created_on ?? recordKey(record))
}

function listQuery(props: JsonObject): JsonObject {
  return clean({ page: props.page, page_size: props.pageSize, q: props.q })
}

const supersetAuth = PieceAuth.CustomAuth({
  required: true,
  description: 'Use a Superset REST API bearer token. Add a CSRF token when your Superset deployment requires one for write operations.',
  props: {
    baseUrl: Property.ShortText({ displayName: 'Superset Base URL', required: true }),
    accessToken: PieceAuth.SecretText({ displayName: 'Access Token', required: true }),
    csrfToken: PieceAuth.SecretText({ displayName: 'CSRF Token', required: false }),
  },
  validate: async ({ auth }) => {
    try {
      await supersetRequest(auth, '/dashboard/', { query: { page_size: 1 } })
      return { valid: true }
    } catch (error) {
      return { valid: false, error: `Failed to validate Superset token: ${error instanceof Error ? error.message : 'Unknown error'}` }
    }
  },
})

const listProps = {
  page: Property.Number({ displayName: 'Page', required: false }),
  pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
  q: Property.LongText({ displayName: 'Superset q Query', description: 'Optional Superset API q filter/sort payload.', required: false }),
}

const validateConnection = createAction({
  name: 'validate_connection',
  displayName: 'Validate Connection',
  description: 'Validate the Superset bearer token by listing one dashboard.',
  requireAuth: true,
  props: {},
  async run(context) { return supersetRequest(context.auth, '/dashboard/', { query: { page_size: 1 } }) },
})

const listDashboards = createAction({
  name: 'list_dashboards',
  displayName: 'List Dashboards',
  description: 'List Superset dashboards.',
  requireAuth: true,
  props: listProps,
  async run(context) { return supersetRequest(context.auth, '/dashboard/', { query: listQuery(context.propsValue as JsonObject) }) },
})

const getDashboard = createAction({
  name: 'get_dashboard',
  displayName: 'Get Dashboard',
  description: 'Get a Superset dashboard by ID or slug.',
  requireAuth: true,
  props: { idOrSlug: Property.ShortText({ displayName: 'Dashboard ID or Slug', required: true }) },
  async run(context) {
    const props = context.propsValue as JsonObject
    return supersetRequest(context.auth, `/dashboard/${encodeSegment(props.idOrSlug, 'Dashboard ID or Slug')}`)
  },
})

const listDashboardDatasets = createAction({
  name: 'list_dashboard_datasets',
  displayName: 'List Dashboard Datasets',
  description: 'List datasets used by a Superset dashboard.',
  requireAuth: true,
  props: { idOrSlug: Property.ShortText({ displayName: 'Dashboard ID or Slug', required: true }) },
  async run(context) {
    const props = context.propsValue as JsonObject
    return supersetRequest(context.auth, `/dashboard/${encodeSegment(props.idOrSlug, 'Dashboard ID or Slug')}/datasets`)
  },
})

const listDatasets = createAction({
  name: 'list_datasets',
  displayName: 'List Datasets',
  description: 'List Superset datasets.',
  requireAuth: true,
  props: listProps,
  async run(context) { return supersetRequest(context.auth, '/dataset/', { query: listQuery(context.propsValue as JsonObject) }) },
})

const getDataset = createAction({
  name: 'get_dataset',
  displayName: 'Get Dataset',
  description: 'Get a Superset dataset by ID or UUID.',
  requireAuth: true,
  props: { idOrUuid: Property.ShortText({ displayName: 'Dataset ID or UUID', required: true }) },
  async run(context) {
    const props = context.propsValue as JsonObject
    return supersetRequest(context.auth, `/dataset/${encodeSegment(props.idOrUuid, 'Dataset ID or UUID')}`)
  },
})

const createDataset = createAction({
  name: 'create_dataset',
  displayName: 'Create Dataset',
  description: 'Create a Superset dataset from a JSON request body.',
  requireAuth: true,
  props: {
    dataset: Property.Json({ displayName: 'Dataset Body', description: 'Superset dataset create body.', required: true }),
    confirmCreate: Property.Checkbox({ displayName: 'Confirm Create', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.confirmCreate !== true) throw new Error('Confirm Create must be checked.')
    return supersetRequest(context.auth, '/dataset/', { method: 'POST', body: objectValue(props.dataset) ?? {} })
  },
})

const updateDataset = createAction({
  name: 'update_dataset',
  displayName: 'Update Dataset',
  description: 'Update a Superset dataset from a JSON request body.',
  requireAuth: true,
  props: {
    datasetId: Property.ShortText({ displayName: 'Dataset ID', required: true }),
    dataset: Property.Json({ displayName: 'Dataset Body', required: true }),
    confirmUpdate: Property.Checkbox({ displayName: 'Confirm Update', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.confirmUpdate !== true) throw new Error('Confirm Update must be checked.')
    return supersetRequest(context.auth, `/dataset/${encodeSegment(props.datasetId, 'Dataset ID')}`, { method: 'PUT', body: objectValue(props.dataset) ?? {} })
  },
})

const refreshDataset = createAction({
  name: 'refresh_dataset',
  displayName: 'Refresh Dataset Metadata',
  description: 'Refresh Superset dataset columns and metadata.',
  requireAuth: true,
  props: {
    datasetId: Property.ShortText({ displayName: 'Dataset ID', required: true }),
    confirmRefresh: Property.Checkbox({ displayName: 'Confirm Refresh', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.confirmRefresh !== true) throw new Error('Confirm Refresh must be checked.')
    return supersetRequest(context.auth, `/dataset/${encodeSegment(props.datasetId, 'Dataset ID')}/refresh`, { method: 'PUT', body: {} })
  },
})

const listCharts = createAction({
  name: 'list_charts',
  displayName: 'List Charts',
  description: 'List Superset charts.',
  requireAuth: true,
  props: listProps,
  async run(context) { return supersetRequest(context.auth, '/chart/', { query: listQuery(context.propsValue as JsonObject) }) },
})

const getChart = createAction({
  name: 'get_chart',
  displayName: 'Get Chart',
  description: 'Get a Superset chart by ID.',
  requireAuth: true,
  props: { chartId: Property.ShortText({ displayName: 'Chart ID', required: true }) },
  async run(context) {
    const props = context.propsValue as JsonObject
    return supersetRequest(context.auth, `/chart/${encodeSegment(props.chartId, 'Chart ID')}`)
  },
})

const runSqlLabQuery = createAction({
  name: 'run_sqllab_query',
  displayName: 'Run SQL Lab Query',
  description: 'Execute a read-only SQL Lab query.',
  requireAuth: true,
  props: {
    databaseId: Property.Number({ displayName: 'Database ID', required: true }),
    sql: Property.LongText({ displayName: 'SQL', required: true }),
    schema: Property.ShortText({ displayName: 'Schema', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 1000 }),
    runAsync: Property.Checkbox({ displayName: 'Run Async', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const sql = String(props.sql ?? '')
    if (!READ_ONLY_SQL.test(sql)) throw new Error('Only read-only SQL statements are allowed.')
    return supersetRequest(context.auth, '/sqllab/execute/', {
      method: 'POST',
      body: clean({ database_id: props.databaseId, sql, schema: props.schema, limit: props.limit, runAsync: props.runAsync }),
    })
  },
})

function pollingTrigger(name: string, displayName: string, path: string) {
  return createTrigger({
    name,
    displayName,
    description: `Poll Superset ${displayName.toLowerCase()} and emit newly created or updated records after the initial baseline.`,
    type: TriggerStrategy.POLLING,
    props: { pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }), q: Property.LongText({ displayName: 'Superset q Query', required: false }) },
    async onEnable(context) {
      const store = (context as unknown as { store?: PollingStore }).store
      if (!store) return
      const payload = await supersetRequest(context.auth, path, { query: listQuery(context.propsValue as JsonObject) })
      await store.put(`superset:${name}`, Object.fromEntries(listRecords(payload).map(record => [recordKey(record), recordVersion(record)])))
    },
    async onDisable(context) {
      await (context as unknown as { store?: PollingStore }).store?.delete(`superset:${name}`)
    },
    async run(context) {
      const store = (context as unknown as { store?: PollingStore }).store
      if (!store) throw new Error('Polling store is unavailable.')
      const key = `superset:${name}`
      const previous = objectValue(await store.get(key)) ?? {}
      const payload = await supersetRequest(context.auth, path, { query: listQuery(context.propsValue as JsonObject) })
      const records = listRecords(payload)
      const next = Object.fromEntries(records.map(record => [recordKey(record), recordVersion(record)]))
      await store.put(key, next)
      if (!Object.keys(previous).length) return []
      return records
        .filter(record => previous[recordKey(record)] !== recordVersion(record))
        .map(record => ({ ...record, _dedupe_key: `superset:${name}:${recordKey(record)}:${recordVersion(record)}` }))
    },
    sampleData: { id: 1, dashboard_title: 'Executive Dashboard' },
  })
}

const dashboardChanged = pollingTrigger('dashboard_created_or_updated', 'Dashboard Created or Updated', '/dashboard/')
const datasetChanged = pollingTrigger('dataset_created_or_updated', 'Dataset Created or Updated', '/dataset/')

export const apacheSuperset = createPiece({
  displayName: 'Apache Superset',
  description: 'Manage Superset dashboards, datasets, charts, and read-only SQL Lab execution.',
  auth: supersetAuth,
  minimumSupportedRelease: '0.36.1',
  logoUrl: 'https://weavz.io/integrations/apache-superset.svg',
  authors: ['weavz'],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE],
  actions: [
    validateConnection,
    listDashboards,
    getDashboard,
    listDashboardDatasets,
    listDatasets,
    getDataset,
    createDataset,
    updateDataset,
    refreshDataset,
    listCharts,
    getChart,
    runSqlLabQuery,
  ],
  triggers: [dashboardChanged, datasetChanged],
})
