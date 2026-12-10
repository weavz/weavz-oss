import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { normalizePublicHttpsServiceOrigin } from '../url-safety'

type JsonObject = Record<string, unknown>

type TableauAuth = {
  serverUrl: string
  siteContentUrl: string
  personalAccessTokenName: string
  personalAccessTokenSecret: string
  apiVersion: string
}

type PollingStore = {
  get(key: string): Promise<unknown>
  put(key: string, value: unknown): Promise<unknown>
  delete(key: string): Promise<unknown>
}

const DEFAULT_API_VERSION = '3.29'

// Official Tableau REST API docs checked 2026-06-21:
// https://help.tableau.com/current/api/rest_api/en-us/REST/rest_api_ref.htm
// https://help.tableau.com/current/developer/webhooks/en-us/
// API version anchor: REST API 3.29 in current Tableau Help.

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
  if (typeof value !== 'string' || !value.trim()) throw new Error('Tableau server URL is required.')
  return normalizePublicHttpsServiceOrigin(value, 'Tableau server URL')
}

function authProps(auth: unknown): TableauAuth {
  const raw = objectValue(auth)
  const props = objectValue(raw?.props) ?? raw ?? {}
  const personalAccessTokenName = String(props.personalAccessTokenName ?? '').trim()
  const personalAccessTokenSecret = String(props.personalAccessTokenSecret ?? props.secret_text ?? '').trim()
  if (!personalAccessTokenName || !personalAccessTokenSecret) throw new Error('Tableau personal access token name and secret are required.')
  return {
    serverUrl: normalizeBaseUrl(props.serverUrl),
    siteContentUrl: String(props.siteContentUrl ?? '').trim(),
    personalAccessTokenName,
    personalAccessTokenSecret,
    apiVersion: String(props.apiVersion ?? DEFAULT_API_VERSION).trim() || DEFAULT_API_VERSION,
  }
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
  const contentType = response.headers.get('content-type') ?? ''
  if (contentType.includes('application/octet-stream') || contentType.includes('application/pdf') || contentType.includes('image/')) {
    const bytes = new Uint8Array(await response.arrayBuffer())
    let binary = ''
    for (const byte of bytes) binary += String.fromCharCode(byte)
    return { base64Content: btoa(binary), mimeType: contentType.split(';')[0] || 'application/octet-stream', sizeBytes: bytes.length }
  }
  const text = await response.text()
  if (!text) return { success: true, status: response.status }
  if (contentType.includes('json')) {
    try { return JSON.parse(text) } catch { return { body: text } }
  }
  return { body: text }
}

async function signIn(auth: TableauAuth): Promise<{ token: string; siteId: string; userId?: string }> {
  const response = await fetch(`${auth.serverUrl}/api/${auth.apiVersion}/auth/signin`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      credentials: {
        personalAccessTokenName: auth.personalAccessTokenName,
        personalAccessTokenSecret: auth.personalAccessTokenSecret,
        site: { contentUrl: auth.siteContentUrl },
      },
    }),
  })
  const payload = await readResponse(response)
  if (!response.ok) {
    const errorPayload = objectValue(payload)
    const message = errorPayload ? String(errorPayload.error ?? errorPayload.message ?? errorPayload.body ?? JSON.stringify(errorPayload)) : String(payload)
    throw new Error(`Tableau sign-in failed (${response.status}): ${message}`)
  }
  const credentials = objectValue(objectValue(payload)?.credentials)
  const site = objectValue(credentials?.site)
  const user = objectValue(credentials?.user)
  const token = credentials?.token
  const siteId = site?.id
  if (typeof token !== 'string' || typeof siteId !== 'string') throw new Error('Tableau sign-in response did not include credentials token and site ID.')
  return { token, siteId, userId: typeof user?.id === 'string' ? user.id : undefined }
}

