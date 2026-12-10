import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthPropsWithLegacySecret } from '../auth-helpers'
import { resolveFileInput } from '../file-inputs'

type JsonRecord = Record<string, unknown>
type TiktokAuth = { accessToken?: unknown; access_token?: unknown }
type TiktokMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

const BASE_URL = 'https://open.tiktokapis.com/v2'
const DEFAULT_USER_FIELDS = 'open_id,union_id,avatar_url,display_name,bio_description,profile_deep_link,is_verified,username,follower_count,following_count,likes_count,video_count'
const DEFAULT_VIDEO_FIELDS = 'id,title,create_time,cover_image_url,share_url,video_description,duration,height,width'
const MIN_CHUNK_SIZE = 5 * 1024 * 1024
const DEFAULT_CHUNK_SIZE = 32 * 1024 * 1024
const MAX_CHUNK_SIZE = 64 * 1024 * 1024
const MUTATION_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function safeJsonParse(value: string): unknown {
  if (!value.trim()) return undefined
  try {
    return JSON.parse(value)
  } catch {
    return value
  }
}

function jsonObject(value: unknown, label: string): JsonRecord {
  if (value === undefined || value === null || value === '') return {}
  if (typeof value === 'string') {
    const parsed = safeJsonParse(value)
    if (isRecord(parsed)) return parsed
  }
  if (isRecord(value)) return value
  throw new Error(`${label} must be a JSON object.`)
}

function cleanPath(path: string): string {
  const trimmed = path.trim()
  if (!trimmed) throw new Error('TikTok API path is required.')
  if (/^https?:\/\//i.test(trimmed) && !trimmed.startsWith(BASE_URL)) {
    throw new Error(`TikTok API path must be relative to ${BASE_URL}.`)
  }
  const withoutBase = trimmed.startsWith(BASE_URL) ? trimmed.slice(BASE_URL.length) : trimmed
  const withoutVersion = withoutBase.replace(/^\/?v2(\/|$)/, '/')
  return withoutVersion.startsWith('/') ? withoutVersion : `/${withoutVersion}`
}

function appendQuery(path: string, query?: JsonRecord): string {
  const url = new URL(`${BASE_URL}${cleanPath(path)}`)
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined || value === null || value === '') continue
    url.searchParams.set(key, String(value))
  }
  return url.toString()
}

function boundedInt(value: unknown, fallback: number, min: number, max: number, label: string): number {
  const candidate = value === undefined || value === null || value === '' ? fallback : Number(value)
  if (!Number.isFinite(candidate)) throw new Error(`${label} must be a number.`)
  const parsed = Math.floor(candidate)
  if (parsed < min || parsed > max) throw new Error(`${label} must be between ${min} and ${max}.`)
  return parsed
}

function maybeNumber(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) throw new Error('Expected a numeric value.')
  return Math.floor(parsed)
}

function maybeString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function maybeBoolean(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined
}

function stringList(
  value: unknown,
  label: string,
  options: { required?: boolean; max?: number } = {},
): string[] {
  let list: unknown[] = []
  if (Array.isArray(value)) {
    list = value
  } else if (typeof value === 'string' && value.trim()) {
    const trimmed = value.trim()
    const parsed = trimmed.startsWith('[') ? safeJsonParse(trimmed) : undefined
    list = Array.isArray(parsed) ? parsed : trimmed.split(',')
  }
  const clean = list.map(item => String(item).trim()).filter(Boolean)
  if (options.required && clean.length === 0) throw new Error(`${label} is required.`)
  if (options.max && clean.length > options.max) throw new Error(`${label} supports at most ${options.max} values.`)
  return clean
}

function accessToken(auth: unknown): string {
  const props = customAuthPropsWithLegacySecret<TiktokAuth>(
    auth,
    token => ({ accessToken: token }),
    'TikTok access token',
  )
  const token = typeof props.accessToken === 'string' && props.accessToken.trim()
    ? props.accessToken.trim()
    : typeof props.access_token === 'string' && props.access_token.trim()
      ? props.access_token.trim()
      : undefined
  if (!token) throw new Error('TikTok access token is required.')
  return token
}

