import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type JsonObject = Record<string, unknown>
type WebhookContext = {
  payload?: unknown
}

const BASE_URL = 'https://api.quartr.com/public/v3'
const CUSTOM_METHODS = ['GET'] as const

// Official Quartr Public API docs checked 2026-06-21:
// https://quartr.com/docs/api-reference
// https://quartr.com/docs/api-reference/companies/list-companies
// https://quartr.com/docs/api-reference/events/list-events
// https://quartr.com/docs/webhooks/getting-started
// API version anchor: public/v3.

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
  throw new Error('Quartr API key is required.')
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

function listQuery(props: JsonObject): JsonObject {
  return clean({
    countries: props.countries,
    exchanges: props.exchanges,
    tickers: props.tickers,
    limit: boundedNumber(props.limit, 10, 1, 500),
    cursor: props.cursor,
    direction: props.direction ?? 'asc',
    updatedBefore: props.updatedBefore,
    updatedAfter: props.updatedAfter,
    ids: props.ids,
    isins: props.isins,
    ciks: props.ciks,
    openfigis: props.openfigis,
  })
}

async function quartrRequest(apiKey: string, path: string, query?: JsonObject): Promise<unknown> {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`
  if (/^https?:\/\//i.test(normalizedPath) || normalizedPath.startsWith('//')) throw new Error('Quartr API path must be relative.')
  if (/%(?:2e|2f|5c)/i.test(normalizedPath)) throw new Error('Quartr API path must not contain encoded dot, slash, or backslash characters.')
  const url = new URL(`${BASE_URL}${normalizedPath}`)
  if (url.origin !== 'https://api.quartr.com') throw new Error('Quartr API path escaped the api.quartr.com host.')
  addQuery(url, query)
  const response = await fetch(url.toString(), {
    method: 'GET',
    headers: { Accept: 'application/json', 'x-api-key': apiKey },
  })
  const text = await response.text()
  let payload: unknown = text
  try { payload = text ? JSON.parse(text) : null } catch { payload = { body: text } }
  if (!response.ok) {
    const message = isObject(payload) ? String(payload.message ?? payload.error ?? JSON.stringify(payload)) : String(payload)
    throw new Error(`Quartr API error (${response.status}): ${message}`)
  }
  return payload
}

const sharedListProps = {
  countries: Property.ShortText({ displayName: 'Countries', description: 'Comma-separated ISO 3166-1 alpha-2 country codes, for example US,CA.', required: false }),
  exchanges: Property.ShortText({ displayName: 'Exchanges', description: 'Comma-separated exchange symbols without spaces.', required: false }),
  tickers: Property.ShortText({ displayName: 'Tickers', description: 'Comma-separated tickers such as AAPL,AMZN.', required: false }),
  ids: Property.ShortText({ displayName: 'IDs', description: 'Comma-separated Quartr IDs.', required: false }),
  isins: Property.ShortText({ displayName: 'ISINs', description: 'Comma-separated ISINs.', required: false }),
  ciks: Property.ShortText({ displayName: 'CIKs', description: 'Comma-separated SEC CIKs.', required: false }),
  openfigis: Property.ShortText({ displayName: 'OpenFIGIs', description: 'Comma-separated OpenFIGI codes.', required: false }),
  updatedAfter: Property.ShortText({ displayName: 'Updated After', description: 'ISO 8601 timestamp.', required: false }),
  updatedBefore: Property.ShortText({ displayName: 'Updated Before', description: 'ISO 8601 timestamp.', required: false }),
  limit: Property.Number({ displayName: 'Limit', description: 'Maximum items to return, 1-500.', required: false, defaultValue: 10 }),
  cursor: Property.Number({ displayName: 'Cursor', description: 'Pagination cursor from the previous response.', required: false }),
  direction: Property.StaticDropdown({ displayName: 'Direction', required: false, defaultValue: 'asc', options: { options: [{ label: 'Ascending', value: 'asc' }, { label: 'Descending', value: 'desc' }] } }),
}

const listCompanies = createAction({
  name: 'list_companies',
  displayName: 'List Companies',
  description: 'List Quartr company metadata and identifiers with cursor pagination.',
  requireAuth: true,
  props: sharedListProps,
  async run(context) {
    return quartrRequest(getApiKey(context.auth), '/companies', listQuery(context.propsValue as JsonObject))
  },
})

const retrieveCompany = createAction({
  name: 'retrieve_company',
  displayName: 'Retrieve Company',
  description: 'Retrieve one Quartr company by ID.',
  requireAuth: true,
  props: {
    companyId: Property.Number({ displayName: 'Company ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { companyId: number }
    return quartrRequest(getApiKey(context.auth), `/companies/${encodeURIComponent(String(props.companyId))}`)
  },
})

const listEvents = createAction({
  name: 'list_events',
  displayName: 'List Events',
  description: 'List historical Quartr events, filterable by company, ticker, event type, and date.',
  requireAuth: true,
  props: {
    ...sharedListProps,
    companyIds: Property.ShortText({ displayName: 'Company IDs', description: 'Comma-separated Quartr company IDs.', required: false }),
    typeIds: Property.ShortText({ displayName: 'Event Type IDs', description: 'Comma-separated event type IDs.', required: false }),
    startDate: Property.ShortText({ displayName: 'Start Date', description: 'ISO 8601 timestamp.', required: false }),
    endDate: Property.ShortText({ displayName: 'End Date', description: 'ISO 8601 timestamp.', required: false }),
    sortBy: Property.StaticDropdown({ displayName: 'Sort By', required: false, defaultValue: 'id', options: { options: [{ label: 'ID', value: 'id' }, { label: 'Date', value: 'date' }] } }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return quartrRequest(getApiKey(context.auth), '/events', clean({ ...listQuery(props), companyIds: props.companyIds, typeIds: props.typeIds, startDate: props.startDate, endDate: props.endDate, sortBy: props.sortBy ?? 'id' }))
  },
})

const retrieveEvent = createAction({
  name: 'retrieve_event',
  displayName: 'Retrieve Event',
  description: 'Retrieve one Quartr event by ID.',
  requireAuth: true,
  props: {
    eventId: Property.Number({ displayName: 'Event ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { eventId: number }
    return quartrRequest(getApiKey(context.auth), `/events/${encodeURIComponent(String(props.eventId))}`)
  },
})

function listContentAction(name: string, displayName: string, path: string, description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      ...sharedListProps,
      eventIds: Property.ShortText({ displayName: 'Event IDs', description: 'Comma-separated Quartr event IDs.', required: false }),
      companyIds: Property.ShortText({ displayName: 'Company IDs', description: 'Comma-separated Quartr company IDs.', required: false }),
      startDate: Property.ShortText({ displayName: 'Start Date', description: 'ISO 8601 timestamp.', required: false }),
      endDate: Property.ShortText({ displayName: 'End Date', description: 'ISO 8601 timestamp.', required: false }),
    },
    async run(context) {
      const props = context.propsValue as JsonObject
      return quartrRequest(getApiKey(context.auth), path, clean({ ...listQuery(props), eventIds: props.eventIds, companyIds: props.companyIds, startDate: props.startDate, endDate: props.endDate }))
    },
  })
}

const retrieveEventSummary = createAction({
  name: 'retrieve_event_summary',
  displayName: 'Retrieve Event Summary',
  description: 'Retrieve an AI-generated Quartr event summary when the account has summary access.',
  requireAuth: true,
  props: {
    eventId: Property.Number({ displayName: 'Event ID', required: true }),
    summaryType: Property.StaticDropdown({ displayName: 'Summary Type', required: false, defaultValue: 'short', options: { options: [{ label: 'Line', value: 'line' }, { label: 'Short', value: 'short' }, { label: 'Long', value: 'long' }] } }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { eventId: number; summaryType?: string }
    return quartrRequest(getApiKey(context.auth), `/events/${encodeURIComponent(String(props.eventId))}/summary`, clean({ type: props.summaryType ?? 'short' }))
  },
})

const listLiveEvents = createAction({
  name: 'list_live_events',
  displayName: 'List Live Events',
  description: 'List Quartr live events available to the account.',
  requireAuth: true,
  props: {
    ...sharedListProps,
    startDate: Property.ShortText({ displayName: 'Start Date', description: 'ISO 8601 timestamp.', required: false }),
    endDate: Property.ShortText({ displayName: 'End Date', description: 'ISO 8601 timestamp.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return quartrRequest(getApiKey(context.auth), '/live/events', clean({ ...listQuery(props), startDate: props.startDate, endDate: props.endDate }))
  },
})

const customApiCall = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a guarded GET request to api.quartr.com/public/v3. The API key is added automatically.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({ displayName: 'Method', required: true, defaultValue: 'GET', options: { options: CUSTOM_METHODS.map(method => ({ label: method, value: method })) } }),
    path: Property.ShortText({ displayName: 'Path', description: 'Relative public/v3 path such as /companies or /events.', required: true }),
    queryParams: Property.Json({ displayName: 'Query Parameters', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { path: string; queryParams?: JsonObject }
    return quartrRequest(getApiKey(context.auth), props.path, isObject(props.queryParams) ? props.queryParams : undefined)
  },
})

const webhookEventReceived = createTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: 'Receive Quartr portal-managed webhook payloads. Signature headers are not verified by this trigger.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {},
  sampleData: { timestamp: '2026-06-21T10:00:00Z', type: 'event.updated', data: { id: 128301, title: 'Q1 2024' }, previousAttributes: { title: 'Q1' } },
  async onEnable() {},
  async onDisable() {},
  async run(context) {
    const payload = (context as unknown as WebhookContext).payload
    const body = isObject(payload) && isObject(payload.body) ? payload.body : payload
    return [isObject(body) ? body : { body }]
  },
})

export const quartr = createPiece({
  displayName: 'Quartr',
  description: 'Public-company events, transcripts, reports, slides, summaries, and portal-managed data-change webhooks from Quartr.',
  logoUrl: 'https://weavz.io/integrations/quartr.svg',
  authors: [],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Quartr Public API key. API access and datasets are contract-gated.',
    required: true,
  }),
  actions: [
    listCompanies,
    retrieveCompany,
    listEvents,
    retrieveEvent,
    listContentAction('list_documents', 'List Documents', '/documents', 'List Quartr event documents.'),
    listContentAction('list_reports', 'List Reports', '/reports', 'List Quartr reports.'),
    listContentAction('list_slide_decks', 'List Slide Decks', '/slide-decks', 'List Quartr slide decks.'),
    listContentAction('list_transcripts', 'List Transcripts', '/transcripts', 'List Quartr transcripts.'),
    retrieveEventSummary,
    listLiveEvents,
    customApiCall,
  ],
  triggers: [webhookEventReceived],
})
