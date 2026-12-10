import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type IbkrAuth = {
  apiBaseUrl?: string
  accessToken?: string
  sessionCookie?: string
  extraHeaders?: Record<string, unknown> | string
}

type IbkrContext = {
  auth?: unknown
  propsValue: Record<string, unknown>
  store?: {
    get(key: string): Promise<unknown>
    put(key: string, value: unknown): Promise<void>
    delete(key: string): Promise<void>
  }
}

const API_BASE_URL = 'https://api.ibkr.com/v1/api'

const authMarkdown = `
## IBKR setup

Use the official IBKR Web API or an authenticated Client Portal Gateway.

For approved OAuth/Web API access, provide a bearer token and keep the default base URL. For a Client Portal Gateway or customer proxy, provide the reachable base URL such as \`https://localhost:5000/v1/api\` and any required cookie or headers.

Weavz does not automate IBKR browser login, 2FA, or Client Portal Gateway brokerage-session authentication.
`

export const ibkrAuth = PieceAuth.CustomAuth({
  required: true,
  description: authMarkdown,
  props: {
    apiBaseUrl: Property.ShortText({
      displayName: 'API Base URL',
      description: 'Defaults to https://api.ibkr.com/v1/api. Use a reachable Client Portal Gateway URL when needed.',
      required: false,
    }),
    accessToken: PieceAuth.SecretText({
      displayName: 'Bearer Token',
      description: 'Optional OAuth/Web API bearer token.',
      required: false,
    }),
    sessionCookie: PieceAuth.SecretText({
      displayName: 'Cookie Header',
      description: 'Optional full Cookie header for a gateway or proxy that requires it.',
      required: false,
    }),
    extraHeaders: Property.LongText({
      displayName: 'Extra Headers',
      description: 'Optional JSON object string of additional headers required by an IBKR proxy.',
      required: false,
    }),
  },
  validate: async ({ auth }) => {
    try {
      await ibkrRequest(getAuth(auth), 'POST', '/iserver/auth/status')
      return { valid: true }
    } catch (error) {
      return {
        valid: false,
        error: `Failed to validate IBKR connection: ${error instanceof Error ? error.message : 'Unknown error'}`,
      }
    }
  },
})

function getAuth(auth: unknown): IbkrAuth {
  const value = auth && typeof auth === 'object' && 'props' in auth
    ? (auth as { props?: IbkrAuth }).props
    : auth as IbkrAuth | undefined
  return value ?? {}
}

function apiBaseUrl(auth: IbkrAuth): string {
  return (auth.apiBaseUrl || API_BASE_URL).replace(/\/+$/, '')
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function objectValue(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  return undefined
}

function cleanObject(values: Record<string, unknown>): Record<string, unknown> {
  const cleaned: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value) && value.length === 0) continue
    cleaned[key] = value
  }
  return cleaned
}

function numericLimit(value: unknown, fallback: number, min: number, max: number): number {
  const number = Number(value ?? fallback)
  if (!Number.isFinite(number)) return fallback
  return Math.max(min, Math.min(max, Math.trunc(number)))
}

function encodeSegment(value: string): string {
  return encodeURIComponent(value)
}

function appendQuery(path: string, queryParams?: Record<string, unknown>): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(queryParams ?? {})) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      const joined = value.filter(hasValue).map(String).join(',')
      if (joined) query.set(key, joined)
      continue
    }
    query.set(key, String(value))
  }
  const qs = query.toString()
  if (!qs) return path
  return `${path}${path.includes('?') ? '&' : '?'}${qs}`
}

function parseExtraHeaders(value: unknown): Record<string, string> {
  const parsed = typeof value === 'string' && value.trim()
    ? objectValue(JSON.parse(value))
    : objectValue(value)
  const headers: Record<string, string> = {}
  for (const [key, headerValue] of Object.entries(parsed ?? {})) {
    if (!hasValue(headerValue)) continue
    headers[key] = String(headerValue)
  }
  return headers
}

