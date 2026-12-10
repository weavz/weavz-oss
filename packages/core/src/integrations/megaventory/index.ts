import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.megaventory.com/v2017a/json/reply'
const MAX_TOP = 500

// Official Megaventory API docs checked 2026-06-22:
// https://api.megaventory.com/v2017a
// https://api.megaventory.com/v2017a/json/metadata?op=ProductGet
// https://api.megaventory.com/v2017a/json/metadata?op=SalesOrderUpdate
// https://api.megaventory.com/v2017a/json/metadata?op=InventoryLocationStockProductStockUpdate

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

function encodeOperation(value: unknown): string {
  const operation = String(value ?? '').trim()
  if (!/^[A-Za-z][A-Za-z0-9]*$/.test(operation)) throw new Error('Megaventory operation must be an API operation name such as ProductGet.')
  return operation
}

function boundedTop(value: unknown): number {
  const number = Number(value)
  if (!Number.isFinite(number)) return 100
  return Math.max(1, Math.min(MAX_TOP, Math.trunc(number)))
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
  const status = record.ResponseStatus
  if (status && typeof status === 'object') {
    const statusRecord = status as JsonObject
    const message = statusRecord.Message ?? statusRecord.ErrorCode
    if (typeof message === 'string') return message
  }
  const message = record.message ?? record.error
  if (typeof message === 'string') return message
  return fallback
}

function assertMegaventoryOk(payload: unknown): void {
  if (!payload || typeof payload !== 'object') return
  const status = (payload as JsonObject).ResponseStatus
  if (!status || typeof status !== 'object') return
  const errorCode = (status as JsonObject).ErrorCode
  if (String(errorCode ?? '0') !== '0') {
    throw new Error(`Megaventory API error: ${errorMessage(payload, 'Request failed')}`)
  }
}

async function megaventoryRequest(auth: unknown, operation: string, body: JsonObject = {}): Promise<unknown> {
  const apiKey = secretTextValue(auth, 'Megaventory API key')
  const response = await fetch(`${BASE_URL}/${encodeOperation(operation)}`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ APIKEY: apiKey, ...body }),
  })
  const parsed = await parseResponse(response)
  if (!response.ok) throw new Error(`Megaventory API error (${response.status}): ${errorMessage(parsed, response.statusText)}`)
  assertMegaventoryOk(parsed)
  return parsed
}

function confirmInventoryChange(value: unknown, action: string): void {
  if (value !== true) throw new Error(`${action} requires inventory data-change confirmation.`)
}

function getOperationDropdown() {
  return Property.StaticDropdown({
    displayName: 'Record Type',
    required: true,
    options: {
      options: [
        { label: 'Products', value: 'ProductGet' },
        { label: 'Inventory Locations', value: 'InventoryLocationGet' },
        { label: 'Clients', value: 'ClientGet' },
        { label: 'Suppliers', value: 'SupplierGet' },
        { label: 'Sales Orders', value: 'SalesOrderGet' },
        { label: 'Purchase Orders', value: 'PurchaseOrderGet' },
        { label: 'Goods Inbound', value: 'GoodsReceiptGet' },
        { label: 'Goods Outbound', value: 'GoodsIssueGet' },
        { label: 'Integration Updates', value: 'IntegrationUpdateGet' },
      ],
    },
  })
}

