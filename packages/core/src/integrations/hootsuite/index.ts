import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { oauthAccessToken } from '../auth-helpers'
import { resolveFileInput } from '../file-inputs'

type JsonObject = Record<string, unknown>
type PropertyMap = Record<string, any>
type HootsuiteMethod = 'GET' | 'POST' | 'DELETE'

const API_ORIGIN = 'https://platform.hootsuite.com'
const API_BASE_URL = `${API_ORIGIN}/v1`
const MAX_TRIGGER_PAGES = 20
const DEFAULT_MEDIA_MAX_BYTES = 20 * 1024 * 1024

function isObject(value: unknown): value is JsonObject {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function clean(input: JsonObject): JsonObject {
  const result: JsonObject = {}
  for (const [key, value] of Object.entries(input)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value) && value.length === 0) continue
    if (isObject(value) && Object.keys(value).length === 0) continue
    result[key] = value
  }
  return result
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
    if (!Number.isFinite(number)) throw new Error(`${label} must contain only numeric IDs.`)
    return number
  })
}

function requiredSegment(value: unknown, label: string): string {
  const text = String(value ?? '').trim()
  if (!text || text === '.' || text === '..' || /[/?#\\\0]/.test(text)) {
    throw new Error(`${label} must be a single path segment.`)
  }
  return encodeURIComponent(text)
}

function numberValue(value: unknown, fallback: number, min: number, max: number): number {
  if (!hasValue(value)) return fallback
  const number = Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.min(max, Math.max(min, Math.floor(number)))
}

function isoDateTime(value: unknown, label: string, required = false): string | undefined {
  if (!hasValue(value)) {
    if (required) throw new Error(`${label} is required.`)
    return undefined
  }
  const date = new Date(String(value))
  if (Number.isNaN(date.getTime())) throw new Error(`${label} must be a valid ISO date/time.`)
  return date.toISOString()
}

function normalizePath(path: string): string {
  const text = String(path || '').trim()
  if (!text) throw new Error('Hootsuite API path is required.')
  let relative = text
  if (/^https?:\/\//i.test(text)) {
    const url = new URL(text)
    if (url.origin !== API_ORIGIN || !url.pathname.startsWith('/v1/')) {
      throw new Error('Hootsuite custom API URL must stay under https://platform.hootsuite.com/v1/.')
    }
    relative = `${url.pathname.slice('/v1'.length)}${url.search}`
  }
  const normalized = relative.startsWith('/v1/') ? relative.slice('/v1'.length) : relative
  const pathOnly = normalized.split(/[?#]/, 1)[0]
  if (!normalized.startsWith('/')) throw new Error('Hootsuite API path must start with /.')
  if (/%(?:2e|2f|5c)/i.test(normalized)) throw new Error('Hootsuite API path must not contain encoded dot, slash, or backslash characters.')
  if (pathOnly.split('/').some(segment => segment === '.' || segment === '..')) throw new Error('Hootsuite API path must not contain traversal segments.')
  return normalized
}

function urlFor(path: string, query?: JsonObject): URL {
  const url = new URL(`${API_BASE_URL}${normalizePath(path)}`)
  for (const [key, value] of Object.entries(query ?? {})) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      for (const item of value) if (hasValue(item)) url.searchParams.append(key, String(item))
    } else {
      url.searchParams.set(key, String(value))
    }
  }
  return url
}

function token(auth: unknown): string {
  return oauthAccessToken(auth, 'Hootsuite OAuth access token')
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
      // Fall through to text body.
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

async function hootsuiteRequest<T = unknown>(
  auth: unknown,
  path: string,
  options: { method?: HootsuiteMethod; query?: JsonObject; body?: JsonObject } = {},
): Promise<T> {
  const method = options.method ?? 'GET'
  const response = await fetch(urlFor(path, options.query).toString(), {
    method,
    headers: {
      Authorization: `Bearer ${token(auth)}`,
      Accept: 'application/json',
      ...(options.body && method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    body: options.body && method !== 'GET' ? JSON.stringify(options.body) : undefined,
  })
  const payload = await readResponse(response)
  if (!response.ok) throw new Error(`Hootsuite API error (${response.status}): ${errorText(payload)}`)
  return payload as T
}

function mergeAdditional(base: JsonObject, additional: unknown, label = 'Additional Fields JSON'): JsonObject {
  return clean({ ...jsonObject(additional, label), ...base })
}

function mediaObjects(props: JsonObject): unknown[] | undefined {
  const explicit = jsonArray(props.media, 'Media JSON')
  if (explicit.length > 0) return explicit
  const ids = stringList(props.mediaIds, 'Media IDs')
  if (!ids) return undefined
  return ids.map(id => clean({
    id,
    thumbnailId: props.thumbnailMediaId,
    videoOptions: clean({
      facebook: clean({
        title: props.facebookVideoTitle,
        category: props.facebookVideoCategory,
      }),
    }),
  }))
}

function mediaUrlObjects(value: unknown): unknown[] | undefined {
  const urls = stringList(value, 'Media URLs')
  return urls?.map(url => ({ url }))
}

function messageBody(props: JsonObject, overrides: JsonObject = {}): JsonObject {
  return mergeAdditional({
    text: props.text,
    socialProfileIds: stringList(props.socialProfileIds, 'Social Profile IDs'),
    scheduledSendTime: isoDateTime(overrides.scheduledSendTime ?? props.scheduledSendTime, 'Scheduled Send Time'),
    emailNotification: props.emailNotification,
    media: mediaObjects(props),
    mediaUrls: mediaUrlObjects(props.mediaUrls),
    tags: stringList(props.tags, 'Tags'),
    webhookUrls: stringList(props.webhookUrls, 'Webhook URLs'),
    location: jsonObject(props.location, 'Location JSON'),
    privacy: jsonObject(props.privacy, 'Privacy JSON'),
    targeting: jsonObject(props.targeting, 'Targeting JSON'),
    extendedInfo: jsonArray(props.extendedInfo, 'Extended Info JSON'),
    ...overrides,
  }, props.additionalFields)
}

function messageListQuery(props: JsonObject, state?: string): JsonObject {
  return clean({
    startTime: isoDateTime(props.startTime, 'Start Time', true),
    endTime: isoDateTime(props.endTime, 'End Time', true),
    state: state ?? props.state,
    socialProfileIds: stringList(props.socialProfileIds, 'Social Profile IDs')?.join(','),
    limit: numberValue(props.limit, 50, 1, 100),
    cursor: props.cursor,
    includeUnscheduledReviewMsgs: props.includeUnscheduledReviewMsgs,
    ...jsonObject(props.query, 'Query JSON'),
  })
}

function extractItems(payload: unknown): JsonObject[] {
  if (Array.isArray(payload)) return payload.filter(isObject)
  if (!isObject(payload)) return []
  for (const key of ['data', 'items', 'results', 'messages', 'profiles', 'members', 'teams']) {
    const value = payload[key]
    if (Array.isArray(value)) return value.filter(isObject)
    if (isObject(value)) return [value]
  }
  return []
}

function nextCursor(payload: unknown): string | undefined {
  if (!isObject(payload) || !isObject(payload.metadata) || !isObject(payload.metadata.cursor)) return undefined
  const next = payload.metadata.cursor.next
  return typeof next === 'string' && next ? next : undefined
}

function messageId(item: JsonObject): string | undefined {
  const id = item.id ?? item.postId ?? item.postUrl
  return typeof id === 'string' || typeof id === 'number' ? String(id) : undefined
}

function messageState(item: JsonObject): string {
  return String(item.state ?? item.scheduledSendTime ?? item.postUrl ?? '')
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
    const output: Record<string, string> = {}
    for (const [key, item] of Object.entries(value)) output[key] = String(item)
    return output
  }
  if (typeof value !== 'string' || !value.trim()) return {}
  try {
    const parsed = JSON.parse(value)
    if (!isObject(parsed)) return {}
    const output: Record<string, string> = {}
    for (const [key, item] of Object.entries(parsed)) output[key] = String(item)
    return output
  } catch {
    return {}
  }
}

function triggerWindow(props: JsonObject, state?: string): JsonObject {
  const lookbackDays = numberValue(props.lookbackDays, 7, 1, 28)
  const end = new Date()
  const start = new Date(end.getTime() - lookbackDays * 24 * 60 * 60 * 1000)
  return clean({
    startTime: start.toISOString(),
    endTime: end.toISOString(),
    state: state ?? props.state,
    socialProfileIds: stringList(props.socialProfileIds, 'Social Profile IDs')?.join(','),
    limit: 100,
    includeUnscheduledReviewMsgs: props.includeUnscheduledReviewMsgs,
  })
}

async function listMessagesForTrigger(auth: unknown, props: JsonObject, state?: string): Promise<JsonObject[]> {
  const maxPages = numberValue(props.maxPages, 3, 1, MAX_TRIGGER_PAGES)
  const messages: JsonObject[] = []
  let cursor: string | undefined
  for (let page = 0; page < maxPages; page += 1) {
    const payload = await hootsuiteRequest(auth, '/messages', {
      query: clean({ ...triggerWindow(props, state), cursor }),
    })
    messages.push(...extractItems(payload))
    cursor = nextCursor(payload)
    if (!cursor) break
  }
  return messages
}

function safeSignedMediaUrl(value: unknown, label: string): URL {
  const text = String(value ?? '').trim()
  if (!text) throw new Error(`${label} is required.`)
  const url = new URL(text)
  if (url.protocol !== 'https:') throw new Error(`${label} must be an HTTPS URL.`)
  if (!url.hostname.endsWith('.amazonaws.com') && !url.hostname.endsWith('.amazonaws.com.cn')) {
    throw new Error(`${label} must be the signed S3 URL returned by Hootsuite.`)
  }
  return url
}

function bytesToArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  return copy.buffer as ArrayBuffer
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunkSize = 0x8000
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const chunk = bytes.subarray(offset, offset + chunkSize)
    for (let index = 0; index < chunk.length; index += 1) {
      binary += String.fromCharCode(chunk[index])
    }
  }
  return btoa(binary)
}

async function uploadToSignedUrl(uploadUrl: unknown, file: unknown, fileName: unknown, mimeTypeOverride?: unknown) {
  const url = safeSignedMediaUrl(uploadUrl, 'Upload URL')
  const resolved = await resolveFileInput(file, {
    defaultFilename: String(fileName || 'hootsuite-media'),
    defaultMimeType: typeof mimeTypeOverride === 'string' && mimeTypeOverride ? mimeTypeOverride : 'application/octet-stream',
  })
  const mimeType = typeof mimeTypeOverride === 'string' && mimeTypeOverride.trim() ? mimeTypeOverride.trim() : resolved.mimeType
  const response = await fetch(url.toString(), {
    method: 'PUT',
    headers: { 'Content-Type': mimeType },
    body: bytesToArrayBuffer(resolved.bytes),
    redirect: 'error',
  })
  const payload = await readResponse(response)
  if (!response.ok) throw new Error(`Hootsuite media upload error (${response.status}): ${errorText(payload)}`)
  return {
    success: true,
    status: response.status,
    filename: resolved.filename,
    mimeType,
    sizeBytes: resolved.bytes.byteLength,
    response: payload,
  }
}

async function downloadSignedMedia(downloadUrl: unknown, maxBytes: unknown) {
  const url = safeSignedMediaUrl(downloadUrl, 'Download URL')
  const limit = numberValue(maxBytes, DEFAULT_MEDIA_MAX_BYTES, 1, 100 * 1024 * 1024)
  const contentLength = Number(url.searchParams.get('X-Amz-Decoded-Content-Length') || 0)
  if (contentLength > limit) throw new Error(`Hootsuite media is larger than the configured ${limit} byte limit.`)
  const response = await fetch(url.toString(), { redirect: 'error' })
  if (!response.ok) {
    const payload = await readResponse(response)
    throw new Error(`Hootsuite media download error (${response.status}): ${errorText(payload)}`)
  }
  const bytes = new Uint8Array(await response.arrayBuffer())
  if (bytes.byteLength > limit) throw new Error(`Hootsuite media is larger than the configured ${limit} byte limit.`)
  const contentType = response.headers.get('content-type') || 'application/octet-stream'
  return {
    contentType,
    sizeBytes: bytes.byteLength,
    base64: bytesToBase64(bytes),
    dataUrl: `data:${contentType};base64,${bytesToBase64(bytes)}`,
  }
}

const socialProfileIdsProp = Property.ShortText({
  displayName: 'Social Profile IDs',
  description: 'Comma-separated Hootsuite social profile IDs or a JSON array.',
  required: true,
})

const optionalSocialProfileIdsProp = Property.ShortText({
  displayName: 'Social Profile IDs',
  description: 'Optional comma-separated Hootsuite social profile IDs or a JSON array.',
  required: false,
})

const stateProp = Property.StaticDropdown({
  displayName: 'Message State',
  required: false,
  options: {
    options: [
      { label: 'Scheduled', value: 'SCHEDULED' },
      { label: 'Submitted', value: 'SUBMITTED' },
      { label: 'Pending Approval', value: 'PENDING_APPROVAL' },
      { label: 'Sent', value: 'SENT' },
      { label: 'Send Failed Permanently', value: 'SEND_FAILED_PERMANENTLY' },
      { label: 'Rejected', value: 'REJECTED' },
    ],
  },
})

const datatypeProp = Property.StaticDropdown({
  displayName: 'Datatype',
  required: false,
  defaultValue: 'ORGANIC',
  options: {
    options: [
      { label: 'Organic', value: 'ORGANIC' },
      { label: 'Paid', value: 'PAID' },
    ],
  },
})

const networkIdProp = Property.StaticDropdown({
  displayName: 'Network ID',
  required: true,
  options: {
    options: [
      { label: 'Facebook Page', value: 'FACEBOOKPAGE' },
      { label: 'X / Twitter', value: 'TWITTER' },
      { label: 'Instagram Business', value: 'INSTAGRAMBUSINESS' },
      { label: 'TikTok Business', value: 'TIKTOKBUSINESS' },
      { label: 'YouTube Channel', value: 'YOUTUBECHANNEL' },
      { label: 'Pinterest', value: 'PINTEREST' },
      { label: 'Threads', value: 'THREADS' },
    ],
  },
})

const adEntityCollectionProp = Property.StaticDropdown({
  displayName: 'Paid Entity Collection',
  required: true,
  defaultValue: 'campaigns',
  options: {
    options: [
      { label: 'Campaigns', value: 'campaigns' },
      { label: 'Ad Sets', value: 'adsets' },
      { label: 'Ads', value: 'ads' },
    ],
  },
})

const adAccountTypeProp = Property.StaticDropdown({
  displayName: 'Ad Account Type',
  required: true,
  options: {
    options: [
      { label: 'Facebook', value: 'FACEBOOK' },
      { label: 'X / Twitter', value: 'TWITTER' },
    ],
  },
})

const reviewerTypeProp = Property.StaticDropdown({
  displayName: 'Reviewer Type',
  required: false,
  defaultValue: 'EXTERNAL',
  options: {
    options: [
      { label: 'External', value: 'EXTERNAL' },
      { label: 'Member', value: 'MEMBER' },
    ],
  },
})

const messageIdProp = Property.ShortText({ displayName: 'Message ID', required: true })
const mediaIdProp = Property.ShortText({ displayName: 'Media ID', required: true })
const memberIdProp = Property.ShortText({ displayName: 'Member ID', required: true })
const organizationIdProp = Property.ShortText({ displayName: 'Organization ID', required: true })
const teamIdProp = Property.ShortText({ displayName: 'Team ID', required: true })
const queryProp = Property.Json({ displayName: 'Query JSON', description: 'Optional extra query parameters from the current Hootsuite API.', required: false })
const additionalFieldsProp = Property.Json({ displayName: 'Additional Fields JSON', description: 'Optional extra request fields from the current Hootsuite API.', required: false })

function dateFilter(since: unknown, until: unknown): JsonObject {
  const value = clean({ since, until })
  return Object.keys(value).length > 0 ? { timespan: value } : {}
}

function profileIdFilter(value: unknown): JsonObject {
  const profileIds = stringList(value, 'Profile IDs')
  if (!profileIds || profileIds.length === 0) throw new Error('At least one Profile ID is required.')
  if (profileIds.length > 10) throw new Error('Hootsuite Analytics supports at most 10 profile IDs per request.')
  return profileIds.length === 1 ? { eq: profileIds[0] } : { in: profileIds }
}

function analyticsQuery(props: JsonObject): JsonObject {
  return clean({
    datatype: props.datatype,
    networkId: props.networkId,
    cursor: props.cursor,
    limit: numberValue(props.limit, 10, 1, 100),
  })
}

function organicAnalyticsBody(props: JsonObject): JsonObject {
  return {
    filters: clean({
      ...jsonObject(props.filters, 'Filters JSON'),
      profileId: profileIdFilter(props.profileIds),
      reportingPeriod: dateFilter(props.reportingSince, props.reportingUntil),
      lastModified: dateFilter(props.lastModifiedSince, props.lastModifiedUntil),
    }),
  }
}

function adAccountsFilter(props: JsonObject): unknown[] {
  const explicit = jsonArray(props.adAccounts, 'Ad Accounts JSON')
  if (explicit.length > 0) return explicit
  if (!hasValue(props.adAccountId) || !hasValue(props.organizationId)) {
    throw new Error('Either Ad Accounts JSON or both Ad Account ID and Organization ID are required.')
  }
  return [{ adAccountId: props.adAccountId, organizationId: props.organizationId }]
}

function paidAnalyticsQuery(props: JsonObject): JsonObject {
  return clean({
    datatype: props.datatype,
    adAccountType: props.adAccountType,
    cursor: props.cursor,
    limit: numberValue(props.limit, 10, 1, 100),
  })
}

function paidAnalyticsBody(props: JsonObject): JsonObject {
  return {
    filters: clean({
      ...jsonObject(props.filters, 'Filters JSON'),
      adAccounts: adAccountsFilter(props),
      reportingPeriod: dateFilter(props.reportingSince, props.reportingUntil),
      lastModified: dateFilter(props.lastModifiedSince, props.lastModifiedUntil),
    }),
  }
}

function organicAnalyticsProps(): PropertyMap {
  return {
    profileIds: Property.ShortText({ displayName: 'Profile IDs', description: 'One Hootsuite profile ID, comma-separated IDs, or a JSON array. Analytics allows at most 10.', required: true }),
    networkId: networkIdProp,
    datatype: datatypeProp,
    reportingSince: Property.ShortText({ displayName: 'Reporting Since', description: 'YYYY-MM-DD reporting period start. Hootsuite allows up to two years back.', required: false }),
    reportingUntil: Property.ShortText({ displayName: 'Reporting Until', description: 'YYYY-MM-DD reporting period end.', required: false }),
    lastModifiedSince: Property.ShortText({ displayName: 'Last Modified Since', description: 'YYYY-MM-DD last-modified start. Hootsuite allows at most 30 days back.', required: false }),
    lastModifiedUntil: Property.ShortText({ displayName: 'Last Modified Until', description: 'YYYY-MM-DD last-modified end.', required: false }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum page size. Hootsuite allows up to 100.', required: false, defaultValue: 10 }),
    filters: Property.Json({ displayName: 'Additional Filters JSON', description: 'Optional extra Analytics RequestFilters fields.', required: false }),
  }
}

function paidAnalyticsProps(collectionRequired = false): PropertyMap {
  return {
    ...(collectionRequired ? { adEntityCollection: adEntityCollectionProp } : {}),
    adAccountType: adAccountTypeProp,
    adAccountId: Property.ShortText({ displayName: 'Ad Account ID', description: 'Internal Hootsuite ad account ID. Required if Ad Accounts JSON is omitted.', required: false }),
    organizationId: Property.ShortText({ displayName: 'Organization ID', description: 'Required if Ad Accounts JSON is omitted.', required: false }),
    adAccounts: Property.Json({ displayName: 'Ad Accounts JSON', description: 'Optional array of { "adAccountId": "...", "organizationId": "..." } objects.', required: false }),
    datatype: datatypeProp,
    reportingSince: Property.ShortText({ displayName: 'Reporting Since', description: 'YYYY-MM-DD reporting period start.', required: false }),
    reportingUntil: Property.ShortText({ displayName: 'Reporting Until', description: 'YYYY-MM-DD reporting period end.', required: false }),
    lastModifiedSince: Property.ShortText({ displayName: 'Last Modified Since', description: 'YYYY-MM-DD last-modified start.', required: false }),
    lastModifiedUntil: Property.ShortText({ displayName: 'Last Modified Until', description: 'YYYY-MM-DD last-modified end.', required: false }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum page size. Hootsuite allows up to 100.', required: false, defaultValue: 10 }),
    filters: Property.Json({ displayName: 'Additional Filters JSON', description: 'Optional extra Analytics AdRequestFilters fields.', required: false }),
  }
}

function messageProps(scheduledRequired = false): PropertyMap {
  return {
    socialProfileIds: socialProfileIdsProp,
    text: Property.LongText({ displayName: 'Post Text', description: 'Text content for the outbound social message.', required: true }),
    scheduledSendTime: Property.DateTime({
      displayName: 'Scheduled Send Time',
      description: 'UTC publish time. Hootsuite requires ISO-8601 and scheduled posts must end with Z.',
      required: scheduledRequired,
    }),
    emailNotification: Property.Checkbox({ displayName: 'Email Notification', description: 'Send an email notification when the message is published.', required: false, defaultValue: false }),
    mediaIds: Property.ShortText({ displayName: 'Media IDs', description: 'Comma-separated media IDs returned by Hootsuite media upload.', required: false }),
    thumbnailMediaId: Property.ShortText({ displayName: 'Thumbnail Media ID', description: 'Optional thumbnail media ID for attached video media.', required: false }),
    facebookVideoTitle: Property.ShortText({ displayName: 'Facebook Video Title', required: false }),
    facebookVideoCategory: Property.StaticDropdown({
      displayName: 'Facebook Video Category',
      required: false,
      options: {
        options: [
          'BEAUTY_FASHION', 'BUSINESS', 'CARS_TRUCKS', 'COMEDY', 'CUTE_ANIMALS', 'ENTERTAINMENT', 'FAMILY',
          'FOOD_HEALTH', 'HOME', 'LIFESTYLE', 'MUSIC', 'NEWS', 'POLITICS', 'SCIENCE', 'SPORTS', 'TECHNOLOGY',
          'VIDEO_GAMING', 'OTHER',
        ].map(value => ({ label: value.replace(/_/g, ' '), value })),
      },
    }),
    mediaUrls: Property.LongText({ displayName: 'Ow.ly Media URLs', description: 'Comma-separated ow.ly media URLs if you already have Hootsuite media URLs.', required: false }),
    tags: Property.ShortText({ displayName: 'Tags', description: 'Comma-separated Hootsuite message tags.', required: false }),
    webhookUrls: Property.LongText({ displayName: 'State Webhook URLs', description: 'Comma-separated URLs Hootsuite should call when the message state changes.', required: false }),
    media: Property.Json({ displayName: 'Media JSON', description: 'Optional full media array. Overrides Media IDs when provided.', required: false }),
    location: Property.Json({ displayName: 'Location JSON', description: 'Optional latitude/longitude object.', required: false }),
    privacy: Property.Json({ displayName: 'Privacy JSON', required: false }),
    targeting: Property.Json({ displayName: 'Targeting JSON', required: false }),
    extendedInfo: Property.Json({ displayName: 'Extended Info JSON', description: 'Optional Pinterest extendedInfo array.', required: false }),
    additionalFields: additionalFieldsProp,
  }
}

function simpleGetAction(config: {
  name: string
  displayName: string
  description: string
  props?: PropertyMap
  path: (props: JsonObject) => string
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
      return hootsuiteRequest(context.auth, config.path(props), { query: config.query?.(props) })
    },
  })
}

const getAuthenticatedMember = simpleGetAction({
  name: 'get_authenticated_member',
  displayName: 'Get Authenticated Member',
  description: 'Retrieve the Hootsuite member connected to this OAuth account.',
  path: () => '/me',
})

const listMyOrganizations = simpleGetAction({
  name: 'list_my_organizations',
  displayName: 'List My Organizations',
  description: 'List organizations available to the authenticated Hootsuite member.',
  path: () => '/me/organizations',
})

const listMySocialProfiles = simpleGetAction({
  name: 'list_my_social_profiles',
  displayName: 'List My Social Profiles',
  description: 'List social profiles available to the authenticated Hootsuite member.',
  path: () => '/me/socialProfiles',
})

const listMyAdAccounts = simpleGetAction({
  name: 'list_my_ad_accounts',
  displayName: 'List My Ad Accounts',
  description: 'List ad accounts for an organization available to the authenticated member.',
  props: { organizationId: organizationIdProp },
  path: () => '/me/adAccounts',
  query: props => ({ organization_id: props.organizationId }),
})

const listSocialProfiles = simpleGetAction({
  name: 'list_social_profiles',
  displayName: 'List Social Profiles',
  description: 'Retrieve Hootsuite social profiles available to the connection.',
  path: () => '/socialProfiles',
})

const getSocialProfile = simpleGetAction({
  name: 'get_social_profile',
  displayName: 'Get Social Profile',
  description: 'Retrieve a Hootsuite social profile by ID.',
  props: { socialProfileId: Property.ShortText({ displayName: 'Social Profile ID', required: true }) },
  path: props => `/socialProfiles/${requiredSegment(props.socialProfileId, 'Social Profile ID')}`,
})

const listSocialProfileTeams = simpleGetAction({
  name: 'list_social_profile_teams',
  displayName: 'List Social Profile Teams',
  description: 'List teams that have access to a Hootsuite social profile.',
  props: { socialProfileId: Property.ShortText({ displayName: 'Social Profile ID', required: true }) },
  path: props => `/socialProfiles/${requiredSegment(props.socialProfileId, 'Social Profile ID')}/teams`,
})

const listMessages = createAction({
  name: 'list_messages',
  displayName: 'List Messages',
  description: 'Retrieve outbound Hootsuite messages in a date window, optionally filtered by state and social profile.',
  requireAuth: true,
  props: {
    startTime: Property.DateTime({ displayName: 'Start Time', required: true }),
    endTime: Property.DateTime({ displayName: 'End Time', description: 'Must be no later than four weeks after Start Time.', required: true }),
    state: stateProp,
    socialProfileIds: optionalSocialProfileIdsProp,
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum page size. Hootsuite allows up to 100.', required: false, defaultValue: 50 }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    includeUnscheduledReviewMsgs: Property.Checkbox({ displayName: 'Include Unscheduled Review Messages', required: false, defaultValue: false }),
    query: queryProp,
  },
  async run(context) {
    return hootsuiteRequest(context.auth, '/messages', { query: messageListQuery(context.propsValue as JsonObject) })
  },
})

const createMessage = createAction({
  name: 'create_message',
  displayName: 'Create Message',
  description: 'Create a Hootsuite outbound social message. Include Scheduled Send Time to schedule, or omit it to post immediately where allowed.',
  requireAuth: true,
  props: messageProps(false),
  async run(context) {
    return hootsuiteRequest(context.auth, '/messages', { method: 'POST', body: messageBody(context.propsValue as JsonObject) })
  },
})

const scheduleMessage = createAction({
  name: 'schedule_message',
  displayName: 'Schedule Message',
  description: 'Schedule a Hootsuite social post for a future UTC time.',
  requireAuth: true,
  props: messageProps(true),
  async run(context) {
    return hootsuiteRequest(context.auth, '/messages', { method: 'POST', body: messageBody(context.propsValue as JsonObject) })
  },
})

const publishMessageNow = createAction({
  name: 'publish_message_now',
  displayName: 'Publish Message Now',
  description: 'Create a Hootsuite message for immediate publishing where the target networks allow it.',
  requireAuth: true,
  props: messageProps(false),
  async run(context) {
    const props = context.propsValue as JsonObject
    return hootsuiteRequest(context.auth, '/messages', { method: 'POST', body: messageBody({ ...props, scheduledSendTime: undefined }) })
  },
})

const getMessage = simpleGetAction({
  name: 'get_message',
  displayName: 'Get Message',
  description: 'Retrieve a Hootsuite message by ID.',
  props: { messageId: messageIdProp },
  path: props => `/messages/${requiredSegment(props.messageId, 'Message ID')}`,
})

const deleteMessage = createAction({
  name: 'delete_message',
  displayName: 'Delete Message',
  description: 'Delete a Hootsuite message. Hootsuite only allows messages in deletable states such as scheduled posts.',
  requireAuth: true,
  props: {
    messageId: messageIdProp,
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', description: 'Required because this permanently deletes the Hootsuite message when allowed by Hootsuite.', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.confirmDelete !== true) throw new Error('Set Confirm Delete to true to delete a Hootsuite message.')
    return hootsuiteRequest(context.auth, `/messages/${requiredSegment(props.messageId, 'Message ID')}`, { method: 'DELETE' })
  },
})

const approveMessage = createAction({
  name: 'approve_message',
  displayName: 'Approve Message',
  description: 'Approve a Hootsuite message that is pending review at the provided sequence number.',
  requireAuth: true,
  props: {
    messageId: messageIdProp,
    sequenceNumber: Property.Number({ displayName: 'Sequence Number', required: true }),
    reviewerType: reviewerTypeProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return hootsuiteRequest(context.auth, `/messages/${requiredSegment(props.messageId, 'Message ID')}/approve`, {
      method: 'POST',
      body: clean({ sequenceNumber: props.sequenceNumber, reviewerType: props.reviewerType }),
    })
  },
})

const rejectMessage = createAction({
  name: 'reject_message',
  displayName: 'Reject Message',
  description: 'Reject a Hootsuite message that is pending review at the provided sequence number.',
  requireAuth: true,
  props: {
    messageId: messageIdProp,
    sequenceNumber: Property.Number({ displayName: 'Sequence Number', required: true }),
    reason: Property.LongText({ displayName: 'Reason', required: true }),
    reviewerType: reviewerTypeProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return hootsuiteRequest(context.auth, `/messages/${requiredSegment(props.messageId, 'Message ID')}/reject`, {
      method: 'POST',
      body: clean({ sequenceNumber: props.sequenceNumber, reason: props.reason, reviewerType: props.reviewerType }),
    })
  },
})

const getMessageHistory = simpleGetAction({
  name: 'get_message_history',
  displayName: 'Get Message History',
  description: 'Retrieve Hootsuite review history for a message.',
  props: { messageId: messageIdProp },
  path: props => `/messages/${requiredSegment(props.messageId, 'Message ID')}/history`,
})

const getComment = simpleGetAction({
  name: 'get_comment',
  displayName: 'Get Comment',
  description: 'Retrieve a Hootsuite comment by ID.',
  props: { commentId: Property.ShortText({ displayName: 'Comment ID', required: true }) },
  path: props => `/comments/${requiredSegment(props.commentId, 'Comment ID')}`,
})

const approveComment = createAction({
  name: 'approve_comment',
  displayName: 'Approve Comment',
  description: 'Approve a Hootsuite comment that is pending review at the provided sequence number.',
  requireAuth: true,
  props: {
    commentId: Property.ShortText({ displayName: 'Comment ID', required: true }),
    sequenceNumber: Property.Number({ displayName: 'Sequence Number', required: true }),
    reviewerType: reviewerTypeProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return hootsuiteRequest(context.auth, `/comments/${requiredSegment(props.commentId, 'Comment ID')}/approve`, {
      method: 'POST',
      body: clean({ sequenceNumber: props.sequenceNumber, reviewerType: props.reviewerType }),
    })
  },
})

const rejectComment = createAction({
  name: 'reject_comment',
  displayName: 'Reject Comment',
  description: 'Reject a Hootsuite comment that is pending review at the provided sequence number.',
  requireAuth: true,
  props: {
    commentId: Property.ShortText({ displayName: 'Comment ID', required: true }),
    sequenceNumber: Property.Number({ displayName: 'Sequence Number', required: true }),
    reason: Property.LongText({ displayName: 'Reason', required: true }),
    reviewerType: reviewerTypeProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return hootsuiteRequest(context.auth, `/comments/${requiredSegment(props.commentId, 'Comment ID')}/reject`, {
      method: 'POST',
      body: clean({ sequenceNumber: props.sequenceNumber, reason: props.reason, reviewerType: props.reviewerType }),
    })
  },
})

const createMediaUploadUrl = createAction({
  name: 'create_media_upload_url',
  displayName: 'Create Media Upload URL',
  description: 'Create a signed S3 upload URL and media ID for Hootsuite media.',
  requireAuth: true,
  props: {
    mimeType: Property.StaticDropdown({
      displayName: 'MIME Type',
      required: true,
      options: { options: ['video/mp4', 'video/quicktime', 'image/gif', 'image/jpeg', 'image/jpg', 'image/png'].map(value => ({ label: value, value })) },
    }),
    sizeBytes: Property.Number({ displayName: 'Size Bytes', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return hootsuiteRequest(context.auth, '/media', { method: 'POST', body: clean({ mimeType: props.mimeType, sizeBytes: props.sizeBytes }) })
  },
})

const uploadMediaFile = createAction({
  name: 'upload_media_file',
  displayName: 'Upload Media File',
  description: 'Upload a file to the signed S3 upload URL returned by Create Media Upload URL.',
  requireAuth: true,
  props: {
    uploadUrl: Property.LongText({ displayName: 'Upload URL', description: 'The signed S3 uploadUrl returned by Hootsuite.', required: true }),
    file: Property.File({ displayName: 'File', required: true }),
    fileName: Property.ShortText({ displayName: 'Filename', required: false }),
    mimeType: Property.ShortText({ displayName: 'MIME Type Override', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return uploadToSignedUrl(props.uploadUrl, props.file, props.fileName, props.mimeType)
  },
})

const createAndUploadMedia = createAction({
  name: 'create_and_upload_media',
  displayName: 'Create And Upload Media',
  description: 'Resolve a file, create a Hootsuite media upload URL, upload the bytes, and optionally fetch processing status.',
  requireAuth: true,
  props: {
    file: Property.File({ displayName: 'File', description: 'File URL, data URL, base64 payload, Blob, or inline file object.', required: true }),
    fileName: Property.ShortText({ displayName: 'Filename', required: false }),
    mimeType: Property.ShortText({ displayName: 'MIME Type Override', description: 'Defaults to the resolved file MIME type.', required: false }),
    fetchStatus: Property.Checkbox({ displayName: 'Fetch Status After Upload', required: false, defaultValue: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const resolved = await resolveFileInput(props.file, {
      defaultFilename: String(props.fileName || 'hootsuite-media'),
      defaultMimeType: typeof props.mimeType === 'string' && props.mimeType ? props.mimeType : 'application/octet-stream',
    })
    const mimeType = typeof props.mimeType === 'string' && props.mimeType.trim() ? props.mimeType.trim() : resolved.mimeType
    const media = await hootsuiteRequest<JsonObject>(context.auth, '/media', {
      method: 'POST',
      body: { mimeType, sizeBytes: resolved.bytes.byteLength },
    })
    const data = isObject(media.data) ? media.data : media
    const uploadUrl = data.uploadUrl
    const id = data.id
    const upload = await uploadToSignedUrl(uploadUrl, { base64: resolved.base64, filename: resolved.filename, mimeType }, resolved.filename, mimeType)
    const status = props.fetchStatus && id ? await hootsuiteRequest(context.auth, `/media/${requiredSegment(id, 'Media ID')}`) : undefined
    return clean({ media, upload, status })
  },
})

const getMediaUploadStatus = simpleGetAction({
  name: 'get_media_upload_status',
  displayName: 'Get Media Upload Status',
  description: 'Retrieve media processing state and download URL details for a Hootsuite media ID.',
  props: { mediaId: mediaIdProp },
  path: props => `/media/${requiredSegment(props.mediaId, 'Media ID')}`,
})

const downloadProcessedMedia = createAction({
  name: 'download_processed_media',
  displayName: 'Download Processed Media',
  description: 'Fetch the processed media download URL from Hootsuite, then download it as base64 within a byte limit.',
  requireAuth: true,
  props: {
    mediaId: mediaIdProp,
    maxBytes: Property.Number({ displayName: 'Max Bytes', required: false, defaultValue: DEFAULT_MEDIA_MAX_BYTES }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const status = await hootsuiteRequest<JsonObject>(context.auth, `/media/${requiredSegment(props.mediaId, 'Media ID')}`)
    const data = isObject(status.data) ? status.data : status
    if (data.state && data.state !== 'READY') throw new Error(`Hootsuite media is not ready. Current state: ${data.state}`)
    if (!data.downloadUrl) throw new Error('Hootsuite media status did not include a downloadUrl.')
    const file = await downloadSignedMedia(data.downloadUrl, props.maxBytes)
    return { status, file }
  },
})

const getMember = simpleGetAction({
  name: 'get_member',
  displayName: 'Get Member',
  description: 'Retrieve a Hootsuite member by ID.',
  props: { memberId: memberIdProp },
  path: props => `/members/${requiredSegment(props.memberId, 'Member ID')}`,
})

const createMember = createAction({
  name: 'create_member',
  displayName: 'Create Member',
  description: 'Invite or create a Hootsuite member and add them to one or more organizations.',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email', required: true }),
    fullName: Property.ShortText({ displayName: 'Full Name', required: true }),
    organizationIds: Property.ShortText({ displayName: 'Organization IDs', description: 'Comma-separated numeric organization IDs or a JSON array.', required: true }),
    bio: Property.LongText({ displayName: 'Bio', required: false }),
    companyName: Property.ShortText({ displayName: 'Company Name', required: false }),
    language: Property.StaticDropdown({
      displayName: 'Language',
      required: false,
      options: { options: ['en', 'ja', 'fr', 'it', 'es', 'de', 'pt_BR', 'pl', 'id', 'zh_CN', 'zh_HK', 'zh_TW', 'nl', 'ko', 'ar', 'ru', 'th', 'tr'].map(value => ({ label: value, value })) },
    }),
    timezone: Property.ShortText({ displayName: 'Timezone', description: 'Example: America/Vancouver.', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return hootsuiteRequest(context.auth, '/members', {
      method: 'POST',
      body: mergeAdditional({
        email: props.email,
        fullName: props.fullName,
        organizationIds: numberList(props.organizationIds, 'Organization IDs'),
        bio: props.bio,
        companyName: props.companyName,
        language: props.language,
        timezone: props.timezone,
      }, props.additionalFields),
    })
  },
})

const listMemberOrganizations = simpleGetAction({
  name: 'list_member_organizations',
  displayName: 'List Member Organizations',
  description: 'List organizations that a Hootsuite member belongs to.',
  props: { memberId: memberIdProp },
  path: props => `/members/${requiredSegment(props.memberId, 'Member ID')}/organizations`,
})

const listOrganizationMembers = simpleGetAction({
  name: 'list_organization_members',
  displayName: 'List Organization Members',
  description: 'List members in a Hootsuite organization.',
  props: { organizationId: organizationIdProp },
  path: props => `/organizations/${requiredSegment(props.organizationId, 'Organization ID')}/members`,
})

const removeOrganizationMember = createAction({
  name: 'remove_organization_member',
  displayName: 'Remove Organization Member',
  description: 'Remove a member from a Hootsuite organization.',
  requireAuth: true,
  props: {
    organizationId: organizationIdProp,
    memberId: memberIdProp,
    confirmRemove: Property.Checkbox({ displayName: 'Confirm Remove', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.confirmRemove !== true) throw new Error('Set Confirm Remove to true to remove this member from the organization.')
    return hootsuiteRequest(context.auth, `/organizations/${requiredSegment(props.organizationId, 'Organization ID')}/members/${requiredSegment(props.memberId, 'Member ID')}`, { method: 'DELETE' })
  },
})

const getOrganizationMemberPermissions = simpleGetAction({
  name: 'get_organization_member_permissions',
  displayName: 'Get Organization Member Permissions',
  description: 'Retrieve organization-level permissions for a Hootsuite organization member.',
  props: { organizationId: organizationIdProp, memberId: memberIdProp },
  path: props => `/organizations/${requiredSegment(props.organizationId, 'Organization ID')}/members/${requiredSegment(props.memberId, 'Member ID')}/permissions`,
})

const listOrganizationMemberTeams = simpleGetAction({
  name: 'list_organization_member_teams',
  displayName: 'List Organization Member Teams',
  description: 'List teams that a member belongs to in a Hootsuite organization.',
  props: { organizationId: organizationIdProp, memberId: memberIdProp },
  path: props => `/organizations/${requiredSegment(props.organizationId, 'Organization ID')}/members/${requiredSegment(props.memberId, 'Member ID')}/teams`,
})

const listOrganizationMemberSocialProfiles = simpleGetAction({
  name: 'list_organization_member_social_profiles',
  displayName: 'List Organization Member Social Profiles',
  description: 'List social profiles that a member can access in a Hootsuite organization.',
  props: { organizationId: organizationIdProp, memberId: memberIdProp },
  path: props => `/organizations/${requiredSegment(props.organizationId, 'Organization ID')}/members/${requiredSegment(props.memberId, 'Member ID')}/socialProfiles`,
})

const getOrganizationMemberSocialProfilePermissions = simpleGetAction({
  name: 'get_organization_member_social_profile_permissions',
  displayName: 'Get Member Social Profile Permissions',
  description: 'Retrieve a member’s permissions for one social profile in a Hootsuite organization.',
  props: {
    organizationId: organizationIdProp,
    memberId: memberIdProp,
    socialProfileId: Property.ShortText({ displayName: 'Social Profile ID', required: true }),
  },
  path: props => `/organizations/${requiredSegment(props.organizationId, 'Organization ID')}/members/${requiredSegment(props.memberId, 'Member ID')}/socialProfiles/${requiredSegment(props.socialProfileId, 'Social Profile ID')}/permissions`,
})

const listOrganizationTeams = simpleGetAction({
  name: 'list_organization_teams',
  displayName: 'List Organization Teams',
  description: 'List teams in a Hootsuite organization.',
  props: { organizationId: organizationIdProp },
  path: props => `/organizations/${requiredSegment(props.organizationId, 'Organization ID')}/teams`,
})

const createOrganizationTeam = createAction({
  name: 'create_organization_team',
  displayName: 'Create Organization Team',
  description: 'Create a Hootsuite team inside an organization.',
  requireAuth: true,
  props: {
    organizationId: organizationIdProp,
    teamName: Property.ShortText({ displayName: 'Team Name', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return hootsuiteRequest(context.auth, `/organizations/${requiredSegment(props.organizationId, 'Organization ID')}/teams`, {
      method: 'POST',
      body: { teamName: props.teamName },
    })
  },
})

const getTeam = simpleGetAction({
  name: 'get_team',
  displayName: 'Get Team',
  description: 'Retrieve a Hootsuite team by ID.',
  props: { teamId: teamIdProp },
  path: props => `/teams/${requiredSegment(props.teamId, 'Team ID')}`,
})

const listTeamMembers = simpleGetAction({
  name: 'list_team_members',
  displayName: 'List Team Members',
  description: 'List members of a Hootsuite organization team.',
  props: { organizationId: organizationIdProp, teamId: teamIdProp },
  path: props => `/organizations/${requiredSegment(props.organizationId, 'Organization ID')}/teams/${requiredSegment(props.teamId, 'Team ID')}/members`,
})

const addMemberToTeam = createAction({
  name: 'add_member_to_team',
  displayName: 'Add Member To Team',
  description: 'Add an organization member to a Hootsuite team.',
  requireAuth: true,
  props: {
    organizationId: organizationIdProp,
    teamId: teamIdProp,
    memberId: memberIdProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return hootsuiteRequest(context.auth, `/organizations/${requiredSegment(props.organizationId, 'Organization ID')}/teams/${requiredSegment(props.teamId, 'Team ID')}/members/${requiredSegment(props.memberId, 'Member ID')}`, { method: 'POST', body: {} })
  },
})

const getTeamMemberPermissions = simpleGetAction({
  name: 'get_team_member_permissions',
  displayName: 'Get Team Member Permissions',
  description: 'Retrieve a Hootsuite team member’s team-level permissions.',
  props: { organizationId: organizationIdProp, teamId: teamIdProp, memberId: memberIdProp },
  path: props => `/organizations/${requiredSegment(props.organizationId, 'Organization ID')}/teams/${requiredSegment(props.teamId, 'Team ID')}/members/${requiredSegment(props.memberId, 'Member ID')}/permissions`,
})

const listTeamSocialProfiles = simpleGetAction({
  name: 'list_team_social_profiles',
  displayName: 'List Team Social Profiles',
  description: 'List social profiles assigned to a Hootsuite organization team.',
  props: { organizationId: organizationIdProp, teamId: teamIdProp },
  path: props => `/organizations/${requiredSegment(props.organizationId, 'Organization ID')}/teams/${requiredSegment(props.teamId, 'Team ID')}/socialProfiles`,
})

const listPostAnalytics = createAction({
  name: 'list_post_analytics',
  displayName: 'List Post Analytics',
  description: 'Fetch published Hootsuite posts and lifetime metrics for a profile and social network using the Analytics API.',
  requireAuth: true,
  props: organicAnalyticsProps(),
  async run(context) {
    const props = context.propsValue as JsonObject
    return hootsuiteRequest(context.auth, '/analytics/posts', {
      method: 'POST',
      query: analyticsQuery(props),
      body: organicAnalyticsBody(props),
    })
  },
})

const listProfileMetrics = createAction({
  name: 'list_profile_metrics',
  displayName: 'List Profile Metrics',
  description: 'Fetch daily Hootsuite profile analytics metrics for a profile and social network.',
  requireAuth: true,
  props: organicAnalyticsProps(),
  async run(context) {
    const props = context.propsValue as JsonObject
    return hootsuiteRequest(context.auth, '/analytics/profiles', {
      method: 'POST',
      query: analyticsQuery(props),
      body: organicAnalyticsBody(props),
    })
  },
})

function paidAnalyticsAction(config: { name: string; displayName: string; description: string; collection: 'campaigns' | 'adsets' | 'ads' }) {
  return createAction({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    requireAuth: true,
    props: paidAnalyticsProps(false),
    async run(context) {
      const props = context.propsValue as JsonObject
      return hootsuiteRequest(context.auth, `/analytics/paid/${config.collection}`, {
        method: 'POST',
        query: paidAnalyticsQuery(props),
        body: paidAnalyticsBody(props),
      })
    },
  })
}

const listPaidCampaigns = paidAnalyticsAction({
  name: 'list_paid_campaigns',
  displayName: 'List Paid Campaigns',
  description: 'List Hootsuite paid campaign entities for Facebook or X/Twitter ad accounts.',
  collection: 'campaigns',
})

const listPaidAdsets = paidAnalyticsAction({
  name: 'list_paid_adsets',
  displayName: 'List Paid Ad Sets',
  description: 'List Hootsuite paid ad set/ad group entities for Facebook or X/Twitter ad accounts.',
  collection: 'adsets',
})

const listPaidAds = paidAnalyticsAction({
  name: 'list_paid_ads',
  displayName: 'List Paid Ads',
  description: 'List Hootsuite paid ad entities for Facebook or X/Twitter ad accounts.',
  collection: 'ads',
})

const listPaidMetrics = createAction({
  name: 'list_paid_metrics',
  displayName: 'List Paid Metrics',
  description: 'Fetch daily paid metrics for Hootsuite paid campaigns, ad sets, or ads.',
  requireAuth: true,
  props: paidAnalyticsProps(true),
  async run(context) {
    const props = context.propsValue as JsonObject
    return hootsuiteRequest(context.auth, `/analytics/paid/${requiredSegment(props.adEntityCollection, 'Paid Entity Collection')}/metrics`, {
      method: 'POST',
      query: paidAnalyticsQuery(props),
      body: paidAnalyticsBody(props),
    })
  },
})

const customApiCall = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a bounded Hootsuite REST API call under https://platform.hootsuite.com/v1 using the OAuth connection.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: ['GET', 'POST', 'DELETE'].map(value => ({ label: value, value })) },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'Relative path under /v1, such as /messages, or a full platform.hootsuite.com/v1 URL.', required: true }),
    query: queryProp,
    body: Property.Json({ displayName: 'Body JSON', required: false }),
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Mutation', description: 'Required for POST and DELETE custom calls.', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const method = String(props.method || 'GET') as HootsuiteMethod
    if (method !== 'GET' && props.confirmMutation !== true) throw new Error('Set Confirm Mutation to true for Hootsuite custom mutation calls.')
    return hootsuiteRequest(context.auth, String(props.path), {
      method,
      query: jsonObject(props.query, 'Query JSON'),
      body: method === 'GET' ? undefined : jsonObject(props.body, 'Body JSON'),
    })
  },
})

function newMessageTrigger(config: {
  name: string
  displayName: string
  description: string
  state?: string
  storeKey: string
  sampleData: JsonObject
}) {
  return createTrigger({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: {
      ...(config.state ? {} : { state: stateProp }),
      socialProfileIds: optionalSocialProfileIdsProp,
      lookbackDays: Property.Number({ displayName: 'Lookback Days', description: 'Hootsuite message queries are capped at 4 weeks, so this is capped at 28.', required: false, defaultValue: 7 }),
      includeUnscheduledReviewMsgs: Property.Checkbox({ displayName: 'Include Unscheduled Review Messages', required: false, defaultValue: false }),
      maxPages: Property.Number({ displayName: 'Max Pages', description: 'Maximum 100-item pages to scan on each poll.', required: false, defaultValue: 3 }),
    },
    sampleData: config.sampleData,
    async onEnable(context) {
      const messages = await listMessagesForTrigger(context.auth, context.propsValue as JsonObject, config.state)
      await context.store.put(config.storeKey, JSON.stringify(messages.map(messageId).filter(Boolean)))
    },
    async onDisable(context) {
      await context.store.delete(config.storeKey)
    },
    async run(context) {
      const messages = await listMessagesForTrigger(context.auth, context.propsValue as JsonObject, config.state)
      const seen = new Set(readStringArray(await context.store.get(config.storeKey)))
      const fresh = messages.filter(item => {
        const id = messageId(item)
        return id ? !seen.has(id) : false
      })
      const next = new Set<string>(Array.from(seen))
      for (const id of messages.map(messageId).filter(Boolean) as string[]) next.add(id)
      await context.store.put(config.storeKey, JSON.stringify(Array.from(next).slice(-2000)))
      return fresh
    },
  })
}

const newMessage = newMessageTrigger({
  name: 'new_message',
  displayName: 'New Message',
  description: 'Triggers when a new Hootsuite outbound message appears after the initial baseline.',
  storeKey: 'hootsuiteMessageIds',
  sampleData: { id: '4138476039', state: 'SCHEDULED', text: 'Launch post', scheduledSendTime: '2026-07-01T14:00:00Z' },
})

const newScheduledMessage = newMessageTrigger({
  name: 'new_scheduled_message',
  displayName: 'New Scheduled Message',
  description: 'Triggers when a Hootsuite message enters the SCHEDULED state after the initial baseline.',
  state: 'SCHEDULED',
  storeKey: 'hootsuiteScheduledMessageIds',
  sampleData: { id: '4138476039', state: 'SCHEDULED', text: 'Launch post', scheduledSendTime: '2026-07-01T14:00:00Z' },
})

const newPublishedMessage = newMessageTrigger({
  name: 'new_published_message',
  displayName: 'New Published Message',
  description: 'Triggers when a Hootsuite message reaches the SENT state after the initial baseline.',
  state: 'SENT',
  storeKey: 'hootsuitePublishedMessageIds',
  sampleData: { id: '4138476040', state: 'SENT', text: 'Published post', postUrl: 'https://www.linkedin.com/feed/update/example' },
})

const newPendingApprovalMessage = newMessageTrigger({
  name: 'new_pending_approval_message',
  displayName: 'New Pending Approval Message',
  description: 'Triggers when a Hootsuite message enters the PENDING_APPROVAL state after the initial baseline.',
  state: 'PENDING_APPROVAL',
  storeKey: 'hootsuitePendingApprovalMessageIds',
  sampleData: { id: '4138476041', state: 'PENDING_APPROVAL', sequenceNumber: 3, text: 'Review me' },
})

const newFailedMessage = newMessageTrigger({
  name: 'new_failed_message',
  displayName: 'New Failed Message',
  description: 'Triggers when a Hootsuite message enters the SEND_FAILED_PERMANENTLY state after the initial baseline.',
  state: 'SEND_FAILED_PERMANENTLY',
  storeKey: 'hootsuiteFailedMessageIds',
  sampleData: { id: '4138476042', state: 'SEND_FAILED_PERMANENTLY', text: 'Failed post' },
})

const newRejectedMessage = newMessageTrigger({
  name: 'new_rejected_message',
  displayName: 'New Rejected Message',
  description: 'Triggers when a Hootsuite message enters the REJECTED state after the initial baseline.',
  state: 'REJECTED',
  storeKey: 'hootsuiteRejectedMessageIds',
  sampleData: { id: '4138476043', state: 'REJECTED', sequenceNumber: 4, text: 'Rejected post' },
})

const messageStateChanged = createTrigger({
  name: 'message_state_changed',
  displayName: 'Message State Changed',
  description: 'Triggers when an existing Hootsuite message changes state inside the polling window.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    socialProfileIds: optionalSocialProfileIdsProp,
    lookbackDays: Property.Number({ displayName: 'Lookback Days', required: false, defaultValue: 7 }),
    includeUnscheduledReviewMsgs: Property.Checkbox({ displayName: 'Include Unscheduled Review Messages', required: false, defaultValue: false }),
    maxPages: Property.Number({ displayName: 'Max Pages', required: false, defaultValue: 3 }),
  },
  sampleData: { id: '4138476039', previousState: 'SCHEDULED', state: 'SENT', text: 'Launch post' },
  async onEnable(context) {
    const messages = await listMessagesForTrigger(context.auth, context.propsValue as JsonObject)
    const state: Record<string, string> = {}
    for (const item of messages) {
      const id = messageId(item)
      if (id) state[id] = messageState(item)
    }
    await context.store.put('hootsuiteMessageStateMap', JSON.stringify(state))
  },
  async onDisable(context) {
    await context.store.delete('hootsuiteMessageStateMap')
  },
  async run(context) {
    const previous = readStringMap(await context.store.get('hootsuiteMessageStateMap'))
    const messages = await listMessagesForTrigger(context.auth, context.propsValue as JsonObject)
    const changed: JsonObject[] = []
    const next: Record<string, string> = {}
    for (const item of messages) {
      const id = messageId(item)
      if (!id) continue
      const state = messageState(item)
      next[id] = state
      if (previous[id] !== undefined && previous[id] !== state) {
        changed.push({ ...item, previousState: previous[id], state })
      }
    }
    await context.store.put('hootsuiteMessageStateMap', JSON.stringify(next))
    return changed
  },
})

export const hootsuite = createPiece({
  displayName: 'Hootsuite',
  description: 'Publish and monitor Hootsuite social messages, upload media, manage organizations, teams, members, social profiles, approvals, and comments.',
  auth: PieceAuth.OAuth2({
    displayName: 'Hootsuite OAuth',
    description: 'Connect Hootsuite with OAuth 2.0 authorization code.',
    required: true,
    authUrl: 'https://platform.hootsuite.com/oauth2/auth',
    tokenUrl: 'https://platform.hootsuite.com/oauth2/token',
    scope: ['offline', 'analytics:read'],
  }),
  categories: [PieceCategory.MARKETING, PieceCategory.COMMUNICATION, PieceCategory.BUSINESS_INTELLIGENCE],
  minimumSupportedRelease: '0.36.1',
  logoUrl: 'https://www.hootsuite.com/favicon.ico',
  authors: ['weavz'],
  actions: [
    getAuthenticatedMember,
    listMyOrganizations,
    listMySocialProfiles,
    listMyAdAccounts,
    listSocialProfiles,
    getSocialProfile,
    listSocialProfileTeams,
    listMessages,
    createMessage,
    scheduleMessage,
    publishMessageNow,
    getMessage,
    deleteMessage,
    approveMessage,
    rejectMessage,
    getMessageHistory,
    getComment,
    approveComment,
    rejectComment,
    createMediaUploadUrl,
    uploadMediaFile,
    createAndUploadMedia,
    getMediaUploadStatus,
    downloadProcessedMedia,
    getMember,
    createMember,
    listMemberOrganizations,
    listOrganizationMembers,
    removeOrganizationMember,
    getOrganizationMemberPermissions,
    listOrganizationMemberTeams,
    listOrganizationMemberSocialProfiles,
    getOrganizationMemberSocialProfilePermissions,
    listOrganizationTeams,
    createOrganizationTeam,
    getTeam,
    listTeamMembers,
    addMemberToTeam,
    getTeamMemberPermissions,
    listTeamSocialProfiles,
    listPostAnalytics,
    listProfileMetrics,
    listPaidCampaigns,
    listPaidAdsets,
    listPaidAds,
    listPaidMetrics,
    customApiCall,
  ],
  triggers: [
    newMessage,
    newScheduledMessage,
    newPublishedMessage,
    newPendingApprovalMessage,
    newFailedMessage,
    newRejectedMessage,
    messageStateChanged,
  ],
})
