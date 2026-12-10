import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type JsonObject = Record<string, unknown>

type TransakAuth = {
  partnerApiKey: string
  apiSecret?: string
  partnerAccessToken?: string
  environment?: 'staging' | 'production' | 'custom'
  apiBaseUrl?: string
  gatewayBaseUrl?: string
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

function apiBaseUrl(auth: TransakAuth): string {
  if (auth.environment === 'custom' && auth.apiBaseUrl?.trim()) return normalizePublicHttpsServiceUrl(auth.apiBaseUrl, 'Transak custom API base URL')
  if (auth.environment === 'production') return 'https://api.transak.com'
  return 'https://api-stg.transak.com'
}

function gatewayBaseUrl(auth: TransakAuth): string {
  if (auth.environment === 'custom' && auth.gatewayBaseUrl?.trim()) return normalizePublicHttpsServiceUrl(auth.gatewayBaseUrl, 'Transak custom gateway base URL')
  if (auth.environment === 'production') return 'https://api-gateway.transak.com'
  return 'https://api-gateway-stg.transak.com'
}

function authFrom(contextAuth: unknown): TransakAuth {
  return customAuthProps<TransakAuth>(contextAuth, 'Transak authentication')
}

function requireAccessToken(auth: TransakAuth): string {
  if (auth.partnerAccessToken?.trim()) return auth.partnerAccessToken.trim()
  throw new Error('Transak Partner Access Token is required for this action. Use Refresh Access Token, then save the returned access token on the connection.')
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function base64UrlToJson(value: string): JsonObject {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/')
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=')
  const binary = atob(padded)
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0))
  return JSON.parse(new TextDecoder().decode(bytes)) as JsonObject
}

function secureEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

async function verifyHs256Jwt(token: string, secret: string): Promise<{ verified: boolean; payload: JsonObject }> {
  const [encodedHeader, encodedPayload, signature] = token.split('.')
  if (!encodedHeader || !encodedPayload || !signature) throw new Error('Transak webhook data is not a compact JWT.')
  const header = base64UrlToJson(encodedHeader)
  if (header.alg !== 'HS256') throw new Error(`Unsupported Transak webhook JWT algorithm: ${String(header.alg ?? 'unknown')}`)
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const expected = await crypto.subtle.sign('HMAC', key, encoder.encode(`${encodedHeader}.${encodedPayload}`))
  return { verified: secureEqual(bytesToBase64Url(new Uint8Array(expected)), signature), payload: base64UrlToJson(encodedPayload) }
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

async function transakRequest(
  base: string,
  path: string,
  method = 'GET',
  body?: JsonObject,
  query?: JsonObject,
  headersInput?: Record<string, string>,
): Promise<unknown> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...(headersInput ?? {}),
  }
  let bodyString: string | undefined
  if (body && method !== 'GET') {
    bodyString = JSON.stringify(body)
    headers['Content-Type'] = 'application/json'
  }
  const response = await fetch(`${base}${path}${queryString(query)}`, {
    method,
    headers,
    ...(bodyString ? { body: bodyString } : {}),
  })
  const payload = await readResponse(response)
  if (!response.ok) {
    throw new Error(`Transak API error (${response.status}): ${JSON.stringify(payload)}`)
  }
  return payload
}

const refreshAccessTokenAction = createAction({
  name: 'refresh_access_token',
  displayName: 'Refresh Access Token',
  description: 'Create a Transak partner access token using the partner API key and API secret.',
  requireAuth: true,
  props: {},
  async run(context) {
    const auth = authFrom(context.auth)
    if (!auth.apiSecret?.trim()) throw new Error('Transak API Secret is required to refresh a partner access token.')
    return transakRequest(apiBaseUrl(auth), '/partners/api/v2/refresh-token', 'POST', { apiKey: auth.partnerApiKey }, undefined, {
      'api-secret': auth.apiSecret.trim(),
    })
  },
})

const getPriceAction = createAction({
  name: 'get_price',
  displayName: 'Get Price',
  description: 'Get a Transak public on-ramp or off-ramp quote for fiat, crypto, network, and payment method.',
  requireAuth: true,
  props: {
    fiatCurrency: Property.ShortText({ displayName: 'Fiat Currency', required: true, defaultValue: 'USD' }),
    cryptoCurrency: Property.ShortText({ displayName: 'Crypto Currency', required: true, defaultValue: 'ETH' }),
    network: Property.ShortText({ displayName: 'Network', required: true, defaultValue: 'ethereum' }),
    isBuyOrSell: Property.StaticDropdown({
      displayName: 'Buy Or Sell',
      required: true,
      defaultValue: 'BUY',
      options: {
        options: [
          { label: 'Buy', value: 'BUY' },
          { label: 'Sell', value: 'SELL' },
        ],
      },
    }),
    fiatAmount: Property.ShortText({ displayName: 'Fiat Amount', required: false }),
    cryptoAmount: Property.ShortText({ displayName: 'Crypto Amount', required: false }),
    paymentMethod: Property.ShortText({ displayName: 'Payment Method', required: false }),
    quoteCountryCode: Property.ShortText({ displayName: 'Quote Country Code', required: false }),
  },
  async run(context) {
    const auth = authFrom(context.auth)
    return transakRequest(apiBaseUrl(auth), '/api/v1/pricing/public/quotes', 'GET', undefined, cleanObject({
      partnerApiKey: auth.partnerApiKey,
      ...(context.propsValue as unknown as JsonObject),
    }))
  },
})

