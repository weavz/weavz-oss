import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type HightouchAuth = {
  apiKey?: string
  baseUrl?: string
}

const HIGHTOUCH_BASE_URL = 'https://api.hightouch.com/api/v1'
const CUSTOM_API_METHODS = ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'] as const

function isRecord(value: unknown): value is JsonObject {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function normalizeBaseUrl(value: unknown): string {
  const raw = typeof value === 'string' && value.trim() ? value.trim() : HIGHTOUCH_BASE_URL
  try {
    const url = new URL(raw)
    if (url.protocol !== 'https:') throw new Error('Hightouch API base URL must start with https://.')
    if (url.hostname.toLowerCase() !== 'api.hightouch.com') {
      throw new Error('Hightouch API base URL must use api.hightouch.com.')
    }
    if (url.username || url.password || url.search || url.hash) {
      throw new Error('Hightouch API base URL must not include credentials, query parameters, or fragments.')
    }
    const pathname = url.pathname.replace(/\/+$/, '')
    if (pathname !== '/api/v1') throw new Error('Hightouch API base URL must end at /api/v1.')
    return `${url.origin}/api/v1`
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('Hightouch API base URL')) throw error
    throw new Error('Hightouch API base URL must be a valid URL, for example https://api.hightouch.com/api/v1.')
  }
}

