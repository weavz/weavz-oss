import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type JsonObject = Record<string, unknown>

type CodatAuth = {
  apiKey?: string
  authorizationHeader?: string
  baseUrl?: string
}

const defaultBaseUrl = 'https://api.codat.io'

const auth = PieceAuth.CustomAuth({
  required: true,
  description: 'Use a Codat API key or the pre-encoded Authorization header from the Codat Portal.',
  props: {
    apiKey: PieceAuth.SecretText({ displayName: 'API Key', description: 'Raw Codat API key. Leave empty if using Authorization Header.', required: false }),
    authorizationHeader: PieceAuth.SecretText({ displayName: 'Authorization Header', description: 'Optional pre-encoded Basic authorization header copied from Codat.', required: false }),
    baseUrl: Property.ShortText({ displayName: 'API Base URL', required: false, defaultValue: defaultBaseUrl }),
  },
  validate: async ({ auth }) => {
    try {
      await codatRequest(auth, 'GET', '/companies', { pageSize: 1 })
      return { valid: true }
    } catch (error) {
      return { valid: false, error: error instanceof Error ? error.message : 'Failed to validate Codat credentials.' }
    }
  },
})

function getAuth(value: unknown): Required<Pick<CodatAuth, 'baseUrl'>> & Pick<CodatAuth, 'apiKey' | 'authorizationHeader'> {
  const props = value && typeof value === 'object' && 'props' in value ? (value as { props?: CodatAuth }).props : value as CodatAuth | undefined
  if (!props?.apiKey && !props?.authorizationHeader) throw new Error('Codat API key or Authorization header is required.')
  return {
    apiKey: props.apiKey,
    authorizationHeader: props.authorizationHeader,
    baseUrl: normalizePublicHttpsServiceUrl(props.baseUrl, 'Codat API Base URL', defaultBaseUrl),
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

function authHeader(auth: ReturnType<typeof getAuth>): string {
  if (auth.authorizationHeader) return auth.authorizationHeader.startsWith('Basic ') ? auth.authorizationHeader : `Basic ${auth.authorizationHeader}`
  return `Basic ${base64Encode(auth.apiKey ?? '')}`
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

async function codatRequest(authValue: unknown, method: string, path: string, query?: JsonObject, body?: JsonObject) {
  if (/^https?:\/\//i.test(path)) throw new Error('Codat API path must be relative.')
  const auth = getAuth(authValue)
  const response = await fetch(`${auth.baseUrl}${path.startsWith('/') ? path : `/${path}`}${queryString(query)}`, {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: authHeader(auth),
      ...(method === 'GET' || method === 'DELETE' ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(method === 'GET' || method === 'DELETE' ? {} : { body: JSON.stringify(body ?? {}) }),
  })
  const payload = await readResponse(response)
  if (!response.ok) throw new Error(`Codat API error (${response.status}): ${JSON.stringify(payload)}`)
  return payload
}

const listCompanies = createAction({
  name: 'list_companies',
  displayName: 'List Companies',
  description: 'List Codat companies.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 100 }),
    query: Property.ShortText({ displayName: 'Query', required: false }),
  },
  async run(context) {
    return codatRequest(context.auth, 'GET', '/companies', cleanObject(context.propsValue as JsonObject))
  },
})

const createCompany = createAction({
  name: 'create_company',
  displayName: 'Create Company',
  description: 'Create a Codat company for a customer business.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    tags: Property.Json({ displayName: 'Tags', required: false }),
  },
  async run(context) {
    const { name, description, tags } = context.propsValue as { name: string; description?: string; tags?: unknown }
    return codatRequest(context.auth, 'POST', '/companies', undefined, cleanObject({ name, description, tags: jsonObject(tags, 'Tags') }))
  },
})

function companyAction(name: string, displayName: string, method: string, description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      companyId: Property.ShortText({ displayName: 'Company ID', required: true }),
      body: Property.Json({ displayName: 'Company Payload', required: method !== 'GET' && method !== 'DELETE' }),
    },
    async run(context) {
      const { companyId, body } = context.propsValue as { companyId: string; body?: unknown }
      return codatRequest(context.auth, method, `/companies/${encodeURIComponent(companyId)}`, undefined, jsonObject(body, 'Company Payload'))
    },
  })
}

