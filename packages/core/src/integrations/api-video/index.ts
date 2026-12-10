import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import type { InputPropertyMap } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { resolveFileInput } from '../file-inputs'

type JsonObject = Record<string, unknown>
type Store = {
  get(key: string): Promise<unknown>
  put(key: string, value: unknown): Promise<unknown>
  delete(key: string): Promise<unknown>
}

const PROD_BASE_URL = 'https://ws.api.video'
const SANDBOX_BASE_URL = 'https://sandbox.api.video'
const WEBHOOK_EVENTS = [
  'live-stream.broadcast.started',
  'live-stream.broadcast.ended',
  'video.source.recorded',
  'video.encoding.quality.completed',
  'video.caption.generated',
  'video.summary.generated',
]
const LIVE_WEBHOOK_EVENTS = ['live-stream.broadcast.started', 'live-stream.broadcast.ended']
const VIDEO_WEBHOOK_EVENTS = ['video.source.recorded', 'video.encoding.quality.completed', 'video.caption.generated', 'video.summary.generated']
const ALLOWED_CUSTOM_PATH_PREFIXES = [
  '/videos',
  '/discarded/videos',
  '/tags',
  '/summaries',
  '/watermarks',
  '/upload-tokens',
  '/upload',
  '/live-streams',
  '/players',
  '/data/metrics',
  '/data/buckets',
  '/data/timeseries',
  '/webhooks',
]

function isObject(value: unknown): value is JsonObject {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function clean(values: JsonObject): JsonObject {
  const result: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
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

function stringList(value: unknown, label: string): string[] {
  if (!hasValue(value)) return []
  if (Array.isArray(value)) return value.map(item => String(item).trim()).filter(Boolean)
  if (typeof value === 'string') {
    const text = value.trim()
    if (!text) return []
    if (text.startsWith('[')) {
      const parsed = parseJson(text, label)
      if (!Array.isArray(parsed)) throw new Error(`${label} must be a JSON array or comma-separated string.`)
      return parsed.map(item => String(item).trim()).filter(Boolean)
    }
    return text.split(',').map(item => item.trim()).filter(Boolean)
  }
  throw new Error(`${label} must be a JSON array or comma-separated string.`)
}

function mergePayload(base: JsonObject, payload: unknown, label = 'Payload'): JsonObject {
  return clean({ ...base, ...jsonObject(payload, label) })
}

function encodeSegment(value: unknown, label: string): string {
  const text = String(value ?? '').trim()
  if (!text) throw new Error(`${label} is required.`)
  return encodeURIComponent(text)
}

function appendQueryValue(params: URLSearchParams, key: string, value: unknown): void {
  if (!hasValue(value)) return
  if (Array.isArray(value)) {
    for (const item of value) appendQueryValue(params, key, item)
    return
  }
  if (isObject(value)) {
    for (const [childKey, childValue] of Object.entries(value)) {
      appendQueryValue(params, `${key}[${childKey}]`, childValue)
    }
    return
  }
  params.append(key, String(value))
}

function appendQuery(path: string, queryValues?: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(clean(queryValues ?? {}))) appendQueryValue(params, key, value)
  const query = params.toString()
  return query ? `${path}${path.includes('?') ? '&' : '?'}${query}` : path
}

async function readResponse(response: Response): Promise<unknown> {
  if (response.status === 204) return { success: true, status: response.status }
  const text = await response.text()
  if (!text) return { success: true, status: response.status }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text, status: response.status }
  }
}

function authProps(auth: unknown): JsonObject {
  if (typeof auth === 'string') return { apiKey: auth, environment: 'production' }
  if (!isObject(auth)) return {}
  if (isObject(auth.props)) return { ...auth.props }
  return auth
}

function apiKeyFromAuth(auth: unknown): string {
  const apiKey = String(authProps(auth).apiKey ?? auth ?? '').trim()
  if (!apiKey || apiKey === '[object Object]') throw new Error('api.video API key is required.')
  return apiKey
}

function baseUrlFromAuth(auth: unknown, explicitEnvironment?: unknown): string {
  const environment = String(explicitEnvironment ?? authProps(auth).environment ?? 'production').trim().toLowerCase()
  return environment === 'sandbox' ? SANDBOX_BASE_URL : PROD_BASE_URL
}

async function bearerToken(auth: unknown): Promise<string> {
  const baseUrl = baseUrlFromAuth(auth)
  const response = await fetch(`${baseUrl}/auth/api-key`, {
    method: 'POST',
    redirect: 'manual',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ apiKey: apiKeyFromAuth(auth) }),
  })
  if (response.status >= 300 && response.status < 400) { await response.body?.cancel().catch(() => {}); throw new Error(`api.video rejected redirect (${response.status}).`) }
  if (!response.ok) { await response.body?.cancel().catch(() => {}); throw new Error(`api.video authentication error (${response.status}).`) }
  const payload = await readResponse(response)
  if (!isObject(payload) || typeof payload.access_token !== 'string') throw new Error('api.video did not return an access_token.')
  return payload.access_token
}

