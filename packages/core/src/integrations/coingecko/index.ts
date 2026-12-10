import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type CoinGeckoAuth = {
  apiKey: string
  plan?: 'demo' | 'pro'
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function queryString(values?: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(values ?? {})) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      for (const item of value) if (hasValue(item)) params.append(key, String(item))
      continue
    }
    params.set(key, String(value))
  }
  const query = params.toString()
  return query ? `?${query}` : ''
}

function authFrom(authInput: unknown): CoinGeckoAuth {
  return customAuthProps<CoinGeckoAuth>(authInput, 'CoinGecko authentication')
}

function baseUrl(auth: CoinGeckoAuth): string {
  return auth.plan === 'pro' ? 'https://pro-api.coingecko.com/api/v3' : 'https://api.coingecko.com/api/v3'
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

async function coingeckoRequest(authInput: unknown, path: string, query?: JsonObject): Promise<unknown> {
  const auth = authFrom(authInput)
  const keyHeader = auth.plan === 'pro' ? 'x-cg-pro-api-key' : 'x-cg-demo-api-key'
  const response = await fetch(`${baseUrl(auth)}${path}${queryString(query)}`, {
    headers: {
      Accept: 'application/json',
      [keyHeader]: auth.apiKey,
    },
  })
  const payload = await readResponse(response)
  if (!response.ok) {
    throw new Error(`CoinGecko API error (${response.status}): ${JSON.stringify(payload)}`)
  }
  return payload
}

const pingAction = createAction({
  name: 'ping',
  displayName: 'Ping API',
  description: 'Check CoinGecko API connectivity for the configured plan.',
  requireAuth: true,
  props: {},
  async run(context) {
    return coingeckoRequest(context.auth, '/ping')
  },
})

const getApiUsageAction = createAction({
  name: 'get_api_usage',
  displayName: 'Get API Usage',
  description: 'Retrieve CoinGecko API key usage and remaining credits.',
  requireAuth: true,
  props: {},
  async run(context) {
    return coingeckoRequest(context.auth, '/key')
  },
})

const getSimplePriceAction = createAction({
  name: 'get_simple_price',
  displayName: 'Get Simple Price',
  description: 'Get current token prices for one or more CoinGecko coin IDs and quote currencies.',
  requireAuth: true,
  props: {
    ids: Property.ShortText({ displayName: 'Coin IDs', description: 'Comma-separated CoinGecko IDs such as bitcoin,ethereum.', required: true }),
    vsCurrencies: Property.ShortText({ displayName: 'Quote Currencies', description: 'Comma-separated quote currencies such as usd,eur,brl.', required: true, defaultValue: 'usd' }),
    includeMarketCap: Property.Checkbox({ displayName: 'Include Market Cap', required: false, defaultValue: false }),
    include24hrVol: Property.Checkbox({ displayName: 'Include 24h Volume', required: false, defaultValue: false }),
    include24hrChange: Property.Checkbox({ displayName: 'Include 24h Change', required: false, defaultValue: false }),
    includeLastUpdatedAt: Property.Checkbox({ displayName: 'Include Last Updated At', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as {
      ids: string
      vsCurrencies: string
      includeMarketCap?: boolean
      include24hrVol?: boolean
      include24hrChange?: boolean
      includeLastUpdatedAt?: boolean
    }
    return coingeckoRequest(context.auth, '/simple/price', {
      ids: props.ids,
      vs_currencies: props.vsCurrencies,
      include_market_cap: props.includeMarketCap,
      include_24hr_vol: props.include24hrVol,
      include_24hr_change: props.include24hrChange,
      include_last_updated_at: props.includeLastUpdatedAt,
    })
  },
})

const searchCoinsAction = createAction({
  name: 'search_coins',
  displayName: 'Search Coins',
  description: 'Search CoinGecko coins, categories, and markets by query string.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { query: string }
    return coingeckoRequest(context.auth, '/search', { query: props.query })
  },
})

const listCoinsAction = createAction({
  name: 'list_coins',
  displayName: 'List Coins',
  description: 'List CoinGecko coin IDs and symbols, optionally including platform contract addresses.',
  requireAuth: true,
  props: {
    includePlatform: Property.Checkbox({ displayName: 'Include Platform Data', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { includePlatform?: boolean }
    return coingeckoRequest(context.auth, '/coins/list', { include_platform: props.includePlatform })
  },
})

const listCoinMarketsAction = createAction({
  name: 'list_coin_markets',
  displayName: 'List Coin Markets',
  description: 'List CoinGecko market data with currency, category, pagination, and sorting filters.',
  requireAuth: true,
  props: {
    vsCurrency: Property.ShortText({ displayName: 'Quote Currency', required: true, defaultValue: 'usd' }),
    ids: Property.ShortText({ displayName: 'Coin IDs', required: false }),
    category: Property.ShortText({ displayName: 'Category', required: false }),
    order: Property.ShortText({ displayName: 'Order', required: false, defaultValue: 'market_cap_desc' }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 100 }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    sparkline: Property.Checkbox({ displayName: 'Include Sparkline', required: false, defaultValue: false }),
    priceChangePercentage: Property.ShortText({ displayName: 'Price Change Percentage Windows', description: 'Comma-separated windows such as 1h,24h,7d.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as {
      vsCurrency: string
      ids?: string
      category?: string
      order?: string
      perPage?: number
      page?: number
      sparkline?: boolean
      priceChangePercentage?: string
    }
    return coingeckoRequest(context.auth, '/coins/markets', {
      vs_currency: props.vsCurrency,
      ids: props.ids,
      category: props.category,
      order: props.order,
      per_page: props.perPage,
      page: props.page,
      sparkline: props.sparkline,
      price_change_percentage: props.priceChangePercentage,
    })
  },
})

const getCoinDetailsAction = createAction({
  name: 'get_coin_details',
  displayName: 'Get Coin Details',
  description: 'Retrieve CoinGecko coin detail by ID with explicit toggles for heavy market, community, developer, and ticker payloads.',
  requireAuth: true,
  props: {
    coinId: Property.ShortText({ displayName: 'Coin ID', required: true }),
    localization: Property.Checkbox({ displayName: 'Include Localization', required: false, defaultValue: false }),
    tickers: Property.Checkbox({ displayName: 'Include Tickers', required: false, defaultValue: false }),
    marketData: Property.Checkbox({ displayName: 'Include Market Data', required: false, defaultValue: true }),
    communityData: Property.Checkbox({ displayName: 'Include Community Data', required: false, defaultValue: false }),
    developerData: Property.Checkbox({ displayName: 'Include Developer Data', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as {
      coinId: string
      localization?: boolean
      tickers?: boolean
      marketData?: boolean
      communityData?: boolean
      developerData?: boolean
    }
    return coingeckoRequest(context.auth, `/coins/${encodeURIComponent(props.coinId)}`, {
      localization: props.localization,
      tickers: props.tickers,
      market_data: props.marketData,
      community_data: props.communityData,
      developer_data: props.developerData,
    })
  },
})

export const coingecko = createPiece({
  displayName: 'CoinGecko',
  description: 'CoinGecko market data, coin discovery, prices, market rankings, coin details, and API usage.',
  logoUrl: 'https://weavz.io/integrations/coingecko.svg',
  categories: [PieceCategory.PAYMENT_PROCESSING],
  auth: PieceAuth.CustomAuth({
    required: true,
    description: 'CoinGecko Demo or Pro API key. Demo keys use the public API root; Pro keys use the Pro API root.',
    props: {
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
      plan: Property.StaticDropdown({
        displayName: 'API Plan',
        required: true,
        defaultValue: 'demo',
        options: {
          options: [
            { label: 'Demo', value: 'demo' },
            { label: 'Pro', value: 'pro' },
          ],
        },
      }),
    },
  }),
  minimumSupportedRelease: '0.36.1',
  authors: ['weavz'],
  actions: [
    pingAction,
    getApiUsageAction,
    getSimplePriceAction,
    searchCoinsAction,
    listCoinsAction,
    listCoinMarketsAction,
    getCoinDetailsAction,
  ],
  triggers: [],
})
