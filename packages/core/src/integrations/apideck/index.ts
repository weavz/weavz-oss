import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type JsonObject = Record<string, unknown>

type ApideckAuth = {
  apiKey?: string
  appId?: string
  consumerId?: string
  serviceId?: string
  baseUrl?: string
}

const defaultBaseUrl = 'https://unify.apideck.com'
const unifiedApis = ['accounting', 'ats', 'crm', 'customer-support', 'ecommerce', 'file-storage', 'hris', 'lead', 'pos', 'sms']

const auth = PieceAuth.CustomAuth({
  required: true,
  description: 'Use an Apideck API key, App ID, and consumer ID. OAuth app credentials stay configured in Apideck/Weavz platform setup, not action props.',
  props: {
    apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
    appId: Property.ShortText({ displayName: 'App ID', required: true }),
    consumerId: Property.ShortText({ displayName: 'Consumer ID', required: true }),
    serviceId: Property.ShortText({ displayName: 'Default Service ID', description: 'Optional connector service id such as quickbooks or pipedrive.', required: false }),
    baseUrl: Property.ShortText({ displayName: 'API Base URL', required: false, defaultValue: defaultBaseUrl }),
  },
  validate: async ({ auth }) => {
    try {
      await apideckRequest(auth, 'GET', '/vault/connections')
      return { valid: true }
    } catch (error) {
      return { valid: false, error: error instanceof Error ? error.message : 'Failed to validate Apideck credentials.' }
    }
  },
})

