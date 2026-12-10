import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

const BASE_URL = 'https://api.zid.sa/v1'
type JsonObject = Record<string, unknown>
type ZidAuth = { authorizationToken: string; managerToken: string; storeId?: string; acceptLanguage?: string }

function addParam(params: URLSearchParams, key: string, value: unknown) {
  if (value !== undefined && value !== null && value !== '') params.set(key, String(value))
}

function query(params: URLSearchParams) {
  const value = params.toString()
  return value ? `?${value}` : ''
}

function authValues(auth: unknown): ZidAuth {
  const props = customAuthProps<ZidAuth>(auth, 'Zid authentication')
  if (!props.authorizationToken || !props.managerToken) throw new Error('Zid Authorization token and X-Manager-Token are required.')
  return props
}

async function zidRequest(auth: unknown, path: string, method = 'GET', body?: JsonObject) {
  const values = authValues(auth)
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      Authorization: values.authorizationToken,
      'X-Manager-Token': values.managerToken,
      'Access-Token': values.managerToken,
      ...(values.storeId ? { 'Store-Id': values.storeId } : {}),
      Role: 'Manager',
      'Accept-Language': values.acceptLanguage || 'en',
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok) throw new Error(`Zid API error (${response.status}): ${text}`)
  return data
}

function bounded(value: unknown, fallback = 15, max = 100) {
  const number = Math.floor(Number(value ?? fallback))
  if (!Number.isFinite(number)) return fallback
  return Math.min(Math.max(number, 1), max)
}

function eventValue(body: unknown) {
  if (body && typeof body === 'object' && !Array.isArray(body)) {
    const record = body as JsonObject
    const event = record.event ?? record.type ?? record.name
    if (typeof event === 'string') return event
  }
  return ''
}

function filteredWebhookEvents(context: { payload: { body: unknown }; propsValue: JsonObject }, defaults?: string[]) {
  const body = context.payload.body
  const selectedEvents = Array.isArray(context.propsValue.events) && context.propsValue.events.length
    ? context.propsValue.events.map(String)
    : defaults
  const event = eventValue(body)
  if (selectedEvents?.length && event && !selectedEvents.includes(event)) return []
  return [{ ...(body as JsonObject), _dedupe_key: `zid:${event || 'event'}:${JSON.stringify(body).slice(0, 160)}` }]
}

