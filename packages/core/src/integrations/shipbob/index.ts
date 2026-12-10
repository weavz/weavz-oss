import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type ShipBobAuth = {
  apiToken: string
  channelId?: string
}

const BASE_URL = 'https://api.shipbob.com/2026-01'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function clean(values: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => hasValue(value)))
}

function jsonObject(value: unknown, label: string): JsonObject | undefined {
  if (!hasValue(value)) return undefined
  if (typeof value === 'string') {
    const parsed = JSON.parse(value)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as JsonObject
    throw new Error(`${label} must be a JSON object.`)
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  throw new Error(`${label} must be a JSON object.`)
}

function jsonArray(value: unknown, label: string): unknown[] | undefined {
  if (!hasValue(value)) return undefined
  if (typeof value === 'string') {
    const parsed = JSON.parse(value)
    if (Array.isArray(parsed)) return parsed
    throw new Error(`${label} must be a JSON array.`)
  }
  if (Array.isArray(value)) return value
  throw new Error(`${label} must be a JSON array.`)
}

function appendQuery(path: string, query: JsonObject = {}): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (hasValue(value)) params.set(key, String(value))
  }
  const suffix = params.toString()
  return suffix ? `${path}?${suffix}` : path
}

async function readResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: true, status: response.status }
  try {
    return JSON.parse(text) as unknown
  } catch {
    return { body: text }
  }
}

