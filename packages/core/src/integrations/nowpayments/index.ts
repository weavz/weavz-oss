import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.nowpayments.io/v1'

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

function queryString(values?: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(values ?? {})) {
    if (hasValue(value)) params.set(key, String(value))
  }
  const query = params.toString()
  return query ? `?${query}` : ''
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

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as JsonObject).sort(([a], [b]) => a.localeCompare(b))
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`).join(',')}}`
  }
  return JSON.stringify(value)
}

async function hmacSha512Hex(secret: string, payload: string): Promise<string> {
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-512' }, false, ['sign'])
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(payload))
  return Array.from(new Uint8Array(signature), (byte) => byte.toString(16).padStart(2, '0')).join('')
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

async function nowpaymentsRequest(apiKey: string, path: string, method = 'GET', body?: JsonObject, query?: JsonObject): Promise<unknown> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'x-api-key': apiKey,
  }
  let bodyString: string | undefined
  if (body && method !== 'GET') {
    bodyString = JSON.stringify(body)
    headers['Content-Type'] = 'application/json'
  }
  const response = await fetch(`${BASE_URL}${path}${queryString(query)}`, {
    method,
    headers,
    ...(bodyString ? { body: bodyString } : {}),
  })
  const payload = await readResponse(response)
  if (!response.ok) {
    throw new Error(`NOWPayments API error (${response.status}): ${JSON.stringify(payload)}`)
  }
  return payload
}

const getApiStatusAction = createAction({
  name: 'get_api_status',
  displayName: 'Get API Status',
  description: 'Check NOWPayments API availability.',
  requireAuth: true,
  props: {},
  async run(context) {
    return nowpaymentsRequest(secretTextValue(context.auth, 'NOWPayments API key'), '/status')
  },
})

