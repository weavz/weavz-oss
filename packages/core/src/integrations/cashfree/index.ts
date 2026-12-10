import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type CashfreeAuth = {
  appId: string
  secretKey: string
  environment?: 'sandbox' | 'production'
  apiVersion?: string
}

const DEFAULT_API_VERSION = '2025-01-01'

function baseUrl(auth: CashfreeAuth, product: 'pg' | 'payout'): string {
  const host = auth.environment === 'production' ? 'https://api.cashfree.com' : 'https://sandbox.cashfree.com'
  return `${host}/${product}`
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function cleanObject(values: JsonObject): JsonObject {
  const body: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value) && value.length === 0) continue
    body[key] = value
  }
  return body
}

function objectValue(value: unknown): JsonObject | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  return undefined
}

function appendQuery(path: string, query?: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) {
    if (hasValue(value)) params.set(key, String(value))
  }
  const value = params.toString()
  return value ? `${path}?${value}` : path
}

function getAuth(auth: unknown): CashfreeAuth {
  const props = customAuthProps<CashfreeAuth>(auth, 'Cashfree authentication')
  if (!props.appId || !props.secretKey) throw new Error('Cashfree App ID and Secret Key are required.')
  return props
}

async function readResponse(response: Response): Promise<any> {
  const text = await response.text()
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

async function cashfreeRequest(
  auth: CashfreeAuth,
  product: 'pg' | 'payout',
  path: string,
  method = 'GET',
  body?: JsonObject,
  query?: JsonObject,
  options?: { requestId?: string; idempotencyKey?: string },
) {
  const bodyString = body !== undefined && method !== 'GET' ? JSON.stringify(body) : undefined
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'x-api-version': auth.apiVersion || DEFAULT_API_VERSION,
    'x-client-id': auth.appId,
    'x-client-secret': auth.secretKey,
  }
  if (bodyString) headers['Content-Type'] = 'application/json'
  if (options?.requestId) headers['x-request-id'] = options.requestId
  if (options?.idempotencyKey) headers['x-idempotency-key'] = options.idempotencyKey

  const response = await fetch(`${baseUrl(auth, product)}${appendQuery(path, query)}`, {
    method,
    headers,
    ...(bodyString ? { body: bodyString } : {}),
  })
  const payload = await readResponse(response)
  if (!response.ok) throw new Error(`Cashfree API error (${response.status}): ${payload?.message ?? payload?.body ?? JSON.stringify(payload)}`)
  return payload
}

const idempotencyKeyProp = Property.ShortText({
  displayName: 'Idempotency Key',
  description: 'Optional UUID for safely retrying supported Cashfree requests.',
  required: false,
})

const requestIdProp = Property.ShortText({
  displayName: 'Request ID',
  description: 'Optional Cashfree request ID for support and tracing.',
  required: false,
})

function requestOptions(props: JsonObject) {
  return {
    requestId: typeof props.requestId === 'string' ? props.requestId : undefined,
    idempotencyKey: typeof props.idempotencyKey === 'string' ? props.idempotencyKey : undefined,
  }
}

const createOrderAction = createAction({
  name: 'create_order',
  displayName: 'Create Order',
  description: 'Create a Cashfree Payment Gateway order and return a payment session ID for hosted checkout.',
  requireAuth: true,
  props: {
    orderId: Property.ShortText({ displayName: 'Order ID', required: false }),
    orderAmount: Property.Number({ displayName: 'Order Amount', required: true }),
    orderCurrency: Property.ShortText({ displayName: 'Order Currency', required: true, defaultValue: 'INR' }),
    customerDetails: Property.Json({ displayName: 'Customer Details', description: 'Cashfree customer_details object.', required: true }),
    orderMeta: Property.Json({ displayName: 'Order Meta', required: false }),
    orderTags: Property.Json({ displayName: 'Order Tags', required: false }),
    orderExpiryTime: Property.ShortText({ displayName: 'Order Expiry Time', description: 'ISO 8601 timestamp.', required: false }),
    orderNote: Property.LongText({ displayName: 'Order Note', required: false }),
    orderSplits: Property.Json({ displayName: 'Order Splits', required: false }),
    requestId: requestIdProp,
    idempotencyKey: idempotencyKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return cashfreeRequest(getAuth(context.auth), 'pg', '/orders', 'POST', cleanObject({
      order_id: props.orderId,
      order_amount: props.orderAmount,
      order_currency: props.orderCurrency,
      customer_details: props.customerDetails,
      order_meta: props.orderMeta,
      order_tags: props.orderTags,
      order_expiry_time: props.orderExpiryTime,
      order_note: props.orderNote,
      order_splits: props.orderSplits,
    }), undefined, requestOptions(props))
  },
})

