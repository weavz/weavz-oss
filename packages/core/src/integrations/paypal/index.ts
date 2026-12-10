import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

// ============================================================================
// PayPal — Online payment platform for sending and receiving payments worldwide
// ============================================================================

const BASE_URL = 'https://api-m.paypal.com'

async function paypalRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json() as any
  if (!response.ok) throw new Error(`PayPal API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const createOrderAction = createAction({
  name: 'create_order',
  displayName: 'Create Order',
  description: 'Create a new PayPal checkout order',
  requireAuth: true,
  props: {
    intent: Property.StaticDropdown({
      displayName: 'Intent', required: true, defaultValue: 'CAPTURE',
      options: { options: [
        { label: 'Capture', value: 'CAPTURE' },
        { label: 'Authorize', value: 'AUTHORIZE' },
      ]},
    }),
    amount: Property.ShortText({ displayName: 'Amount', description: 'e.g. 10.00', required: true }),
    currency: Property.ShortText({ displayName: 'Currency Code', required: false, defaultValue: 'USD' }),
    description: Property.ShortText({ displayName: 'Description', required: false }),
  },
  async run(context) {
    const { intent, amount, currency, description } = context.propsValue as any
    const token = (context.auth as any).access_token
    const purchaseUnit: Record<string, unknown> = {
      amount: { currency_code: currency || 'USD', value: amount },
    }
    if (description) purchaseUnit.description = description
    return paypalRequest(token, '/v2/checkout/orders', 'POST', {
      intent,
      purchase_units: [purchaseUnit],
    })
  },
})

const getOrderAction = createAction({
  name: 'get_order',
  displayName: 'Get Order',
  description: 'Get details of a PayPal order by ID',
  requireAuth: true,
  props: {
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
  },
  async run(context) {
    const { orderId } = context.propsValue as any
    const token = (context.auth as any).access_token
    return paypalRequest(token, `/v2/checkout/orders/${orderId}`)
  },
})

const capturePaymentAction = createAction({
  name: 'capture_payment',
  displayName: 'Capture Payment',
  description: 'Capture payment for an approved order',
  requireAuth: true,
  props: {
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
  },
  async run(context) {
    const { orderId } = context.propsValue as any
    const token = (context.auth as any).access_token
    return paypalRequest(token, `/v2/checkout/orders/${orderId}/capture`, 'POST')
  },
})

const refundPaymentAction = createAction({
  name: 'refund_payment',
  displayName: 'Refund Payment',
  description: 'Refund a captured payment',
  requireAuth: true,
  props: {
    captureId: Property.ShortText({ displayName: 'Capture ID', required: true }),
    amount: Property.ShortText({ displayName: 'Amount', description: 'Leave empty for full refund', required: false }),
    currency: Property.ShortText({ displayName: 'Currency Code', required: false, defaultValue: 'USD' }),
  },
  async run(context) {
    const { captureId, amount, currency } = context.propsValue as any
    const token = (context.auth as any).access_token
    const body: Record<string, unknown> = {}
    if (amount) {
      body.amount = { currency_code: currency || 'USD', value: amount }
    }
    return paypalRequest(token, `/v2/payments/captures/${captureId}/refund`, 'POST', body)
  },
})

const listTransactionsAction = createAction({
  name: 'list_transactions',
  displayName: 'List Transactions',
  description: 'List transaction events within a date range',
  requireAuth: true,
  props: {
    start_date: Property.ShortText({ displayName: 'Start Date', description: 'ISO 8601 format (e.g. 2024-01-01T00:00:00Z)', required: true }),
    end_date: Property.ShortText({ displayName: 'End Date', description: 'ISO 8601 format', required: true }),
    transaction_status: Property.ShortText({ displayName: 'Transaction Status', required: false }),
  },
  async run(context) {
    const { start_date, end_date, transaction_status } = context.propsValue as any
    const token = (context.auth as any).access_token
    const params = new URLSearchParams({ start_date, end_date })
    if (transaction_status) params.set('transaction_status', transaction_status)
    return paypalRequest(token, `/v1/reporting/transactions?${params}`)
  },
})

const createPayoutAction = createAction({
  name: 'create_payout',
  displayName: 'Create Payout',
  description: 'Send a payout to a PayPal email address',
  requireAuth: true,
  props: {
    sender_batch_id: Property.ShortText({ displayName: 'Sender Batch ID', description: 'Unique batch identifier', required: true }),
    email: Property.ShortText({ displayName: 'Recipient Email', required: true }),
    amount: Property.ShortText({ displayName: 'Amount', description: 'e.g. 10.00', required: true }),
    currency: Property.ShortText({ displayName: 'Currency Code', required: false, defaultValue: 'USD' }),
  },
  async run(context) {
    const { sender_batch_id, email, amount, currency } = context.propsValue as any
    const token = (context.auth as any).access_token
    return paypalRequest(token, '/v1/payments/payouts', 'POST', {
      sender_batch_header: { sender_batch_id, email_subject: 'You have a payout!' },
      items: [{
        recipient_type: 'EMAIL',
        amount: { value: amount, currency: currency || 'USD' },
        receiver: email,
      }],
    })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the PayPal API',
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
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /v2/checkout/orders)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
    queryParams: Property.Object({ displayName: 'Query Parameters', required: false }),
  },
  async run(context) {
    const { method, path, body, queryParams } = context.propsValue as any
    const token = (context.auth as any).access_token
    const params = queryParams ? '?' + new URLSearchParams(queryParams).toString() : ''
    return paypalRequest(token, `${path}${params}`, method, body ?? undefined)
  },
})

// --- Triggers ---

const newPaymentTrigger = createTrigger({
  name: 'new_payment',
  displayName: 'New Payment',
  description: 'Triggers when a payment capture is completed',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: { id: 'WH-1234', event_type: 'PAYMENT.CAPTURE.COMPLETED', resource: { id: '5O190127TN364715T', status: 'COMPLETED' } },
  async onEnable(context) {
    const token = (context.auth as any).access_token
    const res = await paypalRequest(token, '/v1/notifications/webhooks', 'POST', {
      url: context.webhookUrl,
      event_types: [{ name: 'PAYMENT.CAPTURE.COMPLETED' }],
    })
    await context.store.put('webhookId', res.id)
  },
  async onDisable(context) {
    const token = (context.auth as any).access_token
    const id = await context.store.get('webhookId')
    if (id) await paypalRequest(token, `/v1/notifications/webhooks/${id}`, 'DELETE')
  },
  async run(context) {
    return [context.payload.body]
  },
})

const refundIssuedTrigger = createTrigger({
  name: 'refund_issued',
  displayName: 'Refund Issued',
  description: 'Triggers when a payment capture is refunded',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: { id: 'WH-5678', event_type: 'PAYMENT.CAPTURE.REFUNDED', resource: { id: '5O190127TN364715T', status: 'REFUNDED' } },
  async onEnable(context) {
    const token = (context.auth as any).access_token
    const res = await paypalRequest(token, '/v1/notifications/webhooks', 'POST', {
      url: context.webhookUrl,
      event_types: [{ name: 'PAYMENT.CAPTURE.REFUNDED' }],
    })
    await context.store.put('webhookId', res.id)
  },
  async onDisable(context) {
    const token = (context.auth as any).access_token
    const id = await context.store.get('webhookId')
    if (id) await paypalRequest(token, `/v1/notifications/webhooks/${id}`, 'DELETE')
  },
  async run(context) {
    return [context.payload.body]
  },
})

const disputeCreatedTrigger = createTrigger({
  name: 'dispute_created',
  displayName: 'Dispute Created',
  description: 'Triggers when a customer dispute is created',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: { id: 'WH-9012', event_type: 'CUSTOMER.DISPUTE.CREATED', resource: { dispute_id: 'PP-D-1234', reason: 'MERCHANDISE_OR_SERVICE_NOT_RECEIVED' } },
  async onEnable(context) {
    const token = (context.auth as any).access_token
    const res = await paypalRequest(token, '/v1/notifications/webhooks', 'POST', {
      url: context.webhookUrl,
      event_types: [{ name: 'CUSTOMER.DISPUTE.CREATED' }],
    })
    await context.store.put('webhookId', res.id)
  },
  async onDisable(context) {
    const token = (context.auth as any).access_token
    const id = await context.store.get('webhookId')
    if (id) await paypalRequest(token, `/v1/notifications/webhooks/${id}`, 'DELETE')
  },
  async run(context) {
    return [context.payload.body]
  },
})

// --- Piece ---

export const paypal = createPiece({
  displayName: 'PayPal',
  description: 'Online payment platform for sending and receiving payments worldwide',
  logoUrl: 'https://weavz.io/integrations/paypal.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: PieceAuth.OAuth2({
    displayName: 'PayPal OAuth2',
    required: true,
    authUrl: 'https://www.paypal.com/signin/authorize',
    tokenUrl: 'https://api-m.paypal.com/v1/oauth2/token',
    scope: ['openid', 'https://uri.paypal.com/services/payments/payment/authcapture', 'https://uri.paypal.com/services/payments/refund', 'https://uri.paypal.com/services/payments/payouts', 'https://uri.paypal.com/services/reporting/search/read'],
  }),
  actions: [
    createOrderAction, getOrderAction, capturePaymentAction,
    refundPaymentAction, listTransactionsAction, createPayoutAction,
    customApiCallAction,
  ],
  triggers: [newPaymentTrigger, refundIssuedTrigger, disputeCreatedTrigger],
})
