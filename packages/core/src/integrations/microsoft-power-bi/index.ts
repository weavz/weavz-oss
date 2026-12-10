import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

type PowerBiAuthShape = {
  access_token?: string
  accessToken?: string
  secret_text?: string
  props?: {
    access_token?: string
    accessToken?: string
    secret_text?: string
  }
}

type PollingStore = {
  get(key: string): Promise<unknown>
  put(key: string, value: unknown): Promise<unknown>
  delete(key: string): Promise<unknown>
}

const POWER_BI_BASE = 'https://api.powerbi.com/v1.0/myorg'

// Official Microsoft Power BI REST API docs checked 2026-06-21:
// https://learn.microsoft.com/en-us/rest/api/power-bi/
// API version anchor: Power BI REST APIs v1.0.

const powerBiAuth = PieceAuth.OAuth2({
  displayName: 'Microsoft Power BI OAuth2',
  required: true,
  authUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
  tokenUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
  scope: [
    'offline_access',
    'https://analysis.windows.net/powerbi/api/Workspace.Read.All',
    'https://analysis.windows.net/powerbi/api/Dashboard.Read.All',
    'https://analysis.windows.net/powerbi/api/Report.Read.All',
    'https://analysis.windows.net/powerbi/api/Dataset.Read.All',
    'https://analysis.windows.net/powerbi/api/Dataset.ReadWrite.All',
  ],
})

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

function tokenFromAuth(auth: unknown): string {
  if (typeof auth === 'string' && auth.trim()) return auth.trim()
  const value = auth as PowerBiAuthShape | undefined
  const token = value?.props?.access_token
    ?? value?.props?.accessToken
    ?? value?.props?.secret_text
    ?? value?.access_token
    ?? value?.accessToken
    ?? value?.secret_text
  if (typeof token !== 'string' || !token.trim()) throw new Error('Microsoft Power BI OAuth access token is missing.')
  return token.trim()
}

function encodeSegment(value: unknown, label = 'ID'): string {
  if (!hasValue(value)) throw new Error(`${label} is required.`)
  return encodeURIComponent(String(value))
}

function groupPrefix(workspaceId?: unknown): string {
  return hasValue(workspaceId) ? `/groups/${encodeSegment(workspaceId, 'Workspace ID')}` : ''
}

function addQuery(url: URL, query?: JsonObject) {
  for (const [key, value] of Object.entries(query ?? {})) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      for (const item of value) if (hasValue(item)) url.searchParams.append(key, String(item))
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
  return { body: text }
}

