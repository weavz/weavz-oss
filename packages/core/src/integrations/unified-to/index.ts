import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type JsonObject = Record<string, unknown>

type UnifiedToAuth = {
  apiToken?: string
  baseUrl?: string
}

const defaultBaseUrl = 'https://api.unified.to'
const categories = [
  'accounting',
  'ats',
  'auth',
  'calendar',
  'crm',
  'enrich',
  'hris',
  'lms',
  'messaging',
  'payment',
  'storage',
  'ticketing',
]

const auth = PieceAuth.CustomAuth({
  required: true,
  description: 'Use a Unified.to workspace API token. The default API region is North America.',
  props: {
    apiToken: PieceAuth.SecretText({ displayName: 'Workspace API Token', required: true }),
    baseUrl: Property.ShortText({
      displayName: 'API Base URL',
      description: 'Use https://api-eu.unified.to or https://api-au.unified.to for regional workspaces.',
      required: false,
      defaultValue: defaultBaseUrl,
    }),
  },
  validate: async ({ auth }) => {
    try {
      await unifiedRequest(auth, 'GET', '/unified/integration', { limit: 1 })
      return { valid: true }
    } catch (error) {
      return { valid: false, error: error instanceof Error ? error.message : 'Failed to validate Unified.to credentials.' }
    }
  },
})

