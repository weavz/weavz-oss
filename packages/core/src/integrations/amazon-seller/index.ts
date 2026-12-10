import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

// ============================================================================
// Amazon Seller — Amazon Selling Partner API for managing orders, products, and inventory
// ============================================================================

const BASE_URL = 'https://sellingpartnerapi-na.amazon.com'

async function amazonSellerRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'x-amz-access-token': token,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data: any = await response.json()
  if (!response.ok) throw new Error(`Amazon SP-API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const listOrdersAction = createAction({
  name: 'list_orders',
  displayName: 'List Orders',
  description: 'List orders from Amazon Seller Central',
  requireAuth: true,
  props: {
    marketplaceIds: Property.ShortText({ displayName: 'Marketplace IDs', description: 'Comma-separated marketplace IDs (e.g. ATVPDKIKX0DER)', required: true }),
    createdAfter: Property.ShortText({ displayName: 'Created After', description: 'ISO 8601 date', required: false }),
    orderStatuses: Property.ShortText({ displayName: 'Order Statuses', description: 'Comma-separated statuses (e.g. Unshipped,PartiallyShipped)', required: false }),
  },
  async run(context) {
    const { marketplaceIds, createdAfter, orderStatuses } = context.propsValue as any
    const token = context.auth as unknown as string
    const params = new URLSearchParams()
    params.set('MarketplaceIds', marketplaceIds)
    if (createdAfter) params.set('CreatedAfter', createdAfter)
    if (orderStatuses) params.set('OrderStatuses', orderStatuses)
    return amazonSellerRequest(token, `/orders/v0/orders?${params}`)
  },
})

const getOrderAction = createAction({
  name: 'get_order',
  displayName: 'Get Order',
  description: 'Get details of a specific Amazon order',
  requireAuth: true,
  props: {
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
  },
  async run(context) {
    const { orderId } = context.propsValue as any
    const token = context.auth as unknown as string
    return amazonSellerRequest(token, `/orders/v0/orders/${orderId}`)
  },
})

const listProductsAction = createAction({
  name: 'list_products',
  displayName: 'List Products',
  description: 'Search the Amazon catalog for products',
  requireAuth: true,
  props: {
    marketplaceIds: Property.ShortText({ displayName: 'Marketplace IDs', description: 'Comma-separated marketplace IDs', required: true }),
    keywords: Property.ShortText({ displayName: 'Keywords', description: 'Search keywords', required: false }),
  },
  async run(context) {
    const { marketplaceIds, keywords } = context.propsValue as any
    const token = context.auth as unknown as string
    const params = new URLSearchParams()
    params.set('marketplaceIds', marketplaceIds)
    if (keywords) params.set('keywords', keywords)
    return amazonSellerRequest(token, `/catalog/2022-04-01/items?${params}`)
  },
})

const updateInventoryAction = createAction({
  name: 'update_inventory',
  displayName: 'Update Inventory',
  description: 'Update inventory quantity for a product SKU',
  requireAuth: true,
  props: {
    sku: Property.ShortText({ displayName: 'SKU', required: true }),
    quantity: Property.Number({ displayName: 'Quantity', required: true }),
  },
  async run(context) {
    const { sku, quantity } = context.propsValue as any
    const token = context.auth as unknown as string
    return amazonSellerRequest(token, `/fba/inventory/v1/items/${sku}`, 'PUT', { quantity })
  },
})

const getReportAction = createAction({
  name: 'get_report',
  displayName: 'Get Report',
  description: 'Get details of a specific report',
  requireAuth: true,
  props: {
    reportId: Property.ShortText({ displayName: 'Report ID', required: true }),
  },
  async run(context) {
    const { reportId } = context.propsValue as any
    const token = context.auth as unknown as string
    return amazonSellerRequest(token, `/reports/2021-06-30/reports/${reportId}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Amazon Selling Partner API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true, defaultValue: 'GET',
      options: { options: [
        { label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' },
        { label: 'DELETE', value: 'DELETE' },
      ]},
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /orders/v0/orders)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
    queryParams: Property.Object({ displayName: 'Query Parameters', required: false }),
  },
  async run(context) {
    const { method, path, body, queryParams } = context.propsValue as any
    const token = context.auth as unknown as string
    const params = queryParams ? '?' + new URLSearchParams(queryParams).toString() : ''
    return amazonSellerRequest(token, `${path}${params}`, method, body ?? undefined)
  },
})

// --- Triggers ---

const newOrderTrigger = createTrigger({
  name: 'new_order',
  displayName: 'New Order',
  description: 'Triggers when a new order is placed on Amazon',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    marketplaceIds: Property.ShortText({ displayName: 'Marketplace IDs', description: 'Comma-separated marketplace IDs', required: true }),
  },
  sampleData: { payload: { AmazonOrderId: '123-4567890-1234567', OrderStatus: 'Unshipped', PurchaseDate: '2024-01-01T00:00:00Z' } },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const token = context.auth as unknown as string
    const { marketplaceIds } = context.propsValue as any
    const lastPoll = (await context.store.get('lastPoll') as string) || new Date(0).toISOString()
    const params = new URLSearchParams({
      MarketplaceIds: marketplaceIds,
      CreatedAfter: lastPoll,
    })
    const result = await amazonSellerRequest(token, `/orders/v0/orders?${params}`)
    await context.store.put('lastPoll', new Date().toISOString())
    const orders = result?.payload?.Orders || []
    return orders.map((order: Record<string, unknown>) => ({ ...order, _triggerEvent: 'new_order' }))
  },
})

const orderStatusChangedTrigger = createTrigger({
  name: 'order_status_changed',
  displayName: 'Order Status Changed',
  description: 'Triggers when an order status is updated on Amazon',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    marketplaceIds: Property.ShortText({ displayName: 'Marketplace IDs', description: 'Comma-separated marketplace IDs', required: true }),
  },
  sampleData: { payload: { AmazonOrderId: '123-4567890-1234567', OrderStatus: 'Shipped', LastUpdateDate: '2024-01-01T00:00:00Z' } },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const token = context.auth as unknown as string
    const { marketplaceIds } = context.propsValue as any
    const lastPoll = (await context.store.get('lastPoll') as string) || new Date(0).toISOString()
    const params = new URLSearchParams({
      MarketplaceIds: marketplaceIds,
      LastUpdatedAfter: lastPoll,
    })
    const result = await amazonSellerRequest(token, `/orders/v0/orders?${params}`)
    await context.store.put('lastPoll', new Date().toISOString())
    const orders = result?.payload?.Orders || []
    return orders.map((order: Record<string, unknown>) => ({ ...order, _triggerEvent: 'order_status_changed' }))
  },
})

// --- Piece ---

export const amazonSeller = createPiece({
  displayName: 'Amazon Seller',
  description: 'Amazon Selling Partner API for managing orders, products, and inventory',
  logoUrl: 'https://weavz.io/integrations/amazon-seller.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: PieceAuth.SecretText({
    displayName: 'Access Token',
    description: 'Amazon SP-API access token',
    required: true,
  }),
  actions: [
    listOrdersAction, getOrderAction, listProductsAction,
    updateInventoryAction, getReportAction, customApiCallAction,
  ],
  triggers: [newOrderTrigger, orderStatusChangedTrigger],
})
