import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.katanamrp.com/v1'

async function katanaRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>): Promise<any> {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`Katana MRP API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const getProductAction = createAction({
  name: 'get_product',
  displayName: 'Get Product',
  description: 'Get a product by ID from Katana MRP',
  requireAuth: true,
  props: {
    productId: Property.Number({ displayName: 'Product ID', required: true }),
  },
  async run(context) {
    const { productId } = context.propsValue as unknown as { productId: number }
    return katanaRequest(context.auth as unknown as string, `/products/${productId}`)
  },
})

const createProductAction = createAction({
  name: 'create_product',
  displayName: 'Create Product',
  description: 'Create a new product in Katana MRP',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    sku: Property.ShortText({ displayName: 'SKU', required: true }),
    category: Property.ShortText({ displayName: 'Category', required: false }),
    sales_price: Property.Number({ displayName: 'Sales Price', required: false }),
  },
  async run(context) {
    const { name, sku, category, sales_price } = context.propsValue as unknown as {
      name: string; sku: string; category?: string; sales_price?: number
    }
    const body: Record<string, unknown> = { name, sku }
    if (category) body.category = category
    if (sales_price !== undefined) body.sales_price = sales_price
    return katanaRequest(context.auth as unknown as string, '/products', 'POST', body)
  },
})

const getManufacturingOrderAction = createAction({
  name: 'get_manufacturing_order',
  displayName: 'Get Manufacturing Order',
  description: 'Get a manufacturing order by ID from Katana MRP',
  requireAuth: true,
  props: {
    orderId: Property.Number({ displayName: 'Order ID', required: true }),
  },
  async run(context) {
    const { orderId } = context.propsValue as unknown as { orderId: number }
    return katanaRequest(context.auth as unknown as string, `/manufacturing_orders/${orderId}`)
  },
})

const createManufacturingOrderAction = createAction({
  name: 'create_manufacturing_order',
  displayName: 'Create Manufacturing Order',
  description: 'Create a new manufacturing order in Katana MRP',
  requireAuth: true,
  props: {
    product_id: Property.Number({ displayName: 'Product ID', required: true }),
    quantity: Property.Number({ displayName: 'Quantity', required: true }),
    planned_start: Property.ShortText({ displayName: 'Planned Start', description: 'ISO date string', required: false }),
    notes: Property.ShortText({ displayName: 'Notes', required: false }),
  },
  async run(context) {
    const { product_id, quantity, planned_start, notes } = context.propsValue as unknown as {
      product_id: number; quantity: number; planned_start?: string; notes?: string
    }
    const body: Record<string, unknown> = { product_id, quantity }
    if (planned_start) body.planned_start = planned_start
    if (notes) body.notes = notes
    return katanaRequest(context.auth as unknown as string, '/manufacturing_orders', 'POST', body)
  },
})

const getInventoryAction = createAction({
  name: 'get_inventory',
  displayName: 'Get Inventory',
  description: 'Get inventory levels from Katana MRP',
  requireAuth: true,
  props: {
    product_id: Property.Number({ displayName: 'Product ID', description: 'Filter by product', required: false }),
    warehouse_id: Property.Number({ displayName: 'Warehouse ID', description: 'Filter by warehouse', required: false }),
  },
  async run(context) {
    const { product_id, warehouse_id } = context.propsValue as unknown as {
      product_id?: number; warehouse_id?: number
    }
    const params = new URLSearchParams()
    if (product_id !== undefined) params.set('product_id', String(product_id))
    if (warehouse_id !== undefined) params.set('warehouse_id', String(warehouse_id))
    const query = params.toString() ? `?${params}` : ''
    return katanaRequest(context.auth as unknown as string, `/inventory${query}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Katana MRP API',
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
    return katanaRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

// --- Triggers ---

const orderCreatedTrigger = createTrigger({
  name: 'order_created',
  displayName: 'Manufacturing Order Created',
  description: 'Triggers when a new manufacturing order is created in Katana MRP',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: { id: 123, product_id: 456, quantity: 100 },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const lastPoll = (await context.store.get('lastPoll') as string) || new Date(0).toISOString()
    const result = await katanaRequest(context.auth as unknown as string, '/manufacturing_orders?sort=-created_at')
    await context.store.put('lastPoll', new Date().toISOString())
    const items = Array.isArray(result) ? result : (result.data || result.records || [])
    return items.filter((r: any) => new Date(r.created_at) > new Date(lastPoll))
  },
})

const inventoryChangedTrigger = createTrigger({
  name: 'inventory_changed',
  displayName: 'Inventory Changed',
  description: 'Triggers when inventory movements occur in Katana MRP',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: { id: 123, product_id: 456, quantity_change: -10 },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const lastPoll = (await context.store.get('lastPoll') as string) || new Date(0).toISOString()
    const result = await katanaRequest(context.auth as unknown as string, '/inventory_movements?sort=-created_at')
    await context.store.put('lastPoll', new Date().toISOString())
    const items = Array.isArray(result) ? result : (result.data || result.records || [])
    return items.filter((r: any) => new Date(r.created_at) > new Date(lastPoll))
  },
})

// --- Piece ---

export const katanaMrp = createPiece({
  displayName: 'Katana MRP',
  description: 'Manufacturing resource planning and inventory management',
  logoUrl: 'https://weavz.io/integrations/katana-mrp.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Katana MRP API key',
    required: true,
  }),
  actions: [getProductAction, createProductAction, getManufacturingOrderAction, createManufacturingOrderAction, getInventoryAction, customApiCallAction],
  triggers: [orderCreatedTrigger, inventoryChangedTrigger],
})
