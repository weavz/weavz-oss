import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const PRINTIFY_API_BASE = 'https://api.printify.com/v1'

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

function token(auth: unknown): string {
  return secretTextValue(auth, 'Printify personal access token')
}

function segment(value: string | number): string {
  return encodeURIComponent(String(value))
}

async function printifyRequest(auth: unknown, path: string, options: { method?: string; body?: JsonObject } = {}) {
  const response = await fetch(`${PRINTIFY_API_BASE}${path}`, {
    method: options.method ?? 'GET',
    headers: {
      Authorization: `Bearer ${token(auth)}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Printify API error (${response.status}): ${text}`)
  return data
}

const pageProps = {
  page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  limit: Property.Number({ displayName: 'Limit', description: '1-100 results.', required: false, defaultValue: 50 }),
}

const shopIdProp = Property.ShortText({ displayName: 'Shop ID', description: 'Printify shop ID from List Shops.', required: true })

const listShopsAction = createAction({
  name: 'list_shops',
  displayName: 'List Shops',
  description: 'List shops connected to the Printify account.',
  requireAuth: true,
  props: {},
  async run(context) {
    return printifyRequest(context.auth, '/shops.json')
  },
})

const listCatalogBlueprintsAction = createAction({
  name: 'list_catalog_blueprints',
  displayName: 'List Catalog Blueprints',
  description: 'List Printify catalog blueprints for product discovery.',
  requireAuth: true,
  props: pageProps,
  async run(context) {
    const props = context.propsValue as { page?: number; limit?: number }
    const params = new URLSearchParams()
    params.set('page', String(clamp(props.page, 1, 1, 100000)))
    params.set('limit', String(clamp(props.limit, 50, 1, 100)))
    return printifyRequest(context.auth, `/catalog/blueprints.json${buildQuery(params)}`)
  },
})

const listProductsAction = createAction({
  name: 'list_products',
  displayName: 'List Products',
  description: 'List products in a Printify shop with pagination.',
  requireAuth: true,
  props: { shopId: shopIdProp, ...pageProps },
  async run(context) {
    const props = context.propsValue as { shopId: string; page?: number; limit?: number }
    const params = new URLSearchParams()
    params.set('page', String(clamp(props.page, 1, 1, 100000)))
    params.set('limit', String(clamp(props.limit, 50, 1, 100)))
    return printifyRequest(context.auth, `/shops/${segment(props.shopId)}/products.json${buildQuery(params)}`)
  },
})

const getProductAction = createAction({
  name: 'get_product',
  displayName: 'Get Product',
  description: 'Get a Printify product by ID.',
  requireAuth: true,
  props: {
    shopId: shopIdProp,
    productId: Property.ShortText({ displayName: 'Product ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { shopId: string; productId: string }
    return printifyRequest(context.auth, `/shops/${segment(props.shopId)}/products/${segment(props.productId)}.json`)
  },
})

const createProductAction = createAction({
  name: 'create_product',
  displayName: 'Create Product',
  description: 'Create a Printify product. Provide the Printify product payload with explicit variants, print areas, images, prices, and currency as required by Printify.',
  requireAuth: true,
  props: {
    shopId: shopIdProp,
    product: Property.Json({ displayName: 'Product Payload', description: 'Printify product JSON body.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { shopId: string; product: JsonObject }
    return printifyRequest(context.auth, `/shops/${segment(props.shopId)}/products.json`, { method: 'POST', body: props.product })
  },
})

const publishProductAction = createAction({
  name: 'publish_product',
  displayName: 'Publish Product',
  description: 'Publish a Printify product to its sales channel. Requires a precise product ID.',
  requireAuth: true,
  props: {
    shopId: shopIdProp,
    productId: Property.ShortText({ displayName: 'Product ID', required: true }),
    publish: Property.Json({ displayName: 'Publish Flags', description: 'Publish flags such as title, description, images, variants, tags, and keyFeatures.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { shopId: string; productId: string; publish: JsonObject }
    return printifyRequest(context.auth, `/shops/${segment(props.shopId)}/products/${segment(props.productId)}/publish.json`, { method: 'POST', body: props.publish })
  },
})

const listOrdersAction = createAction({
  name: 'list_orders',
  displayName: 'List Orders',
  description: 'List Printify orders with optional status and date filters.',
  requireAuth: true,
  props: {
    shopId: shopIdProp,
    status: Property.ShortText({ displayName: 'Status', description: 'Optional Printify order status filter.', required: false }),
    createdAtMin: Property.ShortText({ displayName: 'Created At Min', description: 'Optional ISO/date lower bound if supported by your Printify account.', required: false }),
    createdAtMax: Property.ShortText({ displayName: 'Created At Max', description: 'Optional ISO/date upper bound if supported by your Printify account.', required: false }),
    ...pageProps,
  },
  async run(context) {
    const props = context.propsValue as { shopId: string; status?: string; createdAtMin?: string; createdAtMax?: string; page?: number; limit?: number }
    const params = new URLSearchParams()
    params.set('page', String(clamp(props.page, 1, 1, 100000)))
    params.set('limit', String(clamp(props.limit, 50, 1, 100)))
    addOptional(params, 'status', props.status)
    addOptional(params, 'created_at_min', props.createdAtMin)
    addOptional(params, 'created_at_max', props.createdAtMax)
    return printifyRequest(context.auth, `/shops/${segment(props.shopId)}/orders.json${buildQuery(params)}`)
  },
})

const getOrderAction = createAction({
  name: 'get_order',
  displayName: 'Get Order',
  description: 'Get a Printify order by ID.',
  requireAuth: true,
  props: {
    shopId: shopIdProp,
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { shopId: string; orderId: string }
    return printifyRequest(context.auth, `/shops/${segment(props.shopId)}/orders/${segment(props.orderId)}.json`)
  },
})

const createOrderAction = createAction({
  name: 'create_order',
  displayName: 'Create Order',
  description: 'Create a Printify order with explicit line items, shipping method, address, amount, and currency fields in the payload.',
  requireAuth: true,
  props: {
    shopId: shopIdProp,
    order: Property.Json({ displayName: 'Order Payload', description: 'Printify order JSON body.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { shopId: string; order: JsonObject }
    return printifyRequest(context.auth, `/shops/${segment(props.shopId)}/orders.json`, { method: 'POST', body: props.order })
  },
})

const calculateShippingAction = createAction({
  name: 'calculate_shipping',
  displayName: 'Calculate Shipping',
  description: 'Calculate Printify shipping rates for a shop order payload with explicit address, line items, shipping method, amount, and currency fields.',
  requireAuth: true,
  props: {
    shopId: shopIdProp,
    shipping: Property.Json({ displayName: 'Shipping Payload', description: 'Printify shipping calculation JSON body.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { shopId: string; shipping: JsonObject }
    return printifyRequest(context.auth, `/shops/${segment(props.shopId)}/orders/shipping.json`, { method: 'POST', body: props.shipping })
  },
})

const cancelOrderAction = createAction({
  name: 'cancel_order',
  displayName: 'Cancel Order',
  description: 'Cancel a Printify order by precise order ID when Printify still permits cancellation.',
  requireAuth: true,
  props: {
    shopId: shopIdProp,
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
    confirm: Property.Checkbox({ displayName: 'Confirm Cancel', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { shopId: string; orderId: string; confirm?: boolean }
    if (props.confirm !== true) throw new Error('Set Confirm Cancel to true before canceling this order.')
    return printifyRequest(context.auth, `/shops/${segment(props.shopId)}/orders/${segment(props.orderId)}/cancel.json`, { method: 'POST' })
  },
})

const uploadImageAction = createAction({
  name: 'upload_image_from_url',
  displayName: 'Upload Image From URL',
  description: 'Upload artwork to the Printify media library from a URL.',
  requireAuth: true,
  props: {
    fileName: Property.ShortText({ displayName: 'File Name', required: true }),
    url: Property.ShortText({ displayName: 'Image URL', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { fileName: string; url: string }
    return printifyRequest(context.auth, '/uploads/images.json', { method: 'POST', body: { file_name: props.fileName, url: props.url } })
  },
})

function webhookBody(context: { payload: { body: unknown } }): JsonObject {
  return (context.payload.body && typeof context.payload.body === 'object' ? context.payload.body : { body: context.payload.body }) as JsonObject
}

function printifyWebhookTrigger(name: string, displayName: string, topic: string, sampleData: JsonObject) {
  return createTrigger({
    name,
    displayName,
    description: `Receive Printify ${topic} webhook events for a shop.`,
    type: TriggerStrategy.WEBHOOK,
    requireAuth: true,
    props: { shopId: shopIdProp },
    sampleData,
    async onEnable(context) {
      const props = context.propsValue as { shopId: string }
      const result = await printifyRequest(context.auth, `/shops/${segment(props.shopId)}/webhooks.json`, {
        method: 'POST',
        body: { topic, url: context.webhookUrl },
      }) as { id?: string }
      if (result.id) await context.store.put('webhookId', result.id)
    },
    async onDisable(context) {
      const props = context.propsValue as { shopId: string }
      const webhookId = await context.store.get<string>('webhookId')
      if (webhookId) {
        try {
          await printifyRequest(context.auth, `/shops/${segment(props.shopId)}/webhooks/${segment(webhookId)}.json`, { method: 'DELETE' })
        } catch { /* ignore cleanup errors */ }
      }
      await context.store.delete('webhookId')
    },
    async run(context) {
      return [webhookBody(context)]
    },
  })
}

export const printify = createPiece({
  displayName: 'Printify',
  description: 'Print-on-demand catalog, product, order, shipping, and fulfillment operations.',
  logoUrl: 'https://weavz.io/integrations/printify.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: PieceAuth.SecretText({
    displayName: 'Personal Access Token',
    description: 'Printify personal access token for a merchant account.',
    required: true,
  }),
  actions: [
    listShopsAction,
    listCatalogBlueprintsAction,
    listProductsAction,
    getProductAction,
    createProductAction,
    publishProductAction,
    listOrdersAction,
    getOrderAction,
    createOrderAction,
    calculateShippingAction,
    cancelOrderAction,
    uploadImageAction,
  ],
  triggers: [
    printifyWebhookTrigger('order_created', 'Order Created', 'order:created', { topic: 'order:created', id: 'order_123', shop_id: 123 }),
    printifyWebhookTrigger('order_updated', 'Order Updated', 'order:updated', { topic: 'order:updated', id: 'order_123', shop_id: 123 }),
    printifyWebhookTrigger('order_shipment_created', 'Order Shipment Created', 'order:shipment:created', { topic: 'order:shipment:created', id: 'order_123', tracking_number: 'TRACK123' }),
    printifyWebhookTrigger('product_publish_succeeded', 'Product Publish Succeeded', 'product:publish:succeeded', { topic: 'product:publish:succeeded', id: 'product_123' }),
  ],
})
