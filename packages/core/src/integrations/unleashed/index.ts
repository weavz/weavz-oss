import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type UnleashedAuth = {
  apiId?: string
  privateKey?: string
  clientType?: string
}

const BASE_URL = 'https://api.unleashedsoftware.com'
const MAX_PAGE_SIZE = 200

// Official Unleashed docs checked 2026-06-22:
// https://apidocs.unleashedsoftware.com/AuthenticationHelp
// https://apidocs.unleashedsoftware.com/Webhooks

const unleashedAuth = PieceAuth.CustomAuth({
  displayName: 'Unleashed API Credentials',
  required: true,
  props: {
    apiId: Property.ShortText({
      displayName: 'API ID',
      required: true,
    }),
    privateKey: PieceAuth.SecretText({
      displayName: 'API Private Key',
      required: true,
    }),
    clientType: Property.ShortText({
      displayName: 'Client Type',
      description: 'Unleashed client-type header, for example your_company/weavz.',
      required: false,
    }),
  },
})

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function cleanObject(values: JsonObject): JsonObject {
  const cleaned: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value) && value.length === 0) continue
    cleaned[key] = value
  }
  return cleaned
}

function parseJsonObject(value: unknown, label: string, fallback: JsonObject = {}): JsonObject {
  if (!hasValue(value)) return fallback
  if (typeof value === 'string') {
    const parsed = JSON.parse(value) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(`${label} must be a JSON object.`)
    return parsed as JsonObject
  }
  if (typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  throw new Error(`${label} must be a JSON object.`)
}

function parseJsonArray(value: unknown, label: string): unknown[] | undefined {
  if (!hasValue(value)) return undefined
  if (Array.isArray(value)) return value
  if (typeof value === 'string') {
    const parsed = JSON.parse(value) as unknown
    if (Array.isArray(parsed)) return parsed
  }
  throw new Error(`${label} must be a JSON array.`)
}

function encodeSegment(value: unknown, label: string): string {
  const segment = String(value ?? '').trim()
  if (!segment || segment === '.' || segment === '..' || /[\/\\?#\0]/.test(segment)) {
    throw new Error(`Unleashed ${label} must be a single path segment.`)
  }
  return encodeURIComponent(segment)
}

function getAuth(auth: unknown): { apiId: string; privateKey: string; clientType: string } {
  const props = customAuthProps<UnleashedAuth>(auth, 'Unleashed authentication')
  const apiId = props.apiId?.trim()
  const privateKey = props.privateKey?.trim()
  if (!apiId || !privateKey) throw new Error('Unleashed API ID and API Private Key are required.')
  return { apiId, privateKey, clientType: props.clientType?.trim() || 'weavz/embedded-ipaas' }
}

function boundedPageSize(value: unknown): number {
  const number = Number(value)
  if (!Number.isFinite(number)) return 100
  return Math.max(1, Math.min(MAX_PAGE_SIZE, Math.trunc(number)))
}

function base64Encode(bytes: Uint8Array): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  let result = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0
    const triple = (a << 16) | (b << 8) | c
    result += alphabet[(triple >> 18) & 63]
    result += alphabet[(triple >> 12) & 63]
    result += i + 1 < bytes.length ? alphabet[(triple >> 6) & 63] : '='
    result += i + 2 < bytes.length ? alphabet[triple & 63] : '='
  }
  return result
}

async function hmacSignature(queryString: string, privateKey: string): Promise<string> {
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', encoder.encode(privateKey), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(queryString))
  return base64Encode(new Uint8Array(signature))
}

async function parseResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: true, status: response.status }
  try {
    return JSON.parse(text) as unknown
  } catch {
    return text
  }
}

function errorMessage(payload: unknown, fallback: string): string {
  if (!payload || typeof payload !== 'object') return String(payload || fallback)
  const record = payload as JsonObject
  const message = record.Message ?? record.message ?? record.ErrorDescription ?? record.error
  if (typeof message === 'string' && message) return message
  return fallback
}

async function unleashedRequest(
  auth: unknown,
  path: string,
  options: { method?: string; query?: JsonObject; body?: unknown } = {},
): Promise<unknown> {
  const authValue = getAuth(auth)
  const method = options.method ?? 'GET'
  const url = new URL(`${BASE_URL}${path}`)
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (!hasValue(value)) continue
    url.searchParams.set(key, String(value))
  }
  const queryString = url.searchParams.toString()
  const response = await fetch(url.toString(), {
    method,
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'api-auth-id': authValue.apiId,
      'api-auth-signature': await hmacSignature(queryString, authValue.privateKey),
      'client-type': authValue.clientType,
    },
    ...(options.body !== undefined && method !== 'GET' ? { body: JSON.stringify(options.body) } : {}),
  })
  const parsed = await parseResponse(response)
  if (!response.ok) throw new Error(`Unleashed API error (${response.status}): ${errorMessage(parsed, response.statusText)}`)
  return parsed
}