const listConnections = createAction({
  name: 'list_connections',
  displayName: 'List Connections',
  description: 'List data connections for a Codat company.',
  requireAuth: true,
  props: {
    companyId: Property.ShortText({ displayName: 'Company ID', required: true }),
  },
  async run(context) {
    const { companyId } = context.propsValue as { companyId: string }
    return codatRequest(context.auth, 'GET', `/companies/${encodeURIComponent(companyId)}/connections`)
  },
})

const unlinkConnection = createAction({
  name: 'unlink_connection',
  displayName: 'Unlink Connection',
  description: 'Disconnect a Codat data connection from its source platform.',
  requireAuth: true,
  props: {
    companyId: Property.ShortText({ displayName: 'Company ID', required: true }),
    connectionId: Property.ShortText({ displayName: 'Connection ID', required: true }),
    confirmUnlink: Property.Checkbox({ displayName: 'Confirm Unlink', required: true, defaultValue: false }),
  },
  async run(context) {
    const { companyId, connectionId, confirmUnlink } = context.propsValue as { companyId: string; connectionId: string; confirmUnlink?: boolean }
    if (confirmUnlink !== true) throw new Error('Set confirmUnlink to true to unlink this Codat connection.')
    return codatRequest(context.auth, 'DELETE', `/companies/${encodeURIComponent(companyId)}/connections/${encodeURIComponent(connectionId)}`)
  },
})

const queueDataSync = createAction({
  name: 'queue_data_sync',
  displayName: 'Queue Data Sync',
  description: 'Queue a Codat data sync for a company connection.',
  requireAuth: true,
  props: {
    companyId: Property.ShortText({ displayName: 'Company ID', required: true }),
    connectionId: Property.ShortText({ displayName: 'Connection ID', required: true }),
  },
  async run(context) {
    const { companyId, connectionId } = context.propsValue as { companyId: string; connectionId: string }
    return codatRequest(context.auth, 'POST', `/companies/${encodeURIComponent(companyId)}/connections/${encodeURIComponent(connectionId)}/data/queue`)
  },
})

const listDataRecords = createAction({
  name: 'list_data_records',
  displayName: 'List Data Records',
  description: 'List Codat standardized company data such as invoices, customers, suppliers, accounts, or bills.',
  requireAuth: true,
  props: {
    companyId: Property.ShortText({ displayName: 'Company ID', required: true }),
    dataType: Property.ShortText({ displayName: 'Data Type', description: 'Plural data endpoint, for example invoices, customers, suppliers, accounts, or bills.', required: true }),
    page: Property.Number({ displayName: 'Page', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 100 }),
    query: Property.ShortText({ displayName: 'Query', required: false }),
  },
  async run(context) {
    const { companyId, dataType, ...query } = context.propsValue as { companyId: string; dataType: string } & JsonObject
    return codatRequest(context.auth, 'GET', `/companies/${encodeURIComponent(companyId)}/data/${dataType.replace(/^\/+/, '')}`, cleanObject(query))
  },
})

const getDataRecord = createAction({
  name: 'get_data_record',
  displayName: 'Get Data Record',
  description: 'Get a single Codat standardized company data record by ID.',
  requireAuth: true,
  props: {
    companyId: Property.ShortText({ displayName: 'Company ID', required: true }),
    dataType: Property.ShortText({ displayName: 'Data Type', required: true }),
    recordId: Property.ShortText({ displayName: 'Record ID', required: true }),
  },
  async run(context) {
    const { companyId, dataType, recordId } = context.propsValue as { companyId: string; dataType: string; recordId: string }
    return codatRequest(context.auth, 'GET', `/companies/${encodeURIComponent(companyId)}/data/${dataType.replace(/^\/+/, '')}/${encodeURIComponent(recordId)}`)
  },
})

export const codat = createPiece({
  displayName: 'Codat',
  description: 'Manage Codat companies, data connections, syncs, and standardized accounting/commerce records.',
  logoUrl: 'https://weavz.io/integrations/codat.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS, PieceCategory.PRODUCTIVITY],
  auth,
  actions: [
    listCompanies,
    createCompany,
    companyAction('get_company', 'Get Company', 'GET', 'Get a Codat company by ID.'),
    companyAction('update_company', 'Update Company', 'PUT', 'Update a Codat company.'),
    companyAction('delete_company', 'Delete Company', 'DELETE', 'Delete a Codat company.'),
    listConnections,
    unlinkConnection,
    queueDataSync,
    listDataRecords,
    getDataRecord,
  ],
  triggers: [],
})
