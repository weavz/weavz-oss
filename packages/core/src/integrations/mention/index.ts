import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type JsonRecord = Record<string, unknown>
type PropertyMap = Record<string, any>
type HttpMethod = 'GET' | 'POST' | 'PUT' | 'DELETE'
type ApiBase = 'api' | 'stream'

const API_BASE = 'https://api.mention.net/api'
const STREAM_BASE = 'https://stream.mention.net/api'
const ACCEPT_VERSION = '1.19'
const DEFAULT_SEEN_LIMIT = 2000

const customPrefixes = ['/app', '/accounts']

const sourceOptions = ['web', 'twitter', 'facebook', 'instagram', 'news', 'blogs', 'forums', 'videos', 'images']
const folderOptions = ['inbox', 'archive', 'spam', 'trash']
const toneOptions = [
  { label: 'Negative', value: '-1' },
  { label: 'Neutral', value: '0' },
  { label: 'Positive', value: '1' },
]
const mentionSortOptions = ['published_at', 'author_influence.score', 'direct_reach', 'cumulative_reach', 'domain_reach']
const orderOptions = ['asc', 'desc']
const taskTypeOptions = ['read', 'reply', 'retweet', 'favorite', 'quote', 'comment', 'share', 'custom']
const intervalOptions = ['P1D', 'P1W', 'P1M']
const notificationFrequencyOptions = ['never', 'hourly', 'daily', 'weekly']

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function cleanObject(input: JsonRecord, options: { keepEmptyArrays?: boolean } = {}): JsonRecord {
  const output: JsonRecord = {}
  for (const [key, value] of Object.entries(input)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value) && value.length === 0 && !options.keepEmptyArrays) continue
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
    if (text.startsWith('[')) return (optionalJsonArray(text, label) ?? []).map(item => String(item).trim()).filter(Boolean)
    return text.split(',').map(item => item.trim()).filter(Boolean)
  }
  throw new Error(`${label} must be a comma-separated string or JSON array.`)
}

function optionalStringList(value: unknown, label: string): string[] | undefined {
  if (!hasValue(value)) return undefined
  if (typeof value === 'string' && value.trim().startsWith('[')) return stringList(value, label)
  const items = stringList(value, label)
  return items.length ? items : undefined
}

function optionalNumber(value: unknown, min?: number, max?: number): number | undefined {
  if (!hasValue(value)) return undefined
  const number = Number(value)
  if (!Number.isFinite(number)) return undefined
  return Math.min(Math.max(number, min ?? Number.MIN_SAFE_INTEGER), max ?? Number.MAX_SAFE_INTEGER)
}

function optionalBoolean(value: unknown): boolean | undefined {
  if (value === true) return true
  if (value === false) return false
  if (typeof value === 'string') {
    if (value.toLowerCase() === 'true' || value === '1') return true
    if (value.toLowerCase() === 'false' || value === '0') return false
  }
  return undefined
}

function requiredString(value: unknown, label: string): string {
  const text = String(value ?? '').trim()
  if (!text) throw new Error(`${label} is required.`)
  return text
}

function encodeSegment(value: unknown, label: string): string {
  return encodeURIComponent(requiredString(value, label))
}