const getOrderAction = createAction({
  name: 'get_order',
  displayName: 'Get Order',
  description: 'Fetch a Cashfree Payment Gateway order by merchant order ID.',
  requireAuth: true,
  props: {
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
    requestId: requestIdProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return cashfreeRequest(getAuth(context.auth), 'pg', `/orders/${encodeURIComponent(String(props.orderId))}`, 'GET', undefined, undefined, requestOptions(props))
  },
})

const getOrderExtendedAction = createAction({
  name: 'get_order_extended',
  displayName: 'Get Order Extended',
  description: 'Fetch extended order data such as address, cart, offers, and customer details.',
  requireAuth: true,
  props: {
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
    requestId: requestIdProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return cashfreeRequest(getAuth(context.auth), 'pg', `/orders/${encodeURIComponent(String(props.orderId))}/extended`, 'GET', undefined, undefined, requestOptions(props))
  },
})

const orderPayAction = createAction({
  name: 'order_pay',
  displayName: 'Order Pay',
  description: 'Initiate a Cashfree server-to-server payment for an existing order using the documented Order Pay API.',
  requireAuth: true,
  props: {
    paymentSessionId: Property.ShortText({ displayName: 'Payment Session ID', required: true }),
    paymentMethod: Property.Json({ displayName: 'Payment Method', description: 'Cashfree payment_method object for the selected rail.', required: true }),
    saveInstrument: Property.Checkbox({ displayName: 'Save Instrument', required: false }),
    channel: Property.ShortText({ displayName: 'Channel', description: 'Optional payment channel value accepted by Cashfree.', required: false }),
    requestId: requestIdProp,
    idempotencyKey: idempotencyKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return cashfreeRequest(getAuth(context.auth), 'pg', '/orders/sessions', 'POST', cleanObject({
      payment_session_id: props.paymentSessionId,
      payment_method: props.paymentMethod,
      save_instrument: props.saveInstrument,
      channel: props.channel,
    }), undefined, requestOptions(props))
  },
})

const authorizePaymentAction = createAction({
  name: 'authorize_payment',
  displayName: 'Capture or Void Preauth',
  description: 'Capture or void a pre-authorized Cashfree payment for an order.',
  requireAuth: true,
  props: {
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
    action: Property.StaticDropdown({
      displayName: 'Action',
      required: true,
      options: { options: [{ label: 'Capture', value: 'CAPTURE' }, { label: 'Void', value: 'VOID' }] },
    }),
    amount: Property.Number({ displayName: 'Amount', description: 'Amount to capture. Leave blank for a full void.', required: false }),
    requestId: requestIdProp,
    idempotencyKey: idempotencyKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return cashfreeRequest(getAuth(context.auth), 'pg', `/orders/${encodeURIComponent(String(props.orderId))}/authorization`, 'POST', cleanObject({
      action: props.action,
      amount: props.amount,
    }), undefined, requestOptions(props))
  },
})

const listOrderPaymentsAction = createAction({
  name: 'list_order_payments',
  displayName: 'List Order Payments',
  description: 'List all Cashfree payments recorded for an order.',
  requireAuth: true,
  props: {
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
    requestId: requestIdProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return cashfreeRequest(getAuth(context.auth), 'pg', `/orders/${encodeURIComponent(String(props.orderId))}/payments`, 'GET', undefined, undefined, requestOptions(props))
  },
})

const getPaymentAction = createAction({
  name: 'get_payment',
  displayName: 'Get Payment',
  description: 'Get one Cashfree payment for an order by Cashfree payment ID.',
  requireAuth: true,
  props: {
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
    paymentId: Property.ShortText({ displayName: 'Cashfree Payment ID', required: true }),
    requestId: requestIdProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return cashfreeRequest(
      getAuth(context.auth),
      'pg',
      `/orders/${encodeURIComponent(String(props.orderId))}/payments/${encodeURIComponent(String(props.paymentId))}`,
      'GET',
      undefined,
      undefined,
      requestOptions(props),
    )
  },
})

