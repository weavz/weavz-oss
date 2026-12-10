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

const BASE_URL = 'https://dev.vdocipher.com'
const API_PREFIX = '/api'

function isObject(value: unknown): value is JsonObject {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function clean(values: JsonObject): JsonObject {
  const body: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value) && value.length === 0) continue
    if (isObject(value) && Object.keys(value).length === 0) continue
    body[key] = value
  }
  return body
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

function encodeSegment(value: unknown, label: string): string {
  const text = String(value ?? '').trim()
  if (!text) throw new Error(`${label} is required.`)
  return encodeURIComponent(text)
}

function appendQuery(path: string, queryValues?: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(clean(queryValues ?? {}))) {
    if (Array.isArray(value)) params.set(key, value.map(item => String(item)).join(','))
    else params.set(key, String(value))
  }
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

function errorText(payload: unknown): string {
  if (isObject(payload)) {
    const value = payload.message ?? payload.error ?? payload.detail ?? payload.body
    if (typeof value === 'string') return value
  }
  return typeof payload === 'string' ? payload : JSON.stringify(payload)
}

function authHeader(auth: unknown): string {
  const apiSecret = String(auth ?? '').trim()
  if (!apiSecret) throw new Error('VdoCipher API secret is required.')
  return `Apisecret ${apiSecret}`
}

function normalizePath(path: string): string {
  const normalized = path.startsWith('/') ? path : `/${path}`
  if (/^https?:\/\//i.test(normalized) || normalized.startsWith('//')) throw new Error('VdoCipher API path must be relative.')
  if (/%(?:2e|2f|5c)/i.test(normalized)) throw new Error('VdoCipher API path must not contain encoded dot, slash, or backslash characters.')
  if (!normalized.startsWith(API_PREFIX)) throw new Error(`VdoCipher API path must start with ${API_PREFIX}.`)
  return normalized
}

async function vdocipherRequest(auth: unknown, path: string, method = 'GET', options: { query?: JsonObject; body?: unknown } = {}): Promise<unknown> {
  const normalizedPath = normalizePath(path)
  const url = new URL(`${BASE_URL}${appendQuery(normalizedPath, options.query)}`)
  if (url.origin !== BASE_URL) throw new Error('VdoCipher API path escaped the dev.vdocipher.com host.')
  const hasBody = options.body !== undefined && !['GET', 'HEAD'].includes(method)
  const response = await fetch(url.toString(), {
    method,
    headers: {
      Authorization: authHeader(auth),
      Accept: 'application/json',
      ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(hasBody ? { body: JSON.stringify(options.body) } : {}),
  })
  const payload = await readResponse(response)
  if (!response.ok) throw new Error(`VdoCipher API error (${response.status}): ${errorText(payload)}`)
  return payload
}

async function vdocipherFormRequest(auth: unknown, path: string, form: FormData, query?: JsonObject): Promise<unknown> {
  const normalizedPath = normalizePath(path)
  const url = new URL(`${BASE_URL}${appendQuery(normalizedPath, query)}`)
  if (url.origin !== BASE_URL) throw new Error('VdoCipher API path escaped the dev.vdocipher.com host.')
  const response = await fetch(url.toString(), {
    method: 'POST',
    headers: {
      Authorization: authHeader(auth),
      Accept: 'application/json',
    },
    body: form,
  })
  const payload = await readResponse(response)
  if (!response.ok) throw new Error(`VdoCipher API error (${response.status}): ${errorText(payload)}`)
  return payload
}

async function appendFile(form: FormData, field: string, file: unknown, filename?: string, defaultMimeType?: string): Promise<void> {
  const resolved = await resolveFileInput(file, { defaultFilename: filename || field, defaultMimeType: defaultMimeType || 'application/octet-stream' })
  const blob = new Blob([resolved.bytes], { type: resolved.mimeType || defaultMimeType || 'application/octet-stream' })
  form.append(field, blob, filename || resolved.filename)
}

const pageProp = Property.Number({ displayName: 'Page', required: false, defaultValue: 1 })
const limitProp = Property.Number({ displayName: 'Limit', required: false, defaultValue: 40 })
const payloadProp = Property.Json({ displayName: 'Payload', description: 'Optional provider JSON body fields to merge into this documented VdoCipher request.', required: false })

function videoListQuery(props: JsonObject): JsonObject {
  return clean({
    page: props.page ?? 1,
    limit: props.limit ?? 40,
    q: props.query,
    tags: stringList(props.tags, 'Tags'),
    folderId: props.folderId,
  })
}

function itemList(payload: unknown): JsonObject[] {
  if (Array.isArray(payload)) return payload.filter(isObject)
  if (!isObject(payload)) return []
  const candidate = payload.rows ?? payload.videos ?? payload.items ?? payload.data ?? payload.result ?? payload.results ?? payload.folders ?? payload.hooks
  if (Array.isArray(candidate)) return candidate.filter(isObject)
  return []
}

function itemFingerprint(item: JsonObject): JsonObject {
  return {
    id: item.id ?? item.videoId ?? item.videoID ?? item.uuid,
    title: item.title,
    status: item.status,
    upload_time: item.upload_time ?? item.uploadTime,
    tags: item.tags,
    folderId: item.folderId,
    updated: item.updated ?? item.updatedAt,
  }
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
      return vdocipherRequest(context.auth, path(values), method, { body: body(values) })
    },
  })
}

