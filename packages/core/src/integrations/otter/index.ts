import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

const DEFAULT_BASE_URL = 'https://public-api.tryotter.com'
const OTTER_SCOPES = [
  'organization.read',
  'menus.read',
  'menus.upsert',
  'menus.publish',
  'manager.orders',
  'manager.menus',
  'catalog',
  'delivery.provider',
  'finance',
  'manager.storefront',
  'inventory.read',
  'reports',
]

const otterAuth = PieceAuth.OAuth2({
  displayName: 'Otter OAuth2',
  description: 'Use an Otter client-credentials OAuth app configured in Weavz custom OAuth apps.',
  required: true,
  authUrl: `${DEFAULT_BASE_URL}/v1/auth/oauth2/authorize`,
  tokenUrl: `${DEFAULT_BASE_URL}/v1/auth/token`,
  scope: OTTER_SCOPES,
})
;(otterAuth as unknown as { grantType: string; authorizationMethod: string }).grantType = 'client_credentials'
;(otterAuth as unknown as { grantType: string; authorizationMethod: string }).authorizationMethod = 'BODY'

function toQuery(values: Record<string, string | number | boolean | undefined>) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && value !== '') params.set(key, String(value))
  }
  const text = params.toString()
  return text ? `?${text}` : ''
}

function requireConfirm(value: unknown, action: string) {
  if (value !== true) throw new Error(`${action} requires explicit confirmation.`)
}

async function otterRequest(context: any, path: string, method = 'GET', body?: JsonObject, storeId?: string): Promise<unknown> {
  if (!path.startsWith('/')) throw new Error('Path must start with /.')
  const token = (context.auth as { access_token?: string }).access_token
  if (!token) throw new Error('Otter OAuth access token is required.')
  const response = await fetch(`${DEFAULT_BASE_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
      ...(storeId ? { 'X-Store-Id': storeId } : {}),
      ...(body && method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const payload = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Otter API error (${response.status}): ${JSON.stringify(payload)}`)
  return payload
}

const storeIdProp = Property.ShortText({ displayName: 'Store ID', description: 'Value sent as the X-Store-Id header.', required: true })

const listStoresAction = createAction({
  name: 'list_stores',
  displayName: 'List Stores',
  description: 'List stores for an organization brand.',
  requireAuth: true,
  props: {
    brandId: Property.ShortText({ displayName: 'Brand ID', required: true }),
  },
  async run(context) {
    const { brandId } = context.propsValue as { brandId: string }
    return otterRequest(context, `/v1/brands/${encodeURIComponent(brandId)}/stores`)
  },
})

const getMenusAction = createAction({
  name: 'get_menus',
  displayName: 'Get Menus',
  description: 'Get current menus for a store.',
  requireAuth: true,
  props: { storeId: storeIdProp },
  async run(context) {
    const props = context.propsValue as { storeId: string }
    return otterRequest(context, '/v1/menus', 'GET', undefined, props.storeId)
  },
})