async function tableauRequest(
  rawAuth: unknown,
  path: string,
  options: { method?: string; query?: JsonObject; body?: unknown; contentType?: string; accept?: string } = {},
): Promise<unknown> {
  if (!path.startsWith('/') || path.startsWith('//') || /^https?:\/\//i.test(path)) throw new Error('Tableau API path must be relative.')
  const auth = authProps(rawAuth)
  const session = await signIn(auth)
  const url = new URL(`${auth.serverUrl}/api/${auth.apiVersion}/sites/${session.siteId}${path}`)
  addQuery(url, options.query)
  const method = (options.method ?? 'GET').toUpperCase()
  const hasBody = options.body !== undefined && method !== 'GET' && method !== 'HEAD'
  const contentType = options.contentType ?? 'application/json'
  const response = await fetch(url.toString(), {
    method,
    headers: {
      Accept: options.accept ?? 'application/json',
      'X-Tableau-Auth': session.token,
      ...(hasBody ? { 'Content-Type': contentType } : {}),
    },
    ...(hasBody ? { body: typeof options.body === 'string' ? options.body : JSON.stringify(options.body) } : {}),
  })
  const payload = await readResponse(response)
  if (!response.ok) {
    const errorPayload = objectValue(payload)
    const message = errorPayload ? String(errorPayload.error ?? errorPayload.message ?? errorPayload.body ?? JSON.stringify(errorPayload)) : String(payload)
    throw new Error(`Tableau API error (${response.status}): ${message}`)
  }
  return payload
}

function pageQuery(props: JsonObject): JsonObject {
  return clean({ pageSize: props.pageSize, pageNumber: props.pageNumber })
}

function arrayAt(payload: unknown, key: string): JsonObject[] {
  const container = objectValue(objectValue(payload)?.[key])
  const value = container?.[key.slice(0, -1)] ?? objectValue(payload)?.[key]
  return Array.isArray(value) ? value.filter(objectValue) as JsonObject[] : []
}

function recordVersion(record: JsonObject): string {
  return String(record.updatedAt ?? record.updated_at ?? record.createdAt ?? record.created_at ?? record.id ?? '')
}

function recordId(record: JsonObject): string {
  return String(record.id ?? record.luid ?? record.name ?? JSON.stringify(record))
}

function webhookDestinationUrl(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error('Webhook destination URL is required.')
  const url = new URL(value.trim())
  if (url.protocol !== 'https:') throw new Error('Tableau webhook destination URL must start with https://.')
  if (url.username || url.password || url.hash) throw new Error('Webhook destination URL must not include credentials or fragments.')
  return url.toString()
}

function escapeXml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

const tableauAuth = PieceAuth.CustomAuth({
  required: true,
  description: 'Use a Tableau personal access token. For Tableau Cloud sites with MFA, PAT or a Weavz-managed custom OAuth app token is required by Tableau.',
  props: {
    serverUrl: Property.ShortText({ displayName: 'Tableau Server URL', description: 'Tenant origin, for example https://prod-useast-a.online.tableau.com.', required: true }),
    siteContentUrl: Property.ShortText({ displayName: 'Site Content URL', description: 'Tableau site content URL. Leave blank for the Default site.', required: false }),
    personalAccessTokenName: Property.ShortText({ displayName: 'Personal Access Token Name', required: true }),
    personalAccessTokenSecret: PieceAuth.SecretText({ displayName: 'Personal Access Token Secret', required: true }),
    apiVersion: Property.ShortText({ displayName: 'REST API Version', required: false, defaultValue: DEFAULT_API_VERSION }),
  },
  validate: async ({ auth }) => {
    try {
      await signIn(authProps(auth))
      return { valid: true }
    } catch (error) {
      return { valid: false, error: `Failed to validate Tableau credentials: ${error instanceof Error ? error.message : 'Unknown error'}` }
    }
  },
})

const pageProps = {
  pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 100 }),
  pageNumber: Property.Number({ displayName: 'Page Number', required: false, defaultValue: 1 }),
}

const validateConnection = createAction({
  name: 'validate_connection',
  displayName: 'Validate Connection',
  description: 'Validate Tableau credentials and return the signed-in site/user IDs.',
  requireAuth: true,
  props: {},
  async run(context) {
    const session = await signIn(authProps(context.auth))
    return { siteId: session.siteId, userId: session.userId, valid: true }
  },
})

const listWorkbooks = createAction({
  name: 'list_workbooks',
  displayName: 'List Workbooks',
  description: 'List Tableau workbooks visible to the token.',
  requireAuth: true,
  props: pageProps,
  async run(context) { return tableauRequest(context.auth, '/workbooks', { query: pageQuery(context.propsValue as JsonObject) }) },
})

const getWorkbook = createAction({
  name: 'get_workbook',
  displayName: 'Get Workbook',
  description: 'Get Tableau workbook details.',
  requireAuth: true,
  props: { workbookId: Property.ShortText({ displayName: 'Workbook ID', required: true }) },
  async run(context) {
    const props = context.propsValue as JsonObject
    return tableauRequest(context.auth, `/workbooks/${encodeSegment(props.workbookId, 'Workbook ID')}`)
  },
})

