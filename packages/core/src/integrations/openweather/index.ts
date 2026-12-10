import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://api.openweathermap.org/data/2.5'

async function openweatherRequest(appId: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const separator = path.includes('?') ? '&' : '?'
  const url = `${BASE_URL}${path}${separator}appid=${encodeURIComponent(appId)}`
  const response = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`OpenWeather API error (${response.status}): ${error}`)
  }
  return response.json()
}

const getCurrentWeatherAction = createAction({
  name: 'get_current_weather',
  displayName: 'Get Current Weather',
  description: 'Get the current weather conditions for a city or geographic coordinates',
  requireAuth: true,
  props: {
    city: Property.ShortText({ displayName: 'City Name', description: 'City name (e.g. London). Use this OR lat/lon, not both.', required: false }),
    lat: Property.Number({ displayName: 'Latitude', description: 'Latitude coordinate. Use with Longitude.', required: false }),
    lon: Property.Number({ displayName: 'Longitude', description: 'Longitude coordinate. Use with Latitude.', required: false }),
    units: Property.StaticDropdown({
      displayName: 'Units', required: false,
      options: {
        options: [
          { label: 'Standard (Kelvin)', value: 'standard' },
          { label: 'Metric (Celsius)', value: 'metric' },
          { label: 'Imperial (Fahrenheit)', value: 'imperial' },
        ],
      },
    }),
    lang: Property.ShortText({ displayName: 'Language', description: 'Language code for weather description (e.g. en, es, fr)', required: false }),
  },
  async run(context) {
    const { city, lat, lon, units, lang } = context.propsValue as unknown as {
      city?: string; lat?: number; lon?: number; units?: string; lang?: string
    }
    const params = new URLSearchParams()
    if (city) {
      params.set('q', city)
    } else if (lat !== undefined && lon !== undefined) {
      params.set('lat', String(lat))
      params.set('lon', String(lon))
    } else {
      throw new Error('Either city name or lat/lon coordinates must be provided.')
    }
    if (units) params.set('units', units)
    if (lang) params.set('lang', lang)
    return openweatherRequest(context.auth as unknown as string, `/weather?${params}`)
  },
})

const getForecastAction = createAction({
  name: 'get_forecast',
  displayName: 'Get 5-Day Forecast',
  description: 'Get a 5-day weather forecast with data in 3-hour intervals',
  requireAuth: true,
  props: {
    city: Property.ShortText({ displayName: 'City Name', description: 'City name (e.g. London). Use this OR lat/lon, not both.', required: false }),
    lat: Property.Number({ displayName: 'Latitude', description: 'Latitude coordinate. Use with Longitude.', required: false }),
    lon: Property.Number({ displayName: 'Longitude', description: 'Longitude coordinate. Use with Latitude.', required: false }),
    units: Property.StaticDropdown({
      displayName: 'Units', required: false,
      options: {
        options: [
          { label: 'Standard (Kelvin)', value: 'standard' },
          { label: 'Metric (Celsius)', value: 'metric' },
          { label: 'Imperial (Fahrenheit)', value: 'imperial' },
        ],
      },
    }),
    cnt: Property.Number({ displayName: 'Count', description: 'Number of timestamps to return (max 40, default: all)', required: false }),
    lang: Property.ShortText({ displayName: 'Language', description: 'Language code for weather description (e.g. en, es, fr)', required: false }),
  },
  async run(context) {
    const { city, lat, lon, units, cnt, lang } = context.propsValue as unknown as {
      city?: string; lat?: number; lon?: number; units?: string; cnt?: number; lang?: string
    }
    const params = new URLSearchParams()
    if (city) {
      params.set('q', city)
    } else if (lat !== undefined && lon !== undefined) {
      params.set('lat', String(lat))
      params.set('lon', String(lon))
    } else {
      throw new Error('Either city name or lat/lon coordinates must be provided.')
    }
    if (units) params.set('units', units)
    if (cnt !== undefined) params.set('cnt', String(cnt))
    if (lang) params.set('lang', lang)
    return openweatherRequest(context.auth as unknown as string, `/forecast?${params}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the OpenWeatherMap API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /weather)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return openweatherRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

export const openweather = createPiece({
  displayName: 'OpenWeather',
  description: 'Global weather data API providing current conditions and forecasts',
  logoUrl: 'https://weavz.io/integrations/openweather.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your OpenWeatherMap API key. Find it in your OpenWeatherMap account under API Keys.',
    required: true,
  }),
  actions: [getCurrentWeatherAction, getForecastAction, customApiCallAction],
  triggers: [],
})
