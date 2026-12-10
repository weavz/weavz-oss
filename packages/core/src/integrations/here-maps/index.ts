import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type QueryValue = string | number | boolean | undefined | null

const GEOCODE_BASE_URL = 'https://geocode.search.hereapi.com'
const ROUTING_BASE_URL = 'https://router.hereapi.com'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function appendQuery(url: URL, params: Record<string, QueryValue>): void {
  for (const [key, value] of Object.entries(params)) {
    if (hasValue(value)) url.searchParams.set(key, String(value))
  }
}

async function parseResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return {}
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

async function hereGet(auth: unknown, baseUrl: string, path: string, params: Record<string, QueryValue>): Promise<unknown> {
  const url = new URL(path, baseUrl)
  appendQuery(url, { ...params, apiKey: secretTextValue(auth, 'HERE API key') })
  const response = await fetch(url.toString(), { headers: { Accept: 'application/json' } })
  const body = await parseResponse(response)
  if (!response.ok) throw new Error(`HERE API error (${response.status}): ${typeof body === 'string' ? body : JSON.stringify(body)}`)
  return body
}

function coord(lat: unknown, lng: unknown, label: string): string {
  const latitude = Number(lat)
  const longitude = Number(lng)
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) throw new Error(`${label} latitude must be between -90 and 90.`)
  if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) throw new Error(`${label} longitude must be between -180 and 180.`)
  return `${latitude},${longitude}`
}

const geocodeAction = createAction({
  name: 'geocode',
  displayName: 'Geocode',
  description: 'Forward geocode an address or place with HERE Geocoding and Search API v7.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query', required: true }),
    at: Property.ShortText({ displayName: 'At', description: 'Optional bias coordinate as latitude,longitude.', required: false }),
    in: Property.ShortText({ displayName: 'In', description: 'Optional area filter such as countryCode:USA,CAN or circle:lat,lng;r=5000.', required: false }),
    lang: Property.ShortText({ displayName: 'Language', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 10 }),
  },
  async run(context) {
    const props = context.propsValue as { query: string; at?: string; in?: string; lang?: string; limit?: number }
    return hereGet(context.auth, GEOCODE_BASE_URL, '/v1/geocode', { q: props.query, at: props.at, in: props.in, lang: props.lang, limit: props.limit ?? 10 })
  },
})

const reverseGeocodeAction = createAction({
  name: 'reverse_geocode',
  displayName: 'Reverse Geocode',
  description: 'Reverse geocode coordinates with HERE Geocoding and Search API v7.',
  requireAuth: true,
  props: {
    latitude: Property.Number({ displayName: 'Latitude', required: true }),
    longitude: Property.Number({ displayName: 'Longitude', required: true }),
    lang: Property.ShortText({ displayName: 'Language', required: false }),
    types: Property.ShortText({ displayName: 'Result Types', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { latitude: number; longitude: number; lang?: string; types?: string }
    return hereGet(context.auth, GEOCODE_BASE_URL, '/v1/revgeocode', { at: coord(props.latitude, props.longitude, 'Position'), lang: props.lang, types: props.types })
  },
})

const discoverAction = createAction({
  name: 'discover_places',
  displayName: 'Discover Places',
  description: 'Search places, POIs, and addresses around a coordinate with HERE discover.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query', required: true }),
    latitude: Property.Number({ displayName: 'Latitude', required: true }),
    longitude: Property.Number({ displayName: 'Longitude', required: true }),
    radiusMeters: Property.Number({ displayName: 'Radius Meters', required: false }),
    lang: Property.ShortText({ displayName: 'Language', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 10 }),
  },
  async run(context) {
    const props = context.propsValue as { query: string; latitude: number; longitude: number; radiusMeters?: number; lang?: string; limit?: number }
    const at = coord(props.latitude, props.longitude, 'Search center')
    return hereGet(context.auth, GEOCODE_BASE_URL, '/v1/discover', {
      q: props.query,
      at,
      in: props.radiusMeters ? `circle:${at};r=${props.radiusMeters}` : undefined,
      lang: props.lang,
      limit: props.limit ?? 10,
    })
  },
})

const calculateRouteAction = createAction({
  name: 'calculate_route',
  displayName: 'Calculate Route',
  description: 'Calculate a route with HERE Routing API v8 between origin and destination coordinates.',
  requireAuth: true,
  props: {
    originLatitude: Property.Number({ displayName: 'Origin Latitude', required: true }),
    originLongitude: Property.Number({ displayName: 'Origin Longitude', required: true }),
    destinationLatitude: Property.Number({ displayName: 'Destination Latitude', required: true }),
    destinationLongitude: Property.Number({ displayName: 'Destination Longitude', required: true }),
    transportMode: Property.StaticDropdown({
      displayName: 'Transport Mode',
      required: true,
      defaultValue: 'car',
      options: { options: [{ label: 'Car', value: 'car' }, { label: 'Truck', value: 'truck' }, { label: 'Pedestrian', value: 'pedestrian' }, { label: 'Bicycle', value: 'bicycle' }, { label: 'Scooter', value: 'scooter' }] },
    }),
    via: Property.LongText({ displayName: 'Via Waypoints', description: 'Optional semicolon-separated latitude,longitude waypoints.', required: false }),
    returnFields: Property.ShortText({ displayName: 'Return Fields', required: false, defaultValue: 'summary,polyline' }),
    departureTime: Property.ShortText({ displayName: 'Departure Time', description: 'Optional ISO timestamp or any.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { originLatitude: number; originLongitude: number; destinationLatitude: number; destinationLongitude: number; transportMode: string; via?: string; returnFields?: string; departureTime?: string }
    return hereGet(context.auth, ROUTING_BASE_URL, '/v8/routes', {
      transportMode: props.transportMode,
      origin: coord(props.originLatitude, props.originLongitude, 'Origin'),
      destination: coord(props.destinationLatitude, props.destinationLongitude, 'Destination'),
      via: props.via,
      return: props.returnFields || 'summary,polyline',
      departureTime: props.departureTime,
    })
  },
})

export const hereMaps = createPiece({
  displayName: 'HERE Maps',
  description: 'Geocode, discover places, reverse geocode, and calculate routes with HERE location APIs.',
  logoUrl: 'https://weavz.io/integrations/here-maps.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.SecretText({ displayName: 'API Key', description: 'HERE platform API key.', required: true }),
  actions: [geocodeAction, reverseGeocodeAction, discoverAction, calculateRouteAction],
  triggers: [],
})
