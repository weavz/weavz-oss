import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { fetchSafePublicUrl } from '../url-safety'

type JsonObject = Record<string, unknown>
type PropertyMap = Record<string, any>
type MeltwaterMethod = 'GET' | 'POST' | 'PUT' | 'DELETE'

const API_ORIGIN = 'https://api.meltwater.com'
const DEFAULT_TRIGGER_SEEN_LIMIT = 2000

function isObject(value: unknown): value is JsonObject {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function clean(input: JsonObject): JsonObject {
  const out: JsonObject = {}
  for (const [key, value] of Object.entries(input)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value) && value.length === 0) continue
    if (isObject(value) && Object.keys(value).length === 0) continue
    out[key] = value
  }
  return out
}

function parseJson(value: unknown, label: string): unknown {
  if (!hasValue(value)) return undefined
  if (typeof value !== 'string') return value
  const text = value.trim()
  if (!text) return undefined
  try {
    return JSON.parse(text)
  } catch {
    throw new Error(`${label} must be valid JSON.`)
  }
}

function jsonObject(value: unknown, label: string): JsonObject {
  const parsed = parseJson(value, label)
  if (parsed === undefined) return {}
  if (!isObject(parsed)) throw new Error(`${label} must be a JSON object.`)
  return parsed
}

function jsonArray(value: unknown, label: string): unknown[] {
  const parsed = parseJson(value, label)
  if (parsed === undefined) return []
  if (!Array.isArray(parsed)) throw new Error(`${label} must be a JSON array.`)
  return parsed
}

function stringList(value: unknown, label: string): string[] | undefined {
  if (!hasValue(value)) return undefined
  if (Array.isArray(value)) return value.map(item => String(item).trim()).filter(Boolean)
  if (typeof value === 'string') {
    const text = value.trim()
    if (!text) return undefined
    if (text.startsWith('[')) return jsonArray(text, label).map(item => String(item).trim()).filter(Boolean)
    return text.split(',').map(item => item.trim()).filter(Boolean)
  }
  throw new Error(`${label} must be a comma-separated string or JSON array.`)
}

function numberList(value: unknown, label: string): number[] | undefined {
  const values = stringList(value, label)
  if (!values) return undefined
  return values.map(item => {
    const number = Number(item)
    if (!Number.isFinite(number)) throw new Error(`${label} must contain only numbers.`)
    return number
  })
}

function csv(value: unknown, label: string): string | undefined {
  return stringList(value, label)?.join(',')
}

function numberValue(value: unknown, fallback: number, min: number, max: number): number {
  if (!hasValue(value)) return fallback
  const number = Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.min(max, Math.max(min, Math.floor(number)))
}

