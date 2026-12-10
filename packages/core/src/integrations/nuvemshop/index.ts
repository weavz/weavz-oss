import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { oauthAccessToken } from '../auth-helpers'

type JsonObject = Record<string, unknown>
type AuthRecord = Record<string, unknown>

function isRecord(value: unknown): value is AuthRecord {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function authProps(auth: unknown): AuthRecord {
  return isRecord(auth) && isRecord(auth.props) ? auth.props : {}
}

function authValue(auth: unknown, key: string): string | undefined {
  if (isRecord(auth) && typeof auth[key] === 'string' && auth[key].trim()) return auth[key].trim()
  const props = authProps(auth)
  if (typeof props[key] === 'string' && props[key].trim()) return props[key].trim()
  return undefined
}

function apiHost(auth: unknown) {
  const host = authValue(auth, 'apiHost') || 'https://api.tiendanube.com'
  return host.replace(/\/+$/, '')
}

function storeId(auth: unknown) {
  const id = authValue(auth, 'storeId') || authValue(auth, 'user_id')
  if (!id) throw new Error('Nuvemshop/Tiendanube Store ID is required. Use the user_id returned by OAuth.')
  return id
}

function userAgent(auth: unknown) {
  return authValue(auth, 'userAgent') || 'Weavz Nuvemshop Integration (support@weavz.io)'
}

function baseUrl(auth: unknown) {
  return `${apiHost(auth)}/2025-03/${encodeURIComponent(storeId(auth))}`
}

function addParam(params: URLSearchParams, key: string, value: unknown) {
  if (value !== undefined && value !== null && value !== '') params.set(key, String(value))
}

function query(params: URLSearchParams) {
  const value = params.toString()
  return value ? `?${value}` : ''
}

async function nuvemshopRequest(auth: unknown, path: string, method = 'GET', body?: JsonObject) {
  const response = await fetch(`${baseUrl(auth)}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${oauthAccessToken(auth, 'Nuvemshop/Tiendanube OAuth access token')}`,
      'User-Agent': userAgent(auth),
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  if (response.status === 204) return { success: true }
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok) throw new Error(`Nuvemshop API error (${response.status}): ${text}`)
  return data
}

function limit(value: unknown, fallback = 50, max = 200) {
  const number = Math.floor(Number(value ?? fallback))
  if (!Number.isFinite(number)) return fallback
  return Math.min(Math.max(number, 1), max)
}

function payloadEvent(body: unknown) {
  if (isRecord(body)) {
    const event = body.event ?? body.topic
    if (typeof event === 'string') return event
  }
  return ''
}

function filteredWebhookEvents(context: { payload: { body: unknown }; propsValue: JsonObject }, defaults?: string[]) {
  const event = payloadEvent(context.payload.body)
  const selectedEvents = Array.isArray(context.propsValue.events) && context.propsValue.events.length
    ? context.propsValue.events.map(String)
    : defaults
  if (selectedEvents?.length && event && !selectedEvents.includes(event)) return []
  return [{ ...(context.payload.body as JsonObject), _dedupe_key: `nuvemshop:${event || 'event'}:${JSON.stringify(context.payload.body).slice(0, 160)}` }]
}

const listProductsAction = createAction({
  name: 'list_products',
  displayName: 'List Products',
  description: 'List Nuvemshop/Tiendanube products with paging and optional updated date filters.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 50 }),
    sinceId: Property.ShortText({ displayName: 'Since ID', required: false }),
    updatedAtMin: Property.ShortText({ displayName: 'Updated At Min', required: false }),
    updatedAtMax: Property.ShortText({ displayName: 'Updated At Max', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const params = new URLSearchParams()
    addParam(params, 'page', props.page ?? 1)
    addParam(params, 'per_page', limit(props.perPage))
    addParam(params, 'since_id', props.sinceId)
    addParam(params, 'updated_at_min', props.updatedAtMin)
    addParam(params, 'updated_at_max', props.updatedAtMax)
    return nuvemshopRequest(context.auth, `/products${query(params)}`)
  },
})

const getProductAction = createAction({
  name: 'get_product',
  displayName: 'Get Product',
  description: 'Get a Nuvemshop/Tiendanube product by product ID.',
  requireAuth: true,
  props: { productId: Property.ShortText({ displayName: 'Product ID', required: true }) },
  async run(context) {
    const { productId } = context.propsValue as { productId: string }
    return nuvemshopRequest(context.auth, `/products/${encodeURIComponent(productId)}`)
  },
})

const createProductAction = createAction({
  name: 'create_product',
  displayName: 'Create Product',
  description: 'Create a Nuvemshop/Tiendanube product using the documented product payload.',
  requireAuth: true,
  props: { product: Property.Json({ displayName: 'Product Payload', required: true }) },
  async run(context) {
    const { product } = context.propsValue as { product: JsonObject }
    return nuvemshopRequest(context.auth, '/products', 'POST', product)
  },
})

const updateProductAction = createAction({
  name: 'update_product',
  displayName: 'Update Product',
  description: 'Update a Nuvemshop/Tiendanube product by product ID.',
  requireAuth: true,
  props: {
    productId: Property.ShortText({ displayName: 'Product ID', required: true }),
    updates: Property.Json({ displayName: 'Product Updates', required: true }),
  },
  async run(context) {
    const { productId, updates } = context.propsValue as { productId: string; updates: JsonObject }
    return nuvemshopRequest(context.auth, `/products/${encodeURIComponent(productId)}`, 'PUT', updates)
  },
})

const deleteProductAction = createAction({
  name: 'delete_product',
  displayName: 'Delete Product',
  description: 'Delete a Nuvemshop/Tiendanube product by product ID.',
  requireAuth: true,
  props: { productId: Property.ShortText({ displayName: 'Product ID', required: true }) },
  async run(context) {
    const { productId } = context.propsValue as { productId: string }
    return nuvemshopRequest(context.auth, `/products/${encodeURIComponent(productId)}`, 'DELETE')
  },
})

const listOrdersAction = createAction({
  name: 'list_orders',
  displayName: 'List Orders',
  description: 'List Nuvemshop/Tiendanube orders with status, date, and pagination filters.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 50 }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    sinceId: Property.ShortText({ displayName: 'Since ID', required: false }),
    createdAtMin: Property.ShortText({ displayName: 'Created At Min', required: false }),
    createdAtMax: Property.ShortText({ displayName: 'Created At Max', required: false }),
    updatedAtMin: Property.ShortText({ displayName: 'Updated At Min', required: false }),
    updatedAtMax: Property.ShortText({ displayName: 'Updated At Max', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const params = new URLSearchParams()
    addParam(params, 'page', props.page ?? 1)
    addParam(params, 'per_page', limit(props.perPage))
    addParam(params, 'status', props.status)
    addParam(params, 'since_id', props.sinceId)
    addParam(params, 'created_at_min', props.createdAtMin)
    addParam(params, 'created_at_max', props.createdAtMax)
    addParam(params, 'updated_at_min', props.updatedAtMin)
    addParam(params, 'updated_at_max', props.updatedAtMax)
    return nuvemshopRequest(context.auth, `/orders${query(params)}`)
  },
})

const getOrderAction = createAction({
  name: 'get_order',
  displayName: 'Get Order',
  description: 'Get a Nuvemshop/Tiendanube order by order ID.',
  requireAuth: true,
  props: { orderId: Property.ShortText({ displayName: 'Order ID', required: true }) },
  async run(context) {
    const { orderId } = context.propsValue as { orderId: string }
    return nuvemshopRequest(context.auth, `/orders/${encodeURIComponent(orderId)}`)
  },
})

const createOrderAction = createAction({
  name: 'create_order',
  displayName: 'Create Order',
  description: 'Create a Nuvemshop/Tiendanube order through the API.',
  requireAuth: true,
  props: { order: Property.Json({ displayName: 'Order Payload', required: true }) },
  async run(context) {
    const { order } = context.propsValue as { order: JsonObject }
    return nuvemshopRequest(context.auth, '/orders', 'POST', order)
  },
})

const updateOrderAction = createAction({
  name: 'update_order',
  displayName: 'Update Order',
  description: 'Update a Nuvemshop/Tiendanube order by order ID.',
  requireAuth: true,
  props: {
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
    updates: Property.Json({ displayName: 'Order Updates', required: true }),
  },
  async run(context) {
    const { orderId, updates } = context.propsValue as { orderId: string; updates: JsonObject }
    return nuvemshopRequest(context.auth, `/orders/${encodeURIComponent(orderId)}`, 'PUT', updates)
  },
})

const payOrderAction = createAction({
  name: 'pay_order',
  displayName: 'Pay Order',
  description: 'Mark or process an order payment through the Nuvemshop/Tiendanube order pay endpoint.',
  requireAuth: true,
  props: {
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
    payload: Property.Json({ displayName: 'Payment Payload', required: false }),
  },
  async run(context) {
    const { orderId, payload } = context.propsValue as { orderId: string; payload?: JsonObject }
    return nuvemshopRequest(context.auth, `/orders/${encodeURIComponent(orderId)}/pay`, 'POST', payload ?? {})
  },
})

const closeOrderAction = createAction({
  name: 'close_order',
  displayName: 'Close Order',
  description: 'Close a Nuvemshop/Tiendanube order.',
  requireAuth: true,
  props: { orderId: Property.ShortText({ displayName: 'Order ID', required: true }) },
  async run(context) {
    const { orderId } = context.propsValue as { orderId: string }
    return nuvemshopRequest(context.auth, `/orders/${encodeURIComponent(orderId)}/close`, 'POST', {})
  },
})

const reopenOrderAction = createAction({
  name: 'reopen_order',
  displayName: 'Reopen Order',
  description: 'Reopen a Nuvemshop/Tiendanube order.',
  requireAuth: true,
  props: { orderId: Property.ShortText({ displayName: 'Order ID', required: true }) },
  async run(context) {
    const { orderId } = context.propsValue as { orderId: string }
    return nuvemshopRequest(context.auth, `/orders/${encodeURIComponent(orderId)}/open`, 'POST', {})
  },
})

const cancelOrderAction = createAction({
  name: 'cancel_order',
  displayName: 'Cancel Order',
  description: 'Cancel a Nuvemshop/Tiendanube order.',
  requireAuth: true,
  props: {
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
    payload: Property.Json({ displayName: 'Cancellation Payload', required: false }),
  },
  async run(context) {
    const { orderId, payload } = context.propsValue as { orderId: string; payload?: JsonObject }
    return nuvemshopRequest(context.auth, `/orders/${encodeURIComponent(orderId)}/cancel`, 'POST', payload ?? {})
  },
})

const listCustomersAction = createAction({
  name: 'list_customers',
  displayName: 'List Customers',
  description: 'List Nuvemshop/Tiendanube customers with pagination.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 50 }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const params = new URLSearchParams()
    addParam(params, 'page', props.page ?? 1)
    addParam(params, 'per_page', limit(props.perPage))
    addParam(params, 'email', props.email)
    return nuvemshopRequest(context.auth, `/customers${query(params)}`)
  },
})

const getCustomerAction = createAction({
  name: 'get_customer',
  displayName: 'Get Customer',
  description: 'Get a Nuvemshop/Tiendanube customer by customer ID.',
  requireAuth: true,
  props: { customerId: Property.ShortText({ displayName: 'Customer ID', required: true }) },
  async run(context) {
    const { customerId } = context.propsValue as { customerId: string }
    return nuvemshopRequest(context.auth, `/customers/${encodeURIComponent(customerId)}`)
  },
})

const listWebhooksAction = createAction({
  name: 'list_webhooks',
  displayName: 'List Webhooks',
  description: 'List Nuvemshop/Tiendanube webhooks.',
  requireAuth: true,
  props: {},
  async run(context) {
    return nuvemshopRequest(context.auth, '/webhooks')
  },
})

const createWebhookAction = createAction({
  name: 'create_webhook',
  displayName: 'Create Webhook',
  description: 'Create a Nuvemshop/Tiendanube webhook subscription.',
  requireAuth: true,
  props: {
    event: Property.ShortText({ displayName: 'Event', description: 'Event name such as order/paid or product/updated.', required: true }),
    url: Property.ShortText({ displayName: 'Webhook URL', required: true }),
  },
  async run(context) {
    const { event, url } = context.propsValue as { event: string; url: string }
    return nuvemshopRequest(context.auth, '/webhooks', 'POST', { event, url })
  },
})

const deleteWebhookAction = createAction({
  name: 'delete_webhook',
  displayName: 'Delete Webhook',
  description: 'Delete a Nuvemshop/Tiendanube webhook by webhook ID.',
  requireAuth: true,
  props: { webhookId: Property.ShortText({ displayName: 'Webhook ID', required: true }) },
  async run(context) {
    const { webhookId } = context.propsValue as { webhookId: string }
    return nuvemshopRequest(context.auth, `/webhooks/${encodeURIComponent(webhookId)}`, 'DELETE')
  },
})

const webhookProps = {
  events: Property.Array({ displayName: 'Events', description: 'Optional event names to allow, such as order/paid or product/updated.', required: false }),
}

function webhookTrigger(name: string, displayName: string, description: string, events: string[]) {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.WEBHOOK,
    requireAuth: false,
    props: webhookProps,
    sampleData: { store_id: 123456, event: events[0], id: 98765 },
    async onEnable(context) {
      await context.store.put('webhookUrl', context.webhookUrl)
    },
    async onDisable(context) {
      await context.store.delete('webhookUrl')
    },
    async run(context) {
      return filteredWebhookEvents(context, events)
    },
  })
}

