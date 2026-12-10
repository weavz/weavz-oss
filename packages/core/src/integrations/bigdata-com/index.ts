import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.bigdata.com/v1'
const AGENTS_BASE_URL = 'https://agents.bigdata.com/v1'
const CUSTOM_METHODS = ['GET', 'POST'] as const

// Official Bigdata.com API docs checked 2026-06-21:
// https://docs.bigdata.com/getting-started/introduction
// https://docs.bigdata.com/getting-started/quickstart_guide
// https://docs.bigdata.com/getting-started/search/overview
// https://docs.bigdata.com/getting-started/quickstart_guide_research_agent
// API version anchor: api.bigdata.com/v1 and agents.bigdata.com/v1.

function isObject(value: unknown): value is JsonObject {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function getApiKey(auth: unknown): string {
  if (typeof auth === 'string' && auth.trim()) return auth.trim()
  if (isObject(auth) && typeof auth.apiKey === 'string') return auth.apiKey.trim()
  if (isObject(auth) && isObject(auth.props) && typeof auth.props.apiKey === 'string') return auth.props.apiKey.trim()
  throw new Error('Bigdata.com API key is required.')
}

function clean(values: JsonObject): JsonObject {
  const result: JsonObject = {}
  for (const [key, value] of Object.entries(values)) if (hasValue(value)) result[key] = value
  return result
}

function addQuery(url: URL, query?: JsonObject) {
  for (const [key, value] of Object.entries(query ?? {})) {
    if (!hasValue(value)) continue
    url.searchParams.set(key, String(value))
  }
}

function boundedNumber(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, Math.trunc(parsed)))
}

