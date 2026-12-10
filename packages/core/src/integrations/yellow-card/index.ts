import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type JsonObject = Record<string, unknown>

type YellowCardAuth = {
  apiKey: string
  secretKey: string
  environment?: 'sandbox' | 'production' | 'custom'
  businessBaseUrl?: string
  custodyBaseUrl?: string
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

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return btoa(binary)
}

async function sha256Base64(payload: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(payload))
  return bytesToBase64(new Uint8Array(digest))
}

async function hmacSha256Base64(secret: string, payload: string): Promise<string> {
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(payload))
  return bytesToBase64(new Uint8Array(signature))
}

function authFrom(contextAuth: unknown): YellowCardAuth {
  return customAuthProps<YellowCardAuth>(contextAuth, 'Yellow Card authentication')
}

function businessBaseUrl(auth: YellowCardAuth): string {
  if (auth.environment === 'custom' && auth.businessBaseUrl?.trim()) return normalizePublicHttpsServiceUrl(auth.businessBaseUrl, 'Yellow Card custom business base URL')
  if (auth.environment === 'production') return 'https://api.yellowcard.io/business'
  return 'https://sandbox.api.yellowcard.io/business'
}

function custodyBaseUrl(auth: YellowCardAuth): string {
  if (auth.environment === 'custom' && auth.custodyBaseUrl?.trim()) return normalizePublicHttpsServiceUrl(auth.custodyBaseUrl, 'Yellow Card custom custody base URL')
  if (auth.environment === 'production') return 'https://api.yellowcard.io/custody'
  return 'https://sandbox.api.yellowcard.io/custody'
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

async function yellowCardRequest(auth: YellowCardAuth, base: string, path: string, method = 'GET', body?: JsonObject, query?: JsonObject): Promise<unknown> {
  const url = `${base}${path}${queryString(query)}`
  const bodyString = body && method !== 'GET' ? JSON.stringify(body) : undefined
  const timestamp = new Date().toISOString()
  const requestPath = new URL(url).pathname
  const bodyHash = bodyString && (method === 'POST' || method === 'PUT') ? await sha256Base64(bodyString) : ''
  const signature = await hmacSha256Base64(auth.secretKey, `${timestamp}${requestPath}${method.toUpperCase()}${bodyHash}`)
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-YC-Timestamp': timestamp,
    Authorization: `YcHmacV1 ${auth.apiKey}:${signature}`,
  }
  if (bodyString) headers['Content-Type'] = 'application/json'
  const response = await fetch(url, {
    method,
    headers,
    ...(bodyString ? { body: bodyString } : {}),
  })
  const payload = await readResponse(response)
  if (!response.ok) {
    throw new Error(`Yellow Card API error (${response.status}): ${JSON.stringify(payload)}`)
  }
  return payload
}

const getRatesAction = createAction({
  name: 'get_rates',
  displayName: 'Get Rates',
  description: 'Retrieve Yellow Card local-currency and stablecoin rate data.',
  requireAuth: true,
  props: {
    currency: Property.ShortText({ displayName: 'Currency', description: 'Local currency code such as NGN, KES, or ZAR.', required: false }),
  },
  async run(context) {
    return yellowCardRequest(authFrom(context.auth), businessBaseUrl(authFrom(context.auth)), '/rates', 'GET', undefined, cleanObject(context.propsValue as unknown as JsonObject))
  },
})

const getChannelsAction = createAction({
  name: 'get_channels',
  displayName: 'Get Channels',
  description: 'List Yellow Card payout and collection channels for a country.',
  requireAuth: true,
  props: {
    country: Property.ShortText({ displayName: 'Country', required: true }),
  },
  async run(context) {
    const auth = authFrom(context.auth)
    return yellowCardRequest(auth, businessBaseUrl(auth), '/channels', 'GET', undefined, cleanObject(context.propsValue as unknown as JsonObject))
  },
})