const listCountriesAction = createAction({
  name: 'list_countries',
  displayName: 'List Countries',
  description: 'List countries supported by Transak public on-ramp and off-ramp coverage.',
  requireAuth: true,
  props: {},
  async run(context) {
    const auth = authFrom(context.auth)
    return transakRequest(apiBaseUrl(auth), '/api/v2/countries')
  },
})

const listCryptoCurrenciesAction = createAction({
  name: 'list_crypto_currencies',
  displayName: 'List Crypto Currencies',
  description: 'List Transak crypto currencies and networks available for public coverage.',
  requireAuth: true,
  props: {
    countryCode: Property.ShortText({ displayName: 'Country Code', required: false }),
    fiatCurrency: Property.ShortText({ displayName: 'Fiat Currency', required: false }),
    isBuyOrSell: Property.StaticDropdown({
      displayName: 'Buy Or Sell',
      required: false,
      options: {
        options: [
          { label: 'Buy', value: 'BUY' },
          { label: 'Sell', value: 'SELL' },
        ],
      },
    }),
  },
  async run(context) {
    const auth = authFrom(context.auth)
    return transakRequest(apiBaseUrl(auth), '/cryptocoverage/api/v1/public/crypto-currencies', 'GET', undefined, cleanObject(context.propsValue as unknown as JsonObject))
  },
})

const listFiatCurrenciesAction = createAction({
  name: 'list_fiat_currencies',
  displayName: 'List Fiat Currencies',
  description: 'List fiat currencies and payment options supported by Transak.',
  requireAuth: true,
  props: {},
  async run(context) {
    const auth = authFrom(context.auth)
    return transakRequest(apiBaseUrl(auth), '/fiat/public/v1/currencies/fiat-currencies')
  },
})

const verifyWalletAddressAction = createAction({
  name: 'verify_wallet_address',
  displayName: 'Verify Wallet Address',
  description: 'Validate a wallet address for a Transak crypto currency and network.',
  requireAuth: true,
  props: {
    cryptoCurrency: Property.ShortText({ displayName: 'Crypto Currency', required: true }),
    network: Property.ShortText({ displayName: 'Network', required: true }),
    walletAddress: Property.ShortText({ displayName: 'Wallet Address', required: true }),
  },
  async run(context) {
    const auth = authFrom(context.auth)
    return transakRequest(apiBaseUrl(auth), '/cryptocoverage/api/v1/public/verify-wallet-address', 'GET', undefined, cleanObject(context.propsValue as unknown as JsonObject))
  },
})

const listOrdersAction = createAction({
  name: 'list_orders',
  displayName: 'List Orders',
  description: 'List Transak partner orders using status, wallet, order, and pagination filters.',
  requireAuth: true,
  props: {
    status: Property.ShortText({ displayName: 'Status Filter', required: false }),
    sortOrder: Property.StaticDropdown({
      displayName: 'Sort Order',
      required: false,
      options: {
        options: [
          { label: 'Ascending', value: 'asc' },
          { label: 'Descending', value: 'desc' },
        ],
      },
    }),
    walletAddress: Property.ShortText({ displayName: 'Wallet Address', required: false }),
    partnerOrderId: Property.ShortText({ displayName: 'Partner Order ID', required: false }),
    page: Property.Number({ displayName: 'Page', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false }),
  },
  async run(context) {
    const auth = authFrom(context.auth)
    const props = context.propsValue as unknown as { status?: string; sortOrder?: string; walletAddress?: string; partnerOrderId?: string; page?: number; limit?: number }
    return transakRequest(apiBaseUrl(auth), '/partners/api/v2/orders', 'GET', undefined, cleanObject({
      'filter[status]': props.status,
      'filter[sortOrder]': props.sortOrder,
      'filter[walletAddress]': props.walletAddress,
      'filter[partnerOrderId]': props.partnerOrderId,
      page: props.page,
      limit: props.limit,
    }), { 'access-token': requireAccessToken(auth) })
  },
})

const getOrderAction = createAction({
  name: 'get_order',
  displayName: 'Get Order',
  description: 'Retrieve a Transak partner order by order ID.',
  requireAuth: true,
  props: {
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
  },
  async run(context) {
    const auth = authFrom(context.auth)
    const props = context.propsValue as unknown as { orderId: string }
    return transakRequest(apiBaseUrl(auth), `/partners/api/v2/order/${encodeURIComponent(props.orderId)}`, 'GET', undefined, undefined, {
      'access-token': requireAccessToken(auth),
    })
  },
})