function bearerToken(auth: unknown): string {
  if (typeof auth === 'string' && auth.trim()) return auth.trim()
  const candidate = isRecord(auth) && isRecord(auth.props) ? auth.props : auth
  if (isRecord(candidate)) {
    const value = candidate.accessToken ?? candidate.apiKey ?? candidate.secret_text ?? candidate.token
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  throw new Error('Mention access token is required.')
}

function baseUrl(base: ApiBase): string {
  return base === 'stream' ? STREAM_BASE : API_BASE
}

function normalizePath(path: string, base: ApiBase = 'api'): string {
  const text = path.trim()
  if (!text) throw new Error('Mention API path is required.')
  const selectedBase = baseUrl(base)
  const otherBase = base === 'api' ? STREAM_BASE : API_BASE
  if (/^https?:\/\//i.test(text) && !text.startsWith(`${selectedBase}/`) && !text.startsWith(`${otherBase}/`)) {
    throw new Error('Mention API path must be relative to the Mention API or stream API base URL.')
  }
  let normalized = text
  for (const prefix of [API_BASE, STREAM_BASE]) {
    if (normalized.startsWith(prefix)) normalized = normalized.slice(prefix.length)
  }
  if (normalized.startsWith('/api/')) normalized = normalized.slice('/api'.length)
  if (normalized.startsWith('api/')) normalized = normalized.slice('api'.length)
  normalized = normalized.startsWith('/') ? normalized : `/${normalized}`
  if (normalized.includes('://') || normalized.includes('..')) throw new Error('Mention API path must be relative and must not contain traversal.')
  return normalized
}

function addQueryParam(url: URL, key: string, value: unknown): void {
  if (!hasValue(value)) return
  if (Array.isArray(value)) {
    const name = key.endsWith('[]') || key.includes('[') ? key : `${key}[]`
    for (const item of value) if (hasValue(item)) url.searchParams.append(name, String(item))
    return
  }
  url.searchParams.set(key, String(value))
}

function requestUrl(path: string, query?: JsonRecord, base: ApiBase = 'api'): string {
  const url = new URL(`${baseUrl(base)}${normalizePath(path, base)}`)
  for (const [key, value] of Object.entries(query ?? {})) addQueryParam(url, key, value)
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

function errorDetail(payload: unknown): string {
  if (isRecord(payload)) {
    const detail = payload.message ?? payload.error_description ?? payload.error ?? payload.body ?? payload.code
    if (detail !== undefined) return typeof detail === 'string' ? detail : JSON.stringify(detail)
  }
  return typeof payload === 'string' ? payload : JSON.stringify(payload)
}

async function mentionRequest<T = unknown>(
  auth: unknown,
  path: string,
  options: { method?: HttpMethod; query?: JsonRecord; body?: unknown; base?: ApiBase; acceptVersion?: string } = {},
): Promise<T> {
  const method = options.method ?? 'GET'
  const headers: Record<string, string> = {
    Accept: 'application/json',
    Authorization: `Bearer ${bearerToken(auth)}`,
    'Accept-Version': options.acceptVersion || ACCEPT_VERSION,
  }
  const init: RequestInit = { method, headers }
  if (options.body !== undefined && method !== 'GET') {
    headers['Content-Type'] = 'application/json'
    init.body = JSON.stringify(options.body)
  }

  const response = await fetch(requestUrl(path, options.query, options.base), init)
  const payload = await readResponse(response)
  if (!response.ok) throw new Error(`Mention API error (${response.status}): ${errorDetail(payload)}`)
  return payload as T
}

function addArray(output: JsonRecord, key: string, value: unknown, label: string): void {
  const items = optionalStringList(value, label)
  if (items !== undefined) output[key] = items
}

function addQueryArray(output: JsonRecord, key: string, value: unknown, label: string): void {
  const items = stringList(value, label)
  if (items.length) output[key] = items
}

function bodyWithAdditional(input: JsonRecord, additionalFields: unknown, keepEmptyArrays = false): JsonRecord {
  return cleanObject({ ...input, ...jsonObject(additionalFields, 'Additional Fields JSON') }, { keepEmptyArrays })
}

function alertQuery(props: JsonRecord): JsonRecord {
  return cleanObject({
    limit: optionalNumber(props.limit, 1, 1000),
    cursor: props.cursor,
    ...jsonObject(props.additionalQuery, 'Additional Query Params'),
  })
}

function alertBody(props: JsonRecord): JsonRecord {
  const queryJson = optionalJsonObject(props.query, 'Query JSON')
  let query: unknown = queryJson
  if (!query) {
    const queryType = props.queryType || (props.advancedQueryString ? 'advanced' : 'basic')
    query = queryType === 'advanced'
      ? cleanObject({ type: 'advanced', query_string: props.advancedQueryString })
      : cleanObject({
          type: 'basic',
          included_keywords: stringList(props.includedKeywords, 'Included Keywords'),
          required_keywords: optionalStringList(props.requiredKeywords, 'Required Keywords'),
          excluded_keywords: optionalStringList(props.excludedKeywords, 'Excluded Keywords'),
          monitored_website: hasValue(props.monitoredWebsiteDomain)
            ? cleanObject({ domain: props.monitoredWebsiteDomain, block_self: props.monitoredWebsiteBlockSelf === true })
            : undefined,
        })
  }
  return bodyWithAdditional({
    name: props.name,
    query,
    languages: optionalStringList(props.languages, 'Languages'),
    countries: optionalStringList(props.countries, 'Countries'),
    sources: optionalStringList(props.sources, 'Sources'),
    blocked_sites: optionalStringList(props.blockedSites, 'Blocked Sites'),
    noise_detection: props.noiseDetection,
    sentiment_analysis: props.sentimentAnalysis,
    reviews_pages: optionalStringList(props.reviewsPages, 'Review Pages'),
    shares: optionalJsonArray(props.shares, 'Shares JSON'),
    description: props.description,
    color: props.color,
    connection_type: props.connectionType,
    connection_id: props.connectionId,
  }, props.additionalFields, true)
}

function accountBody(props: JsonRecord): JsonRecord {
  return bodyWithAdditional({
    name: props.name,
    email: props.email,
    password: props.password,
    language_code: props.languageCode,
    timezone: props.timezone,
    grouped_email_notification: props.groupedEmailNotification,
    default_email_notification_frequency: props.defaultEmailNotificationFrequency,
    default_desktop_notification_frequency: props.defaultDesktopNotificationFrequency,
    default_push_notification_frequency: props.defaultPushNotificationFrequency,
    default_trending_email_notification_frequency: props.defaultTrendingEmailNotificationFrequency,
  }, props.additionalFields)
}

function preferencesBody(props: JsonRecord): JsonRecord {
  return bodyWithAdditional({
    email_notification_frequency: props.emailNotificationFrequency,
    desktop_notification_frequency: props.desktopNotificationFrequency,
    push_notification_frequency: props.pushNotificationFrequency,
    grouped_email_notification: props.groupedEmailNotification,
    trending_email_notification_frequency: props.trendingEmailNotificationFrequency,
  }, props.additionalFields)
}

function mentionQuery(props: JsonRecord): JsonRecord {
  const query: JsonRecord = {
    since_id: props.sinceId,
    before_date: props.beforeDate,
    not_before_date: props.notBeforeDate,
    limit: optionalNumber(props.limit, 1, 1000),
    source: props.source,
    unread: optionalBoolean(props.unread),
    favorite: optionalBoolean(props.favorite),
    folder: props.folder,
    include_children: optionalBoolean(props.includeChildren),
    sort: props.sort,
    timezone: props.timezone,
    q: props.queryText,
    cursor: props.cursor,
    ...jsonObject(props.additionalQuery, 'Additional Query Params'),
  }
  addQueryArray(query, 'tone', props.tones ?? props.tone, 'Tones')
  addQueryArray(query, 'countries', props.countries, 'Countries')
  addQueryArray(query, 'languages', props.languages, 'Languages')
  return cleanObject(query)
}

function streamQuery(props: JsonRecord): JsonRecord {
  const query: JsonRecord = { ...jsonObject(props.additionalQuery, 'Additional Query Params') }
  const alertIds = stringList(props.alertIds ?? props.alertId, 'Alert IDs')
  if (!alertIds.length) throw new Error('At least one Alert ID is required.')
  query['alerts[]'] = alertIds
  const sinceMap = jsonObject(props.sinceIds, 'Since IDs JSON')
  for (const [alertId, mentionId] of Object.entries(sinceMap)) query[`since_id[${alertId}]`] = mentionId
  return query
}

function mentionBody(props: JsonRecord): JsonRecord {
  const tagsJson = optionalJsonArray(props.tags, 'Tags JSON')
  const tagIds = stringList(props.tagIds, 'Tag IDs')
  return bodyWithAdditional({
    favorite: props.favorite,
    trashed: props.trashed,
    read: props.read,
    tags: tagsJson ?? (tagIds.length ? tagIds.map(id => ({ id })) : undefined),
    folder: props.folder,
    tone: hasValue(props.tone) ? Number(props.tone) : undefined,
  }, props.additionalFields, true)
}

function authorsQuery(props: JsonRecord): JsonRecord {
  return cleanObject({
    kind: props.kind,
    from: props.from,
    to: props.to,
    sort: props.sort,
    order: props.order,
    limit: optionalNumber(props.limit, 1, 1000),
    ...jsonObject(props.additionalQuery, 'Additional Query Params'),
  })
}

function statsQuery(props: JsonRecord): JsonRecord {
  const query: JsonRecord = {
    from: props.from,
    to: props.to,
    timezone: props.timezone,
    interval: props.interval,
    favorite: optionalBoolean(props.favorite),
    important: optionalBoolean(props.important),
    week_day_stats: optionalBoolean(props.weekDayStats),
    week_day_by_hour_stats: optionalBoolean(props.weekDayByHourStats),
    country_stats: props.countryStats,
    influencers: optionalBoolean(props.influencers),
    reach_per_interval_stats: optionalBoolean(props.reachPerIntervalStats),
    'author_influence.score': props.authorInfluenceScore,
    ...jsonObject(props.additionalQuery, 'Additional Query Params'),
  }
  addQueryArray(query, 'alerts[]', props.alertIds, 'Alert IDs')
  addQueryArray(query, 'tones[]', props.tones, 'Tones')
  addQueryArray(query, 'languages[]', props.languages, 'Languages')
  addQueryArray(query, 'sources[]', props.sources, 'Sources')
  addQueryArray(query, 'countries[]', props.countries, 'Countries')
  addQueryArray(query, 'tags[]', props.tags, 'Tags')
  return cleanObject(query)
}

function taskBody(props: JsonRecord): JsonRecord {
  return bodyWithAdditional({
    type: props.type,
    assigned_to_account_id: props.assignedToAccountId,
    done: props.done,
    due_at: props.dueAt,
    note: props.note,
  }, props.additionalFields)
}

function shareBody(props: JsonRecord): JsonRecord {
  return bodyWithAdditional({
    account_id: props.sharedAccountId,
    blocked: props.blocked,
    role: props.role,
    weight: optionalNumber(props.weight),
  }, props.additionalFields)
}

function tagBody(props: JsonRecord): JsonRecord {
  return bodyWithAdditional({ id: props.tagId, name: props.name, color: props.color }, props.additionalFields)
}

function extractItems(payload: unknown, keys: string[] = []): JsonRecord[] {
  if (Array.isArray(payload)) return payload.filter(isRecord)
  if (!isRecord(payload)) return []
  for (const key of [...keys, 'mentions', 'children', 'tasks', 'shares', 'tags', 'authors', 'alerts', 'accounts', 'data', 'items', 'results']) {
    const value = payload[key]
    if (Array.isArray(value)) return value.filter(isRecord)
    if (isRecord(value)) {
      for (const nested of ['mentions', 'children', 'tasks', 'shares', 'tags', 'authors', 'items', 'results']) {
        const nestedValue = value[nested]
        if (Array.isArray(nestedValue)) return nestedValue.filter(isRecord)
      }
    }
  }
  return []
}

function itemId(item: JsonRecord): string {
  const candidate = item.id ?? item.mention_id ?? item.task_id ?? item.unique_id ?? item.author_unique_id ?? item.scored_id ?? item.url ?? item.name
  return candidate === undefined ? JSON.stringify(item) : String(candidate)
}

function itemSignature(item: JsonRecord): string {
  return JSON.stringify(cleanObject({
    updated_at: item.updated_at,
    read: item.read,
    favorite: item.favorite,
    folder: item.folder,
    tone: item.tone,
    tags: item.tags,
    done: item.done,
    blocked: item.blocked,
    name: item.name,
  }, { keepEmptyArrays: true }))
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

function scopedStoreKey(name: string, props: JsonRecord): string {
  const parts = [
    props.accountId,
    props.alertId,
    props.alertIds,
    props.mentionId,
    props.folder,
    props.source,
    props.queryText,
    props.kind,
  ].map(value => typeof value === 'string' ? value : Array.isArray(value) ? value.join(',') : '').filter(Boolean)
  return `mention:${name}:${parts.join(':') || 'default'}`
}

function pollingTrigger(config: {
  name: string
  displayName: string
  description: string
  props: PropertyMap
  sampleData: JsonRecord
  itemKeys?: string[]
  request: (auth: unknown, props: JsonRecord) => Promise<unknown>
  filter?: (item: JsonRecord, props: JsonRecord) => boolean
}) {
  return createTrigger({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    type: TriggerStrategy.POLLING,
    props: config.props,
    sampleData: config.sampleData,
    async onEnable(context) {
      const props = context.propsValue as JsonRecord
      const payload = await config.request(context.auth, props)
      const ids = extractItems(payload, config.itemKeys).filter(item => !config.filter || config.filter(item, props)).map(itemId)
      await context.store.put(scopedStoreKey(config.name, props), JSON.stringify(ids.slice(-DEFAULT_SEEN_LIMIT)))
    },
    async onDisable(context) {
      await context.store.delete(scopedStoreKey(config.name, context.propsValue as JsonRecord))
    },
    async run(context) {
      const props = context.propsValue as JsonRecord
      const key = scopedStoreKey(config.name, props)
      const seen = new Set(readStringArray(await context.store.get(key)))
      const payload = await config.request(context.auth, props)
      const items = extractItems(payload, config.itemKeys).filter(item => !config.filter || config.filter(item, props))
      const next = new Set(seen)
      const fresh: JsonRecord[] = []
      for (const item of items) {
        const id = itemId(item)
        next.add(id)
        if (!seen.has(id)) fresh.push(item)
      }
      await context.store.put(key, JSON.stringify(Array.from(next).slice(-DEFAULT_SEEN_LIMIT)))
      return fresh
    },
  })
}

function updateTrigger(config: {
  name: string
  displayName: string
  description: string
  props: PropertyMap
  sampleData: JsonRecord
  itemKeys?: string[]
  request: (auth: unknown, props: JsonRecord) => Promise<unknown>
}) {
  return createTrigger({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    type: TriggerStrategy.POLLING,
    props: config.props,
    sampleData: config.sampleData,
    async onEnable(context) {
      const props = context.propsValue as JsonRecord
      const payload = await config.request(context.auth, props)
      const map: Record<string, string> = {}
      for (const item of extractItems(payload, config.itemKeys)) map[itemId(item)] = itemSignature(item)
      await context.store.put(scopedStoreKey(config.name, props), JSON.stringify(map))
    },
    async onDisable(context) {
      await context.store.delete(scopedStoreKey(config.name, context.propsValue as JsonRecord))
    },
    async run(context) {
      const props = context.propsValue as JsonRecord
      const key = scopedStoreKey(config.name, props)
      const previous = readStringMap(await context.store.get(key))
      const payload = await config.request(context.auth, props)
      const next: Record<string, string> = {}
      const changed: JsonRecord[] = []
      for (const item of extractItems(payload, config.itemKeys)) {
        const id = itemId(item)
        const signature = itemSignature(item)
        next[id] = signature
        if (previous[id] !== undefined && previous[id] !== signature) changed.push(item)
      }
      await context.store.put(key, JSON.stringify(next))
      return changed
    },
  })
}

const accountIdProp = Property.ShortText({ displayName: 'Account ID', required: true })
const alertIdProp = Property.ShortText({ displayName: 'Alert ID', required: true })
const mentionIdProp = Property.ShortText({ displayName: 'Mention ID', required: true })
const taskIdProp = Property.ShortText({ displayName: 'Task ID', required: true })
const tagIdProp = Property.ShortText({ displayName: 'Tag ID', required: true })
const shareIdProp = Property.ShortText({ displayName: 'Share ID', required: true })
const additionalQueryProp = Property.Json({ displayName: 'Additional Query Params', required: false })
const additionalFieldsProp = Property.Json({ displayName: 'Additional Fields JSON', required: false })

const queryTypeProp = Property.StaticDropdown({
  displayName: 'Query Type',
  required: false,
  defaultValue: 'basic',
  options: { options: ['basic', 'advanced'].map(value => ({ label: value, value })) },
})

const alertProps = (forCreate: boolean): PropertyMap => ({
  name: Property.ShortText({ displayName: 'Name', required: forCreate }),
  queryType: queryTypeProp,
  includedKeywords: Property.ShortText({ displayName: 'Included Keywords', description: 'Comma-separated or JSON array. Required for basic queries.', required: forCreate }),
  requiredKeywords: Property.ShortText({ displayName: 'Required Keywords', required: false }),
  excludedKeywords: Property.ShortText({ displayName: 'Excluded Keywords', required: false }),
  advancedQueryString: Property.LongText({ displayName: 'Advanced Query String', description: 'Mention advanced query string. Used when Query Type is advanced.', required: false }),
  query: Property.Json({ displayName: 'Query JSON', description: 'Full Mention query object. Overrides the basic/advanced helper fields.', required: false }),
  languages: Property.ShortText({ displayName: 'Languages', description: 'Comma-separated language codes, for example en,fr.', required: forCreate }),
  countries: Property.ShortText({ displayName: 'Countries', description: 'Comma-separated country codes. Use JSON [] when updating to clear.', required: false }),
  sources: Property.ShortText({ displayName: 'Sources', description: 'Comma-separated sources such as web,twitter,news,blogs,forums,videos,images.', required: false }),
  blockedSites: Property.LongText({ displayName: 'Blocked Sites', description: 'Comma-separated URLs/domains.', required: false }),
  monitoredWebsiteDomain: Property.ShortText({ displayName: 'Monitored Website Domain', required: false }),
  monitoredWebsiteBlockSelf: Property.Checkbox({ displayName: 'Block Self Mentions', required: false, defaultValue: true }),
  noiseDetection: Property.Checkbox({ displayName: 'Noise Detection', required: false }),
  sentimentAnalysis: Property.Checkbox({ displayName: 'Sentiment Analysis', required: false }),
  reviewsPages: Property.LongText({ displayName: 'Review Pages', description: 'Comma-separated review page URLs.', required: false }),
  shares: Property.Json({ displayName: 'Shares JSON', required: false }),
  description: Property.LongText({ displayName: 'Description', required: false }),
  color: Property.ShortText({ displayName: 'Color', description: 'Hex color such as #05e363.', required: false }),
  connectionType: Property.ShortText({ displayName: 'Connection Type', required: false }),
  connectionId: Property.ShortText({ displayName: 'Connection ID', required: false }),
  additionalFields: additionalFieldsProp,
})

const mentionListProps = (): PropertyMap => ({
  accountId: accountIdProp,
  alertId: alertIdProp,
  sinceId: Property.ShortText({ displayName: 'Since ID', description: 'Return mentions found after this Mention ID.', required: false }),
  beforeDate: Property.ShortText({ displayName: 'Before Date', required: false }),
  notBeforeDate: Property.ShortText({ displayName: 'Not Before Date', required: false }),
  limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
  source: Property.StaticDropdown({ displayName: 'Source', required: false, options: { options: sourceOptions.map(value => ({ label: value, value })) } }),
  unread: Property.Checkbox({ displayName: 'Unread Only', required: false }),
  favorite: Property.Checkbox({ displayName: 'Favorite Only', required: false }),
  folder: Property.StaticDropdown({ displayName: 'Folder', required: false, options: { options: folderOptions.map(value => ({ label: value, value })) } }),
  tones: Property.ShortText({ displayName: 'Tones', description: 'Comma-separated tones: -1,0,1.', required: false }),
  countries: Property.ShortText({ displayName: 'Countries', required: false }),
  includeChildren: Property.Checkbox({ displayName: 'Include Children', required: false }),
  sort: Property.StaticDropdown({ displayName: 'Sort', required: false, options: { options: mentionSortOptions.map(value => ({ label: value, value })) } }),
  languages: Property.ShortText({ displayName: 'Languages', required: false }),
  timezone: Property.ShortText({ displayName: 'Timezone', required: false }),
  queryText: Property.LongText({ displayName: 'Q Search Query', description: 'Mention q parameter for plans with search access.', required: false }),
  cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
  additionalQuery: additionalQueryProp,
})

const taskPath = (props: JsonRecord) =>
  `/accounts/${encodeSegment(props.accountId, 'Account ID')}/alerts/${encodeSegment(props.alertId, 'Alert ID')}/mentions/${encodeSegment(props.mentionId, 'Mention ID')}/tasks`

function apiAction(config: {
  name: string
  displayName: string
  description: string
  method?: HttpMethod
  path: string | ((props: JsonRecord) => string)
  props?: PropertyMap
  query?: (props: JsonRecord) => JsonRecord
  body?: (props: JsonRecord) => JsonRecord
  base?: ApiBase
}) {
  return createAction({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    props: config.props ?? {},
    async run(context) {
      const props = context.propsValue as JsonRecord
      const path = typeof config.path === 'function' ? config.path(props) : config.path
      return mentionRequest(context.auth, path, {
        method: config.method ?? 'GET',
        query: config.query?.(props),
        body: config.body?.(props),
        base: config.base,
      })
    },
  })
}

const getAppData = apiAction({
  name: 'get_app_data',
  displayName: 'Get App Data',
  description: 'Fetch Mention app metadata such as available alert countries, languages, and sources.',
  path: '/app/data',
  props: {},
  query: props => cleanObject({ ...jsonObject(props.additionalQuery, 'Additional Query Params') }),
})

const getCurrentAccount = apiAction({ name: 'get_current_account', displayName: 'Get Current Account', description: 'Fetch the account tied to the configured Mention token.', path: '/accounts/me' })
const getAccount = apiAction({ name: 'get_account', displayName: 'Get Account', description: 'Fetch a Mention account by ID.', path: props => `/accounts/${encodeSegment(props.accountId, 'Account ID')}`, props: { accountId: accountIdProp } })
const createAccount = apiAction({ name: 'create_account', displayName: 'Create Account', description: 'Create a Mention account/team member using the documented accounts endpoint.', method: 'POST', path: '/accounts', props: { name: Property.ShortText({ displayName: 'Name', required: true }), email: Property.ShortText({ displayName: 'Email', required: true }), password: Property.ShortText({ displayName: 'Password', required: true }), languageCode: Property.ShortText({ displayName: 'Language Code', required: false }), timezone: Property.ShortText({ displayName: 'Timezone', required: false }), additionalFields: additionalFieldsProp }, body: accountBody })
const updateAccount = apiAction({ name: 'update_account', displayName: 'Update Account', description: 'Update a Mention account profile or notification defaults.', method: 'PUT', path: props => `/accounts/${encodeSegment(props.accountId, 'Account ID')}`, props: { accountId: accountIdProp, name: Property.ShortText({ displayName: 'Name', required: false }), email: Property.ShortText({ displayName: 'Email', required: false }), languageCode: Property.ShortText({ displayName: 'Language Code', required: false }), timezone: Property.ShortText({ displayName: 'Timezone', required: false }), groupedEmailNotification: Property.Checkbox({ displayName: 'Grouped Email Notification', required: false }), defaultEmailNotificationFrequency: Property.StaticDropdown({ displayName: 'Default Email Notification Frequency', required: false, options: { options: notificationFrequencyOptions.map(value => ({ label: value, value })) } }), defaultDesktopNotificationFrequency: Property.StaticDropdown({ displayName: 'Default Desktop Notification Frequency', required: false, options: { options: notificationFrequencyOptions.map(value => ({ label: value, value })) } }), defaultPushNotificationFrequency: Property.StaticDropdown({ displayName: 'Default Push Notification Frequency', required: false, options: { options: notificationFrequencyOptions.map(value => ({ label: value, value })) } }), defaultTrendingEmailNotificationFrequency: Property.StaticDropdown({ displayName: 'Default Trending Email Notification Frequency', required: false, options: { options: notificationFrequencyOptions.map(value => ({ label: value, value })) } }), additionalFields: additionalFieldsProp }, body: accountBody })
const deleteAccount = apiAction({ name: 'delete_account', displayName: 'Delete Account', description: 'Delete a Mention account by ID.', method: 'DELETE', path: props => `/accounts/${encodeSegment(props.accountId, 'Account ID')}`, props: { accountId: accountIdProp } })

const listAlerts = apiAction({ name: 'list_alerts', displayName: 'List Alerts', description: 'Fetch all alerts for a Mention account with pagination.', path: props => `/accounts/${encodeSegment(props.accountId, 'Account ID')}/alerts`, props: { accountId: accountIdProp, limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }), cursor: Property.ShortText({ displayName: 'Cursor', required: false }), additionalQuery: additionalQueryProp }, query: alertQuery })
const getAlert = apiAction({ name: 'get_alert', displayName: 'Get Alert', description: 'Fetch one Mention alert.', path: props => `/accounts/${encodeSegment(props.accountId, 'Account ID')}/alerts/${encodeSegment(props.alertId, 'Alert ID')}`, props: { accountId: accountIdProp, alertId: alertIdProp } })
const createAlert = apiAction({ name: 'create_alert', displayName: 'Create Alert', description: 'Create a Mention monitoring alert using basic or advanced query fields.', method: 'POST', path: props => `/accounts/${encodeSegment(props.accountId, 'Account ID')}/alerts`, props: { accountId: accountIdProp, ...alertProps(true) }, body: alertBody })
const updateAlert = apiAction({ name: 'update_alert', displayName: 'Update Alert', description: 'Update a Mention alert. JSON [] values can clear supported array fields.', method: 'PUT', path: props => `/accounts/${encodeSegment(props.accountId, 'Account ID')}/alerts/${encodeSegment(props.alertId, 'Alert ID')}`, props: { accountId: accountIdProp, alertId: alertIdProp, ...alertProps(false) }, body: alertBody })
const deleteAlert = createAction({
  name: 'delete_alert',
  displayName: 'Delete Alert',
  description: 'Delete a Mention alert by deleting every share on it. Mention deletes the alert after the final share is removed.',
  props: {
    accountId: accountIdProp,
    alertId: alertIdProp,
    confirmDeleteAllShares: Property.Checkbox({
      displayName: 'Confirm Delete All Shares',
      description: 'Required. Mention alert deletion is performed by deleting every share on the alert.',
      required: true,
      defaultValue: false,
    }),
    dryRun: Property.Checkbox({ displayName: 'Dry Run', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    if (props.confirmDeleteAllShares !== true) throw new Error('Confirm Delete All Shares must be enabled to delete a Mention alert.')
    const accountId = encodeSegment(props.accountId, 'Account ID')
    const alertId = encodeSegment(props.alertId, 'Alert ID')
    const sharesPayload = await mentionRequest(context.auth, `/accounts/${accountId}/alerts/${alertId}/shares`)
    const shares = extractItems(sharesPayload, ['shares'])
    if (props.dryRun === true) return { dryRun: true, sharesToDelete: shares }
    const deletedShares: JsonRecord[] = []
    for (const share of shares) {
      const shareId = itemId(share)
      const result = await mentionRequest(context.auth, `/accounts/${accountId}/alerts/${alertId}/shares/${encodeSegment(shareId, 'Share ID')}`, { method: 'DELETE' })
      deletedShares.push({ shareId, result })
    }
    return { deletedShares, shareCount: deletedShares.length }
  },
})
const pauseAlert = apiAction({ name: 'pause_alert', displayName: 'Pause Alert', description: 'Pause Mention collection for an alert.', method: 'POST', path: props => `/accounts/${encodeSegment(props.accountId, 'Account ID')}/alerts/${encodeSegment(props.alertId, 'Alert ID')}/pause`, props: { accountId: accountIdProp, alertId: alertIdProp } })
const unpauseAlert = apiAction({ name: 'unpause_alert', displayName: 'Unpause Alert', description: 'Resume Mention collection for a paused alert.', method: 'POST', path: props => `/accounts/${encodeSegment(props.accountId, 'Account ID')}/alerts/${encodeSegment(props.alertId, 'Alert ID')}/unpause`, props: { accountId: accountIdProp, alertId: alertIdProp } })
const getAlertPreferences = apiAction({ name: 'get_alert_preferences', displayName: 'Get Alert Preferences', description: 'Fetch notification preferences for an alert.', path: props => `/accounts/${encodeSegment(props.accountId, 'Account ID')}/alerts/${encodeSegment(props.alertId, 'Alert ID')}/preferences`, props: { accountId: accountIdProp, alertId: alertIdProp } })
const updateAlertPreferences = apiAction({ name: 'update_alert_preferences', displayName: 'Update Alert Preferences', description: 'Update notification preferences for an alert.', method: 'PUT', path: props => `/accounts/${encodeSegment(props.accountId, 'Account ID')}/alerts/${encodeSegment(props.alertId, 'Alert ID')}/preferences`, props: { accountId: accountIdProp, alertId: alertIdProp, emailNotificationFrequency: Property.StaticDropdown({ displayName: 'Email Notification Frequency', required: false, options: { options: notificationFrequencyOptions.map(value => ({ label: value, value })) } }), desktopNotificationFrequency: Property.StaticDropdown({ displayName: 'Desktop Notification Frequency', required: false, options: { options: notificationFrequencyOptions.map(value => ({ label: value, value })) } }), pushNotificationFrequency: Property.StaticDropdown({ displayName: 'Push Notification Frequency', required: false, options: { options: notificationFrequencyOptions.map(value => ({ label: value, value })) } }), groupedEmailNotification: Property.Checkbox({ displayName: 'Grouped Email Notification', required: false }), trendingEmailNotificationFrequency: Property.StaticDropdown({ displayName: 'Trending Email Notification Frequency', required: false, options: { options: notificationFrequencyOptions.map(value => ({ label: value, value })) } }), additionalFields: additionalFieldsProp }, body: preferencesBody })

const listMentions = apiAction({ name: 'list_mentions', displayName: 'List Mentions', description: 'Fetch Mention alert mentions with pagination, folders, sentiment, source, language, and q filters.', path: props => `/accounts/${encodeSegment(props.accountId, 'Account ID')}/alerts/${encodeSegment(props.alertId, 'Alert ID')}/mentions`, props: mentionListProps(), query: mentionQuery })
const streamMentions = apiAction({ name: 'stream_mentions', displayName: 'Stream Mentions Snapshot', description: 'Call the Mention stream endpoint for one or more alerts. Useful for cursor-style polling with since_id per alert.', path: props => `/accounts/${encodeSegment(props.accountId, 'Account ID')}/mentions`, base: 'stream', props: { accountId: accountIdProp, alertIds: Property.ShortText({ displayName: 'Alert IDs', description: 'Comma-separated or JSON array.', required: true }), sinceIds: Property.Json({ displayName: 'Since IDs JSON', description: 'Map of alert_id to last seen mention id.', required: false }), additionalQuery: additionalQueryProp }, query: streamQuery })
const getMention = apiAction({ name: 'get_mention', displayName: 'Get Mention', description: 'Fetch one Mention mention by ID.', path: props => `/accounts/${encodeSegment(props.accountId, 'Account ID')}/alerts/${encodeSegment(props.alertId, 'Alert ID')}/mentions/${encodeSegment(props.mentionId, 'Mention ID')}`, props: { accountId: accountIdProp, alertId: alertIdProp, mentionId: mentionIdProp } })
const getMentionChildren = apiAction({ name: 'get_mention_children', displayName: 'Get Mention Children', description: 'Fetch child mentions for a Mention mention.', path: props => `/accounts/${encodeSegment(props.accountId, 'Account ID')}/alerts/${encodeSegment(props.alertId, 'Alert ID')}/mentions/${encodeSegment(props.mentionId, 'Mention ID')}/children`, props: { accountId: accountIdProp, alertId: alertIdProp, mentionId: mentionIdProp, beforeDate: Property.ShortText({ displayName: 'Before Date', required: false }), notBeforeDate: Property.ShortText({ displayName: 'Not Before Date', required: false }), limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }), cursor: Property.ShortText({ displayName: 'Cursor', required: false }), additionalQuery: additionalQueryProp }, query: mentionQuery })
const updateMention = apiAction({ name: 'update_mention', displayName: 'Update Mention', description: 'Curate a Mention mention: read/favorite/trash/folder/tone/tags.', method: 'PUT', path: props => `/accounts/${encodeSegment(props.accountId, 'Account ID')}/alerts/${encodeSegment(props.alertId, 'Alert ID')}/mentions/${encodeSegment(props.mentionId, 'Mention ID')}`, props: { accountId: accountIdProp, alertId: alertIdProp, mentionId: mentionIdProp, favorite: Property.Checkbox({ displayName: 'Favorite', required: false }), trashed: Property.Checkbox({ displayName: 'Trashed', required: false }), read: Property.Checkbox({ displayName: 'Read', required: false }), tagIds: Property.ShortText({ displayName: 'Tag IDs', description: 'Comma-separated tag IDs. Ignored when Tags JSON is provided.', required: false }), tags: Property.Json({ displayName: 'Tags JSON', description: 'Array of tag objects such as [{ "id": 123 }].', required: false }), folder: Property.StaticDropdown({ displayName: 'Folder', required: false, options: { options: folderOptions.map(value => ({ label: value, value })) } }), tone: Property.StaticDropdown({ displayName: 'Tone', required: false, options: { options: toneOptions } }), additionalFields: additionalFieldsProp }, body: mentionBody })
const markAllMentionsRead = apiAction({ name: 'mark_all_mentions_read', displayName: 'Mark All Mentions Read', description: 'Mark every mention in an alert as read.', method: 'POST', path: props => `/accounts/${encodeSegment(props.accountId, 'Account ID')}/alerts/${encodeSegment(props.alertId, 'Alert ID')}/mentions/markallread`, props: { accountId: accountIdProp, alertId: alertIdProp } })
const listAuthors = apiAction({ name: 'list_authors', displayName: 'List Authors', description: 'Fetch authors/influencers for an alert with kind/date/sort filters.', path: props => `/accounts/${encodeSegment(props.accountId, 'Account ID')}/alerts/${encodeSegment(props.alertId, 'Alert ID')}/authors`, props: { accountId: accountIdProp, alertId: alertIdProp, kind: Property.StaticDropdown({ displayName: 'Kind', required: false, options: { options: sourceOptions.map(value => ({ label: value, value })) } }), from: Property.ShortText({ displayName: 'From', required: false }), to: Property.ShortText({ displayName: 'To', required: false }), sort: Property.ShortText({ displayName: 'Sort', required: false, defaultValue: 'score' }), order: Property.StaticDropdown({ displayName: 'Order', required: false, defaultValue: 'desc', options: { options: orderOptions.map(value => ({ label: value, value })) } }), limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }), additionalQuery: additionalQueryProp }, query: authorsQuery })
const getStats = apiAction({ name: 'get_stats', displayName: 'Get Statistics', description: 'Fetch Mention account statistics for alerts, sentiment, reach, countries, languages, sources, tags, and influencers.', path: props => `/accounts/${encodeSegment(props.accountId, 'Account ID')}/stats`, props: { accountId: accountIdProp, alertIds: Property.ShortText({ displayName: 'Alert IDs', description: 'Comma-separated or JSON array.', required: true }), from: Property.ShortText({ displayName: 'From', required: false }), to: Property.ShortText({ displayName: 'To', required: false }), timezone: Property.ShortText({ displayName: 'Timezone', required: false }), interval: Property.StaticDropdown({ displayName: 'Interval', required: false, options: { options: intervalOptions.map(value => ({ label: value, value })) } }), favorite: Property.Checkbox({ displayName: 'Favorite Only', required: false }), important: Property.Checkbox({ displayName: 'Important Only', required: false }), tones: Property.ShortText({ displayName: 'Tones', required: false }), languages: Property.ShortText({ displayName: 'Languages', required: false }), sources: Property.ShortText({ displayName: 'Sources', required: false }), countries: Property.ShortText({ displayName: 'Countries', required: false }), tags: Property.ShortText({ displayName: 'Tags', required: false }), weekDayStats: Property.Checkbox({ displayName: 'Week Day Stats', required: false }), weekDayByHourStats: Property.Checkbox({ displayName: 'Week Day By Hour Stats', required: false }), countryStats: Property.ShortText({ displayName: 'Country Stats', description: 'true, false, or an integer top-country count.', required: false }), influencers: Property.Checkbox({ displayName: 'Influencers', required: false }), reachPerIntervalStats: Property.Checkbox({ displayName: 'Reach Per Interval Stats', required: false }), authorInfluenceScore: Property.ShortText({ displayName: 'Author Influence Score', description: 'Min:max filter such as 20:60.', required: false }), additionalQuery: additionalQueryProp }, query: statsQuery })

