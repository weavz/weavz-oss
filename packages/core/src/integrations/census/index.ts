import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type CensusAuth = {
  workspaceApiKey?: string
  baseUrl?: string
}

const CENSUS_BASE_URL = 'https://app.getcensus.com/api/v1'
const CUSTOM_API_METHODS = ['GET', 'POST', 'PATCH', 'DELETE'] as const

function isRecord(value: unknown): value is JsonObject {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function normalizeBaseUrl(value: unknown): string {
  const raw = typeof value === 'string' && value.trim() ? value.trim() : CENSUS_BASE_URL
  try {
    const url = new URL(raw)
    if (url.protocol !== 'https:') throw new Error('Census API base URL must start with https://.')
    const hostname = url.hostname.toLowerCase()
    if (hostname !== 'app.getcensus.com' && hostname !== 'app-eu.getcensus.com') {
      throw new Error('Census API base URL must use app.getcensus.com or app-eu.getcensus.com.')
    }
    if (url.username || url.password || url.search || url.hash) {
      throw new Error('Census API base URL must not include credentials, query parameters, or fragments.')
    }
    const pathname = url.pathname.replace(/\/+$/, '')
    if (pathname !== '/api/v1') throw new Error('Census API base URL must end at /api/v1.')
    return `${url.origin}/api/v1`
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('Census API base URL')) throw error
    throw new Error('Census API base URL must be a valid URL, for example https://app.getcensus.com/api/v1.')
  }
}

function getAuth(authInput: unknown): { workspaceApiKey: string; baseUrl: string } {
  const auth = customAuthProps<CensusAuth>(authInput, 'Census authentication')
  if (typeof auth.workspaceApiKey !== 'string' || !auth.workspaceApiKey.trim()) {
    throw new Error('Census workspace API key is required.')
  }
  return {
    workspaceApiKey: auth.workspaceApiKey.trim(),
    baseUrl: normalizeBaseUrl(auth.baseUrl),
  }
}

function appendQuery(url: URL, query?: JsonObject): void {
  for (const [key, value] of Object.entries(query ?? {})) {
    if (!hasValue(value)) continue
    url.searchParams.set(key, String(value))
  }
}

function apiUrl(auth: { baseUrl: string }, path: string, query?: JsonObject): URL {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`
  if (/%(?:2e|2f|5c)/i.test(normalizedPath)) {
    throw new Error('Census API path must not contain encoded dot, slash, or backslash characters.')
  }
  const url = new URL(`${auth.baseUrl}${normalizedPath}`)
  if (!['https://app.getcensus.com', 'https://app-eu.getcensus.com'].includes(url.origin) || !url.pathname.startsWith('/api/v1/')) {
    throw new Error('Census API path escaped the /api/v1 boundary.')
  }
  appendQuery(url, query)
  return url
}

function parseJsonObject(value: unknown, fieldName: string): JsonObject {
  if (value === undefined || value === null || value === '') return {}
  const parsed = typeof value === 'string' ? JSON.parse(value) : value
  if (!isRecord(parsed)) throw new Error(`${fieldName} must be a JSON object.`)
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
    throw new Error(`${label} must be a single path segment without slash, backslash, query, fragment, or dot-segment values.`)
  }
  return encodeURIComponent(segment)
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

async function censusRequest(authInput: unknown, path: string, options: { method?: string; body?: unknown; query?: JsonObject } = {}): Promise<unknown> {
  const auth = getAuth(authInput)
  const method = (options.method ?? 'GET').toUpperCase()
  const hasBody = options.body !== undefined && method !== 'GET' && method !== 'HEAD'
  const response = await fetch(apiUrl(auth, path, options.query).toString(), {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${auth.workspaceApiKey}`,
      ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(hasBody ? { body: JSON.stringify(options.body) } : {}),
  })
  const payload = await readResponse(response)
  if (!response.ok) {
    throw new Error(`Census API error (${response.status}): ${typeof payload === 'string' ? payload : JSON.stringify(payload)}`)
  }
  return payload
}

