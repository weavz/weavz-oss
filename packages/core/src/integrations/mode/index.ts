import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type JsonObject = Record<string, unknown>
type ModeAuth = { baseUrl: string; account: string; apiToken: string; apiSecret: string }

type PollingStore = {
  get(key: string): Promise<unknown>
  put(key: string, value: unknown): Promise<unknown>
  delete(key: string): Promise<unknown>
}

const PRIVATE_IPV4 = [/^10\./, /^127\./, /^169\.254\./, /^172\.(1[6-9]|2\d|3[0-1])\./, /^192\.168\./, /^0\./]

// Official Mode API docs checked 2026-06-21:
// https://mode.com/developer/api-reference/authentication/
// https://mode.com/developer/api-reference/analytics/reports/
// API version anchor: current Mode API reference; no numbered API version is published.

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
  const raw = typeof value === 'string' && value.trim() ? value.trim() : 'https://app.mode.com'
  const url = new URL(raw)
  if (url.protocol !== 'https:') throw new Error('Mode base URL must start with https://.')
  if (url.username || url.password || url.search || url.hash) throw new Error('Mode base URL must not include credentials, query parameters, or fragments.')
  const host = url.hostname.toLowerCase()
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || PRIVATE_IPV4.some(pattern => pattern.test(host))) {
    throw new Error('Mode base URL must use a public HTTPS host.')
  }
  return url.origin
}

function getAuth(auth: unknown): ModeAuth {
  const raw = objectValue(auth)
  const props = objectValue(raw?.props) ?? raw ?? {}
  const account = String(props.account ?? '').trim()
  const apiToken = String(props.apiToken ?? '').trim()
  const apiSecret = String(props.apiSecret ?? props.secret_text ?? '').trim()
  if (!account || !apiToken || !apiSecret) throw new Error('Mode account, API token, and API secret are required.')
  return { baseUrl: normalizeBaseUrl(props.baseUrl), account, apiToken, apiSecret }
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
    } else {
      url.searchParams.set(key, typeof value === 'object' ? JSON.stringify(value) : String(value))
    }
  }
}

function basicAuthHeader(auth: ModeAuth): string {
  return `Basic ${btoa(`${auth.apiToken}:${auth.apiSecret}`)}`
}

async function readResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: true, status: response.status }
  const contentType = response.headers.get('content-type') ?? ''
  if (contentType.includes('json') || contentType.includes('hal')) {
    try { return JSON.parse(text) } catch { return { body: text } }
  }
  return { body: text, mimeType: contentType.split(';')[0] || 'text/plain' }
}

