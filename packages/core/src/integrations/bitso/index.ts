import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type BitsoAuth = {
  apiKey: string
  apiSecret: string
  environment?: 'production' | 'stage'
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
    if (!hasValue(value)) continue
    params.set(key, String(value))
  }
  const query = params.toString()
  return query ? `?${query}` : ''
}

async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(message))
  return Array.from(new Uint8Array(signature), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

function authFrom(authInput: unknown): BitsoAuth {
  return customAuthProps<BitsoAuth>(authInput, 'Bitso authentication')
}

function baseUrl(auth: BitsoAuth): string {
  return auth.environment === 'stage' ? 'https://stage.bitso.com' : 'https://bitso.com'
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

async function bitsoRequest(authInput: unknown, path: string, method = 'GET', body?: JsonObject, query?: JsonObject, authenticated = true): Promise<unknown> {
  const auth = authFrom(authInput)
  const requestPath = `/api/v3${path}${queryString(query)}`
  const headers: Record<string, string> = { Accept: 'application/json' }
  let bodyString = ''
  if (body && method !== 'GET') {
    bodyString = JSON.stringify(body)
    headers['Content-Type'] = 'application/json'
  }
  if (authenticated) {
    const nonce = String(Date.now() * 1000)
    const signature = await hmacSha256Hex(auth.apiSecret, `${nonce}${method.toUpperCase()}${requestPath}${bodyString}`)
    headers.Authorization = `Bitso ${auth.apiKey}:${nonce}:${signature}`
  }
  const response = await fetch(`${baseUrl(auth)}${requestPath}`, {
    method,
    headers,
    ...(bodyString ? { body: bodyString } : {}),
  })
  const payload = await readResponse(response)
  if (!response.ok) {
    throw new Error(`Bitso API error (${response.status}): ${JSON.stringify(payload)}`)
  }
  return payload
}

const listAvailableBooksAction = createAction({
  name: 'list_available_books',
  displayName: 'List Available Books',
  description: 'List Bitso trading books and minimum trade amounts.',
  requireAuth: true,
  props: {},
  async run(context) {
    return bitsoRequest(context.auth, '/available_books', 'GET', undefined, undefined, false)
  },
})

const getTickerAction = createAction({
  name: 'get_ticker',
  displayName: 'Get Ticker',
  description: 'Retrieve the Bitso ticker for a trading book.',
  requireAuth: true,
  props: {
    book: Property.ShortText({ displayName: 'Book', required: true, defaultValue: 'btc_mxn' }),
  },
  async run(context) {
    const props = context.propsValue as { book: string }
    return bitsoRequest(context.auth, '/ticker', 'GET', undefined, { book: props.book }, false)
  },
})

const getOrderBookAction = createAction({
  name: 'get_order_book',
  displayName: 'Get Order Book',
  description: 'Retrieve Bitso order book bids and asks for a trading book.',
  requireAuth: true,
  props: {
    book: Property.ShortText({ displayName: 'Book', required: true, defaultValue: 'btc_mxn' }),
    aggregate: Property.Checkbox({ displayName: 'Aggregate', required: false, defaultValue: true }),
  },
  async run(context) {
    const props = context.propsValue as { book: string; aggregate?: boolean }
    return bitsoRequest(context.auth, '/order_book', 'GET', undefined, { book: props.book, aggregate: props.aggregate }, false)
  },
})

const listTradesAction = createAction({
  name: 'list_trades',
  displayName: 'List Trades',
  description: 'List recent Bitso trades for a trading book.',
  requireAuth: true,
  props: {
    book: Property.ShortText({ displayName: 'Book', required: true, defaultValue: 'btc_mxn' }),
    marker: Property.ShortText({ displayName: 'Marker', required: false }),
    sort: Property.StaticDropdown({
      displayName: 'Sort',
      required: false,
      options: { options: [{ label: 'Descending', value: 'desc' }, { label: 'Ascending', value: 'asc' }] },
    }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const props = context.propsValue as { book: string; marker?: string; sort?: string; limit?: number }
    return bitsoRequest(context.auth, '/trades', 'GET', undefined, {
      book: props.book,
      marker: props.marker,
      sort: props.sort,
      limit: props.limit,
    }, false)
  },
})

const getBalanceAction = createAction({
  name: 'get_balance',
  displayName: 'Get Balance',
  description: 'Retrieve Bitso account balances across supported currencies.',
  requireAuth: true,
  props: {},
  async run(context) {
    return bitsoRequest(context.auth, '/balance')
  },
})

const listFeesAction = createAction({
  name: 'list_fees',
  displayName: 'List Fees',
  description: 'Retrieve Bitso trading, withdrawal, and deposit fee information.',
  requireAuth: true,
  props: {},
  async run(context) {
    return bitsoRequest(context.auth, '/fees')
  },
})

const listOpenOrdersAction = createAction({
  name: 'list_open_orders',
  displayName: 'List Open Orders',
  description: 'List Bitso open orders, optionally filtered by book or currency.',
  requireAuth: true,
  props: {
    book: Property.ShortText({ displayName: 'Book', required: false }),
    currency: Property.ShortText({ displayName: 'Currency', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { book?: string; currency?: string }
    return bitsoRequest(context.auth, '/open_orders', 'GET', undefined, cleanObject({
      book: props.book,
      currency: props.currency,
    }))
  },
})

const lookupOrdersAction = createAction({
  name: 'lookup_orders',
  displayName: 'Look Up Orders',
  description: 'Retrieve open or partially filled Bitso orders by order IDs or origin IDs.',
  requireAuth: true,
  props: {
    orderId: Property.ShortText({ displayName: 'Order ID', required: false }),
    orderIds: Property.ShortText({ displayName: 'Order IDs', description: 'Comma-separated order IDs.', required: false }),
    originIds: Property.ShortText({ displayName: 'Origin IDs', description: 'Comma-separated client order IDs.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { orderId?: string; orderIds?: string; originIds?: string }
    if (props.orderId) return bitsoRequest(context.auth, `/orders/${encodeURIComponent(props.orderId)}`)
    if (!props.orderIds && !props.originIds) throw new Error('Provide orderId, orderIds, or originIds.')
    return bitsoRequest(context.auth, '/orders', 'GET', undefined, {
      oids: props.orderIds,
      origin_ids: props.originIds,
    })
  },
})

const placeOrderAction = createAction({
  name: 'place_order',
  displayName: 'Place Order',
  description: 'Place a Bitso buy or sell market or limit order.',
  requireAuth: true,
  props: {
    book: Property.ShortText({ displayName: 'Book', required: true, defaultValue: 'btc_mxn' }),
    side: Property.StaticDropdown({
      displayName: 'Side',
      required: true,
      options: { options: [{ label: 'Buy', value: 'buy' }, { label: 'Sell', value: 'sell' }] },
    }),
    type: Property.StaticDropdown({
      displayName: 'Type',
      required: true,
      options: { options: [{ label: 'Limit', value: 'limit' }, { label: 'Market', value: 'market' }] },
    }),
    major: Property.ShortText({ displayName: 'Major Amount', required: false }),
    minor: Property.ShortText({ displayName: 'Minor Amount', required: false }),
    price: Property.ShortText({ displayName: 'Price', required: false }),
    originId: Property.ShortText({ displayName: 'Origin ID', required: false }),
    timeInForce: Property.ShortText({ displayName: 'Time In Force', required: false }),
  },
  async run(context) {
    const props = context.propsValue as {
      book: string
      side: string
      type: string
      major?: string
      minor?: string
      price?: string
      originId?: string
      timeInForce?: string
    }
    return bitsoRequest(context.auth, '/orders', 'POST', cleanObject({
      book: props.book,
      side: props.side,
      type: props.type,
      major: props.major,
      minor: props.minor,
      price: props.price,
      origin_id: props.originId,
      time_in_force: props.timeInForce,
    }))
  },
})

const cancelOrderAction = createAction({
  name: 'cancel_order',
  displayName: 'Cancel Order',
  description: 'Cancel a Bitso order by order ID, multiple order IDs, origin IDs, or all open orders.',
  requireAuth: true,
  props: {
    orderId: Property.ShortText({ displayName: 'Order ID', required: false }),
    orderIds: Property.ShortText({ displayName: 'Order IDs', required: false }),
    originIds: Property.ShortText({ displayName: 'Origin IDs', required: false }),
    cancelAll: Property.Checkbox({ displayName: 'Cancel All Open Orders', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { orderId?: string; orderIds?: string; originIds?: string; cancelAll?: boolean }
    if (props.cancelAll) return bitsoRequest(context.auth, '/orders/all', 'DELETE')
    if (props.orderId) return bitsoRequest(context.auth, `/orders/${encodeURIComponent(props.orderId)}`, 'DELETE')
    if (!props.orderIds && !props.originIds) throw new Error('Provide orderId, orderIds, originIds, or cancelAll.')
    return bitsoRequest(context.auth, '/orders', 'DELETE', undefined, {
      oids: props.orderIds,
      origin_ids: props.originIds,
    })
  },
})

export const bitso = createPiece({
  displayName: 'Bitso',
  description: 'Bitso Latin American exchange market data, balances, fees, open orders, order placement, and cancellation.',
  logoUrl: 'https://weavz.io/integrations/bitso.svg',
  categories: [PieceCategory.PAYMENT_PROCESSING],
  auth: PieceAuth.CustomAuth({
    required: true,
    description: 'Bitso API key and secret for HMAC-signed Trading API requests.',
    props: {
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
      apiSecret: PieceAuth.SecretText({ displayName: 'API Secret', required: true }),
      environment: Property.StaticDropdown({
        displayName: 'Environment',
        required: true,
        defaultValue: 'production',
        options: {
          options: [
            { label: 'Production', value: 'production' },
            { label: 'Stage', value: 'stage' },
          ],
        },
      }),
    },
  }),
  minimumSupportedRelease: '0.36.1',
  authors: ['weavz'],
  actions: [
    listAvailableBooksAction,
    getTickerAction,
    getOrderBookAction,
    listTradesAction,
    getBalanceAction,
    listFeesAction,
    listOpenOrdersAction,
    lookupOrdersAction,
    placeOrderAction,
    cancelOrderAction,
  ],
  triggers: [],
})
