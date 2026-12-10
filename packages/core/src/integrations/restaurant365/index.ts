import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>
type Restaurant365Auth = {
  subdomain?: string
  username?: string
  password?: string
}

const ODATA_ENTITIES = [
  { label: 'AP Invoices', value: 'APInvoices' },
  { label: 'Vendors', value: 'Vendors' },
  { label: 'Items', value: 'Items' },
  { label: 'Locations', value: 'Locations' },
  { label: 'GL Accounts', value: 'GLAccounts' },
  { label: 'Purchase Orders', value: 'PurchaseOrders' },
  { label: 'Sales Entries', value: 'SalesEntries' },
  { label: 'Users', value: 'Users' },
]

function requireAuth(auth: unknown): Required<Restaurant365Auth> {
  const props = customAuthProps<Restaurant365Auth>(auth, 'Restaurant365 API credentials')
  const subdomain = props.subdomain?.trim().replace(/^https?:\/\//, '').replace(/\.restaurant365\.com\/?$/, '')
  const username = props.username?.trim()
  const password = props.password
  if (!subdomain || !/^[a-z0-9-]+$/i.test(subdomain)) throw new Error('Restaurant365 subdomain is required.')
  if (!username || !password) throw new Error('Restaurant365 username and password are required.')
  return { subdomain, username, password }
}

function baseUrl(auth: Required<Restaurant365Auth>) {
  return `https://${auth.subdomain}.restaurant365.com`
}

async function readBody(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: response.ok, status: response.status }
  try {
    return JSON.parse(text) as unknown
  } catch {
    return text
  }
}

async function getBearerToken(authValue: unknown): Promise<string> {
  const auth = requireAuth(authValue)
  const response = await fetch(`${baseUrl(auth)}/APIv1/Authenticate/JWT?format=json`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ UserName: auth.username, Password: auth.password }),
  })
  const data = await readBody(response) as JsonObject
  if (!response.ok) throw new Error(`Restaurant365 authentication error (${response.status}): ${JSON.stringify(data)}`)
  const token = typeof data.BearerToken === 'string' ? data.BearerToken : undefined
  if (!token) throw new Error('Restaurant365 authentication did not return a BearerToken.')
  return token
}