async function modeRequest(rawAuth: unknown, path: string, options: { method?: string; query?: JsonObject; body?: unknown; accept?: string } = {}): Promise<unknown> {
  if (path && (!path.startsWith('/') || path.startsWith('//') || /^https?:\/\//i.test(path))) throw new Error('Mode API path must be relative.')
  const auth = getAuth(rawAuth)
  const url = new URL(`${auth.baseUrl}/api/${encodeSegment(auth.account, 'Account')}${path}`)
  addQuery(url, options.query)
  const method = (options.method ?? 'GET').toUpperCase()
  const hasBody = options.body !== undefined && method !== 'GET' && method !== 'HEAD'
  const response = await fetch(url.toString(), {
    method,
    headers: {
      Accept: options.accept ?? 'application/hal+json',
      Authorization: basicAuthHeader(auth),
      ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(hasBody ? { body: JSON.stringify(options.body) } : {}),
  })
  const payload = await readResponse(response)
  if (!response.ok) {
    const errorPayload = objectValue(payload)
    const message = errorPayload ? String(errorPayload.message ?? errorPayload.error ?? errorPayload.body ?? JSON.stringify(errorPayload)) : String(payload)
    throw new Error(`Mode API error (${response.status}): ${message}`)
  }
  return payload
}

function pageQuery(props: JsonObject): JsonObject {
  return clean({ page: props.page, per_page: props.perPage, filter: props.filter, order: props.order, order_by: props.orderBy })
}

function embeddedCollection(payload: unknown): JsonObject[] {
  const links = objectValue(objectValue(payload)?._embedded)
  if (!links) return []
  for (const value of Object.values(links)) {
    if (Array.isArray(value)) return value.filter(objectValue) as JsonObject[]
  }
  return []
}

function recordKey(record: JsonObject): string {
  return String(record.token ?? record.id ?? record.name ?? JSON.stringify(record))
}

function recordVersion(record: JsonObject): string {
  return String(record.updated_at ?? record.created_at ?? record.last_run_at ?? recordKey(record))
}

const modeAuth = PieceAuth.CustomAuth({
  required: true,
  description: 'Use a Mode Workspace API token. Mode authenticates API requests with Basic auth using token and secret.',
  props: {
    baseUrl: Property.ShortText({ displayName: 'Mode Base URL', required: true, defaultValue: 'https://app.mode.com' }),
    account: Property.ShortText({ displayName: 'Workspace Account', description: 'Mode workspace/account username used in API paths.', required: true }),
    apiToken: Property.ShortText({ displayName: 'API Token', required: true }),
    apiSecret: PieceAuth.SecretText({ displayName: 'API Secret', required: true }),
  },
  validate: async ({ auth }) => {
    try {
      await modeRequest(auth, '')
      return { valid: true }
    } catch (error) {
      return { valid: false, error: `Failed to validate Mode API credentials: ${error instanceof Error ? error.message : 'Unknown error'}` }
    }
  },
})

const pagingProps = {
  page: Property.Number({ displayName: 'Page', required: false }),
  perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 50 }),
  filter: Property.ShortText({ displayName: 'Filter', required: false }),
  order: Property.StaticDropdown({ displayName: 'Order', required: false, options: { options: [{ label: 'Ascending', value: 'asc' }, { label: 'Descending', value: 'desc' }] } }),
  orderBy: Property.ShortText({ displayName: 'Order By', required: false }),
}

const validateConnection = createAction({
  name: 'validate_connection',
  displayName: 'Validate Connection',
  description: 'Validate Mode API credentials by fetching the account resource.',
  requireAuth: true,
  props: {},
  async run(context) { return modeRequest(context.auth, '') },
})

const listReportsForSpace = createAction({
  name: 'list_reports_for_space',
  displayName: 'List Reports for Collection',
  description: 'List Mode reports in a Collection. Mode API paths still call Collections spaces.',
  requireAuth: true,
  props: { spaceToken: Property.ShortText({ displayName: 'Collection/Space Token', required: true }), ...pagingProps },
  async run(context) {
    const props = context.propsValue as JsonObject
    return modeRequest(context.auth, `/spaces/${encodeSegment(props.spaceToken, 'Collection Token')}/reports`, { query: pageQuery(props) })
  },
})

const getReport = createAction({
  name: 'get_report',
  displayName: 'Get Report',
  description: 'Get metadata for a Mode report.',
  requireAuth: true,
  props: { reportToken: Property.ShortText({ displayName: 'Report Token', required: true }) },
  async run(context) {
    const props = context.propsValue as JsonObject
    return modeRequest(context.auth, `/reports/${encodeSegment(props.reportToken, 'Report Token')}`)
  },
})

const updateReport = createAction({
  name: 'update_report',
  displayName: 'Update Report',
  description: 'Update a Mode report name or description.',
  requireAuth: true,
  props: {
    reportToken: Property.ShortText({ displayName: 'Report Token', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    confirmUpdate: Property.Checkbox({ displayName: 'Confirm Update', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.confirmUpdate !== true) throw new Error('Confirm Update must be checked.')
    return modeRequest(context.auth, `/reports/${encodeSegment(props.reportToken, 'Report Token')}`, {
      method: 'PATCH',
      body: { report: clean({ name: props.name, description: props.description }) },
    })
  },
})

const listReportRuns = createAction({
  name: 'list_report_runs',
  displayName: 'List Report Runs',
  description: 'List run history for a Mode report.',
  requireAuth: true,
  props: { reportToken: Property.ShortText({ displayName: 'Report Token', required: true }), ...pagingProps },
  async run(context) {
    const props = context.propsValue as JsonObject
    return modeRequest(context.auth, `/reports/${encodeSegment(props.reportToken, 'Report Token')}/runs`, { query: pageQuery(props) })
  },
})

const runReport = createAction({
  name: 'run_report',
  displayName: 'Run Report',
  description: 'Trigger a new run for a Mode report with optional form parameters.',
  requireAuth: true,
  props: {
    reportToken: Property.ShortText({ displayName: 'Report Token', required: true }),
    parameters: Property.Json({ displayName: 'Parameters', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return modeRequest(context.auth, `/reports/${encodeSegment(props.reportToken, 'Report Token')}/runs`, {
      method: 'POST',
      body: clean({ parameters: objectValue(props.parameters) }),
    })
  },
})

const listQueries = createAction({
  name: 'list_queries',
  displayName: 'List Queries',
  description: 'List queries in a Mode report.',
  requireAuth: true,
  props: { reportToken: Property.ShortText({ displayName: 'Report Token', required: true }) },
  async run(context) {
    const props = context.propsValue as JsonObject
    return modeRequest(context.auth, `/reports/${encodeSegment(props.reportToken, 'Report Token')}/queries`)
  },
})

const getQuery = createAction({
  name: 'get_query',
  displayName: 'Get Query',
  description: 'Get a Mode report query.',
  requireAuth: true,
  props: { reportToken: Property.ShortText({ displayName: 'Report Token', required: true }), queryToken: Property.ShortText({ displayName: 'Query Token', required: true }) },
  async run(context) {
    const props = context.propsValue as JsonObject
    return modeRequest(context.auth, `/reports/${encodeSegment(props.reportToken, 'Report Token')}/queries/${encodeSegment(props.queryToken, 'Query Token')}`)
  },
})

const createQuery = createAction({
  name: 'create_query',
  displayName: 'Create Query',
  description: 'Create a SQL query in a Mode report.',
  requireAuth: true,
  props: {
    reportToken: Property.ShortText({ displayName: 'Report Token', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: true }),
    dataSourceId: Property.Number({ displayName: 'Data Source ID', required: true }),
    rawQuery: Property.LongText({ displayName: 'SQL', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return modeRequest(context.auth, `/reports/${encodeSegment(props.reportToken, 'Report Token')}/queries`, {
      method: 'POST',
      body: { query: clean({ name: props.name, data_source_id: props.dataSourceId, raw_query: props.rawQuery }) },
    })
  },
})

const updateQuery = createAction({
  name: 'update_query',
  displayName: 'Update Query',
  description: 'Update a SQL query in a Mode report.',
  requireAuth: true,
  props: {
    reportToken: Property.ShortText({ displayName: 'Report Token', required: true }),
    queryToken: Property.ShortText({ displayName: 'Query Token', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    dataSourceId: Property.Number({ displayName: 'Data Source ID', required: false }),
    rawQuery: Property.LongText({ displayName: 'SQL', required: false }),
    confirmUpdate: Property.Checkbox({ displayName: 'Confirm Update', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.confirmUpdate !== true) throw new Error('Confirm Update must be checked.')
    return modeRequest(context.auth, `/reports/${encodeSegment(props.reportToken, 'Report Token')}/queries/${encodeSegment(props.queryToken, 'Query Token')}`, {
      method: 'PATCH',
      body: { query: clean({ name: props.name, data_source_id: props.dataSourceId, raw_query: props.rawQuery }) },
    })
  },
})

const listQueryRuns = createAction({
  name: 'list_query_runs',
  displayName: 'List Query Runs',
  description: 'List query runs for a Mode report run.',
  requireAuth: true,
  props: {
    reportToken: Property.ShortText({ displayName: 'Report Token', required: true }),
    runToken: Property.ShortText({ displayName: 'Report Run Token', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return modeRequest(context.auth, `/reports/${encodeSegment(props.reportToken, 'Report Token')}/runs/${encodeSegment(props.runToken, 'Run Token')}/query_runs`)
  },
})

const exportQueryRunResults = createAction({
  name: 'export_query_run_results',
  displayName: 'Export Query Run Results',
  description: 'Download Mode query run results as CSV or JSON text.',
  requireAuth: true,
  props: {
    reportToken: Property.ShortText({ displayName: 'Report Token', required: true }),
    runToken: Property.ShortText({ displayName: 'Report Run Token', required: true }),
    queryRunToken: Property.ShortText({ displayName: 'Query Run Token', required: true }),
    format: Property.StaticDropdown({ displayName: 'Format', required: true, defaultValue: 'json', options: { options: ['json', 'csv'].map(value => ({ label: value, value })) } }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return modeRequest(
      context.auth,
      `/reports/${encodeSegment(props.reportToken, 'Report Token')}/runs/${encodeSegment(props.runToken, 'Run Token')}/query_runs/${encodeSegment(props.queryRunToken, 'Query Run Token')}/results/content.${encodeSegment(props.format, 'Format')}`,
      { accept: props.format === 'json' ? 'application/json' : 'text/csv' },
    )
  },
})

const getDataset = createAction({
  name: 'get_dataset',
  displayName: 'Get Dataset',
  description: 'Get a Mode Dataset by token.',
  requireAuth: true,
  props: { datasetToken: Property.ShortText({ displayName: 'Dataset Token', required: true }) },
  async run(context) {
    const props = context.propsValue as JsonObject
    return modeRequest(context.auth, `/datasets/${encodeSegment(props.datasetToken, 'Dataset Token')}`)
  },
})

const listReportsForDataset = createAction({
  name: 'list_reports_for_dataset',
  displayName: 'List Reports for Dataset',
  description: 'List reports that use a Mode Dataset.',
  requireAuth: true,
  props: { datasetToken: Property.ShortText({ displayName: 'Dataset Token', required: true }) },
  async run(context) {
    const props = context.propsValue as JsonObject
    return modeRequest(context.auth, `/datasets/${encodeSegment(props.datasetToken, 'Dataset Token')}/reports`)
  },
})

const reportChanged = createTrigger({
  name: 'report_created_or_updated',
  displayName: 'Report Created or Updated',
  description: 'Poll Mode reports in a Collection and emit newly created or updated reports after the initial baseline.',
  type: TriggerStrategy.POLLING,
  props: { spaceToken: Property.ShortText({ displayName: 'Collection/Space Token', required: true }), perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 50 }) },
  async onEnable(context) {
    const store = (context as unknown as { store?: PollingStore }).store
    if (!store) return
    const props = context.propsValue as JsonObject
    const payload = await modeRequest(context.auth, `/spaces/${encodeSegment(props.spaceToken, 'Collection Token')}/reports`, { query: { per_page: props.perPage ?? 50 } })
    await store.put(`mode:reports:${String(props.spaceToken)}`, Object.fromEntries(embeddedCollection(payload).map(record => [recordKey(record), recordVersion(record)])))
  },
  async onDisable(context) {
    const props = context.propsValue as JsonObject
    await (context as unknown as { store?: PollingStore }).store?.delete(`mode:reports:${String(props.spaceToken)}`)
  },
  async run(context) {
    const store = (context as unknown as { store?: PollingStore }).store
    if (!store) throw new Error('Polling store is unavailable.')
    const props = context.propsValue as JsonObject
    const key = `mode:reports:${String(props.spaceToken)}`
    const previous = objectValue(await store.get(key)) ?? {}
    const payload = await modeRequest(context.auth, `/spaces/${encodeSegment(props.spaceToken, 'Collection Token')}/reports`, { query: { per_page: props.perPage ?? 50 } })
    const records = embeddedCollection(payload)
    const next = Object.fromEntries(records.map(record => [recordKey(record), recordVersion(record)]))
    await store.put(key, next)
    if (!Object.keys(previous).length) return []
    return records
      .filter(record => previous[recordKey(record)] !== recordVersion(record))
      .map(record => ({ ...record, _dedupe_key: `mode:report:${recordKey(record)}:${recordVersion(record)}` }))
  },
  sampleData: {},
})

export const mode = createPiece({
  displayName: 'Mode',
  description: 'Manage Mode reports, report runs, queries, query run exports, and datasets.',
  auth: modeAuth,
  minimumSupportedRelease: '0.36.1',
  logoUrl: 'https://weavz.io/integrations/mode.svg',
  authors: ['weavz'],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE],
  actions: [
    validateConnection,
    listReportsForSpace,
    getReport,
    updateReport,
    listReportRuns,
    runReport,
    listQueries,
    getQuery,
    createQuery,
    updateQuery,
    listQueryRuns,
    exportQueryRunResults,
    getDataset,
    listReportsForDataset,
  ],
  triggers: [reportChanged],
})