const listCurrenciesAction = createAction({
  name: 'list_currencies',
  displayName: 'List Currencies',
  description: 'List NOWPayments currencies available for payments.',
  requireAuth: true,
  props: {
    fixedRate: Property.Checkbox({ displayName: 'Fixed Rate', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { fixedRate?: boolean }
    return nowpaymentsRequest(secretTextValue(context.auth, 'NOWPayments API key'), '/currencies', 'GET', undefined, {
      fixed_rate: props.fixedRate,
    })
  },
})

const estimatePriceAction = createAction({
  name: 'estimate_price',
  displayName: 'Estimate Price',
  description: 'Estimate a NOWPayments exchange amount between currencies.',
  requireAuth: true,
  props: {
    amount: Property.ShortText({ displayName: 'Amount', required: true }),
    currencyFrom: Property.ShortText({ displayName: 'Currency From', required: true }),
    currencyTo: Property.ShortText({ displayName: 'Currency To', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { amount: string; currencyFrom: string; currencyTo: string }
    return nowpaymentsRequest(secretTextValue(context.auth, 'NOWPayments API key'), '/estimate', 'GET', undefined, {
      amount: props.amount,
      currency_from: props.currencyFrom,
      currency_to: props.currencyTo,
    })
  },
})

const getMinimumPaymentAmountAction = createAction({
  name: 'get_minimum_payment_amount',
  displayName: 'Get Minimum Payment Amount',
  description: 'Get NOWPayments minimum payment amount for a currency pair.',
  requireAuth: true,
  props: {
    currencyFrom: Property.ShortText({ displayName: 'Currency From', required: true }),
    currencyTo: Property.ShortText({ displayName: 'Currency To', required: true }),
    fiatEquivalent: Property.ShortText({ displayName: 'Fiat Equivalent', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { currencyFrom: string; currencyTo: string; fiatEquivalent?: string }
    return nowpaymentsRequest(secretTextValue(context.auth, 'NOWPayments API key'), '/min-amount', 'GET', undefined, {
      currency_from: props.currencyFrom,
      currency_to: props.currencyTo,
      fiat_equivalent: props.fiatEquivalent,
    })
  },
})

const createPaymentAction = createAction({
  name: 'create_payment',
  displayName: 'Create Payment',
  description: 'Create a NOWPayments crypto payment with optional IPN callback URL.',
  requireAuth: true,
  props: {
    priceAmount: Property.ShortText({ displayName: 'Price Amount', required: true }),
    priceCurrency: Property.ShortText({ displayName: 'Price Currency', required: true, defaultValue: 'USD' }),
    payCurrency: Property.ShortText({ displayName: 'Pay Currency', required: true }),
    orderId: Property.ShortText({ displayName: 'Order ID', required: false }),
    orderDescription: Property.ShortText({ displayName: 'Order Description', required: false }),
    ipnCallbackUrl: Property.ShortText({ displayName: 'IPN Callback URL', required: false }),
    successUrl: Property.ShortText({ displayName: 'Success URL', required: false }),
    cancelUrl: Property.ShortText({ displayName: 'Cancel URL', required: false }),
    purchaseId: Property.ShortText({ displayName: 'Purchase ID', required: false }),
    payoutAddress: Property.ShortText({ displayName: 'Payout Address', required: false }),
    payoutCurrency: Property.ShortText({ displayName: 'Payout Currency', required: false }),
    additionalBody: Property.Json({ displayName: 'Additional Payment Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      priceAmount: string
      priceCurrency: string
      payCurrency: string
      orderId?: string
      orderDescription?: string
      ipnCallbackUrl?: string
      successUrl?: string
      cancelUrl?: string
      purchaseId?: string
      payoutAddress?: string
      payoutCurrency?: string
      additionalBody?: unknown
    }
    return nowpaymentsRequest(secretTextValue(context.auth, 'NOWPayments API key'), '/payment', 'POST', cleanObject({
      ...(jsonObject(props.additionalBody, 'Additional Payment Fields') ?? {}),
      price_amount: props.priceAmount,
      price_currency: props.priceCurrency,
      pay_currency: props.payCurrency,
      order_id: props.orderId,
      order_description: props.orderDescription,
      ipn_callback_url: props.ipnCallbackUrl,
      success_url: props.successUrl,
      cancel_url: props.cancelUrl,
      purchase_id: props.purchaseId,
      payout_address: props.payoutAddress,
      payout_currency: props.payoutCurrency,
    }))
  },
})

const createInvoiceAction = createAction({
  name: 'create_invoice',
  displayName: 'Create Invoice',
  description: 'Create a hosted NOWPayments invoice.',
  requireAuth: true,
  props: {
    priceAmount: Property.ShortText({ displayName: 'Price Amount', required: true }),
    priceCurrency: Property.ShortText({ displayName: 'Price Currency', required: true, defaultValue: 'USD' }),
    orderId: Property.ShortText({ displayName: 'Order ID', required: false }),
    orderDescription: Property.ShortText({ displayName: 'Order Description', required: false }),
    ipnCallbackUrl: Property.ShortText({ displayName: 'IPN Callback URL', required: false }),
    successUrl: Property.ShortText({ displayName: 'Success URL', required: false }),
    cancelUrl: Property.ShortText({ displayName: 'Cancel URL', required: false }),
    partiallyPaidUrl: Property.ShortText({ displayName: 'Partially Paid URL', required: false }),
    additionalBody: Property.Json({ displayName: 'Additional Invoice Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      priceAmount: string
      priceCurrency: string
      orderId?: string
      orderDescription?: string
      ipnCallbackUrl?: string
      successUrl?: string
      cancelUrl?: string
      partiallyPaidUrl?: string
      additionalBody?: unknown
    }
    return nowpaymentsRequest(secretTextValue(context.auth, 'NOWPayments API key'), '/invoice', 'POST', cleanObject({
      ...(jsonObject(props.additionalBody, 'Additional Invoice Fields') ?? {}),
      price_amount: props.priceAmount,
      price_currency: props.priceCurrency,
      order_id: props.orderId,
      order_description: props.orderDescription,
      ipn_callback_url: props.ipnCallbackUrl,
      success_url: props.successUrl,
      cancel_url: props.cancelUrl,
      partially_paid_url: props.partiallyPaidUrl,
    }))
  },
})

const getPaymentStatusAction = createAction({
  name: 'get_payment_status',
  displayName: 'Get Payment Status',
  description: 'Retrieve NOWPayments payment status by payment ID.',
  requireAuth: true,
  props: {
    paymentId: Property.ShortText({ displayName: 'Payment ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { paymentId: string }
    return nowpaymentsRequest(secretTextValue(context.auth, 'NOWPayments API key'), `/payment/${encodeURIComponent(props.paymentId)}`)
  },
})

const listPaymentsAction = createAction({
  name: 'list_payments',
  displayName: 'List Payments',
  description: 'List NOWPayments payment records with pagination and date filters.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 0 }),
    sortBy: Property.ShortText({ displayName: 'Sort By', required: false }),
    orderBy: Property.ShortText({ displayName: 'Order By', required: false }),
    dateFrom: Property.ShortText({ displayName: 'Date From', required: false }),
    dateTo: Property.ShortText({ displayName: 'Date To', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      limit?: number
      page?: number
      sortBy?: string
      orderBy?: string
      dateFrom?: string
      dateTo?: string
    }
    return nowpaymentsRequest(secretTextValue(context.auth, 'NOWPayments API key'), '/payment', 'GET', undefined, {
      limit: props.limit,
      page: props.page,
      sortBy: props.sortBy,
      orderBy: props.orderBy,
      dateFrom: props.dateFrom,
      dateTo: props.dateTo,
    })
  },
})

const getCustodyBalanceAction = createAction({
  name: 'get_custody_balance',
  displayName: 'Get Custody Balance',
  description: 'Retrieve NOWPayments custody balances for the authenticated account.',
  requireAuth: true,
  props: {},
  async run(context) {
    return nowpaymentsRequest(secretTextValue(context.auth, 'NOWPayments API key'), '/balance')
  },
})

const createPayoutAction = createAction({
  name: 'create_payout',
  displayName: 'Create Payout',
  description: 'Create a NOWPayments mass payout batch.',
  requireAuth: true,
  props: {
    withdrawals: Property.Json({ displayName: 'Withdrawals', description: 'Array of NOWPayments withdrawal objects.', required: true }),
    additionalBody: Property.Json({ displayName: 'Additional Payout Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { withdrawals: unknown; additionalBody?: unknown }
    return nowpaymentsRequest(secretTextValue(context.auth, 'NOWPayments API key'), '/payout', 'POST', cleanObject({
      ...(jsonObject(props.additionalBody, 'Additional Payout Fields') ?? {}),
      withdrawals: jsonArray(props.withdrawals, 'Withdrawals'),
    }))
  },
})

const verifyPayoutAction = createAction({
  name: 'verify_payout',
  displayName: 'Verify Payout',
  description: 'Verify a NOWPayments payout batch using the provider 2FA verification code.',
  requireAuth: true,
  props: {
    batchWithdrawalId: Property.ShortText({ displayName: 'Batch Withdrawal ID', required: true }),
    verificationCode: Property.ShortText({ displayName: 'Verification Code', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { batchWithdrawalId: string; verificationCode: string }
    return nowpaymentsRequest(secretTextValue(context.auth, 'NOWPayments API key'), `/payout/${encodeURIComponent(props.batchWithdrawalId)}/verify`, 'POST', {
      verification_code: props.verificationCode,
    })
  },
})

const getPayoutStatusAction = createAction({
  name: 'get_payout_status',
  displayName: 'Get Payout Status',
  description: 'Retrieve a NOWPayments payout batch status.',
  requireAuth: true,
  props: {
    batchWithdrawalId: Property.ShortText({ displayName: 'Batch Withdrawal ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { batchWithdrawalId: string }
    return nowpaymentsRequest(secretTextValue(context.auth, 'NOWPayments API key'), `/payout/${encodeURIComponent(props.batchWithdrawalId)}`)
  },
})

const ipnReceivedTrigger = createTrigger({
  name: 'ipn_received',
  displayName: 'IPN Received',
  description: 'Receive NOWPayments IPN callbacks and verify the x-nowpayments-sig HMAC-SHA512 signature when an IPN secret is provided.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    ipnSecret: Property.ShortText({ displayName: 'IPN Secret', required: false }),
    paymentStatus: Property.ShortText({ displayName: 'Payment Status Filter', required: false }),
  },
  sampleData: {
    payment_id: 123456789,
    payment_status: 'finished',
    pay_address: 'crypto-address',
  },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    const props = context.propsValue as { ipnSecret?: string; paymentStatus?: string }
    const headers = context.payload.headers as Record<string, unknown> | undefined
    const body = (context.payload.body ?? {}) as JsonObject
    const status = String(body.payment_status ?? body.payout_status ?? '')
    if (props.paymentStatus?.trim() && status !== props.paymentStatus.trim()) return []
    let signatureVerified: boolean | undefined
    if (props.ipnSecret?.trim()) {
      const expected = await hmacSha512Hex(props.ipnSecret.trim(), stableStringify(body))
      const actual = headerValue(headers, 'x-nowpayments-sig') ?? ''
      signatureVerified = secureEqual(actual.toLowerCase(), expected.toLowerCase())
      if (!signatureVerified) throw new Error('Invalid NOWPayments IPN signature.')
    }
    return [{ ...body, status, signatureVerified }]
  },
})

export const nowpayments = createPiece({
  displayName: 'NOWPayments',
  description: 'NOWPayments crypto payments, invoices, custody balances, mass payouts, payout verification, and signed IPN callbacks.',
  logoUrl: 'https://weavz.io/integrations/nowpayments.svg',
  authors: [],
  categories: [PieceCategory.PAYMENT_PROCESSING, PieceCategory.COMMERCE],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'NOWPayments API key from the dashboard.',
    required: true,
  }),
  actions: [
    getApiStatusAction,
    listCurrenciesAction,
    estimatePriceAction,
    getMinimumPaymentAmountAction,
    createPaymentAction,
    createInvoiceAction,
    getPaymentStatusAction,
    listPaymentsAction,
    getCustodyBalanceAction,
    createPayoutAction,
    verifyPayoutAction,
    getPayoutStatusAction,
  ],
  triggers: [ipnReceivedTrigger],
})
