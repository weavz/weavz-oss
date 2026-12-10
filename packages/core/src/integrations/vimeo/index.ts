import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import type { InputPropertyMap } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { legacySecretTextValue, oauthAccessToken } from '../auth-helpers'
import { resolveFileInput } from '../file-inputs'

type JsonObject = Record<string, unknown>
type PollingStore = {
  get(key: string): Promise<unknown>
  put(key: string, value: unknown): Promise<unknown>
  delete(key: string): Promise<unknown>
}

const BASE_URL = 'https://api.vimeo.com'
const VIMEO_ACCEPT = 'application/vnd.vimeo.*+json;version=3.4, application/json'
const CUSTOM_API_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const
const ALLOWED_CUSTOM_PATH_PREFIXES = [
  '/me',
  '/users',
  '/videos',
  '/categories',
  '/channels',
  '/groups',
  '/contentratings',
  '/languages',
  '/ondemand',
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

function mergePayload(base: JsonObject, payload: unknown, label = 'Additional Payload'): JsonObject {
  return clean({ ...base, ...jsonObject(payload, label) })
}

function encodeSegment(value: unknown, label: string): string {
  const text = String(value ?? '').trim()
  if (!text) throw new Error(`${label} is required.`)
  return encodeURIComponent(text)
}

function videoUri(videoIdOrUri: unknown): string {
  const text = String(videoIdOrUri ?? '').trim()
  if (!text) throw new Error('Video ID is required.')
  if (text.startsWith('/videos/')) return text
  if (text.startsWith('https://vimeo.com/')) return `/videos/${encodeSegment(text.split('/').filter(Boolean).pop(), 'Video ID')}`
  return `/videos/${encodeSegment(text.replace(/^videos\//, ''), 'Video ID')}`
}

function videoIdSegment(videoIdOrUri: unknown): string {
  const text = String(videoIdOrUri ?? '').trim()
  if (!text) throw new Error('Video ID is required.')
  return encodeSegment(text.replace(/^\/videos\//, '').replace(/^videos\//, ''), 'Video ID')
}

function userUri(userIdOrUri: unknown): string {
  const text = String(userIdOrUri ?? '').trim()
  if (!text) throw new Error('User ID is required.')
  if (text.startsWith('/users/')) return text
  return `/users/${encodeSegment(text.replace(/^users\//, ''), 'User ID')}`
}

function listVideoUris(value: unknown, label = 'Video IDs or URIs'): string {
  const uris = stringList(value, label).map(item => videoUri(item))
  if (uris.length === 0) throw new Error(`${label} must include at least one video.`)
  return uris.join(',')
}

function userBase(userId?: unknown): string {
  const text = String(userId ?? '').trim()
  return !text || text === 'me' ? '/me' : `/users/${encodeSegment(text.replace(/^users\//, ''), 'User ID')}`
}

function appendQueryValue(params: URLSearchParams, key: string, value: unknown): void {
  if (!hasValue(value)) return
  if (Array.isArray(value)) {
    for (const item of value) appendQueryValue(params, key, item)
    return
  }
  if (isObject(value)) {
    for (const [childKey, childValue] of Object.entries(value)) appendQueryValue(params, `${key}[${childKey}]`, childValue)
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

function normalizePath(path: string): string {
  const trimmed = path.trim()
  if (!trimmed) throw new Error('Vimeo API path is required.')
  if (/^https?:\/\//i.test(trimmed) || trimmed.startsWith('//')) throw new Error('Vimeo API path must be relative.')
  if (/%(?:2e|2f|5c)/i.test(trimmed)) throw new Error('Vimeo API path must not contain encoded dot, slash, or backslash characters.')
  return trimmed.startsWith('/') ? trimmed : `/${trimmed}`
}

function assertCustomPath(path: string): string {
  const normalized = normalizePath(path)
  if (!ALLOWED_CUSTOM_PATH_PREFIXES.some(prefix => normalized === prefix || normalized.startsWith(`${prefix}/`) || normalized.startsWith(`${prefix}?`))) {
    throw new Error(`Vimeo custom API path must start with one of: ${ALLOWED_CUSTOM_PATH_PREFIXES.join(', ')}.`)
  }
  return normalized
}

function vimeoToken(auth: unknown): string {
  const legacy = legacySecretTextValue(auth)
  if (legacy) return legacy
  return oauthAccessToken(auth, 'Vimeo access token')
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
    const value = payload.developer_message ?? payload.message ?? payload.error ?? payload.error_description ?? payload.body
    if (typeof value === 'string') return value
  }
  return typeof payload === 'string' ? payload : JSON.stringify(payload)
}

async function vimeoRequest(auth: unknown, path: string, options: { method?: string; query?: JsonObject; body?: unknown; contentType?: string } = {}): Promise<unknown> {
  const method = options.method ?? 'GET'
  const normalizedPath = normalizePath(path)
  const url = new URL(`${BASE_URL}${appendQuery(normalizedPath, options.query)}`)
  if (url.origin !== BASE_URL) throw new Error('Vimeo API path escaped the configured host.')
  const hasBody = options.body !== undefined && !['GET', 'HEAD'].includes(method)
  const response = await fetch(url.toString(), {
    method,
    headers: {
      Authorization: `Bearer ${vimeoToken(auth)}`,
      Accept: VIMEO_ACCEPT,
      ...(hasBody ? { 'Content-Type': options.contentType ?? 'application/json' } : {}),
    },
    ...(hasBody ? { body: typeof options.body === 'string' ? options.body : JSON.stringify(options.body) } : {}),
  })
  const payload = await readResponse(response)
  if (!response.ok) throw new Error(`Vimeo API error (${response.status}): ${errorText(payload)}`)
  return payload
}

async function tusPatch(uploadLink: string, bytes: Uint8Array, token: string, mimeType?: string): Promise<unknown> {
  const url = new URL(uploadLink)
  if (url.protocol !== 'https:') throw new Error('Vimeo upload link must use HTTPS.')
  const response = await fetch(url.toString(), {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: VIMEO_ACCEPT,
      'Tus-Resumable': '1.0.0',
      'Upload-Offset': '0',
      'Content-Type': mimeType || 'application/offset+octet-stream',
    },
    body: bytes,
  })
  const payload = await readResponse(response)
  if (!response.ok) throw new Error(`Vimeo TUS upload error (${response.status}): ${errorText(payload)}`)
  return payload
}

function pageQuery(props: JsonObject): JsonObject {
  return clean({
    page: props.page ?? 1,
    per_page: props.perPage ?? 25,
    query: props.query,
    sort: props.sort,
    direction: props.direction,
    filter: props.filter,
    fields: props.fields,
  })
}

function itemList(payload: unknown): JsonObject[] {
  if (Array.isArray(payload)) return payload.filter(isObject)
  if (!isObject(payload)) return []
  const candidate = payload.data ?? payload.items ?? payload.results ?? payload.videos
  return Array.isArray(candidate) ? candidate.filter(isObject) : []
}

function nestedRecord(value: unknown): JsonObject {
  return isObject(value) ? value : {}
}

function itemId(item: JsonObject): string {
  return String(item.uri ?? item.link ?? item.resource_key ?? item.id ?? item.guid ?? item.name ?? '').trim()
}

function itemFingerprint(item: JsonObject): string {
  const upload = nestedRecord(item.upload)
  const transcode = nestedRecord(item.transcode)
  const metadata = nestedRecord(item.metadata)
  return JSON.stringify({
    id: itemId(item),
    name: item.name,
    created: item.created_time ?? item.created_at,
    modified: item.modified_time ?? item.updated_time ?? item.updated_at,
    status: item.status,
    uploadStatus: upload.status,
    transcodeStatus: transcode.status,
    commentCount: nestedRecord(metadata.connections).comments,
  })
}

const pageProps = {
  page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 25 }),
}

const sortDirectionProp = Property.StaticDropdown({
  displayName: 'Direction',
  required: false,
  options: { options: [{ label: 'Ascending', value: 'asc' }, { label: 'Descending', value: 'desc' }] },
})

const videoIdProp = Property.ShortText({ displayName: 'Video ID', description: 'Numeric Vimeo video ID or /videos/{id} URI.', required: true })
const userIdProp = Property.ShortText({ displayName: 'User ID', description: 'Vimeo user ID. Leave blank or use me for the connected user.', required: false })
const projectIdProp = Property.ShortText({ displayName: 'Project / Folder ID', required: true })
const albumIdProp = Property.ShortText({ displayName: 'Showcase / Album ID', required: true })
const channelIdProp = Property.ShortText({ displayName: 'Channel ID', required: true })
const groupIdProp = Property.ShortText({ displayName: 'Group ID', required: true })
const commentIdProp = Property.ShortText({ displayName: 'Comment ID', required: true })
const textTrackIdProp = Property.ShortText({ displayName: 'Text Track ID', required: true })
const pictureIdProp = Property.ShortText({ displayName: 'Picture ID', required: true })
const presetIdProp = Property.ShortText({ displayName: 'Embed Preset ID', required: true })
const additionalPayloadProp = Property.Json({ displayName: 'Additional Payload', description: 'Optional Vimeo API JSON fields to merge into the request body.', required: false })
const fieldsProp = Property.ShortText({ displayName: 'Fields', description: 'Optional comma-separated Vimeo response fields selector.', required: false })

function getAction(name: string, displayName: string, description: string, props: InputPropertyMap, path: (props: JsonObject) => string, query?: (props: JsonObject) => JsonObject) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props,
    async run(context) {
      const values = context.propsValue as JsonObject
      return vimeoRequest(context.auth, path(values), { query: query?.(values) })
    },
  })
}

