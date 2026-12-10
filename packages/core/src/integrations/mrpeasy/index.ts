import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.mrpeasy.com/rest/v1'

async function mrpeasyRequest(apiKey: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Basic ${btoa(apiKey + ':')}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json() as any
  if (!response.ok) throw new Error(`MRPeasy API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const getInventoryAction = createAction({
  name: 'get_inventory',
  displayName: 'Get Inventory',
  description: 'List inventory items from MRPeasy',
  requireAuth: true,
  props: {
    per_page: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const { per_page } = context.propsValue as unknown as { per_page?: number }
    const query = `?per_page=${per_page ?? 50}`
    return mrpeasyRequest(context.auth as unknown as string, `/inventory-items${query}`)
  },
})

const getManufacturingOrderAction = createAction({
  name: 'get_manufacturing_order',
  displayName: 'Get Manufacturing Order',
  description: 'Get a manufacturing order by ID from MRPeasy',
  requireAuth: true,
  props: {
    orderId: Property.Number({ displayName: 'Order ID', required: true }),
  },
  async run(context) {
    const { orderId } = context.propsValue as unknown as { orderId: number }
    return mrpeasyRequest(context.auth as unknown as string, `/manufacturing-orders/${orderId}`)
  },
})

const createManufacturingOrderAction = createAction({
  name: 'create_manufacturing_order',
  displayName: 'Create Manufacturing Order',
  description: 'Create a new manufacturing order in MRPeasy',
  requireAuth: true,
  props: {
    product_id: Property.Number({ displayName: 'Product ID', required: true }),
    quantity: Property.Number({ displayName: 'Quantity', required: true }),
    start_date: Property.ShortText({ displayName: 'Start Date', description: 'YYYY-MM-DD', required: false }),
    due_date: Property.ShortText({ displayName: 'Due Date', description: 'YYYY-MM-DD', required: false }),
  },
  async run(context) {
    const { product_id, quantity, start_date, due_date } = context.propsValue as unknown as {
      product_id: number; quantity: number; start_date?: string; due_date?: string
    }
    const body: Record<string, unknown> = { product_id, quantity }
    if (start_date) body.start_date = start_date
    if (due_date) body.due_date = due_date
    return mrpeasyRequest(context.auth as unknown as string, '/manufacturing-orders', 'POST', body)
  },
})

const getSalesOrderAction = createAction({
  name: 'get_sales_order',
  displayName: 'Get Sales Order',
  description: 'Get a customer order by ID from MRPeasy',
  requireAuth: true,
  props: {
    orderId: Property.Number({ displayName: 'Order ID', required: true }),
  },
  async run(context) {
    const { orderId } = context.propsValue as unknown as { orderId: number }
    return mrpeasyRequest(context.auth as unknown as string, `/customer-orders/${orderId}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the MRPeasy API',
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
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /inventory-items)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return mrpeasyRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

// --- Triggers ---

const orderCreatedTrigger = createTrigger({
  name: 'order_created',
  displayName: 'Manufacturing Order Created',
  description: 'Triggers when a new manufacturing order is created in MRPeasy',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: { id: 123, product: 'Widget A', quantity: 50 },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const lastPoll = (await context.store.get('lastPoll') as string) || new Date(0).toISOString()
    const result = await mrpeasyRequest(context.auth as unknown as string, '/manufacturing-orders?sort=-created_at')
    await context.store.put('lastPoll', new Date().toISOString())
    const items = Array.isArray(result) ? result : (result.data || result.records || [])
    return items.filter((r: any) => new Date(r.created_at) > new Date(lastPoll))
  },
})

// --- Piece ---

export const mrpeasy = createPiece({
  displayName: 'MRPeasy',
  description: 'Cloud-based manufacturing resource planning software for small manufacturers',
  logoUrl: 'https://weavz.io/integrations/mrpeasy.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your MRPeasy API key (used as Basic Auth username)',
    required: true,
  }),
  actions: [getInventoryAction, getManufacturingOrderAction, createManufacturingOrderAction, getSalesOrderAction, customApiCallAction],
  triggers: [orderCreatedTrigger],
})
