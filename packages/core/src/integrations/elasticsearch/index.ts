import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type ElasticsearchAuth = {
  baseUrl?: string
  apiKey?: string
  username?: string
  password?: string
  bearerToken?: string
}

type ElasticsearchRequestOptions = {
  method?: string
  body?: unknown
  query?: JsonObject
}

const CUSTOM_API_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const
const PRIVATE_IPV4_RANGES = [
  /^0\./,
  /^10\./,
  /^127\./,
  /^169\.254\./,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
  /^192\.168\./,
]

function isRecord(value: unknown): value is JsonObject {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function normalizeElasticsearchBaseUrl(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error('Elasticsearch base URL is required.')
  }
  try {
    const url = new URL(value.trim())
    if (url.protocol !== 'https:') {
      throw new Error('Elasticsearch base URL must start with https://.')
    }
    if (url.username || url.password || url.search || url.hash) {
      throw new Error('Elasticsearch base URL must not include credentials, query parameters, or fragments.')
    }
    if (url.pathname.replace(/\/+$/, '')) {
      throw new Error('Elasticsearch base URL must include only the cluster origin, with no path.')
    }
    const hostname = url.hostname.toLowerCase()
    if (hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local')) {
      throw new Error('Elasticsearch base URL must use a public cluster host, not a local host.')
    }
    if (hostname === '::1' || hostname.startsWith('[')) {
      throw new Error('Elasticsearch base URL must use a public cluster host, not a local IPv6 address.')
    }
    if (PRIVATE_IPV4_RANGES.some(range => range.test(hostname))) {
      throw new Error('Elasticsearch base URL must use a public cluster host, not a private or local IPv4 address.')
    }
    return url.origin
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('Elasticsearch base URL')) throw error
    throw new Error('Elasticsearch base URL must be a valid public HTTPS URL, for example https://my-cluster.es.us-east-1.aws.elastic.cloud:9243.')
  }
}

