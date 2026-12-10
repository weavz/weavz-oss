import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type JsonObject = Record<string, unknown>
type HexAuth = { baseUrl: string; token: string }
type HexContext = {
  auth?: unknown
  propsValue: JsonObject
  store: { get(key: string): Promise<unknown>; put(key: string, value: unknown): Promise<void>; delete(key: string): Promise<void> }
}

const PRIVATE_IPV4 = [/^10\./, /^127\./, /^169\.254\./, /^172\.(1[6-9]|2\d|3[0-1])\./, /^192\.168\./, /^0\./]
const METHODS = ['GET', 'POST', 'PATCH', 'DELETE'] as const

// Official Hex API docs checked 2026-06-20:
// https://learn.hex.tech/docs/api-integrations/api/overview
// https://learn.hex.tech/docs/api-integrations/api/reference
// API version anchor: Hex public API /api/v1 on app.hex.tech, eu.hex.tech, or customer Hex tenant hosts.

function isObject(value: unknown): value is JsonObject {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function normalizeBaseUrl(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error('Hex base URL is required.')
  const url = new URL(value.trim())
  if (url.protocol !== 'https:') throw new Error('Hex base URL must start with https://.')
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Hex base URL must include only the tenant host, with no path, credentials, query parameters, or fragments.')
  }
  const host = url.hostname.toLowerCase()
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || PRIVATE_IPV4.some(pattern => pattern.test(host))) {
    throw new Error('Hex base URL must use a public Hex tenant host.')
  }
  return url.origin
}

function getAuth(auth: unknown): HexAuth {
  const props = isObject(auth) && isObject(auth.props) ? auth.props : isObject(auth) ? auth : {}
  const token = props.token ?? props.accessToken ?? props.access_token
  if (typeof token !== 'string' || !token.trim()) throw new Error('Hex API token is required.')
  return { baseUrl: normalizeBaseUrl(props.baseUrl ?? 'https://app.hex.tech'), token: token.trim() }
}

function clean(values: JsonObject): JsonObject {
  const result: JsonObject = {}
  for (const [key, value] of Object.entries(values)) if (hasValue(value)) result[key] = value
  return result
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

function apiPath(path: string): string {
  const trimmed = path.trim()
  if (!trimmed.startsWith('/') || /^https?:\/\//i.test(trimmed) || trimmed.startsWith('//')) throw new Error('Hex API path must be relative and start with /.')
  if (/%(?:2e|2f|5c)/i.test(trimmed)) throw new Error('Hex API path must not contain encoded dot, slash, or backslash characters.')
  const prefixed = trimmed.startsWith('/api/v1/') || trimmed === '/api/v1' ? trimmed : `/api/v1${trimmed}`
  const url = new URL(`https://app.hex.tech${prefixed}`)
  if (!url.pathname.startsWith('/api/v1/')) throw new Error('Hex API path escaped the /api/v1 boundary.')
  return `${url.pathname}${url.search}`
}

async function parseResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: true, status: response.status }
  if ((response.headers.get('content-type') ?? '').includes('json')) {
    try { return JSON.parse(text) } catch { return { body: text } }
  }
  return { body: text }
}

async function hexRequest(auth: HexAuth, path: string, options: { method?: string; query?: JsonObject; body?: unknown } = {}): Promise<unknown> {
  const method = (options.method ?? 'GET').toUpperCase()
  const url = new URL(`${auth.baseUrl}${apiPath(path)}`)
  addQuery(url, options.query)
  const hasBody = options.body !== undefined && method !== 'GET' && method !== 'HEAD'
  const response = await fetch(url.toString(), {
    method,
    headers: { Accept: 'application/json', Authorization: `Bearer ${auth.token}`, ...(hasBody ? { 'Content-Type': 'application/json' } : {}) },
    ...(hasBody ? { body: JSON.stringify(options.body) } : {}),
  })
  const payload = await parseResponse(response)
  if (!response.ok) {
    const message = isObject(payload) ? String(payload.message ?? payload.error ?? payload.detail ?? JSON.stringify(payload)) : String(payload)
    throw new Error(`Hex API error (${response.status}): ${message}`)
  }
  return payload
}

function id(value: unknown): string {
  if (!hasValue(value)) throw new Error('Required ID is missing.')
  return encodeURIComponent(String(value))
}

