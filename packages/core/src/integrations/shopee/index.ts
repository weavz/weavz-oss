import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>
type ShopeeAuth = { partnerId?: string; partnerKey?: string; shopId?: string; accessToken?: string; baseUrl?: 'production' | 'sandbox' }

const BASE_URLS = {
  production: 'https://partner.shopeemobile.com',
  sandbox: 'https://partner.test-stable.shopeemobile.com',
}

function requireText(value: unknown, label: string): string {
  if (typeof value === 'string' && value.trim()) return value.trim()
  throw new Error(`${label} is required.`)
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(message))
  return Array.from(new Uint8Array(signature)).map(byte => byte.toString(16).padStart(2, '0')).join('')
}

function addQuery(path: string, values: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    params.set(key, String(value))
  }
  const query = params.toString()
  return query ? `${path}?${query}` : path
}

async function parseResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: true, status: response.status }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

async function shopeeRequest(authInput: unknown, apiPath: string, method = 'GET', query: JsonObject = {}, body?: unknown): Promise<unknown> {
  const auth = customAuthProps<ShopeeAuth>(authInput, 'Shopee Open Platform authentication')
  const partnerId = requireText(auth.partnerId, 'Shopee Partner ID')
  const partnerKey = requireText(auth.partnerKey, 'Shopee Partner Key')
  const shopId = requireText(auth.shopId, 'Shopee Shop ID')
  const accessToken = requireText(auth.accessToken, 'Shopee Access Token')
  const timestamp = Math.floor(Date.now() / 1000).toString()
  const sign = await hmacSha256Hex(partnerKey, `${partnerId}${apiPath}${timestamp}${accessToken}${shopId}`)
  const path = addQuery(apiPath, { partner_id: partnerId, timestamp, access_token: accessToken, shop_id: shopId, sign, ...query })
  const response = await fetch(`${BASE_URLS[auth.baseUrl ?? 'production']}${path}`, {
    method,
    headers: { Accept: 'application/json', ...(body !== undefined && method !== 'GET' ? { 'Content-Type': 'application/json' } : {}) },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await parseResponse(response)
  if (!response.ok) throw new Error(`Shopee Open Platform error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

function requestAction(name: string, displayName: string, description: string, apiPath: string, method = 'GET', props: Record<string, any> = {}, bodyProp?: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props,
    async run(context) {
      const values = context.propsValue as JsonObject
      const body = bodyProp ? values[bodyProp] : undefined
      const query: JsonObject = {}
      for (const [key, value] of Object.entries(values)) if (key !== bodyProp) query[key] = value
      return shopeeRequest(context.auth, apiPath, method, query, body)
    },
  })
}

const getShopInfoAction = requestAction('get_shop_info', 'Get Shop Info', 'Get Shopee shop account information.', '/api/v2/shop/get_shop_info')
const listItemsAction = requestAction('list_items', 'List Items', 'List Shopee items with pagination and optional item status.', '/api/v2/product/get_item_list', 'GET', {
  offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  page_size: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
  item_status: Property.ShortText({ displayName: 'Item Status', description: 'NORMAL, BANNED, DELETED, UNLIST, or REVIEWING.', required: false }),
})
const getItemAction = requestAction('get_item', 'Get Item', 'Get Shopee item detail by item ID.', '/api/v2/product/get_item_base_info', 'GET', {
  item_id_list: Property.ShortText({ displayName: 'Item ID List', description: 'Comma-separated item IDs.', required: true }),
})
const addItemAction = requestAction('add_item', 'Add Item', 'Create a Shopee item with the documented item payload.', '/api/v2/product/add_item', 'POST', {
  item: Property.Json({ displayName: 'Item Payload', required: true }),
}, 'item')
const updateItemAction = requestAction('update_item', 'Update Item', 'Update a Shopee item with the documented item payload.', '/api/v2/product/update_item', 'POST', {
  item: Property.Json({ displayName: 'Item Payload', required: true }),
}, 'item')
const updateStockAction = requestAction('update_stock', 'Update Stock', 'Update Shopee item or variation stock.', '/api/v2/product/update_stock', 'POST', {
  stock: Property.Json({ displayName: 'Stock Payload', required: true }),
}, 'stock')
const updatePriceAction = requestAction('update_price', 'Update Price', 'Update Shopee item or variation price.', '/api/v2/product/update_price', 'POST', {
  price: Property.Json({ displayName: 'Price Payload', required: true }),
}, 'price')
const listOrdersAction = requestAction('list_orders', 'List Orders', 'List Shopee orders by time range and status.', '/api/v2/order/get_order_list', 'GET', {
  time_range_field: Property.ShortText({ displayName: 'Time Range Field', required: true, defaultValue: 'update_time' }),
  time_from: Property.Number({ displayName: 'Time From', description: 'Unix timestamp.', required: true }),
  time_to: Property.Number({ displayName: 'Time To', description: 'Unix timestamp.', required: true }),
  order_status: Property.ShortText({ displayName: 'Order Status', required: false }),
  page_size: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
  cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
})
const getOrderDetailAction = requestAction('get_order_detail', 'Get Order Detail', 'Get Shopee order details for one or more order serial numbers.', '/api/v2/order/get_order_detail', 'GET', {
  order_sn_list: Property.ShortText({ displayName: 'Order SN List', description: 'Comma-separated Shopee order serial numbers.', required: true }),
  response_optional_fields: Property.ShortText({ displayName: 'Response Optional Fields', required: false }),
})
const shipOrderAction = requestAction('ship_order', 'Ship Order', 'Ship a Shopee order through the documented logistics ship-order payload.', '/api/v2/logistics/ship_order', 'POST', {
  shipment: Property.Json({ displayName: 'Shipment Payload', required: true }),
}, 'shipment')
const cancelOrderAction = requestAction('cancel_order', 'Cancel Order', 'Cancel a Shopee order with a documented cancel reason and item list.', '/api/v2/order/cancel_order', 'POST', {
  cancellation: Property.Json({ displayName: 'Cancellation Payload', required: true }),
}, 'cancellation')

const orderUpdatedTrigger = createTrigger({
  name: 'order_updated',
  displayName: 'Order Updated',
  description: 'Poll Shopee orders updated since the previous run.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: { order_status: Property.ShortText({ displayName: 'Order Status', required: false }) },
  sampleData: { order_sn: '230101ABCDEF', order_status: 'READY_TO_SHIP', update_time: 1782086400 },
  async onEnable(context) { await context.store.put('lastPoll', Math.floor(Date.now() / 1000)) },
  async onDisable(context) { await context.store.delete('lastPoll') },
  async run(context) {
    const lastPoll = (await context.store.get<number>('lastPoll')) ?? 0
    const now = Math.floor(Date.now() / 1000)
    const props = context.propsValue as { order_status?: string }
    const result = await shopeeRequest(context.auth, '/api/v2/order/get_order_list', 'GET', {
      time_range_field: 'update_time',
      time_from: lastPoll,
      time_to: now,
      page_size: 100,
      order_status: props.order_status,
    }) as { response?: { order_list?: unknown[] } }
    await context.store.put('lastPoll', now)
    return result.response?.order_list ?? []
  },
})

export const shopee = createPiece({
  displayName: 'Shopee',
  description: 'Manage Shopee Open Platform shop, product, stock, price, order, shipment, and cancellation workflows.',
  logoUrl: 'https://weavz.io/integrations/shopee.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'Shopee Open Platform Keys',
    description: 'Use Shopee partner signing credentials, shop ID, and seller access token.',
    required: true,
    props: {
      partnerId: PieceAuth.SecretText({ displayName: 'Partner ID', required: true }),
      partnerKey: PieceAuth.SecretText({ displayName: 'Partner Key', required: true }),
      shopId: Property.ShortText({ displayName: 'Shop ID', required: true }),
      accessToken: PieceAuth.SecretText({ displayName: 'Access Token', required: true }),
      baseUrl: Property.StaticDropdown({
        displayName: 'Environment',
        required: true,
        defaultValue: 'production',
        options: { options: [{ label: 'Production', value: 'production' }, { label: 'Sandbox', value: 'sandbox' }] },
      }),
    },
  }),
  actions: [getShopInfoAction, listItemsAction, getItemAction, addItemAction, updateItemAction, updateStockAction, updatePriceAction, listOrdersAction, getOrderDetailAction, shipOrderAction, cancelOrderAction],
  triggers: [orderUpdatedTrigger],
})