const createRefundAction = createAction({
  name: 'create_refund',
  displayName: 'Create Refund',
  description: 'Initiate a full or partial Cashfree refund for a successful payment.',
  requireAuth: true,
  props: {
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
    refundAmount: Property.Number({ displayName: 'Refund Amount', required: true }),
    refundId: Property.ShortText({ displayName: 'Refund ID', description: 'Merchant refund identifier.', required: false }),
    refundNote: Property.LongText({ displayName: 'Refund Note', required: false }),
    requestId: requestIdProp,
    idempotencyKey: idempotencyKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return cashfreeRequest(getAuth(context.auth), 'pg', `/orders/${encodeURIComponent(String(props.orderId))}/refunds`, 'POST', cleanObject({
      refund_amount: props.refundAmount,
      refund_id: props.refundId,
      refund_note: props.refundNote,
      refund_speed: 'STANDARD',
    }), undefined, requestOptions(props))
  },
})

const listRefundsAction = createAction({
  name: 'list_refunds',
  displayName: 'List Refunds',
  description: 'List refunds for a Cashfree order.',
  requireAuth: true,
  props: {
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
    requestId: requestIdProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return cashfreeRequest(getAuth(context.auth), 'pg', `/orders/${encodeURIComponent(String(props.orderId))}/refunds`, 'GET', undefined, undefined, requestOptions(props))
  },
})

const getRefundAction = createAction({
  name: 'get_refund',
  displayName: 'Get Refund',
  description: 'Fetch a specific Cashfree refund by order ID and refund ID.',
  requireAuth: true,
  props: {
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
    refundId: Property.ShortText({ displayName: 'Refund ID', required: true }),
    requestId: requestIdProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return cashfreeRequest(
      getAuth(context.auth),
      'pg',
      `/orders/${encodeURIComponent(String(props.orderId))}/refunds/${encodeURIComponent(String(props.refundId))}`,
      'GET',
      undefined,
      undefined,
      requestOptions(props),
    )
  },
})

const createPaymentLinkAction = createAction({
  name: 'create_payment_link',
  displayName: 'Create Payment Link',
  description: 'Create a Cashfree hosted payment link for collecting a payment from a customer.',
  requireAuth: true,
  props: {
    linkId: Property.ShortText({ displayName: 'Link ID', required: false }),
    linkAmount: Property.Number({ displayName: 'Link Amount', required: true }),
    linkCurrency: Property.ShortText({ displayName: 'Link Currency', required: true, defaultValue: 'INR' }),
    linkPurpose: Property.LongText({ displayName: 'Link Purpose', required: true }),
    customerDetails: Property.Json({ displayName: 'Customer Details', required: true }),
    linkMeta: Property.Json({ displayName: 'Link Meta', required: false }),
    linkNotify: Property.Json({ displayName: 'Link Notify', required: false }),
    linkPartialPayments: Property.Checkbox({ displayName: 'Allow Partial Payments', required: false }),
    linkMinimumPartialAmount: Property.Number({ displayName: 'Minimum Partial Amount', required: false }),
    linkExpiryTime: Property.ShortText({ displayName: 'Link Expiry Time', description: 'ISO 8601 timestamp.', required: false }),
    orderSplits: Property.Json({ displayName: 'Order Splits', required: false }),
    requestId: requestIdProp,
    idempotencyKey: idempotencyKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return cashfreeRequest(getAuth(context.auth), 'pg', '/links', 'POST', cleanObject({
      link_id: props.linkId,
      link_amount: props.linkAmount,
      link_currency: props.linkCurrency,
      link_purpose: props.linkPurpose,
      customer_details: props.customerDetails,
      link_meta: props.linkMeta,
      link_notify: props.linkNotify,
      link_partial_payments: props.linkPartialPayments,
      link_minimum_partial_amount: props.linkMinimumPartialAmount,
      link_expiry_time: props.linkExpiryTime,
      order_splits: props.orderSplits,
    }), undefined, requestOptions(props))
  },
})

