import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { oauthAccessToken } from '../auth-helpers'

type JsonObject = Record<string, unknown>
const API_BASE_URL = 'https://marketplace.walmartapis.com/v3'

function hasValue(value: unknown): boolean { return value !== undefined && value !== null && value !== '' }
function addQuery(path: string, values: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(values)) if (hasValue(value)) params.set(key, String(value))
  const query = params.toString()
  return query ? `${path}?${query}` : path
}
function correlationId(): string { return `weavz-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}` }
async function parseResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: true, status: response.status }
  try { return JSON.parse(text) } catch { return { body: text } }
}
async function walmartRequest(authInput: unknown, path: string, method = 'GET', body?: unknown): Promise<unknown> {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    method,
    headers: {
      'WM_SEC.ACCESS_TOKEN': oauthAccessToken(authInput, 'Walmart Marketplace access token'),
      'WM_QOS.CORRELATION_ID': correlationId(),
      'WM_SVC.NAME': 'Walmart Marketplace',
      Accept: 'application/json',
      ...(body !== undefined && method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await parseResponse(response)
  if (!response.ok) throw new Error(`Walmart Marketplace API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

const listReleasedOrdersAction = createAction({
  name: 'list_released_orders',
  displayName: 'List Released Orders',
  description: 'List Walmart Marketplace released orders ready for seller acknowledgement.',
  requireAuth: true,
  props: {
    createdStartDate: Property.ShortText({ displayName: 'Created Start Date', required: true }),
    createdEndDate: Property.ShortText({ displayName: 'Created End Date', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    nextCursor: Property.ShortText({ displayName: 'Next Cursor', required: false }),
  },
  async run(context) { return walmartRequest(context.auth, addQuery('/orders/released', context.propsValue as JsonObject)) },
})
const listOrdersAction = createAction({
  name: 'list_orders',
  displayName: 'List Orders',
  description: 'List Walmart Marketplace orders with date, status, and cursor filters.',
  requireAuth: true,
  props: {
    createdStartDate: Property.ShortText({ displayName: 'Created Start Date', required: false }),
    createdEndDate: Property.ShortText({ displayName: 'Created End Date', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    nextCursor: Property.ShortText({ displayName: 'Next Cursor', required: false }),
  },
  async run(context) { return walmartRequest(context.auth, addQuery('/orders', context.propsValue as JsonObject)) },
})
const getOrderAction = createAction({
  name: 'get_order',
  displayName: 'Get Order',
  description: 'Get a Walmart Marketplace order by purchase order ID.',
  requireAuth: true,
  props: { purchaseOrderId: Property.ShortText({ displayName: 'Purchase Order ID', required: true }) },
  async run(context) {
    const { purchaseOrderId } = context.propsValue as { purchaseOrderId: string }
    return walmartRequest(context.auth, `/orders/${encodeURIComponent(purchaseOrderId)}`)
  },
})
function orderLifecycleAction(name: string, displayName: string, suffix: string, description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: { purchaseOrderId: Property.ShortText({ displayName: 'Purchase Order ID', required: true }), payload: Property.Json({ displayName: 'Payload', required: false }) },
    async run(context) {
      const { purchaseOrderId, payload } = context.propsValue as { purchaseOrderId: string; payload?: JsonObject }
      return walmartRequest(context.auth, `/orders/${encodeURIComponent(purchaseOrderId)}/${suffix}`, 'POST', payload ?? {})
    },
  })
}
const acknowledgeOrderAction = orderLifecycleAction('acknowledge_order', 'Acknowledge Order', 'acknowledge', 'Acknowledge a Walmart Marketplace released order.')
const shipOrderLinesAction = orderLifecycleAction('ship_order_lines', 'Ship Order Lines', 'shipping', 'Update Walmart Marketplace order lines as shipped with carrier, tracking, and line details.')
const cancelOrderLinesAction = orderLifecycleAction('cancel_order_lines', 'Cancel Order Lines', 'cancel', 'Cancel Walmart Marketplace order lines with documented cancellation reasons.')
const refundOrderLinesAction = orderLifecycleAction('refund_order_lines', 'Refund Order Lines', 'refund', 'Refund Walmart Marketplace order lines with documented refund payloads.')

const listItemsAction = createAction({
  name: 'list_items',
  displayName: 'List Items',
  description: 'List Walmart Marketplace items with offset pagination.',
  requireAuth: true,
  props: { limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }), offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }) },
  async run(context) { return walmartRequest(context.auth, addQuery('/items', context.propsValue as JsonObject)) },
})
const getItemAction = createAction({
  name: 'get_item',
  displayName: 'Get Item',
  description: 'Get a Walmart Marketplace item by SKU.',
  requireAuth: true,
  props: { sku: Property.ShortText({ displayName: 'SKU', required: true }) },
  async run(context) {
    const { sku } = context.propsValue as { sku: string }
    return walmartRequest(context.auth, `/items/${encodeURIComponent(sku)}`)
  },
})
const updateInventoryAction = createAction({
  name: 'update_inventory',
  displayName: 'Update Inventory',
  description: 'Update Walmart Marketplace inventory for a SKU.',
  requireAuth: true,
  props: { sku: Property.ShortText({ displayName: 'SKU', required: true }), inventory: Property.Json({ displayName: 'Inventory Payload', required: true }) },
  async run(context) {
    const { sku, inventory } = context.propsValue as { sku: string; inventory: JsonObject }
    return walmartRequest(context.auth, `/inventory?sku=${encodeURIComponent(sku)}`, 'PUT', inventory)
  },
})
const updatePriceAction = createAction({
  name: 'update_price',
  displayName: 'Update Price',
  description: 'Update Walmart Marketplace price for a SKU.',
  requireAuth: true,
  props: { sku: Property.ShortText({ displayName: 'SKU', required: true }), price: Property.Json({ displayName: 'Price Payload', required: true }) },
  async run(context) {
    const { sku, price } = context.propsValue as { sku: string; price: JsonObject }
    return walmartRequest(context.auth, `/price?sku=${encodeURIComponent(sku)}`, 'PUT', price)
  },
})

const orderUpdatedTrigger = createTrigger({
  name: 'order_updated',
  displayName: 'Order Updated',
  description: 'Poll Walmart Marketplace orders created since the previous run.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: { status: Property.ShortText({ displayName: 'Status', required: false }) },
  sampleData: { purchaseOrderId: '123456789', orderDate: 1782086400000, status: 'Created' },
  async onEnable(context) { await context.store.put('lastPoll', new Date().toISOString()) },
  async onDisable(context) { await context.store.delete('lastPoll') },
  async run(context) {
    const lastPoll = (await context.store.get<string>('lastPoll')) ?? new Date(0).toISOString()
    const now = new Date().toISOString()
    const props = context.propsValue as { status?: string }
    const result = await walmartRequest(context.auth, addQuery('/orders', { createdStartDate: lastPoll, createdEndDate: now, status: props.status, limit: 100 })) as { list?: { elements?: { order?: unknown[] } }; elements?: { order?: unknown[] } }
    await context.store.put('lastPoll', now)
    return result.list?.elements?.order ?? result.elements?.order ?? []
  },
})

const walmartMarketplaceAuth = PieceAuth.OAuth2({
  displayName: 'Walmart Marketplace OAuth2',
  description: 'Connect Walmart Marketplace with OAuth2 client credentials. Configure the Marketplace API keys as a Weavz OAuth app.',
  required: true,
  props: {},
  authUrl: 'https://marketplace.walmartapis.com',
  tokenUrl: 'https://marketplace.walmartapis.com/v3/token',
  scope: [],
} as any)
;(walmartMarketplaceAuth as unknown as { grantType: string; authorizationMethod: string }).grantType = 'client_credentials'
;(walmartMarketplaceAuth as unknown as { grantType: string; authorizationMethod: string }).authorizationMethod = 'HEADER'

export const walmartMarketplace = createPiece({
  displayName: 'Walmart Marketplace',
  description: 'Manage Walmart Marketplace orders, acknowledgements, shipments, cancellations, refunds, items, inventory, and prices.',
  logoUrl: 'https://weavz.io/integrations/walmart-marketplace.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: walmartMarketplaceAuth,
  actions: [listReleasedOrdersAction, listOrdersAction, getOrderAction, acknowledgeOrderAction, shipOrderLinesAction, cancelOrderLinesAction, refundOrderLinesAction, listItemsAction, getItemAction, updateInventoryAction, updatePriceAction],
  triggers: [orderUpdatedTrigger],
})
