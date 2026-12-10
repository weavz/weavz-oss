import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type JsonRecord = Record<string, unknown>
type PropertyMap = Record<string, any>
type HttpMethod = 'GET' | 'POST' | 'PATCH' | 'DELETE'

const API_BASE = 'https://app.octolens.com/api/v2'
const DEFAULT_SEEN_LIMIT = 2000

const allowedCustomPrefixes = [
  '/ai',
  '/analytics',
  '/feedback',
  '/feeds',
  '/filters',
  '/integrations',
  '/keywords',
  '/mentions',
  '/org',
  '/tags',
]

const platformOptions = [
  'dev',
  'github',
  'hackernews',
  'linkedin',
  'producthunt',
  'reddit',
  'stackoverflow',
  'twitter',
  'youtube',
  'tiktok',
  'medium',
  'reddit_comment',
  'bluesky',
  'newsletter',
  'podcasts',
  'news',
  'firehose',
]

const authorLookupSources = ['twitter', 'reddit', 'bluesky', 'dev', 'github', 'hackernews', 'tiktok', 'linkedin']
const sentimentOptions = ['positive', 'neutral', 'negative']
const sentimentLabelOptions = ['Positive', 'Neutral', 'Negative']
const relevanceOptions = ['relevant', 'not_relevant', 'high', 'medium', 'low', '0', '1', '2']
const keywordTagOptions = ['own_brand', 'competitor', 'industry_term']
const feedbackTypeOptions = ['RELEVANT', 'NOT_RELEVANT']
const feedbackSourceOptions = ['API', 'WEB', 'SLACK']
const feedIconOptions = [
  'InboxStackIcon',
  'HeartIcon',
  'AtSymbolIcon',
  'ExclamationTriangleIcon',
  'MegaphoneIcon',
  'ArrowTrendingUpIcon',
  'BuildingOffice2Icon',
  'ArrowTrendingDownIcon',
  'BellIcon',
  'BuildingLibraryIcon',
  'ChartBarIcon',
  'ChatBubbleLeftIcon',
  'ChatBubbleLeftRightIcon',
  'CheckCircleIcon',
  'CloudIcon',
  'CodeBracketIcon',
  'ComputerDesktopIcon',
  'CursorArrowRaysIcon',
  'DevicePhoneMobileIcon',
  'DocumentIcon',
  'DocumentTextIcon',
  'EnvelopeIcon',
  'EyeIcon',
  'FaceSmileIcon',
  'FaceFrownIcon',
  'FireIcon',
  'FlagIcon',
  'FolderIcon',
  'GlobeAltIcon',
  'GlobeAmericasIcon',
  'HandThumbUpIcon',
  'HashtagIcon',
  'InboxArrowDownIcon',
  'LightBulbIcon',
  'PaperClipIcon',
  'RocketLaunchIcon',
  'RssIcon',
  'SignalIcon',
  'SparklesIcon',
  'StarIcon',
  'TrophyIcon',
  'UserGroupIcon',
  'WalletIcon',
]

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function cleanObject(input: JsonRecord): JsonRecord {
  const output: JsonRecord = {}
  for (const [key, value] of Object.entries(input)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value) && value.length === 0) continue
    if (isRecord(value) && Object.keys(value).length === 0) continue
    output[key] = value
  }
  return output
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

function optionalJsonObject(value: unknown, label: string): JsonRecord | undefined {
  const parsed = parseJson(value, label)
  if (parsed === undefined) return undefined
  if (!isRecord(parsed)) throw new Error(`${label} must be a JSON object.`)
  return parsed
}

function jsonObject(value: unknown, label: string): JsonRecord {
  return optionalJsonObject(value, label) ?? {}
}

function optionalJsonArray(value: unknown, label: string): unknown[] | undefined {
  const parsed = parseJson(value, label)
  if (parsed === undefined) return undefined
  if (!Array.isArray(parsed)) throw new Error(`${label} must be a JSON array.`)
  return parsed
}

function stringList(value: unknown, label: string): string[] {
  if (!hasValue(value)) return []
  if (Array.isArray(value)) return value.map(item => String(item).trim()).filter(Boolean)
  if (typeof value === 'string') {
    const text = value.trim()
    if (!text) return []
    if (text.startsWith('[')) {
      const parsed = optionalJsonArray(text, label)
      return (parsed ?? []).map(item => String(item).trim()).filter(Boolean)
    }
    return text.split(',').map(item => item.trim()).filter(Boolean)
  }
  throw new Error(`${label} must be a comma-separated string or JSON array.`)
}

function numberList(value: unknown, label: string): number[] {
  return stringList(value, label).map(item => {
    const number = Number(item)
    if (!Number.isFinite(number)) throw new Error(`${label} must contain only numbers.`)
    return number
  })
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
  if (isRecord(value)) {
    const output: Record<string, string> = {}
    for (const [key, item] of Object.entries(value)) output[key] = String(item)
    return output
  }
  if (typeof value !== 'string' || !value.trim()) return {}
  try {
    const parsed = JSON.parse(value)
    if (!isRecord(parsed)) return {}
    const output: Record<string, string> = {}
    for (const [key, item] of Object.entries(parsed)) output[key] = String(item)
    return output
  } catch {
    return {}
  }
}

function requiredString(value: unknown, label: string): string {
  const text = String(value ?? '').trim()
  if (!text) throw new Error(`${label} is required.`)
  return text
}

function optionalInt(value: unknown, min?: number, max?: number): number | undefined {
  if (!hasValue(value)) return undefined
  const number = Math.floor(Number(value))
  if (!Number.isFinite(number)) return undefined
  return Math.min(Math.max(number, min ?? Number.MIN_SAFE_INTEGER), max ?? Number.MAX_SAFE_INTEGER)
}

function encodeSegment(value: unknown, label: string): string {
  return encodeURIComponent(requiredString(value, label))
}

function bearerToken(auth: unknown): string {
  if (typeof auth === 'string' && auth.trim()) return auth.trim()
  const candidate = isRecord(auth) && isRecord(auth.props) ? auth.props : auth
  if (isRecord(candidate)) {
    const value = candidate.apiKey ?? candidate.secret_text ?? candidate.token
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  throw new Error('Octolens API key is required.')
}

function normalizePath(path: string): string {
  const text = path.trim()
  if (!text) throw new Error('Octolens API path is required.')
  if (/^https?:\/\//i.test(text) && !text.startsWith(`${API_BASE}/`)) {
    throw new Error(`Octolens API path must be relative to ${API_BASE}.`)
  }
  let normalized = text.startsWith(API_BASE) ? text.slice(API_BASE.length) : text
  if (normalized.startsWith('/api/v2/')) normalized = normalized.slice('/api/v2'.length)
  if (normalized.startsWith('api/v2/')) normalized = normalized.slice('api/v2'.length)
  if (normalized.startsWith('/v2/')) normalized = normalized.slice('/v2'.length)
  normalized = normalized.startsWith('/') ? normalized : `/${normalized}`
  if (normalized.includes('://') || normalized.includes('..')) {
    throw new Error('Octolens API path must be a relative path without traversal.')
  }
  return normalized
}

function requestUrl(path: string, query?: JsonRecord): string {
  const url = new URL(`${API_BASE}${normalizePath(path)}`)
  for (const [key, value] of Object.entries(query ?? {})) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      for (const item of value) if (hasValue(item)) url.searchParams.append(key, String(item))
      continue
    }
    url.searchParams.set(key, String(value))
  }
  return url.toString()
}