const getPaymentLinkAction = createAction({
  name: 'get_payment_link',
  displayName: 'Get Payment Link',
  description: 'Fetch a Cashfree payment link by link ID.',
  requireAuth: true,
  props: {
    linkId: Property.ShortText({ displayName: 'Link ID', required: true }),
    requestId: requestIdProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return cashfreeRequest(getAuth(context.auth), 'pg', `/links/${encodeURIComponent(String(props.linkId))}`, 'GET', undefined, undefined, requestOptions(props))
  },
})

const listPaymentLinkOrdersAction = createAction({
  name: 'list_payment_link_orders',
  displayName: 'List Payment Link Orders',
  description: 'List Cashfree orders created against a payment link.',
  requireAuth: true,
  props: {
    linkId: Property.ShortText({ displayName: 'Link ID', required: true }),
    requestId: requestIdProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return cashfreeRequest(getAuth(context.auth), 'pg', `/links/${encodeURIComponent(String(props.linkId))}/orders`, 'GET', undefined, undefined, requestOptions(props))
  },
})

const cancelPaymentLinkAction = createAction({
  name: 'cancel_payment_link',
  displayName: 'Cancel Payment Link',
  description: 'Cancel an active Cashfree payment link so no further payments can be made against it.',
  requireAuth: true,
  props: {
    linkId: Property.ShortText({ displayName: 'Link ID', required: true }),
    requestId: requestIdProp,
    idempotencyKey: idempotencyKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return cashfreeRequest(getAuth(context.auth), 'pg', `/links/${encodeURIComponent(String(props.linkId))}/cancel`, 'POST', {}, undefined, requestOptions(props))
  },
})

const getSettlementsAction = createAction({
  name: 'get_settlements',
  displayName: 'Get Settlements',
  description: 'Fetch Cashfree settlement details by settlement ID, UTR, or date filters.',
  requireAuth: true,
  props: {
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    filters: Property.Json({ displayName: 'Filters', description: 'Cashfree settlement filters object.', required: true }),
    requestId: requestIdProp,
    idempotencyKey: idempotencyKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return cashfreeRequest(getAuth(context.auth), 'pg', '/settlements', 'POST', {
      pagination: { cursor: props.cursor ?? null, limit: Math.min(Math.max(Math.floor(Number(props.limit ?? 50)), 1), 100) },
      filters: objectValue(props.filters) ?? {},
    }, undefined, requestOptions(props))
  },
})

const getOrderSettlementsAction = createAction({
  name: 'get_order_settlements',
  displayName: 'Get Order Settlements',
  description: 'Fetch settlement details for a Cashfree order.',
  requireAuth: true,
  props: {
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
    requestId: requestIdProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return cashfreeRequest(getAuth(context.auth), 'pg', `/orders/${encodeURIComponent(String(props.orderId))}/settlements`, 'GET', undefined, undefined, requestOptions(props))
  },
})

const getSettlementReconciliationAction = createAction({
  name: 'get_settlement_reconciliation',
  displayName: 'Get Settlement Reconciliation',
  description: 'Fetch Cashfree settlement reconciliation details by settlement ID, UTR, or date range.',
  requireAuth: true,
  props: {
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    filters: Property.Json({ displayName: 'Filters', description: 'Cashfree reconciliation filters object.', required: true }),
    requestId: requestIdProp,
    idempotencyKey: idempotencyKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return cashfreeRequest(getAuth(context.auth), 'pg', '/settlement/recon', 'POST', {
      pagination: { cursor: props.cursor ?? null, limit: Math.min(Math.max(Math.floor(Number(props.limit ?? 50)), 1), 100) },
      filters: objectValue(props.filters) ?? {},
    }, undefined, requestOptions(props))
  },
})

const getPgReconciliationAction = createAction({
  name: 'get_pg_reconciliation',
  displayName: 'Get PG Reconciliation',
  description: 'Fetch Cashfree payment gateway reconciliation details for a date range.',
  requireAuth: true,
  props: {
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    filters: Property.Json({ displayName: 'Filters', description: 'Cashfree PG reconciliation filters object.', required: true }),
    requestId: requestIdProp,
    idempotencyKey: idempotencyKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return cashfreeRequest(getAuth(context.auth), 'pg', '/recon', 'POST', {
      pagination: { cursor: props.cursor ?? null, limit: Math.min(Math.max(Math.floor(Number(props.limit ?? 50)), 1), 100) },
      filters: objectValue(props.filters) ?? {},
    }, undefined, requestOptions(props))
  },
})

