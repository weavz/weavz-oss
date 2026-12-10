import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type JsonObject = Record<string, unknown>
type HttpMethod = 'GET' | 'POST'

type CkanAuth = {
  baseUrl?: string
  apiKey?: string
}

const auth = PieceAuth.CustomAuth({
  required: true,
  description: 'Connect to a CKAN portal. Public read actions only need the portal URL; write actions require a CKAN API token.',
  props: {
    baseUrl: Property.ShortText({ displayName: 'CKAN Portal URL', description: 'Portal origin such as https://catalog.data.gov or https://data.cnra.ca.gov.', required: true }),
    apiKey: PieceAuth.SecretText({ displayName: 'API Token', description: 'Optional CKAN API token for create, update, and delete actions.', required: false }),
  },
})

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function ckanAuth(authValue: unknown): { baseUrl: string; apiKey?: string } {
  const props = customAuthProps<CkanAuth>(authValue, 'CKAN connection')
  return {
    baseUrl: normalizePublicHttpsServiceUrl(props.baseUrl, 'CKAN Portal URL'),
    apiKey: props.apiKey?.trim(),
  }
}

function parseJsonObject(value: unknown, fieldName: string): JsonObject {
  if (!hasValue(value)) return {}
  const parsed = typeof value === 'string' ? JSON.parse(value) : value
  if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') throw new Error(`${fieldName} must be a JSON object.`)
  return parsed as JsonObject
}

function appendQuery(url: URL, params?: JsonObject): URL {
  for (const [key, value] of Object.entries(params ?? {})) {
    if (!hasValue(value)) continue
    url.searchParams.set(key, String(value))
  }
  return url
}

async function ckanRequest(authValue: unknown, action: string, method: HttpMethod = 'GET', params?: JsonObject, requireApiKey = false): Promise<unknown> {
  const credentials = ckanAuth(authValue)
  if (requireApiKey && !credentials.apiKey) throw new Error('CKAN API token is required for this action.')
  const url = new URL(`/api/3/action/${action}`, credentials.baseUrl)
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (credentials.apiKey) headers.Authorization = credentials.apiKey
  let body: string | undefined
  if (method === 'GET') {
    appendQuery(url, params)
  } else {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(params ?? {})
  }
  const response = await fetch(url.toString(), { method, headers, body })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok || (data && typeof data === 'object' && (data as JsonObject).success === false)) {
    throw new Error(`CKAN API error (${response.status}): ${text || response.statusText}`)
  }
  return data
}

