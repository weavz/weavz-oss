import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.squarespace.com/1.0'

async function squarespaceRequest(accessToken: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`Squarespace API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const listOrdersAction = createAction({
  name: 'list_orders',
  displayName: 'List Orders',
  description: 'List commerce orders with optional filtering',
  requireAuth: true,
  props: {
    modifiedAfter: Property.ShortText({ displayName: 'Modified After', description: 'ISO 8601 datetime', required: false }),
    modifiedBefore: Property.ShortText({ displayName: 'Modified Before', description: 'ISO 8601 datetime', required: false }),
    fulfillmentStatus: Property.StaticDropdown({
      displayName: 'Fulfillment Status', required: false,
      options: { options: [
        { label: 'Pending', value: 'PENDING' },
        { label: 'Fulfilled', value: 'FULFILLED' },
        { label: 'Canceled', value: 'CANCELED' },
      ]},
    }),
  },
  async run(context) {
    const { modifiedAfter, modifiedBefore, fulfillmentStatus } = context.propsValue as unknown as {
      modifiedAfter?: string; modifiedBefore?: string; fulfillmentStatus?: string
    }
    const params = new URLSearchParams()
    if (modifiedAfter) params.set('modifiedAfter', modifiedAfter)
    if (modifiedBefore) params.set('modifiedBefore', modifiedBefore)
    if (fulfillmentStatus) params.set('fulfillmentStatus', fulfillmentStatus)
    const qs = params.toString()
    return squarespaceRequest(
      (context.auth as unknown as { access_token: string }).access_token,
      `/commerce/orders${qs ? '?' + qs : ''}`,
    )
  },
})

const getOrderAction = createAction({
  name: 'get_order',
  displayName: 'Get Order',
  description: 'Get a specific order by ID',
  requireAuth: true,
  props: {
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
  },
  async run(context) {
    const { orderId } = context.propsValue as unknown as { orderId: string }
    return squarespaceRequest(
      (context.auth as unknown as { access_token: string }).access_token,
      `/commerce/orders/${orderId}`,
    )
  },
})

const listProductsAction = createAction({
  name: 'list_products',
  displayName: 'List Products',
  description: 'List commerce products',
  requireAuth: true,
  props: {
    modifiedAfter: Property.ShortText({ displayName: 'Modified After', description: 'ISO 8601 datetime', required: false }),
    cursor: Property.ShortText({ displayName: 'Cursor', description: 'Pagination cursor', required: false }),
  },
  async run(context) {
    const { modifiedAfter, cursor } = context.propsValue as unknown as { modifiedAfter?: string; cursor?: string }
    const params = new URLSearchParams()
    if (modifiedAfter) params.set('modifiedAfter', modifiedAfter)
    if (cursor) params.set('cursor', cursor)
    const qs = params.toString()
    return squarespaceRequest(
      (context.auth as unknown as { access_token: string }).access_token,
      `/commerce/products${qs ? '?' + qs : ''}`,
    )
  },
})

const getInventoryAction = createAction({
  name: 'get_inventory',
  displayName: 'Get Inventory',
  description: 'Get inventory for all products',
  requireAuth: true,
  props: {
    cursor: Property.ShortText({ displayName: 'Cursor', description: 'Pagination cursor', required: false }),
  },
  async run(context) {
    const { cursor } = context.propsValue as unknown as { cursor?: string }
    const params = cursor ? `?cursor=${cursor}` : ''
    return squarespaceRequest(
      (context.auth as unknown as { access_token: string }).access_token,
      `/commerce/inventory${params}`,
    )
  },
})

const listPagesAction = createAction({
  name: 'list_pages',
  displayName: 'List Pages',
  description: 'List content pages on the site',
  requireAuth: true,
  props: {
    type: Property.StaticDropdown({
      displayName: 'Page Type', required: false,
      options: { options: [
        { label: 'Page', value: 'page' },
        { label: 'Collection', value: 'collection' },
        { label: 'Blog', value: 'blog' },
      ]},
    }),
  },
  async run(context) {
    const { type } = context.propsValue as unknown as { type?: string }
    const params = type ? `?type=${type}` : ''
    return squarespaceRequest(
      (context.auth as unknown as { access_token: string }).access_token,
      `/content/pages${params}`,
    )
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Squarespace API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [
        { label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' },
        { label: 'DELETE', value: 'DELETE' },
      ]},
    }),
    path: Property.ShortText({ displayName: 'Path', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
    queryParams: Property.Object({ displayName: 'Query Parameters', required: false }),
  },
  async run(context) {
    const { method, path, body, queryParams } = context.propsValue as unknown as {
      method: string; path: string; body?: Record<string, unknown>; queryParams?: Record<string, string>
    }
    const params = queryParams && Object.keys(queryParams).length > 0 ? '?' + new URLSearchParams(queryParams).toString() : ''
    return squarespaceRequest(
      (context.auth as unknown as { access_token: string }).access_token,
      `${path}${params}`, method, body ?? undefined,
    )
  },
})

// --- Triggers ---

const newOrderTrigger = createTrigger({
  name: 'new_order',
  displayName: 'New Order',
  description: 'Triggers when a new order is created',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: {
    orderId: '123',
    orderNumber: '1001',
    grandTotal: { value: '50.00' },
  },
  async onEnable(context) {
    const res = await squarespaceRequest(
      (context.auth as unknown as { access_token: string }).access_token,
      '/webhook_subscriptions', 'POST', {
        endpointUrl: context.webhookUrl,
        topics: ['order.create'],
      },
    )
    await context.store.put('subscriptionId', (res as { id: string }).id)
  },
  async onDisable(context) {
    const subscriptionId = (await context.store.get('subscriptionId')) as string | null
    if (subscriptionId) {
      try {
        await squarespaceRequest(
          (context.auth as unknown as { access_token: string }).access_token,
          `/webhook_subscriptions/${subscriptionId}`, 'DELETE',
        )
      } catch { /* ignore cleanup errors */ }
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

const formSubmissionTrigger = createTrigger({
  name: 'form_submission',
  displayName: 'Form Submission',
  description: 'Triggers when a form is submitted on the site',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: {
    formId: '123',
    data: {},
  },
  async onEnable(context) {
    const res = await squarespaceRequest(
      (context.auth as unknown as { access_token: string }).access_token,
      '/webhook_subscriptions', 'POST', {
        endpointUrl: context.webhookUrl,
        topics: ['form_submission.create'],
      },
    )
    await context.store.put('subscriptionId', (res as { id: string }).id)
  },
  async onDisable(context) {
    const subscriptionId = (await context.store.get('subscriptionId')) as string | null
    if (subscriptionId) {
      try {
        await squarespaceRequest(
          (context.auth as unknown as { access_token: string }).access_token,
          `/webhook_subscriptions/${subscriptionId}`, 'DELETE',
        )
      } catch { /* ignore cleanup errors */ }
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

// --- Piece ---

export const squarespace = createPiece({
  displayName: 'Squarespace',
  description: 'Website builder and eCommerce platform for online stores, portfolios, and content sites',
  logoUrl: 'https://weavz.io/integrations/squarespace.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: PieceAuth.OAuth2({
    displayName: 'Authentication',
    description: 'Connect your Squarespace account',
    required: true,
    authUrl: 'https://login.squarespace.com/api/1/login/oauth/provider/authorize',
    tokenUrl: 'https://login.squarespace.com/api/1/login/oauth/provider/tokens',
    scope: ['website.orders', 'website.orders.read', 'website.products', 'website.products.read', 'website.inventory', 'website.inventory.read'],
  }),
  actions: [listOrdersAction, getOrderAction, listProductsAction, getInventoryAction, listPagesAction, customApiCallAction],
  triggers: [newOrderTrigger, formSubmissionTrigger],
})