const listSavedInstrumentsAction = createAction({
  name: 'list_saved_instruments',
  displayName: 'List Saved Instruments',
  description: 'Fetch saved card instruments for a Cashfree customer from Token Vault.',
  requireAuth: true,
  props: {
    customerId: Property.ShortText({ displayName: 'Customer ID', required: true }),
    instrumentType: Property.ShortText({ displayName: 'Instrument Type', required: false, defaultValue: 'card' }),
    requestId: requestIdProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return cashfreeRequest(getAuth(context.auth), 'pg', `/customers/${encodeURIComponent(String(props.customerId))}/instruments`, 'GET', undefined, cleanObject({
      instrument_type: props.instrumentType,
    }), requestOptions(props))
  },
})

const getSavedInstrumentAction = createAction({
  name: 'get_saved_instrument',
  displayName: 'Get Saved Instrument',
  description: 'Fetch a single saved Cashfree Token Vault instrument for a customer.',
  requireAuth: true,
  props: {
    customerId: Property.ShortText({ displayName: 'Customer ID', required: true }),
    instrumentId: Property.ShortText({ displayName: 'Instrument ID', required: true }),
    requestId: requestIdProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return cashfreeRequest(getAuth(context.auth), 'pg', `/customers/${encodeURIComponent(String(props.customerId))}/instruments/${encodeURIComponent(String(props.instrumentId))}`, 'GET', undefined, undefined, requestOptions(props))
  },
})

const deleteSavedInstrumentAction = createAction({
  name: 'delete_saved_instrument',
  displayName: 'Delete Saved Instrument',
  description: 'Delete a saved Cashfree Token Vault instrument for a customer.',
  requireAuth: true,
  props: {
    customerId: Property.ShortText({ displayName: 'Customer ID', required: true }),
    instrumentId: Property.ShortText({ displayName: 'Instrument ID', required: true }),
    requestId: requestIdProp,
    idempotencyKey: idempotencyKeyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return cashfreeRequest(getAuth(context.auth), 'pg', `/customers/${encodeURIComponent(String(props.customerId))}/instruments/${encodeURIComponent(String(props.instrumentId))}`, 'DELETE', undefined, undefined, requestOptions(props))
  },
})

const getSavedInstrumentCryptogramAction = createAction({
  name: 'get_saved_instrument_cryptogram',
  displayName: 'Get Saved Instrument Cryptogram',
  description: 'Fetch the network token and cryptogram for a saved Cashfree card instrument.',
  requireAuth: true,
  props: {
    customerId: Property.ShortText({ displayName: 'Customer ID', required: true }),
    instrumentId: Property.ShortText({ displayName: 'Instrument ID', required: true }),
    requestId: requestIdProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return cashfreeRequest(getAuth(context.auth), 'pg', `/customers/${encodeURIComponent(String(props.customerId))}/instruments/${encodeURIComponent(String(props.instrumentId))}/cryptogram`, 'GET', undefined, undefined, requestOptions(props))
  },
})

const createBeneficiaryAction = createAction({
  name: 'create_beneficiary',
  displayName: 'Create Beneficiary',
  description: 'Create a Cashfree Payouts v2 beneficiary for bank, IFSC, or UPI disbursements.',
  requireAuth: true,
  props: {
    beneficiaryId: Property.ShortText({ displayName: 'Beneficiary ID', required: true }),
    beneficiaryName: Property.ShortText({ displayName: 'Beneficiary Name', required: true }),
    instrumentDetails: Property.Json({ displayName: 'Instrument Details', description: 'beneficiary_instrument_details object.', required: true }),
    contactDetails: Property.Json({ displayName: 'Contact Details', description: 'beneficiary_contact_details object.', required: false }),
    requestId: requestIdProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return cashfreeRequest(getAuth(context.auth), 'payout', '/beneficiary', 'POST', cleanObject({
      beneficiary_id: props.beneficiaryId,
      beneficiary_name: props.beneficiaryName,
      beneficiary_instrument_details: props.instrumentDetails,
      beneficiary_contact_details: props.contactDetails,
    }), undefined, requestOptions(props))
  },
})

