import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type HttpMethod = 'GET' | 'POST' | 'DELETE'
type JsonObject = Record<string, unknown>
type OrderfulAuth = { apiKey?: string; region?: 'us' | 'eu' }

const BASE_URLS: Record<NonNullable<OrderfulAuth['region']>, string> = {
  us: 'https://api.orderful.com',
  eu: 'https://api.eu.orderful.com',
}

const MOSAIC_TYPES = [
  { label: '810 Invoice', value: '810_INVOICE' },
  { label: '846 Inventory Advice', value: '846_INVENTORY_ADVICE' },
  { label: '850 Purchase Order', value: '850_PURCHASE_ORDER' },
  { label: '855 Purchase Order Acknowledgment', value: '855_PURCHASE_ORDER_ACKNOWLEDGMENT' },
  { label: '856 Advanced Shipment Notice', value: '856_ADVANCED_SHIPMENT_NOTICE' },
  { label: '860 Purchase Order Change', value: '860_PURCHASE_ORDER_CHANGE' },
  { label: '940 Warehouse Shipping Order', value: '940_WAREHOUSE_SHIPPING_ORDER' },
  { label: '943 Warehouse Stock Transfer Shipment', value: '943_WAREHOUSE_STOCK_TRANSFER_SHIPMENT' },
  { label: '944 Warehouse Stock Transfer Receipt', value: '944_WAREHOUSE_STOCK_TRANSFER_RECEIPT' },
  { label: '945 Warehouse Shipping Advice', value: '945_WAREHOUSE_SHIPPING_ADVICE' },
  { label: '947 Warehouse Inventory Adjustment Advice', value: '947_WAREHOUSE_INVENTORY_ADJUSTMENT_ADVICE' },
]

function authProps(auth: unknown) {
  const props = customAuthProps<OrderfulAuth>(auth, 'Orderful authentication')
  const apiKey = props.apiKey?.trim()
  if (!apiKey) throw new Error('Orderful API key is required.')
  const region: keyof typeof BASE_URLS = props.region === 'eu' ? 'eu' : 'us'
  return { apiKey, baseUrl: BASE_URLS[region] }
}

function parseObject(value: unknown, label: string): JsonObject {
  if (value === undefined || value === null || value === '') return {}
  if (typeof value === 'string') {
    const parsed = JSON.parse(value) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as JsonObject
  }
  if (typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  throw new Error(`${label} must be a JSON object.`)
}

function clean(values: JsonObject = {}) {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined && value !== null && value !== ''))
}

function queryString(query?: JsonObject) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(clean(query))) params.set(key, String(value))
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