const listVideosAction = createAction({
  name: 'list_videos',
  displayName: 'List Videos',
  description: 'List and search VdoCipher videos with pagination, tag, and folder filters.',
  requireAuth: true,
  props: {
    page: pageProp,
    limit: limitProp,
    query: Property.ShortText({ displayName: 'Search Query', required: false }),
    tags: Property.LongText({ displayName: 'Tags', description: 'Comma-separated or JSON array. Multiple tags narrow results to videos with every tag.', required: false }),
    folderId: Property.ShortText({ displayName: 'Folder ID', required: false }),
  },
  async run(context) {
    return vdocipherRequest(context.auth, '/api/videos', 'GET', { query: videoListQuery(context.propsValue as JsonObject) })
  },
})

const getVideoAction = createAction({
  name: 'get_video',
  displayName: 'Get Video',
  description: 'Get one VdoCipher video record and its upload/encoding status.',
  requireAuth: true,
  props: {
    videoId: Property.ShortText({ displayName: 'Video ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return vdocipherRequest(context.auth, `/api/videos/${encodeSegment(props.videoId, 'Video ID')}`)
  },
})

const getVideoMetaAction = createAction({
  name: 'get_video_meta',
  displayName: 'Get Video Meta',
  description: 'Get poster URLs and metadata for one VdoCipher video.',
  requireAuth: true,
  props: {
    videoId: Property.ShortText({ displayName: 'Video ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return vdocipherRequest(context.auth, `/api/meta/${encodeSegment(props.videoId, 'Video ID')}`)
  },
})

const generatePlaybackOtpAction = payloadAction(
  'generate_playback_otp',
  'Generate Playback OTP',
  'Generate a VdoCipher playback OTP for secure player authorization.',
  'POST',
  props => `/api/videos/${encodeSegment(props.videoId, 'Video ID')}/otp`,
  {
    videoId: Property.ShortText({ displayName: 'Video ID', required: true }),
    ttl: Property.Number({ displayName: 'TTL Seconds', description: 'Optional OTP time-to-live in seconds.', required: false, defaultValue: 300 }),
    annotateCode: Property.LongText({ displayName: 'Watermark Annotate Code', required: false }),
    userId: Property.ShortText({ displayName: 'Viewer User ID', description: 'Optional viewer identifier for VdoCipher analytics.', required: false }),
    payload: payloadProp,
  },
  props => clean({
    ttl: props.ttl,
    annotate: props.annotateCode,
    userId: props.userId,
    ...jsonObject(props.payload, 'Payload'),
  }),
)

const createUploadCredentialsAction = createAction({
  name: 'create_upload_credentials',
  displayName: 'Create Upload Credentials',
  description: 'Create VdoCipher upload credentials for a browser/server upload flow.',
  requireAuth: true,
  props: {
    title: Property.ShortText({ displayName: 'Title', required: true }),
    folderId: Property.ShortText({ displayName: 'Folder ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return vdocipherRequest(context.auth, '/api/videos', 'PUT', { query: clean({ title: props.title, folderId: props.folderId }) })
  },
})

const importVideoFromUrlAction = payloadAction(
  'import_video_from_url',
  'Import Video From URL',
  'Import a video into VdoCipher from an HTTP, HTTPS, or FTP URL.',
  'PUT',
  () => '/api/videos/importUrl',
  {
    url: Property.LongText({ displayName: 'Source URL', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    folderId: Property.ShortText({ displayName: 'Folder ID', required: false }),
    payload: payloadProp,
  },
  props => clean({ url: props.url, title: props.title, folderId: props.folderId, ...jsonObject(props.payload, 'Payload') }),
)

const renameVideoAction = payloadAction(
  'rename_video',
  'Rename Video',
  'Rename a VdoCipher video.',
  'POST',
  props => `/api/videos/${encodeSegment(props.videoId, 'Video ID')}`,
  {
    videoId: Property.ShortText({ displayName: 'Video ID', required: true }),
    title: Property.ShortText({ displayName: 'New Title', required: true }),
  },
  props => ({ title: props.title }),
)

const deleteVideosAction = createAction({
  name: 'delete_videos',
  displayName: 'Delete Videos',
  description: 'Delete one or more VdoCipher videos. Type DELETE followed by the comma-separated video IDs.',
  requireAuth: true,
  props: {
    videoIds: Property.LongText({ displayName: 'Video IDs', description: 'Comma-separated or JSON array of video IDs.', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the comma-separated video IDs.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { confirmation: string }
    const ids = stringList(props.videoIds, 'Video IDs')
    if (ids.length === 0) throw new Error('At least one video ID is required.')
    const joined = ids.join(',')
    if (props.confirmation !== `DELETE ${joined}`) throw new Error('Confirmation must match DELETE <videoIds>.')
    return vdocipherRequest(context.auth, '/api/videos', 'DELETE', { query: { videos: joined } })
  },
})

const listTagsAction = createAction({
  name: 'list_tags',
  displayName: 'List Tags',
  description: 'List all tags applied to VdoCipher videos.',
  requireAuth: true,
  props: {},
  async run(context) {
    return vdocipherRequest(context.auth, '/api/videos/tags')
  },
})

const searchVideosByTagsAction = createAction({
  name: 'search_videos_by_tags',
  displayName: 'Search Videos By Tags',
  description: 'Search VdoCipher videos that match one or more tags.',
  requireAuth: true,
  props: {
    tags: Property.LongText({ displayName: 'Tags', description: 'Comma-separated or JSON array.', required: true }),
    page: pageProp,
    limit: limitProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return vdocipherRequest(context.auth, '/api/videos', 'GET', {
      query: clean({ tags: stringList(props.tags, 'Tags'), page: props.page ?? 1, limit: props.limit ?? 40 }),
    })
  },
})

const addTagsToVideosAction = payloadAction(
  'add_tags_to_videos',
  'Add Tags To Videos',
  'Add one or more tags to one or more VdoCipher videos.',
  'POST',
  () => '/api/videos/tags',
  {
    videoIds: Property.LongText({ displayName: 'Video IDs', description: 'Comma-separated or JSON array of video IDs.', required: true }),
    tags: Property.LongText({ displayName: 'Tags', description: 'Comma-separated or JSON array of tags to add.', required: true }),
  },
  props => ({ videos: stringList(props.videoIds, 'Video IDs'), tags: stringList(props.tags, 'Tags') }),
)

const replaceVideoTagsAction = payloadAction(
  'replace_video_tags',
  'Replace Video Tags',
  'Replace the complete tag set on one or more VdoCipher videos.',
  'PUT',
  () => '/api/videos/tags',
  {
    videoIds: Property.LongText({ displayName: 'Video IDs', description: 'Comma-separated or JSON array of video IDs.', required: true }),
    tags: Property.LongText({ displayName: 'Replacement Tags', description: 'Comma-separated or JSON array. Use the Clear Video Tags action for an empty list.', required: true }),
  },
  props => ({ videos: stringList(props.videoIds, 'Video IDs'), tags: stringList(props.tags, 'Replacement Tags') }),
)

const clearVideoTagsAction = createAction({
  name: 'clear_video_tags',
  displayName: 'Clear Video Tags',
  description: 'Remove all tags from one or more VdoCipher videos.',
  requireAuth: true,
  props: {
    videoIds: Property.LongText({ displayName: 'Video IDs', description: 'Comma-separated or JSON array of video IDs.', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type CLEAR_TAGS followed by the comma-separated video IDs.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { confirmation: string }
    const ids = stringList(props.videoIds, 'Video IDs')
    const joined = ids.join(',')
    if (!joined) throw new Error('At least one video ID is required.')
    if (props.confirmation !== `CLEAR_TAGS ${joined}`) throw new Error('Confirmation must match CLEAR_TAGS <videoIds>.')
    return vdocipherRequest(context.auth, '/api/videos/tags', 'PUT', { body: { videos: ids, tags: [] } })
  },
})

const listSubfoldersAction = createAction({
  name: 'list_subfolders',
  displayName: 'List Subfolders',
  description: 'List VdoCipher subfolders for a folder ID.',
  requireAuth: true,
  props: {
    folderId: Property.ShortText({ displayName: 'Folder ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return vdocipherRequest(context.auth, `/api/videos/folders/${encodeSegment(props.folderId, 'Folder ID')}`)
  },
})

const searchFoldersAction = payloadAction(
  'search_folders',
  'Search Folders',
  'Search VdoCipher folders by name.',
  'POST',
  () => '/api/videos/folders/search',
  {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    exact: Property.Checkbox({ displayName: 'Exact Match', required: false, defaultValue: false }),
  },
  props => clean({ name: props.name, exact: props.exact }),
)

const createFolderAction = payloadAction(
  'create_folder',
  'Create Folder',
  'Create a VdoCipher folder under a parent folder.',
  'POST',
  () => '/api/videos/folders',
  {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    parent: Property.ShortText({ displayName: 'Parent Folder ID', required: false }),
  },
  props => clean({ name: props.name, parent: props.parent }),
)

const renameFolderAction = payloadAction(
  'rename_folder',
  'Rename Folder',
  'Rename a VdoCipher folder.',
  'PUT',
  props => `/api/videos/folders/${encodeSegment(props.folderId, 'Folder ID')}`,
  {
    folderId: Property.ShortText({ displayName: 'Folder ID', required: true }),
    name: Property.ShortText({ displayName: 'New Name', required: true }),
  },
  props => ({ name: props.name }),
)

const deleteFolderAction = createAction({
  name: 'delete_folder',
  displayName: 'Delete Folder',
  description: 'Delete a VdoCipher folder. Videos inside the folder move to the parent folder.',
  requireAuth: true,
  props: {
    folderId: Property.ShortText({ displayName: 'Folder ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the folder ID.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { confirmation: string }
    if (props.confirmation !== `DELETE ${props.folderId}`) throw new Error('Confirmation must match DELETE <folderId>.')
    return vdocipherRequest(context.auth, `/api/videos/folders/${encodeSegment(props.folderId, 'Folder ID')}`, 'DELETE')
  },
})

const listVideoFilesAction = createAction({
  name: 'list_video_files',
  displayName: 'List Video Files',
  description: 'List files associated with a VdoCipher video, including captions and posters.',
  requireAuth: true,
  props: {
    videoId: Property.ShortText({ displayName: 'Video ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return vdocipherRequest(context.auth, `/api/videos/${encodeSegment(props.videoId, 'Video ID')}/files/`)
  },
})

const uploadCaptionFileAction = createAction({
  name: 'upload_caption_file',
  displayName: 'Upload Caption File',
  description: 'Upload a VTT caption file for a VdoCipher video.',
  requireAuth: true,
  props: {
    videoId: Property.ShortText({ displayName: 'Video ID', required: true }),
    language: Property.ShortText({ displayName: 'Language', description: 'ISO 639-1 language code such as en.', required: true }),
    file: Property.File({ displayName: 'Caption File', description: 'VTT file as URL, data URL, base64, Blob, or inline file object.', required: true }),
    fileName: Property.ShortText({ displayName: 'Filename', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const form = new FormData()
    await appendFile(form, 'file', props.file, typeof props.fileName === 'string' ? props.fileName : undefined, 'text/vtt')
    return vdocipherFormRequest(context.auth, `/api/videos/${encodeSegment(props.videoId, 'Video ID')}/files/`, form, { language: props.language })
  },
})

const uploadPosterFileAction = createAction({
  name: 'upload_poster_file',
  displayName: 'Upload Poster File',
  description: 'Upload a poster image for a VdoCipher video.',
  requireAuth: true,
  props: {
    videoId: Property.ShortText({ displayName: 'Video ID', required: true }),
    file: Property.File({ displayName: 'Poster Image', description: 'Image file as URL, data URL, base64, Blob, or inline file object.', required: true }),
    fileName: Property.ShortText({ displayName: 'Filename', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const form = new FormData()
    await appendFile(form, 'file', props.file, typeof props.fileName === 'string' ? props.fileName : undefined, 'image/jpeg')
    return vdocipherFormRequest(context.auth, `/api/videos/${encodeSegment(props.videoId, 'Video ID')}/files/`, form)
  },
})

const deleteVideoFileAction = createAction({
  name: 'delete_video_file',
  displayName: 'Delete Video File',
  description: 'Delete an uploaded caption or poster file from a VdoCipher video.',
  requireAuth: true,
  props: {
    videoId: Property.ShortText({ displayName: 'Video ID', required: true }),
    fileId: Property.ShortText({ displayName: 'File ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the file ID.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { confirmation: string }
    if (props.confirmation !== `DELETE ${props.fileId}`) throw new Error('Confirmation must match DELETE <fileId>.')
    return vdocipherRequest(context.auth, `/api/videos/${encodeSegment(props.videoId, 'Video ID')}/files/${encodeSegment(props.fileId, 'File ID')}`, 'DELETE')
  },
})

const listWebhooksAction = createAction({
  name: 'list_webhooks',
  displayName: 'List Webhooks',
  description: 'List VdoCipher account webhooks.',
  requireAuth: true,
  props: {},
  async run(context) {
    return vdocipherRequest(context.auth, '/api/hooks/')
  },
})

const createWebhookAction = payloadAction(
  'create_webhook',
  'Create Webhook',
  'Create a VdoCipher webhook such as video:ready or video:readyall.',
  'POST',
  () => '/api/hooks/',
  {
    value: Property.LongText({ displayName: 'Webhook URL', required: true }),
    event: Property.StaticDropdown({
      displayName: 'Event',
      required: true,
      defaultValue: 'video:ready',
      options: { options: [
        { label: 'Video Ready', value: 'video:ready' },
        { label: 'All Renditions Ready', value: 'video:readyall' },
      ] },
    }),
    status: Property.Number({ displayName: 'Status', description: 'Use 1 for enabled.', required: false, defaultValue: 1 }),
    payload: payloadProp,
  },
  props => clean({ type: 'http', value: props.value, event: props.event, status: props.status ?? 1, ...jsonObject(props.payload, 'Payload') }),
)

function hookUuid(payload: unknown): string | undefined {
  if (!isObject(payload)) return undefined
  const value = payload.uuid ?? payload.hookId ?? payload.id
  return hasValue(value) ? String(value) : undefined
}

const deleteWebhookAction = createAction({
  name: 'delete_webhook',
  displayName: 'Delete Webhook',
  description: 'Delete a VdoCipher webhook by UUID.',
  requireAuth: true,
  props: {
    uuid: Property.ShortText({ displayName: 'Webhook UUID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the webhook UUID.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { confirmation: string }
    if (props.confirmation !== `DELETE ${props.uuid}`) throw new Error('Confirmation must match DELETE <uuid>.')
    return vdocipherRequest(context.auth, '/api/hooks/', 'DELETE', { body: { uuid: props.uuid } })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a bounded VdoCipher API call under documented video, metadata, folder, tag, file, OTP, upload, and hook paths.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({ displayName: 'Method', required: true, defaultValue: 'GET', options: { options: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map(value => ({ label: value, value })) } }),
    path: Property.ShortText({ displayName: 'Path', description: 'Relative VdoCipher API path, for example /api/videos.', required: true }),
    query: Property.Json({ displayName: 'Query Parameters', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { method: string; path: string }
    const normalized = props.path.startsWith('/') ? props.path : `/${props.path}`
    const allowed = ['/api/videos', '/api/meta', '/api/hooks']
    if (!allowed.some(prefix => normalized.startsWith(prefix))) throw new Error(`Custom VdoCipher path must start with one of: ${allowed.join(', ')}.`)
    return vdocipherRequest(context.auth, normalized, props.method, {
      query: jsonObject(props.query, 'Query Parameters'),
      body: props.method === 'GET' ? undefined : jsonObject(props.body, 'Body'),
    })
  },
})

async function listVideosForPolling(auth: unknown, props: JsonObject): Promise<JsonObject[]> {
  return itemList(await vdocipherRequest(auth, '/api/videos', 'GET', { query: videoListQuery({ ...props, page: 1, limit: props.limit ?? 40 }) }))
}

function pollingVideoTrigger(name: string, displayName: string, description: string, predicate: (previous: JsonObject | undefined, current: JsonObject) => boolean, sampleData: JsonObject) {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: {
      limit: limitProp,
      query: Property.ShortText({ displayName: 'Search Query', required: false }),
      tags: Property.LongText({ displayName: 'Tags', description: 'Comma-separated or JSON array.', required: false }),
      folderId: Property.ShortText({ displayName: 'Folder ID', required: false }),
    },
    sampleData,
    async onEnable(context) {
      const ctx = context as unknown as { auth: unknown; propsValue: JsonObject; store: Store }
      const videos = await listVideosForPolling(ctx.auth, ctx.propsValue)
      await ctx.store.put(`vdocipher:${name}`, Object.fromEntries(videos.map(video => [String(video.id ?? video.videoId ?? video.videoID), itemFingerprint(video)])))
    },
    async onDisable(context) {
      const ctx = context as unknown as { store: Store }
      await ctx.store.delete(`vdocipher:${name}`)
    },
    async run(context) {
      const ctx = context as unknown as { auth: unknown; propsValue: JsonObject; store: Store }
      const previous = await ctx.store.get(`vdocipher:${name}`) as Record<string, JsonObject> | undefined
      const videos = await listVideosForPolling(ctx.auth, ctx.propsValue)
      const next = Object.fromEntries(videos.map(video => [String(video.id ?? video.videoId ?? video.videoID), itemFingerprint(video)]))
      await ctx.store.put(`vdocipher:${name}`, next)
      if (!previous) return []
      return videos.filter(video => predicate(previous[String(video.id ?? video.videoId ?? video.videoID)], video))
    },
  })
}

const webhookEventReceivedTrigger = createTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: 'Receive VdoCipher webhook events after creating a hook in VdoCipher. Provider docs checked in this pass did not document request signing.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    event: Property.ShortText({ displayName: 'Event Filter', description: 'Optional event filter such as video:ready.', required: false }),
  },
  sampleData: { hookId: 'hook-id', event: 'video:ready', video: { id: 'video-id', status: 'ready', title: 'Secure lesson' } },
  async onEnable(context) {
    await context.store.put('vdocipher:webhook_url', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('vdocipher:webhook_url')
  },
  async run(context) {
    const props = context.propsValue as { event?: string }
    const payload = isObject(context.payload) ? context.payload as JsonObject : {}
    const body = isObject(payload.body) ? payload.body : payload
    const event = String(body.event ?? body.type ?? body.hookEvent ?? '')
    if (props.event && event && event !== props.event) return []
    return [body]
  },
})

function managedWebhookTrigger(name: string, displayName: string, event: string, sampleData: JsonObject) {
  return createTrigger({
    name,
    displayName,
    description: `Create and receive VdoCipher ${event} webhook events. Provider docs checked in this pass did not document request signing.`,
    type: TriggerStrategy.WEBHOOK,
    requireAuth: true,
    props: {},
    sampleData,
    async onEnable(context) {
      const payload = await vdocipherRequest(context.auth, '/api/hooks/', 'POST', {
        body: { type: 'http', value: context.webhookUrl, event, status: 1 },
      })
      const uuid = hookUuid(payload)
      if (uuid) await context.store.put(`vdocipher:${name}:uuid`, uuid)
    },
    async onDisable(context) {
      const uuid = await context.store.get(`vdocipher:${name}:uuid`)
      if (typeof uuid === 'string' && uuid) {
        await vdocipherRequest(context.auth, '/api/hooks/', 'DELETE', { body: { uuid } })
      }
      await context.store.delete(`vdocipher:${name}:uuid`)
    },
    async run(context) {
      const payload = isObject(context.payload) ? context.payload as JsonObject : {}
      const body = isObject(payload.body) ? payload.body : payload
      const receivedEvent = String(body.event ?? body.type ?? body.hookEvent ?? event)
      if (receivedEvent && receivedEvent !== event) return []
      return [body]
    },
  })
}

const videoCreatedOrUpdatedTrigger = pollingVideoTrigger(
  'video_created_or_updated',
  'Video Created Or Updated',
  'Poll VdoCipher videos and emit records that are new or changed after the initial baseline.',
  (previous, current) => !previous || JSON.stringify(previous) !== JSON.stringify(itemFingerprint(current)),
  { id: 'video-id', title: 'Secure product walkthrough', status: 'ready' },
)

const videoStatusChangedTrigger = pollingVideoTrigger(
  'video_status_changed',
  'Video Status Changed',
  'Poll VdoCipher videos and emit records whose status changed after the initial baseline.',
  (previous, current) => Boolean(previous) && previous?.status !== itemFingerprint(current).status,
  { id: 'video-id', title: 'Encoding video', status: 'ready' },
)

const videoReadyTrigger = pollingVideoTrigger(
  'video_ready',
  'Video Ready',
  'Poll VdoCipher videos and emit records that newly reached the ready status after the initial baseline.',
  (previous, current) => previous?.status !== 'ready' && itemFingerprint(current).status === 'ready',
  { id: 'video-id', title: 'Ready video', status: 'ready' },
)

const videoReadyWebhookTrigger = managedWebhookTrigger(
  'video_ready_webhook',
  'Video Ready Webhook',
  'video:ready',
  { event: 'video:ready', video: { id: 'video-id', status: 'ready', title: 'Secure lesson' } },
)

const videoReadyAllWebhookTrigger = managedWebhookTrigger(
  'video_ready_all_webhook',
  'All Renditions Ready Webhook',
  'video:readyall',
  { event: 'video:readyall', video: { id: 'video-id', status: 'ready', title: 'Secure lesson' } },
)

export const vdocipher = createPiece({
  displayName: 'VdoCipher',
  description: 'VdoCipher secure video hosting, upload credentials, playback OTP, tags, folders, captions, posters, webhooks, and polling automation.',
  logoUrl: 'https://weavz.io/integrations/vdocipher.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.SecretText({
    displayName: 'API Secret',
    description: 'VdoCipher API secret. Requests send it as Authorization: Apisecret <secret>.',
    required: true,
  }),
  actions: [
    listVideosAction,
    getVideoAction,
    getVideoMetaAction,
    generatePlaybackOtpAction,
    createUploadCredentialsAction,
    importVideoFromUrlAction,
    renameVideoAction,
    deleteVideosAction,
    listTagsAction,
    searchVideosByTagsAction,
    addTagsToVideosAction,
    replaceVideoTagsAction,
    clearVideoTagsAction,
    listSubfoldersAction,
    searchFoldersAction,
    createFolderAction,
    renameFolderAction,
    deleteFolderAction,
    listVideoFilesAction,
    uploadCaptionFileAction,
    uploadPosterFileAction,
    deleteVideoFileAction,
    listWebhooksAction,
    createWebhookAction,
    deleteWebhookAction,
    customApiCallAction,
  ],
  triggers: [
    webhookEventReceivedTrigger,
    videoReadyWebhookTrigger,
    videoReadyAllWebhookTrigger,
    videoCreatedOrUpdatedTrigger,
    videoStatusChangedTrigger,
    videoReadyTrigger,
  ],
})