const getNetworksAction = createAction({
  name: 'get_networks',
  displayName: 'Get Networks',
  description: 'List Yellow Card mobile money and bank networks for a country.',
  requireAuth: true,
  props: {
    country: Property.ShortText({ displayName: 'Country', required: true }),
  },
  async run(context) {
    const auth = authFrom(context.auth)
    return yellowCardRequest(auth, businessBaseUrl(auth), '/networks', 'GET', undefined, cleanObject(context.propsValue as unknown as JsonObject))
  },
})

const createWidgetQuoteAction = createAction({
  name: 'create_widget_quote',
  displayName: 'Create Widget Quote',
  description: 'Create a Yellow Card buy or sell widget quote.',
  requireAuth: true,
  props: {
    transactionType: Property.StaticDropdown({
      displayName: 'Transaction Type',
      required: true,
      defaultValue: 'Buy',
      options: {
        options: [
          { label: 'Buy', value: 'Buy' },
          { label: 'Sell', value: 'Sell' },
        ],
      },
    }),
    currency: Property.ShortText({ displayName: 'Local Currency', required: true }),
    localAmount: Property.ShortText({ displayName: 'Local Amount', required: false }),
    cryptoAmount: Property.ShortText({ displayName: 'Crypto Amount', required: false }),
    coin: Property.ShortText({ displayName: 'Coin', required: true, defaultValue: 'USDT' }),
    network: Property.ShortText({ displayName: 'Network', required: true, defaultValue: 'TRON' }),
    channelId: Property.ShortText({ displayName: 'Channel ID', required: true }),
    additionalBody: Property.Json({ displayName: 'Additional Quote Fields', required: false }),
  },
  async run(context) {
    const auth = authFrom(context.auth)
    const props = context.propsValue as unknown as {
      transactionType: string
      currency: string
      localAmount?: string
      cryptoAmount?: string
      coin: string
      network: string
      channelId: string
      additionalBody?: unknown
    }
    if (!props.localAmount && !props.cryptoAmount) throw new Error('Provide Local Amount or Crypto Amount.')
    return yellowCardRequest(auth, businessBaseUrl(auth), '/widget/quote', 'POST', cleanObject({
      ...(jsonObject(props.additionalBody, 'Additional Quote Fields') ?? {}),
      transactionType: props.transactionType,
      currency: props.currency,
      localAmount: props.localAmount,
      cryptoAmount: props.cryptoAmount,
      coin: props.coin,
      network: props.network,
      channelId: props.channelId,
    }))
  },
})

const submitSendAction = createAction({
  name: 'submit_send',
  displayName: 'Submit Send',
  description: 'Submit a Yellow Card local payout/send request with idempotent sequence ID and recipient details.',
  requireAuth: true,
  props: {
    sequenceId: Property.ShortText({ displayName: 'Sequence ID', required: true }),
    reason: Property.ShortText({ displayName: 'Reason', required: true }),
    customerUID: Property.ShortText({ displayName: 'Customer UID', required: true }),
    customerType: Property.StaticDropdown({
      displayName: 'Customer Type',
      required: true,
      defaultValue: 'individual',
      options: {
        options: [
          { label: 'Individual', value: 'individual' },
          { label: 'Business', value: 'business' },
        ],
      },
    }),
    amount: Property.ShortText({ displayName: 'USD Amount', required: false }),
    localAmount: Property.ShortText({ displayName: 'Local Amount', required: false }),
    currency: Property.ShortText({ displayName: 'Local Currency', required: false }),
    country: Property.ShortText({ displayName: 'Country', required: false }),
    channelId: Property.ShortText({ displayName: 'Channel ID', required: false }),
    channelType: Property.ShortText({ displayName: 'Channel Type', required: false }),
    networkId: Property.ShortText({ displayName: 'Network ID', required: false }),
    forceAccept: Property.Checkbox({ displayName: 'Force Accept', required: false, defaultValue: false }),
    sender: Property.Json({ displayName: 'Sender', required: true }),
    destination: Property.Json({ displayName: 'Destination', required: true }),
    additionalBody: Property.Json({ displayName: 'Additional Send Fields', required: false }),
  },
  async run(context) {
    const auth = authFrom(context.auth)
    const props = context.propsValue as unknown as {
      sequenceId: string
      reason: string
      customerUID: string
      customerType: string
      amount?: string
      localAmount?: string
      currency?: string
      country?: string
      channelId?: string
      channelType?: string
      networkId?: string
      forceAccept?: boolean
      sender?: unknown
      destination?: unknown
      additionalBody?: unknown
    }
    if (!props.amount && !props.localAmount) throw new Error('Provide USD Amount or Local Amount.')
    return yellowCardRequest(auth, businessBaseUrl(auth), '/send', 'POST', cleanObject({
      ...(jsonObject(props.additionalBody, 'Additional Send Fields') ?? {}),
      sequenceId: props.sequenceId,
      reason: props.reason,
      customerUID: props.customerUID,
      customerType: props.customerType,
      amount: props.amount,
      localAmount: props.localAmount,
      currency: props.currency,
      country: props.country,
      channelId: props.channelId,
      channelType: props.channelType,
      networkId: props.networkId,
      forceAccept: props.forceAccept,
      sender: jsonObject(props.sender, 'Sender'),
      destination: jsonObject(props.destination, 'Destination'),
    }))
  },
})

