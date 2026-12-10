import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type KrakenAuth = {
  apiKey: string
  apiSecret: string
}

const BASE_URL = 'https://api.kraken.com'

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
    if (!hasValue(value)) continue
    params.set(key, String(value))
  }
  const query = params.toString()
  return query ? `?${query}` : ''
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value.replace(/\s+/g, ''))
  return Uint8Array.from(binary, (char) => char.charCodeAt(0))
}

function concatBytes(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length)
  out.set(a)
  out.set(b, a.length)
  return out
}

async function sha256Bytes(value: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))
}

async function hmacSha512Base64(secretBase64: string, payload: Uint8Array): Promise<string> {
  const key = await crypto.subtle.importKey('raw', base64ToBytes(secretBase64) as BufferSource, { name: 'HMAC', hash: 'SHA-512' }, false, ['sign'])
  const signature = await crypto.subtle.sign('HMAC', key, payload as BufferSource)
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

function authFrom(authInput: unknown): KrakenAuth {
  return customAuthProps<KrakenAuth>(authInput, 'Kraken authentication')
}

async function krakenPublic(path: string, query?: JsonObject): Promise<unknown> {
  const response = await fetch(`${BASE_URL}/0/public/${path}${queryString(query)}`, {
    headers: { Accept: 'application/json' },
  })
  const payload = await readResponse(response)
  if (!response.ok) {
    throw new Error(`Kraken API error (${response.status}): ${JSON.stringify(payload)}`)
  }
  return payload
}

async function krakenPrivate(authInput: unknown, methodName: string, values: JsonObject = {}): Promise<unknown> {
  const auth = authFrom(authInput)
  const uriPath = `/0/private/${methodName}`
  const nonce = String(Date.now() * 1000)
  const form = new URLSearchParams()
  const body = cleanObject({ nonce, ...values })
  for (const [key, value] of Object.entries(body)) form.set(key, String(value))
  const bodyString = form.toString()
  const pathBytes = new TextEncoder().encode(uriPath)
  const digest = await sha256Bytes(`${nonce}${bodyString}`)
  const signature = await hmacSha512Base64(auth.apiSecret, concatBytes(pathBytes, digest))
  const response = await fetch(`${BASE_URL}${uriPath}`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded',
      'API-Key': auth.apiKey,
      'API-Sign': signature,
    },
    body: bodyString,
  })
  const payload = await readResponse(response)
  if (!response.ok) {
    throw new Error(`Kraken API error (${response.status}): ${JSON.stringify(payload)}`)
  }
  return payload
}

const getSystemStatusAction = createAction({
  name: 'get_system_status',
  displayName: 'Get System Status',
  description: 'Retrieve Kraken spot exchange system status.',
  requireAuth: false,
  props: {},
  async run() {
    return krakenPublic('SystemStatus')
  },
})

const listAssetPairsAction = createAction({
  name: 'list_asset_pairs',
  displayName: 'List Asset Pairs',
  description: 'List Kraken tradable asset pairs and exchange metadata.',
  requireAuth: false,
  props: {
    pair: Property.ShortText({ displayName: 'Pairs', description: 'Optional comma-separated pair names.', required: false }),
    info: Property.ShortText({ displayName: 'Info', required: false, defaultValue: 'info' }),
  },
  async run(context) {
    const props = context.propsValue as { pair?: string; info?: string }
    return krakenPublic('AssetPairs', { pair: props.pair, info: props.info })
  },
})

