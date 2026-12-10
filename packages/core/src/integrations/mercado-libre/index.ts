import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { oauthAccessToken } from '../auth-helpers'

const BASE_URL = 'https://api.mercadolibre.com'
type JsonObject = Record<string, unknown>

function addParam(params: URLSearchParams, key: string, value: unknown) {
  if (value !== undefined && value !== null && value !== '') params.set(key, String(value))
}

function query(params: URLSearchParams) {
  const value = params.toString()
  return value ? `?${value}` : ''
}

async function mercadoLibreRequest(auth: unknown, path: string, method = 'GET', body?: JsonObject) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${oauthAccessToken(auth, 'Mercado Libre OAuth access token')}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok) throw new Error(`Mercado Libre API error (${response.status}): ${text}`)
  return data
}

function bounded(value: unknown, fallback = 50, max = 100) {
  const number = Math.floor(Number(value ?? fallback))
  if (!Number.isFinite(number)) return fallback
  return Math.min(Math.max(number, 1), max)
}

function eventTopic(body: unknown) {
  if (body && typeof body === 'object' && !Array.isArray(body)) {
    const topic = (body as JsonObject).topic
    if (typeof topic === 'string') return topic
  }
  return ''
}

function filteredNotifications(context: { payload: { body: unknown }; propsValue: JsonObject }, topics?: string[]) {
  const body = context.payload.body
  const selectedTopics = Array.isArray(context.propsValue.topics) && context.propsValue.topics.length
    ? context.propsValue.topics.map(String)
    : topics
  const topic = eventTopic(body)
  if (selectedTopics?.length && topic && !selectedTopics.includes(topic)) return []
  const resource = body && typeof body === 'object' && !Array.isArray(body) ? (body as JsonObject).resource : undefined
  return [{ ...(body as JsonObject), _dedupe_key: `mercado-libre:${topic || 'notification'}:${resource || Date.now()}` }]
}

const getMyUserAction = createAction({
  name: 'get_my_user',
  displayName: 'Get My User',
  description: 'Get the Mercado Libre user linked to the OAuth token.',
  requireAuth: true,
  props: {},
  async run(context) {
    return mercadoLibreRequest(context.auth, '/users/me')
  },
})

