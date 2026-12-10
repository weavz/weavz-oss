import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://weather.visualcrossing.com/VisualCrossingWebServices/rest/services/timeline'
const DEFAULT_TIMELINE_INCLUDE = 'days,current'
const CSV_INCLUDE_SECTIONS = new Set(['days', 'hours', 'alerts', 'events', 'current'])

type QueryValue = string | number | boolean | undefined

function assertDate(value: string | undefined, fieldName: string): void {
  if (value !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error(`${fieldName} must be in yyyy-MM-dd format.`)
  }
}

function appendQuery(params: URLSearchParams, values: Record<string, QueryValue>): void {
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && value !== '') {
      params.set(key, String(value))
    }
  }
}

function normalizeCsv(value: string | undefined): string | undefined {
  if (!value) return undefined
  const normalized = value.split(',').map(part => part.trim()).filter(Boolean).join(',')
  return normalized || undefined
}

function assertCsvIncludeSections(include: string): void {
  const invalidSections = include
    .split(',')
    .map(section => section.trim().toLowerCase())
    .filter(section => section && !CSV_INCLUDE_SECTIONS.has(section))

  if (invalidSections.length > 0) {
    throw new Error(
      `CSV content type supports only include sections: days, hours, alerts, events, current. Unsupported: ${invalidSections.join(', ')}.`,
    )
  }
}

async function parseResponse(response: Response, providerName: string): Promise<unknown> {
  const text = await response.text()
  const contentType = response.headers.get('content-type') || ''
  let data: unknown = text

  if (text && contentType.includes('application/json')) {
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

async function visualCrossingRequest(
  apiKey: string,
  pathSegments: string[],
  query: Record<string, QueryValue>,
): Promise<unknown> {
  const path = pathSegments.map(segment => encodeURIComponent(segment)).join('/')
  const params = new URLSearchParams({ key: apiKey })
  appendQuery(params, query)

  const response = await fetch(`${BASE_URL}/${path}?${params.toString()}`, {
    method: 'GET',
    headers: { Accept: 'application/json, text/csv;q=0.9, text/plain;q=0.8' },
  })

  return parseResponse(response, 'Visual Crossing Weather')
}

const location = Property.ShortText({
  displayName: 'Location',
  description: 'Address, city, ZIP/postal code, location ID, or latitude,longitude.',
  required: true,
})

const unitGroup = Property.StaticDropdown({
  displayName: 'Unit Group',
  description: 'Measurement units to return. Defaults to metric.',
  required: false,
  defaultValue: 'metric',
  options: {
    options: [
      { label: 'Metric', value: 'metric' },
      { label: 'US', value: 'us' },
      { label: 'UK', value: 'uk' },
      { label: 'Base', value: 'base' },
    ],
  },
})

const language = Property.ShortText({
  displayName: 'Language',
  description: 'Optional language code such as en, es, fr, de, ja, or zh.',
  required: false,
})

const elements = Property.ShortText({
  displayName: 'Elements',
  description: 'Optional comma-separated weather elements to include, such as tempmax,tempmin,temp,humidity,precip.',
  required: false,
})

const options = Property.ShortText({
  displayName: 'Options',
  description: 'Optional comma-separated options such as nonulls.',
  required: false,
})

const timezone = Property.ShortText({
  displayName: 'Timezone',
  description: 'Optional timezone for input and result dates. Use Z for UTC or an IANA timezone.',
  required: false,
})

const getWeatherTimelineAction = createAction({
  name: 'get_weather_timeline',
  displayName: 'Get Weather Timeline',
  description: 'Get Visual Crossing Timeline weather data for a location and optional date or date range.',
  requireAuth: true,
  props: {
    location,
    startDate: Property.ShortText({
      displayName: 'Start Date or Period',
      description: 'Optional yyyy-MM-dd date or supported dynamic period such as today, yesterday, or last30days.',
      required: false,
    }),
    endDate: Property.ShortText({
      displayName: 'End Date',
      description: 'Optional yyyy-MM-dd end date for a date range.',
      required: false,
    }),
    unitGroup,
    include: Property.ShortText({
      displayName: 'Include Sections',
      description: 'Comma-separated sections such as days,current,alerts. Defaults to days,current to avoid hourly data.',
      required: false,
      defaultValue: DEFAULT_TIMELINE_INCLUDE,
    }),
    elements,
    lang: language,
    options,
    timezone,
    contentType: Property.StaticDropdown({
      displayName: 'Content Type',
      description: 'Response format. JSON is recommended for agents.',
      required: false,
      defaultValue: 'json',
      options: {
        options: [
          { label: 'JSON', value: 'json' },
          { label: 'Flat JSON', value: 'flatjson' },
          { label: 'CSV', value: 'csv' },
        ],
      },
    }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      location: string
      startDate?: string
      endDate?: string
      unitGroup?: string
      include?: string
      elements?: string
      lang?: string
      options?: string
      timezone?: string
      contentType?: string
    }

    const path = [props.location]
    if (props.startDate) path.push(props.startDate)
    if (props.endDate) path.push(props.endDate)

    const contentType = props.contentType ?? 'json'
    const include = normalizeCsv(props.include)?.toLowerCase() ?? DEFAULT_TIMELINE_INCLUDE
    if (contentType === 'csv') assertCsvIncludeSections(include)

    return visualCrossingRequest(context.auth as unknown as string, path, {
      unitGroup: props.unitGroup ?? 'metric',
      include,
      elements: normalizeCsv(props.elements),
      lang: props.lang,
      options: normalizeCsv(props.options),
      timezone: props.timezone,
      contentType,
    })
  },
})

const getCurrentConditionsAction = createAction({
  name: 'get_current_conditions',
  displayName: 'Get Current Conditions',
  description: 'Get current weather conditions for a location using the Timeline API.',
  requireAuth: true,
  props: {
    location,
    unitGroup,
    elements,
    lang: language,
    options,
    timezone,
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      location: string
      unitGroup?: string
      elements?: string
      lang?: string
      options?: string
      timezone?: string
    }

    return visualCrossingRequest(context.auth as unknown as string, [props.location], {
      unitGroup: props.unitGroup ?? 'metric',
      include: 'current',
      elements: normalizeCsv(props.elements),
      lang: props.lang,
      options: normalizeCsv(props.options),
      timezone: props.timezone,
      contentType: 'json',
    })
  },
})

const getForecastAction = createAction({
  name: 'get_forecast',
  displayName: 'Get Forecast',
  description: 'Get forecast data for a location. Leave dates empty for Visual Crossing’s default 15-day forecast.',
  requireAuth: true,
  props: {
    location,
    startDate: Property.ShortText({
      displayName: 'Start Date',
      description: 'Optional forecast start date in yyyy-MM-dd format. Leave empty for the provider default.',
      required: false,
    }),
    endDate: Property.ShortText({
      displayName: 'End Date',
      description: 'Optional forecast end date in yyyy-MM-dd format.',
      required: false,
    }),
    includeHourly: Property.Checkbox({
      displayName: 'Include Hourly Data',
      required: false,
      defaultValue: false,
    }),
    includeCurrent: Property.Checkbox({
      displayName: 'Include Current Conditions',
      required: false,
      defaultValue: true,
    }),
    includeAlerts: Property.Checkbox({
      displayName: 'Include Alerts',
      required: false,
      defaultValue: false,
    }),
    unitGroup,
    elements,
    lang: language,
    options,
    timezone,
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      location: string
      startDate?: string
      endDate?: string
      includeHourly?: boolean
      includeCurrent?: boolean
      includeAlerts?: boolean
      unitGroup?: string
      elements?: string
      lang?: string
      options?: string
      timezone?: string
    }

    assertDate(props.startDate, 'Start Date')
    assertDate(props.endDate, 'End Date')

    const include = ['days']
    if (props.includeHourly) include.push('hours')
    if (props.includeCurrent !== false) include.push('current')
    if (props.includeAlerts) include.push('alerts')

    const path = [props.location]
    if (props.startDate) path.push(props.startDate)
    if (props.endDate) path.push(props.endDate)

    return visualCrossingRequest(context.auth as unknown as string, path, {
      unitGroup: props.unitGroup ?? 'metric',
      include: include.join(','),
      elements: normalizeCsv(props.elements),
      lang: props.lang,
      options: normalizeCsv(props.options),
      timezone: props.timezone,
      contentType: 'json',
    })
  },
})