function responseData(value: unknown): unknown {
  if (isRecord(value) && 'data' in value) return value.data
  return value
}

function firstItem(value: unknown): unknown {
  const data = responseData(value)
  if (Array.isArray(data)) return data[0]
  return undefined
}

function runSignature(value: unknown): string {
  const run = firstItem(value)
  if (!isRecord(run)) return JSON.stringify(run ?? value)
  return JSON.stringify({
    id: run.id,
    status: run.status,
    updated_at: run.updated_at,
    completed_at: run.completed_at,
    error_code: run.error_code,
    error_message: run.error_message,
    records_processed: run.records_processed,
    records_failed: run.records_failed,
  })
}

const paginationProps = {
  page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 25 }),
  order: Property.StaticDropdown({
    displayName: 'Order',
    required: false,
    defaultValue: 'desc',
    options: {
      options: [
        { label: 'Descending', value: 'desc' },
        { label: 'Ascending', value: 'asc' },
      ],
    },
  }),
}

function paginationQuery(props: { page?: number; perPage?: number; order?: string }): JsonObject {
  return {
    page: clampInteger(props.page, 1, 1, 100000),
    per_page: clampInteger(props.perPage, 25, 1, 100),
    order: props.order === 'asc' ? 'asc' : 'desc',
  }
}

const listSourcesAction = createAction({
  name: 'list_sources',
  displayName: 'List Sources',
  description: 'List Census/Fivetran Activations sources.',
  requireAuth: true,
  props: paginationProps,
  async run(context) {
    return censusRequest(context.auth, '/sources', { query: paginationQuery(context.propsValue as { page?: number; perPage?: number; order?: string }) })
  },
})

const getSourceAction = createAction({
  name: 'get_source',
  displayName: 'Get Source',
  description: 'Fetch a Census/Fivetran Activations source.',
  requireAuth: true,
  props: {
    sourceId: Property.Number({ displayName: 'Source ID', required: true }),
  },
  async run(context) {
    const { sourceId } = context.propsValue as { sourceId: number }
    return censusRequest(context.auth, `/sources/${encodePathPart(sourceId, 'Source ID')}`)
  },
})

const listDestinationsAction = createAction({
  name: 'list_destinations',
  displayName: 'List Destinations',
  description: 'List Census/Fivetran Activations destinations.',
  requireAuth: true,
  props: paginationProps,
  async run(context) {
    return censusRequest(context.auth, '/destinations', { query: paginationQuery(context.propsValue as { page?: number; perPage?: number; order?: string }) })
  },
})

const getDestinationAction = createAction({
  name: 'get_destination',
  displayName: 'Get Destination',
  description: 'Fetch a Census/Fivetran Activations destination.',
  requireAuth: true,
  props: {
    destinationId: Property.Number({ displayName: 'Destination ID', required: true }),
  },
  async run(context) {
    const { destinationId } = context.propsValue as { destinationId: number }
    return censusRequest(context.auth, `/destinations/${encodePathPart(destinationId, 'Destination ID')}`)
  },
})

const listDestinationTypesAction = createAction({
  name: 'list_destination_types',
  displayName: 'List Destination Types',
  description: 'List destination connector types available in the workspace.',
  requireAuth: true,
  props: paginationProps,
  async run(context) {
    return censusRequest(context.auth, '/connectors', { query: paginationQuery(context.propsValue as { page?: number; perPage?: number; order?: string }) })
  },
})

const listSyncsAction = createAction({
  name: 'list_syncs',
  displayName: 'List Syncs',
  description: 'List Census/Fivetran Activations syncs.',
  requireAuth: true,
  props: paginationProps,
  async run(context) {
    return censusRequest(context.auth, '/syncs', { query: paginationQuery(context.propsValue as { page?: number; perPage?: number; order?: string }) })
  },
})

const getSyncAction = createAction({
  name: 'get_sync',
  displayName: 'Get Sync',
  description: 'Fetch a Census/Fivetran Activations sync.',
  requireAuth: true,
  props: {
    syncId: Property.Number({ displayName: 'Sync ID', required: true }),
  },
  async run(context) {
    const { syncId } = context.propsValue as { syncId: number }
    return censusRequest(context.auth, `/syncs/${encodePathPart(syncId, 'Sync ID')}`)
  },
})