const listTags = apiAction({ name: 'list_tags', displayName: 'List Tags', description: 'Fetch tags for a Mention alert.', path: props => `/accounts/${encodeSegment(props.accountId, 'Account ID')}/alerts/${encodeSegment(props.alertId, 'Alert ID')}/tags`, props: { accountId: accountIdProp, alertId: alertIdProp } })
const createTag = apiAction({ name: 'create_tag', displayName: 'Create Tag', description: 'Create a Mention tag for an alert.', method: 'POST', path: props => `/accounts/${encodeSegment(props.accountId, 'Account ID')}/alerts/${encodeSegment(props.alertId, 'Alert ID')}/tags`, props: { accountId: accountIdProp, alertId: alertIdProp, name: Property.ShortText({ displayName: 'Name', required: true }), color: Property.ShortText({ displayName: 'Color', required: false }), additionalFields: additionalFieldsProp }, body: tagBody })
const updateTag = apiAction({ name: 'update_tag', displayName: 'Update Tag', description: 'Update a Mention alert tag.', method: 'PUT', path: props => `/accounts/${encodeSegment(props.accountId, 'Account ID')}/alerts/${encodeSegment(props.alertId, 'Alert ID')}/tags/${encodeSegment(props.tagId, 'Tag ID')}`, props: { accountId: accountIdProp, alertId: alertIdProp, tagId: tagIdProp, name: Property.ShortText({ displayName: 'Name', required: false }), color: Property.ShortText({ displayName: 'Color', required: false }), additionalFields: additionalFieldsProp }, body: tagBody })
const deleteTag = apiAction({ name: 'delete_tag', displayName: 'Delete Tag', description: 'Delete a Mention tag. The official docs publish the delete path with singular /tag/{tag_id}.', method: 'DELETE', path: props => `/accounts/${encodeSegment(props.accountId, 'Account ID')}/alerts/${encodeSegment(props.alertId, 'Alert ID')}/tag/${encodeSegment(props.tagId, 'Tag ID')}`, props: { accountId: accountIdProp, alertId: alertIdProp, tagId: tagIdProp } })