const createWidgetUrlAction = createAction({
  name: 'create_widget_url',
  displayName: 'Create Widget URL',
  description: 'Create a short-lived single-use authenticated Transak widget URL for backend whitelabel sessions.',
  requireAuth: true,
  props: {
    referrerDomain: Property.ShortText({ displayName: 'Referrer Domain', required: true }),
    widgetParams: Property.Json({ displayName: 'Widget Params', description: 'Additional widgetParams merged with apiKey and referrerDomain.', required: false }),
  },
  async run(context) {
    const auth = authFrom(context.auth)
    const props = context.propsValue as unknown as { referrerDomain: string; widgetParams?: unknown }
    return transakRequest(gatewayBaseUrl(auth), '/api/v2/auth/session', 'POST', {
      widgetParams: cleanObject({
        ...(jsonObject(props.widgetParams, 'Widget Params') ?? {}),
        apiKey: auth.partnerApiKey,
        referrerDomain: props.referrerDomain,
      }),
    }, undefined, {
      'access-token': requireAccessToken(auth),
    })
  },
})

function transakWebhookTrigger(name: string, displayName: string, description: string, expectedEvent?: string) {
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
      eventID: 'ORDER_COMPLETED',
      data: 'signed.jwt.payload',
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
      const body = (context.payload.body ?? {}) as JsonObject
      const eventType = String(body.eventID ?? body.eventType ?? body.type ?? '')
      if (expectedEvent && eventType && !eventType.toLowerCase().includes(expectedEvent.toLowerCase())) return []
      if (props.eventType?.trim() && eventType !== props.eventType.trim()) return []

      let signatureVerified: boolean | undefined
      let signedData: JsonObject | undefined
      if (typeof body.data === 'string' && auth.partnerAccessToken?.trim()) {
        const verified = await verifyHs256Jwt(body.data, auth.partnerAccessToken.trim())
        signatureVerified = verified.verified
        if (!signatureVerified) throw new Error('Invalid Transak webhook JWT signature.')
        signedData = verified.payload
      }
      return [{ ...body, eventType, signatureVerified, signedData }]
    },
  })
}

const webhookEventTrigger = transakWebhookTrigger(
  'webhook_event',
  'Webhook Event',
  'Receive Transak order or KYC webhooks and verify the signed data JWT when a partner access token is configured.',
)

const orderWebhookEventTrigger = transakWebhookTrigger(
  'order_webhook_event',
  'Order Webhook Event',
  'Receive Transak order lifecycle webhook callbacks.',
  'ORDER',
)

const kycWebhookEventTrigger = transakWebhookTrigger(
  'kyc_webhook_event',
  'KYC Webhook Event',
  'Receive Transak KYC lifecycle webhook callbacks.',
  'KYC',
)

export const transak = createPiece({
  displayName: 'Transak',
  description: 'Transak on-ramp and off-ramp quotes, supported currencies, wallet validation, partner orders, widget sessions, and webhooks.',
  logoUrl: 'https://weavz.io/integrations/transak.svg',
  authors: [],
  categories: [PieceCategory.PAYMENT_PROCESSING, PieceCategory.COMMERCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Transak partner API key, optional API secret for token refresh, and optional partner access token for partner endpoints and webhook JWT verification.',
    required: true,
    props: {
      partnerApiKey: PieceAuth.SecretText({ displayName: 'Partner API Key', required: true }),
      apiSecret: PieceAuth.SecretText({ displayName: 'API Secret', required: false }),
      partnerAccessToken: PieceAuth.SecretText({ displayName: 'Partner Access Token', required: false }),
      environment: Property.StaticDropdown({
        displayName: 'Environment',
        required: true,
        defaultValue: 'staging',
        options: {
          options: [
            { label: 'Staging', value: 'staging' },
            { label: 'Production', value: 'production' },
            { label: 'Custom Base URLs', value: 'custom' },
          ],
        },
      }),
      apiBaseUrl: Property.ShortText({ displayName: 'Custom API Base URL', description: 'Only used when Environment is Custom Base URLs.', required: false }),
      gatewayBaseUrl: Property.ShortText({ displayName: 'Custom Gateway Base URL', description: 'Only used when Environment is Custom Base URLs.', required: false }),
    },
  }),
  actions: [
    refreshAccessTokenAction,
    getPriceAction,
    listCountriesAction,
    listCryptoCurrenciesAction,
    listFiatCurrenciesAction,
    verifyWalletAddressAction,
    listOrdersAction,
    getOrderAction,
    createWidgetUrlAction,
  ],
  triggers: [webhookEventTrigger, orderWebhookEventTrigger, kycWebhookEventTrigger],
})
