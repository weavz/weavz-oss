import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>
function hasValue(value: unknown): boolean { return value !== undefined && value !== null && value !== '' }
function addQuery(path: string, values: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(values)) if (hasValue(value)) params.set(key, String(value))
  const query = params.toString()
  return query ? `${path}?${query}` : path
}
async function parseResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: true, status: response.status }
  try { return JSON.parse(text) } catch { return { body: text } }
}
async function flipkartRequest(authInput: unknown, path: string, method = 'GET', body?: unknown): Promise<unknown> {
  const token = secretTextValue(authInput, 'Flipkart Marketplace access token')
  const response = await fetch(`https://api.flipkart.net/sellers${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', ...(body !== undefined && method !== 'GET' ? { 'Content-Type': 'application/json' } : {}) },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await parseResponse(response)
  if (!response.ok) throw new Error(`Flipkart Marketplace API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

const searchOrdersAction = createAction({
  name: 'search_orders',
  displayName: 'Search Orders',
  description: 'Search Flipkart Marketplace orders with date, status, pagination, and order item filters.',
  requireAuth: true,
  props: {
    fromDate: Property.ShortText({ displayName: 'From Date', required: false }),
    toDate: Property.ShortText({ displayName: 'To Date', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
    nextPageUrl: Property.ShortText({ displayName: 'Next Page URL', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (typeof props.nextPageUrl === 'string' && props.nextPageUrl.trim()) {
      const url = new URL(props.nextPageUrl)
      return flipkartRequest(context.auth, `${url.pathname.replace('/sellers', '')}${url.search}`)
    }
    return flipkartRequest(context.auth, addQuery('/orders/search', props))
  },
})
const getOrderAction = createAction({
  name: 'get_order',
  displayName: 'Get Order',
  description: 'Get Flipkart Marketplace order details by order ID.',
  requireAuth: true,
  props: { orderId: Property.ShortText({ displayName: 'Order ID', required: true }) },
  async run(context) {
    const { orderId } = context.propsValue as { orderId: string }
    return flipkartRequest(context.auth, `/orders/${encodeURIComponent(orderId)}`)
  },
})
function orderAction(name: string, displayName: string, path: string, description: string) {
  return createAction({ name, displayName, description, requireAuth: true, props: { payload: Property.Json({ displayName: 'Payload', required: true }) }, async run(context) {
    const { payload } = context.propsValue as { payload: JsonObject }
    return flipkartRequest(context.auth, path, 'POST', payload)
  } })
}
const approveOrdersAction = orderAction('approve_orders', 'Approve Orders', '/orders/approve', 'Approve Flipkart order items using the documented fulfillment payload.')
const dispatchOrdersAction = orderAction('dispatch_orders', 'Dispatch Orders', '/orders/dispatch', 'Dispatch Flipkart order items with shipment and package details.')
const cancelOrdersAction = orderAction('cancel_orders', 'Cancel Orders', '/orders/cancel', 'Cancel Flipkart order items with documented cancellation reason payloads.')
const getLabelsAction = orderAction('get_labels', 'Get Labels', '/orders/labels', 'Retrieve Flipkart shipping labels for order items.')
const getInvoicesAction = orderAction('get_invoices', 'Get Invoices', '/orders/invoices', 'Retrieve Flipkart invoices for order items.')

const getListingAction = createAction({
  name: 'get_listing',
  displayName: 'Get Listing',
  description: 'Get a Flipkart listing by seller SKU.',
  requireAuth: true,
  props: { sku: Property.ShortText({ displayName: 'SKU', required: true }) },
  async run(context) {
    const { sku } = context.propsValue as { sku: string }
    return flipkartRequest(context.auth, `/skus/${encodeURIComponent(sku)}/listings`)
  },
})
const createOrUpdateListingAction = createAction({
  name: 'create_or_update_listing',
  displayName: 'Create Or Update Listing',
  description: 'Create or update a Flipkart listing for a seller SKU with the documented listing payload.',
  requireAuth: true,
  props: { sku: Property.ShortText({ displayName: 'SKU', required: true }), listing: Property.Json({ displayName: 'Listing Payload', required: true }) },
  async run(context) {
    const { sku, listing } = context.propsValue as { sku: string; listing: JsonObject }
    return flipkartRequest(context.auth, `/skus/${encodeURIComponent(sku)}/listings`, 'PUT', listing)
  },
})
const updateInventoryAction = createAction({
  name: 'update_inventory',
  displayName: 'Update Inventory',
  description: 'Update Flipkart listing inventory for one or more seller SKUs.',
  requireAuth: true,
  props: { inventory: Property.Json({ displayName: 'Inventory Payload', required: true }) },
  async run(context) {
    const { inventory } = context.propsValue as { inventory: JsonObject }
    return flipkartRequest(context.auth, '/listings/inventory', 'POST', inventory)
  },
})
const updatePriceAction = createAction({
  name: 'update_price',
  displayName: 'Update Price',
  description: 'Update Flipkart listing price for one or more seller SKUs.',
  requireAuth: true,
  props: { prices: Property.Json({ displayName: 'Prices Payload', required: true }) },
  async run(context) {
    const { prices } = context.propsValue as { prices: JsonObject }
    return flipkartRequest(context.auth, '/listings/prices', 'POST', prices)
  },
})

const orderUpdatedTrigger = createTrigger({
  name: 'order_updated',
  displayName: 'Order Updated',
  description: 'Poll Flipkart Marketplace orders updated since the previous run.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: { status: Property.ShortText({ displayName: 'Status', required: false }) },
  sampleData: { orderId: 'OD1234567890', status: 'APPROVED', updatedDate: '2026-06-22T00:00:00Z' },
  async onEnable(context) { await context.store.put('lastPoll', new Date().toISOString()) },
  async onDisable(context) { await context.store.delete('lastPoll') },
  async run(context) {
    const lastPoll = (await context.store.get<string>('lastPoll')) ?? new Date(0).toISOString()
    const now = new Date().toISOString()
    const props = context.propsValue as { status?: string }
    const result = await flipkartRequest(context.auth, addQuery('/orders/search', { fromDate: lastPoll, toDate: now, status: props.status, pageSize: 50 })) as { orderItems?: unknown[]; orders?: unknown[] }
    await context.store.put('lastPoll', now)
    return result.orderItems ?? result.orders ?? []
  },
})

export const flipkartMarketplace = createPiece({
  displayName: 'Flipkart Marketplace',
  description: 'Manage Flipkart Marketplace seller orders, labels, invoices, listings, inventory, prices, and cancellations.',
  logoUrl: 'https://weavz.io/integrations/flipkart-marketplace.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: PieceAuth.SecretText({
    displayName: 'Access Token',
    description: 'Flipkart Marketplace Seller API bearer access token. Managed authorization-code setup is tracked as an auth abstraction gap.',
    required: true,
  }),
  actions: [searchOrdersAction, getOrderAction, approveOrdersAction, dispatchOrdersAction, cancelOrdersAction, getLabelsAction, getInvoicesAction, getListingAction, createOrUpdateListingAction, updateInventoryAction, updatePriceAction],
  triggers: [orderUpdatedTrigger],
})
