import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.amber.com.au/v1'

const auth = PieceAuth.SecretText({
  displayName: 'API Token',
  description: 'Amber Electric API token generated from the Amber web app Developers tab.',
  required: true,
})

function token(authValue: unknown): string {
  if (typeof authValue !== 'string' || !authValue.trim()) throw new Error('Amber Electric API token is required.')
  return authValue.trim()
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function clean(values: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => hasValue(value)))
}

function addQuery(path: string, params?: JsonObject): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params ?? {})) {
    if (hasValue(value)) query.set(key, String(value))
  }
  const qs = query.toString()
  return qs ? `${path}?${qs}` : path
}

async function request(authValue: unknown, path: string, params?: JsonObject): Promise<unknown> {
  const response = await fetch(`${BASE_URL}${addQuery(path, params)}`, {
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${token(authValue)}`,
    },
  })
  const text = await response.text()
  const parsed = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Amber Electric API error (${response.status}): ${JSON.stringify(parsed)}`)
  return parsed
}

function firstArray(value: unknown): JsonObject[] {
  if (Array.isArray(value)) return value.filter(item => item && typeof item === 'object') as JsonObject[]
  if (value && typeof value === 'object') {
    for (const candidate of Object.values(value as JsonObject)) {
      if (Array.isArray(candidate)) return candidate.filter(item => item && typeof item === 'object') as JsonObject[]
    }
  }
  return []
}

function priceValue(row: JsonObject): number | undefined {
  for (const key of ['perKwh', 'spotPerKwh', 'nemPrice', 'price', 'estimate']) {
    const value = row[key]
    if (typeof value === 'number') return value
  }
  return undefined
}

const channelProp = Property.StaticDropdown({
  displayName: 'Channel Type',
  required: false,
  options: {
    options: [
      { label: 'General', value: 'general' },
      { label: 'Controlled load', value: 'controlledLoad' },
      { label: 'Feed in', value: 'feedIn' },
    ],
  },
})

const listSitesAction = createAction({
  name: 'list_sites',
  displayName: 'List Sites',
  description: 'List Amber Electric sites available to the API token.',
  requireAuth: true,
  props: {},
  async run(context) {
    return request(context.auth, '/sites')
  },
})

const getCurrentPricesAction = createAction({
  name: 'get_current_prices',
  displayName: 'Get Current Prices',
  description: 'Get current Amber prices plus optional previous and next intervals for a site.',
  requireAuth: true,
  props: {
    siteId: Property.ShortText({ displayName: 'Site ID', required: true }),
    next: Property.Number({ displayName: 'Next Intervals', required: false, defaultValue: 12 }),
    previous: Property.Number({ displayName: 'Previous Intervals', required: false, defaultValue: 0 }),
    channelType: channelProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return request(context.auth, `/sites/${encodeURIComponent(String(props.siteId))}/prices/current`, clean({
      next: props.next ?? 12,
      previous: props.previous ?? 0,
      channelType: props.channelType,
    }))
  },
})

const getPriceForecastAction = createAction({
  name: 'get_price_forecast',
  displayName: 'Get Price Forecast',
  description: 'Get Amber price intervals for a site and optional date range.',
  requireAuth: true,
  props: {
    siteId: Property.ShortText({ displayName: 'Site ID', required: true }),
    startDate: Property.ShortText({ displayName: 'Start Date', description: 'ISO date or datetime.', required: false }),
    endDate: Property.ShortText({ displayName: 'End Date', description: 'ISO date or datetime.', required: false }),
    resolution: Property.Number({ displayName: 'Resolution Minutes', required: false, defaultValue: 30 }),
    channelType: channelProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return request(context.auth, `/sites/${encodeURIComponent(String(props.siteId))}/prices`, clean({
      startDate: props.startDate,
      endDate: props.endDate,
      resolution: props.resolution ?? 30,
      channelType: props.channelType,
    }))
  },
})

const getUsageAction = createAction({
  name: 'get_usage',
  displayName: 'Get Usage',
  description: 'Get historical usage for an Amber site.',
  requireAuth: true,
  props: {
    siteId: Property.ShortText({ displayName: 'Site ID', required: true }),
    startDate: Property.ShortText({ displayName: 'Start Date', required: true }),
    endDate: Property.ShortText({ displayName: 'End Date', required: true }),
    resolution: Property.Number({ displayName: 'Resolution Minutes', required: false, defaultValue: 30 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return request(context.auth, `/sites/${encodeURIComponent(String(props.siteId))}/usage`, clean({
      startDate: props.startDate,
      endDate: props.endDate,
      resolution: props.resolution ?? 30,
    }))
  },
})

const getCurrentRenewablesAction = createAction({
  name: 'get_current_renewables',
  displayName: 'Get Current Renewables',
  description: 'Get current grid renewables data for an Amber site when available.',
  requireAuth: true,
  props: {
    siteId: Property.ShortText({ displayName: 'Site ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return request(context.auth, `/sites/${encodeURIComponent(String(props.siteId))}/renewables/current`)
  },
})

const priceThresholdTrigger = createTrigger({
  name: 'price_threshold',
  displayName: 'Price Threshold Met',
  description: 'Triggers when the current Amber price crosses the configured threshold.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    siteId: Property.ShortText({ displayName: 'Site ID', required: true }),
    channelType: channelProp,
    threshold: Property.Number({ displayName: 'Threshold', description: 'Compare against the current interval price value returned by Amber.', required: true }),
    comparison: Property.StaticDropdown({
      displayName: 'Comparison',
      required: true,
      defaultValue: 'below',
      options: { options: [{ label: 'Below or equal', value: 'below' }, { label: 'Above or equal', value: 'above' }] },
    }),
  },
  sampleData: { descriptor: 'low', perKwh: 0.08, startTime: '2026-06-22T10:00:00+10:00' },
  async onEnable(context) {
    await context.store.put('wasMet', false)
  },
  async onDisable(context) {
    await context.store.put('wasMet', false)
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const data = await request(context.auth, `/sites/${encodeURIComponent(String(props.siteId))}/prices/current`, clean({
      next: 0,
      previous: 0,
      channelType: props.channelType,
    }))
    const current = firstArray(data)[0] ?? (data && typeof data === 'object' ? data as JsonObject : {})
    const value = priceValue(current)
    if (value === undefined) return []
    const met = props.comparison === 'above' ? value >= Number(props.threshold) : value <= Number(props.threshold)
    const wasMet = await context.store.get('wasMet') as boolean | undefined
    await context.store.put('wasMet', met)
    return met && !wasMet ? [current] : []
  },
})

export const amberElectric = createPiece({
  displayName: 'Amber Electric',
  description: 'Australian wholesale energy prices, forecasts, usage, and renewable share',
  logoUrl: 'https://weavz.io/integrations/amber-electric.svg',
  authors: [],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE],
  auth,
  actions: [listSitesAction, getCurrentPricesAction, getPriceForecastAction, getUsageAction, getCurrentRenewablesAction],
  triggers: [priceThresholdTrigger],
})
