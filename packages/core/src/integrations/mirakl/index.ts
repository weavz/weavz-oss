import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'
import { normalizePublicHttpsServiceOrigin } from '../url-safety'

type JsonObject = Record<string, unknown>
type MiraklAuth = {
  apiBaseUrl?: string
  accessToken?: string
  authScheme?: 'bearer' | 'api_key'
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function auth(authInput: unknown): { baseUrl: string; authorization: string } {
  const props = customAuthProps<MiraklAuth>(authInput, 'Mirakl authentication')
  const token = typeof props.accessToken === 'string' && props.accessToken.trim() ? props.accessToken.trim() : ''
  if (!token) throw new Error('Mirakl access token or API key is required.')
  const baseUrl = normalizePublicHttpsServiceOrigin(props.apiBaseUrl, 'Mirakl API base URL')
  return {
    baseUrl,
    authorization: props.authScheme === 'api_key' ? token : `Bearer ${token}`,
  }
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

async function miraklRequest(authInput: unknown, path: string, method = 'GET', body?: unknown): Promise<unknown> {
  const resolved = auth(authInput)
  const response = await fetch(`${resolved.baseUrl}${path}`, {
    method,
    headers: {
      Authorization: resolved.authorization,
      Accept: 'application/json',
      ...(method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await parseResponse(response)
  if (!response.ok) {
    throw new Error(`Mirakl API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  return data
}

const listOrdersAction = createAction({
  name: 'list_orders',
  displayName: 'List Orders',
  description: 'List Mirakl seller orders with pagination and status/date filters.',
  requireAuth: true,
  props: {
    orderStateCodes: Property.ShortText({ displayName: 'Order State Codes', description: 'Comma-separated Mirakl order state codes.', required: false }),
    startDate: Property.ShortText({ displayName: 'Start Date', required: false }),
    endDate: Property.ShortText({ displayName: 'End Date', required: false }),
    paginate: Property.Checkbox({ displayName: 'Paginate', required: false, defaultValue: true }),
    offset: Property.Number({ displayName: 'Offset', required: false }),
    max: Property.Number({ displayName: 'Max', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return miraklRequest(context.auth, addQuery('/api/orders', {
      order_state_codes: props.orderStateCodes,
      start_date: props.startDate,
      end_date: props.endDate,
      paginate: props.paginate !== false,
      offset: props.offset,
      max: props.max ?? 50,
    }))
  },
})

const getOrderAction = createAction({
  name: 'get_order',
  displayName: 'Get Order',
  description: 'Get a Mirakl seller order by order ID.',
  requireAuth: true,
  props: {
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
  },
  async run(context) {
    const { orderId } = context.propsValue as { orderId: string }
    return miraklRequest(context.auth, `/api/orders/${encodeURIComponent(orderId)}`)
  },
})

const acceptOrderLinesAction = createAction({
  name: 'accept_order_lines',
  displayName: 'Accept Order Lines',
  description: 'Accept Mirakl order lines for an order.',
  requireAuth: true,
  props: {
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
    orderLines: Property.Json({ displayName: 'Order Lines Payload', required: true }),
  },
  async run(context) {
    const { orderId, orderLines } = context.propsValue as { orderId: string; orderLines: JsonObject }
    return miraklRequest(context.auth, `/api/orders/${encodeURIComponent(orderId)}/accept`, 'PUT', orderLines)
  },
})

const refuseOrderLinesAction = createAction({
  name: 'refuse_order_lines',
  displayName: 'Refuse Order Lines',
  description: 'Refuse Mirakl order lines for an order.',
  requireAuth: true,
  props: {
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
    orderLines: Property.Json({ displayName: 'Order Lines Payload', required: true }),
  },
  async run(context) {
    const { orderId, orderLines } = context.propsValue as { orderId: string; orderLines: JsonObject }
    return miraklRequest(context.auth, `/api/orders/${encodeURIComponent(orderId)}/refuse`, 'PUT', orderLines)
  },
})

const updateOrderTrackingAction = createAction({
  name: 'update_order_tracking',
  displayName: 'Update Order Tracking',
  description: 'Update tracking information for a Mirakl order.',
  requireAuth: true,
  props: {
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
    tracking: Property.Json({ displayName: 'Tracking Payload', required: true }),
  },
  async run(context) {
    const { orderId, tracking } = context.propsValue as { orderId: string; tracking: JsonObject }
    return miraklRequest(context.auth, `/api/orders/${encodeURIComponent(orderId)}/tracking`, 'PUT', tracking)
  },
})

const listOffersAction = createAction({
  name: 'list_offers',
  displayName: 'List Offers',
  description: 'List Mirakl seller offers with pagination and optional filters.',
  requireAuth: true,
  props: {
    shopId: Property.ShortText({ displayName: 'Shop ID', required: false }),
    productSku: Property.ShortText({ displayName: 'Product SKU', required: false }),
    offset: Property.Number({ displayName: 'Offset', required: false }),
    max: Property.Number({ displayName: 'Max', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return miraklRequest(context.auth, addQuery('/api/offers', {
      shop_id: props.shopId,
      product_sku: props.productSku,
      offset: props.offset,
      max: props.max ?? 50,
    }))
  },
})

const getOfferAction = createAction({
  name: 'get_offer',
  displayName: 'Get Offer',
  description: 'Get a Mirakl seller offer by offer ID.',
  requireAuth: true,
  props: {
    offerId: Property.ShortText({ displayName: 'Offer ID', required: true }),
  },
  async run(context) {
    const { offerId } = context.propsValue as { offerId: string }
    return miraklRequest(context.auth, `/api/offers/${encodeURIComponent(offerId)}`)
  },
})

const importOffersAction = createAction({
  name: 'import_offers',
  displayName: 'Import Offers',
  description: 'Submit a Mirakl offer import payload for asynchronous processing.',
  requireAuth: true,
  props: {
    payload: Property.Json({ displayName: 'Offer Import Payload', required: true }),
  },
  async run(context) {
    const { payload } = context.propsValue as { payload: JsonObject }
    return miraklRequest(context.auth, '/api/offers/imports', 'POST', payload)
  },
})

const getOfferImportAction = createAction({
  name: 'get_offer_import',
  displayName: 'Get Offer Import',
  description: 'Get the status of a Mirakl offer import by import ID.',
  requireAuth: true,
  props: {
    importId: Property.ShortText({ displayName: 'Import ID', required: true }),
  },
  async run(context) {
    const { importId } = context.propsValue as { importId: string }
    return miraklRequest(context.auth, `/api/offers/imports/${encodeURIComponent(importId)}`)
  },
})

const miraklWebhookTrigger = createTrigger({
  name: 'marketplace_event_received',
  displayName: 'Marketplace Event Received',
  description: 'Receive Mirakl marketplace notification payloads forwarded to this webhook.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    eventType: Property.ShortText({ displayName: 'Event Type Filter', required: false }),
  },
  sampleData: { event_type: 'ORDER_CREATED', order_id: 'ORDER-1' },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    const body = context.payload.body as JsonObject
    const filter = (context.propsValue as JsonObject).eventType
    const eventType = body?.event_type ?? body?.type
    if (filter && eventType && String(filter) !== String(eventType)) return []
    return [{ ...body, _dedupe_key: `mirakl:${String(eventType ?? 'event')}:${JSON.stringify(body).slice(0, 160)}` }]
  },
})

export const mirakl = createPiece({
  displayName: 'Mirakl',
  description: 'Manage Mirakl-powered marketplace seller orders, order line decisions, tracking, offers, imports, and notifications.',
  logoUrl: 'https://weavz.io/integrations/mirakl.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'Mirakl Access Token',
    description: 'Use a Mirakl back-office access token or legacy API key for a specific Mirakl marketplace host.',
    required: true,
    props: {
      apiBaseUrl: Property.ShortText({ displayName: 'API Base URL', description: 'Marketplace host such as https://example.mirakl.net.', required: true }),
      accessToken: PieceAuth.SecretText({ displayName: 'Access Token or API Key', required: true }),
      authScheme: Property.StaticDropdown({
        displayName: 'Authorization Scheme',
        required: false,
        defaultValue: 'bearer',
        options: { options: [
          { label: 'Bearer token', value: 'bearer' },
          { label: 'Legacy API key', value: 'api_key' },
        ] },
      }),
    },
  }),
  actions: [
    listOrdersAction,
    getOrderAction,
    acceptOrderLinesAction,
    refuseOrderLinesAction,
    updateOrderTrackingAction,
    listOffersAction,
    getOfferAction,
    importOffersAction,
    getOfferImportAction,
  ],
  triggers: [miraklWebhookTrigger],
})