async function tiktokRequest<T = unknown>(
  authOrToken: unknown,
  path: string,
  options: {
    method?: TiktokMethod
    query?: JsonRecord
    body?: JsonRecord
  } = {},
): Promise<T> {
  const method = options.method ?? 'GET'
  const headers: Record<string, string> = {
    Authorization: `Bearer ${typeof authOrToken === 'string' ? authOrToken : accessToken(authOrToken)}`,
  }
  const init: RequestInit = { method, headers }
  if (options.body !== undefined && method !== 'GET') {
    headers['Content-Type'] = 'application/json'
    init.body = JSON.stringify(options.body)
  }
  const response = await fetch(appendQuery(path, options.query), init)
  const text = await response.text()
  const data = safeJsonParse(text)
  if (!response.ok) {
    throw new Error(`TikTok API error (${response.status}): ${text || response.statusText}`)
  }
  if (isRecord(data) && isRecord(data.error)) {
    const code = typeof data.error.code === 'string' ? data.error.code : undefined
    if (code && code.toLowerCase() !== 'ok') {
      throw new Error(`TikTok API error (${code}): ${JSON.stringify(data.error)}`)
    }
  }
  return (data ?? {}) as T
}

function requireConfirmation(value: unknown, message: string): void {
  if (value !== true) throw new Error(message)
}

function postInfo(props: JsonRecord, options: { requirePrivacy?: boolean; requireCommercialToggles?: boolean } = {}): JsonRecord {
  const info: JsonRecord = {}
  const title = maybeString(props.title)
  const privacyLevel = maybeString(props.privacyLevel)
  const coverTimestamp = maybeNumber(props.videoCoverTimestampMs)
  if (title) info.title = title
  if (options.requirePrivacy && !privacyLevel) throw new Error('Privacy Level is required for TikTok direct posts.')
  if (options.requireCommercialToggles && (typeof props.brandContentToggle !== 'boolean' || typeof props.brandOrganicToggle !== 'boolean')) {
    throw new Error('Branded Content and Brand Organic toggles are required for TikTok direct posts.')
  }
  if (privacyLevel) info.privacy_level = privacyLevel
  if (maybeBoolean(props.disableComment) !== undefined) info.disable_comment = props.disableComment
  if (maybeBoolean(props.disableDuet) !== undefined) info.disable_duet = props.disableDuet
  if (maybeBoolean(props.disableStitch) !== undefined) info.disable_stitch = props.disableStitch
  if (coverTimestamp !== undefined) info.video_cover_timestamp_ms = coverTimestamp
  if (maybeBoolean(props.brandContentToggle) !== undefined) info.brand_content_toggle = props.brandContentToggle
  if (maybeBoolean(props.brandOrganicToggle) !== undefined) info.brand_organic_toggle = props.brandOrganicToggle
  if (maybeBoolean(props.isAigc) !== undefined) info.is_aigc = props.isAigc
  if (maybeBoolean(props.autoAddMusic) !== undefined) info.auto_add_music = props.autoAddMusic
  return info
}

function uploadPlan(totalBytes: number, requestedChunkSize?: unknown): { chunkSize: number; totalChunkCount: number; finalChunkSize: number } {
  if (!Number.isFinite(totalBytes) || totalBytes <= 0) throw new Error('Upload file must not be empty.')
  if (totalBytes <= MAX_CHUNK_SIZE) return { chunkSize: totalBytes, totalChunkCount: 1, finalChunkSize: totalBytes }
  const targetChunkCount = Math.ceil(totalBytes / MAX_CHUNK_SIZE)
  const chunkSize = requestedChunkSize === undefined || requestedChunkSize === null || requestedChunkSize === ''
    ? Math.max(MIN_CHUNK_SIZE, Math.min(MAX_CHUNK_SIZE, Math.floor(totalBytes / targetChunkCount)))
    : boundedInt(requestedChunkSize, DEFAULT_CHUNK_SIZE, MIN_CHUNK_SIZE, MAX_CHUNK_SIZE, 'Chunk Size')
  const totalChunkCount = Math.floor(totalBytes / chunkSize)
  const finalChunkSize = totalBytes - (chunkSize * (totalChunkCount - 1))
  if (totalChunkCount < 1 || finalChunkSize > MAX_CHUNK_SIZE || finalChunkSize < MIN_CHUNK_SIZE) {
    throw new Error('Chunk Size creates an invalid TikTok upload plan. Use a smaller chunk size so the final chunk is between 5 MiB and 64 MiB.')
  }
  return {
    chunkSize,
    totalChunkCount,
    finalChunkSize,
  }
}

function uploadPlanFromProps(
  videoSizeValue: unknown,
  chunkSizeValue?: unknown,
): { videoSize: number; chunkSize: number; totalChunkCount: number; finalChunkSize: number } {
  const videoSize = boundedInt(videoSizeValue, 0, 1, Number.MAX_SAFE_INTEGER, 'Video Size Bytes')
  const plan = uploadPlan(videoSize, chunkSizeValue)
  return {
    videoSize,
    chunkSize: plan.chunkSize,
    totalChunkCount: plan.totalChunkCount,
    finalChunkSize: plan.finalChunkSize,
  }
}