const packageSearchAction = createAction({
  name: 'package_search',
  displayName: 'Search Datasets',
  description: 'Search CKAN datasets with bounded pagination and optional fq filter.',
  requireAuth: true,
  props: {
    q: Property.ShortText({ displayName: 'Query', required: false }),
    fq: Property.ShortText({ displayName: 'Filter Query', description: 'Optional CKAN fq expression.', required: false }),
    rows: Property.Number({ displayName: 'Rows', required: false, defaultValue: 20 }),
    start: Property.Number({ displayName: 'Start', required: false }),
    sort: Property.ShortText({ displayName: 'Sort', description: 'Optional sort expression such as metadata_modified desc.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return ckanRequest(context.auth, 'package_search', 'GET', { q: props.q, fq: props.fq, rows: props.rows ?? 20, start: props.start, sort: props.sort })
  },
})

const packageShowAction = createAction({
  name: 'package_show',
  displayName: 'Get Dataset',
  description: 'Get CKAN dataset metadata by ID or name.',
  requireAuth: true,
  props: { id: Property.ShortText({ displayName: 'Dataset ID or Name', required: true }) },
  async run(context) {
    return ckanRequest(context.auth, 'package_show', 'GET', { id: (context.propsValue as JsonObject).id })
  },
})

const resourceShowAction = createAction({
  name: 'resource_show',
  displayName: 'Get Resource',
  description: 'Get CKAN resource metadata by resource ID.',
  requireAuth: true,
  props: { id: Property.ShortText({ displayName: 'Resource ID', required: true }) },
  async run(context) {
    return ckanRequest(context.auth, 'resource_show', 'GET', { id: (context.propsValue as JsonObject).id })
  },
})

const datastoreSearchAction = createAction({
  name: 'datastore_search',
  displayName: 'Search Datastore',
  description: 'Query rows from a CKAN datastore resource with filters, full-text query, limit, offset, and fields.',
  requireAuth: true,
  props: {
    resource_id: Property.ShortText({ displayName: 'Resource ID', required: true }),
    q: Property.ShortText({ displayName: 'Full-Text Query', required: false }),
    filters: Property.Json({ displayName: 'Filters', description: 'Optional CKAN filters JSON object.', required: false }),
    fields: Property.ShortText({ displayName: 'Fields', description: 'Optional comma-separated fields.', required: false }),
    sort: Property.ShortText({ displayName: 'Sort', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    offset: Property.Number({ displayName: 'Offset', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return ckanRequest(context.auth, 'datastore_search', 'POST', {
      resource_id: props.resource_id,
      q: props.q,
      filters: parseJsonObject(props.filters, 'Filters'),
      fields: typeof props.fields === 'string' ? props.fields.split(',').map(field => field.trim()).filter(Boolean) : undefined,
      sort: props.sort,
      limit: props.limit ?? 100,
      offset: props.offset,
    })
  },
})

const datastoreSearchSqlAction = createAction({
  name: 'datastore_search_sql',
  displayName: 'Search Datastore SQL',
  description: 'Run a CKAN datastore SQL query. Use only read-only SELECT queries appropriate for the connected portal.',
  requireAuth: true,
  props: { sql: Property.LongText({ displayName: 'SQL', description: 'CKAN datastore SQL query, typically SELECT with explicit LIMIT.', required: true }) },
  async run(context) {
    return ckanRequest(context.auth, 'datastore_search_sql', 'GET', { sql: (context.propsValue as JsonObject).sql })
  },
})

const createDatasetAction = createAction({
  name: 'package_create',
  displayName: 'Create Dataset',
  description: 'Create a CKAN dataset using a documented package_create JSON body.',
  requireAuth: true,
  props: { body: Property.Json({ displayName: 'Dataset Body', required: true }) },
  async run(context) {
    return ckanRequest(context.auth, 'package_create', 'POST', parseJsonObject((context.propsValue as JsonObject).body, 'Dataset Body'), true)
  },
})

const updateDatasetAction = createAction({
  name: 'package_update',
  displayName: 'Update Dataset',
  description: 'Update a CKAN dataset using a complete documented package_update JSON body.',
  requireAuth: true,
  props: { body: Property.Json({ displayName: 'Dataset Body', required: true }) },
  async run(context) {
    return ckanRequest(context.auth, 'package_update', 'POST', parseJsonObject((context.propsValue as JsonObject).body, 'Dataset Body'), true)
  },
})

const deleteDatasetAction = createAction({
  name: 'package_delete',
  displayName: 'Delete Dataset',
  description: 'Delete a CKAN dataset by ID or name using package_delete.',
  requireAuth: true,
  props: { id: Property.ShortText({ displayName: 'Dataset ID or Name', required: true }) },
  async run(context) {
    return ckanRequest(context.auth, 'package_delete', 'POST', { id: (context.propsValue as JsonObject).id }, true)
  },
})

export const ckan = createPiece({
  displayName: 'CKAN',
  description: 'Open data portal dataset search, metadata, datastore queries, and dataset lifecycle operations for CKAN sites.',
  logoUrl: 'https://weavz.io/integrations/ckan.svg',
  authors: [],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE],
  auth,
  actions: [packageSearchAction, packageShowAction, resourceShowAction, datastoreSearchAction, datastoreSearchSqlAction, createDatasetAction, updateDatasetAction, deleteDatasetAction],
  triggers: [],
})