function getAuth(authInput: unknown): { apiKey: string; baseUrl: string } {
  const auth = customAuthProps<HightouchAuth>(authInput, 'Hightouch authentication')
  if (typeof auth.apiKey !== 'string' || !auth.apiKey.trim()) {
    throw new Error('Hightouch API key is required.')
  }
  return {
    apiKey: auth.apiKey.trim(),
    baseUrl: normalizeBaseUrl(auth.baseUrl),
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

function apiUrl(auth: { baseUrl: string }, path: string, query?: JsonObject): URL {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`
  if (/%(?:2e|2f|5c)/i.test(normalizedPath)) {
    throw new Error('Hightouch API path must not contain encoded dot, slash, or backslash characters.')
  }
  const url = new URL(`${auth.baseUrl}${normalizedPath}`)
  if (url.origin !== 'https://api.hightouch.com' || !url.pathname.startsWith('/api/v1/')) {
    throw new Error('Hightouch API path escaped the /api/v1 boundary.')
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

async function hightouchRequest(authInput: unknown, path: string, options: { method?: string; body?: unknown; query?: JsonObject } = {}): Promise<unknown> {
  const auth = getAuth(authInput)
  const method = (options.method ?? 'GET').toUpperCase()
  const hasBody = options.body !== undefined && method !== 'GET' && method !== 'HEAD'
  const response = await fetch(apiUrl(auth, path, options.query).toString(), {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${auth.apiKey}`,
      ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(hasBody ? { body: JSON.stringify(options.body) } : {}),
  })
  const payload = await readResponse(response)
  if (!response.ok) {
    throw new Error(`Hightouch API error (${response.status}): ${typeof payload === 'string' ? payload : JSON.stringify(payload)}`)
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
  if (isRecord(data) && Array.isArray(data.results)) return data.results[0]
  return undefined
}

function runSignature(value: unknown): string {
  const run = firstItem(value)
  if (!isRecord(run)) return JSON.stringify(run ?? value)
  return JSON.stringify({
    id: run.id,
    status: run.status,
    startedAt: run.startedAt ?? run.started_at,
    finishedAt: run.finishedAt ?? run.finished_at,
    error: run.error ?? run.errorMessage ?? run.error_message,
  })
}

const paginationProps = {
  limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
  cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
}

const listSourcesAction = createAction({
  name: 'list_sources',
  displayName: 'List Sources',
  description: 'List Hightouch sources.',
  requireAuth: true,
  props: paginationProps,
  async run(context) {
    const { limit, cursor } = context.propsValue as { limit?: number; cursor?: string }
    return hightouchRequest(context.auth, '/sources', { query: { limit: clampInteger(limit, 100, 1, 1000), cursor } })
  },
})

const getSourceAction = createAction({
  name: 'get_source',
  displayName: 'Get Source',
  description: 'Get a Hightouch source by ID.',
  requireAuth: true,
  props: {
    sourceId: Property.ShortText({ displayName: 'Source ID', required: true }),
  },
  async run(context) {
    const { sourceId } = context.propsValue as { sourceId: string }
    return hightouchRequest(context.auth, `/sources/${encodePathPart(sourceId, 'Source ID')}`)
  },
})

const listModelsAction = createAction({
  name: 'list_models',
  displayName: 'List Models',
  description: 'List Hightouch models.',
  requireAuth: true,
  props: paginationProps,
  async run(context) {
    const { limit, cursor } = context.propsValue as { limit?: number; cursor?: string }
    return hightouchRequest(context.auth, '/models', { query: { limit: clampInteger(limit, 100, 1, 1000), cursor } })
  },
})

const getModelAction = createAction({
  name: 'get_model',
  displayName: 'Get Model',
  description: 'Get a Hightouch model by ID.',
  requireAuth: true,
  props: {
    modelId: Property.ShortText({ displayName: 'Model ID', required: true }),
  },
  async run(context) {
    const { modelId } = context.propsValue as { modelId: string }
    return hightouchRequest(context.auth, `/models/${encodePathPart(modelId, 'Model ID')}`)
  },
})

const listDestinationsAction = createAction({
  name: 'list_destinations',
  displayName: 'List Destinations',
  description: 'List Hightouch destinations.',
  requireAuth: true,
  props: paginationProps,
  async run(context) {
    const { limit, cursor } = context.propsValue as { limit?: number; cursor?: string }
    return hightouchRequest(context.auth, '/destinations', { query: { limit: clampInteger(limit, 100, 1, 1000), cursor } })
  },
})

const getDestinationAction = createAction({
  name: 'get_destination',
  displayName: 'Get Destination',
  description: 'Get a Hightouch destination by ID.',
  requireAuth: true,
  props: {
    destinationId: Property.ShortText({ displayName: 'Destination ID', required: true }),
  },
  async run(context) {
    const { destinationId } = context.propsValue as { destinationId: string }
    return hightouchRequest(context.auth, `/destinations/${encodePathPart(destinationId, 'Destination ID')}`)
  },
})

const listSyncsAction = createAction({
  name: 'list_syncs',
  displayName: 'List Syncs',
  description: 'List Hightouch syncs.',
  requireAuth: true,
  props: paginationProps,
  async run(context) {
    const { limit, cursor } = context.propsValue as { limit?: number; cursor?: string }
    return hightouchRequest(context.auth, '/syncs', { query: { limit: clampInteger(limit, 100, 1, 1000), cursor } })
  },
})

const getSyncAction = createAction({
  name: 'get_sync',
  displayName: 'Get Sync',
  description: 'Get a Hightouch sync by ID or slug.',
  requireAuth: true,
  props: {
    syncIdOrSlug: Property.ShortText({ displayName: 'Sync ID or Slug', required: true }),
  },
  async run(context) {
    const { syncIdOrSlug } = context.propsValue as { syncIdOrSlug: string }
    return hightouchRequest(context.auth, `/syncs/${encodePathPart(syncIdOrSlug, 'Sync ID or Slug')}`)
  },
})

const triggerSyncAction = createAction({
  name: 'trigger_sync',
  displayName: 'Trigger Sync',
  description: 'Trigger a Hightouch sync by ID or slug.',
  requireAuth: true,
  props: {
    syncIdOrSlug: Property.ShortText({ displayName: 'Sync ID or Slug', required: true }),
    fullResync: Property.Checkbox({
      displayName: 'Full Resync',
      description: 'Run a full resync instead of an incremental sync.',
      required: false,
      defaultValue: false,
    }),
  },
  async run(context) {
    const { syncIdOrSlug, fullResync } = context.propsValue as { syncIdOrSlug: string; fullResync?: boolean }
    return hightouchRequest(context.auth, `/syncs/${encodePathPart(syncIdOrSlug, 'Sync ID or Slug')}/trigger`, {
      method: 'POST',
      body: { fullResync: Boolean(fullResync) },
    })
  },
})

const listSyncRunsAction = createAction({
  name: 'list_sync_runs',
  displayName: 'List Sync Runs',
  description: 'List recent runs for a Hightouch sync.',
  requireAuth: true,
  props: {
    syncIdOrSlug: Property.ShortText({ displayName: 'Sync ID or Slug', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
  },
  async run(context) {
    const { syncIdOrSlug, limit, cursor } = context.propsValue as { syncIdOrSlug: string; limit?: number; cursor?: string }
    return hightouchRequest(context.auth, `/syncs/${encodePathPart(syncIdOrSlug, 'Sync ID or Slug')}/runs`, {
      query: { limit: clampInteger(limit, 25, 1, 100), cursor },
    })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Call a Hightouch REST API endpoint under /api/v1.',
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
      description: 'Path relative to /api/v1, for example /syncs or /models/{modelId}.',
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
    return hightouchRequest(context.auth, path, {
      method,
      query: parseJsonObject(query, 'Query Parameters'),
      body: method === 'GET' ? undefined : parseJsonObject(body, 'Body'),
    })
  },
})

const syncRunChangedTrigger = createTrigger({
  name: 'sync_run_changed',
  displayName: 'Sync Run Changed',
  description: 'Triggers when the latest run for a Hightouch sync changes status.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    syncIdOrSlug: Property.ShortText({ displayName: 'Sync ID or Slug', required: true }),
  },
  sampleData: {
    id: 'run_id',
    status: 'success',
    startedAt: '2026-06-21T09:00:00.000Z',
  },
  async onEnable(context) {
    const { syncIdOrSlug } = context.propsValue as { syncIdOrSlug: string }
    const runs = await hightouchRequest(context.auth, `/syncs/${encodePathPart(syncIdOrSlug, 'Sync ID or Slug')}/runs`, {
      query: { limit: 1 },
    })
    await context.store.put(`hightouch:${syncIdOrSlug}:latest_run`, runSignature(runs))
  },
  async onDisable() {},
  async run(context) {
    const { syncIdOrSlug } = context.propsValue as { syncIdOrSlug: string }
    const runs = await hightouchRequest(context.auth, `/syncs/${encodePathPart(syncIdOrSlug, 'Sync ID or Slug')}/runs`, {
      query: { limit: 1 },
    })
    const signature = runSignature(runs)
    const key = `hightouch:${syncIdOrSlug}:latest_run`
    const previous = await context.store.get(key) as string | null
    if (previous !== signature) {
      await context.store.put(key, signature)
      const latest = firstItem(runs)
      return latest === undefined ? [runs] : [latest]
    }
    return []
  },
})

export const hightouch = createPiece({
  displayName: 'Hightouch',
  description: 'Manage Hightouch reverse ETL sources, models, destinations, syncs, and sync runs.',
  logoUrl: 'https://weavz.io/integrations/hightouch.svg',
  authors: [],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE, PieceCategory.MARKETING],
  auth: PieceAuth.CustomAuth({
    displayName: 'Hightouch API Key',
    description: 'Hightouch workspace API key from Settings > API keys.',
    required: true,
    props: {
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
      baseUrl: Property.ShortText({
        displayName: 'API Base URL',
        description: 'Hightouch API base URL.',
        required: false,
        defaultValue: HIGHTOUCH_BASE_URL,
      }),
    },
  }),
  actions: [
    listSourcesAction,
    getSourceAction,
    listModelsAction,
    getModelAction,
    listDestinationsAction,
    getDestinationAction,
    listSyncsAction,
    getSyncAction,
    triggerSyncAction,
    listSyncRunsAction,
    customApiCallAction,
  ],
  triggers: [syncRunChangedTrigger],
})
