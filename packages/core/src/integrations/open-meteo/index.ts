import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function clean(values: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => hasValue(value)))
}

function queryString(params?: JsonObject): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params ?? {})) {
    if (!hasValue(value)) continue
    query.set(key, Array.isArray(value) ? value.join(',') : String(value))
  }
  return query.toString()
}

async function openMeteoRequest(baseUrl: string, params?: JsonObject): Promise<unknown> {
  const qs = queryString(params)
  const response = await fetch(`${baseUrl}${qs ? `?${qs}` : ''}`, { headers: { Accept: 'application/json' } })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Open-Meteo API error (${response.status}): ${text || response.statusText}`)
  return data
}

function csv(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback
}

function currentValue(data: unknown, key: string): number | undefined {
  if (!data || typeof data !== 'object') return undefined
  const current = (data as JsonObject).current
  if (!current || typeof current !== 'object') return undefined
  const value = (current as JsonObject)[key]
  return typeof value === 'number' ? value : undefined
}

const locationProps = {
  latitude: Property.ShortText({ displayName: 'Latitude', required: true }),
  longitude: Property.ShortText({ displayName: 'Longitude', required: true }),
  timezone: Property.ShortText({ displayName: 'Timezone', description: 'Optional timezone such as Europe/Berlin or auto.', required: false, defaultValue: 'auto' }),
}

const getForecastAction = createAction({
  name: 'get_forecast',
  displayName: 'Get Forecast',
  description: 'Get Open-Meteo forecast and current weather variables for a coordinate.',
  requireAuth: false,
  props: {
    ...locationProps,
    current: Property.ShortText({ displayName: 'Current Variables', description: 'Comma-separated current variables.', required: false, defaultValue: 'temperature_2m,wind_speed_10m,precipitation' }),
    hourly: Property.ShortText({ displayName: 'Hourly Variables', description: 'Comma-separated hourly variables.', required: false, defaultValue: 'temperature_2m,relative_humidity_2m,wind_speed_10m,precipitation_probability' }),
    daily: Property.ShortText({ displayName: 'Daily Variables', description: 'Comma-separated daily variables.', required: false, defaultValue: 'temperature_2m_max,temperature_2m_min,precipitation_sum' }),
    forecastDays: Property.Number({ displayName: 'Forecast Days', required: false, defaultValue: 7 }),
    pastDays: Property.Number({ displayName: 'Past Days', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return openMeteoRequest('https://api.open-meteo.com/v1/forecast', clean({
      latitude: props.latitude,
      longitude: props.longitude,
      timezone: props.timezone ?? 'auto',
      current: csv(props.current, 'temperature_2m,wind_speed_10m,precipitation'),
      hourly: csv(props.hourly, 'temperature_2m,relative_humidity_2m,wind_speed_10m,precipitation_probability'),
      daily: csv(props.daily, 'temperature_2m_max,temperature_2m_min,precipitation_sum'),
      forecast_days: props.forecastDays ?? 7,
      past_days: props.pastDays,
    }))
  },
})

const getHistoricalWeatherAction = createAction({
  name: 'get_historical_weather',
  displayName: 'Get Historical Weather',
  description: 'Get historical reanalysis weather from Open-Meteo for a coordinate and date range.',
  requireAuth: false,
  props: {
    ...locationProps,
    startDate: Property.ShortText({ displayName: 'Start Date', description: 'YYYY-MM-DD.', required: true }),
    endDate: Property.ShortText({ displayName: 'End Date', description: 'YYYY-MM-DD.', required: true }),
    hourly: Property.ShortText({ displayName: 'Hourly Variables', required: false, defaultValue: 'temperature_2m,relative_humidity_2m,precipitation,wind_speed_10m' }),
    daily: Property.ShortText({ displayName: 'Daily Variables', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return openMeteoRequest('https://archive-api.open-meteo.com/v1/archive', clean({
      latitude: props.latitude,
      longitude: props.longitude,
      timezone: props.timezone ?? 'auto',
      start_date: props.startDate,
      end_date: props.endDate,
      hourly: csv(props.hourly, 'temperature_2m,relative_humidity_2m,precipitation,wind_speed_10m'),
      daily: props.daily,
    }))
  },
})

const getAirQualityAction = createAction({
  name: 'get_air_quality',
  displayName: 'Get Air Quality',
  description: 'Get Open-Meteo CAMS air quality, pollutant, pollen, and UV forecast variables.',
  requireAuth: false,
  props: {
    ...locationProps,
    current: Property.ShortText({ displayName: 'Current Variables', required: false, defaultValue: 'european_aqi,us_aqi,pm10,pm2_5,ozone,nitrogen_dioxide,uv_index' }),
    hourly: Property.ShortText({ displayName: 'Hourly Variables', required: false, defaultValue: 'pm10,pm2_5,ozone,nitrogen_dioxide,sulphur_dioxide,carbon_monoxide,uv_index' }),
    forecastDays: Property.Number({ displayName: 'Forecast Days', required: false, defaultValue: 5 }),
    pastDays: Property.Number({ displayName: 'Past Days', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return openMeteoRequest('https://air-quality-api.open-meteo.com/v1/air-quality', clean({
      latitude: props.latitude,
      longitude: props.longitude,
      timezone: props.timezone ?? 'auto',
      current: csv(props.current, 'european_aqi,us_aqi,pm10,pm2_5,ozone,nitrogen_dioxide,uv_index'),
      hourly: csv(props.hourly, 'pm10,pm2_5,ozone,nitrogen_dioxide,sulphur_dioxide,carbon_monoxide,uv_index'),
      forecast_days: props.forecastDays ?? 5,
      past_days: props.pastDays,
    }))
  },
})

const geocodeLocationAction = createAction({
  name: 'geocode_location',
  displayName: 'Geocode Location',
  description: 'Search Open-Meteo geocoding results for city, region, country, and coordinates.',
  requireAuth: false,
  props: {
    name: Property.ShortText({ displayName: 'Search Text', required: true }),
    count: Property.Number({ displayName: 'Count', required: false, defaultValue: 10 }),
    language: Property.ShortText({ displayName: 'Language', required: false, defaultValue: 'en' }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return openMeteoRequest('https://geocoding-api.open-meteo.com/v1/search', clean({
      name: props.name,
      count: props.count ?? 10,
      language: props.language ?? 'en',
      format: 'json',
    }))
  },
})

const weatherThresholdTrigger = createTrigger({
  name: 'weather_threshold',
  displayName: 'Weather Threshold Met',
  description: 'Triggers when an Open-Meteo current variable crosses a threshold after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: false,
  props: {
    ...locationProps,
    variable: Property.ShortText({ displayName: 'Current Variable', required: true, defaultValue: 'temperature_2m' }),
    threshold: Property.Number({ displayName: 'Threshold', required: true }),
    comparison: Property.StaticDropdown({
      displayName: 'Comparison',
      required: true,
      defaultValue: 'above',
      options: { options: [{ label: 'Above or equal', value: 'above' }, { label: 'Below or equal', value: 'below' }] },
    }),
  },
  sampleData: { current: { time: '2026-06-22T10:00', temperature_2m: 31.2 } },
  async onEnable(context) {
    await context.store.put('wasMet', false)
  },
  async onDisable(context) {
    await context.store.put('wasMet', false)
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const variable = String(props.variable)
    const data = await openMeteoRequest('https://api.open-meteo.com/v1/forecast', clean({
      latitude: props.latitude,
      longitude: props.longitude,
      timezone: props.timezone ?? 'auto',
      current: variable,
    }))
    const value = currentValue(data, variable)
    if (value === undefined) return []
    const met = props.comparison === 'below' ? value <= Number(props.threshold) : value >= Number(props.threshold)
    const wasMet = await context.store.get('wasMet') as boolean | undefined
    await context.store.put('wasMet', met)
    return met && !wasMet ? [data] : []
  },
})

export const openMeteo = createPiece({
  displayName: 'Open-Meteo',
  description: 'Open-Meteo weather forecasts, historical weather, air quality, and geocoding data.',
  logoUrl: 'https://weavz.io/integrations/open-meteo.svg',
  authors: [],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE],
  auth: PieceAuth.None(),
  actions: [getForecastAction, getHistoricalWeatherAction, getAirQualityAction, geocodeLocationAction],
  triggers: [weatherThresholdTrigger],
})
