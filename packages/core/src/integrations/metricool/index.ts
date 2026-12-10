import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { resolveFileInput } from '../file-inputs'

type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
type JsonRecord = Record<string, unknown>
type PropertyMap = Record<string, any>

const API_BASE_URL = 'https://app.metricool.com/api'
const MUTATION_METHODS = new Set<HttpMethod>(['POST', 'PUT', 'PATCH', 'DELETE'])
const DEFAULT_PART_SIZE = 5 * 1024 * 1024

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

function authRecord(auth: unknown): JsonRecord {
  const candidate = isRecord(auth) && isRecord(auth.props) ? auth.props : auth
  if (!isRecord(candidate)) throw new Error('Metricool credentials are required.')
  return candidate
}

function metricoolAuth(auth: unknown): { userToken: string; userId?: string; blogId?: string } {
  const record = authRecord(auth)
  const userToken = record.userToken ?? record.apiKey ?? record.secret_text
  if (typeof userToken !== 'string' || !userToken.trim()) throw new Error('Metricool user token is required.')
  return {
    userToken: userToken.trim(),
    userId: typeof record.userId === 'string' || typeof record.userId === 'number' ? String(record.userId).trim() : undefined,
    blogId: typeof record.blogId === 'string' || typeof record.blogId === 'number' ? String(record.blogId).trim() : undefined,
  }
}

function normalizePath(path: string): string {
  const trimmed = path.trim()
  if (!trimmed) throw new Error('Metricool API path is required.')
  if (/^https?:\/\//i.test(trimmed) && !trimmed.startsWith(API_BASE_URL)) {
    throw new Error(`Metricool API path must be relative to ${API_BASE_URL}.`)
  }
  const withoutBase = trimmed.startsWith(API_BASE_URL) ? trimmed.slice(API_BASE_URL.length) : trimmed
  const normalized = withoutBase.startsWith('/') ? withoutBase : `/${withoutBase}`
  if (normalized.includes('://') || normalized.includes('..')) throw new Error('Metricool API path must be relative and cannot contain traversal.')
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
    if (isRecord(value)) {
      url.searchParams.set(key, JSON.stringify(value))
      continue
    }
    url.searchParams.set(key, String(value))
  }
  return url.toString()
}

function authQuery(auth: unknown, query?: JsonRecord): JsonRecord {
  const credentials = metricoolAuth(auth)
  return cleanObject({
    userId: credentials.userId,
    blogId: credentials.blogId,
    ...query,
  })
}

async function metricoolRequest<T = unknown>(
  auth: unknown,
  path: string,
  options: { method?: HttpMethod; query?: JsonRecord; body?: JsonRecord } = {},
): Promise<T> {
  const method = options.method ?? 'GET'
  const credentials = metricoolAuth(auth)
  const headers: Record<string, string> = {
    'X-Mc-Auth': credentials.userToken,
    Accept: 'application/json',
  }
  const init: RequestInit = { method, headers, redirect: 'manual' }
  if (options.body !== undefined && method !== 'GET') {
    headers['Content-Type'] = 'application/json'
    init.body = JSON.stringify(options.body)
  }

  const response = await fetch(requestUrl(path, authQuery(auth, options.query)), init)
  if (!response.ok) { await response.body?.cancel().catch(() => {}); throw new Error(`Metricool API error (${response.status}).`) }
  const text = await response.text()
  const parsed = parseJson(text)

  if (response.status === 204 || parsed === undefined) return { success: true, status: response.status } as T
  return parsed as T
}

function responseData(response: unknown): unknown {
  if (isRecord(response) && 'data' in response) return response.data
  return response
}

function extractItems(response: unknown): JsonRecord[] {
  const data = responseData(response)
  if (Array.isArray(data)) return data.filter(isRecord)
  if (!isRecord(data)) return []
  for (const key of ['items', 'results', 'posts', 'content', 'reports', 'versions', 'data', 'conversations', 'notes', 'reviews', 'comments', 'jobs']) {
    const value = data[key]
    if (Array.isArray(value)) return value.filter(isRecord)
    if (isRecord(value) && Array.isArray(value.items)) return value.items.filter(isRecord)
    if (isRecord(value) && Array.isArray(value.data)) return value.data.filter(isRecord)
  }
  return []
}

function itemId(item: JsonRecord): string | undefined {
  const value = item.id ?? item.uuid ?? item.uid ?? item.jobId ?? item.reportId ?? item.versionId ?? item.conversationId ?? item.noteId ?? item.reviewId ?? item.objectId
  return typeof value === 'string' || typeof value === 'number' ? String(value) : undefined
}

function statusValue(value: unknown): string {
  const data = responseData(value)
  if (!isRecord(data)) return ''
  const candidate = data.status ?? data.state ?? data.scheduledStatus
  return typeof candidate === 'string' ? candidate.trim().toLowerCase() : ''
}

function requireBooleanConfirmation(value: unknown, message: string): void {
  if (value !== true) throw new Error(message)
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return btoa(binary)
}

async function sha256Base64(bytes: Uint8Array): Promise<string> {
  const buffer = new ArrayBuffer(bytes.byteLength)
  new Uint8Array(buffer).set(bytes)
  const digest = await crypto.subtle.digest('SHA-256', buffer)
  return bytesToBase64(new Uint8Array(digest))
}

function fileExtension(filename: string, override: unknown): string | undefined {
  if (typeof override === 'string' && override.trim()) return override.trim().replace(/^\./, '')
  const index = filename.lastIndexOf('.')
  return index >= 0 ? filename.slice(index + 1) : undefined
}

