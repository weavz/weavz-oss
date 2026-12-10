import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://pro-api.coinmarketcap.com/v1'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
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

async function readResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return {}
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

async function cmcRequest(auth: unknown, path: string, query?: JsonObject): Promise<unknown> {
  const response = await fetch(`${BASE_URL}${path}${queryString(query)}`, {
    headers: {
      Accept: 'application/json',
      'X-CMC_PRO_API_KEY': secretTextValue(auth, 'CoinMarketCap API key'),
    },
  })
  const payload = await readResponse(response)
  if (!response.ok) {
    throw new Error(`CoinMarketCap API error (${response.status}): ${JSON.stringify(payload)}`)
  }
  return payload
}

const listLatestListingsAction = createAction({
  name: 'list_latest_listings',
  displayName: 'List Latest Listings',
  description: 'List latest CoinMarketCap cryptocurrency market listings with pagination, sorting, and quote conversion.',
  requireAuth: true,
  props: {
    start: Property.Number({ displayName: 'Start', required: false, defaultValue: 1 }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    convert: Property.ShortText({ displayName: 'Convert', description: 'Comma-separated fiat or crypto symbols such as USD,EUR,BTC.', required: false, defaultValue: 'USD' }),
    sort: Property.ShortText({ displayName: 'Sort', required: false, defaultValue: 'market_cap' }),
    sortDir: Property.StaticDropdown({
      displayName: 'Sort Direction',
      required: false,
      options: { options: [{ label: 'Descending', value: 'desc' }, { label: 'Ascending', value: 'asc' }] },
    }),
    cryptocurrencyType: Property.ShortText({ displayName: 'Cryptocurrency Type', required: false, defaultValue: 'all' }),
    tag: Property.ShortText({ displayName: 'Tag', required: false, defaultValue: 'all' }),
  },
  async run(context) {
    const props = context.propsValue as {
      start?: number
      limit?: number
      convert?: string
      sort?: string
      sortDir?: string
      cryptocurrencyType?: string
      tag?: string
    }
    return cmcRequest(context.auth, '/cryptocurrency/listings/latest', {
      start: props.start,
      limit: props.limit,
      convert: props.convert,
      sort: props.sort,
      sort_dir: props.sortDir,
      cryptocurrency_type: props.cryptocurrencyType,
      tag: props.tag,
    })
  },
})

const getLatestQuotesAction = createAction({
  name: 'get_latest_quotes',
  displayName: 'Get Latest Quotes',
  description: 'Get latest CoinMarketCap market quotes by IDs, symbols, or slugs.',
  requireAuth: true,
  props: {
    id: Property.ShortText({ displayName: 'IDs', description: 'Comma-separated CoinMarketCap IDs.', required: false }),
    symbol: Property.ShortText({ displayName: 'Symbols', description: 'Comma-separated symbols such as BTC,ETH.', required: false }),
    slug: Property.ShortText({ displayName: 'Slugs', description: 'Comma-separated slugs such as bitcoin,ethereum.', required: false }),
    convert: Property.ShortText({ displayName: 'Convert', required: false, defaultValue: 'USD' }),
    skipInvalid: Property.Checkbox({ displayName: 'Skip Invalid', required: false, defaultValue: true }),
  },
  async run(context) {
    const props = context.propsValue as { id?: string; symbol?: string; slug?: string; convert?: string; skipInvalid?: boolean }
    if (!props.id && !props.symbol && !props.slug) throw new Error('Provide id, symbol, or slug.')
    return cmcRequest(context.auth, '/cryptocurrency/quotes/latest', {
      id: props.id,
      symbol: props.symbol,
      slug: props.slug,
      convert: props.convert,
      skip_invalid: props.skipInvalid,
    })
  },
})

const getMetadataAction = createAction({
  name: 'get_metadata',
  displayName: 'Get Metadata',
  description: 'Retrieve CoinMarketCap cryptocurrency metadata such as names, descriptions, tags, and platform contracts.',
  requireAuth: true,
  props: {
    id: Property.ShortText({ displayName: 'IDs', required: false }),
    symbol: Property.ShortText({ displayName: 'Symbols', required: false }),
    slug: Property.ShortText({ displayName: 'Slugs', required: false }),
    address: Property.ShortText({ displayName: 'Contract Address', required: false }),
    skipInvalid: Property.Checkbox({ displayName: 'Skip Invalid', required: false, defaultValue: true }),
  },
  async run(context) {
    const props = context.propsValue as { id?: string; symbol?: string; slug?: string; address?: string; skipInvalid?: boolean }
    if (!props.id && !props.symbol && !props.slug && !props.address) throw new Error('Provide id, symbol, slug, or contract address.')
    return cmcRequest(context.auth, '/cryptocurrency/info', {
      id: props.id,
      symbol: props.symbol,
      slug: props.slug,
      address: props.address,
      skip_invalid: props.skipInvalid,
    })
  },
})

const mapCryptocurrenciesAction = createAction({
  name: 'map_cryptocurrencies',
  displayName: 'Map Cryptocurrencies',
  description: 'Map CoinMarketCap IDs, symbols, and slugs with optional listing-status and date filters.',
  requireAuth: true,
  props: {
    listingStatus: Property.ShortText({ displayName: 'Listing Status', required: false, defaultValue: 'active' }),
    start: Property.Number({ displayName: 'Start', required: false, defaultValue: 1 }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 500 }),
    symbol: Property.ShortText({ displayName: 'Symbols', required: false }),
    aux: Property.ShortText({ displayName: 'Aux Fields', required: false, defaultValue: 'platform,first_historical_data,last_historical_data,is_active,status' }),
  },
  async run(context) {
    const props = context.propsValue as { listingStatus?: string; start?: number; limit?: number; symbol?: string; aux?: string }
    return cmcRequest(context.auth, '/cryptocurrency/map', {
      listing_status: props.listingStatus,
      start: props.start,
      limit: props.limit,
      symbol: props.symbol,
      aux: props.aux,
    })
  },
})