const getBeneficiaryAction = createAction({
  name: 'get_beneficiary',
  displayName: 'Get Beneficiary',
  description: 'Get a Cashfree Payouts v2 beneficiary by beneficiary ID or bank account and IFSC.',
  requireAuth: true,
  props: {
    beneficiaryId: Property.ShortText({ displayName: 'Beneficiary ID', required: false }),
    bankAccountNumber: Property.ShortText({ displayName: 'Bank Account Number', required: false }),
    bankIfsc: Property.ShortText({ displayName: 'Bank IFSC', required: false }),
    requestId: requestIdProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return cashfreeRequest(getAuth(context.auth), 'payout', '/beneficiary', 'GET', undefined, cleanObject({
      beneficiary_id: props.beneficiaryId,
      bank_account_number: props.bankAccountNumber,
      bank_ifsc: props.bankIfsc,
    }), requestOptions(props))
  },
})

const removeBeneficiaryAction = createAction({
  name: 'remove_beneficiary',
  displayName: 'Remove Beneficiary',
  description: 'Remove a Cashfree Payouts beneficiary. This prevents future transfers to that beneficiary ID.',
  requireAuth: true,
  props: {
    beneficiaryId: Property.ShortText({ displayName: 'Beneficiary ID', required: true }),
    requestId: requestIdProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return cashfreeRequest(getAuth(context.auth), 'payout', '/beneficiary', 'DELETE', undefined, { beneficiary_id: props.beneficiaryId }, requestOptions(props))
  },
})

const createTransferAction = createAction({
  name: 'create_transfer',
  displayName: 'Create Transfer',
  description: 'Initiate a Cashfree Payouts v2 fund transfer to a beneficiary.',
  requireAuth: true,
  props: {
    transferId: Property.ShortText({ displayName: 'Transfer ID', required: true }),
    transferAmount: Property.Number({ displayName: 'Transfer Amount', required: true }),
    beneficiaryDetails: Property.Json({ displayName: 'Beneficiary Details', description: 'Use beneficiary_id or inline instrument details.', required: true }),
    transferMode: Property.ShortText({ displayName: 'Transfer Mode', description: 'For example BANK, IMPS, NEFT, RTGS, UPI.', required: false }),
    remarks: Property.LongText({ displayName: 'Remarks', required: false }),
    fundsourceId: Property.ShortText({ displayName: 'Fund Source ID', required: false }),
    requestId: requestIdProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return cashfreeRequest(getAuth(context.auth), 'payout', '/transfers', 'POST', cleanObject({
      transfer_id: props.transferId,
      transfer_amount: props.transferAmount,
      beneficiary_details: props.beneficiaryDetails,
      transfer_mode: props.transferMode,
      remarks: props.remarks,
      fundsource_id: props.fundsourceId,
    }), undefined, requestOptions(props))
  },
})

const getTransferStatusAction = createAction({
  name: 'get_transfer_status',
  displayName: 'Get Transfer Status',
  description: 'Get Cashfree Payouts v2 transfer status by transfer ID or Cashfree transfer ID.',
  requireAuth: true,
  props: {
    transferId: Property.ShortText({ displayName: 'Transfer ID', required: false }),
    cashfreeTransferId: Property.ShortText({ displayName: 'Cashfree Transfer ID', required: false }),
    requestId: requestIdProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return cashfreeRequest(getAuth(context.auth), 'payout', '/transfers', 'GET', undefined, cleanObject({
      transfer_id: props.transferId,
      cf_transfer_id: props.cashfreeTransferId,
    }), requestOptions(props))
  },
})

const createBatchTransferAction = createAction({
  name: 'create_batch_transfer',
  displayName: 'Create Batch Transfer',
  description: 'Initiate a Cashfree Payouts v2 batch transfer request.',
  requireAuth: true,
  props: {
    batchTransferId: Property.ShortText({ displayName: 'Batch Transfer ID', required: true }),
    transfers: Property.Json({ displayName: 'Transfers', description: 'Array of transfer objects.', required: true }),
    requestId: requestIdProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return cashfreeRequest(getAuth(context.auth), 'payout', '/transfers/batch', 'POST', cleanObject({
      batch_transfer_id: props.batchTransferId,
      transfers: props.transfers,
    }), undefined, requestOptions(props))
  },
})

