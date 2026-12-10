import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type BitPayAuth = {
  token: string
  environment?: 'test' | 'production'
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

function queryString(values?: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(values ?? {})) {
    if (hasValue(value)) params.set(key, String(value))
  }
  const query = params.toString()
  return query ? `?${query}` : ''
}

function baseUrl(auth?: BitPayAuth): string {
  return auth?.environment === 'production' ? 'https://bitpay.com' : 'https://test.bitpay.com'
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

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

async function hmacSha256Base64(secret: string, payload: string): Promise<string> {
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(payload))
  return bytesToBase64(new Uint8Array(signature))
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

async function bitpayRequest(auth: BitPayAuth | undefined, path: string, method = 'GET', body?: JsonObject, query?: JsonObject): Promise<unknown> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
    'X-Accept-Version': '2.0.0',
  }
  let bodyString: string | undefined
  if (body && method !== 'GET') bodyString = JSON.stringify(body)
  const response = await fetch(`${baseUrl(auth)}${path}${queryString(query)}`, {
    method,
    headers,
    ...(bodyString ? { body: bodyString } : {}),
  })
  const payload = await readResponse(response)
  if (!response.ok) {
    throw new Error(`BitPay API error (${response.status}): ${JSON.stringify(payload)}`)
  }
  return payload
}

function authFrom(contextAuth: unknown): BitPayAuth {
  return customAuthProps<BitPayAuth>(contextAuth, 'BitPay authentication')
}

const createInvoiceAction = createAction({
  name: 'create_invoice',
  displayName: 'Create Invoice',
  description: 'Create a BitPay hosted crypto invoice using a POS facade token. Uses standard transaction speed.',
  requireAuth: true,
  props: {
    price: Property.Number({ displayName: 'Price', required: true }),
    currency: Property.ShortText({ displayName: 'Currency', required: true, defaultValue: 'USD' }),
    orderId: Property.ShortText({ displayName: 'Order ID', required: false }),
    itemDesc: Property.ShortText({ displayName: 'Item Description', required: false }),
    notificationURL: Property.ShortText({ displayName: 'Notification URL', required: false }),
    redirectURL: Property.ShortText({ displayName: 'Redirect URL', required: false }),
    closeURL: Property.ShortText({ displayName: 'Close URL', required: false }),
    posData: Property.LongText({ displayName: 'POS Data', required: false }),
    buyer: Property.Json({ displayName: 'Buyer', description: 'Optional BitPay buyer object.', required: false }),
    acceptanceWindow: Property.Number({ displayName: 'Acceptance Window Milliseconds', required: false }),
    additionalBody: Property.Json({ displayName: 'Additional Invoice Fields', required: false }),
  },
  async run(context) {
    const auth = authFrom(context.auth)
    const props = context.propsValue as unknown as {
      price: number
      currency: string
      orderId?: string
      itemDesc?: string
      notificationURL?: string
      redirectURL?: string
      closeURL?: string
      posData?: string
      buyer?: unknown
      acceptanceWindow?: number
      additionalBody?: unknown
    }
    return bitpayRequest(auth, '/invoices', 'POST', cleanObject({
      ...(jsonObject(props.additionalBody, 'Additional Invoice Fields') ?? {}),
      token: auth.token,
      price: props.price,
      currency: props.currency,
      orderId: props.orderId,
      itemDesc: props.itemDesc,
      notificationURL: props.notificationURL,
      redirectURL: props.redirectURL,
      closeURL: props.closeURL,
      posData: props.posData,
      buyer: jsonObject(props.buyer, 'Buyer'),
      acceptanceWindow: props.acceptanceWindow,
      transactionSpeed: 'medium',
    }))
  },
})

const retrieveInvoiceAction = createAction({
  name: 'retrieve_invoice',
  displayName: 'Retrieve Invoice',
  description: 'Retrieve a BitPay invoice by ID using the token that created it.',
  requireAuth: true,
  props: {
    invoiceId: Property.ShortText({ displayName: 'Invoice ID', required: true }),
  },
  async run(context) {
    const auth = authFrom(context.auth)
    const props = context.propsValue as unknown as { invoiceId: string }
    return bitpayRequest(auth, `/invoices/${encodeURIComponent(props.invoiceId)}`, 'GET', undefined, { token: auth.token })
  },
})

