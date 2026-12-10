import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { resolveFileInput } from '../file-inputs'

type JsonObject = Record<string, unknown>
type PollingStore = {
  get(key: string): Promise<unknown>
  put(key: string, value: unknown): Promise<unknown>
  delete(key: string): Promise<unknown>
}
type BunnyAuthShape = {
  secret_text?: string
  accessKey?: string
  streamApiKey?: string
  accountApiKey?: string
  readOnlyApiKey?: string
  props?: {
    secret_text?: string
    accessKey?: string
    streamApiKey?: string
    accountApiKey?: string
    readOnlyApiKey?: string
  }
}

const STREAM_BASE_URL = 'https://video.bunnycdn.com'
const CORE_BASE_URL = 'https://api.bunny.net'
const VIDEO_STATUS_FINISHED = 4
const VIDEO_STATUS_ERROR = 5
const VIDEO_STATUS_UPLOAD_FAILED = 6

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function clean(values: JsonObject): JsonObject {
  const body: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value) && value.length === 0) continue
    if (value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value as JsonObject).length === 0) continue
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
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(`${label} must be a JSON object.`)
  return parsed as JsonObject
}

function jsonArray(value: unknown, label: string): unknown[] | undefined {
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
      const parsed = jsonArray(text, label)
      return (parsed ?? []).map(item => String(item).trim()).filter(Boolean)
    }
    return text.split(',').map(item => item.trim()).filter(Boolean)
  }
  throw new Error(`${label} must be a JSON array or comma-separated string.`)
}

function query(values: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(clean(values))) {
    if (Array.isArray(value)) params.set(key, value.map(item => String(item)).join(','))
    else params.set(key, String(value))
  }
  const text = params.toString()
  return text ? `?${text}` : ''
}

function accessKey(auth: unknown): string {
  if (typeof auth === 'string') return auth
  const value = auth as BunnyAuthShape | undefined
  const token = value?.props?.streamApiKey ?? value?.props?.accessKey ?? value?.props?.secret_text ?? value?.streamApiKey ?? value?.accessKey ?? value?.secret_text
  if (!token) throw new Error('Bunny Stream access key is missing.')
  return token
}

function accountAccessKey(auth: unknown): string {
  const value = auth as BunnyAuthShape | undefined
  const token = value?.props?.accountApiKey ?? value?.accountApiKey
  if (token) return token
  throw new Error('Bunny account API key is required for this action. Add it to the Bunny Stream connection.')
}

function encodeSegment(value: unknown, label: string): string {
  const text = String(value ?? '').trim()
  if (!text) throw new Error(`${label} is required.`)
  return encodeURIComponent(text)
}