function jsonAction(config: {
  name: string
  displayName: string
  description: string
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  props: InputPropertyMap
  path: (props: JsonObject) => string
  body?: (props: JsonObject) => JsonObject
  query?: (props: JsonObject) => JsonObject
  contentType?: string
}) {
  return createAction({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    requireAuth: true,
    props: config.props,
    async run(context) {
      const values = context.propsValue as JsonObject
      return vimeoRequest(context.auth, config.path(values), {
        method: config.method,
        query: config.query?.(values),
        body: config.body ? config.body(values) : undefined,
        contentType: config.contentType,
      })
    },
  })
}

const getCurrentUserAction = getAction('get_current_user', 'Get Current User', 'Get the connected Vimeo user profile.', { fields: fieldsProp }, () => '/me', props => ({ fields: props.fields }))

const listMyVideosAction = getAction(
  'list_my_videos',
  'List My Videos',
  'List videos uploaded by the connected Vimeo user.',
  { ...pageProps, query: Property.ShortText({ displayName: 'Search Query', required: false }), sort: Property.ShortText({ displayName: 'Sort', description: 'Example: date, alphabetical, plays, likes, comments, duration.', required: false }), direction: sortDirectionProp, fields: fieldsProp },
  () => '/me/videos',
  pageQuery,
)

const listUserVideosAction = getAction(
  'list_user_videos',
  'List User Videos',
  'List videos uploaded by a specific Vimeo user.',
  { userId: Property.ShortText({ displayName: 'User ID', required: true }), ...pageProps, query: Property.ShortText({ displayName: 'Search Query', required: false }), sort: Property.ShortText({ displayName: 'Sort', required: false }), direction: sortDirectionProp, fields: fieldsProp },
  props => `${userBase(props.userId)}/videos`,
  pageQuery,
)

const searchVideosAction = getAction(
  'search_videos',
  'Search Videos',
  'Search Vimeo public videos with query, sort, and pagination.',
  { query: Property.ShortText({ displayName: 'Search Query', required: false }), ...pageProps, sort: Property.ShortText({ displayName: 'Sort', required: false }), direction: sortDirectionProp, filter: Property.ShortText({ displayName: 'Filter', required: false }), fields: fieldsProp },
  () => '/videos',
  pageQuery,
)

const getVideoAction = getAction('get_video', 'Get Video', 'Get details for one Vimeo video.', { videoId: videoIdProp, fields: fieldsProp }, props => videoUri(props.videoId), props => ({ fields: props.fields }))

function videoMetadataPayload(props: JsonObject): JsonObject {
  const privacy = clean({
    view: props.privacyView,
    embed: props.embedPrivacy,
    download: props.allowDownload,
    add: props.allowAdd,
    comments: props.commentsPrivacy,
  })
  const embed = clean({
    color: props.embedColor,
    buttons: clean({
      embed: props.showEmbedButton,
      fullscreen: props.showFullscreenButton,
      hd: props.showHdButton,
      like: props.showLikeButton,
      share: props.showShareButton,
      watchlater: props.showWatchLaterButton,
    }),
    playbar: props.showPlaybar,
    volume: props.showVolume,
  })
  return mergePayload(clean({
    name: props.name,
    description: props.description,
    password: props.password,
    license: props.license,
    locale: props.locale,
    content_rating: stringList(props.contentRating, 'Content Rating'),
    privacy,
    embed,
    review_page: hasValue(props.reviewPageActive) ? { active: props.reviewPageActive } : undefined,
  }), props.additionalPayload)
}

const videoMetadataProps = {
  name: Property.ShortText({ displayName: 'Name', required: false }),
  description: Property.LongText({ displayName: 'Description', required: false }),
  privacyView: Property.StaticDropdown({
    displayName: 'View Privacy',
    required: false,
    options: { options: ['anybody', 'contacts', 'disable', 'nobody', 'password', 'unlisted', 'users'].map(value => ({ label: value, value })) },
  }),
  embedPrivacy: Property.StaticDropdown({
    displayName: 'Embed Privacy',
    required: false,
    options: { options: ['public', 'private', 'whitelist'].map(value => ({ label: value, value })) },
  }),
  password: Property.ShortText({ displayName: 'Password', description: 'Required when View Privacy is password.', required: false }),
  allowDownload: Property.Checkbox({ displayName: 'Allow Download', required: false }),
  allowAdd: Property.Checkbox({ displayName: 'Allow Add To Collections', required: false }),
  commentsPrivacy: Property.StaticDropdown({
    displayName: 'Comments Privacy',
    required: false,
    options: { options: ['anybody', 'contacts', 'nobody'].map(value => ({ label: value, value })) },
  }),
  license: Property.ShortText({ displayName: 'Creative Commons License', description: 'Example: by, by-nc, by-sa, cc0.', required: false }),
  locale: Property.ShortText({ displayName: 'Locale', description: 'Example: en-US.', required: false }),
  contentRating: Property.LongText({ displayName: 'Content Ratings CSV or JSON Array', required: false }),
  embedColor: Property.ShortText({ displayName: 'Embed Color', description: 'Hex color such as #1ab7ea.', required: false }),
  showEmbedButton: Property.Checkbox({ displayName: 'Show Embed Button', required: false }),
  showFullscreenButton: Property.Checkbox({ displayName: 'Show Fullscreen Button', required: false }),
  showHdButton: Property.Checkbox({ displayName: 'Show HD Button', required: false }),
  showLikeButton: Property.Checkbox({ displayName: 'Show Like Button', required: false }),
  showShareButton: Property.Checkbox({ displayName: 'Show Share Button', required: false }),
  showWatchLaterButton: Property.Checkbox({ displayName: 'Show Watch Later Button', required: false }),
  showPlaybar: Property.Checkbox({ displayName: 'Show Playbar', required: false }),
  showVolume: Property.Checkbox({ displayName: 'Show Volume', required: false }),
  reviewPageActive: Property.Checkbox({ displayName: 'Review Page Active', required: false }),
  additionalPayload: additionalPayloadProp,
}

const uploadVideoAction = createAction({
  name: 'upload_video',
  displayName: 'Upload Video',
  description: 'Create a Vimeo video upload using a remote URL pull upload. Compatible with the previous Vimeo action name.',
  requireAuth: true,
  props: {
    videoUrl: Property.LongText({ displayName: 'Video URL', description: 'Public media URL Vimeo can pull. The URL should stay valid for at least 24 hours.', required: true }),
    ...videoMetadataProps,
    folderId: Property.ShortText({ displayName: 'Project / Folder ID', description: 'Optional connected-user project/folder to add the uploaded video to after creation.', required: false }),
    projectId: Property.ShortText({ displayName: 'Project / Folder ID Alias', description: 'Optional alias for Folder ID.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const created = await vimeoRequest(context.auth, '/me/videos', {
      method: 'POST',
      body: clean({
        ...videoMetadataPayload(props),
        upload: { approach: 'pull', link: props.videoUrl },
      }),
      contentType: 'application/vnd.vimeo.video+json',
    }) as JsonObject
    const projectId = props.folderId ?? props.projectId
    const uri = String(created.uri ?? '')
    if (hasValue(projectId) && uri.startsWith('/videos/')) {
      const folderResult = await vimeoRequest(context.auth, `/me/projects/${encodeSegment(projectId, 'Project / Folder ID')}/videos/${encodeSegment(uri.split('/').pop(), 'Video ID')}`, { method: 'PUT' })
      return { video: created, folderResult }
    }
    return created
  },
})