const listShares = apiAction({ name: 'list_shares', displayName: 'List Shares', description: 'Fetch accounts an alert is shared with.', path: props => `/accounts/${encodeSegment(props.accountId, 'Account ID')}/alerts/${encodeSegment(props.alertId, 'Alert ID')}/shares`, props: { accountId: accountIdProp, alertId: alertIdProp } })
const getShare = apiAction({ name: 'get_share', displayName: 'Get Share', description: 'Fetch one Mention alert share.', path: props => `/accounts/${encodeSegment(props.accountId, 'Account ID')}/alerts/${encodeSegment(props.alertId, 'Alert ID')}/shares/${encodeSegment(props.shareId, 'Share ID')}`, props: { accountId: accountIdProp, alertId: alertIdProp, shareId: shareIdProp } })
const createShare = apiAction({ name: 'create_share', displayName: 'Create Share', description: 'Share a Mention alert with another account.', method: 'POST', path: props => `/accounts/${encodeSegment(props.accountId, 'Account ID')}/alerts/${encodeSegment(props.alertId, 'Alert ID')}/shares`, props: { accountId: accountIdProp, alertId: alertIdProp, sharedAccountId: Property.ShortText({ displayName: 'Shared Account ID', required: true }), role: Property.ShortText({ displayName: 'Role', required: false }), weight: Property.Number({ displayName: 'Weight', required: false }), additionalFields: additionalFieldsProp }, body: shareBody })
const updateShare = apiAction({ name: 'update_share', displayName: 'Update Share', description: 'Update a Mention alert share, including blocking/unblocking.', method: 'PUT', path: props => `/accounts/${encodeSegment(props.accountId, 'Account ID')}/alerts/${encodeSegment(props.alertId, 'Alert ID')}/shares/${encodeSegment(props.shareId, 'Share ID')}`, props: { accountId: accountIdProp, alertId: alertIdProp, shareId: shareIdProp, blocked: Property.Checkbox({ displayName: 'Blocked', required: false }), role: Property.ShortText({ displayName: 'Role', required: false }), weight: Property.Number({ displayName: 'Weight', required: false }), additionalFields: additionalFieldsProp }, body: shareBody })
const deleteShare = apiAction({ name: 'delete_share', displayName: 'Delete Share', description: 'Remove a Mention alert share.', method: 'DELETE', path: props => `/accounts/${encodeSegment(props.accountId, 'Account ID')}/alerts/${encodeSegment(props.alertId, 'Alert ID')}/shares/${encodeSegment(props.shareId, 'Share ID')}`, props: { accountId: accountIdProp, alertId: alertIdProp, shareId: shareIdProp } })