const getSupportedCurrenciesAction = createAction({
  name: 'get_supported_currencies',
  displayName: 'Get Supported Currencies',
  description: 'Retrieve BitPay supported fiat currencies.',
  requireAuth: false,
  props: {},
  async run() {
    return bitpayRequest(undefined, '/currencies')
  },
})

const getRatesAction = createAction({
  name: 'get_rates',
  displayName: 'Get Rates',
  description: 'Retrieve BitPay exchange rates for a cryptocurrency or cryptocurrency/fiat pair.',
  requireAuth: false,
  props: {
    cryptocurrency: Property.ShortText({ displayName: 'Cryptocurrency', required: true, defaultValue: 'BTC' }),
    fiatCurrency: Property.ShortText({ displayName: 'Fiat Currency', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { cryptocurrency: string; fiatCurrency?: string }
    const path = props.fiatCurrency
      ? `/rates/${encodeURIComponent(props.cryptocurrency)}/${encodeURIComponent(props.fiatCurrency)}`
      : `/rates/${encodeURIComponent(props.cryptocurrency)}`
    return bitpayRequest(undefined, path)
  },
})

const getSupportedWalletsAction = createAction({
  name: 'get_supported_wallets',
  displayName: 'Get Supported Wallets',
  description: 'Retrieve BitPay supported wallets.',
  requireAuth: false,
  props: {},
  async run() {
    return bitpayRequest(undefined, '/supportedWallets')
  },
})

const invoiceWebhookReceivedTrigger = createTrigger({
  name: 'invoice_webhook_received',
  displayName: 'Invoice Webhook Received',
  description: 'Receive BitPay invoice IPNs and verify the x-signature HMAC-SHA256 header when the invoice token is provided.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    token: Property.ShortText({ displayName: 'Resource Token', description: 'Token used to create the BitPay invoice/resource; used as webhook HMAC secret.', required: false }),
    status: Property.ShortText({ displayName: 'Status Filter', required: false }),
  },
  sampleData: {
    id: 'Hpqc62dfE1ZjzeeH4kEycF',
    status: 'confirmed',
    currency: 'USD',
  },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    const props = context.propsValue as { token?: string; status?: string }
    const body = (context.payload.body ?? {}) as JsonObject
    const status = String(body.status ?? '')
    if (props.status?.trim() && status !== props.status.trim()) return []
    let signatureVerified: boolean | undefined
    if (props.token?.trim()) {
      const rawBody = typeof context.payload.rawBody === 'string' ? context.payload.rawBody : JSON.stringify(body)
      const expected = await hmacSha256Base64(props.token.trim(), rawBody)
      const actual = headerValue(context.payload.headers as Record<string, unknown> | undefined, 'x-signature') ?? ''
      signatureVerified = secureEqual(actual, expected)
      if (!signatureVerified) throw new Error('Invalid BitPay webhook signature.')
    }
    return [{ ...body, status, signatureVerified }]
  },
})

export const bitpay = createPiece({
  displayName: 'BitPay',
  description: 'BitPay POS invoice creation, invoice lookup, public rates, supported wallets, currencies, and signed invoice IPNs.',
  logoUrl: 'https://weavz.io/integrations/bitpay.svg',
  authors: [],
  categories: [PieceCategory.PAYMENT_PROCESSING, PieceCategory.COMMERCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'BitPay POS facade token and environment. Merchant/payout facade actions require BitAuth secp256k1 signing and are intentionally not modeled here.',
    required: true,
    props: {
      token: PieceAuth.SecretText({ displayName: 'POS Facade Token', required: true }),
      environment: Property.StaticDropdown({
        displayName: 'Environment',
        required: true,
        defaultValue: 'test',
        options: {
          options: [
            { label: 'Test', value: 'test' },
            { label: 'Production', value: 'production' },
          ],
        },
      }),
    },
  }),
  actions: [createInvoiceAction, retrieveInvoiceAction, getSupportedCurrenciesAction, getRatesAction, getSupportedWalletsAction],
  triggers: [invoiceWebhookReceivedTrigger],
})