function normalizePath(path: string): string {
  const normalized = path.startsWith('/') ? path : `/${path}`
  if (/^https?:\/\//i.test(normalized) || normalized.startsWith('//')) throw new Error('api.video API path must be relative.')
  if (/%(?:2e|2f|5c)/i.test(normalized)) throw new Error('api.video API path must not contain encoded dot, slash, or backslash characters.')
  return normalized
}

function assertCustomPath(path: string): string {
  const normalized = normalizePath(path)
  if (!ALLOWED_CUSTOM_PATH_PREFIXES.some(prefix => normalized === prefix || normalized.startsWith(`${prefix}/`) || normalized.startsWith(`${prefix}?`))) {
    throw new Error(`api.video custom API path must start with one of: ${ALLOWED_CUSTOM_PATH_PREFIXES.join(', ')}.`)
  }
  return normalized
}

async function apiVideoRequest(auth: unknown, path: string, method = 'GET', options: { query?: JsonObject; body?: unknown } = {}): Promise<unknown> {
  const baseUrl = baseUrlFromAuth(auth)
  const normalizedPath = normalizePath(path)
  const url = new URL(`${baseUrl}${appendQuery(normalizedPath, options.query)}`)
  if (url.origin !== baseUrl) throw new Error('api.video API path escaped the configured host.')
  const hasBody = options.body !== undefined && !['GET', 'HEAD'].includes(method)
  const response = await fetch(url.toString(), {
    method,
    redirect: 'manual',
    headers: {
      Authorization: `Bearer ${await bearerToken(auth)}`,
      Accept: 'application/json',
      ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(hasBody ? { body: JSON.stringify(options.body) } : {}),
  })
  if (response.status >= 300 && response.status < 400) { await response.body?.cancel().catch(() => {}); throw new Error(`api.video rejected redirect (${response.status}).`) }
  if (!response.ok) { await response.body?.cancel().catch(() => {}); throw new Error(`api.video API error (${response.status}).`) }
  const payload = await readResponse(response)
  return payload
}

async function apiVideoFormRequest(auth: unknown, path: string, form: FormData, options: { query?: JsonObject; headers?: Record<string, string>; tokenOnly?: boolean; environment?: unknown } = {}): Promise<unknown> {
  const baseUrl = baseUrlFromAuth(auth, options.environment)
  const normalizedPath = normalizePath(path)
  const url = new URL(`${baseUrl}${appendQuery(normalizedPath, options.query)}`)
  if (url.origin !== baseUrl) throw new Error('api.video API path escaped the configured host.')
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...(options.headers ?? {}),
  }
  if (!options.tokenOnly) headers.Authorization = `Bearer ${await bearerToken(auth)}`
  const response = await fetch(url.toString(), { method: 'POST', redirect: 'manual', headers, body: form })
  if (response.status >= 300 && response.status < 400) { await response.body?.cancel().catch(() => {}); throw new Error(`api.video rejected redirect (${response.status}).`) }
  if (!response.ok) { await response.body?.cancel().catch(() => {}); throw new Error(`api.video API error (${response.status}).`) }
  const payload = await readResponse(response)
  return payload
}

async function appendFile(form: FormData, field: string, file: unknown, filename?: string, defaultMimeType = 'application/octet-stream'): Promise<void> {
  const resolved = await resolveFileInput(file, { defaultFilename: filename || field, defaultMimeType })
  const blob = new Blob([resolved.bytes], { type: resolved.mimeType || defaultMimeType })
  form.append(field, blob, filename || resolved.filename)
}

function itemList(payload: unknown): JsonObject[] {
  if (Array.isArray(payload)) return payload.filter(isObject)
  if (!isObject(payload)) return []
  const candidate = payload.data ?? payload.items ?? payload.results ?? payload.videos ?? payload.liveStreams ?? payload.webhooks
  return Array.isArray(candidate) ? candidate.filter(isObject) : []
}

function itemId(item: JsonObject): string {
  return String(item.videoId ?? item.liveStreamId ?? item.playerId ?? item.webhookId ?? item.summaryId ?? item.id ?? item.token ?? item.uri ?? '').trim()
}

function itemFingerprint(item: JsonObject): JsonObject {
  return {
    id: itemId(item),
    title: item.title ?? item.name,
    status: item.status,
    updatedAt: item.updatedAt,
    createdAt: item.createdAt,
    publishedAt: item.publishedAt,
    discarded: item.discarded,
    broadcasting: item.broadcasting,
    sourceStatus: item.sourceStatus,
    encoding: item.encoding,
    ingest: item.ingest,
  }
}

const currentPageProp = Property.Number({ displayName: 'Current Page', required: false, defaultValue: 1 })
const pageSizeProp = Property.Number({ displayName: 'Page Size', description: 'Allowed by api.video: 1-100. Default is 25.', required: false, defaultValue: 25 })
const sortOrderProp = Property.StaticDropdown({
  displayName: 'Sort Order',
  required: false,
  options: { options: [{ label: 'Ascending', value: 'asc' }, { label: 'Descending', value: 'desc' }] },
})
const queryProp = Property.Json({ displayName: 'Additional Query Parameters', description: 'Optional documented api.video query parameters, including deep objects such as metadata or filterBy.', required: false })
const payloadProp = Property.Json({ displayName: 'Additional Payload Fields', description: 'Optional documented api.video JSON body fields to merge into this request.', required: false })
const videoIdProp = Property.ShortText({ displayName: 'Video ID', required: true })
const liveStreamIdProp = Property.ShortText({ displayName: 'Live Stream ID', required: true })
const playerIdProp = Property.ShortText({ displayName: 'Player ID', required: true })
const languageProp = Property.ShortText({ displayName: 'Language', description: 'IETF language tag such as en, fr, or sr-Cyrl.', required: true })
const fileNameProp = Property.ShortText({ displayName: 'Filename', required: false })
const contentRangeProp = Property.ShortText({ displayName: 'Content-Range', description: 'Optional Content-Range header for progressive uploads.', required: false })

function withPagination(props: JsonObject, extra: JsonObject = {}): JsonObject {
  return clean({
    currentPage: props.currentPage ?? 1,
    pageSize: props.pageSize ?? 25,
    sortBy: props.sortBy,
    sortOrder: props.sortOrder,
    ...extra,
    ...jsonObject(props.query, 'Additional Query Parameters'),
  })
}

function listAction(name: string, displayName: string, description: string, path: string, extraProps: InputPropertyMap = {}, queryBuilder: (props: JsonObject) => JsonObject = props => withPagination(props)) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      currentPage: currentPageProp,
      pageSize: pageSizeProp,
      ...extraProps,
      query: queryProp,
    },
    async run(context) {
      return apiVideoRequest(context.auth, path, 'GET', { query: queryBuilder(context.propsValue as JsonObject) })
    },
  })
}

function getAction(name: string, displayName: string, description: string, idKey: string, idLabel: string, path: (id: string, props: JsonObject) => string, extraProps: InputPropertyMap = {}) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      [idKey]: Property.ShortText({ displayName: idLabel, required: true }),
      ...extraProps,
    },
    async run(context) {
      const props = context.propsValue as JsonObject
      return apiVideoRequest(context.auth, path(encodeSegment(props[idKey], idLabel), props))
    },
  })
}

function payloadAction(name: string, displayName: string, description: string, method: string, path: (props: JsonObject) => string, props: InputPropertyMap, body: (props: JsonObject) => JsonObject = values => jsonObject(values.payload, 'Payload')) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props,
    async run(context) {
      const values = context.propsValue as JsonObject
      return apiVideoRequest(context.auth, path(values), method, { body: body(values) })
    },
  })
}