async function uploadBytesToTikTokUrl(uploadUrl: string, bytes: Uint8Array, mimeType: string, plan: { chunkSize: number; totalChunkCount: number; finalChunkSize: number }): Promise<JsonRecord> {
  if (!uploadUrl.trim()) throw new Error('Upload URL is required.')
  const chunks: JsonRecord[] = []
  let start = 0
  for (let chunkIndex = 0; chunkIndex < plan.totalChunkCount; chunkIndex += 1) {
    const endExclusive = chunkIndex === plan.totalChunkCount - 1
      ? bytes.byteLength
      : start + plan.chunkSize
    const end = endExclusive - 1
    const chunk = bytes.slice(start, endExclusive)
    const response = await fetch(uploadUrl, {
      method: 'PUT',
      headers: {
        'Content-Type': mimeType || 'application/octet-stream',
        'Content-Range': `bytes ${start}-${end}/${bytes.byteLength}`,
      },
      body: new Blob([chunk], { type: mimeType || 'application/octet-stream' }),
    })
    const text = await response.text().catch(() => '')
    if (!response.ok) {
      throw new Error(`TikTok upload error (${response.status}) for bytes ${start}-${end}: ${text || response.statusText}`)
    }
    chunks.push({
      start,
      end,
      status: response.status,
      response: safeJsonParse(text),
    })
    start = endExclusive
  }
  return {
    uploadedBytes: bytes.byteLength,
    chunkSize: plan.chunkSize,
    totalChunkCount: plan.totalChunkCount,
    finalChunkSize: plan.finalChunkSize,
    chunks,
  }
}

function extractPublishId(result: unknown): string | undefined {
  if (!isRecord(result)) return undefined
  if (typeof result.publish_id === 'string') return result.publish_id
  const data = isRecord(result.data) ? result.data : undefined
  return typeof data?.publish_id === 'string' ? data.publish_id : undefined
}

function extractUploadUrl(result: unknown): string {
  const data = isRecord(result) && isRecord(result.data) ? result.data : undefined
  const uploadUrl = typeof data?.upload_url === 'string'
    ? data.upload_url
    : isRecord(result) && typeof result.upload_url === 'string'
      ? result.upload_url
      : undefined
  if (!uploadUrl) throw new Error('TikTok upload initialization did not return an upload_url.')
  return uploadUrl
}

async function fetchPublishStatus(auth: unknown, publishId: string): Promise<unknown> {
  return tiktokRequest(auth, '/post/publish/status/fetch/', {
    method: 'POST',
    body: { publish_id: publishId },
  })
}

function statusData(result: unknown): JsonRecord {
  if (!isRecord(result)) return {}
  if (isRecord(result.data)) return result.data
  return result
}