const getGlobalMetricsAction = createAction({
  name: 'get_global_metrics',
  displayName: 'Get Global Metrics',
  description: 'Retrieve latest global cryptocurrency market metrics from CoinMarketCap.',
  requireAuth: true,
  props: {
    convert: Property.ShortText({ displayName: 'Convert', required: false, defaultValue: 'USD' }),
  },
  async run(context) {
    const props = context.propsValue as { convert?: string }
    return cmcRequest(context.auth, '/global-metrics/quotes/latest', { convert: props.convert })
  },
})

const mapFiatCurrenciesAction = createAction({
  name: 'map_fiat_currencies',
  displayName: 'Map Fiat Currencies',
  description: 'List fiat currencies supported by CoinMarketCap conversion endpoints.',
  requireAuth: true,
  props: {
    start: Property.Number({ displayName: 'Start', required: false, defaultValue: 1 }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    sort: Property.ShortText({ displayName: 'Sort', required: false, defaultValue: 'name' }),
  },
  async run(context) {
    const props = context.propsValue as { start?: number; limit?: number; sort?: string }
    return cmcRequest(context.auth, '/fiat/map', {
      start: props.start,
      limit: props.limit,
      sort: props.sort,
    })
  },
})

export const coinmarketcap = createPiece({
  displayName: 'CoinMarketCap',
  description: 'CoinMarketCap cryptocurrency listings, quotes, metadata, ID mapping, global metrics, and fiat maps.',
  logoUrl: 'https://weavz.io/integrations/coinmarketcap.svg',
  categories: [PieceCategory.PAYMENT_PROCESSING],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'CoinMarketCap Pro API key.',
    required: true,
  }),
  minimumSupportedRelease: '0.36.1',
  authors: ['weavz'],
  actions: [
    listLatestListingsAction,
    getLatestQuotesAction,
    getMetadataAction,
    mapCryptocurrenciesAction,
    getGlobalMetricsAction,
    mapFiatCurrenciesAction,
  ],
  triggers: [],
})
