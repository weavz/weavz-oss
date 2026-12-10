import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'
import { normalizePublicHttpsServiceOrigin } from '../url-safety'

type JsonObject = Record<string, unknown>
type HttpMethod = 'GET' | 'POST' | 'PATCH' | 'DELETE'

type KoboAuth = {
  baseUrl?: string
  token?: string
}

const auth = PieceAuth.CustomAuth({
  required: true,
  description: 'Use a KoboToolbox API token and server origin, for example https://kf.kobotoolbox.org or https://eu.kobotoolbox.org.',
  props: {
    baseUrl: Property.ShortText({ displayName: 'Kobo Server URL', description: 'Kobo KPI server origin such as https://kf.kobotoolbox.org.', required: true, defaultValue: 'https://kf.kobotoolbox.org' }),
    token: PieceAuth.SecretText({ displayName: 'API Token', description: 'KoboToolbox token sent as Authorization: Token <token>.', required: true }),
  },
})

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function koboAuth(authValue: unknown): { baseUrl: string; token: string } {
  const props = customAuthProps<KoboAuth>(authValue, 'KoboToolbox connection')
  if (!props.token?.trim()) throw new Error('KoboToolbox API token is required.')
  return {
    baseUrl: normalizePublicHttpsServiceOrigin(props.baseUrl, 'Kobo Server URL', 'https://kf.kobotoolbox.org'),
    token: props.token.trim(),
  }
}

function parseJsonObject(value: unknown, fieldName: string): JsonObject {
  if (!hasValue(value)) return {}
  const parsed = typeof value === 'string' ? JSON.parse(value) : value
  if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') throw new Error(`${fieldName} must be a JSON object.`)
  return parsed as JsonObject
}

function appendQuery(path: string, params?: JsonObject): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params ?? {})) {
    if (!hasValue(value)) continue
    query.set(key, typeof value === 'string' ? value : JSON.stringify(value))
  }
  const qs = query.toString()
  return qs ? `${path}?${qs}` : path
}