function statusValue(result: unknown): string {
  const data = statusData(result)
  for (const key of ['status', 'publish_status', 'state']) {
    const value = data[key]
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return ''
}

function statusFingerprint(result: unknown): string {
  return JSON.stringify(statusData(result))
}

const fieldsProp = (defaultValue: string, description: string) => Property.ShortText({
  displayName: 'Fields',
  description,
  required: false,
  defaultValue,
})

const maxCountProp = Property.Number({
  displayName: 'Max Count',
  description: 'TikTok Display API accepts 1 to 20.',
  required: false,
  defaultValue: 20,
})

const cursorProp = Property.Number({
  displayName: 'Cursor',
  description: 'Pagination cursor from the previous response.',
  required: false,
})

const titleProp = Property.LongText({
  displayName: 'Title Or Caption',
  required: false,
})

const privacyLevelProp = Property.StaticDropdown({
  displayName: 'Privacy Level',
  description: 'Use Query Creator Info to see which privacy levels the connected creator may use.',
  required: true,
  options: {
    options: [
      { label: 'Public To Everyone', value: 'PUBLIC_TO_EVERYONE' },
      { label: 'Followers', value: 'FOLLOWER_OF_CREATOR' },
      { label: 'Mutual Follow Friends', value: 'MUTUAL_FOLLOW_FRIENDS' },
      { label: 'Self Only', value: 'SELF_ONLY' },
    ],
  },
})

const commonPostProps = {
  title: titleProp,
  privacyLevel: privacyLevelProp,
  disableComment: Property.Checkbox({ displayName: 'Disable Comments', required: false }),
  brandContentToggle: Property.Checkbox({
    displayName: 'Branded Content',
    description: 'Required by TikTok direct posting. Enable when the post promotes a third-party brand, product, or service for value.',
    required: true,
    defaultValue: false,
  }),
  brandOrganicToggle: Property.Checkbox({
    displayName: 'Brand Organic',
    description: 'Required by TikTok direct posting. Enable when the post promotes your own brand, product, or service.',
    required: true,
    defaultValue: false,
  }),
  isAigc: Property.Checkbox({ displayName: 'AI Generated Content', required: false }),
}

const videoPostProps = {
  ...commonPostProps,
  disableDuet: Property.Checkbox({ displayName: 'Disable Duet', required: false }),
  disableStitch: Property.Checkbox({ displayName: 'Disable Stitch', required: false }),
  videoCoverTimestampMs: Property.Number({ displayName: 'Video Cover Timestamp Ms', required: false }),
}

// --- Actions ---

const getUserInfoAction = createAction({
  name: 'get_user_info',
  displayName: 'Get User Info',
  description: 'Get the authenticated TikTok user profile and stats fields.',
  requireAuth: true,
  props: {
    fields: fieldsProp(DEFAULT_USER_FIELDS, 'Comma-separated TikTok user fields. Stats fields require user.info.stats approval.'),
  },
  async run(context) {
    const { fields } = context.propsValue as { fields?: string }
    return tiktokRequest(context.auth, '/user/info/', {
      query: { fields: fields || DEFAULT_USER_FIELDS },
    })
  },
})

const listVideosAction = createAction({
  name: 'list_videos',
  displayName: 'List Videos',
  description: 'List videos from the authenticated TikTok user with pagination.',
  requireAuth: true,
  props: {
    fields: fieldsProp(DEFAULT_VIDEO_FIELDS, 'Comma-separated TikTok video fields.'),
    max_count: maxCountProp,
    cursor: cursorProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return tiktokRequest(context.auth, '/video/list/', {
      method: 'POST',
      query: { fields: props.fields || DEFAULT_VIDEO_FIELDS },
      body: {
        max_count: boundedInt(props.max_count, 20, 1, 20, 'Max Count'),
        ...(props.cursor !== undefined && props.cursor !== null && props.cursor !== '' ? { cursor: props.cursor } : {}),
      },
    })
  },
})

const getVideoAction = createAction({
  name: 'get_video',
  displayName: 'Get Video',
  description: 'Get details for up to 20 TikTok videos by IDs.',
  requireAuth: true,
  props: {
    fields: fieldsProp(DEFAULT_VIDEO_FIELDS, 'Comma-separated TikTok video fields.'),
    video_ids: Property.Json({
      displayName: 'Video IDs',
      description: 'Array of video ID strings or a comma-separated string.',
      required: true,
    }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return tiktokRequest(context.auth, '/video/query/', {
      method: 'POST',
      query: { fields: props.fields || DEFAULT_VIDEO_FIELDS },
      body: {
        filters: {
          video_ids: stringList(props.video_ids, 'Video IDs', { required: true, max: 20 }),
        },
      },
    })
  },
})

const queryVideosAction = createAction({
  name: 'query_videos',
  displayName: 'Query Videos',
  description: 'Query the connected creator videos using TikTok Display API pagination.',
  requireAuth: true,
  props: {
    fields: fieldsProp(DEFAULT_VIDEO_FIELDS, 'Comma-separated TikTok video fields.'),
    max_count: maxCountProp,
    cursor: cursorProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return tiktokRequest(context.auth, '/video/list/', {
      method: 'POST',
      query: { fields: props.fields || DEFAULT_VIDEO_FIELDS },
      body: {
        max_count: boundedInt(props.max_count, 20, 1, 20, 'Max Count'),
        ...(props.cursor !== undefined && props.cursor !== null && props.cursor !== '' ? { cursor: props.cursor } : {}),
      },
    })
  },
})

const queryCreatorInfoAction = createAction({
  name: 'query_creator_info',
  displayName: 'Query Creator Info',
  description: 'Fetch creator posting limits, privacy options, and account settings for Content Posting API.',
  requireAuth: true,
  props: {},
  async run(context) {
    return tiktokRequest(context.auth, '/post/publish/creator_info/query/', {
      method: 'POST',
      body: {},
    })
  },
})

const initDirectPostVideoFromUrlAction = createAction({
  name: 'init_direct_post_video_from_url',
  displayName: 'Init Direct Post Video From URL',
  description: 'Create a direct TikTok video post from a publicly reachable video URL.',
  requireAuth: true,
  props: {
    videoUrl: Property.ShortText({ displayName: 'Video URL', required: true }),
    ...videoPostProps,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return tiktokRequest(context.auth, '/post/publish/video/init/', {
      method: 'POST',
      body: {
        post_info: postInfo(props, { requirePrivacy: true, requireCommercialToggles: true }),
        source_info: {
          source: 'PULL_FROM_URL',
          video_url: props.videoUrl,
        },
      },
    })
  },
})

const initDirectPostVideoFileUploadAction = createAction({
  name: 'init_direct_post_video_file_upload',
  displayName: 'Init Direct Post Video File Upload',
  description: 'Create a direct TikTok video upload session and return the signed upload URL.',
  requireAuth: true,
  props: {
    videoSize: Property.Number({ displayName: 'Video Size Bytes', required: true }),
    chunkSize: Property.Number({ displayName: 'Chunk Size Bytes', description: 'TikTok supports 5 MiB to 64 MiB chunks for multipart uploads.', required: false }),
    ...videoPostProps,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const plan = uploadPlanFromProps(props.videoSize, props.chunkSize)
    return tiktokRequest(context.auth, '/post/publish/video/init/', {
      method: 'POST',
      body: {
        post_info: postInfo(props, { requirePrivacy: true, requireCommercialToggles: true }),
        source_info: {
          source: 'FILE_UPLOAD',
          video_size: plan.videoSize,
          chunk_size: plan.chunkSize,
          total_chunk_count: plan.totalChunkCount,
        },
      },
    })
  },
})

const uploadFileToUploadUrlAction = createAction({
  name: 'upload_file_to_upload_url',
  displayName: 'Upload File To Upload URL',
  description: 'Upload a video file to a TikTok signed upload URL returned by an init action.',
  requireAuth: true,
  props: {
    uploadUrl: Property.LongText({ displayName: 'Upload URL', required: true }),
    file: Property.File({ displayName: 'Video File', description: 'File URL, data URL, base64 payload, Blob, or inline file object.', required: true }),
    filename: Property.ShortText({ displayName: 'Filename Override', required: false }),
    contentType: Property.ShortText({ displayName: 'Content Type Override', required: false }),
    chunkSize: Property.Number({ displayName: 'Chunk Size Bytes', required: false }),
    confirmUpload: Property.Checkbox({ displayName: 'Confirm Upload', description: 'Required because this sends media bytes to TikTok.', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    requireConfirmation(props.confirmUpload, 'Confirm Upload must be checked to upload media to TikTok.')
    const filename = maybeString(props.filename)
    const resolved = await resolveFileInput(props.file, { defaultFilename: filename || 'tiktok-video.mp4', defaultMimeType: 'video/mp4' })
    const plan = uploadPlan(resolved.bytes.byteLength, props.chunkSize)
    const result = await uploadBytesToTikTokUrl(String(props.uploadUrl), resolved.bytes, maybeString(props.contentType) || resolved.mimeType, plan)
    return {
      ...result,
      filename: filename || resolved.filename,
      mimeType: maybeString(props.contentType) || resolved.mimeType,
    }
  },
})

const directPostVideoFileAction = createAction({
  name: 'direct_post_video_file',
  displayName: 'Direct Post Video File',
  description: 'Initialize a TikTok direct post, upload the video file, and optionally fetch publish status.',
  requireAuth: true,
  props: {
    file: Property.File({ displayName: 'Video File', description: 'File URL, data URL, base64 payload, Blob, or inline file object.', required: true }),
    filename: Property.ShortText({ displayName: 'Filename Override', required: false }),
    contentType: Property.ShortText({ displayName: 'Content Type Override', required: false }),
    chunkSize: Property.Number({ displayName: 'Chunk Size Bytes', required: false }),
    fetchStatusAfterUpload: Property.Checkbox({ displayName: 'Fetch Status After Upload', required: false, defaultValue: false }),
    confirmUpload: Property.Checkbox({ displayName: 'Confirm Upload', description: 'Required because this sends media bytes to TikTok.', required: true, defaultValue: false }),
    ...videoPostProps,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    requireConfirmation(props.confirmUpload, 'Confirm Upload must be checked to upload media to TikTok.')
    const filename = maybeString(props.filename)
    const resolved = await resolveFileInput(props.file, { defaultFilename: filename || 'tiktok-video.mp4', defaultMimeType: 'video/mp4' })
    const plan = uploadPlan(resolved.bytes.byteLength, props.chunkSize)
    const initResult = await tiktokRequest(context.auth, '/post/publish/video/init/', {
      method: 'POST',
      body: {
        post_info: postInfo(props, { requirePrivacy: true, requireCommercialToggles: true }),
        source_info: {
          source: 'FILE_UPLOAD',
          video_size: resolved.bytes.byteLength,
          chunk_size: plan.chunkSize,
          total_chunk_count: plan.totalChunkCount,
        },
      },
    })
    const uploadResult = await uploadBytesToTikTokUrl(
      extractUploadUrl(initResult),
      resolved.bytes,
      maybeString(props.contentType) || resolved.mimeType,
      plan,
    )
    const publishId = extractPublishId(initResult)
    return {
      initResult,
      uploadResult,
      publishId,
      status: props.fetchStatusAfterUpload === true && publishId ? await fetchPublishStatus(context.auth, publishId) : undefined,
      filename: filename || resolved.filename,
      mimeType: maybeString(props.contentType) || resolved.mimeType,
    }
  },
})

const initInboxVideoFromUrlAction = createAction({
  name: 'init_inbox_video_from_url',
  displayName: 'Init Inbox Video From URL',
  description: 'Upload a publicly reachable video URL to the creator inbox for manual TikTok posting.',
  requireAuth: true,
  props: {
    videoUrl: Property.ShortText({ displayName: 'Video URL', required: true }),
  },
  async run(context) {
    const { videoUrl } = context.propsValue as { videoUrl: string }
    return tiktokRequest(context.auth, '/post/publish/inbox/video/init/', {
      method: 'POST',
      body: {
        source_info: {
          source: 'PULL_FROM_URL',
          video_url: videoUrl,
        },
      },
    })
  },
})

const initInboxVideoFileUploadAction = createAction({
  name: 'init_inbox_video_file_upload',
  displayName: 'Init Inbox Video File Upload',
  description: 'Create a TikTok inbox upload session and return the signed upload URL.',
  requireAuth: true,
  props: {
    videoSize: Property.Number({ displayName: 'Video Size Bytes', required: true }),
    chunkSize: Property.Number({ displayName: 'Chunk Size Bytes', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const plan = uploadPlanFromProps(props.videoSize, props.chunkSize)
    return tiktokRequest(context.auth, '/post/publish/inbox/video/init/', {
      method: 'POST',
      body: {
        source_info: {
          source: 'FILE_UPLOAD',
          video_size: plan.videoSize,
          chunk_size: plan.chunkSize,
          total_chunk_count: plan.totalChunkCount,
        },
      },
    })
  },
})

const uploadVideoToInboxFileAction = createAction({
  name: 'upload_video_to_inbox_file',
  displayName: 'Upload Video To Inbox File',
  description: 'Initialize a TikTok inbox upload, upload the file, and return the publish ID/status handle.',
  requireAuth: true,
  props: {
    file: Property.File({ displayName: 'Video File', description: 'File URL, data URL, base64 payload, Blob, or inline file object.', required: true }),
    filename: Property.ShortText({ displayName: 'Filename Override', required: false }),
    contentType: Property.ShortText({ displayName: 'Content Type Override', required: false }),
    chunkSize: Property.Number({ displayName: 'Chunk Size Bytes', required: false }),
    fetchStatusAfterUpload: Property.Checkbox({ displayName: 'Fetch Status After Upload', required: false, defaultValue: false }),
    confirmUpload: Property.Checkbox({ displayName: 'Confirm Upload', description: 'Required because this sends media bytes to TikTok.', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    requireConfirmation(props.confirmUpload, 'Confirm Upload must be checked to upload media to TikTok.')
    const filename = maybeString(props.filename)
    const resolved = await resolveFileInput(props.file, { defaultFilename: filename || 'tiktok-video.mp4', defaultMimeType: 'video/mp4' })
    const plan = uploadPlan(resolved.bytes.byteLength, props.chunkSize)
    const initResult = await tiktokRequest(context.auth, '/post/publish/inbox/video/init/', {
      method: 'POST',
      body: {
        source_info: {
          source: 'FILE_UPLOAD',
          video_size: resolved.bytes.byteLength,
          chunk_size: plan.chunkSize,
          total_chunk_count: plan.totalChunkCount,
        },
      },
    })
    const uploadResult = await uploadBytesToTikTokUrl(
      extractUploadUrl(initResult),
      resolved.bytes,
      maybeString(props.contentType) || resolved.mimeType,
      plan,
    )
    const publishId = extractPublishId(initResult)
    return {
      initResult,
      uploadResult,
      publishId,
      status: props.fetchStatusAfterUpload === true && publishId ? await fetchPublishStatus(context.auth, publishId) : undefined,
      filename: filename || resolved.filename,
      mimeType: maybeString(props.contentType) || resolved.mimeType,
    }
  },
})

const initPhotoPostAction = createAction({
  name: 'init_photo_post',
  displayName: 'Init Photo Post',
  description: 'Create a TikTok photo post or inbox media upload from public image URLs.',
  requireAuth: true,
  props: {
    postMode: Property.StaticDropdown({
      displayName: 'Post Mode',
      required: true,
      defaultValue: 'DIRECT_POST',
      options: {
        options: [
          { label: 'Direct Post', value: 'DIRECT_POST' },
          { label: 'Inbox Media Upload', value: 'MEDIA_UPLOAD' },
        ],
      },
    }),
    photoImages: Property.Json({
      displayName: 'Photo Image URLs',
      description: 'Array of publicly reachable image URLs or a comma-separated string.',
      required: true,
    }),
    photoCoverIndex: Property.Number({ displayName: 'Photo Cover Index', required: false, defaultValue: 0 }),
    autoAddMusic: Property.Checkbox({ displayName: 'Auto Add Music', required: false }),
    ...commonPostProps,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const postMode = maybeString(props.postMode) || 'DIRECT_POST'
    return tiktokRequest(context.auth, '/post/publish/content/init/', {
      method: 'POST',
      body: {
        post_mode: postMode,
        media_type: 'PHOTO',
        post_info: postInfo(props, { requirePrivacy: postMode === 'DIRECT_POST', requireCommercialToggles: postMode === 'DIRECT_POST' }),
        source_info: {
          source: 'PULL_FROM_URL',
          photo_images: stringList(props.photoImages, 'Photo Image URLs', { required: true, max: 35 }),
          photo_cover_index: boundedInt(props.photoCoverIndex, 0, 0, 34, 'Photo Cover Index'),
        },
      },
    })
  },
})

const getPublishStatusAction = createAction({
  name: 'get_publish_status',
  displayName: 'Get Publish Status',
  description: 'Fetch the current TikTok Content Posting publish/upload status for a publish ID.',
  requireAuth: true,
  props: {
    publishId: Property.ShortText({ displayName: 'Publish ID', required: true }),
  },
  async run(context) {
    const { publishId } = context.propsValue as { publishId: string }
    return fetchPublishStatus(context.auth, publishId)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom call to the TikTok Open API v2 base URL.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: {
        options: [
          { label: 'GET', value: 'GET' },
          { label: 'POST', value: 'POST' },
          { label: 'PUT', value: 'PUT' },
          { label: 'PATCH', value: 'PATCH' },
          { label: 'DELETE', value: 'DELETE' },
        ],
      },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'Open API v2 path, for example /user/info/.', required: true }),
    query: Property.Json({ displayName: 'Query Parameters', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Mutation', description: 'Required for non-GET custom calls.', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const method = String(props.method || 'GET').toUpperCase() as TiktokMethod
    if (MUTATION_METHODS.has(method)) {
      requireConfirmation(props.confirmMutation, 'Confirm Mutation must be checked for non-GET custom TikTok API calls.')
    }
    return tiktokRequest(context.auth, String(props.path), {
      method,
      query: jsonObject(props.query, 'Query Parameters'),
      body: method === 'GET' ? undefined : jsonObject(props.body, 'Body'),
    })
  },
})

// --- Triggers ---

const newVideoTrigger = createTrigger({
  name: 'new_video',
  displayName: 'New Video Published',
  description: 'Triggers when the authenticated creator publishes a new video visible through Display API.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    fields: fieldsProp(DEFAULT_VIDEO_FIELDS, 'Comma-separated TikTok video fields.'),
  },
  sampleData: {
    id: '7123456789012345678',
    title: 'Launch clip',
    create_time: 1705312000,
    share_url: 'https://www.tiktok.com/@user/video/7123456789012345678',
  },
  async onEnable(context) {
    await context.store.put('lastPoll', Math.floor(Date.now() / 1000))
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const lastPoll = (await context.store.get<number>('lastPoll')) ?? 0
    const now = Math.floor(Date.now() / 1000)
    const result = await tiktokRequest<{ data?: { videos?: Array<{ create_time?: number; [key: string]: unknown }> } }>(
      context.auth,
      '/video/list/',
      {
        method: 'POST',
        query: { fields: props.fields || DEFAULT_VIDEO_FIELDS },
        body: { max_count: 20 },
      },
    )
    const videos = (result.data?.videos ?? []).filter(video => Number(video.create_time ?? 0) > lastPoll)
    await context.store.put('lastPoll', now)
    return videos
  },
})

const publishStatusChangedTrigger = createTrigger({
  name: 'publish_status_changed',
  displayName: 'Publish Status Changed',
  description: 'Poll a TikTok publish ID and emit when its Content Posting status payload changes.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    publishId: Property.ShortText({ displayName: 'Publish ID', required: true }),
  },
  sampleData: {
    publish_id: 'v_pub_file~v2.123456789',
    status: 'PUBLISH_COMPLETE',
  },
  async onEnable(context) {
    const { publishId } = context.propsValue as { publishId: string }
    const result = await fetchPublishStatus(context.auth, publishId)
    await context.store.put('lastStatusFingerprint', statusFingerprint(result))
  },
  async onDisable(context) {
    await context.store.delete('lastStatusFingerprint')
  },
  async run(context) {
    const { publishId } = context.propsValue as { publishId: string }
    const result = await fetchPublishStatus(context.auth, publishId)
    const fingerprint = statusFingerprint(result)
    const previous = await context.store.get<string>('lastStatusFingerprint')
    await context.store.put('lastStatusFingerprint', fingerprint)
    return previous && previous !== fingerprint ? [statusData(result)] : []
  },
})

const publishStatusReachedTrigger = createTrigger({
  name: 'publish_status_reached',
  displayName: 'Publish Status Reached',
  description: 'Poll a TikTok publish ID and emit once when it reaches one of the configured statuses.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    publishId: Property.ShortText({ displayName: 'Publish ID', required: true }),
    statuses: Property.ShortText({
      displayName: 'Statuses',
      description: 'Comma-separated status values to emit on.',
      required: true,
      defaultValue: 'PUBLISH_COMPLETE,SEND_TO_USER_INBOX,FAILED,REJECTED',
    }),
  },
  sampleData: {
    publish_id: 'v_pub_file~v2.123456789',
    status: 'PUBLISH_COMPLETE',
  },
  async onEnable(context) {
    await context.store.delete('emittedStatusFingerprints')
  },
  async onDisable(context) {
    await context.store.delete('emittedStatusFingerprints')
  },
  async run(context) {
    const { publishId, statuses } = context.propsValue as { publishId: string; statuses: string }
    const allowed = new Set(stringList(statuses, 'Statuses', { required: true }).map(value => value.toUpperCase()))
    const result = await fetchPublishStatus(context.auth, publishId)
    const status = statusValue(result).toUpperCase()
    if (!status || !allowed.has(status)) return []
    const fingerprint = statusFingerprint(result)
    const emitted = (await context.store.get<string[]>('emittedStatusFingerprints')) ?? []
    if (emitted.includes(fingerprint)) return []
    await context.store.put('emittedStatusFingerprints', [...emitted.slice(-25), fingerprint])
    return [statusData(result)]
  },
})

export const tiktok = createPiece({
  displayName: 'TikTok',
  description: 'Short-form video platform for profile, video, and content publishing workflows.',
  logoUrl: 'https://weavz.io/integrations/tiktok.svg',
  authors: [],
  categories: [PieceCategory.COMMUNICATION],
  auth: PieceAuth.CustomAuth({
    displayName: 'TikTok Access Token',
    description: 'Use a TikTok OAuth user access token. Managed TikTok OAuth is tracked as a platform gap because TikTok uses client_key and comma-separated scopes.',
    required: true,
    props: {
      accessToken: PieceAuth.SecretText({
        displayName: 'Access Token',
        description: 'TikTok user access token with required Display API and Content Posting scopes.',
        required: true,
      }),
    },
  }),
  actions: [
    getUserInfoAction,
    listVideosAction,
    getVideoAction,
    queryVideosAction,
    queryCreatorInfoAction,
    initDirectPostVideoFromUrlAction,
    initDirectPostVideoFileUploadAction,
    uploadFileToUploadUrlAction,
    directPostVideoFileAction,
    initInboxVideoFromUrlAction,
    initInboxVideoFileUploadAction,
    uploadVideoToInboxFileAction,
    initPhotoPostAction,
    getPublishStatusAction,
    customApiCallAction,
  ],
  triggers: [
    newVideoTrigger,
    publishStatusChangedTrigger,
    publishStatusReachedTrigger,
  ],
})