const triggerSyncAction = createAction({
  name: 'trigger_sync',
  displayName: 'Trigger Sync',
  description: 'Trigger a Census/Fivetran Activations sync.',
  requireAuth: true,
  props: {
    syncId: Property.Number({ displayName: 'Sync ID', required: true }),
    fullSync: Property.Checkbox({ displayName: 'Full Sync', required: false, defaultValue: false }),
  },
  async run(context) {
    const { syncId, fullSync } = context.propsValue as { syncId: number; fullSync?: boolean }
    return censusRequest(context.auth, `/syncs/${encodePathPart(syncId, 'Sync ID')}/trigger`, {
      method: 'POST',
      body: { full_sync: Boolean(fullSync) },
    })
  },
})

const listSyncRunsAction = createAction({
  name: 'list_sync_runs',
  displayName: 'List Sync Runs',
  description: 'List runs for a Census/Fivetran Activations sync.',
  requireAuth: true,
  props: {
    syncId: Property.Number({ displayName: 'Sync ID', required: true }),
    ...paginationProps,
  },
  async run(context) {
    const { syncId, page, perPage, order } = context.propsValue as { syncId: number; page?: number; perPage?: number; order?: string }
    return censusRequest(context.auth, `/syncs/${encodePathPart(syncId, 'Sync ID')}/sync_runs`, {
      query: paginationQuery({ page, perPage, order }),
    })
  },
})

const getSyncRunAction = createAction({
  name: 'get_sync_run',
  displayName: 'Get Sync Run',
  description: 'Fetch a Census/Fivetran Activations sync run.',
  requireAuth: true,
  props: {
    syncRunId: Property.Number({ displayName: 'Sync Run ID', required: true }),
  },
  async run(context) {
    const { syncRunId } = context.propsValue as { syncRunId: number }
    return censusRequest(context.auth, `/sync_runs/${encodePathPart(syncRunId, 'Sync Run ID')}`)
  },
})

const cancelSyncRunAction = createAction({
  name: 'cancel_sync_run',
  displayName: 'Cancel Sync Run',
  description: 'Cancel a running Census/Fivetran Activations sync run.',
  requireAuth: true,
  props: {
    syncRunId: Property.Number({ displayName: 'Sync Run ID', required: true }),
    confirmCancel: Property.Checkbox({ displayName: 'Confirm Cancel', required: true, defaultValue: false }),
  },
  async run(context) {
    const { syncRunId, confirmCancel } = context.propsValue as { syncRunId: number; confirmCancel?: boolean }
    if (!confirmCancel) throw new Error('Enable "Confirm Cancel" before canceling the sync run.')
    return censusRequest(context.auth, `/sync_runs/${encodePathPart(syncRunId, 'Sync Run ID')}/cancel`, { method: 'POST', body: {} })
  },
})

