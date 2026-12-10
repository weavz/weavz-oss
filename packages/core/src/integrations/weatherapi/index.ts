import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://api.weatherapi.com/v1'

type QueryValue = string | number | boolean | undefined

function assertDate(value: string | undefined, fieldName: string): void {
  if (value !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error(`${fieldName} must be in yyyy-MM-dd format.`)
  }
}

function assertRange(value: number | undefined, fieldName: string, min: number, max: number): void {
  if (value !== undefined && (value < min || value > max)) {
    throw new Error(`${fieldName} must be between ${min} and ${max}.`)
  }
}

function appendQuery(params: URLSearchParams, values: Record<string, QueryValue>): void {
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && value !== '') {
      params.set(key, String(value))
    }
  }
}

function yesNo(value: boolean | undefined): 'yes' | 'no' | undefined {
  if (value === undefined) return undefined
  return value ? 'yes' : 'no'
}

async function parseResponse(response: Response, providerName: string): Promise<unknown> {
  const text = await response.text()
  let data: unknown = text

  if (text) {
    try {
      data = JSON.parse(text)
    } catch {
      data = text
    }
  }

  if (!response.ok) {
    const detail = typeof data === 'string' ? data : JSON.stringify(data)
    throw new Error(`${providerName} API error (${response.status}): ${detail}`)
  }

  return data
}

async function weatherapiRequest(apiKey: string, method: string, query: Record<string, QueryValue>): Promise<unknown> {
  const params = new URLSearchParams({ key: apiKey })
  appendQuery(params, query)

  const response = await fetch(`${BASE_URL}/${method}.json?${params.toString()}`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  })

  return parseResponse(response, 'WeatherAPI.com')
}

const locationQuery = Property.ShortText({
  displayName: 'Location Query',
  description: 'City, postcode, IP address, airport code, latitude/longitude pair, auto:ip, or id:<location id>.',
  required: true,
})

const language = Property.ShortText({
  displayName: 'Language',
  description: 'Optional WeatherAPI language code such as en, es, fr, de, ja, or zh.',
  required: false,
})

const includeAirQuality = Property.Checkbox({
  displayName: 'Include Air Quality',
  description: 'Request air quality data when available on your WeatherAPI.com plan.',
  required: false,
  defaultValue: false,
})

const includePollen = Property.Checkbox({
  displayName: 'Include Pollen',
  description: 'Request pollen data when available on your WeatherAPI.com plan.',
  required: false,
  defaultValue: false,
})

const hour = Property.Number({
  displayName: 'Hour',
  description: 'Optional local hour to return, from 0 to 23.',
  required: false,
})

const searchLocationsAction = createAction({
  name: 'search_locations',
  displayName: 'Search Locations',
  description: 'Search WeatherAPI.com location matches for a city, town, postcode, airport code, IP address, or coordinate query.',
  requireAuth: true,
  props: {
    query: Property.ShortText({
      displayName: 'Search Query',
      description: 'Location search text such as Lond, Paris, 10001, iata:DXB, or 48.8567,2.3508.',
      required: true,
    }),
  },
  async run(context) {
    const { query } = context.propsValue as unknown as { query: string }
    return weatherapiRequest(context.auth as unknown as string, 'search', { q: query })
  },
})

const getCurrentWeatherAction = createAction({
  name: 'get_current_weather',
  displayName: 'Get Current Weather',
  description: 'Get current weather conditions for a location.',
  requireAuth: true,
  props: {
    q: locationQuery,
    includeAirQuality,
    includePollen,
    lang: language,
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      q: string
      includeAirQuality?: boolean
      includePollen?: boolean
      lang?: string
    }

    return weatherapiRequest(context.auth as unknown as string, 'current', {
      q: props.q,
      aqi: yesNo(props.includeAirQuality),
      pollen: yesNo(props.includePollen),
      lang: props.lang,
    })
  },
})

