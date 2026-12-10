import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type InfluxDbAuth = {
  apiToken?: string
  baseUrl?: string
  defaultOrg?: string
  defaultOrgId?: string
}

type InfluxRequestOptions = {
  method?: string
  body?: unknown
  query?: JsonObject
  accept?: string
  contentType?: string
  rawBody?: string
}

const INFLUXDB_BASE_URL = 'https://cloud2.influxdata.com'
const CUSTOM_API_METHODS = ['GET', 'POST', 'PATCH', 'DELETE'] as const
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

function normalizePublicHttpsOrigin(value: unknown): string {
  const raw = typeof value === 'string' && value.trim() ? value.trim() : INFLUXDB_BASE_URL
  try {
    const url = new URL(raw)
    if (url.protocol !== 'https:') {
      throw new Error('InfluxDB API base URL must start with https://.')
    }
    if (url.username || url.password || url.search || url.hash) {
      throw new Error('InfluxDB API base URL must not include credentials, query parameters, or fragments.')
    }
    if (url.pathname.replace(/\/+$/, '')) {
      throw new Error('InfluxDB API base URL must include only the host and optional port, with no path.')
    }
    const hostname = url.hostname.toLowerCase()
    if (hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local')) {
      throw new Error('InfluxDB API base URL must use a public host, not a local host.')
    }
    if (hostname === '::1' || hostname.startsWith('[')) {
      throw new Error('InfluxDB API base URL must use a public host, not a local IPv6 address.')
    }
    if (PRIVATE_IPV4_RANGES.some(range => range.test(hostname))) {
      throw new Error('InfluxDB API base URL must use a public host, not a private or local IPv4 address.')
    }
    return url.origin
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('InfluxDB API base URL')) throw error
    throw new Error('InfluxDB API base URL must be a valid HTTPS origin, for example https://cloud2.influxdata.com.')
  }
}

