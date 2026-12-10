import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://www.airnowapi.org/aq'

const auth = PieceAuth.SecretText({
  displayName: 'API Key',
  description: 'AirNow API key. Sent as the API_KEY query parameter.',
  required: true,
})

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function clean(values: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => hasValue(value)))
}

function appendQuery(path: string, params: JsonObject): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (hasValue(value)) query.set(key, String(value))
  }
  return `${path}?${query.toString()}`
}

async function airnowRequest(authValue: unknown, path: string, params: JsonObject): Promise<unknown> {
  const response = await fetch(`${BASE_URL}${appendQuery(path, { ...params, format: 'application/json', API_KEY: secretTextValue(authValue, 'AirNow API key') })}`, {
    headers: { Accept: 'application/json' },
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`AirNow API error (${response.status}): ${text || response.statusText}`)
  return data
}

function rows(data: unknown): JsonObject[] {
  return Array.isArray(data) ? data as JsonObject[] : []
}

function maxAqi(data: unknown): number | undefined {
  let max: number | undefined
  for (const row of rows(data)) {
    const value = row.AQI ?? row.aqi
    if (typeof value !== 'number') continue
    max = max === undefined ? value : Math.max(max, value)
  }
  return max
}

const distanceProp = Property.Number({ displayName: 'Distance Miles', required: false, defaultValue: 25 })

const getForecastByLocationAction = createAction({
  name: 'get_forecast_by_location',
  displayName: 'Get Forecast by Location',
  description: 'Get current AirNow forecast AQI values by latitude/longitude, zip code, or reporting area.',
  requireAuth: true,
  props: {
    latitude: Property.ShortText({ displayName: 'Latitude', required: false }),
    longitude: Property.ShortText({ displayName: 'Longitude', required: false }),
    zipCode: Property.ShortText({ displayName: 'ZIP Code', required: false }),
    reportingArea: Property.ShortText({ displayName: 'Reporting Area', required: false }),
    stateCode: Property.ShortText({ displayName: 'State Code', required: false }),
    date: Property.ShortText({ displayName: 'Forecast Date', description: 'Optional YYYY-MM-DD date.', required: false }),
    distance: distanceProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const path = props.zipCode ? '/forecast/zipCode/' : props.reportingArea ? '/forecast/area/' : '/forecast/latLong/'
    return airnowRequest(context.auth, path, clean({
      latitude: props.latitude,
      longitude: props.longitude,
      zipCode: props.zipCode,
      reportingArea: props.reportingArea,
      stateCode: props.stateCode,
      date: props.date,
      distance: props.distance ?? 25,
    }))
  },
})

const getCurrentObservationAction = createAction({
  name: 'get_current_observation',
  displayName: 'Get Current Observation',
  description: 'Get current AirNow AQI observations by latitude/longitude, zip code, or reporting area.',
  requireAuth: true,
  props: {
    latitude: Property.ShortText({ displayName: 'Latitude', required: false }),
    longitude: Property.ShortText({ displayName: 'Longitude', required: false }),
    zipCode: Property.ShortText({ displayName: 'ZIP Code', required: false }),
    reportingArea: Property.ShortText({ displayName: 'Reporting Area', required: false }),
    stateCode: Property.ShortText({ displayName: 'State Code', required: false }),
    distance: distanceProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const path = props.zipCode ? '/observation/zipCode/current/' : props.reportingArea ? '/observation/area/current/' : '/observation/latLong/current/'
    return airnowRequest(context.auth, path, clean({
      latitude: props.latitude,
      longitude: props.longitude,
      zipCode: props.zipCode,
      reportingArea: props.reportingArea,
      stateCode: props.stateCode,
      distance: props.distance ?? 25,
    }))
  },
})

const getHistoricalObservationsAction = createAction({
  name: 'get_historical_observations',
  displayName: 'Get Historical Observations',
  description: 'Get AirNow historical AQI observations by state or reporting area and date.',
  requireAuth: true,
  props: {
    stateCode: Property.ShortText({ displayName: 'State Code', required: true }),
    date: Property.ShortText({ displayName: 'Date', description: 'YYYY-MM-DD.', required: true }),
    reportingArea: Property.ShortText({ displayName: 'Reporting Area', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return airnowRequest(context.auth, '/observation/area/historical/', clean({
      stateCode: props.stateCode,
      date: props.date,
      reportingArea: props.reportingArea,
    }))
  },
})

const getHourlyMonitoringByBoundingBoxAction = createAction({
  name: 'get_hourly_monitoring_by_bbox',
  displayName: 'Get Hourly Monitoring by Bounding Box',
  description: 'Get hourly AirNow monitoring-site AQI or concentration data for a geographic bounding box.',
  requireAuth: true,
  props: {
    bbox: Property.ShortText({ displayName: 'Bounding Box', description: 'minX,minY,maxX,maxY.', required: true }),
    parameters: Property.ShortText({ displayName: 'Parameters', description: 'Comma-separated parameters such as OZONE,PM25,PM10.', required: false }),
    startDate: Property.ShortText({ displayName: 'Start DateTime', description: 'YYYY-MM-DDTHH.', required: true }),
    endDate: Property.ShortText({ displayName: 'End DateTime', description: 'YYYY-MM-DDTHH.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return airnowRequest(context.auth, '/observation/monitoringSite/hourly/', clean({
      BBOX: props.bbox,
      parameters: props.parameters,
      startDate: props.startDate,
      endDate: props.endDate,
    }))
  },
})

const aqiThresholdTrigger = createTrigger({
  name: 'aqi_threshold',
  displayName: 'AQI Threshold Met',
  description: 'Triggers when the maximum current AirNow AQI for the selected location crosses a threshold.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    latitude: Property.ShortText({ displayName: 'Latitude', required: false }),
    longitude: Property.ShortText({ displayName: 'Longitude', required: false }),
    zipCode: Property.ShortText({ displayName: 'ZIP Code', required: false }),
    distance: distanceProp,
    threshold: Property.Number({ displayName: 'AQI Threshold', required: true }),
  },
  sampleData: [{ ParameterName: 'PM2.5', AQI: 101, Category: { Name: 'Unhealthy for Sensitive Groups' } }],
  async onEnable(context) {
    await context.store.put('wasMet', false)
  },
  async onDisable(context) {
    await context.store.put('wasMet', false)
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const path = props.zipCode ? '/observation/zipCode/current/' : '/observation/latLong/current/'
    const data = await airnowRequest(context.auth, path, clean({
      latitude: props.latitude,
      longitude: props.longitude,
      zipCode: props.zipCode,
      distance: props.distance ?? 25,
    }))
    const value = maxAqi(data)
    if (value === undefined) return []
    const met = value >= Number(props.threshold)
    const wasMet = await context.store.get('wasMet') as boolean | undefined
    await context.store.put('wasMet', met)
    return met && !wasMet ? [data] : []
  },
})

export const airnow = createPiece({
  displayName: 'AirNow',
  description: 'AirNow AQI forecasts, current observations, and monitoring-site air quality data.',
  logoUrl: 'https://weavz.io/integrations/airnow.svg',
  authors: [],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE],
  auth,
  actions: [getForecastByLocationAction, getCurrentObservationAction, getHistoricalObservationsAction, getHourlyMonitoringByBoundingBoxAction],
  triggers: [aqiThresholdTrigger],
})