const getSyncRunRecordsCountAction = createAction({
  name: 'get_sync_run_records_count',
  displayName: 'Get Sync Run Records Count',
  description: 'Fetch record counts for a Census/Fivetran Activations sync run.',
  requireAuth: true,
  props: {
    syncRunId: Property.Number({ displayName: 'Sync Run ID', required: true }),
    primaryIdentifier: Property.ShortText({ displayName: 'Primary Identifier', required: false }),
    status: Property.StaticDropdown({
      displayName: 'Record Status',
      required: false,
      options: {
        options: [
          { label: 'Succeeded', value: 'succeeded' },
          { label: 'Rejected', value: 'rejected' },
          { label: 'Invalid', value: 'invalid' },
        ],
      },
    }),
    operation: Property.StaticDropdown({
      displayName: 'Operation',
      required: false,
      options: {
        options: [
          { label: 'Upsert', value: 'upsert' },
          { label: 'Delete', value: 'delete' },
        ],
      },
    }),
  },
  async run(context) {
    const { syncRunId, primaryIdentifier, status, operation } = context.propsValue as {
      syncRunId: number
      primaryIdentifier?: string
      status?: string
      operation?: string
    }
    return censusRequest(context.auth, `/sync_runs/${encodePathPart(syncRunId, 'Sync Run ID')}/records_count`, {
      query: {
        primary_identifier: primaryIdentifier,
        status,
        operation,
      },
    })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Call a Census/Fivetran Activations workspace API endpoint under /api/v1.',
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
      description: 'Path relative to /api/v1, for example /syncs or /sources/{sourceId}.',
      required: true,
      defaultValue: '/syncs',
    }),
    query: Property.Json({ displayName: 'Query Parameters', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm DELETE', required: false, defaultValue: false }),
  },
  async run(context) {
    const { method, path, query, body, confirmDelete } = context.propsValue as {
      method: string
      path: string
      query?: unknown
      body?: unknown
      confirmDelete?: boolean
    }
    if (method === 'DELETE' && !confirmDelete) throw new Error('Enable "Confirm DELETE" before sending a DELETE request.')
    return censusRequest(context.auth, path, {
      method,
      query: parseJsonObject(query, 'Query Parameters'),
      body: method === 'GET' ? undefined : parseJsonObject(body, 'Body'),
    })
  },
})

const syncRunChangedTrigger = createTrigger({
  name: 'sync_run_changed',
  displayName: 'Sync Run Changed',
  description: 'Triggers when the latest Census/Fivetran Activations sync run changes for a sync.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    syncId: Property.Number({ displayName: 'Sync ID', required: true }),
  },
  sampleData: {
    id: 94,
    status: 'completed',
    sync_id: 52,
    completed_at: '2026-06-21T09:00:00.000Z',
  },
  async onEnable(context) {
    const { syncId } = context.propsValue as { syncId: number }
    const runs = await censusRequest(context.auth, `/syncs/${encodePathPart(syncId, 'Sync ID')}/sync_runs`, {
      query: { page: 1, per_page: 1, order: 'desc' },
    })
    await context.store.put(`census:${syncId}:latest_run`, runSignature(runs))
  },
  async onDisable() {},
  async run(context) {
    const { syncId } = context.propsValue as { syncId: number }
    const runs = await censusRequest(context.auth, `/syncs/${encodePathPart(syncId, 'Sync ID')}/sync_runs`, {
      query: { page: 1, per_page: 1, order: 'desc' },
    })
    const signature = runSignature(runs)
    const key = `census:${syncId}:latest_run`
    const previous = await context.store.get(key) as string | null
    if (previous !== signature) {
      await context.store.put(key, signature)
      const latest = firstItem(runs)
      return latest === undefined ? [runs] : [latest]
    }
    return []
  },
})

export const census = createPiece({
  displayName: 'Census',
  description: 'Manage Census/Fivetran Activations reverse ETL syncs, sources, destinations, and sync runs.',
  logoUrl: 'https://weavz.io/integrations/census.svg',
  authors: [],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE, PieceCategory.MARKETING],
  auth: PieceAuth.CustomAuth({
    displayName: 'Census Workspace API Key',
    description: 'Workspace API key for Census, now Fivetran Activations.',
    required: true,
    props: {
      workspaceApiKey: PieceAuth.SecretText({ displayName: 'Workspace API Key', required: true }),
      baseUrl: Property.ShortText({
        displayName: 'API Base URL',
        description: 'Use the US or EU Activations API base URL.',
        required: false,
        defaultValue: CENSUS_BASE_URL,
      }),
    },
  }),
  actions: [
    listSourcesAction,
    getSourceAction,
    listDestinationsAction,
    getDestinationAction,
    listDestinationTypesAction,
    listSyncsAction,
    getSyncAction,
    triggerSyncAction,
    listSyncRunsAction,
    getSyncRunAction,
    cancelSyncRunAction,
    getSyncRunRecordsCountAction,
    customApiCallAction,
  ],
  triggers: [syncRunChangedTrigger],
})
