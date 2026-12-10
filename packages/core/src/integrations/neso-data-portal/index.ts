import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.neso.energy/api/3/action'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function appendQuery(path: string, params?: JsonObject): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params ?? {})) {
    if (!hasValue(value)) continue
    query.set(key, typeof value === 'object' ? JSON.stringify(value) : String(value))
  }
  const qs = query.toString()
  return qs ? `${path}?${qs}` : path
}

function parseJsonObject(value: unknown, label: string): JsonObject | undefined {
  if (!hasValue(value)) return undefined
  if (typeof value === 'object' && value && !Array.isArray(value)) return value as JsonObject
  if (typeof value !== 'string') throw new Error(`${label} must be a JSON object.`)
  const parsed = JSON.parse(value)
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(`${label} must be a JSON object.`)
  return parsed as JsonObject
}

async function nesoRequest(path: string, params?: JsonObject): Promise<unknown> {
  const response = await fetch(`${BASE_URL}${appendQuery(path, params)}`, { headers: { Accept: 'application/json' } })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`NESO Data Portal API error (${response.status}): ${text || response.statusText}`)
  if (data && typeof data === 'object' && (data as JsonObject).success === false) throw new Error(`NESO Data Portal API error: ${JSON.stringify(data)}`)
  return data
}

function result(data: unknown): JsonObject {
  if (!data || typeof data !== 'object') return {}
  const value = (data as JsonObject).result
  return value && typeof value === 'object' ? value as JsonObject : {}
}

function records(data: unknown): JsonObject[] {
  const value = result(data).records
  return Array.isArray(value) ? value as JsonObject[] : []
}

function recordKey(record: JsonObject): string {
  return String(record._id ?? record.id ?? record.timestamp ?? record.datetime ?? JSON.stringify(record))
}

const searchDatasetsAction = createAction({
  name: 'search_datasets',
  displayName: 'Search Datasets',
  description: 'Search datasets on the National Energy System Operator data portal.',
  requireAuth: false,
  props: {
    query: Property.ShortText({ displayName: 'Query', required: false }),
    rows: Property.Number({ displayName: 'Rows', required: false, defaultValue: 10 }),
    start: Property.Number({ displayName: 'Start', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return nesoRequest('/package_search', { q: props.query, rows: props.rows ?? 10, start: props.start ?? 0 })
  },
})

const getDatasetAction = createAction({
  name: 'get_dataset',
  displayName: 'Get Dataset',
  description: 'Get NESO dataset metadata by package ID or name.',
  requireAuth: false,
  props: { datasetId: Property.ShortText({ displayName: 'Dataset ID or Name', required: true }) },
  async run(context) {
    const props = context.propsValue as JsonObject
    return nesoRequest('/package_show', { id: props.datasetId })
  },
})

const searchResourcesAction = createAction({
  name: 'search_resources',
  displayName: 'Search Resources',
  description: 'Search data files/resources on the NESO data portal.',
  requireAuth: false,
  props: {
    query: Property.ShortText({ displayName: 'Query', description: 'CKAN resource_search query such as name:BSUOS.', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 10 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return nesoRequest('/resource_search', { query: props.query, limit: props.limit ?? 10, offset: props.offset ?? 0 })
  },
})

const getResourceAction = createAction({
  name: 'get_resource',
  displayName: 'Get Resource',
  description: 'Get NESO resource metadata, including modification timestamps for efficient polling.',
  requireAuth: false,
  props: { resourceId: Property.ShortText({ displayName: 'Resource ID', required: true }) },
  async run(context) {
    const props = context.propsValue as JsonObject
    return nesoRequest('/resource_show', { id: props.resourceId })
  },
})

const datastoreSearchAction = createAction({
  name: 'datastore_search',
  displayName: 'Datastore Search',
  description: 'Query records from a NESO CKAN datastore resource with optional filters and sorting.',
  requireAuth: false,
  props: {
    resourceId: Property.ShortText({ displayName: 'Resource ID', required: true }),
    filters: Property.Json({ displayName: 'Filters JSON', description: 'Optional CKAN datastore filters object.', required: false }),
    sort: Property.ShortText({ displayName: 'Sort', description: 'Optional CKAN sort expression.', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return nesoRequest('/datastore_search', {
      resource_id: props.resourceId,
      filters: parseJsonObject(props.filters, 'Filters JSON'),
      sort: props.sort,
      limit: props.limit ?? 100,
      offset: props.offset ?? 0,
    })
  },
})

const datastoreSqlAction = createAction({
  name: 'datastore_sql',
  displayName: 'Datastore SQL',
  description: 'Run a read-only SQL query against a NESO datastore resource.',
  requireAuth: false,
  props: {
    sql: Property.LongText({ displayName: 'SQL', description: 'Read-only SQL SELECT query.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const sql = String(props.sql ?? '').trim()
    if (!/^select\b/i.test(sql)) throw new Error('Only SELECT queries are supported for NESO datastore SQL.')
    return nesoRequest('/datastore_search_sql', { sql })
  },
})

const newDatastoreRecordsTrigger = createTrigger({
  name: 'new_datastore_records',
  displayName: 'New Datastore Records',
  description: 'Triggers when newly returned NESO datastore records appear after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: false,
  props: {
    resourceId: Property.ShortText({ displayName: 'Resource ID', required: true }),
    filters: Property.Json({ displayName: 'Filters JSON', required: false }),
    sort: Property.ShortText({ displayName: 'Sort', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
  },
  sampleData: { _id: 1, timestamp: '2026-06-22T10:00:00Z' },
  async onEnable(context) {
    const props = context.propsValue as JsonObject
    const data = await nesoRequest('/datastore_search', {
      resource_id: props.resourceId,
      filters: parseJsonObject(props.filters, 'Filters JSON'),
      sort: props.sort,
      limit: props.limit ?? 100,
    })
    await context.store.put('seenIds', records(data).map(recordKey))
  },
  async onDisable(context) {
    await context.store.put('seenIds', [])
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const data = await nesoRequest('/datastore_search', {
      resource_id: props.resourceId,
      filters: parseJsonObject(props.filters, 'Filters JSON'),
      sort: props.sort,
      limit: props.limit ?? 100,
    })
    const items = records(data)
    const seen = new Set((await context.store.get('seenIds') as string[] | undefined) ?? [])
    const ids = items.map(recordKey)
    await context.store.put('seenIds', ids)
    return items.filter(item => !seen.has(recordKey(item)))
  },
})

export const nesoDataPortal = createPiece({
  displayName: 'NESO Data Portal',
  description: 'National Energy System Operator open data portal datasets, resources, and datastore records.',
  logoUrl: 'https://weavz.io/integrations/neso-data-portal.svg',
  authors: [],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE],
  auth: PieceAuth.None(),
  actions: [searchDatasetsAction, getDatasetAction, searchResourcesAction, getResourceAction, datastoreSearchAction, datastoreSqlAction],
  triggers: [newDatastoreRecordsTrigger],
})