const getForecastAction = createAction({
  name: 'get_forecast',
  displayName: 'Get Forecast',
  description: 'Get a daily and hourly forecast for a location, optionally including alerts, air quality, and pollen data.',
  requireAuth: true,
  props: {
    q: locationQuery,
    days: Property.Number({
      displayName: 'Days',
      description: 'Number of forecast days to return, from 1 to 14. Defaults to 3.',
      required: false,
      defaultValue: 3,
    }),
    hour,
    includeAlerts: Property.Checkbox({
      displayName: 'Include Alerts',
      description: 'Request weather alerts when available.',
      required: false,
      defaultValue: false,
    }),
    includeAirQuality,
    includePollen,
    lang: language,
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      q: string
      days?: number
      hour?: number
      includeAlerts?: boolean
      includeAirQuality?: boolean
      includePollen?: boolean
      lang?: string
    }

    assertRange(props.days, 'Days', 1, 14)
    assertRange(props.hour, 'Hour', 0, 23)

    return weatherapiRequest(context.auth as unknown as string, 'forecast', {
      q: props.q,
      days: props.days ?? 3,
      hour: props.hour,
      alerts: yesNo(props.includeAlerts),
      aqi: yesNo(props.includeAirQuality),
      pollen: yesNo(props.includePollen),
      lang: props.lang,
    })
  },
})

const getHistoryAction = createAction({
  name: 'get_history',
  displayName: 'Get Historical Weather',
  description: 'Get historical weather for a location and date. Date ranges require a WeatherAPI.com Pro plan or above.',
  requireAuth: true,
  props: {
    q: locationQuery,
    date: Property.ShortText({
      displayName: 'Start Date',
      description: 'Historical date in yyyy-MM-dd format. WeatherAPI.com supports history from 2010-01-01.',
      required: true,
    }),
    endDate: Property.ShortText({
      displayName: 'End Date',
      description: 'Optional end date in yyyy-MM-dd format. Ranges are plan-gated and limited by WeatherAPI.com.',
      required: false,
    }),
    hour,
    includeAirQuality,
    includePollen,
    lang: language,
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      q: string
      date: string
      endDate?: string
      hour?: number
      includeAirQuality?: boolean
      includePollen?: boolean
      lang?: string
    }

    assertDate(props.date, 'Start Date')
    assertDate(props.endDate, 'End Date')
    assertRange(props.hour, 'Hour', 0, 23)

    return weatherapiRequest(context.auth as unknown as string, 'history', {
      q: props.q,
      dt: props.date,
      end_dt: props.endDate,
      hour: props.hour,
      aqi: yesNo(props.includeAirQuality),
      pollen: yesNo(props.includePollen),
      lang: props.lang,
    })
  },
})

const getTimezoneAction = createAction({
  name: 'get_timezone',
  displayName: 'Get Timezone',
  description: 'Get timezone and local time information for a location.',
  requireAuth: true,
  props: {
    q: locationQuery,
  },
  async run(context) {
    const { q } = context.propsValue as unknown as { q: string }
    return weatherapiRequest(context.auth as unknown as string, 'timezone', { q })
  },
})

const getAstronomyAction = createAction({
  name: 'get_astronomy',
  displayName: 'Get Astronomy',
  description: 'Get sunrise, sunset, moonrise, moonset, moon phase, and related astronomy data for a location.',
  requireAuth: true,
  props: {
    q: locationQuery,
    date: Property.ShortText({
      displayName: 'Date',
      description: 'Optional date in yyyy-MM-dd format. Leave empty for the provider default.',
      required: false,
    }),
  },
  async run(context) {
    const { q, date } = context.propsValue as unknown as { q: string; date?: string }
    assertDate(date, 'Date')
    return weatherapiRequest(context.auth as unknown as string, 'astronomy', { q, dt: date })
  },
})

export const weatherapi = createPiece({
  displayName: 'WeatherAPI.com',
  description: 'WeatherAPI.com weather and geolocation data for current conditions, forecasts, history, timezone, and astronomy.',
  logoUrl: 'https://weavz.io/integrations/weatherapi.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your WeatherAPI.com API key from your account dashboard.',
    required: true,
  }),
  actions: [
    searchLocationsAction,
    getCurrentWeatherAction,
    getForecastAction,
    getHistoryAction,
    getTimezoneAction,
    getAstronomyAction,
  ],
  triggers: [],
})