function confirmInventoryChange(value: unknown, action: string): void {
  if (value !== true) throw new Error(`${action} requires inventory data-change confirmation.`)
}

function resourceDropdown() {
  return Property.StaticDropdown({
    displayName: 'Resource',
    required: true,
    options: {
      options: [
        { label: 'Products', value: 'Products' },
        { label: 'Customers', value: 'Customers' },
        { label: 'Suppliers', value: 'Suppliers' },
        { label: 'Sales Orders', value: 'SalesOrders' },
        { label: 'Purchase Orders', value: 'PurchaseOrders' },
        { label: 'Stock On Hand', value: 'StockOnHand' },
        { label: 'Warehouses', value: 'Warehouses' },
      ],
    },
  })
}

const listRecordsAction = createAction({
  name: 'list_records',
  displayName: 'List Records',
  description: 'List Unleashed products, customers, suppliers, orders, stock, or warehouses.',
  requireAuth: true,
  props: {
    resource: resourceDropdown(),
    pageNumber: Property.Number({ displayName: 'Page Number', required: false, defaultValue: 1 }),
    pageSize: Property.Number({ displayName: 'Page Size', description: 'Maximum 200.', required: false, defaultValue: 100 }),
    modifiedSince: Property.ShortText({ displayName: 'Modified Since', description: 'Optional ISO date/time filter where the resource supports it.', required: false }),
    query: Property.Json({ displayName: 'Extra Query', description: 'Optional JSON object of Unleashed query parameters.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return unleashedRequest(context.auth, `/${encodeSegment(props.resource, 'resource')}`, {
      query: cleanObject({
        pageNumber: Math.max(1, Math.trunc(Number(props.pageNumber ?? 1))),
        pageSize: boundedPageSize(props.pageSize),
        modifiedSince: props.modifiedSince,
        ...parseJsonObject(props.query, 'Extra Query'),
      }),
    })
  },
})

