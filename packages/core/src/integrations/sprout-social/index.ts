import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
import { resolveFileInput } from '../file-inputs'

type HttpMethod = 'GET' | 'POST'
type JsonRecord = Record<string, unknown>
type PropertyMap = Record<string, any>

const API_BASE_URL = 'https://api.sproutsocial.com'
const MUTATING_POST_PATHS = [/^\/v1\/[^/]+\/publishing\/posts$/, /^\/v1\/[^/]+\/media\//]

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function parseJson(text: string): unknown {
  if (!text.trim()) return undefined
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

function jsonValue(value: unknown, label: string): unknown {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value === 'string') {
    try {
      return JSON.parse(value)
    } catch {
      throw new Error(`${label} must be valid JSON.`)
    }
  }
  return value
}

function jsonObject(value: unknown, label: string): JsonRecord {
  const parsed = jsonValue(value, label)
  if (parsed === undefined) return {}
  if (!isRecord(parsed)) throw new Error(`${label} must be a JSON object.`)
  return parsed
}

function jsonArray(value: unknown, label: string): unknown[] {
  const parsed = jsonValue(value, label)
  if (parsed === undefined) return []
  if (!Array.isArray(parsed)) throw new Error(`${label} must be a JSON array.`)
  return parsed
}

function stringList(value: unknown, label: string): string[] | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (Array.isArray(value)) return value.map(item => String(item).trim()).filter(Boolean)
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return undefined
    if (trimmed.startsWith('[')) return jsonArray(trimmed, label).map(item => String(item).trim()).filter(Boolean)
    return trimmed.split(',').map(item => item.trim()).filter(Boolean)
  }
  throw new Error(`${label} must be a comma-separated string or JSON array.`)
}

function requiredStringList(value: unknown, label: string): string[] {
  const items = stringList(value, label) ?? []
  if (!items.length) throw new Error(`${label} is required.`)
  return items
}

function filterList(value: unknown, label: string, required = false): string[] {
  if (value === undefined || value === null || value === '') {
    if (required) throw new Error(`${label} is required.`)
    return []
  }
  if (Array.isArray(value)) return value.map(item => String(item).trim()).filter(Boolean)
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) {
      if (required) throw new Error(`${label} is required.`)
      return []
    }
    if (trimmed.startsWith('[')) return jsonArray(trimmed, label).map(item => String(item).trim()).filter(Boolean)
    return [trimmed]
  }
  throw new Error(`${label} must be a JSON array of Sprout filter expressions.`)
}

function cleanObject(input: JsonRecord): JsonRecord {
  const output: JsonRecord = {}
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined || value === null || value === '') continue
    if (Array.isArray(value) && value.length === 0) continue
    if (isRecord(value) && Object.keys(value).length === 0) continue
    output[key] = value
  }
  return output
}

function requiredString(value: unknown, label: string): string {
  const text = String(value ?? '').trim()
  if (!text) throw new Error(`${label} is required.`)
  return text
}

function encodeSegment(value: unknown, label: string): string {
  return encodeURIComponent(requiredString(value, label))
}

function normalizePath(path: string): string {
  const trimmed = path.trim()
  if (!trimmed) throw new Error('Sprout Social API path is required.')
  if (/^https?:\/\//i.test(trimmed) && !trimmed.startsWith(API_BASE_URL)) {
    throw new Error(`Sprout Social API path must be relative to ${API_BASE_URL}.`)
  }
  const withoutBase = trimmed.startsWith(API_BASE_URL) ? trimmed.slice(API_BASE_URL.length) : trimmed
  const normalized = withoutBase.startsWith('/') ? withoutBase : `/${withoutBase}`
  if (!normalized.startsWith('/v1/') || normalized.includes('://') || normalized.includes('..')) {
    throw new Error('Sprout Social API path must be a relative /v1/ path without traversal.')
  }
  return normalized
}

function requestUrl(path: string, query?: JsonRecord): string {
  const url = new URL(`${API_BASE_URL}${normalizePath(path)}`)
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined || value === null || value === '') continue
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item !== undefined && item !== null && item !== '') url.searchParams.append(key, String(item))
      }
      continue
    }
    url.searchParams.set(key, String(value))
  }
  return url.toString()
}

function token(auth: unknown): string {
  return secretTextValue(auth, 'Sprout Social API token')
}

async function parseResponse(response: Response, label: string): Promise<unknown> {
  const text = await response.text()
  const parsed = parseJson(text)
  if (!response.ok) {
    const detail = isRecord(parsed) ? parsed.message ?? parsed.error ?? parsed.code ?? parsed : text || response.statusText
    throw new Error(`${label} error (${response.status}): ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`)
  }
  if (response.status === 204 || parsed === undefined) return { success: true, status: response.status }
  return parsed
}

