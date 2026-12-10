import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type QueryValue = string | number | boolean | undefined | null

const BASE_URL = 'https://api.geoapify.com'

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

async function geoapifyGet(auth: unknown, path: string, params: Record<string, QueryValue>): Promise<unknown> {
  const url = new URL(path, BASE_URL)
  appendQuery(url, { ...params, apiKey: secretTextValue(auth, 'Geoapify API key') })
  const response = await fetch(url.toString(), { headers: { Accept: 'application/json' } })
  const body = await parseResponse(response)
  if (!response.ok) throw new Error(`Geoapify API error (${response.status}): ${typeof body === 'string' ? body : JSON.stringify(body)}`)
  return body
}

const geocodeAction = createAction({
  name: 'geocode',
  displayName: 'Geocode',
  description: 'Forward geocode addresses and places with Geoapify Geocoding API.',
  requireAuth: true,
  props: {
    text: Property.ShortText({ displayName: 'Text', required: true }),
    format: Property.StaticDropdown({ displayName: 'Format', required: false, defaultValue: 'json', options: { options: [{ label: 'JSON', value: 'json' }, { label: 'GeoJSON', value: 'geojson' }] } }),
    filter: Property.ShortText({ displayName: 'Filter', description: 'Example: countrycode:us or rect:minLon,minLat,maxLon,maxLat.', required: false }),
    bias: Property.ShortText({ displayName: 'Bias', description: 'Example: proximity:lon,lat.', required: false }),
    lang: Property.ShortText({ displayName: 'Language', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 10 }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, QueryValue>
    return geoapifyGet(context.auth, '/v1/geocode/search', {
      text: props.text,
      format: props.format || 'json',
      filter: props.filter,
      bias: props.bias,
      lang: props.lang,
      limit: props.limit ?? 10,
    })
  },
})

const reverseGeocodeAction = createAction({
  name: 'reverse_geocode',
  displayName: 'Reverse Geocode',
  description: 'Reverse geocode coordinates with Geoapify Geocoding API.',
  requireAuth: true,
  props: {
    longitude: Property.Number({ displayName: 'Longitude', required: true }),
    latitude: Property.Number({ displayName: 'Latitude', required: true }),
    format: Property.StaticDropdown({ displayName: 'Format', required: false, defaultValue: 'json', options: { options: [{ label: 'JSON', value: 'json' }, { label: 'GeoJSON', value: 'geojson' }] } }),
    lang: Property.ShortText({ displayName: 'Language', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, QueryValue>
    return geoapifyGet(context.auth, '/v1/geocode/reverse', { lon: props.longitude, lat: props.latitude, format: props.format || 'json', lang: props.lang })
  },
})

const placesAction = createAction({
  name: 'search_places',
  displayName: 'Search Places',
  description: 'Search places and POIs with Geoapify Places API categories, filters, and bias.',
  requireAuth: true,
  props: {
    categories: Property.ShortText({ displayName: 'Categories', description: 'Comma-separated Geoapify categories such as catering.restaurant.', required: true }),
    filter: Property.ShortText({ displayName: 'Filter', description: 'Area filter such as circle:lon,lat,radius or rect:minLon,minLat,maxLon,maxLat.', required: true }),
    bias: Property.ShortText({ displayName: 'Bias', required: false }),
    conditions: Property.ShortText({ displayName: 'Conditions', required: false }),
    lang: Property.ShortText({ displayName: 'Language', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, QueryValue>
    return geoapifyGet(context.auth, '/v2/places', {
      categories: props.categories,
      filter: props.filter,
      bias: props.bias,
      conditions: props.conditions,
      lang: props.lang,
      limit: props.limit ?? 20,
    })
  },
})

const routeAction = createAction({
  name: 'calculate_route',
  displayName: 'Calculate Route',
  description: 'Calculate routes between waypoints with Geoapify Routing API.',
  requireAuth: true,
  props: {
    waypoints: Property.LongText({ displayName: 'Waypoints', description: 'Pipe-separated lat,lon waypoints, for example 40.7,-74.0|41.8,-87.6.', required: true }),
    mode: Property.StaticDropdown({ displayName: 'Mode', required: true, defaultValue: 'drive', options: { options: [{ label: 'Drive', value: 'drive' }, { label: 'Truck', value: 'truck' }, { label: 'Walk', value: 'walk' }, { label: 'Bicycle', value: 'bicycle' }, { label: 'Transit', value: 'transit' }] } }),
    details: Property.ShortText({ displayName: 'Details', required: false }),
    avoid: Property.ShortText({ displayName: 'Avoid', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, QueryValue>
    return geoapifyGet(context.auth, '/v1/routing', { waypoints: props.waypoints, mode: props.mode || 'drive', details: props.details, avoid: props.avoid })
  },
})

const isochroneAction = createAction({
  name: 'calculate_isochrone',
  displayName: 'Calculate Isochrone',
  description: 'Calculate reachable areas with Geoapify Isoline API.',
  requireAuth: true,
  props: {
    longitude: Property.Number({ displayName: 'Longitude', required: true }),
    latitude: Property.Number({ displayName: 'Latitude', required: true }),
    mode: Property.StaticDropdown({ displayName: 'Mode', required: true, defaultValue: 'drive', options: { options: [{ label: 'Drive', value: 'drive' }, { label: 'Truck', value: 'truck' }, { label: 'Walk', value: 'walk' }, { label: 'Bicycle', value: 'bicycle' }] } }),
    type: Property.StaticDropdown({ displayName: 'Type', required: true, defaultValue: 'time', options: { options: [{ label: 'Time', value: 'time' }, { label: 'Distance', value: 'distance' }] } }),
    range: Property.Number({ displayName: 'Range', description: 'Seconds for time or meters for distance.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, QueryValue>
    return geoapifyGet(context.auth, '/v1/isoline', { lat: props.latitude, lon: props.longitude, mode: props.mode || 'drive', type: props.type || 'time', range: props.range })
  },
})

export const geoapify = createPiece({
  displayName: 'Geoapify',
  description: 'Geocoding, places, routing, and isoline APIs for location-aware workflows.',
  logoUrl: 'https://weavz.io/integrations/geoapify.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.SecretText({ displayName: 'API Key', description: 'Geoapify API key.', required: true }),
  actions: [geocodeAction, reverseGeocodeAction, placesAction, routeAction, isochroneAction],
  triggers: [],
})