function influxAuth(authInput: unknown): { apiToken: string; baseUrl: string; defaultOrg?: string; defaultOrgId?: string } {
  const auth = customAuthProps<InfluxDbAuth>(authInput, 'InfluxDB authentication')
  if (typeof auth.apiToken !== 'string' || !auth.apiToken.trim()) {
    throw new Error('InfluxDB API token is required.')
  }
  return {
    apiToken: auth.apiToken.trim(),
    baseUrl: normalizePublicHttpsOrigin(auth.baseUrl),
    defaultOrg: typeof auth.defaultOrg === 'string' && auth.defaultOrg.trim() ? auth.defaultOrg.trim() : undefined,
    defaultOrgId: typeof auth.defaultOrgId === 'string' && auth.defaultOrgId.trim() ? auth.defaultOrgId.trim() : undefined,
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

function encodePathPart(value: unknown, label: string): string {
  if (!hasValue(value)) throw new Error(`${label} is required.`)
  const segment = String(value).trim()
  if (segment === '.' || segment === '..' || /[\/\\?#\0]/.test(segment)) {
    throw new Error(`${label} must be a single path segment without slash, backslash, query, fragment, or dot-segment values.`)
  }
  return encodeURIComponent(segment)
}

function influxUrl(auth: { baseUrl: string }, path: string, query?: JsonObject): URL {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`
  if (/%(?:2e|2f|5c)/i.test(normalizedPath)) {
    throw new Error('InfluxDB API path must not contain encoded dot, slash, or backslash characters.')
  }
  const url = new URL(`${auth.baseUrl}${normalizedPath}`)
  if (url.origin !== auth.baseUrl || !(url.pathname === '/ping' || url.pathname === '/health' || url.pathname.startsWith('/api/v2/'))) {
    throw new Error('InfluxDB API path escaped the allowed /api/v2, /health, or /ping boundary.')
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

function orgQuery(auth: { defaultOrg?: string; defaultOrgId?: string }, org?: string, orgId?: string): JsonObject {
  const selectedOrg = org || auth.defaultOrg
  const selectedOrgId = orgId || auth.defaultOrgId
  if (!selectedOrg && !selectedOrgId) {
    throw new Error('Provide Org, Org ID, or configure a default org in the connection.')
  }
  return selectedOrgId ? { orgID: selectedOrgId } : { org: selectedOrg }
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
  return { text }
}

async function influxRequest(authInput: unknown, path: string, options: InfluxRequestOptions = {}): Promise<unknown> {
  const auth = influxAuth(authInput)
  const method = (options.method ?? 'GET').toUpperCase()
  const hasBody = (options.body !== undefined || options.rawBody !== undefined) && method !== 'GET' && method !== 'HEAD'
  const response = await fetch(influxUrl(auth, path, options.query).toString(), {
    method,
    headers: {
      Accept: options.accept ?? 'application/json',
      Authorization: `Token ${auth.apiToken}`,
      ...(hasBody ? { 'Content-Type': options.contentType ?? 'application/json' } : {}),
    },
    ...(hasBody ? { body: options.rawBody ?? JSON.stringify(options.body) } : {}),
  })
  const payload = await readResponse(response)
  if (!response.ok) {
    throw new Error(`InfluxDB API error (${response.status}): ${typeof payload === 'string' ? payload : JSON.stringify(payload)}`)
  }
  return payload
}

function requireConfirmation(confirmed: unknown, message: string): void {
  if (confirmed !== true) throw new Error(message)
}

const healthAction = createAction({
  name: 'health',
  displayName: 'Health',
  description: 'Check InfluxDB API health.',
  requireAuth: true,
  props: {},
  async run(context) {
    return influxRequest(context.auth, '/health')
  },
})

const listOrganizationsAction = createAction({
  name: 'list_organizations',
  displayName: 'List Organizations',
  description: 'List InfluxDB organizations.',
  requireAuth: true,
  props: {
    org: Property.ShortText({ displayName: 'Org Name Filter', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { org, limit, offset } = context.propsValue as { org?: string; limit?: number; offset?: number }
    return influxRequest(context.auth, '/api/v2/orgs', {
      query: {
        ...(org ? { org } : {}),
        limit: clampInteger(limit, 20, 1, 100),
        offset: clampInteger(offset, 0, 0, 100_000),
      },
    })
  },
})

const listBucketsAction = createAction({
  name: 'list_buckets',
  displayName: 'List Buckets',
  description: 'List InfluxDB buckets.',
  requireAuth: true,
  props: {
    org: Property.ShortText({ displayName: 'Org', required: false }),
    orgId: Property.ShortText({ displayName: 'Org ID', required: false }),
    name: Property.ShortText({ displayName: 'Bucket Name Filter', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as { org?: string; orgId?: string; name?: string; limit?: number; offset?: number }
    const auth = influxAuth(context.auth)
    return influxRequest(context.auth, '/api/v2/buckets', {
      query: {
        ...orgQuery(auth, props.org, props.orgId),
        ...(props.name ? { name: props.name } : {}),
        limit: clampInteger(props.limit, 20, 1, 100),
        offset: clampInteger(props.offset, 0, 0, 100_000),
      },
    })
  },
})

const getBucketAction = createAction({
  name: 'get_bucket',
  displayName: 'Get Bucket',
  description: 'Get an InfluxDB bucket by ID.',
  requireAuth: true,
  props: {
    bucketId: Property.ShortText({ displayName: 'Bucket ID', required: true }),
  },
  async run(context) {
    const { bucketId } = context.propsValue as { bucketId: string }
    return influxRequest(context.auth, `/api/v2/buckets/${encodePathPart(bucketId, 'Bucket ID')}`)
  },
})

const queryFluxAction = createAction({
  name: 'query_flux',
  displayName: 'Query Flux',
  description: 'Run a Flux query against the InfluxDB v2 query endpoint.',
  requireAuth: true,
  props: {
    org: Property.ShortText({ displayName: 'Org', required: false }),
    orgId: Property.ShortText({ displayName: 'Org ID', required: false }),
    query: Property.LongText({ displayName: 'Flux Query', required: true }),
    dialect: Property.Json({ displayName: 'Dialect', description: 'Optional InfluxDB CSV dialect JSON object.', required: false }),
    responseFormat: Property.StaticDropdown({
      displayName: 'Response Format',
      required: true,
      defaultValue: 'csv',
      options: {
        options: [
          { label: 'CSV', value: 'csv' },
          { label: 'JSON', value: 'json' },
        ],
      },
    }),
  },
  async run(context) {
    const props = context.propsValue as {
      org?: string
      orgId?: string
      query: string
      dialect?: unknown
      responseFormat: 'csv' | 'json'
    }
    const auth = influxAuth(context.auth)
    const dialect = parseJsonObject(props.dialect, 'Dialect')
    return influxRequest(context.auth, '/api/v2/query', {
      method: 'POST',
      query: orgQuery(auth, props.org, props.orgId),
      accept: props.responseFormat === 'json' ? 'application/json' : 'application/csv',
      body: {
        query: props.query,
        type: 'flux',
        ...(Object.keys(dialect).length > 0 ? { dialect } : {}),
      },
    })
  },
})

const writeLineProtocolAction = createAction({
  name: 'write_line_protocol',
  displayName: 'Write Line Protocol',
  description: 'Write InfluxDB line protocol to a bucket.',
  requireAuth: true,
  props: {
    org: Property.ShortText({ displayName: 'Org', required: false }),
    orgId: Property.ShortText({ displayName: 'Org ID', required: false }),
    bucket: Property.ShortText({ displayName: 'Bucket', required: true }),
    precision: Property.StaticDropdown({
      displayName: 'Precision',
      required: true,
      defaultValue: 'ns',
      options: {
        options: [
          { label: 'Nanoseconds', value: 'ns' },
          { label: 'Microseconds', value: 'us' },
          { label: 'Milliseconds', value: 'ms' },
          { label: 'Seconds', value: 's' },
          { label: 'Minutes', value: 'm' },
          { label: 'Hours', value: 'h' },
        ],
      },
    }),
    lineProtocol: Property.LongText({ displayName: 'Line Protocol', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { org?: string; orgId?: string; bucket: string; precision: string; lineProtocol: string }
    const auth = influxAuth(context.auth)
    if (!props.lineProtocol.trim()) throw new Error('Line Protocol cannot be empty.')
    return influxRequest(context.auth, '/api/v2/write', {
      method: 'POST',
      query: {
        ...orgQuery(auth, props.org, props.orgId),
        bucket: props.bucket,
        precision: props.precision,
      },
      accept: 'application/json',
      contentType: 'text/plain; charset=utf-8',
      rawBody: props.lineProtocol,
    })
  },
})

const deleteDataAction = createAction({
  name: 'delete_data',
  displayName: 'Delete Data',
  description: 'Delete points from a bucket using the InfluxDB delete endpoint. Requires exact bucket confirmation.',
  requireAuth: true,
  props: {
    org: Property.ShortText({ displayName: 'Org', required: false }),
    orgId: Property.ShortText({ displayName: 'Org ID', required: false }),
    bucket: Property.ShortText({ displayName: 'Bucket', required: true }),
    start: Property.ShortText({ displayName: 'Start Time', description: 'RFC3339 timestamp.', required: true }),
    stop: Property.ShortText({ displayName: 'Stop Time', description: 'RFC3339 timestamp.', required: true }),
    predicate: Property.LongText({ displayName: 'Predicate', description: 'Optional delete predicate, for example _measurement=\"cpu\".', required: false }),
    confirmBucket: Property.ShortText({ displayName: 'Confirm Bucket', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as {
      org?: string
      orgId?: string
      bucket: string
      start: string
      stop: string
      predicate?: string
      confirmBucket: string
      confirmDelete?: boolean
    }
    requireConfirmation(props.confirmDelete, 'Confirm Delete must be checked to delete InfluxDB data.')
    if (props.confirmBucket !== props.bucket) throw new Error('Confirm Bucket must exactly match Bucket.')
    const auth = influxAuth(context.auth)
    return influxRequest(context.auth, '/api/v2/delete', {
      method: 'POST',
      query: {
        ...orgQuery(auth, props.org, props.orgId),
        bucket: props.bucket,
      },
      body: {
        start: props.start,
        stop: props.stop,
        ...(props.predicate ? { predicate: props.predicate } : {}),
      },
    })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a guarded custom call to /api/v2, /health, or /ping.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: {
        options: CUSTOM_API_METHODS.map(method => ({ label: method, value: method })),
      },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'For example /api/v2/buckets.', required: true }),
    query: Property.Json({ displayName: 'Query Parameters', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Mutation', required: false, defaultValue: false }),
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
      requireConfirmation(confirmMutation, 'Confirm Mutation must be checked for non-GET InfluxDB custom calls.')
    }
    return influxRequest(context.auth, path, {
      method: normalizedMethod,
      query: parseJsonObject(query, 'Query Parameters'),
      body: normalizedMethod === 'GET' ? undefined : parseJsonObject(body, 'Body'),
    })
  },
})

export const influxdb = createPiece({
  displayName: 'InfluxDB',
  description: 'Read organizations and buckets, query Flux, write line protocol, and delete data through the InfluxDB v2 API.',
  logoUrl: 'https://weavz.io/integrations/influxdb.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.CustomAuth({
    displayName: 'InfluxDB API Token',
    description: 'InfluxDB v2 API token using Authorization: Token.',
    required: true,
    props: {
      apiToken: PieceAuth.SecretText({ displayName: 'API Token', required: true }),
      baseUrl: Property.ShortText({
        displayName: 'API Base URL',
        description: 'InfluxDB Cloud or public HTTPS InfluxDB v2 origin.',
        required: false,
        defaultValue: INFLUXDB_BASE_URL,
      }),
      defaultOrg: Property.ShortText({ displayName: 'Default Org', required: false }),
      defaultOrgId: Property.ShortText({ displayName: 'Default Org ID', required: false }),
    },
  }),
  actions: [
    healthAction,
    listOrganizationsAction,
    listBucketsAction,
    getBucketAction,
    queryFluxAction,
    writeLineProtocolAction,
    deleteDataAction,
    customApiCallAction,
  ],
  triggers: [],
})