async function readResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { ok: response.ok, status: response.status }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text, status: response.status }
  }
}

function errorText(payload: unknown): string {
  if (isRecord(payload)) {
    const error = payload.error
    if (isRecord(error)) {
      const detail = error.message ?? error.code ?? error.details
      if (typeof detail === 'string') return detail
      if (detail !== undefined) return JSON.stringify(detail)
    }
    const detail = payload.message ?? payload.body
    if (typeof detail === 'string') return detail
    if (detail !== undefined) return JSON.stringify(detail)
  }
  return typeof payload === 'string' ? payload : JSON.stringify(payload)
}

async function octolensRequest<T = unknown>(
  auth: unknown,
  path: string,
  options: { method?: HttpMethod; query?: JsonRecord; body?: unknown; headers?: Record<string, string> } = {},
): Promise<T> {
  const method = options.method ?? 'GET'
  const headers: Record<string, string> = {
    Authorization: `Bearer ${bearerToken(auth)}`,
    Accept: 'application/json',
    ...options.headers,
  }
  const init: RequestInit = { method, headers }
  if (options.body !== undefined && method !== 'GET') {
    headers['Content-Type'] = 'application/json'
    init.body = JSON.stringify(options.body)
  }
  const response = await fetch(requestUrl(path, options.query), init)
  const payload = await readResponse(response)
  if (!response.ok) throw new Error(`Octolens API error (${response.status}): ${errorText(payload)}`)
  return payload as T
}

function confirm(value: unknown, label: string): void {
  if (value !== true) throw new Error(`Set ${label} to true before running this action.`)
}

function queryFromProps(props: JsonRecord, keys: string[]): JsonRecord {
  const output: JsonRecord = {}
  for (const key of keys) output[key] = props[key]
  return cleanObject(output)
}

function mentionFilters(props: JsonRecord): JsonRecord | undefined {
  const filters: JsonRecord = { ...jsonObject(props.filters, 'Filters JSON') }
  const platforms = stringList(props.platforms, 'Platforms')
  const keywordIds = numberList(props.keywordIds, 'Keyword IDs')
  const languages = stringList(props.languages, 'Languages')
  const tags = stringList(props.tags, 'Tags')
  if (platforms.length) filters.source = platforms
  if (hasValue(props.sentiment)) filters.sentiment = [props.sentiment]
  if (keywordIds.length) filters.keyword = keywordIds
  if (languages.length) filters.language = languages
  if (tags.length) filters.tag = tags
  if (hasValue(props.relevance)) filters.relevance = [props.relevance]
  if (hasValue(props.minXFollowers)) filters.minXFollowers = optionalInt(props.minXFollowers, 0)
  if (hasValue(props.maxXFollowers)) filters.maxXFollowers = optionalInt(props.maxXFollowers, 0)
  if (hasValue(props.startDate)) filters.startDate = props.startDate
  if (hasValue(props.endDate)) filters.endDate = props.endDate
  return Object.keys(filters).length ? filters : undefined
}

function listMentionsBody(props: JsonRecord, includeFormat = false): JsonRecord {
  return cleanObject({
    view: optionalInt(props.view, 1),
    filters: mentionFilters(props),
    includeAll: props.includeAll === true ? true : undefined,
    limit: optionalInt(props.limit, 1, 100),
    cursor: props.cursor,
    format: includeFormat ? props.format : undefined,
    ...jsonObject(props.additionalFields, 'Additional Fields'),
  })
}

function analyticsQuery(props: JsonRecord, includeGranularity = false): JsonRecord {
  return cleanObject({
    keywordIds: numberList(props.keywordIds, 'Keyword IDs'),
    platforms: stringList(props.platforms, 'Platforms'),
    tag: props.tag,
    sentiment: props.sentiment,
    relevance: props.relevance,
    startDate: props.startDate,
    endDate: props.endDate,
    granularity: includeGranularity ? props.granularity : undefined,
    ...jsonObject(props.query, 'Additional Query Params'),
  })
}

function keywordBody(props: JsonRecord, includeKeyword: boolean): JsonRecord {
  return cleanObject({
    keyword: includeKeyword ? props.keyword : undefined,
    context: props.context,
    additionalTerms: props.additionalTerms,
    additionalTermsAndOr: props.additionalTermsAndOr,
    caseSensitive: props.caseSensitive,
    symbolSensitive: props.symbolSensitive,
    platforms: stringList(props.platforms, 'Platforms'),
    excludeWords: props.excludeWords,
    wildcardExcludeWords: props.wildcardExcludeWords,
    excludeAuthors: props.excludeAuthors,
    tag: props.tag,
    isSubReddit: props.isSubReddit,
    ...jsonObject(props.additionalFields, 'Additional Fields'),
  })
}

function feedBody(props: JsonRecord, includeName: boolean): JsonRecord {
  return cleanObject({
    name: includeName ? props.name : props.name,
    icon: props.icon,
    simpleFilters: optionalJsonObject(props.simpleFilters, 'Simple Filters JSON'),
    advancedFilters: optionalJsonObject(props.advancedFilters, 'Advanced Filters JSON'),
    destinations: optionalJsonArray(props.destinations, 'Destinations JSON'),
    default: props.defaultFeed === true ? true : undefined,
    ...jsonObject(props.additionalFields, 'Additional Fields'),
  })
}

function globalFiltersBody(props: JsonRecord): JsonRecord {
  const output: JsonRecord = {}
  const fields = [
    ['negativeKeywords', 'Negative Keywords'],
    ['authors', 'Authors'],
    ['subreddits', 'Subreddits'],
    ['positiveSubreddits', 'Positive Subreddits'],
    ['repos', 'Repos'],
  ] as const
  for (const [key, label] of fields) {
    if (props[key] !== undefined && props[key] !== null) output[key] = stringList(props[key], label)
  }
  return { ...output, ...jsonObject(props.additionalFields, 'Additional Fields') }
}

function companyBody(props: JsonRecord): JsonRecord {
  return cleanObject({
    name: props.name,
    description: props.description,
    website: props.website,
    category: props.category,
    positioning: props.positioning,
    aiGuidelines: props.aiGuidelines,
    socialHandles: optionalJsonObject(props.socialHandles, 'Social Handles JSON'),
    competitors: optionalJsonArray(props.competitors, 'Competitors JSON'),
    ...jsonObject(props.additionalFields, 'Additional Fields'),
  })
}