const listSendsAction = createAction({
  name: 'list_sends',
  displayName: 'List Sends',
  description: 'List Yellow Card send transactions with date, pagination, and sorting filters.',
  requireAuth: true,
  props: {
    startDate: Property.ShortText({ displayName: 'Start Date', required: false }),
    endDate: Property.ShortText({ displayName: 'End Date', required: false }),
    startAt: Property.ShortText({ displayName: 'Start At', required: false }),
    perPage: Property.Number({ displayName: 'Per Page', required: false }),
    rangeBy: Property.ShortText({ displayName: 'Range By', required: false }),
    sortBy: Property.ShortText({ displayName: 'Sort By', required: false }),
    orderBy: Property.StaticDropdown({
      displayName: 'Order By',
      required: false,
      options: {
        options: [
          { label: 'Ascending', value: 'asc' },
          { label: 'Descending', value: 'desc' },
        ],
      },
    }),
  },
  async run(context) {
    const auth = authFrom(context.auth)
    return yellowCardRequest(auth, businessBaseUrl(auth), '/sends', 'GET', undefined, cleanObject(context.propsValue as unknown as JsonObject))
  },
})

const getSendAction = createAction({
  name: 'get_send',
  displayName: 'Get Send',
  description: 'Retrieve a Yellow Card send by ID.',
  requireAuth: true,
  props: {
    sendId: Property.ShortText({ displayName: 'Send ID', required: true }),
  },
  async run(context) {
    const auth = authFrom(context.auth)
    const props = context.propsValue as unknown as { sendId: string }
    return yellowCardRequest(auth, businessBaseUrl(auth), `/send/${encodeURIComponent(props.sendId)}`)
  },
})

const submitCryptoSendAction = createAction({
  name: 'submit_crypto_send',
  displayName: 'Submit Crypto Send',
  description: 'Submit a Yellow Card stablecoin crypto send to a wallet address with Travel Rule details.',
  requireAuth: true,
  props: {
    sequenceId: Property.ShortText({ displayName: 'Sequence ID', required: true }),
    amount: Property.ShortText({ displayName: 'Amount', required: true }),
    walletAddress: Property.ShortText({ displayName: 'Wallet Address', required: true }),
    cryptoCurrency: Property.ShortText({ displayName: 'Crypto Currency', required: true, defaultValue: 'USDT' }),
    cryptoNetwork: Property.ShortText({ displayName: 'Crypto Network', required: true, defaultValue: 'TRC20' }),
    travelRuleInfo: Property.Json({ displayName: 'Travel Rule Info', required: true }),
    additionalBody: Property.Json({ displayName: 'Additional Crypto Send Fields', required: false }),
  },
  async run(context) {
    const auth = authFrom(context.auth)
    const props = context.propsValue as unknown as {
      sequenceId: string
      amount: string
      walletAddress: string
      cryptoCurrency: string
      cryptoNetwork: string
      travelRuleInfo?: unknown
      additionalBody?: unknown
    }
    return yellowCardRequest(auth, businessBaseUrl(auth), '/send/crypto', 'POST', cleanObject({
      ...(jsonObject(props.additionalBody, 'Additional Crypto Send Fields') ?? {}),
      sequenceId: props.sequenceId,
      amount: props.amount,
      walletAddress: props.walletAddress,
      cryptoCurrency: props.cryptoCurrency,
      cryptoNetwork: props.cryptoNetwork,
      travelRuleInfo: jsonObject(props.travelRuleInfo, 'Travel Rule Info'),
    }))
  },
})