async function putPresignedPart(url: unknown, bytes: Uint8Array, contentType: string): Promise<JsonRecord> {
  const target = requiredString(url, 'Presigned URL')
  if (!/^https:\/\//i.test(target)) throw new Error('Presigned upload URL must be HTTPS.')
  const response = await fetch(target, {
    method: 'PUT',
    redirect: 'manual',
    headers: { 'Content-Type': contentType },
    body: new Blob([bytes], { type: contentType }),
  })
  if (!response.ok) { await response.body?.cancel().catch(() => {}); throw new Error(`Metricool presigned upload error (${response.status}).`) }
  const text = await response.text()
  return cleanObject({
    status: response.status,
    etag: response.headers.get('etag'),
    response: parseJson(text),
  })
}

async function uploadMediaFile(auth: unknown, file: unknown, props: JsonRecord): Promise<JsonRecord> {
  const resolved = await resolveFileInput(file, { defaultFilename: 'metricool-upload' })
  const contentType = String(props.contentType || resolved.mimeType || 'application/octet-stream')
  const partSize = Math.max(Number(props.partSizeBytes || DEFAULT_PART_SIZE), DEFAULT_PART_SIZE)
  const parts: JsonRecord[] = []
  for (let startByte = 0, partNumber = 1; startByte < resolved.bytes.byteLength; startByte += partSize, partNumber += 1) {
    const endByte = Math.min(startByte + partSize, resolved.bytes.byteLength)
    const chunk = resolved.bytes.subarray(startByte, endByte)
    parts.push({
      partNumber,
      size: chunk.byteLength,
      startByte,
      endByte,
      hash: await sha256Base64(chunk),
    })
  }

  const transaction = await metricoolRequest<JsonRecord>(auth, '/v2/media/s3/upload-transactions', {
    method: 'PUT',
    body: cleanObject({
      resourceType: props.resourceType || 'planner',
      contentType,
      fileExtension: fileExtension(resolved.filename, props.fileExtension),
      parts: parts.map(({ partNumber: _partNumber, ...part }) => part),
      ...jsonObject(props.additionalFields, 'Additional Fields'),
    }),
  })
  const upload = responseData(transaction)
  if (!isRecord(upload)) throw new Error('Metricool upload transaction response did not include an upload object.')

  if (typeof upload.presignedUrl === 'string') {
    const put = await putPresignedPart(upload.presignedUrl, resolved.bytes, contentType)
    const complete = await metricoolRequest(auth, '/v2/media/s3/upload-transactions', {
      method: 'PATCH',
      body: { simple: { fileUrl: upload.fileUrl } },
    })
    return cleanObject({ transaction, upload: put, complete })
  }

  if (!Array.isArray(upload.parts) || typeof upload.uploadId !== 'string') {
    throw new Error('Metricool upload transaction did not include simple or multipart upload URLs.')
  }

  const completedParts: JsonRecord[] = []
  for (const part of upload.parts.filter(isRecord)) {
    const partNumber = Number(part.partNumber)
    const startByte = Number(part.startByte)
    const endByte = Number(part.endByte)
    const chunk = resolved.bytes.subarray(startByte, endByte)
    const put = await putPresignedPart(part.presignedUrl, chunk, contentType)
    completedParts.push({ partNumber, etag: put.etag })
  }
  const complete = await metricoolRequest(auth, '/v2/media/s3/upload-transactions', {
    method: 'PATCH',
    body: {
      multipart: {
        uploadId: upload.uploadId,
        key: upload.key,
        parts: completedParts,
      },
    },
  })
  return cleanObject({ transaction, uploadedParts: completedParts, complete })
}

const metricoolAuthConfig = PieceAuth.CustomAuth({
  displayName: 'Metricool Credentials',
  description: 'Metricool user token plus userId and default blogId. The token is sent as X-Mc-Auth; userId/blogId are added as query parameters.',
  required: true,
  props: {
    userToken: PieceAuth.SecretText({ displayName: 'User Token', required: true }),
    userId: Property.ShortText({ displayName: 'User ID', required: true }),
    blogId: Property.ShortText({ displayName: 'Default Blog ID', description: 'Metricool brand/blog ID used by most endpoints. Actions can override it through custom query fields when needed.', required: true }),
  },
})

const queryProp = Property.Json({ displayName: 'Query Params', required: false })
const bodyProp = Property.Json({ displayName: 'Body', description: 'Raw JSON body to send to Metricool.', required: false })
const additionalFieldsProp = Property.Json({ displayName: 'Additional Fields', description: 'Optional current Metricool fields to merge into the JSON body.', required: false })
const brandIdProp = Property.Number({ displayName: 'Brand ID', required: true })
const postIdProp = Property.Number({ displayName: 'Post ID', required: true })
const libraryPostIdProp = Property.Number({ displayName: 'Library Post ID', required: true })
const providerProp = Property.ShortText({ displayName: 'Provider', description: 'Metricool provider/network value, e.g. facebook, instagram, twitter, linkedin, tiktok, youtube, pinterest, bluesky.', required: true })
const startProp = Property.ShortText({ displayName: 'Start', description: 'ISO date or datetime.', required: false })
const endProp = Property.ShortText({ displayName: 'End', description: 'ISO date or datetime.', required: false })
const timezoneProp = Property.ShortText({ displayName: 'Timezone', required: false })

function createGetAction(config: { name: string; displayName: string; description: string; path: (props: JsonRecord) => string; props?: PropertyMap; query?: (props: JsonRecord) => JsonRecord }) {
  return createAction({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    requireAuth: true,
    props: { ...(config.props ?? {}), query: queryProp },
    async run(context) {
      const props = context.propsValue as JsonRecord
      return metricoolRequest(context.auth, config.path(props), {
        query: cleanObject({ ...(config.query ? config.query(props) : {}), ...jsonObject(props.query, 'Query Params') }),
      })
    },
  })
}

function createJsonAction(config: { name: string; displayName: string; description: string; method: HttpMethod; path: (props: JsonRecord) => string; props?: PropertyMap; body?: (props: JsonRecord) => JsonRecord; query?: (props: JsonRecord) => JsonRecord }) {
  return createAction({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    requireAuth: true,
    props: { ...(config.props ?? {}), additionalFields: additionalFieldsProp, body: bodyProp, query: queryProp },
    async run(context) {
      const props = context.propsValue as JsonRecord
      return metricoolRequest(context.auth, config.path(props), {
        method: config.method,
        query: cleanObject({ ...(config.query ? config.query(props) : {}), ...jsonObject(props.query, 'Query Params') }),
        body: config.method === 'GET' ? undefined : cleanObject({ ...(config.body ? config.body(props) : {}), ...jsonObject(props.additionalFields, 'Additional Fields'), ...jsonObject(props.body, 'Body') }),
      })
    },
  })
}

const healthCheck = createGetAction({ name: 'health_check', displayName: 'Health Check', description: 'Check Metricool API liveness.', path: () => '/v2/health' })
const listSimpleProfiles = createGetAction({ name: 'list_simple_profiles', displayName: 'List Simple Profiles', description: 'List Metricool brands/profiles for the authenticated user.', path: () => '/admin/simpleProfiles' })
const listBrands = createGetAction({ name: 'list_brands', displayName: 'List Brands', description: 'List Metricool brands for the current user.', path: () => '/v2/settings/brands' })
const getBrand = createGetAction({ name: 'get_brand', displayName: 'Get Brand', description: 'Get a Metricool brand by ID.', path: props => `/v2/settings/brands/${encodeSegment(props.brandId, 'Brand ID')}`, props: { brandId: brandIdProp } })
const updateBrand = createJsonAction({
  name: 'update_brand',
  displayName: 'Update Brand',
  description: 'Patch selected fields on a Metricool brand.',
  method: 'PATCH',
  path: props => `/v2/settings/brands/${encodeSegment(props.brandId, 'Brand ID')}`,
  props: { brandId: brandIdProp, fields: Property.ShortText({ displayName: 'Fields', description: 'Comma-separated or JSON array of fields to update.', required: true }) },
  query: props => ({ fields: stringList(props.fields, 'Fields') }),
})
const deleteBrand = createAction({
  name: 'delete_brand',
  displayName: 'Delete Brand',
  description: 'Delete a Metricool brand.',
  requireAuth: true,
  props: {
    brandId: brandIdProp,
    maxRecoveryDays: Property.Number({ displayName: 'Max Recovery Days', required: false }),
    agencyId: Property.Number({ displayName: 'Agency ID', required: false }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    requireBooleanConfirmation(props.confirmDelete, 'Confirm Delete must be checked before deleting a Metricool brand.')
    return metricoolRequest(context.auth, `/v2/settings/brands/${encodeSegment(props.brandId, 'Brand ID')}`, {
      method: 'DELETE',
      body: cleanObject({ maxRecoveryDays: props.maxRecoveryDays, agencyId: props.agencyId }),
    })
  },
})

const getBrandFeed = createGetAction({ name: 'get_brand_feed', displayName: 'Get Brand Feed', description: 'Get configured brand feed settings.', path: props => `/v2/settings/brands/${encodeSegment(props.brandId, 'Brand ID')}/feed`, props: { brandId: brandIdProp } })
const setBrandFeed = createJsonAction({ name: 'set_brand_feed', displayName: 'Set Brand Feed', description: 'Set Metricool brand feed settings.', method: 'PUT', path: props => `/v2/settings/brands/${encodeSegment(props.brandId, 'Brand ID')}/feed`, props: { brandId: brandIdProp } })

const listScheduledPosts = createGetAction({
  name: 'list_scheduled_posts',
  displayName: 'List Scheduled Posts',
  description: 'List Metricool scheduled posts by date range, timezone, filter, or UUID.',
  path: () => '/v2/scheduler/posts',
  props: {
    start: startProp,
    end: endProp,
    timezone: timezoneProp,
    filter: Property.LongText({ displayName: 'Filter', description: 'Metricool JSON filter string or UUID filter.', required: false }),
    extendedRange: Property.Checkbox({ displayName: 'Extended Range', required: false, defaultValue: false }),
  },
  query: props => ({ start: props.start, end: props.end, timezone: props.timezone, filter: props.filter, extendedRange: props.extendedRange }),
})
const createScheduledPost = createJsonAction({ name: 'create_scheduled_post', displayName: 'Create Scheduled Post', description: 'Create a Metricool scheduled post. Body should follow the ScheduledPost schema.', method: 'POST', path: () => '/v2/scheduler/posts', props: { jobId: Property.ShortText({ displayName: 'Job ID', required: false }) }, query: props => ({ jobId: props.jobId }) })
const getScheduledPost = createGetAction({ name: 'get_scheduled_post', displayName: 'Get Scheduled Post', description: 'Get a scheduled post by ID.', path: props => `/v2/scheduler/posts/${encodeSegment(props.postId, 'Post ID')}`, props: { postId: postIdProp } })
const updateScheduledPost = createJsonAction({ name: 'update_scheduled_post', displayName: 'Update Scheduled Post', description: 'Replace/update an existing Metricool scheduled post.', method: 'PUT', path: props => `/v2/scheduler/posts/${encodeSegment(props.postId, 'Post ID')}`, props: { postId: postIdProp } })
const patchScheduledPostFields = createJsonAction({
  name: 'patch_scheduled_post_fields',
  displayName: 'Patch Scheduled Post Fields',
  description: 'Patch selected fields on a Metricool scheduled post.',
  method: 'PATCH',
  path: props => `/v2/scheduler/posts/${encodeSegment(props.postId, 'Post ID')}`,
  props: { postId: postIdProp, fields: Property.ShortText({ displayName: 'Fields', description: 'Comma-separated or JSON array of fields to update.', required: true }) },
  query: props => ({ fields: stringList(props.fields, 'Fields') }),
})
const deleteScheduledPost = createAction({
  name: 'delete_scheduled_post',
  displayName: 'Delete Scheduled Post',
  description: 'Delete a scheduled post by ID. Deleting a parent thread post can delete all child posts.',
  requireAuth: true,
  props: { postId: postIdProp, confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }) },
  async run(context) {
    const props = context.propsValue as JsonRecord
    requireBooleanConfirmation(props.confirmDelete, 'Confirm Delete must be checked before deleting a Metricool scheduled post.')
    return metricoolRequest(context.auth, `/v2/scheduler/posts/${encodeSegment(props.postId, 'Post ID')}`, { method: 'DELETE' })
  },
})
const listDeletedPosts = createGetAction({
  name: 'list_deleted_posts',
  displayName: 'List Deleted Posts',
  description: 'List deleted Metricool scheduled posts.',
  path: () => '/v2/scheduler/posts/deleted',
  props: {
    timezone: timezoneProp,
    page: Property.Number({ displayName: 'Page', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false }),
    orderBy: Property.ShortText({ displayName: 'Order By', required: true, defaultValue: 'deletionDate' }),
    orderDirection: Property.StaticDropdown({ displayName: 'Order Direction', required: true, defaultValue: 'DESC', options: { options: [{ label: 'Ascending', value: 'ASC' }, { label: 'Descending', value: 'DESC' }] } }),
  },
  query: props => ({ timezone: props.timezone, page: props.page, pageSize: props.pageSize, orderBy: props.orderBy, orderDirection: props.orderDirection }),
})
const restoreDeletedPost = createJsonAction({ name: 'restore_deleted_post', displayName: 'Restore Deleted Post', description: 'Restore a deleted scheduled post.', method: 'PUT', path: props => `/v2/scheduler/posts/deleted/${encodeSegment(props.postId, 'Post ID')}`, props: { postId: postIdProp } })
const getScheduledPostEvents = createGetAction({ name: 'get_scheduled_post_events', displayName: 'Get Scheduled Post Events', description: 'Get events for a scheduled post UUID.', path: props => `/v2/scheduler/posts/${encodeSegment(props.uuid, 'Post UUID')}/events`, props: { uuid: Property.ShortText({ displayName: 'Post UUID', required: true }) } })
const bulkSendPostsToReview = createJsonAction({ name: 'bulk_send_posts_to_review', displayName: 'Bulk Send Posts To Review', description: 'Send multiple scheduled posts to review in bulk.', method: 'PUT', path: () => '/v2/scheduler/posts' })