function webhookPayload(context: { payload?: unknown }): JsonRecord {
  const payload = context.payload
  if (isRecord(payload)) {
    const body = payload.body
    return isRecord(body) ? body : payload
  }
  if (typeof payload === 'string') {
    const parsed = optionalJsonObject(payload, 'Webhook Payload')
    if (parsed) return parsed
  }
  return { payload }
}

function webhookMention(payload: JsonRecord): JsonRecord {
  return isRecord(payload.data) ? payload.data : payload
}

function webhookAction(payload: JsonRecord): string {
  return String(payload.action ?? payload.type ?? payload.event ?? '')
}

function extractItems(payload: unknown, keys: string[] = []): JsonRecord[] {
  if (Array.isArray(payload)) return payload.filter(isRecord)
  if (!isRecord(payload)) return []
  for (const key of [...keys, 'data', 'mentions', 'items', 'results', 'feeds', 'keywords', 'suggestions', 'members']) {
    const value = payload[key]
    if (Array.isArray(value)) return value.filter(isRecord)
  }
  return [payload]
}

function itemId(item: JsonRecord): string {
  const value = item.sourceId ?? item.id ?? item.keywordId ?? item.suggestionId ?? item.url ?? item.timestamp ?? item.createdAt
  if (typeof value === 'string' || typeof value === 'number') return String(value)
  return JSON.stringify(item)
}

function itemSignature(item: JsonRecord): string {
  return JSON.stringify(item)
}

function numericValue(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) return Number(value)
  return undefined
}

function mentionSentiment(item: JsonRecord): string {
  return String(item.sentiment ?? item.sentimentLabel ?? '').toLowerCase()
}

function mentionIsHighRelevance(item: JsonRecord): boolean {
  const score = numericValue(item.relevanceScore)
  if (score === 0) return true
  const relevance = String(item.relevance ?? item.relevanceScore ?? '').toLowerCase()
  return relevance === 'high'
}

function mentionHasTag(item: JsonRecord, expected: string): boolean {
  const tags = Array.isArray(item.tags) ? item.tags.map(tag => String(tag).toLowerCase().replace(/\s+/g, '_')) : []
  return tags.includes(expected)
}

function usageNumbers(payload: unknown): { used?: number; limit?: number } {
  if (!isRecord(payload)) return {}
  const mentions = isRecord(payload.mentions) ? payload.mentions : {}
  const used = numericValue(payload.mentionsUsed) ?? numericValue(payload.mentionCount) ?? numericValue(payload.currentMentions) ?? numericValue(mentions.used) ?? numericValue(mentions.count)
  const limit = numericValue(payload.mentionLimit) ?? numericValue(payload.maxMentions) ?? numericValue(mentions.limit) ?? numericValue(mentions.max)
  return { used, limit }
}

const filtersProp = Property.Json({ displayName: 'Filters JSON', description: 'Optional Octolens simple or advanced filters object.', required: false })
const queryProp = Property.Json({ displayName: 'Additional Query Params', required: false })
const additionalFieldsProp = Property.Json({ displayName: 'Additional Fields', required: false })
const feedIdProp = Property.Number({ displayName: 'Feed ID', required: true })
const keywordIdProp = Property.Number({ displayName: 'Keyword ID', required: true })
const sourceIdProp = Property.ShortText({ displayName: 'Source ID', required: true })
const timestampProp = Property.ShortText({ displayName: 'Timestamp', description: 'Mention timestamp copied from Octolens list/export response.', required: true })
const sourceProp = Property.StaticDropdown({
  displayName: 'Source',
  required: false,
  options: { options: platformOptions.map(value => ({ label: value, value })) },
})
const requiredSourceProp = Property.StaticDropdown({
  displayName: 'Source',
  required: true,
  options: { options: platformOptions.map(value => ({ label: value, value })) },
})
const platformsProp = Property.StaticMultiSelectDropdown({
  displayName: 'Platforms',
  required: false,
  options: { options: platformOptions.map(value => ({ label: value, value })) },
})

function mentionListProps(requireView = false): PropertyMap {
  return {
    view: Property.Number({ displayName: 'Feed/View ID', description: 'Optional feed/view ID to use as a base filter.', required: requireView }),
    filters: filtersProp,
    platforms: platformsProp,
    sentiment: Property.StaticDropdown({
      displayName: 'Sentiment',
      required: false,
      options: { options: sentimentOptions.map(value => ({ label: value, value })) },
    }),
    keywordIds: Property.ShortText({ displayName: 'Keyword IDs', description: 'Comma-separated keyword IDs.', required: false }),
    languages: Property.ShortText({ displayName: 'Languages', description: 'Comma-separated ISO 639-1 language codes.', required: false }),
    tags: Property.ShortText({ displayName: 'Tags', description: 'Comma-separated tag names.', required: false }),
    relevance: Property.StaticDropdown({
      displayName: 'Relevance',
      required: false,
      options: { options: relevanceOptions.map(value => ({ label: value, value })) },
    }),
    minXFollowers: Property.Number({ displayName: 'Minimum X Followers', required: false }),
    maxXFollowers: Property.Number({ displayName: 'Maximum X Followers', required: false }),
    startDate: Property.ShortText({ displayName: 'Start Date', required: false }),
    endDate: Property.ShortText({ displayName: 'End Date', required: false }),
    includeAll: Property.Checkbox({ displayName: 'Include Low Relevance Mentions', required: false, defaultValue: false }),
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum 100.', required: false, defaultValue: 20 }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    additionalFields: additionalFieldsProp,
  }
}

function analyticsProps(includeGranularity = false): PropertyMap {
  const props: PropertyMap = {
    keywordIds: Property.ShortText({ displayName: 'Keyword IDs', description: 'Comma-separated keyword IDs.', required: false }),
    platforms: platformsProp,
    tag: Property.ShortText({ displayName: 'Tag', required: false }),
    sentiment: Property.StaticDropdown({
      displayName: 'Sentiment',
      required: false,
      options: { options: sentimentOptions.map(value => ({ label: value, value })) },
    }),
    relevance: Property.StaticDropdown({
      displayName: 'Relevance',
      required: false,
      options: { options: relevanceOptions.map(value => ({ label: value, value })) },
    }),
    startDate: Property.ShortText({ displayName: 'Start Date', required: false }),
    endDate: Property.ShortText({ displayName: 'End Date', required: false }),
    query: queryProp,
  }
  if (includeGranularity) {
    props.granularity = Property.StaticDropdown({
      displayName: 'Granularity',
      required: false,
      defaultValue: 'day',
      options: { options: ['day', 'hour'].map(value => ({ label: value, value })) },
    })
  }
  return props
}

