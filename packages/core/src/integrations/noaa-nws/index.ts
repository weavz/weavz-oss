import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.weather.gov'
const USER_AGENT = 'Weavz NOAA NWS integration (https://weavz.io)'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function clean(values: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => hasValue(value)))
}

function appendQuery(path: string, params?: JsonObject): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params ?? {})) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      for (const item of value) if (hasValue(item)) query.append(key, String(item))
      continue
    }
    query.set(key, String(value))
  }
  const qs = query.toString()
  return qs ? `${path}?${qs}` : path
}

async function nwsRequest(path: string, params?: JsonObject): Promise<unknown> {
  const response = await fetch(`${BASE_URL}${appendQuery(path, params)}`, {
    headers: {
      Accept: 'application/geo+json, application/json',
      'User-Agent': USER_AGENT,
    },
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`NOAA/NWS API error (${response.status}): ${text || response.statusText}`)
  return data
}

function records(data: unknown): JsonObject[] {
  if (Array.isArray(data)) return data as JsonObject[]
  if (!data || typeof data !== 'object') return []
  const object = data as JsonObject
  if (Array.isArray(object.features)) return object.features as JsonObject[]
  if (Array.isArray(object.observationStations)) return object.observationStations.map(id => ({ id }))
  if (Array.isArray(object['@graph'])) return object['@graph'] as JsonObject[]
  return []
}

function recordId(record: JsonObject): string {
  const properties = record.properties && typeof record.properties === 'object' ? record.properties as JsonObject : {}
  return String(record.id ?? properties.id ?? properties['@id'] ?? properties.event ?? '')
}

const stateProp = Property.ShortText({ displayName: 'State or Area', description: 'Optional two-letter state/area code such as CA, TX, or PR.', required: false })
const zoneProp = Property.ShortText({ displayName: 'Zone ID', description: 'Optional NWS zone ID such as CAC045 or WAZ558.', required: false })

const getPointMetadataAction = createAction({
  name: 'get_point_metadata',
  displayName: 'Get Point Metadata',
  description: 'Resolve latitude/longitude to NWS grid, forecast office, forecast URLs, zones, and stations.',
  requireAuth: false,
  props: {
    latitude: Property.ShortText({ displayName: 'Latitude', required: true }),
    longitude: Property.ShortText({ displayName: 'Longitude', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return nwsRequest(`/points/${encodeURIComponent(String(props.latitude))},${encodeURIComponent(String(props.longitude))}`)
  },
})

const getForecastAction = createAction({
  name: 'get_forecast',
  displayName: 'Get Forecast',
  description: 'Get the NWS forecast or hourly forecast for a latitude/longitude point.',
  requireAuth: false,
  props: {
    latitude: Property.ShortText({ displayName: 'Latitude', required: true }),
    longitude: Property.ShortText({ displayName: 'Longitude', required: true }),
    forecastType: Property.StaticDropdown({
      displayName: 'Forecast Type',
      required: false,
      defaultValue: 'forecast',
      options: { options: [{ label: 'Period forecast', value: 'forecast' }, { label: 'Hourly forecast', value: 'forecastHourly' }] },
    }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const point = await nwsRequest(`/points/${encodeURIComponent(String(props.latitude))},${encodeURIComponent(String(props.longitude))}`) as JsonObject
    const properties = point.properties && typeof point.properties === 'object' ? point.properties as JsonObject : {}
    const url = properties[String(props.forecastType ?? 'forecast')]
    if (typeof url !== 'string') throw new Error('NWS point response did not include the requested forecast URL.')
    const parsed = new URL(url)
    return nwsRequest(`${parsed.pathname}${parsed.search}`)
  },
})

const listAlertsAction = createAction({
  name: 'list_alerts',
  displayName: 'List Alerts',
  description: 'List active or historical weather alerts with explicit state, zone, status, event, and urgency filters.',
  requireAuth: false,
  props: {
    activeOnly: Property.Checkbox({ displayName: 'Active Only', required: false, defaultValue: true }),
    area: stateProp,
    zone: zoneProp,
    status: Property.ShortText({ displayName: 'Status', description: 'Optional status such as actual, exercise, system, test, or draft.', required: false }),
    message_type: Property.ShortText({ displayName: 'Message Type', description: 'Optional message type such as alert, update, or cancel.', required: false }),
    event: Property.ShortText({ displayName: 'Event', description: 'Optional event name such as Flood Warning.', required: false }),
    urgency: Property.ShortText({ displayName: 'Urgency', description: 'Optional urgency such as Immediate, Expected, Future, or Past.', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return nwsRequest(props.activeOnly === false ? '/alerts' : '/alerts/active', clean({
      area: props.area,
      zone: props.zone,
      status: props.status,
      message_type: props.message_type,
      event: props.event,
      urgency: props.urgency,
      limit: props.limit ?? 50,
    }))
  },
})

const getAlertAction = createAction({
  name: 'get_alert',
  displayName: 'Get Alert',
  description: 'Get a weather alert by NWS alert ID.',
  requireAuth: false,
  props: { alertId: Property.ShortText({ displayName: 'Alert ID', required: true }) },
  async run(context) {
    const props = context.propsValue as JsonObject
    return nwsRequest(`/alerts/${encodeURIComponent(String(props.alertId))}`)
  },
})

const listStationsAction = createAction({
  name: 'list_stations',
  displayName: 'List Observation Stations',
  description: 'List NWS observation stations by state or near a latitude/longitude point.',
  requireAuth: false,
  props: {
    state: stateProp,
    latitude: Property.ShortText({ displayName: 'Latitude', description: 'Optional latitude for point-based station lookup.', required: false }),
    longitude: Property.ShortText({ displayName: 'Longitude', description: 'Optional longitude for point-based station lookup.', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.latitude && props.longitude) {
      return nwsRequest(`/points/${encodeURIComponent(String(props.latitude))},${encodeURIComponent(String(props.longitude))}/stations`)
    }
    return nwsRequest('/stations', clean({ state: props.state, limit: props.limit ?? 100 }))
  },
})

const listStationObservationsAction = createAction({
  name: 'list_station_observations',
  displayName: 'List Station Observations',
  description: 'List observations for a station with optional ISO start/end time bounds.',
  requireAuth: false,
  props: {
    stationId: Property.ShortText({ displayName: 'Station ID', description: 'NWS station identifier such as KSFO.', required: true }),
    start: Property.ShortText({ displayName: 'Start Time', description: 'Optional ISO timestamp.', required: false }),
    end: Property.ShortText({ displayName: 'End Time', description: 'Optional ISO timestamp.', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return nwsRequest(`/stations/${encodeURIComponent(String(props.stationId))}/observations`, clean({
      start: props.start,
      end: props.end,
      limit: props.limit ?? 50,
    }))
  },
})

const newActiveAlertsTrigger = createTrigger({
  name: 'new_active_alerts',
  displayName: 'New Active Alerts',
  description: 'Triggers when new active NWS alerts appear for the configured state, zone, event, or urgency filters after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: false,
  props: {
    area: stateProp,
    zone: zoneProp,
    event: Property.ShortText({ displayName: 'Event', required: false }),
    urgency: Property.ShortText({ displayName: 'Urgency', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  sampleData: { id: 'urn:oid:example', properties: { event: 'Flood Warning', areaDesc: 'Example County' } },
  async onEnable(context) {
    const props = context.propsValue as JsonObject
    const data = await nwsRequest('/alerts/active', clean({ area: props.area, zone: props.zone, event: props.event, urgency: props.urgency, limit: props.limit ?? 50 }))
    await context.store.put('seenIds', records(data).map(recordId).filter(Boolean))
  },
  async onDisable(context) {
    await context.store.put('seenIds', [])
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const data = await nwsRequest('/alerts/active', clean({ area: props.area, zone: props.zone, event: props.event, urgency: props.urgency, limit: props.limit ?? 50 }))
    const items = records(data)
    const seen = new Set((await context.store.get('seenIds') as string[] | undefined) ?? [])
    const ids = items.map(recordId).filter(Boolean)
    await context.store.put('seenIds', ids)
    return items.filter(item => !seen.has(recordId(item)))
  },
})

export const noaaNws = createPiece({
  displayName: 'NOAA National Weather Service',
  description: 'Weather.gov forecasts, active alerts, stations, and observations from the U.S. National Weather Service.',
  logoUrl: 'https://weavz.io/integrations/noaa-nws.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.None(),
  actions: [getPointMetadataAction, getForecastAction, listAlertsAction, getAlertAction, listStationsAction, listStationObservationsAction],
  triggers: [newActiveAlertsTrigger],
})