const listAlertTasks = apiAction({ name: 'list_alert_tasks', displayName: 'List Alert Tasks', description: 'Fetch tasks for an alert.', path: props => `/accounts/${encodeSegment(props.accountId, 'Account ID')}/alerts/${encodeSegment(props.alertId, 'Alert ID')}/tasks`, props: { accountId: accountIdProp, alertId: alertIdProp, limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }), beforeId: Property.ShortText({ displayName: 'Before ID', required: false }), sinceId: Property.ShortText({ displayName: 'Since ID', required: false }), additionalQuery: additionalQueryProp }, query: props => cleanObject({ limit: optionalNumber(props.limit, 1, 1000), before_id: props.beforeId, since_id: props.sinceId, ...jsonObject(props.additionalQuery, 'Additional Query Params') }) })
const listMentionTasks = apiAction({ name: 'list_mention_tasks', displayName: 'List Mention Tasks', description: 'Fetch all tasks attached to a mention.', path: taskPath, props: { accountId: accountIdProp, alertId: alertIdProp, mentionId: mentionIdProp, limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }), additionalQuery: additionalQueryProp }, query: props => cleanObject({ limit: optionalNumber(props.limit, 1, 1000), ...jsonObject(props.additionalQuery, 'Additional Query Params') }) })
const createTask = apiAction({ name: 'create_task', displayName: 'Create Task', description: 'Create a Mention task on a mention and assign it to a teammate account.', method: 'POST', path: taskPath, props: { accountId: accountIdProp, alertId: alertIdProp, mentionId: mentionIdProp, type: Property.StaticDropdown({ displayName: 'Type', required: true, defaultValue: 'read', options: { options: taskTypeOptions.map(value => ({ label: value, value })) } }), assignedToAccountId: Property.ShortText({ displayName: 'Assigned To Account ID', required: true }), dueAt: Property.ShortText({ displayName: 'Due At', required: false }), note: Property.LongText({ displayName: 'Note', required: false }), additionalFields: additionalFieldsProp }, body: taskBody })
const getTask = apiAction({ name: 'get_task', displayName: 'Get Task', description: 'Fetch one Mention task attached to a mention.', path: props => `${taskPath(props)}/${encodeSegment(props.taskId, 'Task ID')}`, props: { accountId: accountIdProp, alertId: alertIdProp, mentionId: mentionIdProp, taskId: taskIdProp } })
const updateTask = apiAction({ name: 'update_task', displayName: 'Update Task', description: 'Update a Mention task, including marking it done.', method: 'PUT', path: props => `${taskPath(props)}/${encodeSegment(props.taskId, 'Task ID')}`, props: { accountId: accountIdProp, alertId: alertIdProp, mentionId: mentionIdProp, taskId: taskIdProp, done: Property.Checkbox({ displayName: 'Done', required: false }), type: Property.StaticDropdown({ displayName: 'Type', required: false, options: { options: taskTypeOptions.map(value => ({ label: value, value })) } }), assignedToAccountId: Property.ShortText({ displayName: 'Assigned To Account ID', required: false }), dueAt: Property.ShortText({ displayName: 'Due At', required: false }), note: Property.LongText({ displayName: 'Note', required: false }), additionalFields: additionalFieldsProp }, body: taskBody })
const deleteTask = apiAction({ name: 'delete_task', displayName: 'Delete Task', description: 'Delete a Mention task from a mention.', method: 'DELETE', path: props => `${taskPath(props)}/${encodeSegment(props.taskId, 'Task ID')}`, props: { accountId: accountIdProp, alertId: alertIdProp, mentionId: mentionIdProp, taskId: taskIdProp } })

