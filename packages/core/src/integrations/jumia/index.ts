import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type JsonObject = Record<string, unknown>
type JumiaAuth = { userId?: string; apiKey?: string; baseUrl?: string }

function requireText(value: unknown, label: string): string {
  if (typeof value === 'string' && value.trim()) return value.trim()
  throw new Error(`${label} is required.`)
}
function hasValue(value: unknown): boolean { return value !== undefined && value !== null && value !== '' }
async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(message))
  return Array.from(new Uint8Array(signature)).map(byte => byte.toString(16).padStart(2, '0')).join('')
}
async function parseResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: true, status: response.status }
  try { return JSON.parse(text) } catch { return { body: text } }
}

async function jumiaRequest(authInput: unknown, action: string, params: JsonObject = {}): Promise<unknown> {
  const auth = customAuthProps<JumiaAuth>(authInput, 'Jumia Vendor Center authentication')
  const userId = requireText(auth.userId, 'Jumia User ID')
  const apiKey = requireText(auth.apiKey, 'Jumia API Key')
  const baseUrl = normalizePublicHttpsServiceUrl(requireText(auth.baseUrl, 'Jumia API Base URL'), 'Jumia API Base URL')
  const query: Record<string, string> = { Action: action, Format: 'JSON', Timestamp: new Date().toISOString(), UserID: userId, Version: '1.0' }
  for (const [key, value] of Object.entries(params)) if (hasValue(value)) query[key] = typeof value === 'string' ? value : JSON.stringify(value)
  const canonical = Object.keys(query).sort().map(key => `${encodeURIComponent(key)}=${encodeURIComponent(query[key])}`).join('&')
  query.Signature = await hmacSha256Hex(apiKey, canonical)
  const requestQuery = Object.keys(query).sort().map(key => `${encodeURIComponent(key)}=${encodeURIComponent(query[key])}`).join('&')
  const response = await fetch(`${baseUrl}?${requestQuery}`, { method: 'GET', headers: { Accept: 'application/json' } })
  const data = await parseResponse(response)
  if (!response.ok) throw new Error(`Jumia Vendor Center API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

function sellerCenterAction(name: string, displayName: string, description: string, action: string, props: Record<string, any> = {}) {
  return createAction({ name, displayName, description, requireAuth: true, props, async run(context) {
    return jumiaRequest(context.auth, action, context.propsValue as JsonObject)
  } })
}

const listProductsAction = sellerCenterAction('list_products', 'List Products', 'List Jumia products with filter and pagination parameters.', 'GetProducts', {
  Limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
  Offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  Search: Property.ShortText({ displayName: 'Search', required: false }),
  Filter: Property.ShortText({ displayName: 'Filter', required: false }),
})
const getProductAction = sellerCenterAction('get_product', 'Get Product', 'Get a Jumia product by SellerSku.', 'GetProduct', { SellerSku: Property.ShortText({ displayName: 'Seller SKU', required: true }) })
const createProductAction = sellerCenterAction('create_product', 'Create Product', 'Create a Jumia product using the documented XML payload.', 'ProductCreate', { Payload: Property.LongText({ displayName: 'Product XML Payload', required: true }) })
const updateProductAction = sellerCenterAction('update_product', 'Update Product', 'Update Jumia product fields using the documented XML payload.', 'ProductUpdate', { Payload: Property.LongText({ displayName: 'Product XML Payload', required: true }) })
const updatePriceQuantityAction = sellerCenterAction('update_price_quantity', 'Update Price And Quantity', 'Update price and stock for one or more Jumia seller SKUs.', 'ProductUpdate', { Payload: Property.LongText({ displayName: 'Product XML Payload', required: true }) })
const listOrdersAction = sellerCenterAction('list_orders', 'List Orders', 'List Jumia orders with created/updated filters and pagination.', 'GetOrders', {
  CreatedAfter: Property.ShortText({ displayName: 'Created After', required: false }),
  UpdatedAfter: Property.ShortText({ displayName: 'Updated After', required: false }),
  Status: Property.ShortText({ displayName: 'Status', required: false }),
  Limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
  Offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
})
const getOrderAction = sellerCenterAction('get_order', 'Get Order', 'Get a Jumia order by Order ID.', 'GetOrder', { OrderId: Property.ShortText({ displayName: 'Order ID', required: true }) })
const getOrderItemsAction = sellerCenterAction('get_order_items', 'Get Order Items', 'Get Jumia order items by Order ID.', 'GetOrderItems', { OrderId: Property.ShortText({ displayName: 'Order ID', required: true }) })
const setReadyToShipAction = sellerCenterAction('set_ready_to_ship', 'Set Ready To Ship', 'Mark Jumia order items ready to ship with package and carrier details.', 'SetStatusToReadyToShip', {
  OrderItemIds: Property.ShortText({ displayName: 'Order Item IDs', description: 'Comma-separated order item IDs.', required: true }),
  DeliveryType: Property.ShortText({ displayName: 'Delivery Type', required: false }),
  ShippingProvider: Property.ShortText({ displayName: 'Shipping Provider', required: false }),
  TrackingNumber: Property.ShortText({ displayName: 'Tracking Number', required: false }),
})
const cancelOrderItemAction = sellerCenterAction('cancel_order_item', 'Cancel Order Item', 'Cancel a Jumia order item with a documented reason.', 'SetStatusToCanceled', {
  OrderItemId: Property.ShortText({ displayName: 'Order Item ID', required: true }),
  Reason: Property.ShortText({ displayName: 'Reason', required: true }),
  ReasonDetail: Property.LongText({ displayName: 'Reason Detail', required: false }),
})

const orderUpdatedTrigger = createTrigger({
  name: 'order_updated',
  displayName: 'Order Updated',
  description: 'Poll Jumia orders updated since the previous run.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: { Status: Property.ShortText({ displayName: 'Status', required: false }) },
  sampleData: { OrderId: '123456789', Status: 'pending', UpdatedAt: '2026-06-22T00:00:00Z' },
  async onEnable(context) { await context.store.put('lastPoll', new Date().toISOString()) },
  async onDisable(context) { await context.store.delete('lastPoll') },
  async run(context) {
    const lastPoll = (await context.store.get<string>('lastPoll')) ?? new Date(0).toISOString()
    const now = new Date().toISOString()
    const props = context.propsValue as { Status?: string }
    const result = await jumiaRequest(context.auth, 'GetOrders', { UpdatedAfter: lastPoll, Limit: 100, Status: props.Status }) as { SuccessResponse?: { Body?: { Orders?: { Order?: unknown[] } } } }
    await context.store.put('lastPoll', now)
    return result.SuccessResponse?.Body?.Orders?.Order ?? []
  },
})

export const jumia = createPiece({
  displayName: 'Jumia Vendor Center',
  description: 'Manage Jumia Vendor Center seller products, stock, prices, orders, fulfillment, and cancellations.',
  logoUrl: 'https://weavz.io/integrations/jumia.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'Jumia Vendor Center API Key',
    description: 'Use the Vendor Center API user ID, API key, and country-specific Seller Center API URL.',
    required: true,
    props: {
      userId: Property.ShortText({ displayName: 'User ID', description: 'Seller Center account email or API user identifier.', required: true }),
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
      baseUrl: Property.ShortText({ displayName: 'API Base URL', description: 'Country-specific Seller Center API URL, for example https://sellercenter-api.jumia.com.ng', required: true }),
    },
  }),
  actions: [listProductsAction, getProductAction, createProductAction, updateProductAction, updatePriceQuantityAction, listOrdersAction, getOrderAction, getOrderItemsAction, setReadyToShipAction, cancelOrderItemAction],
  triggers: [orderUpdatedTrigger],
})