const getBatchTransferStatusAction = createAction({
  name: 'get_batch_transfer_status',
  displayName: 'Get Batch Transfer Status',
  description: 'Get status for a Cashfree Payouts v2 batch transfer request.',
  requireAuth: true,
  props: {
    batchTransferId: Property.ShortText({ displayName: 'Batch Transfer ID', required: false }),
    cashfreeBatchTransferId: Property.ShortText({ displayName: 'Cashfree Batch Transfer ID', required: false }),
    requestId: requestIdProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return cashfreeRequest(getAuth(context.auth), 'payout', '/transfers/batch', 'GET', undefined, cleanObject({
      batch_transfer_id: props.batchTransferId,
      cf_batch_transfer_id: props.cashfreeBatchTransferId,
    }), requestOptions(props))
  },
})

function headerValue(headers: JsonObject | undefined, name: string): string | undefined {
  const target = name.toLowerCase()
  for (const [key, value] of Object.entries(headers ?? {})) {
    if (key.toLowerCase() === target && hasValue(value)) return String(value)
  }
  return undefined
}

function bytesToBase64(bytes: Uint8Array): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  let output = ''
  for (let index = 0; index < bytes.length; index += 3) {
    const a = bytes[index]
    const b = bytes[index + 1] ?? 0
    const c = bytes[index + 2] ?? 0
    const triplet = (a << 16) | (b << 8) | c
    output += alphabet[(triplet >> 18) & 63]
    output += alphabet[(triplet >> 12) & 63]
    output += index + 1 < bytes.length ? alphabet[(triplet >> 6) & 63] : '='
    output += index + 2 < bytes.length ? alphabet[triplet & 63] : '='
  }
  return output
}

function secureEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let index = 0; index < a.length; index += 1) diff |= a.charCodeAt(index) ^ b.charCodeAt(index)
  return diff === 0
}

async function hmacBase64(secret: string, payload: string): Promise<string> {
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(payload))
  return bytesToBase64(new Uint8Array(signature))
}

function eventType(body: JsonObject): string {
  return String(body.type ?? body.event ?? objectValue(body.data)?.type ?? objectValue(body.data)?.event ?? '')
}

function eventId(body: JsonObject): string {
  return String(body.event_id ?? body.webhook_id ?? objectValue(body.data)?.order_id ?? objectValue(body.data)?.cf_payment_id ?? objectValue(body.data)?.transfer_id ?? JSON.stringify(body).slice(0, 120))
}

async function cashfreeWebhookEvents(context: any, defaults?: string[]) {
  const props = context.propsValue as { webhookSecret?: string; eventTypes?: string[]; requireValidSignature?: boolean }
  const body = objectValue(context.payload?.body) ?? objectValue(context.payload) ?? {}
  const headers = objectValue(context.payload?.headers)
  const rawBody = typeof context.payload?.rawBody === 'string' ? context.payload.rawBody : JSON.stringify(body)
  const timestamp = headerValue(headers, 'x-webhook-timestamp') ?? ''
  const signature = headerValue(headers, 'x-webhook-signature') ?? ''
  const selectedEvents = props.eventTypes?.length ? props.eventTypes : defaults

  let signatureVerified: boolean | undefined
  if (props.webhookSecret?.trim()) {
    const expected = await hmacBase64(props.webhookSecret.trim(), `${timestamp}${rawBody}`)
    signatureVerified = Boolean(signature && secureEqual(signature, expected))
  }
  if ((props.requireValidSignature ?? true) && signatureVerified !== true) return []
  if (selectedEvents?.length && !selectedEvents.includes(eventType(body))) return []
  return [{ ...body, _dedupe_key: `cashfree:${eventType(body)}:${eventId(body)}`, _signature_verified: signatureVerified === true }]
}

const webhookProps = {
  webhookSecret: Property.ShortText({
    displayName: 'Webhook Secret',
    description: 'Secret configured for the Cashfree webhook endpoint.',
    required: true,
  }),
  eventTypes: Property.Array({ displayName: 'Event Types', required: false }),
  requireValidSignature: Property.Checkbox({ displayName: 'Require Valid Signature', required: false, defaultValue: true }),
}