const getHistoricalWeatherAction = createAction({
  name: 'get_historical_weather',
  displayName: 'Get Historical Weather',
  description: 'Get historical daily or hourly weather data for a location and date range.',
  requireAuth: true,
  props: {
    location,
    startDate: Property.ShortText({
      displayName: 'Start Date',
      description: 'Historical start date in yyyy-MM-dd format.',
      required: true,
    }),
    endDate: Property.ShortText({
      displayName: 'End Date',
      description: 'Optional historical end date in yyyy-MM-dd format. Leave empty for a single day.',
      required: false,
    }),
    includeHourly: Property.Checkbox({
      displayName: 'Include Hourly Data',
      required: false,
      defaultValue: false,
    }),
    includeAlerts: Property.Checkbox({
      displayName: 'Include Alerts',
      required: false,
      defaultValue: false,
    }),
    unitGroup,
    elements,
    lang: language,
    options,
    timezone,
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      location: string
      startDate: string
      endDate?: string
      includeHourly?: boolean
      includeAlerts?: boolean
      unitGroup?: string
      elements?: string
      lang?: string
      options?: string
      timezone?: string
    }

    assertDate(props.startDate, 'Start Date')
    assertDate(props.endDate, 'End Date')

    const include = ['days']
    if (props.includeHourly) include.push('hours')
    if (props.includeAlerts) include.push('alerts')

    const path = [props.location, props.startDate]
    if (props.endDate) path.push(props.endDate)

    return visualCrossingRequest(context.auth as unknown as string, path, {
      unitGroup: props.unitGroup ?? 'metric',
      include: include.join(','),
      elements: normalizeCsv(props.elements),
      lang: props.lang,
      options: normalizeCsv(props.options),
      timezone: props.timezone,
      contentType: 'json',
    })
  },
})

export const visualCrossing = createPiece({
  displayName: 'Visual Crossing Weather',
  description: 'Visual Crossing Timeline weather data for forecasts, current conditions, and historical weather.',
  logoUrl: 'https://weavz.io/integrations/visual-crossing.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Visual Crossing Weather API key from your account.',
    required: true,
  }),
  actions: [
    getCurrentConditionsAction,
    getForecastAction,
    getHistoricalWeatherAction,
    getWeatherTimelineAction,
  ],
  triggers: [],
})