function keywordProps(includeKeyword: boolean): PropertyMap {
  return {
    keyword: Property.ShortText({ displayName: 'Keyword', required: includeKeyword }),
    context: Property.LongText({ displayName: 'Context', required: false }),
    additionalTerms: Property.ShortText({ displayName: 'Additional Terms', description: 'Comma-separated terms required alongside the main keyword.', required: false }),
    additionalTermsAndOr: Property.Checkbox({ displayName: 'Additional Terms Use OR', required: false, defaultValue: true }),
    caseSensitive: Property.Checkbox({ displayName: 'Case Sensitive', required: false, defaultValue: false }),
    symbolSensitive: Property.Checkbox({ displayName: 'Exact Match', required: false, defaultValue: true }),
    platforms: platformsProp,
    excludeWords: Property.ShortText({ displayName: 'Exclude Words', required: false }),
    wildcardExcludeWords: Property.ShortText({ displayName: 'Wildcard Exclude Words', required: false }),
    excludeAuthors: Property.ShortText({ displayName: 'Exclude Authors', required: false }),
    tag: Property.StaticDropdown({
      displayName: 'Keyword Tag',
      required: false,
      options: { options: keywordTagOptions.map(value => ({ label: value, value })) },
    }),
    isSubReddit: Property.Checkbox({ displayName: 'Is Subreddit', required: false, defaultValue: false }),
    additionalFields: additionalFieldsProp,
  }
}

function apiAction(config: {
  name: string
  displayName: string
  description: string
  method?: HttpMethod | ((props: JsonRecord) => HttpMethod)
  path: string | ((props: JsonRecord) => string)
  props?: PropertyMap
  query?: (props: JsonRecord) => JsonRecord | undefined
  body?: (props: JsonRecord) => unknown
  beforeRun?: (props: JsonRecord) => void
}) {
  return createAction({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    requireAuth: true,
    props: config.props ?? {},
    async run(context) {
      const props = context.propsValue as JsonRecord
      config.beforeRun?.(props)
      const method = typeof config.method === 'function' ? config.method(props) : config.method ?? 'GET'
      return octolensRequest(context.auth, typeof config.path === 'function' ? config.path(props) : config.path, {
        method,
        query: config.query?.(props),
        body: config.body?.(props),
      })
    },
  })
}

const generateFilter = apiAction({
  name: 'generate_filter',
  displayName: 'Generate Filter',
  description: 'Convert a natural-language query into an Octolens filter object for mentions or feeds.',
  method: 'POST',
  path: '/ai/filter-wizard',
  props: {
    query: Property.LongText({ displayName: 'Query', required: true }),
  },
  body: props => ({ query: props.query }),
})

const getAnalyticsVolume = apiAction({ name: 'get_analytics_volume', displayName: 'Get Analytics Volume', description: 'Count mentions per day or hour over a filter window.', path: '/analytics/volume', props: analyticsProps(true), query: props => analyticsQuery(props, true) })
const getAnalyticsKeywords = apiAction({ name: 'get_analytics_keywords', displayName: 'Get Analytics Keywords', description: 'Get per-keyword mention counts for a filter window.', path: '/analytics/keywords', props: analyticsProps(), query: props => analyticsQuery(props) })
const getAnalyticsSentiment = apiAction({ name: 'get_analytics_sentiment', displayName: 'Get Analytics Sentiment', description: 'Get sentiment distribution for matching mentions.', path: '/analytics/sentiment', props: analyticsProps(), query: props => analyticsQuery(props) })
const getAnalyticsSources = apiAction({ name: 'get_analytics_sources', displayName: 'Get Analytics Sources', description: 'Get source/platform breakdown for matching mentions.', path: '/analytics/sources', props: analyticsProps(), query: props => analyticsQuery(props) })

const submitFeedback = apiAction({
  name: 'submit_feedback',
  displayName: 'Submit Relevance Feedback',
  description: 'Submit thumbs-up or thumbs-down relevance feedback for a mention.',
  method: 'POST',
  path: '/feedback',
  props: {
    sourceId: sourceIdProp,
    timestamp: timestampProp,
    postId: Property.Number({ displayName: 'Post ID', required: false }),
    keywordId: keywordIdProp,
    source: requiredSourceProp,
    feedbackType: Property.StaticDropdown({ displayName: 'Feedback Type', required: true, options: { options: feedbackTypeOptions.map(value => ({ label: value, value })) } }),
    feedbackReason: Property.LongText({ displayName: 'Feedback Reason', required: false }),
    feedbackSource: Property.StaticDropdown({ displayName: 'Feedback Source', required: false, defaultValue: 'API', options: { options: feedbackSourceOptions.map(value => ({ label: value, value })) } }),
    originalRelevanceScore: Property.Number({ displayName: 'Original Relevance Score', description: '0 high, 1 medium, 2 low.', required: false }),
  },
  body: props => cleanObject(queryFromProps(props, ['sourceId', 'timestamp', 'postId', 'keywordId', 'source', 'feedbackType', 'feedbackReason', 'feedbackSource', 'originalRelevanceScore'])),
})

const removeFeedback = apiAction({
  name: 'remove_feedback',
  displayName: 'Remove Relevance Feedback',
  description: 'Remove an existing feedback record by sourceId and timestamp.',
  method: 'DELETE',
  path: '/feedback',
  props: { sourceId: sourceIdProp, timestamp: timestampProp },
  body: props => cleanObject({ sourceId: props.sourceId, timestamp: props.timestamp }),
})

const listFeeds = apiAction({
  name: 'list_feeds',
  displayName: 'List Feeds',
  description: 'List all Octolens feeds and their notification destinations.',
  path: '/feeds',
  props: { excludeWithNotifications: Property.Checkbox({ displayName: 'Exclude Feeds With Notifications', required: false, defaultValue: false }) },
  query: props => queryFromProps(props, ['excludeWithNotifications']),
})

const getFeed = apiAction({ name: 'get_feed', displayName: 'Get Feed', description: 'Fetch one feed by ID.', path: props => `/feeds/${encodeSegment(props.feedId, 'Feed ID')}`, props: { feedId: feedIdProp } })

const createFeed = apiAction({
  name: 'create_feed',
  displayName: 'Create Feed',
  description: 'Create a saved Octolens feed with optional filters and destinations.',
  method: 'POST',
  path: '/feeds',
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    icon: Property.StaticDropdown({ displayName: 'Icon', required: true, defaultValue: 'BellIcon', options: { options: feedIconOptions.map(value => ({ label: value, value })) } }),
    simpleFilters: Property.Json({ displayName: 'Simple Filters JSON', required: false }),
    advancedFilters: Property.Json({ displayName: 'Advanced Filters JSON', required: false }),
    destinations: Property.Json({ displayName: 'Destinations JSON', description: 'Array of EMAIL, SLACK, or WEBHOOK destinations.', required: false }),
    additionalFields: additionalFieldsProp,
  },
  body: props => feedBody(props, true),
})

