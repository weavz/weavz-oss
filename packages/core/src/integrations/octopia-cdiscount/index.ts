import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type JsonObject = Record<string, unknown>
type OctopiaAuth = { accessToken?: string; sellerId?: string; baseUrl?: string }

function requireText(value: unknown, label: string): string {
  if (typeof value === 'string' && value.trim()) return value.trim()
  throw new Error(`${label} is required.`)
}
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
async function octopiaRequest(authInput: unknown, path: string, method = 'GET', body?: unknown): Promise<unknown> {
  const auth = customAuthProps<OctopiaAuth>(authInput, 'Octopia/Cdiscount authentication')
  const accessToken = requireText(auth.accessToken, 'Octopia access token')
  const sellerId = requireText(auth.sellerId, 'Octopia Seller ID')
  const baseUrl = normalizePublicHttpsServiceUrl(auth.baseUrl, 'Octopia/Cdiscount API Base URL', 'https://api.octopia-io.net/seller/v2')
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      SellerId: sellerId,
      Accept: 'application/json',
      ...(body !== undefined && method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await parseResponse(response)
  if (!response.ok) throw new Error(`Octopia/Cdiscount API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

const listOrdersAction = createAction({
  name: 'list_orders',
  displayName: 'List Orders',
  description: 'List Cdiscount/Octopia seller orders with lifecycle, sales channel, date, and pagination filters.',
  requireAuth: true,
  props: {
    status: Property.ShortText({ displayName: 'Status', required: false }),
    salesChannelId: Property.ShortText({ displayName: 'Sales Channel ID', required: false }),
    updatedAtMin: Property.ShortText({ displayName: 'Updated At Min', required: false }),
    createdAtMin: Property.ShortText({ displayName: 'Created At Min', required: false }),
    pageIndex: Property.Number({ displayName: 'Page Index', required: false, defaultValue: 1 }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
  },
  async run(context) { return octopiaRequest(context.auth, addQuery('/orders', context.propsValue as JsonObject)) },
})
const getOrderAction = createAction({
  name: 'get_order',
  displayName: 'Get Order',
  description: 'Retrieve a Cdiscount/Octopia order by order ID.',
  requireAuth: true,
  props: { orderId: Property.ShortText({ displayName: 'Order ID', required: true }) },
  async run(context) {
    const { orderId } = context.propsValue as { orderId: string }
    return octopiaRequest(context.auth, `/orders/${encodeURIComponent(orderId)}`)
  },
})
function orderLifecycleAction(name: string, displayName: string, path: string, description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
      payload: Property.Json({ displayName: 'Payload', required: true }),
    },
    async run(context) {
      const { orderId, payload } = context.propsValue as { orderId: string; payload: JsonObject }
      return octopiaRequest(context.auth, `/orders/${encodeURIComponent(orderId)}/${path}`, 'POST', payload)
    },
  })
}
const approveOrderAction = orderLifecycleAction('approve_order', 'Approve Order', 'approve', 'Approve a Cdiscount/Octopia order where seller approval is required.')
const shipOrderAction = orderLifecycleAction('ship_order', 'Ship Order', 'ship', 'Ship a Cdiscount/Octopia seller-fulfilled order with carrier and tracking payload.')
const cancelOrderAction = orderLifecycleAction('cancel_order', 'Cancel Order', 'cancel', 'Cancel a Cdiscount/Octopia order or order lines with a documented cancellation payload.')

const listOffersAction = createAction({
  name: 'list_offers',
  displayName: 'List Offers',
  description: 'Retrieve Cdiscount/Octopia offers with cursor, limit, seller product ID, or sales channel filters.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    sellerProductId: Property.ShortText({ displayName: 'Seller Product ID', required: false }),
    salesChannelId: Property.ShortText({ displayName: 'Sales Channel ID', required: false }),
  },
  async run(context) { return octopiaRequest(context.auth, addQuery('/offers', context.propsValue as JsonObject)) },
})
const importOffersAction = createAction({
  name: 'import_offers',
  displayName: 'Import Offers',
  description: 'Create or update Cdiscount/Octopia offers using the documented offer integration JSON payload.',
  requireAuth: true,
  props: { offers: Property.Json({ displayName: 'Offers Payload', required: true }) },
  async run(context) {
    const { offers } = context.propsValue as { offers: JsonObject }
    return octopiaRequest(context.auth, '/offers', 'POST', offers)
  },
})
const updateOfferAction = createAction({
  name: 'update_offer',
  displayName: 'Update Offer',
  description: 'Update a Cdiscount/Octopia offer by offer ID with price, stock, and lifecycle payload fields supported by the API.',
  requireAuth: true,
  props: {
    offerId: Property.ShortText({ displayName: 'Offer ID', required: true }),
    offer: Property.Json({ displayName: 'Offer Payload', required: true }),
  },
  async run(context) {
    const { offerId, offer } = context.propsValue as { offerId: string; offer: JsonObject }
    return octopiaRequest(context.auth, `/offers/${encodeURIComponent(offerId)}`, 'PATCH', offer)
  },
})
const createCommercialGestureAction = createAction({
  name: 'create_commercial_gesture',
  displayName: 'Create Commercial Gesture',
  description: 'Request a Cdiscount/Octopia commercial gesture refund or compensation for an order.',
  requireAuth: true,
  props: {
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
    reason: Property.ShortText({ displayName: 'Reason', description: 'For example MissingProduct, LateDelivery, ShippingFees, or Other.', required: true }),
    amount: Property.Number({ displayName: 'Amount', required: true }),
    reasonDetails: Property.LongText({ displayName: 'Reason Details', required: false }),
  },
  async run(context) { return octopiaRequest(context.auth, '/order-commercial-gesture-requests', 'POST', context.propsValue as JsonObject) },
})
const listCommercialGesturesAction = createAction({
  name: 'list_commercial_gestures',
  displayName: 'List Commercial Gestures',
  description: 'List Cdiscount/Octopia commercial gesture requests by order, status, date, and cursor.',
  requireAuth: true,
  props: {
    orderId: Property.ShortText({ displayName: 'Order ID', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
  },
  async run(context) { return octopiaRequest(context.auth, addQuery('/order-commercial-gesture-requests', context.propsValue as JsonObject)) },
})

const orderUpdatedTrigger = createTrigger({
  name: 'order_updated',
  displayName: 'Order Updated',
  description: 'Poll Cdiscount/Octopia orders updated since the previous run.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    status: Property.ShortText({ displayName: 'Status', required: false }),
    salesChannelId: Property.ShortText({ displayName: 'Sales Channel ID', required: false }),
  },
  sampleData: { orderId: 'SELLZZ210525142759UT8E', status: 'Accepted', updatedAt: '2026-06-22T00:00:00Z' },
  async onEnable(context) { await context.store.put('lastPoll', new Date().toISOString()) },
  async onDisable(context) { await context.store.delete('lastPoll') },
  async run(context) {
    const lastPoll = (await context.store.get<string>('lastPoll')) ?? new Date(0).toISOString()
    const now = new Date().toISOString()
    const props = context.propsValue as JsonObject
    const result = await octopiaRequest(context.auth, addQuery('/orders', { updatedAtMin: lastPoll, pageSize: 100, status: props.status, salesChannelId: props.salesChannelId })) as { items?: unknown[] }
    await context.store.put('lastPoll', now)
    return result.items ?? []
  },
})

export const octopiaCdiscount = createPiece({
  displayName: 'Octopia / Cdiscount',
  description: 'Manage Cdiscount and Octopia seller orders, offers, shipments, cancellations, and commercial gestures.',
  logoUrl: 'https://weavz.io/integrations/octopia-cdiscount.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'Octopia Seller API Token',
    description: 'Use an Octopia seller API access token and SellerId header for Cdiscount or Octopia sales channels.',
    required: true,
    props: {
      accessToken: PieceAuth.SecretText({ displayName: 'Access Token', required: true }),
      sellerId: Property.ShortText({ displayName: 'Seller ID', required: true }),
      baseUrl: Property.ShortText({ displayName: 'API Base URL', required: false, defaultValue: 'https://api.octopia-io.net/seller/v2' }),
    },
  }),
  actions: [listOrdersAction, getOrderAction, approveOrderAction, shipOrderAction, cancelOrderAction, listOffersAction, importOffersAction, updateOfferAction, createCommercialGestureAction, listCommercialGesturesAction],
  triggers: [orderUpdatedTrigger],
})
