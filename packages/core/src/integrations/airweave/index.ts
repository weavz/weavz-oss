import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

const AIRWEAVE_BASE_URL = 'https://api.airweave.ai'
const CUSTOM_METHODS = ['GET', 'POST', 'PATCH', 'DELETE'] as const

function isRecord(value: unknown): value is JsonObject {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function getApiKey(auth: unknown): string {
  if (typeof auth === 'string' && auth.trim()) return auth.trim()
  if (isRecord(auth)) {
    const props = isRecord(auth.props) ? auth.props : auth
    const value = props.apiKey ?? props.secret_text
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  throw new Error('Airweave API key is required.')
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function parseJsonObject(value: unknown, label: string): JsonObject {
  if (value === undefined || value === null || value === '') return {}
  const parsed = typeof value === 'string' ? JSON.parse(value) : value
  if (!isRecord(parsed)) throw new Error(`${label} must be a JSON object.`)
  return parsed
}

function parseJsonArray(value: unknown, label: string): unknown[] | undefined {
  if (value === undefined || value === null || value === '') return undefined
  const parsed = typeof value === 'string' ? JSON.parse(value) : value
  if (!Array.isArray(parsed)) throw new Error(`${label} must be a JSON array.`)
  return parsed
}

function clampInteger(value: unknown, fallback: number, min: number, max: number): number {
  const numeric = Number(value ?? fallback)
  if (!Number.isFinite(numeric)) return fallback
  return Math.max(min, Math.min(max, Math.trunc(numeric)))
}

function encodePathPart(value: unknown, label: string): string {
  if (!hasValue(value)) throw new Error(`${label} is required.`)
  const segment = String(value).trim()
  if (segment === '.' || segment === '..' || /[\/\\?#\0]/.test(segment)) {
    throw new Error(`${label} must be a single path segment.`)
  }
  return encodeURIComponent(segment)
}

function appendQuery(url: URL, query?: JsonObject): void {
  for (const [key, value] of Object.entries(query ?? {})) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      for (const item of value) if (hasValue(item)) url.searchParams.append(key, String(item))
      continue
    }
    if (typeof value === 'object') {
      url.searchParams.set(key, JSON.stringify(value))
      continue
    }
    url.searchParams.set(key, String(value))
  }
}

function airweaveUrl(path: string, query?: JsonObject): URL {
  const normalized = path.startsWith('/') ? path : `/${path}`
  if (/%(?:2e|2f|5c)/i.test(normalized)) {
    throw new Error('Airweave API path must not contain encoded dot, slash, or backslash characters.')
  }
  const url = new URL(`${AIRWEAVE_BASE_URL}${normalized}`)
  if (url.origin !== AIRWEAVE_BASE_URL) throw new Error('Airweave API path escaped the api.airweave.ai boundary.')
  appendQuery(url, query)
  return url
}

async function readResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: true, status: response.status }
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

async function airweaveRequest(auth: unknown, path: string, options: { method?: string; query?: JsonObject; body?: unknown } = {}): Promise<unknown> {
  const method = (options.method ?? 'GET').toUpperCase()
  const hasBody = options.body !== undefined && method !== 'GET' && method !== 'HEAD'
  const response = await fetch(airweaveUrl(path, options.query).toString(), {
    method,
    headers: {
      Accept: 'application/json',
      'x-api-key': getApiKey(auth),
      ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(hasBody ? { body: JSON.stringify(options.body) } : {}),
  })
  const payload = await readResponse(response)
  if (!response.ok) {
    throw new Error(`Airweave API error (${response.status}): ${typeof payload === 'string' ? payload : JSON.stringify(payload)}`)
  }
  return payload
}

const listCollectionsAction = createAction({
  name: 'list_collections',
  displayName: 'List Collections',
  description: 'List Airweave collections available to the API key.',
  requireAuth: true,
  props: {
    skip: Property.Number({ displayName: 'Skip', required: false, defaultValue: 0 }),
    limit: Property.Number({ displayName: 'Limit', description: '1-1000 collections.', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const props = context.propsValue as { skip?: number; limit?: number }
    return airweaveRequest(context.auth, '/collections', {
      query: {
        skip: clampInteger(props.skip, 0, 0, 100000),
        limit: clampInteger(props.limit, 100, 1, 1000),
      },
    })
  },
})

const getCollectionAction = createAction({
  name: 'get_collection',
  displayName: 'Get Collection',
  description: 'Get an Airweave collection by readable ID.',
  requireAuth: true,
  props: {
    readableId: Property.ShortText({ displayName: 'Readable Collection ID', required: true }),
  },
  async run(context) {
    const { readableId } = context.propsValue as { readableId: string }
    return airweaveRequest(context.auth, `/collections/${encodePathPart(readableId, 'Readable Collection ID')}`)
  },
})

const classicSearchAction = createAction({
  name: 'classic_search',
  displayName: 'Classic Search',
  description: 'Run Airweave classic semantic search against one collection.',
  requireAuth: true,
  props: {
    readableId: Property.ShortText({ displayName: 'Readable Collection ID', required: true }),
    query: Property.LongText({ displayName: 'Query', required: true }),
    filter: Property.Json({ displayName: 'Filter Groups', description: 'Optional Airweave filter groups array.', required: false }),
    limit: Property.Number({ displayName: 'Limit', description: '1-1000 results.', required: false, defaultValue: 10 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as { readableId: string; query: string; filter?: unknown; limit?: number; offset?: number }
    const filter = parseJsonArray(props.filter, 'Filter Groups')
    return airweaveRequest(context.auth, `/collections/${encodePathPart(props.readableId, 'Readable Collection ID')}/search/classic`, {
      method: 'POST',
      body: {
        query: props.query,
        ...(filter ? { filter } : {}),
        limit: clampInteger(props.limit, 10, 1, 1000),
        offset: clampInteger(props.offset, 0, 0, 100000),
      },
    })
  },
})

const agenticSearchAction = createAction({
  name: 'agentic_search',
  displayName: 'Agentic Search',
  description: 'Run Airweave agentic search that can iteratively search and collect results.',
  requireAuth: true,
  props: {
    readableId: Property.ShortText({ displayName: 'Readable Collection ID', required: true }),
    query: Property.LongText({ displayName: 'Query', required: true }),
    filter: Property.Json({ displayName: 'Filter Groups', required: false }),
    limit: Property.Number({ displayName: 'Limit', description: 'Optional maximum result count.', required: false }),
    thinking: Property.Checkbox({ displayName: 'Extended Thinking', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { readableId: string; query: string; filter?: unknown; limit?: number; thinking?: boolean }
    const filter = parseJsonArray(props.filter, 'Filter Groups')
    return airweaveRequest(context.auth, `/collections/${encodePathPart(props.readableId, 'Readable Collection ID')}/search/agentic`, {
      method: 'POST',
      body: {
        query: props.query,
        thinking: props.thinking === true,
        ...(filter ? { filter } : {}),
        ...(hasValue(props.limit) ? { limit: clampInteger(props.limit, 10, 1, 1000) } : {}),
      },
    })
  },
})

const listSourceConnectionsAction = createAction({
  name: 'list_source_connections',
  displayName: 'List Source Connections',
  description: 'List source connections, optionally filtered to a collection.',
  requireAuth: true,
  props: {
    collection: Property.ShortText({ displayName: 'Collection Readable ID', required: false }),
    skip: Property.Number({ displayName: 'Skip', required: false, defaultValue: 0 }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const props = context.propsValue as { collection?: string; skip?: number; limit?: number }
    return airweaveRequest(context.auth, '/source-connections', {
      query: {
        collection: props.collection,
        skip: clampInteger(props.skip, 0, 0, 100000),
        limit: clampInteger(props.limit, 100, 1, 1000),
      },
    })
  },
})

const getSourceConnectionAction = createAction({
  name: 'get_source_connection',
  displayName: 'Get Source Connection',
  description: 'Get full Airweave source connection details by ID.',
  requireAuth: true,
  props: {
    sourceConnectionId: Property.ShortText({ displayName: 'Source Connection ID', required: true }),
  },
  async run(context) {
    const { sourceConnectionId } = context.propsValue as { sourceConnectionId: string }
    return airweaveRequest(context.auth, `/source-connections/${encodePathPart(sourceConnectionId, 'Source Connection ID')}`)
  },
})

const listSyncJobsAction = createAction({
  name: 'list_sync_jobs',
  displayName: 'List Sync Jobs',
  description: 'List sync jobs for an Airweave source connection.',
  requireAuth: true,
  props: {
    sourceConnectionId: Property.ShortText({ displayName: 'Source Connection ID', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const props = context.propsValue as { sourceConnectionId: string; limit?: number }
    return airweaveRequest(context.auth, `/source-connections/${encodePathPart(props.sourceConnectionId, 'Source Connection ID')}/jobs`, {
      query: { limit: clampInteger(props.limit, 50, 1, 1000) },
    })
  },
})

const runSyncAction = createAction({
  name: 'run_sync',
  displayName: 'Run Sync',
  description: 'Start a sync job for an Airweave source connection.',
  requireAuth: true,
  props: {
    sourceConnectionId: Property.ShortText({ displayName: 'Source Connection ID', required: true }),
    confirmRun: Property.Checkbox({ displayName: 'Confirm Run Sync', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { sourceConnectionId: string; confirmRun?: boolean }
    if (!props.confirmRun) throw new Error('Enable "Confirm Run Sync" before starting a sync job.')
    return airweaveRequest(context.auth, `/source-connections/${encodePathPart(props.sourceConnectionId, 'Source Connection ID')}/run`, {
      method: 'POST',
      body: {},
    })
  },
})

const cancelSyncJobAction = createAction({
  name: 'cancel_sync_job',
  displayName: 'Cancel Sync Job',
  description: 'Cancel a running Airweave sync job.',
  requireAuth: true,
  props: {
    sourceConnectionId: Property.ShortText({ displayName: 'Source Connection ID', required: true }),
    syncJobId: Property.ShortText({ displayName: 'Sync Job ID', required: true }),
    confirmCancel: Property.Checkbox({ displayName: 'Confirm Cancel', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { sourceConnectionId: string; syncJobId: string; confirmCancel?: boolean }
    if (!props.confirmCancel) throw new Error('Enable "Confirm Cancel" before cancelling a sync job.')
    return airweaveRequest(
      context.auth,
      `/source-connections/${encodePathPart(props.sourceConnectionId, 'Source Connection ID')}/jobs/${encodePathPart(props.syncJobId, 'Sync Job ID')}/cancel`,
      { method: 'POST', body: {} },
    )
  },
})

const listSourcesAction = createAction({
  name: 'list_sources',
  displayName: 'List Sources',
  description: 'List available Airweave source connector types.',
  requireAuth: true,
  props: {},
  async run(context) {
    return airweaveRequest(context.auth, '/sources')
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Call a scoped Airweave API endpoint on api.airweave.ai.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: CUSTOM_METHODS.map(method => ({ label: method, value: method })) },
    }),
    path: Property.ShortText({
      displayName: 'Path',
      description: 'Path on api.airweave.ai, for example /collections.',
      required: true,
    }),
    query: Property.Json({ displayName: 'Query Parameters', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm DELETE', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { method: string; path: string; query?: unknown; body?: unknown; confirmDelete?: boolean }
    if (props.method === 'DELETE' && !props.confirmDelete) throw new Error('Enable "Confirm DELETE" before sending a DELETE request.')
    return airweaveRequest(context.auth, props.path, {
      method: props.method,
      query: parseJsonObject(props.query, 'Query Parameters'),
      body: props.method === 'GET' ? undefined : parseJsonObject(props.body, 'Body'),
    })
  },
})

export const airweave = createPiece({
  displayName: 'Airweave',
  description: 'Search Airweave collections and manage source connection syncs for unified agent context.',
  logoUrl: 'https://weavz.io/integrations/airweave.svg',
  authors: [],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE, PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Airweave API key sent as the x-api-key header.',
    required: true,
  }),
  actions: [
    listCollectionsAction,
    getCollectionAction,
    classicSearchAction,
    agenticSearchAction,
    listSourceConnectionsAction,
    getSourceConnectionAction,
    listSyncJobsAction,
    runSyncAction,
    cancelSyncJobAction,
    listSourcesAction,
    customApiCallAction,
  ],
  triggers: [],
})