const listLibraryPosts = createGetAction({ name: 'list_library_posts', displayName: 'List Library Posts', description: 'List Metricool reusable library posts.', path: () => '/v2/scheduler/library/posts' })
const createLibraryPost = createJsonAction({ name: 'create_library_post', displayName: 'Create Library Post', description: 'Create a Metricool library post. Body should follow LibraryPostDto.', method: 'POST', path: () => '/v2/scheduler/library/posts' })
const getLibraryPost = createGetAction({ name: 'get_library_post', displayName: 'Get Library Post', description: 'Get a Metricool library post by ID.', path: props => `/v2/scheduler/library/posts/${encodeSegment(props.libraryPostId, 'Library Post ID')}`, props: { libraryPostId: libraryPostIdProp } })
const updateLibraryPost = createJsonAction({ name: 'update_library_post', displayName: 'Update Library Post', description: 'Update a Metricool library post.', method: 'PUT', path: props => `/v2/scheduler/library/posts/${encodeSegment(props.libraryPostId, 'Library Post ID')}`, props: { libraryPostId: libraryPostIdProp } })
const deleteLibraryPost = createAction({
  name: 'delete_library_post',
  displayName: 'Delete Library Post',
  description: 'Delete a Metricool library post.',
  requireAuth: true,
  props: { libraryPostId: libraryPostIdProp, confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }) },
  async run(context) {
    const props = context.propsValue as JsonRecord
    requireBooleanConfirmation(props.confirmDelete, 'Confirm Delete must be checked before deleting a Metricool library post.')
    return metricoolRequest(context.auth, `/v2/scheduler/library/posts/${encodeSegment(props.libraryPostId, 'Library Post ID')}`, { method: 'DELETE' })
  },
})

const getBestTimes = createGetAction({ name: 'get_best_times', displayName: 'Get Best Times', description: 'Get best posting time values for a provider.', path: props => `/v2/scheduler/besttimes/${encodeSegment(props.provider, 'Provider')}`, props: { provider: providerProp, start: startProp, end: endProp, timezone: timezoneProp }, query: props => ({ start: props.start, end: props.end, timezone: props.timezone }) })
const getYoutubeCategories = createGetAction({ name: 'get_youtube_categories', displayName: 'Get YouTube Categories', description: 'Get YouTube category catalog values.', path: () => '/v2/scheduler/catalogs/youtube/categories', props: { lang: Property.ShortText({ displayName: 'Language', required: false }) }, query: props => ({ lang: props.lang }) })
const getInstagramCatalogs = createGetAction({ name: 'get_instagram_catalogs', displayName: 'Get Instagram Catalogs', description: 'Get Instagram product catalogs.', path: () => '/v2/scheduler/catalogs/instagram' })
const getPinterestBoards = createGetAction({ name: 'get_pinterest_boards', displayName: 'Get Pinterest Boards', description: 'Get Pinterest boards for a brand.', path: () => '/v2/scheduler/boards/pinterest', props: { brandId: Property.Number({ displayName: 'Brand ID Override', required: false }) }, query: props => ({ brandId: props.brandId }) })
const createPinterestBoard = createJsonAction({ name: 'create_pinterest_board', displayName: 'Create Pinterest Board', description: 'Create a Pinterest board through Metricool.', method: 'POST', path: () => '/v2/scheduler/boards/pinterest', props: { brandId: Property.Number({ displayName: 'Brand ID Override', required: false }) }, query: props => ({ brandId: props.brandId }) })