const updateFeed = apiAction({
  name: 'update_feed',
  displayName: 'Update Feed',
  description: 'Update a feed name, icon, filters, default flag, or destinations. Omit destinations to leave them unchanged.',
  method: 'PATCH',
  path: props => `/feeds/${encodeSegment(props.feedId, 'Feed ID')}`,
  props: {
    feedId: feedIdProp,
    name: Property.ShortText({ displayName: 'Name', required: false }),
    icon: Property.StaticDropdown({ displayName: 'Icon', required: false, options: { options: feedIconOptions.map(value => ({ label: value, value })) } }),
    simpleFilters: Property.Json({ displayName: 'Simple Filters JSON', required: false }),
    advancedFilters: Property.Json({ displayName: 'Advanced Filters JSON', required: false }),
    destinations: Property.Json({ displayName: 'Destinations JSON', required: false }),
    defaultFeed: Property.Checkbox({ displayName: 'Set As Default Feed', required: false, defaultValue: false }),
    additionalFields: additionalFieldsProp,
  },
  body: props => feedBody(props, false),
})

const deleteFeed = apiAction({
  name: 'delete_feed',
  displayName: 'Delete Feed',
  description: 'Delete an Octolens feed.',
  method: 'DELETE',
  path: props => `/feeds/${encodeSegment(props.feedId, 'Feed ID')}`,
  props: { feedId: feedIdProp, confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }) },
  beforeRun: props => confirm(props.confirmDelete, 'Confirm Delete'),
})

const getGlobalFilters = apiAction({ name: 'get_global_filters', displayName: 'Get Global Filters', description: 'Get org-wide negative keywords, authors, subreddits, positive subreddits, and repos.', path: '/filters/global' })

const updateGlobalFilters = apiAction({
  name: 'update_global_filters',
  displayName: 'Update Global Filters',
  description: 'Replace any Octolens org-wide filter list. Pass empty strings or arrays to clear a list.',
  method: 'PATCH',
  path: '/filters/global',
  props: {
    negativeKeywords: Property.ShortText({ displayName: 'Negative Keywords', required: false }),
    authors: Property.ShortText({ displayName: 'Authors', required: false }),
    subreddits: Property.ShortText({ displayName: 'Subreddits', required: false }),
    positiveSubreddits: Property.ShortText({ displayName: 'Positive Subreddits', required: false }),
    repos: Property.ShortText({ displayName: 'Repos', required: false }),
    additionalFields: additionalFieldsProp,
  },
  body: globalFiltersBody,
})

const listTags = apiAction({ name: 'list_tags', displayName: 'List Tags', description: 'List filterable AI-assigned tag names for mention filters.', path: '/tags' })

const searchSlackChannels = apiAction({
  name: 'search_slack_channels',
  displayName: 'Search Slack Channels',
  description: 'Search Slack channels available for Octolens feed destinations.',
  path: '/integrations/slack/channels',
  props: {
    query: Property.ShortText({ displayName: 'Channel Query', required: false }),
    additionalQuery: queryProp,
  },
  query: props => cleanObject({ query: props.query, ...jsonObject(props.additionalQuery, 'Additional Query Params') }),
})

const listKeywords = apiAction({ name: 'list_keywords', displayName: 'List Keywords', description: 'List all monitored Octolens keywords.', path: '/keywords' })
const createKeyword = apiAction({ name: 'create_keyword', displayName: 'Create Keyword', description: 'Start monitoring a new Octolens keyword.', method: 'POST', path: '/keywords', props: keywordProps(true), body: props => keywordBody(props, true) })
const updateKeyword = apiAction({ name: 'update_keyword', displayName: 'Update Keyword', description: 'Update an Octolens keyword configuration.', method: 'PATCH', path: props => `/keywords/${encodeSegment(props.keywordId, 'Keyword ID')}`, props: { keywordId: keywordIdProp, ...keywordProps(false) }, body: props => keywordBody(props, false) })
const deleteKeyword = apiAction({ name: 'delete_keyword', displayName: 'Delete Keyword', description: 'Stop monitoring and remove a keyword.', method: 'DELETE', path: props => `/keywords/${encodeSegment(props.keywordId, 'Keyword ID')}`, props: { keywordId: keywordIdProp, confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }) }, beforeRun: props => confirm(props.confirmDelete, 'Confirm Delete') })
const toggleKeywordPause = apiAction({ name: 'toggle_keyword_pause', displayName: 'Toggle Keyword Pause', description: 'Toggle whether an Octolens keyword is actively collecting mentions.', method: 'POST', path: props => `/keywords/${encodeSegment(props.keywordId, 'Keyword ID')}/pause`, props: { keywordId: keywordIdProp } })

const listKeywordSuggestions = apiAction({
  name: 'list_keyword_suggestions',
  displayName: 'List Keyword Suggestions',
  description: 'List AI-generated keyword improvement suggestions.',
  path: '/keywords/suggestions',
  props: { keywordId: Property.Number({ displayName: 'Keyword ID', required: false }) },
  query: props => queryFromProps(props, ['keywordId']),
})

const acceptKeywordSuggestion = apiAction({
  name: 'accept_keyword_suggestion',
  displayName: 'Accept Keyword Suggestion',
  description: 'Apply an AI-generated keyword suggestion, optionally with a modified value.',
  method: 'POST',
  path: '/keywords/suggestions',
  props: {
    suggestionId: Property.ShortText({ displayName: 'Suggestion ID', required: true }),
    modifiedValue: Property.ShortText({ displayName: 'Modified Value', required: false }),
  },
  body: props => cleanObject({ suggestionId: props.suggestionId, modifiedValue: props.modifiedValue }),
})

const rejectKeywordSuggestions = apiAction({
  name: 'reject_keyword_suggestions',
  displayName: 'Reject Keyword Suggestions',
  description: 'Reject one suggestion or all pending suggestions for a keyword.',
  method: 'DELETE',
  path: '/keywords/suggestions',
  props: {
    suggestionId: Property.ShortText({ displayName: 'Suggestion ID', required: false }),
    keywordId: Property.Number({ displayName: 'Keyword ID', required: false }),
    confirmReject: Property.Checkbox({ displayName: 'Confirm Reject', required: true, defaultValue: false }),
  },
  beforeRun: props => {
    confirm(props.confirmReject, 'Confirm Reject')
    if (!hasValue(props.suggestionId) && !hasValue(props.keywordId)) throw new Error('Suggestion ID or Keyword ID is required.')
  },
  body: props => cleanObject({ suggestionId: props.suggestionId, keywordId: props.keywordId }),
})