function getAuth(value: unknown): Required<UnifiedToAuth> {
  const props = value && typeof value === 'object' && 'props' in value ? (value as { props?: UnifiedToAuth }).props : value as UnifiedToAuth | undefined
  if (!props?.apiToken) throw new Error('Unified.to workspace API token is required.')
  return {
    apiToken: props.apiToken,
    baseUrl: normalizePublicHttpsServiceUrl(props.baseUrl, 'Unified.to API Base URL', defaultBaseUrl),
  }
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

async function unifiedRequest(authValue: unknown, method: string, path: string, query?: JsonObject, body?: JsonObject) {
  if (/^https?:\/\//i.test(path)) throw new Error('Unified.to API path must be relative.')
  const auth = getAuth(authValue)
  const response = await fetch(`${auth.baseUrl}${path.startsWith('/') ? path : `/${path}`}${queryString(query)}`, {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${auth.apiToken}`,
      ...(method === 'GET' || method === 'DELETE' ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(method === 'GET' || method === 'DELETE' ? {} : { body: JSON.stringify(body ?? {}) }),
  })
  const payload = await readResponse(response)
  if (!response.ok) throw new Error(`Unified.to API error (${response.status}): ${JSON.stringify(payload)}`)
  return payload
}

function categoryDropdown() {
  return Property.StaticDropdown({
    displayName: 'Category',
    required: true,
    options: { options: categories.map((value) => ({ label: value, value })) },
  })
}

const listIntegrations = createAction({
  name: 'list_integrations',
  displayName: 'List Integrations',
  description: 'List Unified.to provider integrations available to the workspace.',
  requireAuth: true,
  props: {
    category: Property.ShortText({ displayName: 'Category Filter', required: false }),
    active: Property.Checkbox({ displayName: 'Only Active', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
  },
  async run(context) {
    return unifiedRequest(context.auth, 'GET', '/unified/integration', cleanObject(context.propsValue as JsonObject))
  },
})

const listConnections = createAction({
  name: 'list_connections',
  displayName: 'List Connections',
  description: 'List Unified.to customer connections.',
  requireAuth: true,
  props: {
    integration_type: Property.ShortText({ displayName: 'Integration Type', required: false }),
    category: Property.ShortText({ displayName: 'Category', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    offset: Property.Number({ displayName: 'Offset', required: false }),
  },
  async run(context) {
    return unifiedRequest(context.auth, 'GET', '/unified/connection', cleanObject(context.propsValue as JsonObject))
  },
})

const getConnection = createAction({
  name: 'get_connection',
  displayName: 'Get Connection',
  description: 'Get one Unified.to connection by ID.',
  requireAuth: true,
  props: {
    connectionId: Property.ShortText({ displayName: 'Connection ID', required: true }),
  },
  async run(context) {
    const { connectionId } = context.propsValue as { connectionId: string }
    return unifiedRequest(context.auth, 'GET', `/unified/connection/${encodeURIComponent(connectionId)}`)
  },
})

const createConnection = createAction({
  name: 'create_connection',
  displayName: 'Create Connection',
  description: 'Create a Unified.to connection from a documented connection payload.',
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'Connection Payload', required: true }),
  },
  async run(context) {
    return unifiedRequest(context.auth, 'POST', '/unified/connection', undefined, jsonObject((context.propsValue as { body: unknown }).body, 'Connection Payload'))
  },
})

function connectionMutation(name: string, displayName: string, method: string, description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      connectionId: Property.ShortText({ displayName: 'Connection ID', required: true }),
      body: Property.Json({ displayName: 'Connection Payload', required: method !== 'DELETE' }),
    },
    async run(context) {
      const props = context.propsValue as { connectionId: string; body?: unknown }
      return unifiedRequest(context.auth, method, `/unified/connection/${encodeURIComponent(props.connectionId)}`, undefined, jsonObject(props.body, 'Connection Payload'))
    },
  })
}

const listRecords = createAction({
  name: 'list_records',
  displayName: 'List Records',
  description: 'List records from a Unified.to category/object endpoint such as crm/contact, hris/employee, or ticketing/ticket.',
  requireAuth: true,
  props: {
    category: categoryDropdown(),
    objectPath: Property.ShortText({ displayName: 'Object Path', description: 'Plural or singular object endpoint path, for example contact, company, employee, candidate, or ticket.', required: true }),
    connectionId: Property.ShortText({ displayName: 'Connection ID', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    offset: Property.Number({ displayName: 'Offset', required: false }),
    updated_gte: Property.ShortText({ displayName: 'Updated At Or After', required: false }),
  },
  async run(context) {
    const { category, objectPath, connectionId, ...query } = context.propsValue as { category: string; objectPath: string; connectionId?: string } & JsonObject
    return unifiedRequest(context.auth, 'GET', `/${category}/${objectPath.replace(/^\/+/, '')}`, cleanObject({ connection_id: connectionId, ...query }))
  },
})

const getRecord = createAction({
  name: 'get_record',
  displayName: 'Get Record',
  description: 'Get one record from a Unified.to category/object endpoint.',
  requireAuth: true,
  props: {
    category: categoryDropdown(),
    objectPath: Property.ShortText({ displayName: 'Object Path', required: true }),
    recordId: Property.ShortText({ displayName: 'Record ID', required: true }),
    connectionId: Property.ShortText({ displayName: 'Connection ID', required: false }),
  },
  async run(context) {
    const { category, objectPath, recordId, connectionId } = context.propsValue as { category: string; objectPath: string; recordId: string; connectionId?: string }
    return unifiedRequest(context.auth, 'GET', `/${category}/${objectPath.replace(/^\/+/, '')}/${encodeURIComponent(recordId)}`, cleanObject({ connection_id: connectionId }))
  },
})

function recordMutation(name: string, displayName: string, method: string, description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      category: categoryDropdown(),
      objectPath: Property.ShortText({ displayName: 'Object Path', required: true }),
      recordId: Property.ShortText({ displayName: 'Record ID', required: method === 'PATCH' || method === 'DELETE' }),
      connectionId: Property.ShortText({ displayName: 'Connection ID', required: true }),
      body: Property.Json({ displayName: 'Record Payload', required: method !== 'DELETE' }),
    },
    async run(context) {
      const props = context.propsValue as { category: string; objectPath: string; recordId?: string; connectionId: string; body?: unknown }
      const suffix = props.recordId ? `/${encodeURIComponent(props.recordId)}` : ''
      return unifiedRequest(
        context.auth,
        method,
        `/${props.category}/${props.objectPath.replace(/^\/+/, '')}${suffix}`,
        cleanObject({ connection_id: props.connectionId }),
        jsonObject(props.body, 'Record Payload'),
      )
    },
  })
}

export const unifiedTo = createPiece({
  displayName: 'Unified.to',
  description: 'Manage Unified.to connections and normalized category records.',
  logoUrl: 'https://weavz.io/integrations/unified-to.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS, PieceCategory.PRODUCTIVITY],
  auth,
  actions: [
    listIntegrations,
    listConnections,
    getConnection,
    createConnection,
    connectionMutation('update_connection', 'Update Connection', 'PATCH', 'Update a Unified.to connection.'),
    connectionMutation('delete_connection', 'Delete Connection', 'DELETE', 'Delete a Unified.to connection.'),
    listRecords,
    getRecord,
    recordMutation('create_record', 'Create Record', 'POST', 'Create a record in a Unified.to category endpoint when supported by that object/provider.'),
    recordMutation('update_record', 'Update Record', 'PATCH', 'Update a record in a Unified.to category endpoint when supported.'),
    recordMutation('delete_record', 'Delete Record', 'DELETE', 'Delete a record in a Unified.to category endpoint when supported.'),
  ],
  triggers: [],
})
