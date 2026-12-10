import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { oauthAccessToken } from '../auth-helpers'

const BASE_URL = 'https://api.salla.dev/admin/v2'
type JsonObject = Record<string, unknown>

function addParam(params: URLSearchParams, key: string, value: unknown) {
  if (value !== undefined && value !== null && value !== '') params.set(key, String(value))
}

function query(params: URLSearchParams) {
  const value = params.toString()
  return value ? `?${value}` : ''
}

async function sallaRequest(auth: unknown, path: string, method = 'GET', body?: JsonObject) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${oauthAccessToken(auth, 'Salla OAuth access token')}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok) throw new Error(`Salla API error (${response.status}): ${text}`)
  return data
}

function boundedLimit(value: unknown, fallback = 30, max = 100) {
  const number = Math.floor(Number(value ?? fallback))
  if (!Number.isFinite(number)) return fallback
  return Math.min(Math.max(number, 1), max)
}

function webhookEventName(body: unknown): string {
  if (body && typeof body === 'object' && !Array.isArray(body)) {
    const event = (body as JsonObject).event
    if (typeof event === 'string') return event
  }
  return ''
}

function webhookId(body: unknown) {
  if (body && typeof body === 'object' && !Array.isArray(body)) {
    const record = body as JsonObject
    const data = record.data
    if (data && typeof data === 'object' && !Array.isArray(data)) {
      const id = (data as JsonObject).id ?? (data as JsonObject).order_id ?? (data as JsonObject).product_id ?? (data as JsonObject).customer_id
      if (id !== undefined && id !== null) return String(id)
    }
    if (record.id !== undefined && record.id !== null) return String(record.id)
  }
  return String(Date.now())
}

function filteredWebhookEvents(context: { payload: { body: unknown }; propsValue: JsonObject }, defaults?: string[]) {
  const body = context.payload.body
  const props = context.propsValue
  const selectedEvents = Array.isArray(props.events) && props.events.length ? props.events.map(String) : defaults
  const event = webhookEventName(body)
  if (selectedEvents?.length && !selectedEvents.includes(event)) return []
  return [{ ...(body as JsonObject), _dedupe_key: `salla:${event || 'event'}:${webhookId(body)}` }]
}