async function bigdataRequest(apiKey: string, path: string, options: { method?: string; query?: JsonObject; body?: unknown } = {}): Promise<unknown> {
  const method = (options.method ?? 'POST').toUpperCase()
  const normalizedPath = path.startsWith('/') ? path : `/${path}`
  if (/^https?:\/\//i.test(normalizedPath) || normalizedPath.startsWith('//')) throw new Error('Bigdata.com API path must be relative.')
  if (/%(?:2e|2f|5c)/i.test(normalizedPath)) throw new Error('Bigdata.com API path must not contain encoded dot, slash, or backslash characters.')
  const url = new URL(`${BASE_URL}${normalizedPath}`)
  if (url.origin !== 'https://api.bigdata.com') throw new Error('Bigdata.com API path escaped the api.bigdata.com host.')
  addQuery(url, options.query)
  const hasBody = options.body !== undefined && method !== 'GET' && method !== 'HEAD'
  const response = await fetch(url.toString(), {
    method,
    headers: { Accept: 'application/json', 'X-API-KEY': apiKey, ...(hasBody ? { 'Content-Type': 'application/json' } : {}) },
    ...(hasBody ? { body: JSON.stringify(options.body) } : {}),
  })
  const text = await response.text()
  let payload: unknown = text
  try { payload = text ? JSON.parse(text) : null } catch { payload = { body: text } }
  if (!response.ok) {
    const message = isObject(payload) ? String(payload.message ?? payload.error ?? JSON.stringify(payload)) : String(payload)
    throw new Error(`Bigdata.com API error (${response.status}): ${message}`)
  }
  return payload
}

async function bigdataAgentRequest(apiKey: string, body: unknown): Promise<unknown> {
  const response = await fetch(`${AGENTS_BASE_URL}/research-agent`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'X-API-KEY': apiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const text = await response.text()
  let payload: unknown = text
  try { payload = text ? JSON.parse(text) : null } catch { payload = { body: text } }
  if (!response.ok) {
    const message = isObject(payload) ? String(payload.message ?? payload.error ?? JSON.stringify(payload)) : String(payload)
    throw new Error(`Bigdata.com Research Agent error (${response.status}): ${message}`)
  }
  return payload
}

function entityFilter(entityIds?: unknown): JsonObject | undefined {
  if (typeof entityIds !== 'string' || !entityIds.trim()) return undefined
  return { any_of: entityIds.split(',').map(item => item.trim()).filter(Boolean) }
}

const searchDocuments = createAction({
  name: 'search_documents',
  displayName: 'Search Documents',
  description: 'Search Bigdata.com premium and optional web content for grounded company, market, and macro intelligence.',
  requireAuth: true,
  props: {
    text: Property.LongText({ displayName: 'Search Text', description: 'Natural-language search text.', required: true }),
    entityIds: Property.ShortText({ displayName: 'Entity IDs', description: 'Comma-separated Bigdata Knowledge Graph entity IDs.', required: false }),
    startTimestamp: Property.ShortText({ displayName: 'Start Timestamp', description: 'ISO timestamp.', required: false }),
    endTimestamp: Property.ShortText({ displayName: 'End Timestamp', description: 'ISO timestamp.', required: false }),
    sentimentMin: Property.Number({ displayName: 'Minimum Sentiment', description: 'Minimum sentiment from -1 to 1.', required: false }),
    sentimentMax: Property.Number({ displayName: 'Maximum Sentiment', description: 'Maximum sentiment from -1 to 1.', required: false }),
    includeWeb: Property.Checkbox({ displayName: 'Include Web Results', required: false, defaultValue: false }),
    maxChunks: Property.Number({ displayName: 'Max Chunks', description: 'Maximum chunks to retrieve, capped at 1000.', required: false, defaultValue: 10 }),
    searchMode: Property.StaticDropdown({ displayName: 'Search Mode', required: false, defaultValue: 'fast', options: { options: [{ label: 'Fast', value: 'fast' }, { label: 'Precise', value: 'precise' }] } }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const filters = clean({
      timestamp: props.startTimestamp || props.endTimestamp ? clean({ start: props.startTimestamp, end: props.endTimestamp }) : undefined,
      entity: entityFilter(props.entityIds),
      sentiment: props.sentimentMin !== undefined || props.sentimentMax !== undefined ? clean({ values: [props.sentimentMin ?? -1, props.sentimentMax ?? 1] }) : undefined,
    })
    return bigdataRequest(getApiKey(context.auth), '/search', {
      method: 'POST',
      body: clean({
        search_mode: props.searchMode ?? 'fast',
        query: clean({
          text: props.text,
          filters: Object.keys(filters).length ? filters : undefined,
          external_search: props.includeWeb ? { mode: 'INCLUDE', values: ['web'] } : undefined,
          max_chunks: boundedNumber(props.maxChunks, 10, 1, 1000),
        }),
      }),
    })
  },
})

const rawSearch = createAction({
  name: 'raw_search',
  displayName: 'Raw Search',
  description: 'Run a caller-supplied Bigdata.com /v1/search request body for advanced filters.',
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'Search Body', description: 'Complete JSON body for POST /v1/search.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { body: unknown }
    return bigdataRequest(getApiKey(context.auth), '/search', { method: 'POST', body: props.body })
  },
})

const researchAgent = createAction({
  name: 'research_agent',
  displayName: 'Research Agent',
  description: 'Send a conversational research request to the Bigdata.com Research Agent endpoint.',
  requireAuth: true,
  props: {
    message: Property.LongText({ displayName: 'Message', required: true }),
    researchEffort: Property.StaticDropdown({ displayName: 'Research Effort', required: false, defaultValue: 'standard', options: { options: [{ label: 'Standard', value: 'standard' }, { label: 'Lite', value: 'lite' }] } }),
    chatId: Property.ShortText({ displayName: 'Chat ID', description: 'Optional existing chat_id for conversation continuity.', required: false }),
    checkpointId: Property.ShortText({ displayName: 'Checkpoint ID', description: 'Optional checkpoint_id for conversation continuity.', required: false }),
    bodyOverrides: Property.Json({ displayName: 'Body Overrides', description: 'Optional additional official request fields for your account configuration.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const body = clean({ message: props.message, research_effort: props.researchEffort ?? 'standard', chat_id: props.chatId, checkpoint_id: props.checkpointId, ...(isObject(props.bodyOverrides) ? props.bodyOverrides : {}) })
    return bigdataAgentRequest(getApiKey(context.auth), body)
  },
})

const getEntitiesById = createAction({
  name: 'get_entities_by_id',
  displayName: 'Get Entities By ID',
  description: 'Retrieve up to 100 Bigdata.com Knowledge Graph entities by RavenPack ID.',
  requireAuth: true,
  props: {
    ids: Property.ShortText({ displayName: 'Entity IDs', description: 'Comma-separated RavenPack entity IDs.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const values = String(props.ids ?? '').split(',').map(value => value.trim()).filter(Boolean).slice(0, 100)
    return bigdataRequest(getApiKey(context.auth), '/knowledge-graph/entities/id', { method: 'POST', body: { values } })
  },
})

function lookupCompaniesAction(name: string, displayName: string, path: string, description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      values: Property.ShortText({ displayName: 'Values', description: 'Comma-separated identifiers. Up to 100 are sent.', required: true }),
    },
    async run(context) {
      const props = context.propsValue as JsonObject
      const values = String(props.values ?? '').split(',').map(value => value.trim()).filter(Boolean).slice(0, 100)
      return bigdataRequest(getApiKey(context.auth), path, { method: 'POST', body: { values } })
    },
  })
}

const companyScreener = createAction({
  name: 'company_screener',
  displayName: 'Company Screener',
  description: 'Run a Bigdata.com company screener query for public-market discovery.',
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'Screener Body', description: 'Official request body for POST /v1/company-screener/query.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { body: unknown }
    return bigdataRequest(getApiKey(context.auth), '/company-screener/query', { method: 'POST', body: props.body })
  },
})

const getSubsidiaries = createAction({
  name: 'get_subsidiaries',
  displayName: 'Get Subsidiaries',
  description: 'Return the subsidiary hierarchy for a company identifier.',
  requireAuth: true,
  props: {
    identifierType: Property.StaticDropdown({ displayName: 'Identifier Type', required: true, defaultValue: 'rp_entity_id', options: { options: [{ label: 'RavenPack Entity ID', value: 'rp_entity_id' }, { label: 'ISIN', value: 'isin' }, { label: 'CUSIP', value: 'cusip' }, { label: 'SEDOL', value: 'sedol' }, { label: 'Listing', value: 'listing' }] } }),
    identifierValue: Property.ShortText({ displayName: 'Identifier Value', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return bigdataRequest(getApiKey(context.auth), '/knowledge-graph/subsidiaries/query', { method: 'POST', body: { identifier: { type: props.identifierType ?? 'rp_entity_id', value: props.identifierValue } } })
  },
})

const getQuote = createAction({
  name: 'get_quote',
  displayName: 'Get Quote',
  description: 'Request market quote data for an asset identifier.',
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'Quote Body', description: 'Official request body for POST /v1/quote/query.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { body: unknown }
    return bigdataRequest(getApiKey(context.auth), '/quote/query', { method: 'POST', body: props.body })
  },
})

const getSubscriptionQuotas = createAction({
  name: 'get_subscription_quotas',
  displayName: 'Get Subscription Quotas',
  description: 'Return current Bigdata.com subscription quotas and usage.',
  requireAuth: true,
  props: {},
  async run(context) {
    return bigdataRequest(getApiKey(context.auth), '/subscription/quotas', { method: 'GET' })
  },
})

const customApiCall = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a guarded custom call to api.bigdata.com/v1. The API key is added automatically.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({ displayName: 'Method', required: true, defaultValue: 'POST', options: { options: CUSTOM_METHODS.map(method => ({ label: method, value: method })) } }),
    path: Property.ShortText({ displayName: 'Path', description: 'Relative v1 path such as /search.', required: true }),
    queryParams: Property.Json({ displayName: 'Query Parameters', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { method: string; path: string; queryParams?: JsonObject; body?: unknown }
    return bigdataRequest(getApiKey(context.auth), props.path, { method: props.method, query: isObject(props.queryParams) ? props.queryParams : undefined, body: props.body })
  },
})

export const bigdataCom = createPiece({
  displayName: 'Bigdata.com',
  description: 'Grounded business, financial, and market intelligence search, research, and Knowledge Graph APIs from Bigdata.com.',
  logoUrl: 'https://weavz.io/integrations/bigdata-com.svg',
  authors: [],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE, PieceCategory.ARTIFICIAL_INTELLIGENCE],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Bigdata.com REST API key sent with the X-API-KEY header.',
    required: true,
  }),
  actions: [
    searchDocuments,
    rawSearch,
    researchAgent,
    getEntitiesById,
    lookupCompaniesAction('get_companies_by_isin', 'Get Companies By ISIN', '/knowledge-graph/companies/isin', 'Locate companies by ISIN codes.'),
    lookupCompaniesAction('get_companies_by_cusip', 'Get Companies By CUSIP', '/knowledge-graph/companies/cusip', 'Locate companies by CUSIP codes.'),
    lookupCompaniesAction('get_companies_by_sedol', 'Get Companies By SEDOL', '/knowledge-graph/companies/sedol', 'Locate companies by SEDOL codes.'),
    lookupCompaniesAction('get_companies_by_listing', 'Get Companies By Listing', '/knowledge-graph/companies/listing', 'Locate companies by market listing identifiers.'),
    getSubsidiaries,
    companyScreener,
    getQuote,
    getSubscriptionQuotas,
    customApiCall,
  ],
  triggers: [],
})