const listWalletsAction = createAction({
  name: 'list_wallets',
  displayName: 'List Wallets',
  description: 'List Yellow Card custody sub-wallets.',
  requireAuth: true,
  props: {},
  async run(context) {
    const auth = authFrom(context.auth)
    return yellowCardRequest(auth, custodyBaseUrl(auth), '/sub-wallets')
  },
})

const createWalletAction = createAction({
  name: 'create_wallet',
  displayName: 'Create Wallet',
  description: 'Create a Yellow Card custody sub-wallet and optionally create a virtual account.',
  requireAuth: true,
  props: {
    customerUID: Property.ShortText({ displayName: 'Customer UID', required: true }),
    createVirtualAccount: Property.Checkbox({ displayName: 'Create Virtual Account', required: false, defaultValue: false }),
    additionalBody: Property.Json({ displayName: 'Additional Wallet Fields', required: false }),
  },
  async run(context) {
    const auth = authFrom(context.auth)
    const props = context.propsValue as unknown as { customerUID: string; createVirtualAccount?: boolean; additionalBody?: unknown }
    return yellowCardRequest(auth, custodyBaseUrl(auth), '/sub-wallets', 'POST', cleanObject({
      ...(jsonObject(props.additionalBody, 'Additional Wallet Fields') ?? {}),
      customerUID: props.customerUID,
      createVirtualAccount: props.createVirtualAccount,
    }))
  },
})

const createRfqAction = createAction({
  name: 'create_rfq',
  displayName: 'Create RFQ',
  description: 'Create a Yellow Card custody request-for-quote for wallet conversion or settlement workflows.',
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'RFQ Body', required: true }),
  },
  async run(context) {
    const auth = authFrom(context.auth)
    const props = context.propsValue as unknown as { body: unknown }
    return yellowCardRequest(auth, custodyBaseUrl(auth), '/rfq', 'POST', jsonObject(props.body, 'RFQ Body'))
  },
})

const listRfqsAction = createAction({
  name: 'list_rfqs',
  displayName: 'List RFQs',
  description: 'List Yellow Card custody request-for-quote records.',
  requireAuth: true,
  props: {
    startDate: Property.ShortText({ displayName: 'Start Date', required: false }),
    endDate: Property.ShortText({ displayName: 'End Date', required: false }),
    startAt: Property.ShortText({ displayName: 'Start At', required: false }),
    perPage: Property.Number({ displayName: 'Per Page', required: false }),
  },
  async run(context) {
    const auth = authFrom(context.auth)
    return yellowCardRequest(auth, custodyBaseUrl(auth), '/rfq', 'GET', undefined, cleanObject(context.propsValue as unknown as JsonObject))
  },
})

const getRfqAction = createAction({
  name: 'get_rfq',
  displayName: 'Get RFQ',
  description: 'Retrieve a Yellow Card custody request-for-quote by ID.',
  requireAuth: true,
  props: {
    rfqId: Property.ShortText({ displayName: 'RFQ ID', required: true }),
  },
  async run(context) {
    const auth = authFrom(context.auth)
    const props = context.propsValue as unknown as { rfqId: string }
    return yellowCardRequest(auth, custodyBaseUrl(auth), `/rfq/${encodeURIComponent(props.rfqId)}`)
  },
})

