import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type JsonObject = Record<string, unknown>

type MoonPayAuth = {
  apiKey: string
  baseUrl?: string
  webhookSecret?: string
}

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

function queryString(values?: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(values ?? {})) {
    if (hasValue(value)) params.set(key, String(value))
  }
  const query = params.toString()
  return query ? `?${query}` : ''
}

function baseUrl(auth: MoonPayAuth): string {
  return normalizePublicHttpsServiceUrl(auth.baseUrl, 'MoonPay API base URL', 'https://api.moonpay.com')
}

function authFrom(contextAuth: unknown): MoonPayAuth {
  return customAuthProps<MoonPayAuth>(contextAuth, 'MoonPay authentication')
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

function moonpaySignatureParts(value: string | undefined): { timestamp?: string; signature?: string } {
  const parts: Record<string, string> = {}
  for (const part of (value ?? '').split(',')) {
    const [key, ...rest] = part.trim().split('=')
    if (key && rest.length > 0) parts[key] = rest.join('=')
  }
  return { timestamp: parts.t, signature: parts.s }
}

function payloadString(payload: { body?: unknown; rawBody?: unknown }): string {
  if (typeof payload.rawBody === 'string') return payload.rawBody
  return JSON.stringify(payload.body ?? {})
}

async function hmacSha256Hex(secret: string, payload: string): Promise<string> {
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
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

async function moonpayRequest(
  auth: MoonPayAuth,
  path: string,
  method = 'GET',
  body?: JsonObject,
  query?: JsonObject,
  authMode: 'query' | 'header' = 'query',
): Promise<unknown> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  const requestQuery = authMode === 'query' ? cleanObject({ apiKey: auth.apiKey, ...(query ?? {}) }) : query
  if (authMode === 'header') headers.Authorization = `Api-Key ${auth.apiKey}`
  let bodyString: string | undefined
  if (body && method !== 'GET') {
    bodyString = JSON.stringify(body)
    headers['Content-Type'] = 'application/json'
  }
  const response = await fetch(`${baseUrl(auth)}${path}${queryString(requestQuery)}`, {
    method,
    headers,
    ...(bodyString ? { body: bodyString } : {}),
  })
  const payload = await readResponse(response)
  if (!response.ok) {
    throw new Error(`MoonPay API error (${response.status}): ${JSON.stringify(payload)}`)
  }
  return payload
}

const listCurrenciesAction = createAction({
  name: 'list_currencies',
  displayName: 'List Currencies',
  description: 'List MoonPay currencies available through the Ramps and Swaps widget API.',
  requireAuth: true,
  props: {
    show: Property.StaticDropdown({
      displayName: 'Show',
      required: false,
      defaultValue: 'enabled',
      options: {
        options: [
          { label: 'Enabled', value: 'enabled' },
          { label: 'All', value: 'all' },
        ],
      },
    }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { show?: string }
    return moonpayRequest(authFrom(context.auth), '/v3/currencies', 'GET', undefined, cleanObject({ show: props.show }))
  },
})

const getBuyQuoteAction = createAction({
  name: 'get_buy_quote',
  displayName: 'Get Buy Quote',
  description: 'Quote a fiat-to-crypto MoonPay buy transaction for a currency and payment method.',
  requireAuth: true,
  props: {
    currencyCode: Property.ShortText({ displayName: 'Currency Code', description: 'Crypto currency code, for example btc or eth.', required: true }),
    baseCurrencyCode: Property.ShortText({ displayName: 'Base Currency Code', description: 'Fiat currency code, for example usd.', required: true, defaultValue: 'usd' }),
    baseCurrencyAmount: Property.ShortText({ displayName: 'Base Currency Amount', required: false }),
    quoteCurrencyAmount: Property.ShortText({ displayName: 'Quote Currency Amount', required: false }),
    paymentMethod: Property.ShortText({ displayName: 'Payment Method', required: false }),
    walletAddress: Property.ShortText({ displayName: 'Wallet Address', required: false }),
    areFeesIncluded: Property.Checkbox({ displayName: 'Fees Included', required: false }),
    extraFeePercentage: Property.ShortText({ displayName: 'Extra Fee Percentage', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      currencyCode: string
      baseCurrencyCode: string
      baseCurrencyAmount?: string
      quoteCurrencyAmount?: string
      paymentMethod?: string
      walletAddress?: string
      areFeesIncluded?: boolean
      extraFeePercentage?: string
    }
    if (!props.baseCurrencyAmount && !props.quoteCurrencyAmount) {
      throw new Error('Provide Base Currency Amount or Quote Currency Amount.')
    }
    return moonpayRequest(authFrom(context.auth), `/v3/currencies/${encodeURIComponent(props.currencyCode)}/buy_quote`, 'GET', undefined, cleanObject({
      baseCurrencyCode: props.baseCurrencyCode,
      baseCurrencyAmount: props.baseCurrencyAmount,
      quoteCurrencyAmount: props.quoteCurrencyAmount,
      paymentMethod: props.paymentMethod,
      walletAddress: props.walletAddress,
      areFeesIncluded: props.areFeesIncluded,
      extraFeePercentage: props.extraFeePercentage,
    }))
  },
})

const getSellQuoteAction = createAction({
  name: 'get_sell_quote',
  displayName: 'Get Sell Quote',
  description: 'Quote a crypto-to-fiat MoonPay sell transaction.',
  requireAuth: true,
  props: {
    currencyCode: Property.ShortText({ displayName: 'Currency Code', description: 'Crypto currency code to sell.', required: true }),
    quoteCurrencyCode: Property.ShortText({ displayName: 'Quote Currency Code', description: 'Fiat currency code to receive.', required: true, defaultValue: 'usd' }),
    baseCurrencyAmount: Property.ShortText({ displayName: 'Base Currency Amount', description: 'Crypto amount to sell.', required: true }),
    payoutMethod: Property.ShortText({ displayName: 'Payout Method', required: false }),
    extraFeePercentage: Property.ShortText({ displayName: 'Extra Fee Percentage', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      currencyCode: string
      quoteCurrencyCode: string
      baseCurrencyAmount: string
      payoutMethod?: string
      extraFeePercentage?: string
    }
    return moonpayRequest(authFrom(context.auth), `/v3/currencies/${encodeURIComponent(props.currencyCode)}/sell_quote`, 'GET', undefined, cleanObject({
      quoteCurrencyCode: props.quoteCurrencyCode,
      baseCurrencyAmount: props.baseCurrencyAmount,
      payoutMethod: props.payoutMethod,
      extraFeePercentage: props.extraFeePercentage,
    }))
  },
})

const listPaymentMethodsAction = createAction({
  name: 'list_payment_methods',
  displayName: 'List Payment Methods',
  description: 'List available payment method configurations for country, currency, and transaction type.',
  requireAuth: true,
  props: {
    currencyCode: Property.ShortText({ displayName: 'Currency Code', required: true, defaultValue: 'USD' }),
    countryCode: Property.ShortText({ displayName: 'Country Code', required: true, defaultValue: 'US' }),
    stateOfResidence: Property.ShortText({ displayName: 'State Of Residence', required: false }),
    transactionType: Property.StaticDropdown({
      displayName: 'Transaction Type',
      required: true,
      defaultValue: 'buy',
      options: {
        options: [
          { label: 'Buy', value: 'buy' },
          { label: 'Sell', value: 'sell' },
        ],
      },
    }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { currencyCode: string; countryCode: string; stateOfResidence?: string; transactionType: string }
    return moonpayRequest(authFrom(context.auth), '/payments/v1/payment-method-config', 'GET', undefined, cleanObject(props as unknown as JsonObject), 'header')
  },
})

const listBuyTransactionsAction = createAction({
  name: 'list_buy_transactions',
  displayName: 'List Buy Transactions',
  description: 'List MoonPay buy transactions with customer, external ID, date, and pagination filters.',
  requireAuth: true,
  props: {
    externalTransactionId: Property.ShortText({ displayName: 'External Transaction ID', required: false }),
    customerId: Property.ShortText({ displayName: 'Customer ID', required: false }),
    externalCustomerId: Property.ShortText({ displayName: 'External Customer ID', required: false }),
    startDate: Property.ShortText({ displayName: 'Start Date', required: false }),
    endDate: Property.ShortText({ displayName: 'End Date', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false }),
    offset: Property.Number({ displayName: 'Offset', required: false }),
  },
  async run(context) {
    return moonpayRequest(authFrom(context.auth), '/v1/transactions', 'GET', undefined, cleanObject(context.propsValue as unknown as JsonObject), 'header')
  },
})

const getBuyTransactionAction = createAction({
  name: 'get_buy_transaction',
  displayName: 'Get Buy Transaction',
  description: 'Retrieve a MoonPay buy transaction by transaction ID.',
  requireAuth: true,
  props: {
    transactionId: Property.ShortText({ displayName: 'Transaction ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { transactionId: string }
    return moonpayRequest(authFrom(context.auth), `/v1/transactions/${encodeURIComponent(props.transactionId)}`, 'GET', undefined, undefined, 'header')
  },
})

const listSellTransactionsAction = createAction({
  name: 'list_sell_transactions',
  displayName: 'List Sell Transactions',
  description: 'List MoonPay sell transactions with customer, external ID, date, and pagination filters.',
  requireAuth: true,
  props: {
    customerId: Property.ShortText({ displayName: 'Customer ID', required: false }),
    externalCustomerId: Property.ShortText({ displayName: 'External Customer ID', required: false }),
    externalTransactionId: Property.ShortText({ displayName: 'External Transaction ID', required: false }),
    startDate: Property.ShortText({ displayName: 'Start Date', required: false }),
    endDate: Property.ShortText({ displayName: 'End Date', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false }),
    offset: Property.Number({ displayName: 'Offset', required: false }),
  },
  async run(context) {
    return moonpayRequest(authFrom(context.auth), '/v3/sell_transactions', 'GET', undefined, cleanObject(context.propsValue as unknown as JsonObject), 'header')
  },
})

function moonpayWebhookTrigger(name: string, displayName: string, description: string, expectedPrefix?: string) {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.WEBHOOK,
    requireAuth: true,
    props: {
      eventType: Property.ShortText({ displayName: 'Event Type Filter', required: false }),
    },
    sampleData: {
      type: 'transaction_updated',
      transaction: { id: 'transaction-id', status: 'completed' },
    },
    async onEnable(context) {
      await context.store.put('webhookUrl', context.webhookUrl)
    },
    async onDisable(context) {
      await context.store.delete('webhookUrl')
    },
    async run(context) {
      const auth = authFrom(context.auth)
      const props = context.propsValue as { eventType?: string }
      const payload = context.payload as { body?: unknown; headers?: Record<string, unknown>; rawBody?: unknown }
      const body = (payload.body ?? {}) as JsonObject
      const eventType = String(body.type ?? body.eventType ?? body.event ?? body.name ?? '')
      if (expectedPrefix && eventType && !eventType.startsWith(expectedPrefix)) return []
      if (props.eventType?.trim() && eventType !== props.eventType.trim()) return []

      let signatureVerified: boolean | undefined
      if (auth.webhookSecret?.trim()) {
        const signatureHeader = headerValue(payload.headers, 'Moonpay-Signature-V2')
        const { timestamp, signature } = moonpaySignatureParts(signatureHeader)
        if (!timestamp || !signature) throw new Error('MoonPay webhook signature header is missing timestamp or signature.')
        const expected = await hmacSha256Hex(auth.webhookSecret.trim(), `${timestamp}.${payloadString(payload)}`)
        signatureVerified = secureEqual(signature.toLowerCase(), expected.toLowerCase())
        if (!signatureVerified) throw new Error('Invalid MoonPay webhook signature.')
      }
      return [{ ...body, eventType, signatureVerified }]
    },
  })
}

const webhookEventTrigger = moonpayWebhookTrigger(
  'webhook_event',
  'Webhook Event',
  'Receive MoonPay webhook callbacks and verify Moonpay-Signature-V2 when a webhook secret is configured.',
)

const buyTransactionEventTrigger = moonpayWebhookTrigger(
  'buy_transaction_event',
  'Buy Transaction Event',
  'Receive MoonPay buy transaction lifecycle webhook events.',
  'transaction_',
)

const sellTransactionEventTrigger = moonpayWebhookTrigger(
  'sell_transaction_event',
  'Sell Transaction Event',
  'Receive MoonPay sell transaction lifecycle webhook events.',
  'sell_transaction_',
)

export const moonpay = createPiece({
  displayName: 'MoonPay',
  description: 'MoonPay on-ramp and off-ramp quotes, payment methods, transaction lookup, and signed webhook events.',
  logoUrl: 'https://weavz.io/integrations/moonpay.svg',
  authors: [],
  categories: [PieceCategory.PAYMENT_PROCESSING, PieceCategory.COMMERCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'MoonPay API key for the Widget API. Add the webhook secret to verify Moonpay-Signature-V2 callbacks.',
    required: true,
    props: {
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
      webhookSecret: PieceAuth.SecretText({ displayName: 'Webhook Secret', required: false }),
      baseUrl: Property.ShortText({ displayName: 'API Base URL', description: 'Defaults to https://api.moonpay.com.', required: false }),
    },
  }),
  actions: [
    listCurrenciesAction,
    getBuyQuoteAction,
    getSellQuoteAction,
    listPaymentMethodsAction,
    listBuyTransactionsAction,
    getBuyTransactionAction,
    listSellTransactionsAction,
  ],
  triggers: [webhookEventTrigger, buyTransactionEventTrigger, sellTransactionEventTrigger],
})
