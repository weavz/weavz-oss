import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://premium.aiera.com/api'
const CUSTOM_METHODS = ['GET', 'POST', 'PUT', 'DELETE'] as const

// Official Aiera REST API docs checked 2026-06-21:
// https://rest.aiera.com/
// https://rest.aiera.com/docs/authentication
// https://rest.aiera.com/docs/find-events
// API version anchor: documented REST endpoints under premium.aiera.com/api.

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
  throw new Error('Aiera API key is required.')
}

function clean(values: JsonObject): JsonObject {
  const result: JsonObject = {}
  for (const [key, value] of Object.entries(values)) if (hasValue(value)) result[key] = value
  return result
}

function addQuery(url: URL, query?: JsonObject) {
  for (const [key, value] of Object.entries(query ?? {})) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      for (const item of value) if (hasValue(item)) url.searchParams.append(key, String(item))
    } else {
      url.searchParams.set(key, String(value))
    }
  }
}

function boundedNumber(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, Math.trunc(parsed)))
}

async function aieraRequest(apiKey: string, path: string, options: { method?: string; query?: JsonObject; body?: unknown } = {}): Promise<unknown> {
  const method = (options.method ?? 'GET').toUpperCase()
  const normalizedPath = path.startsWith('/') ? path : `/${path}`
  if (/^https?:\/\//i.test(normalizedPath) || normalizedPath.startsWith('//')) throw new Error('Aiera API path must be relative.')
  if (/%(?:2e|2f|5c)/i.test(normalizedPath)) throw new Error('Aiera API path must not contain encoded dot, slash, or backslash characters.')
  const url = new URL(`${BASE_URL}${normalizedPath}`)
  if (url.origin !== 'https://premium.aiera.com') throw new Error('Aiera API path escaped the premium.aiera.com host.')
  addQuery(url, options.query)
  const hasBody = options.body !== undefined && method !== 'GET' && method !== 'HEAD'
  const response = await fetch(url.toString(), {
    method,
    headers: { Accept: 'application/json', 'X-API-Key': apiKey, ...(hasBody ? { 'Content-Type': 'application/json' } : {}) },
    ...(hasBody ? { body: JSON.stringify(options.body) } : {}),
  })
  const text = await response.text()
  let payload: unknown = text
  try { payload = text ? JSON.parse(text) : null } catch { payload = { body: text } }
  if (!response.ok) {
    const message = isObject(payload) ? String(payload.message ?? payload.error ?? JSON.stringify(payload)) : String(payload)
    throw new Error(`Aiera API error (${response.status}): ${message}`)
  }
  return payload
}

const validateConnection = createAction({
  name: 'validate_connection',
  displayName: 'Validate Connection',
  description: 'Validate the Aiera API key using the status endpoint.',
  requireAuth: true,
  props: {},
  async run(context) {
    return aieraRequest(getApiKey(context.auth), '/status')
  },
})

const findCompanies = createAction({
  name: 'find_companies',
  displayName: 'Find Companies',
  description: 'Search Aiera company profiles by query text or ticker.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query', description: 'Company name or search text.', required: false }),
    ticker: Property.ShortText({ displayName: 'Ticker', description: 'Ticker or Bloomberg ticker.', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    pageSize: Property.Number({ displayName: 'Page Size', description: 'Aiera endpoints generally cap page size at 100.', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return aieraRequest(getApiKey(context.auth), '/companies-v1', {
      query: clean({
        query: props.query,
        bloomberg_ticker: props.ticker,
        page: props.page ?? 1,
        page_size: boundedNumber(props.pageSize, 100, 10, 100),
      }),
    })
  },
})

const getCompany = createAction({
  name: 'get_company',
  displayName: 'Get Company',
  description: 'Retrieve an Aiera company by company ID.',
  requireAuth: true,
  props: {
    companyId: Property.Number({ displayName: 'Company ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { companyId: number }
    return aieraRequest(getApiKey(context.auth), '/companies-v1', { query: { company_id: props.companyId } })
  },
})

const findEvents = createAction({
  name: 'find_events',
  displayName: 'Find Events',
  description: 'Find Aiera earnings calls, investor days, conferences, and other events.',
  requireAuth: true,
  props: {
    startDate: Property.ShortText({ displayName: 'Start Date', description: 'Start date or datetime.', required: false }),
    endDate: Property.ShortText({ displayName: 'End Date', description: 'End date or datetime. Aiera docs note a max eight-week future window.', required: false }),
    modifiedSince: Property.ShortText({ displayName: 'Modified Since', description: 'Datetime for sync workflows.', required: false }),
    eventType: Property.ShortText({ displayName: 'Event Type', description: 'Comma-separated: earnings, presentation, investor_meeting, shareholder_meeting.', required: false }),
    ticker: Property.ShortText({ displayName: 'Ticker', description: 'Bloomberg ticker or other supported equity identifier.', required: false }),
    companyId: Property.Number({ displayName: 'Company ID', required: false }),
    equityId: Property.Number({ displayName: 'Equity ID', required: false }),
    eventIds: Property.ShortText({ displayName: 'Event IDs', description: 'Comma-separated event IDs.', required: false }),
    withTranscripts: Property.Checkbox({ displayName: 'With Transcripts', required: false, defaultValue: false }),
    includeCompanyMetadata: Property.Checkbox({ displayName: 'Include Company Metadata', required: false, defaultValue: true }),
    linguistics: Property.Checkbox({ displayName: 'Include Linguistics', description: 'Include topics, sentiment, and summaries when entitled.', required: false, defaultValue: false }),
    pricing: Property.Checkbox({ displayName: 'Include Pricing', required: false, defaultValue: false }),
    simplified: Property.Checkbox({ displayName: 'Simplified', description: 'Use faster, less-enriched responses.', required: false, defaultValue: true }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    pageSize: Property.Number({ displayName: 'Page Size', description: '10-100. Aiera caps event search at 1000 events over 10 pages.', required: false, defaultValue: 100 }),
    sortKey: Property.StaticDropdown({ displayName: 'Sort Key', required: false, defaultValue: 'event_date_desc', options: { options: [{ label: 'Event Date Desc', value: 'event_date_desc' }, { label: 'Event Date Asc', value: 'event_date_asc' }, { label: 'Event ID Desc', value: 'event_id_desc' }, { label: 'Event ID Asc', value: 'event_id_asc' }] } }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return aieraRequest(getApiKey(context.auth), '/events-v2', {
      query: clean({
        start_date: props.startDate,
        end_date: props.endDate,
        modified_since: props.modifiedSince,
        event_type: props.eventType,
        bloomberg_ticker: props.ticker,
        company_id: props.companyId,
        equity_id: props.equityId,
        event_ids: props.eventIds,
        with_transcripts: props.withTranscripts,
        include_company_metadata: props.includeCompanyMetadata,
        linguistics: props.linguistics,
        pricing: props.pricing,
        simplified: props.simplified,
        page: props.page ?? 1,
        page_size: boundedNumber(props.pageSize, 100, 10, 100),
        sort_key: props.sortKey ?? 'event_date_desc',
      }),
    })
  },
})

const getEvent = createAction({
  name: 'get_event',
  displayName: 'Get Event',
  description: 'Retrieve one Aiera event by event ID.',
  requireAuth: true,
  props: {
    eventId: Property.Number({ displayName: 'Event ID', required: true }),
    linguistics: Property.Checkbox({ displayName: 'Include Linguistics', required: false, defaultValue: false }),
    transcripts: Property.Checkbox({ displayName: 'Include Transcripts', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return aieraRequest(getApiKey(context.auth), `/events-v2/${encodeURIComponent(String(props.eventId))}`, { query: clean({ linguistics: props.linguistics, transcripts: props.transcripts }) })
  },
})

const getTranscripts = createAction({
  name: 'get_transcripts',
  displayName: 'Get Transcripts',
  description: 'Get transcript data for an Aiera event.',
  requireAuth: true,
  props: {
    eventId: Property.Number({ displayName: 'Event ID', required: true }),
    wordOffsets: Property.Checkbox({ displayName: 'Word Offsets', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return aieraRequest(getApiKey(context.auth), `/events-v2/${encodeURIComponent(String(props.eventId))}/transcript`, { query: clean({ word_offsets: props.wordOffsets }) })
  },
})

const findFilings = createAction({
  name: 'find_filings',
  displayName: 'Find Filings',
  description: 'Find SEC filings and regulatory documents available through Aiera.',
  requireAuth: true,
  props: {
    ticker: Property.ShortText({ displayName: 'Ticker', required: false }),
    companyId: Property.Number({ displayName: 'Company ID', required: false }),
    filingType: Property.ShortText({ displayName: 'Filing Type', description: 'Examples: 10-K, 10-Q, 8-K.', required: false }),
    startDate: Property.ShortText({ displayName: 'Start Date', required: false }),
    endDate: Property.ShortText({ displayName: 'End Date', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return aieraRequest(getApiKey(context.auth), '/filings', { query: clean({ ticker: props.ticker, company_id: props.companyId, filing_type: props.filingType, start_date: props.startDate, end_date: props.endDate, page: props.page ?? 1, page_size: boundedNumber(props.pageSize, 100, 10, 100) }) })
  },
})

const sendChatPrompt = createAction({
  name: 'send_chat_prompt',
  displayName: 'Send Chat Prompt',
  description: 'Send a prompt to an existing Aiera Chat session for financial research workflows.',
  requireAuth: true,
  props: {
    sessionId: Property.ShortText({ displayName: 'Session ID', required: true }),
    prompt: Property.LongText({ displayName: 'Prompt', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { sessionId: string; prompt: string }
    return aieraRequest(getApiKey(context.auth), `/chat-v1/sessions/${encodeURIComponent(props.sessionId)}/prompt`, { method: 'POST', body: { content: props.prompt } })
  },
})

const customApiCall = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a guarded custom call to premium.aiera.com/api. The API key is added automatically.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({ displayName: 'Method', required: true, defaultValue: 'GET', options: { options: CUSTOM_METHODS.map(method => ({ label: method, value: method })) } }),
    path: Property.ShortText({ displayName: 'Path', description: 'Relative API path such as /events-v2.', required: true }),
    queryParams: Property.Json({ displayName: 'Query Parameters', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { method: string; path: string; queryParams?: JsonObject; body?: unknown }
    return aieraRequest(getApiKey(context.auth), props.path, { method: props.method, query: isObject(props.queryParams) ? props.queryParams : undefined, body: props.body })
  },
})

export const aiera = createPiece({
  displayName: 'Aiera',
  description: 'Financial intelligence API for corporate events, transcripts, filings, company publications, research, and chat workflows.',
  logoUrl: 'https://weavz.io/integrations/aiera.svg',
  authors: [],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Aiera REST API key sent with the X-API-Key header.',
    required: true,
  }),
  actions: [validateConnection, findCompanies, getCompany, findEvents, getEvent, getTranscripts, findFilings, sendChatPrompt, customApiCall],
  triggers: [],
})
