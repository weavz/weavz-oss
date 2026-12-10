import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

const SERPAPI_BASE_URL = 'https://serpapi.com'

function getApiKey(auth: unknown): string {
  if (typeof auth === 'string' && auth.trim()) return auth.trim()
  if (auth && typeof auth === 'object') {
    const value = auth as { apiKey?: unknown; secret_text?: unknown }
    if (typeof value.apiKey === 'string' && value.apiKey.trim()) return value.apiKey.trim()
    if (typeof value.secret_text === 'string' && value.secret_text.trim()) return value.secret_text.trim()
  }
  throw new Error('SerpApi API key is required.')
}

function addParam(params: URLSearchParams, name: string, value: unknown) {
  if (value === undefined || value === null || value === '') return
  params.set(name, String(value))
}

function clampNumber(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, Math.trunc(parsed)))
}

async function serpApiRequest(apiKey: string, path: string, query: JsonObject = {}): Promise<unknown> {
  const url = new URL(path, SERPAPI_BASE_URL)
  url.searchParams.set('api_key', apiKey)
  for (const [key, value] of Object.entries(query)) addParam(url.searchParams, key, value)
  const response = await fetch(url.toString(), { headers: { Accept: 'application/json' } })
  const text = await response.text()
  let body: unknown = text
  try { body = text ? JSON.parse(text) : null } catch { body = text }
  if (!response.ok) {
    throw new Error(`SerpApi error (${response.status}): ${typeof body === 'string' ? body : JSON.stringify(body)}`)
  }
  return body
}

const googleSearch = createAction({
  name: 'google_search',
  displayName: 'Google Search',
  description: 'Run one synchronous Google search via SerpApi and return parsed search results.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query', required: true }),
    location: Property.ShortText({ displayName: 'Location', description: 'Optional SerpApi location such as Austin, Texas, United States.', required: false }),
    googleDomain: Property.ShortText({ displayName: 'Google Domain', description: 'Optional domain such as google.com.', required: false, defaultValue: 'google.com' }),
    country: Property.ShortText({ displayName: 'Country', description: 'Optional Google country code, for example us.', required: false, defaultValue: 'us' }),
    language: Property.ShortText({ displayName: 'Language', description: 'Optional Google language code, for example en.', required: false, defaultValue: 'en' }),
    resultLimit: Property.Number({ displayName: 'Result Limit', description: 'Number of results requested, capped at 100.', required: false, defaultValue: 10 }),
    start: Property.Number({ displayName: 'Start Offset', description: 'Zero-based result offset.', required: false, defaultValue: 0 }),
    safe: Property.StaticDropdown({
      displayName: 'Safe Search',
      required: false,
      defaultValue: 'active',
      options: { options: [{ label: 'Active', value: 'active' }, { label: 'Off', value: 'off' }] },
    }),
    noCache: Property.Checkbox({ displayName: 'Bypass Cache', description: 'Use only when fresh paid results are required.', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const query = String(props.query ?? '').trim()
    if (!query) throw new Error('Query is required.')
    return serpApiRequest(getApiKey(context.auth), '/search.json', {
      engine: 'google',
      q: query,
      location: props.location,
      google_domain: props.googleDomain || 'google.com',
      gl: props.country || 'us',
      hl: props.language || 'en',
      num: clampNumber(props.resultLimit, 10, 1, 100),
      start: clampNumber(props.start, 0, 0, 1000),
      safe: props.safe || 'active',
      no_cache: props.noCache === true ? 'true' : undefined,
      async: 'false',
    })
  },
})

const googleMapsSearch = createAction({
  name: 'google_maps_search',
  displayName: 'Google Maps Search',
  description: 'Run one synchronous Google Maps search via SerpApi for businesses or places near a location.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query', description: 'Business, place, or category to search for.', required: true }),
    location: Property.ShortText({ displayName: 'Location', description: 'Optional SerpApi location such as Austin, Texas, United States.', required: false }),
    latitude: Property.Number({ displayName: 'Latitude', description: 'Optional coordinate latitude. Use with Longitude for map-centered searches.', required: false }),
    longitude: Property.Number({ displayName: 'Longitude', description: 'Optional coordinate longitude. Use with Latitude for map-centered searches.', required: false }),
    zoom: Property.Number({ displayName: 'Zoom', description: 'Optional map zoom level, capped from 3 to 21.', required: false, defaultValue: 14 }),
    language: Property.ShortText({ displayName: 'Language', description: 'Optional Google language code, for example en.', required: false, defaultValue: 'en' }),
    resultLimit: Property.Number({ displayName: 'Result Limit', description: 'Number of local results requested, capped at 100.', required: false, defaultValue: 20 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const query = String(props.query ?? '').trim()
    if (!query) throw new Error('Query is required.')
    const latitude = props.latitude === undefined || props.latitude === '' ? undefined : Number(props.latitude)
    const longitude = props.longitude === undefined || props.longitude === '' ? undefined : Number(props.longitude)
    const ll = Number.isFinite(latitude) && Number.isFinite(longitude)
      ? `@${latitude},${longitude},${clampNumber(props.zoom, 14, 3, 21)}z`
      : undefined
    return serpApiRequest(getApiKey(context.auth), '/search.json', {
      engine: 'google_maps',
      q: query,
      location: props.location,
      ll,
      hl: props.language || 'en',
      num: clampNumber(props.resultLimit, 20, 1, 100),
      async: 'false',
    })
  },
})

const searchLocations = createAction({
  name: 'search_locations',
  displayName: 'Search Locations',
  description: 'Search SerpApi-supported locations for precise Google localization values.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query', description: 'Location search text such as Austin.', required: true }),
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum locations to return, capped at 10 by SerpApi.', required: false, defaultValue: 5 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const query = String(props.query ?? '').trim()
    if (!query) throw new Error('Query is required.')
    return serpApiRequest(getApiKey(context.auth), '/locations.json', {
      q: query,
      limit: clampNumber(props.limit, 5, 1, 10),
    })
  },
})

const accountStatus = createAction({
  name: 'account_status',
  displayName: 'Account Status',
  description: 'Check SerpApi account usage, plan limits, and remaining credits.',
  requireAuth: true,
  props: {},
  async run(context) {
    return serpApiRequest(getApiKey(context.auth), '/account.json')
  },
})

export const serpapi = createPiece({
  displayName: 'SerpApi',
  description: 'Real-time structured search engine results API for Google and other SERP data.',
  logoUrl: 'https://weavz.io/integrations/serpapi.svg',
  authors: [],
  categories: [PieceCategory.MARKETING, PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'SerpApi private API key.',
    required: true,
  }),
  actions: [googleSearch, googleMapsSearch, searchLocations, accountStatus],
  triggers: [],
})