const initiateUploadAction = createAction({
  name: 'initiate_upload',
  displayName: 'Initiate Upload',
  description: 'Create a Vimeo upload resource using pull, tus, post, or streaming upload approach.',
  requireAuth: true,
  props: {
    uploadApproach: Property.StaticDropdown({
      displayName: 'Upload Approach',
      required: true,
      defaultValue: 'tus',
      options: { options: ['pull', 'tus', 'post', 'streaming'].map(value => ({ label: value, value })) },
    }),
    videoUrl: Property.LongText({ displayName: 'Pull Upload URL', required: false }),
    sizeBytes: Property.ShortText({ displayName: 'Size Bytes', description: 'Required for tus uploads.', required: false }),
    redirectUrl: Property.ShortText({ displayName: 'Redirect URL', description: 'Used for post uploads.', required: false }),
    ...videoMetadataProps,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const approach = String(props.uploadApproach ?? 'tus')
    return vimeoRequest(context.auth, '/me/videos', {
      method: 'POST',
      body: clean({
        ...videoMetadataPayload(props),
        upload: clean({
          approach,
          link: props.videoUrl,
          size: props.sizeBytes,
          redirect_url: props.redirectUrl,
        }),
      }),
      contentType: 'application/vnd.vimeo.video+json',
    })
  },
})

const uploadVideoFileTusAction = createAction({
  name: 'upload_video_file_tus',
  displayName: 'Upload Video File With TUS',
  description: 'Create a Vimeo TUS upload and upload one file input to the returned upload link.',
  requireAuth: true,
  props: {
    file: Property.File({ displayName: 'Video File', description: 'File URL, data URL, base64 payload, Blob, or inline file object.', required: true }),
    filename: Property.ShortText({ displayName: 'Filename', required: false }),
    ...videoMetadataProps,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const file = await resolveFileInput(props.file, { defaultFilename: String(props.filename ?? 'video.mp4'), defaultMimeType: 'application/octet-stream' })
    const created = await vimeoRequest(context.auth, '/me/videos', {
      method: 'POST',
      body: clean({
        ...videoMetadataPayload(props),
        upload: { approach: 'tus', size: String(file.bytes.length) },
      }),
      contentType: 'application/vnd.vimeo.video+json',
    }) as JsonObject
    const upload = nestedRecord(created.upload)
    const uploadLink = String(upload.upload_link ?? '')
    if (!uploadLink) return { video: created, uploadSkipped: true, reason: 'Vimeo did not return upload.upload_link.' }
    const uploadResult = await tusPatch(uploadLink, file.bytes, vimeoToken(context.auth), file.mimeType)
    return { video: created, uploadResult }
  },
})

const editVideoAction = jsonAction({
  name: 'edit_video',
  displayName: 'Edit Video',
  description: 'Edit Vimeo video metadata, privacy, review page, and embed settings.',
  method: 'PATCH',
  props: { videoId: videoIdProp, ...videoMetadataProps },
  path: props => videoUri(props.videoId),
  body: videoMetadataPayload,
  contentType: 'application/vnd.vimeo.video+json',
})

const deleteVideoAction = jsonAction({
  name: 'delete_video',
  displayName: 'Delete Video',
  description: 'Delete one Vimeo video by exact ID.',
  method: 'DELETE',
  props: { videoId: videoIdProp },
  path: props => videoUri(props.videoId),
})

const listVideoPrivacyDomainsAction = getAction('list_video_privacy_domains', 'List Video Privacy Domains', 'List domains allowed to embed a whitelisted Vimeo video.', { videoId: videoIdProp, ...pageProps }, props => `${videoUri(props.videoId)}/privacy/domains`, pageQuery)
const addVideoPrivacyDomainAction = jsonAction({ name: 'add_video_privacy_domain', displayName: 'Add Video Privacy Domain', description: 'Allow one domain to embed a whitelisted Vimeo video.', method: 'PUT', props: { videoId: videoIdProp, domain: Property.ShortText({ displayName: 'Domain', required: true }) }, path: props => `${videoUri(props.videoId)}/privacy/domains/${encodeSegment(props.domain, 'Domain')}` })
const removeVideoPrivacyDomainAction = jsonAction({ name: 'remove_video_privacy_domain', displayName: 'Remove Video Privacy Domain', description: 'Remove one domain from a Vimeo video embed whitelist.', method: 'DELETE', props: { videoId: videoIdProp, domain: Property.ShortText({ displayName: 'Domain', required: true }) }, path: props => `${videoUri(props.videoId)}/privacy/domains/${encodeSegment(props.domain, 'Domain')}` })
const listVideoPrivacyUsersAction = getAction('list_video_privacy_users', 'List Video Privacy Users', 'List users permitted to view a private Vimeo video.', { videoId: videoIdProp, ...pageProps }, props => `${videoUri(props.videoId)}/privacy/users`, pageQuery)
const addVideoPrivacyUserAction = jsonAction({ name: 'add_video_privacy_user', displayName: 'Add Video Privacy User', description: 'Permit one Vimeo user to view a private video.', method: 'PUT', props: { videoId: videoIdProp, userId: Property.ShortText({ displayName: 'Viewer User ID', required: true }) }, path: props => `${videoUri(props.videoId)}/privacy/users/${encodeSegment(props.userId, 'Viewer User ID')}` })
const removeVideoPrivacyUserAction = jsonAction({ name: 'remove_video_privacy_user', displayName: 'Remove Video Privacy User', description: 'Restrict one Vimeo user from viewing a private video.', method: 'DELETE', props: { videoId: videoIdProp, userId: Property.ShortText({ displayName: 'Viewer User ID', required: true }) }, path: props => `${videoUri(props.videoId)}/privacy/users/${encodeSegment(props.userId, 'Viewer User ID')}` })

const listVideoTagsAction = getAction('list_video_tags', 'List Video Tags', 'List tags assigned to one Vimeo video.', { videoId: videoIdProp, ...pageProps }, props => `${videoUri(props.videoId)}/tags`, pageQuery)
const addVideoTagsAction = jsonAction({ name: 'add_video_tags', displayName: 'Add Video Tags', description: 'Add one or more tags to a Vimeo video.', method: 'PUT', props: { videoId: videoIdProp, tags: Property.LongText({ displayName: 'Tags CSV or JSON Array', required: true }) }, path: props => `${videoUri(props.videoId)}/tags`, body: props => ({ name: stringList(props.tags, 'Tags').join(',') }), contentType: 'application/vnd.vimeo.tag+json' })
const addVideoTagAction = jsonAction({ name: 'add_video_tag', displayName: 'Add Video Tag', description: 'Add one tag to a Vimeo video.', method: 'PUT', props: { videoId: videoIdProp, tag: Property.ShortText({ displayName: 'Tag', required: true }) }, path: props => `${videoUri(props.videoId)}/tags/${encodeSegment(props.tag, 'Tag')}` })
const removeVideoTagAction = jsonAction({ name: 'remove_video_tag', displayName: 'Remove Video Tag', description: 'Remove one tag from a Vimeo video.', method: 'DELETE', props: { videoId: videoIdProp, tag: Property.ShortText({ displayName: 'Tag', required: true }) }, path: props => `${videoUri(props.videoId)}/tags/${encodeSegment(props.tag, 'Tag')}` })
const checkVideoTagAction = getAction('check_video_tag', 'Check Video Tag', 'Check whether a Vimeo video has one tag.', { videoId: videoIdProp, tag: Property.ShortText({ displayName: 'Tag', required: true }) }, props => `${videoUri(props.videoId)}/tags/${encodeSegment(props.tag, 'Tag')}`)
const listVideoCategoriesAction = getAction('list_video_categories', 'List Video Categories', 'List categories assigned to one Vimeo video.', { videoId: videoIdProp }, props => `${videoUri(props.videoId)}/categories`)
const suggestVideoCategoriesAction = jsonAction({ name: 'suggest_video_categories', displayName: 'Suggest Video Categories', description: 'Suggest categories for a Vimeo video.', method: 'PUT', props: { videoId: videoIdProp, categories: Property.LongText({ displayName: 'Categories CSV or JSON Array', required: true }) }, path: props => `${videoUri(props.videoId)}/categories`, body: props => ({ category: stringList(props.categories, 'Categories') }), contentType: 'application/vnd.vimeo.category+json' })

