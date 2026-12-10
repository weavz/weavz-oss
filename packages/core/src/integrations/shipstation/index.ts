import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://ssapi.shipstation.com'

async function shipstationRequest(auth: { apiKey: string; apiSecret: string }, path: string, method = 'GET', body?: Record<string, unknown>) {
  const credentials = btoa(`${auth.apiKey}:${auth.apiSecret}`)
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Basic ${credentials}`,
      'Content-Type': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`ShipStation API error (${response.status}): ${error}`)
  }
  return response.json()
}

const listOrdersAction = createAction({
  name: 'list_orders',
  displayName: 'List Orders',
  description: 'List orders with optional filtering',
  requireAuth: true,
  props: {
    orderStatus: Property.ShortText({ displayName: 'Order Status', description: 'Filter by status (awaiting_payment, awaiting_shipment, shipped, on_hold, cancelled)', required: false }),
    orderNumber: Property.ShortText({ displayName: 'Order Number', description: 'Filter by order number', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 100 }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const { orderStatus, orderNumber, pageSize, page } = context.propsValue as unknown as {
      orderStatus?: string; orderNumber?: string; pageSize?: number; page?: number
    }
    const auth = context.auth as unknown as { apiKey: string; apiSecret: string }
    const params = new URLSearchParams()
    if (orderStatus) params.set('orderStatus', orderStatus)
    if (orderNumber) params.set('orderNumber', orderNumber)
    params.set('pageSize', String(pageSize ?? 100))
    params.set('page', String(page ?? 1))
    return shipstationRequest(auth, `/orders?${params}`)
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
    const auth = context.auth as unknown as { apiKey: string; apiSecret: string }
    return shipstationRequest(auth, `/orders/${orderId}`)
  },
})

const listShipmentsAction = createAction({
  name: 'list_shipments',
  displayName: 'List Shipments',
  description: 'List shipments with optional filtering',
  requireAuth: true,
  props: {
    orderId: Property.ShortText({ displayName: 'Order ID', description: 'Filter by order ID', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 100 }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const { orderId, pageSize, page } = context.propsValue as unknown as { orderId?: string; pageSize?: number; page?: number }
    const auth = context.auth as unknown as { apiKey: string; apiSecret: string }
    const params = new URLSearchParams()
    if (orderId) params.set('orderId', orderId)
    params.set('pageSize', String(pageSize ?? 100))
    params.set('page', String(page ?? 1))
    return shipstationRequest(auth, `/shipments?${params}`)
  },
})

const createLabelAction = createAction({
  name: 'create_label',
  displayName: 'Create Label',
  description: 'Create a shipping label for an order',
  requireAuth: true,
  props: {
    orderId: Property.Number({ displayName: 'Order ID', required: true }),
    carrierCode: Property.ShortText({ displayName: 'Carrier Code', description: 'Carrier code (e.g., stamps_com, fedex, ups)', required: true }),
    serviceCode: Property.ShortText({ displayName: 'Service Code', description: 'Service code (e.g., usps_priority_mail)', required: true }),
    packageCode: Property.ShortText({ displayName: 'Package Code', description: 'Package code (e.g., package)', required: true }),
    weight: Property.LongText({ displayName: 'Weight (JSON)', description: 'Weight object as JSON, e.g., {"value": 24, "units": "ounces"}', required: true }),
    testLabel: Property.Checkbox({ displayName: 'Test Label', description: 'Create a test label', required: false, defaultValue: false }),
  },
  async run(context) {
    const { orderId, carrierCode, serviceCode, packageCode, weight, testLabel } = context.propsValue as unknown as {
      orderId: number; carrierCode: string; serviceCode: string; packageCode: string; weight: string; testLabel?: boolean
    }
    const auth = context.auth as unknown as { apiKey: string; apiSecret: string }
    let parsedWeight: Record<string, unknown>
    try { parsedWeight = JSON.parse(weight) } catch { throw new Error('Invalid JSON in weight field') }
    return shipstationRequest(auth, '/shipments/createlabel', 'POST', {
      orderId,
      carrierCode,
      serviceCode,
      packageCode,
      weight: parsedWeight,
      testLabel: testLabel ?? false,
    })
  },
})

const listCarriersAction = createAction({
  name: 'list_carriers',
  displayName: 'List Carriers',
  description: 'List all shipping carriers available on your account',
  requireAuth: true,
  props: {},
  async run(context) {
    const auth = context.auth as unknown as { apiKey: string; apiSecret: string }
    return shipstationRequest(auth, '/carriers')
  },
})

export const shipstation = createPiece({
  displayName: 'ShipStation',
  description: 'Shipping and order fulfillment platform for ecommerce',
  logoUrl: 'https://cdn.activepieces.com/pieces/shipstation.png',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your ShipStation API credentials',
    required: true,
    props: {
      apiKey: Property.ShortText({ displayName: 'API Key', description: 'ShipStation API key', required: true }),
      apiSecret: PieceAuth.SecretText({ displayName: 'API Secret', description: 'ShipStation API secret', required: true }),
    },
  }),
  actions: [listOrdersAction, getOrderAction, listShipmentsAction, createLabelAction, listCarriersAction],
  triggers: [],
})