const getRecordAction = createAction({
  name: 'get_record',
  displayName: 'Get Record',
  description: 'Get one Unleashed record by resource and GUID.',
  requireAuth: true,
  props: {
    resource: resourceDropdown(),
    guid: Property.ShortText({ displayName: 'GUID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return unleashedRequest(context.auth, `/${encodeSegment(props.resource, 'resource')}/${encodeSegment(props.guid, 'GUID')}`)
  },
})

const createProductAction = createAction({
  name: 'create_product',
  displayName: 'Create Product',
  description: 'Create a product in Unleashed.',
  requireAuth: true,
  props: {
    product: Property.Json({ displayName: 'Product', description: 'Unleashed Product JSON object.', required: true }),
    confirmCreate: Property.Checkbox({ displayName: 'Confirm Create', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    confirmInventoryChange(props.confirmCreate, 'Create product')
    return unleashedRequest(context.auth, '/Products', { method: 'POST', body: parseJsonObject(props.product, 'Product') })
  },
})

const updateProductAction = createAction({
  name: 'update_product',
  displayName: 'Update Product',
  description: 'Update a product in Unleashed by GUID.',
  requireAuth: true,
  props: {
    guid: Property.ShortText({ displayName: 'Product GUID', required: true }),
    product: Property.Json({ displayName: 'Product', description: 'Unleashed Product JSON object.', required: true }),
    confirmUpdate: Property.Checkbox({ displayName: 'Confirm Update', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    confirmInventoryChange(props.confirmUpdate, 'Update product')
    return unleashedRequest(context.auth, `/Products/${encodeSegment(props.guid, 'Product GUID')}`, {
      method: 'PUT',
      body: parseJsonObject(props.product, 'Product'),
    })
  },
})

const createSalesOrderAction = createAction({
  name: 'create_sales_order',
  displayName: 'Create Sales Order',
  description: 'Create a sales order in Unleashed.',
  requireAuth: true,
  props: {
    salesOrder: Property.Json({ displayName: 'Sales Order', description: 'Unleashed SalesOrder JSON object.', required: true }),
    confirmCreate: Property.Checkbox({ displayName: 'Confirm Create', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    confirmInventoryChange(props.confirmCreate, 'Create sales order')
    return unleashedRequest(context.auth, '/SalesOrders', { method: 'POST', body: parseJsonObject(props.salesOrder, 'Sales Order') })
  },
})

const updateSalesOrderAction = createAction({
  name: 'update_sales_order',
  displayName: 'Update Sales Order',
  description: 'Update a sales order in Unleashed by GUID.',
  requireAuth: true,
  props: {
    guid: Property.ShortText({ displayName: 'Sales Order GUID', required: true }),
    salesOrder: Property.Json({ displayName: 'Sales Order', required: true }),
    confirmUpdate: Property.Checkbox({ displayName: 'Confirm Update', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    confirmInventoryChange(props.confirmUpdate, 'Update sales order')
    return unleashedRequest(context.auth, `/SalesOrders/${encodeSegment(props.guid, 'Sales Order GUID')}`, {
      method: 'PUT',
      body: parseJsonObject(props.salesOrder, 'Sales Order'),
    })
  },
})

const createPurchaseOrderAction = createAction({
  name: 'create_purchase_order',
  displayName: 'Create Purchase Order',
  description: 'Create a purchase order in Unleashed.',
  requireAuth: true,
  props: {
    purchaseOrder: Property.Json({ displayName: 'Purchase Order', description: 'Unleashed PurchaseOrder JSON object.', required: true }),
    confirmCreate: Property.Checkbox({ displayName: 'Confirm Create', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    confirmInventoryChange(props.confirmCreate, 'Create purchase order')
    return unleashedRequest(context.auth, '/PurchaseOrders', { method: 'POST', body: parseJsonObject(props.purchaseOrder, 'Purchase Order') })
  },
})

const updatePurchaseOrderAction = createAction({
  name: 'update_purchase_order',
  displayName: 'Update Purchase Order',
  description: 'Update a purchase order in Unleashed by GUID.',
  requireAuth: true,
  props: {
    guid: Property.ShortText({ displayName: 'Purchase Order GUID', required: true }),
    purchaseOrder: Property.Json({ displayName: 'Purchase Order', required: true }),
    confirmUpdate: Property.Checkbox({ displayName: 'Confirm Update', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    confirmInventoryChange(props.confirmUpdate, 'Update purchase order')
    return unleashedRequest(context.auth, `/PurchaseOrders/${encodeSegment(props.guid, 'Purchase Order GUID')}`, {
      method: 'PUT',
      body: parseJsonObject(props.purchaseOrder, 'Purchase Order'),
    })
  },
})

const createWebhookAction = createAction({
  name: 'create_webhook',
  displayName: 'Create Webhook',
  description: 'Create an Unleashed webhook subscription. Paste a Weavz trigger webhook URL or another HTTPS receiver URL.',
  requireAuth: true,
  props: {
    webhook: Property.Json({ displayName: 'Webhook', description: 'Unleashed webhook subscription JSON object.', required: true }),
    confirmCreate: Property.Checkbox({ displayName: 'Confirm Create', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    confirmInventoryChange(props.confirmCreate, 'Create webhook')
    return unleashedRequest(context.auth, '/Webhooks', { method: 'POST', body: parseJsonObject(props.webhook, 'Webhook') })
  },
})

const deleteWebhookAction = createAction({
  name: 'delete_webhook',
  displayName: 'Delete Webhook',
  description: 'Delete an Unleashed webhook subscription by GUID.',
  requireAuth: true,
  props: {
    guid: Property.ShortText({ displayName: 'Webhook GUID', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    confirmInventoryChange(props.confirmDelete, 'Delete webhook')
    return unleashedRequest(context.auth, `/Webhooks/${encodeSegment(props.guid, 'Webhook GUID')}`, { method: 'DELETE' })
  },
})

const recordsUpdatedTrigger = createTrigger({
  name: 'records_updated',
  displayName: 'Records Updated',
  description: 'Poll Unleashed records modified after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    resource: resourceDropdown(),
    pageSize: Property.Number({ displayName: 'Page Size', description: 'Maximum 200.', required: false, defaultValue: 100 }),
  },
  sampleData: { Guid: '00000000-0000-0000-0000-000000000000', LastModifiedOn: '2026-06-22T10:00:00Z' },
  async onEnable(context) {
    await context.store.put('modifiedSince', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const props = context.propsValue as JsonObject
    const modifiedSince = (await context.store.get('modifiedSince') as string) || new Date(0).toISOString()
    const result = await unleashedRequest(context.auth, `/${encodeSegment(props.resource, 'resource')}`, {
      query: {
        pageNumber: 1,
        pageSize: boundedPageSize(props.pageSize),
        modifiedSince,
      },
    }) as JsonObject
    await context.store.put('modifiedSince', new Date().toISOString())
    const items = Array.isArray(result.Items) ? result.Items : Array.isArray(result.items) ? result.items : []
    return items
  },
})

const webhookReceivedTrigger = createTrigger({
  name: 'webhook_received',
  displayName: 'Webhook Received',
  description: 'Receive Unleashed webhook payloads from a subscription configured to the generated webhook URL.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {},
  sampleData: { EventType: 'SalesOrder.Created', Guid: '00000000-0000-0000-0000-000000000000' },
  async onEnable() {},
  async onDisable() {},
  async run(context) {
    return [context.payload.body]
  },
})

export const unleashed = createPiece({
  displayName: 'Unleashed',
  description: 'Automate Unleashed inventory, products, sales orders, purchase orders, warehouses, stock, and webhooks.',
  logoUrl: 'https://weavz.io/integrations/unleashed.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: unleashedAuth,
  actions: [
    listRecordsAction,
    getRecordAction,
    createProductAction,
    updateProductAction,
    createSalesOrderAction,
    updateSalesOrderAction,
    createPurchaseOrderAction,
    updatePurchaseOrderAction,
    createWebhookAction,
    deleteWebhookAction,
  ],
  triggers: [recordsUpdatedTrigger, webhookReceivedTrigger],
})