const listVideoCreditsAction = getAction('list_video_credits', 'List Video Credits', 'List credited users on one Vimeo video.', { videoId: videoIdProp, ...pageProps }, props => `${videoUri(props.videoId)}/credits`, pageQuery)
const addVideoCreditAction = jsonAction({ name: 'add_video_credit', displayName: 'Add Video Credit', description: 'Credit a person or Vimeo user on one video.', method: 'POST', props: { videoId: videoIdProp, email: Property.ShortText({ displayName: 'Email', required: false }), name: Property.ShortText({ displayName: 'Name', required: false }), role: Property.ShortText({ displayName: 'Role', required: true }), userUri: Property.ShortText({ displayName: 'User URI', description: 'Optional /users/{id} URI.', required: false }), additionalPayload: additionalPayloadProp }, path: props => `${videoUri(props.videoId)}/credits`, body: props => mergePayload({ email: props.email, name: props.name, role: props.role, user_uri: props.userUri }, props.additionalPayload), contentType: 'application/vnd.vimeo.credit+json' })
const getVideoCreditAction = getAction('get_video_credit', 'Get Video Credit', 'Get one Vimeo video credit.', { videoId: videoIdProp, creditId: Property.ShortText({ displayName: 'Credit ID', required: true }) }, props => `${videoUri(props.videoId)}/credits/${encodeSegment(props.creditId, 'Credit ID')}`)
const updateVideoCreditAction = jsonAction({ name: 'update_video_credit', displayName: 'Update Video Credit', description: 'Update one Vimeo video credit.', method: 'PATCH', props: { videoId: videoIdProp, creditId: Property.ShortText({ displayName: 'Credit ID', required: true }), email: Property.ShortText({ displayName: 'Email', required: false }), name: Property.ShortText({ displayName: 'Name', required: false }), role: Property.ShortText({ displayName: 'Role', required: false }), userUri: Property.ShortText({ displayName: 'User URI', required: false }), additionalPayload: additionalPayloadProp }, path: props => `${videoUri(props.videoId)}/credits/${encodeSegment(props.creditId, 'Credit ID')}`, body: props => mergePayload({ email: props.email, name: props.name, role: props.role, user_uri: props.userUri }, props.additionalPayload), contentType: 'application/vnd.vimeo.credit+json' })
const deleteVideoCreditAction = jsonAction({ name: 'delete_video_credit', displayName: 'Delete Video Credit', description: 'Delete one credit from a Vimeo video.', method: 'DELETE', props: { videoId: videoIdProp, creditId: Property.ShortText({ displayName: 'Credit ID', required: true }) }, path: props => `${videoUri(props.videoId)}/credits/${encodeSegment(props.creditId, 'Credit ID')}` })

const listTextTracksAction = getAction('list_text_tracks', 'List Text Tracks', 'List captions, subtitles, chapters, descriptions, or metadata tracks on one Vimeo video.', { videoId: videoIdProp, ...pageProps }, props => `${videoUri(props.videoId)}/texttracks`, pageQuery)
const createTextTrackAction = jsonAction({ name: 'create_text_track', displayName: 'Create Text Track', description: 'Create a Vimeo text track resource for captions, subtitles, chapters, descriptions, or metadata.', method: 'POST', props: { videoId: videoIdProp, type: Property.StaticDropdown({ displayName: 'Type', required: true, options: { options: ['captions', 'chapters', 'descriptions', 'metadata', 'subtitles'].map(value => ({ label: value, value })) } }), language: Property.ShortText({ displayName: 'Language', description: 'Example: en-US.', required: true }), name: Property.ShortText({ displayName: 'Name', required: true }), active: Property.Checkbox({ displayName: 'Active', required: false }), additionalPayload: additionalPayloadProp }, path: props => `${videoUri(props.videoId)}/texttracks`, body: props => mergePayload({ type: props.type, language: props.language, name: props.name, active: props.active }, props.additionalPayload), contentType: 'application/vnd.vimeo.video.texttrack+json' })
const getTextTrackAction = getAction('get_text_track', 'Get Text Track', 'Get one Vimeo text track.', { videoId: videoIdProp, textTrackId: textTrackIdProp }, props => `${videoUri(props.videoId)}/texttracks/${encodeSegment(props.textTrackId, 'Text Track ID')}`)
const updateTextTrackAction = jsonAction({ name: 'update_text_track', displayName: 'Update Text Track', description: 'Update one Vimeo text track.', method: 'PATCH', props: { videoId: videoIdProp, textTrackId: textTrackIdProp, language: Property.ShortText({ displayName: 'Language', required: false }), name: Property.ShortText({ displayName: 'Name', required: false }), active: Property.Checkbox({ displayName: 'Active', required: false }), additionalPayload: additionalPayloadProp }, path: props => `${videoUri(props.videoId)}/texttracks/${encodeSegment(props.textTrackId, 'Text Track ID')}`, body: props => mergePayload({ language: props.language, name: props.name, active: props.active }, props.additionalPayload), contentType: 'application/vnd.vimeo.video.texttrack+json' })
const deleteTextTrackAction = jsonAction({ name: 'delete_text_track', displayName: 'Delete Text Track', description: 'Delete one Vimeo text track.', method: 'DELETE', props: { videoId: videoIdProp, textTrackId: textTrackIdProp }, path: props => `${videoUri(props.videoId)}/texttracks/${encodeSegment(props.textTrackId, 'Text Track ID')}` })

const listThumbnailsAction = getAction('list_video_thumbnails', 'List Video Thumbnails', 'List thumbnails for one Vimeo video.', { videoId: videoIdProp, ...pageProps }, props => `${videoUri(props.videoId)}/pictures`, pageQuery)
const createThumbnailAction = jsonAction({ name: 'create_video_thumbnail', displayName: 'Create Video Thumbnail', description: 'Create a thumbnail resource from a time offset in the Vimeo video.', method: 'POST', props: { videoId: videoIdProp, time: Property.Number({ displayName: 'Time Offset Seconds', required: false }), active: Property.Checkbox({ displayName: 'Set Active', required: false }), additionalPayload: additionalPayloadProp }, path: props => `${videoUri(props.videoId)}/pictures`, body: props => mergePayload({ time: props.time, active: props.active }, props.additionalPayload), contentType: 'application/vnd.vimeo.picture+json' })
const getThumbnailAction = getAction('get_video_thumbnail', 'Get Video Thumbnail', 'Get one Vimeo video thumbnail.', { videoId: videoIdProp, pictureId: pictureIdProp }, props => `${videoUri(props.videoId)}/pictures/${encodeSegment(props.pictureId, 'Picture ID')}`)
const updateThumbnailAction = jsonAction({ name: 'update_video_thumbnail', displayName: 'Update Video Thumbnail', description: 'Set active state or other supported fields on one Vimeo thumbnail.', method: 'PATCH', props: { videoId: videoIdProp, pictureId: pictureIdProp, active: Property.Checkbox({ displayName: 'Active', required: false }), additionalPayload: additionalPayloadProp }, path: props => `${videoUri(props.videoId)}/pictures/${encodeSegment(props.pictureId, 'Picture ID')}`, body: props => mergePayload({ active: props.active }, props.additionalPayload), contentType: 'application/vnd.vimeo.picture+json' })
const deleteThumbnailAction = jsonAction({ name: 'delete_video_thumbnail', displayName: 'Delete Video Thumbnail', description: 'Delete one Vimeo video thumbnail.', method: 'DELETE', props: { videoId: videoIdProp, pictureId: pictureIdProp }, path: props => `${videoUri(props.videoId)}/pictures/${encodeSegment(props.pictureId, 'Picture ID')}` })