async function koboRequest(authValue: unknown, path: string, method: HttpMethod = 'GET', params?: JsonObject, body?: JsonObject): Promise<unknown> {
  const credentials = koboAuth(authValue)
  const response = await fetch(`${credentials.baseUrl}${appendQuery(path, params)}`, {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `Token ${credentials.token}`,
      ...(method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(method !== 'GET' && body ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : { success: true }
  if (!response.ok) throw new Error(`KoboToolbox API error (${response.status}): ${text || response.statusText}`)
  return data
}

function dataRows(data: unknown): JsonObject[] {
  if (Array.isArray(data)) return data as JsonObject[]
  if (!data || typeof data !== 'object') return []
  const value = data as JsonObject
  for (const key of ['results', 'data']) {
    if (Array.isArray(value[key])) return value[key] as JsonObject[]
  }
  return []
}

const listAssetsAction = createAction({
  name: 'list_assets',
  displayName: 'List Assets',
  description: 'List KoboToolbox assets/projects with optional text query, asset type, and pagination.',
  requireAuth: true,
  props: {
    q: Property.ShortText({ displayName: 'Query', required: false }),
    asset_type: Property.ShortText({ displayName: 'Asset Type', description: 'Optional type such as survey, template, block, question, or collection.', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    offset: Property.Number({ displayName: 'Offset', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return koboRequest(context.auth, '/api/v2/assets/', 'GET', { q: props.q, asset_type: props.asset_type, limit: props.limit ?? 50, offset: props.offset })
  },
})

const getAssetAction = createAction({
  name: 'get_asset',
  displayName: 'Get Asset',
  description: 'Get a KoboToolbox asset/project by asset UID.',
  requireAuth: true,
  props: { assetUid: Property.ShortText({ displayName: 'Asset UID', required: true }) },
  async run(context) {
    return koboRequest(context.auth, `/api/v2/assets/${encodeURIComponent(String((context.propsValue as JsonObject).assetUid))}/`)
  },
})

const createAssetAction = createAction({
  name: 'create_asset',
  displayName: 'Create Asset',
  description: 'Create a KoboToolbox asset/project using the documented asset JSON body.',
  requireAuth: true,
  props: { body: Property.Json({ displayName: 'Asset Body', required: true }) },
  async run(context) {
    return koboRequest(context.auth, '/api/v2/assets/', 'POST', undefined, parseJsonObject((context.propsValue as JsonObject).body, 'Asset Body'))
  },
})

const updateAssetAction = createAction({
  name: 'update_asset',
  displayName: 'Update Asset',
  description: 'Patch a KoboToolbox asset/project by asset UID using a documented JSON body.',
  requireAuth: true,
  props: {
    assetUid: Property.ShortText({ displayName: 'Asset UID', required: true }),
    body: Property.Json({ displayName: 'Asset Body', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return koboRequest(context.auth, `/api/v2/assets/${encodeURIComponent(String(props.assetUid))}/`, 'PATCH', undefined, parseJsonObject(props.body, 'Asset Body'))
  },
})

const deleteAssetAction = createAction({
  name: 'delete_asset',
  displayName: 'Delete Asset',
  description: 'Delete a KoboToolbox asset/project by asset UID.',
  requireAuth: true,
  props: { assetUid: Property.ShortText({ displayName: 'Asset UID', required: true }) },
  async run(context) {
    return koboRequest(context.auth, `/api/v2/assets/${encodeURIComponent(String((context.propsValue as JsonObject).assetUid))}/`, 'DELETE')
  },
})

const listSubmissionsAction = createAction({
  name: 'list_submissions',
  displayName: 'List Submissions',
  description: 'List submissions for a KoboToolbox asset with optional Mongo-style query, fields, sort, and pagination.',
  requireAuth: true,
  props: {
    assetUid: Property.ShortText({ displayName: 'Asset UID', required: true }),
    query: Property.Json({ displayName: 'Query', description: 'Optional Kobo data query JSON object, such as {"_submission_time":{"$gte":"2026-06-01"}}.', required: false }),
    fields: Property.Json({ displayName: 'Fields', description: 'Optional JSON array of field names to return.', required: false }),
    sort: Property.Json({ displayName: 'Sort', description: 'Optional sort JSON object, such as {"_submission_time":-1}.', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    start: Property.Number({ displayName: 'Start', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return koboRequest(context.auth, `/api/v2/assets/${encodeURIComponent(String(props.assetUid))}/data/`, 'GET', {
      query: hasValue(props.query) ? parseJsonObject(props.query, 'Query') : undefined,
      fields: hasValue(props.fields) ? props.fields : undefined,
      sort: hasValue(props.sort) ? parseJsonObject(props.sort, 'Sort') : undefined,
      limit: props.limit ?? 100,
      start: props.start,
      format: 'json',
    })
  },
})

const getSubmissionAction = createAction({
  name: 'get_submission',
  displayName: 'Get Submission',
  description: 'Get one KoboToolbox submission by numeric submission ID.',
  requireAuth: true,
  props: {
    assetUid: Property.ShortText({ displayName: 'Asset UID', required: true }),
    submissionId: Property.ShortText({ displayName: 'Submission ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return koboRequest(context.auth, `/api/v2/assets/${encodeURIComponent(String(props.assetUid))}/data/${encodeURIComponent(String(props.submissionId))}/`)
  },
})

const createExportAction = createAction({
  name: 'create_export',
  displayName: 'Create Export',
  description: 'Create a KoboToolbox export for an asset using a documented export JSON body.',
  requireAuth: true,
  props: {
    assetUid: Property.ShortText({ displayName: 'Asset UID', required: true }),
    body: Property.Json({ displayName: 'Export Body', description: 'Export payload such as {"type":"csv","fields_from_all_versions":"true"}.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return koboRequest(context.auth, `/api/v2/assets/${encodeURIComponent(String(props.assetUid))}/exports/`, 'POST', undefined, parseJsonObject(props.body, 'Export Body'))
  },
})

const listExportsAction = createAction({
  name: 'list_exports',
  displayName: 'List Exports',
  description: 'List exports for a KoboToolbox asset.',
  requireAuth: true,
  props: { assetUid: Property.ShortText({ displayName: 'Asset UID', required: true }) },
  async run(context) {
    return koboRequest(context.auth, `/api/v2/assets/${encodeURIComponent(String((context.propsValue as JsonObject).assetUid))}/exports/`)
  },
})

const newSubmissionsTrigger = createTrigger({
  name: 'new_submissions',
  displayName: 'New Submissions',
  description: 'Triggers when newly seen KoboToolbox submissions appear for an asset after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    assetUid: Property.ShortText({ displayName: 'Asset UID', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  sampleData: { _id: 123, _uuid: 'uuid', _submission_time: '2026-06-22T00:00:00' },
  async onEnable(context) {
    const props = context.propsValue as JsonObject
    const data = await koboRequest(context.auth, `/api/v2/assets/${encodeURIComponent(String(props.assetUid))}/data/`, 'GET', {
      sort: { _submission_time: -1 },
      limit: props.limit ?? 50,
      format: 'json',
    })
    await context.store.put('seenIds', dataRows(data).map(item => String(item._id ?? item._uuid ?? '')).filter(Boolean))
  },
  async onDisable(context) {
    await context.store.put('seenIds', [])
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const data = await koboRequest(context.auth, `/api/v2/assets/${encodeURIComponent(String(props.assetUid))}/data/`, 'GET', {
      sort: { _submission_time: -1 },
      limit: props.limit ?? 50,
      format: 'json',
    })
    const items = dataRows(data)
    const seen = new Set((await context.store.get('seenIds') as string[] | undefined) ?? [])
    const ids = items.map(item => String(item._id ?? item._uuid ?? '')).filter(Boolean)
    await context.store.put('seenIds', ids)
    return items.filter(item => !seen.has(String(item._id ?? item._uuid ?? '')))
  },
})

export const kobotoolbox = createPiece({
  displayName: 'KoboToolbox',
  description: 'Field data-collection project assets, submissions, exports, and asset lifecycle operations for KoboToolbox.',
  logoUrl: 'https://weavz.io/integrations/kobotoolbox.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth,
  actions: [listAssetsAction, getAssetAction, createAssetAction, updateAssetAction, deleteAssetAction, listSubmissionsAction, getSubmissionAction, createExportAction, listExportsAction],
  triggers: [newSubmissionsTrigger],
})
