import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import type { InputPropertyMap } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { oauthAccessToken } from '../auth-helpers'

type JsonObject = Record<string, unknown>
type PollingStore = {
  get(key: string): Promise<unknown>
  put(key: string, value: unknown): Promise<unknown>
  delete(key: string): Promise<unknown>
}
type BrightcoveAuth = {
  access_token?: string
  props?: {
    accountId?: string
  }
}
type BrightcoveMethod = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'

const CMS_BASE = 'https://cms.api.brightcove.com/v1'
const INGEST_BASE = 'https://ingest.api.brightcove.com/v1'
const ANALYTICS_BASE = 'https://analytics.api.brightcove.com/v1'
const PLAYER_BASE = 'https://players.api.brightcove.com/v2'
const TOKEN_URL = 'https://oauth.brightcove.com/v4/access_token'
const NOTIFICATION_EVENTS = ['video-change', 'master-video-change']
const ALLOWED_CUSTOM_APIS = ['cms', 'ingest', 'analytics', 'player'] as const
const MUTATION_METHODS = new Set<BrightcoveMethod>(['POST', 'PATCH', 'PUT', 'DELETE'])
const CUSTOM_PREFIXES: Record<string, string[]> = {
  cms: ['/videos', '/playlists', '/folders', '/counts', '/video_fields', '/subscriptions', '/assets', '/labels'],
  ingest: ['/videos'],
  analytics: ['/data', '/realtime', '/engagement'],
  player: ['/players'],
}

const brightcoveAuth = PieceAuth.OAuth2({
  displayName: 'Brightcove OAuth2 Client Credentials',
  description: 'Use Brightcove Video Cloud OAuth app credentials configured through the managed connection.',
  required: true,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', description: 'Brightcove Video Cloud account ID.', required: true }),
  },
  authUrl: TOKEN_URL,
  tokenUrl: TOKEN_URL,
  scope: [],
})
;(brightcoveAuth as unknown as { grantType: string; authorizationMethod: string }).grantType = 'client_credentials'
;(brightcoveAuth as unknown as { grantType: string; authorizationMethod: string }).authorizationMethod = 'HEADER'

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
    if (text.startsWith('[')) return jsonArray(text, label).map(item => String(item).trim()).filter(Boolean)
    return text.split(',').map(item => item.trim()).filter(Boolean)
  }
  throw new Error(`${label} must be a JSON array or comma-separated string.`)
}

function mergeBody(base: JsonObject, payload: unknown, label = 'Additional Fields'): JsonObject {
  return clean({ ...base, ...jsonObject(payload, label) })
}

function encodeSegment(value: unknown, label: string): string {
  const text = String(value ?? '').trim()
  if (!text || text === '.' || text === '..' || /[/?#\\\0]/.test(text)) throw new Error(`${label} must be a single path segment.`)
  return encodeURIComponent(text)
}

function accountIdFrom(auth: unknown, override?: unknown): string {
  const accountId = String(override || (auth as BrightcoveAuth | undefined)?.props?.accountId || '').trim()
  if (!accountId) throw new Error('Brightcove Account ID is required.')
  return accountId
}

function appendQuery(path: string, query: JsonObject = {}): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(clean(query))) {
    if (Array.isArray(value)) params.set(key, value.map(item => String(item)).join(','))
    else params.set(key, String(value))
  }
  const suffix = params.toString()
  return suffix ? `${path}${path.includes('?') ? '&' : '?'}${suffix}` : path
}

function normalizePath(path: string): string {
  const normalized = path.startsWith('/') ? path : `/${path}`
  if (/^https?:\/\//i.test(normalized) || normalized.startsWith('//')) throw new Error('Brightcove API path must be relative.')
  if (/%(?:2e|2f|5c)/i.test(normalized)) throw new Error('Brightcove API path must not contain encoded dot, slash, or backslash characters.')
  return normalized
}

function baseUrl(api: typeof ALLOWED_CUSTOM_APIS[number], auth: unknown, accountOverride?: unknown): string {
  const accountId = encodeSegment(accountIdFrom(auth, accountOverride), 'Account ID')
  if (api === 'cms') return `${CMS_BASE}/accounts/${accountId}`
  if (api === 'ingest') return `${INGEST_BASE}/accounts/${accountId}`
  if (api === 'analytics') return ANALYTICS_BASE
  return `${PLAYER_BASE}/accounts/${accountId}`
}

async function readResponse(response: Response): Promise<unknown> {
  if (response.status === 204) return { success: true, status: response.status }
  const text = await response.text()
  if (!text) return { success: response.ok, status: response.status }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text, status: response.status }
  }
}

function errorText(payload: unknown): string {
  if (isObject(payload)) {
    const value = payload.message ?? payload.error ?? payload.error_code ?? payload.body
    if (typeof value === 'string') return value
  }
  return typeof payload === 'string' ? payload : JSON.stringify(payload)
}

async function brightcoveRequest(auth: unknown, api: typeof ALLOWED_CUSTOM_APIS[number], path: string, method = 'GET', options: { query?: JsonObject; body?: unknown; accountId?: unknown } = {}): Promise<unknown> {
  const normalizedPath = normalizePath(path)
  const query = { ...(options.query ?? {}) }
  if (api === 'analytics' && !hasValue(query.accounts)) query.accounts = accountIdFrom(auth, options.accountId)
  const url = new URL(`${baseUrl(api, auth, options.accountId)}${appendQuery(normalizedPath, query)}`)
  const targetBase = new URL(baseUrl(api, auth, options.accountId))
  if (url.origin !== targetBase.origin) throw new Error('Brightcove API path escaped the configured host.')
  const hasBody = options.body !== undefined && !['GET', 'HEAD'].includes(method)
  const response = await fetch(url.toString(), {
    method,
    redirect: 'manual',
    headers: {
      Authorization: `Bearer ${oauthAccessToken(auth, 'Brightcove OAuth access token')}`,
      Accept: 'application/json',
      ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(hasBody ? { body: JSON.stringify(options.body) } : {}),
  })
  if (!response.ok) { await response.body?.cancel().catch(() => {}); throw new Error(`Brightcove API error (${response.status}).`) }
  const payload = await readResponse(response)
  return payload
}

const accountOverrideProp = Property.ShortText({ displayName: 'Account ID Override', description: 'Optional Brightcove account ID override. Defaults to the connection Account ID.', required: false })
const videoIdProp = Property.ShortText({ displayName: 'Video ID', required: true })
const playlistIdProp = Property.ShortText({ displayName: 'Playlist ID', required: true })
const folderIdProp = Property.ShortText({ displayName: 'Folder ID', required: true })
const playerIdProp = Property.ShortText({ displayName: 'Player ID', required: true })
const subscriptionIdProp = Property.ShortText({ displayName: 'Subscription ID', required: true })
const bodyProp = Property.Json({ displayName: 'Additional Fields', required: false })
const queryProp = Property.Json({ displayName: 'Query Parameters JSON', required: false })
const limitProp = Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 })
const offsetProp = Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 })
const sortProp = Property.ShortText({ displayName: 'Sort', required: false })