function requestHeaders(auth: IbkrAuth, method: string): Record<string, string> {
  return {
    Accept: 'application/json',
    ...parseExtraHeaders(auth.extraHeaders),
    ...(auth.accessToken ? { Authorization: `Bearer ${auth.accessToken}` } : {}),
    ...(auth.sessionCookie ? { Cookie: auth.sessionCookie } : {}),
    ...(method === 'GET' || method === 'DELETE' ? {} : { 'Content-Type': 'application/json' }),
  }
}

async function ibkrRequest(
  auth: IbkrAuth,
  method: string,
  path: string,
  options: {
    queryParams?: Record<string, unknown>
    body?: unknown
  } = {},
) {
  if (!path.startsWith('/')) throw new Error('IBKR API path must start with /')
  let requestBody: BodyInit | undefined
  if (method !== 'GET' && method !== 'DELETE') requestBody = JSON.stringify(options.body ?? {})

  const response = await fetch(`${apiBaseUrl(auth)}${appendQuery(path, options.queryParams)}`, {
    method,
    headers: requestHeaders(auth, method),
    ...(requestBody === undefined ? {} : { body: requestBody }),
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`IBKR API error (${response.status}): ${text}`)
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

function commaList(value: unknown): string | undefined {
  if (!hasValue(value)) return undefined
  if (Array.isArray(value)) return value.filter(hasValue).map(String).join(',')
  return String(value)
}

function extractItems(value: unknown, keys: string[]): Record<string, unknown>[] {
  if (Array.isArray(value)) return value.filter((item): item is Record<string, unknown> => Boolean(objectValue(item)))
  const object = objectValue(value)
  for (const key of keys) {
    const candidate = object?.[key]
    if (Array.isArray(candidate)) return candidate.filter((item): item is Record<string, unknown> => Boolean(objectValue(item)))
  }
  return object ? [object] : []
}

function itemId(item: Record<string, unknown>): string {
  return String(
    item.tradeId
      ?? item.trade_id
      ?? item.execution_id
      ?? item.execId
      ?? item.executionId
      ?? item.orderId
      ?? item.order_id
      ?? item.orderID
      ?? item.conid
      ?? item.conidEx
      ?? item.id
      ?? JSON.stringify(item),
  )
}

function orderMarker(order: Record<string, unknown>): string {
  return JSON.stringify({
    status: order.order_status ?? order.status ?? order.orderStatus ?? order.order_ccp_status,
    filled: order.filledQuantity ?? order.filled ?? order.filled_qty,
    remaining: order.remainingQuantity ?? order.remaining ?? order.remaining_qty,
    avgPrice: order.avgPrice ?? order.avg_fill_price,
    text: order.text ?? order.description,
    updated: order.lastExecutionTime ?? order.lastUpdated ?? order.update_time,
  })
}

function tradeMarker(trade: Record<string, unknown>): string {
  return JSON.stringify({
    orderId: trade.orderId ?? trade.order_id,
    execution: trade.execution_id ?? trade.execId ?? trade.executionId,
    time: trade.time ?? trade.execution_time ?? trade.trade_time,
    quantity: trade.quantity ?? trade.size,
    price: trade.price ?? trade.avgPrice,
  })
}

function positionMarker(position: Record<string, unknown>): string {
  return JSON.stringify({
    position: position.position,
    mktValue: position.mktValue ?? position.marketValue,
    avgCost: position.avgCost,
    unrealizedPnl: position.unrealizedPnl,
    realizedPnl: position.realizedPnl,
    timestamp: position.timestamp,
  })
}

async function pollChangedItems(
  context: IbkrContext,
  storeKey: string,
  currentItems: Record<string, unknown>[],
  marker: (item: Record<string, unknown>) => string,
  dedupePrefix: string,
) {
  if (!context.store) throw new Error('Polling store is unavailable.')
  const previous = objectValue(await context.store.get(storeKey)) ?? {}
  const next: Record<string, string> = {}
  const events: Record<string, unknown>[] = []

  for (const item of currentItems) {
    const id = itemId(item)
    const itemMarker = marker(item)
    next[id] = itemMarker
    if (previous[id] && previous[id] !== itemMarker) {
      events.push({ ...item, _dedupe_key: `${dedupePrefix}:${id}:${itemMarker}` })
    }
  }

  await context.store.put(storeKey, next)
  return Object.keys(previous).length === 0 ? [] : events
}

async function pollNewItems(
  context: IbkrContext,
  storeKey: string,
  currentItems: Record<string, unknown>[],
  marker: (item: Record<string, unknown>) => string,
  dedupePrefix: string,
) {
  if (!context.store) throw new Error('Polling store is unavailable.')
  const previous = objectValue(await context.store.get(storeKey)) ?? {}
  const next: Record<string, string> = {}
  const events: Record<string, unknown>[] = []

  for (const item of currentItems) {
    const id = itemId(item)
    const itemMarker = marker(item)
    next[id] = itemMarker
    if (!previous[id]) events.push({ ...item, _dedupe_key: `${dedupePrefix}:${id}:${itemMarker}` })
  }

  await context.store.put(storeKey, { ...previous, ...next })
  return Object.keys(previous).length === 0 ? [] : events
}

function requireConfirmation(value: unknown, message: string) {
  if (value !== true) throw new Error(message)
}

function isTradingPath(method: string, path: string): boolean {
  const normalized = path.toLowerCase()
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) return false
  return normalized.includes('/iserver/account/') && normalized.includes('/order')
    || normalized.includes('/iserver/reply/')
}

function httpMethodOptions() {
  return {
    options: [
      { label: 'GET', value: 'GET' },
      { label: 'POST', value: 'POST' },
      { label: 'PUT', value: 'PUT' },
      { label: 'PATCH', value: 'PATCH' },
      { label: 'DELETE', value: 'DELETE' },
    ],
  }
}

function directionOptions() {
  return {
    options: [
      { label: 'Ascending', value: 'a' },
      { label: 'Descending', value: 'd' },
    ],
  }
}

const getAuthStatusAction = createAction({
  name: 'get_auth_status',
  displayName: 'Get Authentication Status',
  description: 'Check the current IBKR brokerage-session authentication status',
  requireAuth: true,
  props: {},
  async run(context) {
    return ibkrRequest(getAuth(context.auth), 'POST', '/iserver/auth/status')
  },
})

const tickleAction = createAction({
  name: 'tickle',
  displayName: 'Tickle Session',
  description: 'Keep the IBKR session active and return session metadata',
  requireAuth: true,
  props: {},
  async run(context) {
    return ibkrRequest(getAuth(context.auth), 'POST', '/tickle')
  },
})

const initializeBrokerageSessionAction = createAction({
  name: 'initialize_brokerage_session',
  displayName: 'Initialize Brokerage Session',
  description: 'Initialize the brokerage session required for /iserver trading and market-data endpoints',
  requireAuth: true,
  props: {
    compete: Property.Checkbox({
      displayName: 'Compete With Existing Session',
      description: 'Disconnect another active brokerage session for this username if IBKR allows it.',
      required: false,
      defaultValue: false,
    }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return ibkrRequest(getAuth(context.auth), 'POST', '/iserver/auth/ssodh/init', {
      body: { publish: true, compete: props.compete === true },
    })
  },
})

const listPortfolioAccountsAction = createAction({
  name: 'list_portfolio_accounts',
  displayName: 'List Portfolio Accounts',
  description: 'List accounts with portfolio and position visibility',
  requireAuth: true,
  props: {},
  async run(context) {
    return ibkrRequest(getAuth(context.auth), 'GET', '/portfolio/accounts')
  },
})

const listSubaccountsAction = createAction({
  name: 'list_subaccounts',
  displayName: 'List Subaccounts',
  description: 'List visible subaccounts for advisor or IBroker structures',
  requireAuth: true,
  props: {},
  async run(context) {
    return ibkrRequest(getAuth(context.auth), 'GET', '/portfolio/subaccounts')
  },
})

const listTradingAccountsAction = createAction({
  name: 'list_trading_accounts',
  displayName: 'List Trading Accounts',
  description: 'List accounts available to the authenticated brokerage session',
  requireAuth: true,
  props: {},
  async run(context) {
    return ibkrRequest(getAuth(context.auth), 'GET', '/iserver/accounts')
  },
})

const getAccountSummaryAction = createAction({
  name: 'get_account_summary',
  displayName: 'Get Account Summary',
  description: 'Retrieve IBKR equity, margin, and accrued-balance summary data for an account',
  requireAuth: true,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { accountId: string }
    return ibkrRequest(getAuth(context.auth), 'GET', `/portfolio/${encodeSegment(props.accountId)}/summary`)
  },
})

const getAccountLedgerAction = createAction({
  name: 'get_account_ledger',
  displayName: 'Get Account Ledger',
  description: 'Retrieve IBKR cash balances by currency for an account',
  requireAuth: true,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { accountId: string }
    return ibkrRequest(getAuth(context.auth), 'GET', `/portfolio/${encodeSegment(props.accountId)}/ledger`)
  },
})

