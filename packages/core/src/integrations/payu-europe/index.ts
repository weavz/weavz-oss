import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { oauthAccessToken } from '../auth-helpers'

const BASE_URL = 'https://secure.payu.com'

type JsonObject = Record<string, unknown>

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function cleanObject(values: JsonObject): JsonObject {
  const body: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    body[key] = value
  }
  return body
}

function jsonObject(value: unknown, label: string): JsonObject | undefined {
  if (!hasValue(value)) return undefined
  if (typeof value === 'string') {
    const parsed = JSON.parse(value)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as JsonObject
    throw new Error(`${label} must be a JSON object.`)
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  throw new Error(`${label} must be a JSON object.`)
}

function jsonArray(value: unknown, label: string): unknown[] | undefined {
  if (!hasValue(value)) return undefined
  if (typeof value === 'string') {
    const parsed = JSON.parse(value)
    if (Array.isArray(parsed)) return parsed
    throw new Error(`${label} must be a JSON array.`)
  }
  if (Array.isArray(value)) return value
  throw new Error(`${label} must be a JSON array.`)
}

function queryString(query?: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) {
    if (hasValue(value)) params.set(key, String(value))
  }
  const value = params.toString()
  return value ? `?${value}` : ''
}

function headerValue(headers: Record<string, unknown> | undefined, name: string): string | undefined {
  const target = name.toLowerCase()
  for (const [key, value] of Object.entries(headers ?? {})) {
    if (key.toLowerCase() !== target) continue
    if (Array.isArray(value)) return value.map(String).join(', ')
    if (value !== undefined && value !== null) return String(value)
  }
  return undefined
}

function secureEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

async function readResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return {}
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
}

function md5Hex(value: string): string {
  const bytes = new TextEncoder().encode(value)
  const paddedLength = (((bytes.length + 9) + 63) >> 6) << 6
  const padded = new Uint8Array(paddedLength)
  padded.set(bytes)
  padded[bytes.length] = 0x80
  const view = new DataView(padded.buffer)
  const bitLength = bytes.length * 8
  view.setUint32(paddedLength - 8, bitLength >>> 0, true)
  view.setUint32(paddedLength - 4, Math.floor(bitLength / 0x100000000), true)

  let a0 = 0x67452301
  let b0 = 0xefcdab89
  let c0 = 0x98badcfe
  let d0 = 0x10325476

  const shifts = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
  ]
  const constants = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000))
  const leftRotate = (x: number, amount: number) => (x << amount) | (x >>> (32 - amount))

  for (let offset = 0; offset < paddedLength; offset += 64) {
    let a = a0
    let b = b0
    let c = c0
    let d = d0

    for (let i = 0; i < 64; i += 1) {
      let f: number
      let g: number
      if (i < 16) {
        f = (b & c) | (~b & d)
        g = i
      } else if (i < 32) {
        f = (d & b) | (~d & c)
        g = (5 * i + 1) % 16
      } else if (i < 48) {
        f = b ^ c ^ d
        g = (3 * i + 5) % 16
      } else {
        f = c ^ (b | ~d)
        g = (7 * i) % 16
      }
      const next = d
      d = c
      c = b
      b = (b + leftRotate((a + f + constants[i] + view.getUint32(offset + g * 4, true)) | 0, shifts[i])) | 0
      a = next
    }

    a0 = (a0 + a) | 0
    b0 = (b0 + b) | 0
    c0 = (c0 + c) | 0
    d0 = (d0 + d) | 0
  }

  const out = new DataView(new ArrayBuffer(16))
  out.setUint32(0, a0, true)
  out.setUint32(4, b0, true)
  out.setUint32(8, c0, true)
  out.setUint32(12, d0, true)
  return bytesToHex(new Uint8Array(out.buffer))
}

const payuEuropeAuth = PieceAuth.OAuth2({
  displayName: 'PayU Europe OAuth2',
  description: 'PayU Europe REST API OAuth2 connection for a merchant POS.',
  required: true,
  authUrl: 'https://secure.payu.com/pl/standard/user/oauth/authorize',
  tokenUrl: 'https://secure.payu.com/pl/standard/user/oauth/authorize',
  scope: [],
})
;(payuEuropeAuth as unknown as { grantType: string; authorizationMethod: string }).grantType = 'client_credentials'
;(payuEuropeAuth as unknown as { grantType: string; authorizationMethod: string }).authorizationMethod = 'BODY'

