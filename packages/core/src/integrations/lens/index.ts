import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.lens.org'

const auth = PieceAuth.SecretText({
  displayName: 'Access Token',
  description: 'Lens API access token from your Lens profile.',
  required: true,
})

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return {}
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

async function lensRequest(authValue: unknown, path: string, method = 'GET', body?: JsonObject): Promise<unknown> {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Authorization: `Bearer ${secretTextValue(authValue, 'Lens API access token')}`,
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  const data = await readJson(response)
  if (!response.ok) throw new Error(`Lens API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  return data
}

function searchResults(data: unknown): JsonObject[] {
  if (!data || typeof data !== 'object') return []
  const object = data as JsonObject
  const value = object.data ?? object.results
  return Array.isArray(value) ? value.filter((item): item is JsonObject => !!item && typeof item === 'object' && !Array.isArray(item)) : []
}

function searchAction(kind: 'scholarly' | 'patent', displayName: string) {
  return createAction({
    name: `search_${kind}`,
    displayName: `Search ${displayName}`,
    description: `Search Lens ${displayName.toLowerCase()} records with the official JSON query body.`,
    requireAuth: true,
    props: {
      body: Property.Json({
        displayName: 'Search Body',
        description: 'Lens search body, for example {"query":{"match":{"title":"CRISPR"}},"size":10}.',
        required: true,
      }),
    },
    async run(context) {
      const props = context.propsValue as { body: JsonObject }
      if (!props.body || typeof props.body !== 'object' || Array.isArray(props.body)) throw new Error('Search Body must be a JSON object.')
      return lensRequest(context.auth, `/${kind}/search`, 'POST', props.body)
    },
  })
}

function getAction(kind: 'scholarly' | 'patent', displayName: string) {
  return createAction({
    name: `get_${kind}_record`,
    displayName: `Get ${displayName} Record`,
    description: `Get one Lens ${displayName.toLowerCase()} record by Lens ID.`,
    requireAuth: true,
    props: {
      lensId: Property.ShortText({ displayName: 'Lens ID', required: true }),
    },
    async run(context) {
      const props = context.propsValue as { lensId: string }
      return lensRequest(context.auth, `/${kind}/${encodeURIComponent(props.lensId.trim())}`)
    },
  })
}

const getSchemaAction = createAction({
  name: 'get_schema',
  displayName: 'Get Schema',
  description: 'Get the Lens scholarly or patent data schema.',
  requireAuth: true,
  props: {
    kind: Property.StaticDropdown({
      displayName: 'Schema',
      required: true,
      options: { options: [{ label: 'Scholarly', value: 'scholarly' }, { label: 'Patent', value: 'patent' }] },
    }),
  },
  async run(context) {
    const props = context.propsValue as { kind: 'scholarly' | 'patent' }
    return lensRequest(context.auth, `/schema/${props.kind}`)
  },
})

const getUsageAction = createAction({
  name: 'get_api_usage',
  displayName: 'Get API Usage',
  description: 'Get Lens API subscription usage for scholarly or patent APIs.',
  requireAuth: true,
  props: {
    api: Property.StaticDropdown({
      displayName: 'API',
      required: true,
      options: {
        options: [
          { label: 'Scholarly API', value: 'scholarly_api' },
          { label: 'Patent API', value: 'patent_api' },
          { label: 'Scholarly Aggregation API', value: 'scholarly_aggregation_api' },
          { label: 'Patent Aggregation API', value: 'patent_aggregation_api' },
        ],
      },
    }),
  },
  async run(context) {
    const props = context.propsValue as { api: string }
    return lensRequest(context.auth, `/subscriptions/${encodeURIComponent(props.api)}/usage`)
  },
})

const newScholarlyResultsTrigger = createTrigger({
  name: 'new_scholarly_results',
  displayName: 'New Scholarly Results',
  description: 'Poll Lens scholarly search results and emit records whose Lens IDs were not present in the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'Search Body', required: true }),
  },
  sampleData: { lens_id: '000-000-000-000-000' },
  async onEnable(context) {
    const props = context.propsValue as { body: JsonObject }
    const data = await lensRequest(context.auth, '/scholarly/search', 'POST', props.body)
    await context.store.put('seenIds', searchResults(data).map(item => String(item.lens_id ?? item.lensId ?? '')).filter(Boolean))
  },
  async onDisable(context) {
    await context.store.put('seenIds', [])
  },
  async run(context) {
    const props = context.propsValue as { body: JsonObject }
    const data = await lensRequest(context.auth, '/scholarly/search', 'POST', props.body)
    const found = searchResults(data)
    const seen = new Set((await context.store.get('seenIds') as string[] | undefined) ?? [])
    const ids = found.map(item => String(item.lens_id ?? item.lensId ?? '')).filter(Boolean)
    await context.store.put('seenIds', ids)
    return found.filter(item => !seen.has(String(item.lens_id ?? item.lensId ?? '')))
  },
})

export const lens = createPiece({
  displayName: 'Lens.org',
  description: 'Search Lens scholarly works and patent records, retrieve records, schemas, and API usage.',
  logoUrl: 'https://weavz.io/integrations/lens.svg',
  authors: [],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE, PieceCategory.DEVELOPER_TOOLS],
  auth,
  actions: [searchAction('scholarly', 'Scholarly'), getAction('scholarly', 'Scholarly'), searchAction('patent', 'Patent'), getAction('patent', 'Patent'), getSchemaAction, getUsageAction],
  triggers: [newScholarlyResultsTrigger],
})