function simpleAction(config: {
  name: string
  displayName: string
  description: string
  api: typeof ALLOWED_CUSTOM_APIS[number]
  method?: string
  props?: InputPropertyMap
  path: (props: JsonObject) => string
  query?: (props: JsonObject) => JsonObject
  body?: (props: JsonObject) => unknown
}) {
  return createAction({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    requireAuth: true,
    props: config.props ?? {},
    async run(context) {
      const props = context.propsValue as JsonObject
      return brightcoveRequest(context.auth, config.api, config.path(props), config.method ?? 'GET', {
        accountId: props.accountId,
        query: config.query?.(props),
        body: config.body?.(props),
      })
    },
  })
}

const listVideosAction = simpleAction({
  name: 'list_videos',
  displayName: 'List Videos',
  description: 'List Brightcove CMS videos with pagination and optional search query.',
  api: 'cms',
  props: { accountId: accountOverrideProp, limit: limitProp, offset: offsetProp, query: Property.ShortText({ displayName: 'Search Query', required: false }), sort: sortProp },
  path: () => '/videos',
  query: props => clean({ limit: props.limit ?? 25, offset: props.offset ?? 0, q: props.query, sort: props.sort }),
})

const searchVideosAction = simpleAction({
  name: 'search_videos',
  displayName: 'Search Videos',
  description: 'Search Brightcove videos using CMS API search syntax.',
  api: 'cms',
  props: { accountId: accountOverrideProp, query: Property.ShortText({ displayName: 'Search Query', required: true }), limit: limitProp, offset: offsetProp, sort: sortProp },
  path: () => '/videos',
  query: props => clean({ q: props.query, limit: props.limit ?? 25, offset: props.offset ?? 0, sort: props.sort }),
})

const getVideoAction = simpleAction({
  name: 'get_video',
  displayName: 'Get Video',
  description: 'Get a video by Brightcove video ID.',
  api: 'cms',
  props: { accountId: accountOverrideProp, videoId: videoIdProp },
  path: props => `/videos/${encodeSegment(props.videoId, 'Video ID')}`,
})

const getVideoByReferenceIdAction = simpleAction({
  name: 'get_video_by_reference_id',
  displayName: 'Get Video By Reference ID',
  description: 'Get a video by CMS reference ID.',
  api: 'cms',
  props: { accountId: accountOverrideProp, referenceId: Property.ShortText({ displayName: 'Reference ID', required: true }) },
  path: props => `/videos/ref:${encodeSegment(props.referenceId, 'Reference ID')}`,
})