const listCommentsAction = getAction('list_comments', 'List Comments', 'List comments on one Vimeo video.', { videoId: videoIdProp, ...pageProps }, props => `${videoUri(props.videoId)}/comments`, pageQuery)
const createCommentAction = jsonAction({ name: 'create_comment', displayName: 'Create Comment', description: 'Add a comment to a Vimeo video.', method: 'POST', props: { videoId: videoIdProp, text: Property.LongText({ displayName: 'Text', required: true }) }, path: props => `${videoUri(props.videoId)}/comments`, body: props => ({ text: props.text }), contentType: 'application/vnd.vimeo.comment+json' })
const getCommentAction = getAction('get_comment', 'Get Comment', 'Get one Vimeo video comment.', { videoId: videoIdProp, commentId: commentIdProp }, props => `${videoUri(props.videoId)}/comments/${encodeSegment(props.commentId, 'Comment ID')}`)
const editCommentAction = jsonAction({ name: 'edit_comment', displayName: 'Edit Comment', description: 'Edit one Vimeo video comment.', method: 'PATCH', props: { videoId: videoIdProp, commentId: commentIdProp, text: Property.LongText({ displayName: 'Text', required: true }) }, path: props => `${videoUri(props.videoId)}/comments/${encodeSegment(props.commentId, 'Comment ID')}`, body: props => ({ text: props.text }), contentType: 'application/vnd.vimeo.comment+json' })
const deleteCommentAction = jsonAction({ name: 'delete_comment', displayName: 'Delete Comment', description: 'Delete one Vimeo video comment.', method: 'DELETE', props: { videoId: videoIdProp, commentId: commentIdProp }, path: props => `${videoUri(props.videoId)}/comments/${encodeSegment(props.commentId, 'Comment ID')}` })
const listCommentRepliesAction = getAction('list_comment_replies', 'List Comment Replies', 'List replies to one Vimeo video comment.', { videoId: videoIdProp, commentId: commentIdProp, ...pageProps }, props => `${videoUri(props.videoId)}/comments/${encodeSegment(props.commentId, 'Comment ID')}/replies`, pageQuery)
const createCommentReplyAction = jsonAction({ name: 'create_comment_reply', displayName: 'Create Comment Reply', description: 'Reply to one Vimeo video comment.', method: 'POST', props: { videoId: videoIdProp, commentId: commentIdProp, text: Property.LongText({ displayName: 'Text', required: true }) }, path: props => `${videoUri(props.videoId)}/comments/${encodeSegment(props.commentId, 'Comment ID')}/replies`, body: props => ({ text: props.text }), contentType: 'application/vnd.vimeo.comment+json' })

const listProjectsAction = getAction('list_projects', 'List Projects / Folders', 'List Vimeo projects/folders for a user.', { userId: userIdProp, ...pageProps, sort: Property.ShortText({ displayName: 'Sort', required: false }), direction: sortDirectionProp }, props => `${userBase(props.userId)}/projects`, pageQuery)
const createProjectAction = jsonAction({ name: 'create_project', displayName: 'Create Project / Folder', description: 'Create a Vimeo project/folder for a user.', method: 'POST', props: { userId: userIdProp, name: Property.ShortText({ displayName: 'Name', required: true }) }, path: props => `${userBase(props.userId)}/projects`, body: props => ({ name: props.name }) })
const getProjectAction = getAction('get_project', 'Get Project / Folder', 'Get one Vimeo project/folder.', { userId: userIdProp, projectId: projectIdProp }, props => `${userBase(props.userId)}/projects/${encodeSegment(props.projectId, 'Project / Folder ID')}`)
const updateProjectAction = jsonAction({ name: 'update_project', displayName: 'Update Project / Folder', description: 'Rename a Vimeo project/folder.', method: 'PATCH', props: { userId: userIdProp, projectId: projectIdProp, name: Property.ShortText({ displayName: 'Name', required: true }) }, path: props => `${userBase(props.userId)}/projects/${encodeSegment(props.projectId, 'Project / Folder ID')}`, body: props => ({ name: props.name }) })
const deleteProjectAction = jsonAction({ name: 'delete_project', displayName: 'Delete Project / Folder', description: 'Delete one Vimeo project/folder.', method: 'DELETE', props: { userId: userIdProp, projectId: projectIdProp }, path: props => `${userBase(props.userId)}/projects/${encodeSegment(props.projectId, 'Project / Folder ID')}` })
const listProjectVideosAction = getAction('list_project_videos', 'List Project Videos', 'List videos in one Vimeo project/folder.', { userId: userIdProp, projectId: projectIdProp, ...pageProps }, props => `${userBase(props.userId)}/projects/${encodeSegment(props.projectId, 'Project / Folder ID')}/videos`, pageQuery)
const addVideoToFolderAction = jsonAction({ name: 'add_video_to_folder', displayName: 'Add Video to Folder', description: 'Add one Vimeo video to a project/folder. Compatible with the previous Vimeo action name.', method: 'PUT', props: { userId: userIdProp, projectId: projectIdProp, videoId: videoIdProp }, path: props => `${userBase(props.userId)}/projects/${encodeSegment(props.projectId, 'Project / Folder ID')}/videos/${videoIdSegment(props.videoId)}` })
const removeVideoFromProjectAction = jsonAction({ name: 'remove_video_from_project', displayName: 'Remove Video From Project', description: 'Remove one Vimeo video from a project/folder.', method: 'DELETE', props: { userId: userIdProp, projectId: projectIdProp, videoId: videoIdProp }, path: props => `${userBase(props.userId)}/projects/${encodeSegment(props.projectId, 'Project / Folder ID')}/videos/${videoIdSegment(props.videoId)}` })

function showcasePayload(props: JsonObject): JsonObject {
  return mergePayload(clean({
    name: props.name,
    description: props.description,
    privacy: props.privacy,
    password: props.password,
    brand_color: props.brandColor,
    layout: props.layout,
    sort: props.sort,
    theme: props.theme,
    hide_nav: props.hideNavigation,
    review_mode: props.reviewMode,
  }), props.additionalPayload)
}

const showcaseProps = {
  name: Property.ShortText({ displayName: 'Name', required: false }),
  description: Property.LongText({ displayName: 'Description', required: false }),
  privacy: Property.StaticDropdown({ displayName: 'Privacy', required: false, options: { options: ['anybody', 'contacts', 'nobody', 'password'].map(value => ({ label: value, value })) } }),
  password: Property.ShortText({ displayName: 'Password', required: false }),
  brandColor: Property.ShortText({ displayName: 'Brand Color', required: false }),
  layout: Property.ShortText({ displayName: 'Layout', required: false }),
  sort: Property.ShortText({ displayName: 'Sort', required: false }),
  theme: Property.ShortText({ displayName: 'Theme', required: false }),
  hideNavigation: Property.Checkbox({ displayName: 'Hide Navigation', required: false }),
  reviewMode: Property.Checkbox({ displayName: 'Review Mode', required: false }),
  additionalPayload: additionalPayloadProp,
}

const listShowcasesAction = getAction('list_showcases', 'List Showcases', 'List Vimeo showcases/albums for a user.', { userId: userIdProp, ...pageProps, sort: Property.ShortText({ displayName: 'Sort', required: false }), direction: sortDirectionProp }, props => `${userBase(props.userId)}/albums`, pageQuery)
const createShowcaseAction = jsonAction({ name: 'create_showcase', displayName: 'Create Showcase', description: 'Create a Vimeo showcase/album.', method: 'POST', props: { userId: userIdProp, ...showcaseProps, name: Property.ShortText({ displayName: 'Name', required: true }) }, path: props => `${userBase(props.userId)}/albums`, body: showcasePayload, contentType: 'application/vnd.vimeo.album+json' })
const getShowcaseAction = getAction('get_showcase', 'Get Showcase', 'Get one Vimeo showcase/album.', { userId: userIdProp, albumId: albumIdProp }, props => `${userBase(props.userId)}/albums/${encodeSegment(props.albumId, 'Showcase / Album ID')}`)
const updateShowcaseAction = jsonAction({ name: 'update_showcase', displayName: 'Update Showcase', description: 'Update a Vimeo showcase/album.', method: 'PATCH', props: { userId: userIdProp, albumId: albumIdProp, ...showcaseProps }, path: props => `${userBase(props.userId)}/albums/${encodeSegment(props.albumId, 'Showcase / Album ID')}`, body: showcasePayload, contentType: 'application/vnd.vimeo.album+json' })
const deleteShowcaseAction = jsonAction({ name: 'delete_showcase', displayName: 'Delete Showcase', description: 'Delete one Vimeo showcase/album.', method: 'DELETE', props: { userId: userIdProp, albumId: albumIdProp }, path: props => `${userBase(props.userId)}/albums/${encodeSegment(props.albumId, 'Showcase / Album ID')}` })
const listShowcaseVideosAction = getAction('list_showcase_videos', 'List Showcase Videos', 'List videos in one Vimeo showcase/album.', { userId: userIdProp, albumId: albumIdProp, ...pageProps }, props => `${userBase(props.userId)}/albums/${encodeSegment(props.albumId, 'Showcase / Album ID')}/videos`, pageQuery)
const addVideoToShowcaseAction = jsonAction({ name: 'add_video_to_showcase', displayName: 'Add Video to Showcase', description: 'Add one Vimeo video to a showcase/album. Compatible with the previous Vimeo action name.', method: 'PUT', props: { userId: userIdProp, albumId: albumIdProp, videoId: videoIdProp }, path: props => `${userBase(props.userId)}/albums/${encodeSegment(props.albumId, 'Showcase / Album ID')}/videos/${videoIdSegment(props.videoId)}` })
const removeVideoFromShowcaseAction = jsonAction({ name: 'remove_video_from_showcase', displayName: 'Remove Video From Showcase', description: 'Remove one Vimeo video from a showcase/album.', method: 'DELETE', props: { userId: userIdProp, albumId: albumIdProp, videoId: videoIdProp }, path: props => `${userBase(props.userId)}/albums/${encodeSegment(props.albumId, 'Showcase / Album ID')}/videos/${videoIdSegment(props.videoId)}` })
const setShowcaseThumbnailAction = jsonAction({ name: 'set_showcase_thumbnail', displayName: 'Set Showcase Thumbnail', description: 'Set one showcase/album thumbnail from an existing showcase video.', method: 'POST', props: { userId: userIdProp, albumId: albumIdProp, videoId: videoIdProp }, path: props => `${userBase(props.userId)}/albums/${encodeSegment(props.albumId, 'Showcase / Album ID')}/videos/${videoIdSegment(props.videoId)}/set_album_thumbnail` })

