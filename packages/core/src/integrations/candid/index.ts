import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type CandidAuth = {
  essentialsKey?: string
  premierKey?: string
  charityCheckKey?: string
  demographicsKey?: string
}

type JsonObject = Record<string, unknown>

function candidKey(auth: unknown, key: keyof CandidAuth, label: string): string {
  const props = customAuthProps<CandidAuth>(auth, 'Candid subscription keys')
  const value = props[key] || props.essentialsKey
  if (typeof value === 'string' && value.trim()) return value.trim()
  throw new Error(`${label} subscription key is required.`)
}

function compact(value: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined && entry !== null && entry !== ''))
}

async function candidRequest(auth: unknown, key: keyof CandidAuth, label: string, baseUrl: string, path: string, init: RequestInit = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers: {
      'Subscription-Key': candidKey(auth, key, label),
      Accept: 'application/json',
      'Content-Type': 'application/json',
      ...(init.headers || {}),
    },
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Candid API error (${response.status}): ${text}`)
  return data
}

const searchNonprofitsAction = createAction({
  name: 'search_nonprofits',
  displayName: 'Search Nonprofits',
  description: 'Search Candid Essentials API v4 by organization name, EIN, keyword, filters, and pagination.',
  requireAuth: true,
  props: {
    searchTerms: Property.ShortText({ displayName: 'Search Terms', description: 'Organization name, EIN, keywords, or other search terms.', required: true }),
    from: Property.Number({ displayName: 'From', description: 'Result offset. Defaults to 0.', required: false, defaultValue: 0 }),
    size: Property.Number({ displayName: 'Size', description: 'Maximum 25 results.', required: false, defaultValue: 25 }),
    filters: Property.Json({ displayName: 'Filters', description: 'Optional Essentials v4 filters object.', required: false }),
    sort: Property.Json({ displayName: 'Sort', description: 'Optional Essentials v4 sort object.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const body = compact({
      search_terms: props.searchTerms,
      from: props.from,
      size: typeof props.size === 'number' ? Math.min(Math.max(Math.floor(props.size), 1), 25) : undefined,
      filters: props.filters,
      sort: props.sort,
    })
    return candidRequest(context.auth, 'essentialsKey', 'Essentials', 'https://api.candid.org/essentials', '/v4', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  },
})

const getPremierProfileAction = createAction({
  name: 'get_premier_profile',
  displayName: 'Get Premier Profile',
  description: 'Get Candid Premier API v4 nonprofit profile data by EIN.',
  requireAuth: true,
  props: {
    ein: Property.ShortText({ displayName: 'EIN', description: 'Employer Identification Number, e.g. 13-1837418.', required: true }),
  },
  async run(context) {
    const { ein } = context.propsValue as unknown as { ein: string }
    return candidRequest(context.auth, 'premierKey', 'Premier', 'https://api.candid.org/premier', `/v4/${encodeURIComponent(ein)}`)
  },
})

const runCharityCheckAction = createAction({
  name: 'run_charity_check',
  displayName: 'Run Charity Check',
  description: 'Validate nonprofit status and eligibility with Candid Charity Check v1.',
  requireAuth: true,
  props: {
    ein: Property.ShortText({ displayName: 'EIN', required: true }),
  },
  async run(context) {
    const { ein } = context.propsValue as unknown as { ein: string }
    return candidRequest(context.auth, 'charityCheckKey', 'Charity Check', 'https://api.candid.org/charitycheck', `/v1/${encodeURIComponent(ein)}`)
  },
})

const getDemographicsAction = createAction({
  name: 'get_demographics',
  displayName: 'Get Demographics',
  description: 'Get Candid nonprofit demographics data by EIN.',
  requireAuth: true,
  props: {
    ein: Property.ShortText({ displayName: 'EIN', required: true }),
  },
  async run(context) {
    const { ein } = context.propsValue as unknown as { ein: string }
    return candidRequest(context.auth, 'demographicsKey', 'Demographics', 'https://api.candid.org/demographics', `/v1/${encodeURIComponent(ein)}`)
  },
})

const lookupEssentialsFilterAction = createAction({
  name: 'lookup_essentials_filter',
  displayName: 'Lookup Essentials Filter',
  description: 'Retrieve Candid Essentials lookup tables or entries for building search filters.',
  requireAuth: true,
  props: {
    filterName: Property.ShortText({ displayName: 'Filter Name', required: false }),
    keyOrValue: Property.ShortText({ displayName: 'Key or Value', required: false }),
  },
  async run(context) {
    const { filterName, keyOrValue } = context.propsValue as unknown as { filterName?: string; keyOrValue?: string }
    const parts = ['/lookup']
    if (filterName) parts.push(`/${encodeURIComponent(filterName)}`)
    if (keyOrValue) parts.push(`/${encodeURIComponent(keyOrValue)}`)
    return candidRequest(context.auth, 'essentialsKey', 'Essentials', 'https://api.candid.org/essentials', parts.join(''))
  },
})

export const candid = createPiece({
  displayName: 'Candid',
  description: 'Nonprofit discovery, due diligence, Charity Check, Premier profile, and demographics data from Candid.',
  logoUrl: 'https://weavz.io/integrations/candid.svg',
  authors: [],
  categories: [PieceCategory.SALES_AND_CRM],
  auth: PieceAuth.CustomAuth({
    displayName: 'Candid API Keys',
    description: 'Candid API subscription keys. Some Candid APIs require endpoint-specific subscription keys.',
    required: true,
    props: {
      essentialsKey: PieceAuth.SecretText({ displayName: 'Essentials Subscription Key', required: true }),
      premierKey: PieceAuth.SecretText({ displayName: 'Premier Subscription Key', required: false }),
      charityCheckKey: PieceAuth.SecretText({ displayName: 'Charity Check Subscription Key', required: false }),
      demographicsKey: PieceAuth.SecretText({ displayName: 'Demographics Subscription Key', required: false }),
    },
  }),
  actions: [
    searchNonprofitsAction,
    getPremierProfileAction,
    runCharityCheckAction,
    getDemographicsAction,
    lookupEssentialsFilterAction,
  ],
  triggers: [],
})
