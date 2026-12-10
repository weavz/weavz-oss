import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type JsonObject = Record<string, unknown>

type RutterAuth = {
  apiKeyId?: string
  apiKeySecret?: string
  connectionAccessToken?: string
  baseUrl?: string
}

const defaultBaseUrl = 'https://production.rutterapi.com/versioned'

const auth = PieceAuth.CustomAuth({
  required: true,
  description: 'Use Rutter API environment keys for HTTP Basic auth. Add an optional default connection access token for merchant data endpoints.',
  props: {
    apiKeyId: PieceAuth.SecretText({ displayName: 'API Key ID', required: true }),
    apiKeySecret: PieceAuth.SecretText({ displayName: 'API Key Secret', required: true }),
    connectionAccessToken: PieceAuth.SecretText({ displayName: 'Default Connection Access Token', required: false }),
    baseUrl: Property.ShortText({ displayName: 'API Base URL', required: false, defaultValue: defaultBaseUrl }),
  },
  validate: async ({ auth }) => {
    try {
      await rutterRequest(auth, 'GET', '/connections', { status: 'any' })
      return { valid: true }
    } catch (error) {
      return { valid: false, error: error instanceof Error ? error.message : 'Failed to validate Rutter credentials.' }
    }
  },
})

function getAuth(value: unknown): Required<Pick<RutterAuth, 'apiKeyId' | 'apiKeySecret' | 'baseUrl'>> & Pick<RutterAuth, 'connectionAccessToken'> {
  const props = value && typeof value === 'object' && 'props' in value ? (value as { props?: RutterAuth }).props : value as RutterAuth | undefined
  if (!props?.apiKeyId) throw new Error('Rutter API key ID is required.')
  if (!props.apiKeySecret) throw new Error('Rutter API key secret is required.')
  return {
    apiKeyId: props.apiKeyId,
    apiKeySecret: props.apiKeySecret,
    connectionAccessToken: props.connectionAccessToken,
    baseUrl: normalizePublicHttpsServiceUrl(props.baseUrl, 'Rutter API Base URL', defaultBaseUrl),
  }
}

function base64Encode(value: string): string {
  const bytes = new TextEncoder().encode(value)
  let binary = ''
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte)
  })
  return btoa(binary)
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function cleanObject(values: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => hasValue(value)))
}

function jsonObject(value: unknown, label: string): JsonObject {
  if (!hasValue(value)) return {}
  if (typeof value === 'string') {
    const parsed = JSON.parse(value)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as JsonObject
    throw new Error(`${label} must be a JSON object.`)
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  throw new Error(`${label} must be a JSON object.`)
}

function queryString(query?: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) value.forEach((item) => hasValue(item) && params.append(key, String(item)))
    else params.set(key, String(value))
  }
  const text = params.toString()
  return text ? `?${text}` : ''
}

async function readResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

async function rutterRequest(authValue: unknown, method: string, path: string, query?: JsonObject, body?: JsonObject, accessTokenOverride?: string) {
  if (/^https?:\/\//i.test(path)) throw new Error('Rutter API path must be relative.')
  const auth = getAuth(authValue)
  const accessToken = accessTokenOverride || auth.connectionAccessToken
  const response = await fetch(`${auth.baseUrl}${path.startsWith('/') ? path : `/${path}`}${queryString(cleanObject({ access_token: accessToken, ...(query ?? {}) }))}`, {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `Basic ${base64Encode(`${auth.apiKeyId}:${auth.apiKeySecret}`)}`,
      ...(method === 'GET' || method === 'DELETE' ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(method === 'GET' || method === 'DELETE' ? {} : { body: JSON.stringify(body ?? {}) }),
  })
  const payload = await readResponse(response)
  if (!response.ok) throw new Error(`Rutter API error (${response.status}): ${JSON.stringify(payload)}`)
  return payload
}

const listConnections = createAction({
  name: 'list_connections',
  displayName: 'List Connections',
  description: 'List Rutter connections by status.',
  requireAuth: true,
  props: {
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: { options: ['active', 'unhealthy', 'not_ready', 'needs_reauth', 'disabled', 'any'].map((value) => ({ label: value, value })) },
    }),
  },
  async run(context) {
    return rutterRequest(context.auth, 'GET', '/connections', cleanObject(context.propsValue as JsonObject))
  },
})

const getConnection = createAction({
  name: 'get_connection',
  displayName: 'Get Connection',
  description: 'Fetch a Rutter connection by connection access token.',
  requireAuth: true,
  props: {
    accessToken: Property.ShortText({ displayName: 'Connection Access Token', required: false }),
  },
  async run(context) {
    const { accessToken } = context.propsValue as { accessToken?: string }
    return rutterRequest(context.auth, 'GET', '/connections/access_token', undefined, undefined, accessToken)
  },
})

const getConnectionStatus = createAction({
  name: 'get_connection_status',
  displayName: 'Get Connection Status',
  description: 'Fetch sync and health status for a Rutter connection.',
  requireAuth: true,
  props: {
    accessToken: Property.ShortText({ displayName: 'Connection Access Token', required: false }),
  },
  async run(context) {
    const { accessToken } = context.propsValue as { accessToken?: string }
    return rutterRequest(context.auth, 'GET', '/connections/status', undefined, undefined, accessToken)
  },
})