const listPositionsAction = createAction({
  name: 'list_positions',
  displayName: 'List Positions',
  description: 'List positions for an account using the near-real-time /portfolio2 endpoint by default',
  requireAuth: true,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
    useFreshEndpoint: Property.Checkbox({ displayName: 'Use Fresh Positions Endpoint', required: false, defaultValue: true }),
    pageId: Property.Number({ displayName: 'Legacy Page ID', description: 'Used only when the fresh endpoint is disabled.', required: false, defaultValue: 0 }),
    model: Property.ShortText({ displayName: 'Model', required: false }),
    sort: Property.ShortText({ displayName: 'Sort', required: false }),
    direction: Property.StaticDropdown({ displayName: 'Direction', required: false, options: directionOptions() }),
    period: Property.ShortText({ displayName: 'P&L Period', description: 'Legacy positions endpoint only, for example 1D, 7D, 1M.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    const accountId = String(props.accountId)
    const useFreshEndpoint = props.useFreshEndpoint !== false
    const path = useFreshEndpoint
      ? `/portfolio2/${encodeSegment(accountId)}/positions`
      : `/portfolio/${encodeSegment(accountId)}/positions/${numericLimit(props.pageId, 0, 0, 100000)}`
    return ibkrRequest(getAuth(context.auth), 'GET', path, {
      queryParams: cleanObject({
        model: props.model,
        sort: props.sort,
        direction: props.direction,
        period: useFreshEndpoint ? undefined : props.period,
      }),
    })
  },
})

const getPositionByConidAction = createAction({
  name: 'get_position_by_conid',
  displayName: 'Get Position By Conid',
  description: 'Retrieve position details for one contract ID in an account',
  requireAuth: true,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
    conid: Property.ShortText({ displayName: 'Conid', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { accountId: string; conid: string }
    return ibkrRequest(getAuth(context.auth), 'GET', `/portfolio/${encodeSegment(props.accountId)}/position/${encodeSegment(props.conid)}`)
  },
})

const searchContractsAction = createAction({
  name: 'search_contracts',
  displayName: 'Search Contracts',
  description: 'Search IBKR security definitions by symbol or company name',
  requireAuth: true,
  props: {
    symbol: Property.ShortText({ displayName: 'Symbol Or Name', required: true }),
    name: Property.Checkbox({ displayName: 'Treat Symbol As Company Name', required: false }),
    secType: Property.ShortText({ displayName: 'Security Type', description: 'For example STK, OPT, FUT, IND, BOND.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return ibkrRequest(getAuth(context.auth), 'GET', '/iserver/secdef/search', {
      queryParams: cleanObject({
        symbol: props.symbol,
        name: props.name === true ? true : undefined,
        secType: props.secType,
      }),
    })
  },
})

const getMarketDataSnapshotAction = createAction({
  name: 'get_market_data_snapshot',
  displayName: 'Get Market Data Snapshot',
  description: 'Retrieve top-of-book market data snapshots for one or more conids',
  requireAuth: true,
  props: {
    conids: Property.Array({ displayName: 'Conids', description: 'Up to 100 conids.', required: true }),
    fields: Property.Array({ displayName: 'Fields', description: 'Optional IBKR market-data field tags, up to 50.', required: false }),
    since: Property.Number({ displayName: 'Since', required: false }),
    callAccountsFirst: Property.Checkbox({
      displayName: 'Call /iserver/accounts First',
      description: 'IBKR requires /iserver/accounts before market-data snapshot in many sessions.',
      required: false,
      defaultValue: false,
    }),
  },
  async run(context) {
    const auth = getAuth(context.auth)
    const props = context.propsValue as Record<string, unknown>
    if (props.callAccountsFirst === true) await ibkrRequest(auth, 'GET', '/iserver/accounts')
    return ibkrRequest(auth, 'GET', '/iserver/marketdata/snapshot', {
      queryParams: cleanObject({
        conids: commaList(props.conids),
        fields: commaList(props.fields),
        since: props.since,
      }),
    })
  },
})

const listOrdersAction = createAction({
  name: 'list_orders',
  displayName: 'List Orders',
  description: 'Retrieve live and recently open orders for the brokerage session',
  requireAuth: true,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: false }),
    filters: Property.ShortText({ displayName: 'Filters', description: 'Comma-separated filters such as filled, cancelled, inactive.', required: false }),
    force: Property.Checkbox({ displayName: 'Force Refresh', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return ibkrRequest(getAuth(context.auth), 'GET', '/iserver/account/orders', {
      queryParams: cleanObject({
        accountId: props.accountId,
        filters: props.filters,
        force: props.force === true ? true : undefined,
      }),
    })
  },
})

const getOrderStatusAction = createAction({
  name: 'get_order_status',
  displayName: 'Get Order Status',
  description: 'Retrieve status for one active order',
  requireAuth: true,
  props: {
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { orderId: string }
    return ibkrRequest(getAuth(context.auth), 'GET', `/iserver/account/order/status/${encodeSegment(props.orderId)}`)
  },
})

const listTradesAction = createAction({
  name: 'list_trades',
  displayName: 'List Trades',
  description: 'Retrieve executions for the current day and up to six previous days',
  requireAuth: true,
  props: {
    days: Property.Number({ displayName: 'Days', description: 'Maximum 7.', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return ibkrRequest(getAuth(context.auth), 'GET', '/iserver/account/trades', {
      queryParams: cleanObject({ days: numericLimit(props.days, 1, 1, 7) }),
    })
  },
})

const previewOrderAction = createAction({
  name: 'preview_order',
  displayName: 'Preview Order',
  description: 'Preview an order without submitting it, returning commission and validation information when available',
  requireAuth: true,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
    orders: Property.Json({ displayName: 'Orders', description: 'Official IBKR orders array.', required: true }),
    additionalBody: Property.Json({ displayName: 'Additional Body Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return ibkrRequest(getAuth(context.auth), 'POST', `/iserver/account/${encodeSegment(String(props.accountId))}/orders/whatif`, {
      body: {
        ...objectValue(props.additionalBody),
        orders: props.orders,
      },
    })
  },
})

const placeOrderAction = createAction({
  name: 'place_order',
  displayName: 'Place Order',
  description: 'Submit IBKR order tickets. Requires explicit confirmation.',
  requireAuth: true,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
    orders: Property.Json({ displayName: 'Orders', description: 'Official IBKR orders array.', required: true }),
    additionalBody: Property.Json({ displayName: 'Additional Body Fields', required: false }),
    confirmTradingInstruction: Property.Checkbox({
      displayName: 'Confirm Trading Instruction',
      description: 'Must be checked to submit orders.',
      required: true,
    }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    requireConfirmation(props.confirmTradingInstruction, 'IBKR order placement requires confirmTradingInstruction=true.')
    return ibkrRequest(getAuth(context.auth), 'POST', `/iserver/account/${encodeSegment(String(props.accountId))}/orders`, {
      body: {
        ...objectValue(props.additionalBody),
        orders: props.orders,
      },
    })
  },
})

const modifyOrderAction = createAction({
  name: 'modify_order',
  displayName: 'Modify Order',
  description: 'Modify an open IBKR order. Requires explicit confirmation.',
  requireAuth: true,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
    body: Property.Json({ displayName: 'Order Body', description: 'Official IBKR order body for modification.', required: true }),
    confirmTradingInstruction: Property.Checkbox({
      displayName: 'Confirm Trading Instruction',
      description: 'Must be checked to modify an order.',
      required: true,
    }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    requireConfirmation(props.confirmTradingInstruction, 'IBKR order modification requires confirmTradingInstruction=true.')
    return ibkrRequest(getAuth(context.auth), 'POST', `/iserver/account/${encodeSegment(String(props.accountId))}/order/${encodeSegment(String(props.orderId))}`, {
      body: objectValue(props.body) ?? props.body,
    })
  },
})

const cancelOrderAction = createAction({
  name: 'cancel_order',
  displayName: 'Cancel Order',
  description: 'Submit a cancellation request for an open IBKR order. Requires explicit confirmation.',
  requireAuth: true,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
    confirmCancellation: Property.Checkbox({
      displayName: 'Confirm Cancellation',
      description: 'Must be checked to submit the cancellation request.',
      required: true,
    }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    requireConfirmation(props.confirmCancellation, 'IBKR order cancellation requires confirmCancellation=true.')
    return ibkrRequest(getAuth(context.auth), 'DELETE', `/iserver/account/${encodeSegment(String(props.accountId))}/order/${encodeSegment(String(props.orderId))}`)
  },
})

const replyToOrderPromptAction = createAction({
  name: 'reply_to_order_prompt',
  displayName: 'Reply To Order Prompt',
  description: 'Confirm or decline an IBKR order warning/reply prompt. Requires explicit confirmation when confirming.',
  requireAuth: true,
  props: {
    replyId: Property.ShortText({ displayName: 'Reply ID', required: true }),
    confirmed: Property.Checkbox({ displayName: 'Confirmed', required: true }),
    confirmTradingInstruction: Property.Checkbox({
      displayName: 'Confirm Trading Instruction',
      description: 'Must be checked when confirming an IBKR order reply.',
      required: false,
    }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    if (props.confirmed === true) {
      requireConfirmation(props.confirmTradingInstruction, 'IBKR order reply confirmation requires confirmTradingInstruction=true.')
    }
    return ibkrRequest(getAuth(context.auth), 'POST', `/iserver/reply/${encodeSegment(String(props.replyId))}`, {
      body: { confirmed: props.confirmed === true },
    })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Send a custom request to the official IBKR Web API base URL',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({ displayName: 'Method', required: true, defaultValue: 'GET', options: httpMethodOptions() }),
    path: Property.ShortText({ displayName: 'Path', description: 'Path under the API base URL, for example /portfolio/accounts.', required: true }),
    queryParams: Property.Json({ displayName: 'Query Parameters', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
    confirmTradingInstruction: Property.Checkbox({
      displayName: 'Confirm Trading Instruction',
      description: 'Required for custom order or reply write requests.',
      required: false,
    }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    const method = String(props.method || 'GET').toUpperCase()
    const path = String(props.path)
    if (isTradingPath(method, path)) {
      requireConfirmation(props.confirmTradingInstruction, 'IBKR custom trading requests require confirmTradingInstruction=true.')
    }
    return ibkrRequest(getAuth(context.auth), method, path, {
      queryParams: objectValue(props.queryParams),
      body: objectValue(props.body) ?? props.body,
    })
  },
})

const orderStatusChangedTrigger = createTrigger({
  name: 'order_status_changed',
  displayName: 'Order Status Changed',
  description: 'Poll for IBKR live/recent order status changes',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: false }),
    filters: Property.ShortText({ displayName: 'Filters', required: false }),
    force: Property.Checkbox({ displayName: 'Force Refresh', required: false, defaultValue: true }),
  },
  sampleData: { orderId: 987654321, order_status: 'Submitted', acct: 'DU123456' },
  async onEnable(context) {
    await context.store.put('orderStatusState', {})
  },
  async onDisable(context) {
    await context.store.delete('orderStatusState')
  },
  async run(context) {
    const ctx = context as unknown as IbkrContext
    const response = await ibkrRequest(getAuth(ctx.auth), 'GET', '/iserver/account/orders', {
      queryParams: cleanObject({
        accountId: ctx.propsValue.accountId,
        filters: ctx.propsValue.filters,
        force: ctx.propsValue.force !== false ? true : undefined,
      }),
    })
    return pollChangedItems(ctx, 'orderStatusState', extractItems(response, ['orders']), orderMarker, 'ibkr-order-status')
  },
})

const newTradeTrigger = createTrigger({
  name: 'new_trade',
  displayName: 'New Trade',
  description: 'Poll for new IBKR trades/executions',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    days: Property.Number({ displayName: 'Days', description: 'Maximum 7.', required: false, defaultValue: 1 }),
  },
  sampleData: { execution_id: '0000e1', orderId: 987654321, price: 200.25, quantity: 5 },
  async onEnable(context) {
    await context.store.put('tradeState', {})
  },
  async onDisable(context) {
    await context.store.delete('tradeState')
  },
  async run(context) {
    const ctx = context as unknown as IbkrContext
    const response = await ibkrRequest(getAuth(ctx.auth), 'GET', '/iserver/account/trades', {
      queryParams: cleanObject({ days: numericLimit(ctx.propsValue.days, 1, 1, 7) }),
    })
    return pollNewItems(ctx, 'tradeState', extractItems(response, ['trades', 'executions']), tradeMarker, 'ibkr-trade')
  },
})

const positionChangedTrigger = createTrigger({
  name: 'position_changed',
  displayName: 'Position Changed',
  description: 'Poll for position changes in an IBKR account',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
    model: Property.ShortText({ displayName: 'Model', required: false }),
    sort: Property.ShortText({ displayName: 'Sort', required: false, defaultValue: 'position' }),
    direction: Property.StaticDropdown({ displayName: 'Direction', required: false, defaultValue: 'a', options: directionOptions() }),
  },
  sampleData: { acctId: 'DU123456', conid: 265598, position: 5, mktValue: 1000 },
  async onEnable(context) {
    await context.store.put('positionState', {})
  },
  async onDisable(context) {
    await context.store.delete('positionState')
  },
  async run(context) {
    const ctx = context as unknown as IbkrContext
    const response = await ibkrRequest(getAuth(ctx.auth), 'GET', `/portfolio2/${encodeSegment(String(ctx.propsValue.accountId))}/positions`, {
      queryParams: cleanObject({
        model: ctx.propsValue.model,
        sort: ctx.propsValue.sort,
        direction: ctx.propsValue.direction,
      }),
    })
    return pollChangedItems(ctx, 'positionState', extractItems(response, ['positions']), positionMarker, 'ibkr-position')
  },
})

export const ibkr = createPiece({
  displayName: 'IBKR',
  description: 'Access Interactive Brokers Web API accounts, portfolio data, market data, orders, and trades',
  logoUrl: 'https://cdn.activepieces.com/pieces/interactive-brokers.png',
  authors: [],
  categories: [PieceCategory.ACCOUNTING],
  auth: ibkrAuth,
  actions: [
    getAuthStatusAction,
    tickleAction,
    initializeBrokerageSessionAction,
    listPortfolioAccountsAction,
    listSubaccountsAction,
    listTradingAccountsAction,
    getAccountSummaryAction,
    getAccountLedgerAction,
    listPositionsAction,
    getPositionByConidAction,
    searchContractsAction,
    getMarketDataSnapshotAction,
    listOrdersAction,
    getOrderStatusAction,
    listTradesAction,
    previewOrderAction,
    placeOrderAction,
    modifyOrderAction,
    cancelOrderAction,
    replyToOrderPromptAction,
    customApiCallAction,
  ],
  triggers: [
    orderStatusChangedTrigger,
    newTradeTrigger,
    positionChangedTrigger,
  ],
})
