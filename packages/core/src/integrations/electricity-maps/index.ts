import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type JsonObject = Record<string, unknown>
type ElectricityMapsContext = {
  auth?: unknown
  propsValue: JsonObject
  store: {
    get(key: string): Promise<unknown>
    put(key: string, value: unknown): Promise<unknown>
  }
}

const BASE_URL = 'https://api.electricitymap.org/v4'

const auth = PieceAuth.SecretText({
  displayName: 'API Token',
  description: 'Electricity Maps API token. Sent as the auth-token header.',
  required: true,
})

function token(authValue: unknown): string {
  if (typeof authValue !== 'string' || !authValue.trim()) throw new Error('Electricity Maps API token is required.')
  return authValue.trim()
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function clean(values: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => hasValue(value)))
}

function addParams(path: string, params?: JsonObject): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params ?? {})) {
    if (hasValue(value)) query.set(key, String(value))
  }
  const qs = query.toString()
  return qs ? `${path}?${qs}` : path
}

async function readResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  const parsed = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Electricity Maps API error (${response.status}): ${JSON.stringify(parsed)}`)
  return parsed
}

async function request(authValue: unknown, path: string, params?: JsonObject, requireAuth = true): Promise<unknown> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (requireAuth) headers['auth-token'] = token(authValue)
  const response = await fetch(`${BASE_URL}${addParams(path, params)}`, { headers })
  return readResponse(response)
}

const locationProps = {
  zone: Property.ShortText({ displayName: 'Zone', description: 'Electricity Maps zone identifier, such as DE or US-CAL-CISO.', required: false }),
  lat: Property.ShortText({ displayName: 'Latitude', description: 'Latitude when querying by geolocation instead of zone.', required: false }),
  lon: Property.ShortText({ displayName: 'Longitude', description: 'Longitude when querying by geolocation instead of zone.', required: false }),
}

const granularityProp = Property.StaticDropdown({
  displayName: 'Temporal Granularity',
  required: false,
  defaultValue: 'hourly',
  options: {
    options: [
      { label: '5 minutes', value: '5_minutes' },
      { label: '15 minutes', value: '15_minutes' },
      { label: 'Hourly', value: 'hourly' },
      { label: 'Daily', value: 'daily' },
      { label: 'Monthly', value: 'monthly' },
      { label: 'Quarterly', value: 'quarterly' },
      { label: 'Yearly', value: 'yearly' },
    ],
  },
})

const emissionFactorProp = Property.StaticDropdown({
  displayName: 'Emission Factor Type',
  required: false,
  defaultValue: 'lifecycle',
  options: {
    options: [
      { label: 'Lifecycle', value: 'lifecycle' },
      { label: 'Direct', value: 'direct' },
    ],
  },
})

function query(props: JsonObject): JsonObject {
  return clean({
    zone: props.zone,
    lat: props.lat,
    lon: props.lon,
    temporalGranularity: props.temporalGranularity,
    emissionFactorType: props.emissionFactorType,
    flowTraced: props.flowTraced,
    disableEstimations: props.disableEstimations,
    dataCenterProvider: props.dataCenterProvider,
    dataCenterRegion: props.dataCenterRegion,
  })
}

function latestValue(data: unknown, keys: string[]): number | undefined {
  if (!data || typeof data !== 'object') return undefined
  const object = data as JsonObject
  for (const key of keys) {
    const value = object[key]
    if (typeof value === 'number') return value
  }
  return undefined
}

const listZonesAction = createAction({
  name: 'list_zones',
  displayName: 'List Zones',
  description: 'List Electricity Maps zones. This endpoint is public in Electricity Maps docs.',
  requireAuth: false,
  props: {},
  async run() {
    return request(undefined, '/zones', undefined, false)
  },
})

const getLatestCarbonIntensityAction = createAction({
  name: 'get_latest_carbon_intensity',
  displayName: 'Get Latest Carbon Intensity',
  description: 'Get the latest carbon intensity in gCO2eq/kWh by zone or geolocation.',
  requireAuth: true,
  props: {
    ...locationProps,
    emissionFactorType: emissionFactorProp,
    flowTraced: Property.Checkbox({ displayName: 'Flow Traced', required: false, defaultValue: true }),
  },
  async run(context) {
    return request(context.auth, '/carbon-intensity/latest', query(context.propsValue as JsonObject))
  },
})

const getCarbonIntensityForecastAction = createAction({
  name: 'get_carbon_intensity_forecast',
  displayName: 'Get Carbon Intensity Forecast',
  description: 'Get forecasted carbon intensity for a zone or geolocation.',
  requireAuth: true,
  props: {
    ...locationProps,
    emissionFactorType: emissionFactorProp,
    flowTraced: Property.Checkbox({ displayName: 'Flow Traced', required: false, defaultValue: true }),
    disableEstimations: Property.Checkbox({ displayName: 'Disable Estimations', required: false }),
  },
  async run(context) {
    return request(context.auth, '/carbon-intensity/forecast', query(context.propsValue as JsonObject))
  },
})

const getCarbonIntensityHistoryAction = createAction({
  name: 'get_carbon_intensity_history',
  displayName: 'Get Carbon Intensity History',
  description: 'Get recent carbon intensity history for the last 24 hours.',
  requireAuth: true,
  props: {
    ...locationProps,
    temporalGranularity: granularityProp,
    emissionFactorType: emissionFactorProp,
    flowTraced: Property.Checkbox({ displayName: 'Flow Traced', required: false, defaultValue: true }),
  },
  async run(context) {
    return request(context.auth, '/carbon-intensity/history', query(context.propsValue as JsonObject))
  },
})

const getLatestElectricityMixAction = createAction({
  name: 'get_latest_electricity_mix',
  displayName: 'Get Latest Electricity Mix',
  description: 'Get the latest electricity mix by generation source.',
  requireAuth: true,
  props: {
    ...locationProps,
    breakdownType: Property.StaticDropdown({
      displayName: 'Breakdown Type',
      required: false,
      defaultValue: 'flow-traced',
      options: { options: [{ label: 'Flow traced', value: 'flow-traced' }, { label: 'Normal', value: 'normal' }] },
    }),
    disableEstimations: Property.Checkbox({ displayName: 'Disable Estimations', required: false }),
  },
  async run(context) {
    return request(context.auth, '/electricity-mix/latest', query(context.propsValue as JsonObject))
  },
})

const getRenewablePercentageAction = createAction({
  name: 'get_renewable_percentage',
  displayName: 'Get Renewable Percentage',
  description: 'Get the latest or forecast renewable electricity percentage.',
  requireAuth: true,
  props: {
    endpoint: Property.StaticDropdown({
      displayName: 'Endpoint',
      required: true,
      defaultValue: 'latest',
      options: { options: [{ label: 'Latest', value: 'latest' }, { label: 'Forecast', value: 'forecast' }, { label: 'History', value: 'history' }] },
    }),
    ...locationProps,
    temporalGranularity: granularityProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return request(context.auth, `/renewable-percentage/${props.endpoint}`, query(props))
  },
})

const carbonIntensityThresholdTrigger = createTrigger({
  name: 'carbon_intensity_threshold',
  displayName: 'Carbon Intensity Threshold Met',
  description: 'Triggers when latest carbon intensity crosses a configured threshold.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    ...locationProps,
    threshold: Property.Number({ displayName: 'Threshold gCO2eq/kWh', required: true }),
    comparison: Property.StaticDropdown({
      displayName: 'Comparison',
      required: true,
      defaultValue: 'below',
      options: { options: [{ label: 'Below or equal', value: 'below' }, { label: 'Above or equal', value: 'above' }] },
    }),
  },
  sampleData: { carbonIntensity: 123, zone: 'DE', datetime: '2026-06-22T10:00:00Z' },
  async onEnable(context) {
    await context.store.put('wasMet', false)
  },
  async onDisable(context) {
    await context.store.put('wasMet', false)
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const data = await request(context.auth, '/carbon-intensity/latest', query(props)) as JsonObject
    const value = latestValue(data, ['carbonIntensity', 'value'])
    if (value === undefined) return []
    const threshold = Number(props.threshold)
    const met = props.comparison === 'above' ? value >= threshold : value <= threshold
    const wasMet = await context.store.get('wasMet') as boolean | undefined
    await context.store.put('wasMet', met)
    return met && !wasMet ? [data] : []
  },
})

export const electricityMaps = createPiece({
  displayName: 'Electricity Maps',
  description: 'Electricity grid carbon intensity, renewable share, and power mix data',
  logoUrl: 'https://weavz.io/integrations/electricity-maps.svg',
  authors: [],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE],
  auth,
  actions: [
    listZonesAction,
    getLatestCarbonIntensityAction,
    getCarbonIntensityForecastAction,
    getCarbonIntensityHistoryAction,
    getLatestElectricityMixAction,
    getRenewablePercentageAction,
  ],
  triggers: [carbonIntensityThresholdTrigger],
})