const createConnection = createAction({
  name: 'create_connection',
  displayName: 'Create Connection',
  description: 'Create a Rutter Link connection or a documented credentialed connection payload.',
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'Connection Payload', description: 'Leave empty to create a platform-selection Link URL, or provide a documented platform/sync payload.', required: false }),
  },
  async run(context) {
    return rutterRequest(context.auth, 'POST', '/connections/create', undefined, jsonObject((context.propsValue as { body?: unknown }).body, 'Connection Payload'))
  },
})

function connectionPostAction(name: string, displayName: string, path: string, description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      accessToken: Property.ShortText({ displayName: 'Connection Access Token', required: false }),
      body: Property.Json({ displayName: 'Request Body', required: false }),
    },
    async run(context) {
      const { accessToken, body } = context.propsValue as { accessToken?: string; body?: unknown }
      return rutterRequest(context.auth, 'POST', path, undefined, jsonObject(body, 'Request Body'), accessToken)
    },
  })
}

const updateConnection = createAction({
  name: 'update_connection',
  displayName: 'Update Connection',
  description: 'Update a Rutter connection by Rutter connection ID.',
  requireAuth: true,
  props: {
    connectionId: Property.ShortText({ displayName: 'Connection ID', required: true }),
    body: Property.Json({ displayName: 'Connection Payload', required: true }),
  },
  async run(context) {
    const { connectionId, body } = context.propsValue as { connectionId: string; body: unknown }
    return rutterRequest(context.auth, 'PATCH', `/connections/${encodeURIComponent(connectionId)}`, undefined, jsonObject(body, 'Connection Payload'))
  },
})

const deleteConnection = createAction({
  name: 'delete_connection',
  displayName: 'Delete Connection',
  description: 'Delete a Rutter connection by Rutter connection ID.',
  requireAuth: true,
  props: {
    connectionId: Property.ShortText({ displayName: 'Connection ID', required: true }),
  },
  async run(context) {
    const { connectionId } = context.propsValue as { connectionId: string }
    return rutterRequest(context.auth, 'DELETE', `/connections/${encodeURIComponent(connectionId)}`)
  },
})

const listRecords = createAction({
  name: 'list_records',
  displayName: 'List Business Records',
  description: 'List Rutter commerce/accounting records such as orders, products, customers, invoices, or bills.',
  requireAuth: true,
  props: {
    resourcePath: Property.ShortText({ displayName: 'Resource Path', description: 'Endpoint path under /versioned, for example orders, products, customers, accounting/invoices, or accounting/bills.', required: true }),
    accessToken: Property.ShortText({ displayName: 'Connection Access Token', required: false }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    updated_at_min: Property.ShortText({ displayName: 'Updated At Min', required: false }),
  },
  async run(context) {
    const { resourcePath, accessToken, ...query } = context.propsValue as { resourcePath: string; accessToken?: string } & JsonObject
    return rutterRequest(context.auth, 'GET', `/${resourcePath.replace(/^\/+/, '')}`, cleanObject(query), undefined, accessToken)
  },
})

const getRecord = createAction({
  name: 'get_record',
  displayName: 'Get Business Record',
  description: 'Get one Rutter commerce/accounting record by ID.',
  requireAuth: true,
  props: {
    resourcePath: Property.ShortText({ displayName: 'Resource Path', required: true }),
    recordId: Property.ShortText({ displayName: 'Record ID', required: true }),
    accessToken: Property.ShortText({ displayName: 'Connection Access Token', required: false }),
  },
  async run(context) {
    const { resourcePath, recordId, accessToken } = context.propsValue as { resourcePath: string; recordId: string; accessToken?: string }
    return rutterRequest(context.auth, 'GET', `/${resourcePath.replace(/^\/+/, '')}/${encodeURIComponent(recordId)}`, undefined, undefined, accessToken)
  },
})

export const rutter = createPiece({
  displayName: 'Rutter',
  description: 'Manage Rutter connections and read commerce, accounting, ads, and banking records.',
  logoUrl: 'https://weavz.io/integrations/rutter.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS, PieceCategory.COMMERCE],
  auth,
  actions: [
    listConnections,
    getConnection,
    getConnectionStatus,
    createConnection,
    updateConnection,
    deleteConnection,
    connectionPostAction('trigger_incremental_sync', 'Trigger Incremental Sync', '/connections/incremental_sync', 'Trigger an incremental sync for a Rutter connection.'),
    connectionPostAction('invalidate_access_token', 'Invalidate Access Token', '/connections/access_token/invalidate', 'Rotate and invalidate a Rutter connection access token.'),
    connectionPostAction('trigger_data_recovery_backfill', 'Trigger Data Recovery Backfill', '/connections/backfill', 'Trigger a Rutter data recovery backfill for a connection.'),
    listRecords,
    getRecord,
  ],
  triggers: [],
})