const hexAuth = PieceAuth.CustomAuth({
  required: true,
  description: 'Create a Hex personal access token or workspace token from Hex API keys. Tokens are sent as bearer tokens and inherit Hex permissions/scopes.',
  props: {
    baseUrl: Property.ShortText({ displayName: 'Hex Base URL', description: 'Hex tenant origin, for example https://app.hex.tech or https://eu.hex.tech.', required: true, defaultValue: 'https://app.hex.tech' }),
    token: PieceAuth.SecretText({ displayName: 'API Token', description: 'Hex personal access token or workspace token.', required: true }),
  },
  validate: async ({ auth }) => {
    try {
      await hexRequest(getAuth(auth), '/projects', { query: { limit: 1 } })
      return { valid: true }
    } catch (error) {
      return { valid: false, error: `Failed to validate Hex API token: ${error instanceof Error ? error.message : 'Unknown error'}` }
    }
  },
})

const pageProps = {
  limit: Property.Number({ displayName: 'Limit', description: 'Maximum number of items to return.', required: false, defaultValue: 50 }),
  after: Property.ShortText({ displayName: 'After Cursor', description: 'Pagination cursor from the previous response.', required: false }),
}

function pageQuery(props: JsonObject): JsonObject {
  return clean({ limit: props.limit, after: props.after })
}

const validateConnection = createAction({
  name: 'validate_connection',
  displayName: 'Validate Connection',
  description: 'Validate the Hex API token by listing one project.',
  requireAuth: true,
  props: {},
  async run(context) { return hexRequest(getAuth(context.auth), '/projects', { query: { limit: 1 } }) },
})

const listProjects = createAction({
  name: 'list_projects',
  displayName: 'List Projects',
  description: 'List Hex projects visible to the token.',
  requireAuth: true,
  props: pageProps,
  async run(context) { return hexRequest(getAuth(context.auth), '/projects', { query: pageQuery(context.propsValue as unknown as JsonObject) }) },
})

const getProject = createAction({
  name: 'get_project',
  displayName: 'Get Project',
  description: 'Get metadata for a Hex project.',
  requireAuth: true,
  props: { projectId: Property.ShortText({ displayName: 'Project ID', description: 'Hex project UUID.', required: true }) },
  async run(context) {
    const props = context.propsValue as unknown as { projectId: string }
    return hexRequest(getAuth(context.auth), `/projects/${id(props.projectId)}`)
  },
})

const runProject = createAction({
  name: 'run_project',
  displayName: 'Run Project',
  description: 'Run a published Hex project with optional input parameters and cache controls.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', description: 'Hex project UUID.', required: true }),
    inputParams: Property.Json({ displayName: 'Input Parameters', description: 'Optional inputParams object for the published project.', required: false }),
    updatePublishedResults: Property.Checkbox({ displayName: 'Update Published Results', description: 'When true, update the published app cache state.', required: false, defaultValue: false }),
    useCachedSqlResults: Property.Checkbox({ displayName: 'Use Cached SQL Results', description: 'When false, SQL cells run without cached SQL results.', required: false, defaultValue: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject & { projectId: string }
    return hexRequest(getAuth(context.auth), `/projects/${id(props.projectId)}/runs`, {
      method: 'POST',
      body: clean({ inputParams: isObject(props.inputParams) ? props.inputParams : undefined, updatePublishedResults: props.updatePublishedResults, useCachedSqlResults: props.useCachedSqlResults }),
    })
  },
})

const listProjectRuns = createAction({
  name: 'list_project_runs',
  displayName: 'List Project Runs',
  description: 'List API-triggered runs for a Hex project.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', description: 'Hex project UUID.', required: true }),
    statusFilter: Property.StaticDropdown({ displayName: 'Status Filter', required: false, options: { options: ['PENDING', 'RUNNING', 'COMPLETED', 'ERRORED', 'KILLED'].map(value => ({ label: value, value })) } }),
    ...pageProps,
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject & { projectId: string }
    return hexRequest(getAuth(context.auth), `/projects/${id(props.projectId)}/runs`, { query: clean({ ...pageQuery(props), statusFilter: props.statusFilter }) })
  },
})

const getProjectRun = createAction({
  name: 'get_project_run',
  displayName: 'Get Project Run',
  description: 'Get details for a Hex project run.',
  requireAuth: true,
  props: { projectId: Property.ShortText({ displayName: 'Project ID', required: true }), runId: Property.ShortText({ displayName: 'Run ID', required: true }) },
  async run(context) {
    const props = context.propsValue as unknown as { projectId: string; runId: string }
    return hexRequest(getAuth(context.auth), `/projects/${id(props.projectId)}/runs/${id(props.runId)}`)
  },
})

