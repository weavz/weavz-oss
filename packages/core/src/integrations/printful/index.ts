import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const PRINTFUL_API_BASE = 'https://api.printful.com/v2'

function token(auth: unknown): string {
  return secretTextValue(auth, 'Printful private token')
}

function segment(value: string | number): string {
  return encodeURIComponent(String(value))
}

function clamp(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = typeof value === 'number' && Number.isFinite(value) ? Math.floor(value) : fallback
  return Math.min(Math.max(parsed, min), max)
}

function addOptional(params: URLSearchParams, key: string, value: unknown): void {
  if (typeof value === 'string' && value.trim()) params.set(key, value.trim())
  if (typeof value === 'number' && Number.isFinite(value)) params.set(key, String(value))
}

function buildQuery(params: URLSearchParams): string {
  const query = params.toString()
  return query ? `?${query}` : ''
}

function storeHeaders(storeId?: string): Record<string, string> {
  return storeId && storeId.trim() ? { 'X-PF-Store-Id': storeId.trim() } : {}
}

async function printfulRequest(auth: unknown, path: string, options: { method?: string; body?: JsonObject; storeId?: string } = {}) {
  const response = await fetch(`${PRINTFUL_API_BASE}${path}`, {
    method: options.method ?? 'GET',
    headers: {
      Authorization: `Bearer ${token(auth)}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
      ...storeHeaders(options.storeId),
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Printful API error (${response.status}): ${text}`)
  return data
}

const pageProps = {
  limit: Property.Number({ displayName: 'Limit', description: '1-100 results.', required: false, defaultValue: 20 }),
  offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
}

const optionalStoreIdProp = Property.ShortText({
  displayName: 'Store ID',
  description: 'Required when using an account-level Printful token and targeting a specific store.',
  required: false,
})

const listStoresAction = createAction({
  name: 'list_stores',
  displayName: 'List Stores',
  description: 'List Printful stores available to the private token.',
  requireAuth: true,
  props: pageProps,
  async run(context) {
    const props = context.propsValue as { limit?: number; offset?: number }
    const params = new URLSearchParams()
    params.set('limit', String(clamp(props.limit, 20, 1, 100)))
    params.set('offset', String(clamp(props.offset, 0, 0, 1000000)))
    return printfulRequest(context.auth, `/stores${buildQuery(params)}`)
  },
})

const listCatalogProductsAction = createAction({
  name: 'list_catalog_products',
  displayName: 'List Catalog Products',
  description: 'List Printful catalog products with optional category, region, and pagination filters.',
  requireAuth: true,
  props: {
    categoryId: Property.ShortText({ displayName: 'Category ID', required: false }),
    sellingRegionName: Property.ShortText({ displayName: 'Selling Region Name', description: 'Example: usa, europe, brazil.', required: false }),
    ...pageProps,
  },
  async run(context) {
    const props = context.propsValue as { categoryId?: string; sellingRegionName?: string; limit?: number; offset?: number }
    const params = new URLSearchParams()
    params.set('limit', String(clamp(props.limit, 20, 1, 100)))
    params.set('offset', String(clamp(props.offset, 0, 0, 1000000)))
    addOptional(params, 'category_id', props.categoryId)
    addOptional(params, 'selling_region_name', props.sellingRegionName)
    return printfulRequest(context.auth, `/catalog-products${buildQuery(params)}`)
  },
})

const getCatalogProductAction = createAction({
  name: 'get_catalog_product',
  displayName: 'Get Catalog Product',
  description: 'Get Printful catalog product details by product ID.',
  requireAuth: true,
  props: { productId: Property.ShortText({ displayName: 'Product ID', required: true }) },
  async run(context) {
    const props = context.propsValue as { productId: string }
    return printfulRequest(context.auth, `/catalog-products/${segment(props.productId)}`)
  },
})

const listCatalogVariantsAction = createAction({
  name: 'list_catalog_variants',
  displayName: 'List Catalog Variants',
  description: 'List Printful catalog variants for a product.',
  requireAuth: true,
  props: {
    productId: Property.ShortText({ displayName: 'Product ID', required: true }),
    ...pageProps,
  },
  async run(context) {
    const props = context.propsValue as { productId: string; limit?: number; offset?: number }
    const params = new URLSearchParams()
    params.set('limit', String(clamp(props.limit, 20, 1, 100)))
    params.set('offset', String(clamp(props.offset, 0, 0, 1000000)))
    return printfulRequest(context.auth, `/catalog-products/${segment(props.productId)}/catalog-variants${buildQuery(params)}`)
  },
})

const listOrdersAction = createAction({
  name: 'list_orders',
  displayName: 'List Orders',
  description: 'List Printful orders for a store or account token.',
  requireAuth: true,
  props: {
    storeId: optionalStoreIdProp,
    status: Property.ShortText({ displayName: 'Status', description: 'Optional Printful order status filter.', required: false }),
    ...pageProps,
  },
  async run(context) {
    const props = context.propsValue as { storeId?: string; status?: string; limit?: number; offset?: number }
    const params = new URLSearchParams()
    params.set('limit', String(clamp(props.limit, 20, 1, 100)))
    params.set('offset', String(clamp(props.offset, 0, 0, 1000000)))
    addOptional(params, 'status', props.status)
    return printfulRequest(context.auth, `/orders${buildQuery(params)}`, { storeId: props.storeId })
  },
})

const getOrderAction = createAction({
  name: 'get_order',
  displayName: 'Get Order',
  description: 'Get a Printful order by ID.',
  requireAuth: true,
  props: {
    storeId: optionalStoreIdProp,
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { storeId?: string; orderId: string }
    return printfulRequest(context.auth, `/orders/${segment(props.orderId)}`, { storeId: props.storeId })
  },
})

const createOrderAction = createAction({
  name: 'create_order',
  displayName: 'Create Draft Order',
  description: 'Create a draft Printful order with explicit recipient, currency, and item design fields. Confirmation is a separate action.',
  requireAuth: true,
  props: {
    storeId: optionalStoreIdProp,
    order: Property.Json({ displayName: 'Order Payload', description: 'Printful v2 order JSON body.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { storeId?: string; order: JsonObject }
    return printfulRequest(context.auth, '/orders', { method: 'POST', body: props.order, storeId: props.storeId })
  },
})

const updateOrderAction = createAction({
  name: 'update_order',
  displayName: 'Update Draft Order',
  description: 'Patch a draft or failed Printful order by precise order ID.',
  requireAuth: true,
  props: {
    storeId: optionalStoreIdProp,
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
    patch: Property.Json({ displayName: 'Order Patch', description: 'Printful v2 PATCH body.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { storeId?: string; orderId: string; patch: JsonObject }
    return printfulRequest(context.auth, `/orders/${segment(props.orderId)}`, { method: 'PATCH', body: props.patch, storeId: props.storeId })
  },
})

const confirmOrderAction = createAction({
  name: 'confirm_order',
  displayName: 'Confirm Order',
  description: 'Confirm a draft or failed Printful order and initiate fulfillment. Requires precise order ID and explicit confirmation.',
  requireAuth: true,
  props: {
    storeId: optionalStoreIdProp,
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
    confirm: Property.Checkbox({ displayName: 'Confirm Fulfillment', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { storeId?: string; orderId: string; confirm?: boolean }
    if (props.confirm !== true) throw new Error('Set Confirm Fulfillment to true before confirming this order.')
    return printfulRequest(context.auth, `/orders/${segment(props.orderId)}/confirm`, { method: 'POST', storeId: props.storeId })
  },
})

const cancelOrderAction = createAction({
  name: 'cancel_order',
  displayName: 'Cancel Order',
  description: 'Cancel a Printful order by precise order ID when Printful permits cancellation.',
  requireAuth: true,
  props: {
    storeId: optionalStoreIdProp,
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
    confirm: Property.Checkbox({ displayName: 'Confirm Cancel', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { storeId?: string; orderId: string; confirm?: boolean }
    if (props.confirm !== true) throw new Error('Set Confirm Cancel to true before canceling this order.')
    return printfulRequest(context.auth, `/orders/${segment(props.orderId)}/cancel`, { method: 'POST', storeId: props.storeId })
  },
})

const calculateShippingRatesAction = createAction({
  name: 'calculate_shipping_rates',
  displayName: 'Calculate Shipping Rates',
  description: 'Calculate Printful shipping rates with explicit recipient address, catalog variant quantities, and currency.',
  requireAuth: true,
  props: {
    storeId: optionalStoreIdProp,
    shipping: Property.Json({ displayName: 'Shipping Rates Payload', description: 'Printful v2 shipping rates JSON body.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { storeId?: string; shipping: JsonObject }
    return printfulRequest(context.auth, '/shipping-rates', { method: 'POST', body: props.shipping, storeId: props.storeId })
  },
})

const listShipmentsAction = createAction({
  name: 'list_order_shipments',
  displayName: 'List Order Shipments',
  description: 'List shipments, tracking, and delivery estimates for a Printful order.',
  requireAuth: true,
  props: {
    storeId: optionalStoreIdProp,
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
    ...pageProps,
  },
  async run(context) {
    const props = context.propsValue as { storeId?: string; orderId: string; limit?: number; offset?: number }
    const params = new URLSearchParams()
    params.set('limit', String(clamp(props.limit, 20, 1, 100)))
    params.set('offset', String(clamp(props.offset, 0, 0, 1000000)))
    return printfulRequest(context.auth, `/orders/${segment(props.orderId)}/shipments${buildQuery(params)}`, { storeId: props.storeId })
  },
})

const createOrderEstimationAction = createAction({
  name: 'create_order_estimation',
  displayName: 'Create Order Estimation',
  description: 'Start an asynchronous Printful order cost estimation with explicit recipient, items, amounts, and currency.',
  requireAuth: true,
  props: {
    storeId: optionalStoreIdProp,
    estimation: Property.Json({ displayName: 'Estimation Payload', description: 'Printful v2 order estimation JSON body.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { storeId?: string; estimation: JsonObject }
    return printfulRequest(context.auth, '/order-estimation-tasks', { method: 'POST', body: props.estimation, storeId: props.storeId })
  },
})

const getOrderEstimationAction = createAction({
  name: 'get_order_estimation',
  displayName: 'Get Order Estimation',
  description: 'Get a Printful order estimation task by task ID.',
  requireAuth: true,
  props: {
    storeId: optionalStoreIdProp,
    taskId: Property.ShortText({ displayName: 'Task ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { storeId?: string; taskId: string }
    const params = new URLSearchParams()
    params.set('id', props.taskId)
    return printfulRequest(context.auth, `/order-estimation-tasks${buildQuery(params)}`, { storeId: props.storeId })
  },
})

function webhookBody(context: { payload: { body: unknown } }): JsonObject {
  return (context.payload.body && typeof context.payload.body === 'object' ? context.payload.body : { body: context.payload.body }) as JsonObject
}

function printfulWebhookTrigger(name: string, displayName: string, eventType: string, sampleData: JsonObject) {
  return createTrigger({
    name,
    displayName,
    description: `Receive Printful ${eventType} webhook events for a store.`,
    type: TriggerStrategy.WEBHOOK,
    requireAuth: true,
    props: {
      storeId: optionalStoreIdProp,
      params: Property.Json({ displayName: 'Event Params', description: 'Optional Printful event params. Use [] for most order/shipment events.', required: false }),
    },
    sampleData,
    async onEnable(context) {
      const props = context.propsValue as { storeId?: string; params?: unknown[] }
      await printfulRequest(context.auth, `/webhooks/${segment(eventType)}`, {
        method: 'POST',
        storeId: props.storeId,
        body: { type: eventType, url: context.webhookUrl, params: Array.isArray(props.params) ? props.params : [] },
      })
    },
    async onDisable(context) {
      const props = context.propsValue as { storeId?: string }
      try {
        await printfulRequest(context.auth, `/webhooks/${segment(eventType)}`, { method: 'DELETE', storeId: props.storeId })
      } catch { /* ignore cleanup errors */ }
    },
    async run(context) {
      return [webhookBody(context)]
    },
  })
}

export const printful = createPiece({
  displayName: 'Printful',
  description: 'Print-on-demand catalog, order, shipping, estimation, and fulfillment operations.',
  logoUrl: 'https://weavz.io/integrations/printful.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: PieceAuth.SecretText({
    displayName: 'Private Token',
    description: 'Printful private token from the Printful Developers portal.',
    required: true,
  }),
  actions: [
    listStoresAction,
    listCatalogProductsAction,
    getCatalogProductAction,
    listCatalogVariantsAction,
    listOrdersAction,
    getOrderAction,
    createOrderAction,
    updateOrderAction,
    confirmOrderAction,
    cancelOrderAction,
    calculateShippingRatesAction,
    listShipmentsAction,
    createOrderEstimationAction,
    getOrderEstimationAction,
  ],
  triggers: [
    printfulWebhookTrigger('order_created', 'Order Created', 'order_created', { type: 'order_created', order: { id: 123, status: 'draft' } }),
    printfulWebhookTrigger('order_updated', 'Order Updated', 'order_updated', { type: 'order_updated', order: { id: 123, status: 'fulfilled' } }),
    printfulWebhookTrigger('shipment_sent', 'Shipment Sent', 'shipment_sent', { type: 'shipment_sent', shipment: { tracking_number: 'TRACK123' } }),
    printfulWebhookTrigger('order_canceled', 'Order Canceled', 'order_canceled', { type: 'order_canceled', order: { id: 123, status: 'canceled' } }),
  ],
})