const createVideoAction = simpleAction({
  name: 'create_video',
  displayName: 'Create Video',
  description: 'Create a Brightcove video metadata record before Dynamic Ingest.',
  api: 'cms',
  method: 'POST',
  props: {
    accountId: accountOverrideProp,
    name: Property.ShortText({ displayName: 'Name', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    tags: Property.ShortText({ displayName: 'Tags CSV or JSON Array', required: false }),
    referenceId: Property.ShortText({ displayName: 'Reference ID', required: false }),
    state: Property.StaticDropdown({ displayName: 'State', required: false, options: { options: [{ label: 'Active', value: 'ACTIVE' }, { label: 'Inactive', value: 'INACTIVE' }] } }),
    body: bodyProp,
  },
  path: () => '/videos',
  body: props => mergeBody(clean({ name: props.name, description: props.description, tags: stringList(props.tags, 'Tags'), reference_id: props.referenceId, state: props.state }), props.body),
})

const updateVideoAction = simpleAction({
  name: 'update_video',
  displayName: 'Update Video',
  description: 'Update Brightcove video metadata.',
  api: 'cms',
  method: 'PATCH',
  props: {
    accountId: accountOverrideProp,
    videoId: videoIdProp,
    name: Property.ShortText({ displayName: 'Name', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    tags: Property.ShortText({ displayName: 'Tags CSV or JSON Array', required: false }),
    referenceId: Property.ShortText({ displayName: 'Reference ID', required: false }),
    state: Property.StaticDropdown({ displayName: 'State', required: false, options: { options: [{ label: 'Active', value: 'ACTIVE' }, { label: 'Inactive', value: 'INACTIVE' }] } }),
    body: bodyProp,
  },
  path: props => `/videos/${encodeSegment(props.videoId, 'Video ID')}`,
  body: props => mergeBody(clean({ name: props.name, description: props.description, tags: stringList(props.tags, 'Tags'), reference_id: props.referenceId, state: props.state }), props.body),
})

const activateVideoAction = simpleAction({
  name: 'activate_video',
  displayName: 'Activate Video',
  description: 'Set a Brightcove video state to ACTIVE.',
  api: 'cms',
  method: 'PATCH',
  props: { accountId: accountOverrideProp, videoId: videoIdProp },
  path: props => `/videos/${encodeSegment(props.videoId, 'Video ID')}`,
  body: () => ({ state: 'ACTIVE' }),
})

const deactivateVideoAction = simpleAction({
  name: 'deactivate_video',
  displayName: 'Deactivate Video',
  description: 'Set a Brightcove video state to INACTIVE.',
  api: 'cms',
  method: 'PATCH',
  props: { accountId: accountOverrideProp, videoId: videoIdProp },
  path: props => `/videos/${encodeSegment(props.videoId, 'Video ID')}`,
  body: () => ({ state: 'INACTIVE' }),
})

const deleteVideoAction = simpleAction({
  name: 'delete_video',
  displayName: 'Delete Video',
  description: 'Delete a Brightcove video.',
  api: 'cms',
  method: 'DELETE',
  props: {
    accountId: accountOverrideProp,
    videoId: videoIdProp,
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the video ID.', required: true }),
  },
  path: props => {
    if (props.confirmation !== `DELETE ${props.videoId}`) throw new Error('Confirmation must match DELETE <videoId>.')
    return `/videos/${encodeSegment(props.videoId, 'Video ID')}`
  },
})

const getVideoSourcesAction = simpleAction({ name: 'get_video_sources', displayName: 'Get Video Sources', description: 'Get source/rendition data for a video.', api: 'cms', props: { accountId: accountOverrideProp, videoId: videoIdProp }, path: props => `/videos/${encodeSegment(props.videoId, 'Video ID')}/sources` })
const getVideoImagesAction = simpleAction({ name: 'get_video_images', displayName: 'Get Video Images', description: 'Get poster and thumbnail image data for a video.', api: 'cms', props: { accountId: accountOverrideProp, videoId: videoIdProp }, path: props => `/videos/${encodeSegment(props.videoId, 'Video ID')}/images` })
const getVideoTextTracksAction = simpleAction({ name: 'get_video_text_tracks', displayName: 'Get Video Text Tracks', description: 'Get WebVTT/text-track metadata for a video.', api: 'cms', props: { accountId: accountOverrideProp, videoId: videoIdProp }, path: props => `/videos/${encodeSegment(props.videoId, 'Video ID')}/text_tracks` })
const getDigitalMasterAction = simpleAction({ name: 'get_digital_master', displayName: 'Get Digital Master', description: 'Get digital master metadata for a video.', api: 'cms', props: { accountId: accountOverrideProp, videoId: videoIdProp }, path: props => `/videos/${encodeSegment(props.videoId, 'Video ID')}/digital_master` })
const deleteDigitalMasterAction = simpleAction({ name: 'delete_digital_master', displayName: 'Delete Digital Master', description: 'Delete the stored digital master for a video.', api: 'cms', method: 'DELETE', props: { accountId: accountOverrideProp, videoId: videoIdProp }, path: props => `/videos/${encodeSegment(props.videoId, 'Video ID')}/digital_master` })

const addTextTrackAction = simpleAction({
  name: 'add_text_track',
  displayName: 'Add Text Track',
  description: 'Add a remote WebVTT text track to a Brightcove video.',
  api: 'cms',
  method: 'POST',
  props: {
    accountId: accountOverrideProp,
    videoId: videoIdProp,
    src: Property.LongText({ displayName: 'Text Track URL', required: true }),
    srclang: Property.ShortText({ displayName: 'Language', required: true, defaultValue: 'en' }),
    label: Property.ShortText({ displayName: 'Label', required: false }),
    kind: Property.StaticDropdown({ displayName: 'Kind', required: false, defaultValue: 'captions', options: { options: [{ label: 'Captions', value: 'captions' }, { label: 'Subtitles', value: 'subtitles' }, { label: 'Chapters', value: 'chapters' }, { label: 'Metadata', value: 'metadata' }] } }),
    defaultTrack: Property.Checkbox({ displayName: 'Default Track', required: false, defaultValue: false }),
    body: bodyProp,
  },
  path: props => `/videos/${encodeSegment(props.videoId, 'Video ID')}/text_tracks`,
  body: props => mergeBody(clean({ src: props.src, srclang: props.srclang, label: props.label, kind: props.kind, default: props.defaultTrack }), props.body),
})

const updateTextTrackAction = simpleAction({
  name: 'update_text_track',
  displayName: 'Update Text Track',
  description: 'Update a Brightcove video text-track resource by track ID.',
  api: 'cms',
  method: 'PATCH',
  props: { accountId: accountOverrideProp, videoId: videoIdProp, textTrackId: Property.ShortText({ displayName: 'Text Track ID', required: true }), body: Property.Json({ displayName: 'Text Track Fields JSON', required: true }) },
  path: props => `/videos/${encodeSegment(props.videoId, 'Video ID')}/text_tracks/${encodeSegment(props.textTrackId, 'Text Track ID')}`,
  body: props => jsonObject(props.body, 'Text Track Fields JSON'),
})

const deleteTextTrackAction = simpleAction({
  name: 'delete_text_track',
  displayName: 'Delete Text Track',
  description: 'Delete a Brightcove video text track.',
  api: 'cms',
  method: 'DELETE',
  props: { accountId: accountOverrideProp, videoId: videoIdProp, textTrackId: Property.ShortText({ displayName: 'Text Track ID', required: true }) },
  path: props => `/videos/${encodeSegment(props.videoId, 'Video ID')}/text_tracks/${encodeSegment(props.textTrackId, 'Text Track ID')}`,
})

const listPlaylistsAction = simpleAction({ name: 'list_playlists', displayName: 'List Playlists', description: 'List Brightcove CMS playlists.', api: 'cms', props: { accountId: accountOverrideProp, limit: limitProp, offset: offsetProp, query: Property.ShortText({ displayName: 'Search Query', required: false }), sort: sortProp }, path: () => '/playlists', query: props => clean({ limit: props.limit ?? 25, offset: props.offset ?? 0, q: props.query, sort: props.sort }) })
const getPlaylistAction = simpleAction({ name: 'get_playlist', displayName: 'Get Playlist', description: 'Get a Brightcove playlist.', api: 'cms', props: { accountId: accountOverrideProp, playlistId: playlistIdProp }, path: props => `/playlists/${encodeSegment(props.playlistId, 'Playlist ID')}` })
const getPlaylistByReferenceIdAction = simpleAction({ name: 'get_playlist_by_reference_id', displayName: 'Get Playlist By Reference ID', description: 'Get a playlist by reference ID.', api: 'cms', props: { accountId: accountOverrideProp, referenceId: Property.ShortText({ displayName: 'Reference ID', required: true }) }, path: props => `/playlists/ref:${encodeSegment(props.referenceId, 'Reference ID')}` })
const createPlaylistAction = simpleAction({ name: 'create_playlist', displayName: 'Create Playlist', description: 'Create a Brightcove playlist.', api: 'cms', method: 'POST', props: { accountId: accountOverrideProp, name: Property.ShortText({ displayName: 'Name', required: true }), playlistType: Property.ShortText({ displayName: 'Playlist Type', required: false }), videoIds: Property.ShortText({ displayName: 'Video IDs CSV or JSON Array', required: false }), body: bodyProp }, path: () => '/playlists', body: props => mergeBody(clean({ name: props.name, type: props.playlistType, video_ids: stringList(props.videoIds, 'Video IDs') }), props.body) })
const updatePlaylistAction = simpleAction({ name: 'update_playlist', displayName: 'Update Playlist', description: 'Update a Brightcove playlist.', api: 'cms', method: 'PATCH', props: { accountId: accountOverrideProp, playlistId: playlistIdProp, name: Property.ShortText({ displayName: 'Name', required: false }), playlistType: Property.ShortText({ displayName: 'Playlist Type', required: false }), videoIds: Property.ShortText({ displayName: 'Video IDs CSV or JSON Array', required: false }), body: bodyProp }, path: props => `/playlists/${encodeSegment(props.playlistId, 'Playlist ID')}`, body: props => mergeBody(clean({ name: props.name, type: props.playlistType, video_ids: stringList(props.videoIds, 'Video IDs') }), props.body) })
const deletePlaylistAction = simpleAction({ name: 'delete_playlist', displayName: 'Delete Playlist', description: 'Delete a Brightcove playlist.', api: 'cms', method: 'DELETE', props: { accountId: accountOverrideProp, playlistId: playlistIdProp }, path: props => `/playlists/${encodeSegment(props.playlistId, 'Playlist ID')}` })
const getPlaylistVideosAction = simpleAction({ name: 'get_playlist_videos', displayName: 'Get Playlist Videos', description: 'List videos resolved by a playlist.', api: 'cms', props: { accountId: accountOverrideProp, playlistId: playlistIdProp, limit: limitProp, offset: offsetProp }, path: props => `/playlists/${encodeSegment(props.playlistId, 'Playlist ID')}/videos`, query: props => clean({ limit: props.limit ?? 25, offset: props.offset ?? 0 }) })
const setPlaylistVideoIdsAction = simpleAction({ name: 'set_playlist_video_ids', displayName: 'Set Playlist Video IDs', description: 'Replace the manual video ID list for a playlist.', api: 'cms', method: 'PATCH', props: { accountId: accountOverrideProp, playlistId: playlistIdProp, videoIds: Property.ShortText({ displayName: 'Video IDs CSV or JSON Array', required: true }) }, path: props => `/playlists/${encodeSegment(props.playlistId, 'Playlist ID')}`, body: props => ({ video_ids: stringList(props.videoIds, 'Video IDs') }) })

const listFoldersAction = simpleAction({ name: 'list_folders', displayName: 'List Folders', description: 'List Brightcove CMS folders.', api: 'cms', props: { accountId: accountOverrideProp, limit: limitProp, offset: offsetProp }, path: () => '/folders', query: props => clean({ limit: props.limit ?? 25, offset: props.offset ?? 0 }) })
const getFolderAction = simpleAction({ name: 'get_folder', displayName: 'Get Folder', description: 'Get a Brightcove folder.', api: 'cms', props: { accountId: accountOverrideProp, folderId: folderIdProp }, path: props => `/folders/${encodeSegment(props.folderId, 'Folder ID')}` })
const createFolderAction = simpleAction({ name: 'create_folder', displayName: 'Create Folder', description: 'Create a Brightcove CMS folder.', api: 'cms', method: 'POST', props: { accountId: accountOverrideProp, name: Property.ShortText({ displayName: 'Name', required: true }), body: bodyProp }, path: () => '/folders', body: props => mergeBody({ name: props.name }, props.body) })
const updateFolderAction = simpleAction({ name: 'update_folder', displayName: 'Update Folder', description: 'Update a Brightcove CMS folder.', api: 'cms', method: 'PATCH', props: { accountId: accountOverrideProp, folderId: folderIdProp, name: Property.ShortText({ displayName: 'Name', required: true }) }, path: props => `/folders/${encodeSegment(props.folderId, 'Folder ID')}`, body: props => ({ name: props.name }) })
const deleteFolderAction = simpleAction({ name: 'delete_folder', displayName: 'Delete Folder', description: 'Delete a Brightcove CMS folder.', api: 'cms', method: 'DELETE', props: { accountId: accountOverrideProp, folderId: folderIdProp }, path: props => `/folders/${encodeSegment(props.folderId, 'Folder ID')}` })
const listFolderVideosAction = simpleAction({ name: 'list_folder_videos', displayName: 'List Folder Videos', description: 'List videos in a folder.', api: 'cms', props: { accountId: accountOverrideProp, folderId: folderIdProp, limit: limitProp, offset: offsetProp }, path: props => `/folders/${encodeSegment(props.folderId, 'Folder ID')}/videos`, query: props => clean({ limit: props.limit ?? 25, offset: props.offset ?? 0 }) })
const addVideoToFolderAction = simpleAction({ name: 'add_video_to_folder', displayName: 'Add Video To Folder', description: 'Add a video to a Brightcove folder.', api: 'cms', method: 'PUT', props: { accountId: accountOverrideProp, folderId: folderIdProp, videoId: videoIdProp }, path: props => `/folders/${encodeSegment(props.folderId, 'Folder ID')}/videos/${encodeSegment(props.videoId, 'Video ID')}` })
const removeVideoFromFolderAction = simpleAction({ name: 'remove_video_from_folder', displayName: 'Remove Video From Folder', description: 'Remove a video from a Brightcove folder.', api: 'cms', method: 'DELETE', props: { accountId: accountOverrideProp, folderId: folderIdProp, videoId: videoIdProp }, path: props => `/folders/${encodeSegment(props.folderId, 'Folder ID')}/videos/${encodeSegment(props.videoId, 'Video ID')}` })

const countVideosAction = simpleAction({ name: 'count_videos', displayName: 'Count Videos', description: 'Count videos matching an optional CMS search query.', api: 'cms', props: { accountId: accountOverrideProp, query: Property.ShortText({ displayName: 'Search Query', required: false }) }, path: () => '/counts/videos', query: props => clean({ q: props.query }) })
const countPlaylistsAction = simpleAction({ name: 'count_playlists', displayName: 'Count Playlists', description: 'Count playlists matching an optional CMS search query.', api: 'cms', props: { accountId: accountOverrideProp, query: Property.ShortText({ displayName: 'Search Query', required: false }) }, path: () => '/counts/playlists', query: props => clean({ q: props.query }) })
const listVideoFieldsAction = simpleAction({ name: 'list_video_fields', displayName: 'List Video Fields', description: 'List standard and custom CMS video fields.', api: 'cms', props: { accountId: accountOverrideProp }, path: () => '/video_fields' })

const submitIngestRequestAction = simpleAction({
  name: 'submit_ingest_request',
  displayName: 'Submit Ingest Request',
  description: 'Submit a Dynamic Ingest request with master, image, text-track, profile, and callback URLs.',
  api: 'ingest',
  method: 'POST',
  props: {
    accountId: accountOverrideProp,
    videoId: videoIdProp,
    masterUrl: Property.LongText({ displayName: 'Master Video URL', required: false }),
    profile: Property.ShortText({ displayName: 'Ingest Profile', required: false }),
    posterUrl: Property.LongText({ displayName: 'Poster URL', required: false }),
    thumbnailUrl: Property.LongText({ displayName: 'Thumbnail URL', required: false }),
    callbacks: Property.ShortText({ displayName: 'Callback URLs CSV or JSON Array', required: false }),
    textTracks: Property.Json({ displayName: 'Text Tracks JSON Array', required: false }),
    captureImages: Property.Checkbox({ displayName: 'Capture Images', required: false }),
    body: bodyProp,
  },
  path: props => `/videos/${encodeSegment(props.videoId, 'Video ID')}/ingest-requests`,
  body: props => mergeBody(clean({
    master: props.masterUrl ? { url: props.masterUrl } : undefined,
    profile: props.profile,
    poster: props.posterUrl ? { url: props.posterUrl } : undefined,
    thumbnail: props.thumbnailUrl ? { url: props.thumbnailUrl } : undefined,
    callbacks: stringList(props.callbacks, 'Callback URLs'),
    text_tracks: jsonArray(props.textTracks, 'Text Tracks JSON Array'),
    'capture-images': props.captureImages,
  }), props.body),
})

const createVideoAndSubmitIngestAction = createAction({
  name: 'create_video_and_submit_ingest',
  displayName: 'Create Video And Submit Ingest',
  description: 'Create a CMS video record and immediately submit a Dynamic Ingest request from a source URL.',
  requireAuth: true,
  props: {
    accountId: accountOverrideProp,
    name: Property.ShortText({ displayName: 'Name', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    tags: Property.ShortText({ displayName: 'Tags CSV or JSON Array', required: false }),
    referenceId: Property.ShortText({ displayName: 'Reference ID', required: false }),
    masterUrl: Property.LongText({ displayName: 'Master Video URL', required: true }),
    profile: Property.ShortText({ displayName: 'Ingest Profile', required: false }),
    callbacks: Property.ShortText({ displayName: 'Callback URLs CSV or JSON Array', required: false }),
    videoBody: Property.Json({ displayName: 'Additional Video Fields', required: false }),
    ingestBody: Property.Json({ displayName: 'Additional Ingest Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const video = await brightcoveRequest(context.auth, 'cms', '/videos', 'POST', {
      accountId: props.accountId,
      body: mergeBody(clean({ name: props.name, description: props.description, tags: stringList(props.tags, 'Tags'), reference_id: props.referenceId }), props.videoBody, 'Additional Video Fields'),
    }) as JsonObject
    const videoId = String(video.id ?? '').trim()
    if (!videoId) throw new Error('Brightcove create video response did not include an id.')
    const ingest = await brightcoveRequest(context.auth, 'ingest', `/videos/${encodeSegment(videoId, 'Video ID')}/ingest-requests`, 'POST', {
      accountId: props.accountId,
      body: mergeBody(clean({ master: { url: props.masterUrl }, profile: props.profile, callbacks: stringList(props.callbacks, 'Callback URLs') }), props.ingestBody, 'Additional Ingest Fields'),
    })
    return { video, ingest }
  },
})

const ingestImagesAction = simpleAction({ name: 'ingest_images', displayName: 'Ingest Images', description: 'Submit poster and/or thumbnail image URLs through Dynamic Ingest.', api: 'ingest', method: 'POST', props: { accountId: accountOverrideProp, videoId: videoIdProp, posterUrl: Property.LongText({ displayName: 'Poster URL', required: false }), thumbnailUrl: Property.LongText({ displayName: 'Thumbnail URL', required: false }), callbacks: Property.ShortText({ displayName: 'Callback URLs CSV or JSON Array', required: false }), body: bodyProp }, path: props => `/videos/${encodeSegment(props.videoId, 'Video ID')}/ingest-requests`, body: props => mergeBody(clean({ poster: props.posterUrl ? { url: props.posterUrl } : undefined, thumbnail: props.thumbnailUrl ? { url: props.thumbnailUrl } : undefined, callbacks: stringList(props.callbacks, 'Callback URLs') }), props.body) })
const ingestTextTracksAction = simpleAction({ name: 'ingest_text_tracks', displayName: 'Ingest Text Tracks', description: 'Submit one or more remote text tracks through Dynamic Ingest.', api: 'ingest', method: 'POST', props: { accountId: accountOverrideProp, videoId: videoIdProp, textTracks: Property.Json({ displayName: 'Text Tracks JSON Array', required: true }), callbacks: Property.ShortText({ displayName: 'Callback URLs CSV or JSON Array', required: false }), body: bodyProp }, path: props => `/videos/${encodeSegment(props.videoId, 'Video ID')}/ingest-requests`, body: props => mergeBody(clean({ text_tracks: jsonArray(props.textTracks, 'Text Tracks JSON Array'), callbacks: stringList(props.callbacks, 'Callback URLs') }), props.body) })
const retranscodeVideoAction = simpleAction({ name: 'retranscode_video', displayName: 'Retranscode Video', description: 'Submit a Dynamic Ingest retranscode request for an existing source.', api: 'ingest', method: 'POST', props: { accountId: accountOverrideProp, videoId: videoIdProp, profile: Property.ShortText({ displayName: 'Ingest Profile', required: false }), callbacks: Property.ShortText({ displayName: 'Callback URLs CSV or JSON Array', required: false }), body: bodyProp }, path: props => `/videos/${encodeSegment(props.videoId, 'Video ID')}/ingest-requests`, body: props => mergeBody(clean({ profile: props.profile, callbacks: stringList(props.callbacks, 'Callback URLs') }), props.body) })
const getIngestStatusAction = simpleAction({ name: 'get_ingest_status', displayName: 'Get Ingest Status', description: 'Get status for a Dynamic Ingest request.', api: 'ingest', props: { accountId: accountOverrideProp, videoId: videoIdProp, requestId: Property.ShortText({ displayName: 'Ingest Request ID', required: true }) }, path: props => `/videos/${encodeSegment(props.videoId, 'Video ID')}/ingest-requests/${encodeSegment(props.requestId, 'Ingest Request ID')}` })

function analyticsQuery(props: JsonObject, extra: JsonObject = {}): JsonObject {
  return clean({
    dimensions: props.dimensions,
    fields: props.fields,
    from: props.from,
    to: props.to,
    limit: props.limit ?? 100,
    offset: props.offset ?? 0,
    sort: props.sort,
    where: props.where,
    ...extra,
    ...jsonObject(props.query, 'Query Parameters JSON'),
  })
}

const analyticsProps: InputPropertyMap = {
  accountId: accountOverrideProp,
  dimensions: Property.ShortText({ displayName: 'Dimensions CSV', required: true }),
  fields: Property.ShortText({ displayName: 'Fields CSV', required: false }),
  from: Property.ShortText({ displayName: 'From', description: 'Analytics API date/time value, such as 2026-07-01 or -30d.', required: false }),
  to: Property.ShortText({ displayName: 'To', required: false }),
  where: Property.ShortText({ displayName: 'Where Filter', required: false }),
  limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
  offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  sort: sortProp,
  query: queryProp,
}

const getAnalyticsReportAction = simpleAction({ name: 'get_analytics_report', displayName: 'Get Analytics Report', description: 'Query the Brightcove Analytics API data endpoint with custom dimensions and fields.', api: 'analytics', props: analyticsProps, path: () => '/data', query: analyticsQuery })
const getVideoAnalyticsAction = simpleAction({ name: 'get_video_analytics', displayName: 'Get Video Analytics', description: 'Get Analytics API data grouped by video.', api: 'analytics', props: { ...analyticsProps, dimensions: Property.ShortText({ displayName: 'Dimensions CSV', required: false, defaultValue: 'video' }) }, path: () => '/data', query: props => analyticsQuery({ ...props, dimensions: props.dimensions || 'video' }) })
const getPlayerAnalyticsAction = simpleAction({ name: 'get_player_analytics', displayName: 'Get Player Analytics', description: 'Get Analytics API data grouped by player.', api: 'analytics', props: { ...analyticsProps, dimensions: Property.ShortText({ displayName: 'Dimensions CSV', required: false, defaultValue: 'player' }) }, path: () => '/data', query: props => analyticsQuery({ ...props, dimensions: props.dimensions || 'player' }) })
const getReferrerAnalyticsAction = simpleAction({ name: 'get_referrer_analytics', displayName: 'Get Referrer Analytics', description: 'Get Analytics API data grouped by referrer domain.', api: 'analytics', props: { ...analyticsProps, dimensions: Property.ShortText({ displayName: 'Dimensions CSV', required: false, defaultValue: 'referrer_domain' }) }, path: () => '/data', query: props => analyticsQuery({ ...props, dimensions: props.dimensions || 'referrer_domain' }) })
const getGeographyAnalyticsAction = simpleAction({ name: 'get_geography_analytics', displayName: 'Get Geography Analytics', description: 'Get Analytics API data grouped by geography.', api: 'analytics', props: { ...analyticsProps, dimensions: Property.ShortText({ displayName: 'Dimensions CSV', required: false, defaultValue: 'country' }) }, path: () => '/data', query: props => analyticsQuery({ ...props, dimensions: props.dimensions || 'country' }) })
const getLiveStreamAnalyticsAction = simpleAction({ name: 'get_live_stream_analytics', displayName: 'Get Live Stream Analytics', description: 'Get Analytics API data grouped by live stream.', api: 'analytics', props: { ...analyticsProps, dimensions: Property.ShortText({ displayName: 'Dimensions CSV', required: false, defaultValue: 'live_stream' }) }, path: () => '/data', query: props => analyticsQuery({ ...props, dimensions: props.dimensions || 'live_stream' }) })

const listPlayersAction = simpleAction({ name: 'list_players', displayName: 'List Players', description: 'List Brightcove Player Management players.', api: 'player', props: { accountId: accountOverrideProp }, path: () => '/players' })
const getPlayerAction = simpleAction({ name: 'get_player', displayName: 'Get Player', description: 'Get Brightcove player metadata.', api: 'player', props: { accountId: accountOverrideProp, playerId: playerIdProp }, path: props => `/players/${encodeSegment(props.playerId, 'Player ID')}` })
const createPlayerAction = simpleAction({ name: 'create_player', displayName: 'Create Player', description: 'Create a Brightcove player.', api: 'player', method: 'POST', props: { accountId: accountOverrideProp, name: Property.ShortText({ displayName: 'Name', required: true }), description: Property.LongText({ displayName: 'Description', required: false }), body: bodyProp }, path: () => '/players', body: props => mergeBody(clean({ name: props.name, description: props.description }), props.body) })
const updatePlayerAction = simpleAction({ name: 'update_player', displayName: 'Update Player', description: 'Update player metadata/configuration fields.', api: 'player', method: 'PATCH', props: { accountId: accountOverrideProp, playerId: playerIdProp, body: Property.Json({ displayName: 'Player Fields JSON', required: true }) }, path: props => `/players/${encodeSegment(props.playerId, 'Player ID')}`, body: props => jsonObject(props.body, 'Player Fields JSON') })
const deletePlayerAction = simpleAction({ name: 'delete_player', displayName: 'Delete Player', description: 'Delete a Brightcove player.', api: 'player', method: 'DELETE', props: { accountId: accountOverrideProp, playerId: playerIdProp }, path: props => `/players/${encodeSegment(props.playerId, 'Player ID')}` })
const getPlayerConfigurationAction = simpleAction({ name: 'get_player_configuration', displayName: 'Get Player Configuration', description: 'Get player configuration JSON.', api: 'player', props: { accountId: accountOverrideProp, playerId: playerIdProp }, path: props => `/players/${encodeSegment(props.playerId, 'Player ID')}/configuration` })
const updatePlayerConfigurationAction = simpleAction({ name: 'update_player_configuration', displayName: 'Update Player Configuration', description: 'Update player configuration JSON.', api: 'player', method: 'PATCH', props: { accountId: accountOverrideProp, playerId: playerIdProp, body: Property.Json({ displayName: 'Configuration JSON', required: true }) }, path: props => `/players/${encodeSegment(props.playerId, 'Player ID')}/configuration`, body: props => jsonObject(props.body, 'Configuration JSON') })
const publishPlayerAction = simpleAction({ name: 'publish_player', displayName: 'Publish Player', description: 'Publish a Brightcove player.', api: 'player', method: 'POST', props: { accountId: accountOverrideProp, playerId: playerIdProp }, path: props => `/players/${encodeSegment(props.playerId, 'Player ID')}/publish` })
const listPlayerEmbedsAction = simpleAction({ name: 'list_player_embeds', displayName: 'List Player Embeds', description: 'List player embed configurations.', api: 'player', props: { accountId: accountOverrideProp, playerId: playerIdProp }, path: props => `/players/${encodeSegment(props.playerId, 'Player ID')}/embeds` })

const listSubscriptionsAction = simpleAction({ name: 'list_notification_subscriptions', displayName: 'List Notification Subscriptions', description: 'List CMS API video-change notification subscriptions.', api: 'cms', props: { accountId: accountOverrideProp }, path: () => '/subscriptions' })
const createSubscriptionAction = simpleAction({ name: 'create_notification_subscription', displayName: 'Create Notification Subscription', description: 'Create a CMS notification subscription for video-change or master-video-change events.', api: 'cms', method: 'POST', props: { accountId: accountOverrideProp, endpoint: Property.LongText({ displayName: 'Endpoint URL', required: true }), events: Property.ShortText({ displayName: 'Events CSV or JSON Array', required: true, defaultValue: 'video-change' }), body: bodyProp }, path: () => '/subscriptions', body: props => mergeBody({ endpoint: props.endpoint, events: stringList(props.events, 'Events') }, props.body) })
const getSubscriptionAction = simpleAction({ name: 'get_notification_subscription', displayName: 'Get Notification Subscription', description: 'Get a CMS notification subscription.', api: 'cms', props: { accountId: accountOverrideProp, subscriptionId: subscriptionIdProp }, path: props => `/subscriptions/${encodeSegment(props.subscriptionId, 'Subscription ID')}` })
const deleteSubscriptionAction = simpleAction({ name: 'delete_notification_subscription', displayName: 'Delete Notification Subscription', description: 'Delete a CMS notification subscription.', api: 'cms', method: 'DELETE', props: { accountId: accountOverrideProp, subscriptionId: subscriptionIdProp }, path: props => `/subscriptions/${encodeSegment(props.subscriptionId, 'Subscription ID')}` })

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Call a documented Brightcove CMS, Dynamic Ingest, Analytics, or Player Management path from supported path families.',
  requireAuth: true,
  props: {
    accountId: accountOverrideProp,
    api: Property.StaticDropdown({ displayName: 'API', required: true, defaultValue: 'cms', options: { options: [{ label: 'CMS', value: 'cms' }, { label: 'Dynamic Ingest', value: 'ingest' }, { label: 'Analytics', value: 'analytics' }, { label: 'Player Management', value: 'player' }] } }),
    method: Property.StaticDropdown({ displayName: 'Method', required: true, defaultValue: 'GET', options: { options: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'].map(value => ({ label: value, value })) } }),
    path: Property.ShortText({ displayName: 'Path', description: 'Relative path within the selected API, for example /videos or /players/{id}/configuration.', required: true }),
    query: queryProp,
    body: Property.Json({ displayName: 'JSON Body', required: false }),
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Mutation', description: 'Required for POST, PATCH, PUT, and DELETE custom Brightcove API calls.', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const api = String(props.api || 'cms') as typeof ALLOWED_CUSTOM_APIS[number]
    if (!ALLOWED_CUSTOM_APIS.includes(api)) throw new Error('Unsupported Brightcove API selection.')
    const method = String(props.method || 'GET').toUpperCase() as BrightcoveMethod
    if (MUTATION_METHODS.has(method) && props.confirmMutation !== true) {
      throw new Error('Confirm Mutation must be checked for non-GET Brightcove custom API calls.')
    }
    const path = normalizePath(String(props.path || ''))
    const allowed = CUSTOM_PREFIXES[api]
    if (!allowed.some(prefix => path === prefix || path.startsWith(`${prefix}/`) || path.startsWith(`${prefix}?`))) {
      throw new Error(`Brightcove custom ${api} path must start with one of: ${allowed.join(', ')}.`)
    }
    return brightcoveRequest(context.auth, api, path, method, {
      accountId: props.accountId,
      query: jsonObject(props.query, 'Query Parameters JSON'),
      body: parseJson(props.body, 'JSON Body'),
    })
  },
})

function arrayItems(payload: unknown): JsonObject[] {
  if (Array.isArray(payload)) return payload.filter(isObject)
  if (!isObject(payload)) return []
  const value = payload.items ?? payload.results ?? payload.videos ?? payload.data
  if (Array.isArray(value)) return value.filter(isObject)
  return []
}

function itemKey(item: JsonObject): string {
  return String(item.id ?? item.video ?? item.video_id ?? item.playlist_id ?? item.name ?? JSON.stringify(item)).trim()
}

function itemFingerprint(item: JsonObject): JsonObject {
  return clean({
    id: item.id ?? item.video ?? item.video_id,
    updatedAt: item.updated_at ?? item.updatedAt,
    createdAt: item.created_at ?? item.createdAt,
    state: item.state,
    version: item.version,
    name: item.name,
  })
}

function pollingTrigger(config: {
  name: string
  displayName: string
  description: string
  api: typeof ALLOWED_CUSTOM_APIS[number]
  path: string
  props?: InputPropertyMap
  query: (props: JsonObject) => JsonObject
  predicate: (previous: JsonObject | undefined, current: JsonObject) => boolean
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
    async onEnable() {},
    async onDisable(context) {
      await (context.store as PollingStore).delete(`brightcove:${config.name}`)
    },
    async test(context) {
      return arrayItems(await brightcoveRequest(context.auth, config.api, config.path, 'GET', { accountId: (context.propsValue as JsonObject).accountId, query: config.query(context.propsValue as JsonObject) }))
    },
    async run(context) {
      const props = context.propsValue as JsonObject
      const store = context.store as PollingStore
      const key = `brightcove:${config.name}:${JSON.stringify(clean(props))}`
      const previous = await store.get(key) as Record<string, JsonObject> | undefined
      const items = arrayItems(await brightcoveRequest(context.auth, config.api, config.path, 'GET', { accountId: props.accountId, query: config.query(props) }))
      const next = Object.fromEntries(items.map(item => [itemKey(item), itemFingerprint(item)]))
      await store.put(key, next)
      if (!previous) return []
      return items.filter(item => config.predicate(previous[itemKey(item)], item))
    },
  })
}

const videoPollProps: InputPropertyMap = {
  accountId: accountOverrideProp,
  limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
  query: Property.ShortText({ displayName: 'Search Query', required: false }),
}
const videoPollQuery = (props: JsonObject) => clean({ limit: props.limit ?? 25, q: props.query, sort: '-updated_at' })
const newOrUpdatedVideoTrigger = pollingTrigger({
  name: 'video_created_or_updated',
  displayName: 'Video Created Or Updated',
  description: 'Poll CMS videos and emit new or changed records after the initial baseline.',
  api: 'cms',
  path: '/videos',
  props: videoPollProps,
  query: videoPollQuery,
  predicate: (previous, current) => !previous || JSON.stringify(previous) !== JSON.stringify(itemFingerprint(current)),
  sampleData: { id: 'video-id', name: 'Launch video', updated_at: '2026-07-01T00:00:00Z' },
})
const videoActivatedTrigger = pollingTrigger({
  name: 'video_activated',
  displayName: 'Video Activated',
  description: 'Poll CMS videos and emit records that newly become ACTIVE.',
  api: 'cms',
  path: '/videos',
  props: videoPollProps,
  query: videoPollQuery,
  predicate: (previous, current) => previous?.state !== current.state && current.state === 'ACTIVE',
  sampleData: { id: 'video-id', state: 'ACTIVE' },
})
const playlistChangedTrigger = pollingTrigger({
  name: 'playlist_changed',
  displayName: 'Playlist Changed',
  description: 'Poll CMS playlists and emit new or changed playlist records.',
  api: 'cms',
  path: '/playlists',
  props: { accountId: accountOverrideProp, limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }) },
  query: props => clean({ limit: props.limit ?? 25, sort: '-updated_at' }),
  predicate: (previous, current) => !previous || JSON.stringify(previous) !== JSON.stringify(itemFingerprint(current)),
  sampleData: { id: 'playlist-id', name: 'Featured' },
})
const playerChangedTrigger = pollingTrigger({
  name: 'player_changed',
  displayName: 'Player Changed',
  description: 'Poll Player Management players and emit new or changed player records.',
  api: 'player',
  path: '/players',
  props: { accountId: accountOverrideProp },
  query: () => ({}),
  predicate: (previous, current) => !previous || JSON.stringify(previous) !== JSON.stringify(itemFingerprint(current)),
  sampleData: { id: 'default', name: 'Default Player' },
})

function webhookBody(context: { payload?: unknown }): JsonObject {
  const payload = isObject(context.payload) ? context.payload : {}
  const body = payload.body
  return isObject(body) ? body : payload
}

function notificationTrigger(name: string, displayName: string, description: string, defaultEvents?: string[]) {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.WEBHOOK,
    requireAuth: false,
    props: {
      events: Property.ShortText({ displayName: 'Events CSV or JSON Array', description: 'Optional event filter such as video-change or master-video-change.', required: false }),
      actions: Property.ShortText({ displayName: 'Actions CSV or JSON Array', description: 'Optional action filter such as CREATE, UPDATE, or DELETE.', required: false }),
    },
    sampleData: { account_id: 'account-id', video: 'video-id', event: defaultEvents?.[0] ?? 'video-change', action: 'UPDATE', timestamp: 1719930805071 },
    async onEnable(context) {
      await context.store.put(`brightcove:${name}:webhookUrl`, context.webhookUrl)
    },
    async onDisable(context) {
      await context.store.delete(`brightcove:${name}:webhookUrl`)
    },
    async run(context) {
      const props = context.propsValue as JsonObject
      const body = webhookBody(context)
      const event = String(body.event ?? '')
      const action = String(body.action ?? '')
      const eventFilters = stringList(props.events, 'Events')
      const actionFilters = stringList(props.actions, 'Actions')
      const allowedEvents = eventFilters.length ? eventFilters : defaultEvents
      if (allowedEvents?.length && !allowedEvents.includes(event)) return []
      if (actionFilters.length && !actionFilters.includes(action)) return []
      return [body]
    },
  })
}

const notificationReceivedTrigger = notificationTrigger('notification_received', 'Notification Received', 'Receive any CMS API notification payload from a configured Brightcove subscription.', NOTIFICATION_EVENTS)
const videoChangeNotificationTrigger = notificationTrigger('video_change_notification', 'Video Change Notification', 'Receive Brightcove video-change CMS notifications.', ['video-change'])
const masterVideoChangeNotificationTrigger = notificationTrigger('master_video_change_notification', 'Master Video Change Notification', 'Receive Brightcove master-video-change CMS notifications.', ['master-video-change'])

export const brightcove = createPiece({
  displayName: 'Brightcove',
  description: 'Manage Brightcove Video Cloud videos, Dynamic Ingest jobs, playlists, folders, analytics, players, and CMS notifications.',
  logoUrl: 'https://weavz.io/integrations/brightcove.svg',
  authors: ['weavz'],
  categories: [PieceCategory.CONTENT_AND_FILES, PieceCategory.MARKETING],
  auth: brightcoveAuth,
  actions: [
    listVideosAction,
    searchVideosAction,
    getVideoAction,
    getVideoByReferenceIdAction,
    createVideoAction,
    updateVideoAction,
    activateVideoAction,
    deactivateVideoAction,
    deleteVideoAction,
    getVideoSourcesAction,
    getVideoImagesAction,
    getVideoTextTracksAction,
    getDigitalMasterAction,
    deleteDigitalMasterAction,
    addTextTrackAction,
    updateTextTrackAction,
    deleteTextTrackAction,
    listPlaylistsAction,
    getPlaylistAction,
    getPlaylistByReferenceIdAction,
    createPlaylistAction,
    updatePlaylistAction,
    deletePlaylistAction,
    getPlaylistVideosAction,
    setPlaylistVideoIdsAction,
    listFoldersAction,
    getFolderAction,
    createFolderAction,
    updateFolderAction,
    deleteFolderAction,
    listFolderVideosAction,
    addVideoToFolderAction,
    removeVideoFromFolderAction,
    countVideosAction,
    countPlaylistsAction,
    listVideoFieldsAction,
    submitIngestRequestAction,
    createVideoAndSubmitIngestAction,
    ingestImagesAction,
    ingestTextTracksAction,
    retranscodeVideoAction,
    getIngestStatusAction,
    getAnalyticsReportAction,
    getVideoAnalyticsAction,
    getPlayerAnalyticsAction,
    getReferrerAnalyticsAction,
    getGeographyAnalyticsAction,
    getLiveStreamAnalyticsAction,
    listPlayersAction,
    getPlayerAction,
    createPlayerAction,
    updatePlayerAction,
    deletePlayerAction,
    getPlayerConfigurationAction,
    updatePlayerConfigurationAction,
    publishPlayerAction,
    listPlayerEmbedsAction,
    listSubscriptionsAction,
    createSubscriptionAction,
    getSubscriptionAction,
    deleteSubscriptionAction,
    customApiCallAction,
  ],
  triggers: [
    notificationReceivedTrigger,
    videoChangeNotificationTrigger,
    masterVideoChangeNotificationTrigger,
    newOrUpdatedVideoTrigger,
    videoActivatedTrigger,
    playlistChangedTrigger,
    playerChangedTrigger,
  ],
})