async function orderfulRequest(auth: unknown, path: string, method: HttpMethod = 'GET', body?: unknown, query?: JsonObject, apiVersion?: string) {
  const { apiKey, baseUrl } = authProps(auth)
  const response = await fetch(`${baseUrl}${path}${queryString(query)}`, {
    method,
    headers: {
      'orderful-api-key': apiKey,
      Accept: 'application/json',
      ...(apiVersion ? { 'orderful-api-version': apiVersion } : {}),
      ...(body !== undefined && method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await readResponse(response)
  if (!response.ok) throw new Error(`Orderful API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

function confirm(value: unknown, label: string) {
  if (value !== true) throw new Error(`${label} requires confirmation.`)
}

function itemsFrom(data: unknown): unknown[] {
  if (Array.isArray(data)) return data
  if (data && typeof data === 'object') {
    const record = data as JsonObject
    for (const key of ['data', 'transactions', 'results', 'items']) {
      if (Array.isArray(record[key])) return record[key] as unknown[]
    }
  }
  return []
}

const listTransactionsAction = createAction({
  name: 'list_transactions',
  displayName: 'List Transactions',
  description: 'List Orderful v3 transactions such as purchase orders, invoices, ASNs, warehouse shipping orders, and inventory adjustments.',
  requireAuth: true,
  props: {
    query: Property.Json({ displayName: 'Query Parameters', description: 'Orderful v3 filters such as stream, transactionType, validationStatus, deliveryStatus, nextCursor, or createdAt.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return orderfulRequest(context.auth, '/v3/transactions', 'GET', undefined, parseObject(props.query, 'Query Parameters'))
  },
})

const getTransactionAction = createAction({
  name: 'get_transaction',
  displayName: 'Get Transaction',
  description: 'Get an Orderful v3 transaction by ID.',
  requireAuth: true,
  props: {
    transactionId: Property.ShortText({ displayName: 'Transaction ID', required: true }),
  },
  async run(context) {
    const { transactionId } = context.propsValue as unknown as { transactionId: string }
    return orderfulRequest(context.auth, `/v3/transactions/${encodeURIComponent(transactionId)}`)
  },
})

const getTransactionMessageAction = createAction({
  name: 'get_transaction_message',
  displayName: 'Get Transaction Message',
  description: 'Get the message body for an Orderful v3 transaction.',
  requireAuth: true,
  props: {
    transactionId: Property.ShortText({ displayName: 'Transaction ID', required: true }),
  },
  async run(context) {
    const { transactionId } = context.propsValue as unknown as { transactionId: string }
    return orderfulRequest(context.auth, `/v3/transactions/${encodeURIComponent(transactionId)}/message`)
  },
})

const createMosaicTransactionAction = createAction({
  name: 'create_mosaic_transaction',
  displayName: 'Create Mosaic Transaction',
  description: 'Create an Orderful v4 Mosaic transaction for purchase orders, acknowledgments, invoices, ASNs, warehouse orders, receipts, and inventory adjustments.',
  requireAuth: true,
  props: {
    type: Property.StaticDropdown({ displayName: 'Transaction Type', required: true, options: { options: MOSAIC_TYPES } }),
    stream: Property.StaticDropdown({ displayName: 'Stream', required: true, defaultValue: 'TEST', options: { options: [
      { label: 'Test', value: 'TEST' },
      { label: 'Live', value: 'LIVE' },
    ] } }),
    senderId: Property.ShortText({ displayName: 'Sender ID', required: true }),
    receiverId: Property.ShortText({ displayName: 'Receiver ID', required: true }),
    message: Property.Json({ displayName: 'Mosaic Message', required: true }),
    confirmCreate: Property.Checkbox({ displayName: 'Confirm Create Transaction', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    confirm(props.confirmCreate, 'Create Mosaic Transaction')
    return orderfulRequest(context.auth, '/v4/transactions', 'POST', {
      type: props.type,
      stream: props.stream,
      senderId: props.senderId,
      receiverId: props.receiverId,
      message: parseObject(props.message, 'Mosaic Message'),
    }, undefined, 'v4')
  },
})

const createAcknowledgmentAction = createAction({
  name: 'create_acknowledgment',
  displayName: 'Create Acknowledgment',
  description: 'Create an acknowledgment for an Orderful v3 transaction.',
  requireAuth: true,
  props: {
    transactionId: Property.ShortText({ displayName: 'Transaction ID', required: true }),
    body: Property.Json({ displayName: 'Acknowledgment Body', required: true }),
    confirmCreate: Property.Checkbox({ displayName: 'Confirm Create Acknowledgment', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    confirm(props.confirmCreate, 'Create Acknowledgment')
    return orderfulRequest(context.auth, `/v3/transactions/${encodeURIComponent(String(props.transactionId))}/acknowledgments`, 'POST', parseObject(props.body, 'Acknowledgment Body'))
  },
})

const newTransactionTrigger = createTrigger({
  name: 'new_transaction',
  displayName: 'New Transaction',
  description: 'Poll Orderful v3 transactions and emit transactions created after the previous poll.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    query: Property.Json({ displayName: 'Query Parameters', description: 'Optional v3 transaction filters such as stream, transactionType, or deliveryStatus.', required: false }),
  },
  sampleData: { id: 'transaction-id', createdAt: '2026-06-22T00:00:00Z', type: '850_PURCHASE_ORDER' },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const props = context.propsValue as JsonObject
    const lastPoll = ((await context.store.get('lastPoll')) as string | undefined) ?? new Date(0).toISOString()
    const now = new Date().toISOString()
    const data = await orderfulRequest(context.auth, '/v3/transactions', 'GET', undefined, parseObject(props.query, 'Query Parameters'))
    await context.store.put('lastPoll', now)
    return itemsFrom(data).filter((item) => {
      if (!item || typeof item !== 'object') return false
      const record = item as JsonObject
      const stamp = String(record.createdAt ?? record.created_at ?? '')
      return stamp ? new Date(stamp) > new Date(lastPoll) : false
    })
  },
})

const inboundHttpTrigger = createTrigger({
  name: 'inbound_http_transaction',
  displayName: 'Inbound HTTP Transaction',
  description: 'Receive Orderful inbound HTTP/webhook transaction notifications from a configured communication channel.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {},
  sampleData: { id: 'transaction-id', delivery: { id: 'delivery-id' } },
  async onEnable() {},
  async onDisable() {},
  async run(context) {
    return [context.payload.body]
  },
})

export const orderful = createPiece({
  displayName: 'Orderful',
  description: 'Cloud EDI transactions for purchase orders, invoices, shipment notices, warehouse orders, receipts, and inventory adjustments.',
  auth: PieceAuth.CustomAuth({
    displayName: 'Orderful API Key',
    description: 'Orderful API key sent in the orderful-api-key header.',
    required: true,
    props: {
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
      region: Property.StaticDropdown({ displayName: 'Region', required: true, defaultValue: 'us', options: { options: [
        { label: 'United States', value: 'us' },
        { label: 'Europe', value: 'eu' },
      ] } }),
    },
  }),
  minimumSupportedRelease: '0.0.1',
  logoUrl: 'https://weavz.io/integrations/orderful.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  actions: [listTransactionsAction, getTransactionAction, getTransactionMessageAction, createMosaicTransactionAction, createAcknowledgmentAction],
  triggers: [newTransactionTrigger, inboundHttpTrigger],
})
