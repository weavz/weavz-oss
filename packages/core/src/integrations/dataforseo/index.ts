import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

const DATAFORSEO_BASE_URL = 'https://api.dataforseo.com'

function getAuth(auth: unknown): { login: string; password: string } {
  if (!auth || typeof auth !== 'object') throw new Error('DataForSEO login and API password are required.')
  const value = auth as { login?: unknown; password?: unknown }
  if (typeof value.login !== 'string' || !value.login.trim()) throw new Error('DataForSEO login is required.')
  if (typeof value.password !== 'string' || !value.password.trim()) throw new Error('DataForSEO API password is required.')
  return { login: value.login.trim(), password: value.password }
}

function clean(values: JsonObject): JsonObject {
  const result: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined || value === null || value === '') continue
    result[key] = value
  }
  return result
}

function clampNumber(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, Math.trunc(parsed)))
}

function locationProps(props: JsonObject): JsonObject {
  const locationCode = props.locationCode === undefined || props.locationCode === '' ? undefined : Number(props.locationCode)
  return clean({
    location_code: Number.isFinite(locationCode) ? locationCode : undefined,
    location_name: props.locationName,
    language_code: props.languageCode || 'en',
    device: props.device || 'desktop',
    os: props.os || 'windows',
    depth: clampNumber(props.depth, 10, 1, 100),
  })
}