const listOrgMembers = apiAction({ name: 'list_org_members', displayName: 'List Organization Members', description: 'List all members of the Octolens organization.', path: '/org/members' })
const inviteOrgMember = apiAction({ name: 'invite_org_member', displayName: 'Invite Organization Member', description: 'Invite a teammate to the Octolens organization.', method: 'POST', path: '/org/members/invite', props: { email: Property.ShortText({ displayName: 'Email', required: true }), role: Property.StaticDropdown({ displayName: 'Role', required: false, defaultValue: 'member', options: { options: ['member', 'admin'].map(value => ({ label: value, value })) } }) }, body: props => cleanObject({ email: props.email, role: props.role }) })
const removeOrgMember = apiAction({ name: 'remove_org_member', displayName: 'Remove Organization Member', description: 'Remove a member from the Octolens organization.', method: 'DELETE', path: props => `/org/members/${encodeSegment(props.memberId, 'Member ID')}`, props: { memberId: Property.ShortText({ displayName: 'Member ID', required: true }), confirmRemove: Property.Checkbox({ displayName: 'Confirm Remove', required: true, defaultValue: false }) }, beforeRun: props => confirm(props.confirmRemove, 'Confirm Remove') })

const listMentions = apiAction({ name: 'list_mentions', displayName: 'List Mentions', description: 'List mentions with feed/view, simple, advanced, and convenience filters.', method: 'POST', path: '/mentions', props: mentionListProps(), body: props => listMentionsBody(props) })
const exportMentions = apiAction({ name: 'export_mentions', displayName: 'Export Mentions', description: 'Export up to 50,000 mentions as JSON or CSV.', method: 'POST', path: '/mentions/export', props: { ...mentionListProps(), format: Property.StaticDropdown({ displayName: 'Format', required: false, defaultValue: 'json', options: { options: ['json', 'csv'].map(value => ({ label: value, value })) } }) }, body: props => listMentionsBody(props, true) })
const getMention = apiAction({ name: 'get_mention', displayName: 'Get Mention', description: 'Fetch one mention by its stable platform-native sourceId.', path: props => `/mentions/${encodeSegment(props.sourceId, 'Source ID')}`, props: { sourceId: sourceIdProp } })

const listMentionsByAuthor = apiAction({
  name: 'list_mentions_by_author',
  displayName: 'List Mentions By Author',
  description: 'List mentions authored by one person on a supported platform.',
  path: '/mentions/by-author',
  props: {
    source: Property.StaticDropdown({ displayName: 'Source', required: true, options: { options: authorLookupSources.map(value => ({ label: value, value })) } }),
    handle: Property.ShortText({ displayName: 'Handle', required: false }),
    profileUrl: Property.ShortText({ displayName: 'Profile URL', required: false }),
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum 50.', required: false, defaultValue: 10 }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
  },
  beforeRun: props => {
    if (!hasValue(props.handle) && !hasValue(props.profileUrl)) throw new Error('Handle or Profile URL is required.')
  },
  query: props => cleanObject({ source: props.source, handle: props.handle, profileUrl: props.profileUrl, limit: optionalInt(props.limit, 1, 50), cursor: props.cursor }),
})

const updateMention = apiAction({
  name: 'update_mention',
  displayName: 'Update Mention',
  description: 'Toggle engaged state, update AI relevance, or update sentiment for a mention.',
  method: 'PATCH',
  path: props => `/mentions/${encodeSegment(props.sourceId, 'Source ID')}`,
  props: {
    sourceId: sourceIdProp,
    action: Property.StaticDropdown({ displayName: 'Action', required: true, options: { options: ['engage', 'relevance', 'sentiment'].map(value => ({ label: value, value })) } }),
    postId: Property.Number({ displayName: 'Post ID', required: false }),
    timestamp: timestampProp,
    relevance: Property.StaticDropdown({ displayName: 'Relevance Score', description: '0 high, 1 medium, 2 low, 3 clear/reset.', required: false, options: { options: ['0', '1', '2', '3'].map(value => ({ label: value, value: Number(value) })) } }),
    sentimentLabel: Property.StaticDropdown({ displayName: 'Sentiment Label', required: false, options: { options: sentimentLabelOptions.map(value => ({ label: value, value })) } }),
  },
  beforeRun: props => {
    const action = String(props.action)
    if ((action === 'engage' || action === 'relevance') && !hasValue(props.postId)) throw new Error('Post ID is required for engage and relevance updates.')
    if (action === 'relevance' && !hasValue(props.relevance)) throw new Error('Relevance Score is required for relevance updates.')
    if (action === 'sentiment' && !hasValue(props.sentimentLabel)) throw new Error('Sentiment Label is required for sentiment updates.')
  },
  body: props => cleanObject({ action: props.action, postId: props.postId, timestamp: props.timestamp, relevance: props.relevance, sentimentLabel: props.sentimentLabel }),
})

const getOrg = apiAction({ name: 'get_org', displayName: 'Get Organization', description: 'Get the authenticated Octolens workspace.', path: '/org' })
const getOrgUsage = apiAction({ name: 'get_org_usage', displayName: 'Get Usage Stats', description: 'Get mention and keyword counts for the current billing cycle.', path: '/org/usage' })
const updateOrg = apiAction({ name: 'update_org', displayName: 'Update Organization', description: 'Update editable workspace settings such as name and enabled platforms.', method: 'PATCH', path: '/org', props: { name: Property.ShortText({ displayName: 'Name', required: false }), platforms: platformsProp, additionalFields: additionalFieldsProp }, body: props => cleanObject({ name: props.name, platforms: stringList(props.platforms, 'Platforms'), ...jsonObject(props.additionalFields, 'Additional Fields') }) })
const getCompany = apiAction({ name: 'get_company', displayName: 'Get Company Profile', description: 'Get the monitored company profile for the authenticated organization.', path: '/org/company' })
const updateCompany = apiAction({ name: 'update_company', displayName: 'Update Company Profile', description: 'Update monitored company fields, social handles, competitors, and AI guidelines.', method: 'PATCH', path: '/org/company', props: { name: Property.ShortText({ displayName: 'Name', required: false }), description: Property.LongText({ displayName: 'Description', required: false }), website: Property.ShortText({ displayName: 'Website', required: false }), category: Property.ShortText({ displayName: 'Category', required: false }), positioning: Property.LongText({ displayName: 'Positioning', required: false }), aiGuidelines: Property.LongText({ displayName: 'AI Guidelines', required: false }), socialHandles: Property.Json({ displayName: 'Social Handles JSON', required: false }), competitors: Property.Json({ displayName: 'Competitors JSON', required: false }), additionalFields: additionalFieldsProp }, body: companyBody })