const cancelProjectRun = createAction({
  name: 'cancel_project_run',
  displayName: 'Cancel Project Run',
  description: 'Cancel a running Hex project run.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    runId: Property.ShortText({ displayName: 'Run ID', required: true }),
    confirm: Property.Checkbox({ displayName: 'Confirm Cancellation', description: 'Required to cancel the run.', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { projectId: string; runId: string; confirm?: boolean }
    if (props.confirm !== true) throw new Error('Set Confirm Cancellation to true before cancelling a Hex project run.')
    return hexRequest(getAuth(context.auth), `/projects/${id(props.projectId)}/runs/${id(props.runId)}`, { method: 'DELETE' })
  },
})

function listAction(name: string, displayName: string, description: string, path: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: pageProps,
    async run(context) { return hexRequest(getAuth(context.auth), path, { query: pageQuery(context.propsValue as unknown as JsonObject) }) },
  })
}

const customApiCall = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a guarded custom call to the Hex /api/v1 API.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({ displayName: 'Method', required: true, defaultValue: 'GET', options: { options: METHODS.map(method => ({ label: method, value: method })) } }),
    path: Property.ShortText({ displayName: 'Path', description: 'Relative path under /api/v1, for example /projects.', required: true }),
    queryParams: Property.Json({ displayName: 'Query Parameters', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { method: string; path: string; queryParams?: JsonObject; body?: unknown }
    return hexRequest(getAuth(context.auth), props.path, { method: props.method, query: isObject(props.queryParams) ? props.queryParams : undefined, body: props.body })
  },
})

function responseItems(response: unknown): JsonObject[] {
  if (!isObject(response)) return []
  const values = response.values ?? response.runs ?? response.data
  return Array.isArray(values) ? values.filter(isObject) : []
}

const projectRunChanged = createTrigger({
  name: 'project_run_changed',
  displayName: 'Project Run Changed',
  description: 'Poll API-triggered Hex project runs and emit new or changed run statuses.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', description: 'Hex project UUID.', required: true }),
    statusFilter: Property.StaticDropdown({ displayName: 'Status Filter', required: false, options: { options: ['', 'PENDING', 'RUNNING', 'COMPLETED', 'ERRORED', 'KILLED'].map(value => ({ label: value || 'Any', value })) } }),
    limit: Property.Number({ displayName: 'Limit', description: 'Number of recent API-triggered runs to poll.', required: false, defaultValue: 25 }),
  },
  sampleData: { runId: '497f6eca-6276-4993-bfeb-53cbbbba6f08', status: 'COMPLETED', runUrl: 'https://app.hex.tech/project/example/runs/497f6eca-6276-4993-bfeb-53cbbbba6f08' },
  async onEnable(context) { await context.store.put('hexProjectRunState', {}) },
  async onDisable(context) { await context.store.delete('hexProjectRunState') },
  async run(context) {
    const ctx = context as unknown as HexContext
    const props = ctx.propsValue as JsonObject & { projectId: string }
    const response = await hexRequest(getAuth(ctx.auth), `/projects/${id(props.projectId)}/runs`, { query: clean({ limit: props.limit ?? 25, statusFilter: props.statusFilter }) })
    const previous = isObject(await ctx.store.get('hexProjectRunState')) ? await ctx.store.get('hexProjectRunState') as JsonObject : {}
    const next: JsonObject = {}
    const changed: JsonObject[] = []
    for (const run of responseItems(response)) {
      const runId = String(run.runId ?? run.id ?? '')
      if (!runId) continue
      const marker = String(run.status ?? run.updatedAt ?? run.completedAt ?? run.createdAt ?? run.runUrl ?? JSON.stringify(run).slice(0, 120))
      next[runId] = marker
      if (previous[runId] !== marker) changed.push({ ...run, _dedupe_key: `hex-run:${runId}:${marker}` })
    }
    await ctx.store.put('hexProjectRunState', next)
    return changed
  },
})

export const hex = createPiece({
  displayName: 'Hex',
  description: 'Run Hex projects and manage analytics workspace metadata through the official public API',
  logoUrl: 'https://weavz.io/integrations/hex.svg',
  authors: [],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE],
  auth: hexAuth,
  actions: [
    validateConnection,
    listProjects,
    getProject,
    runProject,
    listProjectRuns,
    getProjectRun,
    cancelProjectRun,
    listAction('list_users', 'List Users', 'List Hex workspace users visible to the token.', '/users'),
    listAction('list_groups', 'List Groups', 'List Hex workspace groups visible to the token.', '/groups'),
    listAction('list_collections', 'List Collections', 'List Hex collections visible to the token.', '/collections'),
    listAction('list_data_connections', 'List Data Connections', 'List Hex data connections visible to the token.', '/data-connections'),
    customApiCall,
  ],
  triggers: [projectRunChanged],
})
