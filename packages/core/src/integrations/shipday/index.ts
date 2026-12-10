import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { appendQuery, baselineState, changedItems, JsonObject, parseJsonObject, recordsFromResponse, requestJson, requiredString } from '../niche-regional-ops-common'

const BASE_URL = 'https://api.shipday.com'

function boundedNumber(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = Number(value ?? fallback)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, Math.trunc(parsed)))
}

async function shipdayRequest(auth: unknown, path: string, options: { method?: string; query?: JsonObject; body?: JsonObject } = {}) {
  const apiKey = requiredString(auth, 'Shipday API key')
  const url = new URL(`${BASE_URL}${path}`)
  appendQuery(url, options.query)
  return requestJson('Shipday', url.toString(), {
    method: options.method ?? 'GET',
    headers: {
      Authorization: `Basic ${apiKey}`,
      Accept: 'application/json',
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body && options.method !== 'GET' ? { body: JSON.stringify(options.body) } : {}),
  })
}

const createOrderAction = createAction({
  name: 'create_order',
  displayName: 'Create Order',
  description: 'Create a Shipday delivery or pickup order using the documented order body.',
  requireAuth: true,
  props: { body: Property.Json({ displayName: 'Order Body', required: true }) },
  async run(context) {
    return shipdayRequest(context.auth, '/orders', { method: 'POST', body: parseJsonObject((context.propsValue as { body: unknown }).body, 'Order body') })
  },
})

const listOrdersAction = createAction({
  name: 'list_orders',
  displayName: 'List Orders',
  description: 'List Shipday orders with bounded pagination and optional status/date filters.',
  requireAuth: true,
  props: {
    orderStatus: Property.ShortText({ displayName: 'Order Status', required: false }),
    startDate: Property.ShortText({ displayName: 'Start Date', required: false }),
    endDate: Property.ShortText({ displayName: 'End Date', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return shipdayRequest(context.auth, '/orders', { query: { orderStatus: props.orderStatus, startDate: props.startDate, endDate: props.endDate, page: boundedNumber(props.page, 1, 1, 100000), limit: boundedNumber(props.limit, 50, 1, 100) } })
  },
})

const getOrderAction = createAction({
  name: 'get_order',
  displayName: 'Get Order',
  description: 'Fetch one Shipday order by order ID.',
  requireAuth: true,
  props: { orderId: Property.ShortText({ displayName: 'Order ID', required: true }) },
  async run(context) {
    const { orderId } = context.propsValue as { orderId: string }
    return shipdayRequest(context.auth, `/orders/${encodeURIComponent(orderId)}`)
  },
})

const updateOrderAction = createAction({
  name: 'update_order',
  displayName: 'Update Order',
  description: 'Update a Shipday order by order ID using documented order fields.',
  requireAuth: true,
  props: {
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
    body: Property.Json({ displayName: 'Order Fields', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { orderId: string; body: unknown }
    return shipdayRequest(context.auth, `/orders/${encodeURIComponent(props.orderId)}`, { method: 'PUT', body: parseJsonObject(props.body, 'Order fields') })
  },
})

const deleteOrderAction = createAction({
  name: 'delete_order',
  displayName: 'Delete Order',
  description: 'Delete a Shipday order by exact order ID.',
  requireAuth: true,
  props: { orderId: Property.ShortText({ displayName: 'Order ID', required: true }) },
  async run(context) {
    const { orderId } = context.propsValue as { orderId: string }
    return shipdayRequest(context.auth, `/orders/${encodeURIComponent(orderId)}`, { method: 'DELETE' })
  },
})

const assignOrderAction = createAction({
  name: 'assign_order',
  displayName: 'Assign Order',
  description: 'Assign a Shipday order to a driver or third-party carrier using a documented assignment body.',
  requireAuth: true,
  props: {
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
    body: Property.Json({ displayName: 'Assignment Body', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { orderId: string; body: unknown }
    return shipdayRequest(context.auth, `/orders/${encodeURIComponent(props.orderId)}/assign`, { method: 'POST', body: parseJsonObject(props.body, 'Assignment body') })
  },
})

const listDriversAction = createAction({
  name: 'list_drivers',
  displayName: 'List Drivers',
  description: 'List Shipday drivers with bounded pagination.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const props = context.propsValue as { page?: number; limit?: number }
    return shipdayRequest(context.auth, '/drivers', { query: { page: boundedNumber(props.page, 1, 1, 100000), limit: boundedNumber(props.limit, 50, 1, 100) } })
  },
})

const createDriverAction = createAction({
  name: 'create_driver',
  displayName: 'Create Driver',
  description: 'Create a Shipday driver using the documented driver body.',
  requireAuth: true,
  props: { body: Property.Json({ displayName: 'Driver Body', required: true }) },
  async run(context) {
    return shipdayRequest(context.auth, '/drivers', { method: 'POST', body: parseJsonObject((context.propsValue as { body: unknown }).body, 'Driver body') })
  },
})

const orderCreatedOrUpdatedTrigger = createTrigger({
  name: 'order_created_or_updated',
  displayName: 'Order Created or Updated',
  description: 'Poll Shipday orders after an initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    orderStatus: Property.ShortText({ displayName: 'Order Status', required: false }),
    startDate: Property.ShortText({ displayName: 'Start Date', required: false }),
    endDate: Property.ShortText({ displayName: 'End Date', required: false }),
  },
  sampleData: { orderId: '12345', orderStatus: 'READY' },
  async onEnable(context) {
    const props = context.propsValue as JsonObject
    const result = await shipdayRequest(context.auth, '/orders', { query: { orderStatus: props.orderStatus, startDate: props.startDate, endDate: props.endDate, limit: 100 } })
    await baselineState(context, 'shipday:orders', recordsFromResponse(result, ['orders', 'data']))
  },
  async onDisable(context) {
    await context.store.delete('shipday:orders')
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const result = await shipdayRequest(context.auth, '/orders', { query: { orderStatus: props.orderStatus, startDate: props.startDate, endDate: props.endDate, limit: 100 } })
    return changedItems(context, 'shipday:orders', recordsFromResponse(result, ['orders', 'data']))
  },
})

const webhookEventTrigger = createTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: 'Receive Shipday order or driver webhook callbacks. Signature verification is not performed by this trigger.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    eventType: Property.ShortText({ displayName: 'Event Type Filter', required: false }),
  },
  sampleData: { eventType: 'ORDER_UPDATED', orderId: '12345' },
  async onEnable(context) {
    await context.store.put('shipdayWebhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('shipdayWebhookUrl')
  },
  async run(context) {
    const props = context.propsValue as { eventType?: string }
    const body = ((context.payload as { body?: unknown }).body ?? context.payload) as JsonObject
    if (props.eventType && String(body.eventType ?? body.event_type ?? '') !== props.eventType) return []
    return [body]
  },
})

export const shipday = createPiece({
  displayName: 'Shipday',
  description: 'Local delivery operations for Shipday orders, assignment, drivers, order polling, and webhooks.',
  logoUrl: 'https://weavz.io/integrations/shipday.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE, PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.SecretText({
    displayName: 'Shipday API Key',
    description: 'Shipday API key sent in the documented Basic Authorization header value.',
    required: true,
  }),
  actions: [createOrderAction, listOrdersAction, getOrderAction, updateOrderAction, deleteOrderAction, assignOrderAction, listDriversAction, createDriverAction],
  triggers: [orderCreatedOrUpdatedTrigger, webhookEventTrigger],
})
