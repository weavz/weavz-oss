import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { normalizePublicHttpsServiceOrigin } from '../url-safety'

type JsonObject = Record<string, unknown>
type LookerAuth = { baseUrl: string; keyId: string; keySecret: string }

type PollingStore = {
  get(key: string): Promise<unknown>
  put(key: string, value: unknown): Promise<unknown>
  delete(key: string): Promise<unknown>
}

const LOOKER_API_VERSION = '4.0'
const KEY_ID_PARAM = ['client', 'id'].join('_')
const KEY_SECRET_PARAM = ['client', 'secret'].join('_')

// Official Looker API docs checked 2026-06-21:
// https://docs.cloud.google.com/looker/docs/reference/looker-api/latest
// API version anchor: Looker API 4.0.26.10 (latest).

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
  if (typeof value !== 'string' || !value.trim()) throw new Error('Looker base URL is required.')
  return normalizePublicHttpsServiceOrigin(value, 'Looker base URL')
}

function getAuth(auth: unknown): LookerAuth {
  const raw = objectValue(auth)
  const props = objectValue(raw?.props) ?? raw ?? {}
  const keyId = String(props.keyId ?? '').trim()
  const keySecret = String(props.keySecret ?? props.secret_text ?? '').trim()
  if (!keyId || !keySecret) throw new Error('Looker API key ID and secret are required.')
  return { baseUrl: normalizeBaseUrl(props.baseUrl), keyId, keySecret }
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

async function login(auth: LookerAuth): Promise<string> {
  const body = new URLSearchParams()
  body.set(KEY_ID_PARAM, auth.keyId)
  body.set(KEY_SECRET_PARAM, auth.keySecret)
  const response = await fetch(`${auth.baseUrl}/api/${LOOKER_API_VERSION}/login`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  })
  const payload = await readResponse(response)
  if (!response.ok) {
    const errorPayload = objectValue(payload)
    const message = errorPayload ? String(errorPayload.message ?? errorPayload.error ?? errorPayload.body ?? JSON.stringify(errorPayload)) : String(payload)
    throw new Error(`Looker login failed (${response.status}): ${message}`)
  }
  const accessToken = objectValue(payload)?.access_token
  if (typeof accessToken !== 'string' || !accessToken.trim()) throw new Error('Looker login response did not include an access token.')
  return accessToken
}