const acceptRfqAction = createAction({
  name: 'accept_rfq',
  displayName: 'Accept RFQ',
  description: 'Accept a Yellow Card custody request-for-quote using the documented accept endpoint.',
  requireAuth: true,
  props: {
    rfqId: Property.ShortText({ displayName: 'RFQ ID', required: true }),
    body: Property.Json({ displayName: 'Accept Body', required: false }),
  },
  async run(context) {
    const auth = authFrom(context.auth)
    const props = context.propsValue as unknown as { rfqId: string; body?: unknown }
    return yellowCardRequest(auth, custodyBaseUrl(auth), `/rfq/${encodeURIComponent(props.rfqId)}accept`, 'POST', jsonObject(props.body, 'Accept Body') ?? {})
  },
})

function yellowCardWebhookTrigger(name: string, displayName: string, description: string, eventHint?: string) {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.WEBHOOK,
    requireAuth: false,
    props: {
      eventType: Property.ShortText({ displayName: 'Event Type Filter', required: false }),
    },
    sampleData: {
      event: 'send.updated',
      data: { id: 'send-id', status: 'completed' },
    },
    async onEnable(context) {
      await context.store.put('webhookUrl', context.webhookUrl)
    },
    async onDisable(context) {
      await context.store.delete('webhookUrl')
    },
    async run(context) {
      const props = context.propsValue as { eventType?: string }
      const body = (context.payload.body ?? {}) as JsonObject
      const eventType = String(body.event ?? body.eventType ?? body.type ?? body.status ?? '')
      if (eventHint && eventType && !eventType.toLowerCase().includes(eventHint.toLowerCase())) return []
      if (props.eventType?.trim() && eventType !== props.eventType.trim()) return []
      return [{ ...body, eventType }]
    },
  })
}

const webhookEventTrigger = yellowCardWebhookTrigger(
  'webhook_event',
  'Webhook Event',
  'Receive Yellow Card webhook callbacks for transaction and virtual-account lifecycle events.',
)

const sendEventTrigger = yellowCardWebhookTrigger(
  'send_event',
  'Send Event',
  'Receive Yellow Card send lifecycle webhook callbacks.',
  'send',
)

const virtualAccountEventTrigger = yellowCardWebhookTrigger(
  'virtual_account_event',
  'Virtual Account Event',
  'Receive Yellow Card virtual-account webhook callbacks.',
  'virtual',
)

export const yellowCard = createPiece({
  displayName: 'Yellow Card',
  description: 'Yellow Card regional fiat, mobile money, stablecoin sends, custody wallets, RFQs, and webhook events.',
  logoUrl: 'https://weavz.io/integrations/yellow-card.svg',
  authors: [],
  categories: [PieceCategory.PAYMENT_PROCESSING, PieceCategory.COMMERCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Yellow Card API key and secret key using YcHmacV1 request signing.',
    required: true,
    props: {
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
      secretKey: PieceAuth.SecretText({ displayName: 'Secret Key', required: true }),
      environment: Property.StaticDropdown({
        displayName: 'Environment',
        required: true,
        defaultValue: 'sandbox',
        options: {
          options: [
            { label: 'Sandbox', value: 'sandbox' },
            { label: 'Production', value: 'production' },
            { label: 'Custom Base URLs', value: 'custom' },
          ],
        },
      }),
      businessBaseUrl: Property.ShortText({ displayName: 'Custom Business Base URL', description: 'Only used when Environment is Custom Base URLs.', required: false }),
      custodyBaseUrl: Property.ShortText({ displayName: 'Custom Custody Base URL', description: 'Only used when Environment is Custom Base URLs.', required: false }),
    },
  }),
  actions: [
    getRatesAction,
    getChannelsAction,
    getNetworksAction,
    createWidgetQuoteAction,
    submitSendAction,
    listSendsAction,
    getSendAction,
    submitCryptoSendAction,
    listWalletsAction,
    createWalletAction,
    createRfqAction,
    listRfqsAction,
    getRfqAction,
    acceptRfqAction,
  ],
  triggers: [webhookEventTrigger, sendEventTrigger, virtualAccountEventTrigger],
})