async function powerBiRequest(auth: unknown, path: string, options: { method?: string; query?: JsonObject; body?: unknown } = {}): Promise<unknown> {
  if (!path.startsWith('/') || path.startsWith('//') || /^https?:\/\//i.test(path)) throw new Error('Power BI API path must be relative.')
  const url = new URL(`${POWER_BI_BASE}${path}`)
  addQuery(url, options.query)
  const method = (options.method ?? 'GET').toUpperCase()
  const hasBody = options.body !== undefined && method !== 'GET' && method !== 'HEAD'
  const response = await fetch(url.toString(), {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${tokenFromAuth(auth)}`,
      ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(hasBody ? { body: JSON.stringify(options.body) } : {}),
  })
  const payload = await readResponse(response)
  if (!response.ok) {
    const errorPayload = objectValue(payload)
    const nestedError = objectValue(errorPayload?.error)
    const message = errorPayload ? String(errorPayload.message ?? nestedError?.message ?? errorPayload.error ?? errorPayload.body ?? JSON.stringify(errorPayload)) : String(payload)
    throw new Error(`Power BI API error (${response.status}): ${message}`)
  }
  return payload
}

function listPath(resource: string, props: JsonObject): string {
  return `${groupPrefix(props.workspaceId)}/${resource}`
}

function itemPath(resource: string, idProp: string, props: JsonObject): string {
  return `${groupPrefix(props.workspaceId)}/${resource}/${encodeSegment(props[idProp], idProp)}`
}

function pageQuery(props: JsonObject): JsonObject {
  return clean({ '$top': props.top, '$skip': props.skip })
}

const workspaceProp = {
  workspaceId: Property.ShortText({
    displayName: 'Workspace ID',
    description: 'Optional Power BI group/workspace ID. Leave blank for My workspace.',
    required: false,
  }),
}

const pagingProps = {
  top: Property.Number({ displayName: 'Top', description: 'Maximum items to return.', required: false, defaultValue: 100 }),
  skip: Property.Number({ displayName: 'Skip', required: false }),
}

const validateConnection = createAction({
  name: 'validate_connection',
  displayName: 'Validate Connection',
  description: 'Validate the Power BI OAuth token by listing accessible workspaces.',
  requireAuth: true,
  props: {},
  async run(context) {
    return powerBiRequest(context.auth, '/groups', { query: { '$top': 1 } })
  },
})

const listWorkspaces = createAction({
  name: 'list_workspaces',
  displayName: 'List Workspaces',
  description: 'List Power BI workspaces accessible to the token.',
  requireAuth: true,
  props: pagingProps,
  async run(context) {
    return powerBiRequest(context.auth, '/groups', { query: pageQuery(context.propsValue as JsonObject) })
  },
})

const listDashboards = createAction({
  name: 'list_dashboards',
  displayName: 'List Dashboards',
  description: 'List dashboards in My workspace or a specific Power BI workspace.',
  requireAuth: true,
  props: { ...workspaceProp },
  async run(context) {
    return powerBiRequest(context.auth, listPath('dashboards', context.propsValue as JsonObject))
  },
})

const getDashboard = createAction({
  name: 'get_dashboard',
  displayName: 'Get Dashboard',
  description: 'Get details for a Power BI dashboard.',
  requireAuth: true,
  props: { ...workspaceProp, dashboardId: Property.ShortText({ displayName: 'Dashboard ID', required: true }) },
  async run(context) {
    return powerBiRequest(context.auth, itemPath('dashboards', 'dashboardId', context.propsValue as JsonObject))
  },
})

const listReports = createAction({
  name: 'list_reports',
  displayName: 'List Reports',
  description: 'List reports in My workspace or a specific Power BI workspace.',
  requireAuth: true,
  props: { ...workspaceProp },
  async run(context) {
    return powerBiRequest(context.auth, listPath('reports', context.propsValue as JsonObject))
  },
})

const getReport = createAction({
  name: 'get_report',
  displayName: 'Get Report',
  description: 'Get details for a Power BI report.',
  requireAuth: true,
  props: { ...workspaceProp, reportId: Property.ShortText({ displayName: 'Report ID', required: true }) },
  async run(context) {
    return powerBiRequest(context.auth, itemPath('reports', 'reportId', context.propsValue as JsonObject))
  },
})

const listDatasets = createAction({
  name: 'list_datasets',
  displayName: 'List Datasets',
  description: 'List datasets in My workspace or a specific Power BI workspace.',
  requireAuth: true,
  props: { ...workspaceProp },
  async run(context) {
    return powerBiRequest(context.auth, listPath('datasets', context.propsValue as JsonObject))
  },
})

const getDataset = createAction({
  name: 'get_dataset',
  displayName: 'Get Dataset',
  description: 'Get details for a Power BI dataset.',
  requireAuth: true,
  props: { ...workspaceProp, datasetId: Property.ShortText({ displayName: 'Dataset ID', required: true }) },
  async run(context) {
    return powerBiRequest(context.auth, itemPath('datasets', 'datasetId', context.propsValue as JsonObject))
  },
})

const refreshDataset = createAction({
  name: 'refresh_dataset',
  displayName: 'Refresh Dataset',
  description: 'Trigger an on-demand refresh for a Power BI dataset.',
  requireAuth: true,
  props: {
    ...workspaceProp,
    datasetId: Property.ShortText({ displayName: 'Dataset ID', required: true }),
    notifyOption: Property.StaticDropdown({
      displayName: 'Notify Option',
      required: false,
      options: { options: ['MailOnCompletion', 'MailOnFailure', 'NoNotification'].map(value => ({ label: value, value })) },
    }),
    refreshType: Property.StaticDropdown({
      displayName: 'Enhanced Refresh Type',
      description: 'Optional enhanced refresh type for Premium capacities.',
      required: false,
      options: { options: ['Full', 'Automatic', 'Calculate', 'ClearValues', 'DataOnly', 'Defragment'].map(value => ({ label: value, value })) },
    }),
    commitMode: Property.StaticDropdown({
      displayName: 'Commit Mode',
      required: false,
      options: { options: ['transactional', 'partialBatch'].map(value => ({ label: value, value })) },
    }),
    maxParallelism: Property.Number({ displayName: 'Max Parallelism', required: false }),
    retryCount: Property.Number({ displayName: 'Retry Count', required: false }),
    objects: Property.Array({ displayName: 'Objects', description: 'Optional enhanced refresh objects such as tables or partitions.', required: false }),
    confirmRefresh: Property.Checkbox({ displayName: 'Confirm Dataset Refresh', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.confirmRefresh !== true) throw new Error('Confirm Dataset Refresh must be checked.')
    const body = clean({
      notifyOption: props.notifyOption,
      type: props.refreshType,
      commitMode: props.commitMode,
      maxParallelism: props.maxParallelism,
      retryCount: props.retryCount,
      objects: props.objects,
    })
    return powerBiRequest(context.auth, `${itemPath('datasets', 'datasetId', props)}/refreshes`, {
      method: 'POST',
      body: Object.keys(body).length ? body : undefined,
    })
  },
})

const getRefreshHistory = createAction({
  name: 'get_refresh_history',
  displayName: 'Get Refresh History',
  description: 'Get recent refresh history for a Power BI dataset.',
  requireAuth: true,
  props: { ...workspaceProp, datasetId: Property.ShortText({ displayName: 'Dataset ID', required: true }), top: Property.Number({ displayName: 'Top', required: false, defaultValue: 20 }) },
  async run(context) {
    const props = context.propsValue as JsonObject
    return powerBiRequest(context.auth, `${itemPath('datasets', 'datasetId', props)}/refreshes`, { query: clean({ '$top': props.top }) })
  },
})

const createReportExport = createAction({
  name: 'create_report_export',
  displayName: 'Create Report Export',
  description: 'Start an asynchronous export-to-file job for a Power BI report.',
  requireAuth: true,
  props: {
    ...workspaceProp,
    reportId: Property.ShortText({ displayName: 'Report ID', required: true }),
    format: Property.StaticDropdown({ displayName: 'Format', required: true, defaultValue: 'PDF', options: { options: ['PDF', 'PPTX', 'PNG'].map(value => ({ label: value, value })) } }),
    configuration: Property.Json({ displayName: 'Power BI Report Configuration', description: 'Optional export report configuration JSON.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return powerBiRequest(context.auth, `${itemPath('reports', 'reportId', props)}/ExportTo`, {
      method: 'POST',
      body: clean({ format: props.format, powerBIReportConfiguration: objectValue(props.configuration) }),
    })
  },
})

const getReportExport = createAction({
  name: 'get_report_export',
  displayName: 'Get Report Export',
  description: 'Get status and download URL metadata for a Power BI report export job.',
  requireAuth: true,
  props: {
    ...workspaceProp,
    reportId: Property.ShortText({ displayName: 'Report ID', required: true }),
    exportId: Property.ShortText({ displayName: 'Export ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return powerBiRequest(context.auth, `${itemPath('reports', 'reportId', props)}/exports/${encodeSegment(props.exportId, 'Export ID')}`)
  },
})

function refreshRecords(payload: unknown): JsonObject[] {
  const value = objectValue(payload)?.value
  return Array.isArray(value) ? value.filter(objectValue) as JsonObject[] : []
}

function recordKey(record: JsonObject): string {
  return String(record.requestId ?? record.id ?? `${record.startTime ?? ''}:${record.endTime ?? ''}:${record.status ?? ''}`)
}

const datasetRefreshStatusChanged = createTrigger({
  name: 'dataset_refresh_status_changed',
  displayName: 'Dataset Refresh Status Changed',
  description: 'Poll a Power BI dataset and emit refresh history entries when their status changes.',
  type: TriggerStrategy.POLLING,
  props: {
    ...workspaceProp,
    datasetId: Property.ShortText({ displayName: 'Dataset ID', required: true }),
    statuses: Property.Array({ displayName: 'Statuses', description: 'Optional statuses to emit, for example Completed or Failed.', required: false }),
    top: Property.Number({ displayName: 'History Entries', required: false, defaultValue: 20 }),
  },
  async onEnable(context) {
    const props = context.propsValue as JsonObject
    const store = (context as unknown as { store?: PollingStore }).store
    if (!store) return
    const payload = await powerBiRequest(context.auth, `${itemPath('datasets', 'datasetId', props)}/refreshes`, { query: clean({ '$top': props.top ?? 20 }) })
    const state = Object.fromEntries(refreshRecords(payload).map(record => [recordKey(record), String(record.status ?? '')]))
    await store.put(`powerBiDatasetRefresh:${String(props.workspaceId ?? 'my')}:${String(props.datasetId)}`, state)
  },
  async onDisable(context) {
    const props = context.propsValue as JsonObject
    await (context as unknown as { store?: PollingStore }).store?.delete(`powerBiDatasetRefresh:${String(props.workspaceId ?? 'my')}:${String(props.datasetId)}`)
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const store = (context as unknown as { store?: PollingStore }).store
    if (!store) throw new Error('Polling store is unavailable.')
    const key = `powerBiDatasetRefresh:${String(props.workspaceId ?? 'my')}:${String(props.datasetId)}`
    const previous = objectValue(await store.get(key)) ?? {}
    const statuses = Array.isArray(props.statuses) && props.statuses.length ? new Set(props.statuses.map(String)) : undefined
    const payload = await powerBiRequest(context.auth, `${itemPath('datasets', 'datasetId', props)}/refreshes`, { query: clean({ '$top': props.top ?? 20 }) })
    const records = refreshRecords(payload)
    const next = Object.fromEntries(records.map(record => [recordKey(record), String(record.status ?? '')]))
    await store.put(key, next)
    if (!Object.keys(previous).length) return []
    return records
      .filter(record => previous[recordKey(record)] !== String(record.status ?? ''))
      .filter(record => !statuses || statuses.has(String(record.status ?? '')))
      .map(record => ({ ...record, _dedupe_key: `power-bi:dataset-refresh:${recordKey(record)}:${String(record.status ?? '')}` }))
  },
  sampleData: { requestId: 'refresh-1', status: 'Completed', refreshType: 'ViaApi' },
})

export const microsoftPowerBi = createPiece({
  displayName: 'Microsoft Power BI',
  description: 'Manage Power BI workspaces, dashboards, reports, datasets, refreshes, and report exports.',
  auth: powerBiAuth,
  minimumSupportedRelease: '0.36.1',
  logoUrl: 'https://weavz.io/integrations/microsoft-power-bi.svg',
  authors: ['weavz'],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE],
  actions: [
    validateConnection,
    listWorkspaces,
    listDashboards,
    getDashboard,
    listReports,
    getReport,
    listDatasets,
    getDataset,
    refreshDataset,
    getRefreshHistory,
    createReportExport,
    getReportExport,
  ],
  triggers: [datasetRefreshStatusChanged],
})