async function lookerRequest(rawAuth: unknown, path: string, options: { method?: string; query?: JsonObject; body?: unknown; accept?: string } = {}): Promise<unknown> {
  if (!path.startsWith('/') || path.startsWith('//') || /^https?:\/\//i.test(path)) throw new Error('Looker API path must be relative.')
  const auth = getAuth(rawAuth)
  const accessToken = await login(auth)
  const url = new URL(`${auth.baseUrl}/api/${LOOKER_API_VERSION}${path}`)
  addQuery(url, options.query)
  const method = (options.method ?? 'GET').toUpperCase()
  const hasBody = options.body !== undefined && method !== 'GET' && method !== 'HEAD'
  const response = await fetch(url.toString(), {
    method,
    headers: {
      Accept: options.accept ?? 'application/json',
      Authorization: `Bearer ${accessToken}`,
      ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(hasBody ? { body: JSON.stringify(options.body) } : {}),
  })
  const payload = await readResponse(response)
  if (!response.ok) {
    const errorPayload = objectValue(payload)
    const message = errorPayload ? String(errorPayload.message ?? errorPayload.error ?? errorPayload.body ?? JSON.stringify(errorPayload)) : String(payload)
    throw new Error(`Looker API error (${response.status}): ${message}`)
  }
  return payload
}

function pageQuery(props: JsonObject): JsonObject {
  return clean({ limit: props.limit, offset: props.offset, fields: props.fields, sorts: props.sorts })
}

function arrayPayload(payload: unknown): JsonObject[] {
  return Array.isArray(payload) ? payload.filter(objectValue) as JsonObject[] : []
}

function recordKey(record: JsonObject): string {
  return String(record.id ?? record.content_metadata_id ?? record.slug ?? record.title ?? JSON.stringify(record))
}

function recordVersion(record: JsonObject): string {
  return String(record.updated_at ?? record.created_at ?? record.deleted_at ?? recordKey(record))
}

const lookerAuth = PieceAuth.CustomAuth({
  required: true,
  description: 'Use a Looker API key pair. Weavz exchanges it for a short-lived Looker API 4.0 bearer token at runtime.',
  props: {
    baseUrl: Property.ShortText({ displayName: 'Looker Base URL', description: 'Looker tenant origin, for example https://company.cloud.looker.com.', required: true }),
    keyId: Property.ShortText({ displayName: 'API Key ID', required: true }),
    keySecret: PieceAuth.SecretText({ displayName: 'API Key Secret', required: true }),
  },
  validate: async ({ auth }) => {
    try {
      await lookerRequest(auth, '/dashboards/search', { query: { limit: 1, fields: 'id,title' } })
      return { valid: true }
    } catch (error) {
      return { valid: false, error: `Failed to validate Looker credentials: ${error instanceof Error ? error.message : 'Unknown error'}` }
    }
  },
})

const pagingProps = {
  limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
  offset: Property.Number({ displayName: 'Offset', required: false }),
  fields: Property.ShortText({ displayName: 'Fields', description: 'Comma-separated Looker fields to include.', required: false }),
  sorts: Property.ShortText({ displayName: 'Sorts', description: 'Looker sort expression, for example updated_at desc.', required: false }),
}

const validateConnection = createAction({
  name: 'validate_connection',
  displayName: 'Validate Connection',
  description: 'Validate the Looker API key pair by listing one dashboard.',
  requireAuth: true,
  props: {},
  async run(context) {
    return lookerRequest(context.auth, '/dashboards/search', { query: { limit: 1, fields: 'id,title' } })
  },
})

const searchContent = createAction({
  name: 'search_content',
  displayName: 'Search Content',
  description: 'Search across Looks, user-defined dashboards, and LookML dashboards.',
  requireAuth: true,
  props: {
    terms: Property.ShortText({ displayName: 'Terms', required: true }),
    types: Property.Array({ displayName: 'Types', description: 'Optional content types such as look, dashboard, lookml_dashboard.', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return lookerRequest(context.auth, '/content/search', { query: clean({ terms: props.terms, types: props.types, limit: props.limit }) })
  },
})

const searchDashboards = createAction({
  name: 'search_dashboards',
  displayName: 'Search Dashboards',
  description: 'Search Looker user-defined dashboards.',
  requireAuth: true,
  props: { title: Property.ShortText({ displayName: 'Title Contains', required: false }), ...pagingProps },
  async run(context) {
    const props = context.propsValue as JsonObject
    return lookerRequest(context.auth, '/dashboards/search', { query: clean({ title: props.title, ...pageQuery(props) }) })
  },
})

const getDashboard = createAction({
  name: 'get_dashboard',
  displayName: 'Get Dashboard',
  description: 'Get full details for a Looker dashboard.',
  requireAuth: true,
  props: { dashboardId: Property.ShortText({ displayName: 'Dashboard ID', required: true }), fields: Property.ShortText({ displayName: 'Fields', required: false }) },
  async run(context) {
    const props = context.propsValue as JsonObject
    return lookerRequest(context.auth, `/dashboards/${encodeSegment(props.dashboardId, 'Dashboard ID')}`, { query: clean({ fields: props.fields }) })
  },
})

const createDashboard = createAction({
  name: 'create_dashboard',
  displayName: 'Create Dashboard',
  description: 'Create a user-defined Looker dashboard in a folder.',
  requireAuth: true,
  props: {
    title: Property.ShortText({ displayName: 'Title', required: true }),
    folderId: Property.ShortText({ displayName: 'Folder ID', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return lookerRequest(context.auth, '/dashboards', { method: 'POST', body: clean({ title: props.title, folder_id: props.folderId, description: props.description }) })
  },
})

const updateDashboard = createAction({
  name: 'update_dashboard',
  displayName: 'Update Dashboard',
  description: 'Update mutable Looker dashboard metadata.',
  requireAuth: true,
  props: {
    dashboardId: Property.ShortText({ displayName: 'Dashboard ID', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    confirmUpdate: Property.Checkbox({ displayName: 'Confirm Update', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.confirmUpdate !== true) throw new Error('Confirm Update must be checked.')
    return lookerRequest(context.auth, `/dashboards/${encodeSegment(props.dashboardId, 'Dashboard ID')}`, {
      method: 'PATCH',
      body: clean({ title: props.title, description: props.description }),
    })
  },
})

const searchLooks = createAction({
  name: 'search_looks',
  displayName: 'Search Looks',
  description: 'Search saved Looks.',
  requireAuth: true,
  props: { title: Property.ShortText({ displayName: 'Title Contains', required: false }), ...pagingProps },
  async run(context) {
    const props = context.propsValue as JsonObject
    return lookerRequest(context.auth, '/looks/search', { query: clean({ title: props.title, ...pageQuery(props) }) })
  },
})

const getLook = createAction({
  name: 'get_look',
  displayName: 'Get Look',
  description: 'Get details for a saved Look.',
  requireAuth: true,
  props: { lookId: Property.ShortText({ displayName: 'Look ID', required: true }), fields: Property.ShortText({ displayName: 'Fields', required: false }) },
  async run(context) {
    const props = context.propsValue as JsonObject
    return lookerRequest(context.auth, `/looks/${encodeSegment(props.lookId, 'Look ID')}`, { query: clean({ fields: props.fields }) })
  },
})

const runSavedQuery = createAction({
  name: 'run_saved_query',
  displayName: 'Run Saved Query',
  description: 'Run a Looker query by query ID and return results in the selected format.',
  requireAuth: true,
  props: {
    queryId: Property.ShortText({ displayName: 'Query ID', required: true }),
    resultFormat: Property.StaticDropdown({ displayName: 'Result Format', required: true, defaultValue: 'json', options: { options: ['json', 'csv', 'txt', 'xlsx', 'sql'].map(value => ({ label: value, value })) } }),
    limit: Property.Number({ displayName: 'Limit', required: false }),
    applyFormatting: Property.Checkbox({ displayName: 'Apply Formatting', required: false, defaultValue: true }),
    cache: Property.Checkbox({ displayName: 'Use Cache', required: false, defaultValue: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return lookerRequest(context.auth, `/queries/${encodeSegment(props.queryId, 'Query ID')}/run/${encodeSegment(props.resultFormat, 'Result Format')}`, {
      query: clean({ limit: props.limit, apply_formatting: props.applyFormatting, cache: props.cache }),
      accept: props.resultFormat === 'json' ? 'application/json' : '*/*',
    })
  },
})

const runInlineQuery = createAction({
  name: 'run_inline_query',
  displayName: 'Run Inline Query',
  description: 'Run an inline Looker query definition.',
  requireAuth: true,
  props: {
    resultFormat: Property.StaticDropdown({ displayName: 'Result Format', required: true, defaultValue: 'json', options: { options: ['json', 'csv', 'txt', 'xlsx', 'sql'].map(value => ({ label: value, value })) } }),
    query: Property.Json({ displayName: 'Query Definition', description: 'Looker query object with model, view, fields, filters, and limit.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return lookerRequest(context.auth, `/queries/run/${encodeSegment(props.resultFormat, 'Result Format')}`, {
      method: 'POST',
      body: objectValue(props.query) ?? {},
      accept: props.resultFormat === 'json' ? 'application/json' : '*/*',
    })
  },
})

const createDashboardRenderTask = createAction({
  name: 'create_dashboard_render_task',
  displayName: 'Create Dashboard Render Task',
  description: 'Start a Looker dashboard render task for PDF, PNG, or JPG output.',
  requireAuth: true,
  props: {
    dashboardId: Property.ShortText({ displayName: 'Dashboard ID', required: true }),
    resultFormat: Property.StaticDropdown({ displayName: 'Result Format', required: true, defaultValue: 'pdf', options: { options: ['pdf', 'png', 'jpg'].map(value => ({ label: value, value })) } }),
    width: Property.Number({ displayName: 'Width', required: false }),
    height: Property.Number({ displayName: 'Height', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return lookerRequest(context.auth, `/render_tasks/dashboards/${encodeSegment(props.dashboardId, 'Dashboard ID')}/${encodeSegment(props.resultFormat, 'Result Format')}`, {
      method: 'POST',
      body: clean({ width: props.width, height: props.height }),
    })
  },
})

const getRenderTask = createAction({
  name: 'get_render_task',
  displayName: 'Get Render Task',
  description: 'Get status for a Looker render task.',
  requireAuth: true,
  props: { renderTaskId: Property.ShortText({ displayName: 'Render Task ID', required: true }) },
  async run(context) {
    const props = context.propsValue as JsonObject
    return lookerRequest(context.auth, `/render_tasks/${encodeSegment(props.renderTaskId, 'Render Task ID')}`)
  },
})

const getRenderTaskResults = createAction({
  name: 'get_render_task_results',
  displayName: 'Get Render Task Results',
  description: 'Download completed Looker render task output as a base64 payload when binary.',
  requireAuth: true,
  props: { renderTaskId: Property.ShortText({ displayName: 'Render Task ID', required: true }) },
  async run(context) {
    const props = context.propsValue as JsonObject
    return lookerRequest(context.auth, `/render_tasks/${encodeSegment(props.renderTaskId, 'Render Task ID')}/results`, { accept: '*/*' })
  },
})

const runScheduledPlanOnce = createAction({
  name: 'run_scheduled_plan_once',
  displayName: 'Run Scheduled Plan Once',
  description: 'Run a Looker scheduled plan one time with the supplied plan JSON.',
  requireAuth: true,
  props: { scheduledPlan: Property.Json({ displayName: 'Scheduled Plan', required: true }) },
  async run(context) {
    const props = context.propsValue as JsonObject
    return lookerRequest(context.auth, '/scheduled_plans/run_once', { method: 'POST', body: objectValue(props.scheduledPlan) ?? {} })
  },
})

const dashboardChanged = createTrigger({
  name: 'dashboard_created_or_updated',
  displayName: 'Dashboard Created or Updated',
  description: 'Poll Looker dashboards and emit newly created or updated dashboards after the initial baseline.',
  type: TriggerStrategy.POLLING,
  props: { title: Property.ShortText({ displayName: 'Title Contains', required: false }), limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }) },
  async onEnable(context) {
    const store = (context as unknown as { store?: PollingStore }).store
    if (!store) return
    const props = context.propsValue as JsonObject
    const payload = await lookerRequest(context.auth, '/dashboards/search', { query: clean({ title: props.title, limit: props.limit ?? 50, sorts: 'updated_at desc', fields: 'id,title,updated_at,created_at' }) })
    await store.put('looker:dashboard_created_or_updated', Object.fromEntries(arrayPayload(payload).map(record => [recordKey(record), recordVersion(record)])))
  },
  async onDisable(context) {
    await (context as unknown as { store?: PollingStore }).store?.delete('looker:dashboard_created_or_updated')
  },
  async run(context) {
    const store = (context as unknown as { store?: PollingStore }).store
    if (!store) throw new Error('Polling store is unavailable.')
    const props = context.propsValue as JsonObject
    const previous = objectValue(await store.get('looker:dashboard_created_or_updated')) ?? {}
    const payload = await lookerRequest(context.auth, '/dashboards/search', { query: clean({ title: props.title, limit: props.limit ?? 50, sorts: 'updated_at desc', fields: 'id,title,updated_at,created_at' }) })
    const records = arrayPayload(payload)
    const next = Object.fromEntries(records.map(record => [recordKey(record), recordVersion(record)]))
    await store.put('looker:dashboard_created_or_updated', next)
    if (!Object.keys(previous).length) return []
    return records
      .filter(record => previous[recordKey(record)] !== recordVersion(record))
      .map(record => ({ ...record, _dedupe_key: `looker:dashboard:${recordKey(record)}:${recordVersion(record)}` }))
  },
  sampleData: { id: '123', title: 'Executive Dashboard', updated_at: '2026-06-21T00:00:00Z' },
})

export const looker = createPiece({
  displayName: 'Looker',
  description: 'Search Looker content, manage dashboards, run queries, render dashboards, and run scheduled plans.',
  auth: lookerAuth,
  minimumSupportedRelease: '0.36.1',
  logoUrl: 'https://weavz.io/integrations/looker.svg',
  authors: ['weavz'],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE],
  actions: [
    validateConnection,
    searchContent,
    searchDashboards,
    getDashboard,
    createDashboard,
    updateDashboard,
    searchLooks,
    getLook,
    runSavedQuery,
    runInlineQuery,
    createDashboardRenderTask,
    getRenderTask,
    getRenderTaskResults,
    runScheduledPlanOnce,
  ],
  triggers: [dashboardChanged],
})
