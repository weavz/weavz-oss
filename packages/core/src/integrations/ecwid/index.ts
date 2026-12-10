import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

async function ecwidRequest(auth: { storeId: string; apiToken: string }, path: string, method = 'GET', body?: Record<string, unknown>) {
  const baseUrl = `https://app.ecwid.com/api/v3/${auth.storeId}`
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${auth.apiToken}`,
      'Content-Type': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Ecwid API error (${response.status}): ${error}`)
  }
  return response.json()
}

const listProductsAction = createAction({
  name: 'list_products',
  displayName: 'List Products',
  description: 'List products in your Ecwid store',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
    keyword: Property.ShortText({ displayName: 'Keyword', description: 'Search products by keyword', required: false }),
    enabled: Property.Checkbox({ displayName: 'Enabled Only', required: false, defaultValue: true }),
  },
  async run(context) {
    const { limit, offset, keyword, enabled } = context.propsValue as unknown as { limit?: number; offset?: number; keyword?: string; enabled?: boolean }
    const auth = context.auth as unknown as { storeId: string; apiToken: string }
    const params = new URLSearchParams()
    params.set('limit', String(limit ?? 100))
    params.set('offset', String(offset ?? 0))
    if (keyword) params.set('keyword', keyword)
    if (enabled !== undefined) params.set('enabled', String(enabled))
    return ecwidRequest(auth, `/products?${params}`)
  },
})

const getProductAction = createAction({
  name: 'get_product',
  displayName: 'Get Product',
  description: 'Get a specific product by ID',
  requireAuth: true,
  props: {
    productId: Property.ShortText({ displayName: 'Product ID', required: true }),
  },
  async run(context) {
    const { productId } = context.propsValue as unknown as { productId: string }
    const auth = context.auth as unknown as { storeId: string; apiToken: string }
    return ecwidRequest(auth, `/products/${productId}`)
  },
})

const listOrdersAction = createAction({
  name: 'list_orders',
  displayName: 'List Orders',
  description: 'List orders in your Ecwid store',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
    fulfillmentStatus: Property.StaticDropdown({
      displayName: 'Fulfillment Status', required: false,
      options: {
        options: [
          { label: 'Awaiting Processing', value: 'AWAITING_PROCESSING' },
          { label: 'Processing', value: 'PROCESSING' },
          { label: 'Shipped', value: 'SHIPPED' },
          { label: 'Delivered', value: 'DELIVERED' },
          { label: 'Will Not Deliver', value: 'WILL_NOT_DELIVER' },
          { label: 'Returned', value: 'RETURNED' },
          { label: 'Ready for Pickup', value: 'READY_FOR_PICKUP' },
        ],
      },
    }),
    createdFrom: Property.ShortText({ displayName: 'Created From', description: 'ISO 8601 date (e.g., 2025-01-01)', required: false }),
  },
  async run(context) {
    const { limit, offset, fulfillmentStatus, createdFrom } = context.propsValue as unknown as {
      limit?: number; offset?: number; fulfillmentStatus?: string; createdFrom?: string
    }
    const auth = context.auth as unknown as { storeId: string; apiToken: string }
    const params = new URLSearchParams()
    params.set('limit', String(limit ?? 100))
    params.set('offset', String(offset ?? 0))
    if (fulfillmentStatus) params.set('fulfillmentStatus', fulfillmentStatus)
    if (createdFrom) params.set('createdFrom', createdFrom)
    return ecwidRequest(auth, `/orders?${params}`)
  },
})

const getOrderAction = createAction({
  name: 'get_order',
  displayName: 'Get Order',
  description: 'Get a specific order by order number',
  requireAuth: true,
  props: {
    orderNumber: Property.ShortText({ displayName: 'Order Number', required: true }),
  },
  async run(context) {
    const { orderNumber } = context.propsValue as unknown as { orderNumber: string }
    const auth = context.auth as unknown as { storeId: string; apiToken: string }
    return ecwidRequest(auth, `/orders/${orderNumber}`)
  },
})

const updateOrderAction = createAction({
  name: 'update_order',
  displayName: 'Update Order',
  description: 'Update an existing order (e.g., change fulfillment status)',
  requireAuth: true,
  props: {
    orderNumber: Property.ShortText({ displayName: 'Order Number', required: true }),
    fulfillmentStatus: Property.StaticDropdown({
      displayName: 'Fulfillment Status', required: false,
      options: {
        options: [
          { label: 'Awaiting Processing', value: 'AWAITING_PROCESSING' },
          { label: 'Processing', value: 'PROCESSING' },
          { label: 'Shipped', value: 'SHIPPED' },
          { label: 'Delivered', value: 'DELIVERED' },
          { label: 'Will Not Deliver', value: 'WILL_NOT_DELIVER' },
          { label: 'Returned', value: 'RETURNED' },
          { label: 'Ready for Pickup', value: 'READY_FOR_PICKUP' },
        ],
      },
    }),
    trackingNumber: Property.ShortText({ displayName: 'Tracking Number', required: false }),
  },
  async run(context) {
    const { orderNumber, fulfillmentStatus, trackingNumber } = context.propsValue as unknown as {
      orderNumber: string; fulfillmentStatus?: string; trackingNumber?: string
    }
    const auth = context.auth as unknown as { storeId: string; apiToken: string }
    const updateData: Record<string, unknown> = {}
    if (fulfillmentStatus) updateData.fulfillmentStatus = fulfillmentStatus
    if (trackingNumber) updateData.trackingNumber = trackingNumber
    return ecwidRequest(auth, `/orders/${orderNumber}`, 'PUT', updateData)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Ecwid API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    const auth = context.auth as unknown as { storeId: string; apiToken: string }
    return ecwidRequest(auth, path, method, body ?? undefined)
  },
})

const newOrderTrigger = createTrigger({
  name: 'new_order',
  displayName: 'New Order',
  description: 'Triggers when a new order is placed in your Ecwid store',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: {
    eventType: 'order.created',
    storeId: 12345,
    entityId: 67890,
    data: {
      orderId: '67890',
      newPaymentStatus: 'PAID',
      newFulfillmentStatus: 'AWAITING_PROCESSING',
    },
  },
  async onEnable(context) {
    const auth = context.auth as unknown as { storeId: string; apiToken: string }
    const webhookUrl = context.webhookUrl
    const response = await ecwidRequest(auth, '/webhooks', 'POST', {
      url: webhookUrl,
      eventType: 'order.created',
    })
    await context.store.put('webhookId', (response as any).id)
  },
  async onDisable(context) {
    const auth = context.auth as unknown as { storeId: string; apiToken: string }
    const webhookId = await context.store.get('webhookId')
    if (webhookId) {
      await ecwidRequest(auth, `/webhooks/${webhookId}`, 'DELETE')
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

export const ecwid = createPiece({
  displayName: 'Ecwid',
  description: 'E-commerce platform for adding online stores to any website',
  logoUrl: 'https://weavz.io/integrations/ecwid.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your Ecwid API credentials',
    required: true,
    props: {
      storeId: Property.ShortText({ displayName: 'Store ID', description: 'Your Ecwid store ID', required: true }),
      apiToken: PieceAuth.SecretText({ displayName: 'API Token', description: 'Ecwid secret API token (Control Panel > Apps > Legacy tokens)', required: true }),
    },
  }),
  actions: [listProductsAction, getProductAction, listOrdersAction, getOrderAction, updateOrderAction, customApiCallAction],
  triggers: [newOrderTrigger],
})
