import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const MAPBOX_API_BASE_URL = 'https://api.mapbox.com'

type QueryValue = string | number | boolean | undefined | null

function getAccessToken(auth: unknown): string {
  if (typeof auth === 'string' && auth.trim()) return auth
  if (auth && typeof auth === 'object') {
    const value = auth as { secret_text?: unknown; accessToken?: unknown }
    if (typeof value.secret_text === 'string' && value.secret_text.trim()) return value.secret_text
    if (typeof value.accessToken === 'string' && value.accessToken.trim()) return value.accessToken
  }
  throw new Error('Mapbox access token is required')
}

function appendQueryParams(url: URL, params: Record<string, QueryValue>): void {
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue
    url.searchParams.set(key, typeof value === 'boolean' ? String(value) : String(value))
  }
}

async function parseResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

async function mapboxGet(accessToken: string, path: string, params: Record<string, QueryValue> = {}): Promise<unknown> {
  const url = new URL(path, MAPBOX_API_BASE_URL)
  appendQueryParams(url, params)
  url.searchParams.set('access_token', accessToken)

  const response = await fetch(url.toString(), {
    method: 'GET',
    headers: { Accept: 'application/json' },
  })
  const body = await parseResponse(response)
  if (!response.ok) {
    throw new Error(`Mapbox API error (${response.status}): ${typeof body === 'string' ? body : JSON.stringify(body)}`)
  }
  return body
}

function optionalInteger(value: unknown, label: string, min: number, max: number): number | undefined {
  if (value === undefined || value === null || value === '') return undefined
  const numberValue = Number(value)
  if (!Number.isInteger(numberValue) || numberValue < min || numberValue > max) {
    throw new Error(`${label} must be an integer between ${min} and ${max}`)
  }
  return numberValue
}

function optionalNumber(value: unknown, label: string, min: number, max: number): number | undefined {
  if (value === undefined || value === null || value === '') return undefined
  const numberValue = Number(value)
  if (!Number.isFinite(numberValue) || numberValue < min || numberValue > max) {
    throw new Error(`${label} must be a number between ${min} and ${max}`)
  }
  return numberValue
}

function assertLongitudeLatitude(longitude: number, latitude: number): void {
  if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    throw new Error('Longitude must be between -180 and 180')
  }
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) {
    throw new Error('Latitude must be between -90 and 90')
  }
}

function normalizeCoordinateList(value: string): string {
  const pairs = value
    .split(';')
    .map(pair => pair.trim())
    .filter(Boolean)
    .map(pair => {
      const parts = pair.split(',').map(part => part.trim())
      if (parts.length !== 2) throw new Error('Each coordinate must be a longitude,latitude pair')
      const [longitudeText, latitudeText] = parts
      const longitude = Number(longitudeText)
      const latitude = Number(latitudeText)
      assertLongitudeLatitude(longitude, latitude)
      return `${longitude},${latitude}`
    })

  if (pairs.length < 2) throw new Error('At least two longitude,latitude coordinate pairs are required')
  if (pairs.length > 25) throw new Error('Mapbox Directions supports up to 25 coordinate pairs per request')
  return pairs.join(';')
}

function normalizeContours(value: string | undefined, label: string, min: number, max: number): string | undefined {
  if (!value?.trim()) return undefined
  const contours = value.split(',').map(part => part.trim()).filter(Boolean)
  if (contours.length === 0) return undefined
  if (contours.length > 4) throw new Error(`${label} supports a maximum of 4 contours`)
  let previousContour: number | undefined
  for (const contour of contours) {
    const numberValue = Number(contour)
    if (!Number.isInteger(numberValue) || numberValue < min || numberValue > max) {
      throw new Error(`${label} values must be integers between ${min} and ${max}`)
    }
    if (previousContour !== undefined && numberValue <= previousContour) {
      throw new Error(`${label} values must be in strictly increasing order`)
    }
    previousContour = numberValue
  }
  return contours.join(',')
}

const featureTypesDescription = 'Comma-separated feature types such as address, street, place, region, postcode, locality, neighborhood, or country.'