const upsertMenusAction = createAction({
  name: 'upsert_menus',
  displayName: 'Upsert Menus',
  description: 'Create or update store menus. Requires confirmation.',
  requireAuth: true,
  props: {
    storeId: storeIdProp,
    menus: Property.Json({ displayName: 'Menus Payload', required: true }),
    confirmUpsert: Property.Checkbox({ displayName: 'Confirm Upsert', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { storeId: string; menus: JsonObject; confirmUpsert?: boolean }
    requireConfirm(props.confirmUpsert, 'Upserting Otter menus')
    return otterRequest(context, '/v1/menus', 'POST', props.menus, props.storeId)
  },
})

const publishMenusAction = createAction({
  name: 'publish_menus',
  displayName: 'Publish Menus',
  description: 'Publish menus to selected targets for a store. Requires confirmation.',
  requireAuth: true,
  props: {
    storeId: storeIdProp,
    publishRequest: Property.Json({ displayName: 'Publish Request', required: true }),
    confirmPublish: Property.Checkbox({ displayName: 'Confirm Publish', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { storeId: string; publishRequest: JsonObject; confirmPublish?: boolean }
    requireConfirm(props.confirmPublish, 'Publishing Otter menus')
    return otterRequest(context, '/v1/manager/menus/publish', 'POST', props.publishRequest, props.storeId)
  },
})

const fetchOrderFeedAction = createAction({
  name: 'fetch_order_feed',
  displayName: 'Fetch Order Feed',
  description: 'Fetch the Otter order feed for a store.',
  requireAuth: true,
  props: {
    storeId: storeIdProp,
    from: Property.ShortText({ displayName: 'From', description: 'Optional lower-bound cursor or timestamp.', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const props = context.propsValue as { storeId: string; from?: string; limit?: number }
    return otterRequest(context, `/v1/manager/orders/feed${toQuery({ from: props.from, limit: props.limit ?? 100 })}`, 'GET', undefined, props.storeId)
  },
})

const getOrderAction = createAction({
  name: 'get_order',
  displayName: 'Get Order',
  description: 'Fetch one order with manager information.',
  requireAuth: true,
  props: {
    storeId: storeIdProp,
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { storeId: string; orderId: string }
    return otterRequest(context, `/v1/manager/orders/${encodeURIComponent(props.orderId)}`, 'GET', undefined, props.storeId)
  },
})

function orderPostAction(name: string, displayName: string, path: string, description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      storeId: storeIdProp,
      orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
      body: Property.Json({ displayName: 'Body', required: false }),
      confirmAction: Property.Checkbox({ displayName: 'Confirm Action', required: true, defaultValue: false }),
    },
    async run(context) {
      const props = context.propsValue as { storeId: string; orderId: string; body?: JsonObject; confirmAction?: boolean }
      requireConfirm(props.confirmAction, displayName)
      return otterRequest(context, path.replace('{orderId}', encodeURIComponent(props.orderId)), 'POST', props.body ?? {}, props.storeId)
    },
  })
}

const listInventorySummariesAction = createAction({
  name: 'list_inventory_summaries',
  displayName: 'List Inventory Summaries',
  description: 'List inventory summaries for a store.',
  requireAuth: true,
  props: { storeId: storeIdProp },
  async run(context) {
    const props = context.propsValue as { storeId: string }
    return otterRequest(context, '/v1/inventory/summaries', 'GET', undefined, props.storeId)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a bounded custom call to the Otter Public API.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      options: { options: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((value) => ({ label: value, value })) },
    }),
    storeId: Property.ShortText({ displayName: 'Store ID Header', required: false }),
    path: Property.ShortText({ displayName: 'Path', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Non-GET Call', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { method: string; storeId?: string; path: string; body?: JsonObject; confirmMutation?: boolean }
    if (props.method !== 'GET') requireConfirm(props.confirmMutation, `Custom ${props.method} Otter API call`)
    return otterRequest(context, props.path, props.method, props.body, props.storeId)
  },
})

const webhookTrigger = createTrigger({
  name: 'webhook_event',
  displayName: 'Webhook Event',
  description: 'Receive Otter order, menu, delivery, storefront, report, or ping webhook payloads.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: { type: 'orders.status_update', storeId: 'store_123', orderId: 'order_123' },
  async onEnable() {},
  async onDisable() {},
  async run(context) {
    return [context.payload.body]
  },
})

export const otter = createPiece({
  displayName: 'Otter',
  description: 'Manage Otter stores, menus, orders, delivery, inventory, storefront state, and webhook operations.',
  logoUrl: 'https://weavz.io/integrations/otter.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: otterAuth,
  actions: [
    listStoresAction,
    getMenusAction,
    upsertMenusAction,
    publishMenusAction,
    fetchOrderFeedAction,
    getOrderAction,
    orderPostAction('request_order_confirmation', 'Request Order Confirmation', '/v1/manager/orders/{orderId}/confirmation', 'Request order confirmation. Requires confirmation.'),
    orderPostAction('request_order_cancelation', 'Request Order Cancelation', '/v1/manager/orders/{orderId}/cancelation', 'Request order cancelation. Requires confirmation.'),
    orderPostAction('mark_order_ready', 'Mark Order Ready', '/v1/manager/orders/{orderId}/ready', 'Mark an order as ready for pickup. Requires confirmation.'),
    orderPostAction('mark_order_fulfilled', 'Mark Order Fulfilled', '/v1/manager/orders/{orderId}/fulfilled', 'Mark an order as fulfilled. Requires confirmation.'),
    orderPostAction('close_dine_in_order', 'Close Dine-In Order', '/v1/manager/orders/{orderId}/close', 'Close a dine-in/open-tab order. Requires confirmation.'),
    listInventorySummariesAction,
    customApiCallAction,
  ],
  triggers: [webhookTrigger],
})