const listScheduledPostNotes = createGetAction({ name: 'list_scheduled_post_notes', displayName: 'List Scheduled Post Notes', description: 'List notes on a scheduled post.', path: props => `/v2/scheduler/posts/${encodeSegment(props.postId, 'Post ID')}/notes`, props: { postId: postIdProp } })
const createScheduledPostNote = createJsonAction({ name: 'create_scheduled_post_note', displayName: 'Create Scheduled Post Note', description: 'Create a note on a scheduled post.', method: 'POST', path: props => `/v2/scheduler/posts/${encodeSegment(props.postId, 'Post ID')}/notes`, props: { postId: postIdProp, content: Property.LongText({ displayName: 'Content', required: true }), sourcePostId: Property.Number({ displayName: 'Source Post ID', required: false }) }, query: props => ({ sourcePostId: props.sourcePostId }), body: props => ({ content: props.content }) })
const updateScheduledPostNote = createJsonAction({ name: 'update_scheduled_post_note', displayName: 'Update Scheduled Post Note', description: 'Update a scheduled post note.', method: 'PUT', path: props => `/v2/scheduler/posts/${encodeSegment(props.postId, 'Post ID')}/notes/${encodeSegment(props.noteId, 'Note ID')}`, props: { postId: postIdProp, noteId: Property.Number({ displayName: 'Note ID', required: true }), content: Property.LongText({ displayName: 'Content', required: true }) }, body: props => ({ content: props.content }) })
const deleteScheduledPostNote = createAction({
  name: 'delete_scheduled_post_note',
  displayName: 'Delete Scheduled Post Note',
  description: 'Delete a scheduled post note.',
  requireAuth: true,
  props: { postId: postIdProp, noteId: Property.Number({ displayName: 'Note ID', required: true }), confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }) },
  async run(context) {
    const props = context.propsValue as JsonRecord
    requireBooleanConfirmation(props.confirmDelete, 'Confirm Delete must be checked before deleting a Metricool scheduled post note.')
    return metricoolRequest(context.auth, `/v2/scheduler/posts/${encodeSegment(props.postId, 'Post ID')}/notes/${encodeSegment(props.noteId, 'Note ID')}`, { method: 'DELETE' })
  },
})

const searchImages = createGetAction({ name: 'search_images', displayName: 'Search Images', description: 'Search Metricool media image catalog.', path: () => '/v2/media/images', props: { queryText: Property.ShortText({ displayName: 'Search Query', required: false }), orientation: Property.ShortText({ displayName: 'Orientation', required: false }), size: Property.ShortText({ displayName: 'Size', required: false }), color: Property.ShortText({ displayName: 'Color', required: false }), lang: Property.ShortText({ displayName: 'Language', required: false }), page: Property.Number({ displayName: 'Page', required: false }) }, query: props => ({ query: props.queryText, orientation: props.orientation, size: props.size, color: props.color, lang: props.lang, page: props.page }) })
const searchVideos = createGetAction({ name: 'search_videos', displayName: 'Search Videos', description: 'Search Metricool media video catalog.', path: () => '/v2/media/videos', props: { queryText: Property.ShortText({ displayName: 'Search Query', required: false }), orientation: Property.ShortText({ displayName: 'Orientation', required: false }), size: Property.ShortText({ displayName: 'Size', required: false }), lang: Property.ShortText({ displayName: 'Language', required: false }), page: Property.Number({ displayName: 'Page', required: false }), minWidth: Property.Number({ displayName: 'Min Width', required: false }), minHeight: Property.Number({ displayName: 'Min Height', required: false }), minDuration: Property.Number({ displayName: 'Min Duration', required: false }), maxDuration: Property.Number({ displayName: 'Max Duration', required: false }) }, query: props => ({ query: props.queryText, orientation: props.orientation, size: props.size, lang: props.lang, page: props.page, minWidth: props.minWidth, minHeight: props.minHeight, minDuration: props.minDuration, maxDuration: props.maxDuration }) })
const createUploadTransaction = createJsonAction({ name: 'create_upload_transaction', displayName: 'Create Upload Transaction', description: 'Create a Metricool S3 presigned upload transaction. Body should follow S3PresignedUploadRequest.', method: 'PUT', path: () => '/v2/media/s3/upload-transactions' })
const getUploadTransactionInfo = createGetAction({ name: 'get_upload_transaction_info', displayName: 'Get Upload Transaction Info', description: 'Get uploaded S3 file information by key and bucket.', path: () => '/v2/media/s3/upload-transactions', props: { key: Property.ShortText({ displayName: 'S3 Key', required: true }), bucket: Property.ShortText({ displayName: 'Bucket', required: true }) }, query: props => ({ key: props.key, bucket: props.bucket }) })
const completeUploadTransaction = createJsonAction({ name: 'complete_upload_transaction', displayName: 'Complete Upload Transaction', description: 'Complete a Metricool simple or multipart S3 upload transaction.', method: 'PATCH', path: () => '/v2/media/s3/upload-transactions' })
const abortUploadTransaction = createAction({
  name: 'abort_upload_transaction',
  displayName: 'Abort Upload Transaction',
  description: 'Abort/cancel a Metricool multipart upload transaction.',
  requireAuth: true,
  props: { uploadId: Property.ShortText({ displayName: 'Upload ID', required: true }), key: Property.ShortText({ displayName: 'S3 Key', required: true }), bucket: Property.ShortText({ displayName: 'Bucket', required: true }), confirmAbort: Property.Checkbox({ displayName: 'Confirm Abort', required: true, defaultValue: false }) },
  async run(context) {
    const props = context.propsValue as JsonRecord
    requireBooleanConfirmation(props.confirmAbort, 'Confirm Abort must be checked before aborting a Metricool upload transaction.')
    return metricoolRequest(context.auth, '/v2/media/s3/upload-transactions', { method: 'DELETE', query: { uploadId: props.uploadId, key: props.key, bucket: props.bucket } })
  },
})
const uploadMedia = createAction({
  name: 'upload_media',
  displayName: 'Upload Media',
  description: 'Upload a file to Metricool media storage using the current presigned S3 upload flow.',
  requireAuth: true,
  props: {
    file: Property.File({ displayName: 'File', required: true }),
    resourceType: Property.StaticDropdown({ displayName: 'Resource Type', required: false, defaultValue: 'planner', options: { options: [{ label: 'Planner', value: 'planner' }, { label: 'Studio Logo', value: 'studio-logo' }] } }),
    fileExtension: Property.ShortText({ displayName: 'File Extension Override', required: false }),
    contentType: Property.ShortText({ displayName: 'Content Type Override', required: false }),
    partSizeBytes: Property.Number({ displayName: 'Part Size Bytes', description: 'Minimum 5 MiB. Larger files are split into multipart uploads.', required: false, defaultValue: DEFAULT_PART_SIZE }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    return uploadMediaFile(context.auth, (context.propsValue as JsonRecord).file, context.propsValue as JsonRecord)
  },
})

const getConversations = createGetAction({ name: 'get_conversations', displayName: 'Get Conversations', description: 'List Metricool inbox conversations for a provider.', path: () => '/v2/inbox/conversations', props: { provider: providerProp }, query: props => ({ provider: props.provider }) })
const sendConversationMessage = createJsonAction({ name: 'send_conversation_message', displayName: 'Send Conversation Message', description: 'Send a message in a Metricool inbox conversation.', method: 'POST', path: () => '/v2/inbox/conversations', props: { provider: providerProp, conversationId: Property.ShortText({ displayName: 'Conversation ID', required: true }), recipient: Property.ShortText({ displayName: 'Recipient', required: true }), text: Property.LongText({ displayName: 'Text', required: false }), attachment: Property.ShortText({ displayName: 'Attachment URL', required: false }) }, body: props => ({ provider: props.provider, conversationId: props.conversationId, recipient: props.recipient, text: props.text, attachment: props.attachment }) })
const verifyInboxAuthorizations = createGetAction({ name: 'verify_inbox_authorizations', displayName: 'Verify Inbox Authorizations', description: 'Verify needed brand/provider authorizations for Metricool inbox.', path: () => '/v2/inbox/conversations/authorizations', props: { provider: providerProp }, query: props => ({ provider: props.provider }) })
const listInboxNotes = createGetAction({ name: 'list_inbox_notes', displayName: 'List Inbox Notes', description: 'List Metricool inbox notes for participants and provider.', path: () => '/v2/inbox/notes', props: { provider: providerProp, participantScreenNames: Property.ShortText({ displayName: 'Participant Screen Names', required: false }), participantAccountIds: Property.ShortText({ displayName: 'Participant Account IDs', required: false }) }, query: props => ({ provider: props.provider, participantScreenNames: stringList(props.participantScreenNames, 'Participant Screen Names'), participantAccountIds: stringList(props.participantAccountIds, 'Participant Account IDs') }) })
const createInboxNote = createJsonAction({ name: 'create_inbox_note', displayName: 'Create Inbox Note', description: 'Create a note attached to a Metricool inbox participant.', method: 'POST', path: () => '/v2/inbox/notes', props: { provider: providerProp, participantScreenName: Property.ShortText({ displayName: 'Participant Screen Name', required: false }), participantAccountId: Property.ShortText({ displayName: 'Participant Account ID', required: false }), content: Property.LongText({ displayName: 'Content', required: true }) }, body: props => ({ provider: props.provider, participantScreenName: props.participantScreenName, participantAccountId: props.participantAccountId, content: props.content }) })
const updateInboxNote = createJsonAction({ name: 'update_inbox_note', displayName: 'Update Inbox Note', description: 'Update a Metricool inbox note.', method: 'PUT', path: props => `/v2/inbox/notes/${encodeSegment(props.noteId, 'Note ID')}`, props: { noteId: Property.Number({ displayName: 'Note ID', required: true }), provider: providerProp, participantScreenName: Property.ShortText({ displayName: 'Participant Screen Name', required: false }), participantAccountId: Property.ShortText({ displayName: 'Participant Account ID', required: false }), content: Property.LongText({ displayName: 'Content', required: true }) }, body: props => ({ provider: props.provider, participantScreenName: props.participantScreenName, participantAccountId: props.participantAccountId, content: props.content }) })
const deleteInboxNote = createAction({
  name: 'delete_inbox_note',
  displayName: 'Delete Inbox Note',
  description: 'Delete a Metricool inbox note.',
  requireAuth: true,
  props: { noteId: Property.Number({ displayName: 'Note ID', required: true }), confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }) },
  async run(context) {
    const props = context.propsValue as JsonRecord
    requireBooleanConfirmation(props.confirmDelete, 'Confirm Delete must be checked before deleting a Metricool inbox note.')
    return metricoolRequest(context.auth, `/v2/inbox/notes/${encodeSegment(props.noteId, 'Note ID')}`, { method: 'DELETE' })
  },
})
const listPostComments = createGetAction({ name: 'list_post_comments', displayName: 'List Post Comments', description: 'List Metricool inbox post-comment threads for a provider.', path: () => '/v2/inbox/post-comments', props: { provider: providerProp }, query: props => ({ provider: props.provider }) })
const postComment = createJsonAction({ name: 'post_comment', displayName: 'Post Comment', description: 'Post a comment through Metricool inbox.', method: 'POST', path: () => '/v2/inbox/post-comments', props: { provider: providerProp, objectId: Property.ShortText({ displayName: 'Object ID', required: true }), text: Property.LongText({ displayName: 'Text', required: false }), attachment: Property.ShortText({ displayName: 'Attachment URL', required: false }) }, body: props => ({ provider: props.provider, objectId: props.objectId, text: props.text, attachment: props.attachment }) })
const deleteComment = createAction({
  name: 'delete_comment',
  displayName: 'Delete Comment',
  description: 'Delete a social comment through Metricool inbox.',
  requireAuth: true,
  props: { provider: providerProp, commentId: Property.ShortText({ displayName: 'Comment ID', required: true }), confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }) },
  async run(context) {
    const props = context.propsValue as JsonRecord
    requireBooleanConfirmation(props.confirmDelete, 'Confirm Delete must be checked before deleting a Metricool comment.')
    return metricoolRequest(context.auth, '/v2/inbox/post-comments', { method: 'DELETE', query: { provider: props.provider, commentId: props.commentId } })
  },
})
const listReviews = createGetAction({ name: 'list_reviews', displayName: 'List Reviews', description: 'List Metricool inbox reviews for a provider.', path: () => '/v2/inbox/reviews', props: { provider: providerProp }, query: props => ({ provider: props.provider }) })
const replyToReview = createJsonAction({ name: 'reply_to_review', displayName: 'Reply To Review', description: 'Reply to a review through Metricool.', method: 'POST', path: () => '/v2/inbox/reviews/replies', props: { provider: providerProp, reviewId: Property.ShortText({ displayName: 'Review ID', required: true }), text: Property.LongText({ displayName: 'Text', required: false }), attachment: Property.ShortText({ displayName: 'Attachment URL', required: false }) }, body: props => ({ provider: props.provider, reviewId: props.reviewId, text: props.text, attachment: props.attachment }) })
const deleteReviewReply = createAction({
  name: 'delete_review_reply',
  displayName: 'Delete Review Reply',
  description: 'Delete a Metricool review reply.',
  requireAuth: true,
  props: { provider: providerProp, reviewId: Property.ShortText({ displayName: 'Review ID', required: true }), confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }) },
  async run(context) {
    const props = context.propsValue as JsonRecord
    requireBooleanConfirmation(props.confirmDelete, 'Confirm Delete must be checked before deleting a Metricool review reply.')
    return metricoolRequest(context.auth, '/v2/inbox/reviews/replies', { method: 'DELETE', body: { provider: props.provider, reviewId: props.reviewId } })
  },
})
const changeInboxStatus = createJsonAction({ name: 'change_inbox_status', displayName: 'Change Inbox Status', description: 'Change the status of a Metricool inbox conversation/item.', method: 'PUT', path: () => '/v2/inbox/status', props: { provider: providerProp, conversationType: Property.ShortText({ displayName: 'Conversation Type', required: true }), conversationId: Property.ShortText({ displayName: 'Conversation ID', required: true }), status: Property.ShortText({ displayName: 'Status', required: true }) }, body: props => ({ provider: props.provider, conversationType: props.conversationType, conversationId: props.conversationId, status: props.status }) })