const forwardGeocodeAction = createAction({
  name: 'forward_geocode',
  displayName: 'Forward Geocode',
  description: 'Search for coordinates and place details from an address or named place query with Mapbox Geocoding v6',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query', description: 'Address, place, street, postal code, or locality to geocode.', required: true }),
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum number of results to return (1-10).', required: false, defaultValue: 5 }),
    country: Property.ShortText({ displayName: 'Country Filter', description: 'ISO 3166-1 country code or country name to filter results.', required: false }),
    types: Property.ShortText({ displayName: 'Feature Types', description: featureTypesDescription, required: false }),
    language: Property.ShortText({ displayName: 'Language', description: 'IETF language tag or comma-separated list, for example en or en,es.', required: false }),
    proximity: Property.ShortText({ displayName: 'Proximity', description: 'Bias results toward longitude,latitude, or use ip.', required: false }),
    bbox: Property.ShortText({ displayName: 'Bounding Box', description: 'Limit results to minLon,minLat,maxLon,maxLat.', required: false }),
    autocomplete: Property.Checkbox({ displayName: 'Autocomplete', description: 'Return autocomplete matches. Disabled by default to avoid one request per keystroke.', required: false, defaultValue: false }),
    worldview: Property.ShortText({ displayName: 'Worldview', description: 'Boundary worldview code such as us, cn, in, jp, or ar.', required: false }),
    permanent: Property.Checkbox({ displayName: 'Permanent Storage', description: 'Set only when your Mapbox plan and use case allow storing results.', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      query: string
      limit?: number
      country?: string
      types?: string
      language?: string
      proximity?: string
      bbox?: string
      autocomplete?: boolean
      worldview?: string
      permanent?: boolean
    }
    return mapboxGet(getAccessToken(context.auth), '/search/geocode/v6/forward', {
      q: props.query,
      limit: optionalInteger(props.limit, 'Limit', 1, 10),
      country: props.country,
      types: props.types,
      language: props.language,
      proximity: props.proximity,
      bbox: props.bbox,
      autocomplete: props.autocomplete ?? false,
      worldview: props.worldview,
      permanent: props.permanent === true ? true : undefined,
    })
  },
})

