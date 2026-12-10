import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://connect.squareup.com/v2'

async function squareRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
      'Square-Version': '2024-01-18',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`Square API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const listLocationsAction = createAction({
  name: 'list_locations',
  displayName: 'List Locations',
  description: 'List Square seller locations.',
  requireAuth: true,
  props: {},
  async run(context) {
    return squareRequest(context.auth as unknown as string, '/locations')
  },
})

const listCatalogObjectsAction = createAction({
  name: 'list_catalog_objects',
  displayName: 'List Catalog Objects',
  description: 'List Square catalog objects such as items, variations, modifiers, taxes, and discounts.',
  requireAuth: true,
  props: {
    types: Property.ShortText({ displayName: 'Types', description: 'Comma-separated catalog object types, for example ITEM,ITEM_VARIATION,MODIFIER.', required: false }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { types?: string; cursor?: string }
    const params = new URLSearchParams()
    if (props.types) params.set('types', props.types)
    if (props.cursor) params.set('cursor', props.cursor)
    const qs = params.toString()
    return squareRequest(context.auth as unknown as string, `/catalog/list${qs ? '?' + qs : ''}`)
  },
})

const getCatalogObjectAction = createAction({
  name: 'get_catalog_object',
  displayName: 'Get Catalog Object',
  description: 'Get a Square catalog object by ID with related objects.',
  requireAuth: true,
  props: {
    objectId: Property.ShortText({ displayName: 'Object ID', required: true }),
    includeRelatedObjects: Property.Checkbox({ displayName: 'Include Related Objects', required: false, defaultValue: true }),
  },
  async run(context) {
    const props = context.propsValue as { objectId: string; includeRelatedObjects?: boolean }
    return squareRequest(context.auth as unknown as string, `/catalog/object/${encodeURIComponent(props.objectId)}?include_related_objects=${props.includeRelatedObjects !== false}`)
  },
})

const createPaymentAction = createAction({
  name: 'create_payment',
  displayName: 'Create Payment',
  description: 'Create a payment in Square',
  requireAuth: true,
  props: {
    source_id: Property.ShortText({ displayName: 'Source ID', description: 'Payment source nonce or card ID', required: true }),
    amount: Property.Number({ displayName: 'Amount', description: 'Amount in cents', required: true }),
    currency: Property.ShortText({ displayName: 'Currency', description: 'ISO 4217 currency code', required: true, defaultValue: 'USD' }),
    location_id: Property.ShortText({ displayName: 'Location ID', required: true }),
  },
  async run(context) {
    const { source_id, amount, currency, location_id } = context.propsValue as unknown as {
      source_id: string; amount: number; currency: string; location_id: string
    }
    return squareRequest(context.auth as unknown as string, '/payments', 'POST', {
      source_id,
      amount_money: { amount, currency },
      location_id,
      idempotency_key: crypto.randomUUID(),
    })
  },
})

const listPaymentsAction = createAction({
  name: 'list_payments',
  displayName: 'List Payments',
  description: 'List payments with optional filtering',
  requireAuth: true,
  props: {
    location_id: Property.ShortText({ displayName: 'Location ID', required: false }),
    begin_time: Property.ShortText({ displayName: 'Begin Time', description: 'RFC 3339 timestamp', required: false }),
    end_time: Property.ShortText({ displayName: 'End Time', description: 'RFC 3339 timestamp', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const { location_id, begin_time, end_time, limit } = context.propsValue as unknown as {
      location_id?: string; begin_time?: string; end_time?: string; limit?: number
    }
    const params = new URLSearchParams()
    if (location_id) params.set('location_id', location_id)
    if (begin_time) params.set('begin_time', begin_time)
    if (end_time) params.set('end_time', end_time)
    if (limit) params.set('limit', String(limit))
    const qs = params.toString()
    return squareRequest(context.auth as unknown as string, `/payments${qs ? '?' + qs : ''}`)
  },
})

const createCustomerAction = createAction({
  name: 'create_customer',
  displayName: 'Create Customer',
  description: 'Create a new customer in Square',
  requireAuth: true,
  props: {
    given_name: Property.ShortText({ displayName: 'First Name', required: false }),
    family_name: Property.ShortText({ displayName: 'Last Name', required: false }),
    email_address: Property.ShortText({ displayName: 'Email Address', required: false }),
    phone_number: Property.ShortText({ displayName: 'Phone Number', required: false }),
    company_name: Property.ShortText({ displayName: 'Company Name', required: false }),
  },
  async run(context) {
    const { given_name, family_name, email_address, phone_number, company_name } = context.propsValue as unknown as {
      given_name?: string; family_name?: string; email_address?: string; phone_number?: string; company_name?: string
    }
    const body: Record<string, unknown> = { idempotency_key: crypto.randomUUID() }
    if (given_name) body.given_name = given_name
    if (family_name) body.family_name = family_name
    if (email_address) body.email_address = email_address
    if (phone_number) body.phone_number = phone_number
    if (company_name) body.company_name = company_name
    return squareRequest(context.auth as unknown as string, '/customers', 'POST', body)
  },
})

const listCustomersAction = createAction({
  name: 'list_customers',
  displayName: 'List Customers',
  description: 'List customers in Square',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    cursor: Property.ShortText({ displayName: 'Cursor', description: 'Pagination cursor from a previous response', required: false }),
  },
  async run(context) {
    const { limit, cursor } = context.propsValue as unknown as { limit?: number; cursor?: string }
    const params = new URLSearchParams()
    if (limit) params.set('limit', String(limit))
    if (cursor) params.set('cursor', cursor)
    const qs = params.toString()
    return squareRequest(context.auth as unknown as string, `/customers${qs ? '?' + qs : ''}`)
  },
})

const createOrderAction = createAction({
  name: 'create_order',
  displayName: 'Create Order',
  description: 'Create a new order in Square',
  requireAuth: true,
  props: {
    location_id: Property.ShortText({ displayName: 'Location ID', required: true }),
    line_items: Property.Json({ displayName: 'Line Items', description: 'Array of {name, quantity, base_price_money: {amount, currency}}', required: true }),
  },
  async run(context) {
    const { location_id, line_items } = context.propsValue as unknown as {
      location_id: string; line_items: unknown[]
    }
    return squareRequest(context.auth as unknown as string, '/orders', 'POST', {
      order: { location_id, line_items },
      idempotency_key: crypto.randomUUID(),
    })
  },
})

const listOrdersAction = createAction({
  name: 'list_orders',
  displayName: 'Search Orders',
  description: 'Search orders by location IDs',
  requireAuth: true,
  props: {
    location_ids: Property.Json({ displayName: 'Location IDs', description: 'Array of location ID strings', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const { location_ids, limit } = context.propsValue as unknown as { location_ids: string[]; limit?: number }
    return squareRequest(context.auth as unknown as string, '/orders/search', 'POST', {
      location_ids,
      limit: limit ?? 50,
    })
  },
})

const updateOrderAction = createAction({
  name: 'update_order',
  displayName: 'Update Order',
  description: 'Update a Square order by exact order ID. Requires confirmation.',
  requireAuth: true,
  props: {
    order_id: Property.ShortText({ displayName: 'Order ID', required: true }),
    order: Property.Json({ displayName: 'Order', description: 'Square order fields to update, including version.', required: true }),
    fields_to_clear: Property.Json({ displayName: 'Fields To Clear', description: 'Optional array of field paths to clear.', required: false }),
    confirm_update: Property.Checkbox({ displayName: 'Confirm Update', required: true, defaultValue: false }),
  },
  async run(context) {
    const { order_id, order, fields_to_clear, confirm_update } = context.propsValue as unknown as {
      order_id: string; order: Record<string, unknown>; fields_to_clear?: string[]; confirm_update?: boolean
    }
    if (confirm_update !== true) throw new Error('Updating a Square order requires explicit confirmation.')
    return squareRequest(context.auth as unknown as string, `/orders/${encodeURIComponent(order_id)}`, 'PUT', {
      order,
      fields_to_clear,
      idempotency_key: crypto.randomUUID(),
    })
  },
})

const payOrderAction = createAction({
  name: 'pay_order',
  displayName: 'Pay Order',
  description: 'Mark a Square order paid with one or more payment IDs. Requires confirmation.',
  requireAuth: true,
  props: {
    order_id: Property.ShortText({ displayName: 'Order ID', required: true }),
    payment_ids: Property.Json({ displayName: 'Payment IDs', description: 'Array of Square payment IDs.', required: true }),
    order_version: Property.Number({ displayName: 'Order Version', required: false }),
    confirm_pay: Property.Checkbox({ displayName: 'Confirm Pay', required: true, defaultValue: false }),
  },
  async run(context) {
    const { order_id, payment_ids, order_version, confirm_pay } = context.propsValue as unknown as {
      order_id: string; payment_ids: string[]; order_version?: number; confirm_pay?: boolean
    }
    if (confirm_pay !== true) throw new Error('Paying a Square order requires explicit confirmation.')
    return squareRequest(context.auth as unknown as string, `/orders/${encodeURIComponent(order_id)}/pay`, 'POST', {
      payment_ids,
      order_version,
      idempotency_key: crypto.randomUUID(),
    })
  },
})

const refundPaymentAction = createAction({
  name: 'refund_payment',
  displayName: 'Refund Payment',
  description: 'Refund a Square payment. Requires confirmation.',
  requireAuth: true,
  props: {
    payment_id: Property.ShortText({ displayName: 'Payment ID', required: true }),
    amount: Property.Number({ displayName: 'Amount', description: 'Minor currency units.', required: true }),
    currency: Property.ShortText({ displayName: 'Currency', required: true, defaultValue: 'USD' }),
    reason: Property.ShortText({ displayName: 'Reason', required: false }),
    confirm_refund: Property.Checkbox({ displayName: 'Confirm Refund', required: true, defaultValue: false }),
  },
  async run(context) {
    const { payment_id, amount, currency, reason, confirm_refund } = context.propsValue as unknown as {
      payment_id: string; amount: number; currency: string; reason?: string; confirm_refund?: boolean
    }
    if (confirm_refund !== true) throw new Error('Refunding a Square payment requires explicit confirmation.')
    return squareRequest(context.auth as unknown as string, '/refunds', 'POST', {
      payment_id,
      amount_money: { amount, currency },
      reason,
      idempotency_key: crypto.randomUUID(),
    })
  },
})

const cancelPaymentAction = createAction({
  name: 'cancel_payment',
  displayName: 'Cancel Payment',
  description: 'Cancel an authorized Square payment before completion. Requires confirmation.',
  requireAuth: true,
  props: {
    payment_id: Property.ShortText({ displayName: 'Payment ID', required: true }),
    confirm_cancel: Property.Checkbox({ displayName: 'Confirm Cancel', required: true, defaultValue: false }),
  },
  async run(context) {
    const { payment_id, confirm_cancel } = context.propsValue as unknown as { payment_id: string; confirm_cancel?: boolean }
    if (confirm_cancel !== true) throw new Error('Canceling a Square payment requires explicit confirmation.')
    return squareRequest(context.auth as unknown as string, `/payments/${encodeURIComponent(payment_id)}/cancel`, 'POST', {})
  },
})

const createInvoiceAction = createAction({
  name: 'create_invoice',
  displayName: 'Create Invoice',
  description: 'Create a new invoice in Square',
  requireAuth: true,
  props: {
    location_id: Property.ShortText({ displayName: 'Location ID', required: true }),
    order_id: Property.ShortText({ displayName: 'Order ID', required: true }),
    primary_recipient: Property.Json({ displayName: 'Primary Recipient', description: 'Object with customer_id, e.g. {"customer_id": "..."}', required: true }),
    payment_requests: Property.Json({ displayName: 'Payment Requests', description: 'Array of payment request objects', required: true }),
  },
  async run(context) {
    const { location_id, order_id, primary_recipient, payment_requests } = context.propsValue as unknown as {
      location_id: string; order_id: string; primary_recipient: Record<string, unknown>; payment_requests: unknown[]
    }
    return squareRequest(context.auth as unknown as string, '/invoices', 'POST', {
      invoice: {
        location_id,
        order_id,
        primary_recipient,
        payment_requests,
      },
      idempotency_key: crypto.randomUUID(),
    })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Square API',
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
    return squareRequest(context.auth as unknown as string, `${path}${params}`, method, body ?? undefined)
  },
})

// --- Triggers ---

const paymentCompletedTrigger = createTrigger({
  name: 'payment_completed',
  displayName: 'Payment Completed',
  description: 'Triggers when a payment is completed',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: {
    type: 'payment.completed',
    data: {
      id: 'pay_123',
      object: 'payment',
      amount_money: { amount: 1000, currency: 'USD' },
      status: 'COMPLETED',
      created_at: '2024-01-01T00:00:00Z',
    },
  },
  async onEnable(context) {
    const res = await squareRequest(context.auth as unknown as string, '/webhooks/event-subscriptions', 'POST', {
      subscription: {
        name: `weavz-payment-completed-${Date.now()}`,
        event_types: ['payment.completed'],
        notification_url: context.webhookUrl,
      },
    })
    await context.store.put('subscriptionId', (res as { subscription: { id: string } }).subscription.id)
  },
  async onDisable(context) {
    const subscriptionId = (await context.store.get('subscriptionId')) as string | null
    if (subscriptionId) {
      try {
        await squareRequest(context.auth as unknown as string, `/webhooks/event-subscriptions/${subscriptionId}`, 'DELETE')
      } catch { /* ignore cleanup errors */ }
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

const orderCreatedTrigger = createTrigger({
  name: 'order_created',
  displayName: 'Order Created',
  description: 'Triggers when a new order is created',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: {
    type: 'order.created',
    data: {
      id: 'order_123',
      object: 'order',
      location_id: 'loc_123',
      state: 'OPEN',
      created_at: '2024-01-01T00:00:00Z',
    },
  },
  async onEnable(context) {
    const res = await squareRequest(context.auth as unknown as string, '/webhooks/event-subscriptions', 'POST', {
      subscription: {
        name: `weavz-order-created-${Date.now()}`,
        event_types: ['order.created'],
        notification_url: context.webhookUrl,
      },
    })
    await context.store.put('subscriptionId', (res as { subscription: { id: string } }).subscription.id)
  },
  async onDisable(context) {
    const subscriptionId = (await context.store.get('subscriptionId')) as string | null
    if (subscriptionId) {
      try {
        await squareRequest(context.auth as unknown as string, `/webhooks/event-subscriptions/${subscriptionId}`, 'DELETE')
      } catch { /* ignore cleanup errors */ }
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

const customerCreatedTrigger = createTrigger({
  name: 'customer_created',
  displayName: 'Customer Created',
  description: 'Triggers when a new customer is created',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: {
    type: 'customer.created',
    data: {
      id: 'cust_123',
      object: 'customer',
      given_name: 'John',
      family_name: 'Doe',
      email_address: 'john@example.com',
      created_at: '2024-01-01T00:00:00Z',
    },
  },
  async onEnable(context) {
    const res = await squareRequest(context.auth as unknown as string, '/webhooks/event-subscriptions', 'POST', {
      subscription: {
        name: `weavz-customer-created-${Date.now()}`,
        event_types: ['customer.created'],
        notification_url: context.webhookUrl,
      },
    })
    await context.store.put('subscriptionId', (res as { subscription: { id: string } }).subscription.id)
  },
  async onDisable(context) {
    const subscriptionId = (await context.store.get('subscriptionId')) as string | null
    if (subscriptionId) {
      try {
        await squareRequest(context.auth as unknown as string, `/webhooks/event-subscriptions/${subscriptionId}`, 'DELETE')
      } catch { /* ignore cleanup errors */ }
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

function squareWebhookTrigger(name: string, displayName: string, eventType: string, sampleData: Record<string, unknown>) {
  return createTrigger({
    name,
    displayName,
    description: `Triggers when Square sends ${eventType}.`,
    type: TriggerStrategy.WEBHOOK,
    requireAuth: true,
    props: {},
    sampleData,
    async onEnable(context) {
      const res = await squareRequest(context.auth as unknown as string, '/webhooks/event-subscriptions', 'POST', {
        subscription: {
          name: `weavz-${eventType.replace(/[^a-z0-9]/gi, '-')}-${Date.now()}`,
          event_types: [eventType],
          notification_url: context.webhookUrl,
        },
      })
      await context.store.put('subscriptionId', (res as { subscription: { id: string } }).subscription.id)
    },
    async onDisable(context) {
      const subscriptionId = (await context.store.get('subscriptionId')) as string | null
      if (subscriptionId) {
        try {
          await squareRequest(context.auth as unknown as string, `/webhooks/event-subscriptions/${subscriptionId}`, 'DELETE')
        } catch { /* ignore cleanup errors */ }
      }
    },
    async run(context) {
      return [context.payload.body]
    },
  })
}

// --- Piece ---

export const square = createPiece({
  displayName: 'Square',
  description: 'Payment processing and business management platform',
  logoUrl: 'https://weavz.io/integrations/square.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: PieceAuth.SecretText({
    displayName: 'Access Token',
    description: 'Your Square access token from the Developer Dashboard',
    required: true,
  }),
  actions: [
    listLocationsAction,
    listCatalogObjectsAction,
    getCatalogObjectAction,
    createPaymentAction,
    listPaymentsAction,
    createCustomerAction,
    listCustomersAction,
    createOrderAction,
    listOrdersAction,
    updateOrderAction,
    payOrderAction,
    refundPaymentAction,
    cancelPaymentAction,
    createInvoiceAction,
    customApiCallAction,
  ],
  triggers: [
    paymentCompletedTrigger,
    orderCreatedTrigger,
    customerCreatedTrigger,
    squareWebhookTrigger('order_updated', 'Order Updated', 'order.updated', { type: 'order.updated', data: { id: 'order_123' } }),
    squareWebhookTrigger('catalog_version_updated', 'Catalog Version Updated', 'catalog.version.updated', { type: 'catalog.version.updated', data: { id: 'catalog' } }),
    squareWebhookTrigger('inventory_count_updated', 'Inventory Count Updated', 'inventory.count.updated', { type: 'inventory.count.updated', data: { id: 'inventory_123' } }),
    squareWebhookTrigger('refund_updated', 'Refund Updated', 'refund.updated', { type: 'refund.updated', data: { id: 'refund_123' } }),
  ],
})