async function shipbobRequest(authInput: unknown, path: string, options: { method?: string; body?: JsonObject; query?: JsonObject; channelId?: string } = {}) {
  const auth = customAuthProps<ShipBobAuth>(authInput, 'ShipBob authentication')
  const headers: Record<string, string> = {
    Authorization: `Bearer ${auth.apiToken}`,
    Accept: 'application/json',
  }
  const channelId = options.channelId || auth.channelId
  if (channelId) headers.shipbob_channel_id = channelId
  if (options.body !== undefined) headers['Content-Type'] = 'application/json'

  const response = await fetch(`${BASE_URL}${appendQuery(path, options.query)}`, {
    method: options.method || 'GET',
    headers,
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  })
  const data = await readResponse(response)
  if (!response.ok) throw new Error(`ShipBob API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  return data
}

const listOrdersAction = createAction({
  name: 'list_orders',
  displayName: 'List Orders',
  description: 'List ShipBob fulfillment orders with pagination and optional status/date filters.',
  requireAuth: true,
  props: {
    channelId: Property.ShortText({ displayName: 'Channel ID', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    startDate: Property.ShortText({ displayName: 'Start Date', description: 'ISO date/time lower bound when supported by the endpoint.', required: false }),
    endDate: Property.ShortText({ displayName: 'End Date', description: 'ISO date/time upper bound when supported by the endpoint.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return shipbobRequest(context.auth, '/order', {
      channelId: String(props.channelId || ''),
      query: clean({ page: props.page, limit: props.limit, status: props.status, start_date: props.startDate, end_date: props.endDate }),
    })
  },
})

const getOrderAction = createAction({
  name: 'get_order',
  displayName: 'Get Order',
  description: 'Retrieve a ShipBob order with shipments, products, recipient, and status details.',
  requireAuth: true,
  props: {
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
    channelId: Property.ShortText({ displayName: 'Channel ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { orderId: string; channelId?: string }
    return shipbobRequest(context.auth, `/order/${encodeURIComponent(props.orderId)}`, { channelId: props.channelId })
  },
})

const createOrderAction = createAction({
  name: 'create_order',
  displayName: 'Create Order',
  description: 'Create a ShipBob order queued for fulfillment. Requires a channel with write scopes.',
  requireAuth: true,
  props: {
    channelId: Property.ShortText({ displayName: 'Channel ID', required: true }),
    products: Property.Json({ displayName: 'Products', description: 'Array of ShipBob order product objects.', required: true }),
    recipient: Property.Json({ displayName: 'Recipient', description: 'ShipBob order recipient object.', required: true }),
    referenceId: Property.ShortText({ displayName: 'Reference ID', required: true }),
    shippingMethod: Property.ShortText({ displayName: 'Shipping Method', required: true }),
    orderType: Property.ShortText({ displayName: 'Order Type', description: 'For example DTC or B2B.', required: true, defaultValue: 'DTC' }),
    additionalBody: Property.Json({ displayName: 'Additional Order Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return shipbobRequest(context.auth, '/order', {
      method: 'POST',
      channelId: String(props.channelId),
      body: clean({
        ...(jsonObject(props.additionalBody, 'Additional Order Fields') ?? {}),
        products: jsonArray(props.products, 'Products'),
        recipient: jsonObject(props.recipient, 'Recipient'),
        reference_id: props.referenceId,
        shipping_method: props.shippingMethod,
        type: props.orderType,
      }),
    })
  },
})

const cancelOrderAction = createAction({
  name: 'cancel_order',
  displayName: 'Cancel Order',
  description: 'Cancel a ShipBob order when it is still eligible for cancellation.',
  requireAuth: true,
  props: {
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
    channelId: Property.ShortText({ displayName: 'Channel ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { orderId: string; channelId?: string }
    return shipbobRequest(context.auth, `/order/${encodeURIComponent(props.orderId)}/cancel`, { method: 'POST', channelId: props.channelId, body: {} })
  },
})

const getShipmentAction = createAction({
  name: 'get_shipment',
  displayName: 'Get Shipment',
  description: 'Retrieve a ShipBob shipment by shipment ID.',
  requireAuth: true,
  props: {
    shipmentId: Property.ShortText({ displayName: 'Shipment ID', required: true }),
    channelId: Property.ShortText({ displayName: 'Channel ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { shipmentId: string; channelId?: string }
    return shipbobRequest(context.auth, `/shipment/${encodeURIComponent(props.shipmentId)}`, { channelId: props.channelId })
  },
})

const batchCancelShipmentsAction = createAction({
  name: 'batch_cancel_shipments',
  displayName: 'Batch Cancel Shipments',
  description: 'Cancel one or more ShipBob shipments using the documented batch cancellation endpoint.',
  requireAuth: true,
  props: {
    channelId: Property.ShortText({ displayName: 'Channel ID', required: false }),
    shipmentIds: Property.Json({ displayName: 'Shipment IDs', description: 'Array of ShipBob shipment IDs.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { channelId?: string; shipmentIds: unknown }
    return shipbobRequest(context.auth, '/shipment/cancel', {
      method: 'POST',
      channelId: props.channelId,
      body: { shipment_ids: jsonArray(props.shipmentIds, 'Shipment IDs') },
    })
  },
})

const listInventoryAction = createAction({
  name: 'list_inventory',
  displayName: 'List Inventory',
  description: 'List ShipBob inventory records or inventory levels with pagination.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    search: Property.ShortText({ displayName: 'Search', description: 'Optional SKU/name/search term when supported by ShipBob.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return shipbobRequest(context.auth, '/inventory', { query: clean({ page: props.page, limit: props.limit, search: props.search }) })
  },
})

const createWarehouseReceivingOrderAction = createAction({
  name: 'create_warehouse_receiving_order',
  displayName: 'Create Warehouse Receiving Order',
  description: 'Create an inbound Warehouse Receiving Order for inventory arriving at ShipBob.',
  requireAuth: true,
  props: {
    wro: Property.Json({ displayName: 'WRO Body', description: 'ShipBob Warehouse Receiving Order request body.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { wro: unknown }
    return shipbobRequest(context.auth, '/receiving', { method: 'POST', body: jsonObject(props.wro, 'WRO Body') })
  },
})

const createWebhookTrigger = createTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: 'Triggers when ShipBob posts subscribed order, shipment, return, product, inventory, or WRO events.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    topics: Property.Json({ displayName: 'Topics', description: 'Array of ShipBob webhook topics, for example ["order.shipped"].', required: true }),
    description: Property.ShortText({ displayName: 'Description', required: false }),
    secret: Property.ShortText({ displayName: 'Webhook Signing Secret', description: 'Optional whsec_ secret used by ShipBob to sign payloads. The trigger returns payloads without local signature verification.', required: false }),
  },
  sampleData: { topic: 'order.shipped', order_id: 123456, shipment_id: 7890 },
  async onEnable(context) {
    const props = context.propsValue as { topics: unknown; description?: string; secret?: string }
    const subscription = await shipbobRequest(context.auth, '/webhook', {
      method: 'POST',
      body: clean({
        topics: jsonArray(props.topics, 'Topics'),
        url: context.webhookUrl,
        description: props.description,
        secret: props.secret,
      }),
    }) as JsonObject
    await context.store.put('subscriptionId', subscription.id)
  },
  async onDisable(context) {
    const subscriptionId = await context.store.get('subscriptionId')
    if (subscriptionId) await shipbobRequest(context.auth, `/webhook/${encodeURIComponent(String(subscriptionId))}`, { method: 'DELETE' })
  },
  async run(context) {
    return [context.payload.body]
  },
})

export const shipbob = createPiece({
  displayName: 'ShipBob',
  description: 'Fulfillment, orders, shipments, inventory, warehouse receiving, returns, and webhook events for ShipBob merchants.',
  logoUrl: 'https://weavz.io/integrations/shipbob.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'ShipBob API Token',
    description: 'Use a ShipBob Personal Access Token or OAuth2 bearer token with the required scopes. Add a default channel ID for order writes if desired.',
    required: true,
    props: {
      apiToken: PieceAuth.SecretText({ displayName: 'API Token', required: true }),
      channelId: Property.ShortText({ displayName: 'Default Channel ID', required: false }),
    },
  }),
  actions: [
    listOrdersAction,
    getOrderAction,
    createOrderAction,
    cancelOrderAction,
    getShipmentAction,
    batchCancelShipmentsAction,
    listInventoryAction,
    createWarehouseReceivingOrderAction,
  ],
  triggers: [createWebhookTrigger],
})
