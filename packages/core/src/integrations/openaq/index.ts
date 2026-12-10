import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.openaq.org/v3'

const auth = PieceAuth.SecretText({
  displayName: 'API Key',
  description: 'OpenAQ API key from OpenAQ Explorer. Sent as the X-API-Key header.',
  required: true,
})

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
    query.set(key, String(value))
  }
  const qs = query.toString()
  return qs ? `${path}?${qs}` : path
}

async function openaqRequest(authValue: unknown, path: string, params?: JsonObject): Promise<unknown> {
  const response = await fetch(`${BASE_URL}${appendQuery(path, params)}`, {
    headers: {
      Accept: 'application/json',
      'X-API-Key': secretTextValue(authValue, 'OpenAQ API key'),
    },
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`OpenAQ API error (${response.status}): ${text || response.statusText}`)
  return data
}

function results(data: unknown): JsonObject[] {
  if (!data || typeof data !== 'object') return []
  const value = (data as JsonObject).results
  return Array.isArray(value) ? value as JsonObject[] : []
}

function latestKey(item: JsonObject): string {
  const datetime = item.datetime && typeof item.datetime === 'object' ? item.datetime as JsonObject : {}
  return String(item.id ?? datetime.utc ?? datetime.local ?? '')
}

const paginationProps = {
  limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
  page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
}

const listLocationsAction = createAction({
  name: 'list_locations',
  displayName: 'List Locations',
  description: 'List OpenAQ monitoring locations with country, coordinates, bounding box, and parameter filters.',
  requireAuth: true,
  props: {
    countries_id: Property.Number({ displayName: 'Country ID', required: false }),
    providers_id: Property.Number({ displayName: 'Provider ID', required: false }),
    parameters_id: Property.Number({ displayName: 'Parameter ID', required: false }),
    coordinates: Property.ShortText({ displayName: 'Coordinates', description: 'Optional lat,lon center point.', required: false }),
    radius: Property.Number({ displayName: 'Radius Meters', required: false }),
    bbox: Property.ShortText({ displayName: 'Bounding Box', description: 'Optional minLon,minLat,maxLon,maxLat.', required: false }),
    isMonitor: Property.Checkbox({ displayName: 'Monitoring Station Only', required: false }),
    ...paginationProps,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return openaqRequest(context.auth, '/locations', clean({
      countries_id: props.countries_id,
      providers_id: props.providers_id,
      parameters_id: props.parameters_id,
      coordinates: props.coordinates,
      radius: props.radius,
      bbox: props.bbox,
      isMonitor: props.isMonitor,
      limit: props.limit ?? 100,
      page: props.page ?? 1,
    }))
  },
})

const getLocationAction = createAction({
  name: 'get_location',
  displayName: 'Get Location',
  description: 'Get OpenAQ monitoring location details by location ID.',
  requireAuth: true,
  props: { locationId: Property.ShortText({ displayName: 'Location ID', required: true }) },
  async run(context) {
    const props = context.propsValue as JsonObject
    return openaqRequest(context.auth, `/locations/${encodeURIComponent(String(props.locationId))}`)
  },
})

const getLocationLatestAction = createAction({
  name: 'get_location_latest',
  displayName: 'Get Location Latest',
  description: 'Get the latest measurements for a location.',
  requireAuth: true,
  props: {
    locationId: Property.ShortText({ displayName: 'Location ID', required: true }),
    parameters_id: Property.Number({ displayName: 'Parameter ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return openaqRequest(context.auth, `/locations/${encodeURIComponent(String(props.locationId))}/latest`, clean({
      parameters_id: props.parameters_id,
    }))
  },
})

const listSensorMeasurementsAction = createAction({
  name: 'list_sensor_measurements',
  displayName: 'List Sensor Measurements',
  description: 'List raw OpenAQ sensor measurements with explicit date bounds and bounded pagination.',
  requireAuth: true,
  props: {
    sensorId: Property.ShortText({ displayName: 'Sensor ID', required: true }),
    date_from: Property.ShortText({ displayName: 'Date From', description: 'Optional ISO timestamp.', required: false }),
    date_to: Property.ShortText({ displayName: 'Date To', description: 'Optional ISO timestamp.', required: false }),
    ...paginationProps,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return openaqRequest(context.auth, `/sensors/${encodeURIComponent(String(props.sensorId))}/measurements`, clean({
      date_from: props.date_from,
      date_to: props.date_to,
      limit: props.limit ?? 100,
      page: props.page ?? 1,
    }))
  },
})

const listParametersAction = createAction({
  name: 'list_parameters',
  displayName: 'List Parameters',
  description: 'List OpenAQ parameter metadata such as PM2.5, PM10, ozone, NO2, and units.',
  requireAuth: true,
  props: { ...paginationProps },
  async run(context) {
    const props = context.propsValue as JsonObject
    return openaqRequest(context.auth, '/parameters', clean({ limit: props.limit ?? 100, page: props.page ?? 1 }))
  },
})

const listCountriesAction = createAction({
  name: 'list_countries',
  displayName: 'List Countries',
  description: 'List countries represented in OpenAQ data.',
  requireAuth: true,
  props: { ...paginationProps },
  async run(context) {
    const props = context.propsValue as JsonObject
    return openaqRequest(context.auth, '/countries', clean({ limit: props.limit ?? 100, page: props.page ?? 1 }))
  },
})

const newLatestMeasurementsTrigger = createTrigger({
  name: 'new_latest_measurements',
  displayName: 'New Latest Measurements',
  description: 'Triggers when the latest measurement keys for a location change after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    locationId: Property.ShortText({ displayName: 'Location ID', required: true }),
    parameters_id: Property.Number({ displayName: 'Parameter ID', required: false }),
  },
  sampleData: { id: 123, value: 8.4, parameter: { name: 'pm25' } },
  async onEnable(context) {
    const props = context.propsValue as JsonObject
    const data = await openaqRequest(context.auth, `/locations/${encodeURIComponent(String(props.locationId))}/latest`, clean({ parameters_id: props.parameters_id }))
    await context.store.put('seenIds', results(data).map(latestKey).filter(Boolean))
  },
  async onDisable(context) {
    await context.store.put('seenIds', [])
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const data = await openaqRequest(context.auth, `/locations/${encodeURIComponent(String(props.locationId))}/latest`, clean({ parameters_id: props.parameters_id }))
    const items = results(data)
    const seen = new Set((await context.store.get('seenIds') as string[] | undefined) ?? [])
    const ids = items.map(latestKey).filter(Boolean)
    await context.store.put('seenIds', ids)
    return items.filter(item => !seen.has(latestKey(item)))
  },
})

export const openaq = createPiece({
  displayName: 'OpenAQ',
  description: 'Air quality monitoring locations, sensor measurements, latest readings, parameters, and country metadata from OpenAQ API v3.',
  logoUrl: 'https://weavz.io/integrations/openaq.svg',
  authors: [],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE],
  auth,
  actions: [listLocationsAction, getLocationAction, getLocationLatestAction, listSensorMeasurementsAction, listParametersAction, listCountriesAction],
  triggers: [newLatestMeasurementsTrigger],
})