const listRecordsAction = createAction({
  name: 'list_records',
  displayName: 'List Records',
  description: 'List Megaventory records using a supported Get operation with filters.',
  requireAuth: true,
  props: {
    operation: getOperationDropdown(),
    filters: Property.Json({ displayName: 'Filters', description: 'Optional Megaventory Filters JSON array.', required: false }),
    returnTopNRecords: Property.Number({ displayName: 'Return Top N Records', description: 'Maximum 500. Use -1 only when you intentionally need all records.', required: false, defaultValue: 100 }),
    extraBody: Property.Json({ displayName: 'Extra Body', description: 'Optional JSON object merged into the API body.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const top = Number(props.returnTopNRecords)
    return megaventoryRequest(context.auth, String(props.operation), cleanObject({
      Filters: parseJsonArray(props.filters, 'Filters'),
      ReturnTopNRecords: top === -1 ? -1 : boundedTop(props.returnTopNRecords),
      ...parseJsonObject(props.extraBody, 'Extra Body'),
    }))
  },
})

const upsertProductAction = createAction({
  name: 'upsert_product',
  displayName: 'Upsert Product',
  description: 'Insert or update a Megaventory product using ProductUpdate.',
  requireAuth: true,
  props: {
    product: Property.Json({ displayName: 'Product', description: 'mvProduct JSON object.', required: true }),
    recordAction: Property.StaticDropdown({
      displayName: 'Record Action',
      required: true,
      defaultValue: 'InsertOrUpdate',
      options: { options: [
        { label: 'Insert', value: 'Insert' },
        { label: 'Update', value: 'Update' },
        { label: 'Insert Or Update', value: 'InsertOrUpdate' },
        { label: 'Insert Or Update Non Empty Fields', value: 'InsertOrUpdateNonEmptyFields' },
      ] },
    }),
    confirmUpsert: Property.Checkbox({ displayName: 'Confirm Upsert', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    confirmInventoryChange(props.confirmUpsert, 'Upsert product')
    return megaventoryRequest(context.auth, 'ProductUpdate', {
      mvProduct: parseJsonObject(props.product, 'Product'),
      mvRecordAction: props.recordAction,
    })
  },
})

const upsertSalesOrderAction = createAction({
  name: 'upsert_sales_order',
  displayName: 'Upsert Sales Order',
  description: 'Insert or update a Megaventory sales order using SalesOrderUpdate.',
  requireAuth: true,
  props: {
    salesOrder: Property.Json({ displayName: 'Sales Order', description: 'mvSalesOrder JSON object.', required: true }),
    recordAction: Property.StaticDropdown({
      displayName: 'Record Action',
      required: true,
      defaultValue: 'InsertOrUpdate',
      options: { options: [{ label: 'Insert', value: 'Insert' }, { label: 'Update', value: 'Update' }, { label: 'Insert Or Update', value: 'InsertOrUpdate' }] },
    }),
    confirmUpsert: Property.Checkbox({ displayName: 'Confirm Upsert', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    confirmInventoryChange(props.confirmUpsert, 'Upsert sales order')
    return megaventoryRequest(context.auth, 'SalesOrderUpdate', {
      mvSalesOrder: parseJsonObject(props.salesOrder, 'Sales Order'),
      mvRecordAction: props.recordAction,
    })
  },
})

const upsertPurchaseOrderAction = createAction({
  name: 'upsert_purchase_order',
  displayName: 'Upsert Purchase Order',
  description: 'Insert or update a Megaventory purchase order using PurchaseOrderUpdate.',
  requireAuth: true,
  props: {
    purchaseOrder: Property.Json({ displayName: 'Purchase Order', description: 'mvPurchaseOrder JSON object.', required: true }),
    recordAction: Property.StaticDropdown({
      displayName: 'Record Action',
      required: true,
      defaultValue: 'InsertOrUpdate',
      options: { options: [{ label: 'Insert', value: 'Insert' }, { label: 'Update', value: 'Update' }, { label: 'Insert Or Update', value: 'InsertOrUpdate' }] },
    }),
    confirmUpsert: Property.Checkbox({ displayName: 'Confirm Upsert', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    confirmInventoryChange(props.confirmUpsert, 'Upsert purchase order')
    return megaventoryRequest(context.auth, 'PurchaseOrderUpdate', {
      mvPurchaseOrder: parseJsonObject(props.purchaseOrder, 'Purchase Order'),
      mvRecordAction: props.recordAction,
    })
  },
})

const updateProductStockAction = createAction({
  name: 'update_product_stock',
  displayName: 'Update Product Stock',
  description: 'Adjust physical stock for products and locations using InventoryLocationStock/ProductStockUpdate.',
  requireAuth: true,
  props: {
    stockUpdate: Property.Json({ displayName: 'Stock Update', description: 'Megaventory stock update JSON body without APIKEY.', required: true }),
    confirmAdjust: Property.Checkbox({ displayName: 'Confirm Adjust', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    confirmInventoryChange(props.confirmAdjust, 'Update product stock')
    return megaventoryRequest(context.auth, 'InventoryLocationStockProductStockUpdate', parseJsonObject(props.stockUpdate, 'Stock Update'))
  },
})

const upsertInventoryLocationAction = createAction({
  name: 'upsert_inventory_location',
  displayName: 'Upsert Inventory Location',
  description: 'Insert or update a Megaventory inventory location.',
  requireAuth: true,
  props: {
    inventoryLocation: Property.Json({ displayName: 'Inventory Location', description: 'mvInventoryLocation JSON object.', required: true }),
    recordAction: Property.StaticDropdown({
      displayName: 'Record Action',
      required: true,
      defaultValue: 'InsertOrUpdate',
      options: { options: [{ label: 'Insert', value: 'Insert' }, { label: 'Update', value: 'Update' }, { label: 'Insert Or Update', value: 'InsertOrUpdate' }] },
    }),
    confirmUpsert: Property.Checkbox({ displayName: 'Confirm Upsert', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    confirmInventoryChange(props.confirmUpsert, 'Upsert inventory location')
    return megaventoryRequest(context.auth, 'InventoryLocationUpdate', {
      mvInventoryLocation: parseJsonObject(props.inventoryLocation, 'Inventory Location'),
      mvRecordAction: props.recordAction,
    })
  },
})

const integrationUpdatesTrigger = createTrigger({
  name: 'integration_updates',
  displayName: 'Integration Updates',
  description: 'Poll Megaventory IntegrationUpdate records after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    returnTopNRecords: Property.Number({ displayName: 'Return Top N Records', description: 'Maximum 500.', required: false, defaultValue: 100 }),
    filters: Property.Json({ displayName: 'Filters', description: 'Optional extra Filters JSON array.', required: false }),
  },
  sampleData: { IntegrationUpdateID: '144480', Entity: 'stock', Action: 'update', Payload: 'NEW' },
  async onEnable(context) {
    await context.store.put('lastPollIso', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const props = context.propsValue as JsonObject
    const filters = parseJsonArray(props.filters, 'Filters') ?? []
    const result = await megaventoryRequest(context.auth, 'IntegrationUpdateGet', {
      Filters: filters,
      ReturnTopNRecords: boundedTop(props.returnTopNRecords),
    }) as JsonObject
    await context.store.put('lastPollIso', new Date().toISOString())
    const updates = result.mvIntegrationUpdates ?? result.mvIntegrationUpdateList
    return Array.isArray(updates) ? updates : []
  },
})

export const megaventory = createPiece({
  displayName: 'Megaventory',
  description: 'Automate Megaventory inventory, products, stock levels, sales orders, purchase orders, locations, and integration updates.',
  logoUrl: 'https://weavz.io/integrations/megaventory.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Megaventory API key.',
    required: true,
  }),
  actions: [
    listRecordsAction,
    upsertProductAction,
    upsertSalesOrderAction,
    upsertPurchaseOrderAction,
    updateProductStockAction,
    upsertInventoryLocationAction,
  ],
  triggers: [integrationUpdatesTrigger],
})