const listViews = createAction({
  name: 'list_views',
  displayName: 'List Views',
  description: 'List views on the Tableau site or within a workbook.',
  requireAuth: true,
  props: { workbookId: Property.ShortText({ displayName: 'Workbook ID', required: false }), ...pageProps },
  async run(context) {
    const props = context.propsValue as JsonObject
    const path = hasValue(props.workbookId) ? `/workbooks/${encodeSegment(props.workbookId, 'Workbook ID')}/views` : '/views'
    return tableauRequest(context.auth, path, { query: pageQuery(props) })
  },
})

const getView = createAction({
  name: 'get_view',
  displayName: 'Get View',
  description: 'Get Tableau view metadata.',
  requireAuth: true,
  props: { viewId: Property.ShortText({ displayName: 'View ID', required: true }) },
  async run(context) {
    const props = context.propsValue as JsonObject
    return tableauRequest(context.auth, `/views/${encodeSegment(props.viewId, 'View ID')}`)
  },
})

const listDatasources = createAction({
  name: 'list_datasources',
  displayName: 'List Data Sources',
  description: 'List Tableau data sources visible to the token.',
  requireAuth: true,
  props: pageProps,
  async run(context) { return tableauRequest(context.auth, '/datasources', { query: pageQuery(context.propsValue as JsonObject) }) },
})

const getDatasource = createAction({
  name: 'get_datasource',
  displayName: 'Get Data Source',
  description: 'Get Tableau data source details.',
  requireAuth: true,
  props: { datasourceId: Property.ShortText({ displayName: 'Data Source ID', required: true }) },
  async run(context) {
    const props = context.propsValue as JsonObject
    return tableauRequest(context.auth, `/datasources/${encodeSegment(props.datasourceId, 'Data Source ID')}`)
  },
})