const listChannelsAction = getAction('list_channels', 'List Channels', 'List Vimeo channels.', { ...pageProps, query: Property.ShortText({ displayName: 'Search Query', required: false }), sort: Property.ShortText({ displayName: 'Sort', required: false }), direction: sortDirectionProp }, () => '/channels', pageQuery)
const createChannelAction = jsonAction({ name: 'create_channel', displayName: 'Create Channel', description: 'Create a Vimeo channel.', method: 'POST', props: { name: Property.ShortText({ displayName: 'Name', required: true }), description: Property.LongText({ displayName: 'Description', required: false }), link: Property.ShortText({ displayName: 'Link', required: false }), privacy: Property.StaticDropdown({ displayName: 'Privacy', required: false, options: { options: ['anybody', 'moderators', 'users'].map(value => ({ label: value, value })) } }), additionalPayload: additionalPayloadProp }, path: () => '/channels', body: props => mergePayload({ name: props.name, description: props.description, link: props.link, privacy: props.privacy }, props.additionalPayload), contentType: 'application/vnd.vimeo.channel+json' })
const getChannelAction = getAction('get_channel', 'Get Channel', 'Get one Vimeo channel.', { channelId: channelIdProp }, props => `/channels/${encodeSegment(props.channelId, 'Channel ID')}`)
const updateChannelAction = jsonAction({ name: 'update_channel', displayName: 'Update Channel', description: 'Update a Vimeo channel.', method: 'PATCH', props: { channelId: channelIdProp, name: Property.ShortText({ displayName: 'Name', required: false }), description: Property.LongText({ displayName: 'Description', required: false }), link: Property.ShortText({ displayName: 'Link', required: false }), privacy: Property.ShortText({ displayName: 'Privacy', required: false }), additionalPayload: additionalPayloadProp }, path: props => `/channels/${encodeSegment(props.channelId, 'Channel ID')}`, body: props => mergePayload({ name: props.name, description: props.description, link: props.link, privacy: props.privacy }, props.additionalPayload), contentType: 'application/vnd.vimeo.channel+json' })
const deleteChannelAction = jsonAction({ name: 'delete_channel', displayName: 'Delete Channel', description: 'Delete one Vimeo channel.', method: 'DELETE', props: { channelId: channelIdProp }, path: props => `/channels/${encodeSegment(props.channelId, 'Channel ID')}` })
const listChannelVideosAction = getAction('list_channel_videos', 'List Channel Videos', 'List videos in one Vimeo channel.', { channelId: channelIdProp, ...pageProps }, props => `/channels/${encodeSegment(props.channelId, 'Channel ID')}/videos`, pageQuery)
const addVideoToChannelAction = jsonAction({ name: 'add_video_to_channel', displayName: 'Add Video To Channel', description: 'Add one Vimeo video to a channel.', method: 'PUT', props: { channelId: channelIdProp, videoId: videoIdProp }, path: props => `/channels/${encodeSegment(props.channelId, 'Channel ID')}/videos/${videoIdSegment(props.videoId)}` })
const removeVideoFromChannelAction = jsonAction({ name: 'remove_video_from_channel', displayName: 'Remove Video From Channel', description: 'Remove one Vimeo video from a channel.', method: 'DELETE', props: { channelId: channelIdProp, videoId: videoIdProp }, path: props => `/channels/${encodeSegment(props.channelId, 'Channel ID')}/videos/${videoIdSegment(props.videoId)}` })
const subscribeToChannelAction = jsonAction({ name: 'subscribe_to_channel', displayName: 'Subscribe To Channel', description: 'Subscribe the connected or selected Vimeo user to a channel.', method: 'PUT', props: { userId: userIdProp, channelId: channelIdProp }, path: props => `${userBase(props.userId)}/channels/${encodeSegment(props.channelId, 'Channel ID')}` })
const unsubscribeFromChannelAction = jsonAction({ name: 'unsubscribe_from_channel', displayName: 'Unsubscribe From Channel', description: 'Unsubscribe the connected or selected Vimeo user from a channel.', method: 'DELETE', props: { userId: userIdProp, channelId: channelIdProp }, path: props => `${userBase(props.userId)}/channels/${encodeSegment(props.channelId, 'Channel ID')}` })

const listGroupsAction = getAction('list_groups', 'List Groups', 'List Vimeo groups.', { ...pageProps, query: Property.ShortText({ displayName: 'Search Query', required: false }), sort: Property.ShortText({ displayName: 'Sort', required: false }), direction: sortDirectionProp }, () => '/groups', pageQuery)
const createGroupAction = jsonAction({ name: 'create_group', displayName: 'Create Group', description: 'Create a Vimeo group.', method: 'POST', props: { name: Property.ShortText({ displayName: 'Name', required: true }), description: Property.LongText({ displayName: 'Description', required: false }) }, path: () => '/groups', body: props => ({ name: props.name, description: props.description }), contentType: 'application/vnd.vimeo.group+json' })
const getGroupAction = getAction('get_group', 'Get Group', 'Get one Vimeo group.', { groupId: groupIdProp }, props => `/groups/${encodeSegment(props.groupId, 'Group ID')}`)
const deleteGroupAction = jsonAction({ name: 'delete_group', displayName: 'Delete Group', description: 'Delete one Vimeo group.', method: 'DELETE', props: { groupId: groupIdProp }, path: props => `/groups/${encodeSegment(props.groupId, 'Group ID')}` })
const listGroupVideosAction = getAction('list_group_videos', 'List Group Videos', 'List videos in one Vimeo group.', { groupId: groupIdProp, ...pageProps }, props => `/groups/${encodeSegment(props.groupId, 'Group ID')}/videos`, pageQuery)
const addVideoToGroupAction = jsonAction({ name: 'add_video_to_group', displayName: 'Add Video To Group', description: 'Add one Vimeo video to a group.', method: 'PUT', props: { groupId: groupIdProp, videoId: videoIdProp }, path: props => `/groups/${encodeSegment(props.groupId, 'Group ID')}/videos/${videoIdSegment(props.videoId)}` })
const removeVideoFromGroupAction = jsonAction({ name: 'remove_video_from_group', displayName: 'Remove Video From Group', description: 'Remove one Vimeo video from a group.', method: 'DELETE', props: { groupId: groupIdProp, videoId: videoIdProp }, path: props => `/groups/${encodeSegment(props.groupId, 'Group ID')}/videos/${videoIdSegment(props.videoId)}` })
const joinGroupAction = jsonAction({ name: 'join_group', displayName: 'Join Group', description: 'Join a Vimeo group as the connected or selected user.', method: 'PUT', props: { userId: userIdProp, groupId: groupIdProp }, path: props => `${userBase(props.userId)}/groups/${encodeSegment(props.groupId, 'Group ID')}` })
const leaveGroupAction = jsonAction({ name: 'leave_group', displayName: 'Leave Group', description: 'Leave a Vimeo group as the connected or selected user.', method: 'DELETE', props: { userId: userIdProp, groupId: groupIdProp }, path: props => `${userBase(props.userId)}/groups/${encodeSegment(props.groupId, 'Group ID')}` })