const customApiCall = apiAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a bounded Octolens v2 API call against supported Octolens resource prefixes.',
  method: props => props.method as HttpMethod,
  path: props => normalizePath(requiredString(props.path, 'Path')),
  props: {
    method: Property.StaticDropdown({ displayName: 'Method', required: true, defaultValue: 'GET', options: { options: ['GET', 'POST', 'PATCH', 'DELETE'].map(value => ({ label: value, value })) } }),
    path: Property.ShortText({ displayName: 'Path', description: 'Relative path such as /mentions or /feeds/123.', required: true }),
    query: queryProp,
    body: Property.Json({ displayName: 'Body JSON', required: false }),
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Mutation', required: false, defaultValue: false }),
  },
  beforeRun: props => {
    const path = normalizePath(requiredString(props.path, 'Path'))
    if (!allowedCustomPrefixes.some(prefix => path === prefix || path.startsWith(`${prefix}/`))) {
      throw new Error(`Octolens custom API path must start with one of: ${allowedCustomPrefixes.join(', ')}.`)
    }
    if (props.method !== 'GET' && props.confirmMutation !== true) throw new Error('Set Confirm Mutation to true for non-GET custom API calls.')
  },
  query: props => jsonObject(props.query, 'Additional Query Params'),
  body: props => props.method === 'GET' ? undefined : jsonObject(props.body, 'Body JSON'),
})

function pollingTrigger(config: {
  name: string
  displayName: string
  description: string
  props: PropertyMap
  request: (auth: unknown, props: JsonRecord) => Promise<unknown>
  itemKeys?: string[]
  filter?: (item: JsonRecord, props: JsonRecord) => boolean
  changed?: boolean
  sampleData: JsonRecord
}) {
  return createTrigger({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: config.props,
    sampleData: config.sampleData,
    async onEnable(context) {
      const props = context.propsValue as JsonRecord
      const items = extractItems(await config.request(context.auth, props), config.itemKeys).filter(item => !config.filter || config.filter(item, props))
      const value = config.changed ? Object.fromEntries(items.map(item => [itemId(item), itemSignature(item)])) : items.map(itemId)
      await context.store.put(`octolens:${config.name}`, JSON.stringify(value))
    },
    async onDisable(context) {
      await context.store.delete(`octolens:${config.name}`)
    },
    async run(context) {
      const props = context.propsValue as JsonRecord
      const items = extractItems(await config.request(context.auth, props), config.itemKeys).filter(item => !config.filter || config.filter(item, props))
      if (config.changed) {
        const previous = readStringMap(await context.store.get(`octolens:${config.name}`))
        const changed = items.filter(item => previous[itemId(item)] !== itemSignature(item))
        const next = { ...previous }
        for (const item of items) next[itemId(item)] = itemSignature(item)
        await context.store.put(`octolens:${config.name}`, JSON.stringify(Object.fromEntries(Object.entries(next).slice(-DEFAULT_SEEN_LIMIT))))
        return changed
      }
      const seen = new Set(readStringArray(await context.store.get(`octolens:${config.name}`)))
      const fresh = items.filter(item => !seen.has(itemId(item)))
      const next = new Set<string>(Array.from(seen))
      for (const item of items) next.add(itemId(item))
      await context.store.put(`octolens:${config.name}`, JSON.stringify(Array.from(next).slice(-DEFAULT_SEEN_LIMIT)))
      return fresh
    },
  })
}

const newMention = pollingTrigger({
  name: 'new_mention',
  displayName: 'New Mention',
  description: 'Triggers when a new Octolens mention appears after the initial baseline.',
  props: mentionListProps(),
  itemKeys: ['data'],
  sampleData: { sourceId: 'reddit_t3_1abc234', source: 'reddit', title: 'Example mention', sentiment: 'Neutral', relevanceScore: 0 },
  request: (auth, props) => octolensRequest(auth, '/mentions', { method: 'POST', body: listMentionsBody(props) }),
})

const newNegativeMention = pollingTrigger({
  name: 'new_negative_mention',
  displayName: 'New Negative Mention',
  description: 'Triggers when a new negative Octolens mention appears.',
  props: mentionListProps(),
  itemKeys: ['data'],
  filter: item => mentionSentiment(item) === 'negative',
  sampleData: { sourceId: 'twitter_123', source: 'twitter', body: 'Pricing is broken', sentiment: 'Negative' },
  request: (auth, props) => octolensRequest(auth, '/mentions', { method: 'POST', body: listMentionsBody(props) }),
})

const newHighRelevanceMention = pollingTrigger({
  name: 'new_high_relevance_mention',
  displayName: 'New High Relevance Mention',
  description: 'Triggers when a new high-relevance Octolens mention appears.',
  props: mentionListProps(),
  itemKeys: ['data'],
  filter: mentionIsHighRelevance,
  sampleData: { sourceId: 'github_issue_1', source: 'github', relevanceScore: 0, relevance: 'relevant' },
  request: (auth, props) => octolensRequest(auth, '/mentions', { method: 'POST', body: listMentionsBody(props) }),
})

const newBuyIntentMention = pollingTrigger({
  name: 'new_buy_intent_mention',
  displayName: 'New Buy Intent Mention',
  description: 'Triggers when a new mention carries Octolens AI buy-intent tagging.',
  props: mentionListProps(),
  itemKeys: ['data'],
  filter: item => mentionHasTag(item, 'buy_intent'),
  sampleData: { sourceId: 'linkedin_123', source: 'linkedin', tags: ['buy_intent'], body: 'Looking for a social listening tool' },
  request: (auth, props) => octolensRequest(auth, '/mentions', { method: 'POST', body: listMentionsBody(props) }),
})

const newFeedMention = pollingTrigger({
  name: 'new_feed_mention',
  displayName: 'New Feed Mention',
  description: 'Triggers when a new mention appears for a specific Octolens feed/view.',
  props: mentionListProps(true),
  itemKeys: ['data'],
  sampleData: { sourceId: 'youtube_123', source: 'youtube', viewId: 42, viewName: 'Buy Intent' },
  request: (auth, props) => octolensRequest(auth, '/mentions', { method: 'POST', body: listMentionsBody(props) }),
})

const newAuthorMention = pollingTrigger({
  name: 'new_author_mention',
  displayName: 'New Author Mention',
  description: 'Triggers when an author has a new mention on a supported platform.',
  props: {
    source: Property.StaticDropdown({ displayName: 'Source', required: true, options: { options: authorLookupSources.map(value => ({ label: value, value })) } }),
    handle: Property.ShortText({ displayName: 'Handle', required: false }),
    profileUrl: Property.ShortText({ displayName: 'Profile URL', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 10 }),
  },
  itemKeys: ['data'],
  sampleData: { sourceId: 'reddit_comment_1', source: 'reddit', author: 'example_user' },
  request: (auth, props) => {
    if (!hasValue(props.handle) && !hasValue(props.profileUrl)) throw new Error('Handle or Profile URL is required.')
    return octolensRequest(auth, '/mentions/by-author', { query: cleanObject({ source: props.source, handle: props.handle, profileUrl: props.profileUrl, limit: optionalInt(props.limit, 1, 50) }) })
  },
})

const mentionUpdated = pollingTrigger({
  name: 'mention_updated',
  displayName: 'Mention Updated',
  description: 'Triggers when a previously seen Octolens mention changes relevance, sentiment, tags, or engagement state.',
  props: mentionListProps(),
  itemKeys: ['data'],
  changed: true,
  sampleData: { sourceId: 'reddit_t3_1abc234', engaged: true, sentiment: 'Positive', tags: ['user_feedback'] },
  request: (auth, props) => octolensRequest(auth, '/mentions', { method: 'POST', body: listMentionsBody(props) }),
})