async function r365Request(authValue: unknown, path: string, method = 'GET', body?: unknown, query?: JsonObject) {
  const auth = requireAuth(authValue)
  const token = await getBearerToken(auth)
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value))
  }
  const response = await fetch(`${baseUrl(auth)}${path}${params.toString() ? `?${params}` : ''}`, {
    method,
    headers: {
      Authorization: token,
      Accept: 'application/json',
      ...(body !== undefined && method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await readBody(response)
  if (!response.ok) throw new Error(`Restaurant365 API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  return data
}

const createApInvoices = createAction({
  name: 'create_ap_invoices',
  displayName: 'Create AP Invoices',
  description: 'Create AP invoices in Restaurant365 using the documented APIv1 APInvoices endpoint.',
  requireAuth: true,
  props: {
    batchId: Property.ShortText({ displayName: 'Batch ID', required: true }),
    userId: Property.ShortText({ displayName: 'User ID', required: true }),
    apInvoices: Property.Json({ displayName: 'AP Invoices', description: 'Array of AP invoice objects.', required: true }),
  },
  async run(context) {
    const { batchId, userId, apInvoices } = context.propsValue as { batchId: string; userId: string; apInvoices: unknown }
    return r365Request(context.auth, '/APIv1/APInvoices', 'POST', { BatchId: batchId, userId, apInvoices })
  },
})

const createOrUpdateUsers = createAction({
  name: 'create_or_update_users',
  displayName: 'Create or Update Users',
  description: 'Create or update Restaurant365 API managed users with usernames, emails, default locations, and role IDs.',
  requireAuth: true,
  props: {
    users: Property.Json({ displayName: 'Users', description: 'Array of Restaurant365 managed user objects.', required: true }),
  },
  async run(context) {
    const { users } = context.propsValue as { users: unknown }
    return r365Request(context.auth, '/APIv1/Users', 'POST', { users })
  },
})

const listODataRecords = createAction({
  name: 'list_odata_records',
  displayName: 'List OData Records',
  description: 'Read Restaurant365 OData connector records for reporting and back-office analysis.',
  requireAuth: true,
  props: {
    entity: Property.StaticDropdown({ displayName: 'Entity', required: true, options: { options: ODATA_ENTITIES } }),
    top: Property.Number({ displayName: 'Top', required: false, defaultValue: 100 }),
    skip: Property.Number({ displayName: 'Skip', required: false }),
    filter: Property.ShortText({ displayName: 'OData Filter', required: false }),
  },
  async run(context) {
    const { entity, top, skip, filter } = context.propsValue as { entity: string; top?: number; skip?: number; filter?: string }
    return r365Request(context.auth, `/odata/${encodeURIComponent(entity)}`, 'GET', undefined, { $top: top, $skip: skip, $filter: filter })
  },
})

const createOrUpdateRecord = createAction({
  name: 'create_or_update_record',
  displayName: 'Create or Update Record',
  description: 'Push a documented Restaurant365 APIv1 record such as an AP invoice, managed user, or vendor-supported payload.',
  requireAuth: true,
  props: {
    endpoint: Property.ShortText({ displayName: 'APIv1 Endpoint', description: 'Path under /APIv1, for example APInvoices or Users.', required: true }),
    body: Property.Json({ displayName: 'Request Body', required: true }),
  },
  async run(context) {
    const { endpoint, body } = context.propsValue as { endpoint: string; body: JsonObject }
    const safeEndpoint = endpoint.trim().replace(/^\/+/, '')
    if (!safeEndpoint || safeEndpoint.includes('..')) throw new Error('Endpoint must be a relative APIv1 path.')
    return r365Request(context.auth, `/APIv1/${safeEndpoint}`, 'POST', body)
  },
})

const newOrUpdatedODataRecords = createTrigger({
  name: 'new_or_updated_odata_records',
  displayName: 'New or Updated OData Records',
  description: 'Poll a Restaurant365 OData entity after an initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    entity: Property.StaticDropdown({ displayName: 'Entity', required: true, options: { options: ODATA_ENTITIES } }),
    timestampField: Property.ShortText({ displayName: 'Timestamp Field', required: false, defaultValue: 'ModifiedOn' }),
  },
  sampleData: { Id: 'record-id', ModifiedOn: '2026-06-22T00:00:00Z' },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const { entity, timestampField } = context.propsValue as { entity: string; timestampField?: string }
    const lastPoll = ((await context.store.get('lastPoll')) as string | undefined) ?? new Date(0).toISOString()
    const now = new Date().toISOString()
    const data = await r365Request(context.auth, `/odata/${encodeURIComponent(entity)}`, 'GET', undefined, {
      $filter: `${timestampField || 'ModifiedOn'} gt ${lastPoll}`,
      $top: 100,
    }) as JsonObject
    await context.store.put('lastPoll', now)
    const records = Array.isArray(data.value) ? data.value : Array.isArray(data) ? data : []
    return records
  },
})

export const restaurant365 = createPiece({
  displayName: 'Restaurant365',
  description: 'Restaurant365 back-office APIs for AP invoices, managed users, OData reporting, vendors, items, locations, and accounting data.',
  auth: PieceAuth.CustomAuth({
    displayName: 'Restaurant365 API Login',
    description: 'Restaurant365 API login credentials issued through R365 API Connector setup.',
    required: true,
    props: {
      subdomain: Property.ShortText({ displayName: 'Restaurant365 Subdomain', description: 'The value before .restaurant365.com.', required: true }),
      username: Property.ShortText({ displayName: 'API Username', required: true }),
      password: PieceAuth.SecretText({ displayName: 'API Password', required: true }),
    },
  }),
  minimumSupportedRelease: '0.0.1',
  logoUrl: 'https://weavz.io/integrations/restaurant365.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE, PieceCategory.ACCOUNTING],
  actions: [createApInvoices, createOrUpdateUsers, listODataRecords, createOrUpdateRecord],
  triggers: [newOrUpdatedODataRecords],
})
