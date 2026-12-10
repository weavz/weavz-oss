import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
type JsonObject = Record<string, unknown>
type WherefourAuth = {
  username: string
  password: string
}

const BASE_URL = 'https://wherefour-api-docs.herokuapp.com/api'

const RESOURCE_OPTIONS = [
  { label: 'Inventory', value: 'inventory' },
  { label: 'Orders', value: 'orders' },
  { label: 'Shipments', value: 'shipments' },
  { label: 'Purchases', value: 'purchases' },
  { label: 'Customers', value: 'customers' },
  { label: 'Vendors', value: 'vendors' },
  { label: 'Invoices', value: 'invoices' },
  { label: 'Quotes', value: 'quotes' },
  { label: 'Credits', value: 'credits' },
  { label: 'Formulas', value: 'formulas' },
  { label: 'Categories', value: 'categories' },
  { label: 'Facilities', value: 'facilities' },
  { label: 'Locations', value: 'locations' },
]

function queryString(query?: JsonObject) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value))
  }
  const serialized = params.toString()
  return serialized ? `?${serialized}` : ''
}

async function readResponse(response: Response) {
  const text = await response.text()
  if (!text) return { success: response.ok, status: response.status }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

async function wherefourRequest(auth: WherefourAuth, path: string, method: HttpMethod = 'GET', body?: JsonObject, query?: JsonObject) {
  const response = await fetch(`${BASE_URL}${path}${queryString(query)}`, {
    method,
    headers: {
      Authorization: `Basic ${btoa(`${auth.username}:${auth.password}`)}`,
      Accept: 'application/json',
      ...(body !== undefined && method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await readResponse(response)
  if (!response.ok) throw new Error(`Wherefour API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

function resourcePath(resource: string, id?: string) {
  return id ? `/${resource}/${encodeURIComponent(id)}` : `/${resource}`
}

function itemsFrom(data: unknown): unknown[] {
  if (Array.isArray(data)) return data
  if (data && typeof data === 'object') {
    const record = data as Record<string, unknown>
    for (const key of ['data', 'items', 'records', 'results']) {
      if (Array.isArray(record[key])) return record[key] as unknown[]
    }
  }
  return []
}

const listRecordsAction = createAction({
  name: 'list_records',
  displayName: 'List Records',
  description: 'List Wherefour ERP records such as inventory, orders, shipments, purchases, customers, invoices, credits, and formulas.',
  requireAuth: true,
  props: {
    resource: Property.StaticDropdown({ displayName: 'Resource', required: true, options: { options: RESOURCE_OPTIONS } }),
    query: Property.Json({ displayName: 'Query Parameters', required: false }),
  },
  async run(context) {
    const auth = context.auth as unknown as WherefourAuth
    const { resource, query } = context.propsValue as unknown as { resource: string; query?: JsonObject }
    return wherefourRequest(auth, resourcePath(resource), 'GET', undefined, query)
  },
})

const getRecordAction = createAction({
  name: 'get_record',
  displayName: 'Get Record',
  description: 'Get a Wherefour record by ID.',
  requireAuth: true,
  props: {
    resource: Property.StaticDropdown({ displayName: 'Resource', required: true, options: { options: RESOURCE_OPTIONS } }),
    recordId: Property.ShortText({ displayName: 'Record ID', required: true }),
  },
  async run(context) {
    const auth = context.auth as unknown as WherefourAuth
    const { resource, recordId } = context.propsValue as unknown as { resource: string; recordId: string }
    return wherefourRequest(auth, resourcePath(resource, recordId))
  },
})

const writeRecordAction = (name: string, displayName: string, method: 'POST' | 'PUT' | 'PATCH') => createAction({
  name,
  displayName,
  description: `${displayName} in Wherefour.`,
  requireAuth: true,
  props: {
    resource: Property.StaticDropdown({ displayName: 'Resource', required: true, options: { options: RESOURCE_OPTIONS } }),
    recordId: Property.ShortText({ displayName: 'Record ID', description: 'Required for update actions.', required: method !== 'POST' }),
    body: Property.Json({ displayName: 'Request Body', required: true }),
  },
  async run(context) {
    const auth = context.auth as unknown as WherefourAuth
    const { resource, recordId, body } = context.propsValue as unknown as { resource: string; recordId?: string; body: JsonObject }
    return wherefourRequest(auth, resourcePath(resource, recordId), method, body)
  },
})

const addStockLotAction = createAction({
  name: 'add_stock_lot',
  displayName: 'Add Stock Lot',
  description: 'Create a Wherefour inventory stock lot.',
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'Stock Lot Body', required: true }),
  },
  async run(context) {
    const auth = context.auth as unknown as WherefourAuth
    const { body } = context.propsValue as unknown as { body: JsonObject }
    return wherefourRequest(auth, '/stock_lots', 'POST', body)
  },
})

const autoPickAndShipAction = createAction({
  name: 'auto_pick_and_ship_order',
  displayName: 'Auto Pick and Ship Order',
  description: 'Run Wherefour auto pick-and-ship for an order, letting Wherefour select available lot-coded inventory.',
  requireAuth: true,
  props: {
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
    body: Property.Json({ displayName: 'Pick and Ship Options', required: false }),
  },
  async run(context) {
    const auth = context.auth as unknown as WherefourAuth
    const { orderId, body } = context.propsValue as unknown as { orderId: string; body?: JsonObject }
    return wherefourRequest(auth, `/orders/${encodeURIComponent(orderId)}/auto_pick_and_ship`, 'POST', body ?? {})
  },
})

const newOrUpdatedRecordsTrigger = createTrigger({
  name: 'new_or_updated_records',
  displayName: 'New or Updated Records',
  description: 'Poll Wherefour for new or updated records in a selected resource.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    resource: Property.StaticDropdown({ displayName: 'Resource', required: true, options: { options: RESOURCE_OPTIONS } }),
    query: Property.Json({ displayName: 'Query Parameters', required: false }),
  },
  sampleData: { id: 'record-id', updated_at: '2026-06-22T00:00:00Z' },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const auth = context.auth as unknown as WherefourAuth
    const props = context.propsValue as unknown as { resource: string; query?: JsonObject }
    const lastPoll = ((await context.store.get('lastPoll')) as string | undefined) ?? new Date(0).toISOString()
    const now = new Date().toISOString()
    const data = await wherefourRequest(auth, resourcePath(props.resource), 'GET', undefined, props.query)
    await context.store.put('lastPoll', now)
    return itemsFrom(data).filter((item) => {
      if (!item || typeof item !== 'object') return false
      const record = item as Record<string, unknown>
      const stamp = String(record.updated_at ?? record.updatedAt ?? record.modified_at ?? record.created_at ?? '')
      return stamp ? new Date(stamp) > new Date(lastPoll) : false
    })
  },
})

export const wherefour = createPiece({
  displayName: 'Wherefour',
  description: 'Food manufacturing ERP workflows for inventory, stock lots, orders, shipments, purchases, customers, invoices, credits, and formulas.',
  auth: PieceAuth.BasicAuth({
    displayName: 'Wherefour API Credentials',
    description: 'Wherefour API username and password.',
    required: true,
    username: { displayName: 'Username' },
    password: { displayName: 'Password' },
  }),
  minimumSupportedRelease: '0.0.1',
  logoUrl: 'https://weavz.io/integrations/wherefour.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  actions: [
    listRecordsAction,
    getRecordAction,
    writeRecordAction('create_record', 'Create Record', 'POST'),
    writeRecordAction('update_record', 'Update Record', 'PUT'),
    writeRecordAction('patch_record', 'Patch Record', 'PATCH'),
    addStockLotAction,
    autoPickAndShipAction,
  ],
  triggers: [newOrUpdatedRecordsTrigger],
})