const getPostStats = createGetAction({
  name: 'get_post_stats',
  displayName: 'Get Post Stats',
  description: 'Get post metrics for a Metricool provider.',
  path: props => {
    const provider = requiredString(props.provider, 'Provider').toLowerCase()
    const paths: Record<string, string> = {
      website: '/stats/posts',
      facebook: '/stats/facebook/posts',
      instagram: '/stats/instagram/posts',
      linkedin: '/stats/linkedin/posts',
      twitter: '/stats/twitter/posts',
      x: '/stats/twitter/posts',
    }
    return paths[provider] ?? `/stats/${encodeURIComponent(provider)}/posts`
  },
  props: { provider: providerProp, start: startProp, end: endProp, timezone: timezoneProp },
  query: props => ({ start: props.start, end: props.end, timezone: props.timezone }),
})
const getProviderPostTypes = createGetAction({ name: 'get_provider_post_types', displayName: 'Get Provider Post Types', description: 'Get Metricool post type values for a provider.', path: props => `/stats/${encodeSegment(props.provider, 'Provider')}/posts/types`, props: { provider: providerProp } })
const getFacebookCompetitorPosts = createGetAction({ name: 'get_facebook_competitor_posts', displayName: 'Get Facebook Competitor Posts', description: 'Get Facebook competitor posts metrics.', path: () => '/stats/facebook/posts/competitor' })
const getInstagramCompetitorPosts = createGetAction({ name: 'get_instagram_competitor_posts', displayName: 'Get Instagram Competitor Posts', description: 'Get Instagram competitor posts metrics.', path: () => '/stats/instagram/posts/competitor' })
const getTwitterCompetitorPosts = createGetAction({ name: 'get_twitter_competitor_posts', displayName: 'Get Twitter Competitor Posts', description: 'Get Twitter/X competitor posts metrics.', path: () => '/stats/twitter/posts/competitor' })

