import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>
type LazadaAuth = {
  apiKey?: string
  apiSecret?: string
  accessToken?: string
  region?: 'sg' | 'my' | 'ph' | 'th' | 'vn' | 'id'
}

const REGION_HOSTS: Record<NonNullable<LazadaAuth['region']>, string> = {
  sg: 'https://api.lazada.sg/rest',
  my: 'https://api.lazada.com.my/rest',
  ph: 'https://api.lazada.com.ph/rest',
  th: 'https://api.lazada.co.th/rest',
  vn: 'https://api.lazada.vn/rest',
  id: 'https://api.lazada.co.id/rest',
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
  return Array.from(new Uint8Array(signature)).map(byte => byte.toString(16).padStart(2, '0')).join('').toUpperCase()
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

async function lazadaRequest(authInput: unknown, apiPath: string, params: JsonObject = {}, method = 'POST'): Promise<unknown> {
  const auth = customAuthProps<LazadaAuth>(authInput, 'Lazada Open Platform authentication')
  const apiKey = requireText(auth.apiKey, 'Lazada API Key')
  const apiSecret = requireText(auth.apiSecret, 'Lazada API Secret')
  const accessToken = requireText(auth.accessToken, 'Lazada Access Token')
  const baseUrl = REGION_HOSTS[auth.region ?? 'sg']
  const signedParams: Record<string, string> = {
    app_key: apiKey,
    access_token: accessToken,
    sign_method: 'sha256',
    timestamp: String(Date.now()),
  }
  for (const [key, value] of Object.entries(params)) {
    if (!hasValue(value)) continue
    signedParams[key] = typeof value === 'string' ? value : JSON.stringify(value)
  }
  const canonical = Object.keys(signedParams).sort().map(key => `${key}${signedParams[key]}`).join('')
  signedParams.sign = await hmacSha256Hex(apiSecret, `${apiPath}${canonical}`)
  const form = new URLSearchParams(signedParams)
  const response = await fetch(`${baseUrl}${apiPath}`, {
    method,
    headers: {
      Accept: 'application/json',
      ...(method !== 'GET' ? { 'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8' } : {}),
    },
    ...(method !== 'GET' ? { body: form.toString() } : {}),
  })
  const data = await parseResponse(response)
  if (!response.ok) throw new Error(`Lazada Open Platform error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

function queryAction(name: string, displayName: string, description: string, apiPath: string, props: Record<string, any> = {}) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props,
    async run(context) {
      return lazadaRequest(context.auth, apiPath, context.propsValue as JsonObject)
    },
  })
}

const listProductsAction = queryAction('list_products', 'List Products', 'List Lazada products with optional status, offset, and limit filters.', '/products/get', {
  filter: Property.ShortText({ displayName: 'Filter', description: 'Optional Lazada product filter such as live, inactive, deleted, image-missing, or pending.', required: false }),
  offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
})

const getProductAction = queryAction('get_product', 'Get Product', 'Get a Lazada product item by item ID.', '/product/item/get', {
  item_id: Property.ShortText({ displayName: 'Item ID', required: true }),
})

const createProductAction = queryAction('create_product', 'Create Product', 'Create a Lazada product using the documented Product XML payload.', '/product/create', {
  payload: Property.LongText({ displayName: 'Product XML Payload', required: true }),
})

const updateProductAction = queryAction('update_product', 'Update Product', 'Update a Lazada product using the documented Product XML payload.', '/product/update', {
  payload: Property.LongText({ displayName: 'Product XML Payload', required: true }),
})

const updatePriceQuantityAction = queryAction('update_price_quantity', 'Update Price And Quantity', 'Update Lazada SKU price and inventory using the documented XML payload.', '/product/price_quantity/update', {
  payload: Property.LongText({ displayName: 'Price/Quantity XML Payload', required: true }),
})

const listOrdersAction = queryAction('list_orders', 'List Orders', 'List Lazada orders with date, status, pagination, and sorting filters.', '/orders/get', {
  created_after: Property.ShortText({ displayName: 'Created After', description: 'ISO 8601 timestamp.', required: false }),
  updated_after: Property.ShortText({ displayName: 'Updated After', description: 'ISO 8601 timestamp.', required: false }),
  status: Property.ShortText({ displayName: 'Status', required: false }),
  offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
})

const getOrderItemsAction = queryAction('get_order_items', 'Get Order Items', 'Get Lazada order items for a specific order.', '/order/items/get', {
  order_id: Property.ShortText({ displayName: 'Order ID', required: true }),
})

const setReadyToShipAction = queryAction('set_ready_to_ship', 'Set Ready To Ship', 'Mark Lazada order items ready to ship with the documented order item IDs and shipment provider values.', '/order/rts', {
  order_item_ids: Property.ShortText({ displayName: 'Order Item IDs', description: 'Comma-separated Lazada order item IDs.', required: true }),
  delivery_type: Property.ShortText({ displayName: 'Delivery Type', required: false }),
  shipment_provider: Property.ShortText({ displayName: 'Shipment Provider', required: false }),
  tracking_number: Property.ShortText({ displayName: 'Tracking Number', required: false }),
})

const cancelOrderItemAction = queryAction('cancel_order_item', 'Cancel Order Item', 'Cancel a Lazada order item with a documented reason ID.', '/order/cancel', {
  order_item_id: Property.ShortText({ displayName: 'Order Item ID', required: true }),
  reason_id: Property.ShortText({ displayName: 'Reason ID', required: true }),
  reason_detail: Property.LongText({ displayName: 'Reason Detail', required: false }),
})

const orderUpdatedTrigger = createTrigger({
  name: 'order_updated',
  displayName: 'Order Updated',
  description: 'Poll Lazada orders updated since the previous run.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    status: Property.ShortText({ displayName: 'Status Filter', required: false }),
  },
  sampleData: { order_id: '123456789', statuses: ['ready_to_ship'], updated_at: '2026-06-22T00:00:00+08:00' },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const lastPoll = (await context.store.get<string>('lastPoll')) ?? new Date(0).toISOString()
    const now = new Date().toISOString()
    const props = context.propsValue as { status?: string }
    const result = await lazadaRequest(context.auth, '/orders/get', {
      updated_after: lastPoll,
      limit: 100,
      status: props.status,
    }) as { data?: { orders?: unknown[] } }
    await context.store.put('lastPoll', now)
    return result.data?.orders ?? []
  },
})

export const lazada = createPiece({
  displayName: 'Lazada',
  description: 'Manage Lazada Open Platform seller products, price and quantity updates, orders, fulfillment, and cancellations.',
  logoUrl: 'https://weavz.io/integrations/lazada.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'Lazada Open Platform Keys',
    description: 'Use Lazada Open Platform API key, signing secret, seller access token, and regional API host.',
    required: true,
    props: {
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
      apiSecret: PieceAuth.SecretText({ displayName: 'API Secret', required: true }),
      accessToken: PieceAuth.SecretText({ displayName: 'Access Token', required: true }),
      region: Property.StaticDropdown({
        displayName: 'Region',
        required: true,
        defaultValue: 'sg',
        options: { options: [
          { label: 'Singapore', value: 'sg' },
          { label: 'Malaysia', value: 'my' },
          { label: 'Philippines', value: 'ph' },
          { label: 'Thailand', value: 'th' },
          { label: 'Vietnam', value: 'vn' },
          { label: 'Indonesia', value: 'id' },
        ] },
      }),
    },
  }),
  actions: [
    listProductsAction,
    getProductAction,
    createProductAction,
    updateProductAction,
    updatePriceQuantityAction,
    listOrdersAction,
    getOrderItemsAction,
    setReadyToShipAction,
    cancelOrderItemAction,
  ],
  triggers: [orderUpdatedTrigger],
})