const listProductsAction = createAction({
  name: 'list_products',
  displayName: 'List Products',
  description: 'List Zid store products with pagination and optional filters.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 15 }),
    search: Property.ShortText({ displayName: 'Search', required: false }),
    categoryId: Property.ShortText({ displayName: 'Category ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const params = new URLSearchParams()
    addParam(params, 'page', props.page ?? 1)
    addParam(params, 'per_page', bounded(props.perPage))
    addParam(params, 'search', props.search)
    addParam(params, 'category_id', props.categoryId)
    return zidRequest(context.auth, `/products${query(params)}`)
  },
})

const getProductAction = createAction({
  name: 'get_product',
  displayName: 'Get Product',
  description: 'Get a Zid product by product ID.',
  requireAuth: true,
  props: { productId: Property.ShortText({ displayName: 'Product ID', required: true }) },
  async run(context) {
    const { productId } = context.propsValue as { productId: string }
    return zidRequest(context.auth, `/products/${encodeURIComponent(productId)}/`)
  },
})

const createProductAction = createAction({
  name: 'create_product',
  displayName: 'Create Product',
  description: 'Create a Zid product using the documented product payload.',
  requireAuth: true,
  props: { product: Property.Json({ displayName: 'Product Payload', required: true }) },
  async run(context) {
    const { product } = context.propsValue as { product: JsonObject }
    return zidRequest(context.auth, '/products/', 'POST', product)
  },
})

const updateProductAction = createAction({
  name: 'update_product',
  displayName: 'Update Product',
  description: 'Update a Zid product by product ID.',
  requireAuth: true,
  props: {
    productId: Property.ShortText({ displayName: 'Product ID', required: true }),
    updates: Property.Json({ displayName: 'Product Updates', required: true }),
  },
  async run(context) {
    const { productId, updates } = context.propsValue as { productId: string; updates: JsonObject }
    return zidRequest(context.auth, `/products/${encodeURIComponent(productId)}/`, 'PATCH', updates)
  },
})

const deleteProductAction = createAction({
  name: 'delete_product',
  displayName: 'Delete Product',
  description: 'Delete a Zid product by product ID.',
  requireAuth: true,
  props: { productId: Property.ShortText({ displayName: 'Product ID', required: true }) },
  async run(context) {
    const { productId } = context.propsValue as { productId: string }
    return zidRequest(context.auth, `/products/${encodeURIComponent(productId)}/`, 'DELETE')
  },
})

const listCategoriesAction = createAction({
  name: 'list_categories',
  displayName: 'List Categories',
  description: 'List Zid product categories.',
  requireAuth: true,
  props: {},
  async run(context) {
    return zidRequest(context.auth, '/managers/store/categories')
  },
})

const listOrdersAction = createAction({
  name: 'list_orders',
  displayName: 'List Orders',
  description: 'List Zid orders with pagination and optional status filters.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 15 }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    fromDate: Property.ShortText({ displayName: 'From Date', required: false }),
    toDate: Property.ShortText({ displayName: 'To Date', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const params = new URLSearchParams()
    addParam(params, 'page', props.page ?? 1)
    addParam(params, 'per_page', bounded(props.perPage))
    addParam(params, 'status', props.status)
    addParam(params, 'from_date', props.fromDate)
    addParam(params, 'to_date', props.toDate)
    return zidRequest(context.auth, `/managers/store/orders${query(params)}`)
  },
})

const getOrderAction = createAction({
  name: 'get_order',
  displayName: 'Get Order',
  description: 'Get a Zid order by order ID.',
  requireAuth: true,
  props: { orderId: Property.ShortText({ displayName: 'Order ID', required: true }) },
  async run(context) {
    const { orderId } = context.propsValue as { orderId: string }
    return zidRequest(context.auth, `/managers/store/orders/${encodeURIComponent(orderId)}`)
  },
})

const updateOrderAction = createAction({
  name: 'update_order',
  displayName: 'Update Order',
  description: 'Update a Zid order by order ID using a documented order update payload.',
  requireAuth: true,
  props: {
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
    updates: Property.Json({ displayName: 'Order Updates', required: true }),
  },
  async run(context) {
    const { orderId, updates } = context.propsValue as { orderId: string; updates: JsonObject }
    return zidRequest(context.auth, `/managers/store/orders/${encodeURIComponent(orderId)}`, 'PATCH', updates)
  },
})

const listCustomersAction = createAction({
  name: 'list_customers',
  displayName: 'List Customers',
  description: 'List Zid store customers with pagination and filters.',
  requireAuth: true,
  props: {
    after: Property.Number({ displayName: 'After Cursor', required: false, defaultValue: 0 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 15 }),
    search: Property.ShortText({ displayName: 'Search', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const params = new URLSearchParams()
    addParam(params, 'after', props.after ?? 0)
    addParam(params, 'per_page', bounded(props.perPage))
    addParam(params, 'search', props.search)
    return zidRequest(context.auth, `/managers/store/customers${query(params)}`)
  },
})

const getCustomerAction = createAction({
  name: 'get_customer',
  displayName: 'Get Customer',
  description: 'Get a Zid customer by customer ID.',
  requireAuth: true,
  props: { customerId: Property.ShortText({ displayName: 'Customer ID', required: true }) },
  async run(context) {
    const { customerId } = context.propsValue as { customerId: string }
    return zidRequest(context.auth, `/managers/store/customers/${encodeURIComponent(customerId)}`)
  },
})

const listWebhooksAction = createAction({
  name: 'list_webhooks',
  displayName: 'List Webhooks',
  description: 'List Zid webhook subscriptions for the connected store.',
  requireAuth: true,
  props: {},
  async run(context) {
    return zidRequest(context.auth, '/managers/webhooks')
  },
})

const createWebhookAction = createAction({
  name: 'create_webhook',
  displayName: 'Create Webhook',
  description: 'Create a Zid webhook subscription for an event and target URL.',
  requireAuth: true,
  props: {
    event: Property.ShortText({ displayName: 'Event', description: 'Zid webhook event name.', required: true }),
    url: Property.ShortText({ displayName: 'Webhook URL', required: true }),
    payload: Property.Json({ displayName: 'Additional Payload', required: false }),
  },
  async run(context) {
    const { event, url, payload } = context.propsValue as { event: string; url: string; payload?: JsonObject }
    return zidRequest(context.auth, '/managers/webhooks', 'POST', { ...(payload ?? {}), event, target_url: url })
  },
})

const deleteWebhookAction = createAction({
  name: 'delete_webhook',
  displayName: 'Delete Webhook',
  description: 'Delete a Zid webhook subscription by webhook ID.',
  requireAuth: true,
  props: { webhookId: Property.ShortText({ displayName: 'Webhook ID', required: true }) },
  async run(context) {
    const { webhookId } = context.propsValue as { webhookId: string }
    return zidRequest(context.auth, `/managers/webhooks/${encodeURIComponent(webhookId)}`, 'DELETE')
  },
})

const webhookProps = {
  events: Property.Array({ displayName: 'Events', description: 'Optional Zid event names to allow.', required: false }),
}

function webhookTrigger(name: string, displayName: string, description: string, events: string[]) {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.WEBHOOK,
    requireAuth: false,
    props: webhookProps,
    sampleData: { event: events[0], data: { id: 1234 } },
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

const orderEventTrigger = webhookTrigger('order_event_received', 'Order Event Received', 'Receive Zid order lifecycle webhook events.', ['order.create', 'order.update', 'order.status.update'])
const productEventTrigger = webhookTrigger('product_event_received', 'Product Event Received', 'Receive Zid product lifecycle webhook events.', ['product.create', 'product.update', 'product.delete'])
const customerEventTrigger = webhookTrigger('customer_event_received', 'Customer Event Received', 'Receive Zid customer lifecycle webhook events.', ['customer.create', 'customer.update', 'customer.delete'])

export const zid = createPiece({
  displayName: 'Zid',
  description: 'Manage Zid MENA ecommerce products, categories, orders, customers, and webhooks.',
  logoUrl: 'https://weavz.io/integrations/zid.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'Zid API Tokens',
    description: 'Use Zid-issued Authorization and X-Manager-Token values from the app authorization flow. No OAuth client credentials are stored here.',
    required: true,
    props: {
      authorizationToken: PieceAuth.SecretText({ displayName: 'Authorization Header Value', description: 'Full Authorization header value from Zid, for example Bearer <token>.', required: true }),
      managerToken: PieceAuth.SecretText({ displayName: 'X-Manager-Token', description: 'Store manager token issued by Zid for store-specific resources.', required: true }),
      storeId: Property.ShortText({ displayName: 'Store ID', description: 'Required by Zid manager product APIs.', required: false }),
      acceptLanguage: Property.ShortText({ displayName: 'Accept Language', required: false, defaultValue: 'en' }),
    },
  }),
  actions: [
    listProductsAction,
    getProductAction,
    createProductAction,
    updateProductAction,
    deleteProductAction,
    listCategoriesAction,
    listOrdersAction,
    getOrderAction,
    updateOrderAction,
    listCustomersAction,
    getCustomerAction,
    listWebhooksAction,
    createWebhookAction,
    deleteWebhookAction,
  ],
  triggers: [orderEventTrigger, productEventTrigger, customerEventTrigger],
})