const newKeywordSuggestion = pollingTrigger({
  name: 'new_keyword_suggestion',
  displayName: 'New Keyword Suggestion',
  description: 'Triggers when Octolens creates a new AI keyword suggestion.',
  props: { keywordId: Property.Number({ displayName: 'Keyword ID', required: false }) },
  itemKeys: ['data', 'suggestions'],
  sampleData: { id: 'sug_123', keywordId: 42, suggestedValue: 'octolens api' },
  request: (auth, props) => octolensRequest(auth, '/keywords/suggestions', { query: queryFromProps(props, ['keywordId']) }),
})

const usageThresholdReached = createTrigger({
  name: 'usage_threshold_reached',
  displayName: 'Usage Threshold Reached',
  description: 'Triggers when Octolens usage crosses the configured mention quota percentage.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    thresholdPercent: Property.Number({ displayName: 'Threshold Percent', required: true, defaultValue: 80 }),
  },
  sampleData: { used: 800, limit: 1000, percent: 80 },
  async onEnable(context) {
    const payload = await octolensRequest(context.auth, '/org/usage')
    const { used, limit } = usageNumbers(payload)
    const threshold = Math.max(1, Number((context.propsValue as JsonRecord).thresholdPercent ?? 80))
    const met = used !== undefined && limit !== undefined && limit > 0 && (used / limit) * 100 >= threshold
    await context.store.put('octolens:usage_threshold_reached', met ? 'met' : 'below')
  },
  async onDisable(context) {
    await context.store.delete('octolens:usage_threshold_reached')
  },
  async run(context) {
    const payload = await octolensRequest(context.auth, '/org/usage')
    const { used, limit } = usageNumbers(payload)
    if (used === undefined || limit === undefined || limit <= 0) return []
    const threshold = Math.max(1, Number((context.propsValue as JsonRecord).thresholdPercent ?? 80))
    const percent = (used / limit) * 100
    const state = await context.store.get('octolens:usage_threshold_reached')
    const met = percent >= threshold
    await context.store.put('octolens:usage_threshold_reached', met ? 'met' : 'below')
    return met && state !== 'met' ? [{ used, limit, percent, thresholdPercent: threshold, response: payload }] : []
  },
})

function webhookTrigger(config: {
  name: string
  displayName: string
  description: string
  filter?: (payload: JsonRecord) => boolean
  sampleData: JsonRecord
}) {
  return createTrigger({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    type: TriggerStrategy.WEBHOOK,
    requireAuth: false,
    props: {},
    sampleData: config.sampleData,
    async onEnable(context) {
      await context.store.put(`octolens:${config.name}:webhookUrl`, context.webhookUrl)
    },
    async onDisable(context) {
      await context.store.delete(`octolens:${config.name}:webhookUrl`)
    },
    async run(context) {
      const payload = webhookPayload(context)
      return !config.filter || config.filter(payload) ? [payload] : []
    },
  })
}

const webhookReceived = webhookTrigger({
  name: 'webhook_received',
  displayName: 'Webhook Received',
  description: 'Receive parsed Octolens webhook payloads from feed destinations. Octolens currently does not sign webhook payloads.',
  sampleData: { action: 'mention_created', data: { sourceId: 'reddit_t3_1abc234', source: 'reddit', sentimentLabel: 'Neutral' } },
})

const webhookMentionCreated = webhookTrigger({
  name: 'webhook_mention_created',
  displayName: 'Webhook Mention Created',
  description: 'Receive Octolens feed-destination webhook events where action is mention_created.',
  filter: payload => webhookAction(payload) === 'mention_created',
  sampleData: { action: 'mention_created', data: { sourceId: 'reddit_t3_1abc234', source: 'reddit', relevanceScore: 'high' } },
})

const webhookNegativeMention = webhookTrigger({
  name: 'webhook_negative_mention',
  displayName: 'Webhook Negative Mention',
  description: 'Receive Octolens mention_created webhooks with negative sentiment.',
  filter: payload => webhookAction(payload) === 'mention_created' && mentionSentiment(webhookMention(payload)) === 'negative',
  sampleData: { action: 'mention_created', data: { sourceId: 'twitter_123', source: 'twitter', sentimentLabel: 'Negative' } },
})

const webhookBuyIntentMention = webhookTrigger({
  name: 'webhook_buy_intent_mention',
  displayName: 'Webhook Buy Intent Mention',
  description: 'Receive Octolens mention_created webhooks with Buy Intent tags.',
  filter: payload => webhookAction(payload) === 'mention_created' && mentionHasTag(webhookMention(payload), 'buy_intent'),
  sampleData: { action: 'mention_created', data: { sourceId: 'linkedin_123', source: 'linkedin', tags: ['Buy Intent'] } },
})

export const octolens = createPiece({
  displayName: 'Octolens',
  description: 'Query Octolens social listening mentions, manage keywords and feeds, run analytics, submit feedback, manage workspace settings, and receive mention webhooks.',
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Octolens API key. Official v2 docs authenticate with Authorization: Bearer YOUR_API_KEY.',
    required: true,
  }),
  categories: [PieceCategory.MARKETING, PieceCategory.COMMUNICATION, PieceCategory.BUSINESS_INTELLIGENCE],
  minimumSupportedRelease: '0.36.1',
  logoUrl: 'https://octolens.com/favicon.ico',
  authors: ['weavz'],
  actions: [
    generateFilter,
    getAnalyticsVolume,
    getAnalyticsKeywords,
    getAnalyticsSentiment,
    getAnalyticsSources,
    submitFeedback,
    removeFeedback,
    listFeeds,
    getFeed,
    createFeed,
    updateFeed,
    deleteFeed,
    getGlobalFilters,
    updateGlobalFilters,
    listTags,
    searchSlackChannels,
    listKeywords,
    createKeyword,
    updateKeyword,
    deleteKeyword,
    toggleKeywordPause,
    listKeywordSuggestions,
    acceptKeywordSuggestion,
    rejectKeywordSuggestions,
    listOrgMembers,
    inviteOrgMember,
    removeOrgMember,
    listMentions,
    exportMentions,
    getMention,
    listMentionsByAuthor,
    updateMention,
    getOrg,
    getOrgUsage,
    updateOrg,
    getCompany,
    updateCompany,
    customApiCall,
  ],
  triggers: [
    newMention,
    newNegativeMention,
    newHighRelevanceMention,
    newBuyIntentMention,
    newFeedMention,
    newAuthorMention,
    mentionUpdated,
    newKeywordSuggestion,
    usageThresholdReached,
    webhookReceived,
    webhookMentionCreated,
    webhookNegativeMention,
    webhookBuyIntentMention,
  ],
})