const listStudioReports = createGetAction({ name: 'list_studio_reports', displayName: 'List Studio Reports', description: 'List Metricool Studio reports.', path: () => '/v2/reporting/studio/reports', props: { forNotifications: Property.Checkbox({ displayName: 'For Notifications', required: false }), includeTotalVersions: Property.Checkbox({ displayName: 'Include Total Versions', required: false }) }, query: props => ({ forNotifications: props.forNotifications, includeTotalVersions: props.includeTotalVersions }) })
const createStudioReport = createJsonAction({ name: 'create_studio_report', displayName: 'Create Studio Report', description: 'Create a Metricool Studio report from a prompt.', method: 'POST', path: () => '/v2/reporting/studio/reports', props: { prompt: Property.LongText({ displayName: 'Prompt', required: true }), mode: Property.StaticDropdown({ displayName: 'Mode', required: false, options: { options: [{ label: 'Guided', value: 'Guided' }, { label: 'Expert', value: 'Expert' }] } }), customLogoUrl: Property.ShortText({ displayName: 'Custom Logo URL', required: false }) }, body: props => ({ prompt: props.prompt, mode: props.mode, customLogoUrl: props.customLogoUrl }) })
const deleteStudioReport = createAction({
  name: 'delete_studio_report',
  displayName: 'Delete Studio Report',
  description: 'Delete a Metricool Studio report.',
  requireAuth: true,
  props: { reportId: Property.ShortText({ displayName: 'Report ID', required: true }), confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }) },
  async run(context) {
    const props = context.propsValue as JsonRecord
    requireBooleanConfirmation(props.confirmDelete, 'Confirm Delete must be checked before deleting a Metricool Studio report.')
    return metricoolRequest(context.auth, `/v2/reporting/studio/reports/${encodeSegment(props.reportId, 'Report ID')}`, { method: 'DELETE' })
  },
})
const listReportVersions = createGetAction({ name: 'list_report_versions', displayName: 'List Report Versions', description: 'List versions for a Metricool Studio report.', path: props => `/v2/reporting/studio/reports/${encodeSegment(props.reportId, 'Report ID')}/versions`, props: { reportId: Property.ShortText({ displayName: 'Report ID', required: true }) } })
const getActiveReportVersion = createGetAction({ name: 'get_active_report_version', displayName: 'Get Active Report Version', description: 'Get the active version for a Metricool Studio report.', path: props => `/v2/reporting/studio/reports/${encodeSegment(props.reportId, 'Report ID')}/versions/active`, props: { reportId: Property.ShortText({ displayName: 'Report ID', required: true }) } })
const getReportVersion = createGetAction({ name: 'get_report_version', displayName: 'Get Report Version', description: 'Get a Metricool Studio report version by ID.', path: props => `/v2/reporting/studio/versions/${encodeSegment(props.versionId, 'Version ID')}`, props: { versionId: Property.ShortText({ displayName: 'Version ID', required: true }) } })
const getReportGenerationStatus = createGetAction({ name: 'get_report_generation_status', displayName: 'Get Report Generation Status', description: 'Poll generation status for a Metricool Studio report version.', path: props => `/v2/reporting/studio/versions/${encodeSegment(props.versionId, 'Version ID')}/polling`, props: { versionId: Property.ShortText({ displayName: 'Version ID', required: true }) } })
const deleteReportVersion = createAction({
  name: 'delete_report_version',
  displayName: 'Delete Report Version',
  description: 'Delete a Metricool Studio report version.',
  requireAuth: true,
  props: { versionId: Property.ShortText({ displayName: 'Version ID', required: true }), confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }) },
  async run(context) {
    const props = context.propsValue as JsonRecord
    requireBooleanConfirmation(props.confirmDelete, 'Confirm Delete must be checked before deleting a Metricool report version.')
    return metricoolRequest(context.auth, `/v2/reporting/studio/versions/${encodeSegment(props.versionId, 'Version ID')}`, { method: 'DELETE' })
  },
})

const listHashtags = createGetAction({ name: 'list_hashtags', displayName: 'List Hashtags', description: 'List Metricool hashtag trackers.', path: () => '/hashtags/get' })
const getTrendingHashtags = createGetAction({ name: 'get_trending_hashtags', displayName: 'Get Trending Hashtags', description: 'Get Metricool trending hashtags/topics.', path: () => '/hashtags/trendings', props: { id: Property.ShortText({ displayName: 'Hashtag Tracker ID', required: false }) }, query: props => ({ id: props.id }) })
const getHashtagValues = createGetAction({ name: 'get_hashtag_values', displayName: 'Get Hashtag Values', description: 'Get values for a Metricool hashtag tracker.', path: () => '/hashtags/values', props: { id: Property.ShortText({ displayName: 'Hashtag Tracker ID', required: false }) }, query: props => ({ id: props.id }) })
const deleteHashtag = createAction({
  name: 'delete_hashtag',
  displayName: 'Delete Hashtag Tracker',
  description: 'Delete a Metricool hashtag tracker.',
  requireAuth: true,
  props: { id: Property.ShortText({ displayName: 'Hashtag Tracker ID', required: true }), confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }) },
  async run(context) {
    const props = context.propsValue as JsonRecord
    requireBooleanConfirmation(props.confirmDelete, 'Confirm Delete must be checked before deleting a Metricool hashtag tracker.')
    return metricoolRequest(context.auth, '/hashtags/delete', { query: { id: props.id } })
  },
})
const suggestInstagramHashtags = createGetAction({ name: 'suggest_instagram_hashtags', displayName: 'Suggest Instagram Hashtags', description: 'Get Instagram hashtag suggestions from Metricool.', path: () => '/actions/instagram/suggestions/hashtags', props: { q: Property.ShortText({ displayName: 'Query', required: false }) }, query: props => ({ q: props.q }) })
const suggestSocialAccounts = createGetAction({
  name: 'suggest_social_accounts',
  displayName: 'Suggest Social Accounts',
  description: 'Search account suggestions for supported social providers.',
  path: props => {
    const provider = requiredString(props.provider, 'Provider').toLowerCase()
    const paths: Record<string, string> = {
      facebook: '/actions/facebook/suggestions',
      twitter: '/actions/twitter/suggestions',
      x: '/actions/twitter/suggestions',
      linkedin: '/actions/linkedin/suggestions',
      bluesky: '/actions/bluesky/suggestions',
    }
    return paths[provider] ?? `/actions/${encodeURIComponent(provider)}/suggestions`
  },
  props: { provider: providerProp, q: Property.ShortText({ displayName: 'Query', required: false }) },
  query: props => ({ q: props.q }),
})
const normalizeImageUrl = createGetAction({ name: 'normalize_image_url', displayName: 'Normalize Image URL', description: 'Validate and copy a public image URL into Metricool media storage.', path: () => '/actions/normalize/image/url', props: { url: Property.ShortText({ displayName: 'Image URL', required: true }), folder: Property.ShortText({ displayName: 'Folder', required: false }) }, query: props => ({ url: props.url, folder: props.folder }) })

