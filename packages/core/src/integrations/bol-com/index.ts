import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { oauthAccessToken } from '../auth-helpers'

const API_BASE_URL = 'https://api.bol.com'

type JsonObject = Record<string, unknown>

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function addQuery(path: string, values: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    params.set(key, String(value))
  }
  const query = params.toString()
  return query ? `${path}?${query}` : path
}

async function parseResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: true, status: response.status }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

async function bolRequest(auth: unknown, path: string, method = 'GET', body?: unknown): Promise<unknown> {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${oauthAccessToken(auth, 'bol.com Retailer API access token')}`,
      Accept: 'application/vnd.retailer.v10+json',
      ...(method !== 'GET' ? { 'Content-Type': 'application/vnd.retailer.v10+json' } : {}),
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await parseResponse(response)
  if (!response.ok) {
    throw new Error(`bol.com Retailer API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  return data
}

const listOrdersAction = createAction({
  name: 'list_orders',
  displayName: 'List Orders',
  description: 'List bol.com Retailer API orders with page, fulfillment method, status, and latest-change filters.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    fulfilmentMethod: Property.ShortText({ displayName: 'Fulfilment Method', description: 'Optional method such as FBR or FBB.', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    latestChangeDate: Property.ShortText({ displayName: 'Latest Change Date', description: 'ISO date filter supported by bol.com.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return bolRequest(context.auth, addQuery('/retailer/orders', {
      page: props.page ?? 1,
      fulfilmentMethod: props.fulfilmentMethod,
      status: props.status,
      latestChangeDate: props.latestChangeDate,
    }))
  },
})

const getOrderAction = createAction({
  name: 'get_order',
  displayName: 'Get Order',
  description: 'Get a bol.com order by order ID.',
  requireAuth: true,
  props: {
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
  },
  async run(context) {
    const { orderId } = context.propsValue as { orderId: string }
    return bolRequest(context.auth, `/retailer/orders/${encodeURIComponent(orderId)}`)
  },
})

const listOffersAction = createAction({
  name: 'list_offers',
  displayName: 'List Offers',
  description: 'List bol.com offers with page filtering.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return bolRequest(context.auth, addQuery('/retailer/offers', { page: props.page ?? 1 }))
  },
})

const getOfferAction = createAction({
  name: 'get_offer',
  displayName: 'Get Offer',
  description: 'Get a bol.com offer by offer ID.',
  requireAuth: true,
  props: {
    offerId: Property.ShortText({ displayName: 'Offer ID', required: true }),
  },
  async run(context) {
    const { offerId } = context.propsValue as { offerId: string }
    return bolRequest(context.auth, `/retailer/offers/${encodeURIComponent(offerId)}`)
  },
})

const createOfferAction = createAction({
  name: 'create_offer',
  displayName: 'Create Offer',
  description: 'Create a bol.com offer with the documented offer payload.',
  requireAuth: true,
  props: {
    offer: Property.Json({ displayName: 'Offer Payload', required: true }),
  },
  async run(context) {
    const { offer } = context.propsValue as { offer: JsonObject }
    return bolRequest(context.auth, '/retailer/offers', 'POST', offer)
  },
})

const updateOfferAction = createAction({
  name: 'update_offer',
  displayName: 'Update Offer',
  description: 'Update a bol.com offer by offer ID.',
  requireAuth: true,
  props: {
    offerId: Property.ShortText({ displayName: 'Offer ID', required: true }),
    offer: Property.Json({ displayName: 'Offer Payload', required: true }),
  },
  async run(context) {
    const { offerId, offer } = context.propsValue as { offerId: string; offer: JsonObject }
    return bolRequest(context.auth, `/retailer/offers/${encodeURIComponent(offerId)}`, 'PUT', offer)
  },
})

const deleteOfferAction = createAction({
  name: 'delete_offer',
  displayName: 'Delete Offer',
  description: 'Delete a bol.com offer by offer ID.',
  requireAuth: true,
  props: {
    offerId: Property.ShortText({ displayName: 'Offer ID', required: true }),
  },
  async run(context) {
    const { offerId } = context.propsValue as { offerId: string }
    return bolRequest(context.auth, `/retailer/offers/${encodeURIComponent(offerId)}`, 'DELETE')
  },
})

const updateOfferStockAction = createAction({
  name: 'update_offer_stock',
  displayName: 'Update Offer Stock',
  description: 'Update stock for a bol.com offer.',
  requireAuth: true,
  props: {
    offerId: Property.ShortText({ displayName: 'Offer ID', required: true }),
    stock: Property.Json({ displayName: 'Stock Payload', required: true }),
  },
  async run(context) {
    const { offerId, stock } = context.propsValue as { offerId: string; stock: JsonObject }
    return bolRequest(context.auth, `/retailer/offers/${encodeURIComponent(offerId)}/stock`, 'PUT', stock)
  },
})

const updateOfferPriceAction = createAction({
  name: 'update_offer_price',
  displayName: 'Update Offer Price',
  description: 'Update price for a bol.com offer.',
  requireAuth: true,
  props: {
    offerId: Property.ShortText({ displayName: 'Offer ID', required: true }),
    price: Property.Json({ displayName: 'Price Payload', required: true }),
  },
  async run(context) {
    const { offerId, price } = context.propsValue as { offerId: string; price: JsonObject }
    return bolRequest(context.auth, `/retailer/offers/${encodeURIComponent(offerId)}/price`, 'PUT', price)
  },
})

const createShipmentAction = createAction({
  name: 'create_shipment',
  displayName: 'Create Shipment',
  description: 'Create a bol.com shipment for order items.',
  requireAuth: true,
  props: {
    shipment: Property.Json({ displayName: 'Shipment Payload', required: true }),
  },
  async run(context) {
    const { shipment } = context.propsValue as { shipment: JsonObject }
    return bolRequest(context.auth, '/retailer/shipments', 'POST', shipment)
  },
})

const getProcessStatusAction = createAction({
  name: 'get_process_status',
  displayName: 'Get Process Status',
  description: 'Get a bol.com Retailer API asynchronous process status.',
  requireAuth: true,
  props: {
    processStatusId: Property.ShortText({ displayName: 'Process Status ID', required: true }),
  },
  async run(context) {
    const { processStatusId } = context.propsValue as { processStatusId: string }
    return bolRequest(context.auth, `/retailer/process-status/${encodeURIComponent(processStatusId)}`)
  },
})

const bolComAuth = PieceAuth.OAuth2({
  displayName: 'bol.com Retailer OAuth2',
  description: 'Connect bol.com Retailer API with OAuth2 client credentials. Configure the seller API client credentials as a Weavz OAuth app.',
  required: true,
  props: {},
  authUrl: 'https://login.bol.com',
  tokenUrl: 'https://login.bol.com/token',
  scope: [],
} as any)
;(bolComAuth as unknown as { grantType: string; authorizationMethod: string }).grantType = 'client_credentials'
;(bolComAuth as unknown as { grantType: string; authorizationMethod: string }).authorizationMethod = 'HEADER'

export const bolCom = createPiece({
  displayName: 'bol.com Retailer',
  description: 'Manage bol.com Retailer API orders, offers, stock, prices, shipments, and process statuses.',
  logoUrl: 'https://weavz.io/integrations/bol-com.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: bolComAuth,
  actions: [
    listOrdersAction,
    getOrderAction,
    listOffersAction,
    getOfferAction,
    createOfferAction,
    updateOfferAction,
    deleteOfferAction,
    updateOfferStockAction,
    updateOfferPriceAction,
    createShipmentAction,
    getProcessStatusAction,
  ],
  triggers: [],
})
