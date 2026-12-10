import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

async function magentoRequest(auth: { baseUrl: string; accessToken: string }, path: string, method = 'GET', body?: Record<string, unknown>) {
  const url = `${auth.baseUrl.replace(/\/+$/, '')}/rest/V1${path}`
  const response = await fetch(url, {
    method,
    headers: {
      'Authorization': `Bearer ${auth.accessToken}`,
      'Content-Type': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Magento API error (${response.status}): ${error}`)
  }
  return response.json()
}

const listProductsAction = createAction({
  name: 'list_products',
  displayName: 'List Products',
  description: 'List products in Magento with optional filtering',
  requireAuth: true,
  props: {
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 20 }),
    currentPage: Property.Number({ displayName: 'Current Page', required: false, defaultValue: 1 }),
    searchTerm: Property.ShortText({ displayName: 'Search Term', description: 'Filter products by name', required: false }),
  },
  async run(context) {
    const { pageSize, currentPage, searchTerm } = context.propsValue as unknown as { pageSize?: number; currentPage?: number; searchTerm?: string }
    const auth = context.auth as unknown as { baseUrl: string; accessToken: string }
    const params = new URLSearchParams()
    params.set('searchCriteria[pageSize]', String(pageSize ?? 20))
    params.set('searchCriteria[currentPage]', String(currentPage ?? 1))
    if (searchTerm) {
      params.set('searchCriteria[filter_groups][0][filters][0][field]', 'name')
      params.set('searchCriteria[filter_groups][0][filters][0][value]', `%${searchTerm}%`)
      params.set('searchCriteria[filter_groups][0][filters][0][condition_type]', 'like')
    }
    return magentoRequest(auth, `/products?${params}`)
  },
})

const getProductAction = createAction({
  name: 'get_product',
  displayName: 'Get Product',
  description: 'Get a specific product by SKU',
  requireAuth: true,
  props: {
    sku: Property.ShortText({ displayName: 'SKU', required: true }),
  },
  async run(context) {
    const { sku } = context.propsValue as unknown as { sku: string }
    const auth = context.auth as unknown as { baseUrl: string; accessToken: string }
    return magentoRequest(auth, `/products/${encodeURIComponent(sku)}`)
  },
})

const createProductAction = createAction({
  name: 'create_product',
  displayName: 'Create Product',
  description: 'Create a new product in Magento',
  requireAuth: true,
  props: {
    sku: Property.ShortText({ displayName: 'SKU', required: true }),
    name: Property.ShortText({ displayName: 'Product Name', required: true }),
    price: Property.Number({ displayName: 'Price', required: true }),
    typeId: Property.StaticDropdown({
      displayName: 'Product Type', required: false, defaultValue: 'simple',
      options: { options: [{ label: 'Simple', value: 'simple' }, { label: 'Configurable', value: 'configurable' }, { label: 'Virtual', value: 'virtual' }, { label: 'Downloadable', value: 'downloadable' }] },
    }),
    attributeSetId: Property.Number({ displayName: 'Attribute Set ID', description: 'Default is 4 for most stores', required: false, defaultValue: 4 }),
    status: Property.StaticDropdown({
      displayName: 'Status', required: false, defaultValue: '1',
      options: { options: [{ label: 'Enabled', value: '1' }, { label: 'Disabled', value: '2' }] },
    }),
    weight: Property.Number({ displayName: 'Weight', required: false }),
  },
  async run(context) {
    const { sku, name, price, typeId, attributeSetId, status, weight } = context.propsValue as unknown as {
      sku: string; name: string; price: number; typeId?: string; attributeSetId?: number; status?: string; weight?: number
    }
    const auth = context.auth as unknown as { baseUrl: string; accessToken: string }
    const product: Record<string, unknown> = {
      sku,
      name,
      price,
      type_id: typeId ?? 'simple',
      attribute_set_id: attributeSetId ?? 4,
      status: Number(status ?? 1),
    }
    if (weight != null) product.weight = weight
    return magentoRequest(auth, '/products', 'POST', { product })
  },
})

const listOrdersAction = createAction({
  name: 'list_orders',
  displayName: 'List Orders',
  description: 'List orders in Magento with optional filtering',
  requireAuth: true,
  props: {
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 20 }),
    currentPage: Property.Number({ displayName: 'Current Page', required: false, defaultValue: 1 }),
    status: Property.ShortText({ displayName: 'Status', description: 'Filter by order status (e.g., pending, processing, complete)', required: false }),
  },
  async run(context) {
    const { pageSize, currentPage, status } = context.propsValue as unknown as { pageSize?: number; currentPage?: number; status?: string }
    const auth = context.auth as unknown as { baseUrl: string; accessToken: string }
    const params = new URLSearchParams()
    params.set('searchCriteria[pageSize]', String(pageSize ?? 20))
    params.set('searchCriteria[currentPage]', String(currentPage ?? 1))
    if (status) {
      params.set('searchCriteria[filter_groups][0][filters][0][field]', 'status')
      params.set('searchCriteria[filter_groups][0][filters][0][value]', status)
    }
    return magentoRequest(auth, `/orders?${params}`)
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
    const auth = context.auth as unknown as { baseUrl: string; accessToken: string }
    return magentoRequest(auth, `/orders/${orderId}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Magento REST API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    const auth = context.auth as unknown as { baseUrl: string; accessToken: string }
    return magentoRequest(auth, path, method, body ?? undefined)
  },
})

const newOrderTrigger = createTrigger({
  name: 'new_order',
  displayName: 'New Order',
  description: 'Triggers when a new order is placed in Magento',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: {
    entity_id: 1,
    increment_id: '000000001',
    status: 'pending',
    grand_total: 99.99,
    customer_email: 'customer@example.com',
    created_at: '2025-01-15T10:00:00',
  },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const auth = context.auth as unknown as { baseUrl: string; accessToken: string }
    const lastPoll = (await context.store.get<string>('lastPoll')) ?? new Date(0).toISOString()
    const now = new Date().toISOString()
    const params = new URLSearchParams()
    params.set('searchCriteria[filter_groups][0][filters][0][field]', 'created_at')
    params.set('searchCriteria[filter_groups][0][filters][0][value]', lastPoll)
    params.set('searchCriteria[filter_groups][0][filters][0][condition_type]', 'gt')
    params.set('searchCriteria[sortOrders][0][field]', 'created_at')
    params.set('searchCriteria[sortOrders][0][direction]', 'ASC')
    params.set('searchCriteria[pageSize]', '100')
    const result = await magentoRequest(auth, `/orders?${params}`) as { items?: unknown[] }
    await context.store.put('lastPoll', now)
    return result.items ?? []
  },
})

export const magento = createPiece({
  displayName: 'Magento',
  description: 'Open-source e-commerce platform for online stores and retail',
  logoUrl: 'https://weavz.io/integrations/magento.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your Magento store credentials',
    required: true,
    props: {
      baseUrl: Property.ShortText({ displayName: 'Store URL', description: 'Your Magento store URL (e.g., https://mystore.com)', required: true }),
      accessToken: PieceAuth.SecretText({ displayName: 'Access Token', description: 'Magento integration access token (System > Integrations)', required: true }),
    },
  }),
  actions: [listProductsAction, getProductAction, createProductAction, listOrdersAction, getOrderAction, customApiCallAction],
  triggers: [newOrderTrigger],
})