function elasticsearchAuth(authInput: unknown): { baseUrl: string; authorization: string } {
  const auth = customAuthProps<ElasticsearchAuth>(authInput, 'Elasticsearch authentication')
  const baseUrl = normalizeElasticsearchBaseUrl(auth.baseUrl)
  if (typeof auth.apiKey === 'string' && auth.apiKey.trim()) {
    return { baseUrl, authorization: `ApiKey ${auth.apiKey.trim()}` }
  }
  if (typeof auth.bearerToken === 'string' && auth.bearerToken.trim()) {
    return { baseUrl, authorization: `Bearer ${auth.bearerToken.trim()}` }
  }
  if (typeof auth.username === 'string' && auth.username.trim() && typeof auth.password === 'string' && auth.password) {
    return { baseUrl, authorization: `Basic ${btoa(`${auth.username.trim()}:${auth.password}`)}` }
  }
  throw new Error('Provide an API key, bearer token, or username/password for Elasticsearch.')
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

function encodePathPart(value: unknown, label: string): string {
  if (!hasValue(value)) throw new Error(`${label} is required.`)
  const segment = String(value).trim()
  if (segment === '.' || segment === '..' || /[\/\\?#\0]/.test(segment)) {
    throw new Error(`${label} must be a single path segment without slash, backslash, query, fragment, or dot-segment values.`)
  }
  return encodeURIComponent(segment)
}

function optionalIndexPath(index: unknown): string {
  if (!hasValue(index)) return ''
  return `/${encodePathPart(index, 'Index')}`
}

function normalizeCustomApiPath(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error('Elasticsearch API path is required.')
  const path = value.trim()
  if (/^https?:\/\//i.test(path) || path.startsWith('//')) {
    throw new Error('Elasticsearch API path must be relative, not a full URL.')
  }
  if (!path.startsWith('/')) throw new Error('Elasticsearch API path must start with /.')
  if (path.includes('\\') || path.includes('?') || path.includes('#')) {
    throw new Error('Elasticsearch API path must not include backslashes, query strings, or fragments. Use Query Parameters instead.')
  }
  if (/%(?:2e|2f|5c)/i.test(path)) {
    throw new Error('Elasticsearch API path must not contain encoded dot, slash, or backslash characters.')
  }
  if (path.split('/').includes('..')) {
    throw new Error('Elasticsearch API path must not include .. path segments.')
  }
  return path
}

function elasticsearchUrl(auth: { baseUrl: string }, path: string, query?: JsonObject): URL {
  const normalizedPath = normalizeCustomApiPath(path)
  const url = new URL(`${auth.baseUrl}${normalizedPath}`)
  if (url.origin !== auth.baseUrl) {
    throw new Error('Elasticsearch API path escaped the configured cluster origin.')
  }
  appendQuery(url, query)
  return url
}

function parseJsonObject(value: unknown, fieldName: string): JsonObject {
  if (value === undefined || value === null || value === '') return {}
  const parsed = typeof value === 'string' ? JSON.parse(value) : value
  if (!isRecord(parsed)) {
    throw new Error(`${fieldName} must be a JSON object.`)
  }
  return parsed
}

function clampInteger(value: unknown, fallback: number, min: number, max: number): number {
  const numeric = Number(value ?? fallback)
  if (!Number.isFinite(numeric)) return fallback
  return Math.max(min, Math.min(max, Math.trunc(numeric)))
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

async function elasticsearchRequest(authInput: unknown, path: string, options: ElasticsearchRequestOptions = {}): Promise<unknown> {
  const auth = elasticsearchAuth(authInput)
  const method = (options.method ?? 'GET').toUpperCase()
  const hasBody = options.body !== undefined && method !== 'GET' && method !== 'HEAD'
  const response = await fetch(elasticsearchUrl(auth, path, options.query).toString(), {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: auth.authorization,
      ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(hasBody ? { body: JSON.stringify(options.body) } : {}),
  })
  const payload = await readResponse(response)
  if (!response.ok) {
    throw new Error(`Elasticsearch API error (${response.status}): ${typeof payload === 'string' ? payload : JSON.stringify(payload)}`)
  }
  return payload
}

function responseHits(value: unknown): unknown[] {
  if (isRecord(value) && isRecord(value.hits) && Array.isArray(value.hits.hits)) return value.hits.hits
  return []
}

function searchSignature(value: unknown): string {
  return JSON.stringify(responseHits(value).map(hit => {
    if (!isRecord(hit)) return hit
    return {
      index: hit._index,
      id: hit._id,
      score: hit._score,
      seqNo: hit._seq_no,
      primaryTerm: hit._primary_term,
      version: hit._version,
    }
  }))
}

function requireConfirmation(confirmed: unknown, message: string): void {
  if (confirmed !== true) throw new Error(message)
}

function requireExactConfirmation(value: unknown, expected: string, label: string): void {
  if (String(value ?? '') !== expected) {
    throw new Error(`${label} must exactly match ${expected}.`)
  }
}

const validateConnectionAction = createAction({
  name: 'validate_connection',
  displayName: 'Validate Connection',
  description: 'Validate Elasticsearch credentials with a low-impact cluster info request.',
  requireAuth: true,
  props: {},
  async run(context) {
    return elasticsearchRequest(context.auth, '/')
  },
})

const listIndicesAction = createAction({
  name: 'list_indices',
  displayName: 'List Indices',
  description: 'List Elasticsearch indices using the cat indices JSON endpoint.',
  requireAuth: true,
  props: {
    index: Property.ShortText({ displayName: 'Index Filter', description: 'Optional exact index or pattern supported by Elasticsearch.', required: false }),
    health: Property.StaticDropdown({
      displayName: 'Health',
      required: false,
      options: {
        options: [
          { label: 'Any', value: '' },
          { label: 'Green', value: 'green' },
          { label: 'Yellow', value: 'yellow' },
          { label: 'Red', value: 'red' },
        ],
      },
      defaultValue: '',
    }),
  },
  async run(context) {
    const { index, health } = context.propsValue as { index?: string; health?: string }
    return elasticsearchRequest(context.auth, `/_cat/indices${optionalIndexPath(index)}`, {
      query: { format: 'json', h: 'health,status,index,uuid,pri,rep,docs.count,store.size', health },
    })
  },
})

const getIndexAction = createAction({
  name: 'get_index',
  displayName: 'Get Index',
  description: 'Get Elasticsearch index settings, mappings, and aliases for one index.',
  requireAuth: true,
  props: {
    index: Property.ShortText({ displayName: 'Index', required: true }),
  },
  async run(context) {
    const { index } = context.propsValue as { index: string }
    return elasticsearchRequest(context.auth, `/${encodePathPart(index, 'Index')}`)
  },
})

const createIndexAction = createAction({
  name: 'create_index',
  displayName: 'Create Index',
  description: 'Create an Elasticsearch index with optional settings, mappings, and aliases.',
  requireAuth: true,
  props: {
    index: Property.ShortText({ displayName: 'Index', required: true }),
    settings: Property.Json({ displayName: 'Settings', required: false }),
    mappings: Property.Json({ displayName: 'Mappings', required: false }),
    aliases: Property.Json({ displayName: 'Aliases', required: false }),
  },
  async run(context) {
    const { index, settings, mappings, aliases } = context.propsValue as {
      index: string
      settings?: unknown
      mappings?: unknown
      aliases?: unknown
    }
    return elasticsearchRequest(context.auth, `/${encodePathPart(index, 'Index')}`, {
      method: 'PUT',
      body: {
        ...(hasValue(settings) ? { settings: parseJsonObject(settings, 'Settings') } : {}),
        ...(hasValue(mappings) ? { mappings: parseJsonObject(mappings, 'Mappings') } : {}),
        ...(hasValue(aliases) ? { aliases: parseJsonObject(aliases, 'Aliases') } : {}),
      },
    })
  },
})

const deleteIndexAction = createAction({
  name: 'delete_index',
  displayName: 'Delete Index',
  description: 'Delete one Elasticsearch index. Requires the exact index name to be repeated for confirmation.',
  requireAuth: true,
  props: {
    index: Property.ShortText({ displayName: 'Index', required: true }),
    confirmIndexName: Property.ShortText({ displayName: 'Confirm Index Name', description: 'Must exactly match Index.', required: true }),
  },
  async run(context) {
    const { index, confirmIndexName } = context.propsValue as { index: string; confirmIndexName: string }
    requireExactConfirmation(confirmIndexName, index, 'Confirm Index Name')
    return elasticsearchRequest(context.auth, `/${encodePathPart(index, 'Index')}`, { method: 'DELETE' })
  },
})

const searchDocumentsAction = createAction({
  name: 'search_documents',
  displayName: 'Search Documents',
  description: 'Run an Elasticsearch Query DSL search against an index or all indices.',
  requireAuth: true,
  props: {
    index: Property.ShortText({ displayName: 'Index', description: 'Optional index name. Leave blank to search all indices allowed by the credentials.', required: false }),
    query: Property.Json({ displayName: 'Query', description: 'Elasticsearch Query DSL query object.', required: true }),
    size: Property.Number({ displayName: 'Size', required: false, defaultValue: 10 }),
    from: Property.Number({ displayName: 'From', required: false, defaultValue: 0 }),
    sort: Property.Json({ displayName: 'Sort', required: false }),
    source: Property.Json({ displayName: 'Source Filter', description: 'Optional _source value such as false, an array, or an include/exclude object.', required: false }),
  },
  async run(context) {
    const { index, query, size, from, sort, source } = context.propsValue as {
      index?: string
      query: unknown
      size?: number
      from?: number
      sort?: unknown
      source?: unknown
    }
    return elasticsearchRequest(context.auth, `${optionalIndexPath(index)}/_search`, {
      method: 'POST',
      body: {
        query: parseJsonObject(query, 'Query'),
        size: clampInteger(size, 10, 0, 10000),
        from: clampInteger(from, 0, 0, 1000000),
        ...(hasValue(sort) ? { sort } : {}),
        ...(hasValue(source) ? { _source: source } : {}),
      },
    })
  },
})

const indexDocumentAction = createAction({
  name: 'index_document',
  displayName: 'Index Document',
  description: 'Create or replace a document in an Elasticsearch index.',
  requireAuth: true,
  props: {
    index: Property.ShortText({ displayName: 'Index', required: true }),
    documentId: Property.ShortText({ displayName: 'Document ID', description: 'Optional document ID. Leave blank for an auto-generated ID.', required: false }),
    document: Property.Json({ displayName: 'Document', description: 'Document JSON object.', required: true }),
    refresh: Property.StaticDropdown({
      displayName: 'Refresh',
      required: false,
      options: {
        options: [
          { label: 'Default', value: '' },
          { label: 'True', value: 'true' },
          { label: 'False', value: 'false' },
          { label: 'Wait For', value: 'wait_for' },
        ],
      },
      defaultValue: '',
    }),
  },
  async run(context) {
    const { index, documentId, document, refresh } = context.propsValue as {
      index: string
      documentId?: string
      document: unknown
      refresh?: string
    }
    const path = documentId
      ? `/${encodePathPart(index, 'Index')}/_doc/${encodePathPart(documentId, 'Document ID')}`
      : `/${encodePathPart(index, 'Index')}/_doc`
    return elasticsearchRequest(context.auth, path, {
      method: documentId ? 'PUT' : 'POST',
      query: { refresh },
      body: parseJsonObject(document, 'Document'),
    })
  },
})

const updateDocumentAction = createAction({
  name: 'update_document',
  displayName: 'Update Document',
  description: 'Partially update a document by ID using the Elasticsearch update API.',
  requireAuth: true,
  props: {
    index: Property.ShortText({ displayName: 'Index', required: true }),
    documentId: Property.ShortText({ displayName: 'Document ID', required: true }),
    doc: Property.Json({ displayName: 'Partial Document', description: 'Fields to merge into the document.', required: true }),
    docAsUpsert: Property.Checkbox({ displayName: 'Doc As Upsert', required: false, defaultValue: false }),
    refresh: Property.StaticDropdown({
      displayName: 'Refresh',
      required: false,
      options: {
        options: [
          { label: 'Default', value: '' },
          { label: 'True', value: 'true' },
          { label: 'False', value: 'false' },
          { label: 'Wait For', value: 'wait_for' },
        ],
      },
      defaultValue: '',
    }),
  },
  async run(context) {
    const { index, documentId, doc, docAsUpsert, refresh } = context.propsValue as {
      index: string
      documentId: string
      doc: unknown
      docAsUpsert?: boolean
      refresh?: string
    }
    return elasticsearchRequest(context.auth, `/${encodePathPart(index, 'Index')}/_update/${encodePathPart(documentId, 'Document ID')}`, {
      method: 'POST',
      query: { refresh },
      body: { doc: parseJsonObject(doc, 'Partial Document'), doc_as_upsert: Boolean(docAsUpsert) },
    })
  },
})

const getDocumentAction = createAction({
  name: 'get_document',
  displayName: 'Get Document',
  description: 'Retrieve one Elasticsearch document by index and document ID.',
  requireAuth: true,
  props: {
    index: Property.ShortText({ displayName: 'Index', required: true }),
    documentId: Property.ShortText({ displayName: 'Document ID', required: true }),
  },
  async run(context) {
    const { index, documentId } = context.propsValue as { index: string; documentId: string }
    return elasticsearchRequest(context.auth, `/${encodePathPart(index, 'Index')}/_doc/${encodePathPart(documentId, 'Document ID')}`)
  },
})

const deleteDocumentAction = createAction({
  name: 'delete_document',
  displayName: 'Delete Document',
  description: 'Delete one Elasticsearch document. Requires the exact document ID to be repeated for confirmation.',
  requireAuth: true,
  props: {
    index: Property.ShortText({ displayName: 'Index', required: true }),
    documentId: Property.ShortText({ displayName: 'Document ID', required: true }),
    confirmDocumentId: Property.ShortText({ displayName: 'Confirm Document ID', description: 'Must exactly match Document ID.', required: true }),
    refresh: Property.StaticDropdown({
      displayName: 'Refresh',
      required: false,
      options: {
        options: [
          { label: 'Default', value: '' },
          { label: 'True', value: 'true' },
          { label: 'False', value: 'false' },
          { label: 'Wait For', value: 'wait_for' },
        ],
      },
      defaultValue: '',
    }),
  },
  async run(context) {
    const { index, documentId, confirmDocumentId, refresh } = context.propsValue as {
      index: string
      documentId: string
      confirmDocumentId: string
      refresh?: string
    }
    requireExactConfirmation(confirmDocumentId, documentId, 'Confirm Document ID')
    return elasticsearchRequest(context.auth, `/${encodePathPart(index, 'Index')}/_doc/${encodePathPart(documentId, 'Document ID')}`, {
      method: 'DELETE',
      query: { refresh },
    })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a guarded custom call to the configured Elasticsearch cluster origin.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: CUSTOM_API_METHODS.map(method => ({ label: method, value: method })) },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'Relative Elasticsearch path, for example /_cluster/health.', required: true }),
    query: Property.Json({ displayName: 'Query Parameters', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
    confirmMutation: Property.Checkbox({
      displayName: 'Confirm Mutation',
      description: 'Required for POST, PUT, PATCH, and DELETE custom calls.',
      required: false,
      defaultValue: false,
    }),
  },
  async run(context) {
    const { method, path, query, body, confirmMutation } = context.propsValue as {
      method: string
      path: string
      query?: unknown
      body?: unknown
      confirmMutation?: boolean
    }
    const normalizedMethod = method.toUpperCase()
    if (normalizedMethod !== 'GET') {
      requireConfirmation(confirmMutation, 'Confirm Mutation must be checked for non-GET Elasticsearch custom calls.')
    }
    return elasticsearchRequest(context.auth, path, {
      method: normalizedMethod,
      query: parseJsonObject(query, 'Query Parameters'),
      body: normalizedMethod === 'GET' ? undefined : parseJsonObject(body, 'Body'),
    })
  },
})

const searchResultsChangedTrigger = createTrigger({
  name: 'search_results_changed',
  displayName: 'Search Results Changed',
  description: 'Polls an Elasticsearch query and triggers when the top result IDs or versions change.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    index: Property.ShortText({ displayName: 'Index', required: false }),
    query: Property.Json({ displayName: 'Query', required: true }),
    size: Property.Number({ displayName: 'Result Window', required: false, defaultValue: 10 }),
  },
  sampleData: {
    _index: 'logs-2026.06.21',
    _id: 'doc-123',
    _score: 1,
  },
  async onEnable(context) {
    const { index, query, size } = context.propsValue as { index?: string; query: unknown; size?: number }
    const response = await elasticsearchRequest(context.auth, `${optionalIndexPath(index)}/_search`, {
      method: 'POST',
      body: { query: parseJsonObject(query, 'Query'), size: clampInteger(size, 10, 1, 100) },
    })
    await context.store.put(`search:${index || '_all'}`, searchSignature(response))
  },
  async onDisable(context) {
    const { index } = context.propsValue as { index?: string }
    await context.store.delete(`search:${index || '_all'}`)
  },
  async run(context) {
    const { index, query, size } = context.propsValue as { index?: string; query: unknown; size?: number }
    const response = await elasticsearchRequest(context.auth, `${optionalIndexPath(index)}/_search`, {
      method: 'POST',
      body: { query: parseJsonObject(query, 'Query'), size: clampInteger(size, 10, 1, 100) },
    })
    const key = `search:${index || '_all'}`
    const signature = searchSignature(response)
    const previous = (await context.store.get(key)) as string | null
    if (previous !== signature) {
      await context.store.put(key, signature)
      return responseHits(response)
    }
    return []
  },
})

export const elasticsearch = createPiece({
  displayName: 'Elasticsearch',
  description: 'Search, inspect, and manage Elasticsearch indices and documents over the REST API.',
  logoUrl: 'https://weavz.io/integrations/elasticsearch.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.CustomAuth({
    displayName: 'Elasticsearch Credentials',
    description: 'Use a public HTTPS Elasticsearch endpoint with API key, bearer token, or HTTP basic auth.',
    required: true,
    props: {
      baseUrl: Property.ShortText({ displayName: 'Cluster Base URL', description: 'Public HTTPS Elasticsearch cluster origin, for example https://my-cluster.es.us-east-1.aws.elastic.cloud:9243.', required: true }),
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', description: 'Elasticsearch API key. Takes precedence over bearer token and username/password.', required: false }),
      bearerToken: PieceAuth.SecretText({ displayName: 'Bearer Token', description: 'Optional bearer token. Takes precedence over username/password.', required: false }),
      username: Property.ShortText({ displayName: 'Username', description: 'HTTP basic auth username. Leave blank when using an API key or bearer token.', required: false }),
      password: PieceAuth.SecretText({ displayName: 'Password', description: 'HTTP basic auth password. Leave blank when using an API key or bearer token.', required: false }),
    },
  }),
  actions: [
    validateConnectionAction,
    listIndicesAction,
    getIndexAction,
    createIndexAction,
    deleteIndexAction,
    searchDocumentsAction,
    indexDocumentAction,
    updateDocumentAction,
    getDocumentAction,
    deleteDocumentAction,
    customApiCallAction,
  ],
  triggers: [searchResultsChangedTrigger],
})