const getTickerAction = createAction({
  name: 'get_ticker',
  displayName: 'Get Ticker',
  description: 'Retrieve Kraken ticker information for one or more asset pairs.',
  requireAuth: false,
  props: {
    pair: Property.ShortText({ displayName: 'Pairs', description: 'Comma-separated pair names such as XBTUSD,ETHUSD.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { pair: string }
    return krakenPublic('Ticker', { pair: props.pair })
  },
})

const getOrderBookAction = createAction({
  name: 'get_order_book',
  displayName: 'Get Order Book',
  description: 'Retrieve Kraken order book depth for an asset pair.',
  requireAuth: false,
  props: {
    pair: Property.ShortText({ displayName: 'Pair', required: true, defaultValue: 'XBTUSD' }),
    count: Property.Number({ displayName: 'Count', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const props = context.propsValue as { pair: string; count?: number }
    return krakenPublic('Depth', { pair: props.pair, count: props.count })
  },
})

const getBalanceAction = createAction({
  name: 'get_balance',
  displayName: 'Get Balance',
  description: 'Retrieve Kraken account balances.',
  requireAuth: true,
  props: {},
  async run(context) {
    return krakenPrivate(context.auth, 'Balance')
  },
})

const listOpenOrdersAction = createAction({
  name: 'list_open_orders',
  displayName: 'List Open Orders',
  description: 'List Kraken open orders with optional trade details.',
  requireAuth: true,
  props: {
    includeTrades: Property.Checkbox({ displayName: 'Include Trades', required: false, defaultValue: false }),
    userRef: Property.ShortText({ displayName: 'User Reference', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { includeTrades?: boolean; userRef?: string }
    return krakenPrivate(context.auth, 'OpenOrders', {
      trades: props.includeTrades,
      userref: props.userRef,
    })
  },
})

const listClosedOrdersAction = createAction({
  name: 'list_closed_orders',
  displayName: 'List Closed Orders',
  description: 'List Kraken closed orders with status, time, and pagination filters.',
  requireAuth: true,
  props: {
    includeTrades: Property.Checkbox({ displayName: 'Include Trades', required: false, defaultValue: false }),
    start: Property.ShortText({ displayName: 'Start Timestamp', required: false }),
    end: Property.ShortText({ displayName: 'End Timestamp', required: false }),
    ofs: Property.Number({ displayName: 'Offset', required: false }),
    closeTime: Property.ShortText({ displayName: 'Close Time Field', required: false, defaultValue: 'both' }),
  },
  async run(context) {
    const props = context.propsValue as { includeTrades?: boolean; start?: string; end?: string; ofs?: number; closeTime?: string }
    return krakenPrivate(context.auth, 'ClosedOrders', {
      trades: props.includeTrades,
      start: props.start,
      end: props.end,
      ofs: props.ofs,
      closetime: props.closeTime,
    })
  },
})

const addOrderAction = createAction({
  name: 'add_order',
  displayName: 'Add Order',
  description: 'Place a Kraken spot order.',
  requireAuth: true,
  props: {
    pair: Property.ShortText({ displayName: 'Pair', required: true, defaultValue: 'XBTUSD' }),
    type: Property.StaticDropdown({
      displayName: 'Side',
      required: true,
      options: { options: [{ label: 'Buy', value: 'buy' }, { label: 'Sell', value: 'sell' }] },
    }),
    ordertype: Property.ShortText({ displayName: 'Order Type', required: true, defaultValue: 'limit' }),
    volume: Property.ShortText({ displayName: 'Volume', required: true }),
    price: Property.ShortText({ displayName: 'Price', required: false }),
    price2: Property.ShortText({ displayName: 'Secondary Price', required: false }),
    userref: Property.ShortText({ displayName: 'User Reference', required: false }),
    validateOnly: Property.Checkbox({ displayName: 'Validate Only', required: false, defaultValue: false }),
    additionalFields: Property.Json({ displayName: 'Additional Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as {
      pair: string
      type: string
      ordertype: string
      volume: string
      price?: string
      price2?: string
      userref?: string
      validateOnly?: boolean
      additionalFields?: JsonObject
    }
    const additional = props.additionalFields && typeof props.additionalFields === 'object' && !Array.isArray(props.additionalFields)
      ? props.additionalFields
      : {}
    return krakenPrivate(context.auth, 'AddOrder', cleanObject({
      ...additional,
      pair: props.pair,
      type: props.type,
      ordertype: props.ordertype,
      volume: props.volume,
      price: props.price,
      price2: props.price2,
      userref: props.userref,
      validate: props.validateOnly,
    }))
  },
})

const cancelOrderAction = createAction({
  name: 'cancel_order',
  displayName: 'Cancel Order',
  description: 'Cancel a Kraken open order by transaction ID or user reference.',
  requireAuth: true,
  props: {
    transactionId: Property.ShortText({ displayName: 'Transaction ID Or User Reference', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { transactionId: string }
    return krakenPrivate(context.auth, 'CancelOrder', { txid: props.transactionId })
  },
})

const withdrawFundsAction = createAction({
  name: 'withdraw_funds',
  displayName: 'Withdraw Funds',
  description: 'Request a Kraken withdrawal to a preconfigured withdrawal key.',
  requireAuth: true,
  props: {
    asset: Property.ShortText({ displayName: 'Asset', required: true }),
    key: Property.ShortText({ displayName: 'Withdrawal Key', description: 'Kraken withdrawal address key configured in the account.', required: true }),
    amount: Property.ShortText({ displayName: 'Amount', required: true }),
    maxFee: Property.ShortText({ displayName: 'Max Fee', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { asset: string; key: string; amount: string; maxFee?: string }
    return krakenPrivate(context.auth, 'Withdraw', {
      asset: props.asset,
      key: props.key,
      amount: props.amount,
      max_fee: props.maxFee,
    })
  },
})

const getWithdrawStatusAction = createAction({
  name: 'get_withdraw_status',
  displayName: 'Get Withdraw Status',
  description: 'List Kraken withdrawal status records.',
  requireAuth: true,
  props: {
    asset: Property.ShortText({ displayName: 'Asset', required: false }),
    method: Property.ShortText({ displayName: 'Method', required: false }),
    start: Property.ShortText({ displayName: 'Start Timestamp', required: false }),
    end: Property.ShortText({ displayName: 'End Timestamp', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { asset?: string; method?: string; start?: string; end?: string }
    return krakenPrivate(context.auth, 'WithdrawStatus', {
      asset: props.asset,
      method: props.method,
      start: props.start,
      end: props.end,
    })
  },
})

const cancelWithdrawalAction = createAction({
  name: 'cancel_withdrawal',
  displayName: 'Cancel Withdrawal',
  description: 'Cancel a recently requested Kraken withdrawal when the provider lifecycle still permits cancellation.',
  requireAuth: true,
  props: {
    asset: Property.ShortText({ displayName: 'Asset', required: true }),
    refid: Property.ShortText({ displayName: 'Withdrawal Reference ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { asset: string; refid: string }
    return krakenPrivate(context.auth, 'WithdrawCancel', {
      asset: props.asset,
      refid: props.refid,
    })
  },
})

export const kraken = createPiece({
  displayName: 'Kraken',
  description: 'Kraken exchange market data, balances, order placement and cancellation, withdrawals, and withdrawal cancellation.',
  logoUrl: 'https://weavz.io/integrations/kraken.svg',
  categories: [PieceCategory.PAYMENT_PROCESSING],
  auth: PieceAuth.CustomAuth({
    required: true,
    description: 'Kraken REST API key and base64 API secret for signed private endpoints.',
    props: {
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
      apiSecret: PieceAuth.SecretText({ displayName: 'API Secret', required: true }),
    },
  }),
  minimumSupportedRelease: '0.36.1',
  authors: ['weavz'],
  actions: [
    getSystemStatusAction,
    listAssetPairsAction,
    getTickerAction,
    getOrderBookAction,
    getBalanceAction,
    listOpenOrdersAction,
    listClosedOrdersAction,
    addOrderAction,
    cancelOrderAction,
    withdrawFundsAction,
    getWithdrawStatusAction,
    cancelWithdrawalAction,
  ],
  triggers: [],
})