const customApiCall = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a bounded Mention API call under /app or /accounts using the configured bearer token.',
  props: {
    base: Property.StaticDropdown({ displayName: 'Base API', required: true, defaultValue: 'api', options: { options: [{ label: 'REST API', value: 'api' }, { label: 'Stream API', value: 'stream' }] } }),
    method: Property.StaticDropdown({ displayName: 'Method', required: true, defaultValue: 'GET', options: { options: ['GET', 'POST', 'PUT', 'DELETE'].map(value => ({ label: value, value })) } }),
    path: Property.ShortText({ displayName: 'Path', description: 'Relative path such as /accounts/me or /accounts/{id}/alerts.', required: true }),
    query: Property.Json({ displayName: 'Query JSON', required: false }),
    body: Property.Json({ displayName: 'Body JSON', required: false }),
    acceptVersion: Property.ShortText({ displayName: 'Accept-Version', required: false, defaultValue: ACCEPT_VERSION }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const path = normalizePath(requiredString(props.path, 'Path'), props.base === 'stream' ? 'stream' : 'api')
    if (!customPrefixes.some(prefix => path === prefix || path.startsWith(`${prefix}/`))) {
      throw new Error(`Mention custom path must start with one of: ${customPrefixes.join(', ')}.`)
    }
    const method = String(props.method || 'GET').toUpperCase() as HttpMethod
    return mentionRequest(context.auth, path, {
      method,
      base: props.base === 'stream' ? 'stream' : 'api',
      query: jsonObject(props.query, 'Query JSON'),
      body: method === 'GET' ? undefined : parseJson(props.body, 'Body JSON'),
      acceptVersion: hasValue(props.acceptVersion) ? String(props.acceptVersion) : ACCEPT_VERSION,
    })
  },
})