const listLikedVideosAction = getAction('list_liked_videos', 'List Liked Videos', 'List videos liked by the connected or selected Vimeo user.', { userId: userIdProp, ...pageProps }, props => `${userBase(props.userId)}/likes`, pageQuery)
const likeVideoAction = jsonAction({ name: 'like_video', displayName: 'Like Video', description: 'Like one Vimeo video as the connected or selected user.', method: 'PUT', props: { userId: userIdProp, videoId: videoIdProp }, path: props => `${userBase(props.userId)}/likes/${videoIdSegment(props.videoId)}` })
const unlikeVideoAction = jsonAction({ name: 'unlike_video', displayName: 'Unlike Video', description: 'Unlike one Vimeo video as the connected or selected user.', method: 'DELETE', props: { userId: userIdProp, videoId: videoIdProp }, path: props => `${userBase(props.userId)}/likes/${videoIdSegment(props.videoId)}` })
const listWatchLaterAction = getAction('list_watch_later', 'List Watch Later', 'List the Watch Later queue for the connected or selected Vimeo user.', { userId: userIdProp, ...pageProps }, props => `${userBase(props.userId)}/watchlater`, pageQuery)
const addVideoToWatchLaterAction = jsonAction({ name: 'add_video_to_watch_later', displayName: 'Add Video To Watch Later', description: 'Add one Vimeo video to the Watch Later queue.', method: 'PUT', props: { userId: userIdProp, videoId: videoIdProp }, path: props => `${userBase(props.userId)}/watchlater/${videoIdSegment(props.videoId)}` })
const removeVideoFromWatchLaterAction = jsonAction({ name: 'remove_video_from_watch_later', displayName: 'Remove Video From Watch Later', description: 'Remove one Vimeo video from the Watch Later queue.', method: 'DELETE', props: { userId: userIdProp, videoId: videoIdProp }, path: props => `${userBase(props.userId)}/watchlater/${videoIdSegment(props.videoId)}` })
const listFollowingAction = getAction('list_following', 'List Following', 'List users followed by a Vimeo user.', { userId: userIdProp, ...pageProps }, props => `${userBase(props.userId)}/following`, pageQuery)
const listFollowersAction = getAction('list_followers', 'List Followers', 'List followers of a Vimeo user.', { userId: userIdProp, ...pageProps }, props => `${userBase(props.userId)}/followers`, pageQuery)
const followUserAction = jsonAction({ name: 'follow_user', displayName: 'Follow User', description: 'Follow one Vimeo user.', method: 'PUT', props: { userId: userIdProp, followUserId: Property.ShortText({ displayName: 'User ID To Follow', required: true }) }, path: props => `${userBase(props.userId)}/following/${encodeSegment(props.followUserId, 'User ID To Follow')}` })
const unfollowUserAction = jsonAction({ name: 'unfollow_user', displayName: 'Unfollow User', description: 'Unfollow one Vimeo user.', method: 'DELETE', props: { userId: userIdProp, followUserId: Property.ShortText({ displayName: 'User ID To Unfollow', required: true }) }, path: props => `${userBase(props.userId)}/following/${encodeSegment(props.followUserId, 'User ID To Unfollow')}` })

const listEmbedPresetsAction = getAction('list_embed_presets', 'List Embed Presets', 'List Vimeo embed presets for a user.', { userId: userIdProp, ...pageProps }, props => `${userBase(props.userId)}/presets`, pageQuery)
const getEmbedPresetAction = getAction('get_embed_preset', 'Get Embed Preset', 'Get one Vimeo embed preset.', { userId: userIdProp, presetId: presetIdProp }, props => `${userBase(props.userId)}/presets/${encodeSegment(props.presetId, 'Embed Preset ID')}`)
const updateEmbedPresetAction = jsonAction({ name: 'update_embed_preset', displayName: 'Update Embed Preset', description: 'Update one Vimeo embed preset with supported Vimeo embed fields.', method: 'PATCH', props: { userId: userIdProp, presetId: presetIdProp, payload: Property.Json({ displayName: 'Preset Payload', description: 'Vimeo embed preset JSON payload.', required: true }) }, path: props => `${userBase(props.userId)}/presets/${encodeSegment(props.presetId, 'Embed Preset ID')}`, body: props => jsonObject(props.payload, 'Preset Payload') })
const addEmbedPresetToVideoAction = jsonAction({ name: 'add_embed_preset_to_video', displayName: 'Add Embed Preset To Video', description: 'Apply an embed preset to one Vimeo video.', method: 'PUT', props: { videoId: videoIdProp, presetId: presetIdProp }, path: props => `${videoUri(props.videoId)}/presets/${encodeSegment(props.presetId, 'Embed Preset ID')}` })
const removeEmbedPresetFromVideoAction = jsonAction({ name: 'remove_embed_preset_from_video', displayName: 'Remove Embed Preset From Video', description: 'Remove an embed preset from one Vimeo video.', method: 'DELETE', props: { videoId: videoIdProp, presetId: presetIdProp }, path: props => `${videoUri(props.videoId)}/presets/${encodeSegment(props.presetId, 'Embed Preset ID')}` })

const getContentRatingsAction = getAction('get_content_ratings', 'Get Content Ratings', 'List Vimeo content ratings.', {}, () => '/contentratings')
const getLanguagesAction = getAction('get_languages', 'Get Languages', 'List Vimeo languages, optionally filtered for text tracks.', { filter: Property.ShortText({ displayName: 'Filter', description: 'Example: texttracks.', required: false }) }, () => '/languages', props => ({ filter: props.filter }))
const listCategoriesAction = getAction('list_categories', 'List Categories', 'List Vimeo categories.', { ...pageProps, direction: sortDirectionProp }, () => '/categories', pageQuery)

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a bounded authenticated request to official Vimeo API paths.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({ displayName: 'Method', required: true, defaultValue: 'GET', options: { options: CUSTOM_API_METHODS.map(value => ({ label: value, value })) } }),
    path: Property.ShortText({ displayName: 'API Path', description: 'Relative path such as /me/videos or /videos/{id}.', required: true }),
    query: Property.Json({ displayName: 'Query Parameters', required: false }),
    body: Property.Json({ displayName: 'JSON Body', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const method = String(props.method ?? 'GET').toUpperCase()
    return vimeoRequest(context.auth, assertCustomPath(String(props.path)), {
      method,
      query: jsonObject(props.query, 'Query Parameters'),
      body: ['GET', 'HEAD'].includes(method) ? undefined : jsonObject(props.body, 'JSON Body'),
    })
  },
})

function collectionTrigger(config: {
  name: string
  displayName: string
  description: string
  props: InputPropertyMap
  sampleData: JsonObject
  fetchItems: (auth: unknown, props: JsonObject) => Promise<JsonObject[]>
  mode?: 'new' | 'changed'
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
      const items = await config.fetchItems(context.auth, context.propsValue as JsonObject)
      const snapshot = Object.fromEntries(items.map(item => [itemId(item), itemFingerprint(item)]).filter(([id]) => id))
      await (context.store as PollingStore).put(`${config.name}:snapshot`, JSON.stringify(snapshot))
    },
    async onDisable(context) {
      await (context.store as PollingStore).delete(`${config.name}:snapshot`)
    },
    async run(context) {
      const store = context.store as PollingStore
      const previousRaw = await store.get(`${config.name}:snapshot`)
      const previous = typeof previousRaw === 'string' ? jsonObject(previousRaw, 'Trigger Snapshot') : isObject(previousRaw) ? previousRaw : {}
      const items = await config.fetchItems(context.auth, context.propsValue as JsonObject)
      const next = Object.fromEntries(items.map(item => [itemId(item), itemFingerprint(item)]).filter(([id]) => id))
      await store.put(`${config.name}:snapshot`, JSON.stringify(next))
      return items
        .filter((item) => {
          const id = itemId(item)
          if (!id) return false
          if (config.mode === 'changed') return previous[id] !== undefined && previous[id] !== next[id]
          return previous[id] === undefined
        })
        .map(item => ({ ...item, _dedupe_key: `${itemId(item)}:${next[itemId(item)] ?? Date.now()}` }))
    },
  })
}

async function triggerItems(auth: unknown, path: string, query?: JsonObject): Promise<JsonObject[]> {
  return itemList(await vimeoRequest(auth, path, { query: clean({ page: 1, per_page: 100, ...query }) }))
}

const newVideoOfMineTrigger = collectionTrigger({
  name: 'new_video_of_mine',
  displayName: 'New Video Of Mine',
  description: 'Polls Vimeo and emits videos newly added to the connected account after the trigger baseline.',
  props: {},
  sampleData: { uri: '/videos/12345', name: 'Launch cut', created_time: '2026-07-01T12:00:00+00:00' },
  fetchItems: auth => triggerItems(auth, '/me/videos', { sort: 'date', direction: 'desc' }),
})

const newVideoByUserTrigger = collectionTrigger({
  name: 'new_video_by_user',
  displayName: 'New Video By User',
  description: 'Polls one Vimeo user and emits videos added after the trigger baseline.',
  props: { userId: Property.ShortText({ displayName: 'User ID', required: true }) },
  sampleData: { uri: '/videos/12345', name: 'Customer story', user: { uri: '/users/222' } },
  fetchItems: (auth, props) => triggerItems(auth, `${userBase(props.userId)}/videos`, { sort: 'date', direction: 'desc' }),
})

