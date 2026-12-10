import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

async function cin7Request(auth: { username: string; password: string }, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`https://api.cin7.com/api/v1${path}`, {
    method,
    headers: {
      'Authorization': 'Basic ' + btoa(`${auth.username}:${auth.password}`),
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data: any = await response.json()
  if (!response.ok) throw new Error(`Cin7 API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const getProductAction = createAction({
  name: 'get_product',
  displayName: 'Get Product',
  description: 'Get a product by ID',
  requireAuth: true,
  props: {
    productId: Property.Number({ displayName: 'Product ID', required: true }),
  },
  async run(context) {
    const { productId } = context.propsValue as unknown as { productId: number }
    const auth = context.auth as unknown as { username: string; password: string }
    return cin7Request(auth, `/Products/${productId}`)
  },
})

const createProductAction = createAction({
  name: 'create_product',
  displayName: 'Create Product',
  description: 'Create a new product in Cin7',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    sku: Property.ShortText({ displayName: 'SKU', required: true }),
    unitPrice: Property.Number({ displayName: 'Unit Price', required: false }),
    category: Property.ShortText({ displayName: 'Category', required: false }),
  },
  async run(context) {
    const { name, sku, unitPrice, category } = context.propsValue as unknown as {
      name: string; sku: string; unitPrice?: number; category?: string
    }
    const auth = context.auth as unknown as { username: string; password: string }
    const body: Record<string, unknown> = { name, sku }
    if (unitPrice !== undefined) body.unitPrice = unitPrice
    if (category) body.category = category
    return cin7Request(auth, '/Products', 'POST', body)
  },
})

const getSalesOrderAction = createAction({
  name: 'get_sales_order',
  displayName: 'Get Sales Order',
  description: 'Get a sales order by ID',
  requireAuth: true,
  props: {
    orderId: Property.Number({ displayName: 'Order ID', required: true }),
  },
  async run(context) {
    const { orderId } = context.propsValue as unknown as { orderId: number }
    const auth = context.auth as unknown as { username: string; password: string }
    return cin7Request(auth, `/SalesOrders/${orderId}`)
  },
})

const createSalesOrderAction = createAction({
  name: 'create_sales_order',
  displayName: 'Create Sales Order',
  description: 'Create a new sales order in Cin7',
  requireAuth: true,
  props: {
    memberId: Property.Number({ displayName: 'Member ID', required: true }),
    lineItems: Property.Json({
      displayName: 'Line Items',
      description: 'Array of line items: [{productId, qty, unitPrice}]',
      required: true,
    }),
  },
  async run(context) {
    const { memberId, lineItems } = context.propsValue as unknown as {
      memberId: number; lineItems: unknown
    }
    const auth = context.auth as unknown as { username: string; password: string }
    return cin7Request(auth, '/SalesOrders', 'POST', { memberId, lineItems })
  },
})

const getStockAction = createAction({
  name: 'get_stock',
  displayName: 'Get Stock',
  description: 'Get stock levels with optional filtering',
  requireAuth: true,
  props: {
    productId: Property.Number({ displayName: 'Product ID', required: false }),
    warehouseId: Property.Number({ displayName: 'Warehouse ID', required: false }),
  },
  async run(context) {
    const { productId, warehouseId } = context.propsValue as unknown as {
      productId?: number; warehouseId?: number
    }
    const auth = context.auth as unknown as { username: string; password: string }
    const params = new URLSearchParams()
    if (productId !== undefined) params.set('productId', String(productId))
    if (warehouseId !== undefined) params.set('warehouseId', String(warehouseId))
    const query = params.toString() ? `?${params}` : ''
    return cin7Request(auth, `/Stock${query}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Cin7 API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true, defaultValue: 'GET',
      options: { options: [
        { label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' },
        { label: 'DELETE', value: 'DELETE' },
      ]},
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /Products)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    const auth = context.auth as unknown as { username: string; password: string }
    return cin7Request(auth, path, method, body ?? undefined)
  },
})

// --- Triggers ---

const orderCreatedTrigger = createTrigger({
  name: 'order_created',
  displayName: 'Order Created',
  description: 'Triggers when a new sales order is created in Cin7',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: { id: 123, reference: 'SO-001' },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const lastPoll = (await context.store.get('lastPoll') as string) || new Date(0).toISOString()
    const auth = context.auth as unknown as { username: string; password: string }
    const result = await cin7Request(auth, '/SalesOrders?Sort=-CreatedDate')
    await context.store.put('lastPoll', new Date().toISOString())
    const orders = Array.isArray(result) ? result : (result.Results || [])
    return orders.filter((o: any) => new Date(o.CreatedDate || o.createdDate) > new Date(lastPoll))
  },
})

const stockChangedTrigger = createTrigger({
  name: 'stock_changed',
  displayName: 'Stock Changed',
  description: 'Triggers when stock movement occurs in Cin7',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: { id: 123, productId: 456, qty: 10 },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const lastPoll = (await context.store.get('lastPoll') as string) || new Date(0).toISOString()
    const auth = context.auth as unknown as { username: string; password: string }
    const result = await cin7Request(auth, '/StockMovement?Sort=-CreatedDate')
    await context.store.put('lastPoll', new Date().toISOString())
    const movements = Array.isArray(result) ? result : (result.Results || [])
    return movements.filter((m: any) => new Date(m.CreatedDate || m.createdDate) > new Date(lastPoll))
  },
})

// --- Piece ---

export const cin7 = createPiece({
  displayName: 'Cin7',
  description: 'Inventory and order management platform',
  logoUrl: 'https://weavz.io/integrations/cin7.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: PieceAuth.BasicAuth({
    displayName: 'Authentication',
    description: 'Your Cin7 credentials (username + API key as password)',
    required: true,
    username: {
      displayName: 'Username',
    },
    password: {
      displayName: 'API Key',
    },
  }),
  actions: [getProductAction, createProductAction, getSalesOrderAction, createSalesOrderAction, getStockAction, customApiCallAction],
  triggers: [orderCreatedTrigger, stockChangedTrigger],
})
