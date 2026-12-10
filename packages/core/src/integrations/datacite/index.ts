import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type DataCiteAuth = {
  repositoryId?: string
  password?: string
  environment?: 'production' | 'test'
}

const auth = PieceAuth.CustomAuth({
  displayName: 'Repository Credentials',
  description: 'Optional DataCite Repository account ID and password. Public DOI search/get actions work without credentials; create/update actions require repository credentials.',
  required: true,
  props: {
    repositoryId: Property.ShortText({ displayName: 'Repository Account ID', description: 'Example: VXCS.IBNSOS.', required: false }),
    password: PieceAuth.SecretText({ displayName: 'Repository Password', required: false }),
    environment: Property.StaticDropdown({
      displayName: 'Environment',
      required: false,
      defaultValue: 'production',
      options: { options: [{ label: 'Production', value: 'production' }, { label: 'Test', value: 'test' }] },
    }),
  },
})

function credentials(authValue: unknown, required = true): DataCiteAuth | null {
  if (!authValue && !required) return null
  const props = customAuthProps<DataCiteAuth>(authValue, 'DataCite repository credentials')
  if (!props.repositoryId?.trim() || !props.password?.trim()) {
    if (!required) return null
    throw new Error('DataCite repository ID and password are required.')
  }
  return {
    repositoryId: props.repositoryId.trim(),
    password: props.password,
    environment: props.environment === 'test' ? 'test' : 'production',
  }
}

function baseUrl(authValue: unknown): string {
  return credentials(authValue, false)?.environment === 'test' ? 'https://api.test.datacite.org' : 'https://api.datacite.org'
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function appendQuery(path: string, params?: JsonObject): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params ?? {})) {
    if (!hasValue(value)) continue
    query.set(key, String(value))
  }
  const qs = query.toString()
  return qs ? `${path}?${qs}` : path
}

