import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.fishbowlinventory.com/api'

async function fishbowlRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>): Promise<any> {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`Fishbowl API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const getProductAction = createAction({
  name: 'get_product',
  displayName: 'Get Product',
  description: 'Get a product by ID from Fishbowl',
  requireAuth: true,
  props: {
    productId: Property.ShortText({ displayName: 'Product ID', required: true }),
  },
  async run(context) {
    const { productId } = context.propsValue as unknown as { productId: string }
    return fishbowlRequest(context.auth as unknown as string, `/products/${productId}`)
  },
})

const createProductAction = createAction({
  name: 'create_product',
  displayName: 'Create Product',
  description: 'Create a new product in Fishbowl',
  requireAuth: true,
  props: {
    num: Property.ShortText({ displayName: 'Part Number', required: true }),
    description: Property.ShortText({ displayName: 'Description', required: true }),
    uom: Property.ShortText({ displayName: 'Unit of Measure', required: false, defaultValue: 'Each' }),
    price: Property.Number({ displayName: 'Price', required: false }),
  },
  async run(context) {
    const { num, description, uom, price } = context.propsValue as unknown as {
      num: string; description: string; uom?: string; price?: number
    }
    const body: Record<string, unknown> = { num, description, uom: uom ?? 'Each' }
    if (price !== undefined) body.price = price
    return fishbowlRequest(context.auth as unknown as string, '/products', 'POST', body)
  },
})

const createSalesOrderAction = createAction({
  name: 'create_sales_order',
  displayName: 'Create Sales Order',
  description: 'Create a new sales order in Fishbowl',
  requireAuth: true,
  props: {
    customerName: Property.ShortText({ displayName: 'Customer Name', required: true }),
    items: Property.Json({ displayName: 'Items', description: 'Array of {productNum, quantity, price}', required: true }),
  },
  async run(context) {
    const { customerName, items } = context.propsValue as unknown as {
      customerName: string; items: Array<{ productNum: string; quantity: number; price?: number }>
    }
    return fishbowlRequest(context.auth as unknown as string, '/sales-orders', 'POST', { customerName, items })
  },
})

const getInventoryAction = createAction({
  name: 'get_inventory',
  displayName: 'Get Inventory',
  description: 'Get inventory levels from Fishbowl',
  requireAuth: true,
  props: {
    partNumber: Property.ShortText({ displayName: 'Part Number', description: 'Filter by part number', required: false }),
    warehouseId: Property.ShortText({ displayName: 'Warehouse ID', description: 'Filter by warehouse', required: false }),
  },
  async run(context) {
    const { partNumber, warehouseId } = context.propsValue as unknown as {
      partNumber?: string; warehouseId?: string
    }
    const params = new URLSearchParams()
    if (partNumber) params.set('partNumber', partNumber)
    if (warehouseId) params.set('warehouseId', warehouseId)
    const query = params.toString() ? `?${params}` : ''
    return fishbowlRequest(context.auth as unknown as string, `/inventory${query}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Fishbowl API',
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
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /products)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return fishbowlRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

// --- Triggers ---

const orderCreatedTrigger = createTrigger({
  name: 'order_created',
  displayName: 'Sales Order Created',
  description: 'Triggers when a new sales order is created in Fishbowl',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: { id: '123', customerName: 'Acme Corp' },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const lastPoll = (await context.store.get('lastPoll') as string) || new Date(0).toISOString()
    const result = await fishbowlRequest(context.auth as unknown as string, '/sales-orders?sort=-createdDate')
    await context.store.put('lastPoll', new Date().toISOString())
    const items = Array.isArray(result) ? result : (result.data || result.records || [])
    return items.filter((r: any) => new Date(r.createdDate || r.created_at) > new Date(lastPoll))
  },
})

const inventoryUpdatedTrigger = createTrigger({
  name: 'inventory_updated',
  displayName: 'Inventory Updated',
  description: 'Triggers when inventory movements occur in Fishbowl',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: { productNum: 'PART-001', quantity: 50 },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const lastPoll = (await context.store.get('lastPoll') as string) || new Date(0).toISOString()
    const result = await fishbowlRequest(context.auth as unknown as string, '/inventory/movements?sort=-date')
    await context.store.put('lastPoll', new Date().toISOString())
    const items = Array.isArray(result) ? result : (result.data || result.records || [])
    return items.filter((r: any) => new Date(r.date || r.created_at) > new Date(lastPoll))
  },
})

// --- Piece ---

export const fishbowl = createPiece({
  displayName: 'Fishbowl',
  description: 'Inventory management and manufacturing solution',
  logoUrl: 'https://weavz.io/integrations/fishbowl.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: PieceAuth.SecretText({
    displayName: 'API Token',
    description: 'Your Fishbowl API token',
    required: true,
  }),
  actions: [getProductAction, createProductAction, createSalesOrderAction, getInventoryAction, customApiCallAction],
  triggers: [orderCreatedTrigger, inventoryUpdatedTrigger],
})