async function sproutRequest<T = unknown>(
  auth: unknown,
  path: string,
  options: { method?: HttpMethod; query?: JsonRecord; body?: JsonRecord } = {},
): Promise<T> {
  const method = options.method ?? 'GET'
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token(auth)}`,
    Accept: 'application/json',
  }
  const init: RequestInit = { method, headers }
  if (options.body !== undefined && method !== 'GET') {
    headers['Content-Type'] = 'application/json'
    init.body = JSON.stringify(options.body)
  }

  const response = await fetch(requestUrl(path, options.query), init)
  return parseResponse(response, 'Sprout Social API') as Promise<T>
}

async function sproutMultipartRequest(auth: unknown, path: string, form: FormData): Promise<unknown> {
  const response = await fetch(`${API_BASE_URL}${normalizePath(path)}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token(auth)}`,
      Accept: 'application/json',
    },
    body: form,
  })
  return parseResponse(response, 'Sprout Social media upload')
}

function customerPath(customerId: unknown, suffix: string): string {
  return `/v1/${encodeSegment(customerId, 'Customer ID')}${suffix}`
}

function eqFilter(field: string, value: unknown, label: string): string | undefined {
  const values = stringList(value, label)
  return values?.length ? `${field}.eq(${values.join(', ')})` : undefined
}

function rangeFilter(field: string, start: unknown, end: unknown, label: string): string | undefined {
  const from = String(start ?? '').trim()
  const to = String(end ?? '').trim()
  if (!from && !to) return undefined
  if (!from || !to) throw new Error(`${label} requires both start and end.`)
  return `${field}.in(${from}...${to})`
}

function filtersFrom(parts: Array<string | undefined>, extra: unknown, required = false): string[] {
  const filters = parts.filter(Boolean) as string[]
  filters.push(...filterList(extra, 'Additional Filters'))
  if (required && !filters.length) throw new Error('At least one Sprout filter is required.')
  return filters
}

function sproutBody(props: JsonRecord, requiredFilters = false): JsonRecord {
  return cleanObject({
    filters: filterList(props.filters, 'Filters', requiredFilters),
    fields: stringList(props.fields, 'Fields'),
    metrics: stringList(props.metrics, 'Metrics'),
    dimensions: stringList(props.dimensions, 'Dimensions'),
    page: props.page,
    limit: props.limit,
    page_cursor: props.pageCursor,
    sort: stringList(props.sort, 'Sort'),
    timezone: props.timezone,
    ...jsonObject(props.additionalBody, 'Additional Body'),
  })
}

function analyticsBody(props: JsonRecord, filters: string[], includeFields = false): JsonRecord {
  return cleanObject({
    filters,
    metrics: requiredStringList(props.metrics, 'Metrics'),
    fields: includeFields ? stringList(props.fields, 'Fields') : undefined,
    page: props.page,
    limit: props.limit,
    sort: stringList(props.sort, 'Sort'),
    timezone: props.timezone,
    ...jsonObject(props.additionalBody, 'Additional Body'),
  })
}

function publishingBody(props: JsonRecord, scheduled = false): JsonRecord {
  const body = cleanObject({
    group_id: props.groupId,
    customer_profile_ids: requiredStringList(props.customerProfileIds, 'Customer Profile IDs').map(value => Number.isNaN(Number(value)) ? value : Number(value)),
    is_draft: true,
    text: props.text,
    media: jsonArray(props.media, 'Media'),
    tag_ids: stringList(props.tagIds, 'Tag IDs')?.map(value => Number.isNaN(Number(value)) ? value : Number(value)),
    delivery: scheduled
      ? cleanObject({
        scheduled_times: requiredStringList(props.scheduledTimes, 'Scheduled Times'),
        type: 'SCHEDULED',
      })
      : undefined,
    ...jsonObject(props.additionalBody, 'Additional Body'),
  })
  if (!body.text && !body.media) throw new Error('Text or Media is required for a Sprout publishing post.')
  return body
}

function dataItems(response: unknown): JsonRecord[] {
  if (Array.isArray(response)) return response.filter(isRecord)
  if (!isRecord(response)) return []
  for (const key of ['data', 'items', 'messages', 'cases', 'results']) {
    const value = response[key]
    if (Array.isArray(value)) return value.filter(isRecord)
    if (isRecord(value) && Array.isArray(value.items)) return value.items.filter(isRecord)
  }
  return []
}

function nestedRecord(value: unknown, key: string): JsonRecord | undefined {
  return isRecord(value) && isRecord(value[key]) ? value[key] as JsonRecord : undefined
}

function itemId(item: JsonRecord): string | undefined {
  const publishing = nestedRecord(nestedRecord(item.internal, 'publishing'), 'deliveries')
  const id = item.guid
    ?? item.id
    ?? item.case_id
    ?? item.caseId
    ?? item.message_id
    ?? item.media_id
    ?? item.submission_id
    ?? nestedRecord(item.internal, 'publishing')?.publishing_post_id
    ?? item.publishing_post_id
    ?? (Array.isArray(publishing) ? publishing[0]?.delivery_status : undefined)
  return typeof id === 'string' || typeof id === 'number' ? String(id) : undefined
}

function statusOf(item: JsonRecord): string {
  const publishing = nestedRecord(item.internal, 'publishing')
  const deliveries = publishing?.deliveries
  const firstDelivery = Array.isArray(deliveries) && isRecord(deliveries[0]) ? deliveries[0] : undefined
  const status = item.status
    ?? item.case_status
    ?? item.delivery_status
    ?? item.state
    ?? firstDelivery?.delivery_status
    ?? publishing?.delivery_status
    ?? ''
  return typeof status === 'string' || typeof status === 'number' ? String(status) : JSON.stringify(status)
}

function snapshotKey(value: unknown): string {
  return JSON.stringify(value)
}

async function makeMediaForm(file: unknown, filename: unknown, defaultFilename: string): Promise<FormData> {
  const resolved = await resolveFileInput(file, { defaultFilename })
  const form = new FormData()
  const uploadName = typeof filename === 'string' && filename.trim() ? filename.trim() : resolved.filename
  form.set('media', new Blob([resolved.bytes], { type: resolved.mimeType || 'application/octet-stream' }), uploadName)
  return form
}

function urlMediaForm(mediaUrl: unknown): FormData {
  const form = new FormData()
  form.set('media_url', requiredString(mediaUrl, 'Media URL'))
  return form
}

function customApiMutationAllowed(path: string, confirmMutation: unknown): void {
  if (MUTATING_POST_PATHS.some(pattern => pattern.test(normalizePath(path))) && confirmMutation !== true) {
    throw new Error('Confirm Mutation must be checked for custom publishing or media POST calls.')
  }
}

const customerIdProp = Property.ShortText({ displayName: 'Customer ID', required: true })
const groupIdProp = Property.ShortText({ displayName: 'Group ID', required: false })
const fieldsProp = Property.ShortText({ displayName: 'Fields', description: 'Comma-separated or JSON array of Sprout fields.', required: false })
const requiredFieldsProp = Property.ShortText({ displayName: 'Fields', description: 'Comma-separated or JSON array of Sprout fields.', required: true })
const metricsProp = Property.ShortText({ displayName: 'Metrics', description: 'Comma-separated or JSON array of Sprout metrics.', required: true })
const dimensionsProp = Property.ShortText({ displayName: 'Dimensions', description: 'Comma-separated or JSON array of Sprout dimensions.', required: false })
const filtersProp = Property.Json({ displayName: 'Filters', description: 'JSON array of Sprout filter expressions, such as ["created_time.in(2026-06-01...2026-06-30)"].', required: true })
const optionalFiltersProp = Property.Json({ displayName: 'Additional Filters', description: 'Optional JSON array of additional Sprout filter expressions.', required: false })
const additionalBodyProp = Property.Json({ displayName: 'Additional Body', description: 'Optional current Sprout API body fields to merge into the request.', required: false })
const pageProp = Property.Number({ displayName: 'Page', required: false })
const limitProp = Property.Number({ displayName: 'Limit', description: 'Sprout endpoints usually allow up to 100 items per page.', required: false, defaultValue: 50 })
const pageCursorProp = Property.ShortText({ displayName: 'Page Cursor', required: false })
const sortProp = Property.ShortText({ displayName: 'Sort', description: 'Comma-separated or JSON array, e.g. created_time:desc.', required: false })
const timezoneProp = Property.ShortText({ displayName: 'Timezone', description: 'ICANN timezone such as America/Chicago.', required: false })
const profileIdsProp = Property.ShortText({ displayName: 'Customer Profile IDs', description: 'Comma-separated or JSON array.', required: true })
const optionalProfileIdsProp = Property.ShortText({ displayName: 'Customer Profile IDs', description: 'Comma-separated or JSON array.', required: false })
const createdStartProp = Property.ShortText({ displayName: 'Created Start', description: 'Date or ISO datetime.', required: true })
const createdEndProp = Property.ShortText({ displayName: 'Created End', description: 'Date or ISO datetime.', required: true })
const reportingStartProp = Property.ShortText({ displayName: 'Reporting Start', description: 'Date for reporting_period start.', required: true })
const reportingEndProp = Property.ShortText({ displayName: 'Reporting End', description: 'Date for reporting_period end.', required: true })

const getClientMetadata = createAction({
  name: 'get_client_metadata',
  displayName: 'Get Client Metadata',
  description: 'List Sprout customer IDs and names available to the token.',
  requireAuth: true,
  props: {},
  async run(context) {
    return sproutRequest(context.auth, '/v1/metadata/client')
  },
})

function metadataAction(name: string, displayName: string, description: string, suffix: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: { customerId: customerIdProp },
    async run(context) {
      const props = context.propsValue as JsonRecord
      return sproutRequest(context.auth, customerPath(props.customerId, `/metadata/customer${suffix}`))
    },
  })
}

const listProfiles = metadataAction('list_profiles', 'List Profiles', 'List Sprout customer profiles.', '')
const listTags = metadataAction('list_tags', 'List Tags', 'List Sprout customer tags.', '/tags')
const listGroups = metadataAction('list_groups', 'List Groups', 'List Sprout customer groups.', '/groups')
const listUsers = metadataAction('list_users', 'List Users', 'List Sprout customer users.', '/users')
const listTopics = metadataAction('list_topics', 'List Topics', 'List Sprout Listening topics.', '/topics')
const listTeams = metadataAction('list_teams', 'List Teams', 'List Sprout customer teams.', '/teams')
const listCaseQueues = metadataAction('list_case_queues', 'List Case Queues', 'List Sprout case queues.', '/queues')

const createPost = createAction({
  name: 'create_post',
  displayName: 'Create Post',
  description: 'Compatibility action that creates a draft or scheduled draft Sprout publishing post.',
  requireAuth: true,
  props: {
    customerId: customerIdProp,
    groupId: Property.ShortText({ displayName: 'Group ID', description: 'Required by Sprout for Publishing Calendar posts.', required: true }),
    profileIds: Property.Json({ displayName: 'Profile IDs', description: 'JSON array of customer profile IDs.', required: true }),
    text: Property.LongText({ displayName: 'Text', required: false }),
    scheduledAt: Property.ShortText({ displayName: 'Scheduled At', description: 'Optional future UTC ISO datetime. When provided, creates a scheduled draft.', required: false }),
    media: Property.Json({ displayName: 'Media', description: 'Optional JSON array of media objects with media_id and media_type.', required: false }),
    tagIds: Property.ShortText({ displayName: 'Tag IDs', description: 'Comma-separated or JSON array.', required: false }),
    additionalBody: additionalBodyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const profileIds = jsonArray(props.profileIds, 'Profile IDs').map(value => String(value))
    const scheduledAt = String(props.scheduledAt ?? '').trim()
    return sproutRequest(context.auth, customerPath(props.customerId, '/publishing/posts'), {
      method: 'POST',
      body: publishingBody({
        ...props,
        customerProfileIds: profileIds,
        scheduledTimes: scheduledAt ? [scheduledAt] : undefined,
      }, Boolean(scheduledAt)),
    })
  },
})

const listPosts = createAction({
  name: 'list_posts',
  displayName: 'List Posts',
  description: 'Compatibility action that retrieves Sprout post/message records for explicit filters.',
  requireAuth: true,
  props: {
    customerId: customerIdProp,
    filters: filtersProp,
    fields: fieldsProp,
    limit: limitProp,
    timezone: timezoneProp,
    pageCursor: pageCursorProp,
    sort: sortProp,
    additionalBody: additionalBodyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return sproutRequest(context.auth, customerPath(props.customerId, '/messages'), {
      method: 'POST',
      body: sproutBody(props, true),
    })
  },
})

const getAnalytics = createAction({
  name: 'get_analytics',
  displayName: 'Get Analytics',
  description: 'Compatibility action that queries owned profile analytics for selected profiles and dates.',
  requireAuth: true,
  props: {
    customerId: customerIdProp,
    profileIds: Property.Json({ displayName: 'Profile IDs', description: 'JSON array of customer profile IDs.', required: true }),
    metrics: Property.Json({ displayName: 'Metrics', description: 'JSON array of metric names.', required: true }),
    startDate: Property.ShortText({ displayName: 'Start Date', description: 'Reporting period start date.', required: true }),
    endDate: Property.ShortText({ displayName: 'End Date', description: 'Reporting period end date.', required: true }),
    page: pageProp,
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 1000 }),
    additionalBody: additionalBodyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const profileIds = jsonArray(props.profileIds, 'Profile IDs').map(value => String(value))
    const metrics = jsonArray(props.metrics, 'Metrics').map(value => String(value))
    return sproutRequest(context.auth, customerPath(props.customerId, '/analytics/profiles'), {
      method: 'POST',
      body: cleanObject({
        filters: filtersFrom([
          eqFilter('customer_profile_id', profileIds, 'Profile IDs'),
          rangeFilter('reporting_period', props.startDate, props.endDate, 'Reporting Period'),
        ], undefined, true),
        metrics,
        page: props.page,
        limit: props.limit,
        ...jsonObject(props.additionalBody, 'Additional Body'),
      }),
    })
  },
})

const queryProfileAnalytics = createAction({
  name: 'query_profile_analytics',
  displayName: 'Query Profile Analytics',
  description: 'Query owned profile analytics with explicit Sprout filters and metrics.',
  requireAuth: true,
  props: {
    customerId: customerIdProp,
    filters: filtersProp,
    metrics: metricsProp,
    page: pageProp,
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 1000 }),
    additionalBody: additionalBodyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return sproutRequest(context.auth, customerPath(props.customerId, '/analytics/profiles'), {
      method: 'POST',
      body: sproutBody(props, true),
    })
  },
})

const getProfileAnalyticsByPeriod = createAction({
  name: 'get_profile_analytics_by_period',
  displayName: 'Get Profile Analytics By Period',
  description: 'Query owned profile analytics for selected profiles and a reporting period.',
  requireAuth: true,
  props: {
    customerId: customerIdProp,
    customerProfileIds: profileIdsProp,
    reportingStart: reportingStartProp,
    reportingEnd: reportingEndProp,
    metrics: metricsProp,
    page: pageProp,
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 1000 }),
    additionalFilters: optionalFiltersProp,
    additionalBody: additionalBodyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const filters = filtersFrom([
      eqFilter('customer_profile_id', props.customerProfileIds, 'Customer Profile IDs'),
      rangeFilter('reporting_period', props.reportingStart, props.reportingEnd, 'Reporting Period'),
    ], props.additionalFilters, true)
    return sproutRequest(context.auth, customerPath(props.customerId, '/analytics/profiles'), {
      method: 'POST',
      body: analyticsBody(props, filters),
    })
  },
})

const queryPostAnalytics = createAction({
  name: 'query_post_analytics',
  displayName: 'Query Post Analytics',
  description: 'Query sent post analytics with explicit Sprout filters, fields, and metrics.',
  requireAuth: true,
  props: {
    customerId: customerIdProp,
    filters: filtersProp,
    metrics: metricsProp,
    fields: fieldsProp,
    page: pageProp,
    limit: limitProp,
    sort: sortProp,
    timezone: timezoneProp,
    additionalBody: additionalBodyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return sproutRequest(context.auth, customerPath(props.customerId, '/analytics/posts'), {
      method: 'POST',
      body: sproutBody(props, true),
    })
  },
})

const getPostAnalyticsByPeriod = createAction({
  name: 'get_post_analytics_by_period',
  displayName: 'Get Post Analytics By Period',
  description: 'Query sent post analytics for selected profiles and a created-time period.',
  requireAuth: true,
  props: {
    customerId: customerIdProp,
    customerProfileIds: profileIdsProp,
    createdStart: createdStartProp,
    createdEnd: createdEndProp,
    metrics: metricsProp,
    fields: fieldsProp,
    page: pageProp,
    limit: limitProp,
    sort: sortProp,
    timezone: timezoneProp,
    additionalFilters: optionalFiltersProp,
    additionalBody: additionalBodyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const filters = filtersFrom([
      eqFilter('customer_profile_id', props.customerProfileIds, 'Customer Profile IDs'),
      rangeFilter('created_time', props.createdStart, props.createdEnd, 'Created Time'),
    ], props.additionalFilters, true)
    return sproutRequest(context.auth, customerPath(props.customerId, '/analytics/posts'), {
      method: 'POST',
      body: analyticsBody(props, filters, true),
    })
  },
})

const queryMessages = createAction({
  name: 'query_messages',
  displayName: 'Query Messages',
  description: 'Retrieve Sprout message data and metadata with explicit filters.',
  requireAuth: true,
  props: {
    customerId: customerIdProp,
    filters: filtersProp,
    fields: fieldsProp,
    limit: limitProp,
    timezone: timezoneProp,
    pageCursor: pageCursorProp,
    sort: sortProp,
    additionalBody: additionalBodyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return sproutRequest(context.auth, customerPath(props.customerId, '/messages'), {
      method: 'POST',
      body: sproutBody(props, true),
    })
  },
})

const getMessagesById = createAction({
  name: 'get_messages_by_id',
  displayName: 'Get Messages By ID',
  description: 'Retrieve up to 100 Sprout messages by message GUID.',
  requireAuth: true,
  props: {
    customerId: customerIdProp,
    messageIds: Property.ShortText({ displayName: 'Message IDs', description: 'Comma-separated or JSON array of message GUIDs.', required: true }),
    fields: fieldsProp,
    limit: limitProp,
    timezone: timezoneProp,
    additionalBody: additionalBodyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return sproutRequest(context.auth, customerPath(props.customerId, '/messages'), {
      method: 'POST',
      body: cleanObject({
        filters: [eqFilter('message_id', props.messageIds, 'Message IDs')],
        fields: stringList(props.fields, 'Fields'),
        limit: props.limit,
        timezone: props.timezone,
        ...jsonObject(props.additionalBody, 'Additional Body'),
      }),
    })
  },
})

const listMessagesByGroup = createAction({
  name: 'list_messages_by_group',
  displayName: 'List Messages By Group',
  description: 'List messages for a group, profiles, and created-time range.',
  requireAuth: true,
  props: {
    customerId: customerIdProp,
    groupId: Property.ShortText({ displayName: 'Group ID', required: true }),
    customerProfileIds: optionalProfileIdsProp,
    createdStart: createdStartProp,
    createdEnd: createdEndProp,
    postTypes: Property.ShortText({ displayName: 'Post Types', description: 'Comma-separated or JSON array.', required: false }),
    tagIds: Property.ShortText({ displayName: 'Tag IDs', description: 'Comma-separated or JSON array.', required: false }),
    languageCodes: Property.ShortText({ displayName: 'Language Codes', description: 'Comma-separated or JSON array.', required: false }),
    fromGuids: Property.ShortText({ displayName: 'From GUIDs', description: 'Comma-separated or JSON array.', required: false }),
    fields: fieldsProp,
    limit: limitProp,
    timezone: timezoneProp,
    pageCursor: pageCursorProp,
    sort: sortProp,
    additionalFilters: optionalFiltersProp,
    additionalBody: additionalBodyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const filters = filtersFrom([
      eqFilter('group_id', props.groupId, 'Group ID'),
      eqFilter('customer_profile_id', props.customerProfileIds, 'Customer Profile IDs'),
      rangeFilter('created_time', props.createdStart, props.createdEnd, 'Created Time'),
      eqFilter('post_type', props.postTypes, 'Post Types'),
      eqFilter('tag_id', props.tagIds, 'Tag IDs'),
      eqFilter('language_code', props.languageCodes, 'Language Codes'),
      eqFilter('from.guid', props.fromGuids, 'From GUIDs'),
    ], props.additionalFilters, true)
    return sproutRequest(context.auth, customerPath(props.customerId, '/messages'), {
      method: 'POST',
      body: cleanObject({
        filters,
        fields: stringList(props.fields, 'Fields'),
        limit: props.limit,
        timezone: props.timezone,
        page_cursor: props.pageCursor,
        sort: stringList(props.sort, 'Sort'),
        ...jsonObject(props.additionalBody, 'Additional Body'),
      }),
    })
  },
})

const listTaggedMessages = createAction({
  name: 'list_tagged_messages',
  displayName: 'List Tagged Messages',
  description: 'List messages that match selected tags in a created-time range.',
  requireAuth: true,
  props: {
    customerId: customerIdProp,
    tagIds: Property.ShortText({ displayName: 'Tag IDs', description: 'Comma-separated or JSON array.', required: true }),
    groupId: groupIdProp,
    customerProfileIds: optionalProfileIdsProp,
    createdStart: createdStartProp,
    createdEnd: createdEndProp,
    fields: fieldsProp,
    limit: limitProp,
    timezone: timezoneProp,
    pageCursor: pageCursorProp,
    sort: sortProp,
    additionalFilters: optionalFiltersProp,
    additionalBody: additionalBodyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const filters = filtersFrom([
      eqFilter('tag_id', props.tagIds, 'Tag IDs'),
      eqFilter('group_id', props.groupId, 'Group ID'),
      eqFilter('customer_profile_id', props.customerProfileIds, 'Customer Profile IDs'),
      rangeFilter('created_time', props.createdStart, props.createdEnd, 'Created Time'),
    ], props.additionalFilters, true)
    return sproutRequest(context.auth, customerPath(props.customerId, '/messages'), {
      method: 'POST',
      body: cleanObject({
        filters,
        fields: stringList(props.fields, 'Fields'),
        limit: props.limit,
        timezone: props.timezone,
        page_cursor: props.pageCursor,
        sort: stringList(props.sort, 'Sort'),
        ...jsonObject(props.additionalBody, 'Additional Body'),
      }),
    })
  },
})

const listActionUpdatedMessages = createAction({
  name: 'list_action_updated_messages',
  displayName: 'List Action Updated Messages',
  description: 'List messages whose Sprout reply, tag, like, or complete action changed in a time window.',
  requireAuth: true,
  props: {
    customerId: customerIdProp,
    customerProfileIds: optionalProfileIdsProp,
    createdStart: createdStartProp,
    createdEnd: createdEndProp,
    actionStart: Property.ShortText({ displayName: 'Action Update Start', required: true }),
    actionEnd: Property.ShortText({ displayName: 'Action Update End', required: true }),
    groupId: groupIdProp,
    fields: fieldsProp,
    limit: limitProp,
    timezone: timezoneProp,
    pageCursor: pageCursorProp,
    sort: sortProp,
    additionalFilters: optionalFiltersProp,
    additionalBody: additionalBodyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const filters = filtersFrom([
      eqFilter('group_id', props.groupId, 'Group ID'),
      eqFilter('customer_profile_id', props.customerProfileIds, 'Customer Profile IDs'),
      rangeFilter('created_time', props.createdStart, props.createdEnd, 'Created Time'),
      rangeFilter('action_last_update_time', props.actionStart, props.actionEnd, 'Action Last Update Time'),
    ], props.additionalFilters, true)
    return sproutRequest(context.auth, customerPath(props.customerId, '/messages'), {
      method: 'POST',
      body: cleanObject({
        filters,
        fields: stringList(props.fields, 'Fields'),
        limit: props.limit,
        timezone: props.timezone,
        page_cursor: props.pageCursor,
        sort: stringList(props.sort, 'Sort'),
        ...jsonObject(props.additionalBody, 'Additional Body'),
      }),
    })
  },
})

const queryListeningTopicMessages = createAction({
  name: 'query_listening_topic_messages',
  displayName: 'Query Listening Topic Messages',
  description: 'Retrieve raw messages from a Sprout Listening Topic.',
  requireAuth: true,
  props: {
    customerId: customerIdProp,
    topicId: Property.ShortText({ displayName: 'Topic ID', required: true }),
    filters: filtersProp,
    fields: requiredFieldsProp,
    metrics: Property.ShortText({ displayName: 'Metrics', description: 'Comma-separated or JSON array.', required: false }),
    page: pageProp,
    limit: limitProp,
    sort: sortProp,
    timezone: timezoneProp,
    additionalBody: additionalBodyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return sproutRequest(context.auth, customerPath(props.customerId, `/listening/topics/${encodeSegment(props.topicId, 'Topic ID')}/messages`), {
      method: 'POST',
      body: sproutBody(props, true),
    })
  },
})

const queryListeningTopicMetrics = createAction({
  name: 'query_listening_topic_metrics',
  displayName: 'Query Listening Topic Metrics',
  description: 'Aggregate metrics for a Sprout Listening Topic.',
  requireAuth: true,
  props: {
    customerId: customerIdProp,
    topicId: Property.ShortText({ displayName: 'Topic ID', required: true }),
    filters: filtersProp,
    metrics: metricsProp,
    dimensions: dimensionsProp,
    limit: limitProp,
    sort: sortProp,
    timezone: timezoneProp,
    additionalBody: additionalBodyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return sproutRequest(context.auth, customerPath(props.customerId, `/listening/topics/${encodeSegment(props.topicId, 'Topic ID')}/metrics`), {
      method: 'POST',
      body: sproutBody(props, true),
    })
  },
})

const getTopicSentimentBreakdown = createAction({
  name: 'get_topic_sentiment_breakdown',
  displayName: 'Get Topic Sentiment Breakdown',
  description: 'Get Sprout Listening Topic metrics grouped by sentiment.',
  requireAuth: true,
  props: {
    customerId: customerIdProp,
    topicId: Property.ShortText({ displayName: 'Topic ID', required: true }),
    createdStart: createdStartProp,
    createdEnd: createdEndProp,
    networks: Property.ShortText({ displayName: 'Networks', description: 'Comma-separated network names.', required: false }),
    metrics: Property.ShortText({ displayName: 'Metrics', required: false, defaultValue: 'replies,shares_count,likes' }),
    timezone: timezoneProp,
    additionalFilters: optionalFiltersProp,
    additionalBody: additionalBodyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const filters = filtersFrom([
      rangeFilter('created_time', props.createdStart, props.createdEnd, 'Created Time'),
      eqFilter('network', props.networks, 'Networks'),
    ], props.additionalFilters, true)
    return sproutRequest(context.auth, customerPath(props.customerId, `/listening/topics/${encodeSegment(props.topicId, 'Topic ID')}/metrics`), {
      method: 'POST',
      body: cleanObject({
        filters,
        metrics: stringList(props.metrics, 'Metrics') ?? ['replies', 'shares_count', 'likes'],
        dimensions: ['sentiment'],
        timezone: props.timezone,
        ...jsonObject(props.additionalBody, 'Additional Body'),
      }),
    })
  },
})

const getTopicVolumeByDay = createAction({
  name: 'get_topic_volume_by_day',
  displayName: 'Get Topic Volume By Day',
  description: 'Get Sprout Listening Topic message volume grouped by day.',
  requireAuth: true,
  props: {
    customerId: customerIdProp,
    topicId: Property.ShortText({ displayName: 'Topic ID', required: true }),
    createdStart: createdStartProp,
    createdEnd: createdEndProp,
    networks: Property.ShortText({ displayName: 'Networks', description: 'Comma-separated network names.', required: false }),
    timezone: timezoneProp,
    additionalFilters: optionalFiltersProp,
    additionalBody: additionalBodyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const filters = filtersFrom([
      rangeFilter('created_time', props.createdStart, props.createdEnd, 'Created Time'),
      eqFilter('network', props.networks, 'Networks'),
    ], props.additionalFilters, true)
    return sproutRequest(context.auth, customerPath(props.customerId, `/listening/topics/${encodeSegment(props.topicId, 'Topic ID')}/metrics`), {
      method: 'POST',
      body: cleanObject({
        filters,
        metrics: ['messages_count'],
        dimensions: ['created_time.by(day)'],
        timezone: props.timezone,
        ...jsonObject(props.additionalBody, 'Additional Body'),
      }),
    })
  },
})

const searchTopicMessagesByText = createAction({
  name: 'search_topic_messages_by_text',
  displayName: 'Search Topic Messages By Text',
  description: 'Search Listening Topic messages with Sprout text.match filters.',
  requireAuth: true,
  props: {
    customerId: customerIdProp,
    topicId: Property.ShortText({ displayName: 'Topic ID', required: true }),
    query: Property.ShortText({ displayName: 'Text Query', description: 'Sprout text.match query, e.g. blue OR red.', required: true }),
    createdStart: createdStartProp,
    createdEnd: createdEndProp,
    networks: Property.ShortText({ displayName: 'Networks', description: 'Comma-separated network names.', required: false }),
    fields: requiredFieldsProp,
    metrics: Property.ShortText({ displayName: 'Metrics', required: false }),
    limit: limitProp,
    page: pageProp,
    sort: sortProp,
    timezone: timezoneProp,
    additionalFilters: optionalFiltersProp,
    additionalBody: additionalBodyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const filters = filtersFrom([
      rangeFilter('created_time', props.createdStart, props.createdEnd, 'Created Time'),
      `text.match(${requiredString(props.query, 'Text Query')})`,
      eqFilter('network', props.networks, 'Networks'),
    ], props.additionalFilters, true)
    return sproutRequest(context.auth, customerPath(props.customerId, `/listening/topics/${encodeSegment(props.topicId, 'Topic ID')}/messages`), {
      method: 'POST',
      body: cleanObject({
        filters,
        fields: requiredStringList(props.fields, 'Fields'),
        metrics: stringList(props.metrics, 'Metrics'),
        limit: props.limit,
        page: props.page,
        sort: stringList(props.sort, 'Sort'),
        timezone: props.timezone,
        ...jsonObject(props.additionalBody, 'Additional Body'),
      }),
    })
  },
})

const createDraftPublishingPost = createAction({
  name: 'create_draft_publishing_post',
  displayName: 'Create Draft Publishing Post',
  description: 'Create a draft post on the Sprout Publishing Calendar.',
  requireAuth: true,
  props: {
    customerId: customerIdProp,
    groupId: Property.ShortText({ displayName: 'Group ID', required: true }),
    customerProfileIds: profileIdsProp,
    text: Property.LongText({ displayName: 'Text', required: false }),
    media: Property.Json({ displayName: 'Media', description: 'JSON array of media objects with media_id and media_type.', required: false }),
    tagIds: Property.ShortText({ displayName: 'Tag IDs', description: 'Comma-separated or JSON array.', required: false }),
    additionalBody: additionalBodyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return sproutRequest(context.auth, customerPath(props.customerId, '/publishing/posts'), {
      method: 'POST',
      body: publishingBody(props),
    })
  },
})

const createScheduledDraftPost = createAction({
  name: 'create_scheduled_draft_post',
  displayName: 'Create Scheduled Draft Post',
  description: 'Create a draft scheduled post on the Sprout Publishing Calendar.',
  requireAuth: true,
  props: {
    customerId: customerIdProp,
    groupId: Property.ShortText({ displayName: 'Group ID', required: true }),
    customerProfileIds: profileIdsProp,
    text: Property.LongText({ displayName: 'Text', required: false }),
    scheduledTimes: Property.ShortText({ displayName: 'Scheduled Times', description: 'Comma-separated or JSON array of future UTC ISO datetimes.', required: true }),
    media: Property.Json({ displayName: 'Media', description: 'JSON array of media objects with media_id and media_type.', required: false }),
    tagIds: Property.ShortText({ displayName: 'Tag IDs', description: 'Comma-separated or JSON array.', required: false }),
    additionalBody: additionalBodyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return sproutRequest(context.auth, customerPath(props.customerId, '/publishing/posts'), {
      method: 'POST',
      body: publishingBody(props, true),
    })
  },
})

const retrievePublishingPost = createAction({
  name: 'retrieve_publishing_post',
  displayName: 'Retrieve Publishing Post',
  description: 'Retrieve a Sprout Publishing Calendar post by publishing_post_id.',
  requireAuth: true,
  props: {
    customerId: customerIdProp,
    publishingPostId: Property.ShortText({ displayName: 'Publishing Post ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return sproutRequest(context.auth, customerPath(props.customerId, `/publishing/posts/${encodeSegment(props.publishingPostId, 'Publishing Post ID')}`))
  },
})

const uploadMediaFile = createAction({
  name: 'upload_media_file',
  displayName: 'Upload Media File',
  description: 'Upload a media file smaller than 50 MiB to Sprout for publishing posts.',
  requireAuth: true,
  props: {
    customerId: customerIdProp,
    file: Property.File({ displayName: 'File', required: true }),
    filename: Property.ShortText({ displayName: 'Filename', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return sproutMultipartRequest(context.auth, customerPath(props.customerId, '/media/'), await makeMediaForm(props.file, props.filename, 'sprout-media'))
  },
})

const importMediaFromUrl = createAction({
  name: 'import_media_from_url',
  displayName: 'Import Media From URL',
  description: 'Import a public HTTP/HTTPS media URL into Sprout for publishing posts.',
  requireAuth: true,
  props: {
    customerId: customerIdProp,
    mediaUrl: Property.LongText({ displayName: 'Media URL', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return sproutMultipartRequest(context.auth, customerPath(props.customerId, '/media/'), urlMediaForm(props.mediaUrl))
  },
})

const startMultipartMediaUpload = createAction({
  name: 'start_multipart_media_upload',
  displayName: 'Start Multipart Media Upload',
  description: 'Start a multipart Sprout media upload by sending the first file part.',
  requireAuth: true,
  props: {
    customerId: customerIdProp,
    file: Property.File({ displayName: 'First File Part', required: true }),
    filename: Property.ShortText({ displayName: 'Filename', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return sproutMultipartRequest(context.auth, customerPath(props.customerId, '/media/submission'), await makeMediaForm(props.file, props.filename, 'sprout-media-part-1'))
  },
})

const startMultipartMediaImport = createAction({
  name: 'start_multipart_media_import',
  displayName: 'Start Multipart Media Import',
  description: 'Start a multipart Sprout media submission from a public HTTP/HTTPS URL.',
  requireAuth: true,
  props: {
    customerId: customerIdProp,
    mediaUrl: Property.LongText({ displayName: 'Media URL', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return sproutMultipartRequest(context.auth, customerPath(props.customerId, '/media/submission'), urlMediaForm(props.mediaUrl))
  },
})

const uploadMultipartMediaPart = createAction({
  name: 'upload_multipart_media_part',
  displayName: 'Upload Multipart Media Part',
  description: 'Upload a subsequent multipart media part to Sprout.',
  requireAuth: true,
  props: {
    customerId: customerIdProp,
    submissionId: Property.ShortText({ displayName: 'Submission ID', required: true }),
    partNumber: Property.Number({ displayName: 'Part Number', description: 'Whole number starting at 2.', required: true }),
    file: Property.File({ displayName: 'File Part', required: true }),
    filename: Property.ShortText({ displayName: 'Filename', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return sproutMultipartRequest(
      context.auth,
      customerPath(props.customerId, `/media/submission/${encodeSegment(props.submissionId, 'Submission ID')}/part/${encodeSegment(props.partNumber, 'Part Number')}`),
      await makeMediaForm(props.file, props.filename, `sprout-media-part-${props.partNumber}`),
    )
  },
})

const completeMultipartMediaUpload = createAction({
  name: 'complete_multipart_media_upload',
  displayName: 'Complete Multipart Media Upload',
  description: 'Check or complete a Sprout multipart media upload and return media_id when ready.',
  requireAuth: true,
  props: {
    customerId: customerIdProp,
    submissionId: Property.ShortText({ displayName: 'Submission ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return sproutRequest(context.auth, customerPath(props.customerId, `/media/submission/${encodeSegment(props.submissionId, 'Submission ID')}`))
  },
})

const filterCases = createAction({
  name: 'filter_cases',
  displayName: 'Filter Cases',
  description: 'Retrieve Sprout cases with explicit Sprout case filters.',
  requireAuth: true,
  props: {
    customerId: customerIdProp,
    filters: filtersProp,
    limit: limitProp,
    timezone: timezoneProp,
    pageCursor: pageCursorProp,
    sort: sortProp,
    additionalBody: additionalBodyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return sproutRequest(context.auth, customerPath(props.customerId, '/cases/filter'), {
      method: 'POST',
      body: sproutBody(props, true),
    })
  },
})

const getCasesById = createAction({
  name: 'get_cases_by_id',
  displayName: 'Get Cases By ID',
  description: 'Retrieve up to 100 Sprout cases by case ID.',
  requireAuth: true,
  props: {
    customerId: customerIdProp,
    caseIds: Property.ShortText({ displayName: 'Case IDs', description: 'Comma-separated or JSON array.', required: true }),
    timezone: timezoneProp,
    pageCursor: pageCursorProp,
    sort: sortProp,
    additionalBody: additionalBodyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return sproutRequest(context.auth, customerPath(props.customerId, '/cases/filter'), {
      method: 'POST',
      body: cleanObject({
        filters: [eqFilter('case_id', props.caseIds, 'Case IDs')],
        timezone: props.timezone,
        page_cursor: props.pageCursor,
        sort: stringList(props.sort, 'Sort'),
        ...jsonObject(props.additionalBody, 'Additional Body'),
      }),
    })
  },
})

function caseWindowAction(name: string, displayName: string, description: string, dateField: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      customerId: customerIdProp,
      start: Property.ShortText({ displayName: 'Start', description: 'Date or ISO datetime.', required: true }),
      end: Property.ShortText({ displayName: 'End', description: 'Date or ISO datetime, maximum one-week range.', required: true }),
      queueIds: Property.ShortText({ displayName: 'Queue IDs', description: 'Comma-separated or JSON array.', required: false }),
      statuses: Property.ShortText({ displayName: 'Statuses', description: 'OPEN, ON_HOLD, CLOSED.', required: false }),
      priorities: Property.ShortText({ displayName: 'Priorities', description: 'HIGH, LOW, CRITICAL, MEDIUM, UNDEFINED.', required: false }),
      types: Property.ShortText({ displayName: 'Types', description: 'GENERAL, SUPPORT, LEAD, QUESTION, FEEDBACK.', required: false }),
      assignedTo: Property.ShortText({ displayName: 'Assigned To URNs', description: 'Comma-separated or JSON array.', required: false }),
      tagIds: Property.ShortText({ displayName: 'Tag IDs', description: 'Comma-separated or JSON array.', required: false }),
      limit: limitProp,
      timezone: timezoneProp,
      pageCursor: pageCursorProp,
      sort: sortProp,
      additionalFilters: optionalFiltersProp,
      additionalBody: additionalBodyProp,
    },
    async run(context) {
      const props = context.propsValue as JsonRecord
      const filters = filtersFrom([
        rangeFilter(dateField, props.start, props.end, displayName),
        eqFilter('queue_id', props.queueIds, 'Queue IDs'),
        eqFilter('status', props.statuses, 'Statuses'),
        eqFilter('priority', props.priorities, 'Priorities'),
        eqFilter('type', props.types, 'Types'),
        eqFilter('assigned_to', props.assignedTo, 'Assigned To URNs'),
        eqFilter('tag_id', props.tagIds, 'Tag IDs'),
      ], props.additionalFilters, true)
      return sproutRequest(context.auth, customerPath(props.customerId, '/cases/filter'), {
        method: 'POST',
        body: cleanObject({
          filters,
          limit: props.limit,
          timezone: props.timezone,
          page_cursor: props.pageCursor,
          sort: stringList(props.sort, 'Sort'),
          ...jsonObject(props.additionalBody, 'Additional Body'),
        }),
      })
    },
  })
}

const listCasesByCreatedTime = caseWindowAction('list_cases_by_created_time', 'List Cases By Created Time', 'Retrieve cases created in a one-week window.', 'created_time')
const listCasesByUpdatedTime = caseWindowAction('list_cases_by_updated_time', 'List Cases By Updated Time', 'Retrieve cases whose metadata changed in a one-week window.', 'updated_time')
const listCasesByLatestActivity = caseWindowAction('list_cases_by_latest_activity', 'List Cases By Latest Activity', 'Retrieve cases with latest activity in a one-week window.', 'latest_activity_time')

const customApiCall = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a bounded custom JSON call to the Sprout Social /v1 API.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'Relative Sprout API path starting with /v1/.', required: true }),
    query: Property.Json({ displayName: 'Query Params', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Publishing Or Media Mutation', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const method = requiredString(props.method, 'Method') as HttpMethod
    if (method === 'POST') customApiMutationAllowed(requiredString(props.path, 'Path'), props.confirmMutation)
    return sproutRequest(context.auth, requiredString(props.path, 'Path'), {
      method,
      query: jsonObject(props.query, 'Query Params'),
      body: method === 'GET' ? undefined : jsonObject(props.body, 'Body'),
    })
  },
})

function makeCollectionTrigger(config: {
  name: string
  displayName: string
  description: string
  props: PropertyMap
  path: (props: JsonRecord) => string
  body: (props: JsonRecord) => JsonRecord
  storeKey: string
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
      const items = dataItems(await sproutRequest(context.auth, config.path(props), { method: 'POST', body: config.body(props) }))
      await context.store.put(config.storeKey, JSON.stringify(items.map(itemId).filter(Boolean)))
    },
    async onDisable(context) {
      await context.store.delete(config.storeKey)
    },
    async run(context) {
      const props = context.propsValue as JsonRecord
      const items = dataItems(await sproutRequest(context.auth, config.path(props), { method: 'POST', body: config.body(props) }))
      const seen = new Set(JSON.parse(((await context.store.get(config.storeKey)) as string | null) ?? '[]') as string[])
      const fresh = items.filter(item => {
        const id = itemId(item)
        return id && !seen.has(id)
      })
      for (const item of items) {
        const id = itemId(item)
        if (id) seen.add(id)
      }
      await context.store.put(config.storeKey, JSON.stringify([...seen].slice(-1000)))
      return fresh
    },
  })
}

function makeSnapshotTrigger(config: {
  name: string
  displayName: string
  description: string
  props: PropertyMap
  request: (auth: unknown, props: JsonRecord) => Promise<unknown>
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
      const current = await config.request(context.auth, context.propsValue as JsonRecord)
      await context.store.put(`${config.name}:snapshot`, snapshotKey(current))
    },
    async onDisable(context) {
      await context.store.delete(`${config.name}:snapshot`)
    },
    async run(context) {
      const current = await config.request(context.auth, context.propsValue as JsonRecord)
      const previous = ((await context.store.get(`${config.name}:snapshot`)) as string | null) ?? ''
      const next = snapshotKey(current)
      await context.store.put(`${config.name}:snapshot`, next)
      return previous && previous !== next ? [current] : []
    },
  })
}

function makeStatusChangedTrigger(config: {
  name: string
  displayName: string
  description: string
  props: PropertyMap
  path: (props: JsonRecord) => string
  body: (props: JsonRecord) => JsonRecord
  storeKey: string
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
      const items = dataItems(await sproutRequest(context.auth, config.path(context.propsValue as JsonRecord), { method: 'POST', body: config.body(context.propsValue as JsonRecord) }))
      const state: Record<string, string> = {}
      for (const item of items) {
        const id = itemId(item)
        if (id) state[id] = statusOf(item)
      }
      await context.store.put(config.storeKey, JSON.stringify(state))
    },
    async onDisable(context) {
      await context.store.delete(config.storeKey)
    },
    async run(context) {
      const items = dataItems(await sproutRequest(context.auth, config.path(context.propsValue as JsonRecord), { method: 'POST', body: config.body(context.propsValue as JsonRecord) }))
      const previous = JSON.parse(((await context.store.get(config.storeKey)) as string | null) ?? '{}') as Record<string, string>
      const next: Record<string, string> = {}
      const changed: JsonRecord[] = []
      for (const item of items) {
        const id = itemId(item)
        if (!id) continue
        const status = statusOf(item)
        next[id] = status
        if (previous[id] !== undefined && previous[id] !== status) changed.push({ ...item, previousStatus: previous[id], currentStatus: status })
      }
      await context.store.put(config.storeKey, JSON.stringify(next))
      return changed
    },
  })
}

const triggerMessageProps: PropertyMap = {
  customerId: customerIdProp,
  filters: filtersProp,
  fields: fieldsProp,
  limit: limitProp,
  timezone: timezoneProp,
  sort: sortProp,
  additionalBody: additionalBodyProp,
}

const newMessage = makeCollectionTrigger({
  name: 'new_message',
  displayName: 'New Message',
  description: 'Triggers when a new Sprout message appears for the selected filters.',
  props: triggerMessageProps,
  path: props => customerPath(props.customerId, '/messages'),
  body: props => cleanObject({ ...sproutBody(props, true), limit: props.limit ?? 50, sort: stringList(props.sort, 'Sort') ?? ['created_time:desc'] }),
  storeKey: 'sproutMessageIds',
  sampleData: { guid: 't:1234', created_time: '2026-06-30T12:00:00Z', text: 'Can you share details?' },
})

const profileMessageProps: PropertyMap = {
  customerId: customerIdProp,
  groupId: groupIdProp,
  customerProfileIds: profileIdsProp,
  createdStart: createdStartProp,
  createdEnd: createdEndProp,
  fields: fieldsProp,
  limit: limitProp,
  timezone: timezoneProp,
  additionalFilters: optionalFiltersProp,
  additionalBody: additionalBodyProp,
}

const newProfileMessage = makeCollectionTrigger({
  name: 'new_profile_message',
  displayName: 'New Profile Message',
  description: 'Triggers when a new message appears for selected owned profiles.',
  props: profileMessageProps,
  path: props => customerPath(props.customerId, '/messages'),
  body: props => cleanObject({
    filters: filtersFrom([
      eqFilter('group_id', props.groupId, 'Group ID'),
      eqFilter('customer_profile_id', props.customerProfileIds, 'Customer Profile IDs'),
      rangeFilter('created_time', props.createdStart, props.createdEnd, 'Created Time'),
    ], props.additionalFilters, true),
    fields: stringList(props.fields, 'Fields'),
    limit: props.limit ?? 50,
    timezone: props.timezone,
    sort: ['created_time:desc'],
    ...jsonObject(props.additionalBody, 'Additional Body'),
  }),
  storeKey: 'sproutProfileMessageIds',
  sampleData: { guid: 'ig:1234', customer_profile_id: 1234, created_time: '2026-06-30T12:00:00Z' },
})

const messageActionUpdated = makeCollectionTrigger({
  name: 'message_action_updated',
  displayName: 'Message Action Updated',
  description: 'Triggers when a message has a Sprout action such as reply, tag, like, or complete updated.',
  props: {
    ...profileMessageProps,
    actionStart: Property.ShortText({ displayName: 'Action Update Start', required: true }),
    actionEnd: Property.ShortText({ displayName: 'Action Update End', required: true }),
  },
  path: props => customerPath(props.customerId, '/messages'),
  body: props => cleanObject({
    filters: filtersFrom([
      eqFilter('group_id', props.groupId, 'Group ID'),
      eqFilter('customer_profile_id', props.customerProfileIds, 'Customer Profile IDs'),
      rangeFilter('created_time', props.createdStart, props.createdEnd, 'Created Time'),
      rangeFilter('action_last_update_time', props.actionStart, props.actionEnd, 'Action Last Update Time'),
    ], props.additionalFilters, true),
    fields: stringList(props.fields, 'Fields'),
    limit: props.limit ?? 50,
    timezone: props.timezone,
    sort: ['created_time:desc'],
    ...jsonObject(props.additionalBody, 'Additional Body'),
  }),
  storeKey: 'sproutActionUpdatedMessageIds',
  sampleData: { guid: 't:1234', action_last_update_time: '2026-06-30T12:00:00Z' },
})

const newListeningTopicMessage = makeCollectionTrigger({
  name: 'new_listening_topic_message',
  displayName: 'New Listening Topic Message',
  description: 'Triggers when a new message appears in a Sprout Listening Topic query.',
  props: {
    customerId: customerIdProp,
    topicId: Property.ShortText({ displayName: 'Topic ID', required: true }),
    filters: filtersProp,
    fields: requiredFieldsProp,
    metrics: Property.ShortText({ displayName: 'Metrics', required: false }),
    limit: limitProp,
    page: pageProp,
    sort: sortProp,
    timezone: timezoneProp,
    additionalBody: additionalBodyProp,
  },
  path: props => customerPath(props.customerId, `/listening/topics/${encodeSegment(props.topicId, 'Topic ID')}/messages`),
  body: props => cleanObject({ ...sproutBody(props, true), limit: props.limit ?? 50, sort: stringList(props.sort, 'Sort') ?? ['created_time:desc'] }),
  storeKey: 'sproutListeningMessageIds',
  sampleData: { guid: '17920699361640551', text: 'Brand mention', network: 'INSTAGRAM' },
})

const newCase = makeCollectionTrigger({
  name: 'new_case',
  displayName: 'New Case',
  description: 'Triggers when a new Sprout case appears for the selected case filters.',
  props: {
    customerId: customerIdProp,
    filters: filtersProp,
    limit: limitProp,
    timezone: timezoneProp,
    sort: sortProp,
    additionalBody: additionalBodyProp,
  },
  path: props => customerPath(props.customerId, '/cases/filter'),
  body: props => cleanObject({ ...sproutBody(props, true), limit: props.limit ?? 50, sort: stringList(props.sort, 'Sort') ?? ['created_time:desc'] }),
  storeKey: 'sproutCaseIds',
  sampleData: { case_id: 123, status: 'OPEN', priority: 'HIGH' },
})

const caseStatusChanged = makeStatusChangedTrigger({
  name: 'case_status_changed',
  displayName: 'Case Status Changed',
  description: 'Triggers when a Sprout case status changes for the selected case filters.',
  props: {
    customerId: customerIdProp,
    filters: filtersProp,
    limit: limitProp,
    timezone: timezoneProp,
    sort: sortProp,
    additionalBody: additionalBodyProp,
  },
  path: props => customerPath(props.customerId, '/cases/filter'),
  body: props => cleanObject({ ...sproutBody(props, true), limit: props.limit ?? 50, sort: stringList(props.sort, 'Sort') ?? ['updated_time:desc'] }),
  storeKey: 'sproutCaseStatusMap',
  sampleData: { case_id: 123, previousStatus: 'OPEN', currentStatus: 'CLOSED' },
})

const profileAnalyticsChanged = makeSnapshotTrigger({
  name: 'profile_analytics_changed',
  displayName: 'Profile Analytics Changed',
  description: 'Triggers when a Sprout owned-profile analytics snapshot changes.',
  props: {
    customerId: customerIdProp,
    customerProfileIds: profileIdsProp,
    reportingStart: reportingStartProp,
    reportingEnd: reportingEndProp,
    metrics: metricsProp,
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 1000 }),
    additionalFilters: optionalFiltersProp,
    additionalBody: additionalBodyProp,
  },
  request: (auth, props) => sproutRequest(auth, customerPath(props.customerId, '/analytics/profiles'), {
    method: 'POST',
    body: analyticsBody(props, filtersFrom([
      eqFilter('customer_profile_id', props.customerProfileIds, 'Customer Profile IDs'),
      rangeFilter('reporting_period', props.reportingStart, props.reportingEnd, 'Reporting Period'),
    ], props.additionalFilters, true)),
  }),
  sampleData: { data: [{ dimensions: { customer_profile_id: 1234 }, metrics: { impressions: 3400 } }] },
})

const postAnalyticsChanged = makeSnapshotTrigger({
  name: 'post_analytics_changed',
  displayName: 'Post Analytics Changed',
  description: 'Triggers when a Sprout sent-post analytics snapshot changes.',
  props: {
    customerId: customerIdProp,
    customerProfileIds: profileIdsProp,
    createdStart: createdStartProp,
    createdEnd: createdEndProp,
    metrics: metricsProp,
    fields: fieldsProp,
    limit: limitProp,
    timezone: timezoneProp,
    additionalFilters: optionalFiltersProp,
    additionalBody: additionalBodyProp,
  },
  request: (auth, props) => sproutRequest(auth, customerPath(props.customerId, '/analytics/posts'), {
    method: 'POST',
    body: analyticsBody(props, filtersFrom([
      eqFilter('customer_profile_id', props.customerProfileIds, 'Customer Profile IDs'),
      rangeFilter('created_time', props.createdStart, props.createdEnd, 'Created Time'),
    ], props.additionalFilters, true), true),
  }),
  sampleData: { data: [{ guid: 't:1234', metrics: { 'lifetime.impressions': 100 } }] },
})

const listeningTopicMetricsChanged = makeSnapshotTrigger({
  name: 'listening_topic_metrics_changed',
  displayName: 'Listening Topic Metrics Changed',
  description: 'Triggers when a Sprout Listening Topic metrics snapshot changes.',
  props: {
    customerId: customerIdProp,
    topicId: Property.ShortText({ displayName: 'Topic ID', required: true }),
    filters: filtersProp,
    metrics: metricsProp,
    dimensions: dimensionsProp,
    limit: limitProp,
    timezone: timezoneProp,
    additionalBody: additionalBodyProp,
  },
  request: (auth, props) => sproutRequest(auth, customerPath(props.customerId, `/listening/topics/${encodeSegment(props.topicId, 'Topic ID')}/metrics`), {
    method: 'POST',
    body: sproutBody(props, true),
  }),
  sampleData: { data: [{ dimensions: { sentiment: 'POSITIVE' }, metrics: { likes: 100 } }] },
})

const publishingPostChanged = makeSnapshotTrigger({
  name: 'publishing_post_changed',
  displayName: 'Publishing Post Changed',
  description: 'Triggers when a retrieved Sprout Publishing Calendar post snapshot changes.',
  props: {
    customerId: customerIdProp,
    publishingPostId: Property.ShortText({ displayName: 'Publishing Post ID', required: true }),
  },
  request: (auth, props) => sproutRequest(auth, customerPath(props.customerId, `/publishing/posts/${encodeSegment(props.publishingPostId, 'Publishing Post ID')}`)),
  sampleData: { data: [{ internal: { publishing: { publishing_post_id: 4567890, delivery_status: 'PENDING' } } }] },
})

const mediaSubmissionReady = makeSnapshotTrigger({
  name: 'media_submission_ready',
  displayName: 'Media Submission Ready',
  description: 'Triggers when a Sprout multipart media submission status changes, including becoming ready with a media_id.',
  props: {
    customerId: customerIdProp,
    submissionId: Property.ShortText({ displayName: 'Submission ID', required: true }),
  },
  request: (auth, props) => sproutRequest(auth, customerPath(props.customerId, `/media/submission/${encodeSegment(props.submissionId, 'Submission ID')}`)),
  sampleData: { data: [{ media_id: '565fc90f-dd98-4c84-ab17-6f051fb536ce', expiration_time: '2026-07-01T12:00:00Z' }] },
})

export const sproutSocial = createPiece({
  displayName: 'Sprout Social',
  description: 'Manage Sprout Social metadata, analytics, messages, listening topics, publishing drafts, media uploads, and cases.',
  logoUrl: 'https://weavz.io/integrations/sprout-social.svg',
  authors: ['weavz'],
  minimumSupportedRelease: '0.36.1',
  categories: [PieceCategory.MARKETING, PieceCategory.COMMUNICATION],
  auth: PieceAuth.SecretText({
    displayName: 'API Token',
    description: 'Sprout Social API token or OAuth access token sent as a Bearer token.',
    required: true,
  }),
  actions: [
    getClientMetadata,
    createPost,
    listPosts,
    listProfiles,
    listTags,
    listGroups,
    listUsers,
    listTopics,
    listTeams,
    listCaseQueues,
    getAnalytics,
    queryProfileAnalytics,
    getProfileAnalyticsByPeriod,
    queryPostAnalytics,
    getPostAnalyticsByPeriod,
    queryMessages,
    getMessagesById,
    listMessagesByGroup,
    listTaggedMessages,
    listActionUpdatedMessages,
    queryListeningTopicMessages,
    queryListeningTopicMetrics,
    getTopicSentimentBreakdown,
    getTopicVolumeByDay,
    searchTopicMessagesByText,
    createDraftPublishingPost,
    createScheduledDraftPost,
    retrievePublishingPost,
    uploadMediaFile,
    importMediaFromUrl,
    startMultipartMediaUpload,
    startMultipartMediaImport,
    uploadMultipartMediaPart,
    completeMultipartMediaUpload,
    filterCases,
    getCasesById,
    listCasesByCreatedTime,
    listCasesByUpdatedTime,
    listCasesByLatestActivity,
    customApiCall,
  ],
  triggers: [
    newMessage,
    newProfileMessage,
    messageActionUpdated,
    newListeningTopicMessage,
    newCase,
    caseStatusChanged,
    profileAnalyticsChanged,
    postAnalyticsChanged,
    listeningTopicMetricsChanged,
    publishingPostChanged,
    mediaSubmissionReady,
  ],
})