const listAiLanguages = createGetAction({ name: 'list_ai_languages', displayName: 'List AI Languages', description: 'List Metricool AI languages.', path: () => '/v2/integrations/ai/languages' })
const startNaturalLanguageSchedulingJob = createJsonAction({ name: 'start_natural_language_scheduling_job', displayName: 'Start Natural Language Scheduling Job', description: 'Start Metricool AI natural-language post scheduling.', method: 'POST', path: () => '/v2/integrations/ai/natural-language-scheduling', props: { userInstructions: Property.LongText({ displayName: 'User Instructions', required: false }), postData: Property.Json({ displayName: 'Post Data', description: 'Optional LibraryPostDto payload.', required: false }) }, body: props => ({ userInstructions: props.userInstructions, postData: jsonObject(props.postData, 'Post Data') }) })
const listNaturalLanguageJobs = createGetAction({ name: 'list_natural_language_jobs', displayName: 'List Natural Language Jobs', description: 'List Metricool AI natural-language scheduling jobs from the last 30 days.', path: () => '/v2/integrations/ai/natural-language-scheduling/jobs' })
const getNaturalLanguageJob = createGetAction({ name: 'get_natural_language_job', displayName: 'Get Natural Language Job', description: 'Get a Metricool AI natural-language scheduling job.', path: props => `/v2/integrations/ai/natural-language-scheduling/${encodeSegment(props.jobId, 'Job ID')}`, props: { jobId: Property.ShortText({ displayName: 'Job ID', required: true }) } })
const cancelNaturalLanguageJob = createJsonAction({ name: 'cancel_natural_language_job', displayName: 'Cancel Natural Language Job', description: 'Cancel a Metricool AI natural-language scheduling job.', method: 'PATCH', path: props => `/v2/integrations/ai/natural-language-scheduling/${encodeSegment(props.jobId, 'Job ID')}`, props: { jobId: Property.ShortText({ displayName: 'Job ID', required: true }), fieldName: Property.ShortText({ displayName: 'Field Name', required: false, defaultValue: 'status' }) }, body: props => ({ fieldName: props.fieldName }) })
const listNaturalLanguagePosts = createGetAction({ name: 'list_natural_language_posts', displayName: 'List Natural Language Posts', description: 'List posts scheduled by a Metricool AI natural-language job.', path: props => `/v2/integrations/ai/natural-language-scheduling/${encodeSegment(props.jobId, 'Job ID')}/posts`, props: { jobId: Property.ShortText({ displayName: 'Job ID', required: true }) } })
const createAiPostCopy = createJsonAction({ name: 'create_ai_post_copy', displayName: 'Create AI Post Copy', description: 'Generate Metricool AI social post copy.', method: 'POST', path: () => '/v2/integrations/ai/posts', props: { prompt: Property.LongText({ displayName: 'Prompt', required: true }), imageUrl: Property.Checkbox({ displayName: 'Return Image URL', required: false }), tone: Property.ShortText({ displayName: 'Tone', required: false }), language: Property.ShortText({ displayName: 'Language', required: false }), network: Property.ShortText({ displayName: 'Network', required: false }), instructions: Property.LongText({ displayName: 'Instructions', required: false }) }, body: props => ({ prompt: props.prompt, imageUrl: props.imageUrl, tone: props.tone, language: props.language, network: props.network, instructions: props.instructions }) })
const runAiQuickAction = createJsonAction({ name: 'run_ai_quick_action', displayName: 'Run AI Quick Action', description: 'Run a Metricool AI quick action.', method: 'POST', path: props => `/v2/integrations/ai/quick-actions/${encodeSegment(props.quickAction, 'Quick Action')}`, props: { quickAction: Property.ShortText({ displayName: 'Quick Action', required: true }), prompt: Property.LongText({ displayName: 'Prompt', required: true }), imageUrl: Property.Checkbox({ displayName: 'Return Image URL', required: false }), tone: Property.ShortText({ displayName: 'Tone', required: false }), language: Property.ShortText({ displayName: 'Language', required: false }), network: Property.ShortText({ displayName: 'Network', required: false }), instructions: Property.LongText({ displayName: 'Instructions', required: false }) }, body: props => ({ prompt: props.prompt, imageUrl: props.imageUrl, tone: props.tone, language: props.language, network: props.network, instructions: props.instructions }) })
const listSystemPrompts = createGetAction({ name: 'list_system_prompts', displayName: 'List System Prompts', description: 'List Metricool social-media AI system prompts for a blog.', path: props => `/v2/integrations/ai/${encodeSegment(props.blogId, 'Blog ID')}/system-prompts`, props: { blogId: Property.Number({ displayName: 'Blog ID', required: true }) } })
const customizeSystemPrompt = createJsonAction({ name: 'customize_system_prompt', displayName: 'Customize System Prompt', description: 'Customize a Metricool AI social-media system prompt for a blog.', method: 'PATCH', path: props => `/v2/integrations/ai/${encodeSegment(props.blogId, 'Blog ID')}/system-prompts`, props: { blogId: Property.Number({ displayName: 'Blog ID', required: true }), promptType: Property.ShortText({ displayName: 'Prompt Type', required: true }), promptText: Property.LongText({ displayName: 'Prompt Text', required: true }) }, body: props => ({ promptType: props.promptType, promptText: props.promptText }) })
const deleteSystemPrompt = createAction({
  name: 'delete_system_prompt',
  displayName: 'Delete System Prompt',
  description: 'Delete a customized Metricool AI system prompt for a blog.',
  requireAuth: true,
  props: { blogId: Property.Number({ displayName: 'Blog ID', required: true }), promptType: Property.ShortText({ displayName: 'Prompt Type', required: true }), confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }) },
  async run(context) {
    const props = context.propsValue as JsonRecord
    requireBooleanConfirmation(props.confirmDelete, 'Confirm Delete must be checked before deleting a Metricool system prompt.')
    return metricoolRequest(context.auth, `/v2/integrations/ai/${encodeSegment(props.blogId, 'Blog ID')}/system-prompts`, { method: 'DELETE', query: { promptType: props.promptType } })
  },
})

const customApiCall = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a bounded custom JSON call to the current Metricool API.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'Relative path under https://app.metricool.com/api.', required: true }),
    query: queryProp,
    body: bodyProp,
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Non-GET Mutation', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const method = props.method as HttpMethod
    if (MUTATION_METHODS.has(method)) requireBooleanConfirmation(props.confirmMutation, 'Confirm Non-GET Mutation must be checked for mutating custom Metricool calls.')
    return metricoolRequest(context.auth, requiredString(props.path, 'Path'), {
      method,
      query: jsonObject(props.query, 'Query Params'),
      body: method === 'GET' ? undefined : jsonObject(props.body, 'Body'),
    })
  },
})

async function listForTrigger(auth: unknown, path: string, props: JsonRecord, query: JsonRecord): Promise<JsonRecord[]> {
  const response = await metricoolRequest(auth, path, { query: cleanObject({ ...query, ...jsonObject(props.query, 'Query Params') }) })
  return extractItems(response)
}