const newVideoBySearchTrigger = collectionTrigger({
  name: 'new_video_by_search',
  displayName: 'New Video By Search',
  description: 'Polls public Vimeo search results and emits newly seen videos after the trigger baseline.',
  props: { query: Property.ShortText({ displayName: 'Search Query', required: true }), sort: Property.ShortText({ displayName: 'Sort', required: false }), direction: sortDirectionProp },
  sampleData: { uri: '/videos/12345', name: 'Search result video' },
  fetchItems: (auth, props) => triggerItems(auth, '/videos', { query: props.query, sort: props.sort, direction: props.direction }),
})

const newVideoLikedTrigger = collectionTrigger({
  name: 'new_video_liked',
  displayName: "New Video I've Liked",
  description: 'Polls liked videos and emits newly liked videos after the trigger baseline.',
  props: { userId: userIdProp },
  sampleData: { uri: '/videos/12345', name: 'Liked video' },
  fetchItems: (auth, props) => triggerItems(auth, `${userBase(props.userId)}/likes`, { sort: 'date', direction: 'desc' }),
})

const videoStatusChangedTrigger = collectionTrigger({
  name: 'video_status_changed',
  displayName: 'Video Status Changed',
  description: 'Polls one Vimeo video and emits when upload, transcode, status, or modified fields change after the baseline.',
  props: { videoId: videoIdProp },
  sampleData: { uri: '/videos/12345', name: 'Launch video', upload: { status: 'complete' }, transcode: { status: 'complete' } },
  fetchItems: async (auth, props) => [await vimeoRequest(auth, videoUri(props.videoId)) as JsonObject],
  mode: 'changed',
})

const newCommentOnVideoTrigger = collectionTrigger({
  name: 'new_comment_on_video',
  displayName: 'New Comment On Video',
  description: 'Polls one Vimeo video and emits comments added after the trigger baseline.',
  props: { videoId: videoIdProp },
  sampleData: { uri: '/videos/12345/comments/987', text: 'Great video', created_on: '2026-07-01T12:00:00+00:00' },
  fetchItems: (auth, props) => triggerItems(auth, `${videoUri(props.videoId)}/comments`, { direction: 'desc' }),
})

const newTextTrackOnVideoTrigger = collectionTrigger({
  name: 'new_text_track_on_video',
  displayName: 'New Text Track On Video',
  description: 'Polls one Vimeo video and emits text tracks added after the trigger baseline.',
  props: { videoId: videoIdProp },
  sampleData: { uri: '/videos/12345/texttracks/456', language: 'en-US', type: 'captions' },
  fetchItems: (auth, props) => triggerItems(auth, `${videoUri(props.videoId)}/texttracks`),
})

const newVideoInProjectTrigger = collectionTrigger({
  name: 'new_video_in_project',
  displayName: 'New Video In Project',
  description: 'Polls a Vimeo project/folder and emits videos added after the trigger baseline.',
  props: { userId: userIdProp, projectId: projectIdProp },
  sampleData: { uri: '/videos/12345', name: 'Project video' },
  fetchItems: (auth, props) => triggerItems(auth, `${userBase(props.userId)}/projects/${encodeSegment(props.projectId, 'Project / Folder ID')}/videos`),
})

const newVideoInShowcaseTrigger = collectionTrigger({
  name: 'new_video_in_showcase',
  displayName: 'New Video In Showcase',
  description: 'Polls a Vimeo showcase/album and emits videos added after the trigger baseline.',
  props: { userId: userIdProp, albumId: albumIdProp },
  sampleData: { uri: '/videos/12345', name: 'Showcase video' },
  fetchItems: (auth, props) => triggerItems(auth, `${userBase(props.userId)}/albums/${encodeSegment(props.albumId, 'Showcase / Album ID')}/videos`),
})

const vimeoOAuth = PieceAuth.OAuth2({
  displayName: 'Vimeo OAuth2',
  description: 'Connect Vimeo with OAuth2. Required scopes depend on the enabled actions: upload, edit, delete, interact, private, public, and video_files.',
  required: true,
  authUrl: 'https://api.vimeo.com/oauth/authorize',
  tokenUrl: 'https://api.vimeo.com/oauth/access_token',
  scope: ['public', 'private', 'create', 'edit', 'delete', 'interact', 'upload', 'stats', 'video_files'],
})

const vimeoAccessToken = PieceAuth.SecretText({
  displayName: 'Vimeo Access Token',
  description: 'Personal Vimeo API access token with the scopes required for the actions you enable.',
  required: true,
})

export const vimeo = createPiece({
  displayName: 'Vimeo',
  description: 'Manage Vimeo videos, uploads, folders, showcases, channels, groups, captions, thumbnails, comments, and social interactions.',
  logoUrl: 'https://weavz.io/integrations/vimeo.svg',
  authors: ['weavz'],
  categories: [PieceCategory.CONTENT_AND_FILES, PieceCategory.MARKETING],
  auth: [vimeoOAuth, vimeoAccessToken],
  actions: [
    getCurrentUserAction,
    listMyVideosAction,
    listUserVideosAction,
    searchVideosAction,
    getVideoAction,
    uploadVideoAction,
    initiateUploadAction,
    uploadVideoFileTusAction,
    editVideoAction,
    deleteVideoAction,
    listVideoPrivacyDomainsAction,
    addVideoPrivacyDomainAction,
    removeVideoPrivacyDomainAction,
    listVideoPrivacyUsersAction,
    addVideoPrivacyUserAction,
    removeVideoPrivacyUserAction,
    listVideoTagsAction,
    addVideoTagsAction,
    addVideoTagAction,
    removeVideoTagAction,
    checkVideoTagAction,
    listVideoCategoriesAction,
    suggestVideoCategoriesAction,
    listVideoCreditsAction,
    addVideoCreditAction,
    getVideoCreditAction,
    updateVideoCreditAction,
    deleteVideoCreditAction,
    listTextTracksAction,
    createTextTrackAction,
    getTextTrackAction,
    updateTextTrackAction,
    deleteTextTrackAction,
    listThumbnailsAction,
    createThumbnailAction,
    getThumbnailAction,
    updateThumbnailAction,
    deleteThumbnailAction,
    listCommentsAction,
    createCommentAction,
    getCommentAction,
    editCommentAction,
    deleteCommentAction,
    listCommentRepliesAction,
    createCommentReplyAction,
    listProjectsAction,
    createProjectAction,
    getProjectAction,
    updateProjectAction,
    deleteProjectAction,
    listProjectVideosAction,
    addVideoToFolderAction,
    removeVideoFromProjectAction,
    listShowcasesAction,
    createShowcaseAction,
    getShowcaseAction,
    updateShowcaseAction,
    deleteShowcaseAction,
    listShowcaseVideosAction,
    addVideoToShowcaseAction,
    removeVideoFromShowcaseAction,
    setShowcaseThumbnailAction,
    listChannelsAction,
    createChannelAction,
    getChannelAction,
    updateChannelAction,
    deleteChannelAction,
    listChannelVideosAction,
    addVideoToChannelAction,
    removeVideoFromChannelAction,
    subscribeToChannelAction,
    unsubscribeFromChannelAction,
    listGroupsAction,
    createGroupAction,
    getGroupAction,
    deleteGroupAction,
    listGroupVideosAction,
    addVideoToGroupAction,
    removeVideoFromGroupAction,
    joinGroupAction,
    leaveGroupAction,
    listLikedVideosAction,
    likeVideoAction,
    unlikeVideoAction,
    listWatchLaterAction,
    addVideoToWatchLaterAction,
    removeVideoFromWatchLaterAction,
    listFollowingAction,
    listFollowersAction,
    followUserAction,
    unfollowUserAction,
    listEmbedPresetsAction,
    getEmbedPresetAction,
    updateEmbedPresetAction,
    addEmbedPresetToVideoAction,
    removeEmbedPresetFromVideoAction,
    getContentRatingsAction,
    getLanguagesAction,
    listCategoriesAction,
    customApiCallAction,
  ],
  triggers: [
    newVideoOfMineTrigger,
    newVideoByUserTrigger,
    newVideoBySearchTrigger,
    newVideoLikedTrigger,
    videoStatusChangedTrigger,
    newCommentOnVideoTrigger,
    newTextTrackOnVideoTrigger,
    newVideoInProjectTrigger,
    newVideoInShowcaseTrigger,
  ],
})