function bunnyPath(libraryId: number, path: string, queryParams?: JsonObject): string {
  return `/library/${encodeSegment(libraryId, 'Library ID')}${path}${query(queryParams ?? {})}`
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

async function bunnyStreamRequest(auth: unknown, path: string, method = 'GET', body?: JsonObject): Promise<unknown> {
  const hasBody = body !== undefined && method !== 'GET'
  const response = await fetch(`${STREAM_BASE_URL}${path}`, {
    method,
    redirect: 'manual',
    headers: {
      AccessKey: accessKey(auth),
      Accept: 'application/json',
      ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(hasBody ? { body: JSON.stringify(clean(body ?? {})) } : {}),
  })
  if (!response.ok) { await response.body?.cancel().catch(() => {}); throw new Error(`Bunny Stream API error (${response.status}).`) }
  const payload = await readResponse(response)
  return payload
}

async function bunnyCoreRequest(auth: unknown, path: string, method = 'GET', body?: JsonObject): Promise<unknown> {
  const hasBody = body !== undefined && method !== 'GET'
  const response = await fetch(`${CORE_BASE_URL}${path}`, {
    method,
    redirect: 'manual',
    headers: {
      AccessKey: accountAccessKey(auth),
      Accept: 'application/json',
      ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(hasBody ? { body: JSON.stringify(clean(body ?? {})) } : {}),
  })
  if (!response.ok) { await response.body?.cancel().catch(() => {}); throw new Error(`Bunny Core API error (${response.status}).`) }
  const payload = await readResponse(response)
  return payload
}

async function bunnyBinaryRequest(auth: unknown, path: string, bytes: Uint8Array, mimeType = 'application/octet-stream'): Promise<unknown> {
  const response = await fetch(`${STREAM_BASE_URL}${path}`, {
    method: 'PUT',
    redirect: 'manual',
    headers: {
      AccessKey: accessKey(auth),
      Accept: 'application/json',
      'Content-Type': mimeType || 'application/octet-stream',
    },
    body: bytes,
  })
  if (!response.ok) { await response.body?.cancel().catch(() => {}); throw new Error(`Bunny Stream API error (${response.status}).`) }
  const payload = await readResponse(response)
  return payload
}

async function bunnyThumbnailRequest(auth: unknown, path: string, bytes?: Uint8Array, mimeType = 'application/octet-stream'): Promise<unknown> {
  const response = await fetch(`${STREAM_BASE_URL}${path}`, {
    method: 'POST',
    redirect: 'manual',
    headers: {
      AccessKey: accessKey(auth),
      Accept: 'application/json',
      ...(bytes ? { 'Content-Type': mimeType || 'application/octet-stream' } : {}),
    },
    ...(bytes ? { body: bytes } : {}),
  })
  if (!response.ok) { await response.body?.cancel().catch(() => {}); throw new Error(`Bunny Stream API error (${response.status}).`) }
  const payload = await readResponse(response)
  return payload
}

const libraryId = Property.Number({ displayName: 'Library ID', description: 'Bunny Stream video library ID.', required: true })
const videoId = Property.ShortText({ displayName: 'Video ID', required: true })
const collectionId = Property.ShortText({ displayName: 'Collection ID', required: true })

function createGetAction(name: string, displayName: string, description: string, props: any, path: (props: JsonObject) => string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props,
    async run(context) {
      return bunnyStreamRequest(context.auth, path(context.propsValue as unknown as JsonObject))
    },
  })
}

const listVideosAction = createAction({
  name: 'list_videos',
  displayName: 'List Videos',
  description: 'List videos in a Bunny Stream library with pagination and filters.',
  requireAuth: true,
  props: {
    libraryId,
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    itemsPerPage: Property.Number({ displayName: 'Items Per Page', required: false, defaultValue: 100 }),
    search: Property.ShortText({ displayName: 'Search', required: false }),
    collection: Property.ShortText({ displayName: 'Collection ID', required: false }),
    orderBy: Property.ShortText({ displayName: 'Order By', description: 'Official orderBy value, for example date or title.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { libraryId: number; page?: number; itemsPerPage?: number; search?: string; collection?: string; orderBy?: string }
    return bunnyStreamRequest(context.auth, bunnyPath(props.libraryId, '/videos', {
      page: props.page ?? 1,
      itemsPerPage: props.itemsPerPage ?? 100,
      search: props.search,
      collection: props.collection,
      orderBy: props.orderBy,
    }))
  },
})

const getVideoAction = createGetAction(
  'get_video',
  'Get Video',
  'Get Bunny Stream video metadata by ID.',
  { libraryId, videoId },
  props => bunnyPath(Number(props.libraryId), `/videos/${encodeSegment(props.videoId, 'Video ID')}`),
)

const createVideoAction = createAction({
  name: 'create_video',
  displayName: 'Create Video',
  description: 'Create a Bunny Stream video object before uploading content.',
  requireAuth: true,
  props: {
    libraryId,
    title: Property.ShortText({ displayName: 'Title', required: true }),
    collectionId: Property.ShortText({ displayName: 'Collection ID', required: false }),
    thumbnailTime: Property.Number({ displayName: 'Thumbnail Time', description: 'Video time in milliseconds to extract the main thumbnail.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { libraryId: number; title: string; collectionId?: string; thumbnailTime?: number }
    return bunnyStreamRequest(context.auth, bunnyPath(props.libraryId, '/videos'), 'POST', {
      title: props.title,
      collectionId: props.collectionId,
      thumbnailTime: props.thumbnailTime,
    })
  },
})

const updateVideoAction = createAction({
  name: 'update_video',
  displayName: 'Update Video',
  description: 'Update Bunny Stream video title, collection, chapters, moments, or meta tags.',
  requireAuth: true,
  props: {
    libraryId,
    videoId,
    title: Property.ShortText({ displayName: 'Title', required: false }),
    collectionId: Property.ShortText({ displayName: 'Collection ID', required: false }),
    chapters: Property.Json({ displayName: 'Chapters', description: 'Optional official chapters array.', required: false }),
    moments: Property.Json({ displayName: 'Moments', description: 'Optional official moments array.', required: false }),
    metaTags: Property.Json({ displayName: 'Meta Tags', description: 'Optional official metaTags array.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { libraryId: number; videoId: string; title?: string; collectionId?: string; chapters?: unknown; moments?: unknown; metaTags?: unknown }
    return bunnyStreamRequest(context.auth, bunnyPath(props.libraryId, `/videos/${encodeSegment(props.videoId, 'Video ID')}`), 'POST', {
      title: props.title,
      collectionId: props.collectionId,
      chapters: jsonArray(props.chapters, 'Chapters'),
      moments: jsonArray(props.moments, 'Moments'),
      metaTags: jsonArray(props.metaTags, 'Meta Tags'),
    })
  },
})

const uploadVideoFileAction = createAction({
  name: 'upload_video_file',
  displayName: 'Upload Video File',
  description: 'Upload binary video content into an existing Bunny Stream video object.',
  requireAuth: true,
  props: {
    libraryId,
    videoId,
    file: Property.File({ displayName: 'Video File', description: 'Video file URL, data URL, base64 payload, Blob, or inline file object.', required: true }),
    jitEnabled: Property.Checkbox({ displayName: 'JIT Encoding Enabled', required: false }),
    enabledResolutions: Property.ShortText({ displayName: 'Enabled Resolutions', description: 'Comma-separated resolutions such as 720p,1080p.', required: false }),
    enabledOutputCodecs: Property.ShortText({ displayName: 'Enabled Output Codecs', description: 'Comma-separated codecs such as x264,vp9.', required: false }),
    transcribeEnabled: Property.Checkbox({ displayName: 'Transcribe Enabled', required: false }),
    transcribeLanguages: Property.ShortText({ displayName: 'Transcribe Languages', description: 'Comma-separated ISO 639-1 language codes.', required: false }),
    sourceLanguage: Property.ShortText({ displayName: 'Source Language', description: 'ISO 639-1 source language code.', required: false }),
    generateTitle: Property.Checkbox({ displayName: 'Generate Title', required: false }),
    generateDescription: Property.Checkbox({ displayName: 'Generate Description', required: false }),
    generateChapters: Property.Checkbox({ displayName: 'Generate Chapters', required: false }),
    generateMoments: Property.Checkbox({ displayName: 'Generate Moments', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown> & { libraryId: number; videoId: string; file: unknown }
    const file = await resolveFileInput(props.file, { defaultFilename: 'video.mp4', defaultMimeType: 'application/octet-stream' })
    return bunnyBinaryRequest(context.auth, bunnyPath(props.libraryId, `/videos/${encodeSegment(props.videoId, 'Video ID')}`, {
      jitEnabled: props.jitEnabled,
      enabledResolutions: props.enabledResolutions,
      enabledOutputCodecs: props.enabledOutputCodecs,
      transcribeEnabled: props.transcribeEnabled,
      transcribeLanguages: props.transcribeLanguages,
      sourceLanguage: props.sourceLanguage,
      generateTitle: props.generateTitle,
      generateDescription: props.generateDescription,
      generateChapters: props.generateChapters,
      generateMoments: props.generateMoments,
    }), file.bytes, file.mimeType)
  },
})

const createAndUploadVideoFileAction = createAction({
  name: 'create_and_upload_video_file',
  displayName: 'Create And Upload Video File',
  description: 'Create a Bunny Stream video object and upload a video file to it in one action.',
  requireAuth: true,
  props: {
    libraryId,
    title: Property.ShortText({ displayName: 'Title', required: true }),
    collectionId: Property.ShortText({ displayName: 'Collection ID', required: false }),
    thumbnailTime: Property.Number({ displayName: 'Thumbnail Time', description: 'Video time in milliseconds to extract the main thumbnail.', required: false }),
    file: Property.File({ displayName: 'Video File', required: true }),
    enabledResolutions: Property.ShortText({ displayName: 'Enabled Resolutions', required: false }),
    enabledOutputCodecs: Property.ShortText({ displayName: 'Enabled Output Codecs', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { libraryId: number; title: string; collectionId?: string; thumbnailTime?: number; file: unknown; enabledResolutions?: string; enabledOutputCodecs?: string }
    const created = await bunnyStreamRequest(context.auth, bunnyPath(props.libraryId, '/videos'), 'POST', {
      title: props.title,
      collectionId: props.collectionId,
      thumbnailTime: props.thumbnailTime,
    }) as JsonObject
    const id = String(created.guid ?? created.videoId ?? '')
    if (!id) return { created, uploadSkipped: true, message: 'Video was created but no video ID was returned to upload into.' }
    const file = await resolveFileInput(props.file, { defaultFilename: 'video.mp4', defaultMimeType: 'application/octet-stream' })
    const upload = await bunnyBinaryRequest(context.auth, bunnyPath(props.libraryId, `/videos/${encodeSegment(id, 'Video ID')}`, {
      enabledResolutions: props.enabledResolutions,
      enabledOutputCodecs: props.enabledOutputCodecs,
    }), file.bytes, file.mimeType)
    return { created, upload }
  },
})

const uploadVideoFromUrlAction = createAction({
  name: 'upload_video_from_url',
  displayName: 'Fetch Video From URL',
  description: 'Ask Bunny Stream to fetch a source video URL into the library.',
  requireAuth: true,
  props: {
    libraryId,
    sourceUrl: Property.LongText({ displayName: 'Source URL', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    collectionId: Property.ShortText({ displayName: 'Collection ID', required: false }),
    thumbnailTime: Property.Number({ displayName: 'Thumbnail Time', description: 'Video time in milliseconds to extract the main thumbnail.', required: false }),
    headers: Property.Json({ displayName: 'Fetch Headers', description: 'Optional headers object Bunny should send to the source URL.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { libraryId: number; sourceUrl: string; title?: string; collectionId?: string; thumbnailTime?: number; headers?: unknown }
    return bunnyStreamRequest(context.auth, bunnyPath(props.libraryId, '/videos/fetch', {
      collectionId: props.collectionId,
      thumbnailTime: props.thumbnailTime,
    }), 'POST', {
      url: props.sourceUrl,
      title: props.title,
      headers: jsonObject(props.headers, 'Fetch Headers'),
    })
  },
})

const deleteVideoAction = createAction({
  name: 'delete_video',
  displayName: 'Delete Video',
  description: 'Delete a Bunny Stream video by exact ID. Requires matching confirmation.',
  requireAuth: true,
  props: {
    libraryId,
    videoId,
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the video ID.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { libraryId: number; videoId: string; confirmation: string }
    if (props.confirmation !== `DELETE ${props.videoId}`) throw new Error('Confirmation must match DELETE <videoId>.')
    return bunnyStreamRequest(context.auth, bunnyPath(props.libraryId, `/videos/${encodeSegment(props.videoId, 'Video ID')}`), 'DELETE')
  },
})

const reencodeVideoAction = createAction({
  name: 'reencode_video',
  displayName: 'Reencode Video',
  description: 'Start a Bunny Stream re-encode job for a video.',
  requireAuth: true,
  props: { libraryId, videoId },
  async run(context) {
    const props = context.propsValue as { libraryId: number; videoId: string }
    return bunnyStreamRequest(context.auth, bunnyPath(props.libraryId, `/videos/${encodeSegment(props.videoId, 'Video ID')}/reencode`), 'POST')
  },
})

const addOutputCodecAction = createAction({
  name: 'add_output_codec_to_video',
  displayName: 'Add Output Codec To Video',
  description: 'Add an output codec to a Bunny Stream video and trigger encoding for that codec.',
  requireAuth: true,
  props: {
    libraryId,
    videoId,
    outputCodecId: Property.StaticDropdown({
      displayName: 'Output Codec',
      required: true,
      options: {
        options: [
          { label: 'x264', value: 0 },
          { label: 'vp9', value: 1 },
          { label: 'hevc', value: 2 },
          { label: 'av1', value: 3 },
        ],
      },
    }),
  },
  async run(context) {
    const props = context.propsValue as { libraryId: number; videoId: string; outputCodecId: number }
    return bunnyStreamRequest(context.auth, bunnyPath(props.libraryId, `/videos/${encodeSegment(props.videoId, 'Video ID')}/outputs/${encodeSegment(props.outputCodecId, 'Output Codec')}`), 'PUT')
  },
})

const repackageVideoAction = createAction({
  name: 'repackage_video',
  displayName: 'Repackage Video',
  description: 'Repackage a Bunny Stream video, optionally retaining previous file versions.',
  requireAuth: true,
  props: {
    libraryId,
    videoId,
    keepOriginalFiles: Property.Checkbox({ displayName: 'Keep Original Files', required: false, defaultValue: true }),
  },
  async run(context) {
    const props = context.propsValue as { libraryId: number; videoId: string; keepOriginalFiles?: boolean }
    return bunnyStreamRequest(context.auth, bunnyPath(props.libraryId, `/videos/${encodeSegment(props.videoId, 'Video ID')}/repackage`, {
      keepOriginalFiles: props.keepOriginalFiles ?? true,
    }), 'POST')
  },
})

const setThumbnailAction = createAction({
  name: 'set_thumbnail',
  displayName: 'Set Thumbnail',
  description: 'Set a Bunny Stream video thumbnail from a URL or uploaded image file.',
  requireAuth: true,
  props: {
    libraryId,
    videoId,
    thumbnailUrl: Property.LongText({ displayName: 'Thumbnail URL', required: false }),
    thumbnailFile: Property.File({ displayName: 'Thumbnail File', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { libraryId: number; videoId: string; thumbnailUrl?: string; thumbnailFile?: unknown }
    if (!props.thumbnailUrl && !hasValue(props.thumbnailFile)) throw new Error('Provide Thumbnail URL or Thumbnail File.')
    if (hasValue(props.thumbnailFile)) {
      const file = await resolveFileInput(props.thumbnailFile, { defaultFilename: 'thumbnail.jpg', defaultMimeType: 'image/jpeg' })
      return bunnyThumbnailRequest(context.auth, bunnyPath(props.libraryId, `/videos/${encodeSegment(props.videoId, 'Video ID')}/thumbnail`, { thumbnailUrl: props.thumbnailUrl }), file.bytes, file.mimeType)
    }
    return bunnyThumbnailRequest(context.auth, bunnyPath(props.libraryId, `/videos/${encodeSegment(props.videoId, 'Video ID')}/thumbnail`, { thumbnailUrl: props.thumbnailUrl }))
  },
})

const getVideoStatisticsAction = createAction({
  name: 'get_video_statistics',
  displayName: 'Get Video Statistics',
  description: 'Get Bunny Stream library-level or video-level statistics.',
  requireAuth: true,
  props: {
    libraryId,
    videoGuid: Property.ShortText({ displayName: 'Video GUID', required: false }),
    dateFrom: Property.ShortText({ displayName: 'Date From', description: 'UTC ISO date-time.', required: false }),
    dateTo: Property.ShortText({ displayName: 'Date To', description: 'UTC ISO date-time.', required: false }),
    hourly: Property.Checkbox({ displayName: 'Hourly', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { libraryId: number; videoGuid?: string; dateFrom?: string; dateTo?: string; hourly?: boolean }
    return bunnyStreamRequest(context.auth, bunnyPath(props.libraryId, '/statistics', {
      videoGuid: props.videoGuid,
      dateFrom: props.dateFrom,
      dateTo: props.dateTo,
      hourly: props.hourly,
    }))
  },
})

const getVideoHeatmapAction = createGetAction(
  'get_video_heatmap',
  'Get Video Heatmap',
  'Get Bunny Stream analytics heatmap data for a video.',
  { libraryId, videoId },
  props => bunnyPath(Number(props.libraryId), `/videos/${encodeSegment(props.videoId, 'Video ID')}/heatmap`),
)

const getVideoPlayDataAction = createAction({
  name: 'get_video_play_data',
  displayName: 'Get Video Play Data',
  description: 'Get Bunny Stream player playback data for a video.',
  requireAuth: true,
  props: {
    libraryId,
    videoId,
    token: Property.ShortText({ displayName: 'Token', required: false }),
    expires: Property.Number({ displayName: 'Expires', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { libraryId: number; videoId: string; token?: string; expires?: number }
    return bunnyStreamRequest(context.auth, bunnyPath(props.libraryId, `/videos/${encodeSegment(props.videoId, 'Video ID')}/play`, {
      token: props.token,
      expires: props.expires,
    }))
  },
})

const getVideoPlayHeatmapDataAction = createAction({
  name: 'get_video_play_heatmap_data',
  displayName: 'Get Video Play Heatmap Data',
  description: 'Get Bunny Stream player heatmap data for a video.',
  requireAuth: true,
  props: {
    libraryId,
    videoId,
    token: Property.ShortText({ displayName: 'Token', required: false }),
    expires: Property.Number({ displayName: 'Expires', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { libraryId: number; videoId: string; token?: string; expires?: number }
    return bunnyStreamRequest(context.auth, bunnyPath(props.libraryId, `/videos/${encodeSegment(props.videoId, 'Video ID')}/play/heatmap`, {
      token: props.token,
      expires: props.expires,
    }))
  },
})

const getVideoResolutionsAction = createGetAction(
  'get_video_resolutions',
  'Get Video Resolutions',
  'Get Bunny Stream resolution and rendition storage information for a video.',
  { libraryId, videoId },
  props => bunnyPath(Number(props.libraryId), `/videos/${encodeSegment(props.videoId, 'Video ID')}/resolutions`),
)

const getVideoStorageSizeAction = createGetAction(
  'get_video_storage_size',
  'Get Video Storage Size',
  'Get Bunny Stream storage size information for a video.',
  { libraryId, videoId },
  props => bunnyPath(Number(props.libraryId), `/videos/${encodeSegment(props.videoId, 'Video ID')}/storage`),
)

const cleanupVideoResolutionsAction = createAction({
  name: 'cleanup_video_resolutions',
  displayName: 'Cleanup Video Resolutions',
  description: 'Clean up Bunny Stream generated resolution files. Use dry run first for destructive cleanups.',
  requireAuth: true,
  props: {
    libraryId,
    videoId,
    resolutionsToDelete: Property.ShortText({ displayName: 'Resolutions To Delete', description: 'Comma-separated resolutions.', required: false }),
    deleteNonConfiguredResolutions: Property.Checkbox({ displayName: 'Delete Non-configured Resolutions', required: false }),
    allResolutions: Property.Checkbox({ displayName: 'All Resolutions', required: false }),
    deleteOriginal: Property.Checkbox({ displayName: 'Delete Original', required: false }),
    outputs: Property.StaticDropdown({
      displayName: 'Outputs',
      required: false,
      options: { options: ['hls', 'mp4', 'all'].map(value => ({ label: value, value })) },
    }),
    deleteMp4Files: Property.Checkbox({ displayName: 'Delete MP4 Files', required: false }),
    dryRun: Property.Checkbox({ displayName: 'Dry Run', required: false, defaultValue: true }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown> & { libraryId: number; videoId: string }
    return bunnyStreamRequest(context.auth, bunnyPath(props.libraryId, `/videos/${encodeSegment(props.videoId, 'Video ID')}/resolutions/cleanup`, {
      resolutionsToDelete: props.resolutionsToDelete,
      deleteNonConfiguredResolutions: props.deleteNonConfiguredResolutions,
      allResolutions: props.allResolutions,
      deleteOriginal: props.deleteOriginal,
      outputs: props.outputs,
      deleteMp4Files: props.deleteMp4Files,
      dryRun: props.dryRun ?? true,
    }), 'POST')
  },
})

const addCaptionAction = createAction({
  name: 'add_caption',
  displayName: 'Add Caption',
  description: 'Add or replace a Bunny Stream caption track from text or a caption file.',
  requireAuth: true,
  props: {
    libraryId,
    videoId,
    srclang: Property.ShortText({ displayName: 'Source Language', description: 'Caption language code such as en or de.', required: true }),
    label: Property.ShortText({ displayName: 'Label', required: false }),
    captionText: Property.LongText({ displayName: 'Caption Text', description: 'SRT or WebVTT caption content.', required: false }),
    captionFile: Property.File({ displayName: 'Caption File', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { libraryId: number; videoId: string; srclang: string; label?: string; captionText?: string; captionFile?: unknown }
    let captionsFile = ''
    if (hasValue(props.captionFile)) {
      const file = await resolveFileInput(props.captionFile, { defaultFilename: `${props.srclang}.vtt`, defaultMimeType: 'text/vtt' })
      captionsFile = file.base64
    } else if (props.captionText) {
      let binary = ''
      for (const byte of new TextEncoder().encode(props.captionText)) binary += String.fromCharCode(byte)
      captionsFile = btoa(binary)
    }
    if (!captionsFile) throw new Error('Provide Caption Text or Caption File.')
    return bunnyStreamRequest(context.auth, bunnyPath(props.libraryId, `/videos/${encodeSegment(props.videoId, 'Video ID')}/captions/${encodeSegment(props.srclang, 'Source Language')}`), 'POST', {
      srclang: props.srclang,
      label: props.label,
      captionsFile,
    })
  },
})

const deleteCaptionAction = createAction({
  name: 'delete_caption',
  displayName: 'Delete Caption',
  description: 'Delete one Bunny Stream caption track.',
  requireAuth: true,
  props: {
    libraryId,
    videoId,
    srclang: Property.ShortText({ displayName: 'Source Language', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { libraryId: number; videoId: string; srclang: string }
    return bunnyStreamRequest(context.auth, bunnyPath(props.libraryId, `/videos/${encodeSegment(props.videoId, 'Video ID')}/captions/${encodeSegment(props.srclang, 'Source Language')}`), 'DELETE')
  },
})

const transcribeVideoAction = createAction({
  name: 'transcribe_video',
  displayName: 'Transcribe Video',
  description: 'Start Bunny Stream transcription for a video and optionally generate title, description, chapters, and moments.',
  requireAuth: true,
  props: {
    libraryId,
    videoId,
    force: Property.Checkbox({ displayName: 'Force', required: false }),
    targetLanguages: Property.ShortText({ displayName: 'Target Languages', description: 'Comma-separated ISO 639-1 language codes.', required: false }),
    sourceLanguage: Property.ShortText({ displayName: 'Source Language', required: false }),
    generateTitle: Property.Checkbox({ displayName: 'Generate Title', required: false }),
    generateDescription: Property.Checkbox({ displayName: 'Generate Description', required: false }),
    generateChapters: Property.Checkbox({ displayName: 'Generate Chapters', required: false }),
    generateMoments: Property.Checkbox({ displayName: 'Generate Moments', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown> & { libraryId: number; videoId: string; force?: boolean; targetLanguages?: string }
    return bunnyStreamRequest(context.auth, bunnyPath(props.libraryId, `/videos/${encodeSegment(props.videoId, 'Video ID')}/transcribe`, { force: props.force }), 'POST', clean({
      targetLanguages: stringList(props.targetLanguages, 'Target Languages'),
      sourceLanguage: props.sourceLanguage,
      generateTitle: props.generateTitle,
      generateDescription: props.generateDescription,
      generateChapters: props.generateChapters,
      generateMoments: props.generateMoments,
    }))
  },
})

const smartGenerateAction = createAction({
  name: 'trigger_smart_generation',
  displayName: 'Trigger Smart Generation',
  description: 'Trigger Bunny Stream smart generation for title, description, chapters, or moments.',
  requireAuth: true,
  props: {
    libraryId,
    videoId,
    generateTitle: Property.Checkbox({ displayName: 'Generate Title', required: false }),
    generateDescription: Property.Checkbox({ displayName: 'Generate Description', required: false }),
    generateChapters: Property.Checkbox({ displayName: 'Generate Chapters', required: false }),
    generateMoments: Property.Checkbox({ displayName: 'Generate Moments', required: false }),
    sourceLanguage: Property.ShortText({ displayName: 'Source Language', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown> & { libraryId: number; videoId: string }
    return bunnyStreamRequest(context.auth, bunnyPath(props.libraryId, `/videos/${encodeSegment(props.videoId, 'Video ID')}/smart`), 'POST', {
      generateTitle: props.generateTitle,
      generateDescription: props.generateDescription,
      generateChapters: props.generateChapters,
      generateMoments: props.generateMoments,
      sourceLanguage: props.sourceLanguage,
    })
  },
})

const buildPlaybackUrlsAction = createAction({
  name: 'build_playback_urls',
  displayName: 'Build Playback URLs',
  description: 'Build common Bunny Stream playback, iframe, thumbnail, and embed URLs from a library ID and video ID.',
  requireAuth: false,
  props: {
    libraryId,
    videoId,
    pullZoneHostname: Property.ShortText({ displayName: 'Pull Zone Hostname', description: 'Optional CDN hostname, for example vz-abc123.b-cdn.net.', required: false }),
    thumbnailFileName: Property.ShortText({ displayName: 'Thumbnail File Name', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { libraryId: number; videoId: string; pullZoneHostname?: string; thumbnailFileName?: string }
    const hostname = props.pullZoneHostname?.replace(/^https?:\/\//, '').replace(/\/$/, '')
    const video = encodeSegment(props.videoId, 'Video ID')
    return {
      iframeUrl: `https://iframe.mediadelivery.net/embed/${props.libraryId}/${video}`,
      hlsPlaylistUrl: hostname ? `https://${hostname}/${video}/playlist.m3u8` : undefined,
      thumbnailUrl: hostname ? `https://${hostname}/${video}/${props.thumbnailFileName || 'thumbnail.jpg'}` : undefined,
      libraryId: props.libraryId,
      videoId: props.videoId,
    }
  },
})

const listCollectionsAction = createAction({
  name: 'list_collections',
  displayName: 'List Collections',
  description: 'List Bunny Stream collections for a library.',
  requireAuth: true,
  props: {
    libraryId,
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    itemsPerPage: Property.Number({ displayName: 'Items Per Page', required: false, defaultValue: 100 }),
    search: Property.ShortText({ displayName: 'Search', required: false }),
    orderBy: Property.ShortText({ displayName: 'Order By', required: false }),
    includeThumbnails: Property.Checkbox({ displayName: 'Include Thumbnails', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { libraryId: number; page?: number; itemsPerPage?: number; search?: string; orderBy?: string; includeThumbnails?: boolean }
    return bunnyStreamRequest(context.auth, bunnyPath(props.libraryId, '/collections', {
      page: props.page ?? 1,
      itemsPerPage: props.itemsPerPage ?? 100,
      search: props.search,
      orderBy: props.orderBy,
      includeThumbnails: props.includeThumbnails,
    }))
  },
})

const getCollectionAction = createAction({
  name: 'get_collection',
  displayName: 'Get Collection',
  description: 'Get one Bunny Stream collection, optionally including thumbnails.',
  requireAuth: true,
  props: {
    libraryId,
    collectionId,
    includeThumbnails: Property.Checkbox({ displayName: 'Include Thumbnails', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { libraryId: number; collectionId: string; includeThumbnails?: boolean }
    return bunnyStreamRequest(context.auth, bunnyPath(props.libraryId, `/collections/${encodeSegment(props.collectionId, 'Collection ID')}`, {
      includeThumbnails: props.includeThumbnails,
    }))
  },
})

const createCollectionAction = createAction({
  name: 'create_collection',
  displayName: 'Create Collection',
  description: 'Create a Bunny Stream collection.',
  requireAuth: true,
  props: { libraryId, name: Property.ShortText({ displayName: 'Name', required: true }) },
  async run(context) {
    const props = context.propsValue as { libraryId: number; name: string }
    return bunnyStreamRequest(context.auth, bunnyPath(props.libraryId, '/collections'), 'POST', { name: props.name })
  },
})

const updateCollectionAction = createAction({
  name: 'update_collection',
  displayName: 'Update Collection',
  description: 'Rename a Bunny Stream collection.',
  requireAuth: true,
  props: { libraryId, collectionId, name: Property.ShortText({ displayName: 'Name', required: true }) },
  async run(context) {
    const props = context.propsValue as { libraryId: number; collectionId: string; name: string }
    return bunnyStreamRequest(context.auth, bunnyPath(props.libraryId, `/collections/${encodeSegment(props.collectionId, 'Collection ID')}`), 'POST', { name: props.name })
  },
})

const deleteCollectionAction = createAction({
  name: 'delete_collection',
  displayName: 'Delete Collection',
  description: 'Delete a Bunny Stream collection by exact ID. Requires matching confirmation.',
  requireAuth: true,
  props: {
    libraryId,
    collectionId,
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the collection ID.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { libraryId: number; collectionId: string; confirmation: string }
    if (props.confirmation !== `DELETE ${props.collectionId}`) throw new Error('Confirmation must match DELETE <collectionId>.')
    return bunnyStreamRequest(context.auth, bunnyPath(props.libraryId, `/collections/${encodeSegment(props.collectionId, 'Collection ID')}`), 'DELETE')
  },
})

const customStreamApiCallAction = createAction({
  name: 'custom_stream_api_call',
  displayName: 'Custom Stream API Call',
  description: 'Make a bounded Bunny Stream API call under /library/{libraryId}. Use documented paths only.',
  requireAuth: true,
  props: {
    libraryId,
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: ['GET', 'POST', 'PUT', 'DELETE'].map(value => ({ label: value, value })) },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'Path after /library/{libraryId}, for example /videos.', required: true }),
    query: Property.Json({ displayName: 'Query Params', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { libraryId: number; method: string; path: string; query?: unknown; body?: unknown }
    const normalizedPath = props.path.startsWith('/') ? props.path : `/${props.path}`
    if (!normalizedPath.startsWith('/videos') && !normalizedPath.startsWith('/collections') && !normalizedPath.startsWith('/statistics')) {
      throw new Error('Custom Stream API path must start with /videos, /collections, or /statistics.')
    }
    return bunnyStreamRequest(context.auth, bunnyPath(props.libraryId, normalizedPath, jsonObject(props.query, 'Query Params')), props.method, props.method === 'GET' ? undefined : jsonObject(props.body, 'Body'))
  },
})

const listVideoLibrariesAction = createAction({
  name: 'list_video_libraries',
  displayName: 'List Video Libraries',
  description: 'List Bunny account video libraries using the Core API.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 100 }),
    search: Property.ShortText({ displayName: 'Search', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { page?: number; perPage?: number; search?: string }
    return bunnyCoreRequest(context.auth, `/videolibrary${query({ page: props.page ?? 1, perPage: props.perPage ?? 100, search: props.search })}`)
  },
})

const getVideoLibraryAction = createAction({
  name: 'get_video_library',
  displayName: 'Get Video Library',
  description: 'Get Bunny Stream video library settings using the Core API.',
  requireAuth: true,
  props: { libraryId },
  async run(context) {
    const props = context.propsValue as { libraryId: number }
    return bunnyCoreRequest(context.auth, `/videolibrary/${encodeSegment(props.libraryId, 'Library ID')}`)
  },
})

const encodingTier = Property.StaticDropdown({
  displayName: 'Encoding Tier',
  required: false,
  options: { options: [{ label: 'Free', value: 0 }, { label: 'Premium', value: 1 }] },
})

const drmVersion = Property.StaticDropdown({
  displayName: 'DRM Version',
  required: false,
  options: { options: [{ label: 'Basic', value: 0 }, { label: 'Enterprise', value: 1 }, { label: 'Basic V2', value: 2 }] },
})

function videoLibraryBody(props: Record<string, unknown>, advancedLabel: string): JsonObject {
  return clean({
    Name: props.name,
    CustomHTML: props.customHTML,
    PlayerKeyColor: props.playerKeyColor,
    PlayerVersion: props.playerVersion,
    EncodingTier: props.encodingTier,
    JitEncodingEnabled: props.jitEncodingEnabled,
    OutputCodecs: props.outputCodecs,
    EnabledResolutions: props.enabledResolutions,
    BlockNoneReferrer: props.blockNoneReferrer,
    EnableMP4Fallback: props.enableMp4Fallback,
    KeepOriginalFiles: props.keepOriginalFiles,
    AllowDirectPlay: props.allowDirectPlay,
    AllowEarlyPlay: props.allowEarlyPlay,
    EnableTokenAuthentication: props.enableTokenAuthentication,
    EnableTokenIPVerification: props.enableTokenIpVerification,
    PlayerTokenAuthenticationEnabled: props.playerTokenAuthenticationEnabled,
    ResetToken: props.resetToken,
    WebhookUrl: props.webhookUrl,
    UILanguage: props.uiLanguage,
    Controls: props.controls,
    PlaybackSpeeds: props.playbackSpeeds,
    CaptionsFontSize: props.captionsFontSize,
    CaptionsFontColor: props.captionsFontColor,
    CaptionsBackground: props.captionsBackground,
    FontFamily: props.fontFamily,
    ShowHeatmap: props.showHeatmap,
    EnableDRM: props.enableDrm,
    DrmVersion: props.drmVersion,
    EnableContentTagging: props.enableContentTagging,
    EnableTranscribing: props.enableTranscribing,
    TranscribingCaptionLanguages: stringList(props.transcribingCaptionLanguages, 'Transcribing Caption Languages'),
    EnableTranscribingTitleGeneration: props.enableTranscribingTitleGeneration,
    EnableTranscribingDescriptionGeneration: props.enableTranscribingDescriptionGeneration,
    EnableTranscribingChaptersGeneration: props.enableTranscribingChaptersGeneration,
    EnableTranscribingMomentsGeneration: props.enableTranscribingMomentsGeneration,
    EnableCaptionsInPlaylist: props.enableCaptionsInPlaylist,
    RememberPlayerPosition: props.rememberPlayerPosition,
    EnableMultiAudioTrackSupport: props.enableMultiAudioTrackSupport,
    UseSeparateAudioStream: props.useSeparateAudioStream,
    RemoveMetadataFromFallbackVideos: props.removeMetadataFromFallbackVideos,
    ScaleVideoUsingBothDimensions: props.scaleVideoUsingBothDimensions,
    ExposeOriginals: props.exposeOriginals,
    ExposeVideoMetadata: props.exposeVideoMetadata,
    EnableCompactControls: props.enableCompactControls,
    ReplicationRegions: stringList(props.replicationRegions, 'Replication Regions'),
    ...jsonObject(props.advancedSettings, advancedLabel),
  })
}

const createVideoLibraryAction = createAction({
  name: 'create_video_library',
  displayName: 'Create Video Library',
  description: 'Create a Bunny Stream video library using the Core API account key.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    replicationRegions: Property.ShortText({ displayName: 'Replication Regions', description: 'Comma-separated storage replication regions.', required: false }),
    playerVersion: Property.Number({ displayName: 'Player Version', required: false }),
    encodingTier,
    jitEncodingEnabled: Property.Checkbox({ displayName: 'JIT Encoding Enabled', required: false }),
    outputCodecs: Property.ShortText({ displayName: 'Output Codecs', description: 'Comma-separated codecs such as x264,vp9,hevc,av1.', required: false }),
    enabledResolutions: Property.ShortText({ displayName: 'Enabled Resolutions', required: false }),
    blockNoneReferrer: Property.Checkbox({ displayName: 'Block Empty Referrer', required: false }),
    enableMp4Fallback: Property.Checkbox({ displayName: 'Enable MP4 Fallback', required: false }),
    keepOriginalFiles: Property.Checkbox({ displayName: 'Keep Original Files', required: false }),
    allowDirectPlay: Property.Checkbox({ displayName: 'Allow Direct Play', required: false }),
    enableMultiAudioTrackSupport: Property.Checkbox({ displayName: 'Enable Multi Audio Track Support', required: false }),
    enableTranscribing: Property.Checkbox({ displayName: 'Enable Transcribing', required: false }),
    transcribingCaptionLanguages: Property.ShortText({ displayName: 'Transcribing Caption Languages', required: false }),
    enableTranscribingTitleGeneration: Property.Checkbox({ displayName: 'Generate Titles', required: false }),
    enableTranscribingDescriptionGeneration: Property.Checkbox({ displayName: 'Generate Descriptions', required: false }),
    enableTranscribingChaptersGeneration: Property.Checkbox({ displayName: 'Generate Chapters', required: false }),
    enableTranscribingMomentsGeneration: Property.Checkbox({ displayName: 'Generate Moments', required: false }),
    allowEarlyPlay: Property.Checkbox({ displayName: 'Allow Early Play', required: false }),
    advancedSettings: Property.Json({ displayName: 'Advanced Settings', description: 'Optional PascalCase VideoLibraryCreateModel fields.', required: false }),
  },
  async run(context) {
    return bunnyCoreRequest(context.auth, '/videolibrary', 'POST', videoLibraryBody(context.propsValue as Record<string, unknown>, 'Advanced Settings'))
  },
})

const updateVideoLibraryAction = createAction({
  name: 'update_video_library',
  displayName: 'Update Video Library',
  description: 'Update Bunny Stream video library settings, including player, webhook, transcribing, DRM, referrer, and playback options.',
  requireAuth: true,
  props: {
    libraryId,
    name: Property.ShortText({ displayName: 'Name', required: false }),
    customHTML: Property.LongText({ displayName: 'Custom HTML', required: false }),
    playerKeyColor: Property.ShortText({ displayName: 'Player Key Color', required: false }),
    playerVersion: Property.Number({ displayName: 'Player Version', required: false }),
    encodingTier,
    jitEncodingEnabled: Property.Checkbox({ displayName: 'JIT Encoding Enabled', required: false }),
    outputCodecs: Property.ShortText({ displayName: 'Output Codecs', required: false }),
    enabledResolutions: Property.ShortText({ displayName: 'Enabled Resolutions', required: false }),
    blockNoneReferrer: Property.Checkbox({ displayName: 'Block Empty Referrer', required: false }),
    enableMp4Fallback: Property.Checkbox({ displayName: 'Enable MP4 Fallback', required: false }),
    keepOriginalFiles: Property.Checkbox({ displayName: 'Keep Original Files', required: false }),
    allowDirectPlay: Property.Checkbox({ displayName: 'Allow Direct Play', required: false }),
    allowEarlyPlay: Property.Checkbox({ displayName: 'Allow Early Play', required: false }),
    enableTokenAuthentication: Property.Checkbox({ displayName: 'Enable Token Authentication', required: false }),
    enableTokenIpVerification: Property.Checkbox({ displayName: 'Enable Token IP Verification', required: false }),
    playerTokenAuthenticationEnabled: Property.Checkbox({ displayName: 'Player Token Authentication Enabled', required: false }),
    resetToken: Property.Checkbox({ displayName: 'Reset CDN/Embed Token', required: false }),
    webhookUrl: Property.LongText({ displayName: 'Webhook URL', required: false }),
    uiLanguage: Property.ShortText({ displayName: 'UI Language', required: false }),
    controls: Property.ShortText({ displayName: 'Player Controls', required: false }),
    playbackSpeeds: Property.ShortText({ displayName: 'Playback Speeds', required: false }),
    captionsFontSize: Property.Number({ displayName: 'Captions Font Size', required: false }),
    captionsFontColor: Property.ShortText({ displayName: 'Captions Font Color', required: false }),
    captionsBackground: Property.ShortText({ displayName: 'Captions Background', required: false }),
    fontFamily: Property.ShortText({ displayName: 'Font Family', required: false }),
    showHeatmap: Property.Checkbox({ displayName: 'Show Heatmap', required: false }),
    enableDrm: Property.Checkbox({ displayName: 'Enable DRM', required: false }),
    drmVersion,
    enableContentTagging: Property.Checkbox({ displayName: 'Enable Content Tagging', required: false }),
    enableTranscribing: Property.Checkbox({ displayName: 'Enable Transcribing', required: false }),
    transcribingCaptionLanguages: Property.ShortText({ displayName: 'Transcribing Caption Languages', required: false }),
    enableTranscribingTitleGeneration: Property.Checkbox({ displayName: 'Generate Titles', required: false }),
    enableTranscribingDescriptionGeneration: Property.Checkbox({ displayName: 'Generate Descriptions', required: false }),
    enableTranscribingChaptersGeneration: Property.Checkbox({ displayName: 'Generate Chapters', required: false }),
    enableTranscribingMomentsGeneration: Property.Checkbox({ displayName: 'Generate Moments', required: false }),
    enableCaptionsInPlaylist: Property.Checkbox({ displayName: 'Enable Captions In Playlist', required: false }),
    rememberPlayerPosition: Property.Checkbox({ displayName: 'Remember Player Position', required: false }),
    enableMultiAudioTrackSupport: Property.Checkbox({ displayName: 'Enable Multi Audio Track Support', required: false }),
    useSeparateAudioStream: Property.Checkbox({ displayName: 'Use Separate Audio Stream', required: false }),
    removeMetadataFromFallbackVideos: Property.Checkbox({ displayName: 'Remove Metadata From Fallback Videos', required: false }),
    scaleVideoUsingBothDimensions: Property.Checkbox({ displayName: 'Scale Video Using Both Dimensions', required: false }),
    exposeOriginals: Property.Checkbox({ displayName: 'Expose Originals', required: false }),
    exposeVideoMetadata: Property.Checkbox({ displayName: 'Expose Video Metadata', required: false }),
    enableCompactControls: Property.Checkbox({ displayName: 'Enable Compact Controls', required: false }),
    advancedSettings: Property.Json({ displayName: 'Advanced Settings', description: 'Optional PascalCase VideoLibraryUpdateModel fields.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown> & { libraryId: number }
    return bunnyCoreRequest(context.auth, `/videolibrary/${encodeSegment(props.libraryId, 'Library ID')}`, 'POST', videoLibraryBody(props, 'Advanced Settings'))
  },
})

const deleteVideoLibraryAction = createAction({
  name: 'delete_video_library',
  displayName: 'Delete Video Library',
  description: 'Delete a Bunny Stream video library by exact ID. Requires matching confirmation.',
  requireAuth: true,
  props: {
    libraryId,
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the library ID.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { libraryId: number; confirmation: string }
    if (props.confirmation !== `DELETE ${props.libraryId}`) throw new Error('Confirmation must match DELETE <libraryId>.')
    return bunnyCoreRequest(context.auth, `/videolibrary/${encodeSegment(props.libraryId, 'Library ID')}`, 'DELETE')
  },
})

function referrerAction(name: string, displayName: string, description: string, pathSuffix: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      libraryId,
      hostname: Property.ShortText({ displayName: 'Hostname', required: true }),
    },
    async run(context) {
      const props = context.propsValue as { libraryId: number; hostname: string }
      return bunnyCoreRequest(context.auth, `/videolibrary/${encodeSegment(props.libraryId, 'Library ID')}/${pathSuffix}`, 'POST', { Hostname: props.hostname })
    },
  })
}

const addAllowedReferrerAction = referrerAction('add_allowed_referrer', 'Add Allowed Referrer', 'Add an allowed referer hostname to a Bunny Stream video library.', 'addAllowedReferrer')
const removeAllowedReferrerAction = referrerAction('remove_allowed_referrer', 'Remove Allowed Referrer', 'Remove an allowed referer hostname from a Bunny Stream video library.', 'removeAllowedReferrer')
const addBlockedReferrerAction = referrerAction('add_blocked_referrer', 'Add Blocked Referrer', 'Add a blocked referer hostname to a Bunny Stream video library.', 'addBlockedReferrer')
const removeBlockedReferrerAction = referrerAction('remove_blocked_referrer', 'Remove Blocked Referrer', 'Remove a blocked referer hostname from a Bunny Stream video library.', 'removeBlockedReferrer')

const listVideoLibraryLanguagesAction = createAction({
  name: 'list_video_library_languages',
  displayName: 'List Video Library Languages',
  description: 'List supported Bunny Stream video library languages.',
  requireAuth: true,
  props: {},
  async run(context) {
    return bunnyCoreRequest(context.auth, '/videolibrary/languages')
  },
})

function libraryStatsAction(name: string, displayName: string, description: string, pathSuffix: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      libraryId,
      dateFrom: Property.ShortText({ displayName: 'Date From', description: 'UTC ISO date-time.', required: false }),
      dateTo: Property.ShortText({ displayName: 'Date To', description: 'UTC ISO date-time.', required: false }),
    },
    async run(context) {
      const props = context.propsValue as { libraryId: number; dateFrom?: string; dateTo?: string }
      return bunnyCoreRequest(context.auth, `/videolibrary/${encodeSegment(props.libraryId, 'Library ID')}/${pathSuffix}${query({ dateFrom: props.dateFrom, dateTo: props.dateTo })}`)
    },
  })
}

const getTranscribingStatisticsAction = libraryStatsAction('get_transcribing_statistics', 'Get Transcribing Statistics', 'Get Bunny Stream library transcribing statistics.', 'transcribing/statistics')
const getDrmStatisticsAction = libraryStatsAction('get_drm_statistics', 'Get DRM Statistics', 'Get Bunny Stream library DRM statistics.', 'drm/statistics')

function resetKeyAction(name: string, displayName: string, description: string, pathSuffix: string, confirmationPrefix: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      libraryId,
      confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${confirmationPrefix} followed by the library ID.`, required: true }),
    },
    async run(context) {
      const props = context.propsValue as { libraryId: number; confirmation: string }
      if (props.confirmation !== `${confirmationPrefix} ${props.libraryId}`) throw new Error(`Confirmation must match ${confirmationPrefix} <libraryId>.`)
      return bunnyCoreRequest(context.auth, `/videolibrary/${encodeSegment(props.libraryId, 'Library ID')}/${pathSuffix}`, 'POST')
    },
  })
}

const resetVideoLibraryApiKeyAction = resetKeyAction('reset_video_library_api_key', 'Reset Video Library API Key', 'Reset the write Stream API key for a Bunny Stream video library.', 'resetApiKey', 'RESET API KEY')
const resetVideoLibraryReadOnlyApiKeyAction = resetKeyAction('reset_video_library_read_only_api_key', 'Reset Video Library Read-only API Key', 'Reset the read-only Stream API key used by Bunny webhook signatures.', 'resetReadOnlyApiKey', 'RESET READ ONLY API KEY')

const customCoreApiCallAction = createAction({
  name: 'custom_core_api_call',
  displayName: 'Custom Core API Call',
  description: 'Make a bounded Bunny Core API call under /videolibrary. Requires the account API key in the connection.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: ['GET', 'POST', 'PUT', 'DELETE'].map(value => ({ label: value, value })) },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'Core API path starting with /videolibrary.', required: true }),
    query: Property.Json({ displayName: 'Query Params', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { method: string; path: string; query?: unknown; body?: unknown }
    const normalizedPath = props.path.startsWith('/') ? props.path : `/${props.path}`
    if (!normalizedPath.startsWith('/videolibrary')) throw new Error('Custom Core API path must start with /videolibrary.')
    return bunnyCoreRequest(context.auth, `${normalizedPath}${query(jsonObject(props.query, 'Query Params'))}`, props.method, props.method === 'GET' ? undefined : jsonObject(props.body, 'Body'))
  },
})

function videoFingerprint(video: JsonObject): JsonObject {
  return {
    guid: video.guid,
    status: video.status,
    title: video.title,
    dateUploaded: video.dateUploaded,
    encodeProgress: video.encodeProgress,
    collectionId: video.collectionId,
    smartGenerateStatus: video.smartGenerateStatus,
  }
}

async function listAllVideoPage(auth: unknown, props: { libraryId: number; itemsPerPage?: number; search?: string; collection?: string; orderBy?: string }): Promise<JsonObject[]> {
  const result = await bunnyStreamRequest(auth, bunnyPath(props.libraryId, '/videos', {
    page: 1,
    itemsPerPage: props.itemsPerPage ?? 100,
    search: props.search,
    collection: props.collection,
    orderBy: props.orderBy,
  })) as JsonObject
  return Array.isArray(result.items) ? result.items as JsonObject[] : []
}

function pollingVideoTrigger(name: string, displayName: string, description: string, predicate: (previous: JsonObject | undefined, current: JsonObject) => boolean, sampleData: JsonObject) {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: {
      libraryId,
      itemsPerPage: Property.Number({ displayName: 'Items Per Page', required: false, defaultValue: 100 }),
      search: Property.ShortText({ displayName: 'Search', required: false }),
      collection: Property.ShortText({ displayName: 'Collection ID', required: false }),
    },
    sampleData,
    async onEnable(context) {
      const ctx = context as unknown as { auth: unknown; propsValue: { libraryId: number; itemsPerPage?: number; search?: string; collection?: string }; store: PollingStore }
      const videos = await listAllVideoPage(ctx.auth, { ...ctx.propsValue, orderBy: 'date' })
      const state = Object.fromEntries(videos.map(video => [String(video.guid), videoFingerprint(video)]))
      await ctx.store.put(`bunnyStream:${name}:${ctx.propsValue.libraryId}`, state)
    },
    async onDisable(context) {
      const ctx = context as unknown as { propsValue: { libraryId: number }; store: PollingStore }
      await ctx.store.delete(`bunnyStream:${name}:${ctx.propsValue.libraryId}`)
    },
    async run(context) {
      const ctx = context as unknown as { auth: unknown; propsValue: { libraryId: number; itemsPerPage?: number; search?: string; collection?: string }; store: PollingStore }
      const key = `bunnyStream:${name}:${ctx.propsValue.libraryId}`
      const previous = await ctx.store.get(key) as Record<string, JsonObject> | undefined
      const videos = await listAllVideoPage(ctx.auth, { ...ctx.propsValue, orderBy: 'date' })
      const next = Object.fromEntries(videos.map(video => [String(video.guid), videoFingerprint(video)]))
      await ctx.store.put(key, next)
      if (!previous) return []
      return videos.filter(video => predicate(previous[String(video.guid)], video))
    },
  })
}

const videoCreatedOrUpdatedTrigger = pollingVideoTrigger(
  'video_created_or_updated',
  'Video Created Or Updated',
  'Poll Bunny Stream videos and emit new or changed video records after the initial baseline.',
  (previous, current) => !previous || JSON.stringify(previous) !== JSON.stringify(videoFingerprint(current)),
  { guid: 'video-guid', title: 'Launch video', status: VIDEO_STATUS_FINISHED, dateUploaded: '2026-06-30T00:00:00Z' },
)

const videoFinishedTrigger = pollingVideoTrigger(
  'video_finished',
  'Video Finished',
  'Poll Bunny Stream videos and emit records that newly reached the Finished status after the initial baseline.',
  (previous, current) => previous?.status !== VIDEO_STATUS_FINISHED && current.status === VIDEO_STATUS_FINISHED,
  { guid: 'video-guid', title: 'Launch video', status: VIDEO_STATUS_FINISHED },
)

const videoFailedTrigger = pollingVideoTrigger(
  'video_failed',
  'Video Failed',
  'Poll Bunny Stream videos and emit records that newly reached Error or UploadFailed status after the initial baseline.',
  (previous, current) => previous?.status !== current.status && (current.status === VIDEO_STATUS_ERROR || current.status === VIDEO_STATUS_UPLOAD_FAILED),
  { guid: 'video-guid', title: 'Problem video', status: VIDEO_STATUS_ERROR },
)

const smartGenerationChangedTrigger = pollingVideoTrigger(
  'smart_generation_changed',
  'Smart Generation Changed',
  'Poll Bunny Stream videos and emit records whose smart generation status changed after the initial baseline.',
  (previous, current) => previous?.smartGenerateStatus !== current.smartGenerateStatus && hasValue(current.smartGenerateStatus),
  { guid: 'video-guid', smartGenerateStatus: 3 },
)

const streamWebhookTrigger = createTrigger({
  name: 'stream_webhook_event',
  displayName: 'Stream Webhook Event',
  description: 'Receive Bunny Stream webhook events after configuring this webhook URL in the Bunny dashboard.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    eventType: Property.ShortText({ displayName: 'Event Type Filter', required: false }),
  },
  sampleData: { VideoGuid: 'video-guid', Status: 4, EventType: 'video_encoded' },
  async onEnable() {},
  async onDisable() {},
  async run(context) {
    const props = context.propsValue as { eventType?: string }
    const payload = context.payload.body as JsonObject
    if (props.eventType && String(payload.EventType ?? payload.eventType ?? '') !== props.eventType) return []
    return [payload]
  },
})

export const bunnyStream = createPiece({
  displayName: 'Bunny Stream',
  description: 'Video hosting, upload, library, collection, captions, analytics, smart generation, and playback operations for Bunny Stream.',
  logoUrl: 'https://weavz.io/integrations/bunny-stream.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.CustomAuth({
    description: 'Use a per-library Stream API key for video operations. Add the Bunny account API key for library-management actions.',
    required: true,
    props: {
      streamApiKey: PieceAuth.SecretText({
        displayName: 'Stream API Key',
        description: 'Per-library Bunny Stream API key used in the AccessKey header for video operations.',
        required: true,
      }),
      accountApiKey: PieceAuth.SecretText({
        displayName: 'Account API Key',
        description: 'Optional Bunny account API key for Core API video-library management actions.',
        required: false,
      }),
      readOnlyApiKey: PieceAuth.SecretText({
        displayName: 'Read-only API Key',
        description: 'Optional library read-only API key. Bunny uses this key for webhook HMAC signatures; current manual triggers do not verify signatures without raw body support.',
        required: false,
      }),
    },
  }),
  actions: [
    listVideosAction,
    getVideoAction,
    createVideoAction,
    updateVideoAction,
    uploadVideoFileAction,
    createAndUploadVideoFileAction,
    uploadVideoFromUrlAction,
    deleteVideoAction,
    reencodeVideoAction,
    addOutputCodecAction,
    repackageVideoAction,
    setThumbnailAction,
    getVideoStatisticsAction,
    getVideoHeatmapAction,
    getVideoPlayDataAction,
    getVideoPlayHeatmapDataAction,
    getVideoResolutionsAction,
    getVideoStorageSizeAction,
    cleanupVideoResolutionsAction,
    addCaptionAction,
    deleteCaptionAction,
    transcribeVideoAction,
    smartGenerateAction,
    buildPlaybackUrlsAction,
    listCollectionsAction,
    getCollectionAction,
    createCollectionAction,
    updateCollectionAction,
    deleteCollectionAction,
    customStreamApiCallAction,
    listVideoLibrariesAction,
    getVideoLibraryAction,
    createVideoLibraryAction,
    updateVideoLibraryAction,
    deleteVideoLibraryAction,
    addAllowedReferrerAction,
    removeAllowedReferrerAction,
    addBlockedReferrerAction,
    removeBlockedReferrerAction,
    listVideoLibraryLanguagesAction,
    getTranscribingStatisticsAction,
    getDrmStatisticsAction,
    resetVideoLibraryApiKeyAction,
    resetVideoLibraryReadOnlyApiKeyAction,
    customCoreApiCallAction,
  ],
  triggers: [
    videoCreatedOrUpdatedTrigger,
    videoFinishedTrigger,
    videoFailedTrigger,
    smartGenerationChangedTrigger,
    streamWebhookTrigger,
  ],
})