async function dataciteRequest(authValue: unknown, path: string, method = 'GET', params?: JsonObject, body?: JsonObject, requireCredentials = false): Promise<unknown> {
  const creds = credentials(authValue, requireCredentials)
  const headers: Record<string, string> = {
    Accept: 'application/vnd.api+json, application/json',
    'Content-Type': 'application/vnd.api+json',
  }
  if (creds) headers.Authorization = `Basic ${btoa(`${creds.repositoryId}:${creds.password}`)}`
  const response = await fetch(`${baseUrl(authValue)}${appendQuery(path, params)}`, {
    method,
    headers,
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`DataCite API error (${response.status}): ${text || response.statusText}`)
  return data
}

function dataItems(data: unknown): JsonObject[] {
  const object = data && typeof data === 'object' ? data as JsonObject : {}
  return Array.isArray(object.data) ? object.data.filter((item): item is JsonObject => !!item && typeof item === 'object' && !Array.isArray(item)) : []
}

const searchDoisAction = createAction({
  name: 'search_dois',
  displayName: 'Search DOIs',
  description: 'Search DataCite DOI metadata records with JSON:API pagination and filters.',
  requireAuth: false,
  props: {
    query: Property.ShortText({ displayName: 'Query', required: false }),
    resourceTypeGeneral: Property.ShortText({ displayName: 'Resource Type General', description: 'Example: Dataset, Text, Software.', required: false }),
    repositoryClientId: Property.ShortText({ displayName: 'Repository Client ID', description: 'Optional DataCite repository/client filter.', required: false }),
    providerId: Property.ShortText({ displayName: 'Provider ID', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 25 }),
    pageNumber: Property.Number({ displayName: 'Page Number', required: false }),
    sort: Property.ShortText({ displayName: 'Sort', description: 'Example: created, updated, relevance.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return dataciteRequest(context.auth, '/dois', 'GET', {
      query: props.query,
      'filter[resource-type-id]': props.resourceTypeGeneral,
      'filter[client-id]': props.repositoryClientId,
      'filter[provider-id]': props.providerId,
      'page[size]': props.pageSize ?? 25,
      'page[number]': props.pageNumber,
      sort: props.sort,
    })
  },
})

const getDoiAction = createAction({
  name: 'get_doi',
  displayName: 'Get DOI',
  description: 'Get one DataCite DOI metadata record.',
  requireAuth: false,
  props: {
    doi: Property.ShortText({ displayName: 'DOI', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return dataciteRequest(context.auth, `/dois/${encodeURIComponent(String(props.doi).trim())}`)
  },
})

const createDoiAction = createAction({
  name: 'create_doi',
  displayName: 'Create DOI',
  description: 'Create a DataCite draft or findable DOI using an official JSON:API DOI payload.',
  requireAuth: true,
  props: {
    attributes: Property.Json({
      displayName: 'DOI Attributes',
      description: 'DataCite DOI attributes such as prefix or doi, creators, titles, publisher, publicationYear, types, url, and optional event.',
      required: true,
    }),
  },
  async run(context) {
    const props = context.propsValue as { attributes: JsonObject }
    if (!props.attributes || typeof props.attributes !== 'object' || Array.isArray(props.attributes)) throw new Error('DOI Attributes must be a JSON object.')
    return dataciteRequest(context.auth, '/dois', 'POST', undefined, { data: { type: 'dois', attributes: props.attributes } }, true)
  },
})

const updateDoiAction = createAction({
  name: 'update_doi',
  displayName: 'Update DOI',
  description: 'Update DataCite DOI metadata or state with an official JSON:API attributes object.',
  requireAuth: true,
  props: {
    doi: Property.ShortText({ displayName: 'DOI', required: true }),
    attributes: Property.Json({ displayName: 'DOI Attributes', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { doi: string; attributes: JsonObject }
    if (!props.attributes || typeof props.attributes !== 'object' || Array.isArray(props.attributes)) throw new Error('DOI Attributes must be a JSON object.')
    return dataciteRequest(context.auth, `/dois/${encodeURIComponent(props.doi.trim())}`, 'PUT', undefined, { data: { type: 'dois', id: props.doi.trim(), attributes: props.attributes } }, true)
  },
})

const listClientsAction = createAction({
  name: 'list_clients',
  displayName: 'List Clients',
  description: 'List DataCite repository/client accounts visible to the authenticated account.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return dataciteRequest(context.auth, '/clients', 'GET', { query: props.query, 'page[size]': props.pageSize ?? 25 }, undefined, true)
  },
})

const newDoiRecordsTrigger = createTrigger({
  name: 'new_doi_records',
  displayName: 'New DOI Records',
  description: 'Poll DataCite for newly seen DOI records matching a query after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: false,
  props: {
    query: Property.ShortText({ displayName: 'Query', required: false }),
    resourceTypeGeneral: Property.ShortText({ displayName: 'Resource Type General', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 25 }),
  },
  sampleData: { id: '10.1234/example', type: 'dois' },
  async onEnable(context) {
    const props = context.propsValue as JsonObject
    const data = await dataciteRequest(context.auth, '/dois', 'GET', {
      query: props.query,
      'filter[resource-type-id]': props.resourceTypeGeneral,
      'page[size]': props.pageSize ?? 25,
      sort: 'created',
    })
    await context.store.put('seenIds', dataItems(data).map(item => String(item.id ?? '')).filter(Boolean))
  },
  async onDisable(context) {
    await context.store.put('seenIds', [])
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const data = await dataciteRequest(context.auth, '/dois', 'GET', {
      query: props.query,
      'filter[resource-type-id]': props.resourceTypeGeneral,
      'page[size]': props.pageSize ?? 25,
      sort: 'created',
    })
    const found = dataItems(data)
    const seen = new Set((await context.store.get('seenIds') as string[] | undefined) ?? [])
    const ids = found.map(item => String(item.id ?? '')).filter(Boolean)
    await context.store.put('seenIds', ids)
    return found.filter(item => !seen.has(String(item.id ?? '')))
  },
})

export const datacite = createPiece({
  displayName: 'DataCite',
  description: 'Search, retrieve, create, update, and monitor DataCite DOI metadata records.',
  logoUrl: 'https://weavz.io/integrations/datacite.svg',
  authors: [],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE, PieceCategory.CONTENT_AND_FILES],
  auth,
  actions: [searchDoisAction, getDoiAction, createDoiAction, updateDoiAction, listClientsAction],
  triggers: [newDoiRecordsTrigger],
})