const orderEventTrigger = webhookTrigger('order_event_received', 'Order Event Received', 'Receive Nuvemshop/Tiendanube order lifecycle webhook events.', [
  'order/created',
  'order/updated',
  'order/paid',
  'order/packed',
  'order/fulfilled',
  'order/cancelled',
  'order/voided',
  'order/edited',
])

const productEventTrigger = webhookTrigger('product_event_received', 'Product Event Received', 'Receive Nuvemshop/Tiendanube product lifecycle webhook events.', [
  'product/created',
  'product/updated',
  'product/deleted',
])

const customerEventTrigger = webhookTrigger('customer_event_received', 'Customer Event Received', 'Receive Nuvemshop/Tiendanube customer lifecycle webhook events.', [
  'customer/created',
  'customer/updated',
  'customer/deleted',
])

const nuvemshopAuth = PieceAuth.OAuth2({
  displayName: 'Nuvemshop OAuth2',
  description: 'Connect the shared Tiendanube/Nuvemshop API with OAuth2. Store ID is the user_id returned by the OAuth token response.',
  required: true,
  props: {
    storeId: Property.ShortText({ displayName: 'Store ID', description: 'The user_id/store_id returned by OAuth.', required: true }),
    apiHost: Property.StaticDropdown({
      displayName: 'API Host',
      required: false,
      defaultValue: 'https://api.tiendanube.com',
      options: { options: [
        { label: 'Tiendanube', value: 'https://api.tiendanube.com' },
        { label: 'Nuvemshop', value: 'https://api.nuvemshop.com.br' },
      ] },
    }),
    userAgent: Property.ShortText({ displayName: 'User Agent', description: 'App name/contact required by Nuvemshop API requests.', required: false }),
  },
  authUrl: 'https://www.tiendanube.com/apps/authorize/token',
  tokenUrl: 'https://www.tiendanube.com/apps/authorize/token',
  scope: [],
} as any)

export const nuvemshop = createPiece({
  displayName: 'Tiendanube / Nuvemshop',
  description: 'Manage the shared Tiendanube and Nuvemshop ecommerce API for products, orders, customers, and webhooks.',
  logoUrl: 'https://weavz.io/integrations/nuvemshop.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: nuvemshopAuth,
  actions: [
    listProductsAction,
    getProductAction,
    createProductAction,
    updateProductAction,
    deleteProductAction,
    listOrdersAction,
    getOrderAction,
    createOrderAction,
    updateOrderAction,
    payOrderAction,
    closeOrderAction,
    reopenOrderAction,
    cancelOrderAction,
    listCustomersAction,
    getCustomerAction,
    listWebhooksAction,
    createWebhookAction,
    deleteWebhookAction,
  ],
  triggers: [orderEventTrigger, productEventTrigger, customerEventTrigger],
})