const newMention = pollingTrigger({
  name: 'new_mention',
  displayName: 'New Mention',
  description: 'Triggers when a new Mention alert mention appears after the initial baseline.',
  props: mentionListProps(),
  sampleData: { id: '527849933', alert_id: 112233, title: "NASA image shows 'starburst spider' pattern on Mars", tone: 0, folder: 'inbox', read: false, source_type: 'news' },
  itemKeys: ['mentions'],
  request: (auth, props) => mentionRequest(auth, `/accounts/${encodeSegment(props.accountId, 'Account ID')}/alerts/${encodeSegment(props.alertId, 'Alert ID')}/mentions`, { query: mentionQuery(props) }),
})

const newStreamMention = pollingTrigger({
  name: 'new_stream_mention',
  displayName: 'New Stream Mention',
  description: 'Triggers from the Mention stream endpoint when a new mention appears for one or more alerts.',
  props: { accountId: accountIdProp, alertIds: Property.ShortText({ displayName: 'Alert IDs', required: true }), sinceIds: Property.Json({ displayName: 'Since IDs JSON', required: false }), additionalQuery: additionalQueryProp },
  sampleData: { id: '527849933', alert_id: 112233, title: 'Streamed mention', source_type: 'twitter' },
  itemKeys: ['mentions'],
  request: (auth, props) => mentionRequest(auth, `/accounts/${encodeSegment(props.accountId, 'Account ID')}/mentions`, { base: 'stream', query: streamQuery(props) }),
})

const newNegativeMention = pollingTrigger({
  name: 'new_negative_mention',
  displayName: 'New Negative Mention',
  description: 'Triggers when a new negative-tone mention appears.',
  props: mentionListProps(),
  sampleData: { id: '527849934', alert_id: 112233, title: 'Negative mention', tone: -1 },
  itemKeys: ['mentions'],
  request: (auth, props) => mentionRequest(auth, `/accounts/${encodeSegment(props.accountId, 'Account ID')}/alerts/${encodeSegment(props.alertId, 'Alert ID')}/mentions`, { query: cleanObject({ ...mentionQuery(props), tone: ['-1'] }) }),
  filter: item => String(item.tone ?? '') === '-1',
})

const newPositiveMention = pollingTrigger({
  name: 'new_positive_mention',
  displayName: 'New Positive Mention',
  description: 'Triggers when a new positive-tone mention appears.',
  props: mentionListProps(),
  sampleData: { id: '527849935', alert_id: 112233, title: 'Positive mention', tone: 1 },
  itemKeys: ['mentions'],
  request: (auth, props) => mentionRequest(auth, `/accounts/${encodeSegment(props.accountId, 'Account ID')}/alerts/${encodeSegment(props.alertId, 'Alert ID')}/mentions`, { query: cleanObject({ ...mentionQuery(props), tone: ['1'] }) }),
  filter: item => String(item.tone ?? '') === '1',
})

const newUnreadMention = pollingTrigger({
  name: 'new_unread_mention',
  displayName: 'New Unread Mention',
  description: 'Triggers when a new unread Mention mention appears.',
  props: mentionListProps(),
  sampleData: { id: '527849936', alert_id: 112233, title: 'Unread mention', read: false },
  itemKeys: ['mentions'],
  request: (auth, props) => mentionRequest(auth, `/accounts/${encodeSegment(props.accountId, 'Account ID')}/alerts/${encodeSegment(props.alertId, 'Alert ID')}/mentions`, { query: cleanObject({ ...mentionQuery(props), unread: true }) }),
  filter: item => item.read === false,
})

const newFavoriteMention = pollingTrigger({
  name: 'new_favorite_mention',
  displayName: 'New Favorite Mention',
  description: 'Triggers when a new favorite Mention mention appears.',
  props: mentionListProps(),
  sampleData: { id: '527849937', alert_id: 112233, title: 'Favorite mention', favorite: true },
  itemKeys: ['mentions'],
  request: (auth, props) => mentionRequest(auth, `/accounts/${encodeSegment(props.accountId, 'Account ID')}/alerts/${encodeSegment(props.alertId, 'Alert ID')}/mentions`, { query: cleanObject({ ...mentionQuery(props), favorite: true }) }),
  filter: item => item.favorite === true,
})