const reverseGeocodeAction = createAction({
  name: 'reverse_geocode',
  displayName: 'Reverse Geocode',
  description: 'Find nearby addresses and places from longitude and latitude with Mapbox Geocoding v6',
  requireAuth: true,
  props: {
    longitude: Property.Number({ displayName: 'Longitude', description: 'Longitude between -180 and 180.', required: true }),
    latitude: Property.Number({ displayName: 'Latitude', description: 'Latitude between -90 and 90.', required: true }),
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum number of results (1-5). Values above 1 require a single Feature Type. Omit for Mapbox default of 1.', required: false }),
    types: Property.ShortText({ displayName: 'Feature Type', description: 'A single feature type when Limit is above 1, or comma-separated types when Limit is omitted.', required: false }),
    language: Property.ShortText({ displayName: 'Language', description: 'IETF language tag or comma-separated list, for example en or en,es.', required: false }),
    worldview: Property.ShortText({ displayName: 'Worldview', description: 'Boundary worldview code such as us, cn, in, jp, or ar.', required: false }),
    permanent: Property.Checkbox({ displayName: 'Permanent Storage', description: 'Set only when your Mapbox plan and use case allow storing results.', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      longitude: number
      latitude: number
      limit?: number
      types?: string
      language?: string
      worldview?: string
      permanent?: boolean
    }
    assertLongitudeLatitude(Number(props.longitude), Number(props.latitude))
    const limit = optionalInteger(props.limit, 'Limit', 1, 5)
    if (limit !== undefined && limit > 1 && (!props.types?.trim() || props.types.includes(','))) {
      throw new Error('Mapbox reverse geocoding requires one Feature Type when Limit is above 1')
    }
    return mapboxGet(getAccessToken(context.auth), '/search/geocode/v6/reverse', {
      longitude: props.longitude,
      latitude: props.latitude,
      limit,
      types: props.types,
      language: props.language,
      worldview: props.worldview,
      permanent: props.permanent === true ? true : undefined,
    })
  },
})

const directionsAction = createAction({
  name: 'get_directions',
  displayName: 'Get Directions',
  description: 'Calculate a route between coordinate pairs with Mapbox Directions v5',
  requireAuth: true,
  props: {
    coordinates: Property.LongText({ displayName: 'Coordinates', description: 'Semicolon-separated longitude,latitude pairs, for example -122.42,37.78;-77.03,38.91.', required: true }),
    profile: Property.StaticDropdown({
      displayName: 'Routing Profile',
      required: true,
      defaultValue: 'driving',
      options: {
        options: [
          { label: 'Driving', value: 'driving' },
          { label: 'Driving with Traffic', value: 'driving-traffic' },
          { label: 'Walking', value: 'walking' },
          { label: 'Cycling', value: 'cycling' },
        ],
      },
    }),
    geometries: Property.StaticDropdown({
      displayName: 'Geometry Format',
      required: false,
      defaultValue: 'geojson',
      options: {
        options: [
          { label: 'GeoJSON', value: 'geojson' },
          { label: 'Polyline', value: 'polyline' },
          { label: 'Polyline6', value: 'polyline6' },
        ],
      },
    }),
    overview: Property.StaticDropdown({
      displayName: 'Overview',
      required: false,
      defaultValue: 'simplified',
      options: {
        options: [
          { label: 'Simplified', value: 'simplified' },
          { label: 'Full', value: 'full' },
          { label: 'None', value: 'false' },
        ],
      },
    }),
    steps: Property.Checkbox({ displayName: 'Include Steps', description: 'Return route steps and maneuvers.', required: false, defaultValue: false }),
    alternatives: Property.Checkbox({ displayName: 'Alternatives', description: 'Return alternative routes when available.', required: false, defaultValue: false }),
    annotations: Property.ShortText({ displayName: 'Annotations', description: 'Comma-separated annotations such as distance,duration,speed. Forces Overview to Full.', required: false }),
    language: Property.ShortText({ displayName: 'Instruction Language', description: 'Language for turn-by-turn instructions, for example en, es, or de.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      coordinates: string
      profile: string
      geometries?: string
      overview?: string
      steps?: boolean
      alternatives?: boolean
      annotations?: string
      language?: string
    }
    const coordinates = normalizeCoordinateList(props.coordinates)
    const overview = props.annotations?.trim() ? 'full' : props.overview
    if (props.language?.trim() && props.steps !== true) {
      throw new Error('Instruction Language requires Include Steps to be enabled for Mapbox Directions.')
    }
    return mapboxGet(getAccessToken(context.auth), `/directions/v5/mapbox/${encodeURIComponent(props.profile)}/${coordinates}`, {
      geometries: props.geometries ?? 'geojson',
      overview: overview ?? 'simplified',
      steps: props.steps ?? false,
      alternatives: props.alternatives ?? false,
      annotations: props.annotations,
      language: props.steps === true ? props.language : undefined,
    })
  },
})

const isochroneAction = createAction({
  name: 'create_isochrone',
  displayName: 'Create Isochrone',
  description: 'Calculate reachable areas around one coordinate with Mapbox Isochrone v1',
  requireAuth: true,
  props: {
    longitude: Property.Number({ displayName: 'Longitude', description: 'Longitude between -180 and 180.', required: true }),
    latitude: Property.Number({ displayName: 'Latitude', description: 'Latitude between -90 and 90.', required: true }),
    profile: Property.StaticDropdown({
      displayName: 'Routing Profile',
      required: true,
      defaultValue: 'driving',
      options: {
        options: [
          { label: 'Driving', value: 'driving' },
          { label: 'Walking', value: 'walking' },
          { label: 'Cycling', value: 'cycling' },
        ],
      },
    }),
    contoursMinutes: Property.ShortText({ displayName: 'Contours Minutes', description: 'Comma-separated increasing minute contours, each 1-60. Use this or Contours Meters, not both.', required: false }),
    contoursMeters: Property.ShortText({ displayName: 'Contours Meters', description: 'Comma-separated increasing meter contours, each 1-100000. Use this or Contours Minutes, not both.', required: false }),
    polygons: Property.Checkbox({ displayName: 'Return Polygons', description: 'Return polygon contours instead of lines.', required: false, defaultValue: true }),
    denoise: Property.Number({ displayName: 'Denoise', description: 'Remove smaller contours using a value from 0 to 1.', required: false }),
    generalize: Property.Number({ displayName: 'Generalize', description: 'Simplify the returned geometry in meters.', required: false }),
    contoursColors: Property.ShortText({ displayName: 'Contour Colors', description: 'Comma-separated hex colors without #, one per contour.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      longitude: number
      latitude: number
      profile: string
      contoursMinutes?: string
      contoursMeters?: string
      polygons?: boolean
      denoise?: number
      generalize?: number
      contoursColors?: string
    }
    const longitude = Number(props.longitude)
    const latitude = Number(props.latitude)
    assertLongitudeLatitude(longitude, latitude)

    const contoursMinutes = normalizeContours(props.contoursMinutes, 'Contours Minutes', 1, 60)
    const contoursMeters = normalizeContours(props.contoursMeters, 'Contours Meters', 1, 100000)
    if ((contoursMinutes && contoursMeters) || (!contoursMinutes && !contoursMeters)) {
      throw new Error('Provide exactly one of Contours Minutes or Contours Meters')
    }

    return mapboxGet(getAccessToken(context.auth), `/isochrone/v1/mapbox/${encodeURIComponent(props.profile)}/${longitude},${latitude}`, {
      contours_minutes: contoursMinutes,
      contours_meters: contoursMeters,
      polygons: props.polygons ?? true,
      denoise: optionalNumber(props.denoise, 'Denoise', 0, 1),
      generalize: optionalNumber(props.generalize, 'Generalize', 0, 100000),
      contours_colors: props.contoursColors,
    })
  },
})

export const mapbox = createPiece({
  displayName: 'Mapbox',
  description: 'Geocoding, routing, and travel-time area APIs for maps and location workflows',
  logoUrl: 'https://weavz.io/integrations/mapbox.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.SecretText({
    displayName: 'Access Token',
    description: 'Your Mapbox access token. Create and manage tokens in your Mapbox account.',
    required: true,
  }),
  actions: [forwardGeocodeAction, reverseGeocodeAction, directionsAction, isochroneAction],
  triggers: [],
})