const refreshDatasource = createAction({
  name: 'refresh_datasource',
  displayName: 'Refresh Data Source',
  description: 'Run an extract refresh task for a Tableau data source.',
  requireAuth: true,
  props: {
    datasourceId: Property.ShortText({ displayName: 'Data Source ID', required: true }),
    confirmRefresh: Property.Checkbox({ displayName: 'Confirm Refresh', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.confirmRefresh !== true) throw new Error('Confirm Refresh must be checked.')
    return tableauRequest(context.auth, `/datasources/${encodeSegment(props.datasourceId, 'Data Source ID')}/refresh`, { method: 'POST', body: {} })
  },
})

const refreshWorkbook = createAction({
  name: 'refresh_workbook',
  displayName: 'Refresh Workbook',
  description: 'Run an extract refresh task for a Tableau workbook.',
  requireAuth: true,
  props: {
    workbookId: Property.ShortText({ displayName: 'Workbook ID', required: true }),
    confirmRefresh: Property.Checkbox({ displayName: 'Confirm Refresh', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.confirmRefresh !== true) throw new Error('Confirm Refresh must be checked.')
    return tableauRequest(context.auth, `/workbooks/${encodeSegment(props.workbookId, 'Workbook ID')}/refresh`, { method: 'POST', body: {} })
  },
})

const exportViewData = createAction({
  name: 'export_view_data',
  displayName: 'Export View Data',
  description: 'Download Tableau view data as CSV text.',
  requireAuth: true,
  props: {
    viewId: Property.ShortText({ displayName: 'View ID', required: true }),
    queryParameters: Property.Json({ displayName: 'Query Parameters', description: 'Optional Tableau view filter/query parameters.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return tableauRequest(context.auth, `/views/${encodeSegment(props.viewId, 'View ID')}/data`, {
      query: objectValue(props.queryParameters),
      accept: 'text/csv,application/json',
    })
  },
})

const exportViewPdf = createAction({
  name: 'export_view_pdf',
  displayName: 'Export View PDF',
  description: 'Download a Tableau view as a PDF base64 payload.',
  requireAuth: true,
  props: {
    viewId: Property.ShortText({ displayName: 'View ID', required: true }),
    queryParameters: Property.Json({ displayName: 'Query Parameters', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return tableauRequest(context.auth, `/views/${encodeSegment(props.viewId, 'View ID')}/pdf`, {
      query: objectValue(props.queryParameters),
      accept: 'application/pdf',
    })
  },
})

const listWebhooks = createAction({
  name: 'list_webhooks',
  displayName: 'List Webhooks',
  description: 'List Tableau webhooks configured for the site.',
  requireAuth: true,
  props: {},
  async run(context) { return tableauRequest(context.auth, '/webhooks') },
})

const createWebhook = createAction({
  name: 'create_webhook',
  displayName: 'Create Webhook',
  description: 'Create a Tableau site webhook pointing to an HTTPS endpoint.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Webhook Name', required: true }),
    eventName: Property.StaticDropdown({
      displayName: 'Event Name',
      required: true,
      options: {
        options: [
          'DatasourceRefreshStarted',
          'DatasourceRefreshSucceeded',
          'DatasourceRefreshFailed',
          'WorkbookCreated',
          'WorkbookUpdated',
          'WorkbookDeleted',
        ].map(value => ({ label: value, value })),
      },
    }),
    destinationUrl: Property.ShortText({ displayName: 'Destination URL', description: 'HTTPS endpoint that Tableau will call.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const body = `<tsRequest><webhook name="${escapeXml(props.name)}"><webhook-source><webhook-source-event event-name="${escapeXml(props.eventName)}"/></webhook-source><webhook-destination><webhook-destination-http method="POST" url="${escapeXml(webhookDestinationUrl(props.destinationUrl))}"/></webhook-destination></webhook></tsRequest>`
    return tableauRequest(context.auth, '/webhooks', {
      method: 'POST',
      body,
      contentType: 'application/xml',
      accept: 'application/json',
    })
  },
})

function pollingTrigger(name: string, displayName: string, path: string, collectionKey: string) {
  return createTrigger({
    name,
    displayName,
    description: `Poll Tableau ${displayName.toLowerCase()} and emit newly created or updated records after the initial baseline.`,
    type: TriggerStrategy.POLLING,
    props: { ...pageProps },
    async onEnable(context) {
      const store = (context as unknown as { store?: PollingStore }).store
      if (!store) return
      const payload = await tableauRequest(context.auth, path, { query: pageQuery(context.propsValue as JsonObject) })
      const state = Object.fromEntries(arrayAt(payload, collectionKey).map(record => [recordId(record), recordVersion(record)]))
      await store.put(`tableau:${name}`, state)
    },
    async onDisable(context) {
      await (context as unknown as { store?: PollingStore }).store?.delete(`tableau:${name}`)
    },
    async run(context) {
      const store = (context as unknown as { store?: PollingStore }).store
      if (!store) throw new Error('Polling store is unavailable.')
      const key = `tableau:${name}`
      const previous = objectValue(await store.get(key)) ?? {}
      const payload = await tableauRequest(context.auth, path, { query: pageQuery(context.propsValue as JsonObject) })
      const records = arrayAt(payload, collectionKey)
      const next = Object.fromEntries(records.map(record => [recordId(record), recordVersion(record)]))
      await store.put(key, next)
      if (!Object.keys(previous).length) return []
      return records
        .filter(record => previous[recordId(record)] !== recordVersion(record))
        .map(record => ({ ...record, _dedupe_key: `tableau:${name}:${recordId(record)}:${recordVersion(record)}` }))
    },
    sampleData: { id: 'tableau-record-id', name: 'Executive Dashboard' },
  })
}

const workbookChanged = pollingTrigger('workbook_created_or_updated', 'Workbook Created or Updated', '/workbooks', 'workbooks')
const datasourceChanged = pollingTrigger('datasource_created_or_updated', 'Data Source Created or Updated', '/datasources', 'datasources')

export const tableau = createPiece({
  displayName: 'Tableau',
  description: 'List Tableau workbooks, views, and data sources; refresh extracts; export views; and manage site webhooks.',
  auth: tableauAuth,
  minimumSupportedRelease: '0.36.1',
  logoUrl: 'https://weavz.io/integrations/tableau.svg',
  authors: ['weavz'],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE],
  actions: [
    validateConnection,
    listWorkbooks,
    getWorkbook,
    listViews,
    getView,
    listDatasources,
    getDatasource,
    refreshDatasource,
    refreshWorkbook,
    exportViewData,
    exportViewPdf,
    listWebhooks,
    createWebhook,
  ],
  triggers: [workbookChanged, datasourceChanged],
})