function getAuth(value: unknown): Required<Pick<ApideckAuth, 'apiKey' | 'appId' | 'consumerId' | 'baseUrl'>> & Pick<ApideckAuth, 'serviceId'> {
  const props = value && typeof value === 'object' && 'props' in value ? (value as { props?: ApideckAuth }).props : value as ApideckAuth | undefined
  if (!props?.apiKey) throw new Error('Apideck API key is required.')
  if (!props.appId) throw new Error('Apideck App ID is required.')
  if (!props.consumerId) throw new Error('Apideck consumer ID is required.')
  return {
    apiKey: props.apiKey,
    appId: props.appId,
    consumerId: props.consumerId,
    serviceId: props.serviceId,
    baseUrl: normalizePublicHttpsServiceUrl(props.baseUrl, 'Apideck API Base URL', defaultBaseUrl),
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

async function apideckRequest(authValue: unknown, method: string, path: string, query?: JsonObject, body?: JsonObject, serviceIdOverride?: string) {
  if (/^https?:\/\//i.test(path)) throw new Error('Apideck API path must be relative.')
  const auth = getAuth(authValue)
  const serviceId = serviceIdOverride || auth.serviceId
  const response = await fetch(`${auth.baseUrl}${path.startsWith('/') ? path : `/${path}`}${queryString(query)}`, {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${auth.apiKey}`,
      'x-apideck-app-id': auth.appId,
      'x-apideck-consumer-id': auth.consumerId,
      ...(serviceId ? { 'x-apideck-service-id': serviceId } : {}),
      ...(method === 'GET' || method === 'DELETE' ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(method === 'GET' || method === 'DELETE' ? {} : { body: JSON.stringify(body ?? {}) }),
  })
  const payload = await readResponse(response)
  if (!response.ok) throw new Error(`Apideck API error (${response.status}): ${JSON.stringify(payload)}`)
  return payload
}

function apiDropdown() {
  return Property.StaticDropdown({
    displayName: 'Unified API',
    required: true,
    options: { options: unifiedApis.map((value) => ({ label: value, value })) },
  })
}

const createVaultSession = createAction({
  name: 'create_vault_session',
  displayName: 'Create Vault Session',
  description: 'Create an Apideck Vault session URL for the configured consumer.',
  requireAuth: true,
  props: {
    returnUrl: Property.ShortText({ displayName: 'Return URL', description: 'Optional URL Apideck Vault sends the user back to after the session.', required: false }),
    consumer_metadata: Property.Json({ displayName: 'Consumer Metadata', required: false }),
    theme: Property.Json({ displayName: 'Vault Theme', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { returnUrl?: string; consumer_metadata?: unknown; theme?: unknown }
    return apideckRequest(context.auth, 'POST', '/vault/sessions', undefined, cleanObject({
      redirect_uri: props.returnUrl,
      consumer_metadata: jsonObject(props.consumer_metadata, 'Consumer Metadata'),
      theme: jsonObject(props.theme, 'Vault Theme'),
    }))
  },
})

const listConnections = createAction({
  name: 'list_connections',
  displayName: 'List Vault Connections',
  description: 'List Apideck Vault connections for the configured consumer.',
  requireAuth: true,
  props: {
    api: Property.ShortText({ displayName: 'Unified API Filter', required: false }),
    configured: Property.Checkbox({ displayName: 'Only Configured', required: false }),
  },
  async run(context) {
    return apideckRequest(context.auth, 'GET', '/vault/connections', cleanObject(context.propsValue as JsonObject))
  },
})

const getConnection = createAction({
  name: 'get_connection',
  displayName: 'Get Vault Connection',
  description: 'Get one Apideck Vault connection by service ID.',
  requireAuth: true,
  props: {
    serviceId: Property.ShortText({ displayName: 'Service ID', required: true }),
  },
  async run(context) {
    const { serviceId } = context.propsValue as { serviceId: string }
    return apideckRequest(context.auth, 'GET', `/vault/connections/${encodeURIComponent(serviceId)}`)
  },
})

const listRecords = createAction({
  name: 'list_records',
  displayName: 'List Unified API Records',
  description: 'List records from an Apideck Unified API resource such as accounting/customers or crm/contacts.',
  requireAuth: true,
  props: {
    api: apiDropdown(),
    resourcePath: Property.ShortText({ displayName: 'Resource Path', description: 'Resource path under the Unified API, for example customers, invoices, contacts, companies, or tickets.', required: true }),
    serviceId: Property.ShortText({ displayName: 'Service ID Override', required: false }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    raw: Property.Checkbox({ displayName: 'Include Raw Response', required: false }),
  },
  async run(context) {
    const { api, resourcePath, serviceId, raw, ...query } = context.propsValue as { api: string; resourcePath: string; serviceId?: string; raw?: boolean } & JsonObject
    return apideckRequest(context.auth, 'GET', `/${api}/${resourcePath.replace(/^\/+/, '')}`, cleanObject({ ...query, raw }), undefined, serviceId)
  },
})

const getRecord = createAction({
  name: 'get_record',
  displayName: 'Get Unified API Record',
  description: 'Get one Apideck Unified API record by ID.',
  requireAuth: true,
  props: {
    api: apiDropdown(),
    resourcePath: Property.ShortText({ displayName: 'Resource Path', required: true }),
    recordId: Property.ShortText({ displayName: 'Record ID', required: true }),
    serviceId: Property.ShortText({ displayName: 'Service ID Override', required: false }),
    raw: Property.Checkbox({ displayName: 'Include Raw Response', required: false }),
  },
  async run(context) {
    const { api, resourcePath, recordId, serviceId, raw } = context.propsValue as { api: string; resourcePath: string; recordId: string; serviceId?: string; raw?: boolean }
    return apideckRequest(context.auth, 'GET', `/${api}/${resourcePath.replace(/^\/+/, '')}/${encodeURIComponent(recordId)}`, cleanObject({ raw }), undefined, serviceId)
  },
})

function recordMutation(name: string, displayName: string, method: string, description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      api: apiDropdown(),
      resourcePath: Property.ShortText({ displayName: 'Resource Path', required: true }),
      recordId: Property.ShortText({ displayName: 'Record ID', required: method === 'PATCH' || method === 'DELETE' }),
      serviceId: Property.ShortText({ displayName: 'Service ID Override', required: false }),
      body: Property.Json({ displayName: 'Request Body', required: method !== 'DELETE' }),
    },
    async run(context) {
      const props = context.propsValue as { api: string; resourcePath: string; recordId?: string; serviceId?: string; body?: unknown }
      const suffix = props.recordId ? `/${encodeURIComponent(props.recordId)}` : ''
      return apideckRequest(context.auth, method, `/${props.api}/${props.resourcePath.replace(/^\/+/, '')}${suffix}`, undefined, jsonObject(props.body, 'Request Body'), props.serviceId)
    },
  })
}

export const apideck = createPiece({
  displayName: 'Apideck',
  description: 'Manage Apideck Vault sessions and Unified API records for a configured consumer.',
  logoUrl: 'https://weavz.io/integrations/apideck.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS, PieceCategory.PRODUCTIVITY],
  auth,
  actions: [
    createVaultSession,
    listConnections,
    getConnection,
    listRecords,
    getRecord,
    recordMutation('create_record', 'Create Unified API Record', 'POST', 'Create a record in an Apideck Unified API resource when supported.'),
    recordMutation('update_record', 'Update Unified API Record', 'PATCH', 'Update a record in an Apideck Unified API resource when supported.'),
    recordMutation('delete_record', 'Delete Unified API Record', 'DELETE', 'Delete a record in an Apideck Unified API resource when supported.'),
  ],
  triggers: [],
})