function createCollectionTrigger(config: { name: string; displayName: string; description: string; path: (props: JsonRecord) => string; query?: (props: JsonRecord) => JsonRecord; props?: PropertyMap; storeKey: string; sampleData: JsonRecord }) {
  return createTrigger({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: { ...(config.props ?? {}), query: queryProp },
    sampleData: config.sampleData,
    async onEnable(context) {
      const props = context.propsValue as JsonRecord
      const items = await listForTrigger(context.auth, config.path(props), props, config.query ? config.query(props) : {})
      await context.store.put(config.storeKey, JSON.stringify(items.map(itemId).filter(Boolean)))
    },
    async onDisable(context) {
      await context.store.delete(config.storeKey)
    },
    async run(context) {
      const props = context.propsValue as JsonRecord
      const items = await listForTrigger(context.auth, config.path(props), props, config.query ? config.query(props) : {})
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

function createStatusTrigger(config: { name: string; displayName: string; description: string; path: (props: JsonRecord) => string; props: PropertyMap; storeKey: string; sampleData: JsonRecord; query?: (props: JsonRecord) => JsonRecord }) {
  return createTrigger({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: { ...config.props, query: queryProp },
    sampleData: config.sampleData,
    async onEnable(context) {
      const props = context.propsValue as JsonRecord
      const current = await metricoolRequest(context.auth, config.path(props), { query: cleanObject({ ...(config.query ? config.query(props) : {}), ...jsonObject(props.query, 'Query Params') }) })
      await context.store.put(config.storeKey, statusValue(current))
    },
    async onDisable(context) {
      await context.store.delete(config.storeKey)
    },
    async run(context) {
      const props = context.propsValue as JsonRecord
      const current = await metricoolRequest(context.auth, config.path(props), { query: cleanObject({ ...(config.query ? config.query(props) : {}), ...jsonObject(props.query, 'Query Params') }) })
      const previous = String((await context.store.get(config.storeKey)) ?? '')
      const next = statusValue(current)
      await context.store.put(config.storeKey, next)
      return previous && next && previous !== next ? [responseData(current) as JsonRecord] : []
    },
  })
}

const newScheduledPost = createCollectionTrigger({ name: 'new_scheduled_post', displayName: 'New Scheduled Post', description: 'Triggers when a new Metricool scheduled post appears in a date range.', path: () => '/v2/scheduler/posts', props: { start: startProp, end: endProp, timezone: timezoneProp }, query: props => ({ start: props.start, end: props.end, timezone: props.timezone }), storeKey: 'metricoolScheduledPostIds', sampleData: { id: 123, text: 'Launch post', publicationDate: { dateTime: '2026-06-30T12:00:00' } } })
const deletedScheduledPost = createCollectionTrigger({ name: 'deleted_scheduled_post', displayName: 'Deleted Scheduled Post', description: 'Triggers when a scheduled post appears in Metricool deleted posts.', path: () => '/v2/scheduler/posts/deleted', props: { timezone: timezoneProp, orderBy: Property.ShortText({ displayName: 'Order By', required: true, defaultValue: 'deletionDate' }), orderDirection: Property.StaticDropdown({ displayName: 'Order Direction', required: true, defaultValue: 'DESC', options: { options: [{ label: 'Ascending', value: 'ASC' }, { label: 'Descending', value: 'DESC' }] } }) }, query: props => ({ timezone: props.timezone, orderBy: props.orderBy, orderDirection: props.orderDirection }), storeKey: 'metricoolDeletedPostIds', sampleData: { id: 456, deletionDate: '2026-06-30T13:00:00' } })
const newLibraryPost = createCollectionTrigger({ name: 'new_library_post', displayName: 'New Library Post', description: 'Triggers when a new Metricool library post appears.', path: () => '/v2/scheduler/library/posts', storeKey: 'metricoolLibraryPostIds', sampleData: { id: 789, tags: 'evergreen' } })
const newConversation = createCollectionTrigger({ name: 'new_conversation', displayName: 'New Conversation', description: 'Triggers when a new Metricool inbox conversation appears for a provider.', path: () => '/v2/inbox/conversations', props: { provider: providerProp }, query: props => ({ provider: props.provider }), storeKey: 'metricoolConversationIds', sampleData: { conversationId: 'conv_123', provider: 'INSTAGRAM' } })
const newInboxNote = createCollectionTrigger({ name: 'new_inbox_note', displayName: 'New Inbox Note', description: 'Triggers when a new Metricool inbox note appears.', path: () => '/v2/inbox/notes', props: { provider: providerProp }, query: props => ({ provider: props.provider }), storeKey: 'metricoolInboxNoteIds', sampleData: { id: 123, provider: 'INSTAGRAM', content: 'Follow up' } })
const newPostCommentThread = createCollectionTrigger({ name: 'new_post_comment_thread', displayName: 'New Post Comment Thread', description: 'Triggers when a new Metricool post-comment thread appears.', path: () => '/v2/inbox/post-comments', props: { provider: providerProp }, query: props => ({ provider: props.provider }), storeKey: 'metricoolPostCommentThreadIds', sampleData: { objectId: 'comment_123', provider: 'INSTAGRAM' } })
const newReview = createCollectionTrigger({ name: 'new_review', displayName: 'New Review', description: 'Triggers when a new Metricool review appears.', path: () => '/v2/inbox/reviews', props: { provider: providerProp }, query: props => ({ provider: props.provider }), storeKey: 'metricoolReviewIds', sampleData: { reviewId: 'review_123', provider: 'GBP' } })
const newStudioReport = createCollectionTrigger({ name: 'new_studio_report', displayName: 'New Studio Report', description: 'Triggers when a new Metricool Studio report appears.', path: () => '/v2/reporting/studio/reports', storeKey: 'metricoolStudioReportIds', sampleData: { id: 'report_123', prompt: 'Monthly report' } })
const naturalLanguageJobStatusChanged = createStatusTrigger({ name: 'natural_language_job_status_changed', displayName: 'Natural Language Job Status Changed', description: 'Triggers when a Metricool natural-language scheduling job status changes.', path: props => `/v2/integrations/ai/natural-language-scheduling/${encodeSegment(props.jobId, 'Job ID')}`, props: { jobId: Property.ShortText({ displayName: 'Job ID', required: true }) }, storeKey: 'metricoolNaturalLanguageJobStatus', sampleData: { jobId: 'job_123', status: 'finished' } })
const reportGenerationStatusChanged = createStatusTrigger({ name: 'report_generation_status_changed', displayName: 'Report Generation Status Changed', description: 'Triggers when a Metricool Studio report version generation status changes.', path: props => `/v2/reporting/studio/versions/${encodeSegment(props.versionId, 'Version ID')}/polling`, props: { versionId: Property.ShortText({ displayName: 'Version ID', required: true }) }, storeKey: 'metricoolReportGenerationStatus', sampleData: { versionId: 'ver_123', status: 'ready' } })

export const metricool = createPiece({
  displayName: 'Metricool',
  auth: metricoolAuthConfig,
  minimumSupportedRelease: '0.36.1',
  logoUrl: 'https://cdn.activepieces.com/pieces/metricool.png',
  authors: ['weavz'],
  categories: [PieceCategory.MARKETING, PieceCategory.COMMUNICATION, PieceCategory.ARTIFICIAL_INTELLIGENCE],
  actions: [
    healthCheck,
    listSimpleProfiles,
    listBrands,
    getBrand,
    updateBrand,
    deleteBrand,
    getBrandFeed,
    setBrandFeed,
    listScheduledPosts,
    createScheduledPost,
    getScheduledPost,
    updateScheduledPost,
    patchScheduledPostFields,
    deleteScheduledPost,
    listDeletedPosts,
    restoreDeletedPost,
    getScheduledPostEvents,
    bulkSendPostsToReview,
    listLibraryPosts,
    createLibraryPost,
    getLibraryPost,
    updateLibraryPost,
    deleteLibraryPost,
    getBestTimes,
    getYoutubeCategories,
    getInstagramCatalogs,
    getPinterestBoards,
    createPinterestBoard,
    listScheduledPostNotes,
    createScheduledPostNote,
    updateScheduledPostNote,
    deleteScheduledPostNote,
    searchImages,
    searchVideos,
    createUploadTransaction,
    getUploadTransactionInfo,
    completeUploadTransaction,
    abortUploadTransaction,
    uploadMedia,
    getConversations,
    sendConversationMessage,
    verifyInboxAuthorizations,
    listInboxNotes,
    createInboxNote,
    updateInboxNote,
    deleteInboxNote,
    listPostComments,
    postComment,
    deleteComment,
    listReviews,
    replyToReview,
    deleteReviewReply,
    changeInboxStatus,
    getPostStats,
    getProviderPostTypes,
    getFacebookCompetitorPosts,
    getInstagramCompetitorPosts,
    getTwitterCompetitorPosts,
    listStudioReports,
    createStudioReport,
    deleteStudioReport,
    listReportVersions,
    getActiveReportVersion,
    getReportVersion,
    getReportGenerationStatus,
    deleteReportVersion,
    listHashtags,
    getTrendingHashtags,
    getHashtagValues,
    deleteHashtag,
    suggestInstagramHashtags,
    suggestSocialAccounts,
    normalizeImageUrl,
    listAiLanguages,
    startNaturalLanguageSchedulingJob,
    listNaturalLanguageJobs,
    getNaturalLanguageJob,
    cancelNaturalLanguageJob,
    listNaturalLanguagePosts,
    createAiPostCopy,
    runAiQuickAction,
    listSystemPrompts,
    customizeSystemPrompt,
    deleteSystemPrompt,
    customApiCall,
  ],
  triggers: [
    newScheduledPost,
    deletedScheduledPost,
    newLibraryPost,
    newConversation,
    newInboxNote,
    newPostCommentThread,
    newReview,
    newStudioReport,
    naturalLanguageJobStatusChanged,
    reportGenerationStatusChanged,
  ],
})
