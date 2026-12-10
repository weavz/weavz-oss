import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type QueryValue = string | number | boolean | undefined | null

const BASE_URL = 'https://nominatim.openstreetmap.org'

function appendQuery(url: URL, params: Record<string, QueryValue>): void {
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, typeof value === 'boolean' ? (value ? '1' : '0') : String(value))
  }
}

async function nominatimGet(path: string, params: Record<string, QueryValue>): Promise<unknown> {
  const url = new URL(path, BASE_URL)
  appendQuery(url, params)
  const response = await fetch(url.toString(), {
    headers: { Accept: 'application/json', 'User-Agent': 'Weavz Nominatim integration (https://weavz.io)' },
  })
  const text = await response.text()
  const body = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Nominatim API error (${response.status}): ${text || response.statusText}`)
  return body
}

const searchAction = createAction({
  name: 'search',
  displayName: 'Search',
  description: 'Forward geocode a free-form address or place query with OpenStreetMap Nominatim.',
  requireAuth: false,
  props: {
    query: Property.ShortText({ displayName: 'Query', required: true }),
    format: Property.StaticDropdown({
      displayName: 'Format',
      required: false,
      defaultValue: 'jsonv2',
      options: { options: [{ label: 'JSON v2', value: 'jsonv2' }, { label: 'GeoJSON', value: 'geojson' }, { label: 'GeocodeJSON', value: 'geocodejson' }] },
    }),
    limit: Property.Number({ displayName: 'Limit', description: 'Keep low for the public OSM service usage policy.', required: false, defaultValue: 5 }),
    countrycodes: Property.ShortText({ displayName: 'Country Codes', required: false }),
    viewbox: Property.ShortText({ displayName: 'Viewbox', description: 'min lon,min lat,max lon,max lat.', required: false }),
    bounded: Property.Checkbox({ displayName: 'Bounded', required: false, defaultValue: false }),
    addressdetails: Property.Checkbox({ displayName: 'Address Details', required: false, defaultValue: true }),
    extratags: Property.Checkbox({ displayName: 'Extra Tags', required: false, defaultValue: false }),
    namedetails: Property.Checkbox({ displayName: 'Name Details', required: false, defaultValue: false }),
    acceptLanguage: Property.ShortText({ displayName: 'Accept Language', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, QueryValue>
    return nominatimGet('/search', {
      q: props.query,
      format: props.format || 'jsonv2',
      limit: props.limit ?? 5,
      countrycodes: props.countrycodes,
      viewbox: props.viewbox,
      bounded: props.bounded,
      addressdetails: props.addressdetails ?? true,
      extratags: props.extratags,
      namedetails: props.namedetails,
      'accept-language': props.acceptLanguage,
    })
  },
})

const reverseAction = createAction({
  name: 'reverse_geocode',
  displayName: 'Reverse Geocode',
  description: 'Reverse geocode WGS84 coordinates with OpenStreetMap Nominatim.',
  requireAuth: false,
  props: {
    latitude: Property.Number({ displayName: 'Latitude', required: true }),
    longitude: Property.Number({ displayName: 'Longitude', required: true }),
    zoom: Property.Number({ displayName: 'Zoom', description: 'Nominatim address detail zoom, 0-18.', required: false }),
    format: Property.StaticDropdown({
      displayName: 'Format',
      required: false,
      defaultValue: 'jsonv2',
      options: { options: [{ label: 'JSON v2', value: 'jsonv2' }, { label: 'GeoJSON', value: 'geojson' }, { label: 'GeocodeJSON', value: 'geocodejson' }] },
    }),
    addressdetails: Property.Checkbox({ displayName: 'Address Details', required: false, defaultValue: true }),
    extratags: Property.Checkbox({ displayName: 'Extra Tags', required: false, defaultValue: false }),
    namedetails: Property.Checkbox({ displayName: 'Name Details', required: false, defaultValue: false }),
    acceptLanguage: Property.ShortText({ displayName: 'Accept Language', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, QueryValue>
    return nominatimGet('/reverse', {
      lat: props.latitude,
      lon: props.longitude,
      zoom: props.zoom,
      format: props.format || 'jsonv2',
      addressdetails: props.addressdetails ?? true,
      extratags: props.extratags,
      namedetails: props.namedetails,
      'accept-language': props.acceptLanguage,
    })
  },
})

const lookupAction = createAction({
  name: 'lookup_osm_objects',
  displayName: 'Lookup OSM Objects',
  description: 'Look up Nominatim results by OSM object IDs such as N123,W456,R789.',
  requireAuth: false,
  props: {
    osmIds: Property.ShortText({ displayName: 'OSM IDs', description: 'Comma-separated IDs prefixed with N, W, or R.', required: true }),
    format: Property.StaticDropdown({
      displayName: 'Format',
      required: false,
      defaultValue: 'jsonv2',
      options: { options: [{ label: 'JSON v2', value: 'jsonv2' }, { label: 'GeoJSON', value: 'geojson' }, { label: 'GeocodeJSON', value: 'geocodejson' }] },
    }),
    addressdetails: Property.Checkbox({ displayName: 'Address Details', required: false, defaultValue: true }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, QueryValue>
    return nominatimGet('/lookup', { osm_ids: props.osmIds, format: props.format || 'jsonv2', addressdetails: props.addressdetails ?? true })
  },
})

export const nominatim = createPiece({
  displayName: 'OpenStreetMap Nominatim',
  description: 'Forward and reverse geocoding over OpenStreetMap data through the public Nominatim API.',
  logoUrl: 'https://weavz.io/integrations/nominatim.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.None(),
  actions: [searchAction, reverseAction, lookupAction],
  triggers: [],
})