async function dataForSeoRequest(authInput: unknown, path: string, options: { method?: string; body?: unknown } = {}): Promise<unknown> {
  const auth = getAuth(authInput)
  const response = await fetch(`${DATAFORSEO_BASE_URL}${path}`, {
    method: options.method ?? 'GET',
    headers: {
      Authorization: `Basic ${btoa(`${auth.login}:${auth.password}`)}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  })
  const text = await response.text()
  let body: unknown = text
  try { body = text ? JSON.parse(text) : null } catch { body = text }
  if (!response.ok) {
    throw new Error(`DataForSEO API error (${response.status}): ${typeof body === 'string' ? body : JSON.stringify(body)}`)
  }
  return body
}

const sharedSerpProps = {
  keyword: Property.ShortText({ displayName: 'Keyword', description: 'One keyword or search query. This action sends exactly one live SERP task.', required: true }),
  locationCode: Property.Number({ displayName: 'Location Code', description: 'Optional DataForSEO location code. Use this or Location Name.', required: false, defaultValue: 2840 }),
  locationName: Property.ShortText({ displayName: 'Location Name', description: 'Optional full location name if no location code is provided.', required: false }),
  languageCode: Property.ShortText({ displayName: 'Language Code', required: false, defaultValue: 'en' }),
  device: Property.StaticDropdown({
    displayName: 'Device',
    required: false,
    defaultValue: 'desktop',
    options: { options: [{ label: 'Desktop', value: 'desktop' }, { label: 'Mobile', value: 'mobile' }] },
  }),
  os: Property.StaticDropdown({
    displayName: 'Operating System',
    required: false,
    defaultValue: 'windows',
    options: { options: [{ label: 'Windows', value: 'windows' }, { label: 'macOS', value: 'macos' }, { label: 'Android', value: 'android' }, { label: 'iOS', value: 'ios' }] },
  }),
  depth: Property.Number({ displayName: 'Depth', description: 'Number of SERP results to return, capped at 100.', required: false, defaultValue: 10 }),
}

function serpBody(props: JsonObject): JsonObject[] {
  const keyword = String(props.keyword ?? '').trim()
  if (!keyword) throw new Error('Keyword is required.')
  return [clean({ keyword, ...locationProps(props) })]
}

function keywordList(value: unknown, max: number): string[] {
  const keywords = String(value ?? '')
    .split(/[\n,]/)
    .map(keyword => keyword.trim())
    .filter(Boolean)
    .slice(0, max)
  if (keywords.length === 0) throw new Error('At least one keyword is required.')
  return keywords
}

const keywordLocationProps = {
  locationCode: Property.Number({ displayName: 'Location Code', description: 'Optional Google location code. Use this or Location Name.', required: false, defaultValue: 2840 }),
  locationName: Property.ShortText({ displayName: 'Location Name', description: 'Optional full location name if no location code is provided.', required: false }),
  languageCode: Property.ShortText({ displayName: 'Language Code', required: false, defaultValue: 'en' }),
}

function keywordBody(props: JsonObject, maxKeywords: number): JsonObject[] {
  const locationCode = props.locationCode === undefined || props.locationCode === '' ? undefined : Number(props.locationCode)
  return [clean({
    keywords: keywordList(props.keywords, maxKeywords),
    location_code: Number.isFinite(locationCode) ? locationCode : undefined,
    location_name: props.locationName,
    language_code: props.languageCode || 'en',
  })]
}

const googleOrganicLiveAdvanced = createAction({
  name: 'google_organic_live_advanced',
  displayName: 'Google Organic Live SERP',
  description: 'Run one real-time Google Organic Advanced SERP task and return parsed SERP features.',
  requireAuth: true,
  props: sharedSerpProps,
  async run(context) {
    return dataForSeoRequest(context.auth, '/v3/serp/google/organic/live/advanced', {
      method: 'POST',
      body: serpBody(context.propsValue as JsonObject),
    })
  },
})

const googleMapsLiveAdvanced = createAction({
  name: 'google_maps_live_advanced',
  displayName: 'Google Maps Live SERP',
  description: 'Run one real-time Google Maps Advanced SERP task for local search results.',
  requireAuth: true,
  props: sharedSerpProps,
  async run(context) {
    return dataForSeoRequest(context.auth, '/v3/serp/google/maps/live/advanced', {
      method: 'POST',
      body: serpBody(context.propsValue as JsonObject),
    })
  },
})

const googleSearchVolumeLive = createAction({
  name: 'google_search_volume_live',
  displayName: 'Google Ads Search Volume Live',
  description: 'Fetch live Google Ads keyword search volume, CPC, competition, and monthly trend data for a bounded keyword list.',
  requireAuth: true,
  props: {
    keywords: Property.LongText({ displayName: 'Keywords', description: 'Comma- or newline-separated keywords. This action sends at most 50 keywords.', required: true }),
    ...keywordLocationProps,
  },
  async run(context) {
    return dataForSeoRequest(context.auth, '/v3/keywords_data/google_ads/search_volume/live', {
      method: 'POST',
      body: keywordBody(context.propsValue as JsonObject, 50),
    })
  },
})

const googleKeywordIdeasLive = createAction({
  name: 'google_keyword_ideas_live',
  displayName: 'Google Keyword Ideas Live',
  description: 'Get Google Ads keyword ideas for up to 20 seed keywords using DataForSEO live keyword data.',
  requireAuth: true,
  props: {
    keywords: Property.LongText({ displayName: 'Seed Keywords', description: 'Comma- or newline-separated seed keywords. DataForSEO accepts up to 20.', required: true }),
    ...keywordLocationProps,
  },
  async run(context) {
    return dataForSeoRequest(context.auth, '/v3/keywords_data/google_ads/keywords_for_keywords/live', {
      method: 'POST',
      body: keywordBody(context.propsValue as JsonObject, 20),
    })
  },
})

const backlinksSummaryLive = createAction({
  name: 'backlinks_summary_live',
  displayName: 'Backlinks Summary Live',
  description: 'Fetch a live backlink summary for one domain, subdomain, or absolute page URL.',
  requireAuth: true,
  props: {
    target: Property.ShortText({ displayName: 'Target', description: 'Domain/subdomain without protocol, or an absolute page URL.', required: true }),
    includeSubdomains: Property.Checkbox({ displayName: 'Include Subdomains', required: false, defaultValue: true }),
    includeIndirectLinks: Property.Checkbox({ displayName: 'Include Indirect Links', required: false, defaultValue: true }),
    excludeInternalBacklinks: Property.Checkbox({ displayName: 'Exclude Internal Backlinks', required: false, defaultValue: true }),
    backlinksStatusType: Property.StaticDropdown({
      displayName: 'Backlinks Status Type',
      required: false,
      defaultValue: 'live',
      options: {
        options: [
          { label: 'Live', value: 'live' },
          { label: 'Lost', value: 'lost' },
          { label: 'All', value: 'all' },
        ],
      },
    }),
    internalListLimit: Property.Number({ displayName: 'Internal List Limit', description: 'Maximum elements inside summary breakdown arrays, capped at 100.', required: false, defaultValue: 10 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const target = String(props.target ?? '').trim()
    if (!target) throw new Error('Target is required.')
    return dataForSeoRequest(context.auth, '/v3/backlinks/summary/live', {
      method: 'POST',
      body: [clean({
        target,
        include_subdomains: props.includeSubdomains !== false,
        include_indirect_links: props.includeIndirectLinks !== false,
        exclude_internal_backlinks: props.excludeInternalBacklinks !== false,
        backlinks_status_type: props.backlinksStatusType || 'live',
        internal_list_limit: clampNumber(props.internalListLimit, 10, 1, 100),
      })],
    })
  },
})

const listGoogleLocations = createAction({
  name: 'list_google_locations',
  displayName: 'List Google Locations',
  description: 'List supported Google SERP location codes. Use a limit to keep responses bounded.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum locations to return from the full DataForSEO list.', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const result = await dataForSeoRequest(context.auth, '/v3/serp/google/locations')
    const limit = clampNumber((context.propsValue as JsonObject).limit, 100, 1, 1000)
    if (result && typeof result === 'object' && Array.isArray((result as { tasks?: Array<{ result?: unknown[] }> }).tasks?.[0]?.result)) {
      const typed = result as { tasks: Array<{ result?: unknown[] }> }
      return { ...typed, tasks: [{ ...typed.tasks[0], result: typed.tasks[0].result?.slice(0, limit) }] }
    }
    return result
  },
})

export const dataforseo = createPiece({
  displayName: 'DataForSEO',
  description: 'SEO and SERP data APIs for live Google organic, maps, and location-specific search results.',
  logoUrl: 'https://weavz.io/integrations/dataforseo.svg',
  authors: [],
  categories: [PieceCategory.MARKETING],
  auth: PieceAuth.CustomAuth({
    displayName: 'DataForSEO Credentials',
    description: 'Use your DataForSEO API login and API password. DataForSEO uses Basic Authentication.',
    required: true,
    props: {
      login: Property.ShortText({ displayName: 'Login', description: 'DataForSEO API login, usually your account email.', required: true }),
      password: PieceAuth.SecretText({ displayName: 'API Password', description: 'DataForSEO API password from the dashboard.', required: true }),
    },
  }),
  actions: [
    googleOrganicLiveAdvanced,
    googleMapsLiveAdvanced,
    googleSearchVolumeLive,
    googleKeywordIdeasLive,
    backlinksSummaryLive,
    listGoogleLocations,
  ],
  triggers: [],
})