const searchCatalogAction = createAction({
  name: 'search_catalog',
  displayName: 'Search Marketplace Catalog',
  description: 'Search public Mercado Libre marketplace listings for a site.',
  requireAuth: true,
  props: {
    siteId: Property.ShortText({ displayName: 'Site ID', description: 'Marketplace site such as MLA, MLB, MLM, MCO, MLC, or MLU.', required: true }),
    query: Property.ShortText({ displayName: 'Query', required: false }),
    category: Property.ShortText({ displayName: 'Category ID', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    offset: Property.Number({ displayName: 'Offset', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const params = new URLSearchParams()
    addParam(params, 'q', props.query)
    addParam(params, 'category', props.category)
    addParam(params, 'limit', bounded(props.limit))
    addParam(params, 'offset', props.offset)
    return mercadoLibreRequest(context.auth, `/sites/${encodeURIComponent(String(props.siteId))}/search${query(params)}`)
  },
})

const listSellerItemsAction = createAction({
  name: 'list_seller_items',
  displayName: 'List Seller Items',
  description: 'List item IDs published by a Mercado Libre seller.',
  requireAuth: true,
  props: {
    sellerId: Property.ShortText({ displayName: 'Seller ID', required: true }),
    status: Property.ShortText({ displayName: 'Status', description: 'Optional listing status such as active, paused, closed.', required: false }),
    searchType: Property.ShortText({ displayName: 'Search Type', description: 'Optional provider search_type such as scan for large catalogs.', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    offset: Property.Number({ displayName: 'Offset', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const params = new URLSearchParams()
    addParam(params, 'status', props.status)
    addParam(params, 'search_type', props.searchType)
    addParam(params, 'limit', bounded(props.limit))
    addParam(params, 'offset', props.offset)
    return mercadoLibreRequest(context.auth, `/users/${encodeURIComponent(String(props.sellerId))}/items/search${query(params)}`)
  },
})

const getItemAction = createAction({
  name: 'get_item',
  displayName: 'Get Item',
  description: 'Get a Mercado Libre item/listing by item ID.',
  requireAuth: true,
  props: { itemId: Property.ShortText({ displayName: 'Item ID', required: true }) },
  async run(context) {
    const { itemId } = context.propsValue as { itemId: string }
    return mercadoLibreRequest(context.auth, `/items/${encodeURIComponent(itemId)}`)
  },
})

const createItemAction = createAction({
  name: 'create_item',
  displayName: 'Create Item',
  description: 'Create a Mercado Libre item/listing with the official item payload.',
  requireAuth: true,
  props: { item: Property.Json({ displayName: 'Item Payload', required: true }) },
  async run(context) {
    const { item } = context.propsValue as { item: JsonObject }
    return mercadoLibreRequest(context.auth, '/items', 'POST', item)
  },
})

const updateItemAction = createAction({
  name: 'update_item',
  displayName: 'Update Item',
  description: 'Update a Mercado Libre item/listing by item ID.',
  requireAuth: true,
  props: {
    itemId: Property.ShortText({ displayName: 'Item ID', required: true }),
    updates: Property.Json({ displayName: 'Item Updates', required: true }),
  },
  async run(context) {
    const { itemId, updates } = context.propsValue as { itemId: string; updates: JsonObject }
    return mercadoLibreRequest(context.auth, `/items/${encodeURIComponent(itemId)}`, 'PUT', updates)
  },
})

const updateItemStatusAction = createAction({
  name: 'update_item_status',
  displayName: 'Update Item Status',
  description: 'Pause, activate, or close a Mercado Libre item by updating its status.',
  requireAuth: true,
  props: {
    itemId: Property.ShortText({ displayName: 'Item ID', required: true }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: true,
      options: { options: [
        { label: 'Active', value: 'active' },
        { label: 'Paused', value: 'paused' },
        { label: 'Closed', value: 'closed' },
      ] },
    }),
  },
  async run(context) {
    const { itemId, status } = context.propsValue as { itemId: string; status: string }
    return mercadoLibreRequest(context.auth, `/items/${encodeURIComponent(itemId)}`, 'PUT', { status })
  },
})

const listOrdersAction = createAction({
  name: 'list_orders',
  displayName: 'List Orders',
  description: 'List Mercado Libre orders for a seller, buyer, or date range.',
  requireAuth: true,
  props: {
    sellerId: Property.ShortText({ displayName: 'Seller ID', required: false }),
    buyerId: Property.ShortText({ displayName: 'Buyer ID', required: false }),
    orderStatus: Property.ShortText({ displayName: 'Order Status', required: false }),
    dateCreatedFrom: Property.ShortText({ displayName: 'Date Created From', required: false }),
    dateCreatedTo: Property.ShortText({ displayName: 'Date Created To', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    offset: Property.Number({ displayName: 'Offset', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const params = new URLSearchParams()
    addParam(params, 'seller', props.sellerId)
    addParam(params, 'buyer', props.buyerId)
    addParam(params, 'order.status', props.orderStatus)
    addParam(params, 'order.date_created.from', props.dateCreatedFrom)
    addParam(params, 'order.date_created.to', props.dateCreatedTo)
    addParam(params, 'limit', bounded(props.limit))
    addParam(params, 'offset', props.offset)
    return mercadoLibreRequest(context.auth, `/orders/search${query(params)}`)
  },
})

const getOrderAction = createAction({
  name: 'get_order',
  displayName: 'Get Order',
  description: 'Get a Mercado Libre order by order ID.',
  requireAuth: true,
  props: { orderId: Property.ShortText({ displayName: 'Order ID', required: true }) },
  async run(context) {
    const { orderId } = context.propsValue as { orderId: string }
    return mercadoLibreRequest(context.auth, `/orders/${encodeURIComponent(orderId)}`)
  },
})

const getShipmentAction = createAction({
  name: 'get_shipment',
  displayName: 'Get Shipment',
  description: 'Get a Mercado Libre shipment by shipment ID.',
  requireAuth: true,
  props: { shipmentId: Property.ShortText({ displayName: 'Shipment ID', required: true }) },
  async run(context) {
    const { shipmentId } = context.propsValue as { shipmentId: string }
    return mercadoLibreRequest(context.auth, `/shipments/${encodeURIComponent(shipmentId)}`)
  },
})

const listQuestionsAction = createAction({
  name: 'list_questions',
  displayName: 'List Questions',
  description: 'List Mercado Libre item questions by seller, item, status, and pagination.',
  requireAuth: true,
  props: {
    sellerId: Property.ShortText({ displayName: 'Seller ID', required: false }),
    itemId: Property.ShortText({ displayName: 'Item ID', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    offset: Property.Number({ displayName: 'Offset', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const params = new URLSearchParams()
    addParam(params, 'seller_id', props.sellerId)
    addParam(params, 'item_id', props.itemId)
    addParam(params, 'status', props.status)
    addParam(params, 'limit', bounded(props.limit))
    addParam(params, 'offset', props.offset)
    return mercadoLibreRequest(context.auth, `/questions/search${query(params)}`)
  },
})

const answerQuestionAction = createAction({
  name: 'answer_question',
  displayName: 'Answer Question',
  description: 'Answer a Mercado Libre buyer question.',
  requireAuth: true,
  props: {
    questionId: Property.ShortText({ displayName: 'Question ID', required: true }),
    text: Property.LongText({ displayName: 'Answer Text', required: true }),
  },
  async run(context) {
    const { questionId, text } = context.propsValue as { questionId: string; text: string }
    return mercadoLibreRequest(context.auth, '/answers', 'POST', { question_id: questionId, text })
  },
})

const notificationProps = {
  topics: Property.Array({ displayName: 'Topics', description: 'Optional Mercado Libre notification topics such as items, orders_v2, questions, shipments.', required: false }),
}

function notificationTrigger(name: string, displayName: string, description: string, topics: string[]) {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.WEBHOOK,
    requireAuth: false,
    props: notificationProps,
    sampleData: { user_id: 123456, resource: '/orders/2000000001', topic: topics[0], attempts: 1, sent: '2026-06-22T00:00:00.000Z' },
    async onEnable(context) {
      await context.store.put('webhookUrl', context.webhookUrl)
    },
    async onDisable(context) {
      await context.store.delete('webhookUrl')
    },
    async run(context) {
      return filteredNotifications(context, topics)
    },
  })
}

const itemNotificationTrigger = notificationTrigger('item_notification_received', 'Item Notification Received', 'Receive Mercado Libre item/listing notification payloads.', ['items'])
const orderNotificationTrigger = notificationTrigger('order_notification_received', 'Order Notification Received', 'Receive Mercado Libre order notification payloads.', ['orders_v2'])
const questionNotificationTrigger = notificationTrigger('question_notification_received', 'Question Notification Received', 'Receive Mercado Libre question notification payloads.', ['questions'])
const shipmentNotificationTrigger = notificationTrigger('shipment_notification_received', 'Shipment Notification Received', 'Receive Mercado Libre shipment notification payloads.', ['shipments'])

const mercadoLibreAuth = PieceAuth.OAuth2({
  displayName: 'Mercado Libre OAuth2',
  description: 'Connect Mercado Libre with OAuth2. Choose the authorization host for the seller account country.',
  required: true,
  props: {
    authBaseUrl: Property.StaticDropdown({
      displayName: 'Authorization Host',
      required: false,
      defaultValue: 'https://auth.mercadolibre.com.ar',
      options: { options: [
        { label: 'Argentina', value: 'https://auth.mercadolibre.com.ar' },
        { label: 'Brazil', value: 'https://auth.mercadolivre.com.br' },
        { label: 'Mexico', value: 'https://auth.mercadolibre.com.mx' },
        { label: 'Chile', value: 'https://auth.mercadolibre.cl' },
        { label: 'Colombia', value: 'https://auth.mercadolibre.com.co' },
        { label: 'Uruguay', value: 'https://auth.mercadolibre.com.uy' },
      ] },
    }),
  },
  authUrl: '{authBaseUrl}/authorization',
  tokenUrl: 'https://api.mercadolibre.com/oauth/token',
  scope: [],
} as any)

export const mercadoLibre = createPiece({
  displayName: 'Mercado Libre',
  description: 'Manage Latin American Mercado Libre marketplace listings, orders, shipments, questions, and notifications.',
  logoUrl: 'https://weavz.io/integrations/mercado-libre.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: mercadoLibreAuth,
  actions: [
    getMyUserAction,
    searchCatalogAction,
    listSellerItemsAction,
    getItemAction,
    createItemAction,
    updateItemAction,
    updateItemStatusAction,
    listOrdersAction,
    getOrderAction,
    getShipmentAction,
    listQuestionsAction,
    answerQuestionAction,
  ],
  triggers: [itemNotificationTrigger, orderNotificationTrigger, questionNotificationTrigger, shipmentNotificationTrigger],
})