const listProductsAction = createAction({
  name: 'list_products',
  displayName: 'List Products',
  description: 'List Salla products with optional keyword, status, and pagination filters.',
  requireAuth: true,
  props: {
    keyword: Property.ShortText({ displayName: 'Keyword', required: false }),
    status: Property.ShortText({ displayName: 'Status', description: 'Provider status filter such as sale or hidden when supported by the store.', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 30 }),
    formatLight: Property.Checkbox({ displayName: 'Use Light Response', required: false, defaultValue: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const params = new URLSearchParams()
    addParam(params, 'keyword', props.keyword)
    addParam(params, 'status', props.status)
    addParam(params, 'page', props.page ?? 1)
    addParam(params, 'per_page', boundedLimit(props.perPage))
    if (props.formatLight !== false) params.set('format', 'light')
    return sallaRequest(context.auth, `/products${query(params)}`)
  },
})

const getProductAction = createAction({
  name: 'get_product',
  displayName: 'Get Product',
  description: 'Get a Salla product by product ID.',
  requireAuth: true,
  props: { productId: Property.ShortText({ displayName: 'Product ID', required: true }) },
  async run(context) {
    const { productId } = context.propsValue as { productId: string }
    return sallaRequest(context.auth, `/products/${encodeURIComponent(productId)}`)
  },
})

const getProductBySkuAction = createAction({
  name: 'get_product_by_sku',
  displayName: 'Get Product by SKU',
  description: 'Get Salla product details by SKU.',
  requireAuth: true,
  props: { sku: Property.ShortText({ displayName: 'SKU', required: true }) },
  async run(context) {
    const { sku } = context.propsValue as { sku: string }
    return sallaRequest(context.auth, `/products/sku/${encodeURIComponent(sku)}`)
  },
})

const createProductAction = createAction({
  name: 'create_product',
  displayName: 'Create Product',
  description: 'Create a Salla product. Provide the provider product payload from the Merchant API.',
  requireAuth: true,
  props: {
    product: Property.Json({ displayName: 'Product Payload', description: 'Salla product creation payload.', required: true }),
  },
  async run(context) {
    const { product } = context.propsValue as { product: JsonObject }
    return sallaRequest(context.auth, '/products', 'POST', product)
  },
})

const updateProductAction = createAction({
  name: 'update_product',
  displayName: 'Update Product',
  description: 'Update a Salla product by product ID.',
  requireAuth: true,
  props: {
    productId: Property.ShortText({ displayName: 'Product ID', required: true }),
    updates: Property.Json({ displayName: 'Product Updates', required: true }),
  },
  async run(context) {
    const { productId, updates } = context.propsValue as { productId: string; updates: JsonObject }
    return sallaRequest(context.auth, `/products/${encodeURIComponent(productId)}`, 'PUT', updates)
  },
})

const deleteProductAction = createAction({
  name: 'delete_product',
  displayName: 'Delete Product',
  description: 'Delete a Salla product by product ID.',
  requireAuth: true,
  props: { productId: Property.ShortText({ displayName: 'Product ID', required: true }) },
  async run(context) {
    const { productId } = context.propsValue as { productId: string }
    return sallaRequest(context.auth, `/products/${encodeURIComponent(productId)}`, 'DELETE')
  },
})

const listProductQuantitiesAction = createAction({
  name: 'list_product_quantities',
  displayName: 'List Product Quantities',
  description: 'List Salla product inventory quantities.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 30 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const params = new URLSearchParams()
    addParam(params, 'page', props.page ?? 1)
    addParam(params, 'per_page', boundedLimit(props.perPage))
    return sallaRequest(context.auth, `/products/quantities${query(params)}`)
  },
})

const listOrdersAction = createAction({
  name: 'list_orders',
  displayName: 'List Orders',
  description: 'List Salla orders with optional status, date, and pagination filters.',
  requireAuth: true,
  props: {
    status: Property.ShortText({ displayName: 'Status ID or Slug', required: false }),
    fromDate: Property.ShortText({ displayName: 'From Date', description: 'Provider-supported date filter, usually YYYY-MM-DD.', required: false }),
    toDate: Property.ShortText({ displayName: 'To Date', description: 'Provider-supported date filter, usually YYYY-MM-DD.', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 30 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const params = new URLSearchParams()
    addParam(params, 'status', props.status)
    addParam(params, 'from_date', props.fromDate)
    addParam(params, 'to_date', props.toDate)
    addParam(params, 'page', props.page ?? 1)
    addParam(params, 'per_page', boundedLimit(props.perPage))
    return sallaRequest(context.auth, `/orders${query(params)}`)
  },
})

const getOrderAction = createAction({
  name: 'get_order',
  displayName: 'Get Order',
  description: 'Get a Salla order by order ID.',
  requireAuth: true,
  props: { orderId: Property.ShortText({ displayName: 'Order ID', required: true }) },
  async run(context) {
    const { orderId } = context.propsValue as { orderId: string }
    return sallaRequest(context.auth, `/orders/${encodeURIComponent(orderId)}`)
  },
})

const createExternalOrderAction = createAction({
  name: 'create_external_order',
  displayName: 'Create External Order',
  description: 'Create an external order that happened outside the Salla storefront.',
  requireAuth: true,
  props: { order: Property.Json({ displayName: 'External Order Payload', required: true }) },
  async run(context) {
    const { order } = context.propsValue as { order: JsonObject }
    return sallaRequest(context.auth, '/orders/external', 'POST', order)
  },
})

const orderActionsAction = createAction({
  name: 'perform_order_action',
  displayName: 'Perform Order Action',
  description: 'Perform a Salla order lifecycle action using the Merchant API order actions endpoint.',
  requireAuth: true,
  props: {
    actionName: Property.ShortText({ displayName: 'Action Name', description: 'Action name supported by Salla for the target orders.', required: true }),
    orderIds: Property.Array({ displayName: 'Order IDs', required: true }),
    payload: Property.Json({ displayName: 'Additional Payload', required: false }),
  },
  async run(context) {
    const { actionName, orderIds, payload } = context.propsValue as { actionName: string; orderIds: unknown[]; payload?: JsonObject }
    return sallaRequest(context.auth, '/orders/actions', 'POST', { ...(payload ?? {}), action_name: actionName, order_ids: orderIds })
  },
})

const deleteOrderItemAction = createAction({
  name: 'delete_order_item',
  displayName: 'Delete Order Item',
  description: 'Delete an item from a Salla order by item ID.',
  requireAuth: true,
  props: { itemId: Property.ShortText({ displayName: 'Order Item ID', required: true }) },
  async run(context) {
    const { itemId } = context.propsValue as { itemId: string }
    return sallaRequest(context.auth, `/orders/items/${encodeURIComponent(itemId)}`, 'DELETE')
  },
})

const listCustomersAction = createAction({
  name: 'list_customers',
  displayName: 'List Customers',
  description: 'List Salla customers with optional pagination.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 30 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const params = new URLSearchParams()
    addParam(params, 'page', props.page ?? 1)
    addParam(params, 'per_page', boundedLimit(props.perPage))
    return sallaRequest(context.auth, `/customers${query(params)}`)
  },
})

const getCustomerAction = createAction({
  name: 'get_customer',
  displayName: 'Get Customer',
  description: 'Get a Salla customer by customer ID.',
  requireAuth: true,
  props: { customerId: Property.ShortText({ displayName: 'Customer ID', required: true }) },
  async run(context) {
    const { customerId } = context.propsValue as { customerId: string }
    return sallaRequest(context.auth, `/customers/${encodeURIComponent(customerId)}`)
  },
})

const listWebhookEventsAction = createAction({
  name: 'list_webhook_events',
  displayName: 'List Webhook Events',
  description: 'List Salla webhook event names available for subscription.',
  requireAuth: true,
  props: {},
  async run(context) {
    return sallaRequest(context.auth, '/webhooks/events')
  },
})

const subscribeWebhookAction = createAction({
  name: 'subscribe_webhook',
  displayName: 'Subscribe Webhook',
  description: 'Register or update a Salla webhook subscription URL for a specific event.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    event: Property.ShortText({ displayName: 'Event', description: 'Salla event name such as order.created or product.updated.', required: true }),
    url: Property.ShortText({ displayName: 'Webhook URL', required: true }),
    version: Property.Number({ displayName: 'Webhook Version', required: false, defaultValue: 2 }),
    rule: Property.LongText({ displayName: 'Rule', description: 'Optional Salla conditional webhook rule.', required: false }),
    headers: Property.Json({ displayName: 'Headers', description: 'Optional array of header key/value objects.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return sallaRequest(context.auth, '/webhooks/subscribe', 'POST', {
      name: props.name,
      event: props.event,
      url: props.url,
      version: props.version ?? 2,
      rule: props.rule,
      headers: props.headers,
    })
  },
})

const deactivateWebhookAction = createAction({
  name: 'deactivate_webhook',
  displayName: 'Deactivate Webhook',
  description: 'Deactivate a Salla webhook subscription by webhook ID.',
  requireAuth: true,
  props: { webhookId: Property.ShortText({ displayName: 'Webhook ID', required: true }) },
  async run(context) {
    const { webhookId } = context.propsValue as { webhookId: string }
    return sallaRequest(context.auth, `/webhooks/${encodeURIComponent(webhookId)}`, 'DELETE')
  },
})

const webhookProps = {
  events: Property.Array({ displayName: 'Events', description: 'Optional event names to allow, such as order.created or product.updated.', required: false }),
}

function webhookTrigger(name: string, displayName: string, description: string, events: string[]) {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.WEBHOOK,
    requireAuth: false,
    props: webhookProps,
    sampleData: { event: events[0], data: { id: 123456 }, merchant: { id: 98765 } },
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

const orderWebhookTrigger = webhookTrigger('order_event_received', 'Order Event Received', 'Receive Salla order lifecycle webhook events.', [
  'order.created',
  'order.updated',
  'order.status.updated',
  'order.cancelled',
  'order.shipment.created',
  'order.shipment.updated',
])

const productWebhookTrigger = webhookTrigger('product_event_received', 'Product Event Received', 'Receive Salla product lifecycle webhook events.', [
  'product.created',
  'product.updated',
  'product.deleted',
])

const customerWebhookTrigger = webhookTrigger('customer_event_received', 'Customer Event Received', 'Receive Salla customer lifecycle webhook events.', [
  'customer.created',
  'customer.updated',
  'customer.deleted',
])

const sallaAuth = PieceAuth.OAuth2({
  displayName: 'Salla OAuth2',
  description: 'Connect a Salla merchant store with OAuth2. Configure product, order, customer, and webhook scopes in the Salla Partners portal.',
  required: true,
  authUrl: 'https://accounts.salla.sa/oauth2/auth',
  tokenUrl: 'https://accounts.salla.sa/oauth2/token',
  scope: ['offline_access'],
})

export const salla = createPiece({
  displayName: 'Salla',
  description: 'Manage Salla MENA ecommerce products, inventory, orders, customers, and webhooks.',
  logoUrl: 'https://weavz.io/integrations/salla.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: sallaAuth,
  actions: [
    listProductsAction,
    getProductAction,
    getProductBySkuAction,
    createProductAction,
    updateProductAction,
    deleteProductAction,
    listProductQuantitiesAction,
    listOrdersAction,
    getOrderAction,
    createExternalOrderAction,
    orderActionsAction,
    deleteOrderItemAction,
    listCustomersAction,
    getCustomerAction,
    listWebhookEventsAction,
    subscribeWebhookAction,
    deactivateWebhookAction,
  ],
  triggers: [orderWebhookTrigger, productWebhookTrigger, customerWebhookTrigger],
})