const newFolderMention = pollingTrigger({
  name: 'new_folder_mention',
  displayName: 'New Folder Mention',
  description: 'Triggers when a new mention appears in the selected Mention folder.',
  props: { ...mentionListProps(), folder: Property.StaticDropdown({ displayName: 'Folder', required: true, defaultValue: 'archive', options: { options: folderOptions.map(value => ({ label: value, value })) } }) },
  sampleData: { id: '527849938', alert_id: 112233, title: 'Archived mention', folder: 'archive' },
  itemKeys: ['mentions'],
  request: (auth, props) => mentionRequest(auth, `/accounts/${encodeSegment(props.accountId, 'Account ID')}/alerts/${encodeSegment(props.alertId, 'Alert ID')}/mentions`, { query: mentionQuery(props) }),
  filter: (item, props) => String(item.folder ?? '') === String(props.folder ?? ''),
})

const mentionUpdated = updateTrigger({
  name: 'mention_updated',
  displayName: 'Mention Updated',
  description: 'Triggers when a previously seen mention changes read, favorite, folder, tone, tags, or updated_at fields.',
  props: mentionListProps(),
  sampleData: { id: '527849933', alert_id: 112233, title: 'Updated mention', read: true, favorite: true },
  itemKeys: ['mentions'],
  request: (auth, props) => mentionRequest(auth, `/accounts/${encodeSegment(props.accountId, 'Account ID')}/alerts/${encodeSegment(props.alertId, 'Alert ID')}/mentions`, { query: mentionQuery(props) }),
})

const newTask = pollingTrigger({
  name: 'new_task',
  displayName: 'New Task',
  description: 'Triggers when a new task appears for an alert after the initial baseline.',
  props: { accountId: accountIdProp, alertId: alertIdProp, limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }) },
  sampleData: { id: '140676', type: 'read', done: false },
  itemKeys: ['tasks'],
  request: (auth, props) => mentionRequest(auth, `/accounts/${encodeSegment(props.accountId, 'Account ID')}/alerts/${encodeSegment(props.alertId, 'Alert ID')}/tasks`, { query: cleanObject({ limit: optionalNumber(props.limit, 1, 1000) }) }),
})

const taskUpdated = updateTrigger({
  name: 'task_updated',
  displayName: 'Task Updated',
  description: 'Triggers when a previously seen alert task changes status or updated_at fields.',
  props: { accountId: accountIdProp, alertId: alertIdProp, limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }) },
  sampleData: { id: '140676', type: 'read', done: true },
  itemKeys: ['tasks'],
  request: (auth, props) => mentionRequest(auth, `/accounts/${encodeSegment(props.accountId, 'Account ID')}/alerts/${encodeSegment(props.alertId, 'Alert ID')}/tasks`, { query: cleanObject({ limit: optionalNumber(props.limit, 1, 1000) }) }),
})

const newAuthor = pollingTrigger({
  name: 'new_author',
  displayName: 'New Author',
  description: 'Triggers when a new author/influencer appears for an alert query.',
  props: { accountId: accountIdProp, alertId: alertIdProp, kind: Property.StaticDropdown({ displayName: 'Kind', required: false, options: { options: sourceOptions.map(value => ({ label: value, value })) } }), from: Property.ShortText({ displayName: 'From', required: false }), to: Property.ShortText({ displayName: 'To', required: false }), sort: Property.ShortText({ displayName: 'Sort', required: false, defaultValue: 'score' }), order: Property.StaticDropdown({ displayName: 'Order', required: false, defaultValue: 'desc', options: { options: orderOptions.map(value => ({ label: value, value })) } }), limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }) },
  sampleData: { id: '123456789_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', name: 'Name', influencer_score: 43.9 },
  itemKeys: ['authors'],
  request: (auth, props) => mentionRequest(auth, `/accounts/${encodeSegment(props.accountId, 'Account ID')}/alerts/${encodeSegment(props.alertId, 'Alert ID')}/authors`, { query: authorsQuery(props) }),
})

const newTag = pollingTrigger({
  name: 'new_tag',
  displayName: 'New Tag',
  description: 'Triggers when a new tag appears for an alert.',
  props: { accountId: accountIdProp, alertId: alertIdProp },
  sampleData: { id: '123', name: 'space innovation' },
  itemKeys: ['tags'],
  request: (auth, props) => mentionRequest(auth, `/accounts/${encodeSegment(props.accountId, 'Account ID')}/alerts/${encodeSegment(props.alertId, 'Alert ID')}/tags`),
})

const statsChanged = createTrigger({
  name: 'stats_changed',
  displayName: 'Stats Changed',
  description: 'Triggers when the selected Mention statistics response changes after the initial baseline.',
  type: TriggerStrategy.POLLING,
  props: { accountId: accountIdProp, alertIds: Property.ShortText({ displayName: 'Alert IDs', required: true }), from: Property.ShortText({ displayName: 'From', required: false }), to: Property.ShortText({ displayName: 'To', required: false }), timezone: Property.ShortText({ displayName: 'Timezone', required: false }), interval: Property.StaticDropdown({ displayName: 'Interval', required: false, options: { options: intervalOptions.map(value => ({ label: value, value })) } }), additionalQuery: additionalQueryProp },
  sampleData: { stats: { '112233': { mentions_per_interval: { total: 1534 } } }, previousFingerprint: 'old', currentFingerprint: 'new' },
  async onEnable(context) {
    const props = context.propsValue as JsonRecord
    const payload = await mentionRequest(context.auth, `/accounts/${encodeSegment(props.accountId, 'Account ID')}/stats`, { query: statsQuery(props) })
    await context.store.put(scopedStoreKey('stats_changed', props), JSON.stringify(payload))
  },
  async onDisable(context) {
    await context.store.delete(scopedStoreKey('stats_changed', context.propsValue as JsonRecord))
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const key = scopedStoreKey('stats_changed', props)
    const previous = String(await context.store.get(key) ?? '')
    const payload = await mentionRequest(context.auth, `/accounts/${encodeSegment(props.accountId, 'Account ID')}/stats`, { query: statsQuery(props) })
    const current = JSON.stringify(payload)
    await context.store.put(key, current)
    if (!previous || previous === current) return []
    return [{ ...(isRecord(payload) ? payload : { payload }), previousFingerprint: previous, currentFingerprint: current }]
  },
})

export const mention = createPiece({
  displayName: 'Mention',
  description: 'Manage Mention alerts, mentions, curation, tags, shares, tasks, authors, statistics, and stream polling.',
  auth: PieceAuth.SecretText({
    displayName: 'Access Token',
    description: 'Mention bearer token from API client settings or OAuth2 authorization.',
    required: true,
  }),
  minimumSupportedRelease: '0.30.0',
  logoUrl: 'https://mention.com/favicon.ico',
  categories: [PieceCategory.MARKETING, PieceCategory.COMMUNICATION],
  authors: ['weavz'],
  actions: [
    getAppData,
    getCurrentAccount,
    getAccount,
    createAccount,
    updateAccount,
    deleteAccount,
    listAlerts,
    getAlert,
    createAlert,
    updateAlert,
    deleteAlert,
    pauseAlert,
    unpauseAlert,
    getAlertPreferences,
    updateAlertPreferences,
    listMentions,
    streamMentions,
    getMention,
    getMentionChildren,
    updateMention,
    markAllMentionsRead,
    listAuthors,
    getStats,
    listTags,
    createTag,
    updateTag,
    deleteTag,
    listShares,
    getShare,
    createShare,
    updateShare,
    deleteShare,
    listAlertTasks,
    listMentionTasks,
    createTask,
    getTask,
    updateTask,
    deleteTask,
    customApiCall,
  ],
  triggers: [
    newMention,
    newStreamMention,
    newNegativeMention,
    newPositiveMention,
    newUnreadMention,
    newFavoriteMention,
    newFolderMention,
    mentionUpdated,
    newTask,
    taskUpdated,
    newAuthor,
    newTag,
    statsChanged,
  ],
})