function requiredSegment(value: unknown, label: string): string {
  const text = String(value ?? '').trim()
  if (!text || text === '.' || text === '..' || /[/?#\\\0]/.test(text)) {
    throw new Error(`${label} must be a single path segment.`)
  }
  return encodeURIComponent(text)
}

function isoLocal(date: Date): string {
  return date.toISOString().replace(/\.\d{3}Z$/, '')
}

function normalizePath(path: string): string {
  const text = String(path || '').trim()
  if (!text) throw new Error('Meltwater API path is required.')
  let relative = text
  if (/^https?:\/\//i.test(text)) {
    const url = new URL(text)
    if (url.origin !== API_ORIGIN || !/^\/v[34]\//.test(url.pathname)) {
      throw new Error('Meltwater custom API URL must stay under https://api.meltwater.com/v3/ or /v4/.')
    }
    relative = `${url.pathname}${url.search}`
  }
  if (!relative.startsWith('/')) relative = `/${relative}`
  const pathOnly = relative.split(/[?#]/, 1)[0]
  if (!/^\/v[34]\//.test(pathOnly)) throw new Error('Meltwater API path must stay under /v3/ or /v4/.')
  if (/%(?:2e|2f|5c)/i.test(relative)) throw new Error('Meltwater API path must not contain encoded dot, slash, or backslash characters.')
  if (pathOnly.split('/').some(segment => segment === '.' || segment === '..')) throw new Error('Meltwater API path must not contain traversal segments.')
  return relative
}

function urlFor(path: string, query?: JsonObject): URL {
  const url = new URL(`${API_ORIGIN}${normalizePath(path)}`)
  for (const [key, value] of Object.entries(query ?? {})) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      for (const item of value) if (hasValue(item)) url.searchParams.append(key, String(item))
      continue
    }
    url.searchParams.set(key, String(value))
  }
  return url
}

function apiKey(auth: unknown): string {
  if (typeof auth === 'string' && auth.trim()) return auth.trim()
  const candidate = isObject(auth) && isObject(auth.props) ? auth.props : auth
  if (isObject(candidate)) {
    const value = candidate.apiKey ?? candidate.secret_text ?? candidate.token
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  throw new Error('Meltwater API token is required.')
}

async function readResponse(response: Response): Promise<unknown> {
  if (response.status === 204) return { success: true, status: response.status }
  const text = await response.text()
  if (!text) return { success: response.ok, status: response.status }
  const contentType = response.headers.get('content-type') || ''
  if (contentType.includes('json') || /^[\[{]/.test(text.trim())) {
    try {
      return JSON.parse(text)
    } catch {
      // Fall through to text response.
    }
  }
  return { body: text, status: response.status, contentType }
}

function errorText(payload: unknown): string {
  if (isObject(payload)) {
    const detail = payload.error ?? payload.message ?? payload.detail ?? payload.errors ?? payload.body
    if (typeof detail === 'string') return detail
    if (detail !== undefined) return JSON.stringify(detail)
  }
  return typeof payload === 'string' ? payload : JSON.stringify(payload)
}

async function meltwaterRequest<T = unknown>(
  auth: unknown,
  path: string,
  options: { method?: MeltwaterMethod; query?: JsonObject; body?: JsonObject; headers?: Record<string, string> } = {},
): Promise<T> {
  const method = options.method ?? 'GET'
  const normalizedPath = normalizePath(path)
  const key = apiKey(auth)
  const headers: Record<string, string> = {
    ...(normalizedPath.startsWith('/v4/') ? { 'X-API-Key': key } : { apikey: key }),
    Accept: 'application/json',
    ...(options.headers ?? {}),
  }
  const init: RequestInit = { method, headers, redirect: 'manual' }
  if (options.body !== undefined && method !== 'GET') {
    headers['Content-Type'] = 'application/json'
    init.body = JSON.stringify(options.body)
  }
  const response = await fetch(urlFor(normalizedPath, options.query).toString(), init)
  if (!response.ok) { await response.body?.cancel().catch(() => {}); throw new Error(`Meltwater API error (${response.status}).`) }
  const payload = await readResponse(response)
  return payload as T
}

function mergeBody(base: JsonObject, additional: unknown, label = 'Additional Body JSON'): JsonObject {
  return clean({ ...jsonObject(additional, label), ...base })
}

function queryWithCompany(props: JsonObject, extra: JsonObject = {}): JsonObject {
  return clean({ company_id: props.companyId, ...extra, ...jsonObject(props.additionalQuery, 'Additional Query JSON') })
}

function paginationProps(max = 100): PropertyMap {
  return {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    pageSize: Property.Number({ displayName: 'Page Size', description: `Maximum ${max}.`, required: false, defaultValue: Math.min(10, max) }),
  }
}

const companyIdProp = Property.ShortText({
  displayName: 'Company ID',
  description: 'Optional Meltwater company ID. Omit to use the token default company.',
  required: false,
})

const workspaceIdProp = Property.ShortText({
  displayName: 'Workspace ID',
  description: 'Required Explore+ workspace ID. Use none for account-level access when supported by Meltwater.',
  required: true,
})

const additionalQueryProp = Property.Json({
  displayName: 'Additional Query JSON',
  description: 'Optional extra query parameters supported by the current Meltwater API endpoint.',
  required: false,
})

const additionalBodyProp = Property.Json({
  displayName: 'Additional Body JSON',
  description: 'Optional extra request body fields supported by the current Meltwater API endpoint.',
  required: false,
})

const bodyJsonProp = Property.Json({
  displayName: 'Body JSON',
  description: 'Complete JSON request body matching the current Meltwater API schema.',
  required: true,
})

const timezoneProp = Property.ShortText({
  displayName: 'Time Zone',
  description: 'IANA timezone accepted by Meltwater, such as UTC or Europe/London.',
  required: true,
  defaultValue: 'UTC',
})

const startProp = Property.ShortText({
  displayName: 'Start',
  description: 'Start date/time accepted by Meltwater, for example 2026-07-01T00:00:00.',
  required: true,
})

const endProp = Property.ShortText({
  displayName: 'End',
  description: 'End date/time accepted by Meltwater, for example 2026-07-02T00:00:00.',
  required: true,
})

const periodProp = Property.StaticDropdown({
  displayName: 'Period',
  required: false,
  defaultValue: '24hours',
  options: { options: ['24hours', '7days', '30days', '12months'].map(value => ({ label: value, value })) },
})

const sortOrderProp = Property.StaticDropdown({
  displayName: 'Sort Order',
  required: false,
  defaultValue: 'desc',
  options: { options: ['desc', 'asc'].map(value => ({ label: value, value })) },
})

const caseSensitivityProp = Property.StaticDropdown({
  displayName: 'Case Sensitivity',
  required: false,
  defaultValue: 'no',
  options: { options: ['no', 'yes', 'hybrid'].map(value => ({ label: value, value })) },
})

const mentionSortByProp = Property.StaticDropdown({
  displayName: 'Sort By',
  required: false,
  defaultValue: 'date',
  options: {
    options: ['date', 'country', 'sentiment', 'language', 'title', 'reach', 'relevance', 'engagement', 'social_echo', 'prominence', 'views']
      .map(value => ({ label: value, value })),
  },
})

const ownedSourceProp = Property.StaticDropdown({
  displayName: 'Source',
  required: true,
  options: { options: ['facebook', 'instagram', 'linkedin', 'twitter', 'tiktok'].map(value => ({ label: value, value })) },
})

const ownedMetaSourceProp = Property.StaticDropdown({
  displayName: 'Source',
  required: true,
  options: { options: ['facebook', 'instagram'].map(value => ({ label: value, value })) },
})

const topPostSortByProp = Property.StaticDropdown({
  displayName: 'Sort By',
  required: false,
  defaultValue: 'created_at',
  options: {
    options: ['comment_count', 'comments', 'comments_count', 'created_at', 'engagement_rate', 'reactions_count', 'shares_count']
      .map(value => ({ label: value, value })),
  },
})

function savedSearchQueryProps(): PropertyMap {
  return {
    companyId: companyIdProp,
    queryType: Property.ShortText({ displayName: 'Query Type', description: 'Optional query_type filter from the Meltwater saved-search API.', required: false }),
    expandCombined: Property.Checkbox({ displayName: 'Expand Combined Searches', required: false, defaultValue: false }),
    additionalQuery: additionalQueryProp,
  }
}

function savedSearchBody(props: JsonObject): JsonObject {
  const explicit = jsonObject(props.body, 'Body JSON')
  if (Object.keys(explicit).length > 0) return explicit
  const filterSet = Object.keys(jsonObject(props.filterSet, 'Filter Set JSON')).length > 0
    ? jsonObject(props.filterSet, 'Filter Set JSON')
    : hasValue(props.filterSetId)
      ? { id: Number(props.filterSetId) }
      : undefined
  const query = clean({
    type: props.queryType || 'boolean',
    boolean: props.booleanQuery,
    case_sensitivity: props.caseSensitivity || 'no',
    filter_set: filterSet,
  })
  return { search: clean({ name: props.name, query }) }
}

function mentionSearchBody(props: JsonObject, fallbackLookbackMinutes?: number): JsonObject {
  const lookback = numberValue(props.lookbackMinutes, fallbackLookbackMinutes ?? 60, 1, 10080)
  const end = hasValue(props.end) ? String(props.end) : isoLocal(new Date())
  const start = hasValue(props.start) ? String(props.start) : isoLocal(new Date(Date.now() - lookback * 60 * 1000))
  return mergeBody({
    start,
    end,
    tz: props.timezone || 'UTC',
    page: numberValue(props.page, 1, 1, 10),
    page_size: numberValue(props.pageSize, 25, 1, 100),
    sort_by: props.sortBy || 'date',
    sort_order: props.sortOrder || 'desc',
    countries: stringList(props.countries, 'Countries'),
    languages: stringList(props.languages, 'Languages'),
    sentiments: stringList(props.sentiments, 'Sentiments'),
    sources: stringList(props.sources, 'Sources'),
    template: jsonObject(props.template, 'Template JSON').name ? jsonObject(props.template, 'Template JSON') : { name: 'api.json' },
  }, props.additionalBody)
}

function mentionSearchProps(requireDates = true): PropertyMap {
  return {
    searchId: Property.ShortText({ displayName: 'Saved Search ID', required: true }),
    companyId: companyIdProp,
    ...(requireDates
      ? { start: startProp, end: endProp }
      : { start: Property.ShortText({ displayName: 'Start', required: false }), end: Property.ShortText({ displayName: 'End', required: false }) }),
    timezone: timezoneProp,
    page: Property.Number({ displayName: 'Page', description: 'Meltwater caps earned search pages at 10.', required: false, defaultValue: 1 }),
    pageSize: Property.Number({ displayName: 'Page Size', description: 'Maximum 100.', required: false, defaultValue: 25 }),
    sortBy: mentionSortByProp,
    sortOrder: sortOrderProp,
    countries: Property.ShortText({ displayName: 'Countries', description: 'Comma-separated country codes or JSON array.', required: false }),
    languages: Property.ShortText({ displayName: 'Languages', description: 'Comma-separated language codes or JSON array.', required: false }),
    sentiments: Property.ShortText({ displayName: 'Sentiments', description: 'Comma-separated sentiments such as positive,negative,neutral.', required: false }),
    sources: Property.ShortText({ displayName: 'Sources', description: 'Comma-separated sources such as x,news,broadcast.', required: false }),
    template: Property.Json({ displayName: 'Template JSON', description: 'Optional template object. Defaults to { "name": "api.json" }.', required: false }),
    additionalBody: additionalBodyProp,
  }
}

function exportBody(props: JsonObject, rootKey: 'onetime_export' | 'recurring_export'): JsonObject {
  const explicit = jsonObject(props.body, 'Body JSON')
  if (Object.keys(explicit).length > 0) return explicit
  const value = clean({
    search_ids: numberList(props.searchIds, 'Search IDs'),
    start_date: props.startDate,
    end_date: props.endDate,
    format: props.format,
    tags: stringList(props.tags, 'Tags'),
    template: jsonObject(props.template, 'Template JSON').name ? jsonObject(props.template, 'Template JSON') : { name: 'api.json' },
    sample: jsonObject(props.sample, 'Sample JSON'),
    custom_categories: jsonObject(props.customCategories, 'Custom Categories JSON'),
    window_time_unit: props.windowTimeUnit,
    window_size: props.windowSize,
    window_time: props.windowTime,
    window_weekday: props.windowWeekday,
    window_monthday: props.windowMonthday,
  })
  return { [rootKey]: value }
}

function exportCreateProps(recurring = false): PropertyMap {
  return {
    companyId: companyIdProp,
    searchIds: Property.ShortText({ displayName: 'Search IDs', description: 'Comma-separated numeric saved search IDs or a JSON array.', required: false }),
    startDate: recurring ? Property.ShortText({ displayName: 'Start Date', required: false }) : Property.ShortText({ displayName: 'Start Date', description: 'Required unless Body JSON is supplied.', required: false }),
    endDate: recurring ? Property.ShortText({ displayName: 'End Date', required: false }) : Property.ShortText({ displayName: 'End Date', description: 'Required unless Body JSON is supplied.', required: false }),
    format: Property.StaticDropdown({
      displayName: 'Format',
      required: false,
      defaultValue: 'JSON',
      options: { options: ['JSON', 'CSV'].map(value => ({ label: value, value })) },
    }),
    tags: Property.ShortText({ displayName: 'Tags', description: 'Comma-separated tag names or JSON array.', required: false }),
    template: Property.Json({ displayName: 'Template JSON', description: 'Defaults to { "name": "api.json" } when omitted.', required: false }),
    sample: Property.Json({ displayName: 'Sample JSON', required: false }),
    customCategories: Property.Json({ displayName: 'Custom Categories JSON', required: false }),
    ...(recurring
      ? {
        windowTimeUnit: Property.StaticDropdown({
          displayName: 'Window Time Unit',
          required: false,
          options: { options: ['DAY', 'WEEK', 'MONTH'].map(value => ({ label: value, value })) },
        }),
        windowSize: Property.Number({ displayName: 'Window Size', required: false }),
        windowTime: Property.ShortText({ displayName: 'Window Time', description: 'Time of day such as 00:00:00.', required: false }),
        windowWeekday: Property.Number({ displayName: 'Window Weekday', description: 'Monday=1 through Sunday=7.', required: false }),
        windowMonthday: Property.Number({ displayName: 'Window Month Day', required: false }),
      }
      : {}),
    body: Property.Json({ displayName: 'Body JSON', description: 'Optional complete request body. When supplied it is sent as-is.', required: false }),
  }
}

function analyticsQuery(props: JsonObject): JsonObject {
  return queryWithCompany(props, {
    start: props.start,
    end: props.end,
    tz: props.timezone,
    source: props.source,
    country: stringList(props.countries, 'Countries'),
    language: stringList(props.languages, 'Languages'),
  })
}

function analyticsBody(props: JsonObject, analytic?: JsonObject): JsonObject {
  return mergeBody({
    start_date: props.startDate,
    end_date: props.endDate,
    tz: props.timezone || 'UTC',
    languages: stringList(props.languages, 'Languages'),
    countries: stringList(props.countries, 'Countries'),
    sources: stringList(props.sources, 'Sources'),
    sentiments: stringList(props.sentiments, 'Sentiments'),
    analytic: analytic ?? jsonObject(props.analytic, 'Analytic JSON'),
  }, props.additionalBody)
}

function customAnalyticsProps(includeAnalytic = true): PropertyMap {
  return {
    searchId: Property.ShortText({ displayName: 'Saved Search ID', required: true }),
    startDate: Property.ShortText({ displayName: 'Start Date', description: 'ISO local date/time such as 2026-07-01T00:00:00.', required: true }),
    endDate: Property.ShortText({ displayName: 'End Date', description: 'ISO local date/time such as 2026-07-02T00:00:00.', required: true }),
    timezone: timezoneProp,
    languages: Property.ShortText({ displayName: 'Languages', description: 'Comma-separated language codes or JSON array.', required: false }),
    countries: Property.ShortText({ displayName: 'Countries', description: 'Comma-separated country codes or JSON array.', required: false }),
    sources: Property.ShortText({ displayName: 'Sources', description: 'Comma-separated source filters or JSON array.', required: false }),
    sentiments: Property.ShortText({ displayName: 'Sentiments', description: 'Comma-separated sentiments or JSON array.', required: false }),
    ...(includeAnalytic ? { analytic: Property.Json({ displayName: 'Analytic JSON', description: 'Meltwater custom analytic object from the catalog.', required: true }) } : {}),
    additionalBody: additionalBodyProp,
  }
}

function ownedMetricsQuery(props: JsonObject, requireMetaSource = false): JsonObject {
  return queryWithCompany(props, {
    source: props.source,
    account_ids: csv(props.accountIds, 'Account IDs'),
    metrics: csv(props.metrics, 'Metrics'),
    start: props.start,
    end: props.end,
    ...(requireMetaSource ? {} : {}),
  })
}

function ownedMetricsProps(metaOnly = false): PropertyMap {
  return {
    companyId: companyIdProp,
    source: metaOnly ? ownedMetaSourceProp : ownedSourceProp,
    accountIds: Property.ShortText({ displayName: 'Account IDs', description: 'Comma-separated owned social account IDs or JSON array.', required: true }),
    metrics: Property.ShortText({ displayName: 'Metrics', description: 'Comma-separated supported metric names or JSON array.', required: true }),
    start: startProp,
    end: endProp,
    additionalQuery: additionalQueryProp,
  }
}

function exploreQuery(props: JsonObject, extra: JsonObject = {}): JsonObject {
  return queryWithCompany(props, { workspace_id: props.workspaceId, ...extra })
}

function exploreAssetProps(): PropertyMap {
  return {
    workspaceId: workspaceIdProp,
    companyId: companyIdProp,
    ...paginationProps(100),
    additionalQuery: additionalQueryProp,
  }
}

function exploreSearchBody(props: JsonObject): JsonObject {
  const explicit = jsonObject(props.body, 'Body JSON')
  if (Object.keys(explicit).length > 0) return explicit
  return {
    search: clean({
      name: props.name,
      description: props.description,
      color: props.color,
      folder_id: hasValue(props.folderId) ? Number(props.folderId) : undefined,
      data_collection: props.dataCollection,
      query: jsonObject(props.query, 'Query JSON'),
    }),
  }
}

function exploreSearchRequestBody(props: JsonObject, fallbackLookbackMinutes?: number): JsonObject {
  const lookback = numberValue(props.lookbackMinutes, fallbackLookbackMinutes ?? 60, 1, 525600)
  const end = hasValue(props.end) ? String(props.end) : isoLocal(new Date())
  const start = hasValue(props.start) ? String(props.start) : isoLocal(new Date(Date.now() - lookback * 60 * 1000))
  const explicit = jsonObject(props.body, 'Body JSON')
  if (Object.keys(explicit).length > 0) return explicit
  return clean({
    start,
    end,
    tz: props.timezone || 'UTC',
    page: numberValue(props.page, 1, 1, 10000),
    page_size: numberValue(props.pageSize, 25, 1, 1000),
    searches: jsonObject(props.searches, 'Searches JSON'),
    filters: jsonObject(props.filters, 'Filters JSON'),
  })
}

function extractItems(payload: unknown): JsonObject[] {
  if (Array.isArray(payload)) return payload.filter(isObject)
  if (!isObject(payload)) return []
  const nested = payload.result
  if (isObject(nested) && Array.isArray(nested.documents)) return nested.documents.filter(isObject)
  if (isObject(payload.recurring_export) && Array.isArray(payload.recurring_export.previous_runs)) return payload.recurring_export.previous_runs.filter(isObject)
  for (const key of ['onetime_export', 'recurring_export', 'hook', 'tag', 'custom_field', 'custom_field_value', 'rule']) {
    const value = payload[key]
    if (isObject(value)) return [value]
  }
  for (const key of ['documents', 'searches', 'onetime_exports', 'recurring_exports', 'hooks', 'posts', 'content', 'projects', 'custom_fields', 'folders', 'accounts', 'items', 'data', 'results']) {
    const value = payload[key]
    if (Array.isArray(value)) return value.filter(isObject)
  }
  return []
}

function itemId(item: JsonObject): string | undefined {
  const id = item.id ?? item.document_id ?? item.documentId ?? item.external_id ?? item.externalId ?? item.url ?? item.data_url ?? item.hook_id ?? item.batch_id ?? item.import_tag ?? item.post_id ?? item.created_at
  if (typeof id === 'string' || typeof id === 'number') return String(id)
  const recurringRunKey = [item.start_date, item.end_date, item.inserted_at, item.updated_at, item.status]
    .filter(hasValue)
    .map(String)
    .join('|')
  return recurringRunKey || undefined
}

function itemStatus(item: JsonObject): string {
  return String(item.status ?? item.state ?? item.status_reason ?? item.updated_at ?? item.updated ?? item.created_at ?? '')
}

function readStringArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String)
  if (typeof value !== 'string' || !value.trim()) return []
  try {
    const parsed = JSON.parse(value)
    return Array.isArray(parsed) ? parsed.map(String) : []
  } catch {
    return []
  }
}

function readStringMap(value: unknown): Record<string, string> {
  if (isObject(value)) {
    const out: Record<string, string> = {}
    for (const [key, item] of Object.entries(value)) out[key] = String(item)
    return out
  }
  if (typeof value !== 'string' || !value.trim()) return {}
  try {
    const parsed = JSON.parse(value)
    if (!isObject(parsed)) return {}
    const out: Record<string, string> = {}
    for (const [key, item] of Object.entries(parsed)) out[key] = String(item)
    return out
  } catch {
    return {}
  }
}

function getAction(config: {
  name: string
  displayName: string
  description: string
  path: string | ((props: JsonObject) => string)
  props?: PropertyMap
  query?: (props: JsonObject) => JsonObject
}) {
  return createAction({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    requireAuth: true,
    props: config.props ?? {},
    async run(context) {
      const props = context.propsValue as JsonObject
      const path = typeof config.path === 'function' ? config.path(props) : config.path
      return meltwaterRequest(context.auth, path, { query: config.query?.(props) })
    },
  })
}

const listCompanies = getAction({
  name: 'list_companies',
  displayName: 'List Companies',
  description: 'List Meltwater companies available to the API token.',
  path: '/v3/accounts/me/companies',
})

const listWorkspaces = getAction({
  name: 'list_workspaces',
  displayName: 'List Workspaces',
  description: 'List Meltwater workspaces available to the API token.',
  path: '/v3/accounts/me/workspaces',
})

const listTokens = getAction({
  name: 'list_tokens',
  displayName: 'List API Tokens',
  description: 'List Meltwater API tokens visible to the current token.',
  path: '/v3/accounts/me/tokens',
})

const getUsageRequests = getAction({
  name: 'get_usage_requests',
  displayName: 'Get Request Usage',
  description: 'Get request usage statistics for the current Meltwater token.',
  path: '/v3/usage/me/requests',
  props: {
    tokenId: Property.ShortText({ displayName: 'Token ID', required: false }),
    period: periodProp,
  },
  query: props => clean({ token_id: props.tokenId, period: props.period }),
})

const getUsageMetric = getAction({
  name: 'get_usage_metric',
  displayName: 'Get Usage Metric',
  description: 'Get Meltwater quota usage for exports, streaming, search, or imports.',
  path: props => `/v3/usage/me/metrics/${requiredSegment(props.metric, 'Metric')}`,
  props: {
    metric: Property.StaticDropdown({
      displayName: 'Metric',
      required: true,
      options: { options: ['export_count', 'document_count', 'uploaded_documents'].map(value => ({ label: value, value })) },
    }),
    feature: Property.StaticDropdown({
      displayName: 'Feature',
      required: true,
      options: { options: ['exports', 'streaming', 'search', 'imports'].map(value => ({ label: value, value })) },
    }),
    tokenId: Property.ShortText({ displayName: 'Token ID', required: false }),
    period: periodProp,
  },
  query: props => clean({ token_id: props.tokenId, feature: props.feature, period: props.period }),
})

const listSavedSearches = getAction({
  name: 'list_saved_searches',
  displayName: 'List Saved Searches',
  description: 'List Meltwater Listening saved searches.',
  path: '/v3/searches',
  props: savedSearchQueryProps(),
  query: props => queryWithCompany(props, { query_type: props.queryType, expand_combined: props.expandCombined }),
})

const createSavedSearch = createAction({
  name: 'create_saved_search',
  displayName: 'Create Saved Search',
  description: 'Create a Meltwater Listening saved search using the v3 search schema.',
  requireAuth: true,
  props: {
    companyId: companyIdProp,
    name: Property.ShortText({ displayName: 'Name', description: 'Required unless Body JSON is supplied.', required: false }),
    booleanQuery: Property.LongText({ displayName: 'Boolean Query', description: 'Required unless Body JSON is supplied.', required: false }),
    queryType: Property.StaticDropdown({
      displayName: 'Query Type',
      required: false,
      defaultValue: 'boolean',
      options: { options: ['boolean'].map(value => ({ label: value, value })) },
    }),
    caseSensitivity: caseSensitivityProp,
    filterSetId: Property.ShortText({ displayName: 'Saved Filter Set ID', description: 'Optional saved filter set ID. Sent as a filter_set object.', required: false }),
    filterSet: Property.Json({ displayName: 'Filter Set JSON', description: 'Optional full filter_set object. Takes precedence over Saved Filter Set ID.', required: false }),
    body: Property.Json({ displayName: 'Body JSON', description: 'Optional complete SingleSearchRequest body.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return meltwaterRequest(context.auth, '/v3/searches', {
      method: 'POST',
      query: queryWithCompany(props),
      body: savedSearchBody(props),
    })
  },
})

const getSavedSearch = getAction({
  name: 'get_saved_search',
  displayName: 'Get Saved Search',
  description: 'Fetch a Meltwater saved search by ID.',
  path: props => `/v3/searches/${requiredSegment(props.searchId, 'Saved Search ID')}`,
  props: {
    searchId: Property.ShortText({ displayName: 'Saved Search ID', required: true }),
    companyId: companyIdProp,
    expandCombined: Property.Checkbox({ displayName: 'Expand Combined Searches', required: false, defaultValue: false }),
  },
  query: props => queryWithCompany(props, { expand_combined: props.expandCombined }),
})

const updateSavedSearch = createAction({
  name: 'update_saved_search',
  displayName: 'Update Saved Search',
  description: 'Update a Meltwater saved search by ID.',
  requireAuth: true,
  props: {
    searchId: Property.ShortText({ displayName: 'Saved Search ID', required: true }),
    companyId: companyIdProp,
    name: Property.ShortText({ displayName: 'Name', description: 'Required unless Body JSON is supplied.', required: false }),
    booleanQuery: Property.LongText({ displayName: 'Boolean Query', required: false }),
    queryType: Property.StaticDropdown({
      displayName: 'Query Type',
      required: false,
      defaultValue: 'boolean',
      options: { options: ['boolean'].map(value => ({ label: value, value })) },
    }),
    caseSensitivity: caseSensitivityProp,
    filterSetId: Property.ShortText({ displayName: 'Saved Filter Set ID', description: 'Optional saved filter set ID. Sent as a filter_set object.', required: false }),
    filterSet: Property.Json({ displayName: 'Filter Set JSON', description: 'Optional full filter_set object. Takes precedence over Saved Filter Set ID.', required: false }),
    body: Property.Json({ displayName: 'Body JSON', description: 'Optional complete SingleSearchRequest body.', required: false }),
    confirmUpdate: Property.Checkbox({ displayName: 'Confirm Update', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.confirmUpdate !== true) throw new Error('Set Confirm Update to true to update a Meltwater saved search.')
    return meltwaterRequest(context.auth, `/v3/searches/${requiredSegment(props.searchId, 'Saved Search ID')}`, {
      method: 'PUT',
      query: queryWithCompany(props),
      body: savedSearchBody(props),
    })
  },
})

const deleteSavedSearch = createAction({
  name: 'delete_saved_search',
  displayName: 'Delete Saved Search',
  description: 'Delete a Meltwater saved search by ID.',
  requireAuth: true,
  props: {
    searchId: Property.ShortText({ displayName: 'Saved Search ID', required: true }),
    companyId: companyIdProp,
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.confirmDelete !== true) throw new Error('Set Confirm Delete to true to delete a Meltwater saved search.')
    return meltwaterRequest(context.auth, `/v3/searches/${requiredSegment(props.searchId, 'Saved Search ID')}`, {
      method: 'DELETE',
      query: queryWithCompany(props),
    })
  },
})

const countSavedSearchMentions = getAction({
  name: 'count_saved_search_mentions',
  displayName: 'Count Saved Search Mentions',
  description: 'Count mentions for a Meltwater saved search over an optional date range.',
  path: props => `/v3/searches/${requiredSegment(props.searchId, 'Saved Search ID')}/count`,
  props: {
    searchId: Property.ShortText({ displayName: 'Saved Search ID', required: true }),
    companyId: companyIdProp,
    startDate: Property.ShortText({ displayName: 'Start Date', required: false }),
    endDate: Property.ShortText({ displayName: 'End Date', required: false }),
  },
  query: props => queryWithCompany(props, { start_date: props.startDate, end_date: props.endDate }),
})

const searchSavedSearchMentions = createAction({
  name: 'search_saved_search_mentions',
  displayName: 'Search Saved Search Mentions',
  description: 'Search earned media/social mentions for a saved search with Meltwater v3 Listening filters.',
  requireAuth: true,
  props: mentionSearchProps(),
  async run(context) {
    const props = context.propsValue as JsonObject
    return meltwaterRequest(context.auth, `/v3/search/${requiredSegment(props.searchId, 'Saved Search ID')}`, {
      method: 'POST',
      query: queryWithCompany(props),
      body: mentionSearchBody(props),
    })
  },
})

const listFilterSets = getAction({
  name: 'list_filter_sets',
  displayName: 'List Filter Sets',
  description: 'List Meltwater Listening filter sets.',
  path: '/v3/filter_sets',
  props: { companyId: companyIdProp, additionalQuery: additionalQueryProp },
  query: props => queryWithCompany(props),
})

const listCustomCategories = getAction({
  name: 'list_custom_categories',
  displayName: 'List Custom Categories',
  description: 'List Meltwater custom categories for Listening filters and exports.',
  path: '/v3/custom_categories',
  props: { companyId: companyIdProp, additionalQuery: additionalQueryProp },
  query: props => queryWithCompany(props),
})

const listTags = getAction({
  name: 'list_tags',
  displayName: 'List Tags',
  description: 'List Meltwater tags.',
  path: '/v3/tags',
  props: { companyId: companyIdProp },
  query: props => queryWithCompany(props),
})

const createTag = createAction({
  name: 'create_tag',
  displayName: 'Create Tag',
  description: 'Create a Meltwater tag.',
  requireAuth: true,
  props: {
    companyId: companyIdProp,
    name: Property.ShortText({ displayName: 'Tag Name', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return meltwaterRequest(context.auth, '/v3/tags', {
      method: 'POST',
      query: queryWithCompany(props),
      body: { tag: { name: props.name } },
    })
  },
})

const deleteTag = createAction({
  name: 'delete_tag',
  displayName: 'Delete Tag',
  description: 'Delete a Meltwater tag by ID.',
  requireAuth: true,
  props: {
    companyId: companyIdProp,
    tagId: Property.ShortText({ displayName: 'Tag ID', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.confirmDelete !== true) throw new Error('Set Confirm Delete to true to delete a Meltwater tag.')
    return meltwaterRequest(context.auth, `/v3/tags/${requiredSegment(props.tagId, 'Tag ID')}`, {
      method: 'DELETE',
      query: queryWithCompany(props),
    })
  },
})

const listOneTimeExports = getAction({
  name: 'list_one_time_exports',
  displayName: 'List One-Time Exports',
  description: 'List Meltwater one-time Listening exports.',
  path: '/v3/exports/one-time',
})

const createOneTimeExport = createAction({
  name: 'create_one_time_export',
  displayName: 'Create One-Time Export',
  description: 'Create a one-time Meltwater Listening export.',
  requireAuth: true,
  props: exportCreateProps(false),
  async run(context) {
    const props = context.propsValue as JsonObject
    return meltwaterRequest(context.auth, '/v3/exports/one-time', {
      method: 'POST',
      query: queryWithCompany(props),
      body: exportBody(props, 'onetime_export'),
    })
  },
})

const getOneTimeExport = getAction({
  name: 'get_one_time_export',
  displayName: 'Get One-Time Export',
  description: 'Fetch a one-time Meltwater export by ID.',
  path: props => `/v3/exports/one-time/${requiredSegment(props.exportId, 'Export ID')}`,
  props: { exportId: Property.ShortText({ displayName: 'Export ID', required: true }) },
})

const deleteOneTimeExport = createAction({
  name: 'delete_one_time_export',
  displayName: 'Delete One-Time Export',
  description: 'Delete a one-time Meltwater export by ID.',
  requireAuth: true,
  props: {
    exportId: Property.ShortText({ displayName: 'Export ID', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.confirmDelete !== true) throw new Error('Set Confirm Delete to true to delete this Meltwater export.')
    return meltwaterRequest(context.auth, `/v3/exports/one-time/${requiredSegment(props.exportId, 'Export ID')}`, { method: 'DELETE' })
  },
})

const listRecurringExports = getAction({
  name: 'list_recurring_exports',
  displayName: 'List Recurring Exports',
  description: 'List Meltwater recurring Listening exports.',
  path: '/v3/exports/recurring',
})

const createRecurringExport = createAction({
  name: 'create_recurring_export',
  displayName: 'Create Recurring Export',
  description: 'Create a recurring Meltwater Listening export.',
  requireAuth: true,
  props: exportCreateProps(true),
  async run(context) {
    const props = context.propsValue as JsonObject
    return meltwaterRequest(context.auth, '/v3/exports/recurring', {
      method: 'POST',
      query: queryWithCompany(props),
      body: exportBody(props, 'recurring_export'),
    })
  },
})

const getRecurringExport = getAction({
  name: 'get_recurring_export',
  displayName: 'Get Recurring Export',
  description: 'Fetch a recurring Meltwater export by ID, including previous runs when available.',
  path: props => `/v3/exports/recurring/${requiredSegment(props.exportId, 'Export ID')}`,
  props: { exportId: Property.ShortText({ displayName: 'Export ID', required: true }) },
})

const deleteRecurringExport = createAction({
  name: 'delete_recurring_export',
  displayName: 'Delete Recurring Export',
  description: 'Delete a recurring Meltwater export by ID.',
  requireAuth: true,
  props: {
    exportId: Property.ShortText({ displayName: 'Export ID', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.confirmDelete !== true) throw new Error('Set Confirm Delete to true to delete this Meltwater recurring export.')
    return meltwaterRequest(context.auth, `/v3/exports/recurring/${requiredSegment(props.exportId, 'Export ID')}`, { method: 'DELETE' })
  },
})

const fetchExportDataUrl = createAction({
  name: 'fetch_export_data_url',
  displayName: 'Fetch Export Data URL',
  description: 'Fetch a signed Meltwater export data_url as text or JSON. Useful after an export reaches FINISHED.',
  requireAuth: false,
  props: {
    dataUrl: Property.LongText({ displayName: 'Data URL', description: 'HTTPS data_url returned by Meltwater exports.', required: true }),
    maxBytes: Property.Number({ displayName: 'Max Bytes', description: 'Safety limit for text body size.', required: false, defaultValue: 5000000 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const maxBytes = numberValue(props.maxBytes, 5000000, 1024, 25 * 1024 * 1024)
    const response = await fetchSafePublicUrl(props.dataUrl, {
      label: 'Meltwater data URL',
      headers: { Accept: 'application/json,text/csv,text/plain,*/*' },
    })
    const length = Number(response.headers.get('content-length') || '0')
    if (length > maxBytes) throw new Error(`Meltwater export is larger than Max Bytes (${length} > ${maxBytes}).`)
    const text = await response.text()
    if (text.length > maxBytes) throw new Error(`Meltwater export body is larger than Max Bytes (${text.length} > ${maxBytes}).`)
    const contentType = response.headers.get('content-type') || ''
    const body = contentType.includes('json') || /^[\[{]/.test(text.trim()) ? parseJson(text, 'Export data') : text
    if (!response.ok) throw new Error(`Meltwater export data URL error (${response.status}): ${typeof body === 'string' ? body : JSON.stringify(body)}`)
    return { status: response.status, contentType, body }
  },
})

const topAnalyticsEndpoints = [
  ['get_top_tags', 'Get Top Tags', 'Get top tag analytics for a saved search.', 'top_tags'],
  ['get_top_locations', 'Get Top Locations', 'Get top location analytics for a saved search.', 'top_locations'],
  ['get_top_shared', 'Get Top Shared Mentions', 'Get top shared documents for a saved search.', 'top_shared'],
  ['get_top_entities', 'Get Top Entities', 'Get top entity analytics for a saved search.', 'top_entities'],
  ['get_top_sources', 'Get Top Sources', 'Get top source analytics for a saved search.', 'top_sources'],
  ['get_top_keyphrases', 'Get Top Keyphrases', 'Get top keyphrase analytics for a saved search.', 'top_keyphrases'],
  ['get_top_mentions', 'Get Top Mentions', 'Get top mention analytics for a saved search.', 'top_mentions'],
  ['get_top_topics', 'Get Top Topics', 'Get top topic analytics for a saved search.', 'top_topics'],
  ['get_top_shared_links', 'Get Top Shared Links', 'Get top shared-link analytics for a saved search.', 'top_shared_links'],
] as const

const getAnalyticsSummary = getAction({
  name: 'get_analytics_summary',
  displayName: 'Get Analytics Summary',
  description: 'Get summary analytics for a Meltwater saved search.',
  path: props => `/v3/analytics/${requiredSegment(props.searchId, 'Saved Search ID')}`,
  props: {
    searchId: Property.ShortText({ displayName: 'Saved Search ID', required: true }),
    companyId: companyIdProp,
    start: startProp,
    end: endProp,
    timezone: timezoneProp,
    source: Property.ShortText({ displayName: 'Source', required: false }),
    countries: Property.ShortText({ displayName: 'Countries', description: 'Comma-separated country codes or JSON array.', required: false }),
    languages: Property.ShortText({ displayName: 'Languages', description: 'Comma-separated language codes or JSON array.', required: false }),
    additionalQuery: additionalQueryProp,
  },
  query: analyticsQuery,
})

const topAnalyticsActions = topAnalyticsEndpoints.map(([name, displayName, description, suffix]) => getAction({
  name,
  displayName,
  description,
  path: props => `/v3/analytics/${requiredSegment(props.searchId, 'Saved Search ID')}/${suffix}`,
  props: {
    searchId: Property.ShortText({ displayName: 'Saved Search ID', required: true }),
    companyId: companyIdProp,
    start: startProp,
    end: endProp,
    timezone: timezoneProp,
    source: Property.ShortText({ displayName: 'Source', required: false }),
    countries: Property.ShortText({ displayName: 'Countries', description: 'Comma-separated country codes or JSON array.', required: false }),
    languages: Property.ShortText({ displayName: 'Languages', description: 'Comma-separated language codes or JSON array.', required: false }),
    additionalQuery: additionalQueryProp,
  },
  query: analyticsQuery,
}))

const getAnalyticsCatalog = getAction({
  name: 'get_analytics_catalog',
  displayName: 'Get Analytics Catalog',
  description: 'List dimensions, measures, and analytic types supported by Meltwater custom analytics.',
  path: '/v3/analytics/custom/catalog',
  props: { companyId: companyIdProp, additionalQuery: additionalQueryProp },
  query: props => queryWithCompany(props),
})

const runCustomAnalytics = createAction({
  name: 'run_custom_analytics',
  displayName: 'Run Custom Analytics',
  description: 'Run a Meltwater custom analytics request for a saved search.',
  requireAuth: true,
  props: customAnalyticsProps(true),
  async run(context) {
    const props = context.propsValue as JsonObject
    return meltwaterRequest(context.auth, `/v3/analytics/${requiredSegment(props.searchId, 'Saved Search ID')}/custom`, {
      method: 'POST',
      body: analyticsBody(props),
    })
  },
})

function customAnalyticsAction(config: {
  name: string
  displayName: string
  description: string
  analytic: (props: JsonObject) => JsonObject
  extraProps?: PropertyMap
}) {
  return createAction({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    requireAuth: true,
    props: { ...customAnalyticsProps(false), ...(config.extraProps ?? {}) },
    async run(context) {
      const props = context.propsValue as JsonObject
      return meltwaterRequest(context.auth, `/v3/analytics/${requiredSegment(props.searchId, 'Saved Search ID')}/custom`, {
        method: 'POST',
        body: analyticsBody(props, config.analytic(props)),
      })
    },
  })
}

const getDocumentCountAnalytics = customAnalyticsAction({
  name: 'get_document_count_analytics',
  displayName: 'Get Document Count Analytics',
  description: 'Run a document_count custom analytics request.',
  analytic: () => ({ type: 'document_count' }),
})

const getTopTermsAnalytics = customAnalyticsAction({
  name: 'get_top_terms_analytics',
  displayName: 'Get Top Terms Analytics',
  description: 'Run a top_terms custom analytics request for a dimension.',
  extraProps: {
    dimension: Property.ShortText({ displayName: 'Dimension', description: 'Dimension from the custom analytics catalog, such as keyphrase or language.', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 10 }),
  },
  analytic: props => clean({ type: 'top_terms', dimension: props.dimension, limit: numberValue(props.limit, 10, 1, 100) }),
})

const getCountUniqueAnalytics = customAnalyticsAction({
  name: 'get_count_unique_analytics',
  displayName: 'Get Count Unique Analytics',
  description: 'Run a count_unique custom analytics request for a dimension.',
  extraProps: {
    dimension: Property.ShortText({ displayName: 'Dimension', description: 'Dimension from the custom analytics catalog.', required: true }),
  },
  analytic: props => clean({ type: 'count_unique', dimension: props.dimension }),
})

const getMeasureStatisticsAnalytics = customAnalyticsAction({
  name: 'get_measure_statistics_analytics',
  displayName: 'Get Measure Statistics Analytics',
  description: 'Run a measure_statistics custom analytics request.',
  extraProps: {
    measures: Property.ShortText({ displayName: 'Measures', description: 'Comma-separated measures or JSON array from the analytics catalog.', required: true }),
  },
  analytic: props => clean({ type: 'measure_statistics', measures: stringList(props.measures, 'Measures') }),
})

const getDateHistogramAnalytics = customAnalyticsAction({
  name: 'get_date_histogram_analytics',
  displayName: 'Get Date Histogram Analytics',
  description: 'Run a date_histogram custom analytics request.',
  extraProps: {
    granularity: Property.StaticDropdown({
      displayName: 'Granularity',
      required: false,
      defaultValue: 'day',
      options: { options: ['hour', 'day', 'week', 'month'].map(value => ({ label: value, value })) },
    }),
  },
  analytic: props => clean({ type: 'date_histogram', granularity: props.granularity || 'day' }),
})

const importDocuments = createAction({
  name: 'import_documents',
  displayName: 'Import BYOC Documents',
  description: 'Ingest Bring Your Own Content documents into Meltwater imports.',
  requireAuth: true,
  props: {
    companyId: companyIdProp,
    importTag: Property.ShortText({ displayName: 'Import Tag', required: false }),
    documents: Property.Json({ displayName: 'Documents JSON', description: 'Array of BYOC documents, or use Body JSON for the complete request.', required: false }),
    body: Property.Json({ displayName: 'Body JSON', description: 'Optional complete imports request body.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const body = Object.keys(jsonObject(props.body, 'Body JSON')).length > 0
      ? jsonObject(props.body, 'Body JSON')
      : { documents: jsonArray(props.documents, 'Documents JSON') }
    return meltwaterRequest(context.auth, '/v3/imports/documents', {
      method: 'POST',
      query: queryWithCompany(props, { import_tag: props.importTag }),
      body,
    })
  },
})

const listImportBatches = getAction({
  name: 'list_import_batches',
  displayName: 'List Import Batches',
  description: 'List Meltwater BYOC import batches.',
  path: '/v3/imports/batches',
  props: {
    companyId: companyIdProp,
    start: Property.ShortText({ displayName: 'Start', required: false }),
    end: Property.ShortText({ displayName: 'End', required: false }),
    timezone: Property.ShortText({ displayName: 'Time Zone', required: false, defaultValue: 'UTC' }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    importTag: Property.ShortText({ displayName: 'Import Tag', required: false }),
    ...paginationProps(100),
  },
  query: props => queryWithCompany(props, {
    start: props.start,
    end: props.end,
    tz: props.timezone,
    status: props.status,
    import_tag: props.importTag,
    page: props.page,
    page_size: props.pageSize,
  }),
})

const getImportBatch = getAction({
  name: 'get_import_batch',
  displayName: 'Get Import Batch',
  description: 'Fetch a Meltwater BYOC import batch by batch ID.',
  path: props => `/v3/imports/batches/${requiredSegment(props.batchId, 'Batch ID')}`,
  props: {
    companyId: companyIdProp,
    batchId: Property.ShortText({ displayName: 'Batch ID', required: true }),
    timezone: Property.ShortText({ displayName: 'Time Zone', required: false, defaultValue: 'UTC' }),
  },
  query: props => queryWithCompany(props, { tz: props.timezone }),
})

const getImportTag = getAction({
  name: 'get_import_tag',
  displayName: 'Get Import Tag',
  description: 'Fetch Meltwater import-tag status and statistics.',
  path: props => `/v3/imports/import_tags/${requiredSegment(props.importTag, 'Import Tag')}`,
  props: {
    companyId: companyIdProp,
    importTag: Property.ShortText({ displayName: 'Import Tag', required: true }),
    timezone: Property.ShortText({ displayName: 'Time Zone', required: false, defaultValue: 'UTC' }),
  },
  query: props => queryWithCompany(props, { tz: props.timezone }),
})

const listOwnedAccounts = getAction({
  name: 'list_owned_accounts',
  displayName: 'List Owned Social Accounts',
  description: 'List owned social accounts connected in Meltwater.',
  path: '/v3/owned/accounts',
  props: { companyId: companyIdProp },
  query: props => queryWithCompany(props),
})

const listOwnedSupportedMetrics = getAction({
  name: 'list_owned_supported_metrics',
  displayName: 'List Owned Supported Metrics',
  description: 'List owned-social sources and metrics supported by Meltwater.',
  path: '/v3/owned/supported_metrics',
})

const getOwnedNumericMetrics = getAction({
  name: 'get_owned_numeric_metrics',
  displayName: 'Get Owned Numeric Metrics',
  description: 'Get numeric owned-social metrics for Facebook, Instagram, LinkedIn, X/Twitter, or TikTok accounts.',
  path: '/v3/owned/accounts/metrics/numeric',
  props: ownedMetricsProps(false),
  query: props => ownedMetricsQuery(props),
})

const getOwnedBreakdownMetrics = getAction({
  name: 'get_owned_breakdown_metrics',
  displayName: 'Get Owned Breakdown Metrics',
  description: 'Get owned-social breakdown metrics for Facebook or Instagram accounts.',
  path: '/v3/owned/accounts/metrics/breakdown',
  props: ownedMetricsProps(true),
  query: props => ownedMetricsQuery(props, true),
})

const getOwnedNestedBreakdownMetrics = getAction({
  name: 'get_owned_nested_breakdown_metrics',
  displayName: 'Get Owned Nested Breakdown Metrics',
  description: 'Get owned-social nested breakdown metrics for Facebook or Instagram accounts.',
  path: '/v3/owned/accounts/metrics/nested_breakdown',
  props: ownedMetricsProps(true),
  query: props => ownedMetricsQuery(props, true),
})

const getOwnedHeatmapMetrics = getAction({
  name: 'get_owned_heatmap_metrics',
  displayName: 'Get Owned Heatmap Metrics',
  description: 'Get owned-social heatmap metrics for Facebook or Instagram accounts.',
  path: '/v3/owned/accounts/metrics/heatmap',
  props: ownedMetricsProps(true),
  query: props => ownedMetricsQuery(props, true),
})

const getOwnedTopPosts = getAction({
  name: 'get_owned_top_posts',
  displayName: 'Get Owned Top Posts',
  description: 'Get top owned-social posts by selected metrics.',
  path: '/v3/owned/accounts/posts/top_posts',
  props: {
    ...ownedMetricsProps(false),
    metrics: Property.ShortText({ displayName: 'Metrics', description: 'Optional comma-separated metrics or JSON array.', required: false }),
    ...paginationProps(100),
    sortBy: topPostSortByProp,
    sortOrder: sortOrderProp,
    postTypes: Property.ShortText({ displayName: 'Post Types', description: 'Comma-separated post types or JSON array.', required: false }),
    tags: Property.ShortText({ displayName: 'Tags', description: 'Comma-separated tags or JSON array.', required: false }),
    matchAllTags: Property.Checkbox({ displayName: 'Match All Tags', required: false, defaultValue: false }),
  },
  query: props => queryWithCompany(props, {
    source: props.source,
    account_ids: csv(props.accountIds, 'Account IDs'),
    metrics: csv(props.metrics, 'Metrics'),
    start: props.start,
    end: props.end,
    page: props.page,
    page_size: props.pageSize,
    sort_by: props.sortBy,
    sort_order: props.sortOrder,
    post_types: csv(props.postTypes, 'Post Types'),
    tag: stringList(props.tags, 'Tags'),
    match_all_tags: props.matchAllTags,
  }),
})

const listHooks = getAction({
  name: 'list_hooks',
  displayName: 'List Data Stream Hooks',
  description: 'List Meltwater Data Stream hooks. Push delivery verification is tracked as a platform raw-body webhook gap.',
  path: '/v3/hooks',
})

const createHook = createAction({
  name: 'create_hook',
  displayName: 'Create Data Stream Hook',
  description: 'Create a Meltwater Data Stream hook for a saved search target URL. This manages the provider hook but does not make Weavz claim verified push delivery.',
  requireAuth: true,
  props: {
    companyId: companyIdProp,
    searchId: Property.ShortText({ displayName: 'Saved Search ID', required: true }),
    targetUrl: Property.LongText({ displayName: 'Target URL', required: true }),
    hookSecret: Property.ShortText({ displayName: 'Hook Secret', description: 'Optional X-Hook-Secret value accepted by Meltwater for stream verification.', required: false }),
    template: Property.Json({ displayName: 'Template JSON', description: 'Optional stream template. Defaults to { "name": "api.json" }.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return meltwaterRequest(context.auth, '/v3/hooks', {
      method: 'POST',
      query: queryWithCompany(props),
      headers: hasValue(props.hookSecret) ? { 'X-Hook-Secret': String(props.hookSecret) } : undefined,
      body: {
        target_url: props.targetUrl,
        search_id: Number(props.searchId),
        template: jsonObject(props.template, 'Template JSON').name ? jsonObject(props.template, 'Template JSON') : { name: 'api.json' },
      },
    })
  },
})

const getHook = getAction({
  name: 'get_hook',
  displayName: 'Get Data Stream Hook',
  description: 'Fetch a Meltwater Data Stream hook by ID.',
  path: props => `/v3/hooks/${requiredSegment(props.hookId, 'Hook ID')}`,
  props: { hookId: Property.ShortText({ displayName: 'Hook ID', required: true }) },
})

const deleteHook = createAction({
  name: 'delete_hook',
  displayName: 'Delete Data Stream Hook',
  description: 'Delete a Meltwater Data Stream hook by ID.',
  requireAuth: true,
  props: {
    hookId: Property.ShortText({ displayName: 'Hook ID', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.confirmDelete !== true) throw new Error('Set Confirm Delete to true to delete this Meltwater hook.')
    return meltwaterRequest(context.auth, `/v3/hooks/${requiredSegment(props.hookId, 'Hook ID')}`, { method: 'DELETE' })
  },
})

const listExploreSearches = getAction({
  name: 'list_explore_searches',
  displayName: 'List Explore+ Searches',
  description: 'List Explore+ private-index searches.',
  path: '/v3/explore_plus/assets/searches',
  props: {
    ...exploreAssetProps(),
    folderId: Property.ShortText({ displayName: 'Folder ID', required: false }),
    showHidden: Property.Checkbox({ displayName: 'Show Hidden', required: false, defaultValue: false }),
  },
  query: props => exploreQuery(props, {
    page: props.page,
    page_size: props.pageSize,
    folder_id: props.folderId,
    show_hidden: props.showHidden,
  }),
})

const listExploreSearchFolders = getAction({
  name: 'list_explore_search_folders',
  displayName: 'List Explore+ Search Folders',
  description: 'List Explore+ search folders.',
  path: '/v3/explore_plus/assets/searches/folders',
  props: exploreAssetProps(),
  query: props => exploreQuery(props, { page: props.page, page_size: props.pageSize }),
})

const getExploreSearch = getAction({
  name: 'get_explore_search',
  displayName: 'Get Explore+ Search',
  description: 'Fetch an Explore+ search by ID.',
  path: props => `/v3/explore_plus/assets/searches/${requiredSegment(props.searchId, 'Search ID')}`,
  props: { workspaceId: workspaceIdProp, companyId: companyIdProp, searchId: Property.ShortText({ displayName: 'Search ID', required: true }) },
  query: props => exploreQuery(props),
})

const createExploreSearch = createAction({
  name: 'create_explore_search',
  displayName: 'Create Explore+ Search',
  description: 'Create an Explore+ search asset.',
  requireAuth: true,
  props: {
    workspaceId: workspaceIdProp,
    companyId: companyIdProp,
    name: Property.ShortText({ displayName: 'Name', description: 'Required unless Body JSON is supplied.', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    color: Property.ShortText({ displayName: 'Color', description: 'Hex color accepted by Meltwater.', required: false }),
    folderId: Property.ShortText({ displayName: 'Folder ID', required: false }),
    dataCollection: Property.Checkbox({ displayName: 'Enable Data Collection', required: false, defaultValue: false }),
    query: Property.Json({ displayName: 'Query JSON', description: 'Explore+ query object, required unless Body JSON is supplied.', required: false }),
    body: Property.Json({ displayName: 'Body JSON', description: 'Optional complete request body.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return meltwaterRequest(context.auth, '/v3/explore_plus/assets/searches', {
      method: 'POST',
      query: exploreQuery(props),
      body: exploreSearchBody(props),
    })
  },
})

const updateExploreSearch = createAction({
  name: 'update_explore_search',
  displayName: 'Update Explore+ Search',
  description: 'Update an Explore+ search asset.',
  requireAuth: true,
  props: {
    workspaceId: workspaceIdProp,
    companyId: companyIdProp,
    searchId: Property.ShortText({ displayName: 'Search ID', required: true }),
    name: Property.ShortText({ displayName: 'Name', description: 'Required unless Body JSON is supplied.', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    color: Property.ShortText({ displayName: 'Color', required: false }),
    folderId: Property.ShortText({ displayName: 'Folder ID', required: false }),
    dataCollection: Property.Checkbox({ displayName: 'Enable Data Collection', required: false, defaultValue: false }),
    query: Property.Json({ displayName: 'Query JSON', required: false }),
    body: Property.Json({ displayName: 'Body JSON', description: 'Optional complete request body.', required: false }),
    confirmUpdate: Property.Checkbox({ displayName: 'Confirm Update', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.confirmUpdate !== true) throw new Error('Set Confirm Update to true to update this Explore+ search.')
    return meltwaterRequest(context.auth, `/v3/explore_plus/assets/searches/${requiredSegment(props.searchId, 'Search ID')}`, {
      method: 'PUT',
      query: exploreQuery(props),
      body: exploreSearchBody(props),
    })
  },
})

const deleteExploreSearch = createAction({
  name: 'delete_explore_search',
  displayName: 'Delete Explore+ Search',
  description: 'Delete an Explore+ search asset.',
  requireAuth: true,
  props: {
    workspaceId: workspaceIdProp,
    companyId: companyIdProp,
    searchId: Property.ShortText({ displayName: 'Search ID', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.confirmDelete !== true) throw new Error('Set Confirm Delete to true to delete this Explore+ search.')
    return meltwaterRequest(context.auth, `/v3/explore_plus/assets/searches/${requiredSegment(props.searchId, 'Search ID')}`, {
      method: 'DELETE',
      query: exploreQuery(props),
    })
  },
})

const searchExplorePrivateIndex = createAction({
  name: 'search_explore_private_index',
  displayName: 'Search Explore+ Private Index',
  description: 'Search earned data in an Explore+ private index.',
  requireAuth: true,
  props: {
    workspaceId: workspaceIdProp,
    companyId: companyIdProp,
    start: Property.ShortText({ displayName: 'Start', required: false }),
    end: Property.ShortText({ displayName: 'End', required: false }),
    timezone: Property.ShortText({ displayName: 'Time Zone', required: false, defaultValue: 'UTC' }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    pageSize: Property.Number({ displayName: 'Page Size', description: 'Maximum 1000.', required: false, defaultValue: 25 }),
    searches: Property.Json({ displayName: 'Searches JSON', description: 'Explore+ searches filter object.', required: false }),
    filters: Property.Json({ displayName: 'Filters JSON', required: false }),
    body: Property.Json({ displayName: 'Body JSON', description: 'Optional complete request body.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return meltwaterRequest(context.auth, '/v3/explore_plus/search', {
      method: 'POST',
      query: exploreQuery(props),
      body: exploreSearchRequestBody(props),
    })
  },
})

const runExploreCustomAnalytics = createAction({
  name: 'run_explore_custom_analytics',
  displayName: 'Run Explore+ Custom Analytics',
  description: 'Run a custom analytics request against an Explore+ private index.',
  requireAuth: true,
  props: {
    workspaceId: workspaceIdProp,
    companyId: companyIdProp,
    body: bodyJsonProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return meltwaterRequest(context.auth, '/v3/explore_plus/analytics/custom', {
      method: 'POST',
      query: exploreQuery(props),
      body: jsonObject(props.body, 'Body JSON'),
    })
  },
})

const getExploreAnalyticsCatalog = getAction({
  name: 'get_explore_analytics_catalog',
  displayName: 'Get Explore+ Analytics Catalog',
  description: 'List Explore+ custom analytics dimensions, measures, and types.',
  path: '/v3/explore_plus/analytics/custom/catalog',
  props: { workspaceId: workspaceIdProp, companyId: companyIdProp },
  query: props => exploreQuery(props),
})

const listExploreCustomFields = getAction({
  name: 'list_explore_custom_fields',
  displayName: 'List Explore+ Custom Fields',
  description: 'List Explore+ custom fields.',
  path: '/v3/explore_plus/assets/custom_fields',
  props: exploreAssetProps(),
  query: props => exploreQuery(props, { page: props.page, page_size: props.pageSize }),
})

const listExploreCustomFieldFolders = getAction({
  name: 'list_explore_custom_field_folders',
  displayName: 'List Explore+ Custom Field Folders',
  description: 'List Explore+ custom field folders.',
  path: '/v3/explore_plus/assets/custom_fields/folders',
  props: exploreAssetProps(),
  query: props => exploreQuery(props, { page: props.page, page_size: props.pageSize }),
})

const getExploreCustomField = getAction({
  name: 'get_explore_custom_field',
  displayName: 'Get Explore+ Custom Field',
  description: 'Fetch an Explore+ custom field by ID.',
  path: props => `/v3/explore_plus/assets/custom_fields/${requiredSegment(props.customFieldId, 'Custom Field ID')}`,
  props: { workspaceId: workspaceIdProp, companyId: companyIdProp, customFieldId: Property.ShortText({ displayName: 'Custom Field ID', required: true }) },
  query: props => exploreQuery(props),
})

function customFieldBody(props: JsonObject, valueKey = 'custom_field'): JsonObject {
  const explicit = jsonObject(props.body, 'Body JSON')
  if (Object.keys(explicit).length > 0) return explicit
  return { [valueKey]: clean({ name: props.name, description: props.description, type: props.type, folder_id: props.folderId ? Number(props.folderId) : undefined, color: props.color }) }
}

const createExploreCustomField = createAction({
  name: 'create_explore_custom_field',
  displayName: 'Create Explore+ Custom Field',
  description: 'Create an Explore+ custom field.',
  requireAuth: true,
  props: {
    workspaceId: workspaceIdProp,
    companyId: companyIdProp,
    name: Property.ShortText({ displayName: 'Name', required: false }),
    type: Property.StaticDropdown({
      displayName: 'Type',
      required: false,
      options: { options: ['tag', 'multi_value'].map(value => ({ label: value, value })) },
    }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    folderId: Property.ShortText({ displayName: 'Folder ID', required: false }),
    body: Property.Json({ displayName: 'Body JSON', description: 'Optional complete request body.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return meltwaterRequest(context.auth, '/v3/explore_plus/assets/custom_fields', {
      method: 'POST',
      query: exploreQuery(props),
      body: customFieldBody(props),
    })
  },
})

const updateExploreCustomField = createAction({
  name: 'update_explore_custom_field',
  displayName: 'Update Explore+ Custom Field',
  description: 'Update an Explore+ custom field.',
  requireAuth: true,
  props: {
    workspaceId: workspaceIdProp,
    companyId: companyIdProp,
    customFieldId: Property.ShortText({ displayName: 'Custom Field ID', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    folderId: Property.ShortText({ displayName: 'Folder ID', required: false }),
    body: Property.Json({ displayName: 'Body JSON', description: 'Optional complete request body.', required: false }),
    confirmUpdate: Property.Checkbox({ displayName: 'Confirm Update', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.confirmUpdate !== true) throw new Error('Set Confirm Update to true to update this Explore+ custom field.')
    return meltwaterRequest(context.auth, `/v3/explore_plus/assets/custom_fields/${requiredSegment(props.customFieldId, 'Custom Field ID')}`, {
      method: 'PUT',
      query: exploreQuery(props),
      body: customFieldBody(props),
    })
  },
})

const deleteExploreCustomField = createAction({
  name: 'delete_explore_custom_field',
  displayName: 'Delete Explore+ Custom Field',
  description: 'Delete an Explore+ custom field.',
  requireAuth: true,
  props: {
    workspaceId: workspaceIdProp,
    companyId: companyIdProp,
    customFieldId: Property.ShortText({ displayName: 'Custom Field ID', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.confirmDelete !== true) throw new Error('Set Confirm Delete to true to delete this Explore+ custom field.')
    return meltwaterRequest(context.auth, `/v3/explore_plus/assets/custom_fields/${requiredSegment(props.customFieldId, 'Custom Field ID')}`, {
      method: 'DELETE',
      query: exploreQuery(props),
    })
  },
})

const createExploreCustomFieldValue = createAction({
  name: 'create_explore_custom_field_value',
  displayName: 'Create Explore+ Custom Field Value',
  description: 'Create a value for an Explore+ custom field.',
  requireAuth: true,
  props: {
    workspaceId: workspaceIdProp,
    companyId: companyIdProp,
    customFieldId: Property.ShortText({ displayName: 'Custom Field ID', required: true }),
    name: Property.ShortText({ displayName: 'Value Name', required: false }),
    color: Property.ShortText({ displayName: 'Color', required: false }),
    body: Property.Json({ displayName: 'Body JSON', description: 'Optional complete request body.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return meltwaterRequest(context.auth, `/v3/explore_plus/assets/custom_fields/${requiredSegment(props.customFieldId, 'Custom Field ID')}/values`, {
      method: 'POST',
      query: exploreQuery(props),
      body: customFieldBody(props, 'custom_field_value'),
    })
  },
})

const getExploreCustomFieldValue = getAction({
  name: 'get_explore_custom_field_value',
  displayName: 'Get Explore+ Custom Field Value',
  description: 'Fetch an Explore+ custom field value.',
  path: props => `/v3/explore_plus/assets/custom_fields/${requiredSegment(props.customFieldId, 'Custom Field ID')}/values/${requiredSegment(props.valueId, 'Value ID')}`,
  props: {
    workspaceId: workspaceIdProp,
    companyId: companyIdProp,
    customFieldId: Property.ShortText({ displayName: 'Custom Field ID', required: true }),
    valueId: Property.ShortText({ displayName: 'Value ID', required: true }),
  },
  query: props => exploreQuery(props),
})

const updateExploreCustomFieldValue = createAction({
  name: 'update_explore_custom_field_value',
  displayName: 'Update Explore+ Custom Field Value',
  description: 'Update an Explore+ custom field value.',
  requireAuth: true,
  props: {
    workspaceId: workspaceIdProp,
    companyId: companyIdProp,
    customFieldId: Property.ShortText({ displayName: 'Custom Field ID', required: true }),
    valueId: Property.ShortText({ displayName: 'Value ID', required: true }),
    name: Property.ShortText({ displayName: 'Value Name', required: false }),
    color: Property.ShortText({ displayName: 'Color', required: false }),
    body: Property.Json({ displayName: 'Body JSON', description: 'Optional complete request body.', required: false }),
    confirmUpdate: Property.Checkbox({ displayName: 'Confirm Update', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.confirmUpdate !== true) throw new Error('Set Confirm Update to true to update this Explore+ custom field value.')
    return meltwaterRequest(context.auth, `/v3/explore_plus/assets/custom_fields/${requiredSegment(props.customFieldId, 'Custom Field ID')}/values/${requiredSegment(props.valueId, 'Value ID')}`, {
      method: 'PUT',
      query: exploreQuery(props),
      body: customFieldBody(props, 'custom_field_value'),
    })
  },
})

const deleteExploreCustomFieldValue = createAction({
  name: 'delete_explore_custom_field_value',
  displayName: 'Delete Explore+ Custom Field Value',
  description: 'Delete an Explore+ custom field value.',
  requireAuth: true,
  props: {
    workspaceId: workspaceIdProp,
    companyId: companyIdProp,
    customFieldId: Property.ShortText({ displayName: 'Custom Field ID', required: true }),
    valueId: Property.ShortText({ displayName: 'Value ID', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.confirmDelete !== true) throw new Error('Set Confirm Delete to true to delete this Explore+ custom field value.')
    return meltwaterRequest(context.auth, `/v3/explore_plus/assets/custom_fields/${requiredSegment(props.customFieldId, 'Custom Field ID')}/values/${requiredSegment(props.valueId, 'Value ID')}`, {
      method: 'DELETE',
      query: exploreQuery(props),
    })
  },
})

const createExploreAssignmentRule = createAction({
  name: 'create_explore_assignment_rule',
  displayName: 'Create Explore+ Assignment Rule',
  description: 'Create an assignment rule for an Explore+ custom field value.',
  requireAuth: true,
  props: {
    workspaceId: workspaceIdProp,
    companyId: companyIdProp,
    customFieldId: Property.ShortText({ displayName: 'Custom Field ID', required: true }),
    valueId: Property.ShortText({ displayName: 'Value ID', required: true }),
    body: bodyJsonProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return meltwaterRequest(context.auth, `/v3/explore_plus/assets/custom_fields/${requiredSegment(props.customFieldId, 'Custom Field ID')}/values/${requiredSegment(props.valueId, 'Value ID')}/rules`, {
      method: 'POST',
      query: exploreQuery(props),
      body: jsonObject(props.body, 'Body JSON'),
    })
  },
})

const getExploreAssignmentRule = getAction({
  name: 'get_explore_assignment_rule',
  displayName: 'Get Explore+ Assignment Rule',
  description: 'Fetch an Explore+ assignment rule.',
  path: props => `/v3/explore_plus/assets/custom_fields/${requiredSegment(props.customFieldId, 'Custom Field ID')}/values/${requiredSegment(props.valueId, 'Value ID')}/rules/${requiredSegment(props.ruleId, 'Rule ID')}`,
  props: {
    workspaceId: workspaceIdProp,
    companyId: companyIdProp,
    customFieldId: Property.ShortText({ displayName: 'Custom Field ID', required: true }),
    valueId: Property.ShortText({ displayName: 'Value ID', required: true }),
    ruleId: Property.ShortText({ displayName: 'Rule ID', required: true }),
  },
  query: props => exploreQuery(props),
})

const updateExploreAssignmentRule = createAction({
  name: 'update_explore_assignment_rule',
  displayName: 'Update Explore+ Assignment Rule',
  description: 'Update an Explore+ assignment rule.',
  requireAuth: true,
  props: {
    workspaceId: workspaceIdProp,
    companyId: companyIdProp,
    customFieldId: Property.ShortText({ displayName: 'Custom Field ID', required: true }),
    valueId: Property.ShortText({ displayName: 'Value ID', required: true }),
    ruleId: Property.ShortText({ displayName: 'Rule ID', required: true }),
    body: bodyJsonProp,
    confirmUpdate: Property.Checkbox({ displayName: 'Confirm Update', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.confirmUpdate !== true) throw new Error('Set Confirm Update to true to update this Explore+ assignment rule.')
    return meltwaterRequest(context.auth, `/v3/explore_plus/assets/custom_fields/${requiredSegment(props.customFieldId, 'Custom Field ID')}/values/${requiredSegment(props.valueId, 'Value ID')}/rules/${requiredSegment(props.ruleId, 'Rule ID')}`, {
      method: 'PUT',
      query: exploreQuery(props),
      body: jsonObject(props.body, 'Body JSON'),
    })
  },
})

const deleteExploreAssignmentRule = createAction({
  name: 'delete_explore_assignment_rule',
  displayName: 'Delete Explore+ Assignment Rule',
  description: 'Delete an Explore+ assignment rule.',
  requireAuth: true,
  props: {
    workspaceId: workspaceIdProp,
    companyId: companyIdProp,
    customFieldId: Property.ShortText({ displayName: 'Custom Field ID', required: true }),
    valueId: Property.ShortText({ displayName: 'Value ID', required: true }),
    ruleId: Property.ShortText({ displayName: 'Rule ID', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.confirmDelete !== true) throw new Error('Set Confirm Delete to true to delete this Explore+ assignment rule.')
    return meltwaterRequest(context.auth, `/v3/explore_plus/assets/custom_fields/${requiredSegment(props.customFieldId, 'Custom Field ID')}/values/${requiredSegment(props.valueId, 'Value ID')}/rules/${requiredSegment(props.ruleId, 'Rule ID')}`, {
      method: 'DELETE',
      query: exploreQuery(props),
    })
  },
})

const listV4ContentExports = getAction({
  name: 'list_v4_content_exports',
  displayName: 'List V4 Content Exports',
  description: 'List Meltwater v4 content exports. v4 is currently used for newer Explore+ export features.',
  path: '/v4/content/export',
  props: {
    companyId: companyIdProp,
    provider: Property.ShortText({ displayName: 'Provider', required: true, defaultValue: 'explore_plus' }),
    scheduleType: Property.ShortText({ displayName: 'Schedule Type', required: false }),
    ...paginationProps(100),
  },
  query: props => clean({ company_id: props.companyId, provider: props.provider, schedule_type: props.scheduleType, page: props.page, page_size: props.pageSize }),
})

const createV4ContentExport = createAction({
  name: 'create_v4_content_export',
  displayName: 'Create V4 Content Export',
  description: 'Create a Meltwater v4 content export. This beta/newer surface is intentionally body-JSON first.',
  requireAuth: true,
  props: {
    companyId: companyIdProp,
    body: bodyJsonProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return meltwaterRequest(context.auth, '/v4/content/export', {
      method: 'POST',
      query: clean({ company_id: props.companyId }),
      body: jsonObject(props.body, 'Body JSON'),
    })
  },
})

const getV4ContentExport = getAction({
  name: 'get_v4_content_export',
  displayName: 'Get V4 Content Export',
  description: 'Fetch a Meltwater v4 content export by ID.',
  path: props => `/v4/content/export/${requiredSegment(props.exportId, 'Export ID')}`,
  props: {
    companyId: companyIdProp,
    exportId: Property.ShortText({ displayName: 'Export ID', required: true }),
  },
  query: props => clean({ company_id: props.companyId }),
})

const deleteV4ContentExport = createAction({
  name: 'delete_v4_content_export',
  displayName: 'Delete V4 Content Export',
  description: 'Delete a Meltwater v4 content export by ID.',
  requireAuth: true,
  props: {
    companyId: companyIdProp,
    exportId: Property.ShortText({ displayName: 'Export ID', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.confirmDelete !== true) throw new Error('Set Confirm Delete to true to delete this v4 content export.')
    return meltwaterRequest(context.auth, `/v4/content/export/${requiredSegment(props.exportId, 'Export ID')}`, {
      method: 'DELETE',
      query: clean({ company_id: props.companyId }),
    })
  },
})

const listMiraProjects = getAction({
  name: 'list_mira_projects',
  displayName: 'List Mira Projects',
  description: 'List Meltwater Mira projects available to the current user/token.',
  path: '/v3/mira/projects',
  props: {
    companyId: companyIdProp,
    ...paginationProps(100),
    sort: sortOrderProp,
  },
  query: props => queryWithCompany(props, { page: props.page, page_size: props.pageSize, sort: props.sort }),
})

const miraChat = createAction({
  name: 'mira_chat',
  displayName: 'Mira Chat',
  description: 'Send a non-streaming prompt to Meltwater Mira, optionally in an existing thread/project.',
  requireAuth: true,
  props: {
    companyId: companyIdProp,
    prompt: Property.LongText({ displayName: 'Prompt', required: true }),
    threadId: Property.ShortText({ displayName: 'Thread ID', required: false }),
    projectId: Property.ShortText({ displayName: 'Project ID', required: false }),
    additionalBody: additionalBodyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return meltwaterRequest(context.auth, '/v3/mira/chat', {
      method: 'POST',
      query: queryWithCompany(props),
      headers: hasValue(props.projectId) ? { 'X-Project-ID': String(props.projectId) } : undefined,
      body: mergeBody({ user_prompt: props.prompt, thread_id: props.threadId, stream: false }, props.additionalBody),
    })
  },
})

const miraResponses = createAction({
  name: 'mira_responses',
  displayName: 'Mira Responses',
  description: 'Send non-streaming multi-message input to Meltwater Mira responses.',
  requireAuth: true,
  props: {
    companyId: companyIdProp,
    input: Property.Json({ displayName: 'Input Messages JSON', description: 'Array of input messages from the Mira responses schema.', required: true }),
    threadId: Property.ShortText({ displayName: 'Thread ID', required: false }),
    projectId: Property.ShortText({ displayName: 'Project ID', required: false }),
    additionalBody: additionalBodyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return meltwaterRequest(context.auth, '/v3/mira/responses', {
      method: 'POST',
      query: queryWithCompany(props),
      headers: clean({ 'Thread-ID': props.threadId, 'Project-ID': props.projectId }) as Record<string, string>,
      body: mergeBody({ input: jsonArray(props.input, 'Input Messages JSON'), stream: false }, props.additionalBody),
    })
  },
})

const customApiCall = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a bounded Meltwater API call under https://api.meltwater.com/v3 or /v4 using the configured API token.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: ['GET', 'POST', 'PUT', 'DELETE'].map(value => ({ label: value, value })) },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'Relative /v3 or /v4 path, or a full api.meltwater.com/v3|v4 URL.', required: true }),
    query: additionalQueryProp,
    body: Property.Json({ displayName: 'Body JSON', required: false }),
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Mutation', description: 'Required for POST, PUT, and DELETE custom calls.', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const method = String(props.method || 'GET') as MeltwaterMethod
    if (method !== 'GET' && props.confirmMutation !== true) throw new Error('Set Confirm Mutation to true for Meltwater custom mutation calls.')
    return meltwaterRequest(context.auth, String(props.path), {
      method,
      query: jsonObject(props.query, 'Query JSON'),
      body: method === 'GET' ? undefined : jsonObject(props.body, 'Body JSON'),
    })
  },
})

function collectionTrigger(config: {
  name: string
  displayName: string
  description: string
  props?: PropertyMap
  storeKey: string
  request: (auth: unknown, props: JsonObject) => Promise<unknown>
  sampleData: JsonObject
}) {
  return createTrigger({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: config.props ?? {},
    sampleData: config.sampleData,
    async onEnable(context) {
      const payload = await config.request(context.auth, context.propsValue as JsonObject)
      await context.store.put(config.storeKey, JSON.stringify(extractItems(payload).map(itemId).filter(Boolean)))
    },
    async onDisable(context) {
      await context.store.delete(config.storeKey)
    },
    async run(context) {
      const payload = await config.request(context.auth, context.propsValue as JsonObject)
      const items = extractItems(payload)
      const seen = new Set(readStringArray(await context.store.get(config.storeKey)))
      const fresh = items.filter(item => {
        const id = itemId(item)
        return id ? !seen.has(id) : false
      })
      const next = new Set<string>(Array.from(seen))
      for (const id of items.map(itemId).filter(Boolean) as string[]) next.add(id)
      await context.store.put(config.storeKey, JSON.stringify(Array.from(next).slice(-DEFAULT_TRIGGER_SEEN_LIMIT)))
      return fresh
    },
  })
}

const newListeningMention = collectionTrigger({
  name: 'new_listening_mention',
  displayName: 'New Listening Mention',
  description: 'Triggers when a saved-search mention appears after the initial baseline.',
  props: {
    ...mentionSearchProps(false),
    lookbackMinutes: Property.Number({ displayName: 'Lookback Minutes', required: false, defaultValue: 60 }),
  },
  storeKey: 'meltwaterListeningMentionIds',
  sampleData: { id: 'doc_123', opening_text: 'Meltwater mention', created_at: '2026-07-01T12:00:00' },
  request: (auth, props) => meltwaterRequest(auth, `/v3/search/${requiredSegment(props.searchId, 'Saved Search ID')}`, {
    method: 'POST',
    query: queryWithCompany(props),
    body: mentionSearchBody(props, 60),
  }),
})

const newExploreMention = collectionTrigger({
  name: 'new_explore_mention',
  displayName: 'New Explore+ Mention',
  description: 'Triggers when an Explore+ private-index document appears after the initial baseline.',
  props: {
    workspaceId: workspaceIdProp,
    companyId: companyIdProp,
    lookbackMinutes: Property.Number({ displayName: 'Lookback Minutes', required: false, defaultValue: 60 }),
    start: Property.ShortText({ displayName: 'Start', required: false }),
    end: Property.ShortText({ displayName: 'End', required: false }),
    timezone: Property.ShortText({ displayName: 'Time Zone', required: false, defaultValue: 'UTC' }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 25 }),
    searches: Property.Json({ displayName: 'Searches JSON', required: false }),
    filters: Property.Json({ displayName: 'Filters JSON', required: false }),
    body: Property.Json({ displayName: 'Body JSON', required: false }),
  },
  storeKey: 'meltwaterExploreMentionIds',
  sampleData: { id: 'explore_doc_123', text: 'Explore+ mention', source: 'news' },
  request: (auth, props) => meltwaterRequest(auth, '/v3/explore_plus/search', {
    method: 'POST',
    query: exploreQuery(props),
    body: exploreSearchRequestBody(props, 60),
  }),
})

function singleStatusTrigger(config: {
  name: string
  displayName: string
  description: string
  idProp: string
  idDisplayName: string
  storeKey: string
  request: (auth: unknown, props: JsonObject) => Promise<unknown>
  sampleData: JsonObject
}) {
  return createTrigger({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: {
      [config.idProp]: Property.ShortText({ displayName: config.idDisplayName, required: true }),
    },
    sampleData: config.sampleData,
    async onEnable(context) {
      const payload = await config.request(context.auth, context.propsValue as JsonObject)
      await context.store.put(config.storeKey, itemStatus(isObject(payload) ? (extractItems(payload)[0] ?? payload) : {}))
    },
    async onDisable(context) {
      await context.store.delete(config.storeKey)
    },
    async run(context) {
      const payload = await config.request(context.auth, context.propsValue as JsonObject)
      const item = isObject(payload) ? (extractItems(payload)[0] ?? payload) : {}
      const previous = String(await context.store.get(config.storeKey) ?? '')
      const status = itemStatus(item)
      await context.store.put(config.storeKey, status)
      return previous !== 'FINISHED' && status === 'FINISHED' ? [{ ...(isObject(item) ? item : {}), previousStatus: previous, status }] : []
    },
  })
}

const oneTimeExportFinished = singleStatusTrigger({
  name: 'one_time_export_finished',
  displayName: 'One-Time Export Finished',
  description: 'Triggers when a one-time Meltwater export transitions to FINISHED after the initial baseline.',
  idProp: 'exportId',
  idDisplayName: 'Export ID',
  storeKey: 'meltwaterOneTimeExportStatus',
  sampleData: { id: 12345, status: 'FINISHED', data_url: 'https://example.com/export.json' },
  request: (auth, props) => meltwaterRequest(auth, `/v3/exports/one-time/${requiredSegment(props.exportId, 'Export ID')}`),
})

const recurringExportRunFinished = createTrigger({
  name: 'recurring_export_run_finished',
  displayName: 'Recurring Export Run Finished',
  description: 'Triggers when a new finished recurring-export run appears after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    exportId: Property.ShortText({ displayName: 'Export ID', required: true }),
  },
  sampleData: { id: 'run_123', status: 'FINISHED', data_url: 'https://example.com/recurring.json' },
  async onEnable(context) {
    const props = context.propsValue as JsonObject
    const payload = await meltwaterRequest(context.auth, `/v3/exports/recurring/${requiredSegment(props.exportId, 'Export ID')}`)
    await context.store.put('meltwaterRecurringExportRunIds', JSON.stringify(extractItems(payload).map(itemId).filter(Boolean)))
  },
  async onDisable(context) {
    await context.store.delete('meltwaterRecurringExportRunIds')
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const payload = await meltwaterRequest(context.auth, `/v3/exports/recurring/${requiredSegment(props.exportId, 'Export ID')}`)
    const runs = extractItems(payload).filter(item => itemStatus(item) === 'FINISHED')
    const seen = new Set(readStringArray(await context.store.get('meltwaterRecurringExportRunIds')))
    const fresh = runs.filter(item => {
      const id = itemId(item)
      return id ? !seen.has(id) : false
    })
    const next = new Set<string>(Array.from(seen))
    for (const id of runs.map(itemId).filter(Boolean) as string[]) next.add(id)
    await context.store.put('meltwaterRecurringExportRunIds', JSON.stringify(Array.from(next).slice(-DEFAULT_TRIGGER_SEEN_LIMIT)))
    return fresh
  },
})

const newOwnedTopPost = collectionTrigger({
  name: 'new_owned_top_post',
  displayName: 'New Owned Top Post',
  description: 'Triggers when a new owned-social top post appears after the initial baseline.',
  props: {
    ...ownedMetricsProps(false),
    metrics: Property.ShortText({ displayName: 'Metrics', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 25 }),
    sortBy: topPostSortByProp,
    sortOrder: sortOrderProp,
  },
  storeKey: 'meltwaterOwnedTopPostIds',
  sampleData: { id: 'post_123', source: 'instagram', engagement_rate: 0.08 },
  request: (auth, props) => meltwaterRequest(auth, '/v3/owned/accounts/posts/top_posts', {
    query: queryWithCompany(props, {
      source: props.source,
      account_ids: csv(props.accountIds, 'Account IDs'),
      metrics: csv(props.metrics, 'Metrics'),
      start: props.start,
      end: props.end,
      page: 1,
      page_size: numberValue(props.pageSize, 25, 1, 100),
      sort_by: props.sortBy,
      sort_order: props.sortOrder,
    }),
  }),
})

const hookStatusChanged = createTrigger({
  name: 'hook_status_changed',
  displayName: 'Data Stream Hook Status Changed',
  description: 'Triggers when a Meltwater Data Stream hook status changes after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: { hook_id: 'hook_123', previousStatus: 'PENDING', status: 'ACTIVE' },
  async onEnable(context) {
    const payload = await meltwaterRequest(context.auth, '/v3/hooks')
    const state: Record<string, string> = {}
    for (const item of extractItems(payload)) {
      const id = itemId(item)
      if (id) state[id] = itemStatus(item)
    }
    await context.store.put('meltwaterHookStatusMap', JSON.stringify(state))
  },
  async onDisable(context) {
    await context.store.delete('meltwaterHookStatusMap')
  },
  async run(context) {
    const previous = readStringMap(await context.store.get('meltwaterHookStatusMap'))
    const payload = await meltwaterRequest(context.auth, '/v3/hooks')
    const changed: JsonObject[] = []
    const next: Record<string, string> = {}
    for (const item of extractItems(payload)) {
      const id = itemId(item)
      if (!id) continue
      const status = itemStatus(item)
      next[id] = status
      if (previous[id] !== undefined && previous[id] !== status) changed.push({ ...item, previousStatus: previous[id], status })
    }
    await context.store.put('meltwaterHookStatusMap', JSON.stringify(next))
    return changed
  },
})

const importBatchFinished = collectionTrigger({
  name: 'import_batch_finished',
  displayName: 'Import Batch Finished',
  description: 'Triggers when a new finished BYOC import batch appears after the initial baseline.',
  props: {
    companyId: companyIdProp,
    start: Property.ShortText({ displayName: 'Start', required: false }),
    end: Property.ShortText({ displayName: 'End', required: false }),
    timezone: Property.ShortText({ displayName: 'Time Zone', required: false, defaultValue: 'UTC' }),
    importTag: Property.ShortText({ displayName: 'Import Tag', required: false }),
    finalStatuses: Property.ShortText({ displayName: 'Final Statuses', description: 'Comma-separated statuses treated as final.', required: false, defaultValue: 'FINISHED,SUCCESS,COMPLETED,COMPLETE,INDEXED' }),
  },
  storeKey: 'meltwaterFinishedImportBatchIds',
  sampleData: { batch_id: 'batch_123', status: 'COMPLETED', documents_indexed: 100 },
  request: async (auth, props) => {
    const payload = await meltwaterRequest(auth, '/v3/imports/batches', {
      query: queryWithCompany(props, {
        start: props.start,
        end: props.end,
        tz: props.timezone,
        import_tag: props.importTag,
        page: 1,
        page_size: 100,
      }),
    })
    const finalStatuses = new Set((stringList(props.finalStatuses, 'Final Statuses') ?? []).map(status => status.toUpperCase()))
    const items = extractItems(payload).filter(item => finalStatuses.has(itemStatus(item).toUpperCase()))
    return { items }
  },
})

export const meltwater = createPiece({
  displayName: 'Meltwater',
  description: 'Search and analyze Meltwater media intelligence data, manage Listening and Explore+ assets, import content, run Mira AI, and monitor exports, mentions, hooks, and owned-social activity.',
  auth: PieceAuth.SecretText({
    displayName: 'API Token',
    description: 'Meltwater API token. Official docs use the apikey request header.',
    required: true,
  }),
  categories: [PieceCategory.MARKETING, PieceCategory.BUSINESS_INTELLIGENCE, PieceCategory.COMMUNICATION],
  minimumSupportedRelease: '0.36.1',
  logoUrl: 'https://www.meltwater.com/favicon.ico',
  authors: ['weavz'],
  actions: [
    listCompanies,
    listWorkspaces,
    listTokens,
    getUsageRequests,
    getUsageMetric,
    listSavedSearches,
    createSavedSearch,
    getSavedSearch,
    updateSavedSearch,
    deleteSavedSearch,
    countSavedSearchMentions,
    searchSavedSearchMentions,
    listFilterSets,
    listCustomCategories,
    listTags,
    createTag,
    deleteTag,
    listOneTimeExports,
    createOneTimeExport,
    getOneTimeExport,
    deleteOneTimeExport,
    listRecurringExports,
    createRecurringExport,
    getRecurringExport,
    deleteRecurringExport,
    fetchExportDataUrl,
    getAnalyticsSummary,
    ...topAnalyticsActions,
    getAnalyticsCatalog,
    runCustomAnalytics,
    getDocumentCountAnalytics,
    getTopTermsAnalytics,
    getCountUniqueAnalytics,
    getMeasureStatisticsAnalytics,
    getDateHistogramAnalytics,
    importDocuments,
    listImportBatches,
    getImportBatch,
    getImportTag,
    listOwnedAccounts,
    listOwnedSupportedMetrics,
    getOwnedNumericMetrics,
    getOwnedBreakdownMetrics,
    getOwnedNestedBreakdownMetrics,
    getOwnedHeatmapMetrics,
    getOwnedTopPosts,
    listHooks,
    createHook,
    getHook,
    deleteHook,
    listExploreSearches,
    listExploreSearchFolders,
    getExploreSearch,
    createExploreSearch,
    updateExploreSearch,
    deleteExploreSearch,
    searchExplorePrivateIndex,
    runExploreCustomAnalytics,
    getExploreAnalyticsCatalog,
    listExploreCustomFields,
    listExploreCustomFieldFolders,
    getExploreCustomField,
    createExploreCustomField,
    updateExploreCustomField,
    deleteExploreCustomField,
    createExploreCustomFieldValue,
    getExploreCustomFieldValue,
    updateExploreCustomFieldValue,
    deleteExploreCustomFieldValue,
    createExploreAssignmentRule,
    getExploreAssignmentRule,
    updateExploreAssignmentRule,
    deleteExploreAssignmentRule,
    listV4ContentExports,
    createV4ContentExport,
    getV4ContentExport,
    deleteV4ContentExport,
    listMiraProjects,
    miraChat,
    miraResponses,
    customApiCall,
  ],
  triggers: [
    newListeningMention,
    newExploreMention,
    oneTimeExportFinished,
    recurringExportRunFinished,
    newOwnedTopPost,
    hookStatusChanged,
    importBatchFinished,
  ],
})
