import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.openchargemap.io/v3'

const auth = PieceAuth.SecretText({
  displayName: 'API Key',
  description: 'Open Charge Map API key. Sent as the X-API-Key header.',
  required: true,
})

function apiKey(authValue: unknown): string {
  if (typeof authValue !== 'string' || !authValue.trim()) throw new Error('Open Charge Map API key is required.')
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
    if (!hasValue(value)) continue
    query.set(key, String(value))
  }
  const qs = query.toString()
  return qs ? `${path}?${qs}` : path
}

async function request(authValue: unknown, path: string, params?: JsonObject): Promise<unknown> {
  const response = await fetch(`${BASE_URL}${addQuery(path, params)}`, {
    headers: {
      Accept: 'application/json',
      'X-API-Key': apiKey(authValue),
      'User-Agent': 'Weavz Open Charge Map integration',
    },
  })
  const text = await response.text()
  const parsed = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Open Charge Map API error (${response.status}): ${JSON.stringify(parsed)}`)
  return parsed
}

function arrayValue(value: unknown): JsonObject[] {
  return Array.isArray(value) ? value.filter(item => item && typeof item === 'object') as JsonObject[] : []
}

function poiId(poi: JsonObject): string {
  return String(poi.ID ?? poi.id ?? '')
}

const searchLocationsAction = createAction({
  name: 'search_locations',
  displayName: 'Search Charging Locations',
  description: 'Search Open Charge Map charging locations by country, bounding box, or nearby coordinates.',
  requireAuth: true,
  props: {
    countryCode: Property.ShortText({ displayName: 'Country Code', description: 'Optional ISO country code, such as US, GB, AU, or DE.', required: false }),
    latitude: Property.ShortText({ displayName: 'Latitude', required: false }),
    longitude: Property.ShortText({ displayName: 'Longitude', required: false }),
    distance: Property.Number({ displayName: 'Distance', description: 'Search radius when latitude and longitude are set.', required: false }),
    distanceUnit: Property.StaticDropdown({
      displayName: 'Distance Unit',
      required: false,
      defaultValue: 'KM',
      options: { options: [{ label: 'Kilometers', value: 'KM' }, { label: 'Miles', value: 'Miles' }] },
    }),
    boundingBox: Property.ShortText({ displayName: 'Bounding Box', description: 'Optional API boundingbox value.', required: false }),
    operatorId: Property.Number({ displayName: 'Operator ID', required: false }),
    connectionTypeId: Property.Number({ displayName: 'Connection Type ID', required: false }),
    levelId: Property.Number({ displayName: 'Level ID', required: false }),
    usageTypeId: Property.Number({ displayName: 'Usage Type ID', required: false }),
    statusTypeId: Property.Number({ displayName: 'Status Type ID', required: false }),
    maxResults: Property.Number({ displayName: 'Max Results', required: false, defaultValue: 25 }),
    compact: Property.Checkbox({ displayName: 'Compact', required: false, defaultValue: true }),
    includeComments: Property.Checkbox({ displayName: 'Include Comments', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return request(context.auth, '/poi', clean({
      output: 'json',
      countrycode: props.countryCode,
      latitude: props.latitude,
      longitude: props.longitude,
      distance: props.distance,
      distanceunit: props.distanceUnit,
      boundingbox: props.boundingBox,
      operatorid: props.operatorId,
      connectiontypeid: props.connectionTypeId,
      levelid: props.levelId,
      usagetypeid: props.usageTypeId,
      statustypeid: props.statusTypeId,
      maxresults: props.maxResults ?? 25,
      compact: props.compact ?? true,
      includecomments: props.includeComments,
    }))
  },
})

const getLocationAction = createAction({
  name: 'get_location',
  displayName: 'Get Charging Location',
  description: 'Get a charging location by Open Charge Map ID.',
  requireAuth: true,
  props: {
    locationId: Property.ShortText({ displayName: 'Location ID', required: true }),
    includeComments: Property.Checkbox({ displayName: 'Include Comments', required: false, defaultValue: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return request(context.auth, `/poi/${encodeURIComponent(String(props.locationId))}`, clean({
      output: 'json',
      includecomments: props.includeComments,
    }))
  },
})

const getReferenceDataAction = createAction({
  name: 'get_reference_data',
  displayName: 'Get Reference Data',
  description: 'Get Open Charge Map reference data such as countries, operators, connection types, usage types, and status types.',
  requireAuth: true,
  props: {},
  async run(context) {
    return request(context.auth, '/referencedata', { output: 'json' })
  },
})

const listCommentsAction = createAction({
  name: 'list_comments',
  displayName: 'List Location Comments',
  description: 'List user comments and check-ins attached to a charging location.',
  requireAuth: true,
  props: {
    locationId: Property.ShortText({ displayName: 'Location ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return request(context.auth, `/poi/${encodeURIComponent(String(props.locationId))}/comments`, { output: 'json' })
  },
})

const listMediaAction = createAction({
  name: 'list_media',
  displayName: 'List Location Media',
  description: 'List photos and media attached to a charging location.',
  requireAuth: true,
  props: {
    locationId: Property.ShortText({ displayName: 'Location ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return request(context.auth, `/poi/${encodeURIComponent(String(props.locationId))}/media`, { output: 'json' })
  },
})

const newLocationsTrigger = createTrigger({
  name: 'new_locations',
  displayName: 'New Charging Locations',
  description: 'Triggers when newly seen charging locations appear for the configured Open Charge Map search.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    countryCode: Property.ShortText({ displayName: 'Country Code', required: false }),
    latitude: Property.ShortText({ displayName: 'Latitude', required: false }),
    longitude: Property.ShortText({ displayName: 'Longitude', required: false }),
    distance: Property.Number({ displayName: 'Distance', required: false }),
    maxResults: Property.Number({ displayName: 'Max Results', required: false, defaultValue: 50 }),
  },
  sampleData: { ID: 12345, AddressInfo: { Title: 'Example charger' } },
  async onEnable(context) {
    const props = context.propsValue as JsonObject
    const data = await request(context.auth, '/poi', clean({
      output: 'json',
      countrycode: props.countryCode,
      latitude: props.latitude,
      longitude: props.longitude,
      distance: props.distance,
      maxresults: props.maxResults ?? 50,
      compact: true,
      sortby: 'id_desc',
    }))
    await context.store.put('seenIds', arrayValue(data).map(poiId).filter(Boolean))
  },
  async onDisable(context) {
    await context.store.put('seenIds', [])
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const data = await request(context.auth, '/poi', clean({
      output: 'json',
      countrycode: props.countryCode,
      latitude: props.latitude,
      longitude: props.longitude,
      distance: props.distance,
      maxresults: props.maxResults ?? 50,
      compact: true,
      sortby: 'id_desc',
    }))
    const locations = arrayValue(data)
    const seen = new Set((await context.store.get('seenIds') as string[] | undefined) ?? [])
    const nextSeen = locations.map(poiId).filter(Boolean)
    await context.store.put('seenIds', nextSeen)
    return locations.filter(location => !seen.has(poiId(location)))
  },
})

export const openChargeMap = createPiece({
  displayName: 'Open Charge Map',
  description: 'Open EV charging station registry and reference data',
  logoUrl: 'https://weavz.io/integrations/open-charge-map.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth,
  actions: [searchLocationsAction, getLocationAction, getReferenceDataAction, listCommentsAction, listMediaAction],
  triggers: [newLocationsTrigger],
})