async function payuRequest(
  auth: unknown,
  path: string,
  method = 'GET',
  body?: JsonObject | null,
  query?: JsonObject,
  successStatuses: number[] = [],
): Promise<unknown> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${oauthAccessToken(auth, 'PayU Europe OAuth access token')}`,
    Accept: 'application/json',
  }
  const init: RequestInit = { method, headers, redirect: method === 'POST' && path === '/api/v2_1/orders' ? 'manual' : 'follow' }
  if (body !== undefined && method !== 'GET') {
    headers['Content-Type'] = 'application/json'
    init.body = JSON.stringify(body)
  }
  const response = await fetch(`${BASE_URL}${path}${queryString(query)}`, init)
  const payload = await readResponse(response)
  const ok = response.ok || successStatuses.includes(response.status)
  if (!ok) {
    throw new Error(`PayU Europe API error (${response.status}): ${JSON.stringify(payload)}`)
  }
  const location = response.headers.get('location')
  return location ? { status: response.status, location, response: payload } : payload
}

function productRows(value: unknown): unknown[] {
  const products = jsonArray(value, 'Products')
  if (!products?.length) throw new Error('Products must contain at least one item.')
  return products
}

const createOrderAction = createAction({
  name: 'create_order',
  displayName: 'Create Order',
  description: 'Create a PayU Europe payment order. The response may contain a hosted checkout redirect URL.',
  requireAuth: true,
  props: {
    customerIp: Property.ShortText({ displayName: 'Customer IP', required: true }),
    merchantPosId: Property.ShortText({ displayName: 'Merchant POS ID', required: true }),
    description: Property.LongText({ displayName: 'Description', required: true }),
    currencyCode: Property.ShortText({ displayName: 'Currency Code', description: 'ISO 4217 code, for example EUR or PLN.', required: true }),
    totalAmount: Property.ShortText({ displayName: 'Total Amount', description: 'Amount in the currency minor unit, as required by PayU.', required: true }),
    products: Property.Json({ displayName: 'Products', description: 'Array of PayU product objects.', required: true }),
    extOrderId: Property.ShortText({ displayName: 'External Order ID', description: 'Merchant order reference. Must be unique within one POS.', required: false }),
    notifyUrl: Property.ShortText({ displayName: 'Notify URL', required: false }),
    continueUrl: Property.ShortText({ displayName: 'Continue URL', required: false }),
    buyer: Property.Json({ displayName: 'Buyer', description: 'Optional PayU buyer object.', required: false }),
    payMethods: Property.Json({ displayName: 'Pay Methods', description: 'Optional PayU payMethods object.', required: false }),
    shoppingCarts: Property.Json({ displayName: 'Shopping Carts', required: false }),
    settings: Property.Json({ displayName: 'Settings', required: false }),
    additionalBody: Property.Json({ displayName: 'Additional Order Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    const body = cleanObject({
      ...(jsonObject(props.additionalBody, 'Additional Order Fields') ?? {}),
      continueUrl: props.continueUrl,
      notifyUrl: props.notifyUrl,
      customerIp: props.customerIp,
      merchantPosId: props.merchantPosId,
      description: props.description,
      extOrderId: props.extOrderId,
      currencyCode: props.currencyCode,
      totalAmount: String(props.totalAmount),
      products: productRows(props.products),
      buyer: jsonObject(props.buyer, 'Buyer'),
      payMethods: jsonObject(props.payMethods, 'Pay Methods'),
      shoppingCarts: jsonArray(props.shoppingCarts, 'Shopping Carts'),
      settings: jsonObject(props.settings, 'Settings'),
    })
    return payuRequest(context.auth, '/api/v2_1/orders', 'POST', body, undefined, [302])
  },
})

const getOrderAction = createAction({
  name: 'get_order',
  displayName: 'Get Order',
  description: 'Retrieve a PayU Europe order by order ID.',
  requireAuth: true,
  props: { orderId: Property.ShortText({ displayName: 'Order ID', required: true }) },
  async run(context) {
    const { orderId } = context.propsValue as { orderId: string }
    return payuRequest(context.auth, `/api/v2_1/orders/${encodeURIComponent(orderId)}`)
  },
})

const cancelOrderAction = createAction({
  name: 'cancel_order',
  displayName: 'Cancel Order',
  description: 'Cancel an unpaid PayU Europe order.',
  requireAuth: true,
  props: { orderId: Property.ShortText({ displayName: 'Order ID', required: true }) },
  async run(context) {
    const { orderId } = context.propsValue as { orderId: string }
    return payuRequest(context.auth, `/api/v2_1/orders/${encodeURIComponent(orderId)}`, 'DELETE')
  },
})

const captureOrderAction = createAction({
  name: 'capture_order',
  displayName: 'Capture Authorized Order',
  description: 'Capture an authorized PayU Europe order. Leave body blank for a full capture when the provider allows it.',
  requireAuth: true,
  props: {
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
    captureBody: Property.Json({ displayName: 'Capture Body', description: 'Optional PayU capture body for partial or custom capture data.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { orderId: string; captureBody?: unknown }
    const body = hasValue(props.captureBody) ? jsonObject(props.captureBody, 'Capture Body') : null
    return payuRequest(context.auth, `/api/v2_1/orders/${encodeURIComponent(props.orderId)}/captures`, 'POST', body)
  },
})

const getTransactionsAction = createAction({
  name: 'get_order_transactions',
  displayName: 'Get Order Transactions',
  description: 'Retrieve transaction records for a PayU Europe order.',
  requireAuth: true,
  props: { orderId: Property.ShortText({ displayName: 'Order ID', required: true }) },
  async run(context) {
    const { orderId } = context.propsValue as { orderId: string }
    return payuRequest(context.auth, `/api/v2_1/orders/${encodeURIComponent(orderId)}/transactions`)
  },
})

const createRefundAction = createAction({
  name: 'create_refund',
  displayName: 'Create Refund',
  description: 'Create a PayU Europe refund. Uses the standard refund path and does not request accelerated refund handling.',
  requireAuth: true,
  props: {
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
    description: Property.LongText({ displayName: 'Description', required: true }),
    amount: Property.ShortText({ displayName: 'Amount', description: 'Optional amount in minor units for partial refunds.', required: false }),
    extRefundId: Property.ShortText({ displayName: 'External Refund ID', required: false }),
    currencyCode: Property.ShortText({ displayName: 'Currency Code', required: false }),
    bankDescription: Property.ShortText({ displayName: 'Bank Description', required: false }),
    additionalRefundFields: Property.Json({ displayName: 'Additional Refund Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown> & { orderId: string }
    const refund = cleanObject({
      ...(jsonObject(props.additionalRefundFields, 'Additional Refund Fields') ?? {}),
      description: props.description,
      amount: props.amount ? String(props.amount) : undefined,
      extRefundId: props.extRefundId,
      currencyCode: props.currencyCode,
      bankDescription: props.bankDescription,
    })
    return payuRequest(context.auth, `/api/v2_1/orders/${encodeURIComponent(props.orderId)}/refunds`, 'POST', { refund })
  },
})

const listRefundsAction = createAction({
  name: 'list_refunds',
  displayName: 'List Refunds',
  description: 'Retrieve all refund records for a PayU Europe order.',
  requireAuth: true,
  props: { orderId: Property.ShortText({ displayName: 'Order ID', required: true }) },
  async run(context) {
    const { orderId } = context.propsValue as { orderId: string }
    return payuRequest(context.auth, `/api/v2_1/orders/${encodeURIComponent(orderId)}/refunds`)
  },
})

const getRefundAction = createAction({
  name: 'get_refund',
  displayName: 'Get Refund',
  description: 'Retrieve a specific PayU Europe refund.',
  requireAuth: true,
  props: {
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
    refundId: Property.ShortText({ displayName: 'Refund ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { orderId: string; refundId: string }
    return payuRequest(context.auth, `/api/v2_1/orders/${encodeURIComponent(props.orderId)}/refunds/${encodeURIComponent(props.refundId)}`)
  },
})

const createPayoutAction = createAction({
  name: 'create_payout',
  displayName: 'Create Payout',
  description: 'Create a PayU Europe payout using the documented payout endpoint.',
  requireAuth: true,
  props: {
    payout: Property.Json({ displayName: 'Payout', description: 'PayU payout object.', required: true }),
    extPayoutId: Property.ShortText({ displayName: 'External Payout ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { payout: unknown; extPayoutId?: string }
    const payout = cleanObject({ ...jsonObject(props.payout, 'Payout'), extPayoutId: props.extPayoutId })
    return payuRequest(context.auth, '/api/v2_1/payouts', 'POST', { payout })
  },
})

const getPayoutAction = createAction({
  name: 'get_payout',
  displayName: 'Get Payout',
  description: 'Retrieve a PayU Europe payout by payout ID.',
  requireAuth: true,
  props: { payoutId: Property.ShortText({ displayName: 'Payout ID', required: true }) },
  async run(context) {
    const { payoutId } = context.propsValue as { payoutId: string }
    return payuRequest(context.auth, `/api/v2_1/payouts/${encodeURIComponent(payoutId)}`)
  },
})

const listPaymentMethodsAction = createAction({
  name: 'list_payment_methods',
  displayName: 'List Payment Methods',
  description: 'Retrieve available PayU Europe payment methods and saved card/BLIK tokens visible to the access token.',
  requireAuth: true,
  props: {
    lang: Property.ShortText({ displayName: 'Language', description: 'ISO 639-1 language code.', required: false }),
    features: Property.ShortText({ displayName: 'Features', description: 'Optional PayU features filter.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return payuRequest(context.auth, '/api/v2_1/paymethods', 'GET', undefined, { lang: props.lang, features: props.features })
  },
})

const deleteTokenAction = createAction({
  name: 'delete_token',
  displayName: 'Delete Token',
  description: 'Delete a stored PayU payment token.',
  requireAuth: true,
  props: { token: Property.ShortText({ displayName: 'Token', required: true }) },
  async run(context) {
    const { token } = context.propsValue as { token: string }
    return payuRequest(context.auth, `/api/v2_1/tokens/${encodeURIComponent(token)}`, 'DELETE')
  },
})

const retrieveStatementAction = createAction({
  name: 'retrieve_statement',
  displayName: 'Retrieve Statement',
  description: 'Retrieve a PayU Europe statement/report with optional filters.',
  requireAuth: true,
  props: {
    dateFrom: Property.ShortText({ displayName: 'Date From', description: 'Start date accepted by PayU.', required: false }),
    dateTo: Property.ShortText({ displayName: 'Date To', description: 'End date accepted by PayU.', required: false }),
    currencyCode: Property.ShortText({ displayName: 'Currency Code', required: false }),
    page: Property.Number({ displayName: 'Page', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return payuRequest(context.auth, '/api/v2_1/statement', 'GET', undefined, cleanObject({
      dateFrom: props.dateFrom,
      dateTo: props.dateTo,
      currencyCode: props.currencyCode,
      page: props.page,
      limit: props.limit,
    }))
  },
})

const getShopDataAction = createAction({
  name: 'get_shop_data',
  displayName: 'Get Shop Data',
  description: 'Retrieve PayU Europe shop data for the authenticated merchant.',
  requireAuth: true,
  props: { shopId: Property.ShortText({ displayName: 'Shop ID', required: true }) },
  async run(context) {
    const { shopId } = context.propsValue as { shopId: string }
    return payuRequest(context.auth, `/api/v2_1/shops/${encodeURIComponent(shopId)}`)
  },
})

const getSellerStatusAction = createAction({
  name: 'get_seller_status',
  displayName: 'Get Seller Status',
  description: 'Retrieve PayU marketplace seller status by external customer ID.',
  requireAuth: true,
  props: { extCustomerId: Property.ShortText({ displayName: 'External Customer ID', required: true }) },
  async run(context) {
    const { extCustomerId } = context.propsValue as { extCustomerId: string }
    return payuRequest(context.auth, `/api/v2_1/customers/ext/${encodeURIComponent(extCustomerId)}/status`)
  },
})

const getSellerBalanceAction = createAction({
  name: 'get_seller_balance',
  displayName: 'Get Seller Balance',
  description: 'Retrieve PayU marketplace seller balance.',
  requireAuth: true,
  props: { extCustomerId: Property.ShortText({ displayName: 'External Customer ID', required: true }) },
  async run(context) {
    const { extCustomerId } = context.propsValue as { extCustomerId: string }
    return payuRequest(context.auth, `/api/v2_1/customers/ext/${encodeURIComponent(extCustomerId)}/balances`)
  },
})

const listSellerOperationsAction = createAction({
  name: 'list_seller_operations',
  displayName: 'List Seller Operations',
  description: 'Retrieve PayU marketplace seller operation history.',
  requireAuth: true,
  props: {
    extCustomerId: Property.ShortText({ displayName: 'External Customer ID', required: true }),
    dateFrom: Property.ShortText({ displayName: 'Date From', required: false }),
    dateTo: Property.ShortText({ displayName: 'Date To', required: false }),
    page: Property.Number({ displayName: 'Page', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown> & { extCustomerId: string }
    return payuRequest(context.auth, `/api/v2_1/customers/ext/${encodeURIComponent(props.extCustomerId)}/operations`, 'GET', undefined, cleanObject({
      dateFrom: props.dateFrom,
      dateTo: props.dateTo,
      page: props.page,
      limit: props.limit,
    }))
  },
})

function sellerTransferAction(name: string, displayName: string, path: 'feeDebitTransfer' | 'feeCreditTransfer', description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      extCustomerId: Property.ShortText({ displayName: 'External Customer ID', required: true }),
      amount: Property.ShortText({ displayName: 'Amount', description: 'Amount in minor units.', required: true }),
      currencyCode: Property.ShortText({ displayName: 'Currency Code', required: true }),
      description: Property.LongText({ displayName: 'Description', required: true }),
      extTransferId: Property.ShortText({ displayName: 'External Transfer ID', required: false }),
      additionalBody: Property.Json({ displayName: 'Additional Transfer Fields', required: false }),
    },
    async run(context) {
      const props = context.propsValue as Record<string, unknown> & { extCustomerId: string }
      const body = cleanObject({
        ...(jsonObject(props.additionalBody, 'Additional Transfer Fields') ?? {}),
        amount: String(props.amount),
        currencyCode: props.currencyCode,
        description: props.description,
        extTransferId: props.extTransferId,
      })
      return payuRequest(context.auth, `/api/v2_1/customers/ext/${encodeURIComponent(props.extCustomerId)}/${path}`, 'POST', body)
    },
  })
}

const transferSellerToMarketplaceAction = sellerTransferAction(
  'transfer_seller_to_marketplace',
  'Transfer Seller to Marketplace',
  'feeDebitTransfer',
  'Transfer funds from a PayU marketplace seller balance to the marketplace balance.',
)

const transferMarketplaceToSellerAction = sellerTransferAction(
  'transfer_marketplace_to_seller',
  'Transfer Marketplace to Seller',
  'feeCreditTransfer',
  'Transfer funds from the PayU marketplace balance to a seller balance.',
)

const webhookEventTrigger = createTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: 'Receive PayU Europe order, refund, payout, and marketplace notifications. Optionally verifies OpenPayU-Signature with the POS second key.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    secondKey: Property.ShortText({
      displayName: 'Second Key',
      description: 'Optional POS second key used to verify OpenPayU-Signature MD5 notifications.',
      required: false,
    }),
    requireValidSignature: Property.Checkbox({ displayName: 'Require Valid Signature', required: false, defaultValue: true }),
  },
  sampleData: {
    order: { orderId: 'ORDER_ID', status: 'COMPLETED' },
    properties: [{ name: 'PAYMENT_ID', value: '5000000000' }],
  },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    const props = context.propsValue as { secondKey?: string; requireValidSignature?: boolean }
    const rawBody = context.payload.rawBody ?? JSON.stringify(context.payload.body ?? {})
    const signatureHeader = headerValue(context.payload.headers as Record<string, unknown> | undefined, 'OpenPayU-Signature') ?? ''
    let signatureVerified = false

    if (props.secondKey) {
      const signature = signatureHeader.match(/signature=([^;]+)/i)?.[1]?.trim()
      const algorithm = signatureHeader.match(/algorithm=([^;]+)/i)?.[1]?.trim().toUpperCase()
      const expected = md5Hex(`${rawBody}${props.secondKey}`)
      signatureVerified = algorithm === 'MD5' && !!signature && secureEqual(signature.toLowerCase(), expected.toLowerCase())
    }

    if ((props.requireValidSignature ?? true) && props.secondKey && !signatureVerified) {
      throw new Error('Invalid PayU Europe webhook signature.')
    }

    return [{ body: context.payload.body, signatureVerified }]
  },
})

export const payuEurope = createPiece({
  displayName: 'PayU Europe',
  description: 'PayU Europe REST API for orders, captures, refunds, payouts, marketplace transfers, statements, tokens, and signed webhooks.',
  logoUrl: 'https://weavz.io/integrations/payu-europe.svg',
  authors: [],
  categories: [PieceCategory.PAYMENT_PROCESSING],
  auth: payuEuropeAuth,
  actions: [
    createOrderAction,
    getOrderAction,
    cancelOrderAction,
    captureOrderAction,
    getTransactionsAction,
    createRefundAction,
    listRefundsAction,
    getRefundAction,
    createPayoutAction,
    getPayoutAction,
    listPaymentMethodsAction,
    deleteTokenAction,
    retrieveStatementAction,
    getShopDataAction,
    getSellerStatusAction,
    getSellerBalanceAction,
    listSellerOperationsAction,
    transferSellerToMarketplaceAction,
    transferMarketplaceToSellerAction,
  ],
  triggers: [webhookEventTrigger],
})