function deleteAction(name: string, displayName: string, description: string, idKey: string, idLabel: string, path: (id: string, props: JsonObject) => string, confirmationWord: string, extraProps: InputPropertyMap = {}) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      [idKey]: Property.ShortText({ displayName: idLabel, required: true }),
      ...extraProps,
      confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${confirmationWord} followed by the ${idLabel}.`, required: true }),
    },
    async run(context) {
      const props = context.propsValue as JsonObject & { confirmation: string }
      if (props.confirmation !== `${confirmationWord} ${props[idKey]}`) throw new Error(`Confirmation must match ${confirmationWord} <${idKey}>.`)
      return apiVideoRequest(context.auth, path(encodeSegment(props[idKey], idLabel), props), 'DELETE')
    },
  })
}

const listVideosAction = listAction('list_videos', 'List Videos', 'List and search api.video VOD video objects.', '/videos', {
  title: Property.ShortText({ displayName: 'Title Search', required: false }),
  description: Property.ShortText({ displayName: 'Description Search', required: false }),
  liveStreamId: Property.ShortText({ displayName: 'Live Stream ID', required: false }),
  tags: Property.LongText({ displayName: 'Tags CSV or JSON Array', required: false }),
  metadata: Property.Json({ displayName: 'Metadata Filter Object', required: false }),
  sortBy: Property.StaticDropdown({ displayName: 'Sort By', required: false, options: { options: ['title', 'createdAt', 'publishedAt', 'updatedAt'].map(value => ({ label: value, value })) } }),
  sortOrder: sortOrderProp,
}, props => withPagination(props, {
  title: props.title,
  description: props.description,
  liveStreamId: props.liveStreamId,
  'tags[]': stringList(props.tags, 'Tags'),
  metadata: jsonObject(props.metadata, 'Metadata Filter Object'),
}))

const createVideoAction = payloadAction('create_video', 'Create Video', 'Create an api.video video object, optionally from an existing URL/source video and with transcript/summary settings.', 'POST', () => '/videos', {
  title: Property.ShortText({ displayName: 'Title', required: true }),
  description: Property.LongText({ displayName: 'Description', required: false }),
  source: Property.ShortText({ displayName: 'Source URL or Video ID', required: false }),
  public: Property.Checkbox({ displayName: 'Public', required: false, defaultValue: true }),
  panoramic: Property.Checkbox({ displayName: 'Panoramic', required: false }),
  mp4Support: Property.Checkbox({ displayName: 'MP4 Support', required: false }),
  playerId: Property.ShortText({ displayName: 'Player ID', required: false }),
  language: Property.ShortText({ displayName: 'Language', required: false }),
  transcript: Property.Checkbox({ displayName: 'Generate Transcript', required: false }),
  transcriptSummary: Property.Checkbox({ displayName: 'Generate Transcript Summary', required: false }),
  transcriptSummaryAttributes: Property.ShortText({ displayName: 'Transcript Summary Attributes CSV or JSON Array', description: 'Allowed values include abstract and takeaways.', required: false }),
  tags: Property.LongText({ displayName: 'Tags CSV or JSON Array', required: false }),
  metadata: Property.Json({ displayName: 'Metadata Array', description: 'Array of { key, value } entries.', required: false }),
  clip: Property.Json({ displayName: 'Clip Object', required: false }),
  watermark: Property.Json({ displayName: 'Watermark Object', required: false }),
  payload: payloadProp,
}, props => mergePayload({
  title: props.title,
  description: props.description,
  source: props.source,
  public: props.public,
  panoramic: props.panoramic,
  mp4Support: props.mp4Support,
  playerId: props.playerId,
  language: props.language,
  transcript: props.transcript,
  transcriptSummary: props.transcriptSummary,
  transcriptSummaryAttributes: stringList(props.transcriptSummaryAttributes, 'Transcript Summary Attributes'),
  tags: stringList(props.tags, 'Tags'),
  metadata: jsonArray(props.metadata, 'Metadata Array'),
  clip: jsonObject(props.clip, 'Clip Object'),
  watermark: jsonObject(props.watermark, 'Watermark Object'),
}, props.payload))

const getVideoAction = getAction('get_video', 'Get Video', 'Retrieve an api.video video object by ID.', 'videoId', 'Video ID', id => `/videos/${id}`)
const updateVideoAction = payloadAction('update_video', 'Update Video', 'Update an api.video video object. Tags and metadata overwrite existing lists when supplied.', 'PATCH', props => `/videos/${encodeSegment(props.videoId, 'Video ID')}`, {
  videoId: videoIdProp,
  title: Property.ShortText({ displayName: 'Title', required: false }),
  description: Property.LongText({ displayName: 'Description', required: false }),
  public: Property.Checkbox({ displayName: 'Public', required: false }),
  panoramic: Property.Checkbox({ displayName: 'Panoramic', required: false }),
  mp4Support: Property.Checkbox({ displayName: 'MP4 Support', required: false }),
  playerId: Property.ShortText({ displayName: 'Player ID', required: false }),
  language: Property.ShortText({ displayName: 'Language', required: false }),
  transcript: Property.Checkbox({ displayName: 'Generate Transcript', required: false }),
  transcriptSummary: Property.Checkbox({ displayName: 'Generate Transcript Summary', required: false }),
  transcriptSummaryAttributes: Property.ShortText({ displayName: 'Transcript Summary Attributes CSV or JSON Array', required: false }),
  tags: Property.LongText({ displayName: 'Tags CSV or JSON Array', required: false }),
  metadata: Property.Json({ displayName: 'Metadata Array', required: false }),
  clip: Property.Json({ displayName: 'Clip Object', required: false }),
  watermark: Property.Json({ displayName: 'Watermark Object', required: false }),
  payload: payloadProp,
}, props => mergePayload({
  title: props.title,
  description: props.description,
  public: props.public,
  panoramic: props.panoramic,
  mp4Support: props.mp4Support,
  playerId: props.playerId,
  language: props.language,
  transcript: props.transcript,
  transcriptSummary: props.transcriptSummary,
  transcriptSummaryAttributes: stringList(props.transcriptSummaryAttributes, 'Transcript Summary Attributes'),
  tags: stringList(props.tags, 'Tags'),
  metadata: jsonArray(props.metadata, 'Metadata Array'),
  clip: jsonObject(props.clip, 'Clip Object'),
  watermark: jsonObject(props.watermark, 'Watermark Object'),
}, props.payload))
const deleteVideoAction = deleteAction('delete_video', 'Delete Video', 'Delete an api.video VOD video object.', 'videoId', 'Video ID', id => `/videos/${id}`, 'DELETE')
const getVideoStatusAction = getAction('get_video_status', 'Get Video Status', 'Retrieve upload/ingest and encoding status for a video.', 'videoId', 'Video ID', id => `/videos/${id}/status`)
const listDiscardedVideosAction = listAction('list_discarded_videos', 'List Discarded Videos', 'List videos currently in discarded/restore state.', '/discarded/videos', {
  title: Property.ShortText({ displayName: 'Title Search', required: false }),
  description: Property.ShortText({ displayName: 'Description Search', required: false }),
  tags: Property.LongText({ displayName: 'Tags CSV or JSON Array', required: false }),
  metadata: Property.Json({ displayName: 'Metadata Filter Object', required: false }),
  sortBy: Property.StaticDropdown({ displayName: 'Sort By', required: false, options: { options: ['title', 'createdAt', 'publishedAt', 'updatedAt'].map(value => ({ label: value, value })) } }),
  sortOrder: sortOrderProp,
}, props => withPagination(props, {
  title: props.title,
  description: props.description,
  'tags[]': stringList(props.tags, 'Tags'),
  metadata: jsonObject(props.metadata, 'Metadata Filter Object'),
}))
const getDiscardedVideoAction = getAction('get_discarded_video', 'Get Discarded Video', 'Retrieve a discarded api.video video object by ID.', 'videoId', 'Video ID', id => `/discarded/videos/${id}`)
const restoreDiscardedVideoAction = payloadAction('restore_discarded_video', 'Restore Discarded Video', 'Restore a discarded video by setting discarded to false.', 'PATCH', props => `/discarded/videos/${encodeSegment(props.videoId, 'Video ID')}`, {
  videoId: videoIdProp,
  confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type RESTORE followed by the Video ID.', required: true }),
}, props => {
  if (props.confirmation !== `RESTORE ${props.videoId}`) throw new Error('Confirmation must match RESTORE <videoId>.')
  return { discarded: false }
})

const uploadVideoFileAction = createAction({
  name: 'upload_video_file',
  displayName: 'Upload Video File',
  description: 'Upload a source video file to an existing api.video video object. Regular upload supports files up to the provider limit; use Content-Range for progressive chunks.',
  requireAuth: true,
  props: {
    videoId: videoIdProp,
    file: Property.File({ displayName: 'Video File', required: true }),
    filename: fileNameProp,
    contentRange: contentRangeProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const form = new FormData()
    await appendFile(form, 'file', props.file, String(props.filename || 'video.mp4'), 'video/mp4')
    return apiVideoFormRequest(context.auth, `/videos/${encodeSegment(props.videoId, 'Video ID')}/source`, form, { headers: clean({ 'Content-Range': props.contentRange }) as Record<string, string> })
  },
})

const uploadVideoWithTokenAction = createAction({
  name: 'upload_video_with_token',
  displayName: 'Upload Video With Delegated Token',
  description: 'Upload a video file using a delegated upload token. The api.video endpoint does not require bearer auth, but this action remains in the integration catalog for agent workflows.',
  requireAuth: false,
  props: {
    token: Property.ShortText({ displayName: 'Delegated Upload Token', required: true }),
    file: Property.File({ displayName: 'Video File', required: true }),
    filename: fileNameProp,
    contentRange: contentRangeProp,
    environment: Property.StaticDropdown({ displayName: 'Environment', required: false, defaultValue: 'production', options: { options: [{ label: 'Production', value: 'production' }, { label: 'Sandbox', value: 'sandbox' }] } }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const form = new FormData()
    await appendFile(form, 'file', props.file, String(props.filename || 'video.mp4'), 'video/mp4')
    return apiVideoFormRequest(undefined, '/upload', form, {
      tokenOnly: true,
      environment: props.environment,
      query: { token: props.token },
      headers: clean({ 'Content-Range': props.contentRange }) as Record<string, string>,
    })
  },
})

const uploadThumbnailAction = createAction({
  name: 'upload_thumbnail',
  displayName: 'Upload Video Thumbnail',
  description: 'Upload a JPG, PNG, or WebP thumbnail for a video.',
  requireAuth: true,
  props: { videoId: videoIdProp, file: Property.File({ displayName: 'Image File', required: true }), filename: fileNameProp },
  async run(context) {
    const props = context.propsValue as JsonObject
    const form = new FormData()
    await appendFile(form, 'file', props.file, String(props.filename || 'thumbnail.jpg'), 'image/jpeg')
    return apiVideoFormRequest(context.auth, `/videos/${encodeSegment(props.videoId, 'Video ID')}/thumbnail`, form)
  },
})
const setThumbnailTimecodeAction = payloadAction('set_thumbnail_timecode', 'Set Thumbnail Timecode', 'Pick a video frame to use as the thumbnail.', 'PATCH', props => `/videos/${encodeSegment(props.videoId, 'Video ID')}/thumbnail`, {
  videoId: videoIdProp,
  timecode: Property.ShortText({ displayName: 'Timecode', description: 'Examples: 00:01:00.000, 00:01:00:12, or 124 seconds.', required: true }),
}, props => ({ timecode: props.timecode }))

const listTagsAction = listAction('list_tags', 'List Tags', 'List video tags in the current api.video workspace.', '/tags', {
  value: Property.ShortText({ displayName: 'Value Search', required: false }),
  sortBy: Property.StaticDropdown({ displayName: 'Sort By', required: false, options: { options: ['value', 'createdAt'].map(value => ({ label: value, value })) } }),
  sortOrder: sortOrderProp,
}, props => withPagination(props, { value: props.value }))

const uploadWatermarkAction = createAction({
  name: 'upload_watermark',
  displayName: 'Upload Watermark',
  description: 'Upload a JPG or PNG watermark image.',
  requireAuth: true,
  props: { file: Property.File({ displayName: 'Watermark Image', required: true }), filename: fileNameProp },
  async run(context) {
    const props = context.propsValue as JsonObject
    const form = new FormData()
    await appendFile(form, 'file', props.file, String(props.filename || 'watermark.png'), 'image/png')
    return apiVideoFormRequest(context.auth, '/watermarks', form)
  },
})
const listWatermarksAction = listAction('list_watermarks', 'List Watermarks', 'List uploaded api.video watermarks.', '/watermarks', { sortBy: Property.ShortText({ displayName: 'Sort By', required: false }), sortOrder: sortOrderProp })
const deleteWatermarkAction = deleteAction('delete_watermark', 'Delete Watermark', 'Delete an uploaded watermark.', 'watermarkId', 'Watermark ID', id => `/watermarks/${id}`, 'DELETE')

const listUploadTokensAction = listAction('list_upload_tokens', 'List Upload Tokens', 'List active delegated upload tokens.', '/upload-tokens', {
  sortBy: Property.StaticDropdown({ displayName: 'Sort By', required: false, options: { options: ['createdAt', 'ttl'].map(value => ({ label: value, value })) } }),
  sortOrder: sortOrderProp,
})
const createUploadTokenAction = payloadAction('create_upload_token', 'Create Upload Token', 'Generate a delegated upload token.', 'POST', () => '/upload-tokens', {
  ttl: Property.Number({ displayName: 'TTL Seconds', description: '0 means no expiration according to api.video.', required: false, defaultValue: 0 }),
  payload: payloadProp,
}, props => mergePayload({ ttl: props.ttl ?? 0 }, props.payload))
const getUploadTokenAction = getAction('get_upload_token', 'Get Upload Token', 'Retrieve delegated upload token details.', 'uploadToken', 'Upload Token', id => `/upload-tokens/${id}`)
const deleteUploadTokenAction = deleteAction('delete_upload_token', 'Delete Upload Token', 'Delete a delegated upload token.', 'uploadToken', 'Upload Token', id => `/upload-tokens/${id}`, 'DELETE')

const listLiveStreamsAction = listAction('list_live_streams', 'List Live Streams', 'List api.video live streams.', '/live-streams', {
  streamKey: Property.ShortText({ displayName: 'Stream Key', required: false }),
  name: Property.ShortText({ displayName: 'Name Search', required: false }),
  sortBy: Property.StaticDropdown({ displayName: 'Sort By', required: false, options: { options: ['name', 'createdAt', 'updatedAt'].map(value => ({ label: value, value })) } }),
  sortOrder: sortOrderProp,
}, props => withPagination(props, { streamKey: props.streamKey, name: props.name }))
const createLiveStreamAction = payloadAction('create_live_stream', 'Create Live Stream', 'Create an api.video live stream, optionally with restream destinations.', 'POST', () => '/live-streams', {
  name: Property.ShortText({ displayName: 'Name', required: true }),
  public: Property.Checkbox({ displayName: 'Public', required: false }),
  playerId: Property.ShortText({ displayName: 'Player ID', required: false }),
  restreams: Property.Json({ displayName: 'Restreams Array', description: 'Array of { name, serverUrl, streamKey }. Up to 5 destinations.', required: false }),
  payload: payloadProp,
}, props => mergePayload({ name: props.name, public: props.public, playerId: props.playerId, restreams: jsonArray(props.restreams, 'Restreams Array') }, props.payload))
const getLiveStreamAction = getAction('get_live_stream', 'Get Live Stream', 'Retrieve a live stream by ID.', 'liveStreamId', 'Live Stream ID', id => `/live-streams/${id}`)
const updateLiveStreamAction = payloadAction('update_live_stream', 'Update Live Stream', 'Update live stream metadata, player, visibility, or restream destinations.', 'PATCH', props => `/live-streams/${encodeSegment(props.liveStreamId, 'Live Stream ID')}`, {
  liveStreamId: liveStreamIdProp,
  name: Property.ShortText({ displayName: 'Name', required: false }),
  public: Property.Checkbox({ displayName: 'Public', required: false }),
  playerId: Property.ShortText({ displayName: 'Player ID', required: false }),
  restreams: Property.Json({ displayName: 'Restreams Array', description: 'Complete replacement list of restream destinations.', required: false }),
  payload: payloadProp,
}, props => mergePayload({ name: props.name, public: props.public, playerId: props.playerId, restreams: jsonArray(props.restreams, 'Restreams Array') }, props.payload))
const deleteLiveStreamAction = deleteAction('delete_live_stream', 'Delete Live Stream', 'Delete an api.video live stream.', 'liveStreamId', 'Live Stream ID', id => `/live-streams/${id}`, 'DELETE')
const uploadLiveStreamThumbnailAction = createAction({
  name: 'upload_live_stream_thumbnail',
  displayName: 'Upload Live Stream Thumbnail',
  description: 'Upload a JPG, PNG, or WebP thumbnail for a live stream.',
  requireAuth: true,
  props: { liveStreamId: liveStreamIdProp, file: Property.File({ displayName: 'Image File', required: true }), filename: fileNameProp },
  async run(context) {
    const props = context.propsValue as JsonObject
    const form = new FormData()
    await appendFile(form, 'file', props.file, String(props.filename || 'thumbnail.jpg'), 'image/jpeg')
    return apiVideoFormRequest(context.auth, `/live-streams/${encodeSegment(props.liveStreamId, 'Live Stream ID')}/thumbnail`, form)
  },
})
const deleteLiveStreamThumbnailAction = deleteAction('delete_live_stream_thumbnail', 'Delete Live Stream Thumbnail', 'Delete a live stream thumbnail.', 'liveStreamId', 'Live Stream ID', id => `/live-streams/${id}/thumbnail`, 'DELETE')
const completeLiveStreamAction = createAction({
  name: 'complete_live_stream',
  displayName: 'Complete Live Stream',
  description: 'Complete a live stream to finalize it.',
  requireAuth: true,
  props: { liveStreamId: liveStreamIdProp },
  async run(context) {
    const props = context.propsValue as JsonObject
    return apiVideoRequest(context.auth, `/live-streams/${encodeSegment(props.liveStreamId, 'Live Stream ID')}/complete`, 'PUT')
  },
})

const listCaptionsAction = createAction({
  name: 'list_captions',
  displayName: 'List Captions',
  description: 'List captions for a video.',
  requireAuth: true,
  props: { videoId: videoIdProp, currentPage: currentPageProp, pageSize: pageSizeProp, query: queryProp },
  async run(context) {
    const props = context.propsValue as JsonObject
    return apiVideoRequest(context.auth, `/videos/${encodeSegment(props.videoId, 'Video ID')}/captions`, 'GET', { query: withPagination(props) })
  },
})
const getCaptionAction = getAction('get_caption', 'Get Caption', 'Retrieve a caption by video ID and language.', 'videoId', 'Video ID', (id, props) => `/videos/${id}/captions/${encodeSegment(props.language, 'Language')}`, { language: languageProp })
const uploadCaptionAction = createAction({
  name: 'upload_caption',
  displayName: 'Upload Caption',
  description: 'Upload a VTT caption track for a video/language.',
  requireAuth: true,
  props: { videoId: videoIdProp, language: languageProp, file: Property.File({ displayName: 'VTT File', required: true }), filename: fileNameProp },
  async run(context) {
    const props = context.propsValue as JsonObject
    const form = new FormData()
    await appendFile(form, 'file', props.file, String(props.filename || `${props.language}.vtt`), 'text/vtt')
    return apiVideoFormRequest(context.auth, `/videos/${encodeSegment(props.videoId, 'Video ID')}/captions/${encodeSegment(props.language, 'Language')}`, form)
  },
})
const updateCaptionAction = payloadAction('update_caption', 'Update Caption', 'Set whether a caption language is the default caption.', 'PATCH', props => `/videos/${encodeSegment(props.videoId, 'Video ID')}/captions/${encodeSegment(props.language, 'Language')}`, {
  videoId: videoIdProp,
  language: languageProp,
  default: Property.Checkbox({ displayName: 'Default Caption', required: false }),
  payload: payloadProp,
}, props => mergePayload({ default: props.default }, props.payload))
const deleteCaptionAction = deleteAction('delete_caption', 'Delete Caption', 'Delete a caption track for a video/language.', 'videoId', 'Video ID', (id, props) => `/videos/${id}/captions/${encodeSegment(props.language, 'Language')}`, 'DELETE', { language: languageProp })

const listChaptersAction = createAction({
  name: 'list_chapters',
  displayName: 'List Chapters',
  description: 'List chapter tracks for a video.',
  requireAuth: true,
  props: { videoId: videoIdProp, currentPage: currentPageProp, pageSize: pageSizeProp, query: queryProp },
  async run(context) {
    const props = context.propsValue as JsonObject
    return apiVideoRequest(context.auth, `/videos/${encodeSegment(props.videoId, 'Video ID')}/chapters`, 'GET', { query: withPagination(props) })
  },
})
const getChapterAction = getAction('get_chapter', 'Get Chapter', 'Retrieve a chapter track by video ID and language.', 'videoId', 'Video ID', (id, props) => `/videos/${id}/chapters/${encodeSegment(props.language, 'Language')}`, { language: languageProp })
const uploadChapterAction = createAction({
  name: 'upload_chapter',
  displayName: 'Upload Chapter',
  description: 'Upload a VTT chapter file for a video/language.',
  requireAuth: true,
  props: { videoId: videoIdProp, language: languageProp, file: Property.File({ displayName: 'VTT File', required: true }), filename: fileNameProp },
  async run(context) {
    const props = context.propsValue as JsonObject
    const form = new FormData()
    await appendFile(form, 'file', props.file, String(props.filename || `${props.language}-chapters.vtt`), 'text/vtt')
    return apiVideoFormRequest(context.auth, `/videos/${encodeSegment(props.videoId, 'Video ID')}/chapters/${encodeSegment(props.language, 'Language')}`, form)
  },
})
const deleteChapterAction = deleteAction('delete_chapter', 'Delete Chapter', 'Delete a chapter track for a video/language.', 'videoId', 'Video ID', (id, props) => `/videos/${id}/chapters/${encodeSegment(props.language, 'Language')}`, 'DELETE', { language: languageProp })

const listPlayersAction = listAction('list_players', 'List Players', 'List player themes.', '/players', {
  sortBy: Property.StaticDropdown({ displayName: 'Sort By', required: false, options: { options: ['name', 'createdAt', 'updatedAt'].map(value => ({ label: value, value })) } }),
  sortOrder: sortOrderProp,
})
const playerPayloadProps: InputPropertyMap = {
  name: Property.ShortText({ displayName: 'Name', required: false }),
  text: Property.ShortText({ displayName: 'Text Color', required: false }),
  link: Property.ShortText({ displayName: 'Link Color', required: false }),
  linkHover: Property.ShortText({ displayName: 'Link Hover Color', required: false }),
  linkActive: Property.ShortText({ displayName: 'Link Active Color', required: false }),
  trackPlayed: Property.ShortText({ displayName: 'Track Played Color', required: false }),
  trackUnplayed: Property.ShortText({ displayName: 'Track Unplayed Color', required: false }),
  trackBackground: Property.ShortText({ displayName: 'Track Background Color', required: false }),
  backgroundTop: Property.ShortText({ displayName: 'Background Top Color', required: false }),
  backgroundBottom: Property.ShortText({ displayName: 'Background Bottom Color', required: false }),
  backgroundText: Property.ShortText({ displayName: 'Background Text Color', required: false }),
  enableApi: Property.Checkbox({ displayName: 'Enable API', required: false }),
  enableControls: Property.Checkbox({ displayName: 'Enable Controls', required: false }),
  forceAutoplay: Property.Checkbox({ displayName: 'Force Autoplay', required: false }),
  hideTitle: Property.Checkbox({ displayName: 'Hide Title', required: false }),
  forceLoop: Property.Checkbox({ displayName: 'Force Loop', required: false }),
  assets: Property.Json({ displayName: 'Assets Object', required: false }),
  payload: payloadProp,
}
function playerBody(props: JsonObject): JsonObject {
  return mergePayload({
    name: props.name,
    text: props.text,
    link: props.link,
    linkHover: props.linkHover,
    linkActive: props.linkActive,
    trackPlayed: props.trackPlayed,
    trackUnplayed: props.trackUnplayed,
    trackBackground: props.trackBackground,
    backgroundTop: props.backgroundTop,
    backgroundBottom: props.backgroundBottom,
    backgroundText: props.backgroundText,
    enableApi: props.enableApi,
    enableControls: props.enableControls,
    forceAutoplay: props.forceAutoplay,
    hideTitle: props.hideTitle,
    forceLoop: props.forceLoop,
    assets: jsonObject(props.assets, 'Assets Object'),
  }, props.payload)
}
const createPlayerAction = payloadAction('create_player', 'Create Player', 'Create an api.video player theme.', 'POST', () => '/players', playerPayloadProps, playerBody)
const getPlayerAction = getAction('get_player', 'Get Player', 'Retrieve a player theme by ID.', 'playerId', 'Player ID', id => `/players/${id}`)
const updatePlayerAction = payloadAction('update_player', 'Update Player', 'Update an api.video player theme.', 'PATCH', props => `/players/${encodeSegment(props.playerId, 'Player ID')}`, { playerId: playerIdProp, ...playerPayloadProps }, playerBody)
const deletePlayerAction = deleteAction('delete_player', 'Delete Player', 'Delete a player theme.', 'playerId', 'Player ID', id => `/players/${id}`, 'DELETE')
const uploadPlayerLogoAction = createAction({
  name: 'upload_player_logo',
  displayName: 'Upload Player Logo',
  description: 'Upload a logo image and optional click-through link for a player theme.',
  requireAuth: true,
  props: { playerId: playerIdProp, file: Property.File({ displayName: 'Logo Image', required: true }), filename: fileNameProp, link: Property.ShortText({ displayName: 'Logo Link', required: false }) },
  async run(context) {
    const props = context.propsValue as JsonObject
    const form = new FormData()
    await appendFile(form, 'file', props.file, String(props.filename || 'logo.png'), 'image/png')
    if (hasValue(props.link)) form.append('link', String(props.link))
    return apiVideoFormRequest(context.auth, `/players/${encodeSegment(props.playerId, 'Player ID')}/logo`, form)
  },
})
const deletePlayerLogoAction = deleteAction('delete_player_logo', 'Delete Player Logo', 'Delete the logo from a player theme.', 'playerId', 'Player ID', id => `/players/${id}/logo`, 'DELETE')

const analyticsMetricProp = Property.ShortText({ displayName: 'Metric', description: 'Examples: play, play-total, impression, watch-time.', required: true })
const analyticsProps: InputPropertyMap = {
  from: Property.ShortText({ displayName: 'From', description: 'Start date/time accepted by api.video analytics.', required: false }),
  to: Property.ShortText({ displayName: 'To', required: false }),
  unique: Property.Checkbox({ displayName: 'Unique', required: false }),
  viewDuration: Property.ShortText({ displayName: 'View Duration', required: false }),
  filterBy: Property.Json({ displayName: 'Filter By', description: 'Deep object filters such as mediaId, mediaType, country, deviceType, browser, tag, or referrer.', required: false }),
  query: queryProp,
}
function analyticsQuery(props: JsonObject): JsonObject {
  return clean({ from: props.from, to: props.to, unique: props.unique, viewDuration: props.viewDuration, filterBy: jsonObject(props.filterBy, 'Filter By'), ...jsonObject(props.query, 'Additional Query Parameters') })
}
const getAggregatedMetricsAction = createAction({
  name: 'get_aggregated_metrics',
  displayName: 'Get Aggregated Metrics',
  description: 'Retrieve aggregated api.video analytics metrics.',
  requireAuth: true,
  props: { metric: analyticsMetricProp, aggregation: Property.ShortText({ displayName: 'Aggregation', description: 'Examples: total.', required: true }), ...analyticsProps },
  async run(context) {
    const props = context.propsValue as JsonObject
    return apiVideoRequest(context.auth, `/data/metrics/${encodeSegment(props.metric, 'Metric')}/${encodeSegment(props.aggregation, 'Aggregation')}`, 'GET', { query: analyticsQuery(props) })
  },
})
const getMetricsBreakdownAction = createAction({
  name: 'get_metrics_breakdown',
  displayName: 'Get Metrics Breakdown',
  description: 'Retrieve api.video analytics bucket breakdowns by a dimension.',
  requireAuth: true,
  props: {
    metric: analyticsMetricProp,
    breakdown: Property.ShortText({ displayName: 'Breakdown', description: 'Examples: country, device-type, media-id, browser.', required: true }),
    currentPage: currentPageProp,
    pageSize: pageSizeProp,
    sortBy: Property.ShortText({ displayName: 'Sort By', required: false }),
    sortOrder: sortOrderProp,
    ...analyticsProps,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return apiVideoRequest(context.auth, `/data/buckets/${encodeSegment(props.metric, 'Metric')}/${encodeSegment(props.breakdown, 'Breakdown')}`, 'GET', { query: withPagination(props, analyticsQuery(props)) })
  },
})
const getMetricsTimeseriesAction = createAction({
  name: 'get_metrics_timeseries',
  displayName: 'Get Metrics Timeseries',
  description: 'Retrieve api.video analytics metrics over time.',
  requireAuth: true,
  props: {
    metric: analyticsMetricProp,
    interval: Property.ShortText({ displayName: 'Interval', description: 'Provider-supported time interval.', required: false }),
    currentPage: currentPageProp,
    pageSize: pageSizeProp,
    sortBy: Property.ShortText({ displayName: 'Sort By', required: false }),
    sortOrder: sortOrderProp,
    ...analyticsProps,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return apiVideoRequest(context.auth, `/data/timeseries/${encodeSegment(props.metric, 'Metric')}`, 'GET', { query: withPagination(props, { ...analyticsQuery(props), interval: props.interval }) })
  },
})

const listSummariesAction = listAction('list_summaries', 'List Summaries', 'List generated video summaries.', '/summaries', {
  videoId: Property.ShortText({ displayName: 'Video ID', required: false }),
  origin: Property.ShortText({ displayName: 'Origin', required: false }),
  sourceStatus: Property.ShortText({ displayName: 'Source Status', required: false }),
  sortBy: Property.ShortText({ displayName: 'Sort By', required: false }),
  sortOrder: sortOrderProp,
}, props => withPagination(props, { videoId: props.videoId, origin: props.origin, sourceStatus: props.sourceStatus }))
const generateSummaryAction = payloadAction('generate_summary', 'Generate Summary', 'Generate or initialize a summary for a video.', 'POST', () => '/summaries', {
  videoId: videoIdProp,
  origin: Property.StaticDropdown({ displayName: 'Origin', required: false, options: { options: [{ label: 'Auto', value: 'auto' }] } }),
  attributes: Property.ShortText({ displayName: 'Attributes CSV or JSON Array', description: 'Allowed values: abstract, takeaways.', required: false }),
  payload: payloadProp,
}, props => mergePayload({ videoId: props.videoId, origin: props.origin, attributes: stringList(props.attributes, 'Attributes') }, props.payload))
const getSummarySourceAction = getAction('get_summary_source', 'Get Summary Source', 'Retrieve source/details for a summary.', 'summaryId', 'Summary ID', id => `/summaries/${id}/source`)
const updateSummarySourceAction = payloadAction('update_summary_source', 'Update Summary Source', 'Update a summary source with abstract and up to three takeaways.', 'PATCH', props => `/summaries/${encodeSegment(props.summaryId, 'Summary ID')}/source`, {
  summaryId: Property.ShortText({ displayName: 'Summary ID', required: true }),
  abstract: Property.LongText({ displayName: 'Abstract', required: false }),
  takeaways: Property.LongText({ displayName: 'Takeaways CSV or JSON Array', required: false }),
  payload: payloadProp,
}, props => mergePayload({ abstract: props.abstract, takeaways: stringList(props.takeaways, 'Takeaways') }, props.payload))
const deleteSummaryAction = deleteAction('delete_summary', 'Delete Summary', 'Delete a video summary.', 'summaryId', 'Summary ID', id => `/summaries/${id}`, 'DELETE')

const listWebhooksAction = listAction('list_webhooks', 'List Webhooks', 'List api.video webhook subscriptions.', '/webhooks', {
  events: Property.ShortText({ displayName: 'Events Filter', required: false }),
}, props => withPagination(props, { events: props.events }))
const createWebhookAction = payloadAction('create_webhook', 'Create Webhook', 'Create an api.video webhook subscription.', 'POST', () => '/webhooks', {
  events: Property.ShortText({ displayName: 'Events CSV or JSON Array', description: `Allowed events: ${WEBHOOK_EVENTS.join(', ')}`, required: true }),
  url: Property.ShortText({ displayName: 'Webhook URL', required: true }),
  payload: payloadProp,
}, props => mergePayload({ events: stringList(props.events, 'Events'), url: props.url }, props.payload))
const getWebhookAction = getAction('get_webhook', 'Get Webhook', 'Retrieve webhook subscription details.', 'webhookId', 'Webhook ID', id => `/webhooks/${id}`)
const deleteWebhookAction = deleteAction('delete_webhook', 'Delete Webhook', 'Delete an api.video webhook subscription.', 'webhookId', 'Webhook ID', id => `/webhooks/${id}`, 'DELETE')

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Call a documented api.video REST path in the supported VOD, live, player, analytics, upload-token, summary, watermark, and webhook families.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({ displayName: 'Method', required: true, defaultValue: 'GET', options: { options: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'].map(value => ({ label: value, value })) } }),
    path: Property.ShortText({ displayName: 'Path', description: 'Relative api.video path, for example /videos or /webhooks/{id}.', required: true }),
    query: queryProp,
    body: Property.Json({ displayName: 'JSON Body', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const method = String(props.method || 'GET').toUpperCase()
    return apiVideoRequest(context.auth, assertCustomPath(String(props.path || '')), method, { query: jsonObject(props.query, 'Query Parameters'), body: parseJson(props.body, 'JSON Body') })
  },
})

async function listVideosForTrigger(auth: unknown, props: JsonObject): Promise<JsonObject[]> {
  const payload = await apiVideoRequest(auth, '/videos', 'GET', { query: withPagination({ ...props, currentPage: 1, pageSize: props.pageSize ?? 100 }, {
    title: props.title,
    description: props.description,
    liveStreamId: props.liveStreamId,
    sortBy: props.sortBy ?? 'updatedAt',
    sortOrder: props.sortOrder ?? 'desc',
  }) })
  return itemList(payload)
}

async function listLiveStreamsForTrigger(auth: unknown, props: JsonObject): Promise<JsonObject[]> {
  const payload = await apiVideoRequest(auth, '/live-streams', 'GET', { query: withPagination({ ...props, currentPage: 1, pageSize: props.pageSize ?? 100 }, {
    name: props.name,
    sortBy: props.sortBy ?? 'updatedAt',
    sortOrder: props.sortOrder ?? 'desc',
  }) })
  return itemList(payload)
}

async function listSummariesForTrigger(auth: unknown, props: JsonObject): Promise<JsonObject[]> {
  const payload = await apiVideoRequest(auth, '/summaries', 'GET', { query: withPagination({ ...props, currentPage: 1, pageSize: props.pageSize ?? 100 }, {
    videoId: props.videoId,
    sourceStatus: props.sourceStatus,
  }) })
  return itemList(payload)
}

function pollingTrigger(config: {
  name: string
  displayName: string
  description: string
  storeKey: (props: JsonObject) => string
  list: (auth: unknown, props: JsonObject) => Promise<JsonObject[]>
  props: InputPropertyMap
  predicate: (previous: JsonObject | undefined, current: JsonObject) => boolean
  sampleData: JsonObject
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
      const ctx = context as unknown as { auth: unknown; propsValue: JsonObject; store: Store }
      const items = await config.list(ctx.auth, ctx.propsValue)
      await ctx.store.put(config.storeKey(ctx.propsValue), Object.fromEntries(items.map(item => [itemId(item), itemFingerprint(item)]).filter(([id]) => id)))
    },
    async onDisable(context) {
      const ctx = context as unknown as { propsValue: JsonObject; store: Store }
      await ctx.store.delete(config.storeKey(ctx.propsValue))
    },
    async test(context) {
      const ctx = context as unknown as { auth: unknown; propsValue: JsonObject }
      return config.list(ctx.auth, { ...ctx.propsValue, pageSize: 5 })
    },
    async run(context) {
      const ctx = context as unknown as { auth: unknown; propsValue: JsonObject; store: Store }
      const key = config.storeKey(ctx.propsValue)
      const previous = await ctx.store.get(key) as Record<string, JsonObject> | undefined
      const items = await config.list(ctx.auth, ctx.propsValue)
      const next = Object.fromEntries(items.map(item => [itemId(item), itemFingerprint(item)]).filter(([id]) => id))
      await ctx.store.put(key, next)
      if (!previous) return []
      return items.filter(item => config.predicate(previous[itemId(item)], item))
    },
  })
}

const videoTriggerProps: InputPropertyMap = {
  pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 100 }),
  title: Property.ShortText({ displayName: 'Title Search', required: false }),
  description: Property.ShortText({ displayName: 'Description Search', required: false }),
  liveStreamId: Property.ShortText({ displayName: 'Live Stream ID', required: false }),
}

const videoCreatedOrUpdatedTrigger = pollingTrigger({
  name: 'video_created_or_updated',
  displayName: 'Video Created Or Updated',
  description: 'Poll api.video videos and emit new or changed records after the initial baseline.',
  storeKey: () => 'apiVideo:video_created_or_updated',
  list: listVideosForTrigger,
  props: videoTriggerProps,
  predicate: (previous, current) => !previous || JSON.stringify(previous) !== JSON.stringify(itemFingerprint(current)),
  sampleData: { videoId: 'vi4k0jvEUuaTdRAEjQ4Jfrgz', title: 'Campaign launch', updatedAt: '2026-07-01T00:00:00Z' },
})

const videoEncodingCompletedTrigger = pollingTrigger({
  name: 'video_encoding_completed',
  displayName: 'Video Encoding Completed',
  description: 'Poll video statuses and emit records that newly become playable or encoded.',
  storeKey: () => 'apiVideo:video_encoding_completed',
  list: async (auth, props) => {
    const videos = await listVideosForTrigger(auth, props)
    const enriched: JsonObject[] = []
    for (const video of videos.slice(0, Number(props.statusLimit ?? 25))) {
      const id = itemId(video)
      if (!id) continue
      const status = await apiVideoRequest(auth, `/videos/${encodeSegment(id, 'Video ID')}/status`) as JsonObject
      enriched.push({ ...video, status })
    }
    return enriched
  },
  props: { ...videoTriggerProps, statusLimit: Property.Number({ displayName: 'Status Check Limit', required: false, defaultValue: 25 }) },
  predicate: (previous, current) => {
    const status = current.status as JsonObject | undefined
    const encoding = isObject(status?.encoding) ? status.encoding : {}
    const playable = encoding.playable === true
    const qualities = Array.isArray(encoding.qualities) ? encoding.qualities : []
    const encoded = qualities.some(item => isObject(item) && String(item.status ?? '').toLowerCase() === 'encoded')
    return (playable || encoded) && JSON.stringify(previous?.status) !== JSON.stringify(status)
  },
  sampleData: { videoId: 'vi4k0jvEUuaTdRAEjQ4Jfrgz', status: { encoding: { playable: true } } },
})

const liveStreamChangedTrigger = pollingTrigger({
  name: 'live_stream_changed',
  displayName: 'Live Stream Changed',
  description: 'Poll live streams and emit new or changed live stream records after the initial baseline.',
  storeKey: () => 'apiVideo:live_stream_changed',
  list: listLiveStreamsForTrigger,
  props: {
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 100 }),
    name: Property.ShortText({ displayName: 'Name Search', required: false }),
  },
  predicate: (previous, current) => !previous || JSON.stringify(previous) !== JSON.stringify(itemFingerprint(current)),
  sampleData: { liveStreamId: 'li400mYKSgQ6xs7taUeSaEKr', name: 'Launch live', broadcasting: true },
})

const liveStreamStartedTrigger = pollingTrigger({
  name: 'live_stream_started',
  displayName: 'Live Stream Started',
  description: 'Poll live streams and emit records that newly start broadcasting.',
  storeKey: () => 'apiVideo:live_stream_started',
  list: listLiveStreamsForTrigger,
  props: {
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 100 }),
    name: Property.ShortText({ displayName: 'Name Search', required: false }),
  },
  predicate: (previous, current) => previous?.broadcasting !== true && current.broadcasting === true,
  sampleData: { liveStreamId: 'li400mYKSgQ6xs7taUeSaEKr', broadcasting: true },
})

const summaryGeneratedTrigger = pollingTrigger({
  name: 'summary_generated',
  displayName: 'Summary Generated',
  description: 'Poll summaries and emit records that newly reach a completed source status.',
  storeKey: props => `apiVideo:summary_generated:${props.videoId ?? 'all'}`,
  list: listSummariesForTrigger,
  props: {
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 100 }),
    videoId: Property.ShortText({ displayName: 'Video ID', required: false }),
    sourceStatus: Property.ShortText({ displayName: 'Source Status Filter', required: false }),
  },
  predicate: (previous, current) => String(previous?.sourceStatus ?? '').toLowerCase() !== 'completed' && String(current.sourceStatus ?? '').toLowerCase() === 'completed',
  sampleData: { summaryId: 'summary_123', videoId: 'vi4k0jvEUuaTdRAEjQ4Jfrgz', sourceStatus: 'completed' },
})

function payloadBody(payload: unknown): JsonObject {
  if (isObject(payload) && isObject(payload.body)) return payload.body
  if (isObject(payload)) return payload
  return {}
}

function headerValue(headers: unknown, name: string): string {
  if (!isObject(headers)) return ''
  const lower = name.toLowerCase()
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === lower) return Array.isArray(value) ? String(value[0] ?? '') : String(value ?? '')
  }
  return ''
}

function rawPayloadString(payload: unknown, body: JsonObject): string | undefined {
  if (isObject(payload)) {
    if (typeof payload.rawBody === 'string') return payload.rawBody
    if (typeof payload.raw === 'string') return payload.raw
    if (typeof payload.body === 'string') return payload.body
  }
  return Object.keys(body).length ? undefined : ''
}

function bytesToHex(bytes: Uint8Array): string {
  return [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('')
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

async function hmacSha256(secret: string, message: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message)))
}

async function verifyWebhookSignature(secret: string | undefined, signature: string, rawBody?: string): Promise<boolean | undefined> {
  if (!secret || !signature) return undefined
  if (rawBody === undefined) return false
  const digest = await hmacSha256(secret, rawBody)
  const normalized = signature.trim()
  return normalized === bytesToHex(digest) || normalized === bytesToBase64(digest)
}

function webhookTrigger(name: string, displayName: string, description: string, defaultEvents?: string[]) {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.WEBHOOK,
    requireAuth: true,
    props: {
      events: Property.ShortText({ displayName: 'Events CSV or JSON Array', description: 'Optional event filter. Leave blank to accept the trigger default events.', required: false }),
      webhookSignatureSecret: Property.ShortText({ displayName: 'Webhook Signature Secret', description: 'Optional api.video signatureSecret returned by create/get/list webhook calls.', required: false }),
      requireValidSignature: Property.Checkbox({ displayName: 'Require Valid Signature', description: 'Requires X-Api-Video-Signature to match the raw request body when rawBody is available.', required: false, defaultValue: false }),
    },
    sampleData: { type: defaultEvents?.[0] ?? 'video.encoding.quality.completed', videoId: 'vi4k0jvEUuaTdRAEjQ4Jfrgz', _signature_verified: true },
    async onEnable(context) {
      await context.store.put(`${name}:webhookUrl`, context.webhookUrl)
    },
    async onDisable(context) {
      await context.store.delete(`${name}:webhookUrl`)
    },
    async run(context) {
      const props = context.propsValue as JsonObject
      const body = payloadBody(context.payload)
      const headers = isObject(context.payload) ? context.payload.headers : undefined
      const eventType = String(body.type ?? body.event ?? body.event_type ?? '')
      const configuredEvents = stringList(props.events, 'Events')
      const allowedEvents = configuredEvents.length ? configuredEvents : defaultEvents
      if (allowedEvents?.length && eventType && !allowedEvents.includes(eventType)) return []
      const signature = headerValue(headers, 'X-Api-Video-Signature')
      const webhookId = headerValue(headers, 'X-Api-Video-WebhookID')
      const rawBody = rawPayloadString(context.payload, body)
      const verified = await verifyWebhookSignature(String(props.webhookSignatureSecret || '').trim(), signature, rawBody)
      if (props.requireValidSignature === true && verified !== true) throw new Error('api.video webhook signature verification failed.')
      return [{
        ...body,
        _event_type: eventType || undefined,
        _webhook_id: webhookId || undefined,
        _signature_header_present: Boolean(signature),
        _signature_checked: verified !== undefined && rawBody !== undefined,
        ...(verified !== undefined ? { _signature_verified: verified } : {}),
      }]
    },
  })
}

const webhookEventReceivedTrigger = webhookTrigger('webhook_event_received', 'Webhook Event Received', 'Receive any manually or API-configured api.video webhook event and optionally verify X-Api-Video-Signature.', WEBHOOK_EVENTS)
const videoWebhookEventTrigger = webhookTrigger('video_webhook_event', 'Video Webhook Event', 'Receive api.video VOD webhook events.', VIDEO_WEBHOOK_EVENTS)
const liveWebhookEventTrigger = webhookTrigger('live_webhook_event', 'Live Webhook Event', 'Receive api.video live stream webhook events.', LIVE_WEBHOOK_EVENTS)

export const apiVideo = createPiece({
  displayName: 'api.video',
  description: 'Video hosting, upload, live streaming, player themes, analytics, captions, chapters, summaries, delegated uploads, and webhooks for api.video.',
  logoUrl: 'https://weavz.io/integrations/api-video.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES, PieceCategory.MARKETING],
  auth: PieceAuth.CustomAuth({
    description: 'api.video API key. Actions exchange it for short-lived bearer tokens through the official /auth/api-key endpoint.',
    required: true,
    props: {
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', description: 'Your production or sandbox api.video API key.', required: true }),
      environment: Property.StaticDropdown({ displayName: 'Environment', required: true, defaultValue: 'production', options: { options: [{ label: 'Production', value: 'production' }, { label: 'Sandbox', value: 'sandbox' }] } }),
    },
  }),
  actions: [
    listVideosAction,
    createVideoAction,
    getVideoAction,
    updateVideoAction,
    deleteVideoAction,
    listDiscardedVideosAction,
    getDiscardedVideoAction,
    restoreDiscardedVideoAction,
    getVideoStatusAction,
    uploadVideoFileAction,
    uploadVideoWithTokenAction,
    uploadThumbnailAction,
    setThumbnailTimecodeAction,
    listTagsAction,
    uploadWatermarkAction,
    listWatermarksAction,
    deleteWatermarkAction,
    listUploadTokensAction,
    createUploadTokenAction,
    getUploadTokenAction,
    deleteUploadTokenAction,
    listLiveStreamsAction,
    createLiveStreamAction,
    getLiveStreamAction,
    updateLiveStreamAction,
    deleteLiveStreamAction,
    uploadLiveStreamThumbnailAction,
    deleteLiveStreamThumbnailAction,
    completeLiveStreamAction,
    listCaptionsAction,
    getCaptionAction,
    uploadCaptionAction,
    updateCaptionAction,
    deleteCaptionAction,
    listChaptersAction,
    getChapterAction,
    uploadChapterAction,
    deleteChapterAction,
    listPlayersAction,
    createPlayerAction,
    getPlayerAction,
    updatePlayerAction,
    deletePlayerAction,
    uploadPlayerLogoAction,
    deletePlayerLogoAction,
    getAggregatedMetricsAction,
    getMetricsBreakdownAction,
    getMetricsTimeseriesAction,
    listSummariesAction,
    generateSummaryAction,
    getSummarySourceAction,
    updateSummarySourceAction,
    deleteSummaryAction,
    listWebhooksAction,
    createWebhookAction,
    getWebhookAction,
    deleteWebhookAction,
    customApiCallAction,
  ],
  triggers: [
    webhookEventReceivedTrigger,
    videoWebhookEventTrigger,
    liveWebhookEventTrigger,
    videoCreatedOrUpdatedTrigger,
    videoEncodingCompletedTrigger,
    liveStreamChangedTrigger,
    liveStreamStartedTrigger,
    summaryGeneratedTrigger,
  ],
})