const webhookEventReceivedTrigger = createTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: 'Receive Cashfree order, payment, refund, settlement, dispute, or payout webhooks after verifying x-webhook-signature.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: webhookProps,
  sampleData: {
    type: 'PAYMENT_SUCCESS_WEBHOOK',
    data: { order_id: 'order_123', cf_payment_id: '123456', payment_status: 'SUCCESS' },
  },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    return cashfreeWebhookEvents(context)
  },
})

const paymentSucceededTrigger = createTrigger({
  name: 'payment_succeeded',
  displayName: 'Payment Succeeded',
  description: 'Receive Cashfree successful payment webhook events.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: webhookProps,
  sampleData: {
    type: 'PAYMENT_SUCCESS_WEBHOOK',
    data: { order_id: 'order_123', cf_payment_id: '123456', payment_status: 'SUCCESS' },
  },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    return cashfreeWebhookEvents(context, ['PAYMENT_SUCCESS_WEBHOOK', 'payment.success'])
  },
})

const refundUpdatedTrigger = createTrigger({
  name: 'refund_updated',
  displayName: 'Refund Updated',
  description: 'Receive Cashfree refund status webhook events.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: webhookProps,
  sampleData: {
    type: 'REFUND_STATUS_WEBHOOK',
    data: { order_id: 'order_123', refund_id: 'refund_123', refund_status: 'SUCCESS' },
  },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    return cashfreeWebhookEvents(context, ['REFUND_STATUS_WEBHOOK', 'refund.status'])
  },
})

const payoutTransferUpdatedTrigger = createTrigger({
  name: 'payout_transfer_updated',
  displayName: 'Payout Transfer Updated',
  description: 'Receive Cashfree Payouts v2 transfer status webhook events.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: webhookProps,
  sampleData: {
    type: 'TRANSFER_SUCCESS',
    data: { transfer_id: 'transfer_123', status: 'SUCCESS' },
  },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    return cashfreeWebhookEvents(context, ['TRANSFER_SUCCESS', 'TRANSFER_FAILED', 'transfer.success', 'transfer.failed'])
  },
})

export const cashfree = createPiece({
  displayName: 'Cashfree Payments',
  description: 'India payment gateway and payouts APIs for orders, payments, refunds, settlements, beneficiaries, transfers, batches, and signed webhooks.',
  logoUrl: 'https://weavz.io/integrations/cashfree.svg',
  authors: [],
  categories: [PieceCategory.PAYMENT_PROCESSING],
  auth: PieceAuth.CustomAuth({
    displayName: 'Cashfree API Credentials',
    description: 'Cashfree App ID and Secret Key for Payment Gateway and Payouts v2 APIs.',
    required: true,
    props: {
      appId: Property.ShortText({ displayName: 'App ID', required: true }),
      secretKey: PieceAuth.SecretText({ displayName: 'Secret Key', required: true }),
      environment: Property.StaticDropdown({
        displayName: 'Environment',
        required: false,
        defaultValue: 'sandbox',
        options: { options: [{ label: 'Sandbox', value: 'sandbox' }, { label: 'Production', value: 'production' }] },
      }),
      apiVersion: Property.ShortText({ displayName: 'API Version', required: false, defaultValue: DEFAULT_API_VERSION }),
    },
  }),
  actions: [
    createOrderAction,
    getOrderAction,
    getOrderExtendedAction,
    orderPayAction,
    authorizePaymentAction,
    listOrderPaymentsAction,
    getPaymentAction,
    createRefundAction,
    listRefundsAction,
    getRefundAction,
    createPaymentLinkAction,
    getPaymentLinkAction,
    listPaymentLinkOrdersAction,
    cancelPaymentLinkAction,
    getSettlementsAction,
    getOrderSettlementsAction,
    getSettlementReconciliationAction,
    getPgReconciliationAction,
    listSavedInstrumentsAction,
    getSavedInstrumentAction,
    deleteSavedInstrumentAction,
    getSavedInstrumentCryptogramAction,
    createBeneficiaryAction,
    getBeneficiaryAction,
    removeBeneficiaryAction,
    createTransferAction,
    getTransferStatusAction,
    createBatchTransferAction,
    getBatchTransferStatusAction,
  ],
  triggers: [webhookEventReceivedTrigger, paymentSucceededTrigger, refundUpdatedTrigger, payoutTransferUpdatedTrigger],
})
